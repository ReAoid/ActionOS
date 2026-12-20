import type { z } from 'zod'
import type { phaseActionSchema, phaseRuntimePatchSchema, phasesQuerySchema } from '@actionos/schemas'
import type { AppDatabase } from '../db/database.js'
import { phaseAcceptanceDto, phaseDto, taskDto } from '../dto.js'
import { businessError, invalidState, notFound } from '../errors.js'
import { nowIso } from '../lib/time.js'
import { createRepositories, type Repositories } from '../repositories/index.js'
import { getEffectivePhases, refreshPhaseReadyForAcceptance } from './workflow.js'

type PhaseAction = z.infer<typeof phaseActionSchema>
type PhaseRuntimePatch = z.infer<typeof phaseRuntimePatchSchema>
type PhasesQuery = z.infer<typeof phasesQuerySchema>

export class PhaseService {
  constructor(private readonly database: AppDatabase) {}

  private repos(): Repositories {
    return createRepositories(this.database.db)
  }

  private getPhaseRow(repos: Repositories, phaseId: string, includeDeleted = false) {
    const row = repos.phases.findById(phaseId)
    if (!row || (!includeDeleted && row.deletedAt)) throw notFound('阶段')
    return row
  }

  private getGoalRow(repos: Repositories, goalId: string) {
    const row = repos.goals.findById(goalId)
    if (!row || row.deletedAt) throw notFound('目标')
    return row
  }

  listPhases(goalId: string, query: PhasesQuery) {
    const repos = this.repos()
    this.getGoalRow(repos, goalId)
    const all = repos.phases.findByGoal(goalId)
    const filtered = all.filter((phase) => {
      if (!query.includeRemoved && phase.removedFromPlanAt) return false
      if (!query.includeDeleted && phase.deletedAt) return false
      if (!query.includeCancelled && phase.status === 'CANCELLED') return false
      return true
    })
    const phaseIds = filtered.map((phase) => phase.id)
    const acceptanceRows = repos.acceptances.listPhaseAcceptancesByPhaseIds(phaseIds)
    const latestByPhase = new Map<string, (typeof acceptanceRows)[number]>()
    for (const acceptance of acceptanceRows) {
      if (!latestByPhase.has(acceptance.phaseId)) latestByPhase.set(acceptance.phaseId, acceptance)
    }
    const allTasks = repos.tasks.findByGoal(goalId).filter((task) => !task.deletedAt)
    return filtered.map((phase) => {
      const phaseTasks = allTasks.filter((task) => task.phaseId === phase.id)
      const latest = latestByPhase.get(phase.id)
      return {
        ...phaseDto(phase),
        taskSummary: {
          total: phaseTasks.filter((task) => !task.removedFromPlanAt && task.status !== 'CANCELLED').length,
          completed: phaseTasks.filter((task) => !task.removedFromPlanAt && task.status === 'COMPLETED').length,
        },
        latestAcceptance: latest ? phaseAcceptanceDto(latest) : null,
      }
    })
  }

  getPhase(phaseId: string, repos: Repositories = this.repos()) {
    const phase = this.getPhaseRow(repos, phaseId)
    const taskRows = repos.tasks.findByPhaseId(phaseId)
    const acceptances = repos.acceptances.listPhaseAcceptancesByPhase(phaseId)
    const goal = this.getGoalRow(repos, phase.goalId)
    return {
      ...phaseDto(phase),
      goal: { id: goal.id, title: goal.title, status: goal.status },
      tasks: taskRows.map(taskDto),
      acceptances: acceptances.map(phaseAcceptanceDto),
    }
  }

  updateRuntime(phaseId: string, input: PhaseRuntimePatch) {
    const repos = this.repos()
    const phase = this.getPhaseRow(repos, phaseId)
    if (phase.removedFromPlanAt) throw businessError('已从当前计划移出的阶段不能调整运行时日期。')
    const startDate = input.startDate !== undefined ? input.startDate : phase.startDate
    const dueDate = input.dueDate !== undefined ? input.dueDate : phase.dueDate
    if (startDate && dueDate && dueDate < startDate) {
      throw businessError('阶段截止日期不能早于开始日期。', [
        { path: 'dueDate', message: '截止日期早于开始日期。' },
      ])
    }
    repos.phases.update(phaseId, { startDate, dueDate, updatedAt: nowIso() })
    return phaseDto(this.getPhaseRow(repos, phaseId, true))
  }

  action(phaseId: string, input: PhaseAction) {
    return this.database.db.transaction((tx) => {
      const repos = createRepositories(tx)
      const phase = this.getPhaseRow(repos, phaseId)
      if (phase.removedFromPlanAt) throw invalidState('已从当前计划移出的阶段不能执行生命周期操作。')
      const goal = this.getGoalRow(repos, phase.goalId)
      const now = nowIso()

      if (input.action === 'START') {
        if (phase.status !== 'NOT_STARTED') throw invalidState('只有尚未开始的阶段可以开始执行。')
        if (goal.status !== 'ACTIVE') throw invalidState('目标当前状态不允许开始阶段执行。')
        const effective = getEffectivePhases(repos, phase.goalId)
        const index = effective.findIndex((item) => item.id === phase.id)
        const previous = effective.slice(0, Math.max(0, index))
        if (previous.some((item) => item.status !== 'ACCEPTED')) {
          throw invalidState('前置阶段尚未验收通过，不能开始后续阶段。')
        }
        if (effective.some((item) => item.status === 'ACTIVE')) {
          throw invalidState('当前目标已经存在一个进行中的阶段。')
        }
        if (effective.some((item) => item.statusBeforeHold === 'ACCEPTED')) {
          throw invalidState('阶段重新打开的恢复流程尚未结束，请先完成当前阶段的重新验收。')
        }
        repos.phases.update(phase.id, { status: 'ACTIVE', updatedAt: now })
        refreshPhaseReadyForAcceptance(repos, phase.id, now)
        return this.getPhase(phase.id, repos)
      }

      if (input.action === 'PAUSE') {
        if (phase.status !== 'ACTIVE') throw invalidState('只有进行中的阶段可以暂停。')
        repos.phases.update(phase.id, {
          statusBeforeHold: phase.statusBeforeHold ?? 'ACTIVE',
          status: 'ON_HOLD',
          updatedAt: now,
        })
        return this.getPhase(phase.id, repos)
      }

      if (input.action === 'RESUME') {
        if (phase.status !== 'ON_HOLD') throw invalidState('只有已暂停的阶段可以恢复。')
        if (goal.status !== 'ACTIVE') throw invalidState('目标当前状态不允许恢复阶段执行。')
        if (!phase.statusBeforeHold) throw invalidState('阶段缺少暂停前状态，不能自动恢复。')
        const effective = getEffectivePhases(repos, phase.goalId)
        const index = effective.findIndex((item) => item.id === phase.id)
        if (index < 0) throw invalidState('阶段不属于当前有效正式计划。')
        const previous = effective.slice(0, index)
        if (previous.some((item) => item.status !== 'ACCEPTED')) {
          throw invalidState('前置阶段尚未验收通过，不能恢复该阶段。')
        }
        const earlierReopen = previous.some((item) => item.statusBeforeHold === 'ACCEPTED')
        if (earlierReopen) {
          throw invalidState('请先完成重新打开阶段的重新验收；在此之前后续阶段必须保持暂停。')
        }
        if (effective.some((item) => item.id !== phase.id && item.status === 'ACTIVE')) {
          throw invalidState('当前目标已经存在一个进行中的阶段。')
        }
        if (phase.statusBeforeHold === 'ACCEPTED') {
          // This phase is the current target of a formal reopen. It becomes ACTIVE,
          // while the marker is kept until a new PASS restores the later phases.
          repos.phases.update(phase.id, { status: 'ACTIVE', statusBeforeHold: 'ACCEPTED', updatedAt: now })
          refreshPhaseReadyForAcceptance(repos, phase.id, now)
        } else {
          repos.phases.update(phase.id, {
            status: phase.statusBeforeHold,
            statusBeforeHold: null,
            updatedAt: now,
          })
        }
        return this.getPhase(phase.id, repos)
      }

      throw invalidState('不支持的阶段操作。')
    })
  }

  softDelete(phaseId: string) {
    const repos = this.repos()
    const phase = this.getPhaseRow(repos, phaseId, true)
    if (!phase.deletedAt) {
      const now = nowIso()
      repos.phases.update(phaseId, { deletedAt: now, updatedAt: now })
    }
    return phaseDto(this.getPhaseRow(repos, phaseId, true))
  }

  restore(phaseId: string) {
    const repos = this.repos()
    const phase = this.getPhaseRow(repos, phaseId, true)
    if (phase.deletedAt) {
      repos.phases.update(phaseId, { deletedAt: null, updatedAt: nowIso() })
    }
    return phaseDto(this.getPhaseRow(repos, phaseId, true))
  }
}

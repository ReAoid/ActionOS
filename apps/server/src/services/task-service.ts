import type { z } from 'zod'
import type { taskActionSchema, taskRuntimePatchSchema, tasksQuerySchema } from '@actionos/schemas'
import { storedResultToApi } from '@actionos/shared'
import type { AppDatabase } from '../db/database.js'
import { executionRecordDto, feedbackDto, goalDto, phaseDto, taskDto } from '../dto.js'
import { businessError, invalidState, notFound } from '../errors.js'
import { nowIso } from '../lib/time.js'
import { createRepositories, type Repositories } from '../repositories/index.js'
import { refreshGoalReadyForAcceptance, refreshPhaseReadyForAcceptance } from './workflow.js'

type TaskAction = z.infer<typeof taskActionSchema>
type TaskRuntimePatch = z.infer<typeof taskRuntimePatchSchema>
type TasksQuery = z.infer<typeof tasksQuerySchema>

export class TaskService {
  constructor(private readonly database: AppDatabase) {}

  private repos(): Repositories {
    return createRepositories(this.database.db)
  }

  private getTaskRow(repos: Repositories, taskId: string, includeDeleted = false) {
    const row = repos.tasks.findById(taskId)
    if (!row || (!includeDeleted && row.deletedAt)) throw notFound('任务')
    return row
  }

  listTasks(query: TasksQuery) {
    const repos = this.repos()
    const { rows, total } = repos.tasks.list(query)
    const goalRows = new Map(repos.goals.listAll().map((row) => [row.id, row]))
    const phaseRows = new Map(repos.phases.listAll().map((row) => [row.id, row]))
    const items = rows.map((task) => {
      const latest = repos.executions.findLatestByTask(task.id)
      const goal = goalRows.get(task.goalId)
      const phase = task.phaseId ? phaseRows.get(task.phaseId) : undefined
      return {
        ...taskDto(task),
        goalTitle: goal?.title ?? null,
        phaseName: task.phaseId ? phase?.name ?? null : null,
        goalAvailable: Boolean(goal && !goal.deletedAt),
        phaseAvailable: task.phaseId ? Boolean(phase && !phase.deletedAt) : null,
        latestExecution: latest
          ? {
              id: latest.id,
              status: latest.status,
              result: storedResultToApi(latest.result),
              recordDate: latest.actualDate ?? latest.plannedDate,
            }
          : null,
      }
    })
    return {
      items,
      pagination: {
        page: query.page,
        pageSize: query.pageSize,
        total,
        totalPages: Math.max(1, Math.ceil(total / query.pageSize)),
      },
    }
  }

  getTask(taskId: string, options: { includeHistory?: boolean } = {}) {
    const repos = this.repos()
    const task = this.getTaskRow(repos, taskId, true)
    const goal = repos.goals.findById(task.goalId)
    if (!goal) throw notFound('目标')
    const phase = task.phaseId ? repos.phases.findById(task.phaseId) ?? null : null
    const deps = repos.tasks.listDependenciesByTask(taskId)
    const dependents = repos.tasks.listDependentsByTask(taskId)
    const allTasks = new Map(repos.tasks.findAll().map((row) => [row.id, row]))
    const includeHistory = options.includeHistory !== false
    // When history is excluded, skip both full-history queries entirely instead of
    // loading and discarding them; empty arrays keep the DTO shape compatible.
    const records = includeHistory ? repos.executions.listByTask(taskId) : []
    const feedbackRows = includeHistory ? repos.feedbacks.listByTask(taskId) : []
    return {
      ...taskDto(task),
      goal: goalDto(goal),
      phase: phase ? phaseDto(phase) : null,
      dependencies: deps.map((dependency) => {
        const row = allTasks.get(dependency.dependsOnTaskId)
        return {
          id: dependency.dependsOnTaskId,
          title: row?.title ?? '已不存在的任务',
          status: row?.status ?? null,
          removedFromPlanAt: row?.removedFromPlanAt ?? null,
        }
      }),
      dependents: dependents.map((dependency) => {
        const row = allTasks.get(dependency.taskId)
        return { id: dependency.taskId, title: row?.title ?? '已不存在的任务', status: row?.status ?? null }
      }),
      executionRecords: records.map(executionRecordDto),
      feedbacks: feedbackRows.map(feedbackDto),
    }
  }

  updateRuntime(taskId: string, input: TaskRuntimePatch) {
    const repos = this.repos()
    const task = this.getTaskRow(repos, taskId)
    if (task.removedFromPlanAt) throw businessError('已从当前计划移出的任务不能调整运行时属性。')
    repos.tasks.update(taskId, {
      ...(input.priority !== undefined ? { priority: input.priority } : {}),
      ...(input.estimatedDuration !== undefined ? { estimatedDuration: input.estimatedDuration } : {}),
      updatedAt: nowIso(),
    })
    return taskDto(this.getTaskRow(repos, taskId, true))
  }

  private assertDependenciesCompleted(repos: Repositories, taskId: string) {
    const deps = repos.tasks.listDependenciesByTask(taskId)
    const blocking: string[] = []
    for (const dependency of deps) {
      const predecessor = repos.tasks.findById(dependency.dependsOnTaskId)
      if (!predecessor || predecessor.status !== 'COMPLETED') {
        blocking.push(predecessor?.title ?? dependency.dependsOnTaskId)
      }
    }
    if (blocking.length > 0) {
      throw businessError(`前置任务尚未完成：${blocking.join('、')}。`, blocking.map((title) => ({
        path: 'dependencies',
        message: `前置任务“${title}”尚未完成。`,
      })))
    }
  }

  private assertExecutionEligible(repos: Repositories, task: typeof import('../db/schema.js').tasks.$inferSelect) {
    if (task.deletedAt) throw notFound('任务')
    if (task.removedFromPlanAt) throw invalidState('任务已从当前计划移出，不能继续执行。')
    if (task.status === 'CANCELLED') throw invalidState('已取消的任务不能继续执行。')
    const goal = repos.goals.findById(task.goalId)
    if (!goal || goal.deletedAt) throw notFound('目标')
    if (goal.status !== 'ACTIVE') {
      throw invalidState('目标当前不是进行中状态，任务不具备正常执行资格。')
    }
    if (task.phaseId) {
      const phase = repos.phases.findById(task.phaseId)
      if (!phase || phase.deletedAt || phase.removedFromPlanAt) {
        throw invalidState('任务所属阶段不在当前有效计划中。')
      }
      if (phase.status !== 'ACTIVE') {
        throw invalidState('所属阶段当前不是进行中状态，任务不具备正常执行资格。')
      }
    }
    this.assertDependenciesCompleted(repos, task.id)
  }

  private goalHasEffectivePhases(repos: Repositories, goalId: string): boolean {
    return repos.phases
      .findByGoal(goalId)
      .some(
        (phase) =>
          !phase.removedFromPlanAt &&
          !phase.deletedAt &&
          phase.status !== 'CANCELLED',
      )
  }

  action(taskId: string, input: TaskAction) {
    return this.database.db.transaction((tx) => {
      const repos = createRepositories(tx)
      const task = this.getTaskRow(repos, taskId)
      const now = nowIso()
      if (task.removedFromPlanAt) throw invalidState('已从当前计划移出的任务不能执行生命周期操作。')
      if (input.action === 'START') {
        if (task.status !== 'TODO') throw invalidState('只有待开始的任务可以开始执行。')
        this.assertExecutionEligible(repos, task)
        repos.tasks.update(taskId, { status: 'IN_PROGRESS', updatedAt: now })
      } else if (input.action === 'PAUSE') {
        if (task.status !== 'IN_PROGRESS') throw invalidState('只有进行中的任务可以暂停。')
        repos.tasks.update(taskId, { status: 'PAUSED', updatedAt: now })
      } else if (input.action === 'RESUME') {
        if (task.status !== 'PAUSED') throw invalidState('只有已暂停的任务可以恢复。')
        this.assertExecutionEligible(repos, task)
        repos.tasks.update(taskId, { status: 'IN_PROGRESS', updatedAt: now })
      } else if (input.action === 'RESET') {
        if (task.status !== 'PAUSED') throw invalidState('只有已暂停的任务可以重置为待开始。')
        repos.tasks.update(taskId, { status: 'TODO', updatedAt: now })
      } else if (input.action === 'COMPLETE') {
        if (task.status !== 'IN_PROGRESS') throw invalidState('只有进行中的任务可以在确认完成标准后完成。')
        this.assertExecutionEligible(repos, task)
        repos.tasks.update(taskId, { status: 'COMPLETED', updatedAt: now })
        if (task.phaseId) {
          refreshPhaseReadyForAcceptance(repos, task.phaseId, now)
        } else if (!this.goalHasEffectivePhases(repos, task.goalId)) {
          refreshGoalReadyForAcceptance(repos, task.goalId, now)
        }
      } else if (input.action === 'CANCEL') {
        if (!['TODO', 'IN_PROGRESS', 'PAUSED'].includes(task.status)) {
          throw invalidState('当前任务状态不允许取消。')
        }
        repos.tasks.update(taskId, { status: 'CANCELLED', updatedAt: now })
        if (task.phaseId) {
          refreshPhaseReadyForAcceptance(repos, task.phaseId, now)
        } else if (!this.goalHasEffectivePhases(repos, task.goalId)) {
          refreshGoalReadyForAcceptance(repos, task.goalId, now)
        }
      } else {
        throw invalidState('不支持的任务操作。')
      }
      return taskDto(this.getTaskRow(repos, taskId, true))
    })
  }

  softDelete(taskId: string) {
    const repos = this.repos()
    const task = this.getTaskRow(repos, taskId, true)
    if (!task.deletedAt) {
      const now = nowIso()
      repos.tasks.update(taskId, { deletedAt: now, updatedAt: now })
    }
    return taskDto(this.getTaskRow(repos, taskId, true))
  }

  restore(taskId: string) {
    const repos = this.repos()
    const task = this.getTaskRow(repos, taskId, true)
    if (task.deletedAt) {
      repos.tasks.update(taskId, { deletedAt: null, updatedAt: nowIso() })
    }
    return taskDto(this.getTaskRow(repos, taskId, true))
  }
}

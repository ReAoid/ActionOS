import type { z } from 'zod'
import type { acceptanceSchema } from '@actionos/schemas'
import type { AppDatabase } from '../db/database.js'
import { goalAcceptanceDto, goalDto, phaseAcceptanceDto, phaseDto } from '../dto.js'
import { businessError, invalidState, notFound } from '../errors.js'
import { nowIso, newId } from '../lib/time.js'
import { createRepositories, type Repositories } from '../repositories/index.js'
import { evaluateGoalPrerequisites, getHeadVersion, refreshGoalReadyForAcceptance } from './workflow.js'

type AcceptanceInput = z.infer<typeof acceptanceSchema>

function parseStringArray(raw: string): string[] {
  try {
    const value: unknown = JSON.parse(raw)
    if (Array.isArray(value)) return value.filter((item): item is string => typeof item === 'string')
  } catch {
    // Stored data was validated on write; an invalid array fails the evidence check below.
  }
  return []
}

function meaningfulEvidence(value: unknown[]): number {
  return value.filter((item) => {
    if (typeof item === 'string') return item.trim().length > 0
    if (item && typeof item === 'object') return Object.keys(item as object).length > 0
    return false
  }).length
}

export class AcceptanceService {
  constructor(private readonly database: AppDatabase) {}

  private repos(): Repositories {
    return createRepositories(this.database.db)
  }

  private assertUserDecision(input: AcceptanceInput): void {
    if (input.result === 'FAIL' && !input.reason.trim()) {
      throw businessError('验收未通过时必须说明原因。', [{ path: 'reason', message: '请填写未通过的原因或后续调整方向。' }])
    }
  }

  getPhaseAcceptances(phaseId: string) {
    const repos = this.repos()
    const phase = repos.phases.findById(phaseId)
    if (!phase) throw notFound('阶段')
    return repos.acceptances.listPhaseAcceptancesByPhase(phaseId).map(phaseAcceptanceDto)
  }

  acceptPhase(phaseId: string, input: AcceptanceInput) {
    this.assertUserDecision(input)
    return this.database.db.transaction((tx) => {
      const repos = createRepositories(tx)
      const phase = repos.phases.findById(phaseId)
      if (!phase || phase.deletedAt || phase.removedFromPlanAt) throw notFound('阶段')
      const goal = repos.goals.findById(phase.goalId)
      if (!goal || goal.deletedAt) throw notFound('目标')
      if (goal.status !== 'ACTIVE') throw invalidState('目标当前状态不允许进行阶段验收。')
      if (phase.status !== 'PENDING_ACCEPTANCE') {
        throw invalidState('只有待验收的阶段可以进行阶段验收。')
      }
      const phaseTasks = repos.tasks
        .findByPhaseId(phaseId)
        .filter(
          (task) =>
            !task.removedFromPlanAt &&
            !task.deletedAt &&
            task.status !== 'CANCELLED',
        )
      if (phaseTasks.length === 0 || !phaseTasks.every((task) => task.status === 'COMPLETED')) {
        throw businessError('阶段内必要任务尚未全部完成，不能通过阶段验收。')
      }
      const requiredEvidence = parseStringArray(phase.requiredEvidenceJson)
      if (input.result === 'PASS' && requiredEvidence.length > 0 && meaningfulEvidence(input.evidence) < requiredEvidence.length) {
        throw businessError('阶段验收通过前需要提供足够的必需证据。', [
          { path: 'evidence', message: `必需证据：${requiredEvidence.join('；')}` },
        ])
      }
      const head = getHeadVersion(repos, phase.goalId)
      if (!head) throw businessError('目标缺少当前正式版本，无法记录验收事实。')
      const now = nowIso()
      const acceptance = {
        id: newId(),
        phaseId,
        planVersionId: head.id,
        result: input.result,
        evidenceJson: JSON.stringify(input.evidence),
        reason: input.reason || null,
        acceptedAt: now,
        createdAt: now,
      }
      repos.acceptances.insertPhaseAcceptance(acceptance)
      repos.phases.update(phaseId, {
        status: input.result === 'PASS' ? 'ACCEPTED' : 'ACTIVE',
        statusBeforeHold: input.result === 'PASS' ? null : phase.statusBeforeHold,
        updatedAt: now,
      })
      if (input.result === 'PASS') {
        // Restore only phases captured by this reopened phase's scope. Phases
        // that were already ON_HOLD keep their own saved pre-hold state.
        const scopes = repos.plans.listReopenScopesByTarget(phaseId)
        for (const scope of scopes) {
          const later = repos.phases.findById(scope.phaseId)
          if (!later || later.goalId !== phase.goalId || later.deletedAt || later.removedFromPlanAt) continue
          if (later.status === 'ON_HOLD') {
            repos.phases.update(later.id, {
              status: scope.priorStatus,
              statusBeforeHold: scope.priorBeforeHold,
              updatedAt: now,
            })
          }
        }
        repos.plans.deleteReopenScopesByTarget(phaseId)
        refreshGoalReadyForAcceptance(repos, phase.goalId, now)
      }
      return {
        acceptance: phaseAcceptanceDto(acceptance),
        phase: phaseDto(repos.phases.findById(phaseId)!),
      }
    })
  }

  getGoalAcceptances(goalId: string) {
    const repos = this.repos()
    const goal = repos.goals.findById(goalId)
    if (!goal) throw notFound('目标')
    return repos.acceptances.listGoalAcceptancesByGoal(goalId).map(goalAcceptanceDto)
  }

  acceptGoal(goalId: string, input: AcceptanceInput) {
    this.assertUserDecision(input)
    return this.database.db.transaction((tx) => {
      const repos = createRepositories(tx)
      const goal = repos.goals.findById(goalId)
      if (!goal || goal.deletedAt) throw notFound('目标')
      if (goal.status !== 'PENDING_ACCEPTANCE') {
        throw invalidState('目标必须先满足前置条件并进入待验收状态，才能进行独立目标验收。')
      }
      const prereq = evaluateGoalPrerequisites(repos, goalId)
      if (!prereq.met) {
        throw businessError('目标尚未满足验收前置条件。', prereq.reasons.map((message) => ({ message })))
      }
      const criteria = parseStringArray(goal.completionCriteriaJson)
      if (input.result === 'PASS' && criteria.length > 0 && meaningfulEvidence(input.evidence) === 0) {
        throw businessError('目标验收通过前需要提供可检查的完成证据。', [
          { path: 'evidence', message: '请填写与目标完成标准对应的证据。' },
        ])
      }
      const head = getHeadVersion(repos, goalId)
      if (!head) throw businessError('目标缺少当前正式版本，无法记录验收事实。')
      const now = nowIso()
      const acceptance = {
        id: newId(),
        goalId,
        planVersionId: head.id,
        result: input.result,
        evidenceJson: JSON.stringify(input.evidence),
        reason: input.reason || null,
        acceptedAt: now,
        createdAt: now,
      }
      repos.acceptances.insertGoalAcceptance(acceptance)
      repos.goals.update(goalId, {
        status: input.result === 'PASS' ? 'COMPLETED' : 'ACTIVE',
        updatedAt: now,
      })
      return {
        acceptance: goalAcceptanceDto(acceptance),
        goal: goalDto(repos.goals.findById(goalId)!),
      }
    })
  }
}

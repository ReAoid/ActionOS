import type { Repositories } from '../repositories/index.js'

export function getHeadVersion(repos: Repositories, goalId: string) {
  return repos.plans.findHeadVersion(goalId)
}

export function getEffectivePhases(repos: Repositories, goalId: string) {
  return repos.phases.findEffectiveByGoal(goalId)
}

export function getCurrentPlanTasks(repos: Repositories, goalId: string) {
  return repos.tasks
    .findByGoal(goalId)
    .filter((task) => !task.removedFromPlanAt && !task.deletedAt && task.status !== 'CANCELLED')
}

export function isPhaseReadyForAcceptance(phaseTasks: Array<{ status: string }>): boolean {
  return phaseTasks.length > 0 && phaseTasks.every((task) => task.status === 'COMPLETED')
}

export interface GoalPrerequisites {
  met: boolean
  reasons: string[]
  effectivePhases: ReturnType<typeof getEffectivePhases>
  effectiveTasks: ReturnType<typeof getCurrentPlanTasks>
  hasPhases: boolean
  allPhasesAccepted: boolean
  allTasksCompleted: boolean
  reopenInProgress: boolean
}

export function evaluateGoalPrerequisites(repos: Repositories, goalId: string): GoalPrerequisites {
  const effectivePhases = getEffectivePhases(repos, goalId)
  const effectiveTasks = getCurrentPlanTasks(repos, goalId)
  const hasPhases = effectivePhases.length > 0
  const allPhasesAccepted = hasPhases && effectivePhases.every((phase) => phase.status === 'ACCEPTED')
  const allTasksCompleted = effectiveTasks.every((task) => task.status === 'COMPLETED')
  const reopenInProgress = repos.phases
    .findByGoal(goalId)
    .some(
      (phase) =>
        !phase.removedFromPlanAt &&
        !phase.deletedAt &&
        phase.statusBeforeHold === 'ACCEPTED',
    )
  const reasons: string[] = []
  if (hasPhases) {
    if (!allPhasesAccepted) reasons.push('当前正式计划仍有尚未验收通过的阶段。')
    if (!allTasksCompleted) reasons.push('当前正式计划仍有尚未完成的必要任务。')
    if (reopenInProgress) reasons.push('存在尚未完成恢复流程的阶段重新打开操作。')
  } else {
    if (effectiveTasks.length === 0) reasons.push('无阶段目标至少需要一项当前计划任务。')
    if (!allTasksCompleted) reasons.push('无阶段目标仍有尚未完成的必要任务。')
  }
  return {
    met: reasons.length === 0,
    reasons,
    effectivePhases,
    effectiveTasks,
    hasPhases,
    allPhasesAccepted,
    allTasksCompleted,
    reopenInProgress,
  }
}

/**
 * Called after user-confirmed task completion (never after an ExecutionRecord).
 * Returns true when the phase entered PENDING_ACCEPTANCE.
 */
export function refreshPhaseReadyForAcceptance(
  repos: Repositories,
  phaseId: string,
  now: string,
): boolean {
  const phase = repos.phases.findById(phaseId)
  if (!phase || phase.status !== 'ACTIVE' || phase.removedFromPlanAt || phase.deletedAt) return false
  const phaseTasks = repos.tasks
    .findByPhaseId(phaseId)
    .filter((task) => !task.removedFromPlanAt && !task.deletedAt && task.status !== 'CANCELLED')
  if (!isPhaseReadyForAcceptance(phaseTasks)) return false
  repos.phases.update(phaseId, { status: 'PENDING_ACCEPTANCE', updatedAt: now })
  return true
}

/**
 * Only explicitly triggered by a user action. It never runs on a timer and
 * never accepts a Goal or Phase on the user's behalf.
 */
export function refreshGoalReadyForAcceptance(
  repos: Repositories,
  goalId: string,
  now: string,
): boolean {
  const prereq = evaluateGoalPrerequisites(repos, goalId)
  if (!prereq.met) return false
  return repos.goals.updateIfStatus(goalId, 'ACTIVE', { status: 'PENDING_ACCEPTANCE', updatedAt: now })
}

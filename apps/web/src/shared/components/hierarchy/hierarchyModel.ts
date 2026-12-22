import type { GoalOverview } from '../../api/types'

export type HierarchyPhase = GoalOverview['phases'][number]
export type HierarchyTask = GoalOverview['tasks'][number]

export interface PhaseTaskGroup {
  phase: HierarchyPhase
  tasks: HierarchyTask[]
}

export interface HierarchyGroups {
  phaseGroups: PhaseTaskGroup[]
  unphasedTasks: HierarchyTask[]
  orphanTasks: HierarchyTask[]
}

function normalizePhaseId(phaseId: HierarchyTask['phaseId']): string | null {
  if (typeof phaseId !== 'string') return null
  const trimmed = phaseId.trim()
  return trimmed === '' ? null : trimmed
}

/**
 * Pure display grouping for Goal -> Phase -> Task.
 * - Keeps the server-provided phase order and task order.
 * - Groups tasks only by `phaseId` (never by `phaseName` or title).
 * - Tasks with a null/empty phaseId go to `unphasedTasks`.
 * - Tasks whose phaseId is not in the effective phase list go to `orphanTasks`.
 * - Duplicate phase/task IDs are de-duplicated defensively so nothing is counted twice.
 * - Never mutates the input arrays or objects.
 */
export function groupHierarchy(
  phases: readonly HierarchyPhase[],
  tasks: readonly HierarchyTask[],
): HierarchyGroups {
  const phaseGroups: PhaseTaskGroup[] = []
  const groupByPhaseId = new Map<string, PhaseTaskGroup>()

  for (const phase of phases) {
    if (!phase || typeof phase.id !== 'string' || phase.id.trim() === '') continue
    if (groupByPhaseId.has(phase.id)) continue
    const group: PhaseTaskGroup = { phase, tasks: [] }
    phaseGroups.push(group)
    groupByPhaseId.set(phase.id, group)
  }

  const unphasedTasks: HierarchyTask[] = []
  const orphanTasks: HierarchyTask[] = []
  const seenTaskIds = new Set<string>()

  for (const task of tasks) {
    if (!task) continue
    if (typeof task.id === 'string' && task.id !== '') {
      if (seenTaskIds.has(task.id)) continue
      seenTaskIds.add(task.id)
    }

    const phaseId = normalizePhaseId(task.phaseId)
    if (phaseId === null) {
      unphasedTasks.push(task)
      continue
    }

    const group = groupByPhaseId.get(phaseId)
    if (group) group.tasks.push(task)
    else orphanTasks.push(task)
  }

  return { phaseGroups, unphasedTasks, orphanTasks }
}

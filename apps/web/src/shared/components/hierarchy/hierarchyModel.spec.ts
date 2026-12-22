import { describe, expect, it } from 'vitest'
import { groupHierarchy, type HierarchyPhase, type HierarchyTask } from './hierarchyModel'

function makePhase(overrides: Partial<HierarchyPhase> & Pick<HierarchyPhase, 'id' | 'sequence'>): HierarchyPhase {
  const base: HierarchyPhase = {
    id: overrides.id,
    goalId: 'goal-1',
    name: `阶段 ${overrides.sequence}`,
    description: '',
    expectedResult: '',
    acceptanceCriteria: [],
    requiredEvidence: [],
    sequence: overrides.sequence,
    startDate: null,
    dueDate: null,
    status: 'NOT_STARTED',
    statusBeforeHold: null,
    createdAt: '2026-12-22T00:00:00.000Z',
    updatedAt: '2026-12-22T00:00:00.000Z',
    removedFromPlanAt: null,
    deletedAt: null,
    progress: { completedTasks: 0, totalTasks: 0 },
    latestAcceptance: null,
  }
  return { ...base, ...overrides }
}

function makeTask(overrides: Partial<HierarchyTask> & Pick<HierarchyTask, 'id' | 'phaseId'>): HierarchyTask {
  const base: HierarchyTask = {
    id: overrides.id,
    goalId: 'goal-1',
    phaseId: overrides.phaseId,
    title: `任务 ${overrides.id}`,
    description: '',
    completionCriteria: [],
    execution30: '',
    execution60: '',
    execution100: '',
    plannedDate: null,
    plannedTime: null,
    estimatedDuration: null,
    priority: 'MEDIUM',
    status: 'TODO',
    createdAt: '2026-12-22T00:00:00.000Z',
    updatedAt: '2026-12-22T00:00:00.000Z',
    removedFromPlanAt: null,
    deletedAt: null,
    phaseName: null,
    dependencyCount: 0,
  }
  return { ...base, ...overrides }
}

describe('groupHierarchy', () => {
  it('groups tasks into their matching phases and keeps server order', () => {
    const phases = [
      makePhase({ id: 'phase-2', name: '第二阶段', sequence: 2 }),
      makePhase({ id: 'phase-1', name: '第一阶段', sequence: 1 }),
    ]
    const tasks = [
      makeTask({ id: 'task-b', phaseId: 'phase-2', phaseName: '第二阶段' }),
      makeTask({ id: 'task-a', phaseId: 'phase-1', phaseName: '第一阶段' }),
      makeTask({ id: 'task-c', phaseId: 'phase-2', phaseName: '第二阶段' }),
    ]

    const result = groupHierarchy(phases, tasks)

    expect(result.phaseGroups.map((group) => group.phase.id)).toEqual(['phase-2', 'phase-1'])
    expect(result.phaseGroups[0]!.tasks.map((task) => task.id)).toEqual(['task-b', 'task-c'])
    expect(result.phaseGroups[1]!.tasks.map((task) => task.id)).toEqual(['task-a'])
    expect(result.unphasedTasks).toEqual([])
    expect(result.orphanTasks).toEqual([])
  })

  it('keeps unphased tasks separate even when the goal has phases', () => {
    const phases = [makePhase({ id: 'phase-1', sequence: 1 })]
    const tasks = [
      makeTask({ id: 'task-phased', phaseId: 'phase-1', phaseName: '阶段 1' }),
      makeTask({ id: 'task-unphased', phaseId: null }),
      makeTask({ id: 'task-empty-id', phaseId: '   ' }),
    ]

    const result = groupHierarchy(phases, tasks)

    expect(result.phaseGroups[0]!.tasks.map((task) => task.id)).toEqual(['task-phased'])
    expect(result.unphasedTasks.map((task) => task.id)).toEqual(['task-unphased', 'task-empty-id'])
    expect(result.orphanTasks).toEqual([])
  })

  it('keeps empty phases as groups', () => {
    const phases = [
      makePhase({ id: 'phase-1', sequence: 1 }),
      makePhase({ id: 'phase-empty', sequence: 2 }),
    ]
    const tasks = [makeTask({ id: 'task-a', phaseId: 'phase-1' })]

    const result = groupHierarchy(phases, tasks)

    expect(result.phaseGroups).toHaveLength(2)
    expect(result.phaseGroups[1]!.phase.id).toBe('phase-empty')
    expect(result.phaseGroups[1]!.tasks).toEqual([])
  })

  it('places tasks with unknown phaseId into orphanTasks without using phaseName', () => {
    const phases = [makePhase({ id: 'phase-1', name: '第一阶段', sequence: 1 })]
    const tasks = [
      makeTask({ id: 'task-orphan', phaseId: 'phase-deleted', phaseName: '第一阶段' }),
      makeTask({ id: 'task-unknown', phaseId: 'phase-missing', phaseName: null }),
    ]

    const result = groupHierarchy(phases, tasks)

    expect(result.phaseGroups[0]!.tasks).toEqual([])
    expect(result.unphasedTasks).toEqual([])
    expect(result.orphanTasks.map((task) => task.id)).toEqual(['task-orphan', 'task-unknown'])
  })

  it('handles goals without phases', () => {
    const tasks = [
      makeTask({ id: 'task-a', phaseId: null }),
      makeTask({ id: 'task-b', phaseId: null }),
    ]

    const result = groupHierarchy([], tasks)

    expect(result.phaseGroups).toEqual([])
    expect(result.unphasedTasks.map((task) => task.id)).toEqual(['task-a', 'task-b'])
    expect(result.orphanTasks).toEqual([])
  })

  it('assigns every task to exactly one group and preserves the total count', () => {
    const phases = [
      makePhase({ id: 'phase-1', sequence: 1 }),
      makePhase({ id: 'phase-2', sequence: 2 }),
    ]
    const tasks = [
      makeTask({ id: 'task-1', phaseId: 'phase-1' }),
      makeTask({ id: 'task-2', phaseId: 'phase-2' }),
      makeTask({ id: 'task-3', phaseId: null }),
      makeTask({ id: 'task-4', phaseId: 'phase-orphan' }),
      makeTask({ id: 'task-5', phaseId: 'phase-1' }),
    ]

    const result = groupHierarchy(phases, tasks)
    const groupedIds = [
      ...result.phaseGroups.flatMap((group) => group.tasks.map((task) => task.id)),
      ...result.unphasedTasks.map((task) => task.id),
      ...result.orphanTasks.map((task) => task.id),
    ]

    expect(groupedIds).toHaveLength(tasks.length)
    expect(new Set(groupedIds).size).toBe(tasks.length)
    expect(
      result.phaseGroups.reduce((total, group) => total + group.tasks.length, 0)
        + result.unphasedTasks.length
        + result.orphanTasks.length,
    ).toBe(tasks.length)
  })

  it('does not mutate the input arrays or task objects', () => {
    const phases = [makePhase({ id: 'phase-1', sequence: 1 })]
    const tasks = [makeTask({ id: 'task-1', phaseId: 'phase-1' })]
    const phasesSnapshot = JSON.parse(JSON.stringify(phases))
    const tasksSnapshot = JSON.parse(JSON.stringify(tasks))

    const result = groupHierarchy(phases, tasks)

    expect(phases).toEqual(phasesSnapshot)
    expect(tasks).toEqual(tasksSnapshot)
    expect(result.phaseGroups[0]!.tasks[0]).toBe(tasks[0])
    expect(phases).toHaveLength(1)
    expect(tasks).toHaveLength(1)
  })

  it('handles empty data and defensive duplicate ids', () => {
    expect(groupHierarchy([], [])).toEqual({ phaseGroups: [], unphasedTasks: [], orphanTasks: [] })

    const phases = [
      makePhase({ id: 'phase-1', sequence: 1 }),
      makePhase({ id: 'phase-1', sequence: 1, name: '重复阶段' }),
    ]
    const tasks = [
      makeTask({ id: 'task-1', phaseId: 'phase-1' }),
      makeTask({ id: 'task-1', phaseId: 'phase-1' }),
      makeTask({ id: 'task-2', phaseId: null }),
    ]

    const result = groupHierarchy(phases, tasks)
    const groupedIds = [
      ...result.phaseGroups.flatMap((group) => group.tasks.map((task) => task.id)),
      ...result.unphasedTasks.map((task) => task.id),
      ...result.orphanTasks.map((task) => task.id),
    ]

    expect(result.phaseGroups).toHaveLength(1)
    expect(result.phaseGroups[0]!.tasks.map((task) => task.id)).toEqual(['task-1'])
    expect(groupedIds).toEqual(['task-1', 'task-2'])
    expect(new Set(groupedIds).size).toBe(groupedIds.length)
  })
})

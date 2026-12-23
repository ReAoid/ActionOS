import { describe, expect, it } from 'vitest'
import type {
  ExecutionRecordItem,
  GoalListItem,
  ScheduleResponse,
} from '../../shared/api/types'
import {
  buildNextActionCandidates,
  deriveOverviewSummary,
  getPendingAcceptancePhaseEntries,
  getTodayBlockedRecords,
  pickNextAction,
  type GoalGroupSummaryInput,
} from './overviewModel'

function makeGoal(overrides: Partial<GoalListItem> = {}): GoalListItem {
  return {
    id: 'goal-1',
    title: '目标一',
    description: '描述',
    expectedResult: '结果',
    completionCriteria: ['标准'],
    startDate: null,
    dueDate: null,
    priority: 'MEDIUM',
    status: 'ACTIVE',
    createdAt: '2026-12-01T00:00:00.000Z',
    updatedAt: '2026-12-01T00:00:00.000Z',
    deletedAt: null,
    hasPhases: true,
    phaseCount: 1,
    acceptedPhaseCount: 0,
    currentPhase: { id: 'phase-1', name: '阶段一', sequence: 1, status: 'ACTIVE' },
    taskCount: 1,
    completedTaskCount: 0,
    ...overrides,
  }
}

function makeRecord(overrides: Partial<ExecutionRecordItem> = {}): ExecutionRecordItem {
  return {
    id: 'record-1',
    taskId: 'task-1',
    planVersionId: 'version-1',
    plannedDate: '2026-12-22',
    actualDate: null,
    recordDate: '2026-12-22',
    result: null,
    actualContent: null,
    blocker: null,
    note: null,
    status: 'PENDING',
    taskSnapshot: {
      id: 'task-1',
      goalId: 'goal-1',
      phaseId: 'phase-1',
      title: '任务一',
      description: '任务描述',
      completionCriteria: ['完成'],
      execution30: '30',
      execution60: '60',
      execution100: '100',
    },
    source: 'PLANNED',
    createdAt: '2026-12-22T00:00:00.000Z',
    updatedAt: '2026-12-22T00:00:00.000Z',
    deletedAt: null,
    taskTitle: '任务一',
    taskStatus: 'IN_PROGRESS',
    taskPriority: 'MEDIUM',
    taskExecution30: '30',
    taskExecution60: '60',
    taskExecution100: '100',
    taskCompletionCriteria: ['完成'],
    taskPlannedDate: '2026-12-22',
    taskPlannedTime: '09:00',
    taskEstimatedDuration: 30,
    taskRemovedFromPlanAt: null,
    taskDeletedAt: null,
    goalId: 'goal-1',
    goalTitle: '目标一',
    goalStatus: 'ACTIVE',
    goalAvailable: true,
    phaseId: 'phase-1',
    phaseName: '阶段一',
    phaseStatus: 'ACTIVE',
    phaseSequence: 1,
    phaseAvailable: true,
    ...overrides,
  }
}

function makeSchedule(
  items: ExecutionRecordItem[],
  overrides: Partial<ScheduleResponse> = {},
): ScheduleResponse {
  const pending = items.filter((item) => item.status === 'PENDING').length
  return {
    date: '2026-12-22',
    timeZone: 'Asia/Hong_Kong',
    items,
    pendingCount: pending,
    confirmedCount: items.length - pending,
    pendingRecordIds: items.filter((item) => item.status === 'PENDING').map((item) => item.id),
    focusRecordId: null,
    counts: {
      total: items.length,
      pending,
      confirmed: items.length - pending,
      blockedZero: items.filter((item) => item.result === 0).length,
      notExecuted: items.filter((item) => item.result === 'NOT_EXECUTED').length,
      achieved: items.filter((item) => typeof item.result === 'number' && item.result > 0).length,
    },
    ...overrides,
  }
}

function group(overrides: Partial<GoalGroupSummaryInput> = {}): GoalGroupSummaryInput {
  return { items: [], total: 0, loading: false, error: '', ...overrides }
}

describe('Overview 统计口径', () => {
  it('活跃目标使用服务端 pagination.total，而不是当前页条数', () => {
    const summary = deriveOverviewSummary({
      goalGroups: {
        ACTIVE: group({ items: [makeGoal()], total: 12 }),
        PENDING_ACCEPTANCE: group(),
        ON_HOLD: group(),
      },
      pendingRecordsTotal: 9,
      pendingRecordsLoading: false,
      pendingRecordsError: '',
      schedule: makeSchedule([]),
      scheduleLoading: false,
      scheduleError: '',
      today: '2026-12-22',
    })

    expect(summary.activeGoalCount).toBe(12)
    expect(summary.pendingRecordCount).toBe(9)
    expect(summary.pendingAcceptanceGoalCount).toBe(0)
    expect(summary.pendingItemCount).toBe(9)
    expect(summary.loadedGoalCount).toBe(1)
    expect(summary.goalTotalCount).toBe(12)
    expect(summary.goalScopePartial).toBe(true)
  })

  it('进行中阶段与待验收阶段只统计已加载目标中的真实 currentPhase 状态', () => {
    const goals = [
      makeGoal({ id: 'g1', currentPhase: { id: 'p1', name: '阶段一', sequence: 1, status: 'ACTIVE' } }),
      makeGoal({
        id: 'g2',
        status: 'ON_HOLD',
        currentPhase: { id: 'p2', name: '阶段二', sequence: 2, status: 'ACTIVE' },
      }),
      makeGoal({
        id: 'g3',
        currentPhase: { id: 'p3', name: '阶段三', sequence: 3, status: 'PENDING_ACCEPTANCE' },
      }),
      makeGoal({ id: 'g4', currentPhase: null, hasPhases: false }),
    ]

    const summary = deriveOverviewSummary({
      goalGroups: {
        ACTIVE: group({ items: goals.slice(0, 1), total: 1 }),
        PENDING_ACCEPTANCE: group(),
        ON_HOLD: group({ items: goals.slice(1, 2), total: 1 }),
      },
      pendingRecordsTotal: 0,
      pendingRecordsLoading: false,
      pendingRecordsError: '',
      schedule: makeSchedule([]),
      scheduleLoading: false,
      scheduleError: '',
      today: '2026-12-22',
    })

    // 仅已加载的 g1/g2 参与阶段统计，g3/g4 不在加载集合中。
    expect(summary.inProgressPhaseCount).toBe(2)
    expect(summary.pendingAcceptancePhaseCount).toBe(0)
    expect(summary.pendingAcceptanceGoalCount).toBe(0)
    expect(summary.pendingItemCount).toBe(0)
    expect(summary.loadedGoalCount).toBe(2)

    const entries = getPendingAcceptancePhaseEntries(goals)
    expect(entries).toHaveLength(1)
    expect(entries[0]!.goal.id).toBe('g3')
    expect(entries[0]!.phase.status).toBe('PENDING_ACCEPTANCE')
  })

  it('任一目标分组失败或加载中时，阶段统计返回 null 而不是 0', () => {
    const summary = deriveOverviewSummary({
      goalGroups: {
        ACTIVE: group({ items: [makeGoal()], total: 1 }),
        PENDING_ACCEPTANCE: group({ loading: true, total: null }),
        ON_HOLD: group({ error: '网络失败', total: null }),
      },
      pendingRecordsTotal: null,
      pendingRecordsLoading: false,
      pendingRecordsError: '记录失败',
      schedule: null,
      scheduleLoading: false,
      scheduleError: '日程失败',
      today: '2026-12-22',
    })

    expect(summary.inProgressPhaseCount).toBeNull()
    expect(summary.pendingAcceptancePhaseCount).toBeNull()
    expect(summary.pendingRecordCount).toBeNull()
    expect(summary.pendingAcceptanceGoalCount).toBeNull()
    expect(summary.pendingItemCount).toBeNull()
    expect(summary.todayBlockedCount).toBeNull()
    expect(summary.activeGoalCount).toBe(1)
    expect(summary.goalScopePartial).toBe(false)
  })

  it('今日阻塞只统计今日 + 0% + CONFIRMED，排除 PENDING、未执行与历史日期', () => {
    const items = [
      makeRecord({ id: 'blocked', status: 'CONFIRMED', result: 0, recordDate: '2026-12-22' }),
      makeRecord({ id: 'pending-zero', status: 'PENDING', result: 0, recordDate: '2026-12-22' }),
      makeRecord({ id: 'not-executed', status: 'CONFIRMED', result: 'NOT_EXECUTED', recordDate: '2026-12-22' }),
      makeRecord({ id: 'history', status: 'CONFIRMED', result: 0, recordDate: '2026-12-21' }),
      makeRecord({ id: 'achieved', status: 'CONFIRMED', result: 100, recordDate: '2026-12-22' }),
    ]
    const schedule = makeSchedule(items)

    const blocked = getTodayBlockedRecords(schedule, '2026-12-22')
    expect(blocked.map((item) => item.id)).toEqual(['blocked'])

    const summary = deriveOverviewSummary({
      goalGroups: {
        ACTIVE: group(),
        PENDING_ACCEPTANCE: group(),
        ON_HOLD: group(),
      },
      pendingRecordsTotal: 0,
      pendingRecordsLoading: false,
      pendingRecordsError: '',
      schedule,
      scheduleLoading: false,
      scheduleError: '',
      today: '2026-12-22',
    })
    expect(summary.todayBlockedCount).toBe(1)
    expect(summary.pendingItemCount).toBe(0)
  })

  it('待处理事项汇总全部 PENDING 记录 total 与待验收目标 total，任一来源不可用则整体不可用', () => {
    const input = (overrides: {
      pendingRecordsTotal?: number | null
      pendingRecordsLoading?: boolean
      pendingRecordsError?: string
      pendingAcceptance?: Partial<GoalGroupSummaryInput>
    } = {}) => ({
      goalGroups: {
        ACTIVE: group(),
        PENDING_ACCEPTANCE: group({
          items: [
            makeGoal({
              id: 'g-acceptance',
              status: 'PENDING_ACCEPTANCE',
              currentPhase: { id: 'p-acceptance', name: '验收阶段', sequence: 1, status: 'PENDING_ACCEPTANCE' },
            }),
          ],
          total: 3,
          ...overrides.pendingAcceptance,
        }),
        ON_HOLD: group(),
      },
      pendingRecordsTotal:
        'pendingRecordsTotal' in overrides ? (overrides.pendingRecordsTotal ?? null) : 5,
      pendingRecordsLoading: overrides.pendingRecordsLoading ?? false,
      pendingRecordsError: overrides.pendingRecordsError ?? '',
      schedule: makeSchedule([]),
      scheduleLoading: false,
      scheduleError: '',
      today: '2026-12-22',
    })

    const ready = deriveOverviewSummary(input())
    expect(ready.pendingRecordCount).toBe(5)
    expect(ready.pendingAcceptanceGoalCount).toBe(3)
    expect(ready.pendingItemCount).toBe(8)

    // 两个来源都是真实 0 时，合计是 0 而不是不可用。
    const zero = deriveOverviewSummary(
      input({ pendingRecordsTotal: 0, pendingAcceptance: { total: 0 } }),
    )
    expect(zero.pendingItemCount).toBe(0)

    expect(deriveOverviewSummary(input({ pendingRecordsLoading: true })).pendingItemCount).toBeNull()
    expect(deriveOverviewSummary(input({ pendingRecordsError: '记录失败' })).pendingItemCount).toBeNull()
    expect(deriveOverviewSummary(input({ pendingRecordsTotal: null })).pendingItemCount).toBeNull()
    expect(
      deriveOverviewSummary(input({ pendingAcceptance: { loading: true, total: null } })).pendingItemCount,
    ).toBeNull()
    expect(
      deriveOverviewSummary(input({ pendingAcceptance: { error: '目标失败', total: null } })).pendingItemCount,
    ).toBeNull()
    expect(
      deriveOverviewSummary(input({ pendingAcceptance: { total: null } })).pendingItemCount,
    ).toBeNull()
  })
})

describe('下一步行动推荐', () => {
  const today = '2026-12-22'
  const activeGoal = makeGoal({
    id: 'goal-active',
    title: '高优先级目标',
    priority: 'HIGH',
    status: 'ACTIVE',
    dueDate: today,
    currentPhase: { id: 'phase-active', name: '执行阶段', sequence: 1, status: 'ACTIVE' },
  })

  it('只从可执行任务中推荐，理由全部来自真实字段', () => {
    const executable = makeRecord({
      id: 'r-exec',
      taskId: 'task-exec',
      taskTitle: '可执行任务',
      taskStatus: 'IN_PROGRESS',
      taskPriority: 'HIGH',
      goalId: activeGoal.id,
      goalTitle: activeGoal.title,
      goalStatus: 'ACTIVE',
      phaseId: 'phase-active',
      phaseName: '执行阶段',
      phaseStatus: 'ACTIVE',
      recordDate: today,
      taskPlannedDate: today,
    })
    const schedule = makeSchedule([
      executable,
      makeRecord({
        id: 'r-paused-task',
        taskId: 'task-paused',
        taskTitle: '暂停任务',
        taskStatus: 'PAUSED',
        goalId: activeGoal.id,
      }),
      makeRecord({
        id: 'r-completed',
        taskId: 'task-done',
        taskTitle: '已完成任务',
        taskStatus: 'COMPLETED',
        goalId: activeGoal.id,
      }),
      makeRecord({
        id: 'r-not-active-phase',
        taskId: 'task-not-started',
        taskTitle: '未开始阶段任务',
        goalId: activeGoal.id,
        phaseStatus: 'NOT_STARTED',
      }),
      makeRecord({
        id: 'r-removed',
        taskId: 'task-removed',
        taskTitle: '移出计划任务',
        goalId: activeGoal.id,
        taskRemovedFromPlanAt: '2026-12-20T00:00:00.000Z',
      }),
    ])

    const before = JSON.stringify({ schedule, activeGoal })
    const candidates = buildNextActionCandidates({
      goals: [activeGoal],
      pendingRecords: [executable],
      schedule,
      today,
    })
    expect(JSON.stringify({ schedule, activeGoal })).toBe(before)

    expect(candidates).toHaveLength(1)
    const recommendation = candidates[0]!
    expect(recommendation.taskId).toBe('task-exec')
    expect(recommendation.goalTitle).toBe(activeGoal.title)
    expect(recommendation.phaseName).toBe('执行阶段')
    expect(recommendation.source).toBe('BOTH')
    expect(recommendation.reasons).toContain('今天有等待确认的执行安排')
    expect(recommendation.reasons).toContain('所属目标优先级较高')
    expect(recommendation.reasons).toContain('任务优先级较高')
    expect(recommendation.reasons).toContain('任务正在进行中')
    expect(recommendation.reasons).toContain('所属阶段正在进行中')
    expect(recommendation.reasons).toContain('所属目标今天截止')
  })

  it('忽略推荐后选择下一个候选，全部忽略后没有推荐', () => {
    const candidates = buildNextActionCandidates({
      goals: [activeGoal],
      pendingRecords: [],
      schedule: makeSchedule([
        makeRecord({
          id: 'r-1',
          taskId: 'task-high',
          taskTitle: '高优先级任务',
          taskPriority: 'HIGH',
          goalId: activeGoal.id,
          goalStatus: 'ACTIVE',
          phaseId: 'phase-active',
          phaseName: '执行阶段',
          phaseStatus: 'ACTIVE',
          taskPlannedTime: '09:00',
        }),
        makeRecord({
          id: 'r-2',
          taskId: 'task-low',
          taskTitle: '低优先级任务',
          taskPriority: 'LOW',
          goalId: activeGoal.id,
          goalStatus: 'ACTIVE',
          phaseId: 'phase-active',
          phaseName: '执行阶段',
          phaseStatus: 'ACTIVE',
          taskPlannedTime: '10:00',
        }),
      ]),
      today,
    })

    expect(candidates.map((item) => item.taskId)).toEqual(['task-high', 'task-low'])
    expect(pickNextAction(candidates, new Set())?.taskId).toBe('task-high')
    expect(pickNextAction(candidates, new Set(['task-high']))?.taskId).toBe('task-low')
    expect(pickNextAction(candidates, new Set(['task-high', 'task-low']))).toBeNull()
  })

  it('目标不在已加载列表、非进行中目标或无阶段任务未满足执行条件时不推荐', () => {
    const onHoldGoal = makeGoal({ id: 'goal-hold', status: 'ON_HOLD', title: '暂停目标' })
    const noPhaseGoal = makeGoal({
      id: 'goal-no-phase',
      title: '无阶段目标',
      priority: 'MEDIUM',
      status: 'ACTIVE',
      hasPhases: false,
      phaseCount: 0,
      currentPhase: null,
    })
    const candidates = buildNextActionCandidates({
      goals: [onHoldGoal, noPhaseGoal],
      pendingRecords: [],
      schedule: makeSchedule([
        makeRecord({
          id: 'r-hold',
          taskId: 'task-hold',
          goalId: 'goal-hold',
          goalStatus: 'ON_HOLD',
          phaseId: null,
          phaseName: null,
          phaseStatus: null,
        }),
        makeRecord({
          id: 'r-unknown-goal',
          taskId: 'task-unknown',
          goalId: 'goal-missing',
          goalStatus: 'ACTIVE',
        }),
        makeRecord({
          id: 'r-no-phase',
          taskId: 'task-no-phase',
          taskTitle: '无阶段可执行任务',
          goalId: 'goal-no-phase',
          goalStatus: 'ACTIVE',
          phaseId: null,
          phaseName: null,
          phaseStatus: null,
          taskStatus: 'TODO',
          taskPriority: 'MEDIUM',
        }),
      ]),
      today,
    })

    expect(candidates.map((item) => item.taskId)).toEqual(['task-no-phase'])
    expect(candidates[0]!.reasons).not.toContain('所属阶段正在进行中')
  })
})

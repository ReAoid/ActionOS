import { describe, expect, it } from 'vitest'
import type { ExecutionResult, RecordStatus } from '@actionos/shared'
import type { ExecutionRecordItem, ScheduleResponse } from '../../shared/api/types'
import {
  aggregateTodayGoals,
  applyConfirmedRecord,
  EMPTY_COMPLETION_CRITERIA_TEXT,
  getCompletionCriteriaLabel,
  getCompletionCriteriaSummary,
  getGoalDisplayName,
  getGoalLinkState,
  getPhaseDisplayName,
  getPhaseLinkState,
  isValidIsoDate,
  partitionTodayRecords,
  resolveTodayFocusRecord,
  summarizeCompletionCriteria,
} from './todayModel'

function makeRecord(overrides: Partial<ExecutionRecordItem> = {}): ExecutionRecordItem {
  return {
    id: 'record-1',
    taskId: 'task-1',
    planVersionId: 'version-1',
    plannedDate: '2026-12-23',
    actualDate: null,
    recordDate: '2026-12-23',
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
      description: '',
      completionCriteria: ['记录时标准一', '记录时标准二'],
      execution30: '30',
      execution60: '60',
      execution100: '100',
    },
    source: 'PLANNED',
    createdAt: '2026-12-23T00:00:00.000Z',
    updatedAt: '2026-12-23T00:00:00.000Z',
    deletedAt: null,
    taskTitle: '任务一',
    taskStatus: 'TODO',
    taskPriority: 'MEDIUM',
    taskExecution30: '30',
    taskExecution60: '60',
    taskExecution100: '100',
    taskCompletionCriteria: ['当前标准一', '当前标准二'],
    taskPlannedDate: '2026-12-23',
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

function confirmed(
  id: string,
  result: ExecutionResult,
  overrides: Partial<ExecutionRecordItem> = {},
): ExecutionRecordItem {
  return makeRecord({
    id,
    status: 'CONFIRMED' as RecordStatus,
    result,
    recordDate: '2026-12-23',
    actualDate: result === 'NOT_EXECUTED' ? null : '2026-12-23',
    ...overrides,
  })
}

function makeSchedule(items: ExecutionRecordItem[], overrides: Partial<ScheduleResponse> = {}): ScheduleResponse {
  const pending = items.filter((item) => item.status === 'PENDING')
  return {
    date: '2026-12-23',
    timeZone: 'Asia/Hong_Kong',
    items,
    pendingCount: pending.length,
    confirmedCount: items.length - pending.length,
    pendingRecordIds: pending.map((item) => item.id),
    focusRecordId: pending[0]?.id ?? null,
    counts: {
      total: items.length,
      pending: pending.length,
      confirmed: items.length - pending.length,
      blockedZero: items.filter((item) => item.result === 0).length,
      notExecuted: items.filter((item) => item.result === 'NOT_EXECUTED').length,
      achieved: items.filter((item) => typeof item.result === 'number' && item.result > 0).length,
    },
    ...overrides,
  }
}

describe('Today 主列表三组分区', () => {
  it('PENDING、0%、30/60/100 与 NOT_EXECUTED 三组互斥、无重无漏且顺序固定', () => {
    const items = [
      confirmed('confirmed-100', 100),
      makeRecord({ id: 'pending-1' }),
      confirmed('blocked-0', 0),
      confirmed('confirmed-30', 30),
      confirmed('confirmed-60', 60),
      confirmed('confirmed-not-executed', 'NOT_EXECUTED'),
      makeRecord({ id: 'pending-2' }),
      confirmed('blocked-0-b', 0),
    ]

    const groups = partitionTodayRecords(items)

    expect(groups.pending.map((item) => item.id)).toEqual(['pending-1', 'pending-2'])
    expect(groups.blocked.map((item) => item.id)).toEqual(['blocked-0', 'blocked-0-b'])
    expect(groups.otherConfirmed.map((item) => item.id)).toEqual([
      'confirmed-100',
      'confirmed-30',
      'confirmed-60',
      'confirmed-not-executed',
    ])

    const allIds = [...groups.pending, ...groups.blocked, ...groups.otherConfirmed].map((item) => item.id)
    expect(allIds).toHaveLength(items.length)
    expect(new Set(allIds).size).toBe(items.length)
    // 主列表顺序：待确认 → 0% 受阻 → 其他已确认；NOT_EXECUTED 属于其他已确认。
    expect(allIds).toEqual([
      'pending-1',
      'pending-2',
      'blocked-0',
      'blocked-0-b',
      'confirmed-100',
      'confirmed-30',
      'confirmed-60',
      'confirmed-not-executed',
    ])
    expect(groups.otherConfirmed.some((item) => item.result === 'NOT_EXECUTED')).toBe(true)
    expect(groups.blocked.some((item) => item.result === 'NOT_EXECUTED')).toBe(false)
  })

  it('空列表与 null 输入返回空分组', () => {
    expect(partitionTodayRecords(null)).toEqual({ pending: [], blocked: [], otherConfirmed: [] })
    expect(partitionTodayRecords(undefined)).toEqual({ pending: [], blocked: [], otherConfirmed: [] })
    expect(partitionTodayRecords([])).toEqual({ pending: [], blocked: [], otherConfirmed: [] })
  })
})

describe('Today 完成标准摘要', () => {
  it('PENDING 使用当前完成标准，CONFIRMED 使用记录时快照标准', () => {
    const pending = makeRecord({ taskCompletionCriteria: ['当前标准 A'], taskSnapshot: { ...makeRecord().taskSnapshot, completionCriteria: ['快照标准 A'] } })
    const done = confirmed('done', 100, { taskCompletionCriteria: ['当前标准 A'], taskSnapshot: { ...makeRecord().taskSnapshot, completionCriteria: ['快照标准 A'] } })

    const pendingSummary = getCompletionCriteriaSummary(pending)
    expect(pendingSummary.label).toBe('当前完成标准')
    expect(pendingSummary.text).toBe('当前标准 A')

    const confirmedSummary = getCompletionCriteriaSummary(done)
    expect(confirmedSummary.label).toBe('记录时完成标准')
    expect(confirmedSummary.text).toBe('快照标准 A')
    expect(confirmedSummary.text).not.toContain('当前标准 A')
    expect(getCompletionCriteriaLabel(pending)).toBe('当前完成标准')
    expect(getCompletionCriteriaLabel(done)).toBe('记录时完成标准')
  })

  it('清理空项和空白项后用分号连接；空数组显示未设置完成标准', () => {
    const record = makeRecord({
      taskCompletionCriteria: ['  第一项  ', '', '   ', '第二项', '\n第三项\n'],
    })
    const summary = getCompletionCriteriaSummary(record)
    expect(summary.text).toBe('第一项；第二项；第三项')
    expect(summary.empty).toBe(false)
    expect(summary.truncated).toBe(false)

    const empty = summarizeCompletionCriteria([])
    expect(empty).toEqual({
      fullText: '',
      text: EMPTY_COMPLETION_CRITERIA_TEXT,
      empty: true,
      truncated: false,
    })
    expect(getCompletionCriteriaSummary(makeRecord({ taskCompletionCriteria: ['', '   '] })).text).toBe(
      EMPTY_COMPLETION_CRITERIA_TEXT,
    )
    expect(
      getCompletionCriteriaSummary(confirmed('empty-snapshot', 100, { taskSnapshot: { ...makeRecord().taskSnapshot, completionCriteria: [] } })).text,
    ).toBe(EMPTY_COMPLETION_CRITERIA_TEXT)
  })

  it('多标准超长文本按长度截断并追加省略号，完整文本保留在 fullText', () => {
    const long = ['标准一'.repeat(10), '标准二'.repeat(10)]
    const summary = summarizeCompletionCriteria(long, 20)
    expect(summary.truncated).toBe(true)
    expect(summary.text).toHaveLength(21)
    expect(summary.text.endsWith('…')).toBe(true)
    expect(summary.fullText).toBe(`${long[0]}；${long[1]}`)
    expect(summary.fullText.startsWith(summary.text.slice(0, -1))).toBe(true)

    const exact = summarizeCompletionCriteria(['恰好十个字符的文本呀'], 10)
    expect(exact.truncated).toBe(false)
    expect(exact.text).toBe('恰好十个字符的文本呀')
  })
})

describe('Today 目标聚合', () => {
  it('按 phaseId 去重并保持首次出现顺序；首条无阶段不遮蔽后续阶段；同时保留无阶段', () => {
    const items = [
      makeRecord({ id: 'r1', goalId: 'goal-a', goalTitle: '目标 A', phaseId: null, phaseName: null, phaseAvailable: null }),
      makeRecord({ id: 'r2', goalId: 'goal-a', goalTitle: '目标 A', phaseId: 'phase-a', phaseName: '阶段 A' }),
      makeRecord({ id: 'r3', goalId: 'goal-a', goalTitle: '目标 A', phaseId: 'phase-b', phaseName: '阶段 B' }),
      makeRecord({ id: 'r4', goalId: 'goal-a', goalTitle: '目标 A', phaseId: 'phase-a', phaseName: '阶段 A' }),
      makeRecord({ id: 'r5', goalId: 'goal-a', goalTitle: '目标 A', phaseId: null, phaseName: null, phaseAvailable: null }),
    ]

    const summaries = aggregateTodayGoals(items)
    expect(summaries).toHaveLength(1)
    const goal = summaries[0]!
    expect(goal.id).toBe('goal-a')
    expect(goal.count).toBe(5)
    expect(goal.hasUnphased).toBe(true)
    expect(goal.phases.map((phase) => phase.id)).toEqual(['phase-a', 'phase-b'])
    expect(goal.phases.map((phase) => phase.name)).toEqual(['阶段 A', '阶段 B'])
    expect(goal.available).toBe(true)
  })

  it('超过 5 个目标也不静默丢弃', () => {
    const items = Array.from({ length: 8 }, (_, index) =>
      makeRecord({ id: `r-${index}`, goalId: `goal-${index}`, goalTitle: `目标 ${index}` }),
    )
    const summaries = aggregateTodayGoals(items)
    expect(summaries).toHaveLength(8)
    expect(summaries.map((goal) => goal.id)).toEqual(Array.from({ length: 8 }, (_, index) => `goal-${index}`))
  })

  it('目标/阶段可用性降级到聚合结果：软删除的目标与阶段保持名称但不可链接', () => {
    const items = [
      makeRecord({ id: 'available', goalId: 'goal-available', phaseId: 'phase-available', phaseAvailable: true }),
      makeRecord({
        id: 'phase-deleted',
        goalId: 'goal-phase-deleted',
        goalTitle: '阶段被删目标',
        phaseId: 'phase-deleted',
        phaseName: '被删阶段',
        phaseAvailable: false,
      }),
      makeRecord({
        id: 'goal-deleted',
        goalId: 'goal-deleted',
        goalTitle: '被删目标',
        phaseId: 'phase-under-deleted-goal',
        phaseName: '被删目标下的阶段',
        goalAvailable: false,
        phaseAvailable: false,
      }),
    ]

    const summaries = aggregateTodayGoals(items)
    expect(summaries.find((goal) => goal.id === 'goal-available')).toMatchObject({
      available: true,
      phases: [{ id: 'phase-available', available: true }],
    })
    expect(summaries.find((goal) => goal.id === 'goal-phase-deleted')).toMatchObject({
      available: true,
      phases: [{ id: 'phase-deleted', name: '被删阶段', available: false }],
    })
    const deletedGoal = summaries.find((goal) => goal.id === 'goal-deleted')!
    expect(deletedGoal.available).toBe(false)
    expect(deletedGoal.phases[0]).toMatchObject({
      id: 'phase-under-deleted-goal',
      name: '被删目标下的阶段',
      available: false,
    })
  })

  it('phaseId 为空但 phaseAvailable=false 的悬空关系不当成正常无阶段', () => {
    const items = [
      makeRecord({
        id: 'dangling',
        goalId: 'goal-dangling',
        goalTitle: '悬空阶段目标',
        phaseId: null,
        phaseName: null,
        phaseAvailable: false,
      }),
    ]
    const summaries = aggregateTodayGoals(items)
    expect(summaries).toHaveLength(1)
    expect(summaries[0]!.hasUnphased).toBe(false)
    expect(summaries[0]!.hasAnomalousPhase).toBe(true)
    expect(summaries[0]!.phases).toEqual([])
  })
})

describe('Today focusRecordId 异常与链接降级', () => {
  it('focusRecordId 为空、不存在或指向非 PENDING 记录时不返回可确认焦点', () => {
    const pending = makeRecord({ id: 'pending' })
    const blocked = confirmed('blocked', 0)
    const done = confirmed('done', 100)
    const items = [pending, blocked, done]

    expect(resolveTodayFocusRecord(items, null)).toBeNull()
    expect(resolveTodayFocusRecord(items, undefined)).toBeNull()
    expect(resolveTodayFocusRecord(items, 'missing')).toBeNull()
    expect(resolveTodayFocusRecord(items, 'blocked')).toBeNull()
    expect(resolveTodayFocusRecord(items, 'done')).toBeNull()
    expect(resolveTodayFocusRecord(items, 'pending')).toBe(pending)
    expect(resolveTodayFocusRecord(null, 'pending')).toBeNull()
  })

  it('Goal / Phase 正常、无阶段、移出后不可用场景的链接状态与原因', () => {
    const normal = makeRecord()
    expect(getGoalLinkState(normal)).toEqual({ available: true, note: '' })
    expect(getPhaseLinkState(normal)).toEqual({ hasPhase: true, available: true, note: '' })
    expect(getGoalDisplayName(normal)).toBe('目标一')
    expect(getPhaseDisplayName(normal)).toBe('阶段一')

    const unphased = makeRecord({ phaseId: null, phaseName: null, phaseAvailable: null })
    expect(getPhaseLinkState(unphased)).toEqual({ hasPhase: false, available: false, note: '' })
    expect(getPhaseDisplayName(unphased)).toBe('无阶段')

    // 契约异常：没有 phaseId 却明确 phaseAvailable=false，不能显示为“无阶段”或生成链接。
    const dangling = makeRecord({ phaseId: null, phaseName: null, phaseAvailable: false })
    expect(getPhaseLinkState(dangling)).toEqual({
      hasPhase: true,
      available: false,
      note: '阶段关系异常，无法确认当前阶段',
    })
    expect(getPhaseDisplayName(dangling)).toBe('阶段信息异常')

    const phaseDeleted = makeRecord({ phaseAvailable: false })
    expect(getGoalLinkState(phaseDeleted).available).toBe(true)
    const phaseState = getPhaseLinkState(phaseDeleted)
    expect(phaseState).toEqual({ hasPhase: true, available: false, note: '所属阶段不可访问' })
    expect(getPhaseDisplayName(phaseDeleted)).toBe('阶段一')

    const goalDeleted = makeRecord({ goalAvailable: false, phaseAvailable: false })
    expect(getGoalLinkState(goalDeleted)).toEqual({ available: false, note: '目标不可用' })
    expect(getGoalDisplayName(goalDeleted)).toBe('目标一')
    const goalDeletedPhase = getPhaseLinkState(goalDeleted)
    expect(goalDeletedPhase.available).toBe(false)
    expect(goalDeletedPhase.note).toBe('所属阶段不可访问')
    expect(getPhaseDisplayName(goalDeleted)).toBe('阶段一')
  })
})

describe('确认成功后的先行合并与日期校验', () => {
  it('recordDate 仍为当前日期时用弹窗返回的完整记录替换，并保留原顺序', () => {
    const pending = makeRecord({ id: 'target' })
    const other = makeRecord({ id: 'other' })
    const schedule = makeSchedule([pending, other])
    const updated = confirmed('target', 100, {
      taskTitle: '弹窗返回的新标题',
      actualContent: '弹窗返回的完整内容',
      taskCompletionCriteria: ['与快照不同的当前标准'],
    })

    const next = applyConfirmedRecord(schedule, updated)
    expect(next.items.map((item) => item.id)).toEqual(['target', 'other'])
    expect(next.items[0]).toBe(updated)
    expect(next.items[0]!.taskTitle).toBe('弹窗返回的新标题')
    expect(next.items[0]!.status).toBe('CONFIRMED')
    // 不复制服务端统计口径，counts 与 focusRecordId 等刷新后收敛。
    expect(next.counts).toEqual(schedule.counts)
    expect(next.focusRecordId).toBe(schedule.focusRecordId)
  })

  it('actualDate 跨日后 recordDate 改变，记录从当前日期移除；未知记录不变', () => {
    const schedule = makeSchedule([makeRecord({ id: 'target' }), makeRecord({ id: 'other' })])
    const moved = confirmed('target', 60, { actualDate: '2026-12-22', recordDate: '2026-12-22' })

    const next = applyConfirmedRecord(schedule, moved)
    expect(next.items.map((item) => item.id)).toEqual(['other'])

    const unknown = confirmed('not-in-schedule', 60)
    expect(applyConfirmedRecord(schedule, unknown)).toBe(schedule)
  })

  it('isValidIsoDate 只接受真实存在的 ISO 日期；空值与非法值不通过', () => {
    expect(isValidIsoDate('2026-12-23')).toBe(true)
    expect(isValidIsoDate('2028-02-29')).toBe(true)
    expect(isValidIsoDate('')).toBe(false)
    expect(isValidIsoDate(null)).toBe(false)
    expect(isValidIsoDate(undefined)).toBe(false)
    expect(isValidIsoDate('2026-02-30')).toBe(false)
    expect(isValidIsoDate('2027-02-29')).toBe(false)
    expect(isValidIsoDate('2026-13-01')).toBe(false)
    expect(isValidIsoDate('2026-00-10')).toBe(false)
    expect(isValidIsoDate('2026-1-2')).toBe(false)
    expect(isValidIsoDate('not-a-date')).toBe(false)
    expect(isValidIsoDate('2026-12-23T00:00:00.000Z')).toBe(false)
  })
})

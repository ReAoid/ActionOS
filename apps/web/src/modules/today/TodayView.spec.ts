import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { nextTick } from 'vue'
import { createMemoryHistory, createRouter } from 'vue-router'
import type { ExecutionResult, RecordStatus } from '@actionos/shared'
import { api, type ApiResult } from '../../shared/api/client'
import type { ExecutionRecordItem, ScheduleResponse } from '../../shared/api/types'
import ExecutionConfirmModal from '../records/ExecutionConfirmModal.vue'
import TodayView from './TodayView.vue'

vi.mock('../../shared/api/client', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../shared/api/client')>()
  return {
    ...actual,
    api: {
      ...actual.api,
      get: vi.fn(),
      post: vi.fn(),
    },
  }
})

const getMock = vi.mocked(api.get)
const postMock = vi.mocked(api.post)

const TODAY = '2026-12-23'
const TOMORROW = '2026-12-24'

interface CapturedRequest {
  date: string
  signal?: AbortSignal
}

let requests: CapturedRequest[] = []
let mountedWrappers: VueWrapper[] = []

function makeRecord(overrides: Partial<ExecutionRecordItem> = {}): ExecutionRecordItem {
  return {
    id: 'record-1',
    taskId: 'task-1',
    planVersionId: 'version-1',
    plannedDate: TODAY,
    actualDate: null,
    recordDate: TODAY,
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
    taskPlannedDate: TODAY,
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
    recordDate: TODAY,
    actualDate: result === 'NOT_EXECUTED' ? null : TODAY,
    ...overrides,
  })
}

function makeSchedule(
  date: string,
  items: ExecutionRecordItem[],
  overrides: Partial<ScheduleResponse> = {},
): ScheduleResponse {
  const pending = items.filter((item) => item.status === 'PENDING')
  return {
    date,
    timeZone: 'Asia/Shanghai',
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

function ok<T>(data: T): ApiResult<T> {
  return {
    data,
    meta: { requestId: 'today-test' },
    status: 200,
    headers: new Headers(),
  }
}

function deferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (reason?: unknown) => void
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

type GetImplementation = (
  path: string,
  options?: { signal?: AbortSignal },
) => Promise<ApiResult<any>>

function mockGet(implementation: GetImplementation) {
  getMock.mockImplementation(implementation as any)
}

function createTestRouter() {
  const Stub = { template: '<div />' }
  return createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/today', name: 'today', component: TodayView },
      { path: '/overview', name: 'overview', component: Stub },
      { path: '/tasks', name: 'tasks', component: Stub },
      { path: '/tasks/:taskId', name: 'task-detail', component: Stub },
      { path: '/goals', name: 'goals', component: Stub },
      { path: '/goals/:goalId', name: 'goal-detail', component: Stub },
      { path: '/goals/:goalId/phases/:phaseId', name: 'phase-detail', component: Stub },
      { path: '/records', name: 'records', component: Stub },
      { path: '/records/:recordId', name: 'record-detail', component: Stub },
    ],
  })
}

async function mountToday() {
  const pinia = createPinia()
  setActivePinia(pinia)
  const router = createTestRouter()
  await router.push('/today')
  await router.isReady()
  const wrapper = mount(TodayView, {
    attachTo: document.body,
    global: { plugins: [router, pinia] },
  })
  mountedWrappers.push(wrapper)
  await flushPromises()
  return { wrapper, router, pinia }
}

function row(wrapper: VueWrapper, recordId: string) {
  return wrapper.get(`[data-testid="today-record"][data-record-id="${recordId}"]`)
}

function capture(path: string, options?: { signal?: AbortSignal }): string {
  const requestedDate = new URL(path, 'http://localhost').searchParams.get('date') ?? ''
  requests.push({ date: requestedDate, signal: options?.signal })
  return requestedDate
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2026-12-23T04:00:00.000Z'))
  getMock.mockReset()
  postMock.mockReset()
  requests = []
  mountedWrappers = []
})

afterEach(() => {
  for (const wrapper of mountedWrappers) {
    try {
      wrapper.unmount()
    } catch {
      // Already unmounted by the test.
    }
  }
  mountedWrappers = []
  document.body.innerHTML = ''
  document.body.style.overflow = ''
  vi.useRealTimers()
})

describe('TodayView 三组列表、上下文与侧栏', () => {
  it('PENDING、0%、其他已确认三组无重无漏；显示完成标准来源、对象链接与侧栏双链接', async () => {
    const pending = makeRecord({
      id: 'pending',
      taskId: 'task-pending',
      taskTitle: '待确认任务',
      goalId: 'goal-a',
      goalTitle: '目标甲',
      phaseId: 'phase-a',
      phaseName: '阶段甲',
      taskPriority: 'HIGH',
      taskCompletionCriteria: ['当前标准：整理 3 条线索'],
      taskSnapshot: { ...makeRecord().taskSnapshot, completionCriteria: ['旧快照标准'] },
    })
    const blocked = confirmed('blocked', 0, {
      taskId: 'task-blocked',
      taskTitle: '受阻任务',
      goalId: 'goal-a',
      goalTitle: '目标甲',
      phaseId: 'phase-b',
      phaseName: '阶段乙',
      blocker: '等待外部回复',
      taskCompletionCriteria: ['新标准不应展示'],
      taskSnapshot: { ...makeRecord().taskSnapshot, completionCriteria: ['记录时 0% 标准'] },
    })
    const sixty = confirmed('sixty', 60, {
      taskId: 'task-sixty',
      taskTitle: '六成任务',
      goalId: 'goal-a',
      goalTitle: '目标甲',
      phaseId: 'phase-a',
      phaseName: '阶段甲',
      taskSnapshot: { ...makeRecord().taskSnapshot, completionCriteria: ['记录时 60% 标准'] },
    })
    const hundred = confirmed('hundred', 100, {
      taskId: 'task-hundred',
      taskTitle: '全部完成的任务',
      goalId: 'goal-b',
      goalTitle: '目标乙',
      phaseId: null,
      phaseName: null,
      phaseAvailable: null,
      actualContent: '完成了全部练习',
    })
    const thirty = confirmed('thirty', 30, {
      taskId: 'task-thirty',
      taskTitle: '三成任务',
      goalId: 'goal-b',
      goalTitle: '目标乙',
      phaseId: null,
      phaseName: null,
      phaseAvailable: null,
    })
    const notExecuted = confirmed('notExecuted', 'NOT_EXECUTED', {
      taskId: 'task-not-executed',
      taskTitle: '未执行任务',
      goalId: 'goal-b',
      goalTitle: '目标乙',
      phaseId: null,
      phaseName: null,
      phaseAvailable: null,
    })
    const schedule = makeSchedule(
      TODAY,
      [hundred, pending, blocked, thirty, sixty, notExecuted],
      { focusRecordId: 'pending' },
    )
    mockGet((path, options) => {
      capture(path, options)
      return Promise.resolve(ok(schedule))
    })
    const { wrapper } = await mountToday()

    expect(requests.map((request) => request.date)).toEqual([TODAY])

    // 主列表 DOM 顺序：待确认 → 0% 受阻 → 其他已确认；其他已确认包含 NOT_EXECUTED。
    const recordIds = wrapper
      .findAll('[data-testid="today-record"]')
      .map((item) => item.attributes('data-record-id'))
    expect(recordIds).toEqual(['pending', 'blocked', 'hundred', 'thirty', 'sixty', 'notExecuted'])
    expect(new Set(recordIds).size).toBe(6)
    expect(recordIds).toHaveLength(schedule.items.length)

    expect(wrapper.get('[data-testid="today-pending-group"]').findAll('[data-testid="today-record"]')).toHaveLength(1)
    expect(wrapper.get('[data-testid="today-blocked-group"]').findAll('[data-testid="today-record"]')).toHaveLength(1)
    expect(wrapper.get('[data-testid="today-confirmed-group"]').findAll('[data-testid="today-record"]')).toHaveLength(4)
    expect(wrapper.get('[data-testid="today-blocked-group"]').find('[data-record-id="notExecuted"]').exists()).toBe(false)
    expect(wrapper.get('[data-testid="today-confirmed-group"]').text()).toContain('未执行')

    // 待确认使用当前完成标准，已确认只使用记录时快照。
    const pendingRow = row(wrapper, 'pending')
    expect(pendingRow.get('[data-testid="today-record-criteria"]').text()).toContain('当前完成标准：当前标准：整理 3 条线索')
    expect(pendingRow.get('[data-testid="today-result-badge"]').text()).toBe('待确认')
    expect(pendingRow.text()).toContain('高优先级')
    expect(pendingRow.get('[data-testid="today-task-link"]').attributes('href')).toBe('/tasks/task-pending')
    expect(pendingRow.get('[data-testid="today-goal-link"]').attributes('href')).toBe('/goals/goal-a')
    expect(pendingRow.get('[data-testid="today-phase-link"]').attributes('href')).toBe('/goals/goal-a/phases/phase-a')
    expect(pendingRow.find('[data-testid="today-confirm-button"]').exists()).toBe(true)
    expect(pendingRow.get('[data-testid="today-batch-link"]').attributes('href')).toBe(
      `/records?taskId=task-pending&batch=1`,
    )

    const blockedRow = row(wrapper, 'blocked')
    expect(blockedRow.get('[data-testid="today-result-badge"]').text()).toBe('0%')
    expect(blockedRow.get('[data-testid="today-record-criteria"]').text()).toContain('记录时完成标准：记录时 0% 标准')
    expect(blockedRow.get('[data-testid="today-record-criteria"]').text()).not.toContain('新标准不应展示')
    expect(blockedRow.get('[data-testid="today-blocker"]').text()).toContain('受阻：等待外部回复')
    expect(blockedRow.find('[data-testid="today-confirm-button"]').exists()).toBe(false)

    const hundredRow = row(wrapper, 'hundred')
    expect(hundredRow.get('[data-testid="today-result-badge"]').text()).toBe('100%')
    expect(hundredRow.text()).toContain('中优先级')
    expect(hundredRow.text()).toContain('计划 12月23日')
    expect(hundredRow.get('[data-testid="today-actual-content"]').text()).toContain('完成了全部练习')
    // 无阶段是正常事实：显示“无阶段”，阶段文本不是链接；目标与任务链接仍可用。
    expect(hundredRow.get('[data-testid="today-phase-text"]').text()).toBe('无阶段')
    expect(hundredRow.find('[data-testid="today-phase-link"]').exists()).toBe(false)
    expect(hundredRow.get('[data-testid="today-goal-link"]').attributes('href')).toBe('/goals/goal-b')
    expect(hundredRow.get('[data-testid="today-task-link"]').attributes('href')).toBe('/tasks/task-hundred')

    const notExecutedRow = row(wrapper, 'notExecuted')
    expect(notExecutedRow.get('[data-testid="today-result-badge"]').text()).toBe('未执行')
    expect(notExecutedRow.text()).toContain('按计划日')
    expect(notExecutedRow.get('[data-testid="today-record-criteria"]').text()).toContain('记录时完成标准：记录时标准一；记录时标准二')

    // 当前行动卡：任务/目标/阶段链接 + 当前完成标准。
    const focus = wrapper.get('[data-testid="today-focus-card"]')
    expect(focus.text()).toContain('待确认任务')
    expect(focus.get('[data-testid="today-focus-goal-link"]').attributes('href')).toBe('/goals/goal-a')
    expect(focus.get('[data-testid="today-focus-phase-link"]').attributes('href')).toBe('/goals/goal-a/phases/phase-a')
    expect(focus.get('[data-testid="today-focus-task-link"]').attributes('href')).toBe('/tasks/task-pending')
    expect(focus.get('[data-testid="today-focus-criteria"]').text()).toContain('当前完成标准：当前标准：整理 3 条线索')
    expect(focus.find('[data-testid="today-focus-confirm"]').exists()).toBe(true)

    // 侧栏目标聚合：同一目标的多个阶段都显示，无阶段目标也保留；不截断目标数量。
    const goalSummaries = wrapper.findAll('[data-testid="today-goal-summary"]')
    expect(goalSummaries).toHaveLength(2)
    const goalA = goalSummaries.find((item) => item.text().includes('目标甲'))!
    expect(goalA.text()).toContain('阶段甲')
    expect(goalA.text()).toContain('阶段乙')
    expect(goalA.text()).toContain('3 条行动记录')
    expect(goalA.findAll('[data-testid="today-summary-phase-link"]').map((item) => item.attributes('href'))).toEqual([
      '/goals/goal-a/phases/phase-a',
      '/goals/goal-a/phases/phase-b',
    ])
    expect(goalA.get('[data-testid="today-summary-goal-link"]').attributes('href')).toBe('/goals/goal-a')
    const goalB = goalSummaries.find((item) => item.text().includes('目标乙'))!
    expect(goalB.text()).toContain('无阶段')
    expect(goalB.text()).toContain('3 条行动记录')
    expect(goalB.get('[data-testid="today-summary-goal-link"]').attributes('href')).toBe('/goals/goal-b')

    // 侧栏受阻提醒：记录与任务两个链接都存在。
    const sidebarBlocked = wrapper.get('[data-testid="today-blocked-sidebar"]')
    expect(sidebarBlocked.text()).toContain('受阻任务')
    expect(sidebarBlocked.text()).toContain('等待外部回复')
    expect(sidebarBlocked.get('[data-testid="today-blocked-task-link"]').attributes('href')).toBe('/tasks/task-blocked')
    expect(sidebarBlocked.get('[data-testid="today-blocked-record-link"]').attributes('href')).toBe('/records/blocked')
  })

  it('Goal / Phase 不可访问时按 availability 降级为带名称与原因的文本，Task 链接保留', async () => {
    const goalDeleted = makeRecord({
      id: 'goal-deleted',
      taskId: 'task-goal-deleted',
      taskTitle: '目标删除后任务',
      goalId: 'goal-gone',
      goalTitle: '已删目标',
      goalAvailable: false,
      phaseId: 'phase-under-deleted-goal',
      phaseName: '旧阶段',
      phaseAvailable: false,
    })
    const phaseDeleted = makeRecord({
      id: 'phase-deleted',
      taskId: 'task-phase-deleted',
      taskTitle: '阶段删除后任务',
      goalId: 'goal-alive',
      goalTitle: '仍在目标',
      goalAvailable: true,
      phaseId: 'phase-gone',
      phaseName: '已删阶段',
      phaseAvailable: false,
    })
    const schedule = makeSchedule(TODAY, [goalDeleted, phaseDeleted], { focusRecordId: 'goal-deleted' })
    mockGet(() => Promise.resolve(ok(schedule)))
    const { wrapper } = await mountToday()

    const goalDeletedRow = row(wrapper, 'goal-deleted')
    expect(goalDeletedRow.find('[data-testid="today-goal-link"]').exists()).toBe(false)
    expect(goalDeletedRow.get('[data-testid="today-goal-unavailable"]').text()).toContain('已删目标')
    expect(goalDeletedRow.get('[data-testid="today-goal-unavailable"]').text()).toContain('目标不可用')
    expect(goalDeletedRow.find('[data-testid="today-phase-link"]').exists()).toBe(false)
    expect(goalDeletedRow.get('[data-testid="today-phase-text"]').text()).toContain('旧阶段')
    expect(goalDeletedRow.get('[data-testid="today-phase-text"]').text()).toContain('所属阶段不可访问')
    expect(goalDeletedRow.get('[data-testid="today-task-link"]').attributes('href')).toBe('/tasks/task-goal-deleted')
    // 目标/阶段删除不影响待确认事实本身。
    expect(goalDeletedRow.find('[data-testid="today-confirm-button"]').exists()).toBe(true)

    const phaseDeletedRow = row(wrapper, 'phase-deleted')
    expect(phaseDeletedRow.get('[data-testid="today-goal-link"]').attributes('href')).toBe('/goals/goal-alive')
    expect(phaseDeletedRow.find('[data-testid="today-phase-link"]').exists()).toBe(false)
    expect(phaseDeletedRow.get('[data-testid="today-phase-text"]').text()).toContain('已删阶段')
    expect(phaseDeletedRow.get('[data-testid="today-phase-text"]').text()).toContain('所属阶段不可访问')

    // 当前行动卡也不生成死链，但任务链接与确认入口保留。
    const focus = wrapper.get('[data-testid="today-focus-card"]')
    expect(focus.find('[data-testid="today-focus-goal-link"]').exists()).toBe(false)
    expect(focus.get('[data-testid="today-focus-goal-unavailable"]').text()).toContain('目标不可用')
    expect(focus.find('[data-testid="today-focus-phase-link"]').exists()).toBe(false)
    expect(focus.get('[data-testid="today-focus-phase-text"]').text()).toContain('所属阶段不可访问')
    expect(focus.get('[data-testid="today-focus-task-link"]').attributes('href')).toBe('/tasks/task-goal-deleted')
    expect(focus.find('[data-testid="today-focus-confirm"]').exists()).toBe(true)

    // 侧栏目标摘要同样降级。
    const summaries = wrapper.findAll('[data-testid="today-goal-summary"]')
    const deletedGoalSummary = summaries.find((item) => item.text().includes('已删目标'))!
    expect(deletedGoalSummary.find('[data-testid="today-summary-goal-link"]').exists()).toBe(false)
    expect(deletedGoalSummary.get('[data-testid="today-summary-goal-unavailable"]').text()).toBe('已删目标')
    expect(deletedGoalSummary.text()).toContain('目标不可用')
    expect(deletedGoalSummary.find('[data-testid="today-summary-phase-link"]').exists()).toBe(false)
    expect(deletedGoalSummary.get('[data-testid="today-summary-phase-unavailable"]').text()).toContain('旧阶段')
    expect(deletedGoalSummary.get('[data-testid="today-summary-phase-unavailable"]').text()).toContain('阶段不可访问')
    const aliveGoalSummary = summaries.find((item) => item.text().includes('仍在目标'))!
    expect(aliveGoalSummary.get('[data-testid="today-summary-goal-link"]').attributes('href')).toBe('/goals/goal-alive')
    expect(aliveGoalSummary.find('[data-testid="today-summary-phase-link"]').exists()).toBe(false)
    expect(aliveGoalSummary.get('[data-testid="today-summary-phase-unavailable"]').text()).toContain('已删阶段')
  })

  it('focusRecordId 异常指向非 PENDING 记录时不显示可确认焦点，但待确认列表仍可确认', async () => {
    const pending = makeRecord({ id: 'pending', taskTitle: '仍可确认的任务' })
    const done = confirmed('done', 100, { taskTitle: '被错误指定为焦点的已确认任务' })
    const schedule = makeSchedule(TODAY, [pending, done], { focusRecordId: 'done' })
    mockGet(() => Promise.resolve(ok(schedule)))
    const { wrapper } = await mountToday()

    const focus = wrapper.get('[data-testid="today-focus-card"]')
    expect(focus.text()).toContain('请从待确认列表选择行动。')
    expect(focus.find('[data-testid="today-focus-confirm"]').exists()).toBe(false)
    expect(focus.text()).not.toContain('被错误指定为焦点的已确认任务')
    expect(wrapper.text()).toContain('还有 1 条结果等待你确认。')
    // 已确认行不提供确认入口；待确认行仍可确认。
    expect(row(wrapper, 'done').find('[data-testid="today-confirm-button"]').exists()).toBe(false)
    expect(row(wrapper, 'pending').find('[data-testid="today-confirm-button"]').exists()).toBe(true)
  })

  it('phaseId 为空但 phaseAvailable=false 的悬空关系不当作无阶段；行与当前行动卡标注当前目标/当前阶段', async () => {
    const dangling = makeRecord({
      id: 'dangling',
      taskTitle: '悬空阶段任务',
      goalId: 'goal-dangling',
      goalTitle: '悬空目标',
      phaseId: null,
      phaseName: null,
      phaseAvailable: false,
    })
    const normal = makeRecord({
      id: 'normal',
      taskTitle: '正常任务',
      phaseId: null,
      phaseName: null,
      phaseAvailable: null,
    })
    const schedule = makeSchedule(TODAY, [dangling, normal], { focusRecordId: 'dangling' })
    mockGet(() => Promise.resolve(ok(schedule)))
    const { wrapper } = await mountToday()

    const danglingRow = row(wrapper, 'dangling')
    const phaseText = danglingRow.get('[data-testid="today-phase-text"]').text()
    expect(phaseText).toContain('阶段信息异常')
    expect(phaseText).toContain('阶段关系异常')
    expect(phaseText).not.toContain('无阶段')
    expect(danglingRow.find('[data-testid="today-phase-link"]').exists()).toBe(false)
    // D-02：行的导航明确标注“当前目标 / 当前阶段”，不把当前归属伪装成历史快照。
    expect(danglingRow.text()).toContain('当前目标：')
    expect(danglingRow.text()).toContain('当前阶段：')

    const focus = wrapper.get('[data-testid="today-focus-card"]')
    expect(focus.text()).toContain('当前目标：')
    expect(focus.text()).toContain('当前阶段：')
    expect(focus.get('[data-testid="today-focus-phase-text"]').text()).toContain('阶段信息异常')
    expect(focus.find('[data-testid="today-focus-phase-link"]').exists()).toBe(false)

    // 正常无阶段记录仍显示“无阶段”。
    expect(row(wrapper, 'normal').get('[data-testid="today-phase-text"]').text()).toBe('无阶段')

    // 侧栏目标聚合也不把悬空关系显示为无阶段。
    const summary = wrapper
      .findAll('[data-testid="today-goal-summary"]')
      .find((item) => item.text().includes('悬空目标'))!
    expect(summary.get('[data-testid="today-summary-phase-anomaly"]').text()).toContain('阶段信息异常')
    expect(summary.find('[data-testid="today-summary-unphased"]').exists()).toBe(false)
  })
})

describe('TodayView 日期切换、请求竞态与非法日期', () => {
  it('切换日期立即清空旧数据并中止旧请求；晚到响应与旧代次失败都不覆盖新数据', async () => {
    const oldRecord = makeRecord({ id: 'old-date-record', taskTitle: '旧日期任务' })
    mockGet(() => Promise.resolve(ok(makeSchedule(TODAY, [oldRecord]))))
    const { wrapper } = await mountToday()
    expect(wrapper.text()).toContain('旧日期任务')

    const first = deferred<ApiResult<ScheduleResponse>>()
    const second = deferred<ApiResult<ScheduleResponse>>()
    let call = 0
    mockGet((path, options) => {
      capture(path, options)
      call += 1
      return call === 1 ? first.promise : second.promise
    })
    requests = []

    const input = wrapper.get('input[type="date"]')
    await input.setValue(TOMORROW)
    // 立即清空旧数据，旧日期记录不再可操作。
    expect(wrapper.text()).not.toContain('旧日期任务')
    expect(wrapper.find('[data-testid="today-refreshing"]').exists()).toBe(false)
    expect(wrapper.text()).toContain('正在读取这一天的安排')
    expect(requests).toHaveLength(1)
    expect(requests[0]!.date).toBe(TOMORROW)
    expect(requests[0]!.signal?.aborted).toBe(false)

    await input.setValue('2026-12-25')
    expect(requests).toHaveLength(2)
    expect(requests[0]!.signal?.aborted).toBe(true)
    expect(requests[1]!.date).toBe('2026-12-25')
    expect(requests[1]!.signal?.aborted).toBe(false)

    // 最新请求先返回，旧请求随后晚到：旧代次数据被忽略。
    second.resolve(
      ok(makeSchedule('2026-12-25', [makeRecord({ id: 'newer', taskTitle: '新日期任务' })])),
    )
    await flushPromises()
    expect(wrapper.text()).toContain('新日期任务')
    expect(wrapper.text()).not.toContain('旧日期任务')

    first.resolve(
      ok(makeSchedule(TOMORROW, [makeRecord({ id: 'stale', taskTitle: '晚到的旧任务' })])),
    )
    await flushPromises()
    expect(wrapper.text()).toContain('新日期任务')
    expect(wrapper.text()).not.toContain('晚到的旧任务')
    expect(wrapper.find('.error-block').exists()).toBe(false)
  })

  it('旧请求失败不影响新日期结果，也不显示错误', async () => {
    mockGet((path, options) => {
      capture(path, options)
      return Promise.resolve(ok(makeSchedule(TODAY, [makeRecord({ id: 'initial', taskTitle: '初始任务' })])))
    })
    const { wrapper } = await mountToday()
    requests = []

    const first = deferred<ApiResult<ScheduleResponse>>()
    const second = deferred<ApiResult<ScheduleResponse>>()
    let call = 0
    mockGet((path, options) => {
      capture(path, options)
      call += 1
      return call === 1 ? first.promise : second.promise
    })
    const input = wrapper.get('input[type="date"]')
    await input.setValue(TOMORROW)
    await input.setValue('2026-12-25')

    second.resolve(
      ok(makeSchedule('2026-12-25', [makeRecord({ id: 'new', taskTitle: '新日期任务' })])),
    )
    await flushPromises()
    first.reject(new Error('旧请求失败'))
    await flushPromises()

    expect(wrapper.text()).toContain('新日期任务')
    expect(wrapper.text()).not.toContain('旧请求失败')
    expect(wrapper.find('.error-block').exists()).toBe(false)
  })

  it('空值或非法日期不发起请求、不格式化，并清空旧数据；回到今天后恢复请求', async () => {
    mockGet((path, options) => {
      capture(path, options)
      return Promise.resolve(ok(makeSchedule(TODAY, [makeRecord({ id: 'old', taskTitle: '今天的旧记录' })])))
    })
    const { wrapper } = await mountToday()
    expect(wrapper.text()).toContain('今天的旧记录')
    expect(requests).toHaveLength(1)
    requests = []

    const input = wrapper.get('input[type="date"]')
    await input.setValue('')
    expect(requests).toHaveLength(0)
    expect(wrapper.text()).not.toContain('今天的旧记录')
    expect(wrapper.get('[data-testid="today-invalid-date"]').text()).toContain('请选择有效日期')
    expect(wrapper.find('.relative-tag').exists()).toBe(false)
    expect(wrapper.text()).not.toContain('Invalid time value')
    expect(wrapper.text()).not.toContain('Invalid Date')

    // 直接写入不存在的日期（clamp 前的原始输入）也不能进入格式化或请求。
    const element = input.element as HTMLInputElement
    element.value = '2026-02-30'
    await input.trigger('input')
    expect(requests).toHaveLength(0)
    expect(wrapper.get('[data-testid="today-invalid-date"]').text()).toContain('请选择有效日期')

    await wrapper.get('[data-testid="today-invalid-date"] button').trigger('click')
    await flushPromises()
    expect(requests).toHaveLength(1)
    expect(requests[0]!.date).toBe(TODAY)
    expect(wrapper.text()).toContain('今天的旧记录')
  })

  it('卸载时中止尚未完成的安排请求', async () => {
    const pending = deferred<ApiResult<ScheduleResponse>>()
    mockGet((path, options) => {
      capture(path, options)
      return pending.promise
    })
    const { wrapper } = await mountToday()
    const signal = requests[0]!.signal
    expect(signal).toBeDefined()
    expect(signal?.aborted).toBe(false)

    wrapper.unmount()
    expect(signal?.aborted).toBe(true)

    pending.resolve(ok(makeSchedule(TODAY, [makeRecord({ id: 'late', taskTitle: '卸载后晚到任务' })])))
    await flushPromises()
    // 卸载后没有错误输出，也没有重新进入响应式渲染。
    expect(wrapper.text()).not.toContain('卸载后晚到任务')
  })

  it('非今日使用“这一天”措辞，不再把所选日期称为今天；回到今天后恢复', async () => {
    mockGet((path, options) => {
      const requested = capture(path, options)
      return Promise.resolve(ok(makeSchedule(requested, [])))
    })
    const { wrapper } = await mountToday()
    expect(wrapper.get('h1').text()).toBe('今天，先完成最重要的一步。')
    expect(wrapper.get('#today-list-title').text()).toBe('今日安排')

    await wrapper.get('input[type="date"]').setValue(TOMORROW)
    await flushPromises()
    expect(wrapper.get('h1').text()).toBe('提前看清明天的行动。')
    expect(wrapper.get('#today-list-title').text()).toBe('这一天安排')
    expect(wrapper.get('.overview-copy h2').text()).toBe('这一天还没有已安排的任务。')
    expect(wrapper.get('.overview-copy p').text()).toContain('安排到这一天')
    expect(wrapper.get('.focus-empty h2').text()).toBe('为这一天安排第一步。')
    expect(wrapper.find('[aria-label="所选日期概览"]').exists()).toBe(true)
    expect(wrapper.find('.overview-copy').text()).not.toContain('今天')

    // 前后一天导航保留；回到今天按钮在非今日仍可用。
    await wrapper.get('button[aria-label="后一天"]').trigger('click')
    await flushPromises()
    expect(wrapper.get('input[type="date"]').element).toHaveProperty('value', '2026-12-25')
    expect(requests.at(-1)!.date).toBe('2026-12-25')
    await wrapper.get('button[aria-label="前一天"]').trigger('click')
    await flushPromises()
    expect(wrapper.get('input[type="date"]').element).toHaveProperty('value', TOMORROW)
    const back = wrapper.findAll('button').find((button) => button.text() === '回到今天')!
    expect(back.attributes('disabled')).toBeUndefined()
    await back.trigger('click')
    await flushPromises()
    expect(wrapper.get('input[type="date"]').element).toHaveProperty('value', TODAY)
    expect(wrapper.get('h1').text()).toBe('今天，先完成最重要的一步。')
  })
})

describe('TodayView 确认、跨日归属与冲突', () => {
  it('确认成功先用弹窗返回的完整记录更新分组与标准，再刷新当前日期', async () => {
    const pendingRecord = makeRecord({
      id: 'record-1',
      taskId: 'task-1',
      taskTitle: '确认前的任务',
      taskCompletionCriteria: ['确认前的当前标准'],
      taskSnapshot: { ...makeRecord().taskSnapshot, completionCriteria: ['确认前的快照标准'] },
    })
    mockGet(() => Promise.resolve(ok(makeSchedule(TODAY, [pendingRecord]))))
    const { wrapper } = await mountToday()
    expect(row(wrapper, 'record-1').get('[data-testid="today-result-badge"]').text()).toBe('待确认')
    requests = []

    await row(wrapper, 'record-1').get('[data-testid="today-confirm-button"]').trigger('click')
    await nextTick()
    const modal = wrapper.findComponent(ExecutionConfirmModal)
    expect(modal.props('open')).toBe(true)
    expect(modal.props('record')).toMatchObject({ id: 'record-1', taskTitle: '确认前的任务' })

    const refresh = deferred<ApiResult<ScheduleResponse>>()
    mockGet((path, options) => {
      capture(path, options)
      return refresh.promise
    })
    const updated = confirmed('record-1', 60, {
      taskId: 'task-1',
      taskTitle: '弹窗返回的完整标题',
      taskCompletionCriteria: ['任务后来又被修改了'],
      taskSnapshot: { ...makeRecord().taskSnapshot, completionCriteria: ['记录时快照标准：完成练习'] },
      actualContent: '弹窗返回的实际内容',
    })

    modal.vm.$emit('confirmed', updated)
    await nextTick()

    // 刷新尚未返回：已经用模态返回的完整记录更新，旧 PENDING 分组消失。
    expect(wrapper.findAllComponents(ExecutionConfirmModal).filter((item) => item.props('open'))).toHaveLength(0)
    expect(wrapper.find('[data-testid="today-pending-group"]').exists()).toBe(false)
    const confirmedGroup = wrapper.get('[data-testid="today-confirmed-group"]')
    expect(confirmedGroup.text()).toContain('弹窗返回的完整标题')
    expect(confirmedGroup.text()).toContain('弹窗返回的实际内容')
    expect(confirmedGroup.text()).not.toContain('确认前的任务')
    const mergedRow = row(wrapper, 'record-1')
    expect(mergedRow.get('[data-testid="today-result-badge"]').text()).toBe('60%')
    expect(mergedRow.get('[data-testid="today-record-criteria"]').text()).toContain(
      '记录时完成标准：记录时快照标准：完成练习',
    )
    expect(mergedRow.get('[data-testid="today-record-criteria"]').text()).not.toContain('任务后来又被修改了')
    expect(mergedRow.text()).toContain('记录时完成标准')
    expect(wrapper.get('[data-testid="today-refreshing"]').text()).toContain('正在刷新')
    // 随后重新加载当前日期（而非 changed date）。
    expect(requests).toHaveLength(1)
    expect(requests[0]!.date).toBe(TODAY)
    expect(wrapper.find('.loading-block').exists()).toBe(false)

    // 刷新返回后收敛到服务端数据，刷新提示消失。
    refresh.resolve(
      ok(
        makeSchedule(TODAY, [
          confirmed('record-1', 60, {
            taskTitle: '服务端刷新后的标题',
            taskSnapshot: { ...makeRecord().taskSnapshot, completionCriteria: ['记录时快照标准：完成练习'] },
          }),
        ]),
      ),
    )
    await flushPromises()
    expect(wrapper.find('[data-testid="today-refreshing"]').exists()).toBe(false)
    expect(wrapper.get('[data-testid="today-confirmed-group"]').text()).toContain('服务端刷新后的标题')
    expect(wrapper.find('[data-testid="today-pending-group"]').exists()).toBe(false)
  })

  it('确认后 actualDate 跨日：按 recordDate 从当前日期移除并刷新当前日期', async () => {
    const pendingRecord = makeRecord({ id: 'record-cross', taskTitle: '跨日确认任务' })
    mockGet(() => Promise.resolve(ok(makeSchedule(TODAY, [pendingRecord]))))
    const { wrapper } = await mountToday()
    await row(wrapper, 'record-cross').get('[data-testid="today-confirm-button"]').trigger('click')
    await nextTick()
    const modal = wrapper.findComponent(ExecutionConfirmModal)
    requests = []

    const refresh = deferred<ApiResult<ScheduleResponse>>()
    mockGet((path, options) => {
      capture(path, options)
      return refresh.promise
    })
    const moved = confirmed('record-cross', 60, {
      taskTitle: '跨日确认任务',
      actualDate: '2026-12-22',
      recordDate: '2026-12-22',
    })
    modal.vm.$emit('confirmed', moved)
    await nextTick()

    expect(wrapper.text()).not.toContain('跨日确认任务')
    expect(wrapper.find('[data-testid="today-pending-group"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="today-confirmed-group"]').exists()).toBe(false)
    expect(wrapper.text()).toContain('这一天没有已安排的任务')
    expect(requests).toHaveLength(1)
    expect(requests[0]!.date).toBe(TODAY)

    refresh.resolve(ok(makeSchedule(TODAY, [])))
    await flushPromises()
    expect(wrapper.text()).toContain('这一天没有已安排的任务')
    expect(wrapper.text()).not.toContain('跨日确认任务')
  })

  it('conflict 关闭旧弹窗、立即清空旧 PENDING 并刷新；刷新后不再提供旧确认入口', async () => {
    const pendingRecord = makeRecord({ id: 'record-conflict', taskTitle: '冲突任务' })
    mockGet(() => Promise.resolve(ok(makeSchedule(TODAY, [pendingRecord]))))
    const { wrapper } = await mountToday()
    await row(wrapper, 'record-conflict').get('[data-testid="today-confirm-button"]').trigger('click')
    await nextTick()
    const modal = wrapper.findComponent(ExecutionConfirmModal)
    expect(modal.props('open')).toBe(true)
    requests = []

    const refresh = deferred<ApiResult<ScheduleResponse>>()
    mockGet((path, options) => {
      capture(path, options)
      return refresh.promise
    })
    modal.vm.$emit('conflict')
    await nextTick()

    expect(wrapper.findAllComponents(ExecutionConfirmModal).filter((item) => item.props('open'))).toHaveLength(0)
    // 旧 PENDING 数据被清空，用户不可能在同一旧记录上重复提交。
    expect(wrapper.text()).not.toContain('冲突任务')
    expect(wrapper.find('[data-testid="today-confirm-button"]').exists()).toBe(false)
    expect(wrapper.find('.loading-block').exists()).toBe(true)
    expect(requests).toHaveLength(1)
    expect(requests[0]!.date).toBe(TODAY)

    refresh.resolve(
      ok(
        makeSchedule(TODAY, [
          confirmed('record-conflict', 100, { taskTitle: '冲突任务（已在别处确认）' }),
        ]),
      ),
    )
    await flushPromises()
    expect(wrapper.find('[data-testid="today-confirmed-group"]').text()).toContain('冲突任务（已在别处确认）')
    expect(wrapper.find('[data-testid="today-confirm-button"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="today-blocked-group"]').exists()).toBe(false)
  })

  it('旧确认会话的 close / confirmed 不关闭新弹窗，迟到成功仍刷新当前日期', async () => {
    const first = makeRecord({ id: 'record-a', taskId: 'task-a', taskTitle: '任务 A' })
    const second = makeRecord({ id: 'record-b', taskId: 'task-b', taskTitle: '任务 B' })
    mockGet(() => Promise.resolve(ok(makeSchedule(TODAY, [first, second]))))
    const { wrapper } = await mountToday()
    await row(wrapper, 'record-a').get('[data-testid="today-confirm-button"]').trigger('click')
    await nextTick()
    const oldModal = wrapper.findAllComponents(ExecutionConfirmModal).find((item) => item.props('open'))!
    oldModal.vm.$emit('close')
    await nextTick()

    await row(wrapper, 'record-b').get('[data-testid="today-confirm-button"]').trigger('click')
    await nextTick()
    expect(wrapper.findAllComponents(ExecutionConfirmModal).find((item) => item.props('open'))?.props('record')).toMatchObject({ id: 'record-b' })
    oldModal.vm.$emit('close')
    await nextTick()
    expect(wrapper.findAllComponents(ExecutionConfirmModal).find((item) => item.props('open'))?.props('record')).toMatchObject({ id: 'record-b' })

    requests = []
    const refresh = deferred<ApiResult<ScheduleResponse>>()
    mockGet((path, options) => {
      capture(path, options)
      return refresh.promise
    })
    oldModal.vm.$emit('confirmed', confirmed('record-a', 60, { taskId: 'task-a', taskTitle: '任务 A 已确认' }))
    await nextTick()
    expect(requests).toHaveLength(1)
    expect(requests[0]!.date).toBe(TODAY)
    expect(wrapper.findAllComponents(ExecutionConfirmModal).find((item) => item.props('open'))?.props('record')).toMatchObject({ id: 'record-b' })
    refresh.resolve(ok(makeSchedule(TODAY, [confirmed('record-a', 60), second])))
    await flushPromises()
  })

  it('卸载后迟到的 confirmed / conflict 不再发起孤儿请求', async () => {
    mockGet(() => Promise.resolve(ok(makeSchedule(TODAY, [makeRecord()]))))
    const { wrapper } = await mountToday()
    await row(wrapper, 'record-1').get('[data-testid="today-confirm-button"]').trigger('click')
    await nextTick()
    const modal = wrapper.findComponent(ExecutionConfirmModal)
    requests = []
    wrapper.unmount()
    modal.vm.$emit('confirmed', confirmed('record-1', 60))
    modal.vm.$emit('conflict')
    await flushPromises()
    expect(requests).toHaveLength(0)
  })
})

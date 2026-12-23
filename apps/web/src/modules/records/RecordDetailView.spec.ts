/* eslint-disable vue/one-component-per-file */
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { defineComponent } from 'vue'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createMemoryHistory, createRouter, type Router } from 'vue-router'
import { api, type ApiResult } from '../../shared/api/client'
import type { ExecutionRecordDetail, Feedback, Goal, Phase, Task } from '../../shared/api/types'
import { useAppStore } from '../../stores/app'
import RecordDetailView from './RecordDetailView.vue'

vi.mock('../../shared/api/client', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../shared/api/client')>()
  return {
    ...actual,
    api: {
      ...actual.api,
      get: vi.fn(),
      post: vi.fn(),
      put: vi.fn(),
      patch: vi.fn(),
      delete: vi.fn(),
    },
  }
})

const getMock = vi.mocked(api.get)
const postMock = vi.mocked(api.post)
const deleteMock = vi.mocked(api.delete)

const ExecutionConfirmModalStub = defineComponent({
  name: 'ExecutionConfirmModal',
  props: {
    open: { type: Boolean, default: false },
    record: { type: Object, default: null },
  },
  emits: ['close', 'confirmed', 'conflict'],
  template:
    '<div v-if="open" data-testid="execution-confirm-modal" :data-record-id="record ? record.id : \'\'" />',
})
const FeedbackModalStub = defineComponent({
  name: 'FeedbackModal',
  props: {
    open: { type: Boolean, default: false },
    goalId: { type: String, default: '' },
    taskId: { type: String, default: '' },
    executionRecordId: { type: String, default: '' },
    feedback: { type: Object, default: null },
  },
  emits: ['close', 'saved'],
  template:
    '<div v-if="open" data-testid="feedback-modal" :data-record-id="executionRecordId" :data-feedback-id="feedback ? feedback.id : \'\'" />',
})
const ConfirmDialogStub = defineComponent({
  name: 'ConfirmDialog',
  props: {
    open: { type: Boolean, default: false },
    title: { type: String, default: '' },
    message: { type: String, default: '' },
    confirmLabel: { type: String, default: '' },
    tone: { type: String, default: '' },
    loading: { type: Boolean, default: false },
  },
  emits: ['confirm', 'cancel'],
  template:
    '<div v-if="open" data-testid="confirm-dialog" :data-title="title"><button type="button" data-testid="confirm-dialog-confirm" @click="$emit(\'confirm\')" /><button type="button" data-testid="confirm-dialog-cancel" @click="$emit(\'cancel\')" /></div>',
})

function makeGoal(overrides: Partial<Goal> = {}): Goal {
  return {
    id: 'goal-1',
    title: '学习目标',
    description: '目标描述',
    expectedResult: '通过考试',
    completionCriteria: ['完成学习'],
    startDate: '2026-12-01',
    dueDate: '2027-06-30',
    priority: 'MEDIUM',
    status: 'ACTIVE',
    createdAt: '2026-12-01T00:00:00.000Z',
    updatedAt: '2026-12-01T00:00:00.000Z',
    deletedAt: null,
    ...overrides,
  }
}

function makePhase(overrides: Partial<Phase> = {}): Phase {
  return {
    id: 'phase-1',
    goalId: 'goal-1',
    name: '基础阶段',
    description: '阶段描述',
    expectedResult: '阶段成果',
    acceptanceCriteria: ['阶段验收'],
    requiredEvidence: [],
    sequence: 1,
    startDate: null,
    dueDate: null,
    status: 'ACTIVE',
    statusBeforeHold: null,
    createdAt: '2026-12-01T00:00:00.000Z',
    updatedAt: '2026-12-01T00:00:00.000Z',
    removedFromPlanAt: null,
    deletedAt: null,
    ...overrides,
  }
}

function makeTask(overrides: Partial<Task> = {}): Task {
  return {
    id: 'task-1',
    goalId: 'goal-1',
    phaseId: 'phase-1',
    title: '每日阅读',
    description: '每天阅读三十分钟',
    completionCriteria: ['读完一章'],
    execution30: '阅读 10 分钟',
    execution60: '阅读 20 分钟',
    execution100: '阅读 30 分钟',
    plannedDate: '2026-12-21',
    plannedTime: '09:00',
    estimatedDuration: 30,
    priority: 'MEDIUM',
    status: 'IN_PROGRESS',
    createdAt: '2026-12-01T00:00:00.000Z',
    updatedAt: '2026-12-20T00:00:00.000Z',
    removedFromPlanAt: null,
    deletedAt: null,
    ...overrides,
  }
}

function makeFeedback(overrides: Partial<Feedback> = {}): Feedback {
  return {
    id: 'feedback-1',
    goalId: 'goal-1',
    taskId: 'task-1',
    executionRecordId: 'record-1',
    observedAt: '2026-12-21T10:00:00.000Z',
    originalPlan: '阅读一章',
    actualResult: '读完了一章',
    deviation: '',
    problem: '',
    causeAnalysis: '',
    nextAction: '',
    createdAt: '2026-12-21T10:00:00.000Z',
    updatedAt: '2026-12-21T10:00:00.000Z',
    deletedAt: null,
    ...overrides,
  }
}

function makeRecord(overrides: Partial<ExecutionRecordDetail> = {}): ExecutionRecordDetail {
  return {
    id: 'record-1',
    taskId: 'task-1',
    planVersionId: 'version-1',
    plannedDate: '2026-12-21',
    actualDate: null,
    recordDate: '2026-12-21',
    result: null,
    actualContent: null,
    blocker: null,
    note: null,
    status: 'PENDING',
    taskSnapshot: {
      id: 'task-1',
      goalId: 'goal-1',
      phaseId: 'phase-1',
      title: '每日阅读',
      description: '每天阅读三十分钟',
      completionCriteria: ['读完一章'],
      execution30: '阅读 10 分钟',
      execution60: '阅读 20 分钟',
      execution100: '阅读 30 分钟',
    },
    source: 'PLANNED',
    createdAt: '2026-12-20T00:00:00.000Z',
    updatedAt: '2026-12-20T00:00:00.000Z',
    deletedAt: null,
    taskTitle: '每日阅读',
    taskStatus: 'IN_PROGRESS',
    taskPriority: 'MEDIUM',
    taskExecution30: '阅读 10 分钟',
    taskExecution60: '阅读 20 分钟',
    taskExecution100: '阅读 30 分钟',
    taskCompletionCriteria: ['读完一章'],
    taskPlannedDate: '2026-12-21',
    taskPlannedTime: '09:00',
    taskEstimatedDuration: 30,
    taskRemovedFromPlanAt: null,
    taskDeletedAt: null,
    goalId: 'goal-1',
    goalTitle: '学习目标',
    goalStatus: 'ACTIVE',
    goalAvailable: true,
    phaseId: 'phase-1',
    phaseName: '基础阶段',
    phaseStatus: 'ACTIVE',
    phaseSequence: 1,
    phaseAvailable: true,
    task: makeTask(),
    goal: makeGoal(),
    phase: makePhase(),
    feedbacks: [],
    ...overrides,
  }
}

function ok<T>(data: T): ApiResult<T> {
  return { data, meta: { requestId: 'test-request' }, status: 200, headers: new Headers() }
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

async function settle() {
  for (let index = 0; index < 3; index += 1) {
    await flushPromises()
    await new Promise((resolve) => setTimeout(resolve, 0))
  }
}

interface RecordRequest {
  id: string
  path: string
  signal?: AbortSignal
}

interface FeedbackRequest {
  id: string
  signal?: AbortSignal
}

let recordRequests: RecordRequest[] = []
let feedbackRequests: FeedbackRequest[] = []
let recordHandler: (
  id: string,
  signal?: AbortSignal,
) => Promise<ApiResult<ExecutionRecordDetail>> | ApiResult<ExecutionRecordDetail>
let feedbackHandler: (
  id: string,
  signal?: AbortSignal,
) => Promise<ApiResult<Feedback[]>> | ApiResult<Feedback[]> = () => ok([])
let wrapperList: VueWrapper[] = []

function installDefaultGet() {
  recordHandler = (id) => ok(makeRecord({ id }))
  feedbackHandler = () => ok([])
  getMock.mockImplementation(async (path: string, options?: { signal?: AbortSignal }) => {
    const recordMatch = /^\/execution-records\/([^/?]+)$/.exec(path)
    if (recordMatch) {
      const id = decodeURIComponent(recordMatch[1]!)
      recordRequests.push({ id, path, signal: options?.signal })
      return await recordHandler(id, options?.signal)
    }
    if (path.startsWith('/feedback?')) {
      const params = new URLSearchParams(path.split('?')[1])
      const id = params.get('executionRecordId') ?? ''
      feedbackRequests.push({ id, signal: options?.signal })
      return await feedbackHandler(id, options?.signal)
    }
    throw new Error(`Unexpected GET ${path}`)
  })
}

function createTestRouter(): Router {
  const Stub = { template: '<div />' }
  return createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/records', name: 'records', component: Stub },
      { path: '/records/:recordId', name: 'record-detail', component: RecordDetailView },
      { path: '/tasks/:taskId', name: 'task-detail', component: Stub },
      { path: '/goals', name: 'goals', component: Stub },
      { path: '/goals/:goalId', name: 'goal-detail', component: Stub },
      { path: '/goals/:goalId/phases/:phaseId', name: 'phase-detail', component: Stub },
    ],
  })
}

async function mountView(recordId = 'record-1') {
  const pinia = createPinia()
  setActivePinia(pinia)
  const router = createTestRouter()
  await router.push(`/records/${recordId}`)
  await router.isReady()
  const wrapper = mount(RecordDetailView, {
    global: {
      plugins: [router, pinia],
      stubs: {
        ExecutionConfirmModal: ExecutionConfirmModalStub,
        FeedbackModal: FeedbackModalStub,
        ConfirmDialog: ConfirmDialogStub,
      },
    },
  })
  wrapperList.push(wrapper)
  await settle()
  return { wrapper, router, pinia, app: useAppStore() }
}

function buttonByText(wrapper: VueWrapper, text: string) {
  const button = wrapper.findAll('button').find((item) => item.text().includes(text))
  expect(button, `找不到按钮：${text}`).toBeTruthy()
  return button!
}

function confirmModal(wrapper: VueWrapper) {
  return wrapper
    .findAllComponents({ name: 'ExecutionConfirmModal' })
    .find((item) => item.props('open') === true)
}

function feedbackModal(wrapper: VueWrapper) {
  return wrapper
    .findAllComponents({ name: 'FeedbackModal' })
    .find((item) => item.props('open') === true)
}

function recordRequestsFor(id: string) {
  return recordRequests.filter((request) => request.id === id)
}

function feedbackRequestsFor(id: string) {
  return feedbackRequests.filter((request) => request.id === id)
}

beforeEach(() => {
  getMock.mockReset()
  postMock.mockReset()
  deleteMock.mockReset()
  recordRequests = []
  feedbackRequests = []
  wrapperList = []
  installDefaultGet()
  postMock.mockResolvedValue(ok(null))
  deleteMock.mockResolvedValue(ok(null))
  document.body.innerHTML = ''
})

afterEach(() => {
  for (const wrapper of wrapperList) {
    try {
      wrapper.unmount()
    } catch {
      // 测试内已经卸载。
    }
  }
  wrapperList = []
  document.body.innerHTML = ''
  document.body.style.overflow = ''
})

describe('RecordDetailView 上下文面包屑与安全链接', () => {
  it('有阶段时展示五段面包屑，路径全部来自 routes helper', async () => {
    const { wrapper } = await mountView()

    const breadcrumb = wrapper.get('[data-testid="record-breadcrumb"]')
    expect(breadcrumb.element.tagName).toBe('NAV')
    expect(breadcrumb.findAll('li').map((item) => item.text().replace(/\s+/g, ''))).toEqual([
      '目标',
      '学习目标',
      '基础阶段',
      '每日阅读',
      '行动记录',
    ])
    expect(breadcrumb.findAll('a').map((link) => link.attributes('href'))).toEqual([
      '/goals',
      '/goals/goal-1',
      '/goals/goal-1/phases/phase-1',
      '/tasks/task-1',
    ])
    expect(breadcrumb.get('[aria-current="page"]').text()).toBe('行动记录')

    // 头部不额外叠加一组 RelatedObjectLinks：沿用原有关系行，只做安全门禁。
    const headerLinks = wrapper.get('.record-links').findAll('a')
    expect(headerLinks.map((link) => link.attributes('href'))).toEqual([
      '/goals/goal-1',
      '/goals/goal-1/phases/phase-1',
    ])
    expect(wrapper.get('[data-testid="record-context-phase-link"]').attributes('href')).toBe(
      '/goals/goal-1/phases/phase-1',
    )
    expect(wrapper.get('.back-link').attributes('href')).toBe('/records')
  })

  it('无阶段时省略阶段段，头部与上下文显示无阶段且不虚构阶段路径', async () => {
    recordHandler = () =>
      ok(
        makeRecord({
          phaseId: null,
          phaseName: null,
          phaseStatus: null,
          phaseSequence: null,
          phaseAvailable: null,
          phase: null,
          task: makeTask({ phaseId: null }),
          taskSnapshot: {
            id: 'task-1',
            goalId: 'goal-1',
            phaseId: null,
            title: '每日阅读',
            description: '每天阅读三十分钟',
            completionCriteria: ['读完一章'],
            execution30: '阅读 10 分钟',
            execution60: '阅读 20 分钟',
            execution100: '阅读 30 分钟',
          },
        }),
      )
    const { wrapper } = await mountView()

    const breadcrumb = wrapper.get('[data-testid="record-breadcrumb"]')
    expect(breadcrumb.findAll('li').map((item) => item.text().replace(/\s+/g, ''))).toEqual([
      '目标',
      '学习目标',
      '每日阅读',
      '行动记录',
    ])
    expect(breadcrumb.findAll('a').map((link) => link.attributes('href'))).toEqual([
      '/goals',
      '/goals/goal-1',
      '/tasks/task-1',
    ])
    expect(wrapper.find('[href*="/phases/"]').exists()).toBe(false)
    expect(wrapper.get('[data-testid="record-no-phase"]').text()).toBe('无阶段任务')
    expect(wrapper.find('[data-testid="record-context-phase-link"]').exists()).toBe(false)
    expect(wrapper.text()).toContain('当前所属阶段')
    expect(wrapper.text()).toContain('无阶段')
  })

  it('Goal 软删除：Goal 与 Phase 降级为带准确原因的纯文本，不保留已知 404 链接', async () => {
    recordHandler = () =>
      ok(
        makeRecord({
          goalAvailable: false,
          goal: makeGoal({ deletedAt: '2026-12-22T00:00:00.000Z' }),
        }),
      )
    const { wrapper } = await mountView()

    const breadcrumb = wrapper.get('[data-testid="record-breadcrumb"]')
    expect(breadcrumb.findAll('a').map((link) => link.attributes('href'))).toEqual([
      '/goals',
      '/tasks/task-1',
    ])
    expect(breadcrumb.text()).toContain('学习目标（目标已删除）')
    expect(breadcrumb.text()).toContain('基础阶段（所属目标已删除）')
    expect(breadcrumb.findAll('a').some((link) => link.text().includes('学习目标'))).toBe(false)
    expect(breadcrumb.findAll('a').some((link) => link.text().includes('基础阶段'))).toBe(false)

    expect(wrapper.find('[data-testid="record-goal-link"]').exists()).toBe(false)
    expect(wrapper.get('[data-testid="record-goal-unavailable"]').text()).toContain('目标已删除')
    expect(wrapper.find('[data-testid="record-phase-link"]').exists()).toBe(false)
    expect(wrapper.get('[data-testid="record-phase-unavailable"]').text()).toContain('所属目标已删除')
    expect(wrapper.find('[data-testid="record-context-phase-link"]').exists()).toBe(false)
    expect(wrapper.get('[data-testid="record-context-phase-text"]').text()).toContain(
      '所属目标已删除',
    )
    // 任务仍可打开，且没有指向已删除 Goal 的链接。
    expect(breadcrumb.findAll('a').some((link) => link.text() === '每日阅读')).toBe(true)
    expect(wrapper.find('a[href="/goals/goal-1"]').exists()).toBe(false)
    expect(wrapper.findAll('a[href="/goals/goal-1/phases/phase-1"]')).toHaveLength(0)
  })

  it('Phase 软删除：仅 Phase 降级为纯文本，Goal 链接保持可用', async () => {
    recordHandler = () =>
      ok(
        makeRecord({
          phaseAvailable: false,
          phase: makePhase({ deletedAt: '2026-12-22T00:00:00.000Z' }),
        }),
      )
    const { wrapper } = await mountView()

    const breadcrumb = wrapper.get('[data-testid="record-breadcrumb"]')
    expect(breadcrumb.findAll('a').map((link) => link.attributes('href'))).toEqual([
      '/goals',
      '/goals/goal-1',
      '/tasks/task-1',
    ])
    expect(breadcrumb.text()).toContain('基础阶段（阶段已删除）')
    expect(wrapper.get('[data-testid="record-goal-link"]').attributes('href')).toBe('/goals/goal-1')
    expect(wrapper.find('[data-testid="record-phase-link"]').exists()).toBe(false)
    expect(wrapper.get('[data-testid="record-phase-unavailable"]').text()).toContain('阶段已删除')
    expect(wrapper.find('[data-testid="record-context-phase-link"]').exists()).toBe(false)
    expect(wrapper.get('[data-testid="record-context-phase-text"]').text()).toContain('阶段已删除')
    expect(wrapper.findAll('a[href="/goals/goal-1/phases/phase-1"]')).toHaveLength(0)
  })

  it('Phase 仅移出计划、Task 软删除或移出计划时链接仍然保留', async () => {
    recordHandler = () =>
      ok(
        makeRecord({
          taskDeletedAt: '2026-12-22T00:00:00.000Z',
          taskRemovedFromPlanAt: '2026-12-22T00:00:00.000Z',
          task: makeTask({
            deletedAt: '2026-12-22T00:00:00.000Z',
            removedFromPlanAt: '2026-12-22T00:00:00.000Z',
          }),
          phase: makePhase({ removedFromPlanAt: '2026-12-22T00:00:00.000Z' }),
        }),
      )
    const { wrapper } = await mountView()

    const breadcrumb = wrapper.get('[data-testid="record-breadcrumb"]')
    expect(breadcrumb.findAll('a').map((link) => link.attributes('href'))).toEqual([
      '/goals',
      '/goals/goal-1',
      '/goals/goal-1/phases/phase-1',
      '/tasks/task-1',
    ])
    expect(breadcrumb.text()).not.toContain('已删除）')
    expect(wrapper.get('[data-testid="record-phase-link"]').attributes('href')).toBe(
      '/goals/goal-1/phases/phase-1',
    )
    expect(wrapper.get('[data-testid="record-context-phase-link"]').attributes('href')).toBe(
      '/goals/goal-1/phases/phase-1',
    )
    expect(wrapper.get('.text-link').attributes('href')).toBe('/tasks/task-1')
    expect(wrapper.findAll('a[href="/tasks/task-1"]').length).toBeGreaterThanOrEqual(4)
  })

  it('快照明确是历史，面包屑展示的是当前阶段而不是快照阶段', async () => {
    recordHandler = () =>
      ok(
        makeRecord({
          taskSnapshot: {
            id: 'task-1',
            goalId: 'goal-1',
            phaseId: 'phase-history',
            title: '创建时的任务名',
            description: '创建时的任务内容',
            completionCriteria: ['创建时的标准'],
            execution30: '历史 30',
            execution60: '历史 60',
            execution100: '历史 100',
          },
          phase: makePhase({ id: 'phase-current', name: '迁移后的当前阶段' }),
          phaseId: 'phase-current',
          phaseName: '迁移后的当前阶段',
        }),
      )
    const { wrapper } = await mountView()

    const breadcrumb = wrapper.get('[data-testid="record-breadcrumb"]')
    expect(breadcrumb.text()).toContain('迁移后的当前阶段')
    expect(breadcrumb.find('a[href="/goals/goal-1/phases/phase-current"]').exists()).toBe(true)
    expect(breadcrumb.text()).not.toContain('历史阶段')
    expect(wrapper.text()).toContain('创建时的 Task 定义快照')
    expect(wrapper.text()).toContain('创建时的任务名')
    expect(wrapper.text()).toContain('历史 30')
    expect(wrapper.text()).toContain('快照是创建时的历史定义')
    expect(wrapper.text()).toContain('不代表记录创建时的阶段')
    expect(wrapper.text()).toContain('当前 Task 上下文')
  })
})

describe('RecordDetailView recordId 切换竞态、卸载与弹窗清理', () => {
  it('切换 recordId 立即清空旧数据并取消旧记录请求，旧 record 响应不会串入新 ID', async () => {
    const recordA = deferred<ApiResult<ExecutionRecordDetail>>()
    const recordB = deferred<ApiResult<ExecutionRecordDetail>>()
    recordHandler = (id) => (id === 'record-1' ? recordA.promise : recordB.promise)

    const { wrapper, router } = await mountView('record-1')
    expect(recordRequests).toHaveLength(1)
    expect(recordRequests[0]!.signal?.aborted).toBe(false)

    recordA.resolve(ok(makeRecord({ id: 'record-1', taskTitle: '旧记录标题' })))
    await settle()
    expect(wrapper.get('h1').text()).toBe('旧记录标题')
    const oldFeedbackRequest = feedbackRequests[0]!
    expect(oldFeedbackRequest.id).toBe('record-1')
    recordRequests = []
    feedbackRequests = []

    // 进入新的 recordId：请求代次变化，旧请求被中止，旧反馈响应不再计数。
    await router.push('/records/record-2')
    await flushPromises()
    expect(recordRequests.map((request) => request.id)).toEqual(['record-2'])
    expect(recordRequests[0]!.signal?.aborted).toBe(false)
    expect(recordRequests[0]!.path).toBe('/execution-records/record-2')
    expect(oldFeedbackRequest.signal?.aborted).toBe(true)
    expect(wrapper.text()).not.toContain('旧记录标题')
    expect(wrapper.text()).not.toContain('反馈')
    expect(wrapper.find('.loading-block').exists()).toBe(true)

    recordB.resolve(ok(makeRecord({ id: 'record-2', taskTitle: '新记录标题' })))
    await settle()
    expect(wrapper.get('h1').text()).toBe('新记录标题')
    expect(feedbackRequests.map((request) => request.id)).toEqual(['record-2'])
  })

  it('切换 recordId 前已发出的旧 record 响应即使晚到也不会展示，也不会触发旧 feedback 请求', async () => {
    const recordA = deferred<ApiResult<ExecutionRecordDetail>>()
    const recordB = deferred<ApiResult<ExecutionRecordDetail>>()
    recordHandler = (id) => (id === 'record-1' ? recordA.promise : recordB.promise)

    const { wrapper, router } = await mountView('record-1')
    const requestA = recordRequests[0]!
    expect(requestA.signal?.aborted).toBe(false)

    await router.push('/records/record-2')
    await flushPromises()
    expect(recordRequests.map((request) => request.id)).toEqual(['record-1', 'record-2'])
    expect(requestA.signal?.aborted).toBe(true)
    expect(recordRequests[1]!.signal?.aborted).toBe(false)

    // 旧请求像忽略 AbortSignal 一样迟到返回，仍必须被代次守卫忽略。
    recordA.resolve(ok(makeRecord({ id: 'record-1', taskTitle: '旧记录标题' })))
    await settle()
    expect(wrapper.text()).not.toContain('旧记录标题')
    expect(feedbackRequests).toHaveLength(0)
    expect(wrapper.find('.loading-block').exists()).toBe(true)

    recordB.resolve(ok(makeRecord({ id: 'record-2', taskTitle: '新记录标题' })))
    await settle()
    expect(wrapper.get('h1').text()).toBe('新记录标题')
    expect(feedbackRequests.map((request) => request.id)).toEqual(['record-2'])
  })

  it('切换 recordId 后旧 feedback 成功响应不会覆盖新记录反馈', async () => {
    const feedbackA = deferred<ApiResult<Feedback[]>>()
    const feedbackB = deferred<ApiResult<Feedback[]>>()
    feedbackHandler = (id) => (id === 'record-1' ? feedbackA.promise : feedbackB.promise)
    recordHandler = (id) =>
      ok(makeRecord({ id, taskTitle: id === 'record-1' ? '旧记录标题' : '新记录标题' }))

    const { wrapper, router } = await mountView('record-1')
    expect(wrapper.text()).not.toContain('旧记录的反馈内容')
    expect(feedbackRequests.map((request) => request.id)).toEqual(['record-1'])
    expect(feedbackRequests[0]!.signal?.aborted).toBe(false)

    await router.push('/records/record-2')
    await flushPromises()
    expect(feedbackRequests[0]!.signal?.aborted).toBe(true)
    expect(feedbackRequests.map((request) => request.id)).toEqual(['record-1', 'record-2'])

    feedbackA.resolve(ok([makeFeedback({ id: 'fb-a', actualResult: '旧记录的反馈内容' })]))
    await settle()
    expect(wrapper.text()).not.toContain('旧记录的反馈内容')

    feedbackB.resolve(ok([makeFeedback({ id: 'fb-b', actualResult: '新记录的反馈内容' })]))
    await settle()
    expect(wrapper.text()).toContain('新记录的反馈内容')
    expect(wrapper.text()).not.toContain('旧记录的反馈内容')
  })

  it('切换 recordId 后旧 feedback 失败回退也不会写入新记录', async () => {
    const feedbackA = deferred<ApiResult<Feedback[]>>()
    const feedbackB = deferred<ApiResult<Feedback[]>>()
    feedbackHandler = (id) => (id === 'record-1' ? feedbackA.promise : feedbackB.promise)
    recordHandler = (id) =>
      ok(
        makeRecord({
          id,
          taskTitle: id === 'record-1' ? '旧记录标题' : '新记录标题',
          feedbacks: [makeFeedback({ id: 'fb-fallback', actualResult: '旧记录的回退反馈' })],
        }),
      )

    const { wrapper, router } = await mountView('record-1')
    await router.push('/records/record-2')
    await flushPromises()

    feedbackA.reject(new Error('旧反馈加载失败'))
    await settle()
    expect(wrapper.text()).not.toContain('旧记录的回退反馈')
    expect(wrapper.text()).toContain('新记录标题')

    feedbackB.resolve(ok([makeFeedback({ id: 'fb-b', actualResult: '新记录的反馈内容' })]))
    await settle()
    expect(wrapper.text()).toContain('新记录的反馈内容')
    expect(wrapper.text()).not.toContain('旧记录的回退反馈')
  })

  it('卸载时取消在途 record 与 feedback 请求，迟到响应不再落地', async () => {
    const recordPending = deferred<ApiResult<ExecutionRecordDetail>>()
    recordHandler = () => recordPending.promise
    const first = await mountView('record-1')
    const recordRequest = recordRequests[0]!
    expect(recordRequest.signal?.aborted).toBe(false)
    first.wrapper.unmount()
    wrapperList = []
    expect(recordRequest.signal?.aborted).toBe(true)
    recordPending.resolve(ok(makeRecord({ id: 'record-1', taskTitle: '卸载后的旧响应' })))
    await settle()
    expect(feedbackRequests).toHaveLength(0)

    const feedbackPending = deferred<ApiResult<Feedback[]>>()
    installDefaultGet()
    feedbackHandler = () => feedbackPending.promise
    const second = await mountView('record-1')
    expect(feedbackRequests).toHaveLength(1)
    const feedbackRequest = feedbackRequests[0]!
    expect(feedbackRequest.signal?.aborted).toBe(false)
    second.wrapper.unmount()
    expect(feedbackRequest.signal?.aborted).toBe(true)
    feedbackPending.resolve(ok([makeFeedback({ id: 'fb-late', actualResult: '卸载后的迟到反馈' })]))
    await settle()
    expect(second.wrapper.text()).not.toContain('卸载后的迟到反馈')
  })

  it('切换 recordId 时立即关闭确认弹窗、反馈弹窗与 ConfirmDialog', async () => {
    recordHandler = (id) =>
      ok(makeRecord({ id, taskTitle: id === 'record-1' ? '旧记录标题' : '新记录标题' }))

    const { wrapper, router } = await mountView('record-1')

    await buttonByText(wrapper, '填写执行结果').trigger('click')
    await settle()
    expect(confirmModal(wrapper)).toBeTruthy()

    await buttonByText(wrapper, '添加反馈').trigger('click')
    await settle()
    expect(feedbackModal(wrapper)).toBeTruthy()

    await buttonByText(wrapper, '软删除记录').trigger('click')
    await settle()
    expect(wrapper.find('[data-testid="confirm-dialog"]').exists()).toBe(true)
    expect(wrapper.get('[data-testid="confirm-dialog"]').attributes('data-title')).toBe(
      '软删除这条执行事实？',
    )

    await router.push('/records/record-2')
    await settle()

    expect(wrapper.get('h1').text()).toBe('新记录标题')
    expect(wrapper.find('[data-testid="execution-confirm-modal"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="feedback-modal"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="confirm-dialog"]').exists()).toBe(false)
    expect(wrapper.findAllComponents({ name: 'ExecutionConfirmModal' })).toHaveLength(0)
    expect(wrapper.findAllComponents({ name: 'FeedbackModal' })).toHaveLength(0)
  })

  it('旧弹窗会话的迟到事件不会刷新、关闭或覆盖新记录上的新弹窗', async () => {
    recordHandler = (id) =>
      ok(makeRecord({ id, taskTitle: id === 'record-1' ? '旧记录标题' : '新记录标题' }))
    feedbackHandler = (id) =>
      ok([
        makeFeedback({
          id: `fb-${id}`,
          executionRecordId: id,
          actualResult: id === 'record-1' ? '旧记录反馈' : '新记录反馈',
        }),
      ])

    const { wrapper, router } = await mountView('record-1')
    await buttonByText(wrapper, '填写执行结果').trigger('click')
    await settle()
    const oldConfirm = wrapper.findComponent({ name: 'ExecutionConfirmModal' })
    expect(oldConfirm.exists()).toBe(true)

    await buttonByText(wrapper, '编辑反馈').trigger('click')
    await settle()
    const oldFeedback = wrapper.findComponent({ name: 'FeedbackModal' })
    expect(oldFeedback.exists()).toBe(true)

    await router.push('/records/record-2')
    await settle()
    expect(wrapper.get('h1').text()).toBe('新记录标题')
    expect(recordRequestsFor('record-2')).toHaveLength(1)

    // 在新记录上重新打开两个弹窗。
    await buttonByText(wrapper, '填写执行结果').trigger('click')
    await settle()
    const newConfirm = confirmModal(wrapper)
    expect(newConfirm).toBeTruthy()

    await buttonByText(wrapper, '添加反馈').trigger('click')
    await settle()
    const newFeedback = feedbackModal(wrapper)
    expect(newFeedback).toBeTruthy()

    const recordRequestsBefore = recordRequestsFor('record-2').length
    const feedbackRequestsBefore = feedbackRequestsFor('record-2').length

    // 旧实例在卸载后仍可能完成异步提交并发出事件：不得影响新会话。
    oldConfirm.vm.$emit('confirmed', makeRecord({ id: 'record-1' }))
    oldConfirm.vm.$emit('conflict')
    oldConfirm.vm.$emit('close')
    oldFeedback.vm.$emit('saved', makeFeedback({ id: 'fb-record-1' }))
    oldFeedback.vm.$emit('close')
    await settle()

    expect(recordRequestsFor('record-2')).toHaveLength(recordRequestsBefore)
    expect(feedbackRequestsFor('record-2')).toHaveLength(feedbackRequestsBefore)
    expect(confirmModal(wrapper)).toBeTruthy()
    expect(feedbackModal(wrapper)).toBeTruthy()
    expect(wrapper.get('h1').text()).toBe('新记录标题')
  })
})

describe('RecordDetailView 弹窗与写操作回归', () => {
  it('确认冲突：关闭旧确认弹窗并刷新当前记录', async () => {
    let current = makeRecord({ id: 'record-1' })
    recordHandler = () => ok(current)
    const { wrapper } = await mountView()

    await buttonByText(wrapper, '填写执行结果').trigger('click')
    await settle()
    const modal = confirmModal(wrapper)
    expect(modal).toBeTruthy()
    expect(modal!.props('record').id).toBe('record-1')

    current = makeRecord({
      id: 'record-1',
      status: 'CONFIRMED',
      result: 60,
      actualDate: '2026-12-21',
      actualContent: '完成阅读',
    })
    modal!.vm.$emit('conflict')
    await settle()

    expect(confirmModal(wrapper)).toBeUndefined()
    expect(recordRequestsFor('record-1')).toHaveLength(2)
    expect(wrapper.findAll('button').some((button) => button.text().includes('填写执行结果'))).toBe(
      false,
    )
    expect(wrapper.text()).toContain('已确认')
  })

  it('确认成功会刷新并关闭，单纯关闭弹窗不会产生刷新', async () => {
    let current = makeRecord({ id: 'record-1' })
    recordHandler = () => ok(current)
    const { wrapper } = await mountView()

    await buttonByText(wrapper, '填写执行结果').trigger('click')
    await settle()
    const modal = confirmModal(wrapper)!
    modal.vm.$emit('close')
    await settle()
    expect(confirmModal(wrapper)).toBeUndefined()
    expect(recordRequestsFor('record-1')).toHaveLength(1)

    await buttonByText(wrapper, '填写执行结果').trigger('click')
    await settle()
    const reopened = confirmModal(wrapper)!
    current = makeRecord({
      id: 'record-1',
      status: 'CONFIRMED',
      result: 60,
      actualDate: '2026-12-21',
      actualContent: '完成阅读',
    })
    reopened.vm.$emit('confirmed', current)
    reopened.vm.$emit('close')
    await settle()

    expect(confirmModal(wrapper)).toBeUndefined()
    expect(recordRequestsFor('record-1')).toHaveLength(2)
    expect(wrapper.text()).toContain('已确认')
    expect(feedbackRequestsFor('record-1')).toHaveLength(2)
  })

  it('同一记录重新打开确认后，旧会话迟到成功仍刷新且不关闭新弹窗', async () => {
    let current = makeRecord({ id: 'record-1' })
    recordHandler = () => ok(current)
    const { wrapper } = await mountView()
    await buttonByText(wrapper, '填写执行结果').trigger('click')
    await settle()
    const oldModal = confirmModal(wrapper)!
    oldModal.vm.$emit('close')
    await settle()

    await buttonByText(wrapper, '填写执行结果').trigger('click')
    await settle()
    const newModal = confirmModal(wrapper)!
    oldModal.vm.$emit('close')
    await settle()
    expect(confirmModal(wrapper)).toBeTruthy()

    current = makeRecord({ id: 'record-1', status: 'CONFIRMED', result: 60, actualDate: '2026-12-21' })
    oldModal.vm.$emit('confirmed', current)
    await settle()
    expect(recordRequestsFor('record-1')).toHaveLength(2)
    expect(wrapper.text()).toContain('已确认')
    expect(confirmModal(wrapper)).toBeTruthy()
    expect(newModal.props('record').id).toBe('record-1')
    newModal.vm.$emit('close')
  })

  it('重新打开反馈后，旧会话迟到 saved 仍刷新列表且不关闭新弹窗', async () => {
    const { wrapper } = await mountView()
    await buttonByText(wrapper, '添加反馈').trigger('click')
    await settle()
    const oldModal = feedbackModal(wrapper)!
    oldModal.vm.$emit('close')
    await settle()

    await buttonByText(wrapper, '添加反馈').trigger('click')
    await settle()
    expect(feedbackModal(wrapper)).toBeTruthy()
    const before = feedbackRequestsFor('record-1').length
    oldModal.vm.$emit('saved', makeFeedback({ id: 'feedback-late' }))
    await settle()
    expect(feedbackRequestsFor('record-1')).toHaveLength(before + 1)
    expect(feedbackModal(wrapper)).toBeTruthy()
    oldModal.vm.$emit('close')
    expect(feedbackModal(wrapper)).toBeTruthy()
  })

  it('整个组件卸载后，迟到 confirmed / conflict / saved 不再触发孤儿请求', async () => {
    const { wrapper } = await mountView()
    await buttonByText(wrapper, '填写执行结果').trigger('click')
    await settle()
    const confirm = confirmModal(wrapper)!
    confirm.vm.$emit('close')
    await settle()
    await buttonByText(wrapper, '添加反馈').trigger('click')
    await settle()
    const feedback = feedbackModal(wrapper)!
    const recordBefore = recordRequestsFor('record-1').length
    const feedbackBefore = feedbackRequestsFor('record-1').length

    wrapper.unmount()
    confirm.vm.$emit('confirmed', makeRecord({ id: 'record-1', status: 'CONFIRMED', result: 60 }))
    confirm.vm.$emit('conflict')
    feedback.vm.$emit('saved', makeFeedback({ id: 'feedback-late' }))
    await settle()
    expect(recordRequestsFor('record-1')).toHaveLength(recordBefore)
    expect(feedbackRequestsFor('record-1')).toHaveLength(feedbackBefore)
  })

  it('软删除与恢复记录：确认后调用正确 ID 的接口、提示并刷新', async () => {
    let current = makeRecord({ id: 'record-1' })
    recordHandler = () => ok(current)
    deleteMock.mockImplementation(async () => {
      current = makeRecord({ id: 'record-1', deletedAt: '2026-12-22T00:00:00.000Z' })
      return ok(null)
    })
    postMock.mockImplementation(async () => {
      current = makeRecord({ id: 'record-1', deletedAt: null })
      return ok(null)
    })

    const { wrapper, app } = await mountView()
    expect(wrapper.find('[data-testid="confirm-dialog"]').exists()).toBe(false)

    await buttonByText(wrapper, '软删除记录').trigger('click')
    await settle()
    expect(wrapper.get('[data-testid="confirm-dialog"]').attributes('data-title')).toBe(
      '软删除这条执行事实？',
    )
    await wrapper.get('[data-testid="confirm-dialog-confirm"]').trigger('click')
    await settle()

    expect(deleteMock).toHaveBeenCalledWith('/execution-records/record-1')
    expect(wrapper.find('[data-testid="confirm-dialog"]').exists()).toBe(false)
    expect(app.toasts.map((toast) => toast.message)).toContain(
      '执行记录已软删除，可从包含已删除的视图中恢复。',
    )
    expect(recordRequestsFor('record-1')).toHaveLength(2)
    expect(wrapper.text()).toContain('已软删除 · 可恢复')
    expect(wrapper.text()).toContain('这条记录已被软删除')

    await buttonByText(wrapper, '恢复记录').trigger('click')
    await settle()
    expect(postMock).toHaveBeenCalledWith('/execution-records/record-1/restore', {})
    expect(app.toasts.map((toast) => toast.message)).toContain(
      '执行记录已恢复原确认状态，并重新参与查询和统计。',
    )
    expect(recordRequestsFor('record-1')).toHaveLength(3)
    expect(wrapper.text()).not.toContain('这条记录已被软删除')
    expect(wrapper.findAll('button').some((button) => button.text().includes('恢复记录'))).toBe(false)
  })

  it('取消删除记录只关闭 ConfirmDialog，不调用接口', async () => {
    const { wrapper } = await mountView()
    await buttonByText(wrapper, '软删除记录').trigger('click')
    await settle()
    expect(wrapper.find('[data-testid="confirm-dialog"]').exists()).toBe(true)

    await wrapper.get('[data-testid="confirm-dialog-cancel"]').trigger('click')
    await settle()
    expect(deleteMock).not.toHaveBeenCalled()
    expect(wrapper.find('[data-testid="confirm-dialog"]').exists()).toBe(false)
    expect(recordRequestsFor('record-1')).toHaveLength(1)
  })

  it('反馈添加、编辑与保存：保留独立接口参数，保存后只刷新反馈', async () => {
    const feedback = makeFeedback({ id: 'feedback-1', actualResult: '已有反馈内容' })
    feedbackHandler = () => ok([feedback])
    const { wrapper } = await mountView()
    expect(wrapper.text()).toContain('已有反馈内容')
    expect(feedbackRequestsFor('record-1')).toHaveLength(1)

    await buttonByText(wrapper, '添加反馈').trigger('click')
    await settle()
    const addModal = feedbackModal(wrapper)
    expect(addModal).toBeTruthy()
    expect(addModal!.props('goalId')).toBe('goal-1')
    expect(addModal!.props('taskId')).toBe('task-1')
    expect(addModal!.props('executionRecordId')).toBe('record-1')
    expect(addModal!.props('feedback')).toBeNull()

    const created = makeFeedback({ id: 'feedback-2', actualResult: '新增的反馈内容' })
    addModal!.vm.$emit('saved', created)
    addModal!.vm.$emit('close')
    await settle()
    expect(feedbackRequestsFor('record-1')).toHaveLength(2)
    expect(recordRequestsFor('record-1')).toHaveLength(1)
    expect(feedbackModal(wrapper)).toBeUndefined()

    await buttonByText(wrapper, '编辑反馈').trigger('click')
    await settle()
    const editModal = feedbackModal(wrapper)
    expect(editModal).toBeTruthy()
    expect(editModal!.props('feedback').id).toBe('feedback-1')
    editModal!.vm.$emit('close')
    await settle()
    expect(feedbackRequestsFor('record-1')).toHaveLength(2)
  })

  it('反馈软删除与恢复：确认后调用接口、提示并局部刷新反馈', async () => {
    let currentFeedback = makeFeedback({ id: 'feedback-1' })
    feedbackHandler = () => ok([currentFeedback])
    deleteMock.mockImplementation(async () => {
      currentFeedback = makeFeedback({
        id: 'feedback-1',
        deletedAt: '2026-12-22T00:00:00.000Z',
      })
      return ok(null)
    })
    postMock.mockImplementation(async () => {
      currentFeedback = makeFeedback({ id: 'feedback-1', deletedAt: null })
      return ok(null)
    })

    const { wrapper, app } = await mountView()
    await buttonByText(wrapper, '软删除反馈').trigger('click')
    await settle()
    expect(wrapper.get('[data-testid="confirm-dialog"]').attributes('data-title')).toBe(
      '软删除这条反馈？',
    )
    await wrapper.get('[data-testid="confirm-dialog-confirm"]').trigger('click')
    await settle()

    expect(deleteMock).toHaveBeenCalledWith('/feedback/feedback-1')
    expect(app.toasts.map((toast) => toast.message)).toContain(
      '反馈已软删除，可恢复；执行记录不变。',
    )
    expect(feedbackRequestsFor('record-1')).toHaveLength(2)
    expect(recordRequestsFor('record-1')).toHaveLength(1)
    expect(wrapper.find('.feedback-item.deleted').exists()).toBe(true)
    expect(buttonByText(wrapper, '恢复反馈')).toBeTruthy()

    await buttonByText(wrapper, '恢复反馈').trigger('click')
    await settle()
    expect(postMock).toHaveBeenCalledWith('/feedback/feedback-1/restore', {})
    expect(app.toasts.map((toast) => toast.message)).toContain('反馈已恢复。')
    expect(feedbackRequestsFor('record-1')).toHaveLength(3)
    expect(wrapper.find('.feedback-item.deleted').exists()).toBe(false)
    expect(wrapper.findAll('button').some((button) => button.text().includes('恢复反馈'))).toBe(
      false,
    )
  })

  it('反馈加载失败回退到 detail.feedbacks，只局部处理，不把整页变成错误', async () => {
    const fallback = makeFeedback({ id: 'fallback-feedback', actualResult: '回退的反馈内容' })
    recordHandler = () => ok(makeRecord({ feedbacks: [fallback] }))
    feedbackHandler = () => Promise.reject(new Error('关联反馈加载失败'))
    const { wrapper } = await mountView()

    expect(wrapper.text()).toContain('回退的反馈内容')
    expect(wrapper.text()).toContain('每日阅读')
    expect(wrapper.find('.error-block').exists()).toBe(false)
    expect(wrapper.text()).not.toContain('关联反馈加载失败')
  })

  it('切换路由后旧的记录删除回调不会提示或刷新新记录', async () => {
    const pendingDelete = deferred<ApiResult<unknown>>()
    deleteMock.mockImplementation(() => pendingDelete.promise)
    recordHandler = (id) =>
      ok(makeRecord({ id, taskTitle: id === 'record-1' ? '旧记录标题' : '新记录标题' }))

    const { wrapper, router, app } = await mountView('record-1')
    await buttonByText(wrapper, '软删除记录').trigger('click')
    await settle()
    await wrapper.get('[data-testid="confirm-dialog-confirm"]').trigger('click')
    await flushPromises()
    expect(deleteMock).toHaveBeenCalledWith('/execution-records/record-1')

    await router.push('/records/record-2')
    await settle()
    expect(wrapper.get('h1').text()).toBe('新记录标题')
    expect(recordRequestsFor('record-2')).toHaveLength(1)
    const toastCount = app.toasts.length

    pendingDelete.resolve(ok(null))
    await settle()

    expect(recordRequestsFor('record-2')).toHaveLength(1)
    expect(app.toasts).toHaveLength(toastCount)
    expect(wrapper.get('h1').text()).toBe('新记录标题')
    expect(wrapper.text()).not.toContain('旧记录标题')
    expect(wrapper.find('[data-testid="confirm-dialog"]').exists()).toBe(false)
  })

  it('切换路由后旧的记录恢复回调不会提示或刷新新记录', async () => {
    const pendingRestore = deferred<ApiResult<unknown>>()
    postMock.mockImplementation(() => pendingRestore.promise)
    recordHandler = (id) =>
      ok(
        makeRecord({
          id,
          taskTitle: id === 'record-1' ? '旧记录标题' : '新记录标题',
          deletedAt: id === 'record-1' ? '2026-12-22T00:00:00.000Z' : null,
        }),
      )

    const { wrapper, router, app } = await mountView('record-1')
    await buttonByText(wrapper, '恢复记录').trigger('click')
    await flushPromises()
    expect(postMock).toHaveBeenCalledWith('/execution-records/record-1/restore', {})
    expect(wrapper.text()).toContain('旧记录标题')

    await router.push('/records/record-2')
    await settle()
    expect(wrapper.get('h1').text()).toBe('新记录标题')
    expect(recordRequestsFor('record-2')).toHaveLength(1)
    const toastCount = app.toasts.length

    pendingRestore.resolve(ok(null))
    await settle()

    expect(recordRequestsFor('record-2')).toHaveLength(1)
    expect(app.toasts).toHaveLength(toastCount)
    expect(wrapper.get('h1').text()).toBe('新记录标题')
    expect(wrapper.text()).not.toContain('旧记录标题')
  })

  it('切换路由后旧的反馈删除回调不会提示或刷新新记录的反馈', async () => {
    const pendingDelete = deferred<ApiResult<unknown>>()
    deleteMock.mockImplementation(() => pendingDelete.promise)
    feedbackHandler = (id) =>
      ok([
        makeFeedback({
          id: `feedback-${id}`,
          executionRecordId: id,
          actualResult: id === 'record-1' ? '旧记录反馈' : '新记录反馈',
        }),
      ])
    recordHandler = (id) =>
      ok(makeRecord({ id, taskTitle: id === 'record-1' ? '旧记录标题' : '新记录标题' }))

    const { wrapper, router, app } = await mountView('record-1')
    await buttonByText(wrapper, '软删除反馈').trigger('click')
    await settle()
    await wrapper.get('[data-testid="confirm-dialog-confirm"]').trigger('click')
    await flushPromises()
    expect(deleteMock).toHaveBeenCalledWith('/feedback/feedback-record-1')

    await router.push('/records/record-2')
    await settle()
    expect(wrapper.text()).toContain('新记录反馈')
    const feedbackCountForNew = feedbackRequestsFor('record-2').length
    const toastCount = app.toasts.length

    pendingDelete.resolve(ok(null))
    await settle()

    expect(feedbackRequestsFor('record-2')).toHaveLength(feedbackCountForNew)
    expect(app.toasts).toHaveLength(toastCount)
    expect(wrapper.text()).toContain('新记录反馈')
    expect(wrapper.text()).not.toContain('旧记录反馈')
  })

  it('切换路由后旧的反馈恢复回调不会提示或刷新新记录', async () => {
    const pendingRestore = deferred<ApiResult<unknown>>()
    postMock.mockImplementation(() => pendingRestore.promise)
    feedbackHandler = (id) =>
      ok([
        makeFeedback({
          id: `feedback-${id}`,
          executionRecordId: id,
          actualResult: id === 'record-1' ? '旧记录反馈' : '新记录反馈',
          deletedAt: id === 'record-1' ? '2026-12-22T00:00:00.000Z' : null,
        }),
      ])
    recordHandler = (id) =>
      ok(makeRecord({ id, taskTitle: id === 'record-1' ? '旧记录标题' : '新记录标题' }))

    const { wrapper, router, app } = await mountView('record-1')
    await buttonByText(wrapper, '恢复反馈').trigger('click')
    await flushPromises()
    expect(postMock).toHaveBeenCalledWith('/feedback/feedback-record-1/restore', {})

    await router.push('/records/record-2')
    await settle()
    expect(wrapper.text()).toContain('新记录反馈')
    const feedbackCountForNew = feedbackRequestsFor('record-2').length
    const toastCount = app.toasts.length

    pendingRestore.resolve(ok(null))
    await settle()

    expect(feedbackRequestsFor('record-2')).toHaveLength(feedbackCountForNew)
    expect(app.toasts).toHaveLength(toastCount)
    expect(wrapper.text()).toContain('新记录反馈')
    expect(wrapper.text()).not.toContain('旧记录反馈')
  })
})

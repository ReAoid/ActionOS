import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { nextTick } from 'vue'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createMemoryHistory, createRouter } from 'vue-router'
import { api, type ApiResult } from '../../shared/api/client'
import type {
  ExecutionRecordItem,
  Feedback,
  Goal,
  Pagination,
  Phase,
  TaskDetail,
} from '../../shared/api/types'
import { useAppStore } from '../../stores/app'
import ExecutionConfirmModal from '../records/ExecutionConfirmModal.vue'
import FeedbackModal from '../records/FeedbackModal.vue'
import TaskDetailView from './TaskDetailView.vue'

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

type RequestKind = 'detail' | 'records' | 'pending' | 'feedback'

interface CapturedRequest {
  path: string
  pathname: string
  params: URLSearchParams
  signal?: AbortSignal
  kind: RequestKind
}

type Handler = (request: CapturedRequest) => ApiResult<any> | Promise<ApiResult<any>>

let requests: CapturedRequest[] = []
let mountedWrappers: VueWrapper[] = []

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

function makeTaskDetail(overrides: Partial<TaskDetail> = {}): TaskDetail {
  return {
    id: 'task-1',
    goalId: 'goal-1',
    phaseId: 'phase-1',
    title: '每日阅读',
    description: '每天阅读三十分钟',
    completionCriteria: ['完成连续阅读'],
    execution30: '阅读 10 分钟',
    execution60: '阅读 20 分钟',
    execution100: '阅读 30 分钟',
    plannedDate: '2026-12-22',
    plannedTime: '09:00',
    estimatedDuration: 30,
    priority: 'MEDIUM',
    status: 'TODO',
    createdAt: '2026-12-01T00:00:00.000Z',
    updatedAt: '2026-12-20T00:00:00.000Z',
    removedFromPlanAt: null,
    deletedAt: null,
    goal: makeGoal(),
    phase: makePhase(),
    dependencies: [],
    dependents: [],
    executionRecords: [],
    feedbacks: [],
    ...overrides,
  }
}

function makeRecord(overrides: Partial<ExecutionRecordItem> = {}): ExecutionRecordItem {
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
      completionCriteria: ['完成连续阅读'],
      execution30: '阅读 10 分钟',
      execution60: '阅读 20 分钟',
      execution100: '阅读 30 分钟',
    },
    source: 'PLANNED',
    createdAt: '2026-12-20T00:00:00.000Z',
    updatedAt: '2026-12-20T00:00:00.000Z',
    deletedAt: null,
    taskTitle: '每日阅读',
    taskStatus: 'TODO',
    taskPriority: 'MEDIUM',
    taskExecution30: '阅读 10 分钟',
    taskExecution60: '阅读 20 分钟',
    taskExecution100: '阅读 30 分钟',
    taskCompletionCriteria: ['完成连续阅读'],
    taskPlannedDate: '2026-12-22',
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
    ...overrides,
  }
}

function makeFeedback(overrides: Partial<Feedback> = {}): Feedback {
  return {
    id: 'feedback-1',
    goalId: 'goal-1',
    taskId: 'task-1',
    executionRecordId: null,
    observedAt: '2026-12-20T12:00:00.000Z',
    originalPlan: '',
    actualResult: '反馈实际结果',
    deviation: '',
    problem: '',
    causeAnalysis: '',
    nextAction: '',
    createdAt: '2026-12-20T12:00:00.000Z',
    updatedAt: '2026-12-20T12:00:00.000Z',
    deletedAt: null,
    ...overrides,
  }
}

function makePagination(overrides: Partial<Pagination> = {}): Pagination {
  return { page: 1, pageSize: 20, total: 0, totalPages: 1, ...overrides }
}

function ok<T>(data: T, pagination?: Pagination): ApiResult<T> {
  return {
    data,
    meta: {
      requestId: 'test-request',
      ...(pagination ? { pagination } : {}),
    },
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

function captureRequest(path: string, options?: { signal?: AbortSignal }): CapturedRequest {
  const [pathname, query = ''] = path.split('?')
  const params = new URLSearchParams(query)
  let kind: RequestKind
  if (pathname === '/feedback') {
    kind = 'feedback'
  } else if (pathname.endsWith('/execution-records')) {
    kind = params.get('status') === 'PENDING' ? 'pending' : 'records'
  } else if (/^\/tasks\/[^/]+$/.test(pathname)) {
    kind = 'detail'
  } else {
    throw new Error(`Unexpected request path: ${path}`)
  }
  const request: CapturedRequest = { path, pathname, params, signal: options?.signal, kind }
  requests.push(request)
  return request
}

function installMock(handlers: Partial<Record<RequestKind, Handler>>) {
  getMock.mockImplementation(((path: string, options?: { signal?: AbortSignal }) => {
    const request = captureRequest(path, options)
    const handler = handlers[request.kind]
    if (!handler) return Promise.reject(new Error(`Unexpected request: ${path}`))
    return Promise.resolve().then(() => handler(request))
  }) as any)
}

function defaultHandlers(task: TaskDetail = makeTaskDetail()): Record<RequestKind, Handler> {
  return {
    detail: () => ok(task),
    records: () => ok([makeRecord()], makePagination({ total: 1 })),
    pending: () => ok([makeRecord()], makePagination({ page: 1, pageSize: 1, total: 1, totalPages: 1 })),
    feedback: () => ok([makeFeedback()], makePagination({ total: 1 })),
  }
}

function createTestRouter() {
  const Stub = { template: '<div />' }
  return createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/tasks', name: 'tasks', component: Stub },
      { path: '/tasks/:taskId', name: 'task-detail', component: TaskDetailView },
      { path: '/goals/:goalId', name: 'goal-detail', component: Stub },
      { path: '/goals/:goalId/plan', name: 'goal-plan', component: Stub },
      { path: '/goals/:goalId/phases/:phaseId', name: 'phase-detail', component: Stub },
      { path: '/records', name: 'records', component: Stub },
      { path: '/records/:recordId', name: 'record-detail', component: Stub },
    ],
  })
}

async function mountView(taskId = 'task-1') {
  const pinia = createPinia()
  setActivePinia(pinia)
  const router = createTestRouter()
  await router.push(`/tasks/${taskId}`)
  await router.isReady()
  const wrapper = mount(TaskDetailView, {
    global: { plugins: [router, pinia] },
  })
  mountedWrappers.push(wrapper)
  await flushPromises()
  return { wrapper, router, pinia }
}

function requestsOf(kind: RequestKind) {
  return requests.filter((request) => request.kind === kind)
}

function scheduleButton(wrapper: VueWrapper) {
  const button = wrapper.findAll('button').find((item) => item.text().includes('创建新的日常安排'))
  expect(button).toBeTruthy()
  return button!
}

beforeEach(() => {
  getMock.mockReset()
  vi.mocked(api.post).mockReset()
  vi.mocked(api.put).mockReset()
  vi.mocked(api.patch).mockReset()
  vi.mocked(api.delete).mockReset()
  requests = []
  mountedWrappers = []
  document.body.innerHTML = ''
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
})

describe('TaskDetailView 独立加载与分页', () => {
  it('F1: 进入 TaskDetail 后详情、执行记录、待确认数量与反馈并发独立加载', async () => {
    const detailDeferred = deferred<ApiResult<TaskDetail>>()
    const recordsDeferred = deferred<ApiResult<ExecutionRecordItem[]>>()
    const pendingDeferred = deferred<ApiResult<ExecutionRecordItem[]>>()
    const feedbackDeferred = deferred<ApiResult<Feedback[]>>()
    installMock({
      detail: () => detailDeferred.promise,
      records: () => recordsDeferred.promise,
      pending: () => pendingDeferred.promise,
      feedback: () => feedbackDeferred.promise,
    })

    const { wrapper } = await mountView()

    // 四个请求在任意一个返回前都已发出，说明区域独立并发加载。
    expect(requests.map((request) => request.kind).sort()).toEqual([
      'detail',
      'feedback',
      'pending',
      'records',
    ])
    expect(wrapper.find('.loading-block').exists()).toBe(true)

    const detailRequest = requestsOf('detail')[0]!
    expect(detailRequest.pathname).toBe('/tasks/task-1')
    expect(detailRequest.params.get('includeHistory')).toBe('false')

    const recordsRequest = requestsOf('records')[0]!
    expect(recordsRequest.pathname).toBe('/tasks/task-1/execution-records')
    expect(recordsRequest.params.get('page')).toBe('1')
    expect(recordsRequest.params.get('pageSize')).toBe('20')
    expect(recordsRequest.params.get('sortBy')).toBe('recordDate')
    expect(recordsRequest.params.get('sortOrder')).toBe('desc')

    const pendingRequest = requestsOf('pending')[0]!
    expect(pendingRequest.pathname).toBe('/tasks/task-1/execution-records')
    expect(pendingRequest.params.get('status')).toBe('PENDING')
    expect(pendingRequest.params.get('page')).toBe('1')
    expect(pendingRequest.params.get('pageSize')).toBe('1')

    const feedbackRequest = requestsOf('feedback')[0]!
    expect(feedbackRequest.pathname).toBe('/feedback')
    expect(feedbackRequest.params.get('taskId')).toBe('task-1')
    expect(feedbackRequest.params.get('page')).toBe('1')
    expect(feedbackRequest.params.get('pageSize')).toBe('20')

    detailDeferred.resolve(ok(makeTaskDetail()))
    recordsDeferred.resolve(ok([makeRecord()], makePagination({ total: 1 })))
    pendingDeferred.resolve(
      ok([makeRecord()], makePagination({ page: 1, pageSize: 1, total: 1, totalPages: 1 })),
    )
    feedbackDeferred.resolve(ok([makeFeedback()], makePagination({ total: 1 })))
    await flushPromises()

    expect(wrapper.get('h1').text()).toBe('每日阅读')
    expect(wrapper.text()).toContain('2026年12月21日 · 待确认')
    expect(wrapper.text()).toContain('反馈实际结果')
    expect(wrapper.text()).toContain('有 1 条 PENDING 记录尚未确认')
  })

  it('F2: 执行记录请求失败时详情与反馈仍然显示，并提供独立重试入口', async () => {
    installMock({
      ...defaultHandlers(),
      records: () => {
        throw new Error('执行记录加载失败')
      },
    })
    const { wrapper } = await mountView()

    expect(wrapper.get('h1').text()).toBe('每日阅读')
    expect(wrapper.text()).toContain('反馈实际结果')
    expect(wrapper.text()).toContain('执行记录加载失败')
    expect(wrapper.text()).toContain('执行记录加载失败')
    expect(wrapper.find('.error-block').exists()).toBe(true)
  })

  it('F3: 反馈请求失败时详情与执行记录仍然显示，并提供独立重试入口', async () => {
    installMock({
      ...defaultHandlers(),
      feedback: () => {
        throw new Error('反馈加载失败')
      },
    })
    const { wrapper } = await mountView()

    expect(wrapper.get('h1').text()).toBe('每日阅读')
    expect(wrapper.text()).toContain('2026年12月21日 · 待确认')
    expect(wrapper.text()).toContain('反馈加载失败')
    expect(wrapper.find('.error-block').exists()).toBe(true)
  })

  it('F4: 执行记录失败后独立重试只重新请求执行记录', async () => {
    let failRecords = true
    installMock({
      ...defaultHandlers(),
      records: () => {
        if (failRecords) throw new Error('执行记录暂时不可用')
        return ok([makeRecord({ id: 'record-retry', actualContent: '重试后的执行记录' })], makePagination({ total: 1 }))
      },
    })
    const { wrapper } = await mountView()
    expect(wrapper.text()).toContain('执行记录暂时不可用')
    const before = {
      detail: requestsOf('detail').length,
      pending: requestsOf('pending').length,
      feedback: requestsOf('feedback').length,
    }
    requests = []
    failRecords = false

    await wrapper.get('.error-block button').trigger('click')
    await flushPromises()

    expect(requests.map((request) => request.kind)).toEqual(['records'])
    expect(requestsOf('detail')).toHaveLength(0)
    expect(requestsOf('pending')).toHaveLength(0)
    expect(requestsOf('feedback')).toHaveLength(0)
    expect(requestsOf('detail').length).toBe(0)
    expect(before.detail).toBe(1)
    expect(wrapper.text()).toContain('重试后的执行记录')
    expect(wrapper.find('.error-block').exists()).toBe(false)
  })

  it('F5: 反馈失败后独立重试只重新请求反馈', async () => {
    let failFeedback = true
    installMock({
      ...defaultHandlers(),
      feedback: () => {
        if (failFeedback) throw new Error('反馈暂时不可用')
        return ok([makeFeedback({ actualResult: '重试后的反馈内容' })], makePagination({ total: 1 }))
      },
    })
    const { wrapper } = await mountView()
    expect(wrapper.text()).toContain('反馈暂时不可用')
    requests = []
    failFeedback = false

    await wrapper.get('.error-block button').trigger('click')
    await flushPromises()

    expect(requests.map((request) => request.kind)).toEqual(['feedback'])
    expect(wrapper.text()).toContain('重试后的反馈内容')
    expect(wrapper.find('.error-block').exists()).toBe(false)
  })

  it('F6: 执行记录分页能正确切换页面并显示分页信息', async () => {
    installMock({
      ...defaultHandlers(),
      records: (request) => {
        const page = Number(request.params.get('page'))
        return ok(
          [
            makeRecord({
              id: `record-page-${page}`,
              actualContent: page === 2 ? '第二页执行记录' : '第一页执行记录',
            }),
          ],
          makePagination({ page, total: 25, totalPages: 2 }),
        )
      },
    })
    const { wrapper } = await mountView()
    expect(wrapper.text()).toContain('第一页执行记录')
    expect(wrapper.get('nav[aria-label="执行记录分页"]').text()).toContain('第 1 / 2 页 · 共 25 项')

    requests = []
    await wrapper.get('nav[aria-label="执行记录分页"]').findAll('button')[1]!.trigger('click')
    await flushPromises()

    expect(requests).toHaveLength(1)
    expect(requests[0]!.kind).toBe('records')
    expect(requests[0]!.params.get('page')).toBe('2')
    expect(wrapper.text()).toContain('第二页执行记录')
    expect(wrapper.text()).not.toContain('第一页执行记录')
    expect(wrapper.get('nav[aria-label="执行记录分页"]').text()).toContain('第 2 / 2 页 · 共 25 项')
  })

  it('F7: 反馈分页能正确切换页面并显示分页信息', async () => {
    installMock({
      ...defaultHandlers(),
      feedback: (request) => {
        const page = Number(request.params.get('page'))
        return ok(
          [makeFeedback({ id: `feedback-page-${page}`, actualResult: page === 2 ? '第二页反馈' : '第一页反馈' })],
          makePagination({ page, total: 25, totalPages: 2 }),
        )
      },
    })
    const { wrapper } = await mountView()
    expect(wrapper.text()).toContain('第一页反馈')
    expect(wrapper.get('nav[aria-label="反馈分页"]').text()).toContain('第 1 / 2 页 · 共 25 项')

    requests = []
    await wrapper.get('nav[aria-label="反馈分页"]').findAll('button')[1]!.trigger('click')
    await flushPromises()

    expect(requests).toHaveLength(1)
    expect(requests[0]!.kind).toBe('feedback')
    expect(requests[0]!.params.get('page')).toBe('2')
    expect(wrapper.text()).toContain('第二页反馈')
    expect(wrapper.text()).not.toContain('第一页反馈')
    expect(wrapper.get('nav[aria-label="反馈分页"]').text()).toContain('第 2 / 2 页 · 共 25 项')
  })

  it('F8: 待确认数量使用分页 total，而不是当前页 items.length', async () => {
    installMock({
      ...defaultHandlers(),
      pending: () =>
        ok([makeRecord()], makePagination({ page: 1, pageSize: 1, total: 12, totalPages: 12 })),
    })
    const { wrapper } = await mountView()

    const notice = wrapper.get('[data-testid="pending-notice"]')
    expect(notice.text()).toContain('有 12 条 PENDING 记录尚未确认')
    expect(notice.text()).not.toContain('有 1 条')
    expect(notice.get('a').attributes('href')).toBe('/records?taskId=task-1&batch=1')
  })

  it('F9: 确认执行记录后只刷新执行记录与待确认数量', async () => {
    installMock(defaultHandlers())
    const { wrapper } = await mountView()
    requests = []

    wrapper.findComponent(ExecutionConfirmModal).vm.$emit('confirmed', makeRecord())
    await flushPromises()

    expect(requests.map((request) => request.kind).sort()).toEqual(['pending', 'records'])
    expect(requestsOf('detail')).toHaveLength(0)
    expect(requestsOf('feedback')).toHaveLength(0)
    expect(requestsOf('records')[0]!.params.get('page')).toBe('1')
  })

  it('F10: 编辑反馈后只刷新反馈区域并回到第 1 页', async () => {
    installMock({
      ...defaultHandlers(),
      feedback: (request) => {
        const page = Number(request.params.get('page'))
        return ok([makeFeedback({ id: `feedback-${page}` })], makePagination({ page, total: 25, totalPages: 2 }))
      },
    })
    const { wrapper } = await mountView()
    await wrapper.get('nav[aria-label="反馈分页"]').findAll('button')[1]!.trigger('click')
    await flushPromises()
    requests = []

    wrapper.findComponent(FeedbackModal).vm.$emit('saved', makeFeedback())
    await flushPromises()

    expect(requests.map((request) => request.kind)).toEqual(['feedback'])
    expect(requests[0]!.params.get('page')).toBe('1')
    expect(requestsOf('detail')).toHaveLength(0)
    expect(requestsOf('records')).toHaveLength(0)
    expect(requestsOf('pending')).toHaveLength(0)
  })

  it('连续快速翻页时旧分页请求不覆盖新页面数据', async () => {
    const page2 = deferred<ApiResult<ExecutionRecordItem[]>>()
    const page3 = deferred<ApiResult<ExecutionRecordItem[]>>()
    let call = 0
    installMock({
      ...defaultHandlers(),
      records: (request) => {
        const page = Number(request.params.get('page'))
        if (page === 1) return ok([makeRecord({ actualContent: '第一页记录' })], makePagination({ page: 1, total: 50, totalPages: 3 }))
        call += 1
        return call === 1 ? page2.promise : page3.promise
      },
    })
    const { wrapper } = await mountView()
    requests = []

    await wrapper.get('nav[aria-label="执行记录分页"]').findAll('button')[1]!.trigger('click')
    await flushPromises()
    await wrapper.get('nav[aria-label="执行记录分页"]').findAll('button')[1]!.trigger('click')
    await flushPromises()
    expect(requests.map((request) => request.params.get('page'))).toEqual(['2', '3'])

    page3.resolve(
      ok([makeRecord({ id: 'record-page-3', actualContent: '第三页记录' })], makePagination({ page: 3, total: 50, totalPages: 3 })),
    )
    await flushPromises()
    expect(wrapper.text()).toContain('第三页记录')

    page2.resolve(
      ok([makeRecord({ id: 'record-page-2', actualContent: '第二页记录' })], makePagination({ page: 2, total: 50, totalPages: 3 })),
    )
    await flushPromises()
    expect(wrapper.text()).toContain('第三页记录')
    expect(wrapper.text()).not.toContain('第二页记录')
    expect(wrapper.get('nav[aria-label="执行记录分页"]').text()).toContain('第 3 / 3 页')
  })
})

describe('TaskDetailView 任务切换与卸载保护', () => {
  it('F11: 切换 Task ID 时立即清理旧任务数据与分页信息，再加载新任务', async () => {
    const taskA = makeTaskDetail({ id: 'task-a', title: '任务 A' })
    const taskB = makeTaskDetail({ id: 'task-b', title: '任务 B' })
    installMock({
      detail: () => ok(taskA),
      records: () => ok([makeRecord({ taskId: 'task-a', actualContent: '任务 A 的执行记录' })], makePagination({ page: 1, total: 25, totalPages: 2 })),
      pending: () => ok([], makePagination({ page: 1, pageSize: 1, total: 0, totalPages: 1 })),
      feedback: () => ok([makeFeedback({ taskId: 'task-a', actualResult: '任务 A 的反馈' })], makePagination({ total: 1 })),
    })
    const { wrapper, router } = await mountView('task-a')
    expect(wrapper.text()).toContain('任务 A')
    expect(wrapper.text()).toContain('任务 A 的执行记录')

    const taskBDetail = deferred<ApiResult<TaskDetail>>()
    const taskBRecords = deferred<ApiResult<ExecutionRecordItem[]>>()
    const taskBPending = deferred<ApiResult<ExecutionRecordItem[]>>()
    const taskBFeedback = deferred<ApiResult<Feedback[]>>()
    requests = []
    installMock({
      detail: () => taskBDetail.promise,
      records: () => taskBRecords.promise,
      pending: () => taskBPending.promise,
      feedback: () => taskBFeedback.promise,
    })

    await router.push('/tasks/task-b')
    await nextTick()
    await nextTick()

    // 旧任务数据与分页状态立即清空，页面显示新任务加载状态。
    expect(wrapper.text()).not.toContain('任务 A')
    expect(wrapper.text()).not.toContain('任务 A 的执行记录')
    expect(wrapper.text()).not.toContain('任务 A 的反馈')
    expect(wrapper.find('.loading-block').exists()).toBe(true)
    expect(requestsOf('detail')[0]!.pathname).toBe('/tasks/task-b')
    expect(requestsOf('records')[0]!.params.get('page')).toBe('1')
    expect(requestsOf('feedback')[0]!.params.get('page')).toBe('1')

    taskBDetail.resolve(ok(taskB))
    taskBRecords.resolve(ok([makeRecord({ taskId: 'task-b', id: 'record-b', actualContent: '任务 B 的执行记录' })], makePagination({ total: 1 })))
    taskBPending.resolve(ok([], makePagination({ page: 1, pageSize: 1, total: 0, totalPages: 1 })))
    taskBFeedback.resolve(ok([makeFeedback({ taskId: 'task-b', id: 'feedback-b', actualResult: '任务 B 的反馈' })], makePagination({ total: 1 })))
    await flushPromises()

    expect(wrapper.get('h1').text()).toBe('任务 B')
    expect(wrapper.text()).toContain('任务 B 的执行记录')
    expect(wrapper.text()).toContain('任务 B 的反馈')
    expect(wrapper.text()).not.toContain('任务 A')
  })

  it('F12: 旧任务请求晚于新任务返回时不覆盖新任务数据', async () => {
    const taskA = makeTaskDetail({ id: 'task-a', title: '旧任务 A' })
    const taskB = makeTaskDetail({ id: 'task-b', title: '新任务 B' })
    const oldDetail = deferred<ApiResult<TaskDetail>>()
    const oldRecords = deferred<ApiResult<ExecutionRecordItem[]>>()
    const oldPending = deferred<ApiResult<ExecutionRecordItem[]>>()
    const oldFeedback = deferred<ApiResult<Feedback[]>>()
    let servingOld = true
    installMock({
      detail: () => (servingOld ? oldDetail.promise : ok(taskB)),
      records: () =>
        servingOld
          ? oldRecords.promise
          : ok([makeRecord({ taskId: 'task-b', id: 'record-b', actualContent: '新任务 B 的执行记录' })], makePagination({ total: 1 })),
      pending: () =>
        servingOld
          ? oldPending.promise
          : ok([], makePagination({ page: 1, pageSize: 1, total: 0, totalPages: 1 })),
      feedback: () =>
        servingOld
          ? oldFeedback.promise
          : ok([makeFeedback({ taskId: 'task-b', id: 'feedback-b', actualResult: '新任务 B 的反馈' })], makePagination({ total: 1 })),
    })

    const { wrapper, router } = await mountView('task-a')
    expect(requestsOf('detail')[0]!.signal?.aborted).toBe(false)

    servingOld = false
    await router.push('/tasks/task-b')
    await nextTick()
    await nextTick()
    await flushPromises()

    expect(wrapper.get('h1').text()).toBe('新任务 B')
    expect(wrapper.text()).toContain('新任务 B 的执行记录')
    expect(wrapper.text()).toContain('新任务 B 的反馈')

    oldDetail.resolve(ok(taskA))
    oldRecords.resolve(ok([makeRecord({ taskId: 'task-a', id: 'record-a', actualContent: '旧任务 A 的执行记录' })], makePagination({ total: 1 })))
    oldPending.resolve(ok([makeRecord({ taskId: 'task-a' })], makePagination({ page: 1, pageSize: 1, total: 5, totalPages: 5 })))
    oldFeedback.resolve(ok([makeFeedback({ taskId: 'task-a', id: 'feedback-a', actualResult: '旧任务 A 的反馈' })], makePagination({ total: 1 })))
    await flushPromises()

    expect(wrapper.get('h1').text()).toBe('新任务 B')
    expect(wrapper.text()).toContain('新任务 B 的执行记录')
    expect(wrapper.text()).not.toContain('旧任务 A')
    expect(wrapper.text()).not.toContain('旧任务 A 的执行记录')
    expect(wrapper.text()).not.toContain('旧任务 A 的反馈')
    expect(wrapper.text()).not.toContain('有 5 条 PENDING 记录')
  })

  it('F13: 页面卸载后取消未完成请求且不再更新已卸载页面', async () => {
    const detailDeferred = deferred<ApiResult<TaskDetail>>()
    const recordsDeferred = deferred<ApiResult<ExecutionRecordItem[]>>()
    const pendingDeferred = deferred<ApiResult<ExecutionRecordItem[]>>()
    const feedbackDeferred = deferred<ApiResult<Feedback[]>>()
    installMock({
      detail: () => detailDeferred.promise,
      records: () => recordsDeferred.promise,
      pending: () => pendingDeferred.promise,
      feedback: () => feedbackDeferred.promise,
    })
    const { wrapper, pinia } = await mountView()
    const signals = requests.map((request) => request.signal)
    expect(signals).toHaveLength(4)
    expect(signals.every((signal) => signal && !signal.aborted)).toBe(true)

    wrapper.unmount()
    expect(signals.every((signal) => signal?.aborted)).toBe(true)

    detailDeferred.resolve(ok(makeTaskDetail()))
    recordsDeferred.resolve(ok([makeRecord()], makePagination({ total: 1 })))
    pendingDeferred.resolve(ok([makeRecord()], makePagination({ page: 1, pageSize: 1, total: 3, totalPages: 3 })))
    feedbackDeferred.resolve(ok([makeFeedback()], makePagination({ total: 1 })))
    await flushPromises()

    const store = useAppStore(pinia)
    expect(store.toasts).toHaveLength(0)
  })
})

describe('TaskDetailView 关联导航与操作条件', () => {
  it('F14: 目标已软删除时不显示可用目标链接和 Working Plan 链接', async () => {
    const task = makeTaskDetail({
      goal: makeGoal({ deletedAt: '2026-12-21T00:00:00.000Z' }),
    })
    installMock(defaultHandlers(task))
    const { wrapper } = await mountView()

    expect(wrapper.find('a[href="/goals/goal-1"]').exists()).toBe(false)
    expect(wrapper.find('a[href="/goals/goal-1/plan"]').exists()).toBe(false)
    expect(wrapper.text()).toContain('学习目标')
    expect(wrapper.text()).toContain('目标已删除')
    expect(wrapper.text()).toContain('所属目标已软删除，无法进入 Working Plan 修改定义')
    // 阶段自身虽未删除，但所属目标删除后阶段详情同样不可用，不能保留死链。
    expect(wrapper.find('a[href="/goals/goal-1/phases/phase-1"]').exists()).toBe(false)
    expect(wrapper.text()).toContain('基础阶段')
    expect(wrapper.text()).not.toContain('阶段已删除')
  })

  it('F15: 阶段已软删除时不显示可用阶段链接', async () => {
    const task = makeTaskDetail({
      phase: makePhase({ deletedAt: '2026-12-21T00:00:00.000Z' }),
    })
    installMock(defaultHandlers(task))
    const { wrapper } = await mountView()

    expect(wrapper.find('a[href="/goals/goal-1/phases/phase-1"]').exists()).toBe(false)
    expect(wrapper.text()).toContain('基础阶段')
    expect(wrapper.text()).toContain('阶段已删除')
    expect(wrapper.find('a[href="/goals/goal-1"]').exists()).toBe(true)
    expect(wrapper.find('a[href="/goals/goal-1/plan"]').exists()).toBe(true)
  })

  const scheduleCases: Array<[string, Partial<TaskDetail>, string]> = [
    ['F16: 任务已完成', { status: 'COMPLETED' }, '已完成的任务不能创建新的日常安排。'],
    ['F17: 任务已取消', { status: 'CANCELLED' }, '已取消的任务不能创建新的日常安排。'],
    [
      'F18: 任务已移出计划',
      { removedFromPlanAt: '2026-12-21T00:00:00.000Z' },
      '已移出当前计划的任务不能创建新的日常安排',
    ],
    [
      'F19: 任务已软删除',
      { deletedAt: '2026-12-21T00:00:00.000Z' },
      '已软删除的任务不能创建新的日常安排',
    ],
  ]

  for (const [name, overrides, reason] of scheduleCases) {
    it(`${name}：不能创建新的日常安排`, async () => {
      installMock(defaultHandlers(makeTaskDetail(overrides)))
      const { wrapper } = await mountView()

      const button = scheduleButton(wrapper)
      expect(button.attributes('disabled')).toBeDefined()
      expect(wrapper.text()).toContain(reason)
    })
  }

  it('F20: Feedback 存在 executionRecordId 时显示关联事实与可用执行记录详情链接', async () => {
    installMock({
      ...defaultHandlers(),
      feedback: () =>
        ok(
          [
            makeFeedback({ id: 'feedback-linked', executionRecordId: 'record-42' }),
            makeFeedback({ id: 'feedback-plain', executionRecordId: null, actualResult: '未关联记录的反馈' }),
          ],
          makePagination({ total: 2 }),
        ),
    })
    const { wrapper } = await mountView()

    expect(wrapper.text()).toContain('关联执行记录')
    const links = wrapper.findAll('a[href="/records/record-42"]')
    expect(links).toHaveLength(1)
    expect(links[0]!.text()).toBe('record-42')
    expect(wrapper.text()).toContain('未关联记录的反馈')
  })

  it('F21: 面包屑展示 任务中心→目标→阶段→当前任务，并保留返回任务列表链接', async () => {
    installMock(defaultHandlers())
    const { wrapper } = await mountView()

    const breadcrumb = wrapper.get('[data-testid="task-breadcrumb"]')
    expect(breadcrumb.element.tagName).toBe('NAV')
    expect(breadcrumb.findAll('li').map((item) => item.text().replace(/\s+/g, ''))).toEqual([
      '任务中心',
      '学习目标',
      '基础阶段',
      '每日阅读',
    ])
    expect(breadcrumb.findAll('a').map((link) => [link.text(), link.attributes('href')])).toEqual([
      ['任务中心', '/tasks'],
      ['学习目标', '/goals/goal-1'],
      ['基础阶段', '/goals/goal-1/phases/phase-1'],
    ])
    const current = breadcrumb.get('[aria-current="page"]')
    expect(current.text()).toBe('每日阅读')
    expect(current.element.tagName).toBe('SPAN')
    expect(wrapper.get('a.back-link').attributes('href')).toBe('/tasks')
    expect(wrapper.get('a.back-link').text()).toContain('返回任务列表')
  })

  it('F22: 无阶段任务的面包屑不虚构阶段段', async () => {
    installMock(defaultHandlers(makeTaskDetail({ phaseId: null, phase: null })))
    const { wrapper } = await mountView()

    const breadcrumb = wrapper.get('[data-testid="task-breadcrumb"]')
    expect(breadcrumb.findAll('li').map((item) => item.text().replace(/\s+/g, ''))).toEqual([
      '任务中心',
      '学习目标',
      '每日阅读',
    ])
    expect(breadcrumb.findAll('a').map((link) => link.attributes('href'))).toEqual([
      '/tasks',
      '/goals/goal-1',
    ])
    expect(breadcrumb.text()).not.toContain('阶段')
    expect(breadcrumb.find('a[href*="/phases/"]').exists()).toBe(false)
    expect(breadcrumb.get('[aria-current="page"]').text()).toBe('每日阅读')
  })

  it('F23: 目标已删除时面包屑中的目标与阶段降级为无链接文本并保留名称', async () => {
    const task = makeTaskDetail({
      goal: makeGoal({ deletedAt: '2026-12-21T00:00:00.000Z' }),
    })
    installMock(defaultHandlers(task))
    const { wrapper } = await mountView()

    const breadcrumb = wrapper.get('[data-testid="task-breadcrumb"]')
    expect(breadcrumb.findAll('li').map((item) => item.text().replace(/\s+/g, ''))).toEqual([
      '任务中心',
      '学习目标',
      '基础阶段',
      '每日阅读',
    ])
    expect(breadcrumb.findAll('a').map((link) => link.attributes('href'))).toEqual(['/tasks'])
    const unavailable = breadcrumb.findAll('.breadcrumb-unavailable')
    expect(unavailable.map((item) => item.text())).toEqual(['学习目标', '基础阶段'])
    expect(unavailable.every((item) => item.attributes('aria-current') === undefined)).toBe(true)
    expect(breadcrumb.get('[aria-current="page"]').text()).toBe('每日阅读')
  })

  it('F24: 阶段已删除时仅阶段面包屑降级为无链接文本，目标仍可点击', async () => {
    const task = makeTaskDetail({
      phase: makePhase({ deletedAt: '2026-12-21T00:00:00.000Z' }),
    })
    installMock(defaultHandlers(task))
    const { wrapper } = await mountView()

    const breadcrumb = wrapper.get('[data-testid="task-breadcrumb"]')
    expect(breadcrumb.findAll('a').map((link) => [link.text(), link.attributes('href')])).toEqual([
      ['任务中心', '/tasks'],
      ['学习目标', '/goals/goal-1'],
    ])
    expect(breadcrumb.get('.breadcrumb-unavailable').text()).toBe('基础阶段')
    expect(breadcrumb.find('a[href="/goals/goal-1/phases/phase-1"]').exists()).toBe(false)
    expect(breadcrumb.get('[aria-current="page"]').text()).toBe('每日阅读')
  })

  it('F25: 任务详情加载中或加载失败时不渲染面包屑，避免伪造父级数据', async () => {
    const detailDeferred = deferred<ApiResult<TaskDetail>>()
    installMock({
      ...defaultHandlers(),
      detail: () => detailDeferred.promise,
    })
    const { wrapper } = await mountView()
    expect(wrapper.find('[data-testid="task-breadcrumb"]').exists()).toBe(false)

    detailDeferred.resolve(ok(makeTaskDetail()))
    await flushPromises()
    expect(wrapper.get('[data-testid="task-breadcrumb"]').text()).toContain('每日阅读')
    wrapper.unmount()

    installMock({
      ...defaultHandlers(),
      detail: () => {
        throw new Error('任务详情不可用')
      },
    })
    const failed = await mountView()
    expect(failed.wrapper.text()).toContain('任务详情不可用')
    expect(failed.wrapper.find('[data-testid="task-breadcrumb"]').exists()).toBe(false)
    expect(failed.wrapper.find('a[href="/goals/goal-1"]').exists()).toBe(false)
  })
})

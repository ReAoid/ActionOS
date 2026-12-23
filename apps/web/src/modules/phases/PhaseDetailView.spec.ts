import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { nextTick } from 'vue'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createMemoryHistory, createRouter } from 'vue-router'
import { api, ApiError, type ApiResult } from '../../shared/api/client'
import type {
  ExecutionRecordItem,
  Pagination,
  PhaseAcceptance,
  PhaseDetail,
  Task,
  TaskListItem,
} from '../../shared/api/types'
import { useAppStore } from '../../stores/app'
import PhaseDetailView from './PhaseDetailView.vue'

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

type RequestKind = 'phase' | 'tasks' | 'recent' | 'blocked' | 'pending'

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

function makeTask(overrides: Partial<Task> = {}): Task {
  return {
    id: 'task-1',
    goalId: 'goal-1',
    phaseId: 'phase-1',
    title: '任务一',
    description: '任务一描述',
    completionCriteria: ['完成任务一'],
    execution30: '最小行动',
    execution60: '正常执行',
    execution100: '拓展执行',
    plannedDate: '2026-12-20',
    plannedTime: '09:00',
    estimatedDuration: 30,
    priority: 'MEDIUM',
    status: 'TODO',
    createdAt: '2026-12-01T00:00:00.000Z',
    updatedAt: '2026-12-20T00:00:00.000Z',
    removedFromPlanAt: null,
    deletedAt: null,
    ...overrides,
  }
}

function makeAcceptance(overrides: Partial<PhaseAcceptance> = {}): PhaseAcceptance {
  return {
    id: 'acceptance-1',
    phaseId: 'phase-1',
    planVersionId: 'version-abcdef123456',
    result: 'PASS',
    evidence: [],
    reason: '通过说明',
    acceptedAt: '2026-12-20T10:00:00.000Z',
    createdAt: '2026-12-20T10:00:00.000Z',
    ...overrides,
  }
}

function makePhaseDetail(overrides: Partial<PhaseDetail> = {}): PhaseDetail {
  return {
    id: 'phase-1',
    goalId: 'goal-1',
    name: '基础阶段',
    description: '阶段描述',
    expectedResult: '阶段预期成果',
    acceptanceCriteria: ['阶段验收标准'],
    requiredEvidence: ['必需证据一'],
    sequence: 1,
    startDate: '2026-12-01',
    dueDate: '2027-01-01',
    status: 'ACTIVE',
    statusBeforeHold: null,
    createdAt: '2026-12-01T00:00:00.000Z',
    updatedAt: '2026-12-20T00:00:00.000Z',
    removedFromPlanAt: null,
    deletedAt: null,
    goal: { id: 'goal-1', title: '学习目标', status: 'ACTIVE' },
    tasks: [makeTask()],
    acceptances: [makeAcceptance()],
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
      title: '历史任务标题',
      description: '历史任务描述',
      completionCriteria: ['历史完成标准'],
      execution30: '历史最小行动',
      execution60: '历史正常执行',
      execution100: '历史拓展执行',
    },
    source: 'PLANNED',
    createdAt: '2026-12-20T00:00:00.000Z',
    updatedAt: '2026-12-20T00:00:00.000Z',
    deletedAt: null,
    taskTitle: '当前任务标题',
    taskStatus: 'TODO',
    taskPriority: 'MEDIUM',
    taskExecution30: '最小行动',
    taskExecution60: '正常执行',
    taskExecution100: '拓展执行',
    taskCompletionCriteria: ['完成任务一'],
    taskPlannedDate: '2026-12-20',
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

function makeTaskListItem(overrides: Partial<TaskListItem> = {}): TaskListItem {
  const baseTask = makeTask(overrides as Partial<Task>)
  return {
    ...baseTask,
    goalTitle: '学习目标',
    phaseName: '基础阶段',
    goalAvailable: true,
    phaseAvailable: true,
    latestExecution: null,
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

function classify(path: string): RequestKind {
  const [pathname, query = ''] = path.split('?')
  const params = new URLSearchParams(query)
  if (/^\/phases\/[^/]+$/.test(pathname)) return 'phase'
  if (pathname === '/tasks') return 'tasks'
  if (pathname === '/execution-records') {
    if (params.get('status') === 'CONFIRMED' && params.get('result') === '0') return 'blocked'
    if (params.get('status') === 'PENDING') return 'pending'
    return 'recent'
  }
  throw new Error(`Unexpected request path: ${path}`)
}

function captureRequest(path: string, options?: { signal?: AbortSignal }): CapturedRequest {
  const [pathname, query = ''] = path.split('?')
  const params = new URLSearchParams(query)
  const request: CapturedRequest = {
    path,
    pathname,
    params,
    signal: options?.signal,
    kind: classify(path),
  }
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

function defaultHandlers(detail: PhaseDetail = makePhaseDetail()): Record<RequestKind, Handler> {
  return {
    phase: () => ok(detail),
    tasks: () =>
      ok(
        [
          makeTaskListItem({
            latestExecution: {
              id: 'record-latest',
              status: 'CONFIRMED',
              result: 60,
              recordDate: '2026-12-20',
            },
          }),
        ],
        makePagination({ page: 1, pageSize: 200, total: 1, totalPages: 1 }),
      ),
    recent: () =>
      ok(
        [
          makeRecord({
            id: 'record-recent',
            status: 'CONFIRMED',
            result: 60,
            recordDate: '2026-12-20',
            actualContent: '最近行动内容',
            taskSnapshot: {
              ...makeRecord().taskSnapshot,
              title: '最近行动快照标题',
            },
          }),
        ],
        makePagination({ page: 1, pageSize: 5, total: 1, totalPages: 1 }),
      ),
    blocked: () =>
      ok(
        [
          makeRecord({
            id: 'record-blocked',
            status: 'CONFIRMED',
            result: 0,
            recordDate: '2026-12-19',
            blocker: '受阻原因',
            taskSnapshot: {
              ...makeRecord().taskSnapshot,
              title: '受阻快照标题',
            },
          }),
        ],
        makePagination({ page: 1, pageSize: 5, total: 1, totalPages: 1 }),
      ),
    pending: () =>
      ok(
        [
          makeRecord({
            id: 'record-pending',
            status: 'PENDING',
            result: null,
            recordDate: '2026-12-21',
            taskSnapshot: {
              ...makeRecord().taskSnapshot,
              title: '待确认快照标题',
            },
          }),
        ],
        makePagination({ page: 1, pageSize: 5, total: 1, totalPages: 1 }),
      ),
  }
}

function createTestRouter() {
  const Stub = { template: '<div />' }
  return createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/goals', name: 'goals', component: Stub },
      { path: '/goals/:goalId', name: 'goal-detail', component: Stub },
      { path: '/goals/:goalId/plan', name: 'goal-plan', component: Stub },
      { path: '/goals/:goalId/phases/:phaseId', name: 'phase-detail', component: PhaseDetailView },
      { path: '/tasks', name: 'tasks', component: Stub },
      { path: '/tasks/:taskId', name: 'task-detail', component: Stub },
      { path: '/records', name: 'records', component: Stub },
      { path: '/records/:recordId', name: 'record-detail', component: Stub },
    ],
  })
}

async function mountView(path = '/goals/goal-1/phases/phase-1') {
  const pinia = createPinia()
  setActivePinia(pinia)
  const router = createTestRouter()
  await router.push(path)
  await router.isReady()
  const wrapper = mount(PhaseDetailView, {
    global: { plugins: [router, pinia] },
  })
  mountedWrappers.push(wrapper)
  await flushPromises()
  return { wrapper, router, pinia }
}

function requestsOf(kind: RequestKind) {
  return requests.filter((request) => request.kind === kind)
}

async function clickRetry(wrapper: VueWrapper, testId: string) {
  await wrapper.get(`[data-testid="${testId}"] .error-block button`).trigger('click')
  await flushPromises()
}

beforeEach(() => {
  getMock.mockReset()
  postMock.mockReset()
  deleteMock.mockReset()
  vi.mocked(api.put).mockReset()
  vi.mocked(api.patch).mockReset()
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

describe('PhaseDetailView P/T/R 加载与错误隔离', () => {
  it('F1: 正常打开阶段时显示 P 主体，并独立加载 T 与三个执行情况区块', async () => {
    installMock(defaultHandlers())
    const { wrapper } = await mountView()

    expect(wrapper.get('h1').text()).toBe('基础阶段')
    expect(wrapper.text()).toContain('阶段预期成果')
    expect(wrapper.text()).toContain('阶段验收标准')
    expect(wrapper.text()).toContain('任务一')
    expect(wrapper.text()).toContain('验收说明')
    expect(wrapper.text()).toContain('通过说明')

    expect(requests.map((request) => request.kind).sort()).toEqual([
      'blocked',
      'pending',
      'phase',
      'recent',
      'tasks',
    ])
    expect(requestsOf('phase')[0]!.pathname).toBe('/phases/phase-1')

    const tasksRequest = requestsOf('tasks')[0]!
    expect(tasksRequest.pathname).toBe('/tasks')
    expect(tasksRequest.params.get('phaseId')).toBe('phase-1')
    expect(tasksRequest.params.get('includeRemoved')).toBe('true')
    expect(tasksRequest.params.get('includeDeleted')).toBe('true')
    expect(tasksRequest.params.get('page')).toBe('1')
    expect(tasksRequest.params.get('pageSize')).toBe('200')

    const recentRequest = requestsOf('recent')[0]!
    expect(recentRequest.pathname).toBe('/execution-records')
    expect(recentRequest.params.get('snapshotPhaseId')).toBe('phase-1')
    expect(recentRequest.params.get('page')).toBe('1')
    expect(recentRequest.params.get('pageSize')).toBe('5')
    expect(recentRequest.params.get('sortBy')).toBe('recordDate')
    expect(recentRequest.params.get('sortOrder')).toBe('desc')
    expect(recentRequest.params.get('status')).toBeNull()
    expect(recentRequest.params.get('result')).toBeNull()

    const blockedRequest = requestsOf('blocked')[0]!
    expect(blockedRequest.params.get('snapshotPhaseId')).toBe('phase-1')
    expect(blockedRequest.params.get('status')).toBe('CONFIRMED')
    expect(blockedRequest.params.get('result')).toBe('0')
    expect(blockedRequest.params.get('pageSize')).toBe('5')

    const pendingRequest = requestsOf('pending')[0]!
    expect(pendingRequest.params.get('snapshotPhaseId')).toBe('phase-1')
    expect(pendingRequest.params.get('status')).toBe('PENDING')
    expect(pendingRequest.params.get('pageSize')).toBe('5')

    expect(wrapper.get('[data-testid="recent-executions"]').text()).toContain('最近行动快照标题')
    expect(wrapper.get('[data-testid="recent-executions"]').text()).toContain('2026年12月20日')
    expect(wrapper.get('[data-testid="recent-executions"]').text()).toContain('60% · 正常执行')
    expect(wrapper.get('[data-testid="recent-executions"]').text()).toContain('最近行动内容')
    expect(wrapper.get('[data-testid="blocked-executions"]').text()).toContain('受阻原因')
    expect(wrapper.get('[data-testid="pending-executions"]').text()).toContain('当前阶段有 1 条待确认执行记录')
    expect(wrapper.get('[data-testid="task-execution-summary"]').text()).toContain('2026年12月20日 · 60%')
  })

  it('F2: P 请求失败时整页显示错误，不渲染 T/R 数据，并提供重试与安全返回入口', async () => {
    installMock({
      ...defaultHandlers(),
      phase: () => {
        throw new Error('阶段详情加载失败')
      },
    })
    const { wrapper } = await mountView()

    expect(wrapper.find('h1').exists()).toBe(false)
    expect(wrapper.text()).toContain('阶段详情加载失败')
    expect(wrapper.find('.error-block').exists()).toBe(true)
    expect(wrapper.find('a[href="/goals"]').exists()).toBe(true)
    expect(requestsOf('phase')).toHaveLength(1)
    expect(requestsOf('tasks')).toHaveLength(0)
    expect(requestsOf('recent')).toHaveLength(0)
    expect(requestsOf('blocked')).toHaveLength(0)
    expect(requestsOf('pending')).toHaveLength(0)
  })

  it('F2b: P 返回 404 时使用安全文案，不根据 URL goalId 声称归属', async () => {
    installMock({
      ...defaultHandlers(),
      phase: () => {
        throw new ApiError('RESOURCE_NOT_FOUND', '阶段不存在。', 404, [], 'req-404')
      },
    })
    const { wrapper } = await mountView('/goals/wrong-goal/phases/phase-1')

    expect(wrapper.text()).toContain('阶段可能已被删除，或其所属目标不可用。')
    expect(wrapper.text()).toContain('请求编号：req-404')
    expect(wrapper.find('a[href="/goals"]').exists()).toBe(true)
    expect(wrapper.find('a[href="/goals/wrong-goal"]').exists()).toBe(false)
  })

  it('F3: T 请求失败时保留 P 阶段与任务列表，最近记录摘要显示暂不可用', async () => {
    installMock({
      ...defaultHandlers(),
      tasks: () => {
        throw new Error('任务最近记录加载失败')
      },
    })
    const { wrapper } = await mountView()

    expect(wrapper.get('h1').text()).toBe('基础阶段')
    expect(wrapper.get('[data-testid="phase-task-row"]').text()).toContain('任务一')
    expect(wrapper.get('[data-testid="task-execution-summary"]').text()).toContain('任务最近记录加载失败')
    expect(wrapper.get('[data-testid="task-summary-latest"]').text()).toBe('暂不可用')
    expect(wrapper.get('[data-testid="recent-executions"]').text()).toContain('最近行动内容')
    expect(wrapper.get('[data-testid="pending-total"]').text()).toContain('当前阶段有 1 条待确认执行记录')
  })

  it('F4: T 失败后独立重试只重新请求 T', async () => {
    let failTasks = true
    installMock({
      ...defaultHandlers(),
      tasks: () => {
        if (failTasks) throw new Error('任务摘要暂时不可用')
        return ok(
          [
            makeTaskListItem({
              latestExecution: {
                id: 'record-retry',
                status: 'CONFIRMED',
                result: 100,
                recordDate: '2026-12-22',
              },
            }),
          ],
          makePagination({ page: 1, pageSize: 200, total: 1, totalPages: 1 }),
        )
      },
    })
    const { wrapper } = await mountView()
    expect(wrapper.text()).toContain('任务摘要暂时不可用')
    requests = []
    failTasks = false

    await clickRetry(wrapper, 'task-execution-summary')

    expect(requests.map((request) => request.kind)).toEqual(['tasks'])
    expect(wrapper.get('[data-testid="task-summary-latest"]').text()).toContain('2026年12月22日 · 100%')
    expect(wrapper.find('[data-testid="task-execution-summary"] .error-block').exists()).toBe(false)
  })

  it('F5: 最近行动 R 失败不影响其他执行情况区块与 T', async () => {
    installMock({
      ...defaultHandlers(),
      recent: () => {
        throw new Error('最近行动记录暂时不可用')
      },
    })
    const { wrapper } = await mountView()

    expect(wrapper.get('[data-testid="recent-executions"]').text()).toContain('最近行动记录暂时不可用')
    expect(wrapper.get('[data-testid="blocked-executions"]').text()).toContain('受阻原因')
    expect(wrapper.get('[data-testid="pending-total"]').text()).toContain('当前阶段有 1 条待确认执行记录')
    expect(wrapper.get('[data-testid="task-summary-latest"]').text()).toContain('2026年12月20日 · 60%')
    expect(wrapper.get('h1').text()).toBe('基础阶段')
  })

  it('F6: 最近行动 R 重试只重新请求最近行动', async () => {
    let failRecent = true
    installMock({
      ...defaultHandlers(),
      recent: () => {
        if (failRecent) throw new Error('最近行动记录暂时不可用')
        return ok(
          [makeRecord({ id: 'record-recent-retry', actualContent: '重试后的最近行动' })],
          makePagination({ page: 1, pageSize: 5, total: 1, totalPages: 1 }),
        )
      },
    })
    const { wrapper } = await mountView()
    requests = []
    failRecent = false

    await clickRetry(wrapper, 'recent-executions')

    expect(requests.map((request) => request.kind)).toEqual(['recent'])
    expect(wrapper.get('[data-testid="recent-executions"]').text()).toContain('重试后的最近行动')
  })

  it('F7: 受阻记录 R 失败不影响其他区域', async () => {
    installMock({
      ...defaultHandlers(),
      blocked: () => {
        throw new Error('受阻记录暂时不可用')
      },
    })
    const { wrapper } = await mountView()

    expect(wrapper.get('[data-testid="blocked-executions"]').text()).toContain('受阻记录暂时不可用')
    expect(wrapper.get('[data-testid="recent-executions"]').text()).toContain('最近行动内容')
    expect(wrapper.get('[data-testid="pending-total"]').text()).toContain('当前阶段有 1 条待确认执行记录')
    expect(wrapper.get('[data-testid="task-summary-latest"]').text()).toContain('2026年12月20日 · 60%')
  })

  it('F8: 受阻记录 R 重试只重新请求受阻记录', async () => {
    let failBlocked = true
    installMock({
      ...defaultHandlers(),
      blocked: () => {
        if (failBlocked) throw new Error('受阻记录暂时不可用')
        return ok(
          [makeRecord({ id: 'record-blocked-retry', result: 0, blocker: '重试后的受阻原因' })],
          makePagination({ page: 1, pageSize: 5, total: 1, totalPages: 1 }),
        )
      },
    })
    const { wrapper } = await mountView()
    requests = []
    failBlocked = false

    await clickRetry(wrapper, 'blocked-executions')

    expect(requests.map((request) => request.kind)).toEqual(['blocked'])
    expect(wrapper.get('[data-testid="blocked-executions"]').text()).toContain('重试后的受阻原因')
  })

  it('F9: 待确认 R 失败不影响其他区域，且数量显示暂不可用而不是 0', async () => {
    installMock({
      ...defaultHandlers(),
      pending: () => {
        throw new Error('待确认记录暂时不可用')
      },
    })
    const { wrapper } = await mountView()

    const pendingBlock = wrapper.get('[data-testid="pending-executions"]')
    expect(pendingBlock.text()).toContain('待确认数量暂不可用')
    expect(pendingBlock.text()).not.toContain('当前阶段有 0 条')
    expect(wrapper.get('[data-testid="recent-executions"]').text()).toContain('最近行动内容')
    expect(wrapper.get('[data-testid="blocked-executions"]').text()).toContain('受阻原因')
    expect(wrapper.get('[data-testid="task-summary-latest"]').text()).toContain('2026年12月20日 · 60%')
  })

  it('F10: 待确认 R 重试只重新请求待确认记录', async () => {
    let failPending = true
    installMock({
      ...defaultHandlers(),
      pending: () => {
        if (failPending) throw new Error('待确认记录暂时不可用')
        return ok(
          [makeRecord({ id: 'record-pending-retry' })],
          makePagination({ page: 1, pageSize: 5, total: 4, totalPages: 1 }),
        )
      },
    })
    const { wrapper } = await mountView()
    requests = []
    failPending = false

    await clickRetry(wrapper, 'pending-executions')

    expect(requests.map((request) => request.kind)).toEqual(['pending'])
    expect(wrapper.get('[data-testid="pending-total"]').text()).toContain('当前阶段有 4 条待确认执行记录')
  })

  it('F10b: 最近行动失败且没有 requestId 时只显示错误，不显示空状态且不影响其他区块', async () => {
    let failRecent = true
    installMock({
      ...defaultHandlers(),
      recent: () => {
        if (failRecent) {
          throw new ApiError('INTERNAL_ERROR', '最近行动失败且无请求编号', 500)
        }
        return ok(
          [makeRecord({ id: 'record-recent-no-request-id', actualContent: '重试后的最近行动' })],
          makePagination({ page: 1, pageSize: 5, total: 1, totalPages: 1 }),
        )
      },
    })
    const { wrapper } = await mountView()
    const recentBlock = wrapper.get('[data-testid="recent-executions"]')

    expect(recentBlock.text()).toContain('最近行动记录加载失败')
    expect(recentBlock.text()).toContain('最近行动失败且无请求编号')
    expect(recentBlock.text()).not.toContain('请求编号：')
    expect(recentBlock.find('.loading-block').exists()).toBe(false)
    expect(wrapper.find('[data-testid="recent-executions-empty"]').exists()).toBe(false)
    expect(recentBlock.text()).not.toContain('这个阶段还没有历史执行记录。')

    // 其他区块与 T 摘要正常显示。
    expect(wrapper.get('[data-testid="blocked-executions"]').text()).toContain('受阻原因')
    expect(wrapper.get('[data-testid="pending-total"]').text()).toContain('当前阶段有 1 条待确认执行记录')
    expect(wrapper.get('[data-testid="pending-executions"]').text()).toContain('待确认快照标题')
    expect(wrapper.get('[data-testid="task-summary-latest"]').text()).toContain('2026年12月20日 · 60%')

    // 独立重试只请求最近行动，成功后显示记录且不出现空状态。
    requests = []
    failRecent = false
    await clickRetry(wrapper, 'recent-executions')
    expect(requests.map((request) => request.kind)).toEqual(['recent'])
    expect(wrapper.find('[data-testid="recent-executions"] .error-block').exists()).toBe(false)
    expect(wrapper.get('[data-testid="recent-executions"]').text()).toContain('重试后的最近行动')
    expect(wrapper.find('[data-testid="recent-executions-empty"]').exists()).toBe(false)
  })

  it('F10c: 最近受阻失败且没有 requestId 时只显示错误，不显示空状态且不影响其他区块', async () => {
    let failBlocked = true
    installMock({
      ...defaultHandlers(),
      blocked: () => {
        if (failBlocked) {
          throw new ApiError('INTERNAL_ERROR', '受阻记录失败且无请求编号', 500)
        }
        return ok(
          [makeRecord({ id: 'record-blocked-no-request-id', result: 0, blocker: '重试后的受阻原因' })],
          makePagination({ page: 1, pageSize: 5, total: 1, totalPages: 1 }),
        )
      },
    })
    const { wrapper } = await mountView()
    const blockedBlock = wrapper.get('[data-testid="blocked-executions"]')

    expect(blockedBlock.text()).toContain('最近受阻记录加载失败')
    expect(blockedBlock.text()).toContain('受阻记录失败且无请求编号')
    expect(blockedBlock.text()).not.toContain('请求编号：')
    expect(blockedBlock.find('.loading-block').exists()).toBe(false)
    expect(wrapper.find('[data-testid="blocked-executions-empty"]').exists()).toBe(false)
    expect(blockedBlock.text()).not.toContain('这个阶段还没有已确认的 0% 受阻记录。')

    // 其他区块与 T 摘要正常显示。
    expect(wrapper.get('[data-testid="recent-executions"]').text()).toContain('最近行动内容')
    expect(wrapper.get('[data-testid="pending-total"]').text()).toContain('当前阶段有 1 条待确认执行记录')
    expect(wrapper.get('[data-testid="pending-executions"]').text()).toContain('待确认快照标题')
    expect(wrapper.get('[data-testid="task-summary-latest"]').text()).toContain('2026年12月20日 · 60%')

    // 独立重试只请求受阻记录，成功后显示记录且不出现空状态。
    requests = []
    failBlocked = false
    await clickRetry(wrapper, 'blocked-executions')
    expect(requests.map((request) => request.kind)).toEqual(['blocked'])
    expect(wrapper.find('[data-testid="blocked-executions"] .error-block').exists()).toBe(false)
    expect(wrapper.get('[data-testid="blocked-executions"]').text()).toContain('重试后的受阻原因')
    expect(wrapper.find('[data-testid="blocked-executions-empty"]').exists()).toBe(false)
  })

  it('F10d: 待确认失败且没有 requestId 时只显示错误与数量暂不可用，不显示空状态或 0', async () => {
    let failPending = true
    installMock({
      ...defaultHandlers(),
      pending: () => {
        if (failPending) {
          throw new ApiError('INTERNAL_ERROR', '待确认失败且无请求编号', 500)
        }
        return ok(
          [
            makeRecord({
              id: 'record-pending-no-request-id',
              taskSnapshot: {
                ...makeRecord().taskSnapshot,
                title: '重试后的待确认标题',
              },
            }),
          ],
          makePagination({ page: 1, pageSize: 5, total: 1, totalPages: 1 }),
        )
      },
    })
    const { wrapper } = await mountView()
    const pendingBlock = wrapper.get('[data-testid="pending-executions"]')

    expect(pendingBlock.text()).toContain('待确认执行记录加载失败')
    expect(pendingBlock.text()).toContain('待确认失败且无请求编号')
    expect(wrapper.get('[data-testid="pending-total"]').text()).toBe('待确认数量暂不可用')
    expect(pendingBlock.text()).not.toContain('当前阶段有 0 条')
    expect(pendingBlock.text()).not.toContain('请求编号：')
    expect(pendingBlock.find('.loading-block').exists()).toBe(false)
    expect(wrapper.find('[data-testid="pending-executions-empty"]').exists()).toBe(false)
    expect(pendingBlock.text()).not.toContain('当前阶段没有待确认执行记录。')

    // 其他区块与 T 摘要正常显示。
    expect(wrapper.get('[data-testid="recent-executions"]').text()).toContain('最近行动内容')
    expect(wrapper.get('[data-testid="blocked-executions"]').text()).toContain('受阻原因')
    expect(wrapper.get('[data-testid="task-summary-latest"]').text()).toContain('2026年12月20日 · 60%')

    // 独立重试只请求待确认记录，成功后显示数量与记录且不出现空状态。
    requests = []
    failPending = false
    await clickRetry(wrapper, 'pending-executions')
    expect(requests.map((request) => request.kind)).toEqual(['pending'])
    expect(wrapper.find('[data-testid="pending-executions"] .error-block').exists()).toBe(false)
    expect(wrapper.get('[data-testid="pending-total"]').text()).toContain('当前阶段有 1 条待确认执行记录')
    expect(wrapper.get('[data-testid="pending-executions"]').text()).toContain('重试后的待确认标题')
    expect(wrapper.find('[data-testid="pending-executions-empty"]').exists()).toBe(false)
  })

  it('F10e: 三个执行记录区块失败且提供 requestId 时仍显示请求编号且不显示空状态', async () => {
    installMock({
      ...defaultHandlers(),
      recent: () => {
        throw new ApiError('INTERNAL_ERROR', '最近行动失败', 500, [], 'req-recent')
      },
      blocked: () => {
        throw new ApiError('INTERNAL_ERROR', '受阻记录失败', 500, [], 'req-blocked')
      },
      pending: () => {
        throw new ApiError('INTERNAL_ERROR', '待确认失败', 500, [], 'req-pending')
      },
    })
    const { wrapper } = await mountView()

    expect(wrapper.get('[data-testid="recent-executions"]').text()).toContain('请求编号：req-recent')
    expect(wrapper.get('[data-testid="blocked-executions"]').text()).toContain('请求编号：req-blocked')
    expect(wrapper.get('[data-testid="pending-executions"]').text()).toContain('请求编号：req-pending')
    expect(wrapper.get('[data-testid="pending-total"]').text()).toBe('待确认数量暂不可用')
    expect(wrapper.find('[data-testid="recent-executions-empty"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="blocked-executions-empty"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="pending-executions-empty"]').exists()).toBe(false)
  })

  it('F11: 待确认总数使用 pagination.total，而不是当前页 items.length', async () => {
    const items = Array.from({ length: 5 }, (_, index) =>
      makeRecord({ id: `pending-${index}`, status: 'PENDING', result: null }),
    )
    installMock({
      ...defaultHandlers(),
      pending: () => ok(items, makePagination({ page: 1, pageSize: 5, total: 18, totalPages: 4 })),
    })
    const { wrapper } = await mountView()

    expect(wrapper.get('[data-testid="pending-total"]').text()).toContain('当前阶段有 18 条待确认执行记录')
    expect(wrapper.get('[data-testid="pending-total"]').text()).not.toContain('5 条')
    expect(wrapper.findAll('[data-testid="pending-execution-item"]')).toHaveLength(5)
  })

  it('F12: 最近行动最多展示 5 条，请求参数 pageSize=5', async () => {
    const items = Array.from({ length: 5 }, (_, index) =>
      makeRecord({
        id: `recent-${index}`,
        recordDate: `2026-12-${String(20 - index).padStart(2, '0')}`,
        actualContent: `最近行动 ${index}`,
      }),
    )
    installMock({
      ...defaultHandlers(),
      recent: () => ok(items, makePagination({ page: 1, pageSize: 5, total: 12, totalPages: 3 })),
    })
    const { wrapper } = await mountView()

    expect(requestsOf('recent')[0]!.params.get('pageSize')).toBe('5')
    expect(requestsOf('recent')[0]!.params.get('page')).toBe('1')
    expect(wrapper.findAll('[data-testid="recent-execution-item"]')).toHaveLength(5)
  })

  it('F13: 受阻记录仅查询 CONFIRMED + result=0', async () => {
    installMock(defaultHandlers())
    const { wrapper } = await mountView()

    const blockedRequest = requestsOf('blocked')[0]!
    expect(blockedRequest.params.get('status')).toBe('CONFIRMED')
    expect(blockedRequest.params.get('result')).toBe('0')
    expect(wrapper.findAll('[data-testid="blocked-execution-item"]')).toHaveLength(1)
    expect(wrapper.get('[data-testid="blocked-executions"]').text()).toContain('0% 受阻')
    expect(wrapper.get('[data-testid="blocked-executions"]').text()).toContain('受阻原因')
    expect(requestsOf('recent')[0]!.params.get('status')).toBeNull()
  })

  it('F14: 待确认列表仅查询 PENDING，且各区块只展示各自请求结果', async () => {
    installMock(defaultHandlers())
    const { wrapper } = await mountView()

    const pendingRequest = requestsOf('pending')[0]!
    expect(pendingRequest.params.get('status')).toBe('PENDING')
    const pendingBlock = wrapper.get('[data-testid="pending-executions"]')
    expect(pendingBlock.text()).toContain('待确认快照标题')
    expect(pendingBlock.text()).not.toContain('受阻快照标题')
    expect(pendingBlock.text()).not.toContain('最近行动快照标题')
    const blockedBlock = wrapper.get('[data-testid="blocked-executions"]')
    expect(blockedBlock.text()).toContain('受阻快照标题')
    expect(blockedBlock.text()).not.toContain('待确认快照标题')
    const recentBlock = wrapper.get('[data-testid="recent-executions"]')
    expect(recentBlock.text()).toContain('最近行动快照标题')
    expect(recentBlock.text()).not.toContain('受阻快照标题')
  })

  it('F15: 历史执行记录展示 taskSnapshot.title，而不是当前 Task 标题', async () => {
    installMock({
      ...defaultHandlers(),
      recent: () =>
        ok(
          [
            makeRecord({
              id: 'record-snapshot-title',
              taskTitle: '当前任务新名称',
              taskSnapshot: {
                ...makeRecord().taskSnapshot,
                title: '历史任务旧名称',
              },
            }),
          ],
          makePagination({ page: 1, pageSize: 5, total: 1, totalPages: 1 }),
        ),
    })
    const { wrapper } = await mountView()

    const recentBlock = wrapper.get('[data-testid="recent-executions"]')
    expect(recentBlock.text()).toContain('历史任务旧名称')
    expect(recentBlock.text()).not.toContain('当前任务新名称')
  })

  it('F16: 当前任务最近记录按 Task ID 正确匹配', async () => {
    const detail = makePhaseDetail({
      tasks: [
        makeTask({ id: 'task-1', title: '任务一' }),
        makeTask({ id: 'task-2', title: '任务二' }),
        makeTask({ id: 'task-3', title: '任务三' }),
      ],
    })
    installMock({
      ...defaultHandlers(detail),
      tasks: () =>
        ok(
          [
            makeTaskListItem({
              id: 'task-1',
              title: '任务一',
              latestExecution: {
                id: 'record-1',
                status: 'PENDING',
                result: null,
                recordDate: '2026-12-20',
              },
            }),
            makeTaskListItem({
              id: 'task-2',
              title: '任务二',
              latestExecution: {
                id: 'record-2',
                status: 'CONFIRMED',
                result: 60,
                recordDate: '2026-12-19',
              },
            }),
            makeTaskListItem({
              id: 'task-3',
              title: '任务三',
              latestExecution: null,
            }),
          ],
          makePagination({ page: 1, pageSize: 200, total: 3, totalPages: 1 }),
        ),
    })
    const { wrapper } = await mountView()

    const row1 = wrapper.get('[data-testid="task-summary-row"][data-task-id="task-1"]')
    const row2 = wrapper.get('[data-testid="task-summary-row"][data-task-id="task-2"]')
    const row3 = wrapper.get('[data-testid="task-summary-row"][data-task-id="task-3"]')
    expect(row1.text()).toContain('2026年12月20日 · 待确认')
    expect(row1.find('a[href="/records/record-1"]').exists()).toBe(true)
    expect(row2.text()).toContain('2026年12月19日 · 60%')
    expect(row2.find('a[href="/records/record-2"]').exists()).toBe(true)
    expect(row3.text()).toContain('尚无执行记录')
  })

  it('F17/F18: 当前有效任务统计排除移出、删除、取消，分子分母使用同一集合', async () => {
    const detail = makePhaseDetail({
      tasks: [
        makeTask({ id: 'task-effective-done', title: '有效已完成', status: 'COMPLETED' }),
        makeTask({ id: 'task-effective-todo', title: '有效待执行', status: 'TODO' }),
        makeTask({
          id: 'task-removed-done',
          title: '已移出已完成',
          status: 'COMPLETED',
          removedFromPlanAt: '2026-12-18T00:00:00.000Z',
        }),
        makeTask({
          id: 'task-deleted-done',
          title: '已删除已完成',
          status: 'COMPLETED',
          deletedAt: '2026-12-18T00:00:00.000Z',
        }),
        makeTask({ id: 'task-cancelled', title: '已取消任务', status: 'CANCELLED' }),
        makeTask({
          id: 'task-removed-todo',
          title: '已移出待执行',
          status: 'TODO',
          removedFromPlanAt: '2026-12-18T00:00:00.000Z',
        }),
        makeTask({
          id: 'task-deleted-todo',
          title: '已删除待执行',
          status: 'TODO',
          deletedAt: '2026-12-18T00:00:00.000Z',
        }),
      ],
    })
    installMock(defaultHandlers(detail))
    const { wrapper } = await mountView()

    expect(wrapper.get('[data-testid="task-stats"]').text()).toBe('当前有效任务完成 1 / 2')
    expect(wrapper.get('[data-testid="task-stats-note"]').text()).toContain(
      '不包含已移出、已软删除、已取消的任务。任务完成数量不代表阶段验收进度。',
    )
    // 任务列表仍保留全部历史任务与状态徽标。
    expect(wrapper.findAll('[data-testid="phase-task-row"]')).toHaveLength(7)
    expect(wrapper.text()).toContain('已移出已完成')
    expect(wrapper.text()).toContain('已删除已完成')
    expect(wrapper.text()).toContain('已取消任务')
    expect(wrapper.text()).toContain('已移出当前计划')
    expect(wrapper.text()).toContain('已删除')
  })

  it('F19: 零个有效任务时不显示虚假完成率', async () => {
    const detail = makePhaseDetail({
      tasks: [
        makeTask({ id: 'task-removed', removedFromPlanAt: '2026-12-18T00:00:00.000Z' }),
        makeTask({ id: 'task-deleted', deletedAt: '2026-12-18T00:00:00.000Z' }),
        makeTask({ id: 'task-cancelled', status: 'CANCELLED' }),
      ],
    })
    installMock(defaultHandlers(detail))
    const { wrapper } = await mountView()

    expect(wrapper.get('[data-testid="task-stats"]').text()).toBe('当前没有有效任务')
    expect(wrapper.get('[data-testid="task-stats"]').text()).not.toContain('/ 0')
    expect(wrapper.get('[data-testid="task-stats-note"]').text()).toContain('不包含已移出、已软删除、已取消的任务')
    expect(wrapper.findAll('[data-testid="phase-task-row"]')).toHaveLength(3)
  })

  it('F20: 路由 goalId 与实际阶段所属目标不一致时自动纠正 URL', async () => {
    const detail = makePhaseDetail({
      id: 'phase-1',
      goalId: 'goal-real',
      goal: { id: 'goal-real', title: '真实目标', status: 'ACTIVE' },
    })
    installMock(defaultHandlers(detail))
    const { wrapper, router } = await mountView('/goals/wrong-goal/phases/phase-1')
    await flushPromises()
    await nextTick()

    expect(router.currentRoute.value.path).toBe('/goals/goal-real/phases/phase-1')
    expect(wrapper.get('h1').text()).toBe('基础阶段')
    expect(wrapper.find('a[href="/goals/goal-real"]').exists()).toBe(true)
    expect(wrapper.find('a[href="/goals/goal-real/plan"]').exists()).toBe(true)
    expect(wrapper.find('a[href="/goals/wrong-goal"]').exists()).toBe(false)
    expect(wrapper.find('a[href="/goals/wrong-goal/plan"]').exists()).toBe(false)
    expect(requestsOf('phase')).toHaveLength(2)
    expect(requestsOf('tasks')).toHaveLength(1)
    expect(requestsOf('recent')).toHaveLength(1)
    expect(requestsOf('blocked')).toHaveLength(1)
    expect(requestsOf('pending')).toHaveLength(1)
  })

  it('F21: 路由从阶段 A 切换到阶段 B 时立即清理旧阶段数据并关闭弹窗', async () => {
    const detailA = makePhaseDetail({ id: 'phase-a', name: '阶段 A', tasks: [makeTask({ id: 'task-a', title: '阶段 A 任务' })] })
    const detailB = makePhaseDetail({ id: 'phase-b', name: '阶段 B', tasks: [makeTask({ id: 'task-b', title: '阶段 B 任务' })] })
    installMock({
      ...defaultHandlers(detailA),
      recent: () =>
        ok([makeRecord({ id: 'record-a', actualContent: '阶段 A 记录' })], makePagination({ page: 1, pageSize: 5, total: 1, totalPages: 1 })),
    })
    const { wrapper, router } = await mountView('/goals/goal-1/phases/phase-a')
    expect(wrapper.text()).toContain('阶段 A')
    expect(wrapper.text()).toContain('阶段 A 记录')

    const phaseB = deferred<ApiResult<PhaseDetail>>()
    const tasksB = deferred<ApiResult<TaskListItem[]>>()
    const recentB = deferred<ApiResult<ExecutionRecordItem[]>>()
    const blockedB = deferred<ApiResult<ExecutionRecordItem[]>>()
    const pendingB = deferred<ApiResult<ExecutionRecordItem[]>>()
    requests = []
    installMock({
      phase: () => phaseB.promise,
      tasks: () => tasksB.promise,
      recent: () => recentB.promise,
      blocked: () => blockedB.promise,
      pending: () => pendingB.promise,
    })

    await router.push('/goals/goal-1/phases/phase-b')
    await nextTick()
    await nextTick()

    expect(wrapper.text()).not.toContain('阶段 A')
    expect(wrapper.text()).not.toContain('阶段 A 记录')
    expect(wrapper.find('.loading-block').exists()).toBe(true)
    expect(requestsOf('phase')[0]!.pathname).toBe('/phases/phase-b')
    expect(requestsOf('tasks')).toHaveLength(0)

    phaseB.resolve(ok(detailB))
    await flushPromises()
    expect(requestsOf('tasks')[0]!.params.get('phaseId')).toBe('phase-b')
    expect(requestsOf('recent')[0]!.params.get('snapshotPhaseId')).toBe('phase-b')
    tasksB.resolve(
      ok(
        [makeTaskListItem({ id: 'task-b', title: '阶段 B 任务' })],
        makePagination({ page: 1, pageSize: 200, total: 1, totalPages: 1 }),
      ),
    )
    recentB.resolve(
      ok([makeRecord({ id: 'record-b', actualContent: '阶段 B 记录' })], makePagination({ page: 1, pageSize: 5, total: 1, totalPages: 1 })),
    )
    blockedB.resolve(ok([], makePagination({ page: 1, pageSize: 5, total: 0, totalPages: 1 })))
    pendingB.resolve(ok([], makePagination({ page: 1, pageSize: 5, total: 0, totalPages: 1 })))
    await flushPromises()

    expect(wrapper.get('h1').text()).toBe('阶段 B')
    expect(wrapper.text()).toContain('阶段 B 记录')
    expect(wrapper.text()).not.toContain('阶段 A')
  })

  it('F22: 旧阶段请求晚于新阶段返回时不覆盖新阶段数据', async () => {
    const detailA = makePhaseDetail({ id: 'phase-a', name: '旧阶段 A' })
    const detailB = makePhaseDetail({ id: 'phase-b', name: '新阶段 B' })
    const oldPhase = deferred<ApiResult<PhaseDetail>>()
    installMock({
      ...defaultHandlers(detailB),
      phase: () => oldPhase.promise,
    })
    const { wrapper, router } = await mountView('/goals/goal-1/phases/phase-a')
    expect(requestsOf('phase')[0]!.signal?.aborted).toBe(false)

    installMock(defaultHandlers(detailB))
    await router.push('/goals/goal-1/phases/phase-b')
    await nextTick()
    await nextTick()
    await flushPromises()
    expect(wrapper.get('h1').text()).toBe('新阶段 B')
    expect(requestsOf('phase')[0]!.signal?.aborted).toBe(true)

    oldPhase.resolve(ok(detailA))
    await flushPromises()
    expect(wrapper.get('h1').text()).toBe('新阶段 B')
    expect(wrapper.text()).not.toContain('旧阶段 A')
  })

  it('F23: 页面卸载后取消未完成请求且不再更新已卸载页面', async () => {
    const tasksDeferred = deferred<ApiResult<TaskListItem[]>>()
    const recentDeferred = deferred<ApiResult<ExecutionRecordItem[]>>()
    const blockedDeferred = deferred<ApiResult<ExecutionRecordItem[]>>()
    const pendingDeferred = deferred<ApiResult<ExecutionRecordItem[]>>()
    installMock({
      phase: () => ok(makePhaseDetail()),
      tasks: () => tasksDeferred.promise,
      recent: () => recentDeferred.promise,
      blocked: () => blockedDeferred.promise,
      pending: () => pendingDeferred.promise,
    })
    const { wrapper, pinia } = await mountView()
    const signals = requestsOf('tasks')
      .concat(requestsOf('recent'), requestsOf('blocked'), requestsOf('pending'))
      .map((request) => request.signal)
    expect(signals).toHaveLength(4)
    expect(signals.every((signal) => signal && !signal.aborted)).toBe(true)

    wrapper.unmount()
    expect(signals.every((signal) => signal?.aborted)).toBe(true)

    tasksDeferred.resolve(ok([], makePagination({ page: 1, pageSize: 200, total: 0, totalPages: 1 })))
    recentDeferred.resolve(ok([], makePagination({ page: 1, pageSize: 5, total: 0, totalPages: 1 })))
    blockedDeferred.resolve(ok([], makePagination({ page: 1, pageSize: 5, total: 0, totalPages: 1 })))
    pendingDeferred.resolve(ok([], makePagination({ page: 1, pageSize: 5, total: 3, totalPages: 1 })))
    await flushPromises()

    const store = useAppStore(pinia)
    expect(store.toasts).toHaveLength(0)
  })
})

describe('PhaseDetailView 生命周期、验收历史与导航', () => {
  const removedStatuses: Array<PhaseDetail['status']> = [
    'NOT_STARTED',
    'ACTIVE',
    'ON_HOLD',
    'PENDING_ACCEPTANCE',
    'ACCEPTED',
  ]
  for (const status of removedStatuses) {
    it(`F24-${status}: 已移出计划的阶段（${status}）隐藏生命周期与验收操作，仍保留任务与历史执行事实`, async () => {
      const detail = makePhaseDetail({
        status,
        removedFromPlanAt: '2026-12-18T00:00:00.000Z',
      })
      installMock(defaultHandlers(detail))
      const { wrapper } = await mountView()

      expect(wrapper.get('[data-testid="phase-removed-notice"]').text()).toContain(
        '这个阶段已经移出当前正式计划，不能继续执行生命周期或阶段验收操作。如需重新纳入，请通过所属目标的 Working Plan 正式调整。',
      )
      const buttonTexts = wrapper.findAll('button').map((button) => button.text())
      expect(buttonTexts.some((text) => text.includes('开始阶段'))).toBe(false)
      expect(buttonTexts.some((text) => text.includes('暂停阶段'))).toBe(false)
      expect(buttonTexts.some((text) => text.includes('恢复阶段'))).toBe(false)
      expect(buttonTexts.some((text) => text.includes('执行阶段验收'))).toBe(false)
      expect(buttonTexts.some((text) => text.includes('通过正式计划重新打开'))).toBe(false)
      expect(wrapper.text()).not.toContain('需要重新执行这个阶段？')
      expect(buttonTexts.some((text) => text.includes('软删除阶段'))).toBe(true)
      expect(wrapper.findAll('[data-testid="phase-task-row"]')).toHaveLength(1)
      expect(wrapper.get('[data-testid="phase-execution-overview"]').text()).toContain('最近行动内容')
    })
  }

  it('F25: ACCEPTED 阶段不能通过普通按钮重新开始，只能进入 Working Plan 重新打开', async () => {
    const detail = makePhaseDetail({ status: 'ACCEPTED' })
    installMock(defaultHandlers(detail))
    const { wrapper, router } = await mountView()

    const buttonTexts = wrapper.findAll('button').map((button) => button.text())
    expect(buttonTexts.some((text) => text.includes('开始阶段'))).toBe(false)
    expect(buttonTexts.some((text) => text.includes('暂停阶段'))).toBe(false)
    expect(buttonTexts.some((text) => text.includes('恢复阶段'))).toBe(false)
    expect(buttonTexts.some((text) => text.includes('执行阶段验收'))).toBe(false)
    expect(wrapper.text()).toContain('需要重新执行这个阶段？')

    const reopenButton = wrapper.findAll('button').find((button) => button.text().includes('通过正式计划重新打开'))
    expect(reopenButton).toBeTruthy()
    await reopenButton!.trigger('click')
    await flushPromises()

    expect(router.currentRoute.value.fullPath).toBe('/goals/goal-1/plan?reopen=phase-1')
  })

  it('F26: FAIL 验收历史显示“未通过原因”', async () => {
    const detail = makePhaseDetail({
      acceptances: [
        makeAcceptance({
          id: 'acceptance-fail',
          result: 'FAIL',
          reason: '未达到验收标准',
        }),
      ],
    })
    installMock(defaultHandlers(detail))
    const { wrapper } = await mountView()

    const history = wrapper.text()
    expect(history).toContain('未通过原因')
    expect(history).toContain('未达到验收标准')
    expect(history).toContain('验收版本')
    expect(history).toContain('version-abcd')
    expect(history).not.toContain('验收说明：')
  })

  it('F27: PASS 验收历史显示“验收说明”，无 reason 时不显示空标签', async () => {
    const detail = makePhaseDetail({
      acceptances: [
        makeAcceptance({ id: 'acceptance-pass', result: 'PASS', reason: '全部标准已满足' }),
        makeAcceptance({ id: 'acceptance-pass-empty', result: 'PASS', reason: null }),
      ],
    })
    installMock(defaultHandlers(detail))
    const { wrapper } = await mountView()

    const text = wrapper.text()
    expect(text).toContain('验收说明')
    expect(text).toContain('全部标准已满足')
    expect(text.split('验收说明').length - 1).toBe(1)
    expect(text).not.toContain('未通过原因')
  })

  it('F28: 软删除确认文案准确，成功提示不出现不存在的恢复入口', async () => {
    installMock(defaultHandlers())
    deleteMock.mockResolvedValue(ok({}) as any)
    const { wrapper, router, pinia } = await mountView()

    const trigger = wrapper.findAll('button').find((button) => button.text().includes('软删除阶段'))
    expect(trigger).toBeTruthy()
    await trigger!.trigger('click')
    await nextTick()
    await nextTick()

    const dialog = document.body.querySelector('[role="dialog"]')
    expect(dialog).toBeTruthy()
    const dialogText = dialog!.textContent ?? ''
    expect(dialogText).toContain('这只设置 deletedAt')
    expect(dialogText).toContain('不会删除 Task、执行记录或验收历史')
    expect(dialogText).toContain('不会自动把阶段从正式计划移出')
    expect(dialogText).toContain('当前界面尚未提供已删除阶段恢复入口')

    const confirmButton = Array.from(dialog!.querySelectorAll('button')).find((button) =>
      button.textContent?.includes('软删除阶段'),
    )
    expect(confirmButton).toBeTruthy()
    confirmButton!.click()
    await flushPromises()

    expect(deleteMock).toHaveBeenCalledWith('/phases/phase-1')
    const store = useAppStore(pinia)
    expect(store.toasts).toHaveLength(1)
    const message = store.toasts[0]!.message
    expect(message).toBe(
      '阶段已软删除。历史任务、执行事实和验收记录仍然保留。当前界面尚未提供已删除阶段恢复入口。',
    )
    expect(message).not.toContain('已删除视图')
    expect(router.currentRoute.value.path).toBe('/goals/goal-1')
  })

  it('F29: 所有动态导航使用现有 routes helper', async () => {
    installMock(defaultHandlers())
    const { wrapper } = await mountView()

    expect(wrapper.get('a.back-link').attributes('href')).toBe('/goals/goal-1')
    expect(wrapper.find('a[href="/goals/goal-1/plan"]').exists()).toBe(true)
    expect(wrapper.find('[data-testid="phase-task-row"] a[href="/tasks/task-1"]').exists()).toBe(true)
    expect(wrapper.find('[data-testid="recent-executions"] a[href="/records/record-recent"]').exists()).toBe(true)
    expect(wrapper.find('[data-testid="recent-executions"] a[href="/tasks/task-1"]').exists()).toBe(true)
    expect(wrapper.find('[data-testid="blocked-executions"] a[href="/records/record-blocked"]').exists()).toBe(true)
    expect(wrapper.find('[data-testid="pending-executions"] a[href="/records/record-pending"]').exists()).toBe(true)
    expect(wrapper.find('[data-testid="task-summary-latest"] a[href="/records/record-latest"]').exists()).toBe(true)
    expect(wrapper.find('[data-testid="pending-executions"] a[href="/records"]').exists()).toBe(true)
  })

  it('F30: 空阶段与空历史显示明确空状态，不显示错误', async () => {
    const detail = makePhaseDetail({ tasks: [], acceptances: [] })
    installMock({
      phase: () => ok(detail),
      tasks: () => ok([], makePagination({ page: 1, pageSize: 200, total: 0, totalPages: 1 })),
      recent: () => ok([], makePagination({ page: 1, pageSize: 5, total: 0, totalPages: 1 })),
      blocked: () => ok([], makePagination({ page: 1, pageSize: 5, total: 0, totalPages: 1 })),
      pending: () => ok([], makePagination({ page: 1, pageSize: 5, total: 0, totalPages: 1 })),
    })
    const { wrapper } = await mountView()

    expect(wrapper.text()).toContain('这个阶段还没有任务')
    expect(wrapper.text()).toContain('还没有阶段验收记录')
    expect(wrapper.get('[data-testid="recent-executions-empty"]').text()).toContain('这个阶段还没有历史执行记录')
    expect(wrapper.get('[data-testid="blocked-executions-empty"]').text()).toContain('还没有已确认的 0% 受阻记录')
    expect(wrapper.get('[data-testid="pending-total"]').text()).toContain('当前阶段有 0 条待确认执行记录')
    expect(wrapper.get('[data-testid="pending-executions-empty"]').text()).toContain('当前阶段没有待确认执行记录')
    expect(wrapper.get('[data-testid="task-execution-summary-empty"]').text()).toContain('当前阶段没有任务')
    expect(wrapper.get('[data-testid="task-stats"]').text()).toBe('当前没有有效任务')
    expect(wrapper.find('.error-block').exists()).toBe(false)
  })

  it('F31: 面包屑展示 目标→所属目标→当前阶段，所属目标可点击并保留返回目标链接', async () => {
    installMock(defaultHandlers())
    const { wrapper } = await mountView()

    const breadcrumb = wrapper.get('[data-testid="phase-breadcrumb"]')
    expect(breadcrumb.element.tagName).toBe('NAV')
    expect(breadcrumb.findAll('li').map((item) => item.text().replace(/\s+/g, ''))).toEqual([
      '目标',
      '学习目标',
      '基础阶段',
    ])
    expect(breadcrumb.findAll('a').map((link) => [link.text(), link.attributes('href')])).toEqual([
      ['目标', '/goals'],
      ['学习目标', '/goals/goal-1'],
    ])
    const current = breadcrumb.get('[aria-current="page"]')
    expect(current.text()).toBe('基础阶段')
    expect(current.element.tagName).toBe('SPAN')
    expect(wrapper.get('a.back-link').attributes('href')).toBe('/goals/goal-1')
    expect(wrapper.get('a.back-link').text()).toContain('返回目标')
  })

  it('F32: 阶段加载中或加载失败时不渲染面包屑，不根据 URL 伪造所属目标', async () => {
    const phaseDeferred = deferred<ApiResult<PhaseDetail>>()
    installMock({
      ...defaultHandlers(),
      phase: () => phaseDeferred.promise,
    })
    const { wrapper } = await mountView()
    expect(wrapper.find('[data-testid="phase-breadcrumb"]').exists()).toBe(false)
    expect(wrapper.find('h1').exists()).toBe(false)
    // 加载期间不根据 URL 中的 goalId 虚构目标名称或链接。
    expect(wrapper.text()).not.toContain('学习目标')

    phaseDeferred.resolve(ok(makePhaseDetail()))
    await flushPromises()
    expect(wrapper.get('[data-testid="phase-breadcrumb"]').text()).toContain('学习目标')
    wrapper.unmount()

    installMock({
      ...defaultHandlers(),
      phase: () => {
        throw new Error('阶段加载失败')
      },
    })
    const failed = await mountView('/goals/wrong-goal/phases/phase-1')
    expect(failed.wrapper.text()).toContain('阶段加载失败')
    expect(failed.wrapper.find('[data-testid="phase-breadcrumb"]').exists()).toBe(false)
    expect(failed.wrapper.text()).not.toContain('学习目标')
    expect(failed.wrapper.find('a[href="/goals/wrong-goal"]').exists()).toBe(false)
  })
})

describe('PhaseDetailView 分页专项', () => {
  it('P1: T 只有一页时只请求第 1 页', async () => {
    installMock(defaultHandlers())
    await mountView()

    expect(requestsOf('tasks')).toHaveLength(1)
    expect(requestsOf('tasks')[0]!.params.get('page')).toBe('1')
    expect(requestsOf('tasks')[0]!.params.get('pageSize')).toBe('200')
  })

  it('P2: T 有多页时完整加载所有页面并合并匹配', async () => {
    const detail = makePhaseDetail({
      tasks: [
        makeTask({ id: 'task-1', title: '任务一' }),
        makeTask({ id: 'task-2', title: '任务二' }),
        makeTask({ id: 'task-3', title: '任务三' }),
      ],
    })
    installMock({
      ...defaultHandlers(detail),
      tasks: (request) => {
        const page = Number(request.params.get('page'))
        const item = makeTaskListItem({
          id: `task-${page}`,
          title: `任务${page}`,
          latestExecution: {
            id: `record-${page}`,
            status: 'CONFIRMED',
            result: 60,
            recordDate: `2026-12-2${page}`,
          },
        })
        return ok(
          [item],
          makePagination({ page, pageSize: 200, total: 450, totalPages: 3 }),
        )
      },
    })
    const { wrapper } = await mountView()

    expect(requestsOf('tasks').map((request) => request.params.get('page')).sort()).toEqual([
      '1',
      '2',
      '3',
    ])
    expect(wrapper.get('[data-testid="task-summary-row"][data-task-id="task-1"]').text()).toContain('2026年12月21日 · 60%')
    expect(wrapper.get('[data-testid="task-summary-row"][data-task-id="task-2"]').text()).toContain('2026年12月22日 · 60%')
    expect(wrapper.get('[data-testid="task-summary-row"][data-task-id="task-3"]').text()).toContain('2026年12月23日 · 60%')
  })

  it('P3: T 任意分页失败时整体标记失败，不展示部分数据且保留 P 任务列表', async () => {
    const detail = makePhaseDetail({
      tasks: [
        makeTask({ id: 'task-1', title: '任务一' }),
        makeTask({ id: 'task-2', title: '任务二' }),
        makeTask({ id: 'task-3', title: '任务三' }),
      ],
    })
    installMock({
      ...defaultHandlers(detail),
      tasks: (request) => {
        const page = Number(request.params.get('page'))
        if (page === 2) throw new Error('任务第二页加载失败')
        return ok(
          [makeTaskListItem({ id: `task-${page}`, title: `任务${page}` })],
          makePagination({ page, pageSize: 200, total: 450, totalPages: 3 }),
        )
      },
    })
    const { wrapper } = await mountView()

    expect(wrapper.get('[data-testid="task-execution-summary"]').text()).toContain('任务第二页加载失败')
    expect(wrapper.findAll('[data-testid="phase-task-row"]')).toHaveLength(3)
    for (const row of wrapper.findAll('[data-testid="task-summary-latest"]')) {
      expect(row.text()).toBe('暂不可用')
    }
    expect(wrapper.get('[data-testid="recent-executions"]').text()).toContain('最近行动内容')
  })

  it('P4: T 重试后完整重新加载全部页面', async () => {
    const detail = makePhaseDetail({
      tasks: [
        makeTask({ id: 'task-1', title: '任务一' }),
        makeTask({ id: 'task-2', title: '任务二' }),
      ],
    })
    let failPage2 = true
    installMock({
      ...defaultHandlers(detail),
      tasks: (request) => {
        const page = Number(request.params.get('page'))
        if (page === 2 && failPage2) throw new Error('任务第二页加载失败')
        return ok(
          [
            makeTaskListItem({
              id: `task-${page}`,
              title: `任务${page}`,
              latestExecution: {
                id: `record-${page}`,
                status: 'CONFIRMED',
                result: 100,
                recordDate: `2026-12-2${page}`,
              },
            }),
          ],
          makePagination({ page, pageSize: 200, total: 250, totalPages: 2 }),
        )
      },
    })
    const { wrapper } = await mountView()
    expect(wrapper.text()).toContain('任务第二页加载失败')
    requests = []
    failPage2 = false

    await clickRetry(wrapper, 'task-execution-summary')

    expect(requestsOf('tasks').map((request) => request.params.get('page')).sort()).toEqual(['1', '2'])
    expect(wrapper.get('[data-testid="task-summary-row"][data-task-id="task-1"]').text()).toContain('2026年12月21日 · 100%')
    expect(wrapper.get('[data-testid="task-summary-row"][data-task-id="task-2"]').text()).toContain('2026年12月22日 · 100%')
  })

  it('P5: R 各区块独立使用正确的筛选参数', async () => {
    installMock(defaultHandlers())
    await mountView()

    for (const request of [...requestsOf('recent'), ...requestsOf('blocked'), ...requestsOf('pending')]) {
      expect(request.pathname).toBe('/execution-records')
      expect(request.params.get('snapshotPhaseId')).toBe('phase-1')
      expect(request.params.get('page')).toBe('1')
      expect(request.params.get('pageSize')).toBe('5')
      expect(request.params.get('sortBy')).toBe('recordDate')
      expect(request.params.get('sortOrder')).toBe('desc')
    }
    const blocked = requestsOf('blocked')[0]!
    expect(blocked.params.get('status')).toBe('CONFIRMED')
    expect(blocked.params.get('result')).toBe('0')
    const pending = requestsOf('pending')[0]!
    expect(pending.params.get('status')).toBe('PENDING')
    expect(pending.params.get('result')).toBeNull()
  })

  it('P6: R 的 total 来自过滤后的全部记录', async () => {
    const items = Array.from({ length: 5 }, (_, index) =>
      makeRecord({ id: `pending-total-${index}`, status: 'PENDING', result: null }),
    )
    installMock({
      ...defaultHandlers(),
      pending: () => ok(items, makePagination({ page: 1, pageSize: 5, total: 23, totalPages: 5 })),
    })
    const { wrapper } = await mountView()

    expect(wrapper.get('[data-testid="pending-total"]').text()).toContain('当前阶段有 23 条待确认执行记录')
    expect(wrapper.findAll('[data-testid="pending-execution-item"]')).toHaveLength(5)
  })

  it('P7: 多页 T 的旧响应不会覆盖新路由数据', async () => {
    const detailA = makePhaseDetail({ id: 'phase-a', name: '阶段 A', tasks: [makeTask({ id: 'task-a1' }), makeTask({ id: 'task-a2' })] })
    const detailB = makePhaseDetail({ id: 'phase-b', name: '阶段 B', tasks: [makeTask({ id: 'task-b1' })] })
    const oldPage2 = deferred<ApiResult<TaskListItem[]>>()
    installMock({
      ...defaultHandlers(detailA),
      phase: () => ok(detailA),
      tasks: (request) => {
        const page = Number(request.params.get('page'))
        if (page === 2) return oldPage2.promise
        return ok(
          [makeTaskListItem({ id: 'task-a1', latestExecution: { id: 'rec-a1', status: 'CONFIRMED', result: 30, recordDate: '2026-12-20' } })],
          makePagination({ page: 1, pageSize: 200, total: 250, totalPages: 2 }),
        )
      },
    })
    const { wrapper, router } = await mountView('/goals/goal-1/phases/phase-a')
    await flushPromises()
    expect(requestsOf('tasks').map((request) => request.params.get('page'))).toContain('2')

    installMock({
      ...defaultHandlers(detailB),
      phase: () => ok(detailB),
      tasks: () =>
        ok(
          [makeTaskListItem({ id: 'task-b1', latestExecution: { id: 'rec-b1', status: 'CONFIRMED', result: 60, recordDate: '2026-12-22' } })],
          makePagination({ page: 1, pageSize: 200, total: 1, totalPages: 1 }),
        ),
    })
    await router.push('/goals/goal-1/phases/phase-b')
    await nextTick()
    await nextTick()
    await flushPromises()
    expect(wrapper.get('h1').text()).toBe('阶段 B')
    expect(wrapper.text()).toContain('2026年12月22日 · 60%')

    oldPage2.resolve(
      ok(
        [makeTaskListItem({ id: 'task-a2', latestExecution: { id: 'rec-a2', status: 'CONFIRMED', result: 100, recordDate: '2026-12-19' } })],
        makePagination({ page: 2, pageSize: 200, total: 250, totalPages: 2 }),
      ),
    )
    await flushPromises()

    expect(wrapper.get('h1').text()).toBe('阶段 B')
    expect(wrapper.text()).not.toContain('2026年12月19日 · 100%')
    expect(wrapper.text()).not.toContain('阶段 A')
    expect(wrapper.find('.error-block').exists()).toBe(false)
  })

  it('P8: 快速切换阶段不会混合 A、B 的执行记录', async () => {
    const detailA = makePhaseDetail({ id: 'phase-a', name: '阶段 A' })
    const detailB = makePhaseDetail({ id: 'phase-b', name: '阶段 B' })
    installMock({
      ...defaultHandlers(detailA),
      phase: () => ok(detailA),
      recent: () =>
        ok([makeRecord({ id: 'record-a', actualContent: 'A 专属记录' })], makePagination({ page: 1, pageSize: 5, total: 1, totalPages: 1 })),
    })
    const { wrapper, router } = await mountView('/goals/goal-1/phases/phase-a')
    expect(wrapper.text()).toContain('A 专属记录')

    const bTasks = deferred<ApiResult<TaskListItem[]>>()
    const bRecent = deferred<ApiResult<ExecutionRecordItem[]>>()
    const bBlocked = deferred<ApiResult<ExecutionRecordItem[]>>()
    const bPending = deferred<ApiResult<ExecutionRecordItem[]>>()
    installMock({
      phase: () => ok(detailB),
      tasks: () => bTasks.promise,
      recent: () => bRecent.promise,
      blocked: () => bBlocked.promise,
      pending: () => bPending.promise,
    })
    await router.push('/goals/goal-1/phases/phase-b')
    await nextTick()
    await nextTick()
    await flushPromises()
    expect(wrapper.get('h1').text()).toBe('阶段 B')

    installMock({
      ...defaultHandlers(detailA),
      phase: () => ok(detailA),
      recent: () =>
        ok([makeRecord({ id: 'record-a2', actualContent: 'A 专属记录二' })], makePagination({ page: 1, pageSize: 5, total: 1, totalPages: 1 })),
    })
    await router.push('/goals/goal-1/phases/phase-a')
    await nextTick()
    await nextTick()
    await flushPromises()
    expect(wrapper.get('h1').text()).toBe('阶段 A')
    expect(wrapper.text()).toContain('A 专属记录二')

    bTasks.resolve(ok([], makePagination({ page: 1, pageSize: 200, total: 0, totalPages: 1 })))
    bRecent.resolve(ok([makeRecord({ id: 'record-b', actualContent: 'B 专属记录' })], makePagination({ page: 1, pageSize: 5, total: 1, totalPages: 1 })))
    bBlocked.resolve(ok([], makePagination({ page: 1, pageSize: 5, total: 0, totalPages: 1 })))
    bPending.resolve(ok([], makePagination({ page: 1, pageSize: 5, total: 0, totalPages: 1 })))
    await flushPromises()

    expect(wrapper.get('h1').text()).toBe('阶段 A')
    expect(wrapper.text()).not.toContain('B 专属记录')
    expect(wrapper.text()).not.toContain('阶段 B')
  })

  it('P9: 执行记录查询不超过接口允许的单页 200 条', async () => {
    installMock(defaultHandlers())
    await mountView()

    const executionRequests = requests.filter((request) => request.kind !== 'phase')
    expect(executionRequests.length).toBeGreaterThan(0)
    for (const request of executionRequests) {
      const pageSize = Number(request.params.get('pageSize'))
      expect(pageSize).toBeGreaterThan(0)
      expect(pageSize).toBeLessThanOrEqual(200)
    }
    for (const request of requestsOf('tasks')) {
      expect(request.params.get('pageSize')).toBe('200')
    }
    for (const request of [...requestsOf('recent'), ...requestsOf('blocked'), ...requestsOf('pending')]) {
      expect(request.params.get('pageSize')).toBe('5')
    }
  })

  it('P10: 所有 T 页面请求并发不超过 4', async () => {
    const detail = makePhaseDetail({ tasks: [makeTask()] })
    const pageDeferreds = new Map<number, ReturnType<typeof deferred<ApiResult<TaskListItem[]>>>>()
    let active = 0
    let maxActive = 0
    installMock({
      ...defaultHandlers(detail),
      tasks: (request) => {
        const page = Number(request.params.get('page'))
        if (page === 1) {
          return ok([], makePagination({ page: 1, pageSize: 200, total: 1400, totalPages: 7 }))
        }
        active += 1
        maxActive = Math.max(maxActive, active)
        const pending = deferred<ApiResult<TaskListItem[]>>()
        pageDeferreds.set(page, pending)
        return pending.promise.finally(() => {
          active -= 1
        })
      },
    })
    const { wrapper } = await mountView()
    await flushPromises()

    expect(active).toBeLessThanOrEqual(4)
    expect(pageDeferreds.size).toBe(4)

    let guard = 0
    while (pageDeferreds.size > 0 && guard < 20) {
      guard += 1
      const [page, pending] = pageDeferreds.entries().next().value as [
        number,
        ReturnType<typeof deferred<ApiResult<TaskListItem[]>>>,
      ]
      pageDeferreds.delete(page)
      pending.resolve(ok([], makePagination({ page, pageSize: 200, total: 1400, totalPages: 7 })))
      await flushPromises()
      expect(active).toBeLessThanOrEqual(4)
    }

    expect(guard).toBeLessThan(20)
    expect(requestsOf('tasks').map((request) => request.params.get('page')).sort()).toEqual([
      '1',
      '2',
      '3',
      '4',
      '5',
      '6',
      '7',
    ])
    expect(maxActive).toBeLessThanOrEqual(4)
    expect(maxActive).toBeGreaterThan(1)
    expect(wrapper.find('[data-testid="task-execution-summary"] .error-block').exists()).toBe(false)
  })
})

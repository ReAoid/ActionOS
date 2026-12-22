import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createMemoryHistory, createRouter } from 'vue-router'
import { api, type ApiResult } from '../../shared/api/client'
import type { GoalListItem, Pagination, TaskListItem } from '../../shared/api/types'
import { useAppStore } from '../../stores/app'
import TasksView from './TasksView.vue'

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

interface CapturedRequest {
  params: URLSearchParams
  signal?: AbortSignal
}

let taskRequests: CapturedRequest[] = []
let mountedWrappers: VueWrapper[] = []

function makeTask(overrides: Partial<TaskListItem> = {}): TaskListItem {
  return {
    id: 'task-1',
    goalId: 'goal-1',
    phaseId: 'phase-1',
    title: '任务一',
    description: '任务描述',
    completionCriteria: ['完成标准'],
    execution30: '30',
    execution60: '60',
    execution100: '100',
    plannedDate: '2026-12-22',
    plannedTime: '09:00',
    estimatedDuration: 30,
    priority: 'MEDIUM',
    status: 'TODO',
    createdAt: '2026-12-20T00:00:00.000Z',
    updatedAt: '2026-12-22T00:00:00.000Z',
    removedFromPlanAt: null,
    deletedAt: null,
    goalTitle: '目标一',
    phaseName: '阶段一',
    goalAvailable: true,
    phaseAvailable: true,
    latestExecution: null,
    ...overrides,
  }
}

function makeGoal(overrides: Partial<GoalListItem> = {}): GoalListItem {
  return {
    id: 'goal-1',
    title: '目标一',
    description: '',
    expectedResult: '',
    completionCriteria: [],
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
    currentPhase: null,
    taskCount: 1,
    completedTaskCount: 0,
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

type GetImplementation = (
  path: string,
  options?: { signal?: AbortSignal },
) => Promise<ApiResult<any>>

function mockGet(implementation: GetImplementation) {
  getMock.mockImplementation(implementation as any)
}

function goalsResult(goals: GoalListItem[] = [makeGoal()], total = goals.length) {
  return ok(goals, makePagination({ page: 1, pageSize: 200, total, totalPages: 1 }))
}

function createTestRouter() {
  const Stub = { template: '<div />' }
  return createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/tasks', name: 'tasks', component: TasksView },
      { path: '/tasks/:taskId', name: 'task-detail', component: Stub },
      { path: '/goals', name: 'goals', component: Stub },
      { path: '/goals/:goalId', name: 'goal-detail', component: Stub },
      { path: '/goals/:goalId/phases/:phaseId', name: 'phase-detail', component: Stub },
    ],
  })
}

async function mountView(path = '/tasks') {
  const pinia = createPinia()
  setActivePinia(pinia)
  const router = createTestRouter()
  await router.push(path)
  await router.isReady()
  const wrapper = mount(TasksView, {
    global: { plugins: [router, pinia] },
  })
  mountedWrappers.push(wrapper)
  await flushPromises()
  return { wrapper, router, pinia }
}

beforeEach(() => {
  getMock.mockReset()
  postMock.mockReset()
  taskRequests = []
  mountedWrappers = []
  vi.useRealTimers()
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
  vi.useRealTimers()
})

describe('TasksView 任务中心页面状态与请求', () => {
  it('初始化加载任务与目标选项', async () => {
    mockGet((path) => {
      if (path.startsWith('/tasks?')) {
        taskRequests.push({ params: new URLSearchParams(path.slice('/tasks?'.length)) })
        return Promise.resolve(ok([makeTask()], makePagination({ total: 1 })))
      }
      return Promise.resolve(goalsResult())
    })
    const { wrapper } = await mountView()
    expect(wrapper.get('h1').text()).toBe('任务中心')
    expect(taskRequests).toHaveLength(1)
    expect(taskRequests[0]!.params.get('page')).toBe('1')
    expect(taskRequests[0]!.params.get('pageSize')).toBe('20')
    expect(wrapper.text()).toContain('任务一')
    expect(wrapper.text()).toContain('第 1 / 1 页 · 共 1 项')
    expect(wrapper.text()).toContain('按最近更新排序')
  })

  it('快速连续修改筛选：旧请求被取消且晚到响应不覆盖新结果', async () => {
    mockGet((path) => {
      if (path.startsWith('/tasks?')) {
        return Promise.resolve(ok([makeTask({ id: 'initial', title: '初始任务' })], makePagination({ total: 1 })))
      }
      return Promise.resolve(goalsResult())
    })
    const { wrapper, router } = await mountView()
    taskRequests = []

    const first = deferred<ApiResult<TaskListItem[]>>()
    const second = deferred<ApiResult<TaskListItem[]>>()
    let call = 0
    mockGet((path, options) => {
      if (path.startsWith('/tasks?')) {
        taskRequests.push({
          params: new URLSearchParams(path.slice('/tasks?'.length)),
          signal: options?.signal,
        })
        call += 1
        return call === 1 ? first.promise : second.promise
      }
      return Promise.resolve(goalsResult())
    })

    await wrapper.get('#task-status-filter').setValue('IN_PROGRESS')
    await flushPromises()
    await wrapper.get('#task-status-filter').setValue('COMPLETED')
    await flushPromises()

    expect(taskRequests).toHaveLength(2)
    expect(taskRequests[0]!.params.get('status')).toBe('IN_PROGRESS')
    expect(taskRequests[1]!.params.get('status')).toBe('COMPLETED')
    expect(taskRequests[0]!.signal?.aborted).toBe(true)

    second.resolve(
      ok(
        [makeTask({ id: 'completed', title: '新筛选任务', status: 'COMPLETED' })],
        makePagination({ total: 1 }),
      ),
    )
    await flushPromises()
    expect(wrapper.text()).toContain('新筛选任务')
    expect(wrapper.text()).not.toContain('初始任务')
    expect(wrapper.find('.error-block').exists()).toBe(false)

    first.resolve(
      ok(
        [makeTask({ id: 'stale', title: '旧筛选任务', status: 'IN_PROGRESS' })],
        makePagination({ total: 1 }),
      ),
    )
    await flushPromises()
    expect(wrapper.text()).toContain('新筛选任务')
    expect(wrapper.text()).not.toContain('旧筛选任务')
    expect(router.currentRoute.value.query.status).toBe('COMPLETED')
  })

  it('旧请求失败但不覆盖新结果，也不显示错误', async () => {
    mockGet((path) => {
      if (path.startsWith('/tasks?')) {
        return Promise.resolve(ok([makeTask({ title: '初始任务' })], makePagination({ total: 1 })))
      }
      return Promise.resolve(goalsResult())
    })
    const { wrapper } = await mountView()

    const first = deferred<ApiResult<TaskListItem[]>>()
    const second = deferred<ApiResult<TaskListItem[]>>()
    let call = 0
    mockGet((path) => {
      if (path.startsWith('/tasks?')) {
        call += 1
        return call === 1 ? first.promise : second.promise
      }
      return Promise.resolve(goalsResult())
    })

    await wrapper.get('#task-priority-filter').setValue('HIGH')
    await flushPromises()
    await wrapper.get('#task-priority-filter').setValue('LOW')
    await flushPromises()

    second.resolve(
      ok([makeTask({ id: 'new', title: '新优先级任务', priority: 'LOW' })], makePagination({ total: 1 })),
    )
    await flushPromises()
    first.reject(new Error('旧请求失败'))
    await flushPromises()

    expect(wrapper.text()).toContain('新优先级任务')
    expect(wrapper.text()).not.toContain('旧请求失败')
    expect(wrapper.find('.error-block').exists()).toBe(false)
  })

  it('清除筛选一次性重置并只触发一次请求', async () => {
    mockGet((path) => {
      if (path.startsWith('/tasks?')) {
        taskRequests.push({ params: new URLSearchParams(path.slice('/tasks?'.length)) })
        return Promise.resolve(ok([makeTask()], makePagination({ total: 1 })))
      }
      return Promise.resolve(goalsResult())
    })
    const { wrapper, router } = await mountView('/tasks?status=IN_PROGRESS&includeRemoved=1')
    taskRequests = []

    await wrapper.get('.clear-button').trigger('click')
    await flushPromises()

    expect(taskRequests).toHaveLength(1)
    expect(taskRequests[0]!.params.get('page')).toBe('1')
    expect(taskRequests[0]!.params.has('status')).toBe(false)
    expect(taskRequests[0]!.params.has('includeRemoved')).toBe(false)
    expect(router.currentRoute.value.query).toEqual({})
    expect((wrapper.get('#task-status-filter').element as HTMLSelectElement).value).toBe('')
  })

  it('关键词 300ms 防抖，保存和请求前 trim', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    mockGet((path) => {
      if (path.startsWith('/tasks?')) {
        taskRequests.push({ params: new URLSearchParams(path.slice('/tasks?'.length)) })
        return Promise.resolve(ok([makeTask({ title: '报告任务' })], makePagination({ total: 1 })))
      }
      return Promise.resolve(goalsResult())
    })
    const { wrapper, router } = await mountView()
    taskRequests = []

    await wrapper.get('#task-keyword').setValue('  报告  ')
    await flushPromises()
    expect(taskRequests).toHaveLength(0)

    await vi.advanceTimersByTimeAsync(299)
    await flushPromises()
    expect(taskRequests).toHaveLength(0)

    await vi.advanceTimersByTimeAsync(1)
    await flushPromises()
    expect(taskRequests).toHaveLength(1)
    expect(taskRequests[0]!.params.get('keyword')).toBe('报告')
    expect(taskRequests[0]!.params.get('page')).toBe('1')
    expect(router.currentRoute.value.query.keyword).toBe('报告')
  })

  it('视图切换只更新 URL 和展示，不触发 API 请求，也不改变页码', async () => {
    mockGet((path) => {
      if (path.startsWith('/tasks?')) {
        taskRequests.push({ params: new URLSearchParams(path.slice('/tasks?'.length)) })
        return Promise.resolve(
          ok(
            [
              makeTask({ id: 't1', goalId: 'g1', goalTitle: '目标一', phaseId: 'p1', phaseName: '同名阶段' }),
              makeTask({ id: 't2', goalId: 'g2', goalTitle: '目标二', phaseId: 'p2', phaseName: '同名阶段' }),
            ],
            makePagination({ page: 2, total: 25, totalPages: 2 }),
          ),
        )
      }
      return Promise.resolve(goalsResult())
    })
    const { wrapper, router } = await mountView('/tasks?page=2')
    taskRequests = []

    const viewButtons = wrapper.get('[aria-label="任务视图"]').findAll('button')
    expect(viewButtons.map((button) => button.text())).toEqual(['全部任务', '按目标', '按阶段'])

    await viewButtons[1]!.trigger('click')
    await flushPromises()
    expect(taskRequests).toHaveLength(0)
    expect(router.currentRoute.value.query).toEqual({ view: 'goal', page: '2' })
    expect(wrapper.get('[data-testid="page-scope-notice"]').text()).toBe(
      '当前页按目标分组 · 第 2 / 2 页 · 共 25 项',
    )
    expect(wrapper.text()).toContain('目标一')
    expect(wrapper.text()).toContain('目标二')
    expect(wrapper.text()).toContain('本页 1 项')

    await wrapper.get('[aria-label="任务视图"]').findAll('button')[2]!.trigger('click')
    await flushPromises()
    expect(taskRequests).toHaveLength(0)
    expect(router.currentRoute.value.query).toEqual({ view: 'phase', page: '2' })
    expect(wrapper.get('[data-testid="page-scope-notice"]').text()).toBe(
      '当前页按阶段分组 · 第 2 / 2 页 · 共 25 项',
    )
    expect(wrapper.findAll('.task-group')).toHaveLength(2)
  })

  it('从 URL query 初始化筛选、视图和页码', async () => {
    mockGet((path) => {
      if (path.startsWith('/tasks?')) {
        taskRequests.push({ params: new URLSearchParams(path.slice('/tasks?'.length)) })
        return Promise.resolve(
          ok(
            [makeTask({ title: 'URL 恢复任务', status: 'IN_PROGRESS', priority: 'HIGH' })],
            makePagination({ page: 2, total: 25, totalPages: 2 }),
          ),
        )
      }
      return Promise.resolve(goalsResult())
    })
    const { wrapper } = await mountView(
      '/tasks?view=phase&keyword=%20abc%20&goalId=goal-1&status=IN_PROGRESS&priority=HIGH&plannedDate=2026-12-22&includeRemoved=1&includeDeleted=1&page=2',
    )

    expect(taskRequests).toHaveLength(1)
    const params = taskRequests[0]!.params
    expect(params.get('page')).toBe('2')
    expect(params.get('keyword')).toBe('abc')
    expect(params.get('goalId')).toBe('goal-1')
    expect(params.get('status')).toBe('IN_PROGRESS')
    expect(params.get('priority')).toBe('HIGH')
    expect(params.get('plannedDate')).toBe('2026-12-22')
    expect(params.get('includeRemoved')).toBe('true')
    expect(params.get('includeDeleted')).toBe('true')
    expect(wrapper.get('#task-status-filter').element).toHaveProperty('value', 'IN_PROGRESS')
    expect(wrapper.get('#task-priority-filter').element).toHaveProperty('value', 'HIGH')
    expect(wrapper.get('#task-date-filter').element).toHaveProperty('value', '2026-12-22')
    expect(wrapper.findAll('input[type="checkbox"]').map((input) => (input.element as HTMLInputElement).checked)).toEqual([
      true,
      true,
    ])
    const viewButtons = wrapper.get('[aria-label="任务视图"]').findAll('button')
    expect(viewButtons[2]!.attributes('aria-pressed')).toBe('true')
    expect(wrapper.get('[data-testid="page-scope-notice"]').text()).toContain('第 2 / 2 页')
  })

  it('路由 query 外部变化后恢复状态；仅视图变化时不请求任务', async () => {
    mockGet((path) => {
      if (path.startsWith('/tasks?')) {
        taskRequests.push({ params: new URLSearchParams(path.slice('/tasks?'.length)) })
        const status = new URLSearchParams(path.slice('/tasks?'.length)).get('status')
        return Promise.resolve(
          ok(
            [
              makeTask({
                id: 'task-by-query',
                title: status === 'COMPLETED' ? '路由筛选任务' : '初始任务',
                status: status === 'COMPLETED' ? 'COMPLETED' : 'TODO',
              }),
            ],
            makePagination({ total: 1 }),
          ),
        )
      }
      return Promise.resolve(goalsResult())
    })
    const { wrapper, router } = await mountView()
    taskRequests = []

    await router.replace({ path: '/tasks', query: { status: 'COMPLETED', view: 'goal' } })
    await flushPromises()
    expect(taskRequests).toHaveLength(1)
    expect(taskRequests[0]!.params.get('status')).toBe('COMPLETED')
    expect(wrapper.text()).toContain('路由筛选任务')
    expect(wrapper.get('[aria-label="任务视图"]').findAll('button')[1]!.attributes('aria-pressed')).toBe('true')

    taskRequests = []
    await router.replace({ path: '/tasks', query: { status: 'COMPLETED', view: 'phase' } })
    await flushPromises()
    expect(taskRequests).toHaveLength(0)
    expect(wrapper.get('[aria-label="任务视图"]').findAll('button')[2]!.attributes('aria-pressed')).toBe('true')
  })

  it('非法 URL query 回退默认值并清理 URL', async () => {
    mockGet((path) => {
      if (path.startsWith('/tasks?')) {
        taskRequests.push({ params: new URLSearchParams(path.slice('/tasks?'.length)) })
        return Promise.resolve(ok([makeTask()], makePagination({ total: 1 })))
      }
      return Promise.resolve(goalsResult())
    })
    const { wrapper, router } = await mountView(
      '/tasks?view=bad&status=BAD&priority=BAD&plannedDate=2026-02-30&page=abc&includeRemoved=maybe',
    )
    await flushPromises()

    expect(taskRequests).toHaveLength(1)
    expect([...taskRequests[0]!.params.keys()].sort()).toEqual(['page', 'pageSize'])
    expect(router.currentRoute.value.query).toEqual({})
    expect(wrapper.get('[aria-label="任务视图"]').findAll('button')[0]!.attributes('aria-pressed')).toBe('true')
    expect((wrapper.get('#task-status-filter').element as HTMLSelectElement).value).toBe('')
    expect((wrapper.get('#task-priority-filter').element as HTMLSelectElement).value).toBe('')
    expect((wrapper.get('#task-date-filter').element as HTMLInputElement).value).toBe('')
  })

  it('筛选变化后 page 回到 1，分页请求保留筛选条件', async () => {
    mockGet((path) => {
      if (path.startsWith('/tasks?')) {
        const params = new URLSearchParams(path.slice('/tasks?'.length))
        taskRequests.push({ params })
        return Promise.resolve(
          ok([makeTask({ id: `page-${params.get('page')}` })], makePagination({ page: Number(params.get('page')), total: 25, totalPages: 2 })),
        )
      }
      return Promise.resolve(goalsResult())
    })
    const { wrapper, router } = await mountView('/tasks?page=2')
    taskRequests = []

    await wrapper.get('#task-status-filter').setValue('TODO')
    await flushPromises()
    expect(taskRequests).toHaveLength(1)
    expect(taskRequests[0]!.params.get('page')).toBe('1')
    expect(taskRequests[0]!.params.get('status')).toBe('TODO')
    expect(router.currentRoute.value.query).toEqual({ status: 'TODO' })

    taskRequests = []
    await wrapper.get('nav[aria-label="任务分页"]').findAll('button')[1]!.trigger('click')
    await flushPromises()
    expect(taskRequests).toHaveLength(1)
    expect(taskRequests[0]!.params.get('page')).toBe('2')
    expect(taskRequests[0]!.params.get('status')).toBe('TODO')
    expect(router.currentRoute.value.query).toEqual({ status: 'TODO', page: '2' })
  })

  it('页码越界时自动回退到最后一页并重新请求一次', async () => {
    mockGet((path) => {
      if (path.startsWith('/tasks?')) {
        const params = new URLSearchParams(path.slice('/tasks?'.length))
        taskRequests.push({ params })
        const page = Number(params.get('page'))
        if (page === 3) {
          return Promise.resolve(ok([], makePagination({ page: 3, total: 25, totalPages: 2 })))
        }
        return Promise.resolve(
          ok(
            [makeTask({ id: 'page-2-task', title: '第二页任务' })],
            makePagination({ page: 2, total: 25, totalPages: 2 }),
          ),
        )
      }
      return Promise.resolve(goalsResult())
    })
    const { wrapper, router } = await mountView('/tasks?page=3')
    await flushPromises()

    expect(taskRequests.map((request) => request.params.get('page'))).toEqual(['3', '2'])
    expect(wrapper.text()).toContain('第二页任务')
    expect(router.currentRoute.value.query.page).toBe('2')
    expect(wrapper.text()).toContain('第 2 / 2 页 · 共 25 项')
  })

  it('回退页仍无数据时停止自动回退并显示页码失效与返回第一页入口', async () => {
    mockGet((path) => {
      if (path.startsWith('/tasks?')) {
        const params = new URLSearchParams(path.slice('/tasks?'.length))
        taskRequests.push({ params })
        const page = Number(params.get('page'))
        if (page === 1) {
          return Promise.resolve(
            ok(
              [makeTask({ id: 'page-1-task', title: '第一页任务' })],
              makePagination({ page: 1, total: 25, totalPages: 2 }),
            ),
          )
        }
        return Promise.resolve(ok([], makePagination({ page, total: 25, totalPages: 2 })))
      }
      return Promise.resolve(goalsResult())
    })
    const { wrapper, router } = await mountView('/tasks?page=5')
    await flushPromises()

    expect(taskRequests.map((request) => request.params.get('page'))).toEqual(['5', '2'])
    expect(wrapper.text()).toContain('当前页码已失效')
    expect(wrapper.text()).toContain('返回第一页')

    await wrapper.get('.empty-state button').trigger('click')
    await flushPromises()
    expect(taskRequests.map((request) => request.params.get('page'))).toEqual(['5', '2', '1'])
    expect(wrapper.text()).toContain('第一页任务')
    expect(router.currentRoute.value.query).toEqual({})
  })

  it('任务恢复成功：调用恢复接口、显示准确提示、重新请求当前查询', async () => {
    let current = makeTask({
      id: 'task-deleted',
      title: '待恢复任务',
      deletedAt: '2026-12-21T00:00:00.000Z',
    })
    mockGet((path) => {
      if (path.startsWith('/tasks?')) {
        taskRequests.push({ params: new URLSearchParams(path.slice('/tasks?'.length)) })
        return Promise.resolve(ok([current], makePagination({ total: 1 })))
      }
      return Promise.resolve(goalsResult())
    })
    postMock.mockImplementation((() => {
      current = { ...current, deletedAt: null }
      return Promise.resolve(ok({}))
    }) as any)

    const { wrapper, pinia } = await mountView('/tasks?includeDeleted=1')
    taskRequests = []

    await wrapper.get('[data-testid="task-row"] button').trigger('click')
    await flushPromises()

    expect(postMock).toHaveBeenCalledWith('/tasks/task-deleted/restore', {})
    expect(taskRequests).toHaveLength(1)
    expect(taskRequests[0]!.params.get('includeDeleted')).toBe('true')
    expect(wrapper.text()).not.toContain('已软删除 · 可恢复')
    const store = useAppStore(pinia)
    expect(store.toasts[0]?.message).toBe(
      '已恢复任务「待恢复任务」。任务的计划归属和生命周期状态保持不变，历史执行记录与快照保持不变。',
    )
    expect(store.toasts[0]?.tone).toBe('success')
  })

  it('任务恢复失败：保留当前列表并显示错误通知', async () => {
    mockGet((path) => {
      if (path.startsWith('/tasks?')) {
        taskRequests.push({ params: new URLSearchParams(path.slice('/tasks?'.length)) })
        return Promise.resolve(
          ok(
            [makeTask({ id: 'task-deleted', title: '恢复失败任务', deletedAt: '2026-12-21T00:00:00.000Z' })],
            makePagination({ total: 1 }),
          ),
        )
      }
      return Promise.resolve(goalsResult())
    })
    postMock.mockRejectedValue(new Error('恢复失败'))
    const { wrapper, pinia } = await mountView('/tasks?includeDeleted=1')
    taskRequests = []

    await wrapper.get('[data-testid="task-row"] button').trigger('click')
    await flushPromises()

    expect(taskRequests).toHaveLength(0)
    expect(wrapper.text()).toContain('恢复失败任务')
    expect(wrapper.text()).toContain('已软删除 · 可恢复')
    const store = useAppStore(pinia)
    expect(store.toasts[0]?.message).toBe('恢复失败')
    expect(store.toasts[0]?.tone).toBe('error')
  })

  it('目标选项加载失败不阻塞任务列表，并可独立重试', async () => {
    let goalCall = 0
    mockGet((path) => {
      if (path.startsWith('/tasks?')) {
        taskRequests.push({ params: new URLSearchParams(path.slice('/tasks?'.length)) })
        return Promise.resolve(ok([makeTask({ title: '任务仍然可见' })], makePagination({ total: 1 })))
      }
      goalCall += 1
      if (goalCall === 1) return Promise.reject(new Error('目标加载失败'))
      return Promise.resolve(goalsResult([makeGoal({ id: 'goal-retry', title: '重试后的目标' })]))
    })
    const { wrapper } = await mountView()

    expect(wrapper.text()).toContain('任务仍然可见')
    expect(wrapper.text()).toContain('目标选项加载失败：目标加载失败')
    expect(wrapper.get('.goal-filter-error button').text()).toBe('重试加载目标')

    await wrapper.get('.goal-filter-error button').trigger('click')
    await flushPromises()

    expect(wrapper.find('.goal-filter-error').exists()).toBe(false)
    expect(wrapper.get('#task-goal-filter').text()).toContain('重试后的目标')
    expect(goalCall).toBe(2)
  })

  it('卸载时取消尚未完成的任务请求', async () => {
    const pending = deferred<ApiResult<TaskListItem[]>>()
    mockGet((path, options) => {
      if (path.startsWith('/tasks?')) {
        taskRequests.push({
          params: new URLSearchParams(path.slice('/tasks?'.length)),
          signal: options?.signal,
        })
        return pending.promise
      }
      return Promise.resolve(goalsResult())
    })
    const { wrapper } = await mountView()
    const signal = taskRequests[0]!.signal
    expect(signal).toBeDefined()
    expect(signal?.aborted).toBe(false)

    wrapper.unmount()
    expect(signal?.aborted).toBe(true)
  })
})

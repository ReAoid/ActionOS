import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { defineComponent } from 'vue'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createMemoryHistory, createRouter } from 'vue-router'
import { api, type ApiResult } from '../../shared/api/client'
import type { ExecutionRecordItem, GoalOverview, Pagination, Task } from '../../shared/api/types'
import { useAppStore } from '../../stores/app'
import GoalDetailView from './GoalDetailView.vue'

vi.mock('../../shared/api/client', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../shared/api/client')>()
  return { ...actual, api: { ...actual.api, get: vi.fn(), post: vi.fn(), patch: vi.fn(), delete: vi.fn() } }
})

const getMock = vi.mocked(api.get)
const postMock = vi.mocked(api.post)
const patchMock = vi.mocked(api.patch)
const deleteMock = vi.mocked(api.delete)
let mounted: VueWrapper[] = []
let recordRequests: Array<{ params: URLSearchParams; signal?: AbortSignal }> = []
let overviewRequests: Array<{ goalId: string; signal?: AbortSignal }> = []

const ExecutionStub = defineComponent({
  name: 'ExecutionConfirmModal',
  props: { open: { type: Boolean, required: true }, record: { type: Object, default: null } },
  emits: ['close', 'confirmed', 'conflict'],
  setup(props, { emit }) {
    return {
      success: () => emit('confirmed', { ...(props.record as ExecutionRecordItem), status: 'CONFIRMED', result: 60 }),
    }
  },
  template: '<div v-if="open" class="execution-stub"><button class="stub-success" @click="success">成功</button><button class="stub-conflict" @click="$emit(\'conflict\')">冲突</button><button class="stub-cancel" @click="$emit(\'close\')">取消</button></div>',
})

function makeRecord(overrides: Partial<ExecutionRecordItem> = {}): ExecutionRecordItem {
  return {
    id: 'record-1', taskId: 'task-1', planVersionId: 'version-1', plannedDate: '2026-12-21', actualDate: null,
    recordDate: '2026-12-21', result: null, actualContent: null, blocker: null, note: null, status: 'PENDING',
    taskSnapshot: { id: 'task-1', goalId: 'goal-1', phaseId: 'phase-1', title: '任务一', description: '', completionCriteria: ['标准'], execution30: '30', execution60: '60', execution100: '100' },
    source: 'PLANNED', createdAt: '2026-12-20T00:00:00.000Z', updatedAt: '2026-12-20T00:00:00.000Z', deletedAt: null,
    taskTitle: '目标任务一', taskStatus: 'IN_PROGRESS', taskPriority: 'MEDIUM', taskExecution30: '30', taskExecution60: '60', taskExecution100: '100',
    taskCompletionCriteria: ['标准'], taskPlannedDate: '2026-12-21', taskPlannedTime: '09:00', taskEstimatedDuration: 30,
    taskRemovedFromPlanAt: null, taskDeletedAt: null, goalId: 'goal-1', goalTitle: '目标一', goalStatus: 'ACTIVE', goalAvailable: true,
    phaseId: 'phase-1', phaseName: '阶段一', phaseStatus: 'ACTIVE', phaseSequence: 1, phaseAvailable: true,
    ...overrides,
  }
}

function makeTask(overrides: Partial<Task> = {}): Task {
  return {
    id: 'task-1', goalId: 'goal-1', phaseId: null, title: '未完成任务', description: '', completionCriteria: ['标准'],
    execution30: '30', execution60: '60', execution100: '100', plannedDate: null, plannedTime: null, estimatedDuration: null,
    priority: 'MEDIUM', status: 'IN_PROGRESS', createdAt: '2026-12-01T00:00:00.000Z', updatedAt: '2026-12-01T00:00:00.000Z',
    removedFromPlanAt: null, deletedAt: null, ...overrides,
  }
}

function makeOverview(goalId = 'goal-1', overrides: Partial<GoalOverview> = {}): GoalOverview {
  return {
    goal: {
      id: goalId, title: `目标 ${goalId}`, description: '', expectedResult: '', completionCriteria: ['完成'], startDate: null,
      dueDate: null, priority: 'MEDIUM', status: 'ACTIVE', createdAt: '2026-12-01T00:00:00.000Z', updatedAt: '2026-12-01T00:00:00.000Z', deletedAt: null,
    },
    headVersion: null,
    workspace: { baseVersionId: 'base-version', revision: 1, updatedAt: '2026-12-01T00:00:00.000Z', hasUncommittedChanges: false },
    hasPhases: false, currentPhase: null, progress: null, phases: [], tasks: [], recentRecords: [], recentFeedbacks: [], goalAcceptances: [],
    prerequisites: { met: false, reasons: [] }, schemaVersion: 1, generatedAt: '2026-12-01T00:00:00.000Z',
    ...overrides,
  }
}

function page(overrides: Partial<Pagination> = {}): Pagination {
  return { page: 1, pageSize: 10, total: 1, totalPages: 1, ...overrides }
}

function ok<T>(data: T, pagination?: Pagination): ApiResult<T> {
  return { data, meta: { requestId: 'test', ...(pagination ? { pagination } : {}) }, status: 200, headers: new Headers() }
}

function deferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (reason?: unknown) => void
  const promise = new Promise<T>((res, rej) => { resolve = res; reject = rej })
  return { promise, resolve, reject }
}

async function settle() {
  await flushPromises()
  await new Promise((resolve) => setTimeout(resolve, 0))
  await flushPromises()
}

function mockDefaultGet(recordsByGoal: Record<string, ExecutionRecordItem[]> = { 'goal-1': [makeRecord()] }) {
  getMock.mockImplementation((path: string, options?: { signal?: AbortSignal }) => {
    const overviewMatch = /^\/goals\/([^/]+)\/overview$/.exec(path)
    if (overviewMatch) {
      const goalId = decodeURIComponent(overviewMatch[1]!)
      overviewRequests.push({ goalId, signal: options?.signal })
      return Promise.resolve(ok(makeOverview(goalId)))
    }
    if (path.startsWith('/execution-records?')) {
      const params = new URLSearchParams(path.split('?')[1])
      recordRequests.push({ params, signal: options?.signal })
      const goalId = params.get('goalId') ?? ''
      const records = recordsByGoal[goalId] ?? []
      return Promise.resolve(ok(records.map((record) => ({ ...record })), page({ total: records.length, totalPages: 1 })))
    }
    return Promise.reject(new Error(`Unexpected GET ${path}`))
  })
}

function createTestRouter() {
  const Stub = { template: '<div />' }
  return createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/goals', component: Stub }, { path: '/goals/:goalId', component: GoalDetailView },
      { path: '/goals/:goalId/plan', component: Stub }, { path: '/goals/:goalId/review', component: Stub },
      { path: '/goals/:goalId/ai', component: Stub }, { path: '/goals/:goalId/versions', component: Stub },
      { path: '/goals/:goalId/phases/:phaseId', component: Stub }, { path: '/records', component: Stub },
      { path: '/records/:recordId', component: Stub }, { path: '/tasks', component: Stub }, { path: '/tasks/:taskId', component: Stub },
    ],
  })
}

async function mountView(path = '/goals/goal-1') {
  const pinia = createPinia()
  setActivePinia(pinia)
  const router = createTestRouter()
  await router.push(path)
  await router.isReady()
  const wrapper = mount(GoalDetailView, {
    global: {
      plugins: [router, pinia],
      stubs: { ExecutionConfirmModal: ExecutionStub, AcceptanceModal: true, ConfirmDialog: true, GoalHierarchyTree: true },
    },
  })
  mounted.push(wrapper)
  await settle()
  return { wrapper, router, pinia }
}

beforeEach(() => {
  getMock.mockReset(); postMock.mockReset(); patchMock.mockReset(); deleteMock.mockReset()
  recordRequests = []; overviewRequests = []; mounted = []
})

afterEach(() => {
  for (const wrapper of mounted) {
    try { wrapper.unmount() } catch { /* already unmounted */ }
  }
  mounted = []
})

describe('GoalDetail Phase 5C 行动与反馈', () => {
  it('?tab=records 深链首次加载真实 total，不使用 recentRecords 冒充列表', async () => {
    mockDefaultGet()
    const { wrapper } = await mountView('/goals/goal-1?tab=records')
    expect(recordRequests).toHaveLength(1)
    expect(Object.fromEntries(recordRequests[0]!.params)).toMatchObject({ goalId: 'goal-1', page: '1', pageSize: '10' })
    expect(wrapper.text()).toContain('目标任务一')
    expect(wrapper.findAll('.tab')[2]!.text()).toContain('1')
    expect(wrapper.findAll('.tab')[2]!.text()).not.toContain('最近')
    expect(wrapper.text()).toContain('最近反馈')
    expect(wrapper.text()).toContain('仅显示最近 5 条')
    const allLink = wrapper.findAll('a').find((link) => link.text().includes('查看该目标全部行动记录'))!
    expect(allLink.attributes('href')).toBe('/records?goalId=goal-1')
  })

  it('首次进入才加载，离开后复用成功缓存，Tab 切换保留其他 query', async () => {
    mockDefaultGet()
    const { wrapper, router } = await mountView('/goals/goal-1?foo=bar')
    expect(recordRequests).toHaveLength(0)
    const tabs = wrapper.findAll('.tab')
    await tabs[2]!.trigger('click')
    await settle()
    expect(recordRequests).toHaveLength(1)
    expect(router.currentRoute.value.query).toEqual({ foo: 'bar', tab: 'records' })
    await wrapper.findAll('.tab')[0]!.trigger('click')
    await settle()
    await wrapper.findAll('.tab')[2]!.trigger('click')
    await settle()
    expect(recordRequests).toHaveLength(1)
  })

  it('非法 tab 回退 overview 并修正 URL，不请求记录', async () => {
    mockDefaultGet()
    const { wrapper, router } = await mountView('/goals/goal-1?tab=invalid&foo=bar')
    await settle()
    expect(wrapper.findAll('.tab')[0]!.attributes('aria-selected')).toBe('true')
    expect(router.currentRoute.value.query).toEqual({ foo: 'bar', tab: 'overview' })
    expect(recordRequests).toHaveLength(0)
  })

  it('局部记录失败可独立重试，整页与其他目标内容不消失', async () => {
    let fail = true
    getMock.mockImplementation((path: string, options?: { signal?: AbortSignal }) => {
      const match = /^\/goals\/([^/]+)\/overview$/.exec(path)
      if (match) {
        overviewRequests.push({ goalId: decodeURIComponent(match[1]!), signal: options?.signal })
        return Promise.resolve(ok(makeOverview('goal-1')))
      }
      if (path.startsWith('/execution-records?')) {
        const params = new URLSearchParams(path.split('?')[1])
        recordRequests.push({ params, signal: options?.signal })
        return fail ? Promise.reject(new Error('记录暂时不可用')) : Promise.resolve(ok([makeRecord()], page()))
      }
      return Promise.reject(new Error('unexpected'))
    })
    const { wrapper } = await mountView('/goals/goal-1?tab=records')
    expect(wrapper.text()).toContain('记录暂时不可用')
    expect(wrapper.text()).toContain('目标 goal-1')
    fail = false
    await wrapper.get('.error-block button').trigger('click')
    await settle()
    expect(recordRequests).toHaveLength(2)
    expect(wrapper.text()).toContain('目标任务一')
    expect(wrapper.find('.error-block').exists()).toBe(false)
  })

  it('空结果与缺失分页元数据分别呈现空态和错误，不伪造 total', async () => {
    mockDefaultGet({ 'goal-1': [] })
    const empty = await mountView('/goals/goal-1?tab=records')
    expect(empty.wrapper.text()).toContain('还没有执行记录')
    expect(empty.wrapper.findAll('.tab')[2]!.text()).toContain('0')
    empty.wrapper.unmount()

    getMock.mockImplementation((path: string) => {
      if (path.includes('/overview')) return Promise.resolve(ok(makeOverview('goal-1')))
      if (path.startsWith('/execution-records?')) return Promise.resolve(ok([]))
      return Promise.reject(new Error('unexpected'))
    })
    const missing = await mountView('/goals/goal-1?tab=records')
    expect(missing.wrapper.text()).toContain('缺少有效的分页信息')
    expect(missing.wrapper.findAll('.tab')[2]!.text()).toContain('—')
  })

  it('分页到末页后 total 缩小时自动钳制并重载', async () => {
    getMock.mockImplementation((path: string) => {
      if (path.includes('/overview')) return Promise.resolve(ok(makeOverview('goal-1')))
      if (path.startsWith('/execution-records?')) {
        const params = new URLSearchParams(path.split('?')[1])
        recordRequests.push({ params })
        const current = Number(params.get('page'))
        if (current === 1) return Promise.resolve(ok([makeRecord({ id: 'p1' })], page({ page: 1, total: 21, totalPages: 3 })))
        if (current === 2 && !recordRequests.some((request) => request.params.get('page') === '3')) {
          return Promise.resolve(ok([makeRecord({ id: 'p2' })], page({ page: 2, total: 21, totalPages: 3 })))
        }
        if (current === 3) return Promise.resolve(ok([], page({ page: 3, total: 11, totalPages: 2 })))
        return Promise.resolve(ok([makeRecord({ id: 'p2-new', taskTitle: '有效末页记录' })], page({ page: 2, total: 11, totalPages: 2 })))
      }
      return Promise.reject(new Error('unexpected'))
    })
    const { wrapper } = await mountView('/goals/goal-1?tab=records')
    await wrapper.get('.pagination .btn:last-child').trigger('click')
    await settle()
    await wrapper.get('.pagination .btn:last-child').trigger('click')
    await settle()
    await settle()
    expect(recordRequests.map((request) => request.params.get('page'))).toEqual(['1', '2', '3', '2'])
    expect(wrapper.text()).toContain('第 2 / 2 页')
    expect(wrapper.text()).toContain('有效末页记录')
  })

  it('取消不请求；confirmed 与 conflict 各触发一次 overview + records 刷新', async () => {
    mockDefaultGet()
    const { wrapper } = await mountView('/goals/goal-1?tab=records')
    await wrapper.get('.record-actions .btn-primary').trigger('click')
    await wrapper.get('.stub-cancel').trigger('click')
    await settle()
    expect(overviewRequests).toHaveLength(1)
    expect(recordRequests).toHaveLength(1)

    await wrapper.get('.record-actions .btn-primary').trigger('click')
    await wrapper.get('.stub-success').trigger('click')
    await settle()
    expect(overviewRequests).toHaveLength(2)
    expect(recordRequests).toHaveLength(2)

    await wrapper.get('.record-actions .btn-primary').trigger('click')
    await wrapper.get('.stub-conflict').trigger('click')
    await settle()
    expect(overviewRequests).toHaveLength(3)
    expect(recordRequests).toHaveLength(3)
  })

  it('确认后 overview 单路失败只提示，records 仍成功刷新且页面不变成整页错误', async () => {
    let overviewCalls = 0
    getMock.mockImplementation((path: string) => {
      if (path.includes('/overview')) {
        overviewCalls += 1
        overviewRequests.push({ goalId: 'goal-1' })
        return overviewCalls === 1 ? Promise.resolve(ok(makeOverview('goal-1'))) : Promise.reject(new Error('概览刷新失败'))
      }
      if (path.startsWith('/execution-records?')) {
        const params = new URLSearchParams(path.split('?')[1])
        recordRequests.push({ params })
        const refreshed = recordRequests.length > 1
        return Promise.resolve(ok([makeRecord({
          status: refreshed ? 'CONFIRMED' : 'PENDING', result: refreshed ? 60 : null,
          taskTitle: refreshed ? '刷新后的记录' : '目标任务一',
        })], page()))
      }
      return Promise.reject(new Error('unexpected'))
    })
    const { wrapper, pinia } = await mountView('/goals/goal-1?tab=records')
    await wrapper.get('.record-actions .btn-primary').trigger('click')
    await wrapper.get('.stub-success').trigger('click')
    await settle()
    expect(recordRequests).toHaveLength(2)
    expect(wrapper.text()).toContain('刷新后的记录')
    expect(wrapper.find('.page > .error-block').exists()).toBe(false)
    expect(useAppStore(pinia).toasts.some((toast) => toast.message.includes('目标概览刷新失败'))).toBe(true)
  })

  it('提交中关闭弹窗只关闭 UI，迟到 confirmed 仍刷新记录与 overview', async () => {
    mockDefaultGet()
    const { wrapper } = await mountView('/goals/goal-1?tab=records')
    await wrapper.get('.record-actions .btn-primary').trigger('click')
    const pendingModal = wrapper.getComponent(ExecutionStub)
    await wrapper.get('.stub-cancel').trigger('click')
    expect(wrapper.find('.execution-stub').exists()).toBe(false)
    expect(overviewRequests).toHaveLength(1)
    expect(recordRequests).toHaveLength(1)

    const confirmed = { ...makeRecord(), status: 'CONFIRMED' as const, result: 60 as const }
    pendingModal.vm.$emit('confirmed', confirmed)
    pendingModal.vm.$emit('close')
    await settle()
    expect(overviewRequests).toHaveLength(2)
    expect(recordRequests).toHaveLength(2)
    expect(wrapper.find('.execution-stub').exists()).toBe(false)
  })

  it('旧会话 close 不关闭新弹窗，旧会话成功后仍可刷新但不覆盖新会话', async () => {
    mockDefaultGet({
      'goal-1': [
        makeRecord({ id: 'r1', taskId: 'task-1', taskTitle: '第一条' }),
        makeRecord({ id: 'r2', taskId: 'task-2', taskTitle: '第二条' }),
      ],
    })
    const { wrapper } = await mountView('/goals/goal-1?tab=records')
    await wrapper.findAll('.record-card')[0]!.find('button.btn-primary').trigger('click')
    const oldModal = wrapper.getComponent(ExecutionStub)
    await wrapper.get('.stub-cancel').trigger('click')
    await wrapper.findAll('.record-card')[1]!.find('button.btn-primary').trigger('click')
    expect(wrapper.find('.execution-stub').exists()).toBe(true)

    oldModal.vm.$emit('close')
    await settle()
    expect(wrapper.find('.execution-stub').exists()).toBe(true)
    oldModal.vm.$emit('confirmed', { ...makeRecord({ id: 'r1' }), status: 'CONFIRMED', result: 60 })
    await settle()
    expect(overviewRequests).toHaveLength(2)
    expect(recordRequests).toHaveLength(2)
    expect(wrapper.find('.execution-stub').exists()).toBe(true)
  })

  it('切 Goal 清理记录与弹窗，旧 Goal 响应和旧 confirmed 回调均失效', async () => {
    mockDefaultGet({
      'goal-1': [makeRecord({ id: 'r1', goalId: 'goal-1', taskTitle: '旧目标记录' })],
      'goal-2': [makeRecord({ id: 'r2', goalId: 'goal-2', taskId: 'task-2', taskTitle: '新目标记录' })],
    })
    const { wrapper, router } = await mountView('/goals/goal-1?tab=records')
    await wrapper.get('.record-actions .btn-primary').trigger('click')
    const oldModal = wrapper.getComponent(ExecutionStub)
    const oldRecord = makeRecord({ id: 'r1', goalId: 'goal-1' })
    await router.push('/goals/goal-2?tab=records')
    await settle()
    expect(wrapper.text()).toContain('新目标记录')
    expect(wrapper.text()).not.toContain('旧目标记录')
    expect(wrapper.find('.execution-stub').exists()).toBe(false)
    const beforeOverview = overviewRequests.length
    const beforeRecords = recordRequests.length
    oldModal.vm.$emit('confirmed', { ...oldRecord, status: 'CONFIRMED', result: 60 })
    await settle()
    expect(overviewRequests).toHaveLength(beforeOverview)
    expect(recordRequests).toHaveLength(beforeRecords)
  })

  it('page1/page2 竞态中旧页响应不得覆盖新页', async () => {
    mockDefaultGet()
    const { wrapper } = await mountView('/goals/goal-1?tab=records')
    const first = deferred<ApiResult<ExecutionRecordItem[]>>()
    const second = deferred<ApiResult<ExecutionRecordItem[]>>()
    recordRequests = []
    getMock.mockImplementation((path: string, options?: { signal?: AbortSignal }) => {
      if (path.includes('/overview')) return Promise.resolve(ok(makeOverview('goal-1')))
      if (path.startsWith('/execution-records?')) {
        const params = new URLSearchParams(path.split('?')[1])
        recordRequests.push({ params, signal: options?.signal })
        return params.get('page') === '2' ? first.promise : second.promise
      }
      return Promise.reject(new Error('unexpected'))
    })
    const vm = wrapper.vm as any
    vm.goalRecordsPagination.totalPages = 3
    vm.goalRecordsPagination.total = 21
    vm.goGoalRecordsPage(2)
    await flushPromises()
    vm.goGoalRecordsPage(1)
    await flushPromises()
    expect(recordRequests.map((request) => request.params.get('page'))).toEqual(['2', '1'])
    expect(recordRequests[0]!.signal?.aborted).toBe(true)
    second.resolve(ok([makeRecord({ id: 'page-1-new', taskTitle: '第一页新结果' })], page({ page: 1, total: 21, totalPages: 3 })))
    await settle()
    first.resolve(ok([makeRecord({ id: 'page-2-old', taskTitle: '第二页旧结果' })], page({ page: 2, total: 21, totalPages: 3 })))
    await settle()
    expect(wrapper.text()).toContain('第一页新结果')
    expect(wrapper.text()).not.toContain('第二页旧结果')
  })

  it('nextAction 的 Tab 操作也同步 query', async () => {
    mockDefaultGet()
    getMock.mockImplementation((path: string) => {
      if (path.includes('/overview')) return Promise.resolve(ok(makeOverview('goal-1', { tasks: [{ ...makeTask(), phaseName: null, dependencyCount: 0 }] })))
      if (path.startsWith('/execution-records?')) return Promise.resolve(ok([], page({ total: 0 })))
      return Promise.reject(new Error('unexpected'))
    })
    const { wrapper, router } = await mountView('/goals/goal-1')
    const button = wrapper.findAll('.next-actions button').find((item) => item.text().includes('查看目标任务'))!
    await button.trigger('click')
    await settle()
    expect(router.currentRoute.value.query.tab).toBe('structure')
    expect(wrapper.findAll('.tab')[1]!.attributes('aria-selected')).toBe('true')
  })
})

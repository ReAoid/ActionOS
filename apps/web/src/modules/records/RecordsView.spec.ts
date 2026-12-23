import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { defineComponent } from 'vue'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createMemoryHistory, createRouter } from 'vue-router'
import { api, type ApiResult } from '../../shared/api/client'
import type { ExecutionRecordItem, Pagination } from '../../shared/api/types'
import RecordsView from './RecordsView.vue'

vi.mock('../../shared/api/client', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../shared/api/client')>()
  return {
    ...actual,
    api: { ...actual.api, get: vi.fn(), post: vi.fn(), delete: vi.fn() },
  }
})

const getMock = vi.mocked(api.get)
const postMock = vi.mocked(api.post)
const deleteMock = vi.mocked(api.delete)
let mounted: VueWrapper[] = []
let recordRequests: Array<{ params: URLSearchParams; signal?: AbortSignal }> = []

const ExecutionStub = defineComponent({
  name: 'ExecutionConfirmModal',
  props: { open: { type: Boolean, required: true }, record: { type: Object, default: null } },
  emits: ['close', 'confirmed', 'conflict'],
  template: '<div v-if="open" class="execution-stub"><button class="stub-close" @click="$emit(\'close\')">关闭</button></div>',
})

function makeRecord(overrides: Partial<ExecutionRecordItem> = {}): ExecutionRecordItem {
  return {
    id: 'record-1', taskId: 'task-1', planVersionId: 'version-1', plannedDate: '2026-12-21',
    actualDate: null, recordDate: '2026-12-21', result: null, actualContent: null, blocker: null, note: null,
    status: 'PENDING',
    taskSnapshot: { id: 'task-1', goalId: 'goal-1', phaseId: 'phase-1', title: '任务一', description: '', completionCriteria: ['标准'], execution30: '30', execution60: '60', execution100: '100' },
    source: 'PLANNED', createdAt: '2026-12-20T00:00:00.000Z', updatedAt: '2026-12-20T00:00:00.000Z', deletedAt: null,
    taskTitle: '任务一', taskStatus: 'IN_PROGRESS', taskPriority: 'MEDIUM', taskExecution30: '30', taskExecution60: '60', taskExecution100: '100',
    taskCompletionCriteria: ['标准'], taskPlannedDate: '2026-12-21', taskPlannedTime: '09:00', taskEstimatedDuration: 30,
    taskRemovedFromPlanAt: null, taskDeletedAt: null, goalId: 'goal-1', goalTitle: '目标一', goalStatus: 'ACTIVE', goalAvailable: true,
    phaseId: 'phase-1', phaseName: '阶段一', phaseStatus: 'ACTIVE', phaseSequence: 1, phaseAvailable: true,
    ...overrides,
  }
}

function pagination(overrides: Partial<Pagination> = {}): Pagination {
  return { page: 1, pageSize: 20, total: 1, totalPages: 1, ...overrides }
}

function ok<T>(data: T, page?: Pagination): ApiResult<T> {
  return { data, meta: { requestId: 'test', ...(page ? { pagination: page } : {}) }, status: 200, headers: new Headers() }
}

function deferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (reason?: unknown) => void
  const promise = new Promise<T>((res, rej) => { resolve = res; reject = rej })
  return { promise, resolve, reject }
}

async function settle() {
  await new Promise((resolve) => setTimeout(resolve, 0))
  await flushPromises()
  await new Promise((resolve) => setTimeout(resolve, 0))
  await flushPromises()
}

function mockDefaultGet(records: ExecutionRecordItem[] = [makeRecord()], page = pagination({ total: records.length })) {
  getMock.mockImplementation((path: string, options?: { signal?: AbortSignal }) => {
    if (path.startsWith('/execution-records?')) {
      recordRequests.push({ params: new URLSearchParams(path.split('?')[1]), signal: options?.signal })
      return Promise.resolve(ok(records, page))
    }
    if (path.startsWith('/goals?') || path.startsWith('/tasks?')) return Promise.resolve(ok([], pagination({ pageSize: 200, total: 0 })))
    return Promise.reject(new Error(`Unexpected GET ${path}`))
  })
}

function createRouterForTest() {
  const Stub = { template: '<div />' }
  return createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/records', name: 'records', component: RecordsView },
      { path: '/records/:recordId', name: 'record-detail', component: Stub },
      { path: '/tasks/:taskId', name: 'task-detail', component: Stub },
      { path: '/goals/:goalId', name: 'goal-detail', component: Stub },
      { path: '/goals/:goalId/phases/:phaseId', name: 'phase-detail', component: Stub },
    ],
  })
}

async function mountView(path = '/records') {
  const pinia = createPinia()
  setActivePinia(pinia)
  const router = createRouterForTest()
  await router.push(path)
  await router.isReady()
  const wrapper = mount(RecordsView, {
    global: {
      plugins: [router, pinia],
      stubs: {
        ExecutionConfirmModal: ExecutionStub,
        ManualRecordModal: true,
        ConfirmDialog: true,
      },
    },
  })
  mounted.push(wrapper)
  await settle()
  return { wrapper, router }
}

beforeEach(() => {
  getMock.mockReset()
  postMock.mockReset()
  deleteMock.mockReset()
  recordRequests = []
  mounted = []
})

afterEach(() => {
  for (const wrapper of mounted) {
    try { wrapper.unmount() } catch { /* already unmounted */ }
  }
  mounted = []
})

describe('RecordsView 深链、请求与分页', () => {
  it('初始化只请求一次，并带入 goalId、phaseId、status、result、recordDate', async () => {
    mockDefaultGet()
    const { wrapper } = await mountView('/records?goalId=goal-9&phaseId=phase-8&status=CONFIRMED&result=60&recordDate=2026-12-23')
    expect(recordRequests).toHaveLength(1)
    expect(Object.fromEntries(recordRequests[0]!.params)).toMatchObject({
      goalId: 'goal-9', phaseId: 'phase-8', status: 'CONFIRMED', result: '60', recordDate: '2026-12-23', page: '1',
    })
    expect(wrapper.text()).toContain('任务当前阶段筛选')
    expect(wrapper.text()).toContain('当前所属阶段')
  })

  it('非法 query 不发送给后端，初始有效用户字段仍保留', async () => {
    mockDefaultGet()
    await mountView('/records?goalId=goal-1&status=BAD&result=99&recordDate=2026-02-30')
    expect(recordRequests).toHaveLength(1)
    expect(recordRequests[0]!.params.get('goalId')).toBe('goal-1')
    expect(recordRequests[0]!.params.has('status')).toBe(false)
    expect(recordRequests[0]!.params.has('result')).toBe(false)
    expect(recordRequests[0]!.params.has('recordDate')).toBe(false)
  })

  it('从 taskId+batch 深链切换到 goalId 时清除旧批量、状态和 Task', async () => {
    mockDefaultGet()
    const { wrapper, router } = await mountView('/records?taskId=task-a&batch=1&result=100&recordDate=2026-12-01')
    expect(recordRequests[0]!.params.get('taskId')).toBe('task-a')
    expect(recordRequests[0]!.params.get('status')).toBe('PENDING')
    expect(recordRequests[0]!.params.has('result')).toBe(false)
    expect(recordRequests[0]!.params.has('recordDate')).toBe(false)
    expect(wrapper.text()).toContain('同任务跨日期批量确认')

    recordRequests = []
    await router.push('/records?goalId=goal-g')
    await settle()
    expect(recordRequests).toHaveLength(1)
    expect(recordRequests[0]!.params.get('goalId')).toBe('goal-g')
    expect(recordRequests[0]!.params.has('taskId')).toBe(false)
    expect(recordRequests[0]!.params.has('status')).toBe(false)
    expect(wrapper.text()).not.toContain('同任务跨日期批量确认')
  })

  it('退出批量同步清理 URL、选择及全部筛选', async () => {
    mockDefaultGet()
    const { wrapper, router } = await mountView('/records?taskId=task-a&batch=1')
    await wrapper.get('.notice-bar .btn-ghost').trigger('click')
    await settle()
    expect(router.currentRoute.value.query).toEqual({})
    expect(wrapper.text()).not.toContain('同任务跨日期批量确认')
    expect(wrapper.findAll('input[type="checkbox"]:checked')).toHaveLength(0)
    const last = recordRequests.at(-1)!
    expect(last.params.has('taskId')).toBe(false)
    expect(last.params.has('status')).toBe(false)
  })

  it('无关路由变化保留用户关键词，只清除消失的 route 注入字段', async () => {
    mockDefaultGet()
    const { wrapper, router } = await mountView('/records?goalId=goal-a')
    await wrapper.get('#record-keyword').setValue('用户关键词')
    recordRequests = []
    await router.push('/records?unrelated=1')
    await settle()
    expect(wrapper.get<HTMLInputElement>('#record-keyword').element.value).toBe('用户关键词')
    expect(recordRequests[0]!.params.get('keyword')).toBe('用户关键词')
    expect(recordRequests[0]!.params.has('goalId')).toBe(false)
  })

  it('选择限制同一 Task，筛选变化立即清空不兼容选择', async () => {
    mockDefaultGet([
      makeRecord({ id: 'r1', taskId: 'task-a', taskTitle: 'A1' }),
      makeRecord({ id: 'r2', taskId: 'task-a', taskTitle: 'A2' }),
      makeRecord({ id: 'r3', taskId: 'task-b', taskTitle: 'B1' }),
    ], pagination({ total: 3 }))
    const { wrapper } = await mountView()
    const checkboxes = wrapper.findAll('input[type="checkbox"]')
    expect(checkboxes).toHaveLength(3)
    await checkboxes[0]!.setValue(true)
    expect(wrapper.text()).toContain('已选 1 条')
    expect(checkboxes[2]!.attributes('disabled')).toBeDefined()
    await wrapper.get('#record-status-filter').setValue('CONFIRMED')
    expect(wrapper.text()).not.toContain('已选 1 条')
    expect(wrapper.findAll('input[type="checkbox"]:checked')).toHaveLength(0)
    await settle()
  })

  it('快速筛选取消旧请求，晚到旧响应不能覆盖新记录', async () => {
    mockDefaultGet()
    const { wrapper } = await mountView()
    recordRequests = []
    const first = deferred<ApiResult<ExecutionRecordItem[]>>()
    const second = deferred<ApiResult<ExecutionRecordItem[]>>()
    let call = 0
    getMock.mockImplementation((path: string, options?: { signal?: AbortSignal }) => {
      if (path.startsWith('/execution-records?')) {
        recordRequests.push({ params: new URLSearchParams(path.split('?')[1]), signal: options?.signal })
        call += 1
        return call === 1 ? first.promise : second.promise
      }
      return Promise.resolve(ok([], pagination({ total: 0 })))
    })
    await wrapper.get('#record-status-filter').setValue('PENDING')
    await settle()
    await wrapper.get('#record-status-filter').setValue('CONFIRMED')
    await settle()
    expect(recordRequests).toHaveLength(2)
    expect(recordRequests[0]!.signal?.aborted).toBe(true)
    second.resolve(ok([makeRecord({ id: 'new', taskTitle: '新筛选结果', status: 'CONFIRMED', result: 60 })], pagination()))
    await settle()
    expect(wrapper.text()).toContain('新筛选结果')
    first.resolve(ok([makeRecord({ id: 'old', taskTitle: '旧响应结果' })], pagination()))
    await settle()
    expect(wrapper.text()).toContain('新筛选结果')
    expect(wrapper.text()).not.toContain('旧响应结果')
  })

  it('末页总数缩小时自动钳制到有效页并重载', async () => {
    mockDefaultGet([makeRecord()], pagination({ total: 60, totalPages: 3 }))
    const { wrapper } = await mountView()
    recordRequests = []
    let shrunk = false
    getMock.mockImplementation((path: string, options?: { signal?: AbortSignal }) => {
      if (!path.startsWith('/execution-records?')) return Promise.resolve(ok([], pagination({ total: 0 })))
      const params = new URLSearchParams(path.split('?')[1])
      recordRequests.push({ params, signal: options?.signal })
      const page = Number(params.get('page'))
      if (page === 1) return Promise.resolve(ok([makeRecord({ id: 'p1' })], pagination({ page: 1, total: 60, totalPages: 3 })))
      if (page === 2) {
        return Promise.resolve(ok([makeRecord({ id: 'p2' })], pagination({ page: 2, total: shrunk ? 40 : 60, totalPages: shrunk ? 2 : 3 })))
      }
      shrunk = true
      return Promise.resolve(ok([], pagination({ page: 3, total: 40, totalPages: 2 })))
    })
    await wrapper.get('.pagination .btn:last-child').trigger('click')
    await settle()
    await wrapper.get('.pagination .btn:last-child').trigger('click')
    await settle()
    await settle()
    expect(recordRequests.map((request) => request.params.get('page'))).toEqual(['2', '3', '2'])
    expect(wrapper.text()).toContain('第 2 / 2 页')
  })

  it('缺少分页元数据时显示可重试错误而不是伪造空态', async () => {
    getMock.mockImplementation((path: string) => {
      if (path.startsWith('/execution-records?')) return Promise.resolve(ok([]))
      return Promise.resolve(ok([], pagination({ total: 0 })))
    })
    const { wrapper } = await mountView()
    expect(wrapper.text()).toContain('缺少有效的分页信息')
    expect(wrapper.find('.error-block').exists()).toBe(true)
    expect(wrapper.text()).not.toContain('暂无执行记录')
  })

  it('卸载时取消在途请求', async () => {
    const pending = deferred<ApiResult<ExecutionRecordItem[]>>()
    getMock.mockImplementation((path: string, options?: { signal?: AbortSignal }) => {
      if (path.startsWith('/execution-records?')) {
        recordRequests.push({ params: new URLSearchParams(path.split('?')[1]), signal: options?.signal })
        return pending.promise
      }
      return Promise.resolve(ok([], pagination({ total: 0 })))
    })
    const { wrapper } = await mountView()
    expect(recordRequests[0]!.signal?.aborted).toBe(false)
    wrapper.unmount()
    expect(recordRequests[0]!.signal?.aborted).toBe(true)
  })

  it('旧确认会话的 close / confirmed 不关闭新记录弹窗，迟到成功仍刷新列表', async () => {
    mockDefaultGet([
      makeRecord({ id: 'r1', taskId: 'task-a', taskTitle: '记录 A' }),
      makeRecord({ id: 'r2', taskId: 'task-b', taskTitle: '记录 B' }),
    ], pagination({ total: 2 }))
    const { wrapper } = await mountView()
    await wrapper.findAll('.record-card')[0]!.find('button.btn-primary').trigger('click')
    const oldModal = wrapper.findAllComponents(ExecutionStub).find((item) => item.props('open'))!
    await wrapper.get('.stub-close').trigger('click')
    await wrapper.findAll('.record-card')[1]!.find('button.btn-primary').trigger('click')
    expect(wrapper.findAllComponents(ExecutionStub).find((item) => item.props('open'))?.props('record')).toMatchObject({ id: 'r2' })

    oldModal.vm.$emit('close')
    await settle()
    expect(wrapper.find('.execution-stub').exists()).toBe(true)
    recordRequests = []
    oldModal.vm.$emit('confirmed', makeRecord({ id: 'r1', taskId: 'task-a', status: 'CONFIRMED', result: 60 }))
    await settle()
    expect(recordRequests).toHaveLength(1)
    expect(wrapper.findAllComponents(ExecutionStub).find((item) => item.props('open'))?.props('record')).toMatchObject({ id: 'r2' })
  })

  it('卸载后迟到的 confirmed / conflict 不再发起列表请求', async () => {
    mockDefaultGet()
    const { wrapper } = await mountView()
    await wrapper.get('.record-actions .btn-primary').trigger('click')
    const modal = wrapper.findComponent(ExecutionStub)
    recordRequests = []
    wrapper.unmount()
    modal.vm.$emit('confirmed', makeRecord({ status: 'CONFIRMED', result: 60 }))
    modal.vm.$emit('conflict')
    await settle()
    expect(recordRequests).toHaveLength(0)
  })
})

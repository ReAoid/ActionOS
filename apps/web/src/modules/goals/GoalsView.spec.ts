/* eslint-disable vue/one-component-per-file -- 组件桩仅用于本单测 */
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { defineComponent } from 'vue'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createMemoryHistory, createRouter } from 'vue-router'
import { api, type ApiResult } from '../../shared/api/client'
import type { GoalListItem, Pagination } from '../../shared/api/types'
import GoalsView from './GoalsView.vue'

vi.mock('../../shared/api/client', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../shared/api/client')>()
  return { ...actual, api: { ...actual.api, get: vi.fn(), post: vi.fn(), delete: vi.fn() } }
})

const getMock = vi.mocked(api.get)
const postMock = vi.mocked(api.post)
const deleteMock = vi.mocked(api.delete)
let mounted: VueWrapper[] = []
let goalRequests: URLSearchParams[] = []

const GoalCardStub = defineComponent({
  name: 'GoalCard',
  props: {
    goal: { type: Object, required: true },
    restoringId: { type: String, default: '' },
  },
  emits: ['remove', 'restore'],
  template: `<article class="goal-card" :data-goal-id="goal.id">
    <h3>{{ goal.title }}</h3>
    <button v-if="!goal.deletedAt" type="button" class="stub-remove" @click="$emit('remove')">移入已删除</button>
    <button v-else type="button" class="stub-restore" :disabled="restoringId === goal.id" @click="$emit('restore', goal)">
      {{ restoringId === goal.id ? '正在恢复…' : '恢复目标' }}
    </button>
  </article>`,
})

const ConfirmDialogStub = defineComponent({
  name: 'ConfirmDialog',
  props: {
    open: { type: Boolean, required: true },
    title: { type: String, default: '' },
    message: { type: String, default: '' },
    confirmLabel: { type: String, default: '' },
    tone: { type: String, default: '' },
    loading: { type: Boolean, default: false },
  },
  emits: ['cancel', 'confirm'],
  template: `<div v-if="open" class="confirm-stub">
    <button type="button" class="stub-confirm" :disabled="loading" @click="$emit('confirm')">确认</button>
  </div>`,
})

function makeGoal(id: string, overrides: Partial<GoalListItem> = {}): GoalListItem {
  return {
    id,
    title: `目标 ${id}`,
    description: '',
    expectedResult: '',
    completionCriteria: ['完成'],
    startDate: null,
    dueDate: null,
    priority: 'MEDIUM',
    status: 'ACTIVE',
    createdAt: '2026-12-01T00:00:00.000Z',
    updatedAt: '2026-12-01T00:00:00.000Z',
    deletedAt: null,
    hasPhases: false,
    phaseCount: 0,
    acceptedPhaseCount: 0,
    currentPhase: null,
    taskCount: 0,
    completedTaskCount: 0,
    ...overrides,
  }
}

function makeGoals(start: number, count: number, overrides: Partial<GoalListItem> = {}): GoalListItem[] {
  return Array.from({ length: count }, (_, index) => makeGoal(`goal-${String(start + index).padStart(3, '0')}`, overrides))
}

function pagination(overrides: Partial<Pagination> = {}): Pagination {
  return { page: 1, pageSize: 100, total: 0, totalPages: 1, ...overrides }
}

function ok<T>(data: T, page?: Pagination): ApiResult<T> {
  return {
    data,
    meta: { requestId: 'test', ...(page ? { pagination: page } : {}) },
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

function requestParams(path: string) {
  return new URLSearchParams(path.slice(path.indexOf('?') + 1))
}

type GetImplementation = (path: string) => Promise<ApiResult<GoalListItem[]>>
function mockGet(implementation: GetImplementation) {
  getMock.mockImplementation(implementation as any)
}

async function settle() {
  await flushPromises()
  await new Promise((resolve) => setTimeout(resolve, 0))
  await flushPromises()
  await new Promise((resolve) => setTimeout(resolve, 0))
  await flushPromises()
}

async function mountView() {
  const pinia = createPinia()
  setActivePinia(pinia)
  const Stub = { template: '<div />' }
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/goals', name: 'goals', component: GoalsView },
      { path: '/goals/:goalId', name: 'goal-detail', component: Stub },
    ],
  })
  await router.push('/goals')
  await router.isReady()
  const wrapper = mount(GoalsView, {
    global: {
      plugins: [router, pinia],
      stubs: { GoalCard: GoalCardStub, GoalCreateDrawer: true, ConfirmDialog: ConfirmDialogStub },
    },
  })
  mounted.push(wrapper)
  await settle()
  return { wrapper, router }
}

function defaultFirstPage() {
  return ok(makeGoals(1, 100), pagination({ page: 1, total: 150, totalPages: 2 }))
}

function defaultSecondPage() {
  // 故意与第一页重叠 goal-096 ~ goal-100，验证按 id 去重。
  return ok(makeGoals(96, 55), pagination({ page: 2, total: 150, totalPages: 2 }))
}

beforeEach(() => {
  vi.useRealTimers()
  getMock.mockReset()
  postMock.mockReset()
  deleteMock.mockReset()
  mounted = []
  goalRequests = []
})

afterEach(() => {
  for (const wrapper of mounted) {
    try { wrapper.unmount() } catch { /* already unmounted */ }
  }
  mounted = []
  vi.useRealTimers()
})

describe('GoalsView 列表分页（B-07）', () => {
  it('首屏请求 page1，使用 pagination.total 展示总数与剩余数量', async () => {
    mockGet((path) => {
      goalRequests.push(requestParams(path))
      return Promise.resolve(defaultFirstPage())
    })
    const { wrapper } = await mountView()

    expect(goalRequests).toHaveLength(1)
    expect(Object.fromEntries(goalRequests[0]!)).toMatchObject({ page: '1', pageSize: '100' })
    expect(wrapper.findAll('.goal-card')).toHaveLength(100)
    expect(wrapper.get('.result-count').text()).toBe('共 150 个目标')
    expect(wrapper.text()).toContain('已显示 100 / 共 150 个目标')
    expect(wrapper.find('.loading-block').exists()).toBe(false)
    expect(wrapper.find('.error-block').exists()).toBe(false)

    const button = wrapper.get('[data-testid="goals-load-more"]')
    expect(button.text()).toContain('加载更多')
    expect(button.text()).toContain('剩余 50 个')
    expect(button.attributes('disabled')).toBeUndefined()
    expect(button.attributes('aria-busy')).toBe('false')
  })

  it('加载更多请求 page2：单独 loading 状态，追加按 id 去重，total 继续取 pagination.total', async () => {
    const second = deferred<ApiResult<GoalListItem[]>>()
    mockGet((path) => {
      const params = requestParams(path)
      goalRequests.push(params)
      if (params.get('page') === '2') return second.promise
      return Promise.resolve(defaultFirstPage())
    })
    const { wrapper } = await mountView()

    await wrapper.get('[data-testid="goals-load-more"]').trigger('click')
    await flushPromises()

    expect(goalRequests).toHaveLength(2)
    expect(Object.fromEntries(goalRequests[1]!)).toMatchObject({ page: '2', pageSize: '100' })
    // 后续页加载期间：首屏内容仍在，不出现首屏 loading，按钮禁用并进入加载态。
    expect(wrapper.findAll('.goal-card')).toHaveLength(100)
    expect(wrapper.find('.loading-block').exists()).toBe(false)
    expect(wrapper.find('.error-block').exists()).toBe(false)
    const pending = wrapper.get('[data-testid="goals-load-more"]')
    expect(pending.text()).toContain('正在加载更多')
    expect(pending.attributes('disabled')).toBeDefined()
    expect(pending.attributes('aria-busy')).toBe('true')
    expect(wrapper.text()).toContain('正在加载更多目标，已显示 100 / 共 150 个目标')

    second.resolve(defaultSecondPage())
    await settle()

    const cards = wrapper.findAll('.goal-card')
    expect(cards).toHaveLength(150)
    const ids = cards.map((card) => card.attributes('data-goal-id'))
    expect(new Set(ids).size).toBe(150)
    expect(ids.filter((id) => id === 'goal-100')).toHaveLength(1)
    expect(ids.at(-1)).toBe('goal-150')
    expect(wrapper.get('.result-count').text()).toBe('共 150 个目标')
    expect(wrapper.text()).toContain('已显示 150 / 共 150 个目标')
    expect(wrapper.find('.loading-block').exists()).toBe(false)
    expect(wrapper.find('.error-block').exists()).toBe(false)
    expect(wrapper.find('[data-testid="goals-load-more"]').exists()).toBe(false)
  })

  it('筛选变化重新请求 page1 并整体替换已加载的分页结果', async () => {
    const filtered = [makeGoal('filtered-1'), makeGoal('filtered-2')]
    mockGet((path) => {
      const params = requestParams(path)
      goalRequests.push(params)
      if (params.get('status') === 'ACTIVE') {
        return Promise.resolve(ok(filtered, pagination({ page: 1, total: 2, totalPages: 1 })))
      }
      if (params.get('page') === '2') return Promise.resolve(defaultSecondPage())
      return Promise.resolve(defaultFirstPage())
    })
    const { wrapper } = await mountView()

    await wrapper.get('[data-testid="goals-load-more"]').trigger('click')
    await settle()
    expect(wrapper.findAll('.goal-card')).toHaveLength(150)

    goalRequests = []
    await wrapper.get('#goal-status-filter').setValue('ACTIVE')
    await settle()

    expect(goalRequests).toHaveLength(1)
    expect(Object.fromEntries(goalRequests[0]!)).toMatchObject({ page: '1', pageSize: '100', status: 'ACTIVE' })
    expect(goalRequests[0]!.has('keyword')).toBe(false)
    const cards = wrapper.findAll('.goal-card')
    expect(cards).toHaveLength(2)
    expect(cards.map((card) => card.attributes('data-goal-id'))).toEqual(['filtered-1', 'filtered-2'])
    expect(wrapper.text()).not.toContain('目标 goal-001')
    expect(wrapper.get('.result-count').text()).toBe('找到 2 个符合条件的目标')
    expect(wrapper.find('[data-testid="goals-load-more"]').exists()).toBe(false)
  })

  it('关键词防抖变化后同样回到 page1 并替换结果', async () => {
    mockGet((path) => {
      const params = requestParams(path)
      goalRequests.push(params)
      if (params.get('keyword')) {
        return Promise.resolve(ok([
          makeGoal('kw-1', { title: '报告目标一' }),
          makeGoal('kw-2', { title: '报告目标二' }),
          makeGoal('kw-3', { title: '报告目标三' }),
        ], pagination({ page: 1, total: 3, totalPages: 1 })))
      }
      if (params.get('page') === '2') return Promise.resolve(defaultSecondPage())
      return Promise.resolve(defaultFirstPage())
    })
    const { wrapper } = await mountView()
    await wrapper.get('[data-testid="goals-load-more"]').trigger('click')
    await settle()
    expect(wrapper.findAll('.goal-card')).toHaveLength(150)

    goalRequests = []
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    await wrapper.get('#goal-search').setValue('  报告  ')
    await flushPromises()
    expect(goalRequests).toHaveLength(0)

    await vi.advanceTimersByTimeAsync(299)
    await flushPromises()
    expect(goalRequests).toHaveLength(0)

    await vi.advanceTimersByTimeAsync(1)
    await flushPromises()
    expect(goalRequests).toHaveLength(1)
    expect(Object.fromEntries(goalRequests[0]!)).toMatchObject({ page: '1', pageSize: '100', keyword: '报告' })

    const cards = wrapper.findAll('.goal-card')
    expect(cards).toHaveLength(3)
    expect(cards.map((card) => card.get('h3').text())).toEqual(['报告目标一', '报告目标二', '报告目标三'])
    expect(wrapper.text()).not.toContain('目标 goal-001')
    expect(wrapper.get('.result-count').text()).toBe('找到 3 个符合条件的目标')
    expect(wrapper.find('[data-testid="goals-load-more"]').exists()).toBe(false)
  })

  it('latestRequestId：早发晚到的首屏响应不能覆盖新筛选结果', async () => {
    const first = deferred<ApiResult<GoalListItem[]>>()
    const second = deferred<ApiResult<GoalListItem[]>>()
    let call = 0
    mockGet((path) => {
      goalRequests.push(requestParams(path))
      call += 1
      return call === 1 ? first.promise : second.promise
    })
    const { wrapper } = await mountView()
    expect(goalRequests).toHaveLength(1)

    await wrapper.get('#goal-status-filter').setValue('ACTIVE')
    await settle()
    expect(goalRequests).toHaveLength(2)
    expect(goalRequests[1]!.get('status')).toBe('ACTIVE')

    second.resolve(ok([
      makeGoal('new-1', { status: 'ACTIVE' }),
      makeGoal('new-2', { status: 'ACTIVE' }),
    ], pagination({ page: 1, total: 2, totalPages: 1 })))
    await settle()
    expect(wrapper.findAll('.goal-card')).toHaveLength(2)
    expect(wrapper.get('.result-count').text()).toBe('找到 2 个符合条件的目标')

    first.resolve(defaultFirstPage())
    await settle()
    const cards = wrapper.findAll('.goal-card')
    expect(cards).toHaveLength(2)
    expect(cards.map((card) => card.attributes('data-goal-id'))).toEqual(['new-1', 'new-2'])
    expect(wrapper.text()).not.toContain('目标 goal-001')
    expect(wrapper.get('.result-count').text()).toBe('找到 2 个符合条件的目标')
    expect(wrapper.find('[data-testid="goals-load-more"]').exists()).toBe(false)
  })

  it('latestRequestId：筛选重置后，迟到的第 2 页响应不会追加到新列表', async () => {
    const secondPage = deferred<ApiResult<GoalListItem[]>>()
    const filtered = deferred<ApiResult<GoalListItem[]>>()
    mockGet((path) => {
      const params = requestParams(path)
      goalRequests.push(params)
      if (params.get('status') === 'ACTIVE') return filtered.promise
      if (params.get('page') === '2') return secondPage.promise
      return Promise.resolve(defaultFirstPage())
    })
    const { wrapper } = await mountView()

    await wrapper.get('[data-testid="goals-load-more"]').trigger('click')
    await flushPromises()
    expect(goalRequests).toHaveLength(2)

    await wrapper.get('#goal-status-filter').setValue('ACTIVE')
    await settle()
    expect(goalRequests).toHaveLength(3)
    expect(Object.fromEntries(goalRequests[2]!)).toMatchObject({ page: '1', status: 'ACTIVE' })

    filtered.resolve(ok([
      makeGoal('filtered-1', { status: 'ACTIVE' }),
      makeGoal('filtered-2', { status: 'ACTIVE' }),
    ], pagination({ page: 1, total: 2, totalPages: 1 })))
    await settle()
    expect(wrapper.findAll('.goal-card')).toHaveLength(2)

    // 旧筛选的第 2 页此刻才到达，必须被丢弃。
    secondPage.resolve(defaultSecondPage())
    await settle()
    const cards = wrapper.findAll('.goal-card')
    expect(cards).toHaveLength(2)
    expect(cards.map((card) => card.attributes('data-goal-id'))).toEqual(['filtered-1', 'filtered-2'])
    expect(wrapper.text()).not.toContain('目标 goal-096')
    expect(wrapper.get('.result-count').text()).toBe('找到 2 个符合条件的目标')
    expect(wrapper.find('[data-testid="goals-load-more"]').exists()).toBe(false)
  })

  it('第 2 页失败保留已加载目标，首屏错误/加载状态不受影响，并可重试同一页', async () => {
    let secondAttempts = 0
    mockGet((path) => {
      const params = requestParams(path)
      goalRequests.push(params)
      if (params.get('page') === '2') {
        secondAttempts += 1
        if (secondAttempts === 1) return Promise.reject(new Error('第二页暂时不可用'))
        return Promise.resolve(ok(makeGoals(101, 50), pagination({ page: 2, total: 150, totalPages: 2 })))
      }
      return Promise.resolve(defaultFirstPage())
    })
    const { wrapper } = await mountView()

    await wrapper.get('[data-testid="goals-load-more"]').trigger('click')
    await settle()

    expect(wrapper.findAll('.goal-card')).toHaveLength(100)
    expect(wrapper.find('.loading-block').exists()).toBe(false)
    expect(wrapper.find('.error-block').exists()).toBe(false)
    const alert = wrapper.get('.load-more-error')
    expect(alert.attributes('role')).toBe('alert')
    expect(alert.text()).toContain('第二页暂时不可用')
    expect(wrapper.get('.result-count').text()).toBe('共 150 个目标')
    expect(wrapper.text()).toContain('已显示 100 / 共 150 个目标')

    const retryButton = wrapper.get('[data-testid="goals-load-more"]')
    expect(retryButton.text()).toContain('重试加载更多')
    expect(retryButton.text()).toContain('剩余 50 个')
    expect(retryButton.attributes('disabled')).toBeUndefined()
    expect(retryButton.attributes('aria-busy')).toBe('false')

    await retryButton.trigger('click')
    await settle()

    expect(goalRequests.map((params) => params.get('page'))).toEqual(['1', '2', '2'])
    expect(wrapper.findAll('.goal-card')).toHaveLength(150)
    expect(wrapper.find('.load-more-error').exists()).toBe(false)
    expect(wrapper.find('[data-testid="goals-load-more"]').exists()).toBe(false)
    expect(wrapper.text()).toContain('已显示 150 / 共 150 个目标')
  })

  it('首屏失败仍显示首屏错误块，重试重新请求 page1', async () => {
    let attempts = 0
    mockGet((path) => {
      goalRequests.push(requestParams(path))
      attempts += 1
      if (attempts === 1) return Promise.reject(new Error('首屏加载失败'))
      return Promise.resolve(ok([makeGoal('after-retry')], pagination({ page: 1, total: 1, totalPages: 1 })))
    })
    const { wrapper } = await mountView()

    const errorBlock = wrapper.get('.error-block')
    expect(errorBlock.text()).toContain('首屏加载失败')
    expect(wrapper.find('.goals-load-more-wrap').exists()).toBe(false)
    expect(wrapper.findAll('.goal-card')).toHaveLength(0)

    await errorBlock.get('button').trigger('click')
    await settle()

    expect(goalRequests.map((params) => params.get('page'))).toEqual(['1', '1'])
    expect(wrapper.find('.error-block').exists()).toBe(false)
    expect(wrapper.findAll('.goal-card')).toHaveLength(1)
    expect(wrapper.text()).toContain('目标 after-retry')
  })

  it('软删除后的 load 回到 page1 并替换列表', async () => {
    let afterDelete = false
    mockGet((path) => {
      const params = requestParams(path)
      goalRequests.push(params)
      if (afterDelete) {
        return Promise.resolve(ok([makeGoal('after-delete', { title: '删除后的第一页' })], pagination({ page: 1, total: 1, totalPages: 1 })))
      }
      if (params.get('page') === '2') return Promise.resolve(ok(makeGoals(101, 50), pagination({ page: 2, total: 150, totalPages: 2 })))
      return Promise.resolve(defaultFirstPage())
    })
    deleteMock.mockImplementation((async () => {
      afterDelete = true
      return ok({})
    }) as any)
    const { wrapper } = await mountView()

    await wrapper.get('[data-testid="goals-load-more"]').trigger('click')
    await settle()
    expect(wrapper.findAll('.goal-card')).toHaveLength(150)

    goalRequests = []
    await wrapper.get('.goal-card[data-goal-id="goal-001"] .stub-remove').trigger('click')
    await wrapper.get('.confirm-stub .stub-confirm').trigger('click')
    await settle()

    expect(deleteMock).toHaveBeenCalledWith('/goals/goal-001')
    expect(goalRequests).toHaveLength(1)
    expect(Object.fromEntries(goalRequests[0]!)).toMatchObject({ page: '1', pageSize: '100' })
    expect(goalRequests[0]!.has('includeDeleted')).toBe(false)
    const cards = wrapper.findAll('.goal-card')
    expect(cards).toHaveLength(1)
    expect(cards[0]!.attributes('data-goal-id')).toBe('after-delete')
    expect(wrapper.text()).not.toContain('目标 goal-001')
    expect(wrapper.find('[data-testid="goals-load-more"]').exists()).toBe(false)
  })

  it('恢复目标后的 load 回到 page1，并保留当前筛选条件', async () => {
    let restored = false
    mockGet((path) => {
      const params = requestParams(path)
      goalRequests.push(params)
      if (restored) {
        return Promise.resolve(ok([makeGoal('restored-page1', { title: '恢复后的第一页' })], pagination({ page: 1, total: 1, totalPages: 1 })))
      }
      if (params.get('page') === '2') {
        return Promise.resolve(ok([
          makeGoal('gone', { deletedAt: '2026-12-20T00:00:00.000Z' }),
          ...makeGoals(101, 49),
        ], pagination({ page: 2, total: 150, totalPages: 2 })))
      }
      return Promise.resolve(ok([
        makeGoal('deleted-1', { deletedAt: '2026-12-20T00:00:00.000Z' }),
        ...makeGoals(1, 99),
      ], pagination({ page: 1, total: 150, totalPages: 2 })))
    })
    postMock.mockImplementation((async () => {
      restored = true
      return ok({})
    }) as any)
    const { wrapper } = await mountView()

    await wrapper.get('.deleted-filter input[type="checkbox"]').setValue(true)
    await settle()
    expect(goalRequests.at(-1)!.get('includeDeleted')).toBe('true')
    expect(wrapper.get('.result-count').text()).toBe('找到 150 个符合条件的目标')

    await wrapper.get('[data-testid="goals-load-more"]').trigger('click')
    await settle()
    expect(wrapper.findAll('.goal-card')).toHaveLength(150)
    expect(goalRequests.at(-1)!.get('page')).toBe('2')

    goalRequests = []
    await wrapper.get('.goal-card[data-goal-id="deleted-1"] .stub-restore').trigger('click')
    await settle()

    expect(postMock).toHaveBeenCalledWith('/goals/deleted-1/restore', {})
    expect(goalRequests).toHaveLength(1)
    expect(Object.fromEntries(goalRequests[0]!)).toMatchObject({ page: '1', pageSize: '100', includeDeleted: 'true' })
    const cards = wrapper.findAll('.goal-card')
    expect(cards).toHaveLength(1)
    expect(cards[0]!.attributes('data-goal-id')).toBe('restored-page1')
    expect(wrapper.text()).not.toContain('目标 goal-050')
    expect(wrapper.find('[data-testid="goals-load-more"]').exists()).toBe(false)
  })
})

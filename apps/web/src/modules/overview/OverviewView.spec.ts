import { createPinia, setActivePinia } from 'pinia'
import { flushPromises, mount } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { api, type ApiResult } from '../../shared/api/client'
import type {
  ExecutionRecordItem,
  GoalListItem,
  ScheduleResponse,
} from '../../shared/api/types'
import { useAppStore } from '../../stores/app'
import OverviewView from './OverviewView.vue'

const RouterLinkStub = {
  props: ['to'],
  template: '<a :href="typeof to === \'string\' ? to : undefined"><slot /></a>',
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
    hasPhases: false,
    phaseCount: 0,
    acceptedPhaseCount: 0,
    currentPhase: null,
    taskCount: 0,
    completedTaskCount: 0,
    ...overrides,
  }
}

function makeSchedule(today: string): ScheduleResponse {
  return {
    date: today,
    timeZone: 'Asia/Hong_Kong',
    items: [],
    pendingCount: 0,
    confirmedCount: 0,
    pendingRecordIds: [],
    focusRecordId: null,
    counts: {
      total: 0,
      pending: 0,
      confirmed: 0,
      blockedZero: 0,
      notExecuted: 0,
      achieved: 0,
    },
  }
}

function apiResult<T>(data: T, pagination?: { total: number; page?: number; pageSize?: number }): ApiResult<T> {
  return {
    data,
    meta: {
      requestId: 'test',
      ...(pagination
        ? {
            pagination: {
              page: pagination.page ?? 1,
              pageSize: pagination.pageSize ?? 200,
              total: pagination.total,
              totalPages: Math.max(1, Math.ceil(pagination.total / (pagination.pageSize ?? 200))),
            },
          }
        : {}),
    },
    status: 200,
    headers: new Headers(),
  }
}

function mockGet(handler: (path: string) => Promise<ApiResult<unknown>> | ApiResult<unknown>) {
  const calls: string[] = []
  vi.spyOn(api, 'get').mockImplementation((async <T,>(path: string) => {
    calls.push(path)
    return (await handler(path)) as ApiResult<T>
  }) as typeof api.get)
  return calls
}

function mountView() {
  return mount(OverviewView, {
    global: { stubs: { RouterLink: RouterLinkStub } },
  })
}

let today = ''

beforeEach(() => {
  setActivePinia(createPinia())
  const app = useAppStore()
  app.settings = {
    timeZone: 'Asia/Hong_Kong',
    businessTimezone: 'Asia/Hong_Kong',
    updatedAt: '2026-12-22T00:00:00.000Z',
    schemaVersion: 1,
    appVersion: '0.1.0',
    dataDirectory: 'D:\\ActionOS',
    dataDirectorySource: 'default',
  }
  today = app.today
})

afterEach(() => {
  vi.restoreAllMocks()
})

describe('OverviewView 摘要卡与局部重试', () => {
  it('待处理事项合并全部 PENDING 记录 total 与待验收目标 total；失败时只重试记录来源', async () => {
    const activeGoal = makeGoal({ id: 'g-active' })
    const acceptanceGoal = makeGoal({ id: 'g-acceptance', status: 'PENDING_ACCEPTANCE' })
    let recordsShouldFail = true
    const calls = mockGet((path) => {
      if (path.startsWith('/goals?')) {
        const status = new URL(path, 'http://localhost').searchParams.get('status')
        if (status === 'ACTIVE') return apiResult([activeGoal], { total: 1 })
        if (status === 'PENDING_ACCEPTANCE') return apiResult([acceptanceGoal], { total: 2 })
        return apiResult([], { total: 0 })
      }
      if (path.startsWith('/execution-records?')) {
        if (recordsShouldFail) return Promise.reject(new Error('记录来源失败'))
        return apiResult([] as ExecutionRecordItem[], { total: 5, pageSize: 5 })
      }
      if (path.startsWith('/schedule?')) return apiResult(makeSchedule(today))
      throw new Error(`unexpected request: ${path}`)
    })

    const wrapper = mountView()
    await flushPromises()

    expect(wrapper.findAll('[data-summary-card]')).toHaveLength(4)
    expect(calls).toHaveLength(5)
    expect(calls.some((path) => path.includes('/overview'))).toBe(false)
    expect(calls.some((path) => path.includes('recordDate='))).toBe(false)

    const pendingCard = wrapper.get('[data-summary-card="pending-items"]')
    expect(pendingCard.text()).toContain('待处理事项')
    expect(pendingCard.text()).toContain('全部 PENDING')
    expect(pendingCard.get('[data-summary-value="pending-items"]').text()).toBe('—')
    expect(pendingCard.text()).toContain('待验收目标 2')
    expect(pendingCard.find('a').exists()).toBe(false)

    calls.length = 0
    recordsShouldFail = false
    await pendingCard.get('.summary-retry').trigger('click')
    await flushPromises()

    // 目标与 schedule 都成功，只重新请求失败的 PENDING 记录来源。
    expect(calls).toEqual([
      '/execution-records?status=PENDING&page=1&pageSize=5&sortBy=recordDate&sortOrder=desc',
    ])
    expect(pendingCard.get('[data-summary-value="pending-items"]').text()).toBe('7')
    expect(pendingCard.text()).toContain('待确认记录 5')
    expect(pendingCard.text()).toContain('待验收目标 2')
    expect(pendingCard.find('.summary-retry').exists()).toBe(false)
    wrapper.unmount()
  })

  it('待验收目标来源失败时只重试该目标分组，不重发记录或 schedule 请求', async () => {
    const activeGoal = makeGoal({ id: 'g-active' })
    const acceptanceGoal = makeGoal({ id: 'g-acceptance', status: 'PENDING_ACCEPTANCE' })
    let acceptanceShouldFail = true
    const calls = mockGet((path) => {
      if (path.startsWith('/goals?')) {
        const status = new URL(path, 'http://localhost').searchParams.get('status')
        if (status === 'ACTIVE') return apiResult([activeGoal], { total: 1 })
        if (status === 'PENDING_ACCEPTANCE') {
          if (acceptanceShouldFail) return Promise.reject(new Error('待验收目标来源失败'))
          return apiResult([acceptanceGoal], { total: 2 })
        }
        return apiResult([], { total: 0 })
      }
      if (path.startsWith('/execution-records?')) return apiResult([], { total: 4, pageSize: 5 })
      if (path.startsWith('/schedule?')) return apiResult(makeSchedule(today))
      throw new Error(`unexpected request: ${path}`)
    })

    const wrapper = mountView()
    await flushPromises()

    const pendingCard = wrapper.get('[data-summary-card="pending-items"]')
    expect(pendingCard.get('[data-summary-value="pending-items"]').text()).toBe('—')
    expect(pendingCard.text()).toContain('待确认记录 4')
    expect(pendingCard.text()).toContain('待验收目标 —')

    calls.length = 0
    acceptanceShouldFail = false
    await pendingCard.get('.summary-retry').trigger('click')
    await flushPromises()

    expect(calls).toEqual(['/goals?status=PENDING_ACCEPTANCE&page=1&pageSize=200'])
    expect(pendingCard.get('[data-summary-value="pending-items"]').text()).toBe('6')
    expect(pendingCard.text()).toContain('待验收目标 2')
    wrapper.unmount()
  })

  it('进行中阶段重试只请求失败的目标分组，今日阻塞重试只请求 schedule', async () => {
    const activeGoal = makeGoal({ id: 'g-active' })
    let holdShouldFail = true
    let scheduleShouldFail = true
    const calls = mockGet((path) => {
      if (path.startsWith('/goals?')) {
        const status = new URL(path, 'http://localhost').searchParams.get('status')
        if (status === 'ACTIVE') return apiResult([activeGoal], { total: 1 })
        if (status === 'PENDING_ACCEPTANCE') return apiResult([], { total: 0 })
        if (holdShouldFail) return Promise.reject(new Error('暂停目标失败'))
        return apiResult([], { total: 0 })
      }
      if (path.startsWith('/execution-records?')) return apiResult([], { total: 0, pageSize: 5 })
      if (path.startsWith('/schedule?')) {
        if (scheduleShouldFail) return Promise.reject(new Error('日程失败'))
        return apiResult(makeSchedule(today))
      }
      throw new Error(`unexpected request: ${path}`)
    })

    const wrapper = mountView()
    await flushPromises()

    const phaseCard = wrapper.get('[data-summary-card="in-progress-phases"]')
    const blockedCard = wrapper.get('[data-summary-card="today-blocked"]')
    expect(phaseCard.get('[data-summary-value="in-progress-phases"]').text()).toBe('—')
    expect(blockedCard.get('[data-summary-value="today-blocked"]').text()).toBe('—')

    calls.length = 0
    holdShouldFail = false
    await phaseCard.get('.summary-retry').trigger('click')
    await flushPromises()
    expect(calls).toEqual(['/goals?status=ON_HOLD&page=1&pageSize=200'])

    calls.length = 0
    scheduleShouldFail = false
    await blockedCard.get('.summary-retry').trigger('click')
    await flushPromises()
    expect(calls).toEqual([`/schedule?date=${today}`])
    expect(blockedCard.get('[data-summary-value="today-blocked"]').text()).toBe('0')
    wrapper.unmount()
  })
})

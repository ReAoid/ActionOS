import { createPinia, setActivePinia } from 'pinia'
import { flushPromises } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { api, type ApiResult } from '../../shared/api/client'
import type {
  ExecutionRecordItem,
  GoalListItem,
  GoalOverview,
  ScheduleResponse,
} from '../../shared/api/types'
import { useAppStore } from '../../stores/app'
import { useOverviewData } from './useOverviewData'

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
    currentPhase: { id: 'phase-1', name: '阶段一', sequence: 1, status: 'ACTIVE' },
    taskCount: 1,
    completedTaskCount: 0,
    ...overrides,
  }
}

function makeRecord(overrides: Partial<ExecutionRecordItem> = {}): ExecutionRecordItem {
  return {
    id: 'record-1',
    taskId: 'task-1',
    planVersionId: 'version-1',
    plannedDate: '2026-12-22',
    actualDate: null,
    recordDate: '2026-12-22',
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
      completionCriteria: [],
      execution30: '30',
      execution60: '60',
      execution100: '100',
    },
    source: 'PLANNED',
    createdAt: '2026-12-22T00:00:00.000Z',
    updatedAt: '2026-12-22T00:00:00.000Z',
    deletedAt: null,
    taskTitle: '任务一',
    taskStatus: 'TODO',
    taskPriority: 'MEDIUM',
    taskExecution30: '30',
    taskExecution60: '60',
    taskExecution100: '100',
    taskCompletionCriteria: [],
    taskPlannedDate: '2026-12-22',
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

function makeSchedule(items: ExecutionRecordItem[]): ScheduleResponse {
  const pending = items.filter((item) => item.status === 'PENDING').length
  return {
    date: '2026-12-22',
    timeZone: 'Asia/Hong_Kong',
    items,
    pendingCount: pending,
    confirmedCount: items.length - pending,
    pendingRecordIds: items.filter((item) => item.status === 'PENDING').map((item) => item.id),
    focusRecordId: null,
    counts: {
      total: items.length,
      pending,
      confirmed: items.length - pending,
      blockedZero: items.filter((item) => item.result === 0).length,
      notExecuted: items.filter((item) => item.result === 'NOT_EXECUTED').length,
      achieved: items.filter((item) => typeof item.result === 'number' && item.result > 0).length,
    },
  }
}

function makeOverview(goalId: string): GoalOverview {
  const goal = makeGoal({ id: goalId })
  return {
    goal,
    headVersion: null,
    workspace: { baseVersionId: 'v1', revision: 1, updatedAt: '2026-12-22T00:00:00.000Z', hasUncommittedChanges: false },
    hasPhases: true,
    currentPhase: goal.currentPhase,
    progress: { acceptedPhases: 0, totalPhases: 1 },
    phases: [
      {
        id: `${goalId}-phase-1`,
        goalId,
        name: '阶段一',
        description: '',
        expectedResult: '',
        acceptanceCriteria: [],
        requiredEvidence: [],
        sequence: 1,
        startDate: null,
        dueDate: null,
        status: 'ACTIVE',
        statusBeforeHold: null,
        createdAt: '2026-12-22T00:00:00.000Z',
        updatedAt: '2026-12-22T00:00:00.000Z',
        removedFromPlanAt: null,
        deletedAt: null,
        progress: { completedTasks: 0, totalTasks: 1 },
        latestAcceptance: null,
      },
    ],
    tasks: [],
    recentRecords: [],
    recentFeedbacks: [],
    goalAcceptances: [],
    prerequisites: { met: false, reasons: [] },
    schemaVersion: 1,
    generatedAt: '2026-12-22T00:00:00.000Z',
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

function deferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (reason?: unknown) => void
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

function mockGet(handler: (path: string) => Promise<ApiResult<unknown>> | ApiResult<unknown>) {
  const calls: string[] = []
  const spy = vi.spyOn(api, 'get').mockImplementation((async <T,>(path: string) => {
    calls.push(path)
    return (await handler(path)) as ApiResult<T>
  }) as typeof api.get)
  return { calls, spy }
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

describe('useOverviewData 首屏加载', () => {
  it('首屏只请求三组目标、今日待确认记录和今日 schedule，且不使用单目标 overview', async () => {
    const activeGoal = makeGoal({ id: 'g-active', status: 'ACTIVE' })
    const pendingGoal = makeGoal({
      id: 'g-pending',
      status: 'PENDING_ACCEPTANCE',
      currentPhase: { id: 'p-pending', name: '待验收阶段', sequence: 1, status: 'PENDING_ACCEPTANCE' },
    })
    const holdGoal = makeGoal({
      id: 'g-hold',
      status: 'ON_HOLD',
      currentPhase: { id: 'p-hold', name: '暂停阶段', sequence: 1, status: 'ACTIVE' },
    })
    const pendingRecords = Array.from({ length: 6 }, (_, index) =>
      makeRecord({ id: `pending-${index}`, taskId: `task-${index}`, taskTitle: `任务 ${index}` }),
    )
    const blocked = makeRecord({
      id: 'blocked',
      taskId: 'task-blocked',
      status: 'CONFIRMED',
      result: 0,
      blocker: '等待外部资料',
      recordDate: today,
    })
    const schedule = makeSchedule([...pendingRecords, blocked])

    const { calls } = mockGet((path) => {
      if (path.startsWith('/goals?')) {
        const params = new URL(path, 'http://localhost').searchParams
        const status = params.get('status')
        if (status === 'ACTIVE') return apiResult([activeGoal], { total: 12, pageSize: 200 })
        if (status === 'PENDING_ACCEPTANCE') return apiResult([pendingGoal], { total: 1, pageSize: 200 })
        if (status === 'ON_HOLD') return apiResult([holdGoal], { total: 1, pageSize: 200 })
      }
      if (path.startsWith('/execution-records?')) {
        return apiResult(pendingRecords, { total: 8, pageSize: 5 })
      }
      if (path.startsWith('/schedule?')) return apiResult(schedule)
      throw new Error(`unexpected request: ${path}`)
    })

    const overview = useOverviewData()
    await overview.loadInitial()

    expect(calls).toEqual([
      '/goals?status=ACTIVE&page=1&pageSize=200',
      '/goals?status=PENDING_ACCEPTANCE&page=1&pageSize=200',
      '/goals?status=ON_HOLD&page=1&pageSize=200',
      '/execution-records?status=PENDING&page=1&pageSize=5&sortBy=recordDate&sortOrder=desc',
      `/schedule?date=${today}`,
    ])
    expect(calls.some((path) => path.includes('/overview'))).toBe(false)

    expect(overview.summary.value.activeGoalCount).toBe(12)
    expect(overview.summary.value.inProgressPhaseCount).toBe(2)
    expect(overview.summary.value.pendingAcceptancePhaseCount).toBe(1)
    expect(overview.summary.value.pendingRecordCount).toBe(8)
    expect(overview.summary.value.pendingAcceptanceGoalCount).toBe(1)
    expect(overview.summary.value.pendingItemCount).toBe(9)
    expect(overview.summary.value.todayBlockedCount).toBe(1)
    expect(overview.summary.value.loadedGoalCount).toBe(3)
    expect(overview.summary.value.goalTotalCount).toBe(14)
    expect(overview.summary.value.goalScopePartial).toBe(true)
    expect(overview.pendingRecords.value).toHaveLength(5)
    expect(overview.pendingAcceptancePhases.value.map((entry) => entry.phase.id)).toEqual(['p-pending'])
    expect(overview.todayBlockedRecords.value.map((record) => record.id)).toEqual(['blocked'])
  })

  it('请求失败时返回 null 而不是 0，保留其他成功区域；重试只请求失败接口', async () => {
    const activeGoal = makeGoal({ id: 'g-active' })
    const blocked = makeRecord({
      id: 'blocked',
      status: 'CONFIRMED',
      result: 0,
      blocker: '受阻',
      recordDate: today,
    })
    let pendingShouldFail = true
    const { calls } = mockGet((path) => {
      if (path.startsWith('/goals?')) {
        const status = new URL(path, 'http://localhost').searchParams.get('status')
        if (status === 'ACTIVE') return apiResult([activeGoal], { total: 1, pageSize: 200 })
        return apiResult([], { total: 0, pageSize: 200 })
      }
      if (path.startsWith('/execution-records?')) {
        if (pendingShouldFail) return Promise.reject(new Error('记录服务失败'))
        return apiResult([makeRecord({ id: 'pending-ok' })], { total: 3, pageSize: 5 })
      }
      if (path.startsWith('/schedule?')) return apiResult(makeSchedule([blocked]))
      throw new Error(`unexpected request: ${path}`)
    })

    const overview = useOverviewData()
    await overview.loadInitial()

    expect(overview.pendingRecordsError.value).toContain('记录服务失败')
    expect(overview.summary.value.pendingRecordCount).toBeNull()
    expect(overview.summary.value.pendingRecordCount).not.toBe(0)
    expect(overview.summary.value.pendingItemCount).toBeNull()
    expect(overview.summary.value.pendingItemCount).not.toBe(0)
    expect(overview.summary.value.activeGoalCount).toBe(1)
    expect(overview.summary.value.todayBlockedCount).toBe(1)
    expect(overview.schedule.value?.items).toHaveLength(1)
    expect(overview.recommendationAvailability.value.status).toBe('ready')

    calls.length = 0
    pendingShouldFail = false
    await overview.loadPendingRecords()

    expect(calls).toEqual([
      '/execution-records?status=PENDING&page=1&pageSize=5&sortBy=recordDate&sortOrder=desc',
    ])
    expect(overview.pendingRecordsError.value).toBe('')
    expect(overview.summary.value.pendingRecordCount).toBe(3)
    expect(overview.summary.value.pendingItemCount).toBe(3)
    expect(overview.summary.value.activeGoalCount).toBe(1)
    expect(overview.schedule.value?.items).toHaveLength(1)
  })

  it('目标或今日安排失败时推荐不可用，不伪造推荐', async () => {
    mockGet((path) => {
      if (path.startsWith('/goals?')) return Promise.reject(new Error('目标失败'))
      if (path.startsWith('/execution-records?')) return apiResult([], { total: 0, pageSize: 5 })
      if (path.startsWith('/schedule?')) return apiResult(makeSchedule([]))
      throw new Error(`unexpected request: ${path}`)
    })

    const overview = useOverviewData()
    await overview.loadInitial()

    expect(overview.summary.value.activeGoalCount).toBeNull()
    expect(overview.summary.value.inProgressPhaseCount).toBeNull()
    expect(overview.recommendationAvailability.value.status).toBe('unavailable')
    expect(overview.recommendationAvailability.value.message).toContain('目标数据加载失败')
    expect(overview.recommendation.value).toBeNull()
  })
})

describe('useOverviewData 目标阶段按需加载', () => {
  it('首屏不加载阶段详情；同一目标并发去重、成功缓存、并发上限为 4', async () => {
    const deferredById = new Map<string, ReturnType<typeof deferred<ApiResult<GoalOverview>>>>()
    const { calls } = mockGet((path) => {
      const match = /^\/goals\/([^/]+)\/overview$/.exec(path)
      if (match) {
        const id = decodeURIComponent(match[1]!)
        const pending = deferred<ApiResult<GoalOverview>>()
        deferredById.set(id, pending)
        return pending.promise
      }
      throw new Error(`unexpected request: ${path}`)
    })

    const overview = useOverviewData()
    const ids = ['g1', 'g2', 'g3', 'g4', 'g5', 'g6']
    const promises = ids.map((id) => overview.loadGoalPhases(id))

    expect(calls).toHaveLength(4)
    expect(calls).toEqual([
      '/goals/g1/overview',
      '/goals/g2/overview',
      '/goals/g3/overview',
      '/goals/g4/overview',
    ])

    // 同一目标在请求中再次展开时复用同一个 Promise，不产生重复请求。
    expect(overview.loadGoalPhases('g1')).toBe(promises[0])
    expect(calls).toHaveLength(4)

    deferredById.get('g1')!.resolve(apiResult(makeOverview('g1')))
    await flushPromises()
    expect(calls).toHaveLength(5)
    expect(calls[4]).toBe('/goals/g5/overview')

    for (const id of ['g2', 'g3', 'g4', 'g5']) {
      deferredById.get(id)!.resolve(apiResult(makeOverview(id)))
    }
    await flushPromises()
    expect(calls).toContain('/goals/g6/overview')
    deferredById.get('g6')!.resolve(apiResult(makeOverview('g6')))
    await Promise.all(promises)
    await flushPromises()

    expect(overview.phaseStates.g1?.data?.goal.id).toBe('g1')
    expect(overview.phaseStates.g6?.data?.goal.id).toBe('g6')

    calls.length = 0
    await overview.loadGoalPhases('g1')
    expect(calls).toHaveLength(0)
    expect(overview.phaseStates.g1?.data?.goal.id).toBe('g1')
  })

  it('单个目标阶段加载失败不影响其他目标；重试只请求失败目标', async () => {
    let badShouldFail = true
    const { calls } = mockGet((path) => {
      if (path === '/goals/bad/overview') {
        if (badShouldFail) return Promise.reject(new Error('该目标阶段失败'))
        return apiResult(makeOverview('bad'))
      }
      if (path === '/goals/good/overview') return apiResult(makeOverview('good'))
      throw new Error(`unexpected request: ${path}`)
    })

    const overview = useOverviewData()
    const [bad, good] = await Promise.all([
      overview.loadGoalPhases('bad'),
      overview.loadGoalPhases('good'),
    ])

    expect(bad).toBeNull()
    expect(good?.goal.id).toBe('good')
    expect(overview.phaseStates.bad?.error).toContain('该目标阶段失败')
    expect(overview.phaseStates.bad?.data).toBeNull()
    expect(overview.phaseStates.good?.data?.goal.id).toBe('good')
    expect(overview.phaseStates.good?.error).toBe('')

    calls.length = 0
    badShouldFail = false
    await overview.retryGoalPhases('bad')

    expect(calls).toEqual(['/goals/bad/overview'])
    expect(overview.phaseStates.bad?.data?.goal.id).toBe('bad')
    expect(overview.phaseStates.bad?.error).toBe('')
    expect(overview.phaseStates.good?.data?.goal.id).toBe('good')
  })

  it('刷新时清空阶段缓存，已展开目标可重新按需加载', async () => {
    const { calls } = mockGet((path) => {
      if (path === '/goals/g1/overview') return apiResult(makeOverview('g1'))
      if (path.startsWith('/goals?')) return apiResult([], { total: 0, pageSize: 200 })
      if (path.startsWith('/execution-records?')) return apiResult([], { total: 0, pageSize: 5 })
      if (path.startsWith('/schedule?')) return apiResult(makeSchedule([]))
      throw new Error(`unexpected request: ${path}`)
    })

    const overview = useOverviewData()
    await overview.loadInitial()
    await overview.loadGoalPhases('g1')
    expect(calls.filter((path) => path === '/goals/g1/overview')).toHaveLength(1)

    calls.length = 0
    await overview.refreshAll()
    expect(calls).toHaveLength(5)
    expect(overview.phaseStates.g1).toBeUndefined()

    await overview.loadGoalPhases('g1')
    expect(calls.filter((path) => path === '/goals/g1/overview')).toHaveLength(1)
  })
})

describe('useOverviewData 目标分页加载更多', () => {
  function goalPage(ids: string[]): GoalListItem[] {
    return ids.map((id) => makeGoal({ id, title: `目标 ${id}` }))
  }

  function mockGoalPages(options: {
    page1: GoalListItem[]
    page2: () => Promise<ApiResult<GoalListItem[]>> | ApiResult<GoalListItem[]>
    total: number
  }) {
    return mockGet((path) => {
      if (path.startsWith('/goals?')) {
        const params = new URL(path, 'http://localhost').searchParams
        if (params.get('status') === 'ACTIVE') {
          const page = Number(params.get('page'))
          if (page === 1) return apiResult(options.page1, { total: options.total, page: 1 })
          return options.page2()
        }
        return apiResult([], { total: 0, page: 1 })
      }
      if (path.startsWith('/execution-records?')) return apiResult([], { total: 0, pageSize: 5 })
      if (path.startsWith('/schedule?')) return apiResult(makeSchedule([]))
      throw new Error(`unexpected request: ${path}`)
    })
  }

  it('逐页 append 并按 id 去重，页码与 total 正确，且不请求单目标 overview', async () => {
    const page1 = goalPage(Array.from({ length: 200 }, (_, index) => `g-${index}`))
    const page2 = [
      makeGoal({ id: 'g-0' }),
      makeGoal({ id: 'g-1' }),
      ...goalPage(Array.from({ length: 148 }, (_, index) => `g-${200 + index}`)),
    ]
    const { calls } = mockGoalPages({
      page1,
      page2: () => apiResult(page2, { total: 350, page: 2 }),
      total: 350,
    })

    const overview = useOverviewData()
    await overview.loadInitial()
    expect(calls).toHaveLength(5)

    const group = overview.goalGroups.ACTIVE
    expect(group.page).toBe(1)
    expect(group.total).toBe(350)
    expect(group.totalPages).toBe(2)
    expect(group.items).toHaveLength(200)

    await overview.loadMoreGoalGroup('ACTIVE')

    expect(calls[5]).toBe('/goals?status=ACTIVE&page=2&pageSize=200')
    expect(group.items).toHaveLength(348)
    expect(new Set(group.items.map((item) => item.id)).size).toBe(348)
    expect(group.items.filter((item) => item.id === 'g-0')).toHaveLength(1)
    expect(group.items.at(-1)!.id).toBe('g-347')
    expect(group.page).toBe(2)
    expect(group.total).toBe(350)
    expect(group.totalPages).toBe(2)
    expect(group.loadingMore).toBe(false)
    expect(group.loadMoreError).toBe('')

    // 已是最后一页时不再发出请求。
    await overview.loadMoreGoalGroup('ACTIVE')
    expect(calls).toHaveLength(6)
    expect(calls.some((path) => path.includes('/overview'))).toBe(false)
  })

  it('加载更多失败保留已加载 items/total/page，且可重试补上后续页', async () => {
    const page1 = goalPage(Array.from({ length: 200 }, (_, index) => `g-${index}`))
    const page2 = goalPage(Array.from({ length: 50 }, (_, index) => `g-${200 + index}`))
    let page2ShouldFail = true
    const { calls } = mockGoalPages({
      page1,
      page2: () => {
        if (page2ShouldFail) return Promise.reject(new Error('第二页加载失败'))
        return apiResult(page2, { total: 350, page: 2 })
      },
      total: 350,
    })

    const overview = useOverviewData()
    await overview.loadInitial()
    await overview.loadMoreGoalGroup('ACTIVE')

    const group = overview.goalGroups.ACTIVE
    expect(group.items).toHaveLength(200)
    expect(group.total).toBe(350)
    expect(group.page).toBe(1)
    expect(group.loadingMore).toBe(false)
    expect(group.loadMoreError).toContain('第二页加载失败')
    expect(group.error).toBe('')
    expect(calls.filter((path) => path.includes('status=ACTIVE&page=2'))).toHaveLength(1)

    page2ShouldFail = false
    await overview.loadMoreGoalGroup('ACTIVE')

    expect(group.items).toHaveLength(250)
    expect(group.items.at(-1)!.id).toBe('g-249')
    expect(group.page).toBe(2)
    expect(group.total).toBe(350)
    expect(group.loadMoreError).toBe('')
    expect(calls.filter((path) => path.includes('status=ACTIVE&page=2'))).toHaveLength(2)
  })

  it('加载更多进行中不重复请求；重新加载期间返回的过期响应不会覆盖新数据', async () => {
    const page1 = goalPage(Array.from({ length: 200 }, (_, index) => `g-${index}`))
    const stalePage2 = deferred<ApiResult<GoalListItem[]>>()
    const freshPage1 = deferred<ApiResult<GoalListItem[]>>()
    let activePage1Calls = 0
    mockGet((path) => {
      if (path.startsWith('/goals?')) {
        const params = new URL(path, 'http://localhost').searchParams
        if (params.get('status') === 'ACTIVE') {
          const page = Number(params.get('page'))
          if (page === 2) return stalePage2.promise
          activePage1Calls += 1
          if (activePage1Calls === 1) return apiResult(page1, { total: 350, page: 1 })
          return freshPage1.promise
        }
        return apiResult([], { total: 0, page: 1 })
      }
      if (path.startsWith('/execution-records?')) return apiResult([], { total: 0, pageSize: 5 })
      if (path.startsWith('/schedule?')) return apiResult(makeSchedule([]))
      throw new Error(`unexpected request: ${path}`)
    })

    const overview = useOverviewData()
    await overview.loadInitial()

    const firstMore = overview.loadMoreGoalGroup('ACTIVE')
    const duplicateMore = overview.loadMoreGoalGroup('ACTIVE')
    await duplicateMore
    expect(overview.goalGroups.ACTIVE.loadingMore).toBe(true)

    const reload = overview.loadGoalGroup('ACTIVE')
    expect(overview.goalGroups.ACTIVE.page).toBe(1)
    freshPage1.resolve(apiResult(goalPage(['fresh']), { total: 1, page: 1 }))
    await reload

    // 旧的第 2 页响应晚到，不能把刷新后的第 1 页数据追加上去。
    stalePage2.resolve(apiResult(page1, { total: 350, page: 2 }))
    await firstMore

    const group = overview.goalGroups.ACTIVE
    expect(group.items.map((item) => item.id)).toEqual(['fresh'])
    expect(group.page).toBe(1)
    expect(group.total).toBe(1)
    expect(group.totalPages).toBe(1)
    expect(group.loadingMore).toBe(false)
  })

  it('重新 loadGoalGroup 与 refresh 会回到第一页并替换已加载多页的数据', async () => {
    const page1 = goalPage(Array.from({ length: 200 }, (_, index) => `g-${index}`))
    const page2 = goalPage(Array.from({ length: 20 }, (_, index) => `g-${200 + index}`))
    const { calls } = mockGoalPages({
      page1,
      page2: () => apiResult(page2, { total: 220, page: 2 }),
      total: 220,
    })

    const overview = useOverviewData()
    await overview.loadInitial()
    await overview.loadMoreGoalGroup('ACTIVE')
    expect(overview.goalGroups.ACTIVE.page).toBe(2)
    expect(overview.goalGroups.ACTIVE.items).toHaveLength(220)

    calls.length = 0
    await overview.loadGoalGroup('ACTIVE')
    expect(calls).toEqual(['/goals?status=ACTIVE&page=1&pageSize=200'])
    expect(overview.goalGroups.ACTIVE.page).toBe(1)
    expect(overview.goalGroups.ACTIVE.items).toHaveLength(200)
    expect(overview.goalGroups.ACTIVE.total).toBe(220)

    await overview.loadMoreGoalGroup('ACTIVE')
    expect(overview.goalGroups.ACTIVE.page).toBe(2)
    calls.length = 0
    await overview.refreshAll()
    expect(calls).toEqual([
      '/goals?status=ACTIVE&page=1&pageSize=200',
      '/goals?status=PENDING_ACCEPTANCE&page=1&pageSize=200',
      '/goals?status=ON_HOLD&page=1&pageSize=200',
      '/execution-records?status=PENDING&page=1&pageSize=5&sortBy=recordDate&sortOrder=desc',
      `/schedule?date=${today}`,
    ])
    expect(overview.goalGroups.ACTIVE.page).toBe(1)
    expect(overview.goalGroups.ACTIVE.items).toHaveLength(200)
  })
})

describe('useOverviewData 推荐交互', () => {
  it('忽略推荐只改变页面会话状态，不修改业务数据，并可恢复', async () => {
    const goal = makeGoal({ id: 'goal-active', priority: 'HIGH' })
    const high = makeRecord({
      id: 'r-high',
      taskId: 'task-high',
      taskTitle: '高优先级任务',
      taskPriority: 'HIGH',
      goalId: goal.id,
      phaseId: 'phase-1',
      phaseStatus: 'ACTIVE',
      taskStatus: 'IN_PROGRESS',
      recordDate: today,
      taskPlannedDate: today,
      taskPlannedTime: '09:00',
    })
    const low = makeRecord({
      id: 'r-low',
      taskId: 'task-low',
      taskTitle: '低优先级任务',
      taskPriority: 'LOW',
      goalId: goal.id,
      phaseId: 'phase-1',
      phaseStatus: 'ACTIVE',
      taskStatus: 'TODO',
      recordDate: today,
      taskPlannedDate: today,
      taskPlannedTime: '10:00',
    })
    const schedule = makeSchedule([high, low])

    mockGet((path) => {
      if (path.startsWith('/goals?')) {
        const status = new URL(path, 'http://localhost').searchParams.get('status')
        if (status === 'ACTIVE') return apiResult([goal], { total: 1, pageSize: 200 })
        return apiResult([], { total: 0, pageSize: 200 })
      }
      if (path.startsWith('/execution-records?')) return apiResult([high, low], { total: 2, pageSize: 5 })
      if (path.startsWith('/schedule?')) return apiResult(schedule)
      throw new Error(`unexpected request: ${path}`)
    })

    const overview = useOverviewData()
    await overview.loadInitial()
    const snapshot = JSON.stringify({
      goals: overview.loadedGoals.value,
      records: overview.pendingRecords.value,
      schedule: overview.schedule.value,
    })

    expect(overview.recommendation.value?.taskId).toBe('task-high')
    overview.ignoreRecommendation()
    expect(overview.recommendation.value?.taskId).toBe('task-low')
    overview.ignoreRecommendation()
    expect(overview.recommendation.value).toBeNull()
    expect(overview.allCandidatesIgnored.value).toBe(true)
    expect(overview.ignoredCount.value).toBe(2)

    expect(
      JSON.stringify({
        goals: overview.loadedGoals.value,
        records: overview.pendingRecords.value,
        schedule: overview.schedule.value,
      }),
    ).toBe(snapshot)

    overview.resetIgnoredRecommendations()
    expect(overview.recommendation.value?.taskId).toBe('task-high')
  })
})

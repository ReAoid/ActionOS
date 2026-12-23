import { computed, reactive, ref } from 'vue'
import { api, errorMessage } from '../../shared/api/client'
import type {
  ExecutionRecordItem,
  GoalListItem,
  GoalOverview,
  ScheduleResponse,
} from '../../shared/api/types'
import { useAppStore } from '../../stores/app'
import {
  buildNextActionCandidates,
  deriveOverviewSummary,
  getPendingAcceptancePhaseEntries,
  getTodayBlockedRecords,
  GOAL_GROUP_KEYS,
  GOAL_PAGE_SIZE,
  MAX_CONCURRENT_PHASE_LOADS,
  PENDING_RECORD_PAGE_SIZE,
  pickNextAction,
  type GoalGroupKey,
  type NextActionRecommendation,
  type PendingAcceptancePhaseEntry,
} from './overviewModel'

export interface GoalGroupState {
  status: GoalGroupKey
  items: GoalListItem[]
  total: number | null
  totalPages: number | null
  page: number
  pageSize: number
  loading: boolean
  loadingMore: boolean
  error: string
  loadMoreError: string
}

export interface PhaseDetailState {
  loading: boolean
  error: string
  data: GoalOverview | null
}

export interface RecommendationAvailability {
  status: 'loading' | 'ready' | 'unavailable'
  message: string
}

interface PhaseJob {
  goalId: string
  generation: number
  promise: Promise<GoalOverview | null>
  resolve: (value: GoalOverview | null) => void
  state: PhaseDetailState
}

function createGoalGroup(status: GoalGroupKey): GoalGroupState {
  return {
    status,
    items: [],
    total: null,
    totalPages: null,
    page: 1,
    pageSize: GOAL_PAGE_SIZE,
    loading: true,
    loadingMore: false,
    error: '',
    loadMoreError: '',
  }
}

export function useOverviewData() {
  const app = useAppStore()
  const today = computed(() => app.today)

  const goalGroups = reactive<Record<GoalGroupKey, GoalGroupState>>({
    ACTIVE: createGoalGroup('ACTIVE'),
    PENDING_ACCEPTANCE: createGoalGroup('PENDING_ACCEPTANCE'),
    ON_HOLD: createGoalGroup('ON_HOLD'),
  })
  const goalRequestSequences: Record<GoalGroupKey, number> = {
    ACTIVE: 0,
    PENDING_ACCEPTANCE: 0,
    ON_HOLD: 0,
  }

  const pendingRecords = ref<ExecutionRecordItem[]>([])
  const pendingRecordsTotal = ref<number | null>(null)
  const pendingRecordsLoading = ref(true)
  const pendingRecordsError = ref('')
  let pendingRecordsSequence = 0

  const schedule = ref<ScheduleResponse | null>(null)
  const scheduleLoading = ref(true)
  const scheduleError = ref('')
  let scheduleSequence = 0

  const phaseStates = reactive<Record<string, PhaseDetailState>>({})
  const phaseCache = new Map<string, GoalOverview>()
  const phaseInFlight = new Map<string, Promise<GoalOverview | null>>()
  const phaseQueue: PhaseJob[] = []
  let activePhaseLoads = 0
  let phaseGeneration = 0

  const ignoredTaskIds = ref<Set<string>>(new Set())

  const loadedGoals = computed(() => {
    const goals: GoalListItem[] = []
    for (const key of GOAL_GROUP_KEYS) goals.push(...goalGroups[key].items)
    return goals
  })

  const goalsLoading = computed(() => GOAL_GROUP_KEYS.some((key) => goalGroups[key].loading))
  const goalsError = computed(() =>
    GOAL_GROUP_KEYS.map((key) => goalGroups[key].error).filter(Boolean).join('；'),
  )
  const goalsFailed = computed(() => GOAL_GROUP_KEYS.some((key) => Boolean(goalGroups[key].error)))

  const pendingAcceptancePhases = computed<PendingAcceptancePhaseEntry[]>(() =>
    getPendingAcceptancePhaseEntries(loadedGoals.value),
  )
  const todayBlockedRecords = computed(() => getTodayBlockedRecords(schedule.value, today.value))

  const summary = computed(() =>
    deriveOverviewSummary({
      goalGroups,
      pendingRecordsTotal: pendingRecordsTotal.value,
      pendingRecordsLoading: pendingRecordsLoading.value,
      pendingRecordsError: pendingRecordsError.value,
      schedule: schedule.value,
      scheduleLoading: scheduleLoading.value,
      scheduleError: scheduleError.value,
      today: today.value,
    }),
  )

  const recommendationAvailability = computed<RecommendationAvailability>(() => {
    if (goalsLoading.value || scheduleLoading.value) {
      return { status: 'loading', message: '正在读取目标与今日安排。' }
    }
    if (goalsFailed.value) {
      return { status: 'unavailable', message: '目标数据加载失败，无法确认可执行任务的目标与阶段状态。' }
    }
    if (scheduleError.value || !schedule.value) {
      return { status: 'unavailable', message: '今日安排加载失败，无法确认今天的可执行任务。' }
    }
    return { status: 'ready', message: '' }
  })

  const recommendationCandidates = computed<NextActionRecommendation[]>(() =>
    buildNextActionCandidates({
      goals: loadedGoals.value,
      pendingRecords: pendingRecords.value,
      schedule: schedule.value,
      today: today.value,
    }),
  )

  const recommendation = computed(() =>
    pickNextAction(recommendationCandidates.value, ignoredTaskIds.value),
  )

  const allCandidatesIgnored = computed(
    () => recommendationCandidates.value.length > 0 && recommendation.value === null,
  )

  const ignoredCount = computed(() => ignoredTaskIds.value.size)

  const hasPartialError = computed(
    () => goalsFailed.value || Boolean(pendingRecordsError.value) || Boolean(scheduleError.value),
  )

  async function loadGoalGroup(status: GoalGroupKey) {
    const state = goalGroups[status]
    const sequence = ++goalRequestSequences[status]
    state.page = 1
    state.loading = true
    state.loadingMore = false
    state.error = ''
    state.loadMoreError = ''
    const params = new URLSearchParams({
      status,
      page: '1',
      pageSize: String(state.pageSize),
    })
    try {
      const result = await api.get<GoalListItem[]>(`/goals?${params.toString()}`)
      if (sequence !== goalRequestSequences[status]) return
      state.items = result.data
      state.total = result.meta.pagination?.total ?? null
      state.totalPages = result.meta.pagination?.totalPages ?? null
    } catch (error) {
      if (sequence !== goalRequestSequences[status]) return
      state.items = []
      state.error = errorMessage(error)
      state.total = null
      state.totalPages = null
    } finally {
      if (sequence === goalRequestSequences[status]) state.loading = false
    }
  }

  async function loadMoreGoalGroup(status: GoalGroupKey) {
    const state = goalGroups[status]
    if (state.loading || state.loadingMore || state.error) return
    const totalPages =
      state.totalPages ??
      (state.total === null ? null : Math.max(1, Math.ceil(state.total / state.pageSize)))
    if (totalPages === null || state.page >= totalPages) return

    const targetPage = state.page + 1
    const sequence = ++goalRequestSequences[status]
    state.loadingMore = true
    state.loadMoreError = ''
    const params = new URLSearchParams({
      status,
      page: String(targetPage),
      pageSize: String(state.pageSize),
    })
    try {
      const result = await api.get<GoalListItem[]>(`/goals?${params.toString()}`)
      if (sequence !== goalRequestSequences[status]) return
      const seen = new Set(state.items.map((item) => item.id))
      const merged = [...state.items]
      for (const item of result.data) {
        if (seen.has(item.id)) continue
        seen.add(item.id)
        merged.push(item)
      }
      state.items = merged
      state.total = result.meta.pagination?.total ?? state.total
      state.totalPages =
        result.meta.pagination?.totalPages ??
        (state.total === null ? state.totalPages : Math.max(1, Math.ceil(state.total / state.pageSize)))
      state.page = targetPage
    } catch (error) {
      if (sequence !== goalRequestSequences[status]) return
      // 保留已加载的 items/total/page，只记录本次加载更多的错误，供局部重试。
      state.loadMoreError = errorMessage(error)
    } finally {
      if (sequence === goalRequestSequences[status]) state.loadingMore = false
    }
  }

  async function loadPendingRecords() {
    const sequence = ++pendingRecordsSequence
    pendingRecordsLoading.value = true
    pendingRecordsError.value = ''
    const params = new URLSearchParams({
      status: 'PENDING',
      page: '1',
      pageSize: String(PENDING_RECORD_PAGE_SIZE),
      sortBy: 'recordDate',
      sortOrder: 'desc',
    })
    try {
      const result = await api.get<ExecutionRecordItem[]>(`/execution-records?${params.toString()}`)
      if (sequence !== pendingRecordsSequence) return
      pendingRecords.value = result.data.slice(0, PENDING_RECORD_PAGE_SIZE)
      pendingRecordsTotal.value = result.meta.pagination?.total ?? null
    } catch (error) {
      if (sequence !== pendingRecordsSequence) return
      pendingRecords.value = []
      pendingRecordsTotal.value = null
      pendingRecordsError.value = errorMessage(error)
    } finally {
      if (sequence === pendingRecordsSequence) pendingRecordsLoading.value = false
    }
  }

  async function loadSchedule() {
    const sequence = ++scheduleSequence
    scheduleLoading.value = true
    scheduleError.value = ''
    try {
      const result = await api.get<ScheduleResponse>(`/schedule?date=${encodeURIComponent(today.value)}`)
      if (sequence !== scheduleSequence) return
      schedule.value = result.data
    } catch (error) {
      if (sequence !== scheduleSequence) return
      schedule.value = null
      scheduleError.value = errorMessage(error)
    } finally {
      if (sequence === scheduleSequence) scheduleLoading.value = false
    }
  }

  function ensurePhaseState(goalId: string): PhaseDetailState {
    if (!phaseStates[goalId]) {
      phaseStates[goalId] = { loading: false, error: '', data: null }
    }
    return phaseStates[goalId]!
  }

  function pumpPhaseQueue() {
    while (activePhaseLoads < MAX_CONCURRENT_PHASE_LOADS && phaseQueue.length > 0) {
      const job = phaseQueue.shift()!
      if (job.generation !== phaseGeneration) {
        job.resolve(null)
        continue
      }

      activePhaseLoads += 1
      job.state.loading = true
      job.state.error = ''

      api
        .get<GoalOverview>(`/goals/${encodeURIComponent(job.goalId)}/overview`)
        .then((result) => {
          if (job.generation === phaseGeneration) {
            phaseCache.set(job.goalId, result.data)
            job.state.data = result.data
            job.state.error = ''
          }
          job.resolve(result.data)
        })
        .catch((error) => {
          if (job.generation === phaseGeneration) {
            job.state.data = null
            job.state.error = errorMessage(error)
          }
          job.resolve(null)
        })
        .finally(() => {
          activePhaseLoads -= 1
          if (job.generation === phaseGeneration) {
            job.state.loading = false
          }
          if (phaseInFlight.get(job.goalId) === job.promise) {
            phaseInFlight.delete(job.goalId)
          }
          pumpPhaseQueue()
        })
    }
  }

  function loadGoalPhases(goalId: string, options: { force?: boolean } = {}): Promise<GoalOverview | null> {
    if (!options.force && phaseCache.has(goalId)) {
      const cached = phaseCache.get(goalId)!
      const state = ensurePhaseState(goalId)
      state.data = cached
      state.error = ''
      state.loading = false
      return Promise.resolve(cached)
    }

    const existing = phaseInFlight.get(goalId)
    if (existing) return existing

    const state = ensurePhaseState(goalId)
    state.loading = true
    state.error = ''
    const generation = phaseGeneration
    let resolve!: (value: GoalOverview | null) => void
    const promise = new Promise<GoalOverview | null>((done) => {
      resolve = done
    })
    phaseInFlight.set(goalId, promise)
    phaseQueue.push({ goalId, generation, promise, resolve, state })
    pumpPhaseQueue()
    return promise
  }

  function retryGoalPhases(goalId: string): Promise<GoalOverview | null> {
    return loadGoalPhases(goalId, { force: true })
  }

  function clearPhaseCache() {
    phaseGeneration += 1
    phaseCache.clear()
    phaseInFlight.clear()
    for (const key of Object.keys(phaseStates)) delete phaseStates[key]
    while (phaseQueue.length > 0) phaseQueue.shift()!.resolve(null)
  }

  function ignoreRecommendation(taskId?: string) {
    const target = taskId ?? recommendation.value?.taskId
    if (!target) return
    const next = new Set(ignoredTaskIds.value)
    next.add(target)
    ignoredTaskIds.value = next
  }

  function resetIgnoredRecommendations() {
    ignoredTaskIds.value = new Set()
  }

  async function loadInitial() {
    await Promise.all([
      loadGoalGroup('ACTIVE'),
      loadGoalGroup('PENDING_ACCEPTANCE'),
      loadGoalGroup('ON_HOLD'),
      loadPendingRecords(),
      loadSchedule(),
    ])
  }

  async function refreshAll() {
    clearPhaseCache()
    await loadInitial()
  }

  async function retryGoalGroups(statuses: GoalGroupKey[]) {
    await Promise.all(statuses.map((status) => loadGoalGroup(status)))
  }

  async function retryFailedGoalGroups() {
    const failed = GOAL_GROUP_KEYS.filter((key) => Boolean(goalGroups[key].error))
    if (failed.length === 0) return
    await retryGoalGroups(failed)
  }

  async function reloadForDateChange() {
    await Promise.all([loadPendingRecords(), loadSchedule()])
  }

  return {
    today,
    goalGroups,
    loadedGoals,
    goalsLoading,
    goalsError,
    goalsFailed,
    pendingRecords,
    pendingRecordsTotal,
    pendingRecordsLoading,
    pendingRecordsError,
    schedule,
    scheduleLoading,
    scheduleError,
    todayBlockedRecords,
    pendingAcceptancePhases,
    summary,
    recommendationCandidates,
    recommendation,
    recommendationAvailability,
    ignoredTaskIds,
    ignoredCount,
    allCandidatesIgnored,
    hasPartialError,
    phaseStates,
    loadInitial,
    refreshAll,
    reloadForDateChange,
    loadGoalGroup,
    loadMoreGoalGroup,
    loadPendingRecords,
    loadSchedule,
    retryFailedGoalGroups,
    retryGoalGroups,
    loadGoalPhases,
    retryGoalPhases,
    clearPhaseCache,
    ignoreRecommendation,
    resetIgnoredRecommendations,
  }
}

export type OverviewData = ReturnType<typeof useOverviewData>

<script setup lang="ts">
import { computed, onBeforeUnmount, reactive, ref, watch } from 'vue'
import { RouterLink, useRoute, useRouter } from 'vue-router'
import {
  ArrowLeft,
  ArrowRight,
  CircleAlert,
  LoaderCircle,
  Pause,
  Play,
  RotateCcw,
  ShieldCheck,
  Trash2,
} from 'lucide-vue-next'
import { api, ApiError, errorMessage } from '../../shared/api/client'
import type {
  ExecutionRecordItem,
  Pagination,
  PhaseDetail,
  TaskListItem,
} from '../../shared/api/types'
import ConfirmDialog from '../../shared/components/ConfirmDialog.vue'
import ContextBreadcrumb from '../../shared/components/ContextBreadcrumb.vue'
import EmptyState from '../../shared/components/EmptyState.vue'
import ErrorBlock from '../../shared/components/ErrorBlock.vue'
import LoadingBlock from '../../shared/components/LoadingBlock.vue'
import StatusBadge from '../../shared/components/StatusBadge.vue'
import { useAppStore } from '../../stores/app'
import {
  acceptanceResultLabel,
  formatDateTime,
  formatEvidence,
  goalStatusLabel,
  phaseStatusLabel,
  priorityLabel,
  taskStatusLabel,
  truncate,
} from '../../shared/utils/format'
import { routes } from '../../shared/utils/routes'
import AcceptanceModal from './AcceptanceModal.vue'
import PhaseExecutionOverview from './components/PhaseExecutionOverview.vue'

const EXECUTION_BLOCK_PAGE_SIZE = 5
const TASK_SUMMARY_PAGE_SIZE = 200
const TASK_SUMMARY_CONCURRENCY = 4

type RegionKind = 'recent' | 'blocked' | 'pending'

interface BreadcrumbItem {
  label: string
  to?: string
}

interface RegionState {
  items: ExecutionRecordItem[]
  loading: boolean
  error: string
  total: number | null
  requestId: string
}

function createRegionState(): RegionState {
  return { items: [], loading: false, error: '', total: null, requestId: '' }
}

const route = useRoute()
const router = useRouter()
const app = useAppStore()
const goalId = computed(() => String(route.params.goalId ?? ''))
const phaseId = computed(() => String(route.params.phaseId ?? ''))

// P：阶段主数据
const phase = ref<PhaseDetail | null>(null)
const phaseLoading = ref(false)
const phaseError = ref('')
const phaseErrorKind = ref<'' | 'NOT_FOUND' | 'ERROR'>('')
const phaseRequestId = ref('')

// T：当前阶段任务的最近记录摘要
const taskItems = ref<TaskListItem[]>([])
const taskSummaryLoading = ref(false)
const taskSummaryError = ref('')
const taskSummaryRequestId = ref('')

// R：阶段历史执行情况（三个区块各自独立状态）
const regions = reactive<Record<RegionKind, RegionState>>({
  recent: createRegionState(),
  blocked: createRegionState(),
  pending: createRegionState(),
})

// 页面操作状态
const actionLoading = ref('')
const acceptanceOpen = ref(false)
const deleteOpen = ref(false)
const deleting = ref(false)

// 请求竞态与卸载保护
let disposed = false
let skipPhaseLoadingClear = false
let phaseSequence = 0
let phaseController: AbortController | null = null
let taskSequence = 0
let taskController: AbortController | null = null
const regionSequences: Record<RegionKind, number> = { recent: 0, blocked: 0, pending: 0 }
const regionControllers: Record<RegionKind, AbortController | null> = {
  recent: null,
  blocked: null,
  pending: null,
}

function abortController(controller: AbortController | null) {
  if (controller) controller.abort()
}

function requirePagination(pagination: Pagination | undefined): Pagination {
  if (!pagination) throw new Error('响应缺少分页信息，无法确定完整数据数量。')
  return pagination
}

const effectiveTasks = computed(() =>
  phase.value?.tasks.filter(
    (task) => !task.removedFromPlanAt && !task.deletedAt && task.status !== 'CANCELLED',
  ) ?? [],
)
const completedCount = computed(
  () => effectiveTasks.value.filter((task) => task.status === 'COMPLETED').length,
)
const currentTaskCount = computed(() => effectiveTasks.value.length)
const taskStatsText = computed(() =>
  currentTaskCount.value === 0
    ? '当前没有有效任务'
    : `当前有效任务完成 ${completedCount.value} / ${currentTaskCount.value}`,
)
const isReopened = computed(
  () => phase.value?.status === 'ON_HOLD' && phase.value.statusBeforeHold === 'ACCEPTED',
)
const isRemoved = computed(() => Boolean(phase.value?.removedFromPlanAt))
const phaseErrorTitle = computed(() =>
  phaseErrorKind.value === 'NOT_FOUND' ? '阶段不可用' : '阶段详情加载失败',
)
const backLink = computed(() =>
  phase.value
    ? { to: routes.goalDetail(phase.value.goalId), label: '返回目标' }
    : { to: routes.goals(), label: '返回目标列表' },
)
const breadcrumbItems = computed<BreadcrumbItem[]>(() => {
  const current = phase.value
  if (!current) return []
  return [
    { label: '目标', to: routes.goals() },
    { label: current.goal.title, to: routes.goalDetail(current.goalId) },
    { label: current.name },
  ]
})
const deleteMessage = computed(() =>
  phase.value
    ? `将软删除阶段「${phase.value.name}」。\n这只设置 deletedAt：不会删除 Task、执行记录或验收历史，也不会自动把阶段从正式计划移出。当前界面尚未提供已删除阶段恢复入口。`
    : '',
)

function resetRegion(kind: RegionKind) {
  regionSequences[kind] += 1
  abortController(regionControllers[kind])
  regionControllers[kind] = null
  const state = regions[kind]
  state.items = []
  state.loading = false
  state.error = ''
  state.total = null
  state.requestId = ''
}

function resetTaskSummaryState() {
  taskSequence += 1
  abortController(taskController)
  taskController = null
  taskItems.value = []
  taskSummaryLoading.value = false
  taskSummaryError.value = ''
  taskSummaryRequestId.value = ''
}

function resetForRouteChange() {
  phaseSequence += 1
  abortController(phaseController)
  phaseController = null
  skipPhaseLoadingClear = false
  phase.value = null
  phaseLoading.value = false
  phaseError.value = ''
  phaseErrorKind.value = ''
  phaseRequestId.value = ''
  actionLoading.value = ''
  acceptanceOpen.value = false
  deleteOpen.value = false
  deleting.value = false
  resetTaskSummaryState()
  resetRegion('recent')
  resetRegion('blocked')
  resetRegion('pending')
}

async function loadPhase(loadAux = true) {
  const requestedPhaseId = phaseId.value
  const sequence = ++phaseSequence
  abortController(phaseController)
  const controller = new AbortController()
  phaseController = controller
  phaseLoading.value = true
  phaseError.value = ''
  phaseErrorKind.value = ''
  phaseRequestId.value = ''
  try {
    const result = await api.get<PhaseDetail>(
      `/phases/${encodeURIComponent(requestedPhaseId)}`,
      { signal: controller.signal },
    )
    if (disposed || sequence !== phaseSequence || requestedPhaseId !== phaseId.value) return
    const data = result.data
    const currentRouteGoalId = String(route.params.goalId ?? '')
    if (data.goalId !== currentRouteGoalId) {
      // URL 中的 goalId 与实际阶段所属目标不一致：不在错误目标下展示可操作页面，
      // 使用真实 phase.goalId 纠正 URL；路由监听会清理状态并重新加载。
      skipPhaseLoadingClear = true
      void router.replace(routes.phaseDetail(data.goalId, data.id)).catch(() => {
        skipPhaseLoadingClear = false
        phaseLoading.value = false
      })
      return
    }
    phase.value = data
    phaseRequestId.value = result.meta.requestId
    if (loadAux) {
      void loadTaskSummary()
      void loadRegion('recent')
      void loadRegion('blocked')
      void loadRegion('pending')
    }
  } catch (e) {
    if (disposed || sequence !== phaseSequence || requestedPhaseId !== phaseId.value) return
    phase.value = null
    if (e instanceof ApiError && (e.code === 'RESOURCE_NOT_FOUND' || e.status === 404)) {
      phaseErrorKind.value = 'NOT_FOUND'
      phaseError.value = '阶段可能已被删除，或其所属目标不可用。'
    } else {
      phaseErrorKind.value = 'ERROR'
      phaseError.value = errorMessage(e)
    }
    phaseRequestId.value = e instanceof ApiError ? e.requestId ?? '' : ''
  } finally {
    if (
      !disposed &&
      sequence === phaseSequence &&
      requestedPhaseId === phaseId.value &&
      !skipPhaseLoadingClear
    ) {
      phaseLoading.value = false
    }
  }
}

function buildTaskSummaryPath(id: string, page: number): string {
  const search = new URLSearchParams({
    phaseId: id,
    includeRemoved: 'true',
    includeDeleted: 'true',
    page: String(page),
    pageSize: String(TASK_SUMMARY_PAGE_SIZE),
  })
  return `/tasks?${search.toString()}`
}

async function fetchTaskPage(requestedPhaseId: string, page: number, signal: AbortSignal) {
  return api.get<TaskListItem[]>(buildTaskSummaryPath(requestedPhaseId, page), { signal })
}

async function loadTaskSummary() {
  const requestedPhaseId = phaseId.value
  const sequence = ++taskSequence
  abortController(taskController)
  const controller = new AbortController()
  taskController = controller
  taskSummaryLoading.value = true
  taskSummaryError.value = ''
  taskSummaryRequestId.value = ''
  taskItems.value = []
  try {
    const first = await fetchTaskPage(requestedPhaseId, 1, controller.signal)
    if (disposed || sequence !== taskSequence || requestedPhaseId !== phaseId.value) return
    const pagination = requirePagination(first.meta.pagination)
    taskSummaryRequestId.value = first.meta.requestId
    const pages: TaskListItem[][] = [first.data]
    const remainingPages: number[] = []
    for (let page = 2; page <= pagination.totalPages; page += 1) remainingPages.push(page)
    let cursor = 0
    const workerCount = Math.min(TASK_SUMMARY_CONCURRENCY, remainingPages.length)
    const workers = Array.from({ length: workerCount }, async () => {
      while (cursor < remainingPages.length) {
        const page = remainingPages[cursor]!
        cursor += 1
        const response = await fetchTaskPage(requestedPhaseId, page, controller.signal)
        if (disposed || sequence !== taskSequence || requestedPhaseId !== phaseId.value) return
        pages.push(response.data)
      }
    })
    await Promise.all(workers)
    if (disposed || sequence !== taskSequence || requestedPhaseId !== phaseId.value) return
    taskItems.value = pages.flat()
  } catch (e) {
    if (disposed || sequence !== taskSequence || requestedPhaseId !== phaseId.value) return
    controller.abort()
    taskItems.value = []
    taskSummaryError.value = errorMessage(e)
    taskSummaryRequestId.value = e instanceof ApiError ? e.requestId ?? '' : ''
  } finally {
    if (!disposed && sequence === taskSequence && requestedPhaseId === phaseId.value) {
      taskSummaryLoading.value = false
    }
  }
}

function buildRegionPath(kind: RegionKind, id: string): string {
  const search = new URLSearchParams({
    snapshotPhaseId: id,
    page: '1',
    pageSize: String(EXECUTION_BLOCK_PAGE_SIZE),
    sortBy: 'recordDate',
    sortOrder: 'desc',
  })
  if (kind === 'blocked') {
    search.set('status', 'CONFIRMED')
    search.set('result', '0')
  } else if (kind === 'pending') {
    search.set('status', 'PENDING')
  }
  return `/execution-records?${search.toString()}`
}

async function loadRegion(kind: RegionKind) {
  const requestedPhaseId = phaseId.value
  const sequence = ++regionSequences[kind]
  abortController(regionControllers[kind])
  const controller = new AbortController()
  regionControllers[kind] = controller
  const state = regions[kind]
  state.loading = true
  state.error = ''
  state.items = []
  state.total = null
  state.requestId = ''
  try {
    const result = await api.get<ExecutionRecordItem[]>(
      buildRegionPath(kind, requestedPhaseId),
      { signal: controller.signal },
    )
    if (disposed || sequence !== regionSequences[kind] || requestedPhaseId !== phaseId.value) return
    const pagination = requirePagination(result.meta.pagination)
    state.items = result.data
    state.total = pagination.total
    state.requestId = result.meta.requestId
  } catch (e) {
    if (disposed || sequence !== regionSequences[kind] || requestedPhaseId !== phaseId.value) return
    state.items = []
    state.total = null
    state.error = errorMessage(e)
    state.requestId = e instanceof ApiError ? e.requestId ?? '' : ''
  } finally {
    if (!disposed && sequence === regionSequences[kind] && requestedPhaseId === phaseId.value) {
      state.loading = false
    }
  }
}

function retryPhase() {
  void loadPhase()
}

async function action(kind: 'START' | 'PAUSE' | 'RESUME') {
  if (!phase.value || actionLoading.value || isRemoved.value) return
  const target = phase.value
  actionLoading.value = kind
  try {
    await api.post(`/phases/${encodeURIComponent(target.id)}/actions`, { action: kind })
    if (disposed || target.id !== phaseId.value) return
    app.notify(
      kind === 'START'
        ? '阶段已开始。'
        : kind === 'PAUSE'
          ? '阶段已暂停；任务自身状态不会被批量改动。'
          : '阶段已恢复。',
      'success',
    )
    // 阶段生命周期操作不会修改既有执行记录或 Task 当前归属，只刷新 P。
    await loadPhase(false)
  } catch (e) {
    if (disposed || target.id !== phaseId.value) return
    app.notify(errorMessage(e), 'error')
  } finally {
    actionLoading.value = ''
  }
}

async function softDelete() {
  if (deleting.value || !phase.value) return
  const target = phase.value
  deleting.value = true
  try {
    await api.delete(`/phases/${encodeURIComponent(target.id)}`)
    if (disposed || target.id !== phaseId.value) return
    app.notify(
      '阶段已软删除。历史任务、执行事实和验收记录仍然保留。当前界面尚未提供已删除阶段恢复入口。',
      'success',
    )
    deleteOpen.value = false
    await router.push(routes.goalDetail(target.goalId))
  } catch (e) {
    if (disposed || target.id !== phaseId.value) return
    app.notify(errorMessage(e), 'error')
  } finally {
    deleting.value = false
  }
}

function handleAccepted() {
  if (disposed || !phase.value) return
  // 阶段验收只影响阶段状态与验收历史，只刷新 P。
  void loadPhase(false)
}

function openReopen() {
  if (!phase.value || isRemoved.value) return
  void router.push({
    path: routes.goalPlan(phase.value.goalId),
    query: { reopen: phase.value.id },
  })
}

watch(
  [goalId, phaseId],
  () => {
    resetForRouteChange()
    void loadPhase()
  },
  { immediate: true },
)

onBeforeUnmount(() => {
  disposed = true
  phaseSequence += 1
  taskSequence += 1
  abortController(phaseController)
  abortController(taskController)
  phaseController = null
  taskController = null
  for (const kind of ['recent', 'blocked', 'pending'] as const) {
    regionSequences[kind] += 1
    abortController(regionControllers[kind])
    regionControllers[kind] = null
  }
})
</script>

<template>
  <div class="page phase-detail-page">
    <RouterLink :to="backLink.to" class="back-link">
      <ArrowLeft :size="16" aria-hidden="true" />{{ backLink.label }}
    </RouterLink>

    <template v-if="!phase">
      <template v-if="phaseError">
        <ErrorBlock :message="phaseError" :title="phaseErrorTitle" @retry="retryPhase" />
        <p v-if="phaseRequestId" class="tiny muted">请求编号：{{ phaseRequestId }}</p>
        <div class="error-actions">
          <RouterLink :to="routes.goals()" class="btn btn-secondary">返回目标列表</RouterLink>
        </div>
      </template>
      <section v-else-if="phaseLoading" class="card card-pad">
        <LoadingBlock :rows="4" label="正在读取阶段详情" />
      </section>
    </template>

    <template v-else>
      <ContextBreadcrumb :items="breadcrumbItems" class="phase-breadcrumb" data-testid="phase-breadcrumb" />

      <header class="phase-header">
        <div class="phase-header-main">
          <div class="badge-row">
            <span class="badge badge-neutral">第 {{ phase.sequence }} 阶段</span>
            <StatusBadge :status="phase.status" :label="phaseStatusLabel(phase.status)" />
            <span v-if="phase.statusBeforeHold" class="badge badge-warning">
              暂停前：{{ phaseStatusLabel(phase.statusBeforeHold) }}
            </span>
            <span v-if="phase.removedFromPlanAt" class="badge badge-warning">已移出当前计划</span>
            <span v-if="phase.deletedAt" class="badge badge-danger">已删除</span>
          </div>
          <p class="eyebrow" style="margin-top: 0.8rem">Phase / 阶段详情</p>
          <h1 class="page-title">{{ phase.name }}</h1>
          <p class="page-subtitle">{{ phase.goal.title }} · {{ goalStatusLabel(phase.goal.status) }}</p>
        </div>
        <div class="phase-header-actions">
          <button
            v-if="!isRemoved && phase.status === 'NOT_STARTED'"
            type="button"
            class="btn btn-primary"
            :disabled="Boolean(actionLoading)"
            @click="action('START')"
          >
            <LoaderCircle v-if="actionLoading === 'START'" :size="16" class="spin" aria-hidden="true" />
            <Play v-else :size="16" aria-hidden="true" />开始阶段
          </button>
          <button
            v-if="!isRemoved && phase.status === 'ACTIVE'"
            type="button"
            class="btn btn-secondary"
            :disabled="Boolean(actionLoading)"
            @click="action('PAUSE')"
          >
            <LoaderCircle v-if="actionLoading === 'PAUSE'" :size="16" class="spin" aria-hidden="true" />
            <Pause v-else :size="16" aria-hidden="true" />暂停阶段
          </button>
          <button
            v-if="!isRemoved && phase.status === 'PENDING_ACCEPTANCE'"
            type="button"
            class="btn btn-accent"
            @click="acceptanceOpen = true"
          >
            <ShieldCheck :size="17" aria-hidden="true" />执行阶段验收
          </button>
          <button
            v-if="!isRemoved && phase.status === 'ON_HOLD'"
            type="button"
            class="btn btn-primary"
            :disabled="Boolean(actionLoading)"
            @click="action('RESUME')"
          >
            <LoaderCircle v-if="actionLoading === 'RESUME'" :size="16" class="spin" aria-hidden="true" />
            <Play v-else :size="16" aria-hidden="true" />{{ isReopened ? '明确恢复阶段' : '恢复阶段' }}
          </button>
          <button
            v-if="!isRemoved && phase.status === 'ACCEPTED'"
            type="button"
            class="btn btn-secondary"
            @click="openReopen"
          >
            <RotateCcw :size="16" aria-hidden="true" />通过正式计划重新打开
          </button>
          <button type="button" class="btn btn-ghost danger-text" @click="deleteOpen = true">
            <Trash2 :size="16" aria-hidden="true" />软删除阶段
          </button>
        </div>
      </header>

      <div v-if="isRemoved" class="alert alert-warning" data-testid="phase-removed-notice">
        <CircleAlert :size="18" aria-hidden="true" style="vertical-align: -3px; margin-right: 5px" />
        这个阶段已经移出当前正式计划，不能继续执行生命周期或阶段验收操作。如需重新纳入，请通过所属目标的 Working Plan 正式调整。
      </div>
      <div v-else-if="isReopened" class="alert alert-warning">
        <CircleAlert :size="18" aria-hidden="true" style="vertical-align: -3px; margin-right: 5px" />
        这个已验收阶段已通过正式计划重新打开，目前等待你明确恢复。恢复后不会立即通过验收；当前阶段重新验收通过前，后续阶段必须保持暂停且不能提前恢复。原 PhaseAcceptance 记录全部保留。
      </div>
      <div v-else-if="phase.status === 'ON_HOLD'" class="alert alert-info">
        阶段已暂停。恢复时会回到暂停前状态（{{ phaseStatusLabel(phase.statusBeforeHold ?? 'ACTIVE') }}），不会自动批量修改任务的生命周期状态。
      </div>

      <div class="phase-summary-grid">
        <section class="card card-pad">
          <h2 class="section-title" style="margin-bottom: 0.8rem">阶段预期成果</h2>
          <p class="preline">{{ phase.expectedResult }}</p>
          <p v-if="phase.description" class="small muted preline" style="margin-top: 0.75rem">
            {{ phase.description }}
          </p>
        </section>
        <section class="card card-pad">
          <h2 class="section-title" style="margin-bottom: 0.8rem">阶段状态</h2>
          <dl class="mini-kv">
            <div>
              <dt>生命周期</dt>
              <dd><StatusBadge :status="phase.status" :label="phaseStatusLabel(phase.status)" /></dd>
            </div>
            <div>
              <dt>任务完成</dt>
              <dd data-testid="task-stats">{{ taskStatsText }}</dd>
            </div>
            <div>
              <dt>计划日期</dt>
              <dd>{{ phase.startDate ?? '未设置' }} → {{ phase.dueDate ?? '未设置' }}</dd>
            </div>
            <div>
              <dt>当前计划归属</dt>
              <dd>{{ phase.removedFromPlanAt ? '已移出当前计划' : '属于当前正式计划' }}</dd>
            </div>
          </dl>
          <p class="help" style="margin-top: 0.7rem" data-testid="task-stats-note">
            不包含已移出、已软删除、已取消的任务。任务完成数量不代表阶段验收进度。
          </p>
        </section>
      </div>

      <PhaseExecutionOverview
        :recent="regions.recent"
        :blocked="regions.blocked"
        :pending="regions.pending"
        :tasks="phase.tasks"
        :task-items="taskItems"
        :task-summary-loading="taskSummaryLoading"
        :task-summary-error="taskSummaryError"
        :task-summary-request-id="taskSummaryRequestId"
        @retry-recent="loadRegion('recent')"
        @retry-blocked="loadRegion('blocked')"
        @retry-pending="loadRegion('pending')"
        @retry-task-summary="loadTaskSummary"
      />

      <div class="split-2">
        <div class="stack-lg">
          <section class="card card-pad">
            <div class="section-heading">
              <div>
                <h2 class="section-title">验收标准与必需证据</h2>
                <p class="section-kicker">任务全部完成只让你可以进入验收，不会自动通过。</p>
              </div>
            </div>
            <div class="criteria-columns">
              <div>
                <h3>验收标准</h3>
                <ul class="standard-list">
                  <li v-for="(item, index) in phase.acceptanceCriteria" :key="index">{{ item }}</li>
                </ul>
              </div>
              <div>
                <h3>必需证据</h3>
                <ul v-if="phase.requiredEvidence.length" class="standard-list evidence-list">
                  <li v-for="(item, index) in phase.requiredEvidence" :key="index">{{ item }}</li>
                </ul>
                <p v-else class="help">该阶段未额外列出必需证据；仍然需要你根据验收标准独立判断。</p>
              </div>
            </div>
          </section>

          <section class="card card-pad">
            <div class="section-heading">
              <div>
                <h2 class="section-title">阶段内任务</h2>
                <p class="section-kicker">
                  任务完成必须由用户依据整体完成标准明确确认；单次执行 100% 不会自动完成。列表保留全部历史任务，统计只计算当前有效任务。
                </p>
              </div>
              <RouterLink :to="routes.goalPlan(phase.goalId)" class="text-link">
                在 Working Plan 中编辑<ArrowRight :size="15" aria-hidden="true" />
              </RouterLink>
            </div>
            <ul v-if="phase.tasks.length" class="list-reset stack">
              <li
                v-for="task in phase.tasks"
                :key="task.id"
                class="task-row"
                data-testid="phase-task-row"
                :data-task-id="task.id"
              >
                <div class="grow">
                  <div class="row" style="flex-wrap: wrap">
                    <RouterLink :to="routes.taskDetail(task.id)" class="task-name">{{ task.title }}</RouterLink>
                    <StatusBadge :status="task.status" :label="taskStatusLabel(task.status)" />
                    <span v-if="task.removedFromPlanAt" class="badge badge-neutral">已移出当前计划</span>
                    <span v-if="task.deletedAt" class="badge badge-danger">已删除</span>
                  </div>
                  <p class="small muted" style="margin: 0.35rem 0 0">
                    {{ truncate(task.description || task.completionCriteria.join('；'), 100) }}
                  </p>
                  <div class="meta-line">
                    <span>{{ priorityLabel(task.priority) }}优先级</span>
                    <span v-if="task.plannedDate">当前安排 {{ task.plannedDate }} {{ task.plannedTime ?? '' }}</span>
                    <span>整体完成标准：{{ task.completionCriteria.join('；') }}</span>
                  </div>
                </div>
                <RouterLink :to="routes.taskDetail(task.id)" class="btn btn-secondary btn-sm">
                  查看任务<ArrowRight :size="14" aria-hidden="true" />
                </RouterLink>
              </li>
            </ul>
            <EmptyState
              v-else
              title="这个阶段还没有任务"
              description="请到所属目标的 Working Plan 中添加具体任务并正式提交，任务全部完成后才具备阶段验收条件。"
            >
              <RouterLink :to="routes.goalPlan(phase.goalId)" class="btn btn-primary">打开 Working Plan</RouterLink>
            </EmptyState>
          </section>
        </div>

        <aside class="stack-lg">
          <section class="card card-pad">
            <div class="section-heading">
              <div>
                <h2 class="section-title">阶段验收历史</h2>
                <p class="section-kicker">每次验收都新增记录；重新打开不会删除历史。</p>
              </div>
            </div>
            <ul v-if="phase.acceptances.length" class="list-reset stack">
              <li v-for="item in phase.acceptances" :key="item.id" class="acceptance-history">
                <div class="row between align-start">
                  <span class="badge" :class="item.result === 'PASS' ? 'badge-success' : 'badge-danger'">
                    {{ item.result }} · {{ acceptanceResultLabel(item.result) }}
                  </span>
                  <time class="tiny muted">{{ formatDateTime(item.acceptedAt) }}</time>
                </div>
                <p v-if="item.reason" class="small" style="margin: 0.5rem 0 0">
                  <strong>{{ item.result === 'PASS' ? '验收说明' : '未通过原因' }}：</strong>{{ item.reason }}
                </p>
                <ul v-if="item.evidence.length" class="evidence-list small">
                  <li v-for="(evidence, index) in item.evidence" :key="index">{{ formatEvidence(evidence) }}</li>
                </ul>
                <p class="tiny muted" style="margin: 0.45rem 0 0">
                  验收版本 · <span class="mono">{{ item.planVersionId.slice(0, 12) }}…</span>
                </p>
              </li>
            </ul>
            <EmptyState
              v-else
              title="还没有阶段验收记录"
              description="当阶段进入 PENDING_ACCEPTANCE 后，你可以在这里独立记录 PASS / FAIL。"
            />
          </section>

          <section v-if="!isRemoved && phase.status === 'ACCEPTED'" class="card card-pad reopen-card">
            <h2 class="section-title">需要重新执行这个阶段？</h2>
            <p class="small muted">
              重新打开已验收阶段属于正式计划变更，不能通过普通状态按钮完成。系统会保存当前及后续阶段的暂停前状态，原验收记录保留；重新验收通过后，后续阶段才恢复原适用状态。
            </p>
            <button type="button" class="btn btn-secondary" style="margin-top: 0.8rem" @click="openReopen">
              <RotateCcw :size="16" aria-hidden="true" />前往 Working Plan 发起重新打开
            </button>
          </section>
        </aside>
      </div>
    </template>

    <AcceptanceModal
      v-if="phase"
      :open="acceptanceOpen && !isRemoved"
      target-type="phase"
      :target-id="phase.id"
      :target-name="phase.name"
      :criteria="phase.acceptanceCriteria"
      :required-evidence="phase.requiredEvidence"
      @close="acceptanceOpen = false"
      @accepted="handleAccepted"
    />

    <ConfirmDialog
      :open="deleteOpen"
      title="软删除这个阶段？"
      :message="deleteMessage"
      confirm-label="软删除阶段"
      tone="danger"
      :loading="deleting"
      @cancel="deleteOpen = false"
      @confirm="softDelete"
    />
  </div>
</template>

<style scoped>
.back-link {
  display: inline-flex;
  align-items: center;
  gap: 0.35rem;
  align-self: flex-start;
  font-size: 0.85rem;
  font-weight: 650;
  color: var(--color-muted-foreground);
}

.error-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 0.5rem;
}

.phase-breadcrumb {
  margin-bottom: 0.35rem;
}

.phase-header {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 1rem;
}

.phase-header-main {
  flex: 1 1 24rem;
  min-width: 0;
}

.phase-header-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 0.45rem;
  justify-content: flex-end;
}

.phase-summary-grid {
  display: grid;
  grid-template-columns: minmax(0, 1.4fr) minmax(16rem, 0.8fr);
  gap: 1rem;
}

.preline {
  margin: 0;
  white-space: pre-line;
  line-height: 1.7;
  overflow-wrap: anywhere;
}

.mini-kv {
  display: flex;
  flex-direction: column;
  gap: 0.65rem;
  margin: 0;
}

.mini-kv > div {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 0.75rem;
  flex-wrap: wrap;
}

.mini-kv dt {
  color: var(--color-muted-foreground);
  font-size: 0.8rem;
}

.mini-kv dd {
  margin: 0;
  font-size: 0.84rem;
  text-align: right;
  overflow-wrap: anywhere;
}

.criteria-columns {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 1.25rem;
}

.criteria-columns h3 {
  margin: 0 0 0.45rem;
  font-size: 0.86rem;
  color: var(--color-primary-dark);
}

.standard-list {
  margin: 0;
  padding-left: 1.2rem;
  display: flex;
  flex-direction: column;
  gap: 0.3rem;
  font-size: 0.88rem;
  overflow-wrap: anywhere;
}

.evidence-list li::marker {
  color: var(--color-accent-strong);
}

.task-row {
  display: flex;
  align-items: center;
  gap: 0.8rem;
  flex-wrap: wrap;
  padding: 0.8rem 0;
  border-bottom: 1px solid var(--color-border);
}

.task-row:last-child {
  border-bottom: 0;
  padding-bottom: 0;
}

.task-name {
  font-weight: 700;
  color: var(--color-primary-dark);
  overflow-wrap: anywhere;
}

.acceptance-history {
  padding: 0.8rem;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-md);
}

.acceptance-history p {
  overflow-wrap: anywhere;
}

.evidence-list {
  margin: 0.5rem 0 0;
  padding-left: 1.2rem;
  color: var(--color-muted-foreground);
  overflow-wrap: anywhere;
}

.reopen-card {
  border-top: 3px solid var(--color-accent);
}

.reopen-card p {
  margin: 0.55rem 0 0;
  line-height: 1.65;
}

.spin {
  animation: spin 0.8s linear infinite;
}

@keyframes spin {
  to {
    transform: rotate(360deg);
  }
}

@media (max-width: 900px) {
  .phase-summary-grid {
    grid-template-columns: minmax(0, 1fr);
  }
}

@media (max-width: 620px) {
  .criteria-columns {
    grid-template-columns: minmax(0, 1fr);
  }

  .phase-header-actions {
    justify-content: flex-start;
    width: 100%;
  }
}
</style>

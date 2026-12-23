<script setup lang="ts">
import { computed, onBeforeUnmount, reactive, ref, watch } from 'vue'
import { RouterLink, useRoute } from 'vue-router'
import {
  ArrowLeft,
  ArrowRight,
  CalendarClock,
  Check,
  FilePenLine,
  ListChecks,
  LoaderCircle,
  Pause,
  Play,
  Plus,
  RotateCcw,
  ShieldAlert,
  Target,
  Trash2,
  XCircle,
} from 'lucide-vue-next'
import { PRIORITIES, type TaskStatus } from '@actionos/shared'
import { api, ApiError, errorMessage, newRequestKey } from '../../shared/api/client'
import type {
  ExecutionRecordItem,
  Feedback,
  Pagination,
  TaskDetail,
} from '../../shared/api/types'
import ConfirmDialog from '../../shared/components/ConfirmDialog.vue'
import ContextBreadcrumb from '../../shared/components/ContextBreadcrumb.vue'
import EmptyState from '../../shared/components/EmptyState.vue'
import ErrorBlock from '../../shared/components/ErrorBlock.vue'
import LoadingBlock from '../../shared/components/LoadingBlock.vue'
import ResultBadge from '../../shared/components/ResultBadge.vue'
import StatusBadge from '../../shared/components/StatusBadge.vue'
import { useAppStore } from '../../stores/app'
import {
  formatDate,
  formatDateTime,
  goalStatusLabel,
  phaseStatusLabel,
  priorityLabel,
  recordStatusLabel,
  taskStatusLabel,
} from '../../shared/utils/format'
import { routes } from '../../shared/utils/routes'
import ExecutionConfirmModal from '../records/ExecutionConfirmModal.vue'
import FeedbackModal from '../records/FeedbackModal.vue'
import ManualRecordModal from '../records/ManualRecordModal.vue'

const HISTORY_PAGE_SIZE = 20

interface BreadcrumbItem {
  label: string
  to?: string
}

function createPagination(page = 1): Pagination {
  return { page, pageSize: HISTORY_PAGE_SIZE, total: 0, totalPages: 1 }
}

const route = useRoute()
const app = useAppStore()
const taskId = computed(() => String(route.params.taskId))

// 任务详情
const task = ref<TaskDetail | null>(null)
const detailLoading = ref(true)
const detailError = ref('')

// 执行记录历史（独立分页）
const records = ref<ExecutionRecordItem[]>([])
const recordsLoading = ref(false)
const recordsError = ref('')
const recordsPage = ref(1)
const recordsPagination = ref<Pagination>(createPagination())

// 待确认数量（独立请求，使用分页接口的 pagination.total）
const pendingTotal = ref<number | null>(null)
const pendingLoading = ref(false)
const pendingError = ref('')

// 反馈历史（独立分页）
const feedbacks = ref<Feedback[]>([])
const feedbackLoading = ref(false)
const feedbackError = ref('')
const feedbackPage = ref(1)
const feedbackPagination = ref<Pagination>(createPagination())

// 页面操作状态
const busy = ref('')
const confirmDialog = ref<null | { title: string; message: string; label: string; tone: 'primary' | 'danger'; action: () => Promise<void> | void }>(null)
const confirmBusy = ref(false)
const scheduleKey = ref('')
const scheduleForm = reactive({ plannedDate: '', plannedTime: '', estimatedDuration: '' as string | number })
const runtimeForm = reactive({ priority: 'MEDIUM' as 'HIGH' | 'MEDIUM' | 'LOW', estimatedDuration: '' as string | number })
const runtimeSaving = ref(false)
const confirmRecordOpen = ref(false)
const activeRecord = ref<ExecutionRecordItem | null>(null)
const manualOpen = ref(false)
const feedbackOpen = ref(false)
const feedbackEditing = ref<Feedback | null>(null)

// 请求竞态与卸载保护
let disposed = false
let detailSequence = 0
let recordsSequence = 0
let pendingSequence = 0
let feedbackSequence = 0
let detailController: AbortController | null = null
let recordsController: AbortController | null = null
let pendingController: AbortController | null = null
let feedbackController: AbortController | null = null

function abortController(controller: AbortController | null) {
  if (controller) controller.abort()
}

const isDeleted = computed(() => Boolean(task.value?.deletedAt))
const isRemoved = computed(() => Boolean(task.value?.removedFromPlanAt))
const canAct = computed(() => Boolean(task.value && !isDeleted.value && !isRemoved.value))
const goalDeleted = computed(() => Boolean(task.value?.goal.deletedAt))
const phaseDeleted = computed(() => Boolean(task.value?.phase?.deletedAt))
const canOpenPhase = computed(() => !goalDeleted.value && !phaseDeleted.value)
const breadcrumbItems = computed<BreadcrumbItem[]>(() => {
  const current = task.value
  if (!current) return []
  const items: BreadcrumbItem[] = [
    { label: '任务中心', to: routes.tasks() },
    goalDeleted.value
      ? { label: current.goal.title }
      : { label: current.goal.title, to: routes.goalDetail(current.goalId) },
  ]
  if (current.phase) {
    items.push(
      canOpenPhase.value
        ? { label: current.phase.name, to: routes.phaseDetail(current.goalId, current.phase.id) }
        : { label: current.phase.name },
    )
  }
  items.push({ label: current.title })
  return items
})
const lifecycle = computed(() => {
  const status = task.value?.status
  return {
    start: canAct.value && status === 'TODO',
    pause: canAct.value && status === 'IN_PROGRESS',
    resume: canAct.value && status === 'PAUSED',
    reset: canAct.value && status === 'PAUSED',
    complete: canAct.value && status === 'IN_PROGRESS',
    cancel: canAct.value && ['TODO', 'IN_PROGRESS', 'PAUSED'].includes(status ?? ''),
  }
})
const canSchedule = computed(
  () =>
    Boolean(task.value) &&
    canAct.value &&
    task.value?.status !== 'COMPLETED' &&
    task.value?.status !== 'CANCELLED',
)
const scheduleBlockedReason = computed(() => {
  if (!task.value) return '当前任务状态不允许创建新的日常安排。'
  if (isDeleted.value) return '已软删除的任务不能创建新的日常安排；恢复后可继续。'
  if (isRemoved.value) return '已移出当前计划的任务不能创建新的日常安排；请先通过 Working Plan 重新加入。'
  if (task.value.status === 'COMPLETED') return '已完成的任务不能创建新的日常安排。'
  if (task.value.status === 'CANCELLED') return '已取消的任务不能创建新的日常安排。'
  return '当前任务状态不允许创建新的日常安排。'
})
const recordsPaginationText = computed(
  () => `第 ${recordsPagination.value.page} / ${recordsPagination.value.totalPages} 页 · 共 ${recordsPagination.value.total} 项`,
)
const feedbackPaginationText = computed(
  () => `第 ${feedbackPagination.value.page} / ${feedbackPagination.value.totalPages} 页 · 共 ${feedbackPagination.value.total} 项`,
)
const recordsBatchLink = computed(() => {
  const id = task.value?.id
  if (!id) return routes.records()
  return `${routes.records()}?${new URLSearchParams({ taskId: id, batch: '1' }).toString()}`
})

function requirePagination(pagination: Pagination | undefined): Pagination {
  if (!pagination) throw new Error('响应缺少分页信息，无法确定历史记录总数。')
  return pagination
}

function buildRecordsPath(
  id: string,
  params: { page: number; pageSize: number; status?: 'PENDING' },
): string {
  const search = new URLSearchParams({
    page: String(params.page),
    pageSize: String(params.pageSize),
    sortBy: 'recordDate',
    sortOrder: 'desc',
  })
  if (params.status) search.set('status', params.status)
  return `/tasks/${encodeURIComponent(id)}/execution-records?${search.toString()}`
}

function buildFeedbackPath(id: string, page: number): string {
  const search = new URLSearchParams({
    taskId: id,
    page: String(page),
    pageSize: String(HISTORY_PAGE_SIZE),
  })
  return `/feedback?${search.toString()}`
}

function resetDetailState() {
  detailSequence += 1
  abortController(detailController)
  detailController = null
  task.value = null
  detailLoading.value = false
  detailError.value = ''
  scheduleForm.plannedDate = ''
  scheduleForm.plannedTime = ''
  scheduleForm.estimatedDuration = ''
  runtimeForm.priority = 'MEDIUM'
  runtimeForm.estimatedDuration = ''
  scheduleKey.value = ''
  busy.value = ''
  confirmDialog.value = null
  confirmBusy.value = false
  runtimeSaving.value = false
  confirmRecordOpen.value = false
  activeRecord.value = null
  manualOpen.value = false
  feedbackOpen.value = false
  feedbackEditing.value = null
}

function resetRecordsState() {
  recordsSequence += 1
  abortController(recordsController)
  recordsController = null
  records.value = []
  recordsLoading.value = false
  recordsError.value = ''
  recordsPage.value = 1
  recordsPagination.value = createPagination()
  pendingSequence += 1
  abortController(pendingController)
  pendingController = null
  pendingTotal.value = null
  pendingLoading.value = false
  pendingError.value = ''
}

function resetFeedbackState() {
  feedbackSequence += 1
  abortController(feedbackController)
  feedbackController = null
  feedbacks.value = []
  feedbackLoading.value = false
  feedbackError.value = ''
  feedbackPage.value = 1
  feedbackPagination.value = createPagination()
}

function resetForTaskChange() {
  resetDetailState()
  resetRecordsState()
  resetFeedbackState()
}

async function loadTask() {
  const requestedTaskId = taskId.value
  const sequence = ++detailSequence
  abortController(detailController)
  const controller = new AbortController()
  detailController = controller
  detailLoading.value = true
  detailError.value = ''
  try {
    const result = await api.get<TaskDetail>(
      `/tasks/${encodeURIComponent(requestedTaskId)}?includeHistory=false`,
      { signal: controller.signal },
    )
    if (disposed || sequence !== detailSequence || requestedTaskId !== taskId.value) return
    task.value = result.data
    scheduleForm.plannedDate = result.data.plannedDate ?? app.today
    scheduleForm.plannedTime = result.data.plannedTime ?? ''
    scheduleForm.estimatedDuration = result.data.estimatedDuration ?? ''
    runtimeForm.priority = result.data.priority
    runtimeForm.estimatedDuration = result.data.estimatedDuration ?? ''
    scheduleKey.value = ''
  } catch (e) {
    if (disposed || sequence !== detailSequence || requestedTaskId !== taskId.value) return
    detailError.value = errorMessage(e)
  } finally {
    if (!disposed && sequence === detailSequence && requestedTaskId === taskId.value) {
      detailLoading.value = false
    }
  }
}

async function loadRecords(page = recordsPage.value) {
  const requestedTaskId = taskId.value
  const sequence = ++recordsSequence
  abortController(recordsController)
  const controller = new AbortController()
  recordsController = controller
  recordsLoading.value = true
  recordsError.value = ''
  recordsPage.value = page
  recordsPagination.value = { ...recordsPagination.value, page }
  records.value = []
  try {
    const result = await api.get<ExecutionRecordItem[]>(
      buildRecordsPath(requestedTaskId, { page, pageSize: HISTORY_PAGE_SIZE }),
      { signal: controller.signal },
    )
    if (disposed || sequence !== recordsSequence || requestedTaskId !== taskId.value) return
    const pagination = requirePagination(result.meta.pagination)
    records.value = result.data
    recordsPagination.value = pagination
    recordsPage.value = pagination.page
  } catch (e) {
    if (disposed || sequence !== recordsSequence || requestedTaskId !== taskId.value) return
    recordsError.value = errorMessage(e)
  } finally {
    if (!disposed && sequence === recordsSequence && requestedTaskId === taskId.value) {
      recordsLoading.value = false
    }
  }
}

async function loadPendingCount() {
  const requestedTaskId = taskId.value
  const sequence = ++pendingSequence
  abortController(pendingController)
  const controller = new AbortController()
  pendingController = controller
  pendingLoading.value = true
  pendingError.value = ''
  try {
    const result = await api.get<ExecutionRecordItem[]>(
      buildRecordsPath(requestedTaskId, { page: 1, pageSize: 1, status: 'PENDING' }),
      { signal: controller.signal },
    )
    if (disposed || sequence !== pendingSequence || requestedTaskId !== taskId.value) return
    const pagination = requirePagination(result.meta.pagination)
    pendingTotal.value = pagination.total
  } catch (e) {
    if (disposed || sequence !== pendingSequence || requestedTaskId !== taskId.value) return
    pendingError.value = errorMessage(e)
    pendingTotal.value = null
  } finally {
    if (!disposed && sequence === pendingSequence && requestedTaskId === taskId.value) {
      pendingLoading.value = false
    }
  }
}

async function loadFeedbacks(page = feedbackPage.value) {
  const requestedTaskId = taskId.value
  const sequence = ++feedbackSequence
  abortController(feedbackController)
  const controller = new AbortController()
  feedbackController = controller
  feedbackLoading.value = true
  feedbackError.value = ''
  feedbackPage.value = page
  feedbackPagination.value = { ...feedbackPagination.value, page }
  feedbacks.value = []
  try {
    const result = await api.get<Feedback[]>(buildFeedbackPath(requestedTaskId, page), {
      signal: controller.signal,
    })
    if (disposed || sequence !== feedbackSequence || requestedTaskId !== taskId.value) return
    const pagination = requirePagination(result.meta.pagination)
    feedbacks.value = result.data
    feedbackPagination.value = pagination
    feedbackPage.value = pagination.page
  } catch (e) {
    if (disposed || sequence !== feedbackSequence || requestedTaskId !== taskId.value) return
    feedbackError.value = errorMessage(e)
  } finally {
    if (!disposed && sequence === feedbackSequence && requestedTaskId === taskId.value) {
      feedbackLoading.value = false
    }
  }
}

function retryDetail() {
  void loadTask()
}

function retryRecords() {
  void loadRecords(recordsPage.value)
}

function retryPending() {
  void loadPendingCount()
}

function retryFeedbacks() {
  void loadFeedbacks(feedbackPage.value)
}

function goRecordsPage(page: number) {
  if (page < 1 || page > recordsPagination.value.totalPages) return
  if (page === recordsPage.value) return
  void loadRecords(page)
}

function goFeedbackPage(page: number) {
  if (page < 1 || page > feedbackPagination.value.totalPages) return
  if (page === feedbackPage.value) return
  void loadFeedbacks(page)
}

function refreshExecutionRegion() {
  void loadRecords(recordsPage.value)
  void loadPendingCount()
}

function handleRecordConfirmed() {
  refreshExecutionRegion()
}

function handleFeedbackSaved() {
  feedbackPage.value = 1
  void loadFeedbacks(1)
}

async function saveRuntime() {
  if (!task.value || runtimeSaving.value) return
  runtimeSaving.value = true
  try {
    await api.patch(`/tasks/${encodeURIComponent(taskId.value)}/runtime`, {
      priority: runtimeForm.priority,
      estimatedDuration: runtimeForm.estimatedDuration === '' ? null : Number(runtimeForm.estimatedDuration),
    })
    app.notify('任务日常运行时属性已更新；没有产生新的正式计划版本。', 'success')
    await loadTask()
  } catch (e) {
    app.notify(errorMessage(e), 'error')
  } finally {
    runtimeSaving.value = false
  }
}

async function submitSchedule() {
  if (!task.value || busy.value || !canSchedule.value) return
  if (!scheduleForm.plannedDate) {
    app.notify('请选择要安排的日期。', 'error')
    return
  }
  if (!scheduleKey.value) scheduleKey.value = newRequestKey('schedule')
  busy.value = 'schedule'
  try {
    const response = await api.put<{ replayed: boolean }>(
      `/tasks/${encodeURIComponent(taskId.value)}/schedule`,
      {
        plannedDate: scheduleForm.plannedDate,
        plannedTime: scheduleForm.plannedTime || null,
        estimatedDuration: scheduleForm.estimatedDuration === '' ? null : Number(scheduleForm.estimatedDuration),
      },
      { headers: { 'Idempotency-Key': scheduleKey.value } },
    )
    app.notify(response.data.replayed ? '相同安排请求已处理过，本次返回原有记录，没有重复创建。' : '已创建一条新的 PENDING 执行记录；旧记录保持不变。', 'success')
    await Promise.all([loadTask(), loadRecords(recordsPage.value), loadPendingCount()])
  } catch (e) {
    app.notify(errorMessage(e), 'error')
    if (e instanceof ApiError && e.code === 'IDEMPOTENCY_KEY_CONFLICT') scheduleKey.value = ''
  } finally {
    busy.value = ''
  }
}

async function directAction(action: 'START' | 'PAUSE' | 'RESUME' | 'RESET') {
  if (!task.value || busy.value) return
  busy.value = action
  try {
    await api.post(`/tasks/${encodeURIComponent(taskId.value)}/actions`, { action })
    const copy = { START: '任务已开始执行。', PAUSE: '任务已暂停。', RESUME: '任务已恢复为进行中。', RESET: '任务已明确重置为待开始。' }[action]
    app.notify(copy, 'success')
    await loadTask()
  } catch (e) {
    app.notify(errorMessage(e), 'error')
  } finally {
    busy.value = ''
  }
}

function askComplete() {
  if (!task.value) return
  confirmDialog.value = {
    title: '确认任务整体完成标准已满足？',
    message: `请依据任务自己的整体完成标准作出判断，而不是依据单次执行达到 100% 或执行次数：\n\n${task.value.completionCriteria.map((item) => `• ${item}`).join('\n')}\n\n确认后 Task 生命周期变为 COMPLETED；单次执行记录和阶段验收事实不会自动改变。`,
    label: '确认任务完成',
    tone: 'primary',
    action: async () => {
      await api.post(`/tasks/${encodeURIComponent(taskId.value)}/actions`, { action: 'COMPLETE' })
      app.notify('任务已完成。阶段需要独立验收；单次执行 100% 不会自动完成 Task。', 'success')
      await loadTask()
    },
  }
}

function askCancel() {
  if (!task.value) return
  confirmDialog.value = {
    title: '取消这个任务？',
    message: `将把任务「${task.value.title}」的生命周期状态设为 CANCELLED。\n取消表示不再继续执行，不等同于软删除，也不等同于从当前计划移出。历史执行记录、快照与反馈继续保留；已取消任务不能再开始、安排新的行动，也不会作为正常待执行任务。`,
    label: '确认取消任务',
    tone: 'danger',
    action: async () => {
      await api.post(`/tasks/${encodeURIComponent(taskId.value)}/actions`, { action: 'CANCEL' })
      app.notify('任务已取消。历史执行记录与反馈保持不变。', 'success')
      await loadTask()
    },
  }
}

function askDelete() {
  if (!task.value) return
  confirmDialog.value = {
    title: '软删除这个任务？',
    message: `将软删除任务「${task.value.title}」。\n它只会设置 deletedAt：不会删除 ExecutionRecord、Feedback 或历史 taskSnapshot，不自动将任务从正式计划移出，也不改变生命周期状态。软删除后不会出现在正常执行推荐中，可从已删除视图恢复。`,
    label: '软删除任务',
    tone: 'danger',
    action: async () => {
      await api.delete(`/tasks/${encodeURIComponent(taskId.value)}`)
      app.notify('任务已软删除，可恢复；历史执行事实、反馈与任务快照保持不变。', 'success')
      await loadTask()
    },
  }
}

async function restoreTask() {
  if (busy.value) return
  busy.value = 'restore'
  try {
    await api.post(`/tasks/${encodeURIComponent(taskId.value)}/restore`, {})
    app.notify('任务已恢复；不会自动修改它的计划归属或生命周期状态。', 'success')
    await loadTask()
  } catch (e) {
    app.notify(errorMessage(e), 'error')
  } finally {
    busy.value = ''
  }
}

async function runConfirm() {
  if (!confirmDialog.value || confirmBusy.value) return
  confirmBusy.value = true
  try {
    await confirmDialog.value.action()
    confirmDialog.value = null
  } catch (e) {
    app.notify(errorMessage(e), 'error')
  } finally {
    confirmBusy.value = false
  }
}

function openConfirmRecord(record: ExecutionRecordItem) {
  activeRecord.value = record
  confirmRecordOpen.value = true
}

function openFeedback(feedback: Feedback | null = null) {
  feedbackEditing.value = feedback
  feedbackOpen.value = true
}

function actionLabel(status: TaskStatus): string {
  return taskStatusLabel(status)
}

watch(
  taskId,
  (next, previous) => {
    if (next === previous) return
    resetForTaskChange()
    void loadTask()
    void loadRecords(1)
    void loadPendingCount()
    void loadFeedbacks(1)
  },
  { immediate: true },
)

onBeforeUnmount(() => {
  disposed = true
  detailSequence += 1
  recordsSequence += 1
  pendingSequence += 1
  feedbackSequence += 1
  abortController(detailController)
  abortController(recordsController)
  abortController(pendingController)
  abortController(feedbackController)
  detailController = null
  recordsController = null
  pendingController = null
  feedbackController = null
})
</script>

<template>
  <div class="page task-detail-page">
    <RouterLink :to="routes.tasks()" class="back-link"><ArrowLeft :size="16" aria-hidden="true" />返回任务列表</RouterLink>

    <ErrorBlock v-if="detailError && !task" :message="detailError" title="任务详情加载失败" @retry="retryDetail" />
    <section v-else-if="detailLoading && !task" class="card card-pad"><LoadingBlock :rows="5" label="正在读取任务详情" /></section>
    <template v-else-if="task">
      <ContextBreadcrumb :items="breadcrumbItems" class="task-breadcrumb" data-testid="task-breadcrumb" />

      <div v-if="detailError" class="alert alert-danger detail-error" role="alert">
        <span>任务详情刷新失败：{{ detailError }}</span>
        <button type="button" class="btn btn-sm btn-secondary" @click="retryDetail">重新加载任务详情</button>
      </div>

      <header class="task-header">
        <div class="task-header-main">
          <div class="badge-row">
            <StatusBadge :status="task.status" :label="taskStatusLabel(task.status)" />
            <span class="badge badge-neutral">{{ priorityLabel(task.priority) }}优先级</span>
            <span v-if="task.removedFromPlanAt" class="badge badge-warning">已移出当前计划</span>
            <span v-if="task.deletedAt" class="badge badge-danger">已软删除 · 可恢复</span>
          </div>
          <p class="eyebrow" style="margin-top: 0.8rem">Task / 任务详情</p>
          <h1 class="page-title">{{ task.title }}</h1>
          <div class="task-header-links">
            <RouterLink v-if="!goalDeleted" :to="routes.goalDetail(task.goalId)"><Target :size="15" aria-hidden="true" />{{ task.goal.title }}</RouterLink>
            <span v-else class="deleted-link"><Target :size="15" aria-hidden="true" />{{ task.goal.title }}<span class="badge badge-danger">目标已删除</span></span>
            <template v-if="task.phase">
              <RouterLink v-if="canOpenPhase" :to="routes.phaseDetail(task.goalId, task.phase.id)"><ListChecks :size="15" aria-hidden="true" />{{ task.phase.sequence }} · {{ task.phase.name }}</RouterLink>
              <span v-else class="deleted-link"><ListChecks :size="15" aria-hidden="true" />{{ task.phase.sequence }} · {{ task.phase.name }}<span class="badge badge-danger">{{ phaseDeleted ? '阶段已删除' : '目标已删除' }}</span></span>
            </template>
            <span v-else>无阶段任务</span>
            <span class="mono tiny">ID {{ task.id }}</span>
          </div>
        </div>
        <div class="task-header-actions">
          <RouterLink v-if="!goalDeleted" :to="routes.goalPlan(task.goalId)" class="btn btn-secondary"><FilePenLine :size="16" aria-hidden="true" />在 Working Plan 中修改定义</RouterLink>
          <span v-else class="help">所属目标已软删除，无法进入 Working Plan 修改定义。</span>
          <button v-if="task.deletedAt" type="button" class="btn btn-primary" :disabled="Boolean(busy)" @click="restoreTask"><LoaderCircle v-if="busy === 'restore'" :size="16" class="spin" aria-hidden="true" /><RotateCcw v-else :size="16" aria-hidden="true" />恢复任务</button>
          <button v-else type="button" class="btn btn-ghost danger-text" @click="askDelete"><Trash2 :size="16" aria-hidden="true" />软删除任务</button>
        </div>
      </header>

      <div v-if="isDeleted" class="alert alert-danger">这个任务已被软删除。它不会出现在正常的今日行动推荐中；历史执行记录、反馈和快照仍然保留。你可以使用页面右上角的「恢复任务」回到原实体。</div>
      <div v-if="isRemoved" class="alert alert-warning">这个任务已从当前正式计划移出：它不再出现在当前待执行列表，也不能根据当前计划创建新安排；已有 PENDING 执行记录仍然保留，不会自动变为未执行。重新加入必须通过 Working Plan 正式提交并继续使用原 Task ID。</div>

      <div class="task-detail-grid">
        <div class="stack-lg">
          <section class="card card-pad">
            <div class="section-heading">
              <div><h2 class="section-title">任务定义</h2><p class="section-kicker">正式定义只能通过所属目标的 Working Plan 修改；修改不会重写历史快照。</p></div>
            </div>
            <p v-if="task.description" class="task-description">{{ task.description }}</p>
            <p v-else class="help">没有填写任务内容。</p>
            <div class="criteria-block">
              <h3>整体完成标准</h3>
              <ul class="criteria-list"><li v-for="(item, index) in task.completionCriteria" :key="index">{{ item }}</li></ul>
              <p class="help">只有你确认整体完成标准已经满足，任务才会进入 COMPLETED。</p>
            </div>
            <div class="standard-grid">
              <div class="standard-card"><span>30% · 最小有效执行</span><p>{{ task.execution30 }}</p></div>
              <div class="standard-card"><span>60% · 正常执行</span><p>{{ task.execution60 }}</p></div>
              <div class="standard-card"><span>100% · 超额执行</span><p>{{ task.execution100 }}</p></div>
            </div>
            <p class="help">单次执行达到 100% 只表示达到这次执行标准，不会自动改变 Task 生命周期，也不会自动通过所属 Phase。</p>
          </section>

          <section class="card card-pad">
            <div class="section-heading">
              <div><h2 class="section-title">所属关系</h2><p class="section-kicker">Task 必须属于 Goal；如果关联 Phase，必须属于同一个 Goal。</p></div>
            </div>
            <dl class="relationship-list">
              <div>
                <dt>目标</dt>
                <dd>
                  <template v-if="!goalDeleted"><RouterLink :to="routes.goalDetail(task.goalId)">{{ task.goal.title }}</RouterLink></template>
                  <template v-else><span>{{ task.goal.title }}</span> <span class="badge badge-danger">目标已删除</span></template>
                  <StatusBadge :status="task.goal.status" :label="goalStatusLabel(task.goal.status)" />
                </dd>
              </div>
              <div>
                <dt>阶段</dt>
                <dd>
                  <template v-if="task.phase">
                    <template v-if="canOpenPhase"><RouterLink :to="routes.phaseDetail(task.goalId, task.phase.id)">{{ task.phase.name }}</RouterLink></template>
                    <template v-else><span>{{ task.phase.name }}</span> <span class="badge badge-danger">{{ phaseDeleted ? '阶段已删除' : '目标已删除' }}</span></template>
                    <StatusBadge :status="task.phase.status" :label="phaseStatusLabel(task.phase.status)" />
                  </template>
                  <template v-else>无阶段</template>
                </dd>
              </div>
              <div><dt>当前计划归属</dt><dd>{{ task.removedFromPlanAt ? `已于 ${formatDateTime(task.removedFromPlanAt)} 移出` : '属于当前正式计划' }}</dd></div>
              <div><dt>软删除</dt><dd>{{ task.deletedAt ? `已于 ${formatDateTime(task.deletedAt)} 软删除` : '未删除' }}</dd></div>
              <div><dt>任务 ID</dt><dd class="mono small">{{ task.id }}</dd></div>
            </dl>
            <div class="dependency-block">
              <h3>前置依赖</h3>
              <ul v-if="task.dependencies.length" class="dependency-list">
                <li v-for="dependency in task.dependencies" :key="dependency.id"><RouterLink :to="routes.taskDetail(dependency.id)">{{ dependency.title }}</RouterLink><StatusBadge v-if="dependency.status" :status="dependency.status" :label="taskStatusLabel(dependency.status)" /><span v-if="dependency.removedFromPlanAt" class="badge badge-neutral">已移出计划</span></li>
              </ul>
              <p v-else class="help">没有前置任务依赖。</p>
              <template v-if="task.dependents.length">
                <h3 style="margin-top: 0.7rem">依赖当前任务的下游</h3>
                <ul class="dependency-list"><li v-for="dependent in task.dependents" :key="dependent.id"><RouterLink :to="routes.taskDetail(dependent.id)">{{ dependent.title }}</RouterLink><StatusBadge v-if="dependent.status" :status="dependent.status" :label="taskStatusLabel(dependent.status)" /></li></ul>
              </template>
            </div>
          </section>

          <section class="card card-pad">
            <div class="section-heading">
              <div><h2 class="section-title">执行历史</h2><p class="section-kicker">执行事实独立保存；每条 PENDING 都必须由你确认，不能静默改期或覆盖。</p></div>
              <button type="button" class="btn btn-secondary btn-sm" :disabled="isDeleted" @click="manualOpen = true"><Plus :size="15" aria-hidden="true" />手动补录历史执行</button>
            </div>

            <p v-if="pendingError" class="pending-error small" role="alert">
              待确认数量加载失败：{{ pendingError }}
              <button type="button" class="text-link tiny" @click="retryPending">重试待确认数量</button>
            </p>
            <p v-else-if="pendingLoading && pendingTotal === null" class="help">正在统计待确认数量…</p>
            <div v-else-if="pendingTotal !== null && pendingTotal > 0" class="notice-bar" style="margin-bottom: 0.8rem" data-testid="pending-notice">
              <span>有 {{ pendingTotal }} 条 PENDING 记录尚未确认。创建新安排会保留旧记录，不会修改它们的原计划日期。</span>
              <RouterLink :to="recordsBatchLink" class="btn btn-sm btn-secondary">同任务跨日期批量确认</RouterLink>
            </div>

            <ErrorBlock v-if="recordsError" :message="recordsError" title="执行记录加载失败" @retry="retryRecords" />
            <LoadingBlock v-else-if="recordsLoading" :rows="3" label="正在加载执行记录" />
            <template v-else>
              <ul v-if="records.length" class="list-reset stack">
                <li v-for="record in records" :key="record.id" class="execution-row">
                  <div class="grow">
                    <div class="row" style="flex-wrap: wrap">
                      <span class="execution-title-line"><RouterLink :to="routes.recordDetail(record.id)" class="execution-title">{{ formatDate(record.recordDate) }} · </RouterLink><ResultBadge :result="record.result" /></span>
                      <span class="badge" :class="record.status === 'PENDING' ? 'badge-pending' : 'badge-neutral'">{{ recordStatusLabel(record.status) }}</span>
                      <span v-if="record.source === 'MANUAL'" class="badge badge-info">手动补录</span>
                    </div>
                    <div class="meta-line">
                      <span>原计划 {{ record.plannedDate ? formatDate(record.plannedDate) : '不适用（手动补录）' }}</span>
                      <span>实际 {{ record.actualDate ? formatDate(record.actualDate) : '—' }}</span>
                      <span>创建于 {{ formatDateTime(record.createdAt) }}</span>
                    </div>
                    <p v-if="record.actualContent" class="small muted" style="margin: 0.4rem 0 0">{{ record.actualContent }}</p>
                    <p v-if="record.result === 0 && record.blocker" class="small" style="margin: 0.35rem 0 0"><strong>Blocker：</strong>{{ record.blocker }}</p>
                  </div>
                  <div class="cluster">
                    <button v-if="record.status === 'PENDING'" type="button" class="btn btn-primary btn-sm" @click="openConfirmRecord(record)"><Check :size="15" aria-hidden="true" />填写结果</button>
                    <RouterLink :to="routes.recordDetail(record.id)" class="btn btn-ghost btn-sm">查看详情<ArrowRight :size="14" aria-hidden="true" /></RouterLink>
                  </div>
                </li>
              </ul>
              <EmptyState v-else title="还没有执行记录" description="在右侧安排一个日期后，系统会自动为这次安排生成独立的 PENDING ExecutionRecord。">
                <span class="tiny muted">还没有安排时，不会因为日期过去而自动生成任何事实。</span>
              </EmptyState>
            </template>
            <nav v-if="!recordsError && recordsPagination.total > 0" class="pagination" aria-label="执行记录分页">
              <button type="button" class="btn btn-secondary btn-sm" :disabled="recordsPagination.page <= 1" @click="goRecordsPage(recordsPagination.page - 1)">上一页</button>
              <span class="pagination-info" aria-live="polite">{{ recordsPaginationText }}</span>
              <button type="button" class="btn btn-secondary btn-sm" :disabled="recordsPagination.page >= recordsPagination.totalPages" @click="goRecordsPage(recordsPagination.page + 1)">下一页</button>
            </nav>
          </section>

          <section class="card card-pad">
            <div class="section-heading">
              <div><h2 class="section-title">相关反馈</h2><p class="section-kicker">反馈与执行记录分开保存，可在记录详情中关联具体执行事实。</p></div>
              <button type="button" class="btn btn-secondary btn-sm" @click="openFeedback(null)"><Plus :size="15" aria-hidden="true" />添加反馈</button>
            </div>
            <ErrorBlock v-if="feedbackError" :message="feedbackError" title="反馈加载失败" @retry="retryFeedbacks" />
            <LoadingBlock v-else-if="feedbackLoading" :rows="2" label="正在加载反馈" />
            <template v-else>
              <ul v-if="feedbacks.length" class="list-reset stack">
                <li v-for="feedback in feedbacks" :key="feedback.id" class="feedback-card">
                  <div class="row between align-start">
                    <strong class="small">观察时间 {{ formatDateTime(feedback.observedAt) }}</strong>
                    <button type="button" class="text-link tiny" @click="openFeedback(feedback)">编辑反馈</button>
                  </div>
                  <p v-if="feedback.actualResult" class="small" style="margin: 0.4rem 0 0"><strong>实际结果：</strong>{{ feedback.actualResult }}</p>
                  <p v-if="feedback.problem" class="small" style="margin: 0.25rem 0 0"><strong>问题：</strong>{{ feedback.problem }}</p>
                  <p v-if="feedback.nextAction" class="small muted" style="margin: 0.25rem 0 0"><strong>下一步：</strong>{{ feedback.nextAction }}</p>
                  <p v-if="feedback.executionRecordId" class="small feedback-record-link" style="margin: 0.35rem 0 0">
                    <strong>关联执行记录：</strong>
                    <RouterLink :to="routes.recordDetail(feedback.executionRecordId)" class="mono small">{{ feedback.executionRecordId }}</RouterLink>
                  </p>
                </li>
              </ul>
              <p v-else class="help">还没有关联反馈。你可以在一次执行后单独记录复盘，不必立即调整正式计划。</p>
            </template>
            <nav v-if="!feedbackError && feedbackPagination.total > 0" class="pagination" aria-label="反馈分页">
              <button type="button" class="btn btn-secondary btn-sm" :disabled="feedbackPagination.page <= 1" @click="goFeedbackPage(feedbackPagination.page - 1)">上一页</button>
              <span class="pagination-info" aria-live="polite">{{ feedbackPaginationText }}</span>
              <button type="button" class="btn btn-secondary btn-sm" :disabled="feedbackPagination.page >= feedbackPagination.totalPages" @click="goFeedbackPage(feedbackPagination.page + 1)">下一页</button>
            </nav>
          </section>
        </div>

        <aside class="stack-lg">
          <section class="card card-pad">
            <h2 class="section-title" style="margin-bottom: 0.7rem">生命周期状态</h2>
            <div class="lifecycle-current">
              <span class="tiny muted">当前 Task 状态</span>
              <strong>{{ actionLabel(task.status) }}</strong>
              <StatusBadge :status="task.status" :label="taskStatusLabel(task.status)" />
            </div>
            <div v-if="canAct" class="lifecycle-actions">
              <button v-if="lifecycle.start" type="button" class="btn btn-primary" :disabled="Boolean(busy)" @click="directAction('START')"><LoaderCircle v-if="busy === 'START'" :size="16" class="spin" aria-hidden="true" /><Play v-else :size="16" aria-hidden="true" />开始执行</button>
              <button v-if="lifecycle.pause" type="button" class="btn btn-secondary" :disabled="Boolean(busy)" @click="directAction('PAUSE')"><LoaderCircle v-if="busy === 'PAUSE'" :size="16" class="spin" aria-hidden="true" /><Pause v-else :size="16" aria-hidden="true" />暂停任务</button>
              <button v-if="lifecycle.resume" type="button" class="btn btn-primary" :disabled="Boolean(busy)" @click="directAction('RESUME')"><LoaderCircle v-if="busy === 'RESUME'" :size="16" class="spin" aria-hidden="true" /><Play v-else :size="16" aria-hidden="true" />恢复执行</button>
              <button v-if="lifecycle.reset" type="button" class="btn btn-secondary" :disabled="Boolean(busy)" @click="directAction('RESET')"><RotateCcw :size="16" aria-hidden="true" />重置为待开始</button>
              <button v-if="lifecycle.complete" type="button" class="btn btn-accent" @click="askComplete"><Check :size="17" aria-hidden="true" />确认整体完成</button>
              <button v-if="lifecycle.cancel" type="button" class="btn btn-danger" @click="askCancel"><XCircle :size="16" aria-hidden="true" />取消任务</button>
            </div>
            <p v-else class="help" style="margin-top: 0.6rem">{{ isDeleted ? '已软删除的任务不能执行生命周期操作；恢复后可继续。' : isRemoved ? '已移出当前计划的任务不能执行生命周期操作；请先通过 Working Plan 重新加入。' : '当前状态没有可执行的普通生命周期操作。' }}</p>
            <p v-if="task.phase" class="help" style="margin-top: 0.65rem">任务还受到目标与阶段执行门禁约束：只有 Goal 为进行中、所属 Phase 为 ACTIVE 且前置依赖已完成时，才能开始、恢复或安排。</p>
          </section>

          <section class="card card-pad">
            <h2 class="section-title" style="margin-bottom: 0.7rem">日常运行属性</h2>
            <form class="stack" @submit.prevent="saveRuntime">
              <div class="field">
                <label class="label" for="task-runtime-priority">日常优先级</label>
                <select id="task-runtime-priority" v-model="runtimeForm.priority" class="select">
                  <option v-for="priority in PRIORITIES" :key="priority" :value="priority">{{ priorityLabel(priority) }}</option>
                </select>
              </div>
              <div class="field">
                <label class="label" for="task-runtime-duration">预计耗时（分钟）<span class="required-mark">选填</span></label>
                <input id="task-runtime-duration" v-model="runtimeForm.estimatedDuration" class="input" type="number" min="1" max="1440" placeholder="例如 30" />
              </div>
              <button type="submit" class="btn btn-secondary" :disabled="runtimeSaving || !canAct"><LoaderCircle v-if="runtimeSaving" :size="16" class="spin" aria-hidden="true" /><ShieldAlert v-else :size="16" aria-hidden="true" />保存运行属性</button>
              <p class="help">只修改优先级与预计耗时，不修改任务定义、生命周期或日期，不产生新版本。</p>
            </form>
            <dl class="runtime-facts">
              <div><dt>当前计划日期</dt><dd>{{ task.plannedDate ? formatDate(task.plannedDate) : '尚未安排' }}</dd></div>
              <div><dt>当前计划时间</dt><dd>{{ task.plannedTime ?? '未设置' }}</dd></div>
              <div><dt>上次更新</dt><dd>{{ formatDateTime(task.updatedAt) }}</dd></div>
            </dl>
          </section>

          <section class="card card-pad schedule-card">
            <h2 class="section-title" style="margin-bottom: 0.45rem">日常安排</h2>
            <p class="small muted">每次正式安排都会创建一条独立的 PENDING ExecutionRecord，并保存当时的 Task 定义快照和当前正式版本。重复提交同一个幂等请求不会重复创建记录。</p>
            <form class="stack" style="margin-top: 0.85rem" @submit.prevent="submitSchedule">
              <div class="field">
                <label class="label" for="schedule-date">计划日期<span class="required-mark">必填</span></label>
                <input id="schedule-date" v-model="scheduleForm.plannedDate" class="input" type="date" required @input="scheduleKey = ''" />
              </div>
              <div class="form-grid">
                <div class="field">
                  <label class="label" for="schedule-time">计划时间</label>
                  <input id="schedule-time" v-model="scheduleForm.plannedTime" class="input" type="time" @input="scheduleKey = ''" />
                </div>
                <div class="field">
                  <label class="label" for="schedule-duration">预计耗时（分钟）</label>
                  <input id="schedule-duration" v-model="scheduleForm.estimatedDuration" class="input" type="number" min="1" max="1440" placeholder="选填" @input="scheduleKey = ''" />
                </div>
              </div>
              <button type="submit" class="btn btn-primary btn-lg" :disabled="busy === 'schedule' || !canSchedule">
                <LoaderCircle v-if="busy === 'schedule'" :size="17" class="spin" aria-hidden="true" /><CalendarClock v-else :size="17" aria-hidden="true" />创建新的日常安排
              </button>
              <p class="help">不会直接修改旧的 PENDING 日期。若旧记录尚未确认，你可以先到行动记录中确认它；未执行则选择「未执行」，再创建新的安排。</p>
              <p v-if="!canSchedule" class="help danger-text">{{ scheduleBlockedReason }}</p>
            </form>
          </section>
        </aside>
      </div>
    </template>

    <ExecutionConfirmModal
      :open="confirmRecordOpen"
      :record="activeRecord"
      @close="confirmRecordOpen = false"
      @confirmed="handleRecordConfirmed"
      @conflict="handleRecordConfirmed"
    />
    <ManualRecordModal
      v-if="task"
      :open="manualOpen"
      :task-id="task.id"
      :task-title="task.title"
      @close="manualOpen = false"
      @created="refreshExecutionRegion"
    />
    <FeedbackModal
      v-if="task"
      :open="feedbackOpen"
      :goal-id="task.goalId"
      :task-id="task.id"
      :feedback="feedbackEditing"
      @close="feedbackOpen = false"
      @saved="handleFeedbackSaved"
    />
    <ConfirmDialog
      :open="Boolean(confirmDialog)"
      :title="confirmDialog?.title ?? ''"
      :message="confirmDialog?.message ?? ''"
      :confirm-label="confirmDialog?.label ?? '确认'"
      :tone="confirmDialog?.tone ?? 'primary'"
      :loading="confirmBusy"
      @cancel="confirmDialog = null"
      @confirm="runConfirm"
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

.detail-error {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 0.65rem;
}

.task-breadcrumb {
  margin-bottom: 0.35rem;
}

.task-header {
  display: flex;
  justify-content: space-between;
  align-items: flex-start;
  flex-wrap: wrap;
  gap: 1rem;
}

.task-header-main {
  flex: 1 1 26rem;
  min-width: 0;
}

.task-header-links {
  display: flex;
  flex-wrap: wrap;
  gap: 0.4rem 0.9rem;
  align-items: center;
  margin-top: 0.75rem;
  font-size: 0.82rem;
  color: var(--color-muted-foreground);
}

.task-header-links a,
.task-header-links span {
  display: inline-flex;
  align-items: center;
  gap: 0.3rem;
}

.deleted-link {
  flex-wrap: wrap;
}

.task-header-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 0.45rem;
  justify-content: flex-end;
  align-items: center;
}

.task-detail-grid {
  display: grid;
  grid-template-columns: minmax(0, 1.55fr) minmax(19rem, 0.78fr);
  gap: 1.25rem;
  align-items: start;
}

.task-description {
  margin: 0 0 0.8rem;
  line-height: 1.7;
  white-space: pre-line;
}

.criteria-block {
  padding: 0.9rem;
  border-radius: var(--radius-md);
  background: var(--color-surface-soft);
  border: 1px solid var(--color-border);
}

.criteria-block h3,
.dependency-block h3 {
  margin: 0 0 0.4rem;
  font-size: 0.85rem;
  color: var(--color-primary-dark);
}

.criteria-block .help {
  margin-top: 0.5rem;
}

.criteria-list {
  margin: 0;
  padding-left: 1.25rem;
  display: flex;
  flex-direction: column;
  gap: 0.25rem;
  font-size: 0.87rem;
}

.standard-grid {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 0.65rem;
  margin: 0.9rem 0 0.6rem;
}

.standard-card {
  padding: 0.8rem;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-md);
  background: var(--color-surface);
}

.standard-card span {
  display: block;
  font-size: 0.74rem;
  font-weight: 700;
  color: var(--color-accent-strong);
}

.standard-card p {
  margin: 0.35rem 0 0;
  font-size: 0.84rem;
  line-height: 1.55;
  white-space: pre-line;
}

.relationship-list {
  display: flex;
  flex-direction: column;
  gap: 0.65rem;
  margin: 0;
}

.relationship-list > div {
  display: grid;
  grid-template-columns: 7.5rem minmax(0, 1fr);
  gap: 0.7rem;
  align-items: center;
}

.relationship-list dt {
  font-size: 0.8rem;
  color: var(--color-muted-foreground);
}

.relationship-list dd {
  margin: 0;
  font-size: 0.86rem;
  overflow-wrap: anywhere;
}

.dependency-block {
  margin-top: 0.9rem;
  padding-top: 0.85rem;
  border-top: 1px solid var(--color-border);
}

.dependency-list {
  margin: 0;
  padding: 0;
  list-style: none;
  display: flex;
  flex-direction: column;
  gap: 0.4rem;
  font-size: 0.85rem;
}

.dependency-list li {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 0.45rem;
}

.execution-row {
  display: flex;
  justify-content: space-between;
  align-items: flex-start;
  gap: 0.85rem;
  flex-wrap: wrap;
  padding: 0.85rem;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-md);
}

.execution-title {
  font-weight: 700;
  color: var(--color-primary-dark);
}

.execution-title-line {
  display: inline-flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 0.2rem;
  min-width: 0;
}

.feedback-card {
  padding: 0.8rem;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-md);
  background: var(--color-surface-soft);
}

.feedback-record-link {
  overflow-wrap: anywhere;
}

.pending-error {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 0.4rem;
  margin: 0 0 0.8rem;
  color: var(--color-danger, #b42318);
}

.pagination {
  flex-wrap: wrap;
  min-width: 0;
}

.pagination-info {
  text-align: center;
}

.lifecycle-current {
  display: flex;
  align-items: center;
  gap: 0.6rem;
  flex-wrap: wrap;
  padding: 0.75rem;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-md);
  background: var(--color-surface-soft);
}

.lifecycle-current strong {
  color: var(--color-primary-dark);
}

.lifecycle-actions {
  display: flex;
  flex-direction: column;
  gap: 0.45rem;
  margin-top: 0.75rem;
}

.lifecycle-actions .btn {
  width: 100%;
}

.runtime-facts {
  display: flex;
  flex-direction: column;
  gap: 0.45rem;
  margin: 0.9rem 0 0;
  padding-top: 0.8rem;
  border-top: 1px solid var(--color-border);
}

.runtime-facts > div {
  display: flex;
  justify-content: space-between;
  gap: 0.75rem;
  flex-wrap: wrap;
}

.runtime-facts dt {
  font-size: 0.77rem;
  color: var(--color-muted-foreground);
}

.runtime-facts dd {
  margin: 0;
  font-size: 0.79rem;
}

.schedule-card {
  border-top: 3px solid var(--color-accent);
}

.schedule-card > p {
  line-height: 1.6;
}

.spin {
  animation: spin 0.8s linear infinite;
}

@keyframes spin {
  to {
    transform: rotate(360deg);
  }
}

@media (max-width: 1080px) {
  .task-detail-grid {
    grid-template-columns: minmax(0, 1fr);
  }
}

@media (max-width: 640px) {
  .standard-grid {
    grid-template-columns: minmax(0, 1fr);
  }

  .relationship-list > div {
    grid-template-columns: minmax(0, 1fr);
    gap: 0.15rem;
  }

  .task-header-actions {
    justify-content: flex-start;
  }

  .back-link,
  .task-header-links a,
  .feedback-card .text-link,
  .pending-error .text-link {
    min-height: 44px;
  }

  .feedback-card .row.between.align-start {
    align-items: center;
  }

  .feedback-card .text-link {
    padding: 0 0.5rem;
  }
}
</style>

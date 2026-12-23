<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { RouterLink, useRoute } from 'vue-router'
import {
  ArrowLeft,
  ArrowRight,
  Check,
  CircleAlert,
  FileText,
  LoaderCircle,
  Plus,
  RotateCcw,
  ShieldAlert,
  Target,
  Trash2,
} from 'lucide-vue-next'
import { api, errorMessage } from '../../shared/api/client'
import type { ExecutionRecordDetail, Feedback } from '../../shared/api/types'
import ConfirmDialog from '../../shared/components/ConfirmDialog.vue'
import ContextBreadcrumb from '../../shared/components/ContextBreadcrumb.vue'
import EmptyState from '../../shared/components/EmptyState.vue'
import ErrorBlock from '../../shared/components/ErrorBlock.vue'
import LoadingBlock from '../../shared/components/LoadingBlock.vue'
import StatusBadge from '../../shared/components/StatusBadge.vue'
import { useAppStore } from '../../stores/app'
import {
  formatDate,
  formatDateTime,
  goalStatusLabel,
  phaseStatusLabel,
  priorityLabel,
  recordStatusLabel,
  resultLabel,
  shortResultLabel,
  taskStatusLabel,
} from '../../shared/utils/format'
import { routes } from '../../shared/utils/routes'
import ExecutionConfirmModal from './ExecutionConfirmModal.vue'
import FeedbackModal from './FeedbackModal.vue'

interface BreadcrumbItem {
  label: string
  to?: string
}

interface ConfirmSession {
  key: number
  record: ExecutionRecordDetail
}

interface FeedbackSession {
  key: number
  record: ExecutionRecordDetail
  feedback: Feedback | null
}

const route = useRoute()
const app = useAppStore()
const recordId = computed(() => String(route.params.recordId))
const record = ref<ExecutionRecordDetail | null>(null)
const feedbacks = ref<Feedback[]>([])
const loading = ref(true)
const error = ref('')
const busy = ref('')
const confirmOpen = ref(false)
const feedbackOpen = ref(false)
const confirmDialog = ref<null | { title: string; message: string; label: string; tone: 'primary' | 'danger'; action: () => Promise<void> | void }>(null)
const confirmBusy = ref(false)
const feedbackLoading = ref(false)

// 每次打开弹窗都会创建独立会话。旧会话被替换后，迟到的回调找不到会话，
// 因而不会关闭新弹窗，也不会用旧操作刷新新记录。
const confirmSessions = ref<ConfirmSession[]>([])
const activeConfirmKey = ref(0)
let confirmSessionSeed = 0
const feedbackSessions = ref<FeedbackSession[]>([])
const activeFeedbackKey = ref(0)
let feedbackSessionSeed = 0

// 请求代次、取消与卸载保护。
let disposed = false
let recordSequence = 0
let recordController: AbortController | null = null
let feedbackSequence = 0
let feedbackController: AbortController | null = null
// 记录 ID 变更或卸载时递增；写操作回调据此忽略已经失效的结果。
let operationEpoch = 0

const isPending = computed(() => record.value?.status === 'PENDING')
const isDeleted = computed(() => Boolean(record.value?.deletedAt))
const isManual = computed(() => record.value?.source === 'MANUAL')

const goalDeleted = computed(() => Boolean(record.value?.goal?.deletedAt))
const phaseDeleted = computed(() => Boolean(record.value?.phase?.deletedAt))
const goalUnavailable = computed(
  () => Boolean(record.value && (goalDeleted.value || record.value.goalAvailable === false)),
)
const phaseUnavailable = computed(
  () =>
    Boolean(
      record.value?.phase &&
        (phaseDeleted.value || record.value.phaseAvailable === false || goalUnavailable.value),
    ),
)
const canOpenGoal = computed(() => Boolean(record.value && !goalUnavailable.value))
const canOpenPhase = computed(
  () => Boolean(record.value?.phase && !phaseDeleted.value && !phaseUnavailable.value),
)
const goalUnavailableReason = computed(() => {
  if (!record.value) return ''
  if (goalDeleted.value) return '目标已删除'
  return goalUnavailable.value ? '目标不可用' : ''
})
const phaseUnavailableReason = computed(() => {
  const current = record.value
  if (!current?.phase) return ''
  const reasons: string[] = []
  if (phaseDeleted.value) reasons.push('阶段已删除')
  else if (current.phaseAvailable === false && !goalUnavailable.value) reasons.push('阶段不可用')
  if (goalDeleted.value) reasons.push('所属目标已删除')
  else if (current.goalAvailable === false) reasons.push('所属目标不可用')
  return reasons.length ? reasons.join('，') : '阶段暂不可用'
})

const breadcrumbItems = computed<BreadcrumbItem[]>(() => {
  const current = record.value
  if (!current) return []
  const items: BreadcrumbItem[] = [{ label: '目标', to: routes.goals() }]
  const goalTitle = current.goal?.title || current.goalTitle
  items.push(
    canOpenGoal.value
      ? { label: goalTitle, to: routes.goalDetail(current.goalId) }
      : { label: `${goalTitle}（${goalUnavailableReason.value}）` },
  )
  if (current.phase) {
    const phaseName = current.phase.name || current.phaseName || '未命名阶段'
    items.push(
      canOpenPhase.value
        ? { label: phaseName, to: routes.phaseDetail(current.goalId, current.phase.id) }
        : { label: `${phaseName}（${phaseUnavailableReason.value}）` },
    )
  }
  // Task 被软删除或移出计划后仍保留链接：Task 详情会展示其当前状态。
  items.push({ label: current.task?.title || current.taskTitle, to: routes.taskDetail(current.taskId) })
  items.push({ label: '行动记录' })
  return items
})

function abortController(controller: AbortController | null) {
  if (controller) controller.abort()
}

function invalidateFeedbackRequests() {
  feedbackSequence += 1
  abortController(feedbackController)
  feedbackController = null
  feedbackLoading.value = false
}

function resetForRecordChange() {
  recordSequence += 1
  abortController(recordController)
  recordController = null
  invalidateFeedbackRequests()
  operationEpoch += 1
  record.value = null
  feedbacks.value = []
  error.value = ''
  loading.value = true
  busy.value = ''
  confirmOpen.value = false
  feedbackOpen.value = false
  confirmDialog.value = null
  confirmBusy.value = false
  confirmSessions.value = []
  activeConfirmKey.value = 0
  feedbackSessions.value = []
  activeFeedbackKey.value = 0
}

async function load() {
  const requestedId = recordId.value
  const sequence = ++recordSequence
  abortController(recordController)
  invalidateFeedbackRequests()
  const controller = new AbortController()
  recordController = controller
  loading.value = true
  error.value = ''
  try {
    const result = await api.get<ExecutionRecordDetail>(
      `/execution-records/${encodeURIComponent(requestedId)}`,
      { signal: controller.signal },
    )
    if (disposed || sequence !== recordSequence || requestedId !== recordId.value) return
    record.value = result.data
    void loadFeedbacks(result.data)
  } catch (e) {
    if (disposed || sequence !== recordSequence || requestedId !== recordId.value) return
    error.value = errorMessage(e)
  } finally {
    if (!disposed && sequence === recordSequence && requestedId === recordId.value) {
      loading.value = false
    }
  }
}

async function loadFeedbacks(fallbackRecord?: ExecutionRecordDetail) {
  const requestedId = recordId.value
  const sequence = ++feedbackSequence
  abortController(feedbackController)
  const controller = new AbortController()
  feedbackController = controller
  feedbackLoading.value = true
  try {
    const result = await api.get<Feedback[]>(
      `/feedback?executionRecordId=${encodeURIComponent(requestedId)}&pageSize=100&includeDeleted=true`,
      { signal: controller.signal },
    )
    if (disposed || sequence !== feedbackSequence || requestedId !== recordId.value) return
    feedbacks.value = result.data
  } catch {
    if (disposed || sequence !== feedbackSequence || requestedId !== recordId.value) return
    // Fall back to the non-deleted related feedback already returned by the record detail endpoint.
    // 只允许当前记录的 fallback 落地，旧记录的响应不能写进新路由。
    const fallback = fallbackRecord ?? record.value
    feedbacks.value =
      fallback && fallback.id === requestedId && record.value?.id === requestedId
        ? fallback.feedbacks ?? []
        : []
  } finally {
    if (!disposed && sequence === feedbackSequence && requestedId === recordId.value) {
      feedbackLoading.value = false
    }
  }
}

function askDeleteRecord() {
  const current = record.value
  if (!current) return
  const targetId = current.id
  const epoch = operationEpoch
  confirmDialog.value = {
    title: '软删除这条执行事实？',
    message: `将软删除 ${formatDate(current.recordDate)} 的执行记录。\n只改变 deletedAt：PENDING / CONFIRMED 状态、结果、实际日期、原计划日期、blocker、实际内容、备注与 taskSnapshot 全部保持不变。它不会参与默认查询和统计，但只是软删除，不会物理删除，也不会修改 Task 状态。`,
    label: '软删除执行记录',
    tone: 'danger',
    action: async () => {
      await api.delete(`/execution-records/${encodeURIComponent(targetId)}`)
      if (disposed || epoch !== operationEpoch || targetId !== recordId.value) return
      app.notify('执行记录已软删除，可从包含已删除的视图中恢复。', 'success')
      await load()
    },
  }
}

async function restoreRecord() {
  if (busy.value) return
  const targetId = recordId.value
  const epoch = operationEpoch
  busy.value = 'restore'
  try {
    await api.post(`/execution-records/${encodeURIComponent(targetId)}/restore`, {})
    if (disposed || epoch !== operationEpoch || targetId !== recordId.value) return
    app.notify('执行记录已恢复原确认状态，并重新参与查询和统计。', 'success')
    await load()
  } catch (e) {
    if (disposed || epoch !== operationEpoch || targetId !== recordId.value) return
    app.notify(errorMessage(e), 'error')
  } finally {
    if (!disposed && epoch === operationEpoch) busy.value = ''
  }
}

function openExecutionConfirm() {
  const current = record.value
  if (!current || current.status !== 'PENDING' || current.deletedAt) return
  confirmSessionSeed += 1
  const key = confirmSessionSeed
  confirmSessions.value.push({ key, record: current })
  activeConfirmKey.value = key
  confirmOpen.value = false
  void nextTick(() => {
    if (disposed || activeConfirmKey.value !== key) return
    const session = confirmSessions.value.find((item) => item.key === key)
    if (!session || session.record.id !== recordId.value) return
    confirmOpen.value = true
  })
}

function closeExecutionConfirm(key: number) {
  // 关闭弹窗但仍保留会话：若确认请求已提交成功，迟到的 confirmed 仍应刷新当前记录。
  if (activeConfirmKey.value !== key) return
  confirmOpen.value = false
}

function handleConfirmed(key: number) {
  if (disposed) return
  const session = confirmSessions.value.find((item) => item.key === key)
  if (!session || session.record.id !== recordId.value) return
  confirmSessions.value = confirmSessions.value.filter((item) => item.key !== key)
  if (activeConfirmKey.value === key) {
    confirmOpen.value = false
    activeConfirmKey.value = 0
  }
  void load()
}

function handleConflict(key: number) {
  if (disposed) return
  const session = confirmSessions.value.find((item) => item.key === key)
  if (!session || session.record.id !== recordId.value) return
  confirmSessions.value = confirmSessions.value.filter((item) => item.key !== key)
  // 冲突说明当前记录已被别处确认或失效：关闭旧弹窗并刷新最新记录。
  if (activeConfirmKey.value === key) {
    confirmOpen.value = false
    activeConfirmKey.value = 0
  }
  void load()
}

function openFeedback(feedback: Feedback | null = null) {
  const current = record.value
  if (!current) return
  feedbackSessionSeed += 1
  const key = feedbackSessionSeed
  feedbackSessions.value.push({ key, record: current, feedback })
  activeFeedbackKey.value = key
  feedbackOpen.value = false
  void nextTick(() => {
    if (disposed || activeFeedbackKey.value !== key) return
    const session = feedbackSessions.value.find((item) => item.key === key)
    if (!session || session.record.id !== recordId.value) return
    feedbackOpen.value = true
  })
}

function closeFeedbackModal(key: number) {
  if (activeFeedbackKey.value !== key) return
  feedbackOpen.value = false
}

function handleFeedbackSaved(key: number) {
  if (disposed) return
  const session = feedbackSessions.value.find((item) => item.key === key)
  if (!session || session.record.id !== recordId.value) return
  feedbackSessions.value = feedbackSessions.value.filter((item) => item.key !== key)
  if (activeFeedbackKey.value === key) {
    feedbackOpen.value = false
    activeFeedbackKey.value = 0
  }
  // 反馈保存是独立事实：即便用户已重新打开另一个反馈弹窗，也只刷新列表，不关闭新弹窗。
  void loadFeedbacks()
}

function askDeleteFeedback(feedback: Feedback) {
  const current = record.value
  if (!current) return
  const targetRecordId = current.id
  const targetFeedbackId = feedback.id
  const epoch = operationEpoch
  confirmDialog.value = {
    title: '软删除这条反馈？',
    message: '反馈会被移入已删除状态，但不会物理删除，也不会修改关联的 ExecutionRecord、Task 状态或任何正式计划。之后可以选择恢复。',
    label: '软删除反馈',
    tone: 'danger',
    action: async () => {
      await api.delete(`/feedback/${encodeURIComponent(targetFeedbackId)}`)
      if (disposed || epoch !== operationEpoch || targetRecordId !== recordId.value) return
      app.notify('反馈已软删除，可恢复；执行记录不变。', 'success')
      await loadFeedbacks()
    },
  }
}

async function restoreFeedback(feedback: Feedback) {
  const targetRecordId = recordId.value
  const targetFeedbackId = feedback.id
  const epoch = operationEpoch
  try {
    await api.post(`/feedback/${encodeURIComponent(targetFeedbackId)}/restore`, {})
    if (disposed || epoch !== operationEpoch || targetRecordId !== recordId.value) return
    app.notify('反馈已恢复。', 'success')
    await loadFeedbacks()
  } catch (e) {
    if (disposed || epoch !== operationEpoch || targetRecordId !== recordId.value) return
    app.notify(errorMessage(e), 'error')
  }
}

async function runConfirm() {
  const dialog = confirmDialog.value
  if (!dialog || confirmBusy.value) return
  const epoch = operationEpoch
  confirmBusy.value = true
  try {
    await dialog.action()
    if (disposed || epoch !== operationEpoch) return
    if (confirmDialog.value === dialog) confirmDialog.value = null
  } catch (e) {
    if (disposed || epoch !== operationEpoch) return
    app.notify(errorMessage(e), 'error')
  } finally {
    if (!disposed && epoch === operationEpoch) confirmBusy.value = false
  }
}

function dispose() {
  disposed = true
  confirmSessions.value = []
  feedbackSessions.value = []
  activeConfirmKey.value = 0
  activeFeedbackKey.value = 0
  confirmOpen.value = false
  feedbackOpen.value = false
  confirmDialog.value = null
  recordSequence += 1
  invalidateFeedbackRequests()
  operationEpoch += 1
  abortController(recordController)
  recordController = null
}

watch(recordId, () => {
  resetForRecordChange()
  void load()
})
onMounted(() => void load())
onBeforeUnmount(dispose)
</script>

<template>
  <div class="page record-detail-page">
    <ContextBreadcrumb
      v-if="breadcrumbItems.length"
      :items="breadcrumbItems"
      class="record-breadcrumb"
      data-testid="record-breadcrumb"
    />
    <div class="detail-topline">
      <RouterLink :to="routes.records()" class="back-link"><ArrowLeft :size="16" aria-hidden="true" />返回行动记录</RouterLink>
      <RouterLink v-if="record" :to="routes.taskDetail(record.taskId)" class="text-link">打开所属任务<ArrowRight :size="15" aria-hidden="true" /></RouterLink>
    </div>

    <ErrorBlock v-if="error" :message="error" @retry="load" />
    <section v-else-if="loading && !record" class="card card-pad"><LoadingBlock :rows="5" label="正在读取执行记录" /></section>
    <template v-else-if="record">
      <header class="record-header">
        <div class="record-header-main">
          <div class="badge-row">
            <span class="badge" :class="record.status === 'PENDING' ? 'badge-pending' : 'badge-neutral'">{{ recordStatusLabel(record.status) }}</span>
            <span class="badge" :class="record.result === null ? 'badge-neutral' : record.result === 0 ? 'badge-warning' : record.result === 'NOT_EXECUTED' ? 'badge-neutral' : 'badge-success'">{{ shortResultLabel(record.result) }}</span>
            <span v-if="record.source === 'MANUAL'" class="badge badge-info">手动补录</span>
            <span v-if="record.deletedAt" class="badge badge-danger">已软删除 · 可恢复</span>
          </div>
          <p class="eyebrow" style="margin-top: 0.8rem">ExecutionRecord / 记录详情</p>
          <h1 class="page-title">{{ record.taskTitle }}</h1>
          <div class="record-links">
            <RouterLink v-if="canOpenGoal" :to="routes.goalDetail(record.goalId)" data-testid="record-goal-link"><Target :size="15" aria-hidden="true" />{{ record.goalTitle }}</RouterLink>
            <span v-else data-testid="record-goal-unavailable"><Target :size="15" aria-hidden="true" />{{ record.goalTitle }} · {{ goalUnavailableReason }}</span>
            <template v-if="record.phase">
              <RouterLink v-if="canOpenPhase" :to="routes.phaseDetail(record.goalId, record.phase.id)" data-testid="record-phase-link">{{ record.phase.name }}</RouterLink>
              <span v-else data-testid="record-phase-unavailable">{{ record.phase.name }} · {{ phaseUnavailableReason }}</span>
            </template>
            <span v-else data-testid="record-no-phase">无阶段任务</span>
            <span class="mono tiny">记录 ID {{ record.id }}</span>
          </div>
        </div>
        <div class="record-header-actions">
          <button v-if="isPending && !isDeleted" type="button" class="btn btn-accent btn-lg" @click="openExecutionConfirm"><Check :size="18" aria-hidden="true" />填写执行结果</button>
          <button v-if="isDeleted" type="button" class="btn btn-primary" :disabled="Boolean(busy)" @click="restoreRecord"><LoaderCircle v-if="busy === 'restore'" :size="16" class="spin" aria-hidden="true" /><RotateCcw v-else :size="16" aria-hidden="true" />恢复记录</button>
          <button v-else type="button" class="btn btn-ghost danger-text" @click="askDeleteRecord"><Trash2 :size="16" aria-hidden="true" />软删除记录</button>
        </div>
      </header>

      <div v-if="isDeleted" class="alert alert-danger">这条记录已被软删除：默认查询和统计会排除它，但执行结果、日期、状态和任务快照都没有被修改。恢复后会回到原来的确认状态，不会变成 PENDING。</div>
      <div v-if="isPending" class="alert alert-info"><CircleAlert :size="18" aria-hidden="true" style="vertical-align: -3px; margin-right: 5px" />这条记录仍是 PENDING（待确认），不代表未执行。只有你明确选择并提交结果后才会变为 CONFIRMED；时间经过不会自动改变它。</div>
      <div v-if="isManual" class="alert alert-warning"><ShieldAlert :size="18" aria-hidden="true" style="vertical-align: -3px; margin-right: 5px" /><strong>关于补录快照：</strong>本记录保存的是补录创建时读取到的任务定义，不代表该任务在实际执行日期时的历史定义。</div>

      <div class="record-detail-grid">
        <div class="stack-lg">
          <section class="card card-pad">
            <div class="section-heading">
              <div><h2 class="section-title">执行事实</h2><p class="section-kicker">已确认的执行记录不可通过普通编辑覆盖；软删除只改变 deletedAt。</p></div>
            </div>
            <div v-if="record.result !== null" class="result-banner" :class="{ zero: record.result === 0, neutral: record.result === 'NOT_EXECUTED' }">
              <span class="tiny muted">本次执行结果</span>
              <strong>{{ resultLabel(record.result) }}</strong>
              <p v-if="record.result === 'NOT_EXECUTED'">当天没有采取行动；记录按原计划日期归档，不需要实际执行日期。</p>
              <p v-else-if="record.result === 0">已经尝试执行，但没有取得有效成果。0% 不是「未执行」。</p>
              <p v-else>这是本次执行达到的任务自定义标准，不等于整个 Task 生命周期自动完成。</p>
            </div>
            <dl class="fact-grid">
              <div><dt>记录状态</dt><dd><StatusBadge :status="record.status" :label="recordStatusLabel(record.status)" /></dd></div>
              <div><dt>记录日期（展示）</dt><dd>{{ formatDate(record.recordDate) }}</dd></div>
              <div><dt>原计划日期</dt><dd>{{ record.plannedDate ? formatDate(record.plannedDate) : '不适用（手动补录）' }}</dd></div>
              <div><dt>实际执行日期</dt><dd>{{ record.actualDate ? formatDate(record.actualDate) : '不适用' }}</dd></div>
              <div><dt>实际成果</dt><dd>{{ record.actualContent || '未填写' }}</dd></div>
              <div><dt>Blocker · 受阻原因</dt><dd :class="{ 'danger-text': record.result === 0 }">{{ record.blocker || '未填写' }}</dd></div>
              <div><dt>备注</dt><dd>{{ record.note || '未填写' }}</dd></div>
              <div><dt>所属 PlanVersion</dt><dd>{{ record.planVersionId ? `${record.planVersionId}` : '不适用（手动补录）' }}</dd></div>
              <div><dt>创建时间</dt><dd>{{ formatDateTime(record.createdAt) }}</dd></div>
              <div><dt>最近更新时间</dt><dd>{{ formatDateTime(record.updatedAt) }}</dd></div>
              <div><dt>来源</dt><dd>{{ record.source === 'MANUAL' ? '手动补录' : '系统按日常安排生成' }}</dd></div>
              <div><dt>软删除时间</dt><dd>{{ record.deletedAt ? formatDateTime(record.deletedAt) : '未删除' }}</dd></div>
            </dl>
          </section>

          <section class="card card-pad">
            <div class="section-heading">
              <div><h2 class="section-title">创建时的 Task 定义快照</h2><p class="section-kicker">taskSnapshot 创建后不可修改；后续计划提交或任务定义修改不会重写它。</p></div>
            </div>
            <dl class="snapshot-facts">
              <div><dt>快照中的任务名称</dt><dd>{{ record.taskSnapshot.title }}</dd></div>
              <div><dt>任务内容</dt><dd>{{ record.taskSnapshot.description || '未填写' }}</dd></div>
              <div><dt>整体完成标准</dt><dd><ul class="simple-list"><li v-for="(item, index) in record.taskSnapshot.completionCriteria" :key="index">{{ item }}</li></ul></dd></div>
            </dl>
            <div class="snapshot-standards">
              <div><span>30%</span><p>{{ record.taskSnapshot.execution30 }}</p></div>
              <div><span>60%</span><p>{{ record.taskSnapshot.execution60 }}</p></div>
              <div><span>100%</span><p>{{ record.taskSnapshot.execution100 }}</p></div>
            </div>
            <p class="help">快照中的任务 ID 保持稳定；即使当前 Task 已更名、被移出计划或已软删除，这条执行事实仍关联同一个 Task。快照是创建时的历史定义；顶部面包屑与“当前 Task 上下文”显示的是当前所属关系，当前阶段可能已经变化，不代表记录创建时的阶段。</p>
          </section>
        </div>

        <aside class="stack-lg">
          <section class="card card-pad">
            <h2 class="section-title" style="margin-bottom: 0.8rem">当前 Task 上下文</h2>
            <dl class="context-list">
              <div><dt>当前任务</dt><dd><RouterLink :to="routes.taskDetail(record.taskId)">{{ record.task.title }}</RouterLink></dd></div>
              <div><dt>当前生命周期</dt><dd><StatusBadge :status="record.task.status" :label="taskStatusLabel(record.task.status)" /></dd></div>
              <div><dt>当前目标状态</dt><dd><StatusBadge :status="record.goalStatus" :label="goalStatusLabel(record.goalStatus)" /></dd></div>
              <div><dt>当前优先级</dt><dd>{{ priorityLabel(record.taskPriority) }}</dd></div>
              <div>
                <dt>当前所属阶段</dt>
                <dd>
                  <template v-if="record.phase">
                    <RouterLink v-if="canOpenPhase" :to="routes.phaseDetail(record.goalId, record.phase.id)" data-testid="record-context-phase-link">{{ record.phase.name }}</RouterLink>
                    <span v-else data-testid="record-context-phase-text">{{ record.phase.name }} · {{ phaseUnavailableReason }}</span>
                    <span> · {{ phaseStatusLabel(record.phase.status) }}</span>
                  </template>
                  <span v-else>无阶段</span>
                </dd>
              </div>
              <div><dt>当前计划归属</dt><dd>{{ record.taskRemovedFromPlanAt ? '已从当前计划移出' : '属于当前正式计划' }}</dd></div>
              <div><dt>当前任务删除</dt><dd>{{ record.taskDeletedAt ? '已软删除' : '未删除' }}</dd></div>
            </dl>
            <p class="help" style="margin-top: 0.7rem">当前 Task 定义可能已经改变。这里的“当前”信息不会反向修改上面的历史执行事实或快照。</p>
            <RouterLink :to="routes.taskDetail(record.taskId)" class="btn btn-secondary" style="width: 100%; margin-top: 0.75rem">打开当前任务<ArrowRight :size="15" aria-hidden="true" /></RouterLink>
          </section>

          <section class="card card-pad">
            <div class="section-heading">
              <div><h2 class="section-title">关联 Feedback</h2><p class="section-kicker">反馈是独立业务对象，不是执行记录的普通字段。</p></div>
              <button type="button" class="btn btn-secondary btn-sm" :disabled="feedbackLoading" @click="openFeedback(null)"><Plus :size="15" aria-hidden="true" />添加反馈</button>
            </div>
            <div v-if="feedbackLoading" class="loading-block"><LoadingBlock :rows="2" /></div>
            <ul v-else-if="feedbacks.length" class="list-reset stack">
              <li v-for="feedback in feedbacks" :key="feedback.id" class="feedback-item" :class="{ deleted: feedback.deletedAt }">
                <div class="row between align-start" style="flex-wrap: wrap; gap: 0.4rem">
                  <span class="tiny muted">{{ formatDateTime(feedback.observedAt) }}</span>
                  <span v-if="feedback.deletedAt" class="badge badge-danger">已软删除</span>
                </div>
                <p v-if="feedback.originalPlan" class="small" style="margin: 0.45rem 0 0"><strong>原计划：</strong>{{ feedback.originalPlan }}</p>
                <p v-if="feedback.actualResult" class="small" style="margin: 0.25rem 0 0"><strong>实际结果（事实）：</strong>{{ feedback.actualResult }}</p>
                <p v-if="feedback.deviation" class="small" style="margin: 0.25rem 0 0"><strong>偏差：</strong>{{ feedback.deviation }}</p>
                <p v-if="feedback.problem" class="small" style="margin: 0.25rem 0 0"><strong>问题：</strong>{{ feedback.problem }}</p>
                <p v-if="feedback.causeAnalysis" class="small muted" style="margin: 0.25rem 0 0"><strong>原因解释 / 假设：</strong>{{ feedback.causeAnalysis }}</p>
                <p v-if="feedback.nextAction" class="small muted" style="margin: 0.25rem 0 0"><strong>下一步建议：</strong>{{ feedback.nextAction }}</p>
                <div class="cluster" style="margin-top: 0.6rem">
                  <button v-if="feedback.deletedAt" type="button" class="btn btn-secondary btn-sm" @click="restoreFeedback(feedback)"><RotateCcw :size="14" aria-hidden="true" />恢复反馈</button>
                  <template v-else>
                    <button type="button" class="btn btn-secondary btn-sm" @click="openFeedback(feedback)"><FileText :size="14" aria-hidden="true" />编辑反馈</button>
                    <button type="button" class="btn btn-ghost btn-sm danger-text" @click="askDeleteFeedback(feedback)"><Trash2 :size="14" aria-hidden="true" />软删除反馈</button>
                  </template>
                </div>
              </li>
            </ul>
            <EmptyState v-else title="还没有关联反馈" description="你可以为这次执行单独记录现实偏差、原因分析与下一步建议；反馈不会改写执行事实。">
              <button type="button" class="btn btn-secondary" @click="openFeedback(null)"><Plus :size="15" aria-hidden="true" />添加第一条反馈</button>
            </EmptyState>
          </section>
        </aside>
      </div>
    </template>

    <template v-for="session in confirmSessions" :key="session.key">
      <ExecutionConfirmModal
        :open="confirmOpen && session.key === activeConfirmKey"
        :record="session.record"
        @close="closeExecutionConfirm(session.key)"
        @confirmed="handleConfirmed(session.key)"
        @conflict="handleConflict(session.key)"
      />
    </template>
    <template v-for="session in feedbackSessions" :key="session.key">
      <FeedbackModal
        :open="feedbackOpen && session.key === activeFeedbackKey"
        :goal-id="session.record.goalId"
        :task-id="session.record.taskId"
        :execution-record-id="session.record.id"
        :feedback="session.feedback"
        @close="closeFeedbackModal(session.key)"
        @saved="handleFeedbackSaved(session.key)"
      />
    </template>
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
.record-breadcrumb {
  margin-bottom: 0.75rem;
}

.detail-topline {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 0.75rem;
}

.back-link {
  display: inline-flex;
  align-items: center;
  gap: 0.35rem;
  font-size: 0.85rem;
  font-weight: 650;
  color: var(--color-muted-foreground);
}

.record-header {
  display: flex;
  justify-content: space-between;
  align-items: flex-start;
  flex-wrap: wrap;
  gap: 1rem;
}

.record-header-main {
  flex: 1 1 26rem;
  min-width: 0;
}

.record-links {
  display: flex;
  flex-wrap: wrap;
  gap: 0.4rem 0.9rem;
  align-items: center;
  margin-top: 0.75rem;
  font-size: 0.82rem;
  color: var(--color-muted-foreground);
}

.record-links a,
.record-links span {
  display: inline-flex;
  align-items: center;
  gap: 0.3rem;
}

.record-header-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 0.5rem;
  justify-content: flex-end;
}

.record-detail-grid {
  display: grid;
  grid-template-columns: minmax(0, 1.5fr) minmax(19rem, 0.82fr);
  gap: 1.25rem;
  align-items: start;
}

.result-banner {
  display: flex;
  flex-direction: column;
  gap: 0.25rem;
  padding: 0.9rem;
  border-radius: var(--radius-md);
  border: 1px solid #b6dfc6;
  background: #f1fbf5;
  margin-bottom: 0.9rem;
}

.result-banner.zero {
  border-color: #ebc989;
  background: #fffaf0;
}

.result-banner.neutral {
  border-color: var(--color-border);
  background: var(--color-surface-soft);
}

.result-banner strong {
  font-size: 1.05rem;
  color: var(--color-primary-dark);
}

.result-banner p {
  margin: 0;
  font-size: 0.82rem;
  color: var(--color-muted-foreground);
}

.fact-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 0.8rem 1.25rem;
  margin: 0;
}

.fact-grid > div {
  display: flex;
  flex-direction: column;
  gap: 0.2rem;
  min-width: 0;
}

.fact-grid dt,
.snapshot-facts dt,
.context-list dt {
  font-size: 0.76rem;
  color: var(--color-muted-foreground);
  font-weight: 600;
}

.fact-grid dd,
.snapshot-facts dd,
.context-list dd {
  margin: 0;
  font-size: 0.87rem;
  line-height: 1.55;
  overflow-wrap: anywhere;
  white-space: pre-line;
}

.snapshot-facts {
  display: flex;
  flex-direction: column;
  gap: 0.7rem;
  margin: 0;
}

.simple-list {
  margin: 0;
  padding-left: 1.2rem;
}

.snapshot-standards {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 0.6rem;
  margin: 0.9rem 0 0.6rem;
}

.snapshot-standards > div {
  padding: 0.75rem;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-md);
  background: var(--color-surface-soft);
}

.snapshot-standards span {
  display: block;
  font-size: 0.72rem;
  font-weight: 700;
  color: var(--color-accent-strong);
}

.snapshot-standards p {
  margin: 0.3rem 0 0;
  font-size: 0.82rem;
  line-height: 1.5;
  white-space: pre-line;
}

.context-list {
  display: flex;
  flex-direction: column;
  gap: 0.6rem;
  margin: 0;
}

.context-list > div {
  display: grid;
  grid-template-columns: 6.8rem minmax(0, 1fr);
  gap: 0.5rem;
  align-items: center;
}

.feedback-item {
  padding: 0.8rem;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-md);
  background: var(--color-surface-soft);
}

.feedback-item.deleted {
  border-style: dashed;
  opacity: 0.8;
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
  .record-detail-grid {
    grid-template-columns: minmax(0, 1fr);
  }
}

@media (max-width: 640px) {
  .fact-grid,
  .snapshot-standards {
    grid-template-columns: minmax(0, 1fr);
  }

  .context-list > div {
    grid-template-columns: minmax(0, 1fr);
    gap: 0.1rem;
  }

  .record-header-actions {
    justify-content: flex-start;
  }
}
</style>

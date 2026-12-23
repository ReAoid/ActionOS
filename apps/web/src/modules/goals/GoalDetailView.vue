<script setup lang="ts">
import { computed, onMounted, onUnmounted, reactive, ref, watch } from 'vue'
import { RouterLink, useRoute, useRouter } from 'vue-router'
import {
  ArrowRight,
  CalendarRange,
  CircleAlert,
  CircleCheck,
  FilePenLine,
  History,
  LoaderCircle,
  Network,
  Pause,
  Play,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  Sparkles,
  Trash2,
} from 'lucide-vue-next'
import { PRIORITIES } from '@actionos/shared'
import { api, errorMessage } from '../../shared/api/client'
import type { ExecutionRecordItem, GoalOverview, Phase } from '../../shared/api/types'
import ConfirmDialog from '../../shared/components/ConfirmDialog.vue'
import EmptyState from '../../shared/components/EmptyState.vue'
import ErrorBlock from '../../shared/components/ErrorBlock.vue'
import LoadingBlock from '../../shared/components/LoadingBlock.vue'
import StatusBadge from '../../shared/components/StatusBadge.vue'
import ContextBreadcrumb from '../../shared/components/ContextBreadcrumb.vue'
import GoalHierarchyTree from '../../shared/components/hierarchy/GoalHierarchyTree.vue'
import { useAppStore } from '../../stores/app'
import { routes } from '../../shared/utils/routes'
import {
  acceptanceResultLabel,
  formatDate,
  formatDateTime,
  formatEvidence,
  goalStatusLabel,
  phaseStatusLabel,
  priorityLabel,
  taskStatusLabel,
} from '../../shared/utils/format'
import AcceptanceModal from '../phases/AcceptanceModal.vue'
import RecordListItem from '../records/components/RecordListItem.vue'
import ExecutionConfirmModal from '../records/ExecutionConfirmModal.vue'

const route = useRoute()
const router = useRouter()
const app = useAppStore()
const goalId = computed(() => String(route.params.goalId))
const overview = ref<GoalOverview | null>(null)
const loading = ref(true)
const error = ref('')
type GoalTab = 'overview' | 'structure' | 'records' | 'acceptance'
const goalTabs: GoalTab[] = ['overview', 'structure', 'records', 'acceptance']
function queryTab(): GoalTab {
  const value = route.query.tab
  return typeof value === 'string' && goalTabs.includes(value as GoalTab) ? value as GoalTab : 'overview'
}
const activeTab = ref<GoalTab>(queryTab())
const actionLoading = ref('')
const priorityDraft = ref('MEDIUM')
const confirm = ref<null | { kind: 'terminate' | 'delete'; title: string; message: string; label: string }>(null)
const confirmLoading = ref(false)
const acceptanceOpen = ref(false)
const acceptanceTarget = ref<{ type: 'phase' | 'goal'; id: string; name: string; criteria: string[]; requiredEvidence: string[] }>({
  type: 'goal',
  id: '',
  name: '',
  criteria: [],
  requiredEvidence: [],
})
const goalRecords = ref<ExecutionRecordItem[]>([])
const goalRecordsLoading = ref(false)
const goalRecordsError = ref('')
const goalRecordsLoaded = ref(false)
const goalRecordsPagination = reactive({ page: 1, pageSize: 10, total: 0, totalPages: 1 })
interface GoalRecordConfirmSession {
  key: number
  goalId: string
  record: ExecutionRecordItem
}
const confirmSessions = ref<GoalRecordConfirmSession[]>([])
const activeConfirmKey = ref(0)
let confirmSessionSeed = 0
const confirmOpen = ref(false)
let goalRecordsRequestSequence = 0
let goalRecordsController: AbortController | null = null
let overviewController: AbortController | null = null

const goal = computed(() => overview.value?.goal ?? null)
const phases = computed(() => overview.value?.phases ?? [])
const tasks = computed(() => overview.value?.tasks ?? [])
const unfinishedTasks = computed(() => tasks.value.filter((task) => task.status !== 'COMPLETED'))
const currentPhase = computed(() => phases.value.find((phase) => phase.id === overview.value?.currentPhase?.id) ?? null)
const completedTaskCount = computed(() => tasks.value.filter((task) => task.status === 'COMPLETED').length)
const progressWidth = computed(() => {
  if (!overview.value?.progress || overview.value.progress.totalPhases === 0) return '0%'
  return `${Math.round((overview.value.progress.acceptedPhases / overview.value.progress.totalPhases) * 100)}%`
})
const breadcrumbItems = computed(() => {
  if (!goal.value) return []
  return [
    { label: '目标', to: routes.goals() },
    { label: goal.value.title },
  ]
})
let latestRequestId = 0

function syncTabQuery(tab: GoalTab) {
  void router.replace({ query: { ...route.query, tab } })
}

function setActiveTab(tab: GoalTab, syncQuery = true) {
  activeTab.value = tab
  if (syncQuery) syncTabQuery(tab)
  if (tab === 'records' && (goalRecordsLoaded.value === false || Boolean(goalRecordsError.value)) && !goalRecordsLoading.value) {
    void loadGoalRecords()
  }
}

function resetGoalRecords() {
  goalRecordsRequestSequence += 1
  goalRecordsController?.abort()
  goalRecordsController = null
  goalRecords.value = []
  goalRecordsLoading.value = false
  goalRecordsError.value = ''
  goalRecordsLoaded.value = false
  Object.assign(goalRecordsPagination, { page: 1, pageSize: 10, total: 0, totalPages: 1 })
  confirmSessions.value = []
  activeConfirmKey.value = 0
  confirmOpen.value = false
}

async function loadGoalRecords() {
  const expectedGoalId = goalId.value
  const requestedPage = goalRecordsPagination.page
  const sequence = ++goalRecordsRequestSequence
  goalRecordsController?.abort()
  const controller = new AbortController()
  goalRecordsController = controller
  goalRecordsLoading.value = true
  goalRecordsError.value = ''
  const params = new URLSearchParams({
    goalId: expectedGoalId,
    page: String(requestedPage),
    pageSize: String(goalRecordsPagination.pageSize),
  })
  try {
    const result = await api.get<ExecutionRecordItem[]>(`/execution-records?${params}`, { signal: controller.signal })
    if (sequence !== goalRecordsRequestSequence || expectedGoalId !== goalId.value || controller.signal.aborted) return
    const meta = result.meta.pagination
    if (!meta || !Number.isInteger(meta.total) || !Number.isInteger(meta.totalPages)) {
      throw new Error('目标行动记录响应缺少有效的分页信息，请重试。')
    }
    Object.assign(goalRecordsPagination, meta)
    const canonicalPage = meta.total <= 0 ? 1 : Math.min(requestedPage, Math.max(1, meta.totalPages))
    if (canonicalPage !== requestedPage) {
      goalRecordsPagination.page = canonicalPage
      goalRecordsLoading.value = false
      void loadGoalRecords()
      return
    }
    goalRecords.value = result.data
    goalRecordsLoaded.value = true
  } catch (e) {
    if (sequence === goalRecordsRequestSequence && expectedGoalId === goalId.value && !controller.signal.aborted) {
      goalRecordsError.value = errorMessage(e)
    }
  } finally {
    if (sequence === goalRecordsRequestSequence && !controller.signal.aborted) goalRecordsLoading.value = false
  }
}

function goGoalRecordsPage(page: number) {
  if (page < 1 || page > goalRecordsPagination.totalPages || page === goalRecordsPagination.page) return
  goalRecordsPagination.page = page
  void loadGoalRecords()
}

function openGoalRecordConfirm(record: ExecutionRecordItem) {
  confirmSessionSeed += 1
  const key = confirmSessionSeed
  // Keep closed sessions until their request settles: BaseModal permits closing
  // while confirmation is in flight, and a later success must still refresh.
  confirmSessions.value.push({ key, goalId: goalId.value, record })
  activeConfirmKey.value = key
  confirmOpen.value = true
}

function closeGoalRecordConfirm(key: number) {
  if (activeConfirmKey.value !== key) return
  // Closing is only a UI action. Preserve the session identity for a late
  // confirmed/conflict event, and never let an old close close a newer modal.
  confirmOpen.value = false
}

async function refreshOverviewAfterRecord(expectedGoalId: string) {
  const requestId = ++latestRequestId
  overviewController?.abort()
  const controller = new AbortController()
  overviewController = controller
  try {
    const result = await api.get<GoalOverview>(`/goals/${encodeURIComponent(expectedGoalId)}/overview`, { signal: controller.signal })
    if (requestId !== latestRequestId || expectedGoalId !== goalId.value || controller.signal.aborted) return
    overview.value = result.data
    priorityDraft.value = result.data.goal.priority
  } catch (e) {
    if (requestId === latestRequestId && expectedGoalId === goalId.value && !controller.signal.aborted) {
      app.notify(`执行结果已保存，但目标概览刷新失败：${errorMessage(e)}`, 'error', true)
    }
  }
}

function refreshAfterRecordMutation(expectedGoalId: string) {
  if (expectedGoalId !== goalId.value) return
  void refreshOverviewAfterRecord(expectedGoalId)
  void loadGoalRecords()
}

function onGoalRecordConfirmed(key: number, record: ExecutionRecordItem) {
  const session = confirmSessions.value.find((item) => item.key === key)
  if (!session || session.goalId !== goalId.value || session.record.id !== record.id) return
  const expectedGoalId = session.goalId
  confirmSessions.value = confirmSessions.value.filter((item) => item.key !== key)
  if (activeConfirmKey.value === key) {
    confirmOpen.value = false
    activeConfirmKey.value = 0
  }
  const index = goalRecords.value.findIndex((item) => item.id === record.id)
  if (index >= 0) goalRecords.value[index] = record
  refreshAfterRecordMutation(expectedGoalId)
}

function onGoalRecordConflict(key: number) {
  const session = confirmSessions.value.find((item) => item.key === key)
  if (!session || session.goalId !== goalId.value) return
  const expectedGoalId = session.goalId
  confirmSessions.value = confirmSessions.value.filter((item) => item.key !== key)
  if (activeConfirmKey.value === key) {
    confirmOpen.value = false
    activeConfirmKey.value = 0
  }
  refreshAfterRecordMutation(expectedGoalId)
}

const nextAction = computed<{
  eyebrow: string
  title: string
  description: string
  label: string
  to?: string
  run?: () => void
  tone?: 'primary' | 'accent'
} | null>(() => {
  const value = overview.value
  const currentGoal = value?.goal
  if (!value || !currentGoal) return null
  if (currentGoal.status === 'TERMINATED') {
    return { eyebrow: '已结束', title: '这个目标已经终止。', description: '已终止的目标不能恢复。已有计划版本、执行事实、反馈和验收记录继续保留。', label: '查看版本历史', to: routes.goalVersions(goalId.value) }
  }
  if (currentGoal.status === 'COMPLETED') {
    return { eyebrow: '目标已完成', title: '目标已经通过独立验收。', description: '如果还需要继续推进，请到 Working Plan 做正式变更并提交新版本；完成后会进入重新打开流程，历史验收仍保留。', label: '查看目标验收历史', run: () => setActiveTab('acceptance') }
  }
  if (currentGoal.status === 'ON_HOLD') {
    return { eyebrow: '目标已暂停', title: '目标目前处于暂停状态。', description: '暂停只是上层执行门禁，不会改写阶段和任务自身的状态。', label: '恢复目标', run: () => void goalAction('RESUME'), tone: 'primary' }
  }
  if (currentGoal.status === 'PENDING_ACCEPTANCE') {
    return { eyebrow: '等待独立验收', title: '所有前置条件已满足，但目标还没有完成。', description: '必须由你查看完成标准与证据并独立确认。阶段全部通过或任务全部完成都不会自动让目标验收通过。', label: '执行目标验收', run: openGoalAcceptance, tone: 'accent' }
  }
  if (value.hasPhases) {
    if (!currentPhase.value) {
      if (value.prerequisites.met) {
        return { eyebrow: '进入验收', title: '目标已具备验收前置条件。', description: '确认进入待验收状态，然后独立执行目标验收。', label: '申请进入待验收', run: () => void goalAction('REQUEST_ACCEPTANCE'), tone: 'accent' }
      }
      return { eyebrow: '检查计划', title: '当前正式计划还没有可执行阶段。', description: '请到 Working Plan 添加阶段或调整计划。', label: '打开 Working Plan', to: routes.goalPlan(goalId.value) }
    }
    const phase = currentPhase.value
    if (phase.status === 'NOT_STARTED') return { eyebrow: '当前阶段 · 未开始', title: `准备开始「${phase.name}」。`, description: '前置阶段已经验收通过。由你明确开始后，阶段才会进入 ACTIVE。', label: '开始阶段', run: () => void phaseAction(phase, 'START'), to: routes.phaseDetail(goalId.value, phase.id) }
    if (phase.status === 'ACTIVE') return { eyebrow: '当前阶段 · 进行中', title: `推进「${phase.name}」中的任务。`, description: `阶段内有 ${phase.progress.completedTasks} / ${phase.progress.totalTasks} 项必要任务已经完成。单次执行 100% 不会自动完成任务，也不会自动通过阶段验收。`, label: '查看阶段与任务', run: () => setActiveTab('structure') }
    if (phase.status === 'PENDING_ACCEPTANCE') return { eyebrow: '当前阶段 · 待阶段验收', title: `「${phase.name}」已经具备验收条件。`, description: '任务完成只代表可以进入待验收，不等于阶段通过。请独立查看验收标准与证据。', label: '执行阶段验收', run: () => openPhaseAcceptance(phase), tone: 'accent' }
    if (phase.status === 'ON_HOLD') {
      const reopened = phase.statusBeforeHold === 'ACCEPTED'
      return { eyebrow: reopened ? '重新打开 · 等待恢复' : '阶段已暂停', title: reopened ? `「${phase.name}」正在等待你明确恢复。` : `「${phase.name}」目前暂停。`, description: reopened ? '重新打开的阶段不会自动开始。后续阶段会继续保持暂停，直到本阶段重新验收通过后才恢复原适用状态。' : '恢复后会回到暂停前的阶段状态。', label: reopened ? '明确恢复阶段' : '恢复阶段', run: () => void phaseAction(phase, 'RESUME') }
    }
  }
  if (!value.hasPhases) {
    if (tasks.value.length === 0) return { eyebrow: '无阶段目标', title: '还没有当前计划任务。', description: '无阶段目标不需要虚构阶段。请在 Working Plan 中直接添加具体、可执行的任务。', label: '打开 Working Plan', to: routes.goalPlan(goalId.value) }
    if (unfinishedTasks.value.length === 0) {
      if (value.prerequisites.met) return { eyebrow: '等待目标验收', title: '所有必要任务已经完成。', description: '任务完成不等于目标完成。请明确申请进入待验收，再独立确认目标验收。', label: '申请进入待验收', run: () => void goalAction('REQUEST_ACCEPTANCE'), tone: 'accent' }
      return { eyebrow: '处理前置条件', title: '目标验收前置条件尚未满足。', description: value.prerequisites.reasons.join(' ') || '请检查计划与依赖关系。', label: '查看目标验收', run: () => setActiveTab('acceptance') }
    }
    return { eyebrow: '无阶段目标 · 执行中', title: `还有 ${unfinishedTasks.value.length} 项必要任务未完成。`, description: '开始任务、安排日期，并在每次执行后留下真实结果。必要任务全部完成且证据可检查后，才能进入待目标验收。', label: '查看目标任务', run: () => setActiveTab('structure') }
  }
  return { eyebrow: '推进目标', title: '继续推进当前正式计划。', description: '检查阶段状态、任务完成情况和目标验收前置条件。', label: '查看阶段与任务', run: () => setActiveTab('structure') }
})

async function load() {
  const requestId = ++latestRequestId
  const expectedGoalId = goalId.value
  overviewController?.abort()
  const controller = new AbortController()
  overviewController = controller
  loading.value = true
  error.value = ''
  try {
    const result = await api.get<GoalOverview>(`/goals/${encodeURIComponent(expectedGoalId)}/overview`, { signal: controller.signal })
    if (requestId !== latestRequestId || expectedGoalId !== goalId.value || controller.signal.aborted) return
    overview.value = result.data
    priorityDraft.value = result.data.goal.priority
  } catch (e) {
    if (requestId !== latestRequestId || expectedGoalId !== goalId.value || controller.signal.aborted) return
    error.value = errorMessage(e)
  } finally {
    if (requestId === latestRequestId && !controller.signal.aborted) loading.value = false
  }
}

async function updatePriority() {
  if (!goal.value || priorityDraft.value === goal.value.priority) return
  try {
    await api.patch(`/goals/${goalId.value}/runtime`, { priority: priorityDraft.value })
    app.notify('目标优先级已更新；这不产生新的正式计划版本。', 'success')
    await load()
  } catch (e) {
    priorityDraft.value = goal.value.priority
    app.notify(errorMessage(e), 'error')
  }
}

async function goalAction(action: 'PAUSE' | 'RESUME' | 'REQUEST_ACCEPTANCE') {
  if (actionLoading.value) return
  actionLoading.value = action
  try {
    await api.post(`/goals/${goalId.value}/actions`, { action })
    const copy = action === 'PAUSE' ? '目标已暂停。' : action === 'RESUME' ? '目标已恢复为进行中。' : '目标已进入待验收状态，请独立执行目标验收。'
    app.notify(copy, 'success')
    await load()
  } catch (e) {
    app.notify(errorMessage(e), 'error')
  } finally {
    actionLoading.value = ''
  }
}

function askTerminate() {
  confirm.value = {
    kind: 'terminate',
    title: '终止这个目标？',
    message: 'TERMINATED 是不可恢复的终态：终止后不能继续执行、安排或验收。\n目标本身不会被软删除，正式版本、历史执行记录、反馈和验收事实都会继续保留。',
    label: '终止目标',
  }
}

function askDelete() {
  confirm.value = {
    kind: 'delete',
    title: '软删除这个目标？',
    message: '软删除只设置 deletedAt，使目标从默认列表隐藏；不会物理删除目标、Working Plan、正式版本或任何执行/验收事实，之后可以恢复。\n它不是终止目标。',
    label: '软删除目标',
  }
}

async function runConfirm() {
  if (!confirm.value || confirmLoading.value) return
  confirmLoading.value = true
  try {
    if (confirm.value.kind === 'terminate') {
      await api.post(`/goals/${goalId.value}/actions`, { action: 'TERMINATE' })
      app.notify('目标已终止。历史事实继续保留。', 'success')
      confirm.value = null
      await load()
    } else {
      await api.delete(`/goals/${goalId.value}`)
      app.notify('目标已软删除，可在目标列表开启「包含已删除」后恢复。', 'success')
      confirm.value = null
      await router.push(routes.goals())
    }
  } catch (e) {
    app.notify(errorMessage(e), 'error')
  } finally {
    confirmLoading.value = false
  }
}

async function phaseAction(phase: Phase, action: 'START' | 'PAUSE' | 'RESUME') {
  if (actionLoading.value) return
  actionLoading.value = `${phase.id}:${action}`
  try {
    await api.post(`/phases/${phase.id}/actions`, { action })
    app.notify(action === 'START' ? `阶段「${phase.name}」已开始。` : action === 'PAUSE' ? `阶段「${phase.name}」已暂停。` : `阶段「${phase.name}」已恢复。`, 'success')
    await load()
  } catch (e) {
    app.notify(errorMessage(e), 'error')
  } finally {
    actionLoading.value = ''
  }
}

function openPhaseAcceptance(phase: Phase) {
  acceptanceTarget.value = {
    type: 'phase',
    id: phase.id,
    name: phase.name,
    criteria: phase.acceptanceCriteria,
    requiredEvidence: phase.requiredEvidence,
  }
  acceptanceOpen.value = true
}

function openGoalAcceptance() {
  if (!goal.value) return
  acceptanceTarget.value = {
    type: 'goal',
    id: goal.value.id,
    name: goal.value.title,
    criteria: goal.value.completionCriteria,
    requiredEvidence: [],
  }
  acceptanceOpen.value = true
}

function openReopenPlan(phase: Phase) {
  void router.push({ path: routes.goalPlan(goalId.value), query: { reopen: phase.id } })
}

watch(
  goalId,
  () => {
    resetGoalRecords()
    acceptanceOpen.value = false
    activeTab.value = queryTab()
    overview.value = null
    error.value = ''
    loading.value = true
    if (route.query.tab !== undefined && route.query.tab !== activeTab.value) syncTabQuery(activeTab.value)
    void load()
    if (activeTab.value === 'records') void loadGoalRecords()
  },
)
watch(
  () => route.query.tab,
  () => {
    const tab = queryTab()
    if (route.query.tab !== undefined && route.query.tab !== tab) syncTabQuery(tab)
    setActiveTab(tab, false)
  },
)
onMounted(() => {
  if (route.query.tab !== undefined && route.query.tab !== activeTab.value) syncTabQuery(activeTab.value)
  void load()
  if (activeTab.value === 'records') void loadGoalRecords()
})
onUnmounted(() => {
  latestRequestId += 1
  overviewController?.abort()
  resetGoalRecords()
})
</script>

<template>
  <div class="page goal-detail-page">
    <ErrorBlock v-if="error" :message="error" @retry="load" />
    <template v-else-if="loading && !overview">
      <section class="card card-pad"><LoadingBlock :rows="5" label="正在读取目标概览" /></section>
    </template>
    <template v-else-if="overview && goal">
      <ContextBreadcrumb :items="breadcrumbItems" class="goal-breadcrumb" />

      <header class="goal-header">
        <div class="goal-header-main">
          <div class="badge-row">
            <StatusBadge :status="goal.status" :label="goalStatusLabel(goal.status)" />
            <span class="badge badge-neutral">{{ priorityLabel(goal.priority) }}优先级</span>
            <span v-if="goal.deletedAt" class="badge badge-danger">已删除 · 可恢复</span>
          </div>
          <p class="eyebrow" style="margin-top: 0.8rem">Goal workspace / 目标详情</p>
          <h1 class="page-title">{{ goal.title }}</h1>
          <p v-if="goal.description" class="goal-description">{{ goal.description }}</p>
          <div class="goal-header-meta">
            <span v-if="goal.startDate || goal.dueDate"><CalendarRange :size="15" aria-hidden="true" />{{ goal.startDate ? formatDate(goal.startDate) : '未设置开始' }} → {{ goal.dueDate ? formatDate(goal.dueDate) : '未设置截止' }}</span>
            <span><History :size="15" aria-hidden="true" />当前正式版本 V{{ overview.headVersion?.versionNumber ?? '—' }}</span>
            <span><RefreshCw :size="15" aria-hidden="true" />更新于 {{ formatDateTime(goal.updatedAt) }}</span>
          </div>
        </div>
        <div class="goal-header-actions">
          <RouterLink :to="routes.goalPlan(goalId)" class="btn btn-primary">
            <FilePenLine :size="17" aria-hidden="true" />编辑 Working Plan
          </RouterLink>
          <RouterLink :to="routes.goalReview(goalId)" class="btn btn-secondary">
            <Network :size="16" aria-hidden="true" />审查整个 WorkPlan
          </RouterLink>
          <RouterLink :to="routes.goalAi(goalId)" class="btn btn-secondary">
            <Sparkles :size="16" aria-hidden="true" />AI 辅助
          </RouterLink>
          <RouterLink :to="routes.goalVersions(goalId)" class="btn btn-secondary">
            <History :size="17" aria-hidden="true" />版本历史
          </RouterLink>

          <details class="goal-more-actions">
            <summary class="btn btn-ghost">更多操作</summary>
            <div class="goal-more-actions-menu">
              <button
                v-if="goal.status === 'ACTIVE'"
                type="button"
                class="btn btn-secondary"
                :disabled="Boolean(actionLoading)"
                @click="goalAction('PAUSE')"
              >
                <LoaderCircle v-if="actionLoading === 'PAUSE'" :size="16" class="spin" aria-hidden="true" />
                <Pause v-else :size="16" aria-hidden="true" />
                暂停目标
              </button>

              <button
                v-if="goal.status === 'ON_HOLD'"
                type="button"
                class="btn btn-primary"
                :disabled="Boolean(actionLoading)"
                @click="goalAction('RESUME')"
              >
                <LoaderCircle v-if="actionLoading === 'RESUME'" :size="16" class="spin" aria-hidden="true" />
                <Play v-else :size="16" aria-hidden="true" />
                恢复目标
              </button>

              <button
                v-if="['ACTIVE', 'ON_HOLD', 'PENDING_ACCEPTANCE'].includes(goal.status)"
                type="button"
                class="btn btn-danger"
                @click="askTerminate"
              >
                终止目标
              </button>

              <button type="button" class="btn btn-ghost danger-text" @click="askDelete">
                <Trash2 :size="16" aria-hidden="true" />软删除目标
              </button>
            </div>
          </details>
        </div>
      </header>

      <div v-if="overview.workspace.hasUncommittedChanges" class="notice-bar" role="status">
        <span><strong>Working Plan 有未提交修改。</strong> 草稿不会影响当前的今日行动或正式版本；提交后才会生成新的正式计划版本。</span>
        <RouterLink :to="routes.goalPlan(goalId)" class="btn btn-sm btn-accent">审阅并提交</RouterLink>
      </div>

      <section v-if="nextAction" class="next-card card">
        <div class="next-copy">
          <span class="next-eyebrow"><Sparkles :size="15" aria-hidden="true" />{{ nextAction.eyebrow }}</span>
          <h2>{{ nextAction.title }}</h2>
          <p>{{ nextAction.description }}</p>
        </div>
        <div class="next-actions">
          <RouterLink v-if="nextAction.to" :to="nextAction.to" class="btn btn-primary btn-lg">{{ nextAction.label }}<ArrowRight :size="17" aria-hidden="true" /></RouterLink>
          <button v-else type="button" class="btn btn-lg" :class="nextAction.tone === 'accent' ? 'btn-accent' : 'btn-primary'" :disabled="Boolean(actionLoading)" @click="nextAction.run">{{ nextAction.label }}</button>
          <RouterLink v-if="nextAction.to" :to="routes.goalPlan(goalId)" class="text-link small">打开 Working Plan<ArrowRight :size="14" aria-hidden="true" /></RouterLink>
        </div>
      </section>

      <div class="goal-fact-grid">
        <div class="fact-tile">
          <span class="fact-label">当前阶段</span>
          <strong>{{ overview.hasPhases ? overview.currentPhase?.name ?? '无待推进阶段' : '无阶段目标' }}</strong>
          <small v-if="overview.hasPhases && overview.currentPhase">{{ phaseStatusLabel(overview.currentPhase.status) }} · 第 {{ overview.currentPhase.sequence }} 阶段</small>
          <small v-else-if="!overview.hasPhases">直接由当前计划中的必要任务组成</small>
        </div>
        <div class="fact-tile">
          <span class="fact-label">正式计划</span>
          <strong>V{{ overview.headVersion?.versionNumber ?? '—' }}</strong>
          <small>{{ overview.headVersion ? formatDateTime(overview.headVersion.createdAt) : '缺少版本' }} · 只保存正式定义</small>
        </div>
        <div class="fact-tile">
          <span class="fact-label">当前计划任务</span>
          <strong v-if="tasks.length > 0">
            {{ completedTaskCount }} / {{ tasks.length }} 项已完成
          </strong>
          <strong v-else>尚未添加任务</strong>
          <small v-if="tasks.length > 0">
            任务完成不等于阶段或目标验收通过
          </small>
          <small v-else>
            当前正式计划中还没有必要任务
          </small>
        </div>
        <div class="fact-tile">
          <span class="fact-label">目标优先级</span>
          <select v-model="priorityDraft" class="select compact-select" aria-label="目标优先级" @change="updatePriority">
            <option v-for="priority in PRIORITIES" :key="priority" :value="priority">{{ priorityLabel(priority) }}</option>
          </select>
          <small>由用户设定，用于辅助每日计划安排；不进入正式计划快照</small>
        </div>
      </div>

      <nav class="tabs" aria-label="目标详情分区">
        <button type="button" class="tab" :aria-selected="activeTab === 'overview'" role="tab" @click="setActiveTab('overview')">概览</button>
        <button type="button" class="tab" :aria-selected="activeTab === 'structure'" role="tab" @click="setActiveTab('structure')">阶段与任务<span class="tab-count">{{ phases.length }} 阶段 · {{ tasks.length }} 任务</span></button>
        <button type="button" class="tab" :aria-selected="activeTab === 'records'" role="tab" @click="setActiveTab('records')">行动与反馈<span class="tab-count">{{ goalRecordsLoaded ? goalRecordsPagination.total : '—' }}</span></button>
        <button type="button" class="tab" :aria-selected="activeTab === 'acceptance'" role="tab" @click="setActiveTab('acceptance')">目标验收<span class="tab-count">{{ overview.goalAcceptances.length }}</span></button>
      </nav>

      <div v-if="activeTab === 'overview'" class="tab-panel">
        <div class="split-2">
          <div class="stack-lg">
            <section class="card card-pad">
              <div class="section-heading">
                <div>
                  <h2 class="section-title">目标正式定义</h2>
                  <p class="section-kicker">这些字段只能通过 Working Plan 正式提交来修改。</p>
                </div>
                <RouterLink :to="routes.goalPlan(goalId)" class="text-link">在 Working Plan 中编辑<ArrowRight :size="15" aria-hidden="true" /></RouterLink>
              </div>
              <dl class="definition-list">
                <div>
                  <dt>预期结果</dt>
                  <dd>{{ goal.expectedResult }}</dd>
                </div>
                <div>
                  <dt>整体完成标准</dt>
                  <dd>
                    <ul class="criteria-list">
                      <li v-for="(item, index) in goal.completionCriteria" :key="index">{{ item }}</li>
                    </ul>
                  </dd>
                </div>
              </dl>
            </section>

            <section class="card card-pad">
              <div class="section-heading">
                <div>
                  <h2 class="section-title">目标推进</h2>
                  <p class="section-kicker">{{ overview.hasPhases ? '进度只按阶段验收计算，不使用任务数量或执行次数。' : '无阶段目标不显示虚构百分比，只展示必要任务与验收状态。' }}</p>
                </div>
              </div>
              <template v-if="overview.hasPhases && overview.progress">
                <div class="progress-main">
                  <div class="progress-copy">
                    <strong>{{ overview.progress.acceptedPhases }} / {{ overview.progress.totalPhases }} 个阶段已通过验收</strong>
                    <span class="muted small">只有 PhaseAcceptance PASS 的阶段才计入这里。</span>
                  </div>
                  <div class="progress-track" role="progressbar" :aria-valuenow="overview.progress.acceptedPhases" aria-valuemin="0" :aria-valuemax="overview.progress.totalPhases" aria-label="已通过验收阶段数">
                    <div class="progress-value" :style="{ width: progressWidth }" />
                  </div>
                </div>
                <ol class="phase-roadmap list-reset">
                  <li v-for="phase in phases" :key="phase.id" class="roadmap-step">
                    <span class="roadmap-index" :class="{ done: phase.status === 'ACCEPTED', current: phase.id === overview.currentPhase?.id }">
                      <CircleCheck v-if="phase.status === 'ACCEPTED'" :size="17" aria-hidden="true" />
                      <span v-else>{{ phase.sequence }}</span>
                    </span>
                    <div class="grow">
                      <div class="row between align-start">
                        <RouterLink :to="routes.phaseDetail(goalId, phase.id)" class="roadmap-name">{{ phase.name }}</RouterLink>
                        <StatusBadge :status="phase.status" :label="phaseStatusLabel(phase.status)" />
                      </div>
                      <p class="tiny muted" style="margin: 0.25rem 0 0">{{ phase.expectedResult }}</p>
                    </div>
                  </li>
                </ol>
              </template>
              <template v-else>
                <div class="no-phase-summary">
                  <div class="progress-copy">
                    <strong>{{ completedTaskCount }} / {{ tasks.length }} 项当前计划任务已完成</strong>
                    <span class="muted small">这不是目标进度百分比。目标完成仍需要独立 GoalAcceptance。</span>
                  </div>
                  <div class="task-check-grid">
                    <RouterLink v-for="task in tasks" :key="task.id" :to="routes.taskDetail(task.id)" class="task-check-chip" :class="{ done: task.status === 'COMPLETED' }">
                      <CircleCheck v-if="task.status === 'COMPLETED'" :size="16" aria-hidden="true" />
                      <span v-else class="unchecked-dot" aria-hidden="true" />
                      <span class="grow">{{ task.title }}</span>
                      <small>{{ taskStatusLabel(task.status) }}</small>
                    </RouterLink>
                  </div>
                </div>
              </template>
            </section>
          </div>

          <aside class="stack-lg">
            <section class="card card-pad">
              <h2 class="section-title" style="margin-bottom: 0.85rem">Working Plan 状态</h2>
              <dl class="mini-facts">
                <div><dt>工作区基准</dt><dd>V{{ overview.headVersion?.versionNumber ?? '—' }} <span class="tiny muted">({{ overview.workspace.baseVersionId.slice(0, 8) }}…)</span></dd></div>
                <div><dt>草稿状态</dt><dd><span class="badge" :class="overview.workspace.hasUncommittedChanges ? 'badge-warning' : 'badge-success'">{{ overview.workspace.hasUncommittedChanges ? '存在未提交修改' : '与正式版本一致' }}</span></dd></div>
                <div><dt>最近保存</dt><dd>{{ formatDateTime(overview.workspace.updatedAt) }}</dd></div>
              </dl>
              <RouterLink :to="routes.goalPlan(goalId)" class="btn btn-secondary" style="width: 100%; margin-top: 0.9rem"><FilePenLine :size="16" aria-hidden="true" />打开 Working Plan</RouterLink>
            </section>

            <section v-if="overview.hasPhases" class="card card-pad">
              <h2 class="section-title" style="margin-bottom: 0.85rem">阶段概览</h2>
              <ul class="list-reset side-phase-list">
                <li v-for="phase in phases" :key="phase.id">
                  <RouterLink :to="routes.phaseDetail(goalId, phase.id)" class="side-phase card-interactive">
                    <span class="grow"><strong>{{ phase.sequence }} · {{ phase.name }}</strong><small>{{ phase.progress.completedTasks }} / {{ phase.progress.totalTasks }} 项任务完成</small></span>
                    <StatusBadge :status="phase.status" :label="phaseStatusLabel(phase.status)" />
                  </RouterLink>
                </li>
              </ul>
            </section>
          </aside>
        </div>
      </div>

      <div v-else-if="activeTab === 'structure'" class="tab-panel">
        <GoalHierarchyTree :goal-id="goalId" :phases="phases" :tasks="tasks">
          <template #phase-actions="{ phase }">
            <RouterLink :to="routes.phaseDetail(goalId, phase.id)" class="btn btn-secondary btn-sm">查看阶段详情与验收历史</RouterLink>
            <button v-if="phase.status === 'NOT_STARTED'" type="button" class="btn btn-primary btn-sm" :disabled="Boolean(actionLoading)" @click="phaseAction(phase, 'START')"><Play :size="15" aria-hidden="true" />开始阶段</button>
            <button v-if="phase.status === 'ACTIVE'" type="button" class="btn btn-secondary btn-sm" :disabled="Boolean(actionLoading)" @click="phaseAction(phase, 'PAUSE')"><Pause :size="15" aria-hidden="true" />暂停阶段</button>
            <button v-if="phase.status === 'PENDING_ACCEPTANCE'" type="button" class="btn btn-accent btn-sm" @click="openPhaseAcceptance(phase)"><ShieldCheck :size="15" aria-hidden="true" />执行阶段验收</button>
            <button v-if="phase.status === 'ON_HOLD'" type="button" class="btn btn-primary btn-sm" :disabled="Boolean(actionLoading)" @click="phaseAction(phase, 'RESUME')"><Play :size="15" aria-hidden="true" />{{ phase.statusBeforeHold === 'ACCEPTED' ? '明确恢复阶段' : '恢复阶段' }}</button>
            <button v-if="phase.status === 'ACCEPTED'" type="button" class="btn btn-secondary btn-sm" @click="openReopenPlan(phase)"><RotateCcw :size="15" aria-hidden="true" />通过正式计划重新打开</button>
          </template>
        </GoalHierarchyTree>
      </div>

      <div v-else-if="activeTab === 'records'" class="tab-panel split-2">
        <section class="card card-pad">
          <div class="section-heading">
            <div>
              <h2 class="section-title">行动记录</h2>
              <p class="section-kicker">按记录日期与创建时间倒序展示该目标的真实执行事实；每页 10 条。</p>
            </div>
            <span class="small muted">{{ goalRecordsLoaded ? `共 ${goalRecordsPagination.total} 条` : '总数 —' }}</span>
          </div>
          <ErrorBlock v-if="goalRecordsError" :message="goalRecordsError" @retry="loadGoalRecords" />
          <div v-else-if="goalRecordsLoading || !goalRecordsLoaded" class="loading-block">
            <LoadingBlock :rows="4" label="正在读取目标行动记录" />
          </div>
          <EmptyState v-else-if="goalRecords.length === 0" title="还没有执行记录" description="在日常安排中把任务放到某一天，系统才会生成 PENDING 记录。">
            <RouterLink :to="routes.tasks()" class="btn btn-secondary">去任务页安排</RouterLink>
          </EmptyState>
          <template v-else>
            <div class="goal-records-list" aria-label="目标行动记录列表">
              <RecordListItem
                v-for="record in goalRecords"
                :key="record.id"
                :record="record"
                @confirm="openGoalRecordConfirm"
              />
            </div>
            <div class="pagination" aria-label="目标行动记录分页">
              <button type="button" class="btn btn-secondary btn-sm" :disabled="goalRecordsPagination.page <= 1" @click="goGoalRecordsPage(goalRecordsPagination.page - 1)">上一页</button>
              <span>第 {{ goalRecordsPagination.page }} / {{ goalRecordsPagination.totalPages }} 页 · 共 {{ goalRecordsPagination.total }} 条</span>
              <button type="button" class="btn btn-secondary btn-sm" :disabled="goalRecordsPagination.page >= goalRecordsPagination.totalPages" @click="goGoalRecordsPage(goalRecordsPagination.page + 1)">下一页</button>
            </div>
          </template>
          <div style="margin-top: 1rem">
            <RouterLink :to="{ path: routes.records(), query: { goalId } }" class="text-link">查看该目标全部行动记录<ArrowRight :size="15" aria-hidden="true" /></RouterLink>
          </div>
        </section>
        <section class="card card-pad">
          <div class="section-heading">
            <div><h2 class="section-title">最近反馈</h2><p class="section-kicker">仅显示最近 5 条；反馈是独立业务对象，不是执行记录的普通字段。</p></div>
          </div>
          <ul v-if="overview.recentFeedbacks.length" class="list-reset stack">
            <li v-for="item in overview.recentFeedbacks" :key="item.id" class="feedback-mini">
              <p class="small" style="margin: 0"><strong>实际结果：</strong>{{ item.actualResult || '未填写' }}</p>
              <p v-if="item.problem" class="small" style="margin: 0.3rem 0 0"><strong>问题：</strong>{{ item.problem }}</p>
              <p v-if="item.nextAction" class="small muted" style="margin: 0.3rem 0 0"><strong>下一步：</strong>{{ item.nextAction }}</p>
              <span class="tiny muted">{{ formatDateTime(item.createdAt) }}</span>
            </li>
          </ul>
          <EmptyState v-else title="还没有反馈" description="在行动记录详情中，可以为一次执行单独添加复盘反馈。" />
        </section>
      </div>

      <div v-else-if="activeTab === 'acceptance'" class="tab-panel">
        <div class="split-2">
          <section class="card card-pad">
            <div class="section-heading">
              <div>
                <h2 class="section-title">目标验收</h2>
                <p class="section-kicker">目标验收独立于阶段验收；所有阶段通过后仍需由你确认目标完成。</p>
              </div>
              <button v-if="goal.status === 'PENDING_ACCEPTANCE'" type="button" class="btn btn-accent" @click="openGoalAcceptance"><ShieldCheck :size="17" aria-hidden="true" />执行目标验收</button>
            </div>

            <div v-if="goal.status === 'ACTIVE'" class="acceptance-entry">
              <div class="row align-start">
                <span class="entry-icon" :class="{ ok: overview.prerequisites.met }" aria-hidden="true">
                  <CircleCheck v-if="overview.prerequisites.met" :size="20" /><CircleAlert v-else :size="20" />
                </span>
                <div class="grow">
                  <h3>{{ overview.prerequisites.met ? '目标已经具备验收前置条件。' : '目标验收前置条件尚未满足。' }}</h3>
                  <ul v-if="!overview.prerequisites.met" class="criteria-list small">
                    <li v-for="(reason, index) in overview.prerequisites.reasons" :key="index">{{ reason }}</li>
                  </ul>
                  <p v-else class="small muted">确认进入待验收状态后，再独立执行目标验收。</p>
                </div>
              </div>
              <button v-if="overview.prerequisites.met" type="button" class="btn btn-primary" :disabled="Boolean(actionLoading)" @click="goalAction('REQUEST_ACCEPTANCE')">
                <LoaderCircle v-if="actionLoading === 'REQUEST_ACCEPTANCE'" :size="16" class="spin" aria-hidden="true" />
                申请进入待验收
              </button>
            </div>
            <p v-else-if="goal.status === 'PENDING_ACCEPTANCE'" class="alert alert-info">目标当前处于 <strong>PENDING_ACCEPTANCE</strong>。请查看下面的完成标准，确认实际证据，再点击「执行目标验收」。</p>
            <p v-else-if="goal.status === 'COMPLETED'" class="alert alert-success">目标已于最近一次 GoalAcceptance 通过后进入 COMPLETED。历史目标验收记录保留在右侧，重新打开目标必须通过正式计划变更。</p>
            <p v-else-if="goal.status === 'ON_HOLD'" class="alert alert-warning">目标当前已暂停。请先在目标页恢复目标，再进行验收流程。</p>
            <p v-else class="alert alert-danger">目标已终止，不能验收或恢复。</p>

            <div class="criteria-review">
              <h3>目标整体完成标准</h3>
              <ul class="criteria-list">
                <li v-for="(item, index) in goal.completionCriteria" :key="index">{{ item }}</li>
              </ul>
              <p class="help">证据必须可检查。验收是用户的独立判断，系统不会按任务完成数或执行次数自动验收。</p>
            </div>
          </section>

          <section class="card card-pad">
            <h2 class="section-title" style="margin-bottom: 0.85rem">目标验收历史</h2>
            <ul v-if="overview.goalAcceptances.length" class="list-reset history-list">
              <li v-for="item in overview.goalAcceptances" :key="item.id" class="history-item">
                <div class="row between align-start">
                  <span class="badge" :class="item.result === 'PASS' ? 'badge-success' : 'badge-danger'">{{ item.result }} · {{ acceptanceResultLabel(item.result) }}</span>
                  <time class="tiny muted">{{ formatDateTime(item.acceptedAt) }}</time>
                </div>
                <p v-if="item.reason" class="small" style="margin: 0.55rem 0 0">{{ item.reason }}</p>
                <div v-if="item.evidence.length" class="evidence-box">
                  <strong class="tiny">验收证据</strong>
                  <ul class="criteria-list small" style="margin-top: 0.25rem"><li v-for="(evidence, index) in item.evidence" :key="index">{{ formatEvidence(evidence) }}</li></ul>
                </div>
                <p class="tiny muted" style="margin: 0.5rem 0 0">验收时正式版本 ID · <span class="mono">{{ item.planVersionId.slice(0, 12) }}…</span></p>
              </li>
            </ul>
            <EmptyState v-else title="还没有目标验收记录" description="只有你独立执行目标验收后，这里才会出现不可覆盖的 PASS / FAIL 记录。" />
          </section>
        </div>
      </div>
    </template>

    <AcceptanceModal
      :open="acceptanceOpen"
      :target-type="acceptanceTarget.type"
      :target-id="acceptanceTarget.id"
      :target-name="acceptanceTarget.name"
      :criteria="acceptanceTarget.criteria"
      :required-evidence="acceptanceTarget.requiredEvidence"
      @close="acceptanceOpen = false"
      @accepted="load"
    />

    <ExecutionConfirmModal
      v-for="session in confirmSessions"
      :key="session.key"
      :open="confirmOpen && session.key === activeConfirmKey"
      :record="session.record"
      @close="closeGoalRecordConfirm(session.key)"
      @confirmed="onGoalRecordConfirmed(session.key, $event)"
      @conflict="onGoalRecordConflict(session.key)"
    />

    <ConfirmDialog
      :open="Boolean(confirm)"
      :title="confirm?.title ?? ''"
      :message="confirm?.message ?? ''"
      :confirm-label="confirm?.label ?? '确认'"
      tone="danger"
      :loading="confirmLoading"
      @cancel="confirm = null"
      @confirm="runConfirm"
    />
  </div>
</template>

<style scoped>
.goal-records-list {
  display: flex;
  flex-direction: column;
  gap: 0.75rem;
  min-width: 0;
}

.goal-breadcrumb {
  align-self: flex-start;
}

.goal-header {
  display: flex;
  justify-content: space-between;
  align-items: flex-start;
  flex-wrap: wrap;
  gap: 1.25rem;
  padding-bottom: 1.25rem;
  border-bottom: 1px solid var(--color-border);
}

.goal-header-main {
  flex: 1 1 28rem;
  min-width: 0;
}

.goal-description {
  margin: 0.65rem 0 0;
  max-width: 72ch;
  color: var(--color-muted-foreground);
  white-space: pre-line;
}

.goal-header-meta {
  display: flex;
  flex-wrap: wrap;
  gap: 0.45rem 1rem;
  margin-top: 0.9rem;
  font-size: 0.8rem;
  color: var(--color-muted-foreground);
}

.goal-header-meta span {
  display: inline-flex;
  align-items: center;
  gap: 0.3rem;
}

.goal-header-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 0.5rem;
  justify-content: flex-end;
  align-items: flex-start;
}

.goal-more-actions {
  position: relative;
}

.goal-more-actions > summary {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
  list-style: none;
}

.goal-more-actions > summary::-webkit-details-marker {
  display: none;
}

.goal-more-actions-menu {
  position: absolute;
  z-index: 20;
  top: calc(100% + 0.4rem);
  right: 0;
  display: flex;
  flex-direction: column;
  gap: 0.35rem;
  min-width: 10rem;
  padding: 0.55rem;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-md);
  background: var(--color-surface);
  box-shadow: var(--shadow-md, 0 8px 24px rgba(15, 23, 42, 0.12));
}

.goal-more-actions-menu .btn {
  justify-content: flex-start;
  width: 100%;
}

.next-card {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 1.25rem;
  flex-wrap: wrap;
  padding: 1.35rem;
  border-left: 4px solid var(--color-accent);
  background: #fffdf8;
}

.next-copy {
  flex: 1 1 28rem;
  min-width: 0;
}

.next-eyebrow {
  display: inline-flex;
  align-items: center;
  gap: 0.3rem;
  font-size: 0.75rem;
  font-weight: 700;
  letter-spacing: 0.04em;
  color: var(--color-accent-strong);
  text-transform: uppercase;
}

.next-copy h2 {
  margin: 0.35rem 0 0.25rem;
  font-size: 1.25rem;
  color: var(--color-primary-dark);
  text-wrap: balance;
}

.next-copy p {
  margin: 0;
  max-width: 75ch;
  color: var(--color-muted-foreground);
  font-size: 0.9rem;
}

.next-actions {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 0.45rem;
}

.goal-fact-grid {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 0.8rem;
}

.fact-tile {
  display: flex;
  flex-direction: column;
  gap: 0.25rem;
  padding: 1rem;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-md);
  background: var(--color-surface);
  min-width: 0;
}

.fact-label {
  font-size: 0.72rem;
  text-transform: uppercase;
  letter-spacing: 0.06em;
  color: var(--color-muted-foreground);
  font-weight: 650;
}

.fact-tile strong {
  font-size: 1.02rem;
  color: var(--color-primary-dark);
  overflow-wrap: anywhere;
}

.fact-tile small {
  font-size: 0.75rem;
  color: var(--color-muted-foreground);
  line-height: 1.45;
}

.compact-select {
  min-height: 38px;
  padding: 0.35rem 0.5rem;
  font-weight: 650;
}

.tab-count {
  display: inline-grid;
  place-items: center;
  min-width: 22px;
  height: 20px;
  padding: 0 0.35rem;
  border-radius: 999px;
  background: rgba(148, 163, 184, 0.18);
  font-size: 0.7rem;
  white-space: nowrap;
}

.tab[aria-selected='true'] .tab-count {
  background: rgba(255, 255, 255, 0.15);
}

.tab-panel {
  min-width: 0;
}

.definition-list {
  display: flex;
  flex-direction: column;
  gap: 1rem;
  margin: 0;
}

.definition-list dt {
  margin-bottom: 0.3rem;
  font-size: 0.77rem;
  font-weight: 650;
  color: var(--color-muted-foreground);
  text-transform: uppercase;
  letter-spacing: 0.05em;
}

.definition-list dd {
  margin: 0;
  line-height: 1.7;
  white-space: pre-line;
}

.criteria-list {
  margin: 0;
  padding-left: 1.25rem;
  display: flex;
  flex-direction: column;
  gap: 0.3rem;
}

.progress-main {
  display: flex;
  flex-direction: column;
  gap: 0.75rem;
}

.progress-copy {
  display: flex;
  flex-direction: column;
  gap: 0.25rem;
}

.progress-copy strong {
  color: var(--color-primary-dark);
  font-size: 0.95rem;
}

.phase-roadmap {
  display: flex;
  flex-direction: column;
  gap: 0;
  margin-top: 1rem;
}

.roadmap-step {
  position: relative;
  display: flex;
  gap: 0.75rem;
  padding-bottom: 1rem;
}

.roadmap-step:last-child {
  padding-bottom: 0;
}

.roadmap-step:not(:last-child)::before {
  content: '';
  position: absolute;
  left: 15px;
  top: 30px;
  bottom: 0;
  width: 1px;
  background: var(--color-border);
}

.roadmap-index {
  position: relative;
  z-index: 1;
  display: grid;
  place-items: center;
  width: 32px;
  height: 32px;
  flex: 0 0 auto;
  border: 1px solid var(--color-border);
  border-radius: 50%;
  background: var(--color-surface);
  font-size: 0.78rem;
  font-weight: 700;
  color: var(--color-muted-foreground);
}

.roadmap-index.done {
  border-color: var(--color-primary);
  background: var(--color-primary-soft);
  color: var(--color-primary-strong);
}

.roadmap-index.current {
  border-color: var(--color-accent);
  box-shadow: 0 0 0 3px var(--color-accent-soft);
}

.roadmap-name {
  font-size: 0.92rem;
  font-weight: 700;
  color: var(--color-primary-dark);
}

.task-check-grid {
  display: flex;
  flex-direction: column;
  gap: 0.4rem;
  margin-top: 0.8rem;
}

.task-check-chip {
  display: flex;
  align-items: center;
  gap: 0.5rem;
  padding: 0.55rem 0.65rem;
  border: 1px solid var(--color-border);
  border-radius: 10px;
  color: var(--color-foreground);
  font-size: 0.86rem;
}

.task-check-chip:hover {
  text-decoration: none;
  border-color: var(--color-primary);
}

.task-check-chip.done {
  background: var(--color-surface-soft);
  color: var(--color-muted-foreground);
}

.task-check-chip svg {
  color: var(--color-primary-strong);
  flex: 0 0 auto;
}

.task-check-chip small {
  color: var(--color-muted-foreground);
}

.unchecked-dot {
  width: 16px;
  height: 16px;
  border: 1.5px solid var(--color-border-strong);
  border-radius: 50%;
  flex: 0 0 auto;
}

.mini-facts {
  display: flex;
  flex-direction: column;
  gap: 0.65rem;
  margin: 0;
}

.mini-facts > div {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 0.75rem;
  flex-wrap: wrap;
}

.mini-facts dt {
  font-size: 0.78rem;
  color: var(--color-muted-foreground);
}

.mini-facts dd {
  margin: 0;
  font-size: 0.82rem;
  text-align: right;
}

.side-phase-list {
  display: flex;
  flex-direction: column;
  gap: 0.3rem;
}

.side-phase {
  display: flex;
  align-items: center;
  gap: 0.5rem;
  padding: 0.5rem;
  margin: -0.5rem;
  border-radius: 10px;
}

.side-phase strong,
.side-phase small {
  display: block;
}

.side-phase strong {
  font-size: 0.83rem;
  color: var(--color-primary-dark);
}

.side-phase small {
  margin-top: 0.1rem;
  font-size: 0.72rem;
  color: var(--color-muted-foreground);
}

.feedback-mini {
  padding: 0.8rem;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-md);
  background: var(--color-surface-soft);
}

.acceptance-entry {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 1rem;
  flex-wrap: wrap;
  padding: 1rem;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-md);
  background: var(--color-surface-soft);
  margin-bottom: 1rem;
}

.entry-icon {
  display: grid;
  place-items: center;
  width: 38px;
  height: 38px;
  flex: 0 0 auto;
  border-radius: 11px;
  color: var(--color-warning);
  background: var(--color-warning-soft);
}

.entry-icon.ok {
  color: var(--color-success);
  background: var(--color-success-soft);
}

.acceptance-entry h3 {
  margin: 0 0 0.35rem;
  font-size: 0.95rem;
  color: var(--color-primary-dark);
}

.criteria-review {
  margin-top: 1rem;
  padding-top: 1rem;
  border-top: 1px solid var(--color-border);
}

.criteria-review h3 {
  margin: 0 0 0.5rem;
  font-size: 0.9rem;
  color: var(--color-primary-dark);
}

.criteria-review .help {
  margin-top: 0.65rem;
}

.history-list {
  display: flex;
  flex-direction: column;
  gap: 0.75rem;
}

.history-item {
  padding: 0.85rem;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-md);
}

.evidence-box {
  margin-top: 0.6rem;
  padding: 0.65rem;
  border-radius: 9px;
  background: var(--color-surface-soft);
}

.spin {
  animation: spin 0.8s linear infinite;
}

@keyframes spin {
  to {
    transform: rotate(360deg);
  }
}

@media (max-width: 1100px) {
  .goal-fact-grid {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
}

@media (max-width: 720px) {
  .goal-header-actions {
    justify-content: flex-start;
  }

  .goal-header-actions .btn {
    flex: 1 1 auto;
  }

  .goal-more-actions {
    flex: 1 1 auto;
  }

  .goal-more-actions > summary {
    width: 100%;
  }

  .goal-more-actions-menu {
    right: 0;
    left: auto;
  }
}

@media (max-width: 480px) {
  .goal-fact-grid {
    grid-template-columns: minmax(0, 1fr);
  }

  .next-actions,
  .next-actions .btn {
    width: 100%;
  }
}
</style>

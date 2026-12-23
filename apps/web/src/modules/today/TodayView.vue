<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { RouterLink } from 'vue-router'
import {
  ArrowLeft,
  ArrowRight,
  CalendarDays,
  Check,
  CircleAlert,
  Clock3,
  ListChecks,
  RotateCcw,
  Sparkles,
  Target,
} from 'lucide-vue-next'
import { api, errorMessage } from '../../shared/api/client'
import type { ExecutionRecordItem, ScheduleResponse } from '../../shared/api/types'
import EmptyState from '../../shared/components/EmptyState.vue'
import ErrorBlock from '../../shared/components/ErrorBlock.vue'
import LoadingBlock from '../../shared/components/LoadingBlock.vue'
import PageHeader from '../../shared/components/PageHeader.vue'
import StatusBadge from '../../shared/components/StatusBadge.vue'
import { useAppStore } from '../../stores/app'
import { addDays, relativeDateLabel, weekdayLabel } from '../../shared/utils/date'
import { formatDate, formatShortDate, goalStatusLabel, priorityLabel } from '../../shared/utils/format'
import { routes } from '../../shared/utils/routes'
import ExecutionConfirmModal from '../records/ExecutionConfirmModal.vue'
import TodayRecordRow from './components/TodayRecordRow.vue'
import {
  aggregateTodayGoals,
  applyConfirmedRecord,
  getCompletionCriteriaSummary,
  getGoalDisplayName,
  getGoalLinkState,
  getPhaseDisplayName,
  getPhaseLinkState,
  isValidIsoDate,
  partitionTodayRecords,
  resolveTodayFocusRecord,
} from './todayModel'

const app = useAppStore()
const date = ref(app.today)
const data = ref<ScheduleResponse | null>(null)
const loading = ref(true)
const error = ref('')
const confirmOpen = ref(false)
interface TodayConfirmSession {
  key: number
  record: ExecutionRecordItem
}
const confirmSessions = ref<TodayConfirmSession[]>([])
const activeConfirmKey = ref(0)
let confirmSessionSeed = 0
let disposed = false
let requestSequence = 0
let activeController: AbortController | null = null

const validDate = computed(() => isValidIsoDate(date.value))
const isToday = computed(() => validDate.value && date.value === app.today)
const relative = computed(() => (validDate.value ? relativeDateLabel(date.value, app.today) : ''))
const title = computed(() => {
  if (!validDate.value) return '请选择要查看的日期。'
  if (relative.value === '今天') return '今天，先完成最重要的一步。'
  if (relative.value === '明天') return '提前看清明天的行动。'
  if (relative.value === '昨天') return '回看昨天的行动，确认事实。'
  return `${formatShortDate(date.value)}的行动安排`
})
const dateHeading = computed(() =>
  validDate.value ? `${formatDate(date.value)} · ${weekdayLabel(date.value)}` : '',
)
const dayWord = computed(() => (isToday.value ? '今天' : '这一天'))

const groups = computed(() => partitionTodayRecords(data.value?.items))
const pendingItems = computed(() => groups.value.pending)
const blockedItems = computed(() => groups.value.blocked)
const otherConfirmedItems = computed(() => groups.value.otherConfirmed)
const confirmedItems = computed(() => [...groups.value.blocked, ...groups.value.otherConfirmed])
const focusRecord = computed(() => resolveTodayFocusRecord(data.value?.items, data.value?.focusRecordId))
const focusGoal = computed(() => (focusRecord.value ? getGoalLinkState(focusRecord.value) : null))
const focusPhase = computed(() => (focusRecord.value ? getPhaseLinkState(focusRecord.value) : null))
const focusPhaseName = computed(() => (focusRecord.value ? getPhaseDisplayName(focusRecord.value) : ''))
const focusCriteria = computed(() => (focusRecord.value ? getCompletionCriteriaSummary(focusRecord.value) : null))
const focusUnavailable = computed(() => pendingItems.value.length > 0 && !focusRecord.value)
const hasItems = computed(() => Boolean(data.value?.items.length))
const goalSummaries = computed(() => aggregateTodayGoals(data.value?.items))
const refreshing = computed(() => loading.value && Boolean(data.value))
const overviewAriaLabel = computed(() => (isToday.value ? '今日概览' : '所选日期概览'))
const emptyListDescription = computed(
  () =>
    `没有安排不代表没有执行，也不代表未执行。你可以去任务页${isToday.value ? '为今天' : '为这一天'}创建一条新的日常安排。`,
)
const loadingLabel = computed(() => (isToday.value ? '正在读取今日安排' : '正在读取这一天的安排'))

const scheduleSummary = computed(() => {
  const counts = data.value?.counts
  if (!counts || counts.total === 0) return '没有已安排的记录'
  const pieces = [`共 ${counts.total} 条`]
  if (counts.pending) pieces.push(`${counts.pending} 条待确认`)
  if (counts.confirmed) pieces.push(`${counts.confirmed} 条已确认`)
  return pieces.join(' · ')
})

async function load(options: { reset?: boolean } = {}) {
  const requestedDate = date.value
  const sequence = ++requestSequence
  activeController?.abort()
  activeController = null
  error.value = ''
  if (options.reset !== false) data.value = null
  // 空值 / 非法日期：不请求，也不把任何日期交给格式化函数。
  if (!isValidIsoDate(requestedDate)) {
    data.value = null
    loading.value = false
    return
  }
  loading.value = true
  const controller = new AbortController()
  activeController = controller
  try {
    const result = await api.get<ScheduleResponse>(`/schedule?date=${encodeURIComponent(requestedDate)}`, {
      signal: controller.signal,
    })
    // 同时校验请求代次、当前日期、响应归属日期与取消状态，任何旧响应都不得覆盖当前数据。
    if (
      sequence !== requestSequence ||
      requestedDate !== date.value ||
      controller.signal.aborted ||
      result.data.date !== requestedDate
    ) {
      return
    }
    data.value = result.data
  } catch (e) {
    if (sequence !== requestSequence || requestedDate !== date.value || controller.signal.aborted) return
    error.value = errorMessage(e)
  } finally {
    if (sequence === requestSequence) {
      loading.value = false
      if (activeController === controller) activeController = null
    }
  }
}

function shiftDate(days: number) {
  if (!isValidIsoDate(date.value)) return
  date.value = addDays(date.value, days)
}

function goToday() {
  date.value = app.today
}

function closeConfirm(key: number) {
  if (disposed || activeConfirmKey.value !== key) return
  // Keep the session until its request settles so a late success can refresh.
  confirmOpen.value = false
}

function openConfirm(record: ExecutionRecordItem) {
  // 只有 PENDING 才能确认；focusRecordId 异常指向已确认记录时同样不会打开确认。
  if (!record || record.status !== 'PENDING' || record.deletedAt) return
  if (confirmOpen.value) return
  confirmSessionSeed += 1
  const key = confirmSessionSeed
  confirmSessions.value.push({ key, record })
  activeConfirmKey.value = key
  confirmOpen.value = true
}

function onConfirmed(key: number, updated: ExecutionRecordItem) {
  const session = confirmSessions.value.find((item) => item.key === key)
  if (disposed || !session || session.record.id !== updated.id) return
  confirmSessions.value = confirmSessions.value.filter((item) => item.key !== key)
  if (activeConfirmKey.value === key) {
    confirmOpen.value = false
    activeConfirmKey.value = 0
  }
  const current = data.value
  if (current && validDate.value && current.date === date.value) {
    // 先使用弹窗返回的完整记录更新当前日期；recordDate 跨日时从当前日期移除。
    data.value = applyConfirmedRecord(current, updated)
  }
  // 再刷新当前日期（保留先行更新的内容，失败时仍由 error 状态兜底）。
  void load({ reset: false })
}

function onConflict(key: number) {
  const session = confirmSessions.value.find((item) => item.key === key)
  if (disposed || !session) return
  confirmSessions.value = confirmSessions.value.filter((item) => item.key !== key)
  // 记录已在别处确认：关闭旧弹窗、清空旧 PENDING 数据后刷新，避免对同一旧记录重复提交。
  if (activeConfirmKey.value === key) {
    confirmOpen.value = false
    activeConfirmKey.value = 0
  }
  void load()
}

function onDateChanged() {
  if (activeConfirmKey.value) closeConfirm(activeConfirmKey.value)
  void load()
}

watch(date, onDateChanged, { flush: 'sync' })
watch(
  () => app.today,
  (today, previous) => {
    if (date.value === previous) date.value = today
  },
)

onMounted(() => void load())

onBeforeUnmount(() => {
  disposed = true
  requestSequence += 1
  activeController?.abort()
  activeController = null
  confirmSessions.value = []
  activeConfirmKey.value = 0
})
</script>

<template>
  <div class="page today-page">
    <PageHeader eyebrow="Today / 今日行动" :title="title">
      <p class="page-subtitle">
        {{ dateHeading || '请选择有效日期' }}
        <span v-if="relative" class="relative-tag">{{ relative }}</span>
        <span> · 业务时区 {{ app.timeZone }}</span>
      </p>
      <template #actions>
        <div class="date-nav" role="group" aria-label="切换查看日期">
          <button type="button" class="icon-button" aria-label="前一天" :disabled="!validDate" @click="shiftDate(-1)">
            <ArrowLeft :size="18" aria-hidden="true" />
          </button>
          <label class="date-input-wrap">
            <span class="sr-only">选择业务日期</span>
            <CalendarDays :size="17" aria-hidden="true" />
            <input v-model="date" class="date-input" type="date" aria-label="选择要查看的日期" />
          </label>
          <button type="button" class="icon-button" aria-label="后一天" :disabled="!validDate" @click="shiftDate(1)">
            <ArrowRight :size="18" aria-hidden="true" />
          </button>
          <button type="button" class="btn btn-secondary btn-sm" :disabled="date === app.today" @click="goToday">回到今天</button>
        </div>
      </template>
    </PageHeader>

    <ErrorBlock v-if="error" :message="error" @retry="load" />

    <section v-else-if="!validDate" class="card card-pad invalid-date-card" role="status" data-testid="today-invalid-date">
      <EmptyState
        title="请选择有效日期"
        description="日期为空或无效时，不会读取安排，也不会格式化或显示其他日期的记录。"
      >
        <button type="button" class="btn btn-primary" @click="goToday">回到今天</button>
      </EmptyState>
    </section>

    <template v-else>
      <section class="today-overview" :aria-label="overviewAriaLabel">
        <div class="overview-main">
          <div class="overview-topline">
            <span class="eyebrow" style="color: #8ed8cb">行动节奏</span>
            <span class="dark-label">{{ scheduleSummary }}</span>
          </div>
          <div v-if="loading && !data" class="overview-skeleton">
            <LoadingBlock :rows="2" :label="loadingLabel" />
          </div>
          <template v-else>
            <div class="overview-copy">
              <h2>
                {{
                  pendingItems.length
                    ? `还有 ${pendingItems.length} 条结果等待你确认。`
                    : confirmedItems.length
                      ? isToday
                        ? '今天的记录都已经确认。'
                        : '这一天的记录都已经确认。'
                      : isToday
                        ? '今天还没有已安排的任务。'
                        : '这一天还没有已安排的任务。'
                }}
              </h2>
              <p>
                <template v-if="pendingItems.length">待确认不等于未执行。没有留下反馈的安排会一直保持待确认，不会被系统自动判定。</template>
                <template v-else-if="confirmedItems.length">每一条执行结果都已经成为事实。现在可以回看记录，或为接下来的一天做安排。</template>
                <template v-else>去任务页选择一个可以推进的任务，{{ isToday ? '安排到今天' : '安排到这一天' }}开始行动。</template>
              </p>
            </div>
            <div class="overview-metrics">
              <div class="metric">
                <span class="metric-value">{{ data?.counts.pending ?? 0 }}</span>
                <span class="metric-label">待确认</span>
              </div>
              <div class="metric">
                <span class="metric-value">{{ data?.counts.confirmed ?? 0 }}</span>
                <span class="metric-label">已确认</span>
              </div>
              <div class="metric">
                <span class="metric-value">{{ data?.counts.achieved ?? 0 }}</span>
                <span class="metric-label">取得成果</span>
              </div>
              <div class="metric">
                <span class="metric-value">{{ data?.counts.blockedZero ?? 0 }}</span>
                <span class="metric-label">0% 受阻</span>
              </div>
            </div>
          </template>
        </div>

        <div class="focus-card card" data-testid="today-focus-card">
          <div class="focus-top">
            <span class="focus-kicker"><Sparkles :size="15" aria-hidden="true" />当前行动</span>
            <span v-if="focusRecord" class="badge badge-pending">待确认</span>
            <span v-else-if="pendingItems.length" class="badge badge-neutral">待确认 {{ pendingItems.length }} 条</span>
            <span v-else-if="hasItems" class="badge badge-success">待确认已清空</span>
          </div>
          <template v-if="focusRecord && focusCriteria && focusGoal && focusPhase">
            <div class="focus-context">
              <span class="focus-context-item">
                <span class="context-prefix">当前目标：</span>
                <RouterLink
                  v-if="focusGoal.available"
                  :to="routes.goalDetail(focusRecord.goalId)"
                  class="focus-goal-link"
                  data-testid="today-focus-goal-link"
                >{{ getGoalDisplayName(focusRecord) }}</RouterLink>
                <span v-else class="focus-goal focus-goal-unavailable" data-testid="today-focus-goal-unavailable">
                  {{ getGoalDisplayName(focusRecord) }}<span v-if="focusGoal.note" class="context-note"> · {{ focusGoal.note }}</span>
                </span>
              </span>
              <span class="focus-context-sep" aria-hidden="true">·</span>
              <span class="focus-context-item">
                <span class="context-prefix">当前阶段：</span>
                <RouterLink
                  v-if="focusPhase.available && focusRecord.phaseId"
                  :to="routes.phaseDetail(focusRecord.goalId, focusRecord.phaseId)"
                  class="focus-goal-link"
                  data-testid="today-focus-phase-link"
                >{{ focusPhaseName }}</RouterLink>
                <span
                  v-else
                  class="focus-goal"
                  :class="{ 'focus-goal-unavailable': focusPhase.hasPhase }"
                  data-testid="today-focus-phase-text"
                >
                  {{ focusPhaseName }}<span v-if="focusPhase.note" class="context-note"> · {{ focusPhase.note }}</span>
                </span>
              </span>
            </div>
            <h2 class="focus-title">
              <RouterLink :to="routes.taskDetail(focusRecord.taskId)" class="focus-title-link" data-testid="today-focus-task-link">{{ focusRecord.taskTitle }}</RouterLink>
            </h2>
            <div class="focus-meta">
              <span><Clock3 :size="14" aria-hidden="true" />{{ focusRecord.taskPlannedTime ?? '未设置时间' }}</span>
              <span>原计划 {{ formatShortDate(focusRecord.plannedDate) }}</span>
              <span :class="`priority-${focusRecord.taskPriority}`">{{ priorityLabel(focusRecord.taskPriority) }}优先级</span>
            </div>
            <p class="criteria-line focus-criteria" data-testid="today-focus-criteria">
              <span class="criteria-label">{{ focusCriteria.label }}：</span>{{ focusCriteria.text }}
            </p>
            <p class="focus-desc">
              这条安排还没有确认执行结果。完成后，点击按钮记录你实际取得了什么成果。
            </p>
            <button type="button" class="btn btn-accent btn-lg focus-action" data-testid="today-focus-confirm" @click="openConfirm(focusRecord)">
              <Check :size="19" aria-hidden="true" />填写执行结果
            </button>
          </template>
          <template v-else-if="focusUnavailable">
            <div class="focus-empty">
              <div class="focus-empty-icon" aria-hidden="true"><CircleAlert :size="24" /></div>
              <h2>请从待确认列表选择行动。</h2>
              <p>当前行动暂时无法定位；下方仍有 {{ pendingItems.length }} 条待确认记录，可以直接填写执行结果。</p>
            </div>
          </template>
          <template v-else>
            <div class="focus-empty">
              <div class="focus-empty-icon" aria-hidden="true"><Target :size="24" /></div>
              <h2>{{ hasItems ? '没有等待确认的行动。' : isToday ? '为今天安排第一步。' : '为这一天安排第一步。' }}</h2>
              <p v-if="hasItems">你可以查看{{ dayWord }}已确认记录，或切换到其他日期回看。</p>
              <p v-else>任务必须先有日常安排，才会生成一条 PENDING 执行记录。</p>
              <RouterLink :to="routes.tasks()" class="btn btn-primary"><ListChecks :size="17" aria-hidden="true" />去任务页安排</RouterLink>
            </div>
          </template>
        </div>
      </section>

      <div class="split-2">
        <section class="card card-pad" aria-labelledby="today-list-title">
          <div class="section-heading">
            <div>
              <h2 id="today-list-title" class="section-title">{{ isToday ? '今日安排' : '这一天安排' }}</h2>
              <p class="section-kicker">每条安排都是独立记录；同一任务的多条记录不会被合并。</p>
            </div>
            <RouterLink :to="routes.records()" class="text-link">查看全部行动记录<ArrowRight :size="15" aria-hidden="true" /></RouterLink>
          </div>

          <div v-if="loading && !data" class="loading-block"><LoadingBlock :rows="4" :label="loadingLabel" /></div>
          <EmptyState
            v-else-if="data && data.items.length === 0"
            title="这一天没有已安排的任务"
            :description="emptyListDescription"
          >
            <RouterLink :to="routes.tasks()" class="btn btn-primary"><ListChecks :size="17" aria-hidden="true" />去安排任务</RouterLink>
          </EmptyState>
          <template v-else-if="data">
            <p v-if="refreshing" class="refresh-note" role="status" data-testid="today-refreshing">正在刷新最新安排…</p>

            <div v-if="pendingItems.length" class="schedule-group" data-testid="today-pending-group">
              <div class="group-heading">
                <span class="group-dot pending" aria-hidden="true" />
                <h3>待确认 <span>{{ pendingItems.length }}</span></h3>
                <span class="tiny muted">尚未留下结果，不自动转为未执行</span>
              </div>
              <ul class="list-reset schedule-list">
                <TodayRecordRow v-for="item in pendingItems" :key="item.id" :record="item" @confirm="openConfirm" />
              </ul>
            </div>

            <div v-if="blockedItems.length" class="schedule-group" data-testid="today-blocked-group">
              <div class="group-heading">
                <span class="group-dot blocked" aria-hidden="true" />
                <h3>受阻（0%） <span>{{ blockedItems.length }}</span></h3>
                <span class="tiny muted">已经尝试但没有有效成果；它和「未执行」是不同的事实</span>
              </div>
              <ul class="list-reset schedule-list">
                <TodayRecordRow v-for="item in blockedItems" :key="item.id" :record="item" @confirm="openConfirm" />
              </ul>
            </div>

            <div v-if="otherConfirmedItems.length" class="schedule-group" data-testid="today-confirmed-group">
              <div class="group-heading">
                <span class="group-dot confirmed" aria-hidden="true" />
                <h3>已确认 <span>{{ otherConfirmedItems.length }}</span></h3>
                <span class="tiny muted">含 30% / 60% / 100% 与未执行；已经成立的事实不会因计划调整而改变</span>
              </div>
              <ul class="list-reset schedule-list">
                <TodayRecordRow v-for="item in otherConfirmedItems" :key="item.id" :record="item" @confirm="openConfirm" />
              </ul>
            </div>
          </template>
        </section>

        <aside class="today-side stack">
          <section class="card card-pad">
            <div class="section-heading" style="margin-bottom: 0.8rem">
              <div>
                <h2 class="section-title">这一天关联的目标</h2>
                <p class="section-kicker">从行动回看方向，不用任务数量计算进度。</p>
              </div>
            </div>
            <ul v-if="goalSummaries.length" class="list-reset goal-mini-list">
              <li
                v-for="goal in goalSummaries"
                :key="goal.id"
                class="goal-mini card-interactive"
                data-testid="today-goal-summary"
              >
                <span class="goal-mini-icon" aria-hidden="true"><Target :size="17" /></span>
                <div class="grow goal-mini-body">
                  <div class="goal-mini-head">
                    <RouterLink
                      v-if="goal.available"
                      :to="routes.goalDetail(goal.id)"
                      class="goal-mini-title"
                      data-testid="today-summary-goal-link"
                    >{{ goal.title }}</RouterLink>
                    <strong v-else class="goal-mini-title" data-testid="today-summary-goal-unavailable">{{ goal.title }}</strong>
                    <StatusBadge :status="goal.status" :label="goalStatusLabel(goal.status)" />
                  </div>
                  <p v-if="!goal.available" class="goal-mini-note">目标不可用，仅供回看</p>
                  <p class="goal-mini-meta">
                    <template v-for="(phase, index) in goal.phases" :key="phase.id">
                      <span v-if="index > 0" class="goal-phase-sep" aria-hidden="true">、</span>
                      <RouterLink
                        v-if="phase.available"
                        :to="routes.phaseDetail(goal.id, phase.id)"
                        class="goal-phase-link"
                        data-testid="today-summary-phase-link"
                      >{{ phase.name }}</RouterLink>
                      <span v-else class="goal-phase-unavailable" data-testid="today-summary-phase-unavailable">
                        {{ phase.name }}<span class="context-note">（阶段不可访问）</span>
                      </span>
                    </template>
                    <template v-if="goal.hasUnphased">
                      <span v-if="goal.phases.length > 0" class="goal-phase-sep" aria-hidden="true">、</span>
                      <span data-testid="today-summary-unphased">无阶段</span>
                    </template>
                    <template v-if="goal.hasAnomalousPhase">
                      <span v-if="goal.phases.length > 0 || goal.hasUnphased" class="goal-phase-sep" aria-hidden="true">、</span>
                      <span class="goal-phase-unavailable" data-testid="today-summary-phase-anomaly">
                        阶段信息异常<span class="context-note">（阶段关系不可用）</span>
                      </span>
                    </template>
                    <span class="goal-mini-count"> · {{ goal.count }} 条行动记录</span>
                  </p>
                </div>
              </li>
            </ul>
            <p v-else class="help">这一天还没有关联目标的行动安排。</p>
          </section>

          <section v-if="blockedItems.length" class="card card-pad blocked-card" data-testid="today-blocked-sidebar">
            <div class="row" style="margin-bottom: 0.65rem">
              <span class="blocked-icon" aria-hidden="true"><CircleAlert :size="18" /></span>
              <h2 class="section-title">受阻与提醒</h2>
            </div>
            <ul class="list-reset stack-sm">
              <li v-for="item in blockedItems" :key="item.id" class="small blocked-sidebar-item" data-testid="today-blocked-sidebar-item">
                <RouterLink :to="routes.taskDetail(item.taskId)" class="blocked-task-link" data-testid="today-blocked-task-link">
                  <strong>{{ item.taskTitle }}</strong>
                </RouterLink>
                <p class="help">{{ item.blocker ?? '尝试了，但没有有效成果。' }}</p>
                <RouterLink :to="routes.recordDetail(item.id)" class="text-link small" data-testid="today-blocked-record-link">查看记录与反馈</RouterLink>
              </li>
            </ul>
            <p class="help" style="margin-top: 0.75rem">0% 表示已经尝试但没有有效成果；它和「未执行」是不同的事实。</p>
          </section>

          <section class="card card-pad soft-reminder">
            <div class="row" style="margin-bottom: 0.5rem">
              <RotateCcw :size="18" aria-hidden="true" />
              <h2 class="section-title">记录规则提醒</h2>
            </div>
            <p class="small">PENDING 不会因为日期过去、没有打开应用或任务被移出计划就自动变成「未执行」。只有你明确确认，记录才会变为 CONFIRMED。</p>
          </section>
        </aside>
      </div>
    </template>

    <ExecutionConfirmModal
      v-for="session in confirmSessions"
      :key="session.key"
      :open="confirmOpen && session.key === activeConfirmKey"
      :record="session.record"
      @close="closeConfirm(session.key)"
      @confirmed="onConfirmed(session.key, $event)"
      @conflict="onConflict(session.key)"
    />
  </div>
</template>

<style scoped>
.date-nav {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 0.45rem;
}

.date-input-wrap {
  display: inline-flex;
  align-items: center;
  gap: 0.4rem;
  min-height: 44px;
  padding: 0 0.65rem;
  border: 1px solid var(--color-border-strong);
  border-radius: 10px;
  background: var(--color-surface);
  color: var(--color-primary-strong);
}

.date-input-wrap:focus-within {
  outline: 3px solid var(--color-ring);
  outline-offset: 2px;
  border-color: var(--color-primary);
}

.date-input {
  border: 0;
  background: transparent;
  min-height: 42px;
  padding: 0;
  font-weight: 650;
  color: var(--color-primary-dark);
  outline: none;
}

.relative-tag {
  display: inline-block;
  margin: 0 0.35rem;
  padding: 0.05rem 0.5rem;
  border-radius: 999px;
  background: var(--color-accent-soft);
  color: #6b320d;
  font-size: 0.75rem;
  font-weight: 700;
}

.today-overview {
  display: grid;
  grid-template-columns: minmax(0, 1.45fr) minmax(18rem, 0.85fr);
  gap: 1rem;
  align-items: stretch;
}

.overview-main {
  display: flex;
  flex-direction: column;
  justify-content: space-between;
  gap: 1.4rem;
  padding: 1.5rem;
  border-radius: var(--radius-xl);
  background: var(--color-primary-dark);
  color: #eaf8f4;
  min-height: 18rem;
  overflow: hidden;
  position: relative;
}

.overview-main::after {
  content: '';
  position: absolute;
  right: -75px;
  bottom: -120px;
  width: 280px;
  height: 280px;
  border: 42px solid rgba(255, 255, 255, 0.05);
  border-radius: 50%;
  pointer-events: none;
}

.overview-topline {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 0.75rem;
  flex-wrap: wrap;
}

.overview-copy h2 {
  max-width: 22ch;
  margin: 0 0 0.6rem;
  color: #fff;
  font-size: clamp(1.45rem, 2.4vw, 2.05rem);
  letter-spacing: -0.035em;
  text-wrap: balance;
}

.overview-copy p {
  max-width: 55ch;
  margin: 0;
  color: #bcded6;
  font-size: 0.9rem;
}

.overview-metrics {
  position: relative;
  z-index: 1;
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 0.5rem;
}

.metric {
  padding: 0.7rem 0.75rem;
  border: 1px solid rgba(255, 255, 255, 0.1);
  border-radius: 12px;
  background: rgba(255, 255, 255, 0.05);
}

.metric-value {
  display: block;
  font-size: 1.55rem;
  font-weight: 700;
  line-height: 1.2;
  color: #fff;
}

.metric-label {
  display: block;
  margin-top: 0.15rem;
  font-size: 0.73rem;
  color: #add5cc;
}

.overview-skeleton {
  color: #fff;
  opacity: 0.6;
}

.focus-card {
  display: flex;
  flex-direction: column;
  padding: 1.3rem;
  border-top: 3px solid var(--color-accent);
  min-height: 18rem;
}

.focus-top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 0.5rem;
  margin-bottom: 1.05rem;
}

.focus-kicker {
  display: inline-flex;
  align-items: center;
  gap: 0.35rem;
  font-size: 0.78rem;
  font-weight: 700;
  color: var(--color-accent-strong);
  text-transform: uppercase;
  letter-spacing: 0.06em;
}

.focus-context {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 0.25rem 0.4rem;
  margin: 0 0 0.35rem;
  font-size: 0.78rem;
  color: var(--color-muted-foreground);
}

.focus-context-item {
  display: inline-flex;
  flex-wrap: wrap;
  align-items: baseline;
  gap: 0.1rem;
  min-width: 0;
  max-width: 100%;
  overflow-wrap: anywhere;
}

.context-prefix {
  color: var(--color-muted-foreground);
  font-size: 0.72rem;
  white-space: nowrap;
}

.focus-goal {
  margin: 0;
  overflow-wrap: anywhere;
}

.focus-goal-link {
  color: var(--color-primary-strong);
  font-weight: 650;
  overflow-wrap: anywhere;
}

.focus-goal-unavailable {
  color: var(--color-muted-foreground);
}

.focus-context-sep {
  color: var(--color-border-strong);
}

.focus-title {
  margin: 0;
  font-size: 1.35rem;
  letter-spacing: -0.03em;
  color: var(--color-primary-dark);
  text-wrap: balance;
  overflow-wrap: anywhere;
}

.focus-title-link {
  color: inherit;
}

.focus-meta {
  display: flex;
  flex-wrap: wrap;
  gap: 0.4rem 0.75rem;
  margin: 0.75rem 0 0;
  font-size: 0.78rem;
  color: var(--color-muted-foreground);
}

.focus-meta span {
  display: inline-flex;
  align-items: center;
  gap: 0.25rem;
}

.criteria-line {
  margin: 0.45rem 0 0;
  font-size: 0.8rem;
  line-height: 1.55;
  color: var(--color-muted-foreground);
  overflow-wrap: anywhere;
}

.focus-criteria {
  margin-top: 0.5rem;
}

.criteria-label {
  font-weight: 650;
  color: var(--color-primary-strong);
}

.context-note {
  color: var(--color-muted-foreground);
  font-size: 0.74rem;
}

.focus-desc {
  margin: 0.75rem 0 1rem;
  color: var(--color-muted-foreground);
  font-size: 0.86rem;
  flex: 1 1 auto;
}

.focus-action {
  width: 100%;
}

.focus-empty {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  flex: 1 1 auto;
  text-align: center;
  gap: 0.55rem;
}

.focus-empty-icon {
  display: grid;
  place-items: center;
  width: 50px;
  height: 50px;
  border-radius: 15px;
  color: var(--color-primary-strong);
  background: var(--color-primary-soft);
}

.focus-empty h2 {
  margin: 0;
  font-size: 1.15rem;
  color: var(--color-primary-dark);
}

.focus-empty p {
  margin: 0 0 0.35rem;
  max-width: 30ch;
  font-size: 0.85rem;
  color: var(--color-muted-foreground);
}

.priority-HIGH {
  color: var(--color-accent-strong);
  font-weight: 650;
}

.refresh-note {
  margin: 0 0 0.6rem;
  font-size: 0.78rem;
  color: var(--color-muted-foreground);
}

.schedule-group + .schedule-group {
  margin-top: 1.4rem;
  padding-top: 1.3rem;
  border-top: 1px solid var(--color-border);
}

.group-heading {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 0.45rem;
  margin-bottom: 0.75rem;
}

.group-heading h3 {
  margin: 0;
  font-size: 0.92rem;
  color: var(--color-primary-dark);
}

.group-heading h3 span {
  display: inline-grid;
  place-items: center;
  min-width: 23px;
  height: 22px;
  margin-left: 0.25rem;
  border-radius: 999px;
  background: var(--color-muted);
  font-size: 0.74rem;
  color: var(--color-muted-foreground);
}

.group-dot {
  width: 9px;
  height: 9px;
  border-radius: 50%;
  background: var(--color-accent);
}

.group-dot.confirmed {
  background: var(--color-primary);
}

.group-dot.blocked {
  background: var(--color-warning);
}

.schedule-list {
  display: flex;
  flex-direction: column;
}

.goal-mini-list {
  display: flex;
  flex-direction: column;
  gap: 0.3rem;
}

.goal-mini {
  display: flex;
  align-items: flex-start;
  gap: 0.6rem;
  padding: 0.5rem;
  border-radius: 11px;
  color: inherit;
}

.goal-mini-icon {
  display: grid;
  place-items: center;
  width: 34px;
  height: 34px;
  flex: 0 0 auto;
  border-radius: 10px;
  color: var(--color-primary-strong);
  background: var(--color-primary-soft);
}

.goal-mini-body {
  display: flex;
  flex-direction: column;
  gap: 0.15rem;
}

.goal-mini-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 0.3rem 0.45rem;
  min-width: 0;
}

.goal-mini-title {
  font-size: 0.86rem;
  font-weight: 700;
  color: var(--color-primary-dark);
  overflow-wrap: anywhere;
}

.goal-mini-note {
  margin: 0;
  font-size: 0.72rem;
  color: var(--color-muted-foreground);
}

.goal-mini-meta {
  margin: 0;
  font-size: 0.72rem;
  line-height: 1.55;
  color: var(--color-muted-foreground);
  overflow-wrap: anywhere;
}

.goal-phase-link {
  color: var(--color-primary-strong);
  font-weight: 650;
  overflow-wrap: anywhere;
}

.goal-phase-unavailable {
  color: var(--color-muted-foreground);
}

.blocked-card {
  border-top: 3px solid #d99a23;
  background: #fffaf0;
}

.blocked-icon {
  display: grid;
  place-items: center;
  width: 32px;
  height: 32px;
  border-radius: 10px;
  color: var(--color-warning);
  background: var(--color-warning-soft);
}

.blocked-sidebar-item {
  overflow-wrap: anywhere;
}

.blocked-task-link {
  color: var(--color-primary-dark);
  font-weight: 700;
  font-size: 0.85rem;
}

.blocked-sidebar-item .help {
  margin: 0.2rem 0 0.3rem;
}

.soft-reminder {
  background: var(--color-surface-soft);
  color: var(--color-muted-foreground);
}

.soft-reminder .section-title {
  color: var(--color-primary-dark);
}

.soft-reminder p {
  margin: 0;
  line-height: 1.65;
}

@media (max-width: 1050px) {
  .today-overview {
    grid-template-columns: minmax(0, 1fr);
  }

  .overview-main {
    min-height: 15rem;
  }

  .focus-card {
    min-height: auto;
  }
}

@media (max-width: 560px) {
  .overview-metrics {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }

  .overview-main {
    padding: 1.15rem;
  }
}
</style>

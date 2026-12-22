<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import { RouterLink } from 'vue-router'
import {
  ArrowLeft,
  ArrowRight,
  CalendarDays,
  Check,
  CircleAlert,
  Clock3,
  CornerDownRight,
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
import {
  formatDate,
  formatShortDate,
  goalStatusLabel,
  priorityLabel,
  shortResultLabel,
} from '../../shared/utils/format'
import ExecutionConfirmModal from '../records/ExecutionConfirmModal.vue'

const app = useAppStore()
const date = ref(app.today)
const data = ref<ScheduleResponse | null>(null)
const loading = ref(true)
const error = ref('')
const confirmOpen = ref(false)
const activeRecord = ref<ExecutionRecordItem | null>(null)
let requestSequence = 0

const relative = computed(() => relativeDateLabel(date.value, app.today))
const title = computed(() => {
  if (relative.value === '今天') return '今天，先完成最重要的一步。'
  if (relative.value === '明天') return '提前看清明天的行动。'
  if (relative.value === '昨天') return '回看昨天的行动，确认事实。'
  return `${formatShortDate(date.value)}的行动安排`
})
const focusRecord = computed(() => data.value?.items.find((item) => item.id === data.value?.focusRecordId) ?? null)
const pendingItems = computed(() => data.value?.items.filter((item) => item.status === 'PENDING') ?? [])
const confirmedItems = computed(() => data.value?.items.filter((item) => item.status === 'CONFIRMED') ?? [])
const blockedItems = computed(() => data.value?.items.filter((item) => item.result === 0) ?? [])
const goalSummaries = computed(() => {
  const map = new Map<string, { id: string; title: string; status: string; phaseName: string | null; count: number }>()
  for (const item of data.value?.items ?? []) {
    const current = map.get(item.goalId)
    if (current) current.count += 1
    else map.set(item.goalId, { id: item.goalId, title: item.goalTitle, status: item.goalStatus, phaseName: item.phaseName, count: 1 })
  }
  return [...map.values()].slice(0, 5)
})
const scheduleSummary = computed(() => {
  const counts = data.value?.counts
  if (!counts || counts.total === 0) return '没有已安排的记录'
  const pieces = [`共 ${counts.total} 条`]
  if (counts.pending) pieces.push(`${counts.pending} 条待确认`)
  if (counts.confirmed) pieces.push(`${counts.confirmed} 条已确认`)
  return pieces.join(' · ')
})

async function load() {
  const sequence = ++requestSequence
  loading.value = true
  error.value = ''
  try {
    const result = await api.get<ScheduleResponse>(`/schedule?date=${encodeURIComponent(date.value)}`)
    if (sequence === requestSequence) data.value = result.data
  } catch (e) {
    if (sequence === requestSequence) error.value = errorMessage(e)
  } finally {
    if (sequence === requestSequence) loading.value = false
  }
}

function shiftDate(days: number) {
  date.value = addDays(date.value, days)
}

function goToday() {
  date.value = app.today
}

function openConfirm(record: ExecutionRecordItem) {
  activeRecord.value = record
  confirmOpen.value = true
}

function onConfirmed() {
  void load()
}

watch(date, () => void load())
watch(
  () => app.today,
  (today, previous) => {
    if (date.value === previous) date.value = today
  },
)
onMounted(() => void load())
</script>

<template>
  <div class="page today-page">
    <PageHeader eyebrow="Today / 今日行动" :title="title">
      <p class="page-subtitle">
        {{ formatDate(date) }} · {{ weekdayLabel(date) }}
        <span v-if="relative" class="relative-tag">{{ relative }}</span>
        <span> · 业务时区 {{ app.timeZone }}</span>
      </p>
      <template #actions>
        <div class="date-nav" role="group" aria-label="切换查看日期">
          <button type="button" class="icon-button" aria-label="前一天" @click="shiftDate(-1)">
            <ArrowLeft :size="18" aria-hidden="true" />
          </button>
          <label class="date-input-wrap">
            <span class="sr-only">选择业务日期</span>
            <CalendarDays :size="17" aria-hidden="true" />
            <input v-model="date" class="date-input" type="date" aria-label="选择要查看的日期" />
          </label>
          <button type="button" class="icon-button" aria-label="后一天" @click="shiftDate(1)">
            <ArrowRight :size="18" aria-hidden="true" />
          </button>
          <button type="button" class="btn btn-secondary btn-sm" :disabled="date === app.today" @click="goToday">回到今天</button>
        </div>
      </template>
    </PageHeader>

    <ErrorBlock v-if="error" :message="error" @retry="load" />

    <template v-else>
      <section class="today-overview" aria-label="今日概览">
        <div class="overview-main">
          <div class="overview-topline">
            <span class="eyebrow" style="color: #8ed8cb">行动节奏</span>
            <span class="dark-label">{{ scheduleSummary }}</span>
          </div>
          <div v-if="loading && !data" class="overview-skeleton">
            <LoadingBlock :rows="2" label="正在读取今日安排" />
          </div>
          <template v-else>
            <div class="overview-copy">
              <h2>{{ pendingItems.length ? `还有 ${pendingItems.length} 条结果等待你确认。` : confirmedItems.length ? '今天的记录都已经确认。' : '今天还没有已安排的任务。' }}</h2>
              <p>
                <template v-if="pendingItems.length">待确认不等于未执行。没有留下反馈的安排会一直保持待确认，不会被系统自动判定。</template>
                <template v-else-if="confirmedItems.length">每一条执行结果都已经成为事实。现在可以回看记录，或为接下来的一天做安排。</template>
                <template v-else>去任务页选择一个可以推进的任务，安排到今天开始行动。</template>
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

        <div class="focus-card card">
          <div class="focus-top">
            <span class="focus-kicker"><Sparkles :size="15" aria-hidden="true" />当前行动</span>
            <span v-if="focusRecord" class="badge badge-pending">待确认</span>
            <span v-else-if="data?.items.length" class="badge badge-success">待确认已清空</span>
          </div>
          <template v-if="focusRecord">
            <p class="focus-goal">{{ focusRecord.goalTitle }}<span v-if="focusRecord.phaseName"> · {{ focusRecord.phaseName }}</span></p>
            <h2 class="focus-title">{{ focusRecord.taskTitle }}</h2>
            <div class="focus-meta">
              <span><Clock3 :size="14" aria-hidden="true" />{{ focusRecord.taskPlannedTime ?? '未设置时间' }}</span>
              <span>原计划 {{ formatShortDate(focusRecord.plannedDate) }}</span>
              <span :class="`priority-${focusRecord.taskPriority}`">{{ priorityLabel(focusRecord.taskPriority) }}优先级</span>
            </div>
            <p class="focus-desc">
              这条安排还没有确认执行结果。完成后，点击按钮记录你实际取得了什么成果。
            </p>
            <button type="button" class="btn btn-accent btn-lg focus-action" @click="openConfirm(focusRecord)">
              <Check :size="19" aria-hidden="true" />填写执行结果
            </button>
          </template>
          <template v-else>
            <div class="focus-empty">
              <div class="focus-empty-icon" aria-hidden="true"><Target :size="24" /></div>
              <h2>{{ data?.items.length ? '没有等待确认的行动。' : '为今天安排第一步。' }}</h2>
              <p v-if="data?.items.length">你可以查看今日已确认记录，或切换到其他日期回看。</p>
              <p v-else>任务必须先有日常安排，才会生成一条 PENDING 执行记录。</p>
              <RouterLink to="/tasks" class="btn btn-primary"><ListChecks :size="17" aria-hidden="true" />去任务页安排</RouterLink>
            </div>
          </template>
        </div>
      </section>

      <div class="split-2">
        <section class="card card-pad" aria-labelledby="today-list-title">
          <div class="section-heading">
            <div>
              <h2 id="today-list-title" class="section-title">今日安排</h2>
              <p class="section-kicker">每条安排都是独立记录；同一任务的多条记录不会被合并。</p>
            </div>
            <RouterLink to="/records" class="text-link">查看全部行动记录<ArrowRight :size="15" aria-hidden="true" /></RouterLink>
          </div>

          <div v-if="loading && !data" class="loading-block"><LoadingBlock :rows="4" /></div>
          <EmptyState
            v-else-if="data && data.items.length === 0"
            title="这一天没有已安排的任务"
            description="没有安排不代表没有执行，也不代表未执行。你可以去任务页为今天创建一条新的日常安排。"
          >
            <RouterLink to="/tasks" class="btn btn-primary"><ListChecks :size="17" aria-hidden="true" />去安排任务</RouterLink>
          </EmptyState>
          <template v-else>
            <div v-if="pendingItems.length" class="schedule-group">
              <div class="group-heading">
                <span class="group-dot pending" aria-hidden="true" />
                <h3>待确认 <span>{{ pendingItems.length }}</span></h3>
                <span class="tiny muted">尚未留下结果，不自动转为未执行</span>
              </div>
              <ul class="list-reset schedule-list">
                <li v-for="item in pendingItems" :key="item.id" class="schedule-row">
                  <div class="schedule-time">
                    <span>{{ item.taskPlannedTime ?? '—' }}</span>
                    <small v-if="item.taskEstimatedDuration">{{ item.taskEstimatedDuration }} 分钟</small>
                  </div>
                  <div class="grow schedule-body">
                    <div class="row between align-start">
                      <div class="grow">
                        <RouterLink :to="`/tasks/${item.taskId}`" class="schedule-title">{{ item.taskTitle }}</RouterLink>
                        <div class="meta-line">
                          <RouterLink :to="`/goals/${item.goalId}`">{{ item.goalTitle }}</RouterLink>
                          <span v-if="item.phaseName">{{ item.phaseName }}</span>
                          <span :class="`priority-${item.taskPriority}`">{{ priorityLabel(item.taskPriority) }}优先级</span>
                          <span>计划 {{ formatShortDate(item.plannedDate) }}</span>
                        </div>
                      </div>
                      <span class="badge badge-pending">待确认</span>
                    </div>
                    <div class="schedule-actions">
                      <button type="button" class="btn btn-primary btn-sm" @click="openConfirm(item)">
                        <Check :size="15" aria-hidden="true" />填写执行结果
                      </button>
                      <RouterLink :to="`/records?taskId=${item.taskId}&batch=1`" class="btn btn-ghost btn-sm">
                        同任务跨日期批量确认
                      </RouterLink>
                      <RouterLink :to="`/records/${item.id}`" class="text-link small">查看记录</RouterLink>
                    </div>
                  </div>
                </li>
              </ul>
            </div>

            <div v-if="confirmedItems.length" class="schedule-group">
              <div class="group-heading">
                <span class="group-dot confirmed" aria-hidden="true" />
                <h3>已确认 <span>{{ confirmedItems.length }}</span></h3>
                <span class="tiny muted">已经成立的事实，不会因计划调整而改变</span>
              </div>
              <ul class="list-reset schedule-list">
                <li v-for="item in confirmedItems" :key="item.id" class="schedule-row confirmed-row">
                  <div class="schedule-time">
                    <span>{{ item.taskPlannedTime ?? '—' }}</span>
                    <small>{{ item.result === 'NOT_EXECUTED' ? '按计划日' : '按实际日' }}</small>
                  </div>
                  <div class="grow schedule-body">
                    <div class="row between align-start">
                      <div class="grow">
                        <RouterLink :to="`/tasks/${item.taskId}`" class="schedule-title">{{ item.taskTitle }}</RouterLink>
                        <div class="meta-line">
                          <RouterLink :to="`/goals/${item.goalId}`">{{ item.goalTitle }}</RouterLink>
                          <span v-if="item.phaseName">{{ item.phaseName }}</span>
                          <span v-if="item.actualDate">实际 {{ formatShortDate(item.actualDate) }}</span>
                          <span>记录日 {{ formatShortDate(item.recordDate) }}</span>
                        </div>
                      </div>
                      <span class="badge" :class="item.result === 0 ? 'badge-warning' : item.result === 'NOT_EXECUTED' ? 'badge-neutral' : 'badge-success'">
                        {{ shortResultLabel(item.result) }}
                      </span>
                    </div>
                    <p v-if="item.result === 0 && item.blocker" class="result-detail"><CircleAlert :size="14" aria-hidden="true" />受阻：{{ item.blocker }}</p>
                    <p v-else-if="item.actualContent" class="result-detail">{{ item.actualContent }}</p>
                    <div class="schedule-actions">
                      <RouterLink :to="`/records/${item.id}`" class="text-link small">查看记录与反馈<CornerDownRight :size="14" aria-hidden="true" /></RouterLink>
                    </div>
                  </div>
                </li>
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
              <li v-for="goal in goalSummaries" :key="goal.id">
                <RouterLink :to="`/goals/${goal.id}`" class="goal-mini card-interactive">
                  <span class="goal-mini-icon" aria-hidden="true"><Target :size="17" /></span>
                  <span class="grow">
                    <strong>{{ goal.title }}</strong>
                    <small>{{ goal.phaseName ?? '无阶段目标' }} · {{ goal.count }} 条行动记录</small>
                  </span>
                  <StatusBadge :status="goal.status" :label="goalStatusLabel(goal.status as any)" />
                </RouterLink>
              </li>
            </ul>
            <p v-else class="help">这一天还没有关联目标的行动安排。</p>
          </section>

          <section v-if="blockedItems.length" class="card card-pad blocked-card">
            <div class="row" style="margin-bottom: 0.65rem">
              <span class="blocked-icon" aria-hidden="true"><CircleAlert :size="18" /></span>
              <h2 class="section-title">受阻与提醒</h2>
            </div>
            <ul class="list-reset stack-sm">
              <li v-for="item in blockedItems" :key="item.id" class="small">
                <strong>{{ item.taskTitle }}</strong>
                <p class="help">{{ item.blocker ?? '尝试了，但没有有效成果。' }}</p>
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
      :open="confirmOpen"
      :record="activeRecord"
      @close="confirmOpen = false"
      @confirmed="onConfirmed"
      @conflict="load"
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

.focus-goal {
  margin: 0 0 0.35rem;
  font-size: 0.78rem;
  color: var(--color-muted-foreground);
}

.focus-title {
  margin: 0;
  font-size: 1.35rem;
  letter-spacing: -0.03em;
  color: var(--color-primary-dark);
  text-wrap: balance;
}

.focus-meta {
  display: flex;
  flex-wrap: wrap;
  gap: 0.4rem 0.75rem;
  margin: 0.75rem 0;
  font-size: 0.78rem;
  color: var(--color-muted-foreground);
}

.focus-meta span {
  display: inline-flex;
  align-items: center;
  gap: 0.25rem;
}

.focus-desc {
  margin: 0 0 1rem;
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

.schedule-list {
  display: flex;
  flex-direction: column;
}

.schedule-row {
  display: flex;
  gap: 0.9rem;
  padding: 0.95rem 0;
  border-bottom: 1px solid var(--color-border);
}

.schedule-row:last-child {
  border-bottom: 0;
  padding-bottom: 0;
}

.schedule-time {
  flex: 0 0 4.5rem;
  display: flex;
  flex-direction: column;
  gap: 0.2rem;
  padding-top: 0.1rem;
  font-size: 0.86rem;
  font-weight: 700;
  color: var(--color-primary-dark);
}

.schedule-time small {
  font-size: 0.68rem;
  font-weight: 500;
  color: var(--color-muted-foreground);
}

.schedule-title {
  color: var(--color-primary-dark);
  font-weight: 700;
  font-size: 0.96rem;
}

.schedule-actions {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 0.45rem;
  margin-top: 0.65rem;
}

.result-detail {
  display: flex;
  align-items: flex-start;
  gap: 0.35rem;
  margin: 0.45rem 0 0;
  font-size: 0.83rem;
  color: var(--color-muted-foreground);
  overflow-wrap: anywhere;
}

.goal-mini-list {
  display: flex;
  flex-direction: column;
  gap: 0.45rem;
}

.goal-mini {
  display: flex;
  align-items: center;
  gap: 0.6rem;
  padding: 0.55rem;
  margin: -0.55rem;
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

.goal-mini strong,
.goal-mini small {
  display: block;
}

.goal-mini strong {
  font-size: 0.86rem;
  color: var(--color-primary-dark);
}

.goal-mini small {
  margin-top: 0.1rem;
  font-size: 0.72rem;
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

  .schedule-row {
    flex-direction: column;
    gap: 0.3rem;
  }

  .schedule-time {
    flex: 0 0 auto;
    flex-direction: row;
    align-items: baseline;
    gap: 0.5rem;
  }

  .overview-main {
    padding: 1.15rem;
  }
}
</style>

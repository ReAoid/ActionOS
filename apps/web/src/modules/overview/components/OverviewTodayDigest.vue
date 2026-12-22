<script setup lang="ts">
import { computed } from 'vue'
import { RouterLink } from 'vue-router'
import {
  ArrowRight,
  CalendarDays,
  CheckCircle2,
  CircleAlert,
  Clock3,
  ListChecks,
} from 'lucide-vue-next'
import type { ExecutionRecordItem, ScheduleResponse } from '../../../shared/api/types'
import ErrorBlock from '../../../shared/components/ErrorBlock.vue'
import LoadingBlock from '../../../shared/components/LoadingBlock.vue'
import { formatShortDate, shortResultLabel } from '../../../shared/utils/format'
import { routes } from '../../../shared/utils/routes'

const props = defineProps<{
  schedule: ScheduleResponse | null
  loading: boolean
  error: string
  blockedRecords: ExecutionRecordItem[]
}>()

defineEmits<{ retry: [] }>()

const visibleItems = computed(() => props.schedule?.items.slice(0, 5) ?? [])
const hiddenItemCount = computed(() => Math.max(0, (props.schedule?.items.length ?? 0) - visibleItems.value.length))
</script>

<template>
  <section class="today-digest card card-pad" aria-labelledby="today-digest-title" data-testid="today-digest-section">
    <div class="section-heading">
      <div>
        <h2 id="today-digest-title" class="section-title">今日执行</h2>
        <p class="section-kicker">复用今日 Schedule 数据，只呈现摘要，不复制今日完整列表。</p>
      </div>
      <RouterLink :to="routes.today()" class="text-link">
        进入今日<ArrowRight :size="15" aria-hidden="true" />
      </RouterLink>
    </div>

    <ErrorBlock v-if="error" :message="error" title="今日安排加载失败" @retry="$emit('retry')" />
    <div v-else-if="loading && !schedule" class="loading-block">
      <LoadingBlock :rows="4" label="正在读取今日安排" />
    </div>

    <template v-else-if="schedule">
      <p class="today-date-line">
        <CalendarDays :size="15" aria-hidden="true" />
        {{ formatShortDate(schedule.date) }} · {{ schedule.timeZone }}
      </p>

      <div class="today-metrics">
        <div class="today-metric">
          <span class="metric-label">今日安排</span>
          <strong>{{ schedule.counts.total }}</strong>
        </div>
        <div class="today-metric">
          <span class="metric-label">待确认</span>
          <strong>{{ schedule.counts.pending }}</strong>
        </div>
        <div class="today-metric">
          <span class="metric-label">已确认</span>
          <strong>{{ schedule.counts.confirmed }}</strong>
        </div>
        <div class="today-metric blocked" data-testid="today-blocked-metric">
          <span class="metric-label">已确认阻塞</span>
          <strong data-testid="today-blocked-count">{{ blockedRecords.length }}</strong>
        </div>
      </div>
      <p class="today-extra">
        未执行 {{ schedule.counts.notExecuted }} 条 · 取得成果 {{ schedule.counts.achieved }} 条
      </p>

      <div v-if="schedule.items.length === 0" class="today-empty">
        <span class="today-empty-icon" aria-hidden="true"><ListChecks :size="20" /></span>
        <div>
          <strong>今天还没有已安排的任务</strong>
          <p>任务必须先有日常安排，才会生成执行记录。前往今日或任务页创建安排。</p>
        </div>
      </div>

      <div v-else class="today-items">
        <h3 class="sub-title">今日安排摘要</h3>
        <ul class="digest-list">
          <li v-for="item in visibleItems" :key="item.id" class="digest-row">
            <div class="digest-row-main">
              <RouterLink :to="routes.taskDetail(item.taskId)" class="digest-title">{{ item.taskTitle }}</RouterLink>
              <span class="digest-meta">
                <RouterLink :to="routes.goalDetail(item.goalId)">{{ item.goalTitle }}</RouterLink>
                <span v-if="item.phaseName">· {{ item.phaseName }}</span>
                <span v-if="item.taskPlannedTime" class="digest-time">
                  <Clock3 :size="12" aria-hidden="true" />{{ item.taskPlannedTime }}
                </span>
              </span>
            </div>
            <div class="digest-row-side">
              <span v-if="item.status === 'PENDING'" class="badge badge-pending">待确认</span>
              <span
                v-else
                class="badge"
                :class="item.result === 0 ? 'badge-warning' : item.result === 'NOT_EXECUTED' ? 'badge-neutral' : 'badge-success'"
              >
                {{ shortResultLabel(item.result) }}
              </span>
              <RouterLink :to="routes.recordDetail(item.id)" class="text-link small">查看记录</RouterLink>
            </div>
          </li>
        </ul>
        <p v-if="hiddenItemCount > 0" class="tiny muted today-more">
          还有 {{ hiddenItemCount }} 条今日安排，请前往今日页查看。
        </p>
      </div>

      <div class="blocked-block" data-testid="today-blocked-section">
        <div class="blocked-head">
          <h3 class="sub-title">
            <CircleAlert :size="15" aria-hidden="true" />已确认阻塞记录
            <span class="blocked-count">{{ blockedRecords.length }}</span>
          </h3>
          <span class="tiny muted">今日 + 0% + CONFIRMED</span>
        </div>
        <ul v-if="blockedRecords.length" class="blocked-list">
          <li v-for="record in blockedRecords" :key="record.id">
            <div class="grow">
              <RouterLink :to="routes.recordDetail(record.id)" class="blocked-title">{{ record.taskTitle }}</RouterLink>
              <p class="blocked-reason">{{ record.blocker || '尝试了，但没有有效成果。' }}</p>
            </div>
            <span class="badge badge-warning">0%</span>
          </li>
        </ul>
        <p v-else class="blocked-empty">
          <CheckCircle2 :size="15" aria-hidden="true" />今天没有已确认的 0% 阻塞记录。
        </p>
      </div>
    </template>
  </section>
</template>

<style scoped>
.today-digest {
  min-width: 0;
}

.text-link {
  display: inline-flex;
  align-items: center;
  gap: 0.2rem;
  flex: 0 0 auto;
  font-size: 0.82rem;
  font-weight: 700;
}

.today-date-line {
  display: flex;
  align-items: center;
  gap: 0.35rem;
  margin: -0.35rem 0 0.8rem;
  color: var(--color-muted-foreground);
  font-size: 0.78rem;
}

.today-metrics {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 0.55rem;
}

.today-metric {
  padding: 0.65rem 0.7rem;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-md);
  background: var(--color-surface-soft);
  min-width: 0;
}

.today-metric.blocked {
  border-color: #efd28a;
  background: #fffaf0;
}

.metric-label {
  display: block;
  font-size: 0.7rem;
  color: var(--color-muted-foreground);
}

.today-metric strong {
  display: block;
  margin-top: 0.15rem;
  font-size: 1.35rem;
  line-height: 1.2;
  color: var(--color-primary-dark);
}

.today-metric.blocked strong {
  color: var(--color-warning);
}

.today-extra {
  margin: 0.5rem 0 0;
  font-size: 0.74rem;
  color: var(--color-muted-foreground);
}

.today-empty {
  display: flex;
  align-items: flex-start;
  gap: 0.6rem;
  margin-top: 0.9rem;
  padding: 0.75rem;
  border: 1px dashed var(--color-border-strong);
  border-radius: var(--radius-md);
  background: var(--color-surface-soft);
}

.today-empty-icon {
  display: grid;
  place-items: center;
  width: 36px;
  height: 36px;
  flex: 0 0 auto;
  border-radius: 10px;
  color: var(--color-primary-strong);
  background: var(--color-primary-soft);
}

.today-empty strong {
  display: block;
  font-size: 0.86rem;
  color: var(--color-primary-dark);
}

.today-empty p {
  margin: 0.15rem 0 0;
  font-size: 0.78rem;
  color: var(--color-muted-foreground);
  overflow-wrap: anywhere;
}

.sub-title {
  display: flex;
  align-items: center;
  gap: 0.35rem;
  margin: 0 0 0.5rem;
  font-size: 0.85rem;
  font-weight: 700;
  color: var(--color-primary-dark);
}

.today-items {
  margin-top: 1rem;
}

.digest-list,
.blocked-list {
  margin: 0;
  padding: 0;
  list-style: none;
}

.digest-row {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 0.7rem;
  padding: 0.55rem 0;
  border-bottom: 1px solid var(--color-border);
}

.digest-row:last-child {
  border-bottom: 0;
}

.digest-row-main {
  min-width: 0;
}

.digest-title {
  display: block;
  font-size: 0.86rem;
  font-weight: 700;
  color: var(--color-primary-dark);
  overflow-wrap: anywhere;
}

.digest-meta {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 0.25rem 0.4rem;
  margin-top: 0.15rem;
  font-size: 0.72rem;
  color: var(--color-muted-foreground);
}

.digest-time {
  display: inline-flex;
  align-items: center;
  gap: 0.2rem;
}

.digest-row-side {
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  gap: 0.25rem;
  flex: 0 0 auto;
}

.today-more {
  margin: 0.45rem 0 0;
}

.blocked-block {
  margin-top: 1rem;
  padding: 0.8rem;
  border: 1px solid #efd28a;
  border-radius: var(--radius-md);
  background: #fffaf0;
}

.blocked-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 0.35rem;
}

.blocked-head .sub-title {
  margin: 0;
}

.blocked-count {
  display: inline-grid;
  place-items: center;
  min-width: 22px;
  height: 22px;
  padding: 0 0.3rem;
  border-radius: 999px;
  background: var(--color-warning-soft);
  color: var(--color-warning);
  font-size: 0.72rem;
}

.blocked-list {
  margin-top: 0.5rem;
}

.blocked-list li {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 0.6rem;
  padding: 0.45rem 0;
  border-top: 1px solid #f3e1b8;
}

.blocked-title {
  font-size: 0.84rem;
  font-weight: 700;
  color: var(--color-primary-dark);
  overflow-wrap: anywhere;
}

.blocked-reason {
  margin: 0.15rem 0 0;
  font-size: 0.78rem;
  color: var(--color-muted-foreground);
  overflow-wrap: anywhere;
}

.blocked-empty {
  display: flex;
  align-items: center;
  gap: 0.35rem;
  margin: 0.5rem 0 0;
  font-size: 0.8rem;
  color: var(--color-success);
}

@media (max-width: 560px) {
  .today-metrics {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }

  .digest-row {
    flex-direction: column;
    gap: 0.35rem;
  }

  .digest-row-side {
    flex-direction: row;
    align-items: center;
    flex-wrap: wrap;
  }
}
</style>

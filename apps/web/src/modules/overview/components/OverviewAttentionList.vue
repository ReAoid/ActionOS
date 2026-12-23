<script setup lang="ts">
import { RouterLink } from 'vue-router'
import {
  ArrowRight,
  BadgeCheck,
  CalendarDays,
  ClipboardList,
  Layers,
} from 'lucide-vue-next'
import type { ExecutionRecordItem } from '../../../shared/api/types'
import ErrorBlock from '../../../shared/components/ErrorBlock.vue'
import LoadingBlock from '../../../shared/components/LoadingBlock.vue'
import StatusBadge from '../../../shared/components/StatusBadge.vue'
import { formatShortDate } from '../../../shared/utils/format'
import { routes } from '../../../shared/utils/routes'
import type { PendingAcceptancePhaseEntry } from '../overviewModel'

defineProps<{
  pendingRecords: ExecutionRecordItem[]
  pendingRecordsTotal: number | null
  pendingRecordsLoading: boolean
  pendingRecordsError: string
  pendingAcceptancePhases: PendingAcceptancePhaseEntry[]
  goalsLoading: boolean
  goalsError: string
}>()

defineEmits<{
  retryRecords: []
  retryGoals: []
}>()
</script>

<template>
  <div class="attention-stack">
    <section
      class="attention-card card card-pad"
      aria-labelledby="pending-records-title"
      data-testid="pending-records-section"
    >
      <div class="section-heading">
        <div>
          <h2 id="pending-records-title" class="section-title">
            待确认执行记录
            <span class="count-pill" data-testid="pending-records-count">
              {{ pendingRecordsError ? '—' : pendingRecordsLoading ? '…' : pendingRecordsTotal ?? '—' }}
            </span>
          </h2>
          <p class="section-kicker">统计全部 PENDING 执行记录（不按记录日期过滤，按记录日期倒序），首屏最多展示 5 条。</p>
        </div>
        <RouterLink :to="routes.records()" class="text-link">
          全部记录<ArrowRight :size="15" aria-hidden="true" />
        </RouterLink>
      </div>

      <ErrorBlock
        v-if="pendingRecordsError"
        :message="pendingRecordsError"
        title="待确认执行记录加载失败"
        @retry="$emit('retryRecords')"
      />
      <div v-else-if="pendingRecordsLoading" class="loading-block">
        <LoadingBlock :rows="3" label="正在读取待确认执行记录" />
      </div>
      <div v-else-if="pendingRecords.length === 0" class="attention-empty">
        <span class="empty-icon" aria-hidden="true"><ClipboardList :size="19" /></span>
        <div>
          <strong>当前没有待确认的执行记录</strong>
          <p>待确认记录不会随时间自动变成未执行，也不会被系统自动判定。</p>
        </div>
      </div>
      <ul v-else class="attention-list">
        <li v-for="record in pendingRecords" :key="record.id" class="attention-row">
          <div class="grow">
            <RouterLink :to="routes.taskDetail(record.taskId)" class="row-title">{{ record.taskTitle }}</RouterLink>
            <div class="row-meta">
              <RouterLink :to="routes.goalDetail(record.goalId)">{{ record.goalTitle }}</RouterLink>
              <span v-if="record.phaseName">· {{ record.phaseName }}</span>
              <span class="row-date">
                <CalendarDays :size="12" aria-hidden="true" />{{ formatShortDate(record.recordDate) }}
              </span>
            </div>
          </div>
          <div class="row-side">
            <StatusBadge status="PENDING" label="待确认" />
            <RouterLink :to="routes.recordDetail(record.id)" class="text-link small">查看记录</RouterLink>
          </div>
        </li>
      </ul>
    </section>

    <section
      class="attention-card card card-pad"
      aria-labelledby="pending-phases-title"
      data-testid="pending-phases-section"
    >
      <div class="section-heading">
        <div>
          <h2 id="pending-phases-title" class="section-title">
            待验收阶段
            <span class="count-pill" data-testid="pending-phases-count">
              {{ goalsError ? '—' : goalsLoading ? '…' : pendingAcceptancePhases.length }}
            </span>
          </h2>
          <p class="section-kicker">依据真实 Phase 状态 PENDING_ACCEPTANCE 统计；仅统计当前已加载目标范围。</p>
        </div>
        <RouterLink :to="routes.goals()" class="text-link">
          查看目标<ArrowRight :size="15" aria-hidden="true" />
        </RouterLink>
      </div>

      <ErrorBlock
        v-if="goalsError"
        :message="goalsError"
        title="目标数据不可用，无法读取待验收阶段"
        @retry="$emit('retryGoals')"
      />
      <div v-else-if="goalsLoading" class="loading-block">
        <LoadingBlock :rows="3" label="正在读取待验收阶段" />
      </div>
      <div v-else-if="pendingAcceptancePhases.length === 0" class="attention-empty">
        <span class="empty-icon" aria-hidden="true"><BadgeCheck :size="19" /></span>
        <div>
          <strong>当前已加载目标中没有待验收阶段</strong>
          <p>阶段只有在其真实状态变为待验收后才会出现在这里，不会按任务完成比例推导。</p>
        </div>
      </div>
      <ul v-else class="attention-list">
        <li v-for="entry in pendingAcceptancePhases" :key="entry.phase.id" class="attention-row">
          <div class="grow">
            <RouterLink :to="routes.goalDetail(entry.goal.id)" class="row-title">{{ entry.goal.title }}</RouterLink>
            <div class="row-meta">
              <span class="phase-name"><Layers :size="12" aria-hidden="true" />{{ entry.phase.name }}</span>
              <span>第 {{ entry.phase.sequence }} 阶段</span>
            </div>
          </div>
          <div class="row-side">
            <StatusBadge status="PENDING_ACCEPTANCE" label="待验收" />
            <RouterLink :to="routes.phaseDetail(entry.goal.id, entry.phase.id)" class="text-link small">
              进入阶段
            </RouterLink>
          </div>
        </li>
      </ul>
    </section>
  </div>
</template>

<style scoped>
.attention-stack {
  display: flex;
  flex-direction: column;
  gap: 0.9rem;
  min-width: 0;
}

.attention-card {
  min-width: 0;
}

.section-heading {
  margin-bottom: 0.65rem;
}

.section-title {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 0.45rem;
}

.count-pill {
  display: inline-grid;
  place-items: center;
  min-width: 26px;
  height: 24px;
  padding: 0 0.4rem;
  border-radius: 999px;
  background: var(--color-primary-soft);
  color: var(--color-primary-strong);
  font-size: 0.78rem;
  font-weight: 750;
}

.text-link {
  display: inline-flex;
  align-items: center;
  gap: 0.2rem;
  flex: 0 0 auto;
  font-size: 0.8rem;
  font-weight: 700;
}

.attention-empty {
  display: flex;
  align-items: flex-start;
  gap: 0.6rem;
  padding: 0.7rem;
  border: 1px dashed var(--color-border-strong);
  border-radius: var(--radius-md);
  background: var(--color-surface-soft);
}

.empty-icon {
  display: grid;
  place-items: center;
  width: 34px;
  height: 34px;
  flex: 0 0 auto;
  border-radius: 10px;
  color: var(--color-primary-strong);
  background: var(--color-primary-soft);
}

.attention-empty strong {
  display: block;
  font-size: 0.84rem;
  color: var(--color-primary-dark);
}

.attention-empty p {
  margin: 0.15rem 0 0;
  font-size: 0.76rem;
  line-height: 1.5;
  color: var(--color-muted-foreground);
  overflow-wrap: anywhere;
}

.attention-list {
  display: flex;
  flex-direction: column;
  margin: 0;
  padding: 0;
  list-style: none;
}

.attention-row {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 0.65rem;
  padding: 0.65rem 0;
  border-bottom: 1px solid var(--color-border);
}

.attention-row:last-child {
  border-bottom: 0;
  padding-bottom: 0;
}

.row-title {
  display: block;
  font-size: 0.87rem;
  font-weight: 700;
  color: var(--color-primary-dark);
  overflow-wrap: anywhere;
}

.row-meta {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 0.25rem 0.4rem;
  margin-top: 0.15rem;
  font-size: 0.73rem;
  color: var(--color-muted-foreground);
}

.row-date,
.phase-name {
  display: inline-flex;
  align-items: center;
  gap: 0.2rem;
}

.row-side {
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  gap: 0.25rem;
  flex: 0 0 auto;
}

@media (max-width: 560px) {
  .attention-row {
    flex-direction: column;
    gap: 0.35rem;
  }

  .row-side {
    flex-direction: row;
    align-items: center;
    flex-wrap: wrap;
  }
}
</style>

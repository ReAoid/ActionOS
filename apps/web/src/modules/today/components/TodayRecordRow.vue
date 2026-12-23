<script setup lang="ts">
import { computed } from 'vue'
import { RouterLink } from 'vue-router'
import { Check, CircleAlert, CornerDownRight } from 'lucide-vue-next'
import type { ExecutionRecordItem } from '../../../shared/api/types'
import { formatShortDate, priorityLabel, shortResultLabel } from '../../../shared/utils/format'
import { routes } from '../../../shared/utils/routes'
import {
  getCompletionCriteriaSummary,
  getGoalDisplayName,
  getGoalLinkState,
  getPhaseDisplayName,
  getPhaseLinkState,
} from '../todayModel'

const props = defineProps<{ record: ExecutionRecordItem }>()
const emit = defineEmits<{ confirm: [record: ExecutionRecordItem] }>()

const isPending = computed(() => props.record.status === 'PENDING')
const isBlocked = computed(() => props.record.status === 'CONFIRMED' && props.record.result === 0)
const groupKey = computed(() => (isPending.value ? 'pending' : isBlocked.value ? 'blocked' : 'confirmed'))
const goal = computed(() => getGoalLinkState(props.record))
const phase = computed(() => getPhaseLinkState(props.record))
const phaseName = computed(() => getPhaseDisplayName(props.record))
const criteria = computed(() => getCompletionCriteriaSummary(props.record))
const badgeClass = computed(() => {
  if (isPending.value) return 'badge-pending'
  if (isBlocked.value) return 'badge-warning'
  return props.record.result === 'NOT_EXECUTED' ? 'badge-neutral' : 'badge-success'
})
const timeNote = computed(() => {
  if (isPending.value) {
    return props.record.taskEstimatedDuration ? `${props.record.taskEstimatedDuration} 分钟` : ''
  }
  return props.record.result === 'NOT_EXECUTED' ? '按计划日' : '按实际日'
})
const batchRoute = computed(() => ({
  path: routes.records(),
  query: { taskId: props.record.taskId, batch: '1' },
}))
const resultText = computed(() => shortResultLabel(props.record.result))
const showBlocker = computed(() => isBlocked.value && Boolean(props.record.blocker))
const showActualContent = computed(() => !isPending.value && !showBlocker.value && Boolean(props.record.actualContent))
</script>

<template>
  <li
    class="schedule-row"
    :class="{ 'confirmed-row': !isPending, 'blocked-row': isBlocked }"
    data-testid="today-record"
    :data-record-id="record.id"
    :data-task-id="record.taskId"
    :data-goal-id="record.goalId"
    :data-group="groupKey"
  >
    <div class="schedule-time">
      <span>{{ record.taskPlannedTime ?? '—' }}</span>
      <small v-if="timeNote">{{ timeNote }}</small>
    </div>
    <div class="grow schedule-body">
      <div class="row between align-start row-top">
        <div class="grow">
          <RouterLink
            :to="routes.taskDetail(record.taskId)"
            class="schedule-title"
            data-testid="today-task-link"
          >{{ record.taskTitle }}</RouterLink>
          <div class="meta-line">
            <span class="context-pair">
              <span class="context-prefix">当前目标：</span>
              <RouterLink
                v-if="goal.available"
                :to="routes.goalDetail(record.goalId)"
                class="context-link"
                data-testid="today-goal-link"
              >{{ getGoalDisplayName(record) }}</RouterLink>
              <span v-else class="context-unavailable" data-testid="today-goal-unavailable">
                {{ getGoalDisplayName(record) }}
                <span v-if="goal.note" class="context-note">· {{ goal.note }}</span>
              </span>
            </span>
            <span class="context-pair">
              <span class="context-prefix">当前阶段：</span>
              <RouterLink
                v-if="phase.available && record.phaseId"
                :to="routes.phaseDetail(record.goalId, record.phaseId)"
                class="context-link"
                data-testid="today-phase-link"
              >{{ phaseName }}</RouterLink>
              <span
                v-else
                class="context-item"
                :class="{ 'context-unavailable': phase.hasPhase }"
                data-testid="today-phase-text"
              >
                {{ phaseName }}
                <span v-if="phase.note" class="context-note">· {{ phase.note }}</span>
              </span>
            </span>
            <span :class="`priority-${record.taskPriority}`">{{ priorityLabel(record.taskPriority) }}优先级</span>
            <span>计划 {{ formatShortDate(record.plannedDate) }}</span>
            <template v-if="!isPending">
              <span v-if="record.actualDate">实际 {{ formatShortDate(record.actualDate) }}</span>
              <span>记录日 {{ formatShortDate(record.recordDate) }}</span>
            </template>
          </div>
        </div>
        <span class="badge" :class="badgeClass" data-testid="today-result-badge">{{ resultText }}</span>
      </div>

      <p class="criteria-line" data-testid="today-record-criteria">
        <span class="criteria-label">{{ criteria.label }}：</span><span
          :title="criteria.truncated ? criteria.fullText : undefined"
        >{{ criteria.text }}</span>
      </p>

      <p v-if="showBlocker" class="result-detail" data-testid="today-blocker">
        <CircleAlert :size="14" aria-hidden="true" />受阻：{{ record.blocker }}
      </p>
      <p v-else-if="showActualContent" class="result-detail" data-testid="today-actual-content">
        {{ record.actualContent }}
      </p>

      <div v-if="isPending" class="schedule-actions">
        <button
          type="button"
          class="btn btn-primary btn-sm"
          data-testid="today-confirm-button"
          @click="emit('confirm', record)"
        >
          <Check :size="15" aria-hidden="true" />填写执行结果
        </button>
        <RouterLink
          :to="batchRoute"
          class="btn btn-ghost btn-sm"
          data-testid="today-batch-link"
        >同任务跨日期批量确认</RouterLink>
        <RouterLink :to="routes.recordDetail(record.id)" class="text-link small">查看记录</RouterLink>
      </div>
      <div v-else class="schedule-actions">
        <RouterLink :to="routes.recordDetail(record.id)" class="text-link small">
          查看记录与反馈<CornerDownRight :size="14" aria-hidden="true" />
        </RouterLink>
      </div>
    </div>
  </li>
</template>

<style scoped>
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

.row-top {
  gap: 0.5rem;
}

.schedule-title {
  color: var(--color-primary-dark);
  font-weight: 700;
  font-size: 0.96rem;
  overflow-wrap: anywhere;
}

.context-link {
  color: var(--color-primary-strong);
  font-weight: 600;
  overflow-wrap: anywhere;
}

.context-pair {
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

.context-item,
.context-unavailable {
  overflow-wrap: anywhere;
}

.context-unavailable {
  color: var(--color-muted-foreground);
}

.context-note {
  color: var(--color-muted-foreground);
  font-size: 0.74rem;
}

.criteria-line {
  margin: 0.45rem 0 0;
  font-size: 0.8rem;
  line-height: 1.55;
  color: var(--color-muted-foreground);
  overflow-wrap: anywhere;
}

.criteria-label {
  font-weight: 650;
  color: var(--color-primary-strong);
}

.priority-HIGH {
  color: var(--color-accent-strong);
  font-weight: 650;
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

.schedule-actions {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 0.45rem;
  margin-top: 0.65rem;
}

@media (max-width: 560px) {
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
}
</style>

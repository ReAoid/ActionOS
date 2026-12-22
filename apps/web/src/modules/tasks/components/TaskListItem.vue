<script setup lang="ts">
import { computed } from 'vue'
import { RouterLink } from 'vue-router'
import {
  ArrowRight,
  CalendarClock,
  Layers,
  LoaderCircle,
  RotateCcw,
  Target,
} from 'lucide-vue-next'
import type { TaskListItem } from '../../../shared/api/types'
import StatusBadge from '../../../shared/components/StatusBadge.vue'
import { routes } from '../../../shared/utils/routes'
import {
  formatShortDate,
  priorityLabel,
  recordStatusLabel,
  shortResultLabel,
  taskStatusLabel,
} from '../../../shared/utils/format'
import { getTaskDescriptionSummary } from '../tasksModel'

const props = withDefaults(
  defineProps<{
    task: TaskListItem
    restoring?: boolean
  }>(),
  { restoring: false },
)

const emit = defineEmits<{
  restore: [task: TaskListItem]
}>()

const summary = computed(() => getTaskDescriptionSummary(props.task))

const goalLabel = computed(() => {
  const title = props.task.goalTitle?.trim()
  if (title) return title
  return props.task.goalAvailable ? '未命名目标' : '目标不可用'
})

const goalUnavailableNote = computed(() =>
  props.task.goalAvailable ? '' : goalLabel.value === '目标不可用' ? '' : '目标不可用',
)

const phaseLabel = computed(() => {
  if (!props.task.phaseId) return '无阶段'
  const name = props.task.phaseName?.trim()
  if (name) return name
  return props.task.phaseAvailable ? '未命名阶段' : '阶段不可用'
})

const phaseLinkAvailable = computed(
  () =>
    Boolean(props.task.phaseId) &&
    props.task.goalAvailable === true &&
    props.task.phaseAvailable === true,
)

const phaseUnavailableNote = computed(() => {
  if (!props.task.phaseId || phaseLinkAvailable.value) return ''
  if (props.task.phaseAvailable !== true) {
    return phaseLabel.value === '阶段不可用' ? '' : '所属阶段不可访问'
  }
  return '所属阶段不可访问'
})

const planLabel = computed(() => {
  if (!props.task.plannedDate) return '尚未安排'
  return `${formatShortDate(props.task.plannedDate)}${props.task.plannedTime ? ` ${props.task.plannedTime}` : ''}`
})

const priorityClass = computed(() => `priority-${props.task.priority.toLowerCase()}`)

const latestResultText = computed(() => {
  const latest = props.task.latestExecution
  if (!latest) return ''
  if (latest.result === null) {
    return latest.status === 'PENDING' ? '尚未留下结果' : '待确认'
  }
  return shortResultLabel(latest.result)
})

const latestMetaText = computed(() => {
  const latest = props.task.latestExecution
  if (!latest) return ''
  const status = recordStatusLabel(latest.status)
  const date = latest.recordDate ? formatShortDate(latest.recordDate) : '日期未记录'
  return `${status} · ${date}`
})
</script>

<template>
  <article
    class="task-row card"
    :class="{ 'is-removed': task.removedFromPlanAt, 'is-deleted': task.deletedAt }"
    :data-task-id="task.id"
    data-testid="task-row"
  >
    <div class="task-main">
      <div class="task-top">
        <div class="badge-row">
          <StatusBadge :status="task.status" :label="taskStatusLabel(task.status)" />
          <span class="badge task-priority" :class="priorityClass">{{ priorityLabel(task.priority) }}优先级</span>
          <span v-if="task.removedFromPlanAt" class="badge badge-warning">已移出当前计划</span>
          <span v-if="task.deletedAt" class="badge badge-danger">已软删除 · 可恢复</span>
        </div>
        <div class="task-plan-meta">
          <span class="task-plan-date">
            <CalendarClock :size="14" aria-hidden="true" />
            {{ planLabel }}
          </span>
          <span v-if="task.estimatedDuration" class="task-duration">预计 {{ task.estimatedDuration }} 分钟</span>
        </div>
      </div>

      <h3 class="task-title">
        <RouterLink :to="routes.taskDetail(task.id)" class="task-title-link">{{ task.title }}</RouterLink>
      </h3>

      <div class="task-context">
        <RouterLink
          v-if="task.goalAvailable"
          :to="routes.goalDetail(task.goalId)"
          class="context-item context-link"
          data-testid="task-goal-link"
        >
          <Target :size="14" aria-hidden="true" />
          <span>{{ goalLabel }}</span>
        </RouterLink>
        <span
          v-else
          class="context-item context-unavailable"
          data-testid="task-goal-unavailable"
        >
          <Target :size="14" aria-hidden="true" />
          <span>{{ goalLabel }}</span>
          <span v-if="goalUnavailableNote" class="context-note">· {{ goalUnavailableNote }}</span>
        </span>

        <span class="context-separator" aria-hidden="true">/</span>

        <RouterLink
          v-if="phaseLinkAvailable"
          :to="routes.phaseDetail(task.goalId, task.phaseId!)"
          class="context-item context-link"
          data-testid="task-phase-link"
        >
          <Layers :size="14" aria-hidden="true" />
          <span>{{ phaseLabel }}</span>
        </RouterLink>
        <span
          v-else
          class="context-item"
          :class="{ 'context-unavailable': phaseUnavailableNote }"
          data-testid="task-phase-text"
        >
          <Layers :size="14" aria-hidden="true" />
          <span>{{ phaseLabel }}</span>
          <span v-if="phaseUnavailableNote" class="context-note">· {{ phaseUnavailableNote }}</span>
        </span>
      </div>

      <p
        v-if="summary.kind !== 'none'"
        class="task-summary"
        :class="{ 'task-summary-criteria': summary.kind === 'criteria' }"
      >
        <span v-if="summary.label" class="summary-label">{{ summary.label }}</span>{{ summary.text }}
      </p>
    </div>

    <div class="task-side">
      <div class="task-execution" data-testid="task-latest-execution">
        <span class="execution-label">最近执行记录（单条）</span>
        <template v-if="task.latestExecution">
          <strong class="execution-result" :class="{ 'is-pending': task.latestExecution.result === null }">
            {{ latestResultText }}
          </strong>
          <span class="execution-meta">{{ latestMetaText }}</span>
          <span class="execution-hint">仅代表最近一次执行事实，不代表任务完成。</span>
        </template>
        <span v-else class="execution-empty">暂无最近执行记录</span>
      </div>

      <div class="task-actions">
        <button
          v-if="task.deletedAt"
          type="button"
          class="btn btn-secondary task-action-btn"
          :disabled="restoring"
          :aria-busy="restoring ? 'true' : undefined"
          @click="emit('restore', task)"
        >
          <LoaderCircle v-if="restoring" :size="16" class="spin" aria-hidden="true" />
          <RotateCcw v-else :size="16" aria-hidden="true" />
          {{ restoring ? '正在恢复…' : '恢复任务' }}
        </button>
        <RouterLink :to="routes.taskDetail(task.id)" class="btn btn-secondary task-action-btn">
          查看任务<ArrowRight :size="16" aria-hidden="true" />
        </RouterLink>
      </div>
    </div>
  </article>
</template>

<style scoped>
.task-row {
  display: grid;
  grid-template-columns: minmax(0, 1fr) clamp(11rem, 24%, 15rem);
  gap: 1rem 1.25rem;
  padding: 1rem 1.1rem;
  align-items: start;
  min-width: 0;
  overflow-wrap: anywhere;
}

.task-row.is-deleted {
  background: var(--color-surface-soft);
  border-style: dashed;
}

.task-row.is-removed:not(.is-deleted) {
  border-left: 3px solid #e4b35a;
}

.task-main {
  min-width: 0;
}

.task-top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 0.5rem 0.9rem;
}

.task-priority {
  border-color: var(--color-border);
}

.task-priority.priority-high {
  color: var(--color-warning);
  background: #fff7ed;
  border-color: #f5c48b;
}

.task-plan-meta {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 0.35rem 0.7rem;
  font-size: 0.8rem;
  color: var(--color-muted-foreground);
}

.task-plan-date {
  display: inline-flex;
  align-items: center;
  gap: 0.3rem;
  font-weight: 650;
  color: var(--color-primary-dark);
}

.task-plan-date svg {
  color: var(--color-primary-strong);
  flex: 0 0 auto;
}

.task-title {
  margin: 0.55rem 0 0;
  font-size: 1.08rem;
  font-weight: 700;
  line-height: 1.4;
  letter-spacing: -0.01em;
  color: var(--color-primary-dark);
  overflow-wrap: anywhere;
  min-width: 0;
}

.task-title-link {
  color: inherit;
  overflow-wrap: anywhere;
}

.task-title-link:hover {
  color: var(--color-primary-strong);
}

.task-context {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 0.3rem 0.55rem;
  margin-top: 0.45rem;
  font-size: 0.8rem;
  color: var(--color-muted-foreground);
  min-width: 0;
}

.context-item {
  display: inline-flex;
  align-items: center;
  gap: 0.3rem;
  min-width: 0;
  max-width: 100%;
  color: inherit;
  overflow-wrap: anywhere;
}

.context-item svg {
  flex: 0 0 auto;
  color: var(--color-primary-strong);
}

.context-link {
  color: var(--color-primary-strong);
  font-weight: 600;
}

.context-unavailable {
  color: var(--color-muted-foreground);
}

.context-note {
  color: var(--color-warning);
  font-weight: 600;
}

.context-separator {
  color: var(--color-border-strong);
}

.task-summary {
  margin: 0.45rem 0 0;
  font-size: 0.85rem;
  line-height: 1.55;
  color: var(--color-muted-foreground);
  min-width: 0;
  overflow-wrap: anywhere;
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
}

.summary-label {
  font-weight: 650;
  color: var(--color-primary-dark);
}

.task-summary-criteria {
  color: var(--color-foreground);
}

.task-side {
  display: flex;
  flex-direction: column;
  align-items: stretch;
  gap: 0.65rem;
  min-width: 0;
  padding-left: 1rem;
  border-left: 1px solid var(--color-border);
}

.task-execution {
  display: flex;
  flex-direction: column;
  gap: 0.12rem;
  padding: 0.55rem 0.65rem;
  border: 1px solid var(--color-border);
  border-radius: 10px;
  background: var(--color-surface-soft);
  min-width: 0;
}

.execution-label {
  font-size: 0.7rem;
  font-weight: 650;
  color: var(--color-muted-foreground);
}

.execution-result {
  font-size: 0.92rem;
  color: var(--color-primary-dark);
  overflow-wrap: anywhere;
}

.execution-result.is-pending {
  color: var(--color-muted-foreground);
}

.execution-meta {
  font-size: 0.75rem;
  color: var(--color-muted-foreground);
  overflow-wrap: anywhere;
}

.execution-hint {
  font-size: 0.68rem;
  line-height: 1.4;
  color: var(--color-muted-foreground);
}

.execution-empty {
  font-size: 0.8rem;
  color: var(--color-muted-foreground);
}

.task-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 0.45rem;
  justify-content: flex-end;
}

.task-action-btn {
  min-height: 44px;
  padding: 0.5rem 0.75rem;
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
  .task-row {
    grid-template-columns: minmax(0, 1fr);
    gap: 0.75rem;
  }

  .task-side {
    width: 100%;
    flex-direction: row;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    padding: 0.75rem 0 0;
    border-left: 0;
    border-top: 1px solid var(--color-border);
  }

  .task-execution {
    flex: 1 1 14rem;
  }

  .task-actions {
    justify-content: flex-start;
  }
}

@media (max-width: 480px) {
  .task-row {
    padding: 0.9rem;
  }

  .task-actions {
    width: 100%;
  }

  .task-actions > * {
    flex: 1 1 auto;
  }
}
</style>

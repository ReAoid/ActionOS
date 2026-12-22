<script setup lang="ts">
import { computed, ref } from 'vue'
import { Search, SlidersHorizontal, X } from 'lucide-vue-next'
import { PRIORITIES, TASK_STATUSES } from '@actionos/shared'
import type { GoalListItem } from '../../../shared/api/types'
import { formatShortDate, priorityLabel, taskStatusLabel } from '../../../shared/utils/format'
import {
  hasActiveTaskFilters,
  normalizeTaskFilters,
  type TaskFilters,
} from '../tasksModel'

const props = withDefaults(
  defineProps<{
    filters: TaskFilters
    goals: GoalListItem[]
    goalsLoading?: boolean
    goalsError?: string
    goalsTotal?: number | null
  }>(),
  {
    goalsLoading: false,
    goalsError: '',
    goalsTotal: null,
  },
)

const emit = defineEmits<{
  'keyword-change': [value: string]
  'goal-change': [value: string]
  'status-change': [value: string]
  'priority-change': [value: string]
  'planned-date-change': [value: string]
  'include-removed-change': [value: boolean]
  'include-deleted-change': [value: boolean]
  clear: []
  'retry-goals': []
}>()

const filtersExpanded = ref(false)

const activeFilters = computed(() => hasActiveTaskFilters(props.filters))

const normalizedFilters = computed(() => normalizeTaskFilters(props.filters))

const activeSecondaryCount = computed(() => {
  const filters = normalizedFilters.value
  return [
    filters.goalId,
    filters.status,
    filters.priority,
    filters.plannedDate,
    filters.includeRemoved,
    filters.includeDeleted,
  ].filter(Boolean).length
})

const activeSecondarySummary = computed(() => {
  const filters = normalizedFilters.value
  const parts: string[] = []
  if (filters.goalId) {
    const goal = props.goals.find((item) => item.id === filters.goalId)
    parts.push(goal ? `${goal.title}${goal.deletedAt ? '（已删除）' : ''}` : '指定目标')
  }
  if (filters.status) parts.push(`生命周期：${taskStatusLabel(filters.status)}`)
  if (filters.priority) parts.push(`优先级：${priorityLabel(filters.priority)}`)
  if (filters.plannedDate) parts.push(`安排日期：${formatShortDate(filters.plannedDate)}`)
  if (filters.includeRemoved) parts.push('包含已移出计划')
  if (filters.includeDeleted) parts.push('包含已软删除')
  return parts.join('、')
})

const goalsTruncated = computed(
  () => props.goalsTotal !== null && props.goalsTotal > props.goals.length,
)

const selectedGoalMissing = computed(
  () =>
    Boolean(props.filters.goalId) &&
    !props.goals.some((goal) => goal.id === props.filters.goalId),
)

function onKeywordInput(event: Event) {
  emit('keyword-change', (event.target as HTMLInputElement).value)
}

function onSelectChange(key: 'goalId' | 'status' | 'priority' | 'plannedDate', event: Event) {
  const value = (event.target as HTMLSelectElement | HTMLInputElement).value
  if (key === 'goalId') emit('goal-change', value)
  else if (key === 'status') emit('status-change', value)
  else if (key === 'priority') emit('priority-change', value)
  else emit('planned-date-change', value)
}

function onCheckboxChange(key: 'includeRemoved' | 'includeDeleted', event: Event) {
  const checked = (event.target as HTMLInputElement).checked
  if (key === 'includeRemoved') emit('include-removed-change', checked)
  else emit('include-deleted-change', checked)
}
</script>

<template>
  <form class="task-filter-bar" role="search" aria-label="筛选任务" @submit.prevent>
    <div class="filter-top">
      <div class="field keyword-field">
        <label class="label" for="task-keyword">关键词</label>
        <div class="input-with-icon">
          <Search :size="16" aria-hidden="true" />
          <input
            id="task-keyword"
            class="input"
            type="text"
            :value="filters.keyword"
            placeholder="任务名称或内容"
            maxlength="200"
            autocomplete="off"
            @input="onKeywordInput"
          />
        </div>
      </div>

      <div class="filter-top-actions">
        <button
          v-if="activeFilters"
          type="button"
          class="btn btn-ghost clear-button"
          @click="emit('clear')"
        >
          <X :size="16" aria-hidden="true" />清除筛选
        </button>
        <button
          type="button"
          class="btn btn-secondary filter-toggle"
          :aria-expanded="filtersExpanded"
          aria-controls="task-filter-details"
          @click="filtersExpanded = !filtersExpanded"
        >
          <SlidersHorizontal :size="16" aria-hidden="true" />
          {{ filtersExpanded ? '收起筛选' : '更多筛选' }}
          <span v-if="activeSecondaryCount" class="filter-count">{{ activeSecondaryCount }}</span>
        </button>
      </div>
    </div>

    <p v-if="activeSecondaryCount && !filtersExpanded" class="filter-summary-mobile">
      已选筛选：{{ activeSecondarySummary }}
    </p>

    <div id="task-filter-details" class="filter-details" :class="{ 'is-expanded': filtersExpanded }">
      <div class="field goal-field">
        <label class="label" for="task-goal-filter">所属目标</label>
        <select
          id="task-goal-filter"
          class="select"
          :value="filters.goalId"
          :disabled="goalsLoading"
          @change="onSelectChange('goalId', $event)"
        >
          <option value="">全部目标</option>
          <option v-if="selectedGoalMissing" :value="filters.goalId">当前筛选目标（选项未加载）</option>
          <option v-for="goal in goals" :key="goal.id" :value="goal.id">
            {{ goal.title }}{{ goal.deletedAt ? '（已删除）' : '' }}
          </option>
        </select>
        <p v-if="goalsLoading" class="help">正在加载目标选项…</p>
        <div v-else-if="goalsError" class="goal-filter-error" role="alert">
          <span class="error-text">目标选项加载失败：{{ goalsError }}</span>
          <button type="button" class="btn btn-sm btn-secondary" @click="emit('retry-goals')">
            重试加载目标
          </button>
        </div>
        <p v-else-if="goalsTruncated" class="help">当前仅加载前 200 个目标，部分目标可能未显示。</p>
      </div>

      <div class="field">
        <label class="label" for="task-status-filter">生命周期</label>
        <select
          id="task-status-filter"
          class="select"
          :value="filters.status"
          @change="onSelectChange('status', $event)"
        >
          <option value="">全部状态</option>
          <option v-for="status in TASK_STATUSES" :key="status" :value="status">
            {{ taskStatusLabel(status) }}
          </option>
        </select>
      </div>

      <div class="field">
        <label class="label" for="task-priority-filter">优先级</label>
        <select
          id="task-priority-filter"
          class="select"
          :value="filters.priority"
          @change="onSelectChange('priority', $event)"
        >
          <option value="">全部</option>
          <option v-for="priority in PRIORITIES" :key="priority" :value="priority">
            {{ priorityLabel(priority) }}
          </option>
        </select>
      </div>

      <div class="field">
        <label class="label" for="task-date-filter">安排日期</label>
        <input
          id="task-date-filter"
          class="input"
          type="date"
          :value="filters.plannedDate"
          @change="onSelectChange('plannedDate', $event)"
        />
      </div>

      <div class="task-filter-checks">
        <label class="checkbox">
          <input
            type="checkbox"
            :checked="filters.includeRemoved"
            @change="onCheckboxChange('includeRemoved', $event)"
          />
          包含已移出计划
        </label>
        <label class="checkbox">
          <input
            type="checkbox"
            :checked="filters.includeDeleted"
            @change="onCheckboxChange('includeDeleted', $event)"
          />
          包含已软删除
        </label>
      </div>
    </div>
  </form>
</template>

<style scoped>
.task-filter-bar {
  display: flex;
  flex-direction: column;
  gap: 0.85rem;
  padding: 1rem;
  background: var(--color-surface);
  border: 1px solid var(--color-border);
  border-radius: var(--radius-md);
  min-width: 0;
}

.filter-top {
  display: flex;
  flex-wrap: wrap;
  align-items: flex-end;
  gap: 0.65rem;
  min-width: 0;
}

.keyword-field {
  flex: 1 1 16rem;
  min-width: 0;
}

.filter-top-actions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 0.45rem;
}

.input-with-icon {
  position: relative;
  min-width: 0;
}

.input-with-icon > svg {
  position: absolute;
  left: 0.75rem;
  top: 50%;
  transform: translateY(-50%);
  color: var(--color-muted-foreground);
  pointer-events: none;
}

.input-with-icon .input {
  padding-left: 2.25rem;
}

.filter-details {
  display: flex;
  flex-wrap: wrap;
  align-items: flex-end;
  gap: 0.75rem;
  min-width: 0;
}

.filter-details .field {
  flex: 1 1 10.5rem;
  min-width: 0;
}

.filter-details .goal-field {
  flex: 1.4 1 13rem;
}

.goal-filter-error {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 0.3rem;
}

.task-filter-checks {
  display: flex;
  flex-direction: column;
  gap: 0.1rem;
  justify-content: center;
  min-height: 44px;
  font-size: 0.82rem;
}

.task-filter-checks .checkbox {
  min-height: 44px;
}

.filter-toggle {
  display: none;
}

.filter-count {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-width: 1.35rem;
  height: 1.35rem;
  padding: 0 0.3rem;
  border-radius: 999px;
  background: var(--color-primary-soft);
  color: var(--color-primary-dark);
  font-size: 0.72rem;
  font-weight: 700;
}

.filter-summary-mobile {
  display: none;
  margin: 0;
  font-size: 0.78rem;
  line-height: 1.5;
  color: var(--color-muted-foreground);
  overflow-wrap: anywhere;
}

@media (max-width: 760px) {
  .keyword-field {
    flex-basis: 100%;
  }

  .filter-toggle {
    display: inline-flex;
  }

  .filter-details {
    display: none;
    flex-direction: column;
    align-items: stretch;
  }

  .filter-details.is-expanded {
    display: flex;
  }

  .filter-details .field,
  .filter-details .goal-field {
    flex: 1 1 auto;
  }

  .filter-summary-mobile {
    display: block;
  }

  .task-filter-checks {
    min-height: 0;
  }
}
</style>

<script setup lang="ts">
import { computed } from 'vue'
import { RouterLink } from 'vue-router'
import { ArrowRight } from 'lucide-vue-next'
import StatusBadge from '../StatusBadge.vue'
import { formatShortDate, priorityLabel, taskStatusLabel, truncate } from '../../utils/format'
import { routes } from '../../utils/routes'
import type { HierarchyTask } from './hierarchyModel'

const props = withDefaults(
  defineProps<{
    task: HierarchyTask
    phaseLabel?: string
    phaseLabelPrefix?: string
    showPhaseName?: boolean
  }>(),
  { phaseLabel: undefined, phaseLabelPrefix: '所属阶段：', showPhaseName: true },
)

defineSlots<{
  extra?: (props: { task: HierarchyTask }) => unknown
}>()

const displayedPhaseLabel = computed(() => props.phaseLabel ?? props.task.phaseName ?? '无阶段')
const plannedLabel = computed(() => {
  if (!props.task.plannedDate) return '尚未安排'
  return `${formatShortDate(props.task.plannedDate)}${props.task.plannedTime ? ` ${props.task.plannedTime}` : ''}`
})
</script>

<template>
  <li class="task-row" data-testid="task-node" :data-task-id="task.id">
    <div class="task-main">
      <div class="task-title-line">
        <span class="hierarchy-kind hierarchy-kind--task">Task</span>
        <RouterLink :to="routes.taskDetail(task.id)" class="task-title-link">{{ task.title }}</RouterLink>
        <StatusBadge :status="task.status" :label="taskStatusLabel(task.status)" />
      </div>
      <p v-if="task.description" class="task-desc">{{ truncate(task.description, 80) }}</p>
      <div class="task-meta">
        <span class="task-meta-item">优先级：{{ priorityLabel(task.priority) }}</span>
        <span class="task-meta-item">计划：{{ plannedLabel }}</span>
        <span v-if="showPhaseName" class="task-meta-item">{{ phaseLabelPrefix }}{{ displayedPhaseLabel }}</span>
      </div>
    </div>
    <RouterLink :to="routes.taskDetail(task.id)" class="task-view-link">
      查看<ArrowRight :size="14" aria-hidden="true" />
    </RouterLink>
    <slot name="extra" :task="task" />
  </li>
</template>

<style scoped>
.task-row {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 0.75rem;
  padding: 0.7rem 0.95rem 0.7rem 1.4rem;
  background: var(--color-surface);
}

.task-row + .task-row {
  border-top: 1px solid var(--color-border);
}

.task-main {
  flex: 1 1 auto;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 0.25rem;
}

.task-title-line {
  display: flex;
  align-items: center;
  gap: 0.45rem;
  flex-wrap: wrap;
  min-width: 0;
}

.task-title-link {
  font-weight: 650;
  color: var(--color-primary-dark);
  overflow-wrap: anywhere;
}

.task-desc {
  margin: 0;
  font-size: 0.78rem;
  color: var(--color-muted-foreground);
  line-height: 1.5;
  overflow-wrap: anywhere;
}

.task-meta {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 0.3rem 0.75rem;
  font-size: 0.75rem;
  color: var(--color-muted-foreground);
  line-height: 1.5;
}

.task-meta-item {
  overflow-wrap: anywhere;
}

.task-view-link {
  display: inline-flex;
  align-items: center;
  gap: 0.25rem;
  flex: 0 0 auto;
  font-size: 0.8rem;
  font-weight: 650;
  min-height: 32px;
}

@media (max-width: 720px) {
  .task-row {
    flex-direction: column;
    gap: 0.45rem;
    padding: 0.75rem;
  }

  .task-view-link {
    min-height: 44px;
  }
}
</style>

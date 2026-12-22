<script setup lang="ts">
import { RouterLink } from 'vue-router'
import type { TaskListItem } from '../../../shared/api/types'
import { routes } from '../../../shared/utils/routes'
import TaskListItemRow from './TaskListItem.vue'
import type { TaskGroup } from '../tasksModel'

const props = withDefaults(
  defineProps<{
    mode: 'goal' | 'phase'
    groups: TaskGroup[]
    restoringId?: string
  }>(),
  { restoringId: '' },
)

const emit = defineEmits<{
  restore: [task: TaskListItem]
}>()

function goalUnavailableNote(group: TaskGroup): string {
  if (group.goalAvailable) return ''
  return group.goalLabel === '目标不可用' ? '' : '目标不可用'
}

function phaseLinkAvailable(group: TaskGroup): boolean {
  return (
    group.phaseId !== null &&
    group.goalAvailable === true &&
    group.phaseAvailable === true
  )
}

function phaseUnavailableNote(group: TaskGroup): string {
  if (group.phaseId === null || phaseLinkAvailable(group)) return ''
  if (group.phaseAvailable !== true) {
    return group.phaseLabel === '阶段不可用' ? '' : '阶段不可用'
  }
  return '所属阶段不可访问'
}
</script>

<template>
  <div class="task-groups" :aria-label="mode === 'goal' ? '按目标分组的任务' : '按阶段分组的任务'">
    <section
      v-for="(group, index) in props.groups"
      :key="group.key"
      class="task-group"
      :data-group-key="group.key"
      :aria-labelledby="`task-group-heading-${index}`"
    >
      <header class="task-group-head">
        <h2 :id="`task-group-heading-${index}`" class="group-title">
          <template v-if="props.mode === 'goal'">
            <RouterLink
              v-if="group.goalAvailable"
              :to="routes.goalDetail(group.goalId)"
              class="group-link"
              data-testid="group-goal-link"
            >
              {{ group.goalLabel }}
            </RouterLink>
            <span v-else class="group-unavailable" data-testid="group-goal-unavailable">
              {{ group.goalLabel }}<span v-if="goalUnavailableNote(group)" class="group-note"> · {{ goalUnavailableNote(group) }}</span>
            </span>
          </template>
          <template v-else>
            <span class="group-goal">
              <RouterLink
                v-if="group.goalAvailable"
                :to="routes.goalDetail(group.goalId)"
                class="group-link"
                data-testid="group-goal-link"
              >
                {{ group.goalLabel }}
              </RouterLink>
              <span v-else class="group-unavailable" data-testid="group-goal-unavailable">
                {{ group.goalLabel }}<span v-if="goalUnavailableNote(group)" class="group-note"> · {{ goalUnavailableNote(group) }}</span>
              </span>
            </span>
            <span class="group-separator" aria-hidden="true">/</span>
            <span class="group-phase">
              <RouterLink
                v-if="phaseLinkAvailable(group)"
                :to="routes.phaseDetail(group.goalId, group.phaseId!)"
                class="group-link"
                data-testid="group-phase-link"
              >
                {{ group.phaseLabel }}
              </RouterLink>
              <span v-else class="group-unavailable" data-testid="group-phase-text">
                {{ group.phaseLabel ?? '无阶段' }}<span v-if="phaseUnavailableNote(group)" class="group-note"> · {{ phaseUnavailableNote(group) }}</span>
              </span>
            </span>
          </template>
        </h2>
        <span class="group-count">本页 {{ group.tasks.length }} 项</span>
      </header>

      <ul class="list-reset task-group-list">
        <li v-for="task in group.tasks" :key="task.id">
          <TaskListItemRow
            :task="task"
            :restoring="props.restoringId === task.id"
            @restore="emit('restore', $event)"
          />
        </li>
      </ul>
    </section>
  </div>
</template>

<style scoped>
.task-groups {
  display: flex;
  flex-direction: column;
  gap: 1.15rem;
  min-width: 0;
}

.task-group {
  display: flex;
  flex-direction: column;
  gap: 0.55rem;
  min-width: 0;
}

.task-group-head {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 0.35rem 0.75rem;
  padding: 0 0.15rem;
  min-width: 0;
}

.group-title {
  margin: 0;
  min-width: 0;
  font-size: 1rem;
  font-weight: 700;
  line-height: 1.45;
  color: var(--color-primary-dark);
  overflow-wrap: anywhere;
}

.group-link {
  color: inherit;
}

.group-link:hover {
  color: var(--color-primary-strong);
}

.group-unavailable {
  color: var(--color-muted-foreground);
}

.group-note {
  color: var(--color-warning);
  font-size: 0.78rem;
  font-weight: 600;
}

.group-separator {
  margin: 0 0.35rem;
  color: var(--color-border-strong);
}

.group-count {
  flex: 0 0 auto;
  font-size: 0.78rem;
  color: var(--color-muted-foreground);
  white-space: nowrap;
}

.task-group-list {
  display: flex;
  flex-direction: column;
  gap: 0.65rem;
  min-width: 0;
}
</style>

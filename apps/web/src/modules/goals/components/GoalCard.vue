<script setup lang="ts">
import { computed } from 'vue'
import { ArrowRight, CalendarDays, Flag, FolderKanban, MoreHorizontal, RotateCcw, Target, Trash2 } from 'lucide-vue-next'
import { RouterLink } from 'vue-router'
import type { GoalListItem } from '../../../shared/api/types'
import StatusBadge from '../../../shared/components/StatusBadge.vue'
import { formatDate, formatDateTime, goalStatusLabel, phaseStatusLabel, priorityLabel, truncate } from '../../../shared/utils/format'

const props = defineProps<{
  goal: GoalListItem
  restoringId: string
}>()
const goal = computed(() => props.goal)
const restoringId = computed(() => props.restoringId)

const emit = defineEmits<{
  remove: []
  restore: [goal: GoalListItem]
}>()
</script>

<template>
  <article class="goal-card card" :class="{ deleted: goal.deletedAt }">
    <div class="goal-card-top">
      <div class="badge-row">
        <StatusBadge :status="goal.status" :label="goalStatusLabel(goal.status)" />
        <span class="badge badge-neutral priority-badge">
          <Flag :size="12" aria-hidden="true" />{{ priorityLabel(goal.priority) }}优先级
        </span>
        <span v-if="goal.deletedAt" class="badge badge-danger">已删除</span>
      </div>

      <details v-if="!goal.deletedAt" class="goal-actions">
        <summary class="icon-button" :aria-label="`更多操作：${goal.title}`" title="更多操作">
          <MoreHorizontal :size="18" aria-hidden="true" />
        </summary>
        <div class="goal-actions-menu">
          <button type="button" class="goal-action-danger" @click="emit('remove')">
            <Trash2 :size="15" aria-hidden="true" />移入已删除
          </button>
        </div>
      </details>
    </div>

    <RouterLink v-if="!goal.deletedAt" :to="`/goals/${goal.id}`" class="goal-main-link">
      <div class="goal-main">
        <div class="goal-icon" aria-hidden="true"><Target :size="24" /></div>
        <div class="goal-copy">
          <h3>{{ goal.title }}</h3>
          <p class="goal-description">
            {{ truncate(goal.description || goal.expectedResult || '尚未填写目标说明。', 112) }}
          </p>
        </div>
      </div>
    </RouterLink>
    <div v-else class="goal-main">
      <div class="goal-icon" aria-hidden="true"><Target :size="24" /></div>
      <div class="goal-copy">
        <h3>{{ goal.title }}</h3>
        <p class="goal-description">
          {{ truncate(goal.description || goal.expectedResult || '尚未填写目标说明。', 112) }}
        </p>
      </div>
    </div>

    <div v-if="goal.startDate || goal.dueDate" class="goal-date-line">
      <CalendarDays :size="15" aria-hidden="true" />
      <span>{{ goal.startDate ? formatDate(goal.startDate) : '未设置开始日期' }}</span>
      <span class="date-separator">—</span>
      <span>{{ goal.dueDate ? formatDate(goal.dueDate) : '未设置截止日期' }}</span>
    </div>

    <div class="goal-progress-area">
      <template v-if="goal.hasPhases">
        <div class="progress-heading">
          <span class="progress-label">阶段验收</span>
          <strong>{{ goal.acceptedPhaseCount }} / {{ goal.phaseCount }} 已通过</strong>
        </div>
        <div
          class="phase-pips"
          role="img"
          :aria-label="`${goal.phaseCount} 个阶段中，${goal.acceptedPhaseCount} 个已通过`"
        >
          <span
            v-for="index in goal.phaseCount"
            :key="index"
            class="phase-pip"
            :class="{ accepted: index <= goal.acceptedPhaseCount }"
          />
        </div>
        <p v-if="goal.currentPhase" class="progress-caption">
          当前阶段：{{ goal.currentPhase.name }} · {{ phaseStatusLabel(goal.currentPhase.status) }}
        </p>
        <p v-else class="progress-caption">阶段验收是该目标的推进依据。</p>
      </template>

      <template v-else>
        <div class="no-phase-heading">
          <span class="progress-label"><Target :size="14" aria-hidden="true" />无阶段目标</span>
          <span class="no-phase-tag">目标验收独立判断</span>
        </div>
        <div class="task-reference">
          <FolderKanban :size="16" aria-hidden="true" />
          <strong>{{ goal.completedTaskCount }} / {{ goal.taskCount }}</strong>
          <span>项任务已完成</span>
        </div>
        <p class="progress-caption">任务数量仅供执行参考，不代表目标完成进度。</p>
      </template>
    </div>

    <footer class="goal-card-footer">
      <span class="updated-at">更新于 {{ formatDateTime(goal.updatedAt) }}</span>
      <button
        v-if="goal.deletedAt"
        type="button"
        class="btn btn-secondary btn-sm"
        :disabled="restoringId === goal.id"
        @click="emit('restore', goal)"
      >
        <RotateCcw :size="14" aria-hidden="true" />
        {{ restoringId === goal.id ? '正在恢复…' : '恢复目标' }}
      </button>
      <RouterLink v-else :to="`/goals/${goal.id}`" class="text-link">
        打开目标<ArrowRight :size="15" aria-hidden="true" />
      </RouterLink>
    </footer>
  </article>
</template>

<style scoped>
.goal-card {
  display: flex;
  flex-direction: column;
  min-width: 0;
  min-height: 300px;
  padding: 1.05rem 1.1rem 0.9rem;
  transition: border-color var(--transition), box-shadow var(--transition), transform var(--transition);
}

.goal-card:hover {
  border-color: var(--color-border-strong);
  box-shadow: 0 8px 24px rgba(15, 61, 58, 0.055);
  transform: translateY(-1px);
}

.goal-card.deleted {
  background: var(--color-surface-soft);
  border-style: dashed;
  box-shadow: none;
  transform: none;
}

.goal-card-top,
.progress-heading,
.no-phase-heading,
.goal-card-footer {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 0.65rem;
}

.goal-card-top {
  align-items: flex-start;
  min-height: 34px;
}

.badge-row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 0.35rem;
  min-width: 0;
}

.priority-badge {
  gap: 0.25rem;
}

.goal-actions {
  position: relative;
  flex: 0 0 auto;
}

.goal-actions summary {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 34px;
  height: 34px;
  list-style: none;
  cursor: pointer;
  border: 1px solid transparent;
  border-radius: 9px;
  background: transparent;
  color: var(--color-muted-foreground);
}

.goal-actions summary::-webkit-details-marker {
  display: none;
}

.goal-actions[open] summary,
.goal-actions summary:hover {
  border-color: var(--color-border);
  background: var(--color-surface-soft);
}

.goal-actions-menu {
  position: absolute;
  z-index: 10;
  top: calc(100% + 0.3rem);
  right: 0;
  min-width: 150px;
  padding: 0.3rem;
  border: 1px solid var(--color-border);
  border-radius: 10px;
  background: var(--color-surface);
  box-shadow: 0 10px 28px rgba(9, 47, 45, 0.14);
}

.goal-action-danger {
  display: flex;
  align-items: center;
  gap: 0.5rem;
  width: 100%;
  padding: 0.55rem 0.65rem;
  border: 0;
  border-radius: 7px;
  background: transparent;
  color: var(--color-destructive);
  text-align: left;
  font-size: 0.82rem;
  cursor: pointer;
}

.goal-action-danger:hover {
  background: var(--color-destructive-soft);
}

.goal-main-link {
  display: block;
  color: inherit;
  text-decoration: none;
}

.goal-main-link:hover {
  text-decoration: none;
}

.goal-main {
  display: flex;
  align-items: flex-start;
  gap: 0.8rem;
  margin-top: 0.45rem;
  min-width: 0;
}

.goal-icon {
  display: grid;
  place-items: center;
  width: 48px;
  height: 48px;
  flex: 0 0 auto;
  border-radius: 15px;
  background: var(--color-primary-soft);
  color: var(--color-primary-strong);
}

.goal-copy {
  min-width: 0;
  padding-top: 0.05rem;
}

.goal-copy h3 {
  margin: 0;
  color: var(--color-primary-dark);
  font-size: 1.04rem;
  font-weight: 750;
  line-height: 1.4;
  overflow-wrap: anywhere;
}

.goal-main-link:hover h3 {
  color: var(--color-primary-strong);
}

.goal-description {
  display: -webkit-box;
  overflow: hidden;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 2;
  margin: 0.35rem 0 0;
  color: var(--color-muted-foreground);
  font-size: 0.82rem;
  line-height: 1.55;
}

.goal-date-line {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 0.3rem;
  margin-top: 0.8rem;
  color: var(--color-muted-foreground);
  font-size: 0.76rem;
}

.goal-date-line svg {
  flex: 0 0 auto;
  color: var(--color-primary-strong);
}

.date-separator {
  color: var(--color-muted-foreground);
}

.goal-progress-area {
  margin-top: 0.9rem;
  padding: 0.8rem 0 0.75rem;
  border-top: 1px solid var(--color-border);
  flex: 1 1 auto;
}

.progress-heading strong {
  color: var(--color-primary-dark);
  font-size: 0.82rem;
  font-weight: 700;
}

.progress-label {
  display: inline-flex;
  align-items: center;
  gap: 0.3rem;
  color: var(--color-muted-foreground);
  font-size: 0.78rem;
}

.phase-pips {
  display: flex;
  gap: 0.28rem;
  margin: 0.55rem 0 0.4rem;
}

.phase-pip {
  height: 7px;
  min-width: 7px;
  flex: 1 1 0;
  border-radius: 999px;
  background: var(--color-muted);
}

.phase-pip.accepted {
  background: var(--color-primary);
}

.progress-caption {
  margin: 0.35rem 0 0;
  color: var(--color-muted-foreground);
  font-size: 0.75rem;
  line-height: 1.5;
}

.no-phase-tag {
  color: var(--color-primary-strong);
  font-size: 0.72rem;
}

.task-reference {
  display: flex;
  align-items: center;
  gap: 0.4rem;
  margin-top: 0.55rem;
  color: var(--color-muted-foreground);
  font-size: 0.8rem;
}

.task-reference svg {
  color: var(--color-primary-strong);
}

.task-reference strong {
  color: var(--color-primary-dark);
}

.goal-card-footer {
  min-height: 38px;
  padding-top: 0.7rem;
  border-top: 1px solid var(--color-border);
}

.updated-at {
  color: var(--color-muted-foreground);
  font-size: 0.72rem;
}

.text-link {
  display: inline-flex;
  align-items: center;
  gap: 0.2rem;
  flex: 0 0 auto;
  font-size: 0.82rem;
  font-weight: 700;
}

@media (max-width: 480px) {
  .goal-card {
    padding: 0.95rem;
  }

  .goal-card-footer {
    align-items: flex-start;
  }

  .updated-at {
    max-width: 55%;
  }
}
</style>

<script setup lang="ts">
import { computed } from 'vue'
import { RouterLink } from 'vue-router'
import { ChevronDown, ChevronRight } from 'lucide-vue-next'
import StatusBadge from '../StatusBadge.vue'
import { acceptanceResultLabel, formatDateTime, phaseStatusLabel } from '../../utils/format'
import { routes } from '../../utils/routes'
import type { HierarchyPhase } from './hierarchyModel'

const props = defineProps<{
  goalId: string
  phase: HierarchyPhase
  taskCount: number
  collapsed: boolean
}>()

const emit = defineEmits<{ toggle: [] }>()

defineSlots<{
  actions?: (props: { phase: HierarchyPhase }) => unknown
  default?: () => unknown
}>()

const panelId = computed(() => `phase-panel-${props.phase.id}`)
const toggleLabel = computed(() => `${props.collapsed ? '展开' : '折叠'}阶段：${props.phase.name}`)
</script>

<template>
  <section
    class="phase-node"
    data-testid="phase-node"
    :data-phase-id="phase.id"
    :aria-label="`阶段：${phase.name}`"
  >
    <div class="phase-head">
      <button
        type="button"
        class="phase-toggle"
        :aria-expanded="!collapsed"
        :aria-controls="panelId"
        :aria-label="toggleLabel"
        @click="emit('toggle')"
      >
        <ChevronRight v-if="collapsed" :size="18" aria-hidden="true" />
        <ChevronDown v-else :size="18" aria-hidden="true" />
      </button>
      <div class="phase-number" aria-hidden="true">{{ phase.sequence }}</div>
      <div class="phase-main">
        <div class="phase-title-row">
          <div class="phase-title-wrap">
            <RouterLink :to="routes.phaseDetail(goalId, phase.id)" class="phase-name">{{ phase.name }}</RouterLink>
            <p v-if="phase.expectedResult" class="phase-result">{{ phase.expectedResult }}</p>
          </div>
          <div class="badge-row">
            <StatusBadge :status="phase.status" :label="phaseStatusLabel(phase.status)" />
            <span
              v-if="phase.latestAcceptance"
              class="badge"
              :class="phase.latestAcceptance.result === 'PASS' ? 'badge-success' : 'badge-danger'"
            >
              最近验收 {{ acceptanceResultLabel(phase.latestAcceptance.result) }}
            </span>
          </div>
        </div>
        <div class="phase-meta">
          <span>已完成 {{ phase.progress.completedTasks }} / {{ phase.progress.totalTasks }} 项任务</span>
          <span v-if="phase.statusBeforeHold">暂停前状态：{{ phaseStatusLabel(phase.statusBeforeHold) }}</span>
          <span v-if="phase.latestAcceptance">最近验收时间：{{ formatDateTime(phase.latestAcceptance.acceptedAt) }}</span>
        </div>
      </div>
    </div>

    <div v-if="$slots.actions" class="phase-actions">
      <slot name="actions" :phase="phase" />
    </div>

    <div v-show="!collapsed" :id="panelId" class="phase-panel">
      <p v-if="taskCount === 0" class="phase-empty">
        该阶段还没有任务。<span>请在 Working Plan 中添加任务并正式提交。</span>
      </p>
      <slot />
    </div>
  </section>
</template>

<style scoped>
.phase-node {
  border: 1px solid var(--color-border);
  border-radius: var(--radius-md);
  background: var(--color-surface);
  overflow: hidden;
}

.phase-head {
  display: flex;
  align-items: flex-start;
  gap: 0.65rem;
  padding: 0.85rem 0.95rem;
  background: var(--color-surface-soft);
  flex-wrap: wrap;
}

.phase-toggle {
  display: inline-grid;
  place-items: center;
  width: 40px;
  height: 40px;
  flex: 0 0 auto;
  border: 1px solid var(--color-border);
  border-radius: 9px;
  background: var(--color-surface);
  color: var(--color-primary-dark);
  cursor: pointer;
}

.phase-toggle:hover {
  border-color: var(--color-primary);
  background: var(--color-primary-soft);
}

.phase-toggle:focus-visible {
  outline: 2px solid var(--color-primary);
  outline-offset: 2px;
}

.phase-number {
  display: grid;
  place-items: center;
  width: 36px;
  height: 36px;
  flex: 0 0 auto;
  border-radius: 11px;
  background: var(--color-primary-dark);
  color: #fff;
  font-weight: 700;
}

.phase-main {
  flex: 1 1 18rem;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 0.3rem;
}

.phase-title-row {
  display: flex;
  justify-content: space-between;
  align-items: flex-start;
  gap: 0.5rem;
  flex-wrap: wrap;
  min-width: 0;
}

.phase-title-wrap {
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 0.15rem;
}

.phase-name {
  font-size: 1rem;
  font-weight: 700;
  color: var(--color-primary-dark);
  overflow-wrap: anywhere;
}

.phase-result {
  margin: 0;
  font-size: 0.78rem;
  color: var(--color-muted-foreground);
  line-height: 1.5;
  overflow-wrap: anywhere;
}

.phase-meta {
  display: flex;
  flex-wrap: wrap;
  gap: 0.25rem 0.8rem;
  font-size: 0.76rem;
  color: var(--color-muted-foreground);
  line-height: 1.5;
}

.phase-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 0.45rem;
  padding: 0.7rem 0.95rem;
  border-top: 1px solid var(--color-border);
}

.phase-panel {
  border-top: 1px solid var(--color-border);
}

.phase-empty {
  margin: 0;
  padding: 0.85rem 0.95rem;
  font-size: 0.82rem;
  color: var(--color-muted-foreground);
  line-height: 1.55;
}

.phase-empty span {
  color: var(--color-muted-foreground);
}

@media (max-width: 720px) {
  .phase-head {
    padding: 0.75rem;
    gap: 0.55rem;
  }

  .phase-toggle {
    width: 44px;
    height: 44px;
  }

  .phase-actions {
    padding: 0.65rem 0.75rem;
  }

  .phase-actions :deep(.btn) {
    flex: 1 1 auto;
    justify-content: center;
  }

  .phase-empty {
    padding: 0.75rem;
  }
}
</style>

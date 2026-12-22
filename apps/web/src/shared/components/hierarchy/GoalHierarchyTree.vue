<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { RouterLink } from 'vue-router'
import EmptyState from '../EmptyState.vue'
import PhaseTreeNode from './PhaseTreeNode.vue'
import TaskTreeNode from './TaskTreeNode.vue'
import { groupHierarchy, type HierarchyPhase, type HierarchyTask } from './hierarchyModel'
import { routes } from '../../utils/routes'

const props = defineProps<{
  goalId: string
  phases: HierarchyPhase[]
  tasks: HierarchyTask[]
}>()

defineSlots<{
  'phase-actions'?: (props: { phase: HierarchyPhase }) => unknown
  'task-extra'?: (props: { task: HierarchyTask }) => unknown
}>()

const collapsedPhaseIds = ref<Set<string>>(new Set())

const groups = computed(() => groupHierarchy(props.phases, props.tasks))
const hasPhases = computed(() => props.phases.length > 0)
const hasAnyContent = computed(() => hasPhases.value || props.tasks.length > 0)

function togglePhase(phaseId: string) {
  const next = new Set(collapsedPhaseIds.value)
  if (next.has(phaseId)) next.delete(phaseId)
  else next.add(phaseId)
  collapsedPhaseIds.value = next
}

function expandAll() {
  collapsedPhaseIds.value = new Set()
}

function collapseAll() {
  collapsedPhaseIds.value = new Set(props.phases.map((phase) => phase.id))
}

watch(
  () => props.goalId,
  () => {
    collapsedPhaseIds.value = new Set()
  },
)

watch(
  () => props.phases.map((phase) => phase.id),
  (ids) => {
    const valid = new Set(ids)
    const current = collapsedPhaseIds.value
    if ([...current].some((id) => !valid.has(id))) {
      collapsedPhaseIds.value = new Set([...current].filter((id) => valid.has(id)))
    }
  },
)
</script>

<template>
  <section class="hierarchy card card-pad" aria-label="当前正式计划层级" data-testid="goal-hierarchy">
    <header class="hierarchy-head">
      <div>
        <h2 class="section-title">当前正式计划</h2>
        <p class="section-kicker">
          仅展示当前正式计划中的有效阶段与当前计划任务；历史任务仍通过任务详情、行动记录和计划版本查看。
        </p>
      </div>
      <div v-if="hasPhases" class="hierarchy-toolbar" role="group" aria-label="阶段展开与折叠">
        <button type="button" class="btn btn-secondary btn-sm" @click="expandAll">展开全部</button>
        <button type="button" class="btn btn-secondary btn-sm" @click="collapseAll">折叠全部</button>
      </div>
    </header>

    <p class="hierarchy-note">
      <strong>阶段：</strong>按正式阶段顺序展示，不表示显式依赖关系。<br />
      <strong>任务：</strong>同一阶段内的任务并行推进，不表示先后顺序。
    </p>

    <div v-if="!hasPhases" class="hierarchy-notice" role="note">
      <span><strong>这是一个无阶段目标。</strong> 系统不会为了显示进度而创建虚构阶段。</span>
      <RouterLink :to="routes.goalPlan(goalId)" class="btn btn-sm btn-secondary">在 Working Plan 中管理任务</RouterLink>
    </div>

    <div v-if="hasAnyContent" class="hierarchy-body">
      <ol v-if="groups.phaseGroups.length" class="phase-list list-reset">
        <li v-for="group in groups.phaseGroups" :key="group.phase.id">
          <PhaseTreeNode
            :goal-id="goalId"
            :phase="group.phase"
            :task-count="group.tasks.length"
            :collapsed="collapsedPhaseIds.has(group.phase.id)"
            @toggle="togglePhase(group.phase.id)"
          >
            <template #actions>
              <slot name="phase-actions" :phase="group.phase" />
            </template>
            <ul v-if="group.tasks.length" class="task-list list-reset">
              <TaskTreeNode
                v-for="task in group.tasks"
                :key="task.id"
                :task="task"
                :phase-label="task.phaseName ?? group.phase.name"
              >
                <template #extra="slotProps">
                  <slot name="task-extra" :task="slotProps.task" />
                </template>
              </TaskTreeNode>
            </ul>
          </PhaseTreeNode>
        </li>
      </ol>

      <section
        v-if="groups.unphasedTasks.length"
        class="hierarchy-group"
        data-testid="unphased-group"
        aria-label="无阶段任务"
      >
        <header class="group-head">
          <h3 class="group-title">无阶段任务</h3>
          <p class="group-desc">这些任务直接归属于目标，不属于任何阶段。</p>
        </header>
        <ul class="task-list list-reset">
          <TaskTreeNode
            v-for="task in groups.unphasedTasks"
            :key="task.id"
            :task="task"
            :phase-label="task.phaseName ?? '无阶段'"
          >
            <template #extra="slotProps">
              <slot name="task-extra" :task="slotProps.task" />
            </template>
          </TaskTreeNode>
        </ul>
      </section>

      <section
        v-if="groups.orphanTasks.length"
        class="hierarchy-group"
        data-testid="orphan-group"
        aria-label="未归入当前阶段的任务"
      >
        <header class="group-head">
          <h3 class="group-title">未归入当前阶段的任务</h3>
          <p class="group-desc">
            这些任务引用的所属阶段已不在当前有效阶段列表中，可能已被移出、取消或软删除。
          </p>
        </header>
        <ul class="task-list list-reset">
          <TaskTreeNode
            v-for="task in groups.orphanTasks"
            :key="task.id"
            :task="task"
            :phase-label="task.phaseName || '未知'"
            phase-label-prefix="原所属阶段："
          >
            <template #extra="slotProps">
              <slot name="task-extra" :task="slotProps.task" />
            </template>
          </TaskTreeNode>
        </ul>
      </section>
    </div>

    <EmptyState
      v-else
      title="还没有当前计划任务"
      description="任务定义在 Working Plan 中编辑并正式提交后，才会出现在当前正式计划中。"
    >
      <RouterLink :to="routes.goalPlan(goalId)" class="btn btn-primary">打开 Working Plan</RouterLink>
    </EmptyState>
  </section>
</template>

<style scoped>
.hierarchy {
  display: flex;
  flex-direction: column;
  gap: 0.9rem;
}

.hierarchy-head {
  display: flex;
  justify-content: space-between;
  align-items: flex-start;
  gap: 1rem;
  flex-wrap: wrap;
}

.hierarchy-head > div:first-child {
  min-width: 0;
}

.hierarchy-toolbar {
  display: flex;
  flex-wrap: wrap;
  gap: 0.45rem;
}

.hierarchy-note {
  margin: 0;
  padding: 0.6rem 0.8rem;
  border-left: 3px solid var(--color-border-strong);
  border-radius: 0 8px 8px 0;
  background: var(--color-surface-soft);
  font-size: 0.8rem;
  line-height: 1.6;
  color: var(--color-muted-foreground);
}

.hierarchy-notice {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 0.75rem;
  flex-wrap: wrap;
  padding: 0.8rem 0.95rem;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-md);
  background: var(--color-surface-soft);
  font-size: 0.85rem;
  line-height: 1.55;
}

.hierarchy-body {
  display: flex;
  flex-direction: column;
  gap: 0.85rem;
  min-width: 0;
}

.phase-list {
  display: flex;
  flex-direction: column;
  gap: 0.75rem;
}

.task-list {
  display: flex;
  flex-direction: column;
}

.hierarchy-group {
  display: flex;
  flex-direction: column;
  gap: 0.55rem;
  padding: 0.85rem 0.95rem;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-md);
  background: var(--color-surface);
  min-width: 0;
}

.group-head {
  display: flex;
  flex-direction: column;
  gap: 0.2rem;
  min-width: 0;
}

.group-title {
  margin: 0;
  font-size: 0.92rem;
  color: var(--color-primary-dark);
}

.group-desc {
  margin: 0;
  font-size: 0.78rem;
  line-height: 1.5;
  color: var(--color-muted-foreground);
}

.hierarchy-group .task-list {
  border-top: 1px solid var(--color-border);
}

.hierarchy-group :deep(.task-row) {
  padding-left: 0;
  padding-right: 0;
}

@media (max-width: 720px) {
  .hierarchy {
    padding: 0.85rem;
  }

  .hierarchy-toolbar {
    width: 100%;
  }

  .hierarchy-toolbar .btn {
    flex: 1 1 auto;
  }

  .hierarchy-notice {
    align-items: flex-start;
    flex-direction: column;
  }

  .hierarchy-group {
    padding: 0.75rem;
  }
}
</style>

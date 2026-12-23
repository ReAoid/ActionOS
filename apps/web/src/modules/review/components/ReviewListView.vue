<script setup lang="ts">
import {
  AlertTriangle,
  ChevronDown,
  ChevronRight,
  Layers3,
  ListChecks,
  Target,
} from 'lucide-vue-next'
import type { GoalDefinition } from '@actionos/schemas'
import type {
  GoalOverview,
  WorkPlanReviewFinding,
  WorkPlanReviewNodeType,
  WorkPlanReviewSeverity,
} from '../../../shared/api/types'
import StatusBadge from '../../../shared/components/StatusBadge.vue'
import {
  formatDateTime,
  formatShortDate,
  goalStatusLabel,
  phaseStatusLabel,
  priorityLabel,
  taskStatusLabel,
} from '../../../shared/utils/format'
import type { ReviewGroup, ReviewSelectedNode, ReviewTaskLink } from '../reviewTypes'

const props = defineProps<{
  goal: GoalDefinition
  reviewGroups: ReviewGroup[]
  overview: GoalOverview
  selectedNode: ReviewSelectedNode | null
  collapsedGroupIds: ReadonlySet<string>
  expandedTaskIds: ReadonlySet<string>
  prerequisitesByTask: ReadonlyMap<string, ReviewTaskLink[]>
  findingsByNode: ReadonlyMap<string, WorkPlanReviewFinding[]>
}>()

const emit = defineEmits<{
  select: [kind: WorkPlanReviewNodeType, id: string]
  toggleGroup: [id: string]
  toggleTask: [id: string]
  openFinding: [kind: WorkPlanReviewNodeType, id: string]
}>()

const nodeEls = new Map<string, HTMLElement>()

function setNodeEl(key: string, el: unknown) {
  if (el instanceof HTMLElement) nodeEls.set(key, el)
  else nodeEls.delete(key)
}

function isSelected(kind: WorkPlanReviewNodeType, id: string): boolean {
  return props.selectedNode?.kind === kind && props.selectedNode.id === id
}

function findingsFor(kind: WorkPlanReviewNodeType, id: string): WorkPlanReviewFinding[] {
  return props.findingsByNode.get(`${kind}:${id}`) ?? []
}

function severityRank(severity: WorkPlanReviewSeverity): number {
  if (severity === 'HIGH') return 3
  if (severity === 'MEDIUM') return 2
  return 1
}

function highestSeverity(list: WorkPlanReviewFinding[]): WorkPlanReviewSeverity {
  let current: WorkPlanReviewSeverity = 'LOW'
  for (const finding of list) {
    if (severityRank(finding.severity) > severityRank(current)) current = finding.severity
  }
  return current
}

function severityClass(list: WorkPlanReviewFinding[]): string {
  return `severity-${highestSeverity(list).toLowerCase()}`
}

function prerequisitesFor(taskId: string): ReviewTaskLink[] {
  return props.prerequisitesByTask.get(taskId) ?? []
}

function prerequisiteText(taskId: string): string {
  return prerequisitesFor(taskId)
    .map((link) => link.title)
    .join('、')
}

function scrollToNode(kind: WorkPlanReviewNodeType, id: string) {
  nodeEls.get(`${kind}:${id}`)?.scrollIntoView({ behavior: 'smooth', block: 'center', inline: 'nearest' })
}

defineExpose({ scrollToNode })
</script>

<template>
  <div
    class="review-list"
    data-testid="review-list-view"
    aria-label="WorkPlan 列表审阅视图"
  >
    <article
      :ref="(el) => setNodeEl(`GOAL:${goal.id}`, el)"
      class="hierarchy-node hierarchy-node--goal review-list-node review-list-goal"
      :class="{ selected: isSelected('GOAL', goal.id) }"
      data-node-kind="GOAL"
      :data-node-id="goal.id"
    >
      <div class="review-list-badges badge-row">
        <span class="hierarchy-kind hierarchy-kind--goal"><Target :size="13" aria-hidden="true" />Goal</span>
        <StatusBadge :status="overview.goal.status" :label="goalStatusLabel(overview.goal.status)" />
        <span class="badge badge-neutral">{{ priorityLabel(overview.goal.priority) }}优先级</span>
        <button
          v-if="findingsFor('GOAL', goal.id).length"
          type="button"
          class="finding-chip"
          :class="severityClass(findingsFor('GOAL', goal.id))"
          @click="emit('openFinding', 'GOAL', goal.id)"
        >
          <AlertTriangle :size="13" aria-hidden="true" />AI 发现 {{ findingsFor('GOAL', goal.id).length }} 项
        </button>
      </div>
      <button
        type="button"
        class="review-list-title review-list-goal-title"
        :aria-pressed="isSelected('GOAL', goal.id)"
        @click="emit('select', 'GOAL', goal.id)"
      >
        {{ goal.title }}
      </button>
      <p v-if="goal.description" class="review-list-desc">{{ goal.description }}</p>
      <p class="review-list-meta">目标预期成果：{{ goal.expectedResult }}</p>
    </article>

    <template v-if="reviewGroups.length">
      <section
        v-for="group in reviewGroups"
        :key="group.id"
        class="review-list-group"
        :data-group-id="group.id"
      >
        <article
          :ref="(el) => group.phase && setNodeEl(`PHASE:${group.phase.id}`, el)"
          class="hierarchy-node hierarchy-node--phase review-list-node review-list-phase"
          :class="{
            selected: Boolean(group.phase) && isSelected('PHASE', group.phase!.id),
            'review-list-unphased': group.pseudo,
          }"
          :data-node-kind="group.phase ? 'PHASE' : undefined"
          :data-node-id="group.phase?.id"
        >
          <div class="review-list-head">
            <div class="review-list-badges badge-row">
              <span
                class="hierarchy-kind"
                :class="group.phase ? 'hierarchy-kind--phase' : 'hierarchy-kind--unphased'"
              >
                <Layers3 v-if="group.phase" :size="13" aria-hidden="true" />
                <ListChecks v-else :size="13" aria-hidden="true" />
                {{ group.phase ? `Phase ${group.phase.sequence}` : '无阶段' }}
              </span>
              <StatusBadge
                v-if="group.runtime"
                :status="group.runtime.status"
                :label="phaseStatusLabel(group.runtime.status)"
              />
              <span v-else-if="group.phase" class="badge badge-neutral">草稿 · 未进入运行时</span>
              <span class="badge badge-neutral">{{ group.tasks.length }} 个任务</span>
              <button
                v-if="group.phase && findingsFor('PHASE', group.phase.id).length"
                type="button"
                class="finding-chip"
                :class="severityClass(findingsFor('PHASE', group.phase.id))"
                @click="emit('openFinding', 'PHASE', group.phase.id)"
              >
                <AlertTriangle :size="13" aria-hidden="true" />AI 发现 {{ findingsFor('PHASE', group.phase.id).length }} 项
              </button>
            </div>
            <button
              type="button"
              class="icon-button review-list-toggle"
              :aria-expanded="!collapsedGroupIds.has(group.id)"
              :aria-label="
                collapsedGroupIds.has(group.id)
                  ? `展开阶段 ${group.phase?.name ?? '无阶段任务'}`
                  : `折叠阶段 ${group.phase?.name ?? '无阶段任务'}`
              "
              @click="emit('toggleGroup', group.id)"
            >
              <ChevronRight v-if="collapsedGroupIds.has(group.id)" :size="17" aria-hidden="true" />
              <ChevronDown v-else :size="17" aria-hidden="true" />
            </button>
          </div>

          <template v-if="group.phase">
            <button
              type="button"
              class="review-list-title review-list-phase-title"
              :aria-pressed="isSelected('PHASE', group.phase.id)"
              @click="emit('select', 'PHASE', group.phase.id)"
            >
              {{ group.phase.name }}
            </button>
            <p v-if="group.phase.description" class="review-list-desc">{{ group.phase.description }}</p>
          </template>
          <template v-else>
            <h3 class="review-list-title review-list-static-title">未归入阶段的任务</h3>
            <p class="review-list-desc">
              这些任务直接属于 Goal，没有归入任何 Phase；它们不是系统推断出的阶段依赖。
            </p>
          </template>

          <template v-if="!collapsedGroupIds.has(group.id)">
            <template v-if="group.phase">
              <p class="review-list-meta">阶段目标：{{ group.phase.expectedResult }}</p>
              <p v-if="group.runtime?.latestAcceptance" class="review-list-meta">
                最近阶段验收：{{ group.runtime.latestAcceptance.result }} ·
                {{ formatDateTime(group.runtime.latestAcceptance.acceptedAt) }}
              </p>
            </template>

            <ul v-if="group.tasks.length" class="review-list-tasks list-reset">
              <li
                v-for="taskNode in group.tasks"
                :key="taskNode.task.id"
                :ref="(el) => setNodeEl(`TASK:${taskNode.task.id}`, el)"
                class="hierarchy-node hierarchy-node--task review-list-node review-list-task"
                :class="{
                  selected: isSelected('TASK', taskNode.task.id),
                  expanded: expandedTaskIds.has(taskNode.task.id),
                }"
                data-node-kind="TASK"
                :data-node-id="taskNode.task.id"
              >
                <div class="review-list-head">
                  <div class="review-list-badges badge-row">
                    <span class="hierarchy-kind hierarchy-kind--task">
                      <ListChecks :size="13" aria-hidden="true" />Task
                    </span>
                    <StatusBadge
                      v-if="taskNode.runtime"
                      :status="taskNode.runtime.status"
                      :label="taskStatusLabel(taskNode.runtime.status)"
                    />
                    <span v-else class="badge badge-neutral">草稿</span>
                    <button
                      v-if="findingsFor('TASK', taskNode.task.id).length"
                      type="button"
                      class="finding-chip compact"
                      :class="severityClass(findingsFor('TASK', taskNode.task.id))"
                      :aria-label="`查看该任务的 ${findingsFor('TASK', taskNode.task.id).length} 项 AI 审查发现`"
                      @click="emit('openFinding', 'TASK', taskNode.task.id)"
                    >
                      <AlertTriangle :size="13" aria-hidden="true" />{{ findingsFor('TASK', taskNode.task.id).length }}
                    </button>
                  </div>
                  <button
                    type="button"
                    class="icon-button review-list-toggle"
                    :aria-expanded="expandedTaskIds.has(taskNode.task.id)"
                    :aria-label="
                      expandedTaskIds.has(taskNode.task.id)
                        ? `折叠任务 ${taskNode.task.title}`
                        : `展开任务 ${taskNode.task.title}`
                    "
                    @click="emit('toggleTask', taskNode.task.id)"
                  >
                    <ChevronRight v-if="!expandedTaskIds.has(taskNode.task.id)" :size="16" aria-hidden="true" />
                    <ChevronDown v-else :size="16" aria-hidden="true" />
                  </button>
                </div>
                <button
                  type="button"
                  class="review-list-title review-list-task-title"
                  :aria-pressed="isSelected('TASK', taskNode.task.id)"
                  @click="emit('select', 'TASK', taskNode.task.id)"
                >
                  {{ taskNode.task.title }}
                </button>
                <div v-if="taskNode.runtime" class="review-list-meta">
                  <span>{{ priorityLabel(taskNode.runtime.priority) }}优先级</span>
                  <span v-if="taskNode.runtime.plannedDate">计划 {{ formatShortDate(taskNode.runtime.plannedDate) }}</span>
                  <span v-if="taskNode.runtime.estimatedDuration">预计 {{ taskNode.runtime.estimatedDuration }} 分钟</span>
                </div>
                <p class="review-list-deps">
                  <span class="review-list-deps-label">前置依赖：</span>
                  <template v-if="prerequisitesFor(taskNode.task.id).length">{{ prerequisiteText(taskNode.task.id) }}</template>
                  <template v-else>无</template>
                </p>
                <template v-if="expandedTaskIds.has(taskNode.task.id)">
                  <p v-if="taskNode.task.description" class="review-list-desc">{{ taskNode.task.description }}</p>
                  <div class="review-list-block">
                    <span class="review-list-label">任务完成标准</span>
                    <ul class="review-list-criteria">
                      <li v-for="(criterion, index) in taskNode.task.completionCriteria" :key="index">{{ criterion }}</li>
                    </ul>
                  </div>
                  <div class="review-list-block">
                    <span class="review-list-label">执行标准</span>
                    <ul class="review-list-criteria">
                      <li><strong>30%</strong> {{ taskNode.task.execution30 }}</li>
                      <li><strong>60%</strong> {{ taskNode.task.execution60 }}</li>
                      <li><strong>100%</strong> {{ taskNode.task.execution100 }}</li>
                    </ul>
                  </div>
                </template>
                <p v-else class="review-list-hint">完成标准 {{ taskNode.task.completionCriteria.length }} 条 · 点击箭头展开任务详情</p>
              </li>
            </ul>
            <p v-else class="review-list-hint">该阶段还没有任务。</p>
          </template>
          <p v-else class="review-list-hint">
            已折叠阶段内容与 {{ group.tasks.length }} 个任务。点击右侧箭头展开。
          </p>
        </article>
      </section>
    </template>
    <p v-else class="review-list-empty">当前 Working Plan 还没有阶段或任务。</p>
  </div>
</template>

<style scoped>
.review-list {
  flex: 1 1 auto;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: var(--space-md);
}

.review-list-node {
  padding: var(--space-md);
}

.review-list-goal {
  display: flex;
  flex-direction: column;
  gap: var(--space-sm);
  border-top-width: 4px;
  padding: var(--space-md) var(--space-lg) var(--space-md);
  background: linear-gradient(180deg, #ffffff 0%, #f8fcfb 100%);
}

.review-list-group {
  min-width: 0;
}

.review-list-phase {
  display: flex;
  flex-direction: column;
  gap: var(--space-sm);
}

.review-list-phase.review-list-unphased {
  border-style: dashed;
  background: var(--color-surface-soft);
}

.review-list-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: var(--space-sm);
  flex-wrap: wrap;
}

.review-list-badges {
  min-width: 0;
}

.review-list-head .review-list-badges {
  flex: 1 1 14rem;
}

.review-list-toggle {
  width: 36px;
  height: 36px;
  min-width: 36px;
  border-radius: var(--radius-sm);
  color: var(--color-primary-strong);
}

.review-list-title {
  display: block;
  width: 100%;
  min-width: 0;
  padding: 0;
  border: 0;
  background: transparent;
  color: var(--color-primary-dark);
  font: inherit;
  font-weight: 700;
  text-align: left;
  overflow-wrap: anywhere;
  cursor: pointer;
}

.review-list-title:hover {
  color: var(--color-primary-strong);
  text-decoration: underline;
}

.review-list-goal-title {
  font-size: 1.2rem;
}

.review-list-phase-title {
  font-size: 1.05rem;
}

.review-list-task-title {
  font-size: 0.96rem;
}

.review-list-static-title {
  margin: 0;
  color: var(--color-muted-foreground);
  font-size: 1.05rem;
  cursor: default;
}

.review-list-desc {
  margin: 0;
  color: var(--color-muted-foreground);
  font-size: 0.84rem;
  line-height: 1.55;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}

.review-list-meta {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-xs) var(--space-md);
  margin: 0;
  color: var(--color-muted-foreground);
  font-size: 0.78rem;
  line-height: 1.55;
  overflow-wrap: anywhere;
}

.review-list-tasks {
  display: flex;
  flex-direction: column;
  gap: var(--space-sm);
  margin-top: var(--space-xs);
}

.review-list-task {
  display: flex;
  flex-direction: column;
  gap: var(--space-xs);
  padding: var(--space-sm) var(--space-md);
}

.review-list-task.expanded {
  background: var(--color-surface-soft);
}

.review-list-deps {
  margin: 0;
  color: var(--color-primary-dark);
  font-size: 0.76rem;
  line-height: 1.55;
  overflow-wrap: anywhere;
}

.review-list-deps-label,
.review-list-label {
  color: var(--color-muted-foreground);
  font-weight: 700;
}

.review-list-block {
  margin-top: var(--space-xs);
}

.review-list-label {
  display: block;
  margin-bottom: 0.2rem;
  font-size: 0.72rem;
  letter-spacing: 0.04em;
}

.review-list-criteria {
  display: flex;
  flex-direction: column;
  gap: 0.22rem;
  margin: 0;
  padding-left: 1.15rem;
  color: var(--color-foreground);
  font-size: 0.82rem;
  line-height: 1.5;
}

.review-list-criteria li {
  overflow-wrap: anywhere;
}

.review-list-criteria strong {
  margin-right: 0.2rem;
  color: var(--color-primary-strong);
}

.review-list-hint,
.review-list-empty {
  margin: 0;
  color: var(--color-muted-foreground);
  font-size: 0.76rem;
}

.review-list-empty {
  padding: var(--space-md);
  border: 1px dashed var(--color-border-strong);
  border-radius: var(--radius-md);
  background: var(--color-surface-soft);
}

@media (max-width: 720px) {
  .review-list-goal {
    padding: var(--space-md);
  }

  .review-list-toggle {
    width: 44px;
    height: 44px;
  }
}
</style>

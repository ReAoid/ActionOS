<script setup lang="ts">
import { RouterLink } from 'vue-router'
import {
  ArrowRight,
  CalendarDays,
  ChevronDown,
  ChevronUp,
  Flag,
  Layers,
  LoaderCircle,
  RotateCcw,
  Target,
} from 'lucide-vue-next'
import type { GoalOverview } from '../../../shared/api/types'
import ErrorBlock from '../../../shared/components/ErrorBlock.vue'
import LoadingBlock from '../../../shared/components/LoadingBlock.vue'
import StatusBadge from '../../../shared/components/StatusBadge.vue'
import {
  formatDate,
  goalStatusLabel,
  phaseStatusLabel,
  priorityLabel,
} from '../../../shared/utils/format'
import { routes } from '../../../shared/utils/routes'
import { GOAL_GROUP_KEYS, GOAL_GROUP_META, type GoalGroupKey } from '../overviewModel'
import type { GoalGroupState, PhaseDetailState } from '../useOverviewData'

const props = defineProps<{
  goalGroups: Record<GoalGroupKey, GoalGroupState>
  phaseStates: Record<string, PhaseDetailState>
  expandedGoalIds: string[]
}>()

const emit = defineEmits<{
  toggle: [goalId: string]
  retryGroup: [status: GoalGroupKey]
  loadMoreGroup: [status: GoalGroupKey]
  retryPhases: [goalId: string]
}>()

function isExpanded(goalId: string): boolean {
  return props.expandedGoalIds.includes(goalId)
}

function sortedPhases(data: GoalOverview) {
  return [...data.phases].sort((a, b) => a.sequence - b.sequence)
}

function groupTotalPages(group: GoalGroupState): number | null {
  if (group.totalPages !== null) return group.totalPages
  if (group.total === null) return null
  return Math.max(1, Math.ceil(group.total / group.pageSize))
}

function hasMore(group: GoalGroupState): boolean {
  if (group.total === null) return false
  const totalPages = groupTotalPages(group)
  return totalPages !== null && group.page < totalPages
}

function remainingCount(group: GoalGroupState): number {
  if (group.total === null) return 0
  return Math.max(0, group.total - group.items.length)
}

function groupRangeLabel(group: GoalGroupState): string {
  if (group.error) return '数据不可用'
  if (group.loading && group.items.length === 0) return '正在加载'
  if (group.loading && group.items.length > 0) return '正在刷新…'
  const loaded = group.items.length
  if (group.total === null) return `已加载 ${loaded} 个（第 ${group.page} 页）`
  const totalPages = groupTotalPages(group)
  if (totalPages !== null && totalPages > 1) {
    const loadedRange = group.page === 1 ? '1' : `1–${group.page}`
    return `已加载第 ${loadedRange} 页，共 ${totalPages} 页 · ${loaded} / ${group.total} 个`
  }
  return `已加载 ${loaded} / 共 ${group.total} 个`
}
</script>

<template>
  <section class="goals-section" aria-labelledby="overview-goals-title" data-testid="overview-goals-section">
    <div class="section-heading">
      <div>
        <h2 id="overview-goals-title" class="section-title">目标概览</h2>
        <p class="section-kicker">展示进行中、待验收与已暂停目标；阶段详情在展开时按需加载。</p>
      </div>
      <RouterLink :to="routes.goals()" class="text-link">
        查看全部目标<ArrowRight :size="15" aria-hidden="true" />
      </RouterLink>
    </div>

    <div class="goal-groups">
      <section
        v-for="status in GOAL_GROUP_KEYS"
        :key="status"
        class="goal-group"
        :data-goal-group="status"
        :aria-labelledby="`goal-group-${status}`"
      >
        <div class="group-head">
          <h3 :id="`goal-group-${status}`" class="group-title">
            {{ GOAL_GROUP_META[status].title }}
            <span class="group-count">{{ groupRangeLabel(goalGroups[status]) }}</span>
          </h3>
          <button
            v-if="goalGroups[status].error"
            type="button"
            class="btn btn-ghost btn-sm"
            @click="emit('retryGroup', status)"
          >
            <RotateCcw :size="14" aria-hidden="true" />重试该组
          </button>
        </div>

        <ErrorBlock
          v-if="goalGroups[status].error"
          :message="goalGroups[status].error"
          :title="`${GOAL_GROUP_META[status].title}加载失败`"
          @retry="emit('retryGroup', status)"
        />
        <div v-else-if="goalGroups[status].loading && goalGroups[status].items.length === 0" class="card card-pad">
          <LoadingBlock :rows="2" :label="`正在读取${GOAL_GROUP_META[status].title}`" />
        </div>
        <p v-else-if="goalGroups[status].items.length === 0" class="group-empty">
          {{ GOAL_GROUP_META[status].emptyText }}
        </p>
        <div v-else :id="`goal-grid-${status}`" class="goal-grid">
          <article
            v-for="goal in goalGroups[status].items"
            :key="goal.id"
            class="overview-goal-card card"
            :data-goal-card="goal.id"
          >
            <div class="goal-card-head">
              <div class="badge-row">
                <StatusBadge :status="goal.status" :label="goalStatusLabel(goal.status)" />
                <span class="badge badge-neutral priority-badge">
                  <Flag :size="12" aria-hidden="true" />{{ priorityLabel(goal.priority) }}优先级
                </span>
              </div>
              <span v-if="goal.hasPhases" class="phase-count">
                阶段验收 {{ goal.acceptedPhaseCount }} / {{ goal.phaseCount }}
              </span>
            </div>

            <div class="goal-title-row">
              <span class="goal-icon" aria-hidden="true"><Target :size="18" /></span>
              <h4 class="goal-title">
                <RouterLink :to="routes.goalDetail(goal.id)">{{ goal.title }}</RouterLink>
              </h4>
            </div>

            <div class="goal-facts">
              <p class="goal-fact">
                <Layers :size="14" aria-hidden="true" />
                <template v-if="goal.currentPhase">
                  当前阶段：<strong>{{ goal.currentPhase.name }}</strong>
                  <span class="fact-status">· {{ phaseStatusLabel(goal.currentPhase.status) }}</span>
                </template>
                <template v-else-if="goal.hasPhases">当前没有可展示的阶段</template>
                <template v-else>无阶段目标</template>
              </p>
              <p v-if="goal.dueDate" class="goal-fact">
                <CalendarDays :size="14" aria-hidden="true" />截止日期：{{ formatDate(goal.dueDate) }}
              </p>
            </div>

            <div class="goal-card-actions">
              <RouterLink :to="routes.goalDetail(goal.id)" class="btn btn-secondary btn-sm">
                打开目标<ArrowRight :size="14" aria-hidden="true" />
              </RouterLink>
              <button
                v-if="goal.hasPhases"
                type="button"
                class="btn btn-ghost btn-sm"
                :aria-expanded="isExpanded(goal.id)"
                :aria-controls="`phase-panel-${goal.id}`"
                @click="emit('toggle', goal.id)"
              >
                <component :is="isExpanded(goal.id) ? ChevronUp : ChevronDown" :size="15" aria-hidden="true" />
                {{ isExpanded(goal.id) ? '收起阶段详情' : '展开阶段详情' }}
              </button>
            </div>

            <div
              v-if="goal.hasPhases && isExpanded(goal.id)"
              :id="`phase-panel-${goal.id}`"
              class="phase-panel"
              :data-phase-panel="goal.id"
            >
              <div v-if="phaseStates[goal.id]?.loading" class="phase-loading">
                <LoadingBlock :rows="2" :label="`正在读取 ${goal.title} 的阶段详情`" />
              </div>
              <div v-else-if="phaseStates[goal.id]?.error" class="phase-error" role="alert">
                <p>{{ phaseStates[goal.id]?.error }}</p>
                <button
                  type="button"
                  class="btn btn-secondary btn-sm"
                  :aria-label="`重试加载 ${goal.title} 的阶段详情`"
                  @click="emit('retryPhases', goal.id)"
                >
                  <RotateCcw :size="14" aria-hidden="true" />重试该目标
                </button>
              </div>
              <template v-else-if="phaseStates[goal.id]?.data">
                <ol v-if="sortedPhases(phaseStates[goal.id]!.data!).length" class="phase-list">
                  <li
                    v-for="phase in sortedPhases(phaseStates[goal.id]!.data!)"
                    :key="phase.id"
                    class="phase-row"
                    :class="{ current: goal.currentPhase?.id === phase.id }"
                  >
                    <span class="phase-seq" aria-hidden="true">{{ phase.sequence }}</span>
                    <div class="grow">
                      <RouterLink :to="routes.phaseDetail(goal.id, phase.id)" class="phase-link">
                        {{ phase.name }}
                      </RouterLink>
                      <span v-if="goal.currentPhase?.id === phase.id" class="current-tag">当前阶段</span>
                    </div>
                    <StatusBadge :status="phase.status" :label="phaseStatusLabel(phase.status)" />
                  </li>
                </ol>
                <p v-else class="phase-empty">该目标当前没有阶段。</p>
                <p class="phase-note">按正式阶段顺序展示，不表示显式依赖关系。</p>
              </template>
              <p v-else class="phase-empty">阶段详情尚未加载。</p>
            </div>
          </article>
        </div>

        <div
          v-if="
            !goalGroups[status].error &&
            (goalGroups[status].loadMoreError ||
              (hasMore(goalGroups[status]) && !goalGroups[status].loading))
          "
          class="group-more"
          :data-testid="`goal-group-more-${status}`"
        >
          <div v-if="goalGroups[status].loadMoreError" class="group-more-error" role="alert">
            <p>
              后续页加载失败：{{ goalGroups[status].loadMoreError }}。已加载的
              {{ goalGroups[status].items.length }} / 共 {{ goalGroups[status].total ?? '—' }} 个仍保留。
            </p>
            <button
              type="button"
              class="btn btn-secondary"
              :data-testid="`goal-group-load-more-retry-${status}`"
              :aria-label="`重试加载${GOAL_GROUP_META[status].title}的更多目标`"
              @click="emit('loadMoreGroup', status)"
            >
              <RotateCcw :size="14" aria-hidden="true" />重试加载更多
            </button>
          </div>
          <button
            v-else
            type="button"
            class="btn btn-secondary group-more-button"
            :data-testid="`goal-group-load-more-${status}`"
            :disabled="goalGroups[status].loadingMore"
            :aria-busy="goalGroups[status].loadingMore"
            :aria-controls="`goal-grid-${status}`"
            @click="emit('loadMoreGroup', status)"
          >
            <LoaderCircle
              :size="15"
              :class="{ spin: goalGroups[status].loadingMore }"
              aria-hidden="true"
            />
            {{
              goalGroups[status].loadingMore
                ? '正在加载更多…'
                : `显示更多（剩余 ${remainingCount(goalGroups[status])} 个）`
            }}
          </button>
        </div>
      </section>
    </div>
  </section>
</template>

<style scoped>
.goals-section {
  min-width: 0;
}

.section-heading {
  margin-bottom: 0.85rem;
}

.text-link {
  display: inline-flex;
  align-items: center;
  gap: 0.2rem;
  flex: 0 0 auto;
  font-size: 0.82rem;
  font-weight: 700;
}

.goal-groups {
  display: flex;
  flex-direction: column;
  gap: 1.1rem;
}

.goal-group {
  min-width: 0;
}

.group-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 0.5rem;
  margin-bottom: 0.55rem;
}

.group-title {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 0.45rem;
  margin: 0;
  font-size: 0.95rem;
  font-weight: 700;
  color: var(--color-primary-dark);
}

.group-count {
  padding: 0.15rem 0.5rem;
  border-radius: 999px;
  background: var(--color-muted);
  color: var(--color-muted-foreground);
  font-size: 0.72rem;
  font-weight: 600;
}

.group-empty {
  margin: 0;
  padding: 0.85rem;
  border: 1px dashed var(--color-border-strong);
  border-radius: var(--radius-md);
  background: var(--color-surface-soft);
  color: var(--color-muted-foreground);
  font-size: 0.82rem;
}

.goal-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(min(100%, 320px), 1fr));
  gap: 0.85rem;
}

.group-more {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 0.5rem;
  margin-top: 0.75rem;
}

.group-more-button {
  min-height: 44px;
}

.group-more-error {
  display: flex;
  align-items: flex-start;
  flex-wrap: wrap;
  gap: 0.5rem;
  width: 100%;
  padding: 0.65rem;
  border: 1px solid #efb2b2;
  border-radius: var(--radius-md);
  background: var(--color-destructive-soft);
  color: #7f1d1d;
  font-size: 0.8rem;
}

.group-more-error p {
  flex: 1 1 16rem;
  margin: 0;
  overflow-wrap: anywhere;
}

.overview-goal-card {
  display: flex;
  flex-direction: column;
  gap: 0.65rem;
  min-width: 0;
  padding: 0.95rem;
}

.goal-card-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 0.4rem;
}

.badge-row {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 0.3rem;
  min-width: 0;
}

.priority-badge {
  gap: 0.2rem;
}

.phase-count {
  color: var(--color-muted-foreground);
  font-size: 0.72rem;
}

.goal-title-row {
  display: flex;
  align-items: flex-start;
  gap: 0.55rem;
  min-width: 0;
}

.goal-icon {
  display: grid;
  place-items: center;
  width: 34px;
  height: 34px;
  flex: 0 0 auto;
  border-radius: 10px;
  color: var(--color-primary-strong);
  background: var(--color-primary-soft);
}

.goal-title {
  margin: 0.1rem 0 0;
  min-width: 0;
  font-size: 1rem;
  line-height: 1.4;
  font-weight: 750;
  overflow-wrap: anywhere;
}

.goal-title a {
  color: var(--color-primary-dark);
}

.goal-title a:hover {
  color: var(--color-primary-strong);
}

.goal-facts {
  display: flex;
  flex-direction: column;
  gap: 0.3rem;
}

.goal-fact {
  display: flex;
  align-items: flex-start;
  flex-wrap: wrap;
  gap: 0.3rem;
  margin: 0;
  font-size: 0.78rem;
  line-height: 1.5;
  color: var(--color-muted-foreground);
  overflow-wrap: anywhere;
}

.goal-fact svg {
  flex: 0 0 auto;
  margin-top: 0.15rem;
  color: var(--color-primary-strong);
}

.goal-fact strong {
  color: var(--color-primary-dark);
}

.fact-status {
  color: var(--color-muted-foreground);
}

.goal-card-actions {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 0.35rem;
  margin-top: auto;
}

.phase-panel {
  padding-top: 0.65rem;
  border-top: 1px solid var(--color-border);
}

.phase-loading {
  margin: -0.6rem;
}

.phase-error {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 0.45rem;
  padding: 0.65rem;
  border: 1px solid #efb2b2;
  border-radius: var(--radius-md);
  background: var(--color-destructive-soft);
  color: #7f1d1d;
  font-size: 0.8rem;
}

.phase-error p {
  margin: 0;
  overflow-wrap: anywhere;
}

.phase-list {
  display: flex;
  flex-direction: column;
  gap: 0.3rem;
  margin: 0;
  padding: 0;
  list-style: none;
}

.phase-row {
  display: flex;
  align-items: center;
  gap: 0.5rem;
  padding: 0.4rem 0.5rem;
  border: 1px solid var(--color-border);
  border-radius: 9px;
  background: var(--color-surface-soft);
}

.phase-row.current {
  border-color: var(--color-primary);
  background: var(--color-primary-soft);
}

.phase-seq {
  display: grid;
  place-items: center;
  width: 22px;
  height: 22px;
  flex: 0 0 auto;
  border-radius: 7px;
  background: var(--color-surface);
  color: var(--color-primary-strong);
  font-size: 0.72rem;
  font-weight: 700;
}

.phase-link {
  font-size: 0.8rem;
  font-weight: 700;
  color: var(--color-primary-dark);
  overflow-wrap: anywhere;
}

.current-tag {
  margin-left: 0.35rem;
  padding: 0.05rem 0.35rem;
  border-radius: 999px;
  background: var(--color-primary);
  color: #fff;
  font-size: 0.65rem;
  font-weight: 700;
}

.phase-empty,
.phase-note {
  margin: 0.45rem 0 0;
  font-size: 0.72rem;
  color: var(--color-muted-foreground);
}

@media (max-width: 560px) {
  .goal-grid {
    grid-template-columns: minmax(0, 1fr);
  }
}
</style>

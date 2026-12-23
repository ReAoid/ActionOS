<script setup lang="ts">
import { computed } from 'vue'
import { RouterLink } from 'vue-router'
import {
  ArrowRight,
  CalendarClock,
  CheckCircle2,
  CircleAlert,
  Flag,
  Layers,
  ListChecks,
  RotateCcw,
  Sparkles,
  Target,
  X,
} from 'lucide-vue-next'
import LoadingBlock from '../../../shared/components/LoadingBlock.vue'
import StatusBadge from '../../../shared/components/StatusBadge.vue'
import { routes } from '../../../shared/utils/routes'
import {
  formatShortDate,
  priorityLabel,
  taskStatusLabel,
} from '../../../shared/utils/format'
import type { NextActionRecommendation } from '../overviewModel'
import type { RecommendationAvailability } from '../useOverviewData'

const props = defineProps<{
  recommendation: NextActionRecommendation | null
  availability: RecommendationAvailability
  allIgnored: boolean
  ignoredCount: number
}>()

const emit = defineEmits<{
  ignore: [taskId: string]
  retry: []
  restoreIgnored: []
}>()

const loading = computed(() => props.availability.status === 'loading')
const unavailable = computed(() => props.availability.status === 'unavailable')
const visibleReasons = computed(() => props.recommendation?.reasons.slice(0, 4) ?? [])
const plannedLabel = computed(() => {
  const item = props.recommendation
  if (!item || !item.taskPlannedDate) return ''
  return `${formatShortDate(item.taskPlannedDate)}${item.taskPlannedTime ? ` ${item.taskPlannedTime}` : ''}`
})
</script>

<template>
  <section
    class="next-action card"
    aria-labelledby="next-action-title"
    data-testid="next-action-section"
  >
    <div class="next-head">
      <div>
        <p class="eyebrow next-eyebrow"><Sparkles :size="14" aria-hidden="true" />Next Action</p>
        <h2 id="next-action-title" class="next-heading">下一步行动</h2>
      </div>
      <span class="next-note">系统推荐，由你决定</span>
    </div>

    <div v-if="loading" class="next-loading">
      <LoadingBlock :rows="3" label="正在整理可执行的下一步行动" />
    </div>

    <div v-else-if="unavailable" class="next-state" role="status">
      <div class="next-state-icon warning" aria-hidden="true"><CircleAlert :size="24" /></div>
      <h3>推荐暂不可用</h3>
      <p>{{ availability.message }} 缺少可靠数据时不会用随机任务替代推荐。</p>
      <button type="button" class="btn btn-secondary" @click="emit('retry')">
        <RotateCcw :size="16" aria-hidden="true" />重新读取
      </button>
    </div>

    <div v-else-if="recommendation" class="next-body">
      <div class="next-main">
        <p class="next-goal-line">
          <RouterLink :to="routes.goalDetail(recommendation.goalId)" class="next-goal">
            <Target :size="14" aria-hidden="true" />{{ recommendation.goalTitle }}
          </RouterLink>
          <span class="next-separator" aria-hidden="true">·</span>
          <span class="next-phase">
            <Layers :size="14" aria-hidden="true" />{{ recommendation.phaseName ?? '无阶段任务' }}
          </span>
        </p>

        <h3 class="next-task-title">
          <RouterLink :to="routes.taskDetail(recommendation.taskId)" data-testid="recommendation-task-title">
            {{ recommendation.taskTitle }}
          </RouterLink>
        </h3>

        <div class="next-meta">
          <StatusBadge :status="recommendation.taskStatus" :label="taskStatusLabel(recommendation.taskStatus)" />
          <span class="badge badge-neutral">
            <Flag :size="12" aria-hidden="true" />{{ priorityLabel(recommendation.taskPriority) }}任务优先级
          </span>
          <span v-if="plannedLabel" class="next-meta-item">
            <CalendarClock :size="14" aria-hidden="true" />计划 {{ plannedLabel }}
          </span>
        </div>

        <div class="next-reasons">
          <p class="reasons-title">推荐理由</p>
          <ul class="reason-list">
            <li v-for="reason in visibleReasons" :key="reason">
              <CheckCircle2 :size="15" aria-hidden="true" />{{ reason }}
            </li>
          </ul>
        </div>
      </div>

      <div class="next-actions">
        <RouterLink
          :to="routes.taskDetail(recommendation.taskId)"
          class="btn btn-accent btn-lg next-accept"
          data-testid="accept-recommendation"
        >
          接受推荐并进入任务<ArrowRight :size="18" aria-hidden="true" />
        </RouterLink>
        <button
          type="button"
          class="btn btn-secondary next-ignore"
          data-testid="ignore-recommendation"
          @click="emit('ignore', recommendation.taskId)"
        >
          <X :size="16" aria-hidden="true" />忽略推荐
        </button>
        <button
          v-if="ignoredCount > 0"
          type="button"
          class="btn btn-ghost next-restore"
          data-testid="restore-ignored"
          @click="emit('restoreIgnored')"
        >
          <RotateCcw :size="16" aria-hidden="true" />恢复已忽略（{{ ignoredCount }}）
        </button>
        <RouterLink :to="routes.tasks()" class="btn btn-ghost next-manual" data-testid="choose-other-task">
          <ListChecks :size="16" aria-hidden="true" />手动选择其他任务
        </RouterLink>
        <p class="next-boundary">接受推荐只会进入任务详情，不会自动修改正式计划、任务状态或目标优先级。</p>
      </div>
    </div>

    <div v-else class="next-state" data-testid="recommendation-empty">
      <div class="next-state-icon" aria-hidden="true"><ListChecks :size="24" /></div>
      <template v-if="allIgnored">
        <h3>已忽略当前推荐</h3>
        <p>你已暂时忽略 {{ ignoredCount }} 个推荐任务。可以手动选择其他任务，或恢复已忽略的推荐。</p>
        <div class="cluster next-empty-actions">
          <button
            type="button"
            class="btn btn-secondary"
            data-testid="restore-ignored"
            @click="emit('restoreIgnored')"
          >
            <RotateCcw :size="16" aria-hidden="true" />恢复已忽略
          </button>
          <RouterLink :to="routes.tasks()" class="btn btn-primary">
            <ListChecks :size="16" aria-hidden="true" />去任务列表选择
          </RouterLink>
        </div>
      </template>
      <template v-else>
        <h3>暂时没有可靠的可执行任务</h3>
        <p>
          当前已加载数据中没有找到同时满足「目标进行中、阶段进行中（如有阶段）、任务待执行或进行中」的安排。
          请检查当前任务或计划，也可以手动选择其他任务。
        </p>
        <div class="cluster next-empty-actions">
          <RouterLink :to="routes.tasks()" class="btn btn-primary" data-testid="empty-choose-task">
            <ListChecks :size="16" aria-hidden="true" />手动选择任务
          </RouterLink>
          <RouterLink :to="routes.goals()" class="btn btn-secondary">
            <Target :size="16" aria-hidden="true" />检查目标与计划
          </RouterLink>
        </div>
      </template>
    </div>
  </section>
</template>

<style scoped>
.next-action {
  padding: 1.3rem 1.4rem;
  border-top: 3px solid var(--color-accent);
  background: var(--color-primary-dark);
  border-color: transparent;
  color: #eaf8f4;
  overflow: hidden;
}

.next-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 0.75rem;
  flex-wrap: wrap;
  margin-bottom: 1rem;
}

.next-eyebrow {
  display: inline-flex;
  align-items: center;
  gap: 0.35rem;
  margin: 0 0 0.25rem;
  color: #8ed8cb;
}

.next-heading {
  margin: 0;
  font-size: 1.25rem;
  color: #fff;
}

.next-note {
  display: inline-flex;
  align-items: center;
  min-height: 30px;
  padding: 0.25rem 0.65rem;
  border: 1px solid rgba(255, 255, 255, 0.22);
  border-radius: 999px;
  color: #bdece2;
  font-size: 0.74rem;
  font-weight: 700;
}

.next-loading {
  color: #fff;
  opacity: 0.7;
}

.next-body {
  display: grid;
  grid-template-columns: minmax(0, 1.45fr) minmax(15rem, 0.75fr);
  gap: 1.25rem;
  align-items: start;
}

.next-main {
  min-width: 0;
}

.next-goal-line {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 0.4rem;
  margin: 0 0 0.45rem;
  font-size: 0.8rem;
  color: #bcded6;
}

.next-goal,
.next-phase {
  display: inline-flex;
  align-items: center;
  gap: 0.3rem;
  color: inherit;
  min-width: 0;
  overflow-wrap: anywhere;
}

.next-goal:hover {
  color: #fff;
}

.next-separator {
  color: #7eb9ad;
}

.next-task-title {
  margin: 0;
  font-size: clamp(1.35rem, 2.3vw, 1.85rem);
  line-height: 1.25;
  letter-spacing: -0.035em;
  color: #fff;
  overflow-wrap: anywhere;
}

.next-task-title a {
  color: inherit;
}

.next-task-title a:hover {
  color: #ffd7b8;
  text-decoration: none;
}

.next-meta {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 0.45rem;
  margin-top: 0.8rem;
}

.next-meta .badge {
  background: rgba(255, 255, 255, 0.1);
  border-color: rgba(255, 255, 255, 0.18);
  color: #eaf8f4;
}

.next-meta-item {
  display: inline-flex;
  align-items: center;
  gap: 0.3rem;
  font-size: 0.78rem;
  color: #bcded6;
}

.next-reasons {
  margin-top: 1rem;
  padding: 0.8rem 0.9rem;
  border: 1px solid rgba(255, 255, 255, 0.12);
  border-radius: var(--radius-md);
  background: rgba(255, 255, 255, 0.05);
}

.reasons-title {
  margin: 0 0 0.4rem;
  font-size: 0.74rem;
  font-weight: 700;
  letter-spacing: 0.08em;
  text-transform: uppercase;
  color: #8ed8cb;
}

.reason-list {
  display: flex;
  flex-direction: column;
  gap: 0.3rem;
  margin: 0;
  padding: 0;
  list-style: none;
}

.reason-list li {
  display: flex;
  align-items: flex-start;
  gap: 0.4rem;
  font-size: 0.84rem;
  line-height: 1.5;
  color: #eaf8f4;
  overflow-wrap: anywhere;
}

.reason-list svg {
  flex: 0 0 auto;
  margin-top: 0.15rem;
  color: #8ed8cb;
}

.next-actions {
  display: flex;
  flex-direction: column;
  gap: 0.55rem;
  min-width: 0;
}

.next-accept,
.next-ignore,
.next-restore,
.next-manual {
  width: 100%;
  white-space: normal;
  text-align: center;
}

.next-manual,
.next-restore {
  color: #d7f0ea;
}

.next-manual:hover,
.next-restore:hover {
  background: rgba(255, 255, 255, 0.1);
}

.next-boundary {
  margin: 0.15rem 0 0;
  font-size: 0.72rem;
  line-height: 1.5;
  color: #a9d4ca;
}

.next-state {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 0.55rem;
  padding: 1.2rem 0.75rem;
  text-align: center;
}

.next-state-icon {
  display: grid;
  place-items: center;
  width: 50px;
  height: 50px;
  border-radius: 15px;
  color: #bdece2;
  background: rgba(255, 255, 255, 0.1);
}

.next-state-icon.warning {
  color: #ffd7b8;
  background: rgba(234, 88, 12, 0.18);
}

.next-state h3 {
  margin: 0;
  font-size: 1.1rem;
  color: #fff;
}

.next-state p {
  margin: 0;
  max-width: 58ch;
  font-size: 0.86rem;
  line-height: 1.6;
  color: #bcded6;
}

.next-empty-actions {
  justify-content: center;
  margin-top: 0.3rem;
}

@media (max-width: 900px) {
  .next-body {
    grid-template-columns: minmax(0, 1fr);
  }

  .next-actions {
    max-width: 26rem;
  }
}

@media (max-width: 560px) {
  .next-action {
    padding: 1.1rem;
  }

  .next-actions {
    max-width: none;
  }
}
</style>

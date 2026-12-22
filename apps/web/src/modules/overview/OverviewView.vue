<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import { RefreshCw } from 'lucide-vue-next'
import PageHeader from '../../shared/components/PageHeader.vue'
import { routes } from '../../shared/utils/routes'
import OverviewAttentionList from './components/OverviewAttentionList.vue'
import OverviewGoalList from './components/OverviewGoalList.vue'
import OverviewNextAction from './components/OverviewNextAction.vue'
import OverviewSummaryCards from './components/OverviewSummaryCards.vue'
import OverviewTodayDigest from './components/OverviewTodayDigest.vue'
import { GOAL_GROUP_KEYS, type GoalGroupKey, type SummaryCard } from './overviewModel'
import { useOverviewData } from './useOverviewData'

const data = useOverviewData()
const {
  today,
  goalGroups,
  goalsLoading,
  goalsFailed,
  goalsError,
  pendingRecords,
  pendingRecordsTotal,
  pendingRecordsLoading,
  pendingRecordsError,
  schedule,
  scheduleLoading,
  scheduleError,
  todayBlockedRecords,
  pendingAcceptancePhases,
  summary,
  recommendation,
  recommendationAvailability,
  allCandidatesIgnored,
  ignoredCount,
  hasPartialError,
  phaseStates,
  loadInitial,
  refreshAll,
  reloadForDateChange,
  loadGoalGroup,
  loadPendingRecords,
  loadSchedule,
  retryFailedGoalGroups,
  retryGoalGroups,
  loadGoalPhases,
  retryGoalPhases,
  ignoreRecommendation,
  resetIgnoredRecommendations,
} = data

const refreshing = ref(false)
const expandedGoalIds = ref<string[]>([])

const phaseScopeHint = computed(() => {
  const current = summary.value
  if (!current.phaseScopeReady) return '仅统计当前已加载目标范围内；数据未完整时不显示数字。'
  if (current.goalScopePartial) {
    return `仅统计当前已加载目标范围内的进行中阶段（已加载 ${current.loadedGoalCount} / 共 ${current.goalTotalCount ?? '—'} 个关注目标）`
  }
  return `仅统计当前已加载目标范围内的进行中阶段（已加载 ${current.loadedGoalCount} 个关注目标）`
})

const pendingPhaseHint = computed(() => {
  const current = summary.value
  if (!current.phaseScopeReady) return '仅统计当前已加载目标范围内；数据未完整时不显示数字。'
  if (current.goalScopePartial) {
    return `仅统计当前已加载目标范围（已加载 ${current.loadedGoalCount} / 共 ${current.goalTotalCount ?? '—'} 个关注目标）`
  }
  return `仅统计当前已加载目标范围（已加载 ${current.loadedGoalCount} 个关注目标）`
})

const summaryCards = computed<SummaryCard[]>(() => [
  {
    key: 'active-goals',
    label: '活跃目标',
    value: summary.value.activeGoalCount,
    hint: '来自服务端目标总数（状态：进行中）',
    to: routes.goals(),
    loading: goalGroups.ACTIVE.loading,
    unavailable:
      !goalGroups.ACTIVE.loading &&
      (Boolean(goalGroups.ACTIVE.error) || goalGroups.ACTIVE.total === null),
    icon: 'target',
  },
  {
    key: 'in-progress-phases',
    label: '进行中阶段',
    value: summary.value.inProgressPhaseCount,
    hint: phaseScopeHint.value,
    to: routes.goals(),
    loading: goalsLoading.value,
    unavailable:
      !goalsLoading.value &&
      (goalsFailed.value || summary.value.inProgressPhaseCount === null),
    icon: 'layers',
  },
  {
    key: 'pending-records',
    label: '待确认执行记录',
    value: summary.value.pendingRecordCount,
    hint: '仅统计记录日期为今天的待确认记录',
    to: routes.records(),
    loading: pendingRecordsLoading.value,
    unavailable:
      !pendingRecordsLoading.value &&
      (Boolean(pendingRecordsError.value) || pendingRecordsTotal.value === null),
    icon: 'records',
  },
  {
    key: 'pending-acceptance-phases',
    label: '待验收阶段',
    value: summary.value.pendingAcceptancePhaseCount,
    hint: pendingPhaseHint.value,
    to: routes.goals(),
    loading: goalsLoading.value,
    unavailable:
      !goalsLoading.value &&
      (goalsFailed.value || summary.value.pendingAcceptancePhaseCount === null),
    icon: 'phases',
  },
])

async function retrySummary(key: string) {
  if (key === 'active-goals') {
    await loadGoalGroup('ACTIVE')
    return
  }
  if (key === 'pending-records') {
    await loadPendingRecords()
    return
  }
  if (goalsFailed.value) {
    await retryFailedGoalGroups()
  } else {
    await retryGoalGroups([...GOAL_GROUP_KEYS])
  }
}

function toggleGoal(goalId: string) {
  if (expandedGoalIds.value.includes(goalId)) {
    expandedGoalIds.value = expandedGoalIds.value.filter((id) => id !== goalId)
    return
  }
  expandedGoalIds.value = [...expandedGoalIds.value, goalId]
  void loadGoalPhases(goalId)
}

function retryPhases(goalId: string) {
  void retryGoalPhases(goalId)
}

async function retryRecommendation() {
  const pending: Promise<unknown>[] = []
  if (goalsFailed.value) pending.push(retryFailedGoalGroups())
  if (scheduleError.value || !schedule.value) pending.push(loadSchedule())
  await Promise.all(pending)
}

async function refresh() {
  if (refreshing.value) return
  refreshing.value = true
  try {
    await refreshAll()
    for (const goalId of expandedGoalIds.value) void loadGoalPhases(goalId)
  } finally {
    refreshing.value = false
  }
}

async function retryGoalGroup(status: GoalGroupKey) {
  await loadGoalGroup(status)
}

watch(
  () => today.value,
  (next, previous) => {
    if (next !== previous) void reloadForDateChange()
  },
)

onMounted(() => {
  void loadInitial()
})
</script>

<template>
  <div class="page overview-page">
    <PageHeader
      eyebrow="Overview / 总览"
      title="总览"
      description="了解当前进展，明确下一步行动。"
    >
      <template #actions>
        <button type="button" class="btn btn-secondary" :disabled="refreshing" :aria-busy="refreshing" @click="refresh">
          <RefreshCw :size="16" :class="{ spin: refreshing }" aria-hidden="true" />
          {{ refreshing ? '正在刷新…' : '刷新总览' }}
        </button>
      </template>
    </PageHeader>

    <div v-if="hasPartialError" class="alert alert-warning overview-warning" role="status">
      <strong>部分数据不可用。</strong>
      已成功加载的区域仍可正常查看；请在对应区域重试失败的数据，缺失数据不会显示为 0。
    </div>

    <OverviewSummaryCards :cards="summaryCards" @retry="retrySummary" />

    <OverviewNextAction
      :recommendation="recommendation"
      :availability="recommendationAvailability"
      :all-ignored="allCandidatesIgnored"
      :ignored-count="ignoredCount"
      @ignore="ignoreRecommendation"
      @retry="retryRecommendation"
      @restore-ignored="resetIgnoredRecommendations"
    />

    <div class="overview-panels">
      <OverviewTodayDigest
        :schedule="schedule"
        :loading="scheduleLoading"
        :error="scheduleError"
        :blocked-records="todayBlockedRecords"
        @retry="loadSchedule"
      />
      <OverviewAttentionList
        :pending-records="pendingRecords"
        :pending-records-total="pendingRecordsTotal"
        :pending-records-loading="pendingRecordsLoading"
        :pending-records-error="pendingRecordsError"
        :pending-acceptance-phases="pendingAcceptancePhases"
        :goals-loading="goalsLoading"
        :goals-error="goalsError"
        @retry-records="loadPendingRecords"
        @retry-goals="retryFailedGoalGroups"
      />
    </div>

    <OverviewGoalList
      :goal-groups="goalGroups"
      :phase-states="phaseStates"
      :expanded-goal-ids="expandedGoalIds"
      @toggle="toggleGoal"
      @retry-group="retryGoalGroup"
      @retry-phases="retryPhases"
    />
  </div>
</template>

<style scoped>
.overview-page {
  min-width: 0;
}

.overview-warning {
  margin: 0;
}

.overview-panels {
  display: grid;
  grid-template-columns: minmax(0, 1.1fr) minmax(0, 0.9fr);
  gap: 1rem;
  align-items: start;
}

.spin {
  animation: spin 0.9s linear infinite;
}

@keyframes spin {
  to {
    transform: rotate(360deg);
  }
}

@media (max-width: 1050px) {
  .overview-panels {
    grid-template-columns: minmax(0, 1fr);
  }
}

@media (max-width: 560px) {
  .overview-page {
    gap: 1.1rem;
  }
}
</style>

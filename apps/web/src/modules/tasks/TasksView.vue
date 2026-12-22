<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue'
import { RouterLink, useRoute, useRouter } from 'vue-router'
import { Target } from 'lucide-vue-next'
import { api, errorMessage } from '../../shared/api/client'
import type { GoalListItem, TaskListItem } from '../../shared/api/types'
import EmptyState from '../../shared/components/EmptyState.vue'
import ErrorBlock from '../../shared/components/ErrorBlock.vue'
import LoadingBlock from '../../shared/components/LoadingBlock.vue'
import PageHeader from '../../shared/components/PageHeader.vue'
import { useAppStore } from '../../stores/app'
import { routes } from '../../shared/utils/routes'
import TaskFilterBar from './components/TaskFilterBar.vue'
import TaskGroupList from './components/TaskGroupList.vue'
import TaskListItemRow from './components/TaskListItem.vue'
import {
  TASK_KEYWORD_DEBOUNCE_MS,
  TASK_PAGE_SIZE,
  TASK_VIEW_LABELS,
  TASK_VIEW_MODES,
  areTaskFiltersEqual,
  areTaskQueryStatesEqual,
  buildTaskQuery,
  createDefaultTaskFilters,
  groupTasksByGoal,
  groupTasksByPhase,
  hasActiveTaskFilters,
  getTaskFallbackPage,
  normalizeTaskFilters,
  parseTaskQuery,
  serializeTaskQuery,
  type TaskFilters,
  type TaskQueryState,
  type TaskViewMode,
} from './tasksModel'

const route = useRoute()
const router = useRouter()
const app = useAppStore()

const initialQuery = parseTaskQuery(route.query)
const filters = reactive<TaskFilters>({ ...initialQuery.filters })
const viewMode = ref<TaskViewMode>(initialQuery.viewMode)
const pagination = reactive({
  page: initialQuery.page,
  pageSize: TASK_PAGE_SIZE,
  total: 0,
  totalPages: 1,
})

const items = ref<TaskListItem[]>([])
const goals = ref<GoalListItem[]>([])
const goalsLoading = ref(true)
const goalsError = ref('')
const goalsTotal = ref<number | null>(null)
const loading = ref(true)
const error = ref('')
const restoringId = ref('')

let latestRequestId = 0
let activeController: AbortController | null = null
let keywordTimer: number | null = null
let lastFallbackKey = ''
let goalsRequestId = 0

const hasFilters = computed(() => hasActiveTaskFilters(filters))
const goalGroups = computed(() => groupTasksByGoal(items.value))
const phaseGroups = computed(() => groupTasksByPhase(items.value))
const activeGroups = computed(() =>
  viewMode.value === 'goal' ? goalGroups.value : phaseGroups.value,
)

const pageScopeText = computed(() => {
  const modeLabel = viewMode.value === 'goal' ? '目标' : '阶段'
  return `当前页按${modeLabel}分组 · 第 ${pagination.page} / ${pagination.totalPages} 页 · 共 ${pagination.total} 项`
})

const paginationText = computed(
  () => `第 ${pagination.page} / ${pagination.totalPages} 页 · 共 ${pagination.total} 项`,
)

const resultSummaryText = computed(() => {
  if (loading.value) return '正在读取任务…'
  if (error.value) return '结果读取失败'
  return `共 ${pagination.total} 项`
})

const showPageInvalid = computed(
  () => !loading.value && !error.value && pagination.total > 0 && items.value.length === 0,
)

function queryToRecord(query: Record<string, unknown>): Record<string, string> {
  const result: Record<string, string> = {}
  for (const [key, value] of Object.entries(query)) {
    if (typeof value === 'string') result[key] = value
    else if (Array.isArray(value)) {
      const first = value.find((item) => typeof item === 'string')
      if (typeof first === 'string') result[key] = first
    }
  }
  return result
}

function recordsEqual(left: Record<string, string>, right: Record<string, string>): boolean {
  const leftKeys = Object.keys(left)
  const rightKeys = Object.keys(right)
  if (leftKeys.length !== rightKeys.length) return false
  return leftKeys.every((key) => left[key] === right[key])
}

function syncUrl() {
  const nextQuery = serializeTaskQuery({
    viewMode: viewMode.value,
    filters: normalizeTaskFilters(filters),
    page: pagination.page,
  })
  if (recordsEqual(nextQuery, queryToRecord(route.query))) return
  void router.replace({ name: 'tasks', query: nextQuery })
}

function cancelKeywordTimer() {
  if (keywordTimer !== null) {
    window.clearTimeout(keywordTimer)
    keywordTimer = null
  }
}

async function loadTasks() {
  const requestId = ++latestRequestId
  activeController?.abort()
  const controller = new AbortController()
  activeController = controller
  loading.value = true
  error.value = ''

  const requestFilters = normalizeTaskFilters(filters)
  const requestedPage = pagination.page
  const params = buildTaskQuery({
    filters: requestFilters,
    page: requestedPage,
    pageSize: pagination.pageSize,
  })

  try {
    const result = await api.get<TaskListItem[]>(`/tasks?${params.toString()}`, {
      signal: controller.signal,
    })
    if (requestId !== latestRequestId) return

    const pageMeta = result.meta.pagination
    if (pageMeta) {
      Object.assign(pagination, pageMeta)
    } else {
      Object.assign(pagination, {
        page: requestedPage,
        pageSize: pagination.pageSize,
        total: result.data.length,
        totalPages: 1,
      })
    }
    items.value = result.data

    const effectiveTotal = pageMeta?.total ?? result.data.length
    const effectiveTotalPages = pageMeta?.totalPages ?? 1
    const targetPage = getTaskFallbackPage({
      page: requestedPage,
      total: effectiveTotal,
      totalPages: effectiveTotalPages,
      itemCount: result.data.length,
    })
    if (targetPage !== null) {
      const fallbackKey = `${JSON.stringify(requestFilters)}|${targetPage}`
      if (lastFallbackKey !== fallbackKey) {
        lastFallbackKey = fallbackKey
        pagination.page = targetPage
        syncUrl()
        void loadTasks()
        return
      }
    }

    if (result.data.length > 0 || effectiveTotal === 0) {
      lastFallbackKey = ''
    }
  } catch (e) {
    if (requestId !== latestRequestId) return
    if (controller.signal.aborted) return
    error.value = errorMessage(e)
  } finally {
    if (requestId === latestRequestId) {
      loading.value = false
      if (activeController === controller) activeController = null
    }
  }
}

async function loadGoals() {
  const requestId = ++goalsRequestId
  goalsLoading.value = true
  goalsError.value = ''
  try {
    const result = await api.get<GoalListItem[]>('/goals?pageSize=200&includeDeleted=true')
    if (requestId !== goalsRequestId) return
    goals.value = result.data
    goalsTotal.value = result.meta.pagination?.total ?? null
  } catch (e) {
    if (requestId !== goalsRequestId) return
    goalsError.value = errorMessage(e)
    goals.value = []
    goalsTotal.value = null
  } finally {
    if (requestId === goalsRequestId) goalsLoading.value = false
  }
}

function handleKeywordUpdate(value: string) {
  filters.keyword = value
  pagination.page = 1
  lastFallbackKey = ''
  syncUrl()
  cancelKeywordTimer()
  keywordTimer = window.setTimeout(() => {
    keywordTimer = null
    void loadTasks()
  }, TASK_KEYWORD_DEBOUNCE_MS)
}

function applyFilterChange(patch: Partial<TaskFilters>) {
  cancelKeywordTimer()
  Object.assign(filters, patch)
  pagination.page = 1
  lastFallbackKey = ''
  syncUrl()
  void loadTasks()
}

function handleGoalIdUpdate(value: string) {
  applyFilterChange({ goalId: value })
}

function handleStatusUpdate(value: string) {
  applyFilterChange({ status: value as TaskFilters['status'] })
}

function handlePriorityUpdate(value: string) {
  applyFilterChange({ priority: value as TaskFilters['priority'] })
}

function handlePlannedDateUpdate(value: string) {
  applyFilterChange({ plannedDate: value })
}

function handleIncludeRemovedUpdate(value: boolean) {
  applyFilterChange({ includeRemoved: value })
}

function handleIncludeDeletedUpdate(value: boolean) {
  applyFilterChange({ includeDeleted: value })
}

function clearFilters() {
  cancelKeywordTimer()
  Object.assign(filters, createDefaultTaskFilters())
  pagination.page = 1
  lastFallbackKey = ''
  syncUrl()
  void loadTasks()
}

function setViewMode(mode: TaskViewMode) {
  if (viewMode.value === mode) return
  viewMode.value = mode
  syncUrl()
}

function goPage(page: number) {
  if (page < 1 || page > pagination.totalPages) return
  if (page === pagination.page) return
  cancelKeywordTimer()
  pagination.page = page
  lastFallbackKey = ''
  syncUrl()
  void loadTasks()
}

function returnToFirstPage() {
  cancelKeywordTimer()
  pagination.page = 1
  lastFallbackKey = ''
  syncUrl()
  void loadTasks()
}

function retryLoad() {
  void loadTasks()
}

async function restoreTask(task: TaskListItem) {
  if (restoringId.value) return
  restoringId.value = task.id
  try {
    await api.post(`/tasks/${task.id}/restore`, {})
    app.notify(
      `已恢复任务「${task.title}」。任务的计划归属和生命周期状态保持不变，历史执行记录与快照保持不变。`,
      'success',
    )
    cancelKeywordTimer()
    lastFallbackKey = ''
    await loadTasks()
  } catch (e) {
    app.notify(errorMessage(e), 'error')
  } finally {
    restoringId.value = ''
  }
}

watch(
  () => route.query,
  (query) => {
    if (route.name !== 'tasks') return
    const parsed = parseTaskQuery(query)
    const current: TaskQueryState = {
      viewMode: viewMode.value,
      filters: normalizeTaskFilters(filters),
      page: pagination.page,
    }
    if (areTaskQueryStatesEqual(current, parsed)) {
      syncUrl()
      return
    }
    const requestChanged =
      !areTaskFiltersEqual(current.filters, parsed.filters) || current.page !== parsed.page
    cancelKeywordTimer()
    viewMode.value = parsed.viewMode
    Object.assign(filters, parsed.filters)
    pagination.page = parsed.page
    lastFallbackKey = ''
    syncUrl()
    if (requestChanged) void loadTasks()
  },
)

onMounted(() => {
  syncUrl()
  void Promise.all([loadTasks(), loadGoals()])
})

onBeforeUnmount(() => {
  cancelKeywordTimer()
  latestRequestId += 1
  activeController?.abort()
  goalsRequestId += 1
})
</script>

<template>
  <div class="page tasks-page">
    <PageHeader
      eyebrow="Tasks / 任务"
      title="任务中心"
      description="跨目标查看任务及其执行信息。任务正式定义请在所属目标的 Working Plan 中修改。"
    >
      <p class="range-note">
        默认显示当前计划内的全部任务，包括已完成和已取消任务。已移出计划或已软删除任务可通过筛选纳入。
      </p>
      <template #actions>
        <RouterLink :to="routes.goals()" class="btn btn-secondary">
          <Target :size="17" aria-hidden="true" />前往目标与 Working Plan
        </RouterLink>
      </template>
    </PageHeader>

    <section class="task-toolbar card" aria-label="任务视图与结果范围">
      <div class="view-switch" role="group" aria-label="任务视图">
        <button
          v-for="mode in TASK_VIEW_MODES"
          :key="mode"
          type="button"
          class="view-button"
          :class="{ active: viewMode === mode }"
          :aria-pressed="viewMode === mode"
          @click="setViewMode(mode)"
        >
          {{ TASK_VIEW_LABELS[mode] }}
        </button>
      </div>
      <p class="view-meta">
        <span>{{ resultSummaryText }}</span>
        <span aria-hidden="true">·</span>
        <span>按最近更新排序</span>
      </p>
    </section>

    <TaskFilterBar
      :filters="filters"
      :goals="goals"
      :goals-loading="goalsLoading"
      :goals-error="goalsError"
      :goals-total="goalsTotal"
      @keyword-change="handleKeywordUpdate"
      @goal-change="handleGoalIdUpdate"
      @status-change="handleStatusUpdate"
      @priority-change="handlePriorityUpdate"
      @planned-date-change="handlePlannedDateUpdate"
      @include-removed-change="handleIncludeRemovedUpdate"
      @include-deleted-change="handleIncludeDeletedUpdate"
      @clear="clearFilters"
      @retry-goals="loadGoals"
    />

    <ErrorBlock v-if="error" :message="error" @retry="retryLoad" />
    <section v-else-if="loading" class="card card-pad">
      <LoadingBlock :rows="6" label="正在读取任务" />
    </section>
    <section v-else-if="showPageInvalid" class="card">
      <EmptyState
        title="当前页码已失效"
        :description="`第 ${pagination.page} 页没有可显示的任务，任务数据可能已发生变化。返回第一页后可以继续查看。`"
      >
        <button type="button" class="btn btn-primary" @click="returnToFirstPage">返回第一页</button>
        <button v-if="hasFilters" type="button" class="btn btn-secondary" @click="clearFilters">
          清除全部筛选
        </button>
      </EmptyState>
    </section>
    <section v-else-if="items.length === 0" class="card">
      <EmptyState
        :title="hasFilters ? '没有符合筛选条件的任务' : '还没有任务'"
        :description="
          hasFilters
            ? '调整关键词或筛选条件，或者清除筛选查看全部任务。'
            : '任务正式定义在所属目标的 Working Plan 中创建，校验并正式提交后才会出现在当前正式计划里。'
        "
      >
        <button v-if="hasFilters" type="button" class="btn btn-secondary" @click="clearFilters">
          清除全部筛选
        </button>
        <RouterLink v-else :to="routes.goals()" class="btn btn-primary">
          前往目标创建任务定义
        </RouterLink>
      </EmptyState>
    </section>
    <template v-else>
      <p v-if="viewMode !== 'all'" class="page-scope-notice" role="note" data-testid="page-scope-notice">
        {{ pageScopeText }}
      </p>

      <section v-if="viewMode === 'all'" class="task-list" aria-label="任务列表">
        <h2 class="sr-only">全部任务</h2>
        <ul class="list-reset task-list-items">
          <li v-for="task in items" :key="task.id">
            <TaskListItemRow
              :task="task"
              :restoring="restoringId === task.id"
              @restore="restoreTask"
            />
          </li>
        </ul>
      </section>
      <TaskGroupList
        v-else
        :mode="viewMode === 'goal' ? 'goal' : 'phase'"
        :groups="activeGroups"
        :restoring-id="restoringId"
        @restore="restoreTask"
      />

      <nav class="pagination" aria-label="任务分页">
        <button
          type="button"
          class="btn btn-secondary btn-sm"
          :disabled="pagination.page <= 1"
          @click="goPage(pagination.page - 1)"
        >
          上一页
        </button>
        <span class="pagination-info" aria-live="polite">{{ paginationText }}</span>
        <button
          type="button"
          class="btn btn-secondary btn-sm"
          :disabled="pagination.page >= pagination.totalPages"
          @click="goPage(pagination.page + 1)"
        >
          下一页
        </button>
      </nav>
    </template>
  </div>
</template>

<style scoped>
.tasks-page {
  min-width: 0;
}

.range-note {
  margin: 0.65rem 0 0;
  max-width: 78ch;
  font-size: 0.84rem;
  line-height: 1.55;
  color: var(--color-muted-foreground);
}

.task-toolbar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 0.65rem 1rem;
  padding: 0.75rem 0.9rem;
  min-width: 0;
}

.view-switch {
  display: flex;
  flex-wrap: wrap;
  gap: 0.35rem;
  min-width: 0;
}

.view-button {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-height: 44px;
  padding: 0.45rem 0.95rem;
  border: 1px solid var(--color-border);
  border-radius: 10px;
  background: var(--color-surface);
  color: var(--color-primary-dark);
  font-weight: 650;
  font-size: 0.88rem;
  transition: background var(--transition), color var(--transition), border-color var(--transition);
}

.view-button:hover {
  background: var(--color-primary-soft);
  border-color: var(--color-primary);
}

.view-button.active {
  background: var(--color-primary-dark);
  border-color: var(--color-primary-dark);
  color: #fff;
}

.view-meta {
  margin: 0;
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 0.3rem 0.5rem;
  font-size: 0.8rem;
  color: var(--color-muted-foreground);
}

.page-scope-notice {
  margin: 0;
  padding: 0.65rem 0.85rem;
  border-radius: var(--radius-md);
  border: 1px solid #b7dbe7;
  background: var(--color-info-soft);
  color: #164e63;
  font-size: 0.84rem;
  line-height: 1.5;
  overflow-wrap: anywhere;
}

.task-list {
  min-width: 0;
}

.task-list-items {
  display: flex;
  flex-direction: column;
  gap: 0.75rem;
  min-width: 0;
}

.pagination {
  flex-wrap: wrap;
  min-width: 0;
}

.pagination-info {
  text-align: center;
}

@media (max-width: 760px) {
  .task-toolbar {
    align-items: flex-start;
  }

  .view-switch {
    width: 100%;
  }

  .view-button {
    flex: 1 1 auto;
  }

  .view-meta {
    width: 100%;
  }

  .pagination {
    gap: 0.5rem;
  }
}
</style>

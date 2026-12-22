<script setup lang="ts">
import { computed, onMounted, reactive, ref, watch } from 'vue'
import { RouterLink } from 'vue-router'
import {
  ArrowRight,
  CalendarClock,
  LoaderCircle,
  RotateCcw,
  Search,
  Target,
} from 'lucide-vue-next'
import { PRIORITIES, TASK_STATUSES } from '@actionos/shared'
import { api, errorMessage } from '../../shared/api/client'
import type { GoalListItem, TaskListItem } from '../../shared/api/types'
import EmptyState from '../../shared/components/EmptyState.vue'
import ErrorBlock from '../../shared/components/ErrorBlock.vue'
import LoadingBlock from '../../shared/components/LoadingBlock.vue'
import PageHeader from '../../shared/components/PageHeader.vue'
import StatusBadge from '../../shared/components/StatusBadge.vue'
import { useAppStore } from '../../stores/app'
import { routes } from '../../shared/utils/routes'
import {
  formatShortDate,
  priorityLabel,
  shortResultLabel,
  taskStatusLabel,
  truncate,
} from '../../shared/utils/format'

const app = useAppStore()
const items = ref<TaskListItem[]>([])
const goals = ref<GoalListItem[]>([])
const loading = ref(true)
const error = ref('')
const restoringId = ref('')
const pagination = reactive({ page: 1, pageSize: 20, total: 0, totalPages: 1 })
const filters = reactive({
  keyword: '',
  goalId: '',
  status: '',
  priority: '',
  plannedDate: '',
  includeRemoved: false,
  includeDeleted: false,
})
const hasFilters = computed(() =>
  Boolean(filters.keyword || filters.goalId || filters.status || filters.priority || filters.plannedDate || filters.includeRemoved || filters.includeDeleted),
)

function paramsForLoad() {
  const params = new URLSearchParams({ page: String(pagination.page), pageSize: String(pagination.pageSize) })
  if (filters.keyword.trim()) params.set('keyword', filters.keyword.trim())
  if (filters.goalId) params.set('goalId', filters.goalId)
  if (filters.status) params.set('status', filters.status)
  if (filters.priority) params.set('priority', filters.priority)
  if (filters.plannedDate) params.set('plannedDate', filters.plannedDate)
  if (filters.includeRemoved) params.set('includeRemoved', 'true')
  if (filters.includeDeleted) params.set('includeDeleted', 'true')
  return params
}

async function load() {
  loading.value = true
  error.value = ''
  try {
    const result = await api.get<TaskListItem[]>(`/tasks?${paramsForLoad().toString()}`)
    items.value = result.data
    const page = result.meta.pagination
    if (page) Object.assign(pagination, page)
  } catch (e) {
    error.value = errorMessage(e)
  } finally {
    loading.value = false
  }
}

async function loadGoals() {
  try {
    const result = await api.get<GoalListItem[]>('/goals?pageSize=200&includeDeleted=true')
    goals.value = result.data
  } catch {
    goals.value = []
  }
}

function search() {
  pagination.page = 1
  void load()
}

function clearFilters() {
  filters.keyword = ''
  filters.goalId = ''
  filters.status = ''
  filters.priority = ''
  filters.plannedDate = ''
  filters.includeRemoved = false
  filters.includeDeleted = false
  pagination.page = 1
  void load()
}

async function restore(task: TaskListItem) {
  restoringId.value = task.id
  try {
    await api.post(`/tasks/${task.id}/restore`, {})
    app.notify(`已恢复任务「${task.title}」。历史执行记录与快照保持不变。`, 'success')
    await load()
  } catch (e) {
    app.notify(errorMessage(e), 'error')
  } finally {
    restoringId.value = ''
  }
}

function goPage(page: number) {
  if (page < 1 || page > pagination.totalPages) return
  pagination.page = page
  void load()
}

watch(
  () => [filters.goalId, filters.status, filters.priority, filters.includeRemoved, filters.includeDeleted],
  () => search(),
)
onMounted(() => {
  void Promise.all([load(), loadGoals()])
})
</script>

<template>
  <div class="page tasks-page">
    <PageHeader
      eyebrow="Tasks / 任务"
      title="下一步具体要做什么？"
      description="任务负责执行。这里查询任务定义与当前计划安排；要修改名称、完成标准或所属关系，请进入所属目标的 Working Plan 正式提交。"
    >
      <template #actions>
        <RouterLink :to="routes.goals()" class="btn btn-secondary"><Target :size="17" aria-hidden="true" />前往目标与 Working Plan</RouterLink>
      </template>
    </PageHeader>

    <form class="filter-bar" role="search" aria-label="筛选任务" @submit.prevent="search">
      <div class="field" style="flex: 1.5 1 14rem">
        <label class="label" for="task-keyword">关键词</label>
        <div class="input-with-icon">
          <Search :size="16" aria-hidden="true" />
          <input id="task-keyword" v-model="filters.keyword" class="input" placeholder="任务名称或内容" />
        </div>
      </div>
      <div class="field">
        <label class="label" for="task-goal-filter">所属目标</label>
        <select id="task-goal-filter" v-model="filters.goalId" class="select">
          <option value="">全部目标</option>
          <option v-for="goal in goals" :key="goal.id" :value="goal.id">{{ goal.title }}{{ goal.deletedAt ? '（已删除）' : '' }}</option>
        </select>
      </div>
      <div class="field">
        <label class="label" for="task-status-filter">生命周期</label>
        <select id="task-status-filter" v-model="filters.status" class="select">
          <option value="">全部状态</option>
          <option v-for="status in TASK_STATUSES" :key="status" :value="status">{{ taskStatusLabel(status) }}</option>
        </select>
      </div>
      <div class="field">
        <label class="label" for="task-priority-filter">优先级</label>
        <select id="task-priority-filter" v-model="filters.priority" class="select">
          <option value="">全部</option>
          <option v-for="priority in PRIORITIES" :key="priority" :value="priority">{{ priorityLabel(priority) }}</option>
        </select>
      </div>
      <div class="field">
        <label class="label" for="task-date-filter">安排日期</label>
        <input id="task-date-filter" v-model="filters.plannedDate" class="input" type="date" />
      </div>
      <div class="task-filter-checks">
        <label class="checkbox"><input v-model="filters.includeRemoved" type="checkbox" />包含已移出计划</label>
        <label class="checkbox"><input v-model="filters.includeDeleted" type="checkbox" />包含已软删除</label>
      </div>
      <div class="cluster task-filter-actions">
        <button type="submit" class="btn btn-primary"><Search :size="16" aria-hidden="true" />筛选</button>
        <button v-if="hasFilters" type="button" class="btn btn-ghost" @click="clearFilters">清除</button>
      </div>
    </form>

    <ErrorBlock v-if="error" :message="error" @retry="load" />
    <section v-else-if="loading" class="card card-pad"><LoadingBlock :rows="6" label="正在读取任务" /></section>
    <section v-else-if="items.length === 0" class="card">
      <EmptyState
        :title="hasFilters ? '没有符合筛选条件的任务' : '还没有任务'"
        :description="hasFilters ? '调整关键词或筛选条件，或者清除筛选查看全部任务。' : '任务正式定义在所属目标的 Working Plan 中创建，校验并正式提交后才会出现在当前正式计划里。'"
      >
        <button v-if="hasFilters" type="button" class="btn btn-secondary" @click="clearFilters">清除全部筛选</button>
        <RouterLink v-else to="/goals" class="btn btn-primary">前往目标创建任务定义</RouterLink>
      </EmptyState>
    </section>
    <template v-else>
      <section class="task-list" aria-label="任务列表">
        <article v-for="task in items" :key="task.id" class="task-card card" :class="{ removed: task.removedFromPlanAt, deleted: task.deletedAt }">
          <div class="task-main">
            <div class="task-head">
              <div class="badge-row">
                <StatusBadge :status="task.status" :label="taskStatusLabel(task.status)" />
                <span class="badge badge-neutral">{{ priorityLabel(task.priority) }}优先级</span>
                <span v-if="task.removedFromPlanAt" class="badge badge-warning">已移出当前计划</span>
                <span v-if="task.deletedAt" class="badge badge-danger">已软删除 · 可恢复</span>
              </div>
              <span class="mono tiny muted">任务 ID {{ task.id.slice(0, 12) }}…</span>
            </div>
            <RouterLink :to="`/tasks/${task.id}`" class="task-title">{{ task.title }}</RouterLink>
            <p class="task-desc">{{ truncate(task.description || task.completionCriteria.join('；'), 130) }}</p>
            <div class="task-context">
              <RouterLink :to="`/goals/${task.goalId}`" class="context-item"><Target :size="14" aria-hidden="true" />{{ task.goalTitle }}</RouterLink>
              <span class="context-item">{{ task.phaseName ?? '无阶段' }}</span>
              <span class="context-item"><CalendarClock :size="14" aria-hidden="true" />{{ task.plannedDate ? `${formatShortDate(task.plannedDate)} ${task.plannedTime ?? ''}` : '尚未安排' }}</span>
              <span v-if="task.estimatedDuration" class="context-item">预计 {{ task.estimatedDuration }} 分钟</span>
            </div>
          </div>
          <div class="task-side">
            <div class="last-result">
              <span class="tiny muted">最近执行记录</span>
              <template v-if="task.latestExecution">
                <strong :class="{ muted: task.latestExecution.result === null }">{{ task.latestExecution.result === null ? '待确认' : shortResultLabel(task.latestExecution.result) }}</strong>
                <small>{{ task.latestExecution.status === 'PENDING' ? '尚未留下结果' : '已确认' }} · {{ formatShortDate(task.latestExecution.recordDate) }}</small>
              </template>
              <strong v-else class="muted">暂无</strong>
            </div>
            <div class="task-actions">
              <button v-if="task.deletedAt" type="button" class="btn btn-secondary btn-sm" :disabled="restoringId === task.id" @click="restore(task)">
                <LoaderCircle v-if="restoringId === task.id" :size="15" class="spin" aria-hidden="true" /><RotateCcw v-else :size="15" aria-hidden="true" />恢复任务
              </button>
              <RouterLink :to="`/tasks/${task.id}`" class="btn btn-secondary btn-sm">查看任务<ArrowRight :size="15" aria-hidden="true" /></RouterLink>
            </div>
          </div>
        </article>
      </section>

      <div class="pagination" aria-label="任务分页">
        <button type="button" class="btn btn-secondary btn-sm" :disabled="pagination.page <= 1" @click="goPage(pagination.page - 1)">上一页</button>
        <span>第 {{ pagination.page }} / {{ pagination.totalPages }} 页 · 共 {{ pagination.total }} 项</span>
        <button type="button" class="btn btn-secondary btn-sm" :disabled="pagination.page >= pagination.totalPages" @click="goPage(pagination.page + 1)">下一页</button>
      </div>
    </template>
  </div>
</template>

<style scoped>
.input-with-icon {
  position: relative;
}

.input-with-icon > svg {
  position: absolute;
  left: 0.75rem;
  top: 50%;
  transform: translateY(-50%);
  color: var(--color-muted-foreground);
  pointer-events: none;
}

.input-with-icon .input {
  padding-left: 2.25rem;
}

.task-filter-checks {
  display: flex;
  flex-direction: column;
  gap: 0.1rem;
  justify-content: center;
  min-height: 44px;
  font-size: 0.8rem;
}

.task-filter-actions {
  align-self: flex-end;
}

.task-list {
  display: flex;
  flex-direction: column;
  gap: 0.75rem;
}

.task-card {
  display: flex;
  justify-content: space-between;
  align-items: stretch;
  gap: 1.25rem;
  padding: 1.15rem;
}

.task-card.deleted {
  background: var(--color-surface-soft);
  border-style: dashed;
}

.task-card.removed:not(.deleted) {
  border-left: 3px solid #e4b35a;
}

.task-main {
  flex: 1 1 auto;
  min-width: 0;
}

.task-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 0.5rem;
}

.task-title {
  display: inline-block;
  margin-top: 0.55rem;
  font-size: 1.05rem;
  font-weight: 700;
  color: var(--color-primary-dark);
  text-wrap: balance;
}

.task-title:hover {
  color: var(--color-primary-strong);
}

.task-desc {
  margin: 0.35rem 0 0;
  font-size: 0.85rem;
  line-height: 1.55;
  color: var(--color-muted-foreground);
}

.task-context {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 0.35rem 0.9rem;
  margin-top: 0.65rem;
  font-size: 0.78rem;
  color: var(--color-muted-foreground);
}

.context-item {
  display: inline-flex;
  align-items: center;
  gap: 0.3rem;
  color: inherit;
}

.context-item svg {
  color: var(--color-primary-strong);
}

.task-side {
  display: flex;
  flex-direction: column;
  justify-content: space-between;
  align-items: flex-end;
  gap: 0.8rem;
  flex: 0 0 12rem;
  padding-left: 1rem;
  border-left: 1px solid var(--color-border);
}

.last-result {
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  gap: 0.15rem;
  text-align: right;
}

.last-result strong {
  font-size: 0.95rem;
  color: var(--color-primary-dark);
}

.last-result small {
  font-size: 0.72rem;
  color: var(--color-muted-foreground);
}

.task-actions {
  display: flex;
  gap: 0.4rem;
  flex-wrap: wrap;
  justify-content: flex-end;
}

.spin {
  animation: spin 0.8s linear infinite;
}

@keyframes spin {
  to {
    transform: rotate(360deg);
  }
}

@media (max-width: 760px) {
  .task-card {
    flex-direction: column;
    gap: 0.8rem;
  }

  .task-side {
    flex: 0 0 auto;
    flex-direction: row;
    align-items: center;
    width: 100%;
    padding: 0.75rem 0 0;
    border-left: 0;
    border-top: 1px solid var(--color-border);
  }

  .last-result {
    align-items: flex-start;
    text-align: left;
  }
}
</style>

<script setup lang="ts">
import { computed, reactive, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { ChevronDown, CircleAlert, LoaderCircle, Plus, Search } from 'lucide-vue-next'
import { GOAL_STATUSES, PRIORITIES } from '@actionos/shared'
import { api, errorMessage } from '../../shared/api/client'
import type { GoalListItem } from '../../shared/api/types'
import ConfirmDialog from '../../shared/components/ConfirmDialog.vue'
import EmptyState from '../../shared/components/EmptyState.vue'
import ErrorBlock from '../../shared/components/ErrorBlock.vue'
import LoadingBlock from '../../shared/components/LoadingBlock.vue'
import PageHeader from '../../shared/components/PageHeader.vue'
import GoalCard from './components/GoalCard.vue'
import GoalCreateDrawer from './components/GoalCreateDrawer.vue'
import { goalStatusLabel, priorityLabel } from '../../shared/utils/format'
import { useAppStore } from '../../stores/app'

const app = useAppStore()
const router = useRouter()
const route = useRoute()

const PAGE_SIZE = 100

const items = ref<GoalListItem[]>([])
const loading = ref(true)
const error = ref('')
const total = ref(0)
// loadedPage / totalPages 只在第一页或后续页成功合并后更新，确保“加载更多”始终请求下一页。
const loadedPage = ref(1)
const totalPages = ref(1)
const loadingMore = ref(false)
const loadMoreError = ref('')
const filters = reactive({
  keyword: '',
  status: '',
  priority: '',
  includeDeleted: false,
})
const createOpen = ref(false)
const deleteTarget = ref<GoalListItem | null>(null)
const deleting = ref(false)
const restoringId = ref('')

let latestRequestId = 0

const hasFilters = computed(() => Boolean(
  filters.keyword.trim() || filters.status || filters.priority || filters.includeDeleted,
))
const resultCountLabel = computed(() =>
  hasFilters.value ? `找到 ${total.value} 个符合条件的目标` : `共 ${total.value} 个目标`,
)
const remainingCount = computed(() => Math.max(total.value - items.value.length, 0))
const hasMore = computed(() => loadedPage.value < totalPages.value && remainingCount.value > 0)
const showLoadMoreSection = computed(() => (
  !loading.value
  && !error.value
  && items.value.length > 0
  && (hasMore.value || Boolean(loadMoreError.value) || loadedPage.value > 1 || total.value > PAGE_SIZE)
))
const loadMoreStatusLabel = computed(() => {
  const loaded = `已显示 ${items.value.length} / 共 ${total.value} 个目标`
  return loadingMore.value ? `正在加载更多目标，${loaded}` : loaded
})

function buildGoalQueryParams(page: number) {
  const params = new URLSearchParams({ page: String(page), pageSize: String(PAGE_SIZE) })
  const keyword = filters.keyword.trim()
  if (keyword) params.set('keyword', keyword)
  if (filters.status) params.set('status', filters.status)
  if (filters.priority) params.set('priority', filters.priority)
  if (filters.includeDeleted) params.set('includeDeleted', 'true')
  return params
}

async function load() {
  const requestId = ++latestRequestId
  loading.value = true
  error.value = ''
  loadingMore.value = false
  loadMoreError.value = ''
  const params = buildGoalQueryParams(1)

  try {
    const result = await api.get<GoalListItem[]>(`/goals?${params.toString()}`)
    if (requestId !== latestRequestId) return
    items.value = result.data
    total.value = result.meta.pagination?.total ?? result.data.length
    totalPages.value = result.meta.pagination?.totalPages
      ?? Math.max(1, Math.ceil(total.value / PAGE_SIZE))
    loadedPage.value = 1
  } catch (e) {
    if (requestId !== latestRequestId) return
    error.value = errorMessage(e)
  } finally {
    if (requestId === latestRequestId) loading.value = false
  }
}

async function loadMore() {
  if (loading.value || loadingMore.value || !hasMore.value) return

  // 加载更多沿用当前列表的请求序号：筛选或刷新发起新的第一页后，迟到响应会被丢弃。
  const requestId = latestRequestId
  const nextPage = loadedPage.value + 1
  loadingMore.value = true
  loadMoreError.value = ''
  const params = buildGoalQueryParams(nextPage)

  try {
    const result = await api.get<GoalListItem[]>(`/goals?${params.toString()}`)
    if (requestId !== latestRequestId) return
    const loadedIds = new Set(items.value.map((goal) => goal.id))
    const appended = result.data.filter((goal) => {
      if (loadedIds.has(goal.id)) return false
      loadedIds.add(goal.id)
      return true
    })
    items.value = [...items.value, ...appended]
    total.value = result.meta.pagination?.total ?? total.value
    totalPages.value = result.meta.pagination?.totalPages ?? totalPages.value
    loadedPage.value = nextPage
  } catch (e) {
    if (requestId !== latestRequestId) return
    loadMoreError.value = errorMessage(e)
  } finally {
    if (requestId === latestRequestId) loadingMore.value = false
  }
}

// 关键词输入采用 300ms 防抖；其他筛选条件立即生效。
// 所有筛选变化统一经过这个 watcher，避免清空筛选时重复请求。
watch(
  () => ({
    keyword: filters.keyword.trim(),
    status: filters.status,
    priority: filters.priority,
    includeDeleted: filters.includeDeleted,
  }),
  (next, previous, onCleanup) => {
    const keywordOnlyChanged = Boolean(
      previous
      && next.keyword !== previous.keyword
      && next.status === previous.status
      && next.priority === previous.priority
      && next.includeDeleted === previous.includeDeleted,
    )

    const timer = window.setTimeout(() => void load(), keywordOnlyChanged ? 300 : 0)
    onCleanup(() => window.clearTimeout(timer))
  },
  { immediate: true },
)

function clearFilters() {
  filters.keyword = ''
  filters.status = ''
  filters.priority = ''
  filters.includeDeleted = false
}

function openCreate() {
  createOpen.value = true
}

async function handleGoalCreated(goalId: string) {
  createOpen.value = false
  await router.push(`/goals/${goalId}`)
}

async function softDelete() {
  if (!deleteTarget.value || deleting.value) return

  deleting.value = true
  try {
    await api.delete(`/goals/${deleteTarget.value.id}`)
    app.notify('目标已移入已删除区域。正式版本、执行记录与验收事实均予以保留。', 'success')
    deleteTarget.value = null
    await load()
  } catch (e) {
    app.notify(errorMessage(e), 'error')
  } finally {
    deleting.value = false
  }
}

async function restoreGoal(goal: GoalListItem) {
  restoringId.value = goal.id
  try {
    await api.post(`/goals/${goal.id}/restore`, {})
    app.notify(`已恢复目标「${goal.title}」。`, 'success')
    await load()
  } catch (e) {
    app.notify(errorMessage(e), 'error')
  } finally {
    restoringId.value = ''
  }
}

watch(
  () => route.query.new,
  (value) => {
    if (value === '1') {
      openCreate()
      const query = { ...route.query }
      delete query.new
      void router.replace({ query })
    }
  },
  { immediate: true },
)
</script>

<template>
  <div class="page goals-page">
    <PageHeader
      class="goals-header"
      eyebrow="GOALS / 目标管理"
      title="我的目标"
      description="管理你想实现的结果，查看目标状态与推进情况。"
    >
      <template #actions>
        <button type="button" class="btn btn-accent btn-lg" @click="openCreate">
          <Plus :size="18" aria-hidden="true" />新建目标
        </button>
      </template>
    </PageHeader>

    <section class="goal-tools" aria-label="目标查找与筛选">
      <div class="tools-heading">
        <div class="tools-title">
          <Search :size="18" aria-hidden="true" />
          <h2>查找目标</h2>
        </div>
        <button v-if="hasFilters" type="button" class="btn btn-ghost btn-sm clear-filters" @click="clearFilters">
          清除筛选
        </button>
      </div>

      <div class="filter-bar goals-filter">
        <div class="field keyword-field">
          <label class="label" for="goal-search">关键词</label>
          <div class="input-with-icon">
            <Search :size="16" aria-hidden="true" />
            <input
              id="goal-search"
              v-model="filters.keyword"
              class="input"
              type="search"
              autocomplete="off"
              placeholder="搜索目标名称或描述…"
            />
          </div>
        </div>

        <div class="field filter-field">
          <label class="label" for="goal-status-filter">目标状态</label>
          <select id="goal-status-filter" v-model="filters.status" class="select">
            <option value="">全部状态</option>
            <option v-for="status in GOAL_STATUSES" :key="status" :value="status">
              {{ goalStatusLabel(status) }}
            </option>
          </select>
        </div>

        <div class="field filter-field">
          <label class="label" for="goal-priority-filter">优先级</label>
          <select id="goal-priority-filter" v-model="filters.priority" class="select">
            <option value="">全部优先级</option>
            <option v-for="priority in PRIORITIES" :key="priority" :value="priority">
              {{ priorityLabel(priority) }}
            </option>
          </select>
        </div>

        <label class="checkbox deleted-filter">
          <input v-model="filters.includeDeleted" type="checkbox" />
          显示已删除
        </label>
      </div>
      <p class="filter-hint">关键词输入后自动搜索；状态和优先级变更后立即筛选。</p>
    </section>

    <section class="goal-list-section" aria-label="目标列表">
      <div class="list-heading">
        <div class="list-title-group">
          <h2 class="section-title">目标列表</h2>
          <span class="result-count">{{ resultCountLabel }}</span>
        </div>
        <span v-if="filters.includeDeleted" class="deleted-view-note">当前包含已删除目标</span>
      </div>

      <ErrorBlock v-if="error" :message="error" @retry="load" />
      <section v-else-if="loading" class="card card-pad">
        <LoadingBlock :rows="5" label="正在读取目标" />
      </section>
      <section v-else-if="items.length === 0" class="card empty-card">
        <EmptyState
          :title="hasFilters ? '没有符合条件的目标' : '还没有目标'"
          :description="hasFilters
            ? '尝试调整关键词或筛选条件，或者清除筛选查看全部目标。'
            : '从一件真正想实现的事情开始。先定义预期结果与目标验收标准，计划内容之后可以逐步完善。'"
        >
          <button v-if="hasFilters" type="button" class="btn btn-secondary" @click="clearFilters">
            清除筛选
          </button>
          <button v-else type="button" class="btn btn-accent" @click="openCreate">
            <Plus :size="17" aria-hidden="true" />创建第一个目标
          </button>
        </EmptyState>
      </section>
      <div v-else class="goals-grid">
        <GoalCard
          v-for="goal in items"
          :key="goal.id"
          :goal="goal"
          :restoring-id="restoringId"
          @remove="deleteTarget = goal"
          @restore="restoreGoal"
        />
      </div>

      <section
        v-if="showLoadMoreSection"
        class="goals-load-more-wrap"
        aria-label="目标列表分页"
      >
        <p class="load-more-progress" role="status" aria-live="polite">
          {{ loadMoreStatusLabel }}
        </p>
        <p v-if="loadMoreError" class="load-more-error" role="alert">
          <CircleAlert :size="16" aria-hidden="true" />
          <span>{{ loadMoreError }}</span>
        </p>
        <button
          v-if="hasMore"
          type="button"
          class="btn btn-secondary btn-lg goals-load-more"
          data-testid="goals-load-more"
          :disabled="loadingMore"
          :aria-busy="loadingMore ? 'true' : 'false'"
          @click="loadMore"
        >
          <LoaderCircle v-if="loadingMore" :size="18" class="spin" aria-hidden="true" />
          <ChevronDown v-else :size="18" aria-hidden="true" />
          <span v-if="loadingMore">正在加载更多…</span>
          <span v-else-if="loadMoreError">重试加载更多（剩余 {{ remainingCount }} 个）</span>
          <span v-else>加载更多（剩余 {{ remainingCount }} 个）</span>
        </button>
      </section>
    </section>

    <GoalCreateDrawer
      :open="createOpen"
      @close="createOpen = false"
      @created="handleGoalCreated"
    />

    <ConfirmDialog
      :open="Boolean(deleteTarget)"
      title="将目标移入已删除区域？"
      :message="deleteTarget
        ? `将移入「${deleteTarget.title}」。目标会从默认列表隐藏，但不会被物理删除；Working Plan、正式版本、执行记录、反馈和验收事实均会保留，可随时恢复。`
        : ''"
      confirm-label="移入已删除"
      tone="danger"
      :loading="deleting"
      @cancel="deleteTarget = null"
      @confirm="softDelete"
    />
  </div>
</template>

<style scoped>
.goals-page {
  gap: 1.5rem;
}

.goals-header {
  align-items: center;
}

.goal-tools {
  padding: 1.1rem 1.15rem 0.9rem;
  background: var(--color-surface);
  border: 1px solid var(--color-border);
  border-radius: var(--radius-lg);
}

.tools-heading,
.list-heading,
.list-title-group,
.tools-title {
  display: flex;
  align-items: center;
}

.tools-heading,
.list-heading {
  justify-content: space-between;
  gap: 1rem;
}

.tools-title {
  gap: 0.55rem;
  color: var(--color-primary-dark);
}

.tools-title h2 {
  margin: 0;
  font-size: 1rem;
  font-weight: 700;
}

.goals-filter {
  margin-top: 0.8rem;
  padding: 0;
  border: 0;
  background: transparent;
  border-radius: 0;
  align-items: flex-end;
  gap: 0.75rem;
}

.goals-filter .keyword-field {
  flex: 1.7 1 18rem;
}

.goals-filter .filter-field {
  flex: 0.8 1 11rem;
}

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

.deleted-filter {
  min-height: 44px;
  padding: 0 0.2rem;
  white-space: nowrap;
  color: var(--color-muted-foreground);
  font-size: 0.84rem;
}

.filter-hint {
  margin: 0.55rem 0 0;
  color: var(--color-muted-foreground);
  font-size: 0.75rem;
}

.list-heading {
  min-height: 2rem;
}

.list-title-group {
  flex-wrap: wrap;
  gap: 0.7rem;
}

.result-count {
  color: var(--color-muted-foreground);
  font-size: 0.82rem;
}

.deleted-view-note {
  color: var(--color-warning);
  font-size: 0.78rem;
}

.goals-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(min(100%, 340px), 1fr));
  gap: 1rem;
}

.empty-card {
  overflow: hidden;
}

.goals-load-more-wrap {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 0.65rem;
  margin-top: 1.25rem;
  padding: 1rem;
  border: 1px dashed var(--color-border);
  border-radius: var(--radius-lg);
  background: var(--color-surface-soft);
  text-align: center;
}

.load-more-progress {
  margin: 0;
  color: var(--color-muted-foreground);
  font-size: 0.82rem;
}

.load-more-error {
  display: flex;
  align-items: flex-start;
  justify-content: center;
  gap: 0.4rem;
  max-width: 48rem;
  margin: 0;
  color: var(--color-destructive);
  font-size: 0.84rem;
  line-height: 1.5;
  overflow-wrap: anywhere;
}

.load-more-error > svg {
  flex: 0 0 auto;
  margin-top: 0.15rem;
}

.goals-load-more {
  width: 100%;
  max-width: 22rem;
  min-height: 44px;
}

@media (max-width: 720px) {
  .goals-page {
    gap: 1.1rem;
  }

  .goals-header {
    align-items: flex-start;
  }

  .goals-header > .btn {
    width: 100%;
  }

  .goal-tools {
    padding: 0.9rem;
  }

  .goals-filter {
    display: grid;
    grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
  }

  .goals-filter .keyword-field {
    grid-column: 1 / -1;
  }

  .goals-filter .filter-field {
    min-width: 0;
  }

  .deleted-filter {
    grid-column: 1 / -1;
  }

  .goals-load-more-wrap {
    padding: 0.85rem;
  }

  .goals-load-more {
    width: 100%;
    max-width: none;
    min-height: 48px;
  }
}
</style>

<script setup lang="ts">
import { computed, onMounted, reactive, ref, watch } from 'vue'
import { RouterLink, useRoute } from 'vue-router'
import {
  ArrowRight,
  Check,
  FilterX,
  History,
  Layers,
  LoaderCircle,
  Plus,
  RotateCcw,
  Search,
  Trash2,
} from 'lucide-vue-next'
import { RECORD_STATUSES } from '@actionos/shared'
import { api, errorMessage } from '../../shared/api/client'
import type { ExecutionRecordItem, GoalListItem, TaskListItem } from '../../shared/api/types'
import BaseModal from '../../shared/components/BaseModal.vue'
import ConfirmDialog from '../../shared/components/ConfirmDialog.vue'
import EmptyState from '../../shared/components/EmptyState.vue'
import ErrorBlock from '../../shared/components/ErrorBlock.vue'
import LoadingBlock from '../../shared/components/LoadingBlock.vue'
import PageHeader from '../../shared/components/PageHeader.vue'
import { useAppStore } from '../../stores/app'
import {
  formatDate,
  formatShortDate,
  priorityLabel,
  recordStatusLabel,
  taskStatusLabel,
} from '../../shared/utils/format'
import ExecutionConfirmModal from './ExecutionConfirmModal.vue'
import ManualRecordModal from './ManualRecordModal.vue'

interface BatchEntry {
  result: '' | '30' | '60' | '100' | '0' | 'NOT_EXECUTED'
  actualDate: string
  actualContent: string
  blocker: string
  note: string
}

const route = useRoute()
const app = useAppStore()
const items = ref<ExecutionRecordItem[]>([])
const goals = ref<GoalListItem[]>([])
const tasks = ref<TaskListItem[]>([])
const loading = ref(true)
const error = ref('')
const restoringId = ref('')
const deletingRecord = ref<ExecutionRecordItem | null>(null)
const deleteBusy = ref(false)
const pagination = reactive({ page: 1, pageSize: 20, total: 0, totalPages: 1 })
const filters = reactive({
  keyword: '',
  taskId: '',
  goalId: '',
  status: '',
  result: '',
  recordDate: '',
  plannedDate: '',
  actualDate: '',
  startDate: '',
  endDate: '',
  source: '',
  includeDeleted: false,
})
const showMoreFilters = ref(false)
const confirmOpen = ref(false)
const activeRecord = ref<ExecutionRecordItem | null>(null)
const manualOpen = ref(false)

const selectedIds = ref<string[]>([])
const batchEntries = reactive<Record<string, BatchEntry>>({})
const batchTaskId = ref<string | null>(null)
const batchOpen = ref(false)
const batchError = ref('')
const batchSaving = ref(false)
const batchStale = ref(false)
const batchFromRoute = ref(false)
const batchFieldErrors = reactive<Record<string, string>>({})

const selectedRecords = computed(() => selectedIds.value.map((id) => items.value.find((item) => item.id === id)).filter(Boolean) as ExecutionRecordItem[])
const batchTaskTitle = computed(() => {
  const id = batchTaskId.value
  return tasks.value.find((task) => task.id === id)?.title ?? selectedRecords.value[0]?.taskTitle ?? ''
})
const hasFilters = computed(() =>
  Boolean(
    filters.keyword || filters.taskId || filters.goalId || filters.status || filters.result || filters.recordDate ||
    filters.plannedDate || filters.actualDate || filters.startDate || filters.endDate || filters.source || filters.includeDeleted,
  ),
)
const eligibleCount = computed(() => items.value.filter((item) => item.status === 'PENDING' && !item.deletedAt).length)

function queryParams(): URLSearchParams {
  const params = new URLSearchParams({ page: String(pagination.page), pageSize: String(pagination.pageSize) })
  if (filters.keyword.trim()) params.set('keyword', filters.keyword.trim())
  if (filters.taskId) params.set('taskId', filters.taskId)
  if (filters.goalId) params.set('goalId', filters.goalId)
  if (filters.status) params.set('status', filters.status)
  if (filters.result) params.set('result', filters.result)
  if (filters.recordDate) params.set('recordDate', filters.recordDate)
  if (filters.plannedDate) params.set('plannedDate', filters.plannedDate)
  if (filters.actualDate) params.set('actualDate', filters.actualDate)
  if (filters.startDate) params.set('startDate', filters.startDate)
  if (filters.endDate) params.set('endDate', filters.endDate)
  if (filters.source) params.set('source', filters.source)
  if (filters.includeDeleted) params.set('includeDeleted', 'true')
  return params
}

async function load() {
  loading.value = true
  error.value = ''
  try {
    const result = await api.get<ExecutionRecordItem[]>(`/execution-records?${queryParams().toString()}`)
    items.value = result.data
    if (result.meta.pagination) Object.assign(pagination, result.meta.pagination)
    // Keep only still-eligible local batch selections after data refresh.
    const preserved = selectedIds.value.filter((id) => items.value.some((item) => item.id === id && item.status === 'PENDING' && !item.deletedAt))
    if (preserved.length !== selectedIds.value.length) {
      selectedIds.value = preserved
      if (preserved.length === 0) {
        batchTaskId.value = null
        batchStale.value = false
      }
    }
  } catch (e) {
    error.value = errorMessage(e)
  } finally {
    loading.value = false
  }
}

async function loadOptions() {
  try {
    const [goalsResult, tasksResult] = await Promise.all([
      api.get<GoalListItem[]>('/goals?pageSize=200&includeDeleted=true'),
      api.get<TaskListItem[]>('/tasks?pageSize=200&includeRemoved=true&includeDeleted=true'),
    ])
    goals.value = goalsResult.data
    tasks.value = tasksResult.data
  } catch {
    // Filters still work without auxiliary option lists.
  }
}

function search() {
  pagination.page = 1
  void load()
}

function clearFilters() {
  filters.keyword = ''
  filters.taskId = ''
  filters.goalId = ''
  filters.status = ''
  filters.result = ''
  filters.recordDate = ''
  filters.plannedDate = ''
  filters.actualDate = ''
  filters.startDate = ''
  filters.endDate = ''
  filters.source = ''
  filters.includeDeleted = false
  batchFromRoute.value = false
  batchTaskId.value = null
  selectedIds.value = []
  pagination.page = 1
  void load()
}

function goPage(page: number) {
  if (page < 1 || page > pagination.totalPages) return
  pagination.page = page
  void load()
}

function answerLabel(value: string): string {
  if (value === 'NOT_EXECUTED') return '未执行'
  return `${value}%`
}

function ensureBatchEntry(record: ExecutionRecordItem) {
  if (!batchEntries[record.id]) {
    batchEntries[record.id] = {
      result: '',
      actualDate: app.today,
      actualContent: '',
      blocker: '',
      note: '',
    }
  }
}

function isSelectable(record: ExecutionRecordItem): boolean {
  if (record.status !== 'PENDING' || record.deletedAt) return false
  return !batchTaskId.value || batchTaskId.value === record.taskId
}

function toggleSelect(record: ExecutionRecordItem) {
  if (!isSelectable(record)) return
  const index = selectedIds.value.indexOf(record.id)
  if (index >= 0) {
    selectedIds.value.splice(index, 1)
    if (selectedIds.value.length === 0) {
      batchTaskId.value = batchFromRoute.value && filters.taskId ? filters.taskId : null
      batchStale.value = false
    }
    return
  }
  selectedIds.value.push(record.id)
  if (!batchTaskId.value) batchTaskId.value = record.taskId
  ensureBatchEntry(record)
  batchStale.value = false
}

function selectAllEligible() {
  if (eligibleCount.value === 0) {
    app.notify('本页没有可选择的 PENDING 记录。', 'info')
    return
  }
  if (!batchTaskId.value) {
    // Choose the task with the most PENDING records on this page to avoid accidental cross-task mixing.
    const counts = new Map<string, number>()
    for (const record of items.value.filter((item) => item.status === 'PENDING' && !item.deletedAt)) {
      counts.set(record.taskId, (counts.get(record.taskId) ?? 0) + 1)
    }
    batchTaskId.value = [...counts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null
  }
  if (!batchTaskId.value) return
  for (const record of items.value) {
    if (record.taskId === batchTaskId.value && record.status === 'PENDING' && !record.deletedAt) {
      if (!selectedIds.value.includes(record.id)) selectedIds.value.push(record.id)
      ensureBatchEntry(record)
    }
  }
}

function openBatch() {
  if (selectedIds.value.length === 0) return
  batchError.value = ''
  for (const key of Object.keys(batchFieldErrors)) delete batchFieldErrors[key]
  batchOpen.value = true
}

function validateBatch(): boolean {
  batchError.value = ''
  for (const key of Object.keys(batchFieldErrors)) delete batchFieldErrors[key]
  if (selectedIds.value.length === 0) batchError.value = '请先选择同一 Task 的 PENDING 记录。'
  const taskIds = new Set(selectedRecords.value.map((record) => record.taskId))
  if (taskIds.size > 1) batchError.value = '一次批量确认只能处理同一个 Task 的记录。'
  for (const record of selectedRecords.value) {
    const entry = batchEntries[record.id]
    if (!entry) continue
    if (!entry.result) batchFieldErrors[`${record.id}:result`] = '请选择这条记录的执行结果。'
    if (entry.result && entry.result !== 'NOT_EXECUTED' && !entry.actualDate) batchFieldErrors[`${record.id}:actualDate`] = '实际执行日期必填。'
    if (entry.result === '0' && !entry.blocker.trim()) batchFieldErrors[`${record.id}:blocker`] = '0% 必须填写 blocker。'
  }
  return Object.keys(batchFieldErrors).length === 0 && !batchError.value
}

async function submitBatch() {
  if (batchSaving.value || !validateBatch() || !batchTaskId.value) return
  batchSaving.value = true
  try {
    const itemsPayload = selectedRecords.value.map((record) => {
      const entry = batchEntries[record.id]!
      return {
        recordId: record.id,
        result: entry.result === 'NOT_EXECUTED' ? 'NOT_EXECUTED' : Number(entry.result),
        actualDate: entry.result === 'NOT_EXECUTED' ? null : entry.actualDate,
        actualContent: entry.result === 'NOT_EXECUTED' ? null : entry.actualContent.trim() || null,
        blocker: entry.result === '0' ? entry.blocker.trim() : null,
        note: entry.note.trim() || null,
      }
    })
    await api.post('/execution-records/batch-confirm', { taskId: batchTaskId.value, items: itemsPayload })
    app.notify(`已批量确认 ${itemsPayload.length} 条同任务记录，整批事务提交成功。`, 'success')
    batchOpen.value = false
    selectedIds.value = []
    batchTaskId.value = batchFromRoute.value ? filters.taskId || null : null
    batchStale.value = false
    await load()
  } catch (e) {
    batchError.value = errorMessage(e)
    batchStale.value = true
    app.notify(batchError.value, 'error')
  } finally {
    batchSaving.value = false
  }
}

function openConfirm(record: ExecutionRecordItem) {
  activeRecord.value = record
  confirmOpen.value = true
}

function askDelete(record: ExecutionRecordItem) {
  deletingRecord.value = record
}

async function softDelete() {
  if (!deletingRecord.value || deleteBusy.value) return
  deleteBusy.value = true
  try {
    await api.delete(`/execution-records/${deletingRecord.value.id}`)
    app.notify('执行记录已软删除。结果、日期、状态与任务快照保持不变；默认查询与统计会排除它，可随时恢复。', 'success')
    deletingRecord.value = null
    await load()
  } catch (e) {
    app.notify(errorMessage(e), 'error')
  } finally {
    deleteBusy.value = false
  }
}

async function restoreRecord(record: ExecutionRecordItem) {
  restoringId.value = record.id
  try {
    await api.post(`/execution-records/${record.id}/restore`, {})
    app.notify('执行记录已恢复，回到原来的 PENDING / CONFIRMED 状态并重新参与统计。', 'success')
    await load()
  } catch (e) {
    app.notify(errorMessage(e), 'error')
  } finally {
    restoringId.value = ''
  }
}

function applyRouteQuery() {
  const queryTaskId = typeof route.query.taskId === 'string' ? route.query.taskId : ''
  if (queryTaskId) filters.taskId = queryTaskId
  const batch = route.query.batch === '1'
  batchFromRoute.value = batch && Boolean(queryTaskId)
  if (batchFromRoute.value) {
    batchTaskId.value = queryTaskId
    filters.status = 'PENDING'
  }
}

watch(
  () => [filters.goalId, filters.status, filters.source, filters.includeDeleted],
  () => search(),
)
watch(
  () => route.query,
  () => {
    applyRouteQuery()
    search()
  },
)
onMounted(() => {
  applyRouteQuery()
  void Promise.all([load(), loadOptions()])
})
</script>

<template>
  <div class="page records-page">
    <PageHeader
      eyebrow="Action Records / 行动记录"
      title="已经发生的行动，是事实。"
      description="这里保存每次安排的执行结果与独立反馈。记录日期统一按 actualDate ?? plannedDate 展示；PENDING 不随时间变成未执行，已确认事实不能普通覆盖。"
    >
      <template #actions>
        <button type="button" class="btn btn-accent" @click="manualOpen = true"><Plus :size="18" aria-hidden="true" />手动补录历史执行</button>
      </template>
    </PageHeader>

    <div v-if="batchFromRoute" class="notice-bar" role="status">
      <span><strong>同任务跨日期批量确认：</strong>只选择「{{ tasks.find((task) => task.id === filters.taskId)?.title ?? '当前任务' }}」的 PENDING 记录，每条可独立设置结果。</span>
      <div class="cluster">
        <button type="button" class="btn btn-sm btn-secondary" @click="selectAllEligible">选择本页全部待确认</button>
        <button type="button" class="btn btn-sm btn-ghost" @click="clearFilters">退出批量模式</button>
      </div>
    </div>

    <form class="filter-bar" role="search" aria-label="筛选行动记录" @submit.prevent="search">
      <div class="field" style="flex: 1.5 1 14rem">
        <label class="label" for="record-keyword">关键词</label>
        <div class="input-with-icon">
          <Search :size="16" aria-hidden="true" />
          <input id="record-keyword" v-model="filters.keyword" class="input" placeholder="任务标题、成果、备注或 blocker" />
        </div>
      </div>
      <div class="field">
        <label class="label" for="record-task-filter">任务</label>
        <select id="record-task-filter" v-model="filters.taskId" class="select">
          <option value="">全部任务</option>
          <option v-for="task in tasks" :key="task.id" :value="task.id">{{ task.title }}{{ task.removedFromPlanAt ? '（已移出）' : '' }}</option>
        </select>
      </div>
      <div class="field">
        <label class="label" for="record-goal-filter">目标</label>
        <select id="record-goal-filter" v-model="filters.goalId" class="select">
          <option value="">全部目标</option>
          <option v-for="goal in goals" :key="goal.id" :value="goal.id">{{ goal.title }}</option>
        </select>
      </div>
      <div class="field">
        <label class="label" for="record-status-filter">记录状态</label>
        <select id="record-status-filter" v-model="filters.status" class="select">
          <option value="">全部状态</option>
          <option v-for="status in RECORD_STATUSES" :key="status" :value="status">{{ recordStatusLabel(status) }}</option>
        </select>
      </div>
      <div class="field">
        <label class="label" for="record-result-filter">执行结果</label>
        <select id="record-result-filter" v-model="filters.result" class="select">
          <option value="">全部结果</option>
          <option value="30">30%</option><option value="60">60%</option><option value="100">100%</option><option value="0">0% 受阻</option><option value="NOT_EXECUTED">未执行</option>
        </select>
      </div>
      <div class="field">
        <label class="label" for="record-date-filter">记录日期</label>
        <input id="record-date-filter" v-model="filters.recordDate" class="input" type="date" />
      </div>
      <div class="cluster filter-actions">
        <button type="submit" class="btn btn-primary"><Search :size="16" aria-hidden="true" />筛选</button>
        <button type="button" class="btn btn-ghost" :aria-expanded="showMoreFilters" @click="showMoreFilters = !showMoreFilters"><Layers :size="16" aria-hidden="true" />{{ showMoreFilters ? '收起筛选' : '更多筛选' }}</button>
        <button v-if="hasFilters" type="button" class="btn btn-ghost" @click="clearFilters"><FilterX :size="16" aria-hidden="true" />清除</button>
      </div>
      <div v-if="showMoreFilters" class="more-filters">
        <div class="field"><label class="label" for="record-planned-filter">原计划日期</label><input id="record-planned-filter" v-model="filters.plannedDate" class="input" type="date" /></div>
        <div class="field"><label class="label" for="record-actual-filter">实际执行日期</label><input id="record-actual-filter" v-model="filters.actualDate" class="input" type="date" /></div>
        <div class="field"><label class="label" for="record-start-filter">记录日期范围 · 起</label><input id="record-start-filter" v-model="filters.startDate" class="input" type="date" /></div>
        <div class="field"><label class="label" for="record-end-filter">记录日期范围 · 止</label><input id="record-end-filter" v-model="filters.endDate" class="input" type="date" /></div>
        <div class="field"><label class="label" for="record-source-filter">记录来源</label><select id="record-source-filter" v-model="filters.source" class="select"><option value="">全部来源</option><option value="PLANNED">计划生成</option><option value="MANUAL">手动补录</option></select></div>
        <label class="checkbox"><input v-model="filters.includeDeleted" type="checkbox" />包含已软删除记录</label>
      </div>
    </form>

    <div class="records-toolbar">
      <div class="row">
        <span class="result-count">{{ pagination.total }} 条记录</span>
        <span v-if="eligibleCount" class="tiny muted">本页 {{ eligibleCount }} 条待确认</span>
        <span v-if="selectedIds.length" class="badge badge-info">已选 {{ selectedIds.length }} 条</span>
        <span v-if="batchTaskId && selectedIds.length" class="tiny muted">同一 Task · {{ batchTaskTitle }}</span>
      </div>
      <div class="cluster">
        <button type="button" class="btn btn-secondary btn-sm" :disabled="eligibleCount === 0" @click="selectAllEligible">选择本页待确认</button>
        <button type="button" class="btn btn-primary btn-sm" :disabled="selectedIds.length === 0" @click="openBatch"><Check :size="15" aria-hidden="true" />批量确认（{{ selectedIds.length }}）</button>
      </div>
    </div>

    <ErrorBlock v-if="error" :message="error" @retry="load" />
    <section v-else-if="loading" class="card card-pad"><LoadingBlock :rows="6" label="正在读取行动记录" /></section>
    <section v-else-if="items.length === 0" class="card">
      <EmptyState
        :title="hasFilters ? '没有符合筛选条件的记录' : '暂无执行记录'"
        :description="hasFilters ? '调整筛选条件或清除筛选。当前结果为空不代表没有历史记录。' : '先把任务安排到某一天，系统会生成 PENDING 记录；也可以手动补录过去真实发生但没有提前安排的行动。'"
      >
        <button v-if="hasFilters" type="button" class="btn btn-secondary" @click="clearFilters">清除全部筛选</button>
        <button v-else type="button" class="btn btn-primary" @click="manualOpen = true"><Plus :size="16" aria-hidden="true" />手动补录历史执行</button>
      </EmptyState>
    </section>
    <template v-else>
      <section class="records-list" aria-label="行动记录列表">
        <article v-for="record in items" :key="record.id" class="record-card card" :class="{ deleted: record.deletedAt, selected: selectedIds.includes(record.id) }">
          <div class="record-select">
            <label v-if="record.status === 'PENDING' && !record.deletedAt" class="select-checkbox" :title="isSelectable(record) ? '选择这条 PENDING 记录进行批量确认' : '批量确认只能选择同一个 Task 的记录'">
              <input type="checkbox" :checked="selectedIds.includes(record.id)" :disabled="!isSelectable(record)" :aria-label="`选择 ${record.taskTitle} 在 ${record.recordDate} 的待确认记录`" @change="toggleSelect(record)" />
            </label>
            <span v-else class="select-placeholder" aria-hidden="true"><History :size="17" /></span>
          </div>
          <div class="grow record-main">
            <div class="record-head">
              <div class="grow">
                <RouterLink :to="`/tasks/${record.taskId}`" class="record-task-title">{{ record.taskTitle }}</RouterLink>
                <div class="meta-line">
                  <RouterLink :to="`/goals/${record.goalId}`">{{ record.goalTitle }}</RouterLink>
                  <span v-if="record.phaseName">{{ record.phaseName }}</span>
                  <span>{{ priorityLabel(record.taskPriority) }}优先级</span>
                  <span>任务：{{ taskStatusLabel(record.taskStatus) }}</span>
                </div>
              </div>
              <div class="badge-row record-badges">
                <span class="badge" :class="record.status === 'PENDING' ? 'badge-pending' : 'badge-neutral'">{{ recordStatusLabel(record.status) }}</span>
                <span class="badge" :class="record.result === null ? 'badge-neutral' : record.result === 0 ? 'badge-warning' : record.result === 'NOT_EXECUTED' ? 'badge-neutral' : 'badge-success'">{{ record.result === null ? '尚未确认' : answerLabel(String(record.result)) }}</span>
                <span v-if="record.source === 'MANUAL'" class="badge badge-info">手动补录</span>
                <span v-if="record.deletedAt" class="badge badge-danger">已软删除</span>
              </div>
            </div>
            <div class="record-date-grid">
              <div><span>记录日期</span><strong>{{ formatShortDate(record.recordDate) }}</strong></div>
              <div><span>原计划日期</span><strong>{{ record.plannedDate ? formatShortDate(record.plannedDate) : '不适用' }}</strong></div>
              <div><span>实际执行日期</span><strong>{{ record.actualDate ? formatShortDate(record.actualDate) : '—' }}</strong></div>
              <div><span>反应内容</span><p>{{ record.result === null ? '等待你确认执行结果' : record.result === 0 ? record.blocker ?? '尝试了但没有有效成果' : record.actualContent ?? '未填写实际成果描述' }}</p></div>
            </div>
            <div class="record-actions">
              <button v-if="record.status === 'PENDING' && !record.deletedAt" type="button" class="btn btn-primary btn-sm" @click="openConfirm(record)"><Check :size="15" aria-hidden="true" />填写执行结果</button>
              <RouterLink :to="`/records/${record.id}`" class="btn btn-secondary btn-sm">查看记录与反馈<ArrowRight :size="15" aria-hidden="true" /></RouterLink>
              <button v-if="record.deletedAt" type="button" class="btn btn-secondary btn-sm" :disabled="restoringId === record.id" @click="restoreRecord(record)"><LoaderCircle v-if="restoringId === record.id" :size="15" class="spin" aria-hidden="true" /><RotateCcw v-else :size="15" aria-hidden="true" />恢复记录</button>
              <button v-else type="button" class="btn btn-ghost btn-sm danger-text" @click="askDelete(record)"><Trash2 :size="15" aria-hidden="true" />软删除记录</button>
            </div>
          </div>
        </article>
      </section>
      <div class="pagination" aria-label="行动记录分页">
        <button type="button" class="btn btn-secondary btn-sm" :disabled="pagination.page <= 1" @click="goPage(pagination.page - 1)">上一页</button>
        <span>第 {{ pagination.page }} / {{ pagination.totalPages }} 页 · 共 {{ pagination.total }} 条</span>
        <button type="button" class="btn btn-secondary btn-sm" :disabled="pagination.page >= pagination.totalPages" @click="goPage(pagination.page + 1)">下一页</button>
      </div>
    </template>

    <BaseModal
      :open="batchOpen"
      title="批量确认同一 Task 的执行记录"
      :subtitle="`任务：${batchTaskTitle} · 共 ${selectedIds.length} 条 PENDING · 每条独立设置结果，整批在同一个事务中提交`"
      size="xl"
      @close="batchOpen = false"
    >
      <div class="batch-content">
        <div v-if="batchError" class="alert alert-danger" role="alert">
          {{ batchError }}
          <button v-if="batchStale" type="button" class="text-link" style="margin-left: 0.5rem" @click="load">重新读取最新记录状态</button>
        </div>
        <div class="alert alert-warning">
          任意一条记录校验失败，整批都会回滚，不会产生部分更新。输入会保留在本对话框中，便于修正后重试。已确认记录绝不会被普通批量操作覆盖。
        </div>
        <div v-if="selectedRecords.length === 0" class="alert alert-info">当前已选记录为空。关闭对话框重新选择同一 Task 的 PENDING 记录。</div>
        <article v-for="(record, index) in selectedRecords" :key="record.id" class="batch-row">
          <header class="batch-row-head">
            <span class="batch-number">{{ index + 1 }}</span>
            <div class="grow"><strong>{{ record.taskTitle }}</strong><small>原计划 {{ formatShortDate(record.plannedDate) }} · 记录 {{ record.id.slice(0, 12) }}…</small></div>
            <button type="button" class="text-link danger-text tiny" @click="toggleSelect(record)">移除</button>
          </header>
          <div class="batch-grid">
            <div class="field">
              <label class="label" :for="`batch-result-${record.id}`">执行结果<span class="required-mark">必填</span></label>
              <select :id="`batch-result-${record.id}`" v-model="batchEntries[record.id]!.result" class="select" :aria-invalid="Boolean(batchFieldErrors[`${record.id}:result`])">
                <option value="">请选择结果</option>
                <option value="30">30% · 最小有效执行</option>
                <option value="60">60% · 正常执行</option>
                <option value="100">100% · 达到本次执行标准</option>
                <option value="0">0% · 尝试但无有效成果</option>
                <option value="NOT_EXECUTED">未执行 · 当天没有行动</option>
              </select>
              <p v-if="batchFieldErrors[`${record.id}:result`]" class="error-text" role="alert">{{ batchFieldErrors[`${record.id}:result`] }}</p>
            </div>
            <div v-if="batchEntries[record.id]?.result !== 'NOT_EXECUTED'" class="field">
              <label class="label" :for="`batch-date-${record.id}`">实际日期<span v-if="batchEntries[record.id]?.result" class="required-mark">必填</span></label>
              <input :id="`batch-date-${record.id}`" v-model="batchEntries[record.id]!.actualDate" class="input" type="date" :disabled="!batchEntries[record.id]?.result" :aria-invalid="Boolean(batchFieldErrors[`${record.id}:actualDate`])" />
              <p v-if="batchFieldErrors[`${record.id}:actualDate`]" class="error-text" role="alert">{{ batchFieldErrors[`${record.id}:actualDate`] }}</p>
            </div>
            <div v-else class="field"><span class="label">实际日期</span><div class="card-soft small muted">未执行不需要实际日期，记录按原计划日期归档。</div></div>
            <div v-if="batchEntries[record.id]?.result === '0'" class="field">
              <label class="label" :for="`batch-blocker-${record.id}`">Blocker<span class="required-mark">必填</span></label>
              <input :id="`batch-blocker-${record.id}`" v-model="batchEntries[record.id]!.blocker" class="input" maxlength="2000" :aria-invalid="Boolean(batchFieldErrors[`${record.id}:blocker`])" placeholder="这条记录独立遇到的阻碍" />
              <p v-if="batchFieldErrors[`${record.id}:blocker`]" class="error-text" role="alert">{{ batchFieldErrors[`${record.id}:blocker`] }}</p>
            </div>
            <div class="field">
              <label class="label" :for="`batch-content-${record.id}`">实际成果<span class="required-mark">选填</span></label>
              <input :id="`batch-content-${record.id}`" v-model="batchEntries[record.id]!.actualContent" class="input" maxlength="10000" :disabled="batchEntries[record.id]?.result === 'NOT_EXECUTED'" placeholder="完成了什么" />
            </div>
            <div class="field">
              <label class="label" :for="`batch-note-${record.id}`">备注<span class="required-mark">选填</span></label>
              <input :id="`batch-note-${record.id}`" v-model="batchEntries[record.id]!.note" class="input" maxlength="2000" />
            </div>
          </div>
        </article>
      </div>
      <template #footer>
        <button type="button" class="btn btn-secondary" :disabled="batchSaving" @click="batchOpen = false">取消并保留选择</button>
        <button type="button" class="btn btn-primary" :disabled="batchSaving || selectedRecords.length === 0" :aria-busy="batchSaving" @click="submitBatch">
          <LoaderCircle v-if="batchSaving" :size="17" class="spin" aria-hidden="true" />
          提交整批确认（{{ selectedRecords.length }} 条）
        </button>
      </template>
    </BaseModal>

    <ExecutionConfirmModal :open="confirmOpen" :record="activeRecord" @close="confirmOpen = false" @confirmed="load" @conflict="load" />
    <ManualRecordModal :open="manualOpen" @close="manualOpen = false" @created="load" />
    <ConfirmDialog
      :open="Boolean(deletingRecord)"
      title="软删除这条执行记录？"
      :message="deletingRecord ? `将软删除 ${formatDate(deletingRecord.plannedDate)} 的执行记录。\n软删除只改变 deletedAt：不会修改它的 PENDING / CONFIRMED 状态、结果、实际日期、原计划日期或任务快照，也不等于物理删除。默认查询和统计会排除它，你可以以后通过已删除视图恢复。` : ''"
      confirm-label="软删除记录"
      tone="danger"
      :loading="deleteBusy"
      @cancel="deletingRecord = null"
      @confirm="softDelete"
    />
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

.filter-actions {
  align-self: flex-end;
}

.more-filters {
  flex: 1 1 100%;
  display: grid;
  grid-template-columns: repeat(5, minmax(0, 1fr));
  align-items: end;
  gap: 0.75rem;
  padding-top: 0.85rem;
  margin-top: 0.25rem;
  border-top: 1px solid var(--color-border);
}

.records-toolbar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 0.75rem;
}

.result-count {
  font-size: 0.86rem;
  font-weight: 700;
  color: var(--color-primary-dark);
}

.records-list {
  display: flex;
  flex-direction: column;
  gap: 0.75rem;
}

.record-card {
  display: flex;
  align-items: stretch;
  gap: 0.75rem;
  padding: 1rem;
  transition: border-color var(--transition), background var(--transition);
}

.record-card.selected {
  border-color: var(--color-primary);
  background: #f7fdfb;
}

.record-card.deleted {
  background: var(--color-surface-soft);
  border-style: dashed;
}

.record-select {
  display: flex;
  align-items: flex-start;
  padding-top: 0.1rem;
  flex: 0 0 auto;
}

.select-checkbox {
  display: grid;
  place-items: center;
  width: 36px;
  height: 36px;
  cursor: pointer;
  border-radius: 9px;
}

.select-checkbox:hover {
  background: var(--color-primary-soft);
}

.select-checkbox input {
  width: 19px;
  height: 19px;
  accent-color: var(--color-primary-strong);
}

.select-checkbox:has(input:disabled) {
  opacity: 0.38;
  cursor: not-allowed;
}

.select-placeholder {
  display: grid;
  place-items: center;
  width: 36px;
  height: 36px;
  color: var(--color-muted-foreground);
}

.record-main {
  min-width: 0;
}

.record-head {
  display: flex;
  justify-content: space-between;
  align-items: flex-start;
  flex-wrap: wrap;
  gap: 0.6rem;
}

.record-task-title {
  font-size: 1.03rem;
  font-weight: 700;
  color: var(--color-primary-dark);
}

.record-badges {
  justify-content: flex-end;
}

.record-date-grid {
  display: grid;
  grid-template-columns: 7.5rem 7.5rem 7.5rem minmax(0, 1fr);
  gap: 0.7rem;
  margin-top: 0.75rem;
  padding: 0.7rem;
  border-radius: var(--radius-md);
  background: var(--color-surface-soft);
  border: 1px solid var(--color-border);
}

.record-date-grid span {
  display: block;
  font-size: 0.68rem;
  color: var(--color-muted-foreground);
  font-weight: 600;
  margin-bottom: 0.15rem;
}

.record-date-grid strong {
  display: block;
  font-size: 0.86rem;
  color: var(--color-primary-dark);
}

.record-date-grid p {
  margin: 0;
  font-size: 0.82rem;
  line-height: 1.5;
  color: var(--color-foreground);
  overflow-wrap: anywhere;
}

.record-actions {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 0.45rem;
  margin-top: 0.75rem;
}

.batch-content {
  display: flex;
  flex-direction: column;
  gap: 0.85rem;
}

.batch-row {
  padding: 0.85rem;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-md);
}

.batch-row-head {
  display: flex;
  align-items: center;
  gap: 0.55rem;
  margin-bottom: 0.7rem;
}

.batch-number {
  display: grid;
  place-items: center;
  width: 26px;
  height: 26px;
  flex: 0 0 auto;
  border-radius: 8px;
  background: var(--color-primary-dark);
  color: #fff;
  font-size: 0.75rem;
  font-weight: 700;
}

.batch-row-head strong,
.batch-row-head small {
  display: block;
}

.batch-row-head strong {
  font-size: 0.88rem;
}

.batch-row-head small {
  font-size: 0.72rem;
  color: var(--color-muted-foreground);
}

.batch-grid {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 0.65rem;
}

.batch-grid .field:first-child {
  grid-column: span 2;
}

.spin {
  animation: spin 0.8s linear infinite;
}

@keyframes spin {
  to {
    transform: rotate(360deg);
  }
}

@media (max-width: 1100px) {
  .more-filters {
    grid-template-columns: repeat(3, minmax(0, 1fr));
  }
}

@media (max-width: 860px) {
  .record-date-grid {
    grid-template-columns: repeat(3, minmax(0, 1fr));
  }

  .record-date-grid > div:last-child {
    grid-column: 1 / -1;
  }

  .batch-grid {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
}

@media (max-width: 600px) {
  .more-filters {
    grid-template-columns: minmax(0, 1fr);
  }

  .record-date-grid {
    grid-template-columns: minmax(0, 1fr);
  }

  .record-badges {
    justify-content: flex-start;
  }

  .batch-grid {
    grid-template-columns: minmax(0, 1fr);
  }

  .batch-grid .field:first-child {
    grid-column: auto;
  }
}
</style>

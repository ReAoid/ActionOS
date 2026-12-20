<script setup lang="ts">
import { computed, onMounted, reactive, ref, watch } from 'vue'
import { useRoute, useRouter, RouterLink } from 'vue-router'
import {
  ArrowRight,
  CalendarRange,
  CirclePlus,
  FolderKanban,
  LoaderCircle,
  Plus,
  RotateCcw,
  Search,
  Target,
  Trash2,
} from 'lucide-vue-next'
import { GOAL_STATUSES, PRIORITIES } from '@actionos/shared'
import { api, ApiError, errorMessage } from '../../shared/api/client'
import type { Goal, GoalListItem } from '../../shared/api/types'
import BaseModal from '../../shared/components/BaseModal.vue'
import ConfirmDialog from '../../shared/components/ConfirmDialog.vue'
import EmptyState from '../../shared/components/EmptyState.vue'
import ErrorBlock from '../../shared/components/ErrorBlock.vue'
import LoadingBlock from '../../shared/components/LoadingBlock.vue'
import StatusBadge from '../../shared/components/StatusBadge.vue'
import { useAppStore } from '../../stores/app'
import { formatDate, formatDateTime, goalStatusLabel, phaseStatusLabel, priorityLabel, truncate } from '../../shared/utils/format'

const app = useAppStore()
const router = useRouter()
const route = useRoute()

const items = ref<GoalListItem[]>([])
const loading = ref(true)
const error = ref('')
const total = ref(0)
const filters = reactive({ keyword: '', status: '', priority: '', includeDeleted: false })
const createOpen = ref(false)
const creating = ref(false)
const createError = ref('')
const formErrors = reactive<Record<string, string>>({})
const form = reactive({
  title: '',
  description: '',
  expectedResult: '',
  criteriaText: '',
  startDate: '',
  dueDate: '',
  priority: 'MEDIUM' as 'HIGH' | 'MEDIUM' | 'LOW',
})
const deleteTarget = ref<GoalListItem | null>(null)
const deleting = ref(false)
const restoringId = ref('')

const hasFilters = computed(() => Boolean(filters.keyword || filters.status || filters.priority || filters.includeDeleted))
const activeCount = computed(() => items.value.filter((goal) => goal.status === 'ACTIVE' && !goal.deletedAt).length)

async function load() {
  loading.value = true
  error.value = ''
  const params = new URLSearchParams({ page: '1', pageSize: '100' })
  if (filters.keyword.trim()) params.set('keyword', filters.keyword.trim())
  if (filters.status) params.set('status', filters.status)
  if (filters.priority) params.set('priority', filters.priority)
  if (filters.includeDeleted) params.set('includeDeleted', 'true')
  try {
    const result = await api.get<GoalListItem[]>(`/goals?${params.toString()}`)
    items.value = result.data
    total.value = result.meta.pagination?.total ?? result.data.length
  } catch (e) {
    error.value = errorMessage(e)
  } finally {
    loading.value = false
  }
}

function clearFilters() {
  filters.keyword = ''
  filters.status = ''
  filters.priority = ''
  filters.includeDeleted = false
  void load()
}

function resetForm() {
  form.title = ''
  form.description = ''
  form.expectedResult = ''
  form.criteriaText = ''
  form.startDate = ''
  form.dueDate = ''
  form.priority = 'MEDIUM'
  createError.value = ''
  for (const key of Object.keys(formErrors)) delete formErrors[key]
}

function openCreate() {
  resetForm()
  createOpen.value = true
}

function validateCreate(): boolean {
  for (const key of Object.keys(formErrors)) delete formErrors[key]
  if (!form.title.trim()) formErrors.title = '请填写目标名称。'
  if (!form.expectedResult.trim()) formErrors.expectedResult = '请写清楚最终希望实现的结果。'
  if (!form.criteriaText.trim()) formErrors.completionCriteria = '至少写一条可检查的完成标准。'
  if (form.startDate && form.dueDate && form.dueDate < form.startDate) formErrors.dueDate = '截止日期不能早于开始日期。'
  return Object.keys(formErrors).length === 0
}

async function createGoal() {
  if (creating.value || !validateCreate()) return
  creating.value = true
  createError.value = ''
  try {
    const criteria = form.criteriaText
      .split('\n')
      .map((line) => line.replace(/^[-*]\s*/, '').trim())
      .filter(Boolean)
    const result = await api.post<{ goal: Goal }>('/goals', {
      title: form.title.trim(),
      description: form.description.trim(),
      expectedResult: form.expectedResult.trim(),
      completionCriteria: criteria,
      startDate: form.startDate || null,
      dueDate: form.dueDate || null,
      priority: form.priority,
    })
    createOpen.value = false
    app.notify('目标已创建，已自动生成初始正式版本 V1 和 Working Plan。', 'success')
    await router.push(`/goals/${result.data.goal.id}`)
  } catch (e) {
    createError.value = errorMessage(e)
    if (e instanceof ApiError) {
      for (const detail of e.details) {
        const key = detail.path?.split('.').pop()
        if (key) formErrors[key] = detail.message
      }
    }
  } finally {
    creating.value = false
  }
}

async function softDelete() {
  if (!deleteTarget.value || deleting.value) return
  deleting.value = true
  try {
    await api.delete(`/goals/${deleteTarget.value.id}`)
    app.notify('目标已移入已删除区域，可随时恢复；版本、执行与验收事实均保留。', 'success')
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
  () => [filters.status, filters.priority, filters.includeDeleted],
  () => void load(),
)

watch(
  () => route.query.new,
  (value) => {
    if (value === '1') {
      openCreate()
      void router.replace({ query: {} })
    }
  },
  { immediate: true },
)

onMounted(() => void load())
</script>

<template>
  <div class="page goals-page">
    <header class="page-header">
      <div class="page-heading">
        <p class="eyebrow">Goals / 目标</p>
        <h1 class="page-title">你想实现什么？</h1>
        <p class="page-subtitle">目标是组织方向的地方。目标进度只看阶段验收；无阶段目标则展示必要任务与独立验收状态。</p>
      </div>
      <button type="button" class="btn btn-accent btn-lg" @click="openCreate">
        <Plus :size="19" aria-hidden="true" />创建目标
      </button>
    </header>

    <section class="goals-summary">
      <div class="summary-copy">
        <span class="summary-number">{{ total }}</span>
        <div>
          <strong>{{ hasFilters ? '个符合条件的目标' : '个目标' }}</strong>
          <p>{{ activeCount }} 个进行中 · 创建目标时会同步建立正式 V1 与 Working Plan</p>
        </div>
      </div>
      <div class="filter-bar goals-filter" role="search" aria-label="筛选目标">
        <div class="field keyword-field">
          <label class="label" for="goal-search">关键词</label>
          <div class="input-with-icon">
            <Search :size="16" aria-hidden="true" />
            <input id="goal-search" v-model="filters.keyword" class="input" placeholder="名称或描述" @keyup.enter="load" />
          </div>
        </div>
        <div class="field">
          <label class="label" for="goal-status-filter">生命周期</label>
          <select id="goal-status-filter" v-model="filters.status" class="select">
            <option value="">全部状态</option>
            <option v-for="status in GOAL_STATUSES" :key="status" :value="status">{{ goalStatusLabel(status) }}</option>
          </select>
        </div>
        <div class="field">
          <label class="label" for="goal-priority-filter">优先级</label>
          <select id="goal-priority-filter" v-model="filters.priority" class="select">
            <option value="">全部优先级</option>
            <option v-for="priority in PRIORITIES" :key="priority" :value="priority">{{ priorityLabel(priority) }}</option>
          </select>
        </div>
        <label class="checkbox filter-check">
          <input v-model="filters.includeDeleted" type="checkbox" />
          包含已删除
        </label>
        <button type="button" class="btn btn-primary" @click="load"><Search :size="16" aria-hidden="true" />筛选</button>
        <button v-if="hasFilters" type="button" class="btn btn-ghost" @click="clearFilters">清除</button>
      </div>
    </section>

    <ErrorBlock v-if="error" :message="error" @retry="load" />
    <section v-else-if="loading" class="card card-pad"><LoadingBlock :rows="5" label="正在读取目标" /></section>
    <section v-else-if="items.length === 0" class="card">
      <EmptyState
        :title="hasFilters ? '没有符合条件的目标' : '还没有目标'"
        :description="hasFilters ? '尝试调整关键词或筛选条件，或者清除筛选查看全部目标。' : '从一件真正想实现的事情开始。写下预期结果与完成标准，系统会为你建立正式计划 V1。'"
      >
        <button v-if="hasFilters" type="button" class="btn btn-secondary" @click="clearFilters">清除筛选</button>
        <button v-else type="button" class="btn btn-accent" @click="openCreate"><Plus :size="17" aria-hidden="true" />创建第一个目标</button>
      </EmptyState>
    </section>

    <section v-else class="goals-grid" aria-label="目标列表">
      <article v-for="goal in items" :key="goal.id" class="goal-card card" :class="{ deleted: goal.deletedAt }">
        <div class="goal-card-top">
          <div class="badge-row">
            <StatusBadge :status="goal.status" :label="goalStatusLabel(goal.status)" />
            <span class="badge badge-neutral">{{ priorityLabel(goal.priority) }}优先级</span>
            <span v-if="goal.deletedAt" class="badge badge-danger">已删除 · 可恢复</span>
          </div>
          <span v-if="!goal.deletedAt" class="goal-menu">
            <button
              type="button"
              class="icon-button danger-hover"
              :aria-label="`软删除目标 ${goal.title}`"
              title="软删除目标"
              @click="deleteTarget = goal"
            >
              <Trash2 :size="17" aria-hidden="true" />
            </button>
          </span>
        </div>

        <RouterLink v-if="!goal.deletedAt" :to="`/goals/${goal.id}`" class="goal-card-link">
          <div class="goal-icon" aria-hidden="true"><Target :size="23" /></div>
          <h2>{{ goal.title }}</h2>
          <p class="goal-desc">{{ truncate(goal.description || goal.expectedResult, 130) }}</p>
        </RouterLink>
        <div v-else class="goal-card-link">
          <div class="goal-icon" aria-hidden="true"><Target :size="23" /></div>
          <h2>{{ goal.title }}</h2>
          <p class="goal-desc">{{ truncate(goal.description || goal.expectedResult, 130) }}</p>
        </div>

        <div class="goal-facts">
          <div v-if="goal.startDate || goal.dueDate" class="fact">
            <CalendarRange :size="16" aria-hidden="true" />
            <span>{{ goal.startDate ? formatDate(goal.startDate) : '未设置开始' }} → {{ goal.dueDate ? formatDate(goal.dueDate) : '未设置截止' }}</span>
          </div>
          <div v-if="goal.hasPhases" class="phase-progress">
            <div class="row between">
              <span class="tiny muted">阶段验收推进</span>
              <strong class="small">{{ goal.acceptedPhaseCount }} / {{ goal.phaseCount }} 个阶段已通过</strong>
            </div>
            <div class="phase-pips" :aria-label="`${goal.acceptedPhaseCount} / ${goal.phaseCount} 个阶段已通过`">
              <span
                v-for="index in goal.phaseCount"
                :key="index"
                class="phase-pip"
                :class="{ accepted: index <= goal.acceptedPhaseCount }"
              />
            </div>
            <p v-if="goal.currentPhase" class="current-phase">
              当前阶段 · {{ goal.currentPhase.name }}（{{ phaseStatusLabel(goal.currentPhase.status) }}）
            </p>
          </div>
          <div v-else class="no-phase">
            <FolderKanban :size="16" aria-hidden="true" />
            <span>无阶段目标 · {{ goal.completedTaskCount }} / {{ goal.taskCount }} 项必要任务已完成</span>
          </div>
        </div>

        <div class="goal-card-footer">
          <span class="tiny muted">更新于 {{ formatDateTime(goal.updatedAt) }}</span>
          <div v-if="goal.deletedAt" class="row">
            <button
              type="button"
              class="btn btn-secondary btn-sm"
              :disabled="restoringId === goal.id"
              @click="restoreGoal(goal)"
            >
              <LoaderCircle v-if="restoringId === goal.id" :size="15" class="spin" aria-hidden="true" />
              <RotateCcw v-else :size="15" aria-hidden="true" />恢复目标
            </button>
          </div>
          <RouterLink v-else :to="`/goals/${goal.id}`" class="text-link">打开目标<ArrowRight :size="15" aria-hidden="true" /></RouterLink>
        </div>
      </article>
    </section>

    <BaseModal :open="createOpen" title="创建一个新目标" subtitle="创建后自动生成正式版本 V1 和对应 Working Plan；V1 可以先只有目标定义。" size="lg" @close="createOpen = false">
      <form class="create-form" novalidate @submit.prevent="createGoal">
        <div v-if="createError" class="alert alert-danger" role="alert">{{ createError }}</div>
        <div class="form-grid">
          <div class="field span-2">
            <label class="label" for="goal-title">目标名称<span class="required-mark">必填</span></label>
            <input id="goal-title" v-model="form.title" class="input" maxlength="200" placeholder="例如：通过上海事业单位考试" :aria-invalid="Boolean(formErrors.title)" />
            <p v-if="formErrors.title" class="error-text" role="alert">{{ formErrors.title }}</p>
          </div>
          <div class="field span-2">
            <label class="label" for="goal-description">描述<span class="required-mark">选填</span></label>
            <textarea id="goal-description" v-model="form.description" class="textarea textarea-sm" maxlength="5000" placeholder="补充这个目标的背景与范围。" />
          </div>
          <div class="field span-2">
            <label class="label" for="goal-expected">预期结果<span class="required-mark">必填</span></label>
            <textarea id="goal-expected" v-model="form.expectedResult" class="textarea textarea-sm" maxlength="5000" placeholder="最终要实现什么？写成一个可以观察到的结果。" :aria-invalid="Boolean(formErrors.expectedResult)" />
            <p v-if="formErrors.expectedResult" class="error-text" role="alert">{{ formErrors.expectedResult }}</p>
          </div>
          <div class="field span-2">
            <label class="label" for="goal-criteria">整体完成标准<span class="required-mark">必填</span></label>
            <textarea id="goal-criteria" v-model="form.criteriaText" class="textarea" maxlength="4000" placeholder="每行一条可检查的完成标准，例如：&#10;完成所有科目并达到合格分数&#10;形成完整的复习笔记" :aria-invalid="Boolean(formErrors.completionCriteria)" />
            <p class="help">每行一条。验收时需要提供与这些标准对应的可检查证据。</p>
            <p v-if="formErrors.completionCriteria" class="error-text" role="alert">{{ formErrors.completionCriteria }}</p>
          </div>
          <div class="field">
            <label class="label" for="goal-start">正式开始日期<span class="required-mark">选填</span></label>
            <input id="goal-start" v-model="form.startDate" class="input" type="date" />
          </div>
          <div class="field">
            <label class="label" for="goal-due">正式截止承诺<span class="required-mark">选填</span></label>
            <input id="goal-due" v-model="form.dueDate" class="input" type="date" :aria-invalid="Boolean(formErrors.dueDate)" />
            <p v-if="formErrors.dueDate" class="error-text" role="alert">{{ formErrors.dueDate }}</p>
          </div>
          <div class="field">
            <label class="label" for="goal-priority">日常优先级</label>
            <select id="goal-priority" v-model="form.priority" class="select">
              <option v-for="priority in PRIORITIES" :key="priority" :value="priority">{{ priorityLabel(priority) }}</option>
            </select>
            <p class="help">优先级属于运行时数据，不会进入正式计划快照。</p>
          </div>
        </div>
      </form>
      <template #footer>
        <button type="button" class="btn btn-secondary" :disabled="creating" @click="createOpen = false">取消</button>
        <button type="button" class="btn btn-accent" :disabled="creating" :aria-busy="creating" @click="createGoal">
          <LoaderCircle v-if="creating" :size="17" class="spin" aria-hidden="true" />
          <CirclePlus v-else :size="17" aria-hidden="true" />创建目标与 V1
        </button>
      </template>
    </BaseModal>

    <ConfirmDialog
      :open="Boolean(deleteTarget)"
      title="软删除这个目标？"
      :message="deleteTarget ? `将软删除「${deleteTarget.title}」。\n目标会从默认列表隐藏，但不会被物理删除：Working Plan、正式版本、执行记录、反馈和验收事实全部保留，可随时恢复。` : ''"
      confirm-label="软删除目标"
      tone="danger"
      :loading="deleting"
      @cancel="deleteTarget = null"
      @confirm="softDelete"
    />
  </div>
</template>

<style scoped>
.goals-summary {
  display: flex;
  flex-direction: column;
  gap: 1rem;
}

.summary-copy {
  display: flex;
  align-items: center;
  gap: 0.9rem;
}

.summary-number {
  display: grid;
  place-items: center;
  width: 52px;
  height: 52px;
  border-radius: 15px;
  background: var(--color-primary-dark);
  color: #fff;
  font-size: 1.45rem;
  font-weight: 700;
}

.summary-copy strong {
  display: block;
  font-size: 0.95rem;
  color: var(--color-primary-dark);
}

.summary-copy p {
  margin: 0.15rem 0 0;
  font-size: 0.8rem;
  color: var(--color-muted-foreground);
}

.goals-filter {
  align-items: flex-end;
}

.goals-filter .keyword-field {
  flex: 1.5 1 14rem;
}

.goals-filter .field {
  flex: 0.7 1 9rem;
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

.filter-check {
  min-height: 44px;
  padding: 0 0.25rem;
  white-space: nowrap;
  font-size: 0.85rem;
}

.goals-grid {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 1rem;
}

.goal-card {
  display: flex;
  flex-direction: column;
  padding: 1.15rem;
  min-width: 0;
  transition: border-color var(--transition);
}

.goal-card:hover {
  border-color: var(--color-border-strong);
}

.goal-card.deleted {
  background: var(--color-surface-soft);
  border-style: dashed;
}

.goal-card-top {
  display: flex;
  justify-content: space-between;
  align-items: flex-start;
  gap: 0.5rem;
  min-height: 44px;
}

.danger-hover {
  color: var(--color-muted-foreground);
  border-color: transparent;
  background: transparent;
}

.danger-hover:hover {
  color: var(--color-destructive);
  border-color: #edb3b3;
  background: var(--color-destructive-soft);
}

.goal-card-link {
  display: block;
  color: inherit;
  margin-top: 0.6rem;
}

.goal-card-link:hover {
  text-decoration: none;
}

.goal-icon {
  display: grid;
  place-items: center;
  width: 46px;
  height: 46px;
  margin-bottom: 0.8rem;
  border-radius: 14px;
  color: var(--color-primary-strong);
  background: var(--color-primary-soft);
}

.goal-card h2 {
  margin: 0;
  font-size: 1.16rem;
  color: var(--color-primary-dark);
  text-wrap: balance;
}

.goal-card-link:hover h2 {
  color: var(--color-primary-strong);
}

.goal-desc {
  margin: 0.5rem 0 0;
  min-height: 2.8em;
  font-size: 0.86rem;
  line-height: 1.55;
  color: var(--color-muted-foreground);
}

.goal-facts {
  display: flex;
  flex-direction: column;
  gap: 0.65rem;
  margin-top: 1rem;
  padding-top: 0.9rem;
  border-top: 1px solid var(--color-border);
  flex: 1 1 auto;
}

.fact,
.no-phase {
  display: flex;
  align-items: flex-start;
  gap: 0.4rem;
  font-size: 0.8rem;
  color: var(--color-muted-foreground);
}

.fact svg,
.no-phase svg {
  flex: 0 0 auto;
  margin-top: 2px;
  color: var(--color-primary-strong);
}

.phase-pips {
  display: flex;
  gap: 0.28rem;
  margin: 0.5rem 0 0.35rem;
}

.phase-pip {
  height: 7px;
  flex: 1 1 0;
  min-width: 8px;
  border-radius: 999px;
  background: var(--color-muted);
}

.phase-pip.accepted {
  background: var(--color-primary);
}

.current-phase {
  margin: 0;
  font-size: 0.78rem;
  color: var(--color-muted-foreground);
}

.goal-card-footer {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 0.75rem;
  margin-top: 1rem;
  padding-top: 0.8rem;
  border-top: 1px solid var(--color-border);
}

.spin {
  animation: spin 0.8s linear infinite;
}

@keyframes spin {
  to {
    transform: rotate(360deg);
  }
}

@media (max-width: 1150px) {
  .goals-grid {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
}

@media (max-width: 720px) {
  .goals-grid {
    grid-template-columns: minmax(0, 1fr);
  }

  .goal-desc {
    min-height: 0;
  }
}
</style>

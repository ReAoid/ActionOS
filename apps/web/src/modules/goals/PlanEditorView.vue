<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue'
import { onBeforeRouteLeave, RouterLink, useRoute, useRouter } from 'vue-router'
import {
  ArrowDown,
  ArrowLeft,
  ArrowUp,
  Download,
  FileCheck2,
  GitCommitHorizontal,
  History,
  Layers3,
  LoaderCircle,
  Network,
  Plus,
  RefreshCw,
  RotateCcw,
  Save,
  ShieldAlert,
  Trash2,
  Undo2,
} from 'lucide-vue-next'
import type { WorkingPlan } from '@actionos/schemas'
import { api, ApiError, errorMessage } from '../../shared/api/client'
import type { GoalOverview, PlanDiff, PlanValidation, Workspace } from '../../shared/api/types'
import BaseModal from '../../shared/components/BaseModal.vue'
import ConfirmDialog from '../../shared/components/ConfirmDialog.vue'
import ErrorBlock from '../../shared/components/ErrorBlock.vue'
import LoadingBlock from '../../shared/components/LoadingBlock.vue'
import StatusBadge from '../../shared/components/StatusBadge.vue'
import { useAppStore } from '../../stores/app'
import { formatDateTime, phaseStatusLabel } from '../../shared/utils/format'

const route = useRoute()
const router = useRouter()
const app = useAppStore()
const goalId = computed(() => String(route.params.goalId))
const preferredReopenId = computed(() => (typeof route.query.reopen === 'string' ? route.query.reopen : ''))

const loading = ref(true)
const error = ref('')
const overview = ref<GoalOverview | null>(null)
const workspace = ref<Workspace | null>(null)
const plan = ref<WorkingPlan | null>(null)
const savedSnapshot = ref('')
const dirty = ref(false)
const saving = ref(false)
const lastSavedAt = ref('')
const saveError = ref('')
const conflict = ref(false)
const validation = ref<PlanValidation | null>(null)
const diff = ref<PlanDiff | null>(null)
const requiredReopenPhaseIds = ref<string[]>([])
const validating = ref(false)
const hydrating = ref(false)
const autoSaveTimer = ref<number | null>(null)
const undoTimer = ref<number | null>(null)
const undoStack = ref<string[]>([])
const undoBaseline = ref('')
const openTaskIds = reactive<Record<string, boolean>>({})
const expandedPhaseIds = reactive<Record<string, boolean>>({})

const commitOpen = ref(false)
const commitReason = ref('')
const commitReopenIds = ref<string[]>([])
const commitError = ref('')
const committing = ref(false)

const confirmDialog = ref<null | { title: string; message: string; label: string; tone: 'primary' | 'danger'; action: () => Promise<void> | void }>(null)
const confirmBusy = ref(false)

const acceptedPhases = computed(() => overview.value?.phases.filter((phase) => phase.status === 'ACCEPTED') ?? [])
const draftStateLabel = computed(() => {
  if (saving.value) return '正在保存草稿…'
  if (conflict.value) return '版本冲突 · 编辑仍保留在本地'
  if (dirty.value) return '存在尚未保存的修改'
  if (lastSavedAt.value) return `草稿已保存 · ${formatDateTime(lastSavedAt.value)}`
  return '与已保存草稿一致'
})
const currentBaseLabel = computed(() => {
  const number = overview.value?.headVersion?.versionNumber
  return number ? `V${number}` : '当前正式版本'
})
const allErrors = computed(() => validation.value?.errors ?? [])
const allWarnings = computed(() => validation.value?.warnings ?? [])
const allConfirmations = computed(() => validation.value?.requiredConfirmations ?? [])
const selectedPreferredPhase = computed(() => acceptedPhases.value.find((phase) => phase.id === preferredReopenId.value) ?? null)

function deepClone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T
}

function normalizePlan(value: WorkingPlan): WorkingPlan {
  return {
    goal: value.goal,
    phases: [...value.phases].sort((a, b) => a.sequence - b.sequence),
    tasks: value.tasks,
    taskDependencies: [...value.taskDependencies].sort((a, b) =>
      `${a.taskId}::${a.dependsOnTaskId}`.localeCompare(`${b.taskId}::${b.dependsOnTaskId}`),
    ),
    environmentRelations: [...value.environmentRelations].sort((a, b) =>
      `${a.taskId}::${a.environmentId}`.localeCompare(`${b.taskId}::${b.environmentId}`),
    ),
  }
}

function serializePlan(value: WorkingPlan | null): string {
  return value ? JSON.stringify(normalizePlan(value)) : ''
}

function newDraftId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') return crypto.randomUUID()
  return `draft-${Date.now()}-${Math.random().toString(36).slice(2)}`
}

function splitLines(event: Event): string[] {
  const value = (event.target as HTMLTextAreaElement).value
  return value
    .split('\n')
    .map((line) => line.replace(/^[-*]\s*/, '').trim())
    .filter(Boolean)
}

function dateOrNull(event: Event): string | null {
  const value = (event.target as HTMLInputElement).value
  return value || null
}

function taskTitle(taskId: string): string {
  return plan.value?.tasks.find((task) => task.id === taskId)?.title ?? '未知任务'
}

function phaseName(phaseId: string | null | undefined): string {
  if (!phaseId) return '无阶段'
  return plan.value?.phases.find((phase) => phase.id === phaseId)?.name ?? '未知阶段'
}

function phaseOverview(phaseId: string) {
  return overview.value?.phases.find((phase) => phase.id === phaseId) ?? null
}

function phaseOverviewLabel(phaseId: string): string {
  const value = phaseOverview(phaseId)
  return value ? phaseStatusLabel(value.status) : ''
}

function phaseOverviewTaskLabel(phaseId: string): string {
  const value = phaseOverview(phaseId)
  return value ? phaseStatusLabel(value.status) : ''
}

function isTaskOpen(taskId: string): boolean {
  return openTaskIds[taskId] !== false
}

function onTaskToggle(taskId: string, event: Event) {
  const element = event.target as HTMLDetailsElement
  openTaskIds[taskId] = element.open
}

function isPhaseOpen(phaseId: string): boolean {
  return expandedPhaseIds[phaseId] !== false
}

function onPhaseToggle(phaseId: string, event: Event) {
  const element = event.target as HTMLDetailsElement
  expandedPhaseIds[phaseId] = element.open
}

async function load() {
  loading.value = true
  error.value = ''
  try {
    const [workspaceResult, overviewResult] = await Promise.all([
      api.get<Workspace>(`/goals/${goalId.value}/working-plan`),
      api.get<GoalOverview>(`/goals/${goalId.value}/overview`),
    ])
    overview.value = overviewResult.data
    workspace.value = workspaceResult.data
    plan.value = deepClone(workspaceResult.data.plan)
    savedSnapshot.value = serializePlan(plan.value)
    undoBaseline.value = savedSnapshot.value
    undoStack.value = []
    dirty.value = false
    conflict.value = false
    saveError.value = ''
    validation.value = null
    lastSavedAt.value = workspaceResult.data.updatedAt
    for (const task of plan.value.tasks) openTaskIds[task.id] = false
    for (const phase of plan.value.phases) {
      const current = overviewResult.data.phases.find((item) => item.id === phase.id)
      expandedPhaseIds[phase.id] = current?.status !== 'ACCEPTED'
    }
    await fetchDiff()
  } catch (e) {
    error.value = errorMessage(e)
  } finally {
    loading.value = false
  }
}

async function fetchDiff() {
  try {
    const result = await api.get<any>(`/goals/${goalId.value}/working-plan/diff`)
    diff.value = result.data
    requiredReopenPhaseIds.value = result.data.requiredReopenPhaseIds ?? []
  } catch {
    // The editor remains usable even when a supplementary diff refresh fails.
  }
}

function markChanged() {
  if (!plan.value) return
  dirty.value = serializePlan(plan.value) !== savedSnapshot.value
  if (dirty.value && !conflict.value) scheduleAutoSave(1200)
}

function scheduleAutoSave(delay = 1200) {
  if (autoSaveTimer.value) window.clearTimeout(autoSaveTimer.value)
  autoSaveTimer.value = window.setTimeout(() => {
    if (saving.value) {
      scheduleAutoSave(600)
      return
    }
    if (dirty.value && !conflict.value) void saveDraft(false)
  }, delay)
}

async function saveDraft(manual = true): Promise<boolean> {
  if (!plan.value || !workspace.value || saving.value) return false
  if (autoSaveTimer.value) {
    window.clearTimeout(autoSaveTimer.value)
    autoSaveTimer.value = null
  }
  saving.value = true
  saveError.value = ''
  const sentSnapshot = serializePlan(plan.value)
  try {
    const result = await api.put<Workspace>(
      `/goals/${goalId.value}/working-plan`,
      {
        baseVersionId: workspace.value.baseVersionId,
        expectedRevision: workspace.value.revision,
        plan: normalizePlan(deepClone(plan.value)),
      },
      { headers: { 'If-Match': workspace.value.etag } },
    )
    workspace.value = result.data
    lastSavedAt.value = result.data.updatedAt
    savedSnapshot.value = serializePlan(result.data.plan)
    conflict.value = false
    if (serializePlan(plan.value) === sentSnapshot) {
      plan.value = deepClone(result.data.plan)
      dirty.value = false
      validation.value = null
    } else {
      dirty.value = serializePlan(plan.value) !== savedSnapshot.value
    }
    await fetchDiff()
    if (manual) app.notify('Working Plan 草稿已保存；正式版本 HEAD 没有改变。', 'success')
    if (dirty.value) scheduleAutoSave(900)
    return true
  } catch (e) {
    saveError.value = errorMessage(e)
    if (e instanceof ApiError && e.code === 'VERSION_CONFLICT') {
      conflict.value = true
      app.notify('Working Plan 或正式版本已变化。你的本地编辑仍保留，请重新审阅后再继续。', 'error', true)
    } else if (manual) {
      app.notify(saveError.value, 'error')
    }
    return false
  } finally {
    saving.value = false
  }
}

function undo() {
  const previous = undoStack.value.pop()
  if (!previous || !plan.value) {
    app.notify('没有可以撤销的本地编辑步骤。输入框内的文字也可以使用浏览器自带的 Ctrl+Z。', 'info')
    return
  }
  hydrating.value = true
  plan.value = deepClone(JSON.parse(previous) as WorkingPlan)
  undoBaseline.value = previous
  void nextTick(() => {
    hydrating.value = false
    markChanged()
  })
}

function isEditableTarget(target: EventTarget | null): boolean {
  const element = target as HTMLElement | null
  if (!element) return false
  const tag = element.tagName
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true
  return element.isContentEditable
}

function onGlobalKeydown(event: KeyboardEvent) {
  if (!(event.ctrlKey || event.metaKey) || event.shiftKey || event.altKey) return
  if (event.key.toLowerCase() !== 'z') return
  // Inside text fields keep the browser's native text undo; outside them Ctrl/Cmd+Z
  // undoes the last local Working Plan editing step.
  if (isEditableTarget(event.target)) return
  if (!plan.value || loading.value || confirmDialog.value || commitOpen.value) return
  event.preventDefault()
  undo()
}

function addPhase() {
  if (!plan.value) return
  const phase = {
    id: newDraftId(),
    goalId: goalId.value,
    name: `新阶段 ${plan.value.phases.length + 1}`,
    description: '',
    expectedResult: '请填写这个阶段要达成的预期成果',
    acceptanceCriteria: ['请填写阶段验收标准'],
    requiredEvidence: [],
    sequence: plan.value.phases.length + 1,
  }
  plan.value.phases.push(phase)
  expandedPhaseIds[phase.id] = true
  markChanged()
  void nextTick(() => document.getElementById(`phase-edit-${phase.id}`)?.scrollIntoView({ behavior: 'smooth', block: 'center' }))
}

function movePhase(index: number, direction: -1 | 1) {
  if (!plan.value) return
  const target = index + direction
  if (target < 0 || target >= plan.value.phases.length) return
  const list = [...plan.value.phases].sort((a, b) => a.sequence - b.sequence)
  ;[list[index], list[target]] = [list[target]!, list[index]!]
  list.forEach((phase, order) => {
    phase.sequence = order + 1
  })
  plan.value.phases = list
  markChanged()
}

function removePhase(index: number) {
  if (!plan.value) return
  const phase = plan.value.phases[index]
  if (!phase) return
  const assigned = plan.value.tasks.filter((task) => task.phaseId === phase.id)
  const execute = () => {
    if (!plan.value) return
    plan.value.tasks.forEach((task) => {
      if (task.phaseId === phase.id) task.phaseId = null
    })
    plan.value.phases = plan.value.phases.filter((item) => item.id !== phase.id)
    plan.value.phases.sort((a, b) => a.sequence - b.sequence).forEach((item, order) => {
      item.sequence = order + 1
    })
    markChanged()
  }
  if (assigned.length > 0) {
    confirmDialog.value = {
      title: '移除这个阶段？',
      message: `阶段「${phase.name}」目前关联 ${assigned.length} 个任务。\n移除阶段后，这些任务仍保留在 Working Plan 中，但归属会变为「无阶段」。此操作只修改草稿，仍需你正式提交后才会影响正式计划；提交前可以撤销。`,
      label: '从草稿中移除阶段',
      tone: 'danger',
      action: execute,
    }
  } else {
    execute()
  }
}

function addTask() {
  if (!plan.value) return
  const phase = [...plan.value.phases].sort((a, b) => a.sequence - b.sequence)[0]
  const task = {
    id: newDraftId(),
    goalId: goalId.value,
    phaseId: phase?.id ?? null,
    title: `新任务 ${plan.value.tasks.length + 1}`,
    description: '',
    completionCriteria: ['请填写任务整体完成标准'],
    execution30: '请填写达到 30% 的最小有效执行标准',
    execution60: '请填写达到 60% 的正常执行标准',
    execution100: '请填写达到 100% 的拓展执行标准',
  }
  plan.value.tasks.push(task)
  openTaskIds[task.id] = true
  markChanged()
  void nextTick(() => document.getElementById(`task-edit-${task.id}`)?.scrollIntoView({ behavior: 'smooth', block: 'center' }))
}

function removeTask(index: number) {
  if (!plan.value) return
  const task = plan.value.tasks[index]
  if (!task) return
  plan.value.tasks.splice(index, 1)
  plan.value.taskDependencies = plan.value.taskDependencies.filter(
    (item) => item.taskId !== task.id && item.dependsOnTaskId !== task.id,
  )
  plan.value.environmentRelations = plan.value.environmentRelations.filter((item) => item.taskId !== task.id)
  markChanged()
}

function addDependency() {
  if (!plan.value) return
  const tasks = plan.value.tasks
  if (tasks.length < 2) {
    app.notify('至少需要两个任务，才能添加任务前置依赖。', 'info')
    return
  }
  for (const task of tasks) {
    for (const predecessor of tasks) {
      if (task.id === predecessor.id) continue
      const exists = plan.value.taskDependencies.some(
        (item) => item.taskId === task.id && item.dependsOnTaskId === predecessor.id,
      )
      if (!exists) {
        plan.value.taskDependencies.push({ taskId: task.id, dependsOnTaskId: predecessor.id })
        markChanged()
        return
      }
    }
  }
  app.notify('所有任务对之间都已经存在依赖，不能重复添加。', 'info')
}

function removeDependency(index: number) {
  if (!plan.value) return
  plan.value.taskDependencies.splice(index, 1)
  markChanged()
}

async function runValidation(showToast = true): Promise<PlanValidation | null> {
  if (!plan.value || !workspace.value || validating.value) return validation.value
  validating.value = true
  try {
    const result = await api.post<PlanValidation>(`/goals/${goalId.value}/working-plan/validate`, {
      baseVersionId: workspace.value.baseVersionId,
      plan: normalizePlan(deepClone(plan.value)),
    })
    validation.value = result.data
    diff.value = result.data.diff
    requiredReopenPhaseIds.value = result.data.requiredConfirmations
      .map((item) => item.phaseId)
      .filter((value): value is string => Boolean(value))
    if (showToast) {
      if (result.data.valid) app.notify('Working Plan 校验通过。仍请审阅差异后再正式提交。', 'success')
      else app.notify(`校验未通过：发现 ${result.data.errors.length} 个阻断问题。`, 'error')
    }
    return result.data
  } catch (e) {
    app.notify(errorMessage(e), 'error')
    return null
  } finally {
    validating.value = false
  }
}

async function prepareCommit() {
  if (!plan.value || !workspace.value || validating.value) return
  const result = await runValidation(false)
  if (!result) return
  if (!result.valid) {
    app.notify('Working Plan 尚未通过校验，请先修正阻断问题。', 'error')
    return
  }
  if (dirty.value) {
    const saved = await saveDraft(false)
    if (!saved) return
  }
  await fetchDiff()
  if (!diff.value?.summary.hasChanges && acceptedPhases.value.every((phase) => phase.id !== preferredReopenId.value)) {
    app.notify('Working Plan 与当前正式版本一致，没有可正式提交的变更。', 'info')
    return
  }
  commitReason.value = ''
  commitError.value = ''
  const initial = new Set<string>(requiredReopenPhaseIds.value)
  if (selectedPreferredPhase.value) initial.add(selectedPreferredPhase.value.id)
  commitReopenIds.value = [...initial]
  commitOpen.value = true
}

async function submitCommit() {
  if (!workspace.value || committing.value) return
  commitError.value = ''
  if (!commitReason.value.trim()) {
    commitError.value = '请填写变更理由。'
    return
  }
  const missing = requiredReopenPhaseIds.value.filter((id) => !commitReopenIds.value.includes(id))
  if (missing.length > 0) {
    commitError.value = '本次修改了已验收阶段的正式定义，必须勾选重新打开所有受影响阶段。'
    return
  }
  committing.value = true
  try {
    await api.post<any>(
      `/goals/${goalId.value}/working-plan/commit`,
      {
        baseVersionId: workspace.value.baseVersionId,
        changeReason: commitReason.value.trim(),
        reopenPhaseIds: commitReopenIds.value,
      },
    )
    commitOpen.value = false
    dirty.value = false
    app.notify('正式计划已提交，新版本已生成。运行时状态与历史执行、验收事实保持不变。', 'success')
    await router.push(`/goals/${goalId.value}`)
  } catch (e) {
    commitError.value = errorMessage(e)
    if (e instanceof ApiError && e.code === 'VERSION_CONFLICT') {
      conflict.value = true
      app.notify('正式版本已变化。你的编辑和提交理由仍保留，请重新审阅最新版本。', 'error', true)
    }
  } finally {
    committing.value = false
  }
}

function askDiscard() {
  confirmDialog.value = {
    title: '放弃全部未提交修改？',
    message: '这会用当前正式 HEAD 快照覆盖 Working Plan，只丢弃未提交草稿。\n不会改变正式版本 HEAD，不会删除版本历史，也不会改动任何运行时状态、执行记录、反馈或验收事实。',
    label: '放弃草稿并恢复 HEAD',
    tone: 'danger',
    action: async () => {
      if (!workspace.value || !overview.value?.headVersion) return
      try {
        await api.post(`/goals/${goalId.value}/working-plan/restore`, {
          sourceVersionId: overview.value.headVersion.id,
          baseVersionId: workspace.value.baseVersionId,
        })
        app.notify('未提交草稿已丢弃，Working Plan 已与当前正式 HEAD 对齐。', 'success')
        await load()
      } catch (e) {
        app.notify(errorMessage(e), 'error')
        if (e instanceof ApiError && e.code === 'VERSION_CONFLICT') conflict.value = true
      }
    },
  }
}

function askReload() {
  confirmDialog.value = {
    title: '加载服务器上的最新工作区？',
    message: '当前页面中尚未保存的本地编辑将被丢弃。正式版本、历史版本和执行事实不受影响。\n如果希望保留本地内容，请先取消并使用「下载本地草稿」。',
    label: '加载最新工作区',
    tone: 'danger',
    action: () => load(),
  }
}

async function runConfirm() {
  if (!confirmDialog.value || confirmBusy.value) return
  confirmBusy.value = true
  try {
    await confirmDialog.value.action()
    confirmDialog.value = null
  } finally {
    confirmBusy.value = false
  }
}

function downloadLocalDraft() {
  if (!plan.value) return
  const blob = new Blob([JSON.stringify(normalizePlan(plan.value), null, 2)], { type: 'application/json' })
  const url = URL.createObjectURL(blob)
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = `actionos-working-plan-draft-${goalId.value}.json`
  document.body.appendChild(anchor)
  anchor.click()
  anchor.remove()
  URL.revokeObjectURL(url)
  app.notify('本地草稿已下载为 JSON 文件。它只是本地备份，不会自动应用。', 'info')
}

function beforeUnload(event: BeforeUnloadEvent) {
  if (dirty.value) {
    event.preventDefault()
    event.returnValue = ''
  }
}

onBeforeRouteLeave(() => {
  if (dirty.value && !conflict.value) {
    return window.confirm('Working Plan 还有未保存的修改，确定离开这个页面吗？')
  }
  return true
})

watch(
  plan,
  () => {
    if (hydrating.value || !plan.value) return
    markChanged()
    if (undoTimer.value) window.clearTimeout(undoTimer.value)
    undoTimer.value = window.setTimeout(() => {
      if (!plan.value) return
      const current = serializePlan(plan.value)
      if (current !== undoBaseline.value) {
        undoStack.value.push(undoBaseline.value)
        if (undoStack.value.length > 30) undoStack.value.shift()
        undoBaseline.value = current
      }
    }, 450)
  },
  { deep: true },
)

watch(
  () => route.params.goalId,
  () => void load(),
)

onMounted(() => {
  window.addEventListener('beforeunload', beforeUnload)
  window.addEventListener('keydown', onGlobalKeydown)
  void load()
})
onBeforeUnmount(() => {
  window.removeEventListener('beforeunload', beforeUnload)
  window.removeEventListener('keydown', onGlobalKeydown)
  if (autoSaveTimer.value) window.clearTimeout(autoSaveTimer.value)
  if (undoTimer.value) window.clearTimeout(undoTimer.value)
})
</script>

<template>
  <div class="page plan-editor-page">
    <div class="editor-topline">
      <RouterLink :to="`/goals/${goalId}`" class="back-link"><ArrowLeft :size="16" aria-hidden="true" />返回目标详情</RouterLink>
      <RouterLink :to="`/goals/${goalId}/versions`" class="text-link"><History :size="16" aria-hidden="true" />查看正式版本历史</RouterLink>
    </div>

    <ErrorBlock v-if="error" :message="error" @retry="load" />
    <section v-else-if="loading && !plan" class="card card-pad"><LoadingBlock :rows="6" label="正在读取 Working Plan" /></section>
    <template v-else-if="plan && workspace && overview">
      <header class="page-header">
        <div class="page-heading">
          <p class="eyebrow">Working Plan / 计划工作区</p>
          <h1 class="page-title">编辑「{{ plan.goal.title }}」的正式计划</h1>
          <p class="page-subtitle">这里编辑的是<strong>草稿</strong>，不是正式版本。只有校验通过并由你明确正式提交后，才会生成新的 PlanVersion；运行时状态与历史事实不会被覆盖。</p>
        </div>
        <div class="editor-actions">
          <RouterLink :to="`/goals/${goalId}/review`" class="btn btn-secondary"><Network :size="16" aria-hidden="true" />审查整个 WorkPlan</RouterLink>
          <RouterLink :to="`/goals/${goalId}/ai`" class="btn btn-secondary"><Sparkles :size="16" aria-hidden="true" />AI 辅助</RouterLink>
          <button type="button" class="btn btn-secondary" :disabled="!dirty || saving || conflict" @click="saveDraft(true)">
            <LoaderCircle v-if="saving" :size="16" class="spin" aria-hidden="true" /><Save v-else :size="16" aria-hidden="true" />保存草稿
          </button>
          <button type="button" class="btn btn-ghost" :disabled="undoStack.length === 0" title="撤销上一步本地编辑（Ctrl+Z）" @click="undo"><Undo2 :size="16" aria-hidden="true" />撤销上一步</button>
          <button type="button" class="btn btn-secondary" :disabled="validating" @click="runValidation(true)">
            <LoaderCircle v-if="validating" :size="16" class="spin" aria-hidden="true" /><FileCheck2 v-else :size="16" aria-hidden="true" />校验计划
          </button>
          <button type="button" class="btn btn-primary" :disabled="validating || saving || conflict" @click="prepareCommit"><GitCommitHorizontal :size="17" aria-hidden="true" />审阅并正式提交</button>
        </div>
      </header>

      <div v-if="preferredReopenId" class="alert alert-warning">
        <RotateCcw :size="17" aria-hidden="true" style="vertical-align: -3px; margin-right: 4px" />
        你正在准备重新打开已验收阶段。请先在草稿中调整需要重开的正式定义，校验后点击「审阅并正式提交」，并在提交对话框中明确勾选要重新打开的已验收阶段。当前阶段及后续阶段会先进入 ON_HOLD，等待你之后明确恢复；原验收记录不会删除。
      </div>

      <div class="editor-status-strip">
        <div class="status-item">
          <span class="status-label">基准正式版本</span>
          <strong>{{ currentBaseLabel }}</strong>
          <span class="mono tiny">{{ workspace.baseVersionId.slice(0, 10) }}…</span>
        </div>
        <div class="status-item">
          <span class="status-label">草稿修订</span>
          <strong>revision {{ workspace.revision }}</strong>
          <span class="badge" :class="dirty ? 'badge-warning' : 'badge-success'">{{ dirty ? '存在未提交修改' : '已保存' }}</span>
        </div>
        <div class="status-item grow">
          <span class="status-label">自动保存</span>
          <strong :class="{ 'danger-text': conflict }">{{ draftStateLabel }}</strong>
          <span class="tiny muted">自动保存只保存草稿，绝不会自动正式提交。</span>
        </div>
      </div>

      <div v-if="conflict" class="alert alert-danger conflict-banner" role="alert">
        <div class="row align-start grow">
          <ShieldAlert :size="22" aria-hidden="true" style="flex: 0 0 auto; margin-top: 2px" />
          <div>
            <strong>检测到版本冲突，服务器内容没有被覆盖。</strong>
            <p style="margin: 0.35rem 0 0">你当前的本地编辑仍完整保留在本页面，但自动保存已暂停。请下载本地草稿备份后，重新加载服务器最新工作区/正式版本，审阅差异后再重新应用你的修改。</p>
          </div>
        </div>
        <div class="cluster">
          <button type="button" class="btn btn-sm btn-secondary" @click="downloadLocalDraft"><Download :size="15" aria-hidden="true" />下载本地草稿</button>
          <button type="button" class="btn btn-sm btn-danger-solid" @click="askReload"><RefreshCw :size="15" aria-hidden="true" />加载最新工作区</button>
        </div>
      </div>
      <div v-else-if="saveError" class="alert alert-danger" role="alert">
        草稿尚未保存：{{ saveError }}。你的输入仍保留，可修正后再次保存或校验。
      </div>

      <div class="plan-layout">
        <div class="plan-editor-main stack-lg">
          <section class="card card-pad">
            <div class="section-heading">
              <div>
                <p class="eyebrow" style="margin-bottom: 0.25rem">01 / Goal</p>
                <h2 class="section-title">目标正式定义</h2>
                <p class="section-kicker">这些字段会进入 PlanVersion 快照，不会进入运行时状态。</p>
              </div>
            </div>
            <div class="form-grid">
              <div class="field span-2">
                <label class="label" for="plan-goal-title">目标名称<span class="required-mark">必填</span></label>
                <input id="plan-goal-title" v-model="plan.goal.title" class="input" maxlength="200" />
              </div>
              <div class="field span-2">
                <label class="label" for="plan-goal-description">目标描述<span class="required-mark">选填</span></label>
                <textarea id="plan-goal-description" v-model="plan.goal.description" class="textarea textarea-sm" maxlength="5000" />
              </div>
              <div class="field span-2">
                <label class="label" for="plan-goal-expected">预期结果<span class="required-mark">必填</span></label>
                <textarea id="plan-goal-expected" v-model="plan.goal.expectedResult" class="textarea textarea-sm" maxlength="5000" />
              </div>
              <div class="field span-2">
                <label class="label" for="plan-goal-criteria">整体完成标准<span class="required-mark">必填，每行一条</span></label>
                <textarea
                  id="plan-goal-criteria"
                  class="textarea textarea-sm"
                  :value="plan.goal.completionCriteria.join('\n')"
                  @input="plan.goal.completionCriteria = splitLines($event)"
                />
              </div>
              <div class="field">
                <label class="label" for="plan-goal-start">正式开始日期</label>
                <input id="plan-goal-start" :value="plan.goal.startDate ?? ''" class="input" type="date" @input="plan.goal.startDate = dateOrNull($event)" />
                <button v-if="plan.goal.startDate" type="button" class="text-link tiny" style="align-self: flex-start" @click="plan.goal.startDate = null">清除开始日期</button>
              </div>
              <div class="field">
                <label class="label" for="plan-goal-due">正式截止承诺</label>
                <input id="plan-goal-due" :value="plan.goal.dueDate ?? ''" class="input" type="date" @input="plan.goal.dueDate = dateOrNull($event)" />
                <button v-if="plan.goal.dueDate" type="button" class="text-link tiny" style="align-self: flex-start" @click="plan.goal.dueDate = null">清除截止日期</button>
              </div>
            </div>
          </section>

          <section class="card card-pad">
            <div class="section-heading">
              <div>
                <p class="eyebrow" style="margin-bottom: 0.25rem">02 / Phases</p>
                <h2 class="section-title">阶段</h2>
                <p class="section-kicker">阶段用于组织递进式成果。一个 Goal 可以没有阶段；阶段顺序必须从 1 开始且连续。</p>
              </div>
              <button type="button" class="btn btn-secondary btn-sm" @click="addPhase"><Plus :size="15" aria-hidden="true" />添加阶段</button>
            </div>

            <div v-if="plan.phases.length === 0" class="editor-empty">
              <Layers3 :size="26" aria-hidden="true" />
              <div>
                <strong>这是一个无阶段目标。</strong>
                <p>这完全合法。无阶段目标不会显示虚构的阶段百分比，直接通过必要任务完成情况和独立目标验收推进。</p>
              </div>
            </div>
            <div v-else class="stack">
              <details
                v-for="(phase, index) in plan.phases"
                :key="phase.id"
                :id="`phase-edit-${phase.id}`"
                class="phase-edit-card"
                :open="isPhaseOpen(phase.id)"
                @toggle="onPhaseToggle(phase.id, $event)"
              >
                <summary class="phase-edit-summary">
                  <span class="phase-index">{{ phase.sequence }}</span>
                  <span class="grow">
                    <strong>{{ phase.name || '未命名阶段' }}</strong>
                    <small v-if="phaseOverview(phase.id)">当前状态 · {{ phaseOverviewLabel(phase.id) }}</small>
                    <small v-else>新增阶段 · 正式提交后进入当前计划</small>
                  </span>
                  <span class="tiny muted">展开编辑</span>
                </summary>
                <div class="phase-edit-body">
                  <div class="form-grid">
                    <div class="field">
                      <label class="label" :for="`phase-name-${phase.id}`">阶段名称<span class="required-mark">必填</span></label>
                      <input :id="`phase-name-${phase.id}`" v-model="phase.name" class="input" maxlength="200" />
                    </div>
                    <div class="field">
                      <label class="label" :for="`phase-seq-${phase.id}`">阶段顺序</label>
                      <input :id="`phase-seq-${phase.id}`" class="input" type="number" :value="phase.sequence" disabled />
                      <p class="help">使用上移/下移调整顺序，系统会自动保持连续编号。</p>
                    </div>
                    <div class="field span-2">
                      <label class="label" :for="`phase-desc-${phase.id}`">阶段描述<span class="required-mark">选填</span></label>
                      <textarea :id="`phase-desc-${phase.id}`" v-model="phase.description" class="textarea textarea-sm" maxlength="5000" />
                    </div>
                    <div class="field span-2">
                      <label class="label" :for="`phase-expected-${phase.id}`">预期成果<span class="required-mark">必填</span></label>
                      <textarea :id="`phase-expected-${phase.id}`" v-model="phase.expectedResult" class="textarea textarea-sm" maxlength="5000" />
                    </div>
                    <div class="field">
                      <label class="label" :for="`phase-criteria-${phase.id}`">验收标准<span class="required-mark">每行一条</span></label>
                      <textarea
                        :id="`phase-criteria-${phase.id}`"
                        class="textarea textarea-sm"
                        :value="phase.acceptanceCriteria.join('\n')"
                        @input="phase.acceptanceCriteria = splitLines($event)"
                      />
                    </div>
                    <div class="field">
                      <label class="label" :for="`phase-evidence-${phase.id}`">必需证据<span class="required-mark">每行一条，可空</span></label>
                      <textarea
                        :id="`phase-evidence-${phase.id}`"
                        class="textarea textarea-sm"
                        :value="phase.requiredEvidence.join('\n')"
                        @input="phase.requiredEvidence = splitLines($event)"
                      />
                    </div>
                  </div>
                  <div class="phase-edit-actions">
                    <button type="button" class="btn btn-secondary btn-sm" :disabled="index === 0" @click.prevent="movePhase(index, -1)"><ArrowUp :size="15" aria-hidden="true" />上移</button>
                    <button type="button" class="btn btn-secondary btn-sm" :disabled="index === plan.phases.length - 1" @click.prevent="movePhase(index, 1)"><ArrowDown :size="15" aria-hidden="true" />下移</button>
                    <button type="button" class="btn btn-ghost btn-sm danger-text" @click.prevent="removePhase(index)"><Trash2 :size="15" aria-hidden="true" />从草稿中移除阶段</button>
                    <span class="tiny muted mono" style="margin-left: auto">ID {{ phase.id.slice(0, 12) }}…</span>
                  </div>
                </div>
              </details>
            </div>
          </section>

          <section class="card card-pad">
            <div class="section-heading">
              <div>
                <p class="eyebrow" style="margin-bottom: 0.25rem">03 / Tasks</p>
                <h2 class="section-title">任务正式定义</h2>
                <p class="section-kicker">已有 Task 保持稳定 ID；这里只编辑正式定义，不编辑生命周期、日常优先级、日期或执行事实。</p>
              </div>
              <button type="button" class="btn btn-secondary btn-sm" @click="addTask"><Plus :size="15" aria-hidden="true" />添加任务</button>
            </div>

            <div v-if="plan.tasks.length === 0" class="editor-empty">
              <FileCheck2 :size="26" aria-hidden="true" />
              <div>
                <strong>还没有任务。</strong>
                <p>任务应当尽量拆成当天可以执行、可以验收的最小行动。添加后请写清楚整体完成标准与 30/60/100 三档执行标准。</p>
              </div>
            </div>
            <div v-else class="stack">
              <details
                v-for="(task, index) in plan.tasks"
                :key="task.id"
                :id="`task-edit-${task.id}`"
                class="task-edit-card"
                :open="isTaskOpen(task.id)"
                @toggle="onTaskToggle(task.id, $event)"
              >
                <summary class="task-edit-summary">
                  <span class="task-edit-icon" aria-hidden="true"><FileCheck2 :size="17" /></span>
                  <span class="grow">
                    <strong>{{ task.title || '未命名任务' }}</strong>
                    <small>{{ phaseName(task.phaseId) }}<template v-if="task.phaseId && phaseOverview(task.phaseId)"> · 阶段当前 {{ phaseOverviewTaskLabel(task.phaseId) }}</template></small>
                  </span>
                  <span class="tiny muted">展开编辑</span>
                </summary>
                <div class="task-edit-body">
                  <div class="form-grid">
                    <div class="field span-2">
                      <label class="label" :for="`task-title-${task.id}`">任务名称<span class="required-mark">必填</span></label>
                      <input :id="`task-title-${task.id}`" v-model="task.title" class="input" maxlength="200" />
                    </div>
                    <div class="field">
                      <label class="label" :for="`task-phase-${task.id}`">所属阶段</label>
                      <select :id="`task-phase-${task.id}`" v-model="task.phaseId" class="select">
                        <option :value="null">无阶段（直接属于 Goal）</option>
                        <option v-for="phase in plan.phases" :key="phase.id" :value="phase.id">{{ phase.sequence }} · {{ phase.name }}</option>
                      </select>
                      <p class="help">若选择阶段，必须属于当前 Goal。没有阶段也可以执行。</p>
                    </div>
                    <div class="field">
                      <span class="label">稳定任务身份</span>
                      <div class="id-readonly mono">{{ task.id }}</div>
                      <p class="help">Task ID 在正式版本之间保持稳定，修改定义不会创建新 ID。</p>
                    </div>
                    <div class="field span-2">
                      <label class="label" :for="`task-desc-${task.id}`">任务内容<span class="required-mark">选填</span></label>
                      <textarea :id="`task-desc-${task.id}`" v-model="task.description" class="textarea textarea-sm" maxlength="8000" />
                    </div>
                    <div class="field span-2">
                      <label class="label" :for="`task-criteria-${task.id}`">整体完成标准<span class="required-mark">必填，每行一条</span></label>
                      <textarea
                        :id="`task-criteria-${task.id}`"
                        class="textarea textarea-sm"
                        :value="task.completionCriteria.join('\n')"
                        @input="task.completionCriteria = splitLines($event)"
                      />
                      <p class="help">单次执行 100% 不等于任务整体完成；任务完成必须由你依据这里的标准明确确认。</p>
                    </div>
                    <div class="field">
                      <label class="label" :for="`task-30-${task.id}`">30% · 最小有效执行<span class="required-mark">必填</span></label>
                      <textarea :id="`task-30-${task.id}`" v-model="task.execution30" class="textarea textarea-sm" maxlength="3000" />
                    </div>
                    <div class="field">
                      <label class="label" :for="`task-60-${task.id}`">60% · 正常执行<span class="required-mark">必填</span></label>
                      <textarea :id="`task-60-${task.id}`" v-model="task.execution60" class="textarea textarea-sm" maxlength="3000" />
                    </div>
                    <div class="field span-2">
                      <label class="label" :for="`task-100-${task.id}`">100% · 超额执行<span class="required-mark">必填</span></label>
                      <textarea :id="`task-100-${task.id}`" v-model="task.execution100" class="textarea textarea-sm" maxlength="3000" />
                    </div>
                  </div>
                  <div class="task-edit-actions">
                    <span class="tiny muted">修改任务定义只会影响草稿；正式提交后才成为新版本。</span>
                    <button type="button" class="btn btn-ghost btn-sm danger-text" @click.prevent="removeTask(index)"><Trash2 :size="15" aria-hidden="true" />从草稿中移除任务</button>
                  </div>
                </div>
              </details>
            </div>
          </section>

          <section class="card card-pad">
            <div class="section-heading">
              <div>
                <p class="eyebrow" style="margin-bottom: 0.25rem">04 / Dependencies</p>
                <h2 class="section-title">任务前置依赖</h2>
                <p class="section-kicker">依赖属于正式计划定义。不能依赖自身、重复、跨 Goal 或形成有向环；同一阶段内的明确依赖会给出警告。</p>
              </div>
              <button type="button" class="btn btn-secondary btn-sm" :disabled="plan.tasks.length < 2" @click="addDependency"><Plus :size="15" aria-hidden="true" />添加依赖</button>
            </div>
            <ul v-if="plan.taskDependencies.length" class="list-reset stack-sm">
              <li v-for="(dependency, index) in plan.taskDependencies" :key="`${dependency.taskId}-${dependency.dependsOnTaskId}-${index}`" class="dependency-row">
                <label class="sr-only" :for="`dep-task-${index}`">需要先完成的任务的后续任务</label>
                <select :id="`dep-task-${index}`" v-model="dependency.taskId" class="select">
                  <option v-for="task in plan.tasks" :key="task.id" :value="task.id">{{ task.title }}</option>
                </select>
                <span class="dep-arrow">依赖</span>
                <label class="sr-only" :for="`dep-pre-${index}`">前置任务</label>
                <select :id="`dep-pre-${index}`" v-model="dependency.dependsOnTaskId" class="select">
                  <option v-for="task in plan.tasks" :key="task.id" :value="task.id">{{ task.title }}</option>
                </select>
                <button type="button" class="icon-button danger-hover" :aria-label="`移除依赖 ${taskTitle(dependency.taskId)} 依赖 ${taskTitle(dependency.dependsOnTaskId)}`" @click="removeDependency(index)"><Trash2 :size="16" aria-hidden="true" /></button>
              </li>
            </ul>
            <p v-else class="help">还没有任务前置依赖。只有当前置任务真正未完成时，下游任务才不具备正常执行资格。</p>
          </section>

          <section class="card card-pad">
            <div class="section-heading">
              <div>
                <p class="eyebrow" style="margin-bottom: 0.25rem">05 / Environment</p>
                <h2 class="section-title">正式环境关联</h2>
                <p class="section-kicker">Environment 独立管理属于后续版本；MVP 保留正式计划中的环境关联和快照能力，不提前建设环境 CRUD 页面。</p>
              </div>
            </div>
            <p v-if="plan.environmentRelations.length" class="small">当前计划保留了 {{ plan.environmentRelations.length }} 条环境关联；它们随正式版本快照保存，不因当前环境信息变化而改写历史。</p>
            <p v-else class="help">当前没有环境关联。MVP 不提供独立环境管理入口，因此这里不显示创建环境的功能。</p>
          </section>
        </div>

        <aside class="plan-sidebar stack-lg">
          <section class="card card-pad sidebar-sticky">
            <div class="section-heading" style="margin-bottom: 0.75rem">
              <div><h2 class="section-title">变更摘要</h2><p class="section-kicker">工作区与当前正式 HEAD 的差异。</p></div>
            </div>
            <div v-if="diff" class="diff-summary">
              <div class="diff-stat added"><strong>{{ diff.summary.added }}</strong><span>新增</span></div>
              <div class="diff-stat modified"><strong>{{ diff.summary.modified }}</strong><span>修改</span></div>
              <div class="diff-stat removed"><strong>{{ diff.summary.removed }}</strong><span>移出 / 移除</span></div>
            </div>
            <p v-if="diff && !diff.summary.hasChanges" class="help" style="margin-top: 0.65rem">当前工作区与正式版本一致。</p>
            <ul v-if="diff?.changes.length" class="list-reset diff-list">
              <li v-for="(change, index) in diff.changes.slice(0, 14)" :key="`${change.category}-${change.entityId}-${index}`" class="diff-item">
                <span class="diff-dot" :class="change.category.includes('ADDED') ? 'added' : change.category.includes('REMOVED') ? 'removed' : 'modified'" aria-hidden="true" />
                <div class="grow"><strong>{{ change.title }}</strong><p>{{ change.description }}</p></div>
              </li>
            </ul>
            <p v-if="diff && diff.changes.length > 14" class="tiny muted">还有 {{ diff.changes.length - 14 }} 项差异，正式提交前可在提交摘要中查看完整内容。</p>
            <div v-if="requiredReopenPhaseIds.length" class="alert alert-warning small" style="margin-top: 0.75rem">
              已验收阶段定义发生变化：提交时必须选择重新打开。受影响阶段将在提交后进入 ON_HOLD，等待你明确恢复。
            </div>
          </section>

          <section class="card card-pad">
            <div class="section-heading" style="margin-bottom: 0.75rem">
              <div><h2 class="section-title">校验结果</h2><p class="section-kicker">草稿可以保存，但只有无阻断错误才能正式提交。</p></div>
            </div>
            <div v-if="!validation" class="help">还没有运行校验。点击上方「校验计划」查看阻断错误、警告与需要确认的事项。</div>
            <template v-else>
              <div class="alert" :class="validation.valid ? 'alert-success' : 'alert-danger'" role="status">
                <strong>{{ validation.valid ? '校验通过' : '校验未通过' }}</strong>
                <span v-if="!validation.valid"> · {{ allErrors.length }} 个阻断问题</span>
                <span v-if="allWarnings.length"> · {{ allWarnings.length }} 个警告</span>
              </div>
              <ul v-if="allErrors.length" class="validation-list error-list">
                <li v-for="(item, index) in allErrors" :key="index"><span class="mono tiny">{{ item.path }}</span>{{ item.message }}</li>
              </ul>
              <ul v-if="allWarnings.length" class="validation-list warning-list">
                <li v-for="(item, index) in allWarnings" :key="index"><span class="mono tiny">{{ item.path }}</span>{{ item.message }}</li>
              </ul>
              <ul v-if="allConfirmations.length" class="validation-list confirm-list">
                <li v-for="(item, index) in allConfirmations" :key="index"><strong>需要确认</strong>{{ item.message }}</li>
              </ul>
            </template>
          </section>

          <section class="card card-pad">
            <h2 class="section-title" style="margin-bottom: 0.6rem">草稿管理</h2>
            <div class="stack-sm">
              <button type="button" class="btn btn-secondary" :disabled="!dirty || conflict" @click="askDiscard"><RotateCcw :size="16" aria-hidden="true" />放弃全部未提交修改</button>
              <RouterLink :to="`/goals/${goalId}/versions`" class="btn btn-secondary"><History :size="16" aria-hidden="true" />从历史版本恢复到工作区</RouterLink>
              <button type="button" class="btn btn-ghost" :disabled="!plan" @click="downloadLocalDraft"><Download :size="16" aria-hidden="true" />下载本地草稿 JSON</button>
            </div>
            <p class="help" style="margin-top: 0.7rem">恢复历史版本只会把旧快照载入 Working Plan，不改变 HEAD，也不会恢复运行时状态或历史执行、验收事实。恢复后需要重新审阅并提交。</p>
          </section>
        </aside>
      </div>
    </template>

    <BaseModal
      :open="commitOpen"
      :title="`正式提交新的计划版本（基于 ${currentBaseLabel}）`"
      subtitle="正式提交后生成新的 PlanVersion 并更新 Working Plan 基准。以下内容需要你逐项审阅确认。"
      size="lg"
      @close="commitOpen = false"
    >
      <div v-if="plan && workspace" class="commit-content">
        <div v-if="commitError" class="alert alert-danger" role="alert">{{ commitError }}</div>
        <div class="card-soft">
          <h3 class="commit-section-title">当前基准</h3>
          <p class="small" style="margin: 0">当前正式 HEAD：<strong>{{ currentBaseLabel }}</strong> · 工作区 revision {{ workspace.revision }} · 提交后会创建 V{{ (overview?.headVersion?.versionNumber ?? 0) + 1 }}，父版本为当前 HEAD。</p>
        </div>

        <div class="card-soft">
          <h3 class="commit-section-title">变更摘要</h3>
          <div v-if="diff" class="diff-summary">
            <div class="diff-stat added"><strong>{{ diff.summary.added }}</strong><span>新增</span></div>
            <div class="diff-stat modified"><strong>{{ diff.summary.modified }}</strong><span>修改</span></div>
            <div class="diff-stat removed"><strong>{{ diff.summary.removed }}</strong><span>移出 / 移除</span></div>
          </div>
          <ul v-if="diff?.changes.length" class="list-reset commit-diff-list">
            <li v-for="(change, index) in diff.changes" :key="`${change.category}-${index}`">
              <strong>{{ change.title }}</strong><span>{{ change.description }}</span>
            </li>
          </ul>
          <p v-if="!diff?.changes.length" class="help">没有正式定义差异；本次提交仅用于明确重新打开已验收阶段。</p>
        </div>

        <div v-if="allErrors.length || allWarnings.length || allConfirmations.length" class="card-soft">
          <h3 class="commit-section-title">校验提醒</h3>
          <ul v-if="allErrors.length" class="validation-list error-list"><li v-for="(item, index) in allErrors" :key="index">{{ item.message }}</li></ul>
          <ul v-if="allWarnings.length" class="validation-list warning-list"><li v-for="(item, index) in allWarnings" :key="index">{{ item.message }}</li></ul>
          <ul v-if="allConfirmations.length" class="validation-list confirm-list"><li v-for="(item, index) in allConfirmations" :key="index"><strong>需要确认</strong>{{ item.message }}</li></ul>
        </div>

        <div v-if="acceptedPhases.length" class="card-soft">
          <h3 class="commit-section-title">重新打开已验收阶段（可选，受修改影响时必须勾选）</h3>
          <p class="help" style="margin-bottom: 0.5rem">重新打开会保存当前阶段及后续阶段的暂停前状态，全部先进入 ON_HOLD。原 PhaseAcceptance 不删除；当前阶段不会自动 ACTIVE，必须等你之后明确恢复。重新验收通过后，后续阶段才恢复原适用状态。</p>
          <div class="stack-sm">
            <label v-for="phase in acceptedPhases" :key="phase.id" class="checkbox reopen-check">
              <input v-model="commitReopenIds" type="checkbox" :value="phase.id" />
              <span class="grow"><strong>{{ phase.sequence }} · {{ phase.name }}</strong><small v-if="requiredReopenPhaseIds.includes(phase.id)" class="danger-text">本次变更影响了已验收阶段的正式定义，必须选择重新打开。</small></span>
              <StatusBadge status="ACCEPTED" label="当前已验收" />
            </label>
          </div>
        </div>

        <div class="field">
          <label class="label" for="commit-reason">变更理由<span class="required-mark">必填</span></label>
          <textarea id="commit-reason" v-model="commitReason" class="textarea textarea-sm" maxlength="1000" placeholder="说明为什么调整正式计划，便于未来回看版本历史。" data-autofocus />
          <p class="help">变更理由会随新 PlanVersion 保存，不会进入执行事实或运行时状态。</p>
        </div>

        <div class="alert alert-info">
          提交事务会按稳定 ID 更新正式定义，保留 Task ID、生命周期状态、优先级、日程、PENDING / CONFIRMED 执行记录、Feedback、阶段与目标验收事实。历史版本不会被覆盖或删除。
        </div>
      </div>
      <template #footer>
        <button type="button" class="btn btn-secondary" :disabled="committing" @click="commitOpen = false">返回继续审阅</button>
        <button type="button" class="btn btn-primary" :disabled="committing" :aria-busy="committing" @click="submitCommit">
          <LoaderCircle v-if="committing" :size="17" class="spin" aria-hidden="true" /><GitCommitHorizontal v-else :size="17" aria-hidden="true" />正式提交 V{{ (overview?.headVersion?.versionNumber ?? 0) + 1 }}
        </button>
      </template>
    </BaseModal>

    <ConfirmDialog
      :open="Boolean(confirmDialog)"
      :title="confirmDialog?.title ?? ''"
      :message="confirmDialog?.message ?? ''"
      :confirm-label="confirmDialog?.label ?? '确认'"
      :tone="confirmDialog?.tone ?? 'primary'"
      :loading="confirmBusy"
      @cancel="confirmDialog = null"
      @confirm="runConfirm"
    />
  </div>
</template>

<style scoped>
.back-link {
  display: inline-flex;
  align-items: center;
  gap: 0.35rem;
  align-self: flex-start;
  font-size: 0.85rem;
  font-weight: 650;
  color: var(--color-muted-foreground);
}

.back-link:hover {
  color: var(--color-primary-strong);
  text-decoration: none;
}

.editor-topline {
  display: flex;
  justify-content: space-between;
  align-items: center;
  flex-wrap: wrap;
  gap: 0.75rem;
}

.editor-actions {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  flex-wrap: wrap;
  gap: 0.5rem;
}

.editor-status-strip {
  display: flex;
  align-items: stretch;
  flex-wrap: wrap;
  gap: 0;
  background: var(--color-surface);
  border: 1px solid var(--color-border);
  border-radius: var(--radius-md);
  overflow: hidden;
}

.status-item {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 0.15rem;
  padding: 0.8rem 1rem;
  border-right: 1px solid var(--color-border);
  min-width: 10rem;
}

.status-item:last-child {
  border-right: 0;
}

.status-label {
  font-size: 0.68rem;
  text-transform: uppercase;
  letter-spacing: 0.07em;
  color: var(--color-muted-foreground);
  font-weight: 650;
}

.status-item strong {
  font-size: 0.86rem;
  color: var(--color-primary-dark);
}

.conflict-banner {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 1rem;
  flex-wrap: wrap;
}

.plan-layout {
  display: grid;
  grid-template-columns: minmax(0, 1fr) 21rem;
  gap: 1.25rem;
  align-items: start;
}

.plan-editor-main {
  min-width: 0;
}

.sidebar-sticky {
  position: sticky;
  top: 1rem;
}

.plan-sidebar {
  min-width: 0;
}

.editor-empty {
  display: flex;
  align-items: flex-start;
  gap: 0.8rem;
  padding: 1rem;
  border: 1px dashed var(--color-border-strong);
  border-radius: var(--radius-md);
  background: var(--color-surface-soft);
  color: var(--color-primary-strong);
}

.editor-empty strong {
  display: block;
  color: var(--color-primary-dark);
  font-size: 0.9rem;
}

.editor-empty p {
  margin: 0.25rem 0 0;
  color: var(--color-muted-foreground);
  font-size: 0.83rem;
}

.phase-edit-card,
.task-edit-card {
  border: 1px solid var(--color-border);
  border-radius: var(--radius-md);
  background: var(--color-surface);
  overflow: hidden;
}

.phase-edit-card[open],
.task-edit-card[open] {
  border-color: var(--color-border-strong);
}

.phase-edit-summary,
.task-edit-summary {
  display: flex;
  align-items: center;
  gap: 0.65rem;
  padding: 0.8rem 0.9rem;
  cursor: pointer;
  list-style: none;
  background: var(--color-surface-soft);
  transition: background var(--transition);
}

.phase-edit-summary::-webkit-details-marker,
.task-edit-summary::-webkit-details-marker {
  display: none;
}

.phase-edit-summary:hover,
.task-edit-summary:hover {
  background: var(--color-primary-soft);
}

.phase-edit-summary strong,
.phase-edit-summary small,
.task-edit-summary strong,
.task-edit-summary small {
  display: block;
}

.phase-edit-summary strong,
.task-edit-summary strong {
  color: var(--color-primary-dark);
  font-size: 0.9rem;
  overflow-wrap: anywhere;
}

.phase-edit-summary small,
.task-edit-summary small {
  margin-top: 0.12rem;
  color: var(--color-muted-foreground);
  font-size: 0.74rem;
}

.phase-index {
  display: grid;
  place-items: center;
  width: 30px;
  height: 30px;
  flex: 0 0 auto;
  border-radius: 9px;
  background: var(--color-primary-dark);
  color: #fff;
  font-size: 0.8rem;
  font-weight: 700;
}

.task-edit-icon {
  display: grid;
  place-items: center;
  width: 30px;
  height: 30px;
  flex: 0 0 auto;
  border-radius: 9px;
  background: var(--color-primary-soft);
  color: var(--color-primary-strong);
}

.phase-edit-body,
.task-edit-body {
  padding: 1rem;
  border-top: 1px solid var(--color-border);
}

.phase-edit-actions,
.task-edit-actions {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 0.45rem;
  margin-top: 0.9rem;
  padding-top: 0.8rem;
  border-top: 1px solid var(--color-border);
}

.id-readonly {
  display: flex;
  align-items: center;
  min-height: 44px;
  padding: 0.4rem 0.65rem;
  border-radius: 9px;
  border: 1px solid var(--color-border);
  background: var(--color-muted);
  color: var(--color-muted-foreground);
  overflow-wrap: anywhere;
  font-size: 0.72rem;
}

.dependency-row {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 0.5rem;
}

.dependency-row .select {
  flex: 1 1 10rem;
}

.dep-arrow {
  font-size: 0.76rem;
  font-weight: 650;
  color: var(--color-muted-foreground);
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

.diff-summary {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 0.45rem;
}

.diff-stat {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 0.1rem;
  padding: 0.55rem 0.35rem;
  border-radius: 9px;
  background: var(--color-surface-soft);
  border: 1px solid var(--color-border);
}

.diff-stat strong {
  font-size: 1.2rem;
  color: var(--color-primary-dark);
  line-height: 1.1;
}

.diff-stat span {
  font-size: 0.68rem;
  color: var(--color-muted-foreground);
}

.diff-stat.added {
  border-color: #b5dfc4;
  background: #f1fbf5;
}

.diff-stat.removed {
  border-color: #efc0c0;
  background: #fff5f5;
}

.diff-list {
  display: flex;
  flex-direction: column;
  gap: 0.65rem;
  margin-top: 0.8rem;
}

.diff-item {
  display: flex;
  align-items: flex-start;
  gap: 0.5rem;
}

.diff-dot {
  width: 7px;
  height: 7px;
  margin-top: 0.4rem;
  flex: 0 0 auto;
  border-radius: 50%;
  background: var(--color-primary);
}

.diff-dot.added {
  background: var(--color-success);
}

.diff-dot.removed {
  background: var(--color-destructive);
}

.diff-item strong {
  display: block;
  font-size: 0.78rem;
  color: var(--color-primary-dark);
  line-height: 1.45;
}

.diff-item p {
  margin: 0.1rem 0 0;
  font-size: 0.72rem;
  color: var(--color-muted-foreground);
  line-height: 1.45;
}

.validation-list {
  margin: 0.65rem 0 0;
  padding: 0;
  list-style: none;
  display: flex;
  flex-direction: column;
  gap: 0.45rem;
  font-size: 0.78rem;
  line-height: 1.5;
}

.validation-list li {
  padding: 0.5rem 0.55rem;
  border-radius: 8px;
  border-left: 3px solid var(--color-border);
  background: var(--color-surface-soft);
}

.validation-list li span,
.validation-list li strong {
  display: block;
  margin-bottom: 0.12rem;
}

.error-list li {
  border-left-color: var(--color-destructive);
  color: #7f1d1d;
  background: #fff5f5;
}

.warning-list li {
  border-left-color: #d99a23;
  color: #614407;
  background: #fffaf0;
}

.confirm-list li {
  border-left-color: var(--color-accent);
  color: #61300d;
  background: #fff8ef;
}

.commit-content {
  display: flex;
  flex-direction: column;
  gap: 0.9rem;
}

.commit-section-title {
  margin: 0 0 0.45rem;
  font-size: 0.86rem;
  color: var(--color-primary-dark);
}

.commit-diff-list {
  display: flex;
  flex-direction: column;
  gap: 0.4rem;
  margin: 0.7rem 0 0;
  max-height: 12rem;
  overflow-y: auto;
  font-size: 0.78rem;
}

.commit-diff-list li {
  display: flex;
  flex-direction: column;
  gap: 0.1rem;
  padding: 0.45rem 0.55rem;
  border-left: 3px solid var(--color-primary);
  background: var(--color-surface);
  border-radius: 0 8px 8px 0;
}

.commit-diff-list span {
  color: var(--color-muted-foreground);
}

.reopen-check {
  align-items: flex-start;
  padding: 0.55rem;
  border: 1px solid var(--color-border);
  border-radius: 9px;
}

.reopen-check input {
  margin-top: 3px;
}

.reopen-check strong,
.reopen-check small {
  display: block;
}

.reopen-check strong {
  font-size: 0.84rem;
}

.reopen-check small {
  margin-top: 0.15rem;
  font-size: 0.73rem;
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
  .plan-layout {
    grid-template-columns: minmax(0, 1fr);
  }

  .sidebar-sticky {
    position: static;
  }

  .plan-sidebar {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    align-items: start;
  }
}

@media (max-width: 720px) {
  .plan-sidebar {
    grid-template-columns: minmax(0, 1fr);
  }

  .editor-actions {
    justify-content: flex-start;
    width: 100%;
  }

  .status-item {
    flex: 1 1 100%;
    border-right: 0;
    border-bottom: 1px solid var(--color-border);
  }

  .status-item:last-child {
    border-bottom: 0;
  }
}
</style>

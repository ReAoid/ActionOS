<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { RouterLink, useRoute } from 'vue-router'
import {
  AlertTriangle,
  ArrowLeft,
  ChevronDown,
  ChevronRight,
  ClipboardPaste,
  Clock,
  Copy,
  Download,
  ExternalLink,
  FilePenLine,
  Layers3,
  ListChecks,
  ListTree,
  LoaderCircle,
  Maximize,
  Network,
  Sparkles,
  Target,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-vue-next'
import type { TaskDefinition, WorkingPlan } from '@actionos/schemas'
import { api, ApiError, errorMessage } from '../../shared/api/client'
import type {
  GoalOverview,
  WorkPlanReviewFinding,
  WorkPlanReviewImportResult,
  WorkPlanReviewNodeType,
  WorkPlanReviewPromptResult,
  WorkPlanReviewSeverity,
  WorkPlanReviewView,
  Workspace,
} from '../../shared/api/types'
import BaseModal from '../../shared/components/BaseModal.vue'
import ErrorBlock from '../../shared/components/ErrorBlock.vue'
import LoadingBlock from '../../shared/components/LoadingBlock.vue'
import StatusBadge from '../../shared/components/StatusBadge.vue'
import { useAppStore } from '../../stores/app'
import {
  formatDate,
  formatDateTime,
  formatShortDate,
  goalStatusLabel,
  phaseStatusLabel,
  priorityLabel,
  taskStatusLabel,
} from '../../shared/utils/format'
import { routes } from '../../shared/utils/routes'
import ReviewListView from './components/ReviewListView.vue'
import type {
  ReviewDependencyEdge as DependencyEdge,
  ReviewGroup,
  ReviewSelectedNode as SelectedNode,
  ReviewTaskLink as TaskLink,
  ReviewTaskNode as TaskNode,
} from './reviewTypes'

const route = useRoute()
const app = useAppStore()
const goalId = computed(() => String(route.params.goalId))

const loading = ref(true)
const error = ref('')
const workspace = ref<Workspace | null>(null)
const overview = ref<GoalOverview | null>(null)
const reviewView = ref<WorkPlanReviewView>({ review: null, stale: false, staleReason: null })
const plan = computed<WorkingPlan | null>(() => workspace.value?.plan ?? null)

const taskRuntimeById = computed(() => new Map((overview.value?.tasks ?? []).map((task) => [task.id, task])))
const phaseRuntimeById = computed(() => new Map((overview.value?.phases ?? []).map((phase) => [phase.id, phase])))
const sortedPhases = computed(() => [...(plan.value?.phases ?? [])].sort((a, b) => a.sequence - b.sequence))
const taskById = computed(() => new Map((plan.value?.tasks ?? []).map((task) => [task.id, task])))
const phaseById = computed(() => new Map((plan.value?.phases ?? []).map((phase) => [phase.id, phase])))

function toTaskNode(task: TaskDefinition): TaskNode {
  return { task, runtime: taskRuntimeById.value.get(task.id) ?? null }
}

const phaseGroups = computed<ReviewGroup[]>(() =>
  sortedPhases.value.map((phase) => ({
    id: phase.id,
    pseudo: false,
    phase,
    runtime: phaseRuntimeById.value.get(phase.id) ?? null,
    tasks: (plan.value?.tasks ?? []).filter((task) => (task.phaseId ?? null) === phase.id).map(toTaskNode),
  })),
)

const unphasedTasks = computed<TaskNode[]>(() =>
  (plan.value?.tasks ?? [])
    .filter((task) => {
      const phaseId = task.phaseId ?? null
      return phaseId === null || !phaseById.value.has(phaseId)
    })
    .map(toTaskNode),
)

const unphasedGroup = computed<ReviewGroup | null>(() =>
  unphasedTasks.value.length > 0
    ? { id: '__unphased__', pseudo: true, phase: null, runtime: null, tasks: unphasedTasks.value }
    : null,
)

const reviewGroups = computed<ReviewGroup[]>(() => [
  ...phaseGroups.value,
  ...(unphasedGroup.value ? [unphasedGroup.value] : []),
])

const orphanTaskCount = computed(
  () =>
    (plan.value?.tasks ?? []).filter((task) => {
      const phaseId = task.phaseId ?? null
      return phaseId !== null && !phaseById.value.has(phaseId)
    }).length,
)

const dependencyEdges = computed<DependencyEdge[]>(() => {
  const ids = new Set((plan.value?.tasks ?? []).map((task) => task.id))
  return (plan.value?.taskDependencies ?? [])
    .filter((dependency) => ids.has(dependency.taskId) && ids.has(dependency.dependsOnTaskId) && dependency.taskId !== dependency.dependsOnTaskId)
    .map((dependency) => ({
      id: `${dependency.dependsOnTaskId}->${dependency.taskId}`,
      from: dependency.dependsOnTaskId,
      to: dependency.taskId,
    }))
})

const prerequisitesByTask = computed(() => {
  const result = new Map<string, TaskLink[]>()
  for (const dependency of plan.value?.taskDependencies ?? []) {
    if (!taskById.value.has(dependency.taskId)) continue
    const list = result.get(dependency.taskId) ?? []
    list.push({
      id: dependency.dependsOnTaskId,
      title: taskById.value.get(dependency.dependsOnTaskId)?.title ?? '未知任务',
      status: taskRuntimeById.value.get(dependency.dependsOnTaskId)?.status ?? null,
    })
    result.set(dependency.taskId, list)
  }
  return result
})

const dependentsByTask = computed(() => {
  const result = new Map<string, TaskLink[]>()
  for (const dependency of plan.value?.taskDependencies ?? []) {
    if (!taskById.value.has(dependency.dependsOnTaskId)) continue
    const list = result.get(dependency.dependsOnTaskId) ?? []
    list.push({
      id: dependency.taskId,
      title: taskById.value.get(dependency.taskId)?.title ?? '未知任务',
      status: taskRuntimeById.value.get(dependency.taskId)?.status ?? null,
    })
    result.set(dependency.dependsOnTaskId, list)
  }
  return result
})

// ---- selection & expansion -------------------------------------------------

const selectedNode = ref<SelectedNode | null>(null)
const selectedFindingId = ref<string | null>(null)
const collapsedGroupIds = ref<Set<string>>(new Set())
const expandedTaskIds = ref<Set<string>>(new Set())
const viewMode = ref<'graph' | 'list'>('graph')
const listViewRef = ref<InstanceType<typeof ReviewListView> | null>(null)

const selectedPhase = computed(() =>
  selectedNode.value?.kind === 'PHASE' ? phaseById.value.get(selectedNode.value.id) ?? null : null,
)
const selectedTask = computed(() =>
  selectedNode.value?.kind === 'TASK' ? taskById.value.get(selectedNode.value.id) ?? null : null,
)
const selectedTaskRuntime = computed(() =>
  selectedNode.value?.kind === 'TASK' ? taskRuntimeById.value.get(selectedNode.value.id) ?? null : null,
)
const selectedPhaseRuntime = computed(() =>
  selectedNode.value?.kind === 'PHASE' ? phaseRuntimeById.value.get(selectedNode.value.id) ?? null : null,
)
const selectedPrerequisites = computed(() =>
  selectedTask.value ? prerequisitesByTask.value.get(selectedTask.value.id) ?? [] : [],
)
const selectedDependents = computed(() =>
  selectedTask.value ? dependentsByTask.value.get(selectedTask.value.id) ?? [] : [],
)
const detailPanelLabel = computed(() => {
  if (selectedNode.value?.kind === 'GOAL') return `节点详情：Goal ${plan.value?.goal.title ?? ''}`.trim()
  if (selectedNode.value?.kind === 'PHASE') return `节点详情：Phase ${selectedPhase.value?.name ?? ''}`.trim()
  if (selectedNode.value?.kind === 'TASK') return `节点详情：Task ${selectedTask.value?.title ?? ''}`.trim()
  return '节点详情'
})

function isSelected(kind: WorkPlanReviewNodeType, id: string): boolean {
  return selectedNode.value?.kind === kind && selectedNode.value.id === id
}

function selectNode(kind: WorkPlanReviewNodeType, id: string) {
  selectedNode.value = { kind, id }
  selectedFindingId.value = null
}

function selectGroup(group: ReviewGroup) {
  if (group.phase) selectNode('PHASE', group.phase.id)
}

function isGroupCollapsed(id: string): boolean {
  return collapsedGroupIds.value.has(id)
}

function toggleGroup(id: string) {
  const next = new Set(collapsedGroupIds.value)
  if (next.has(id)) next.delete(id)
  else next.add(id)
  collapsedGroupIds.value = next
  scheduleMeasure()
}

function isTaskExpanded(id: string): boolean {
  return expandedTaskIds.value.has(id)
}

function toggleTask(id: string) {
  const next = new Set(expandedTaskIds.value)
  if (next.has(id)) next.delete(id)
  else next.add(id)
  expandedTaskIds.value = next
  scheduleMeasure()
}

function expandAll() {
  collapsedGroupIds.value = new Set()
  expandedTaskIds.value = new Set((plan.value?.tasks ?? []).map((task) => task.id))
  scheduleMeasure()
}

function collapseAll() {
  collapsedGroupIds.value = new Set(reviewGroups.value.map((group) => group.id))
  expandedTaskIds.value = new Set()
  scheduleMeasure()
}

// ---- AI review findings ----------------------------------------------------

const findings = computed<WorkPlanReviewFinding[]>(() => reviewView.value.review?.findings ?? [])

function nodeExists(kind: WorkPlanReviewNodeType, id: string): boolean {
  if (kind === 'GOAL') return plan.value?.goal.id === id
  if (kind === 'PHASE') return phaseById.value.has(id)
  return taskById.value.has(id)
}

const findingsByNode = computed(() => {
  const result = new Map<string, WorkPlanReviewFinding[]>()
  for (const finding of findings.value) {
    const key = `${finding.nodeType}:${finding.nodeId}`
    const list = result.get(key) ?? []
    list.push(finding)
    result.set(key, list)
  }
  return result
})

function nodeFindings(kind: WorkPlanReviewNodeType, id: string): WorkPlanReviewFinding[] {
  return findingsByNode.value.get(`${kind}:${id}`) ?? []
}

const visibleFindings = computed(() => findings.value.filter((finding) => nodeExists(finding.nodeType, finding.nodeId)))
const orphanFindingCount = computed(() => findings.value.length - visibleFindings.value.length)
const selectedFindings = computed(() => {
  if (!selectedNode.value) return []
  return nodeFindings(selectedNode.value.kind, selectedNode.value.id)
})
const severityCounts = computed(() => {
  const counts: Record<WorkPlanReviewSeverity, number> = { HIGH: 0, MEDIUM: 0, LOW: 0 }
  for (const finding of visibleFindings.value) counts[finding.severity] += 1
  return counts
})

function severityLabel(severity: WorkPlanReviewSeverity): string {
  if (severity === 'HIGH') return '严重'
  if (severity === 'MEDIUM') return '重要'
  return '一般'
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

function findingNodeLabel(finding: WorkPlanReviewFinding): string {
  if (finding.nodeType === 'GOAL') return 'Goal'
  if (finding.nodeType === 'PHASE') return `阶段 · ${phaseById.value.get(finding.nodeId)?.name ?? '已不存在'}`
  return `任务 · ${taskById.value.get(finding.nodeId)?.title ?? '已不存在'}`
}

function openFirstFinding(kind: WorkPlanReviewNodeType, id: string) {
  const first = nodeFindings(kind, id)[0]
  if (first) void focusNode(kind, id, first.id)
}

// ---- zoom / fit / scrolling ------------------------------------------------

const BASE_WIDTH = 1120
const MIN_SCALE = 0.4
const MAX_SCALE = 1.6
const scale = ref(1)
const fitMode = ref(true)
const viewportRef = ref<HTMLElement | null>(null)
const canvasRef = ref<HTMLElement | null>(null)
const goalEl = ref<HTMLElement | null>(null)
const phaseEls = new Map<string, HTMLElement>()
const taskEls = new Map<string, HTMLElement>()
const canvasHeight = ref(0)
const zoomPercent = computed(() => Math.round(scale.value * 100))
const stageWidth = computed(() => Math.round(BASE_WIDTH * scale.value))
const stageHeight = computed(() => Math.max(1, Math.ceil(canvasHeight.value * scale.value)))

function clampScale(value: number): number {
  return Math.min(MAX_SCALE, Math.max(MIN_SCALE, Math.round(value * 100) / 100))
}

function zoomIn() {
  fitMode.value = false
  scale.value = clampScale(scale.value + 0.1)
}

function zoomOut() {
  fitMode.value = false
  scale.value = clampScale(scale.value - 0.1)
}

function resetZoom() {
  fitMode.value = false
  scale.value = 1
}

function fitToWidth() {
  const viewport = viewportRef.value
  const available = viewport ? Math.max(200, viewport.clientWidth - 32) : BASE_WIDTH
  scale.value = clampScale(Math.min(1.25, available / BASE_WIDTH))
  fitMode.value = true
}

function setPhaseEl(id: string, el: unknown) {
  if (el instanceof HTMLElement) phaseEls.set(id, el)
  else phaseEls.delete(id)
}

function setTaskEl(id: string, el: unknown) {
  if (el instanceof HTMLElement) taskEls.set(id, el)
  else taskEls.delete(id)
}

async function focusNode(kind: WorkPlanReviewNodeType, id: string, findingId: string | null = null) {
  if (kind === 'TASK') {
    const group = reviewGroups.value.find((candidate) => candidate.tasks.some((node) => node.task.id === id))
    if (group && collapsedGroupIds.value.has(group.id)) toggleGroup(group.id)
  }
  selectedNode.value = { kind, id }
  selectedFindingId.value = findingId
  await nextTick()
  scheduleMeasure()
  if (viewMode.value === 'list') {
    listViewRef.value?.scrollToNode(kind, id)
    return
  }
  const element = kind === 'GOAL' ? goalEl.value : kind === 'PHASE' ? phaseEls.get(id) : taskEls.get(id)
  element?.scrollIntoView({ behavior: 'smooth', block: 'center', inline: 'nearest' })
}

// ---- dependency arrow geometry ---------------------------------------------

interface Box {
  left: number
  top: number
  width: number
  height: number
  right: number
  bottom: number
}

interface ArrowView {
  id: string
  d: string
  related: boolean
}

const arrows = ref<ArrowView[]>([])
let measureFrame = 0
let canvasObserver: ResizeObserver | null = null
let viewportObserver: ResizeObserver | null = null

function relativeBox(el: HTMLElement, canvasRect: DOMRect, currentScale: number): Box | null {
  const rect = el.getBoundingClientRect()
  if (rect.width === 0 || rect.height === 0) return null
  const left = (rect.left - canvasRect.left) / currentScale
  const top = (rect.top - canvasRect.top) / currentScale
  const width = rect.width / currentScale
  const height = rect.height / currentScale
  return { left, top, width, height, right: left + width, bottom: top + height }
}

function round(value: number): number {
  return Math.round(value * 10) / 10
}

function arrowPath(a: Box, b: Box): string {
  const acx = a.left + a.width / 2
  const acy = a.top + a.height / 2
  const bcx = b.left + b.width / 2
  const bcy = b.top + b.height / 2
  const verticalOverlap = Math.min(a.bottom, b.bottom) > Math.max(a.top, b.top) + 2

  let start: [number, number]
  let end: [number, number]
  let c1: [number, number]
  let c2: [number, number]

  if (verticalOverlap && b.left >= a.right + 4) {
    start = [a.right + 2, acy]
    end = [b.left - 3, bcy]
    const dx = Math.max(24, (b.left - a.right) * 0.5)
    c1 = [start[0] + dx, start[1]]
    c2 = [end[0] - dx, end[1]]
  } else if (verticalOverlap && a.left >= b.right + 4) {
    start = [a.left - 2, acy]
    end = [b.right + 3, bcy]
    const dx = Math.max(24, (a.left - b.right) * 0.5)
    c1 = [start[0] - dx, start[1]]
    c2 = [end[0] + dx, end[1]]
  } else if (b.top >= a.bottom) {
    start = [acx, a.bottom + 2]
    end = [bcx, b.top - 3]
    const dy = Math.max(18, (b.top - a.bottom) * 0.5)
    c1 = [start[0], start[1] + dy]
    c2 = [end[0], end[1] - dy]
  } else if (a.top >= b.bottom) {
    start = [acx, a.top - 2]
    end = [bcx, b.bottom + 3]
    const dy = Math.max(18, (a.top - b.bottom) * 0.5)
    c1 = [start[0], start[1] - dy]
    c2 = [end[0], end[1] + dy]
  } else {
    start = [a.right + 2, acy]
    end = [b.left - 3, bcy]
    const dx = 60
    c1 = [start[0] + dx, start[1]]
    c2 = [end[0] - dx, end[1]]
  }

  return `M ${round(start[0])} ${round(start[1])} C ${round(c1[0])} ${round(c1[1])}, ${round(c2[0])} ${round(c2[1])}, ${round(end[0])} ${round(end[1])}`
}

function measureDependencies() {
  const canvas = canvasRef.value
  if (!canvas) {
    arrows.value = []
    return
  }
  const canvasRect = canvas.getBoundingClientRect()
  const currentScale = scale.value || 1
  if (canvasRect.width === 0) {
    arrows.value = []
    return
  }
  const result: ArrowView[] = []
  for (const edge of dependencyEdges.value) {
    const fromEl = taskEls.get(edge.from)
    const toEl = taskEls.get(edge.to)
    if (!fromEl || !toEl || !fromEl.isConnected || !toEl.isConnected) continue
    const fromBox = relativeBox(fromEl, canvasRect, currentScale)
    const toBox = relativeBox(toEl, canvasRect, currentScale)
    if (!fromBox || !toBox) continue
    const related = Boolean(
      selectedNode.value?.kind === 'TASK' &&
        (selectedNode.value.id === edge.from || selectedNode.value.id === edge.to),
    )
    result.push({ id: edge.id, d: arrowPath(fromBox, toBox), related })
  }
  arrows.value = result
}

function scheduleMeasure() {
  if (typeof window === 'undefined') return
  window.cancelAnimationFrame(measureFrame)
  measureFrame = window.requestAnimationFrame(() => {
    canvasHeight.value = canvasRef.value?.offsetHeight ?? canvasHeight.value
    measureDependencies()
  })
}

function teardownObservers() {
  canvasObserver?.disconnect()
  viewportObserver?.disconnect()
  canvasObserver = null
  viewportObserver = null
}

function setupObservers() {
  teardownObservers()
  if (typeof ResizeObserver === 'undefined') return
  if (canvasRef.value) {
    canvasObserver = new ResizeObserver(() => {
      canvasHeight.value = canvasRef.value?.offsetHeight ?? 0
      scheduleMeasure()
    })
    canvasObserver.observe(canvasRef.value)
  }
  if (viewportRef.value) {
    viewportObserver = new ResizeObserver(() => {
      if (fitMode.value) fitToWidth()
      scheduleMeasure()
    })
    viewportObserver.observe(viewportRef.value)
  }
}

function onWindowResize() {
  if (viewMode.value !== 'graph') return
  if (fitMode.value) fitToWidth()
  scheduleMeasure()
}

// ---- load ------------------------------------------------------------------

async function load() {
  loading.value = true
  error.value = ''
  try {
    const [workspaceResult, overviewResult, reviewResult] = await Promise.all([
      api.get<Workspace>(`/goals/${goalId.value}/working-plan`),
      api.get<GoalOverview>(`/goals/${goalId.value}/overview`),
      api.get<WorkPlanReviewView>(`/goals/${goalId.value}/workplan-review`),
    ])
    workspace.value = workspaceResult.data
    overview.value = overviewResult.data
    reviewView.value = reviewResult.data
    loading.value = false
    await nextTick()
    setupObservers()
    fitToWidth()
    scheduleMeasure()
    if (document.fonts?.ready) void document.fonts.ready.then(() => scheduleMeasure())
  } catch (e) {
    error.value = errorMessage(e)
    if (e instanceof ApiError && e.details.length > 0) {
      error.value = `${error.value}（${e.details.map((detail) => detail.message).join('；')}）`
    }
  } finally {
    loading.value = false
  }
}

// ---- AI review prompt modal ------------------------------------------------

const promptModalOpen = ref(false)
const promptLoading = ref(false)
const promptError = ref('')
const promptResult = ref<WorkPlanReviewPromptResult | null>(null)
const copiedPrompt = ref(false)
let copiedTimer: number | undefined

async function copyText(text: string, label: string): Promise<boolean> {
  if (!text) return false
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text)
    } else {
      const textarea = document.createElement('textarea')
      textarea.value = text
      textarea.style.position = 'fixed'
      textarea.style.opacity = '0'
      document.body.appendChild(textarea)
      textarea.select()
      document.execCommand('copy')
      textarea.remove()
    }
    app.notify(`${label}已复制到剪贴板。`, 'success')
    return true
  } catch {
    app.notify('复制失败，请手动选择文本复制。', 'error')
    return false
  }
}

async function loadReviewPrompt() {
  promptLoading.value = true
  promptError.value = ''
  promptResult.value = null
  copiedPrompt.value = false
  try {
    const result = await api.post<WorkPlanReviewPromptResult>(`/goals/${goalId.value}/workplan-review/prompt`)
    promptResult.value = result.data
  } catch (e) {
    promptError.value = errorMessage(e)
  } finally {
    promptLoading.value = false
  }
}

async function openPromptModal() {
  promptModalOpen.value = true
  await loadReviewPrompt()
}

async function copyReviewPrompt() {
  if (!promptResult.value) return
  const copied = await copyText(promptResult.value.prompt, 'AI 审查提示词')
  if (copied) {
    copiedPrompt.value = true
    if (copiedTimer) window.clearTimeout(copiedTimer)
    copiedTimer = window.setTimeout(() => {
      copiedPrompt.value = false
    }, 2200)
  }
}

function downloadReviewPrompt() {
  if (!promptResult.value) return
  const blob = new Blob([promptResult.value.prompt], { type: 'text/plain;charset=utf-8' })
  const url = URL.createObjectURL(blob)
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = `actionos-workplan-review-prompt-${promptResult.value.requestId}.txt`
  document.body.appendChild(anchor)
  anchor.click()
  anchor.remove()
  URL.revokeObjectURL(url)
  app.notify('AI 审查提示词已下载为文本文件。', 'info')
}

// ---- AI review import modal ------------------------------------------------

const importModalOpen = ref(false)
const rawReviewJson = ref('')
const reviewImporting = ref(false)
const reviewImportError = ref('')
const reviewImportResult = ref<WorkPlanReviewImportResult | null>(null)

function openImportModal() {
  reviewImportError.value = ''
  reviewImportResult.value = null
  importModalOpen.value = true
}

async function importReview() {
  if (reviewImporting.value) return
  reviewImportError.value = ''
  reviewImportResult.value = null
  if (!rawReviewJson.value.trim()) {
    reviewImportError.value = '请先粘贴外部 AI 返回的审查结果 JSON。'
    return
  }
  reviewImporting.value = true
  try {
    const result = await api.post<WorkPlanReviewImportResult>(`/goals/${goalId.value}/workplan-review/import`, {
      rawJson: rawReviewJson.value,
    })
    reviewImportResult.value = result.data
    if (result.data.valid && result.data.review) {
      reviewView.value = { review: result.data.review, stale: false, staleReason: null }
      rawReviewJson.value = ''
      importModalOpen.value = false
      app.notify('AI 审查结果已导入，发现已标记在对应节点上。', 'success')
      scheduleMeasure()
    } else {
      app.notify(`校验未通过：发现 ${result.data.errors.length} 个问题。你粘贴的内容已保留。`, 'error')
    }
  } catch (e) {
    reviewImportError.value = errorMessage(e)
  } finally {
    reviewImporting.value = false
  }
}

watch(scale, () => scheduleMeasure())

watch(viewMode, async (mode) => {
  await nextTick()
  if (mode === 'graph') {
    setupObservers()
    fitToWidth()
    scheduleMeasure()
  } else {
    teardownObservers()
    arrows.value = []
  }
})

onMounted(() => {
  if (typeof window.matchMedia === 'function' && window.matchMedia('(max-width: 640px)').matches) {
    viewMode.value = 'list'
  }
  window.addEventListener('resize', onWindowResize)
  void load()
})

onBeforeUnmount(() => {
  window.removeEventListener('resize', onWindowResize)
  teardownObservers()
  if (measureFrame) window.cancelAnimationFrame(measureFrame)
  if (copiedTimer) window.clearTimeout(copiedTimer)
})
</script>

<template>
  <div class="page review-page">
    <div class="editor-topline">
      <RouterLink :to="`/goals/${goalId}/plan`" class="back-link"><ArrowLeft :size="16" aria-hidden="true" />返回 Working Plan</RouterLink>
      <RouterLink :to="`/goals/${goalId}`" class="text-link">返回目标详情</RouterLink>
    </div>

    <ErrorBlock v-if="error" :message="error" @retry="load" />
    <section v-else-if="loading && !plan" class="card card-pad"><LoadingBlock :rows="6" label="正在读取 Working Plan" /></section>
    <template v-else-if="plan && workspace && overview">
      <header class="page-header">
        <div class="page-heading">
          <p class="eyebrow">WorkPlan full review / 全量审阅</p>
          <h1 class="page-title">审查「{{ plan.goal.title }}」的整个 WorkPlan</h1>
          <p class="page-subtitle">
            只读的可视化审阅：Goal → Phase → Task 的归属关系，以及系统中真实存在的任务依赖。这里不提供修改计划结构的操作，任何调整仍需回到 Working Plan 编辑并正式提交。
          </p>
        </div>
        <div class="editor-actions">
          <RouterLink :to="`/goals/${goalId}/plan`" class="btn btn-secondary"><FilePenLine :size="16" aria-hidden="true" />返回计划编辑</RouterLink>
        </div>
      </header>

      <div class="review-toolbar card">
        <div class="review-toolbar-group" role="group" aria-label="审阅视图">
          <span class="toolbar-label">视图</span>
          <button
            type="button"
            class="btn btn-sm"
            :class="viewMode === 'graph' ? 'btn-primary' : 'btn-secondary'"
            :aria-pressed="viewMode === 'graph'"
            @click="viewMode = 'graph'"
          >
            <Network :size="15" aria-hidden="true" />图形视图
          </button>
          <button
            type="button"
            class="btn btn-sm"
            :class="viewMode === 'list' ? 'btn-primary' : 'btn-secondary'"
            :aria-pressed="viewMode === 'list'"
            @click="viewMode = 'list'"
          >
            <ListTree :size="15" aria-hidden="true" />列表视图
          </button>
        </div>
        <div v-show="viewMode === 'graph'" class="review-toolbar-group">
          <span class="toolbar-label">缩放</span>
          <button type="button" class="btn btn-secondary btn-sm btn-icon" :disabled="scale <= MIN_SCALE" aria-label="缩小画布" @click="zoomOut">
            <ZoomOut :size="16" aria-hidden="true" />
          </button>
          <span class="zoom-value" aria-live="polite">{{ zoomPercent }}%</span>
          <button type="button" class="btn btn-secondary btn-sm btn-icon" :disabled="scale >= MAX_SCALE" aria-label="放大画布" @click="zoomIn">
            <ZoomIn :size="16" aria-hidden="true" />
          </button>
          <button type="button" class="btn btn-secondary btn-sm" @click="fitToWidth">
            <Maximize :size="15" aria-hidden="true" />适应宽度
          </button>
          <button type="button" class="btn btn-ghost btn-sm" @click="resetZoom">100%</button>
        </div>
        <div class="review-toolbar-group">
          <span class="toolbar-label">节点</span>
          <button type="button" class="btn btn-secondary btn-sm" @click="expandAll">展开全部</button>
          <button type="button" class="btn btn-secondary btn-sm" @click="collapseAll">折叠全部</button>
        </div>
        <div class="review-toolbar-group review-ai-actions">
          <span class="toolbar-label">AI 审查</span>
          <button type="button" class="btn btn-secondary btn-sm" @click="openPromptModal">
            <Sparkles :size="15" aria-hidden="true" />生成 AI 审查提示词
          </button>
          <button type="button" class="btn btn-primary btn-sm" @click="openImportModal">
            <ClipboardPaste :size="15" aria-hidden="true" />导入审查结果
          </button>
        </div>
      </div>

      <section v-if="reviewView.review" class="review-findings-strip card" aria-label="AI 审查发现">
        <div class="review-findings-head">
          <div class="row wrap-row">
            <strong class="review-findings-title"><AlertTriangle :size="16" aria-hidden="true" />AI 审查发现</strong>
            <span class="badge badge-neutral">共 {{ findings.length }} 项</span>
            <span v-if="severityCounts.HIGH" class="badge badge-danger">严重 {{ severityCounts.HIGH }}</span>
            <span v-if="severityCounts.MEDIUM" class="badge badge-warning">重要 {{ severityCounts.MEDIUM }}</span>
            <span v-if="severityCounts.LOW" class="badge badge-info">一般 {{ severityCounts.LOW }}</span>
            <span v-if="reviewView.stale" class="badge badge-warning">审查结果已过期</span>
          </div>
          <span class="tiny muted">审查时间 {{ formatDateTime(reviewView.review.createdAt) }} · 基于 revision {{ reviewView.review.workspaceRevision }}</span>
        </div>
        <p class="review-findings-summary small">{{ reviewView.review.summary }}</p>
        <div v-if="visibleFindings.length" class="finding-pills">
          <button
            v-for="finding in visibleFindings"
            :key="finding.id"
            type="button"
            class="finding-pill"
            :class="[`severity-${finding.severity.toLowerCase()}`, { active: selectedFindingId === finding.id }]"
            @click="focusNode(finding.nodeType, finding.nodeId, finding.id)"
          >
            <span class="severity-dot" :class="`severity-${finding.severity.toLowerCase()}`" aria-hidden="true" />
            <span class="finding-pill-node">{{ findingNodeLabel(finding) }}</span>
            <span class="finding-pill-title">{{ finding.title }}</span>
          </button>
        </div>
        <p v-else class="small muted" style="margin: 0.5rem 0 0">本次审查未发现需要标记的问题。</p>
        <p v-if="orphanFindingCount > 0" class="tiny muted" style="margin: 0.5rem 0 0">
          有 {{ orphanFindingCount }} 项发现指向的节点已不在当前 Working Plan 中，未在画布上标记。
        </p>
      </section>
      <div v-else class="review-ai-empty card">
        <Sparkles :size="18" aria-hidden="true" />
        <div>
          <strong>尚未导入 AI 审查结果。</strong>
          <p class="small muted" style="margin: 0.2rem 0 0">
            可以先点击「生成 AI 审查提示词」交给外部 AI，再把返回的 JSON 通过「导入审查结果」粘贴回来。发现会以标记的形式显示在对应 Goal / Phase / Task 节点上。
          </p>
        </div>
      </div>

      <div v-if="reviewView.stale" class="alert alert-warning" role="status">
        {{ reviewView.staleReason }}
      </div>
      <div v-if="orphanTaskCount > 0" class="alert alert-warning" role="status">
        有 {{ orphanTaskCount }} 个任务引用了当前阶段列表中不存在的 phaseId，已暂时显示在「未归入阶段的任务」中。
      </div>

      <div class="review-shell" :class="{ 'has-panel': Boolean(selectedNode) }">
        <div v-if="viewMode === 'graph'" ref="viewportRef" class="review-viewport" aria-label="WorkPlan 全量审阅画布">
          <div class="review-stage" :style="{ width: `${stageWidth}px`, height: `${stageHeight}px` }">
            <div ref="canvasRef" class="review-canvas" :style="{ width: `${BASE_WIDTH}px`, transform: `scale(${scale})` }">
              <svg
                class="review-dependency-layer"
                :width="BASE_WIDTH"
                :height="Math.max(canvasHeight, 1)"
                :viewBox="`0 0 ${BASE_WIDTH} ${Math.max(canvasHeight, 1)}`"
                aria-hidden="true"
              >
                <defs>
                  <marker id="review-arrowhead" markerWidth="10" markerHeight="8" refX="9" refY="4" orient="auto" markerUnits="userSpaceOnUse">
                    <path d="M 0 0 L 9 4 L 0 8 z" class="review-arrowhead" />
                  </marker>
                  <marker id="review-arrowhead-related" markerWidth="10" markerHeight="8" refX="9" refY="4" orient="auto" markerUnits="userSpaceOnUse">
                    <path d="M 0 0 L 9 4 L 0 8 z" class="review-arrowhead related" />
                  </marker>
                </defs>
                <path
                  v-for="arrow in arrows"
                  :key="arrow.id"
                  :d="arrow.d"
                  class="dependency-arrow"
                  :class="{
                    related: arrow.related,
                    dimmed: selectedNode?.kind === 'TASK' && !arrow.related,
                  }"
                  :marker-end="arrow.related ? 'url(#review-arrowhead-related)' : 'url(#review-arrowhead)'"
                />
              </svg>

              <article
                ref="goalEl"
                class="review-node goal-node hierarchy-node hierarchy-node--goal"
                :class="{
                  selected: isSelected('GOAL', plan.goal.id),
                  'has-findings': nodeFindings('GOAL', plan.goal.id).length > 0,
                }"
                role="button"
                tabindex="0"
                :aria-pressed="isSelected('GOAL', plan.goal.id)"
                :aria-label="`查看目标 ${plan.goal.title} 的详细内容`"
                @click="selectNode('GOAL', plan.goal.id)"
                @keydown.enter.prevent="selectNode('GOAL', plan.goal.id)"
                @keydown.space.prevent="selectNode('GOAL', plan.goal.id)"
              >
                <div class="node-head">
                  <span class="node-kind hierarchy-kind hierarchy-kind--goal"><Target :size="14" aria-hidden="true" />Goal</span>
                  <div class="badge-row">
                    <StatusBadge :status="overview.goal.status" :label="goalStatusLabel(overview.goal.status)" />
                    <span class="badge badge-neutral">{{ priorityLabel(overview.goal.priority) }}优先级</span>
                    <button
                      v-if="nodeFindings('GOAL', plan.goal.id).length"
                      type="button"
                      class="finding-chip"
                      :class="severityClass(nodeFindings('GOAL', plan.goal.id))"
                      @click.stop="openFirstFinding('GOAL', plan.goal.id)"
                    >
                      <AlertTriangle :size="13" aria-hidden="true" />AI 发现 {{ nodeFindings('GOAL', plan.goal.id).length }} 项
                    </button>
                  </div>
                </div>
                <h2 class="goal-node-title">{{ plan.goal.title }}</h2>
                <p v-if="plan.goal.description" class="node-desc">{{ plan.goal.description }}</p>
                <div class="node-block">
                  <span class="node-label">目标预期成果</span>
                  <p class="node-text">{{ plan.goal.expectedResult }}</p>
                </div>
                <div class="node-block">
                  <span class="node-label">目标验收标准</span>
                  <ul class="criteria-list">
                    <li v-for="(criterion, index) in plan.goal.completionCriteria" :key="index">{{ criterion }}</li>
                  </ul>
                </div>
                <div class="node-meta">
                  <span><Clock :size="13" aria-hidden="true" />{{ plan.goal.startDate ? formatDate(plan.goal.startDate) : '未设置开始' }} → {{ plan.goal.dueDate ? formatDate(plan.goal.dueDate) : '未设置截止' }}</span>
                  <span>基准 {{ workspace.baseVersionId.slice(0, 8) }}… · revision {{ workspace.revision }}</span>
                </div>
              </article>

              <div v-if="reviewGroups.length" class="goal-connector" aria-hidden="true"></div>

              <div v-if="reviewGroups.length" class="phase-stack">
                <div v-for="group in reviewGroups" :key="group.id" class="phase-wrap">
                  <article
                    :ref="(el) => group.phase && setPhaseEl(group.phase.id, el)"
                    class="review-node phase-node hierarchy-node hierarchy-node--phase"
                    :class="{
                      selected: Boolean(group.phase) && isSelected('PHASE', group.phase!.id),
                      collapsed: isGroupCollapsed(group.id),
                      'has-findings': Boolean(group.phase) && nodeFindings('PHASE', group.phase!.id).length > 0,
                      'unphased-node': group.pseudo,
                    }"
                    :role="group.pseudo ? undefined : 'button'"
                    :tabindex="group.pseudo ? undefined : 0"
                    :aria-pressed="group.phase ? isSelected('PHASE', group.phase.id) : undefined"
                    :aria-label="group.phase ? `查看阶段 ${group.phase.name} 的详细内容` : undefined"
                    @click="selectGroup(group)"
                    @keydown.enter.prevent="selectGroup(group)"
                    @keydown.space.prevent="selectGroup(group)"
                  >
                    <div class="node-head">
                      <span
                        class="node-kind hierarchy-kind"
                        :class="group.phase ? 'hierarchy-kind--phase' : 'hierarchy-kind--unphased'"
                      >
                        <template v-if="group.phase">
                          <Layers3 :size="14" aria-hidden="true" />Phase {{ group.phase.sequence }}
                        </template>
                        <template v-else>
                          <ListChecks :size="14" aria-hidden="true" />无阶段
                        </template>
                      </span>
                      <div class="badge-row">
                        <StatusBadge
                          v-if="group.runtime"
                          :status="group.runtime.status"
                          :label="phaseStatusLabel(group.runtime.status)"
                        />
                        <span v-else-if="group.phase" class="badge badge-neutral">草稿 · 未进入运行时</span>
                        <span class="badge badge-neutral">{{ group.tasks.length }} 个任务</span>
                        <button
                          v-if="group.phase && nodeFindings('PHASE', group.phase.id).length"
                          type="button"
                          class="finding-chip"
                          :class="severityClass(nodeFindings('PHASE', group.phase.id))"
                          @click.stop="openFirstFinding('PHASE', group.phase.id)"
                        >
                          <AlertTriangle :size="13" aria-hidden="true" />AI 发现 {{ nodeFindings('PHASE', group.phase.id).length }} 项
                        </button>
                        <button
                          type="button"
                          class="icon-button node-toggle"
                          :aria-expanded="!isGroupCollapsed(group.id)"
                          :aria-label="isGroupCollapsed(group.id) ? `展开阶段 ${group.phase?.name ?? '无阶段任务'}` : `折叠阶段 ${group.phase?.name ?? '无阶段任务'}`"
                          @click.stop="toggleGroup(group.id)"
                        >
                          <ChevronRight v-if="isGroupCollapsed(group.id)" :size="17" aria-hidden="true" />
                          <ChevronDown v-else :size="17" aria-hidden="true" />
                        </button>
                      </div>
                    </div>

                    <template v-if="group.phase">
                      <h2 class="phase-node-title">{{ group.phase.name }}</h2>
                      <p v-if="group.phase.description && !isGroupCollapsed(group.id)" class="node-desc">{{ group.phase.description }}</p>
                    </template>
                    <template v-else>
                      <h2 class="phase-node-title">未归入阶段的任务</h2>
                      <p v-if="!isGroupCollapsed(group.id)" class="node-desc">这些任务直接属于 Goal，没有归入任何 Phase；它们不是系统推断出的阶段依赖。</p>
                    </template>

                    <template v-if="!isGroupCollapsed(group.id)">
                      <template v-if="group.phase">
                        <div class="node-block">
                          <span class="node-label">阶段目标（预期成果）</span>
                          <p class="node-text">{{ group.phase.expectedResult }}</p>
                        </div>
                        <div class="node-block">
                          <span class="node-label">阶段验收标准</span>
                          <ul class="criteria-list">
                            <li v-for="(criterion, index) in group.phase.acceptanceCriteria" :key="index">{{ criterion }}</li>
                          </ul>
                        </div>
                        <div v-if="group.phase.requiredEvidence?.length" class="node-block">
                          <span class="node-label">必需验收证据</span>
                          <ul class="criteria-list">
                            <li v-for="(item, index) in group.phase.requiredEvidence" :key="index">{{ item }}</li>
                          </ul>
                        </div>
                        <div v-if="group.runtime?.latestAcceptance" class="node-meta">
                          <span>最近阶段验收：{{ group.runtime.latestAcceptance.result }} · {{ formatDateTime(group.runtime.latestAcceptance.acceptedAt) }}</span>
                        </div>
                      </template>

                      <div class="phase-tasks-head">
                        <span class="node-label">所属任务</span>
                        <span class="tiny muted">卡片在有限宽度内自动换行</span>
                      </div>
                      <div v-if="group.tasks.length" class="task-grid">
                        <article
                          v-for="taskNode in group.tasks"
                          :key="taskNode.task.id"
                          :ref="(el) => setTaskEl(taskNode.task.id, el)"
                          class="review-node task-node hierarchy-node hierarchy-node--task"
                          :class="{
                            selected: isSelected('TASK', taskNode.task.id),
                            expanded: isTaskExpanded(taskNode.task.id),
                            'has-findings': nodeFindings('TASK', taskNode.task.id).length > 0,
                          }"
                          role="button"
                          tabindex="0"
                          :aria-pressed="isSelected('TASK', taskNode.task.id)"
                          :aria-label="`查看任务 ${taskNode.task.title} 的详细内容`"
                          @click.stop="selectNode('TASK', taskNode.task.id)"
                          @keydown.enter.stop.prevent="selectNode('TASK', taskNode.task.id)"
                          @keydown.space.stop.prevent="selectNode('TASK', taskNode.task.id)"
                        >
                          <div class="node-head task-head">
                            <span class="node-kind hierarchy-kind hierarchy-kind--task"><ListChecks :size="13" aria-hidden="true" />Task</span>
                            <div class="badge-row">
                              <StatusBadge
                                v-if="taskNode.runtime"
                                :status="taskNode.runtime.status"
                                :label="taskStatusLabel(taskNode.runtime.status)"
                              />
                              <span v-else class="badge badge-neutral">草稿</span>
                              <button
                                v-if="nodeFindings('TASK', taskNode.task.id).length"
                                type="button"
                                class="finding-chip compact"
                                :class="severityClass(nodeFindings('TASK', taskNode.task.id))"
                                :aria-label="`查看该任务的 ${nodeFindings('TASK', taskNode.task.id).length} 项 AI 审查发现`"
                                @click.stop="openFirstFinding('TASK', taskNode.task.id)"
                              >
                                <AlertTriangle :size="13" aria-hidden="true" />{{ nodeFindings('TASK', taskNode.task.id).length }}
                              </button>
                              <button
                                type="button"
                                class="icon-button node-toggle"
                                :aria-expanded="isTaskExpanded(taskNode.task.id)"
                                :aria-label="isTaskExpanded(taskNode.task.id) ? `折叠任务 ${taskNode.task.title}` : `展开任务 ${taskNode.task.title}`"
                                @click.stop="toggleTask(taskNode.task.id)"
                              >
                                <ChevronRight v-if="!isTaskExpanded(taskNode.task.id)" :size="16" aria-hidden="true" />
                                <ChevronDown v-else :size="16" aria-hidden="true" />
                              </button>
                            </div>
                          </div>
                          <h3 class="task-node-title">{{ taskNode.task.title }}</h3>
                          <div v-if="taskNode.runtime" class="task-quick-meta">
                            <span>{{ priorityLabel(taskNode.runtime.priority) }}优先级</span>
                            <span v-if="taskNode.runtime.plannedDate">{{ formatShortDate(taskNode.runtime.plannedDate) }}</span>
                            <span v-if="taskNode.runtime.estimatedDuration">{{ taskNode.runtime.estimatedDuration }} 分钟</span>
                          </div>
                          <template v-if="isTaskExpanded(taskNode.task.id)">
                            <p v-if="taskNode.task.description" class="node-desc">{{ taskNode.task.description }}</p>
                            <div class="node-block">
                              <span class="node-label">任务完成标准</span>
                              <ul class="criteria-list">
                                <li v-for="(criterion, index) in taskNode.task.completionCriteria" :key="index">{{ criterion }}</li>
                              </ul>
                            </div>
                            <div class="node-block">
                              <span class="node-label">执行标准</span>
                              <ul class="criteria-list execution-list">
                                <li><strong>30%</strong> {{ taskNode.task.execution30 }}</li>
                                <li><strong>60%</strong> {{ taskNode.task.execution60 }}</li>
                                <li><strong>100%</strong> {{ taskNode.task.execution100 }}</li>
                              </ul>
                            </div>
                            <div v-if="prerequisitesByTask.get(taskNode.task.id)?.length" class="node-block">
                              <span class="node-label">前置依赖</span>
                              <ul class="criteria-list dependency-list">
                                <li v-for="link in prerequisitesByTask.get(taskNode.task.id)" :key="link.id">{{ link.title }}</li>
                              </ul>
                            </div>
                          </template>
                          <p v-else class="tiny muted task-collapsed-hint">
                            完成标准 {{ taskNode.task.completionCriteria.length }} 条 · 点击箭头展开任务详情
                          </p>
                        </article>
                      </div>
                      <p v-else class="tiny muted empty-inline">该阶段还没有任务。</p>
                    </template>
                    <p v-else class="tiny muted collapsed-hint">
                      已折叠阶段内容与 {{ group.tasks.length }} 个任务。点击右侧箭头展开。
                    </p>
                  </article>
                </div>
              </div>
              <p v-else class="tiny muted no-groups">当前 Working Plan 还没有阶段或任务。</p>
            </div>
          </div>
        </div>

        <ReviewListView
          v-else
          ref="listViewRef"
          :goal="plan.goal"
          :review-groups="reviewGroups"
          :overview="overview"
          :selected-node="selectedNode"
          :collapsed-group-ids="collapsedGroupIds"
          :expanded-task-ids="expandedTaskIds"
          :prerequisites-by-task="prerequisitesByTask"
          :findings-by-node="findingsByNode"
          @select="selectNode"
          @toggle-group="toggleGroup"
          @toggle-task="toggleTask"
          @open-finding="openFirstFinding"
        />

        <aside v-if="selectedNode" class="review-detail card" :aria-label="detailPanelLabel">
          <div class="detail-top">
            <p class="eyebrow" style="margin: 0">节点详情</p>
            <button type="button" class="icon-button" aria-label="关闭节点详情" @click="selectedNode = null">
              <X :size="16" aria-hidden="true" />
            </button>
          </div>

          <template v-if="selectedNode.kind === 'GOAL'">
            <span class="node-kind hierarchy-kind hierarchy-kind--goal"><Target :size="14" aria-hidden="true" />Goal</span>
            <h2 class="detail-title">{{ plan.goal.title }}</h2>
            <div class="badge-row detail-badges">
              <StatusBadge :status="overview.goal.status" :label="goalStatusLabel(overview.goal.status)" />
              <span class="badge badge-neutral">{{ priorityLabel(overview.goal.priority) }}优先级</span>
            </div>
            <div class="detail-links">
              <RouterLink :to="routes.goalDetail(plan.goal.id)" class="btn btn-secondary btn-sm">
                <ExternalLink :size="14" aria-hidden="true" />打开目标详情
              </RouterLink>
            </div>
            <div class="detail-field">
              <span class="node-label">目标描述</span>
              <p class="node-text">{{ plan.goal.description || '未填写描述' }}</p>
            </div>
            <div class="detail-field">
              <span class="node-label">预期成果</span>
              <p class="node-text">{{ plan.goal.expectedResult }}</p>
            </div>
            <div class="detail-field">
              <span class="node-label">目标验收标准</span>
              <ul class="criteria-list">
                <li v-for="(criterion, index) in plan.goal.completionCriteria" :key="index">{{ criterion }}</li>
              </ul>
            </div>
            <div class="detail-field">
              <span class="node-label">正式日期</span>
              <p class="node-text">{{ plan.goal.startDate ? formatDate(plan.goal.startDate) : '未设置开始' }} → {{ plan.goal.dueDate ? formatDate(plan.goal.dueDate) : '未设置截止' }}</p>
            </div>
          </template>

          <template v-else-if="selectedNode.kind === 'PHASE' && selectedPhase">
            <span class="node-kind hierarchy-kind hierarchy-kind--phase"><Layers3 :size="14" aria-hidden="true" />Phase {{ selectedPhase.sequence }}</span>
            <h2 class="detail-title">{{ selectedPhase.name }}</h2>
            <div class="badge-row detail-badges">
              <StatusBadge
                v-if="selectedPhaseRuntime"
                :status="selectedPhaseRuntime.status"
                :label="phaseStatusLabel(selectedPhaseRuntime.status)"
              />
              <span v-else class="badge badge-neutral">草稿 · 未进入运行时</span>
              <span class="badge badge-neutral">{{ phaseGroups.find((group) => group.id === selectedPhase?.id)?.tasks.length ?? 0 }} 个任务</span>
            </div>
            <div class="detail-links">
              <RouterLink
                v-if="selectedPhaseRuntime"
                :to="routes.phaseDetail(goalId, selectedPhase.id)"
                class="btn btn-secondary btn-sm"
              >
                <ExternalLink :size="14" aria-hidden="true" />打开阶段详情
              </RouterLink>
              <p v-else class="detail-link-note">草稿阶段尚未进入当前正式计划，暂无阶段详情页可打开。</p>
            </div>
            <div class="detail-field">
              <span class="node-label">阶段描述</span>
              <p class="node-text">{{ selectedPhase.description || '未填写描述' }}</p>
            </div>
            <div class="detail-field">
              <span class="node-label">阶段目标（预期成果）</span>
              <p class="node-text">{{ selectedPhase.expectedResult }}</p>
            </div>
            <div class="detail-field">
              <span class="node-label">阶段验收标准</span>
              <ul class="criteria-list">
                <li v-for="(criterion, index) in selectedPhase.acceptanceCriteria" :key="index">{{ criterion }}</li>
              </ul>
            </div>
            <div v-if="selectedPhase.requiredEvidence?.length" class="detail-field">
              <span class="node-label">必需验收证据</span>
              <ul class="criteria-list">
                <li v-for="(item, index) in selectedPhase.requiredEvidence" :key="index">{{ item }}</li>
              </ul>
            </div>
            <div v-if="selectedPhaseRuntime?.latestAcceptance" class="detail-field">
              <span class="node-label">最近阶段验收</span>
              <p class="node-text">
                {{ selectedPhaseRuntime.latestAcceptance.result }} · {{ formatDateTime(selectedPhaseRuntime.latestAcceptance.acceptedAt) }}
                <template v-if="selectedPhaseRuntime.latestAcceptance.reason"> · {{ selectedPhaseRuntime.latestAcceptance.reason }}</template>
              </p>
            </div>
          </template>

          <template v-else-if="selectedNode.kind === 'TASK' && selectedTask">
            <span class="node-kind hierarchy-kind hierarchy-kind--task"><ListChecks :size="14" aria-hidden="true" />Task</span>
            <h2 class="detail-title">{{ selectedTask.title }}</h2>
            <div class="badge-row detail-badges">
              <StatusBadge
                v-if="selectedTaskRuntime"
                :status="selectedTaskRuntime.status"
                :label="taskStatusLabel(selectedTaskRuntime.status)"
              />
              <span v-else class="badge badge-neutral">草稿 · 未进入运行时</span>
              <span v-if="selectedTaskRuntime" class="badge badge-neutral">{{ priorityLabel(selectedTaskRuntime.priority) }}优先级</span>
              <span class="badge badge-neutral">{{ selectedTask.phaseId ? phaseById.get(selectedTask.phaseId)?.name ?? '未知阶段' : '无阶段' }}</span>
            </div>
            <div class="detail-links">
              <RouterLink
                v-if="selectedTaskRuntime"
                :to="routes.taskDetail(selectedTask.id)"
                class="btn btn-secondary btn-sm"
              >
                <ExternalLink :size="14" aria-hidden="true" />打开任务详情
              </RouterLink>
              <p v-else class="detail-link-note">草稿任务尚未进入当前正式计划，暂无任务详情页可打开。</p>
            </div>
            <div class="detail-field">
              <span class="node-label">任务描述</span>
              <p class="node-text">{{ selectedTask.description || '未填写描述' }}</p>
            </div>
            <div class="detail-field">
              <span class="node-label">任务完成标准</span>
              <ul class="criteria-list">
                <li v-for="(criterion, index) in selectedTask.completionCriteria" :key="index">{{ criterion }}</li>
              </ul>
            </div>
            <div class="detail-field">
              <span class="node-label">执行标准</span>
              <ul class="criteria-list execution-list">
                <li><strong>30%</strong> {{ selectedTask.execution30 }}</li>
                <li><strong>60%</strong> {{ selectedTask.execution60 }}</li>
                <li><strong>100%</strong> {{ selectedTask.execution100 }}</li>
              </ul>
            </div>
            <div v-if="selectedTaskRuntime" class="detail-field">
              <span class="node-label">运行与日程</span>
              <p class="node-text">
                计划日期：{{ selectedTaskRuntime.plannedDate ? formatShortDate(selectedTaskRuntime.plannedDate) : '未安排' }}
                <template v-if="selectedTaskRuntime.plannedTime"> · {{ selectedTaskRuntime.plannedTime }}</template>
                <template v-if="selectedTaskRuntime.estimatedDuration"> · 预计 {{ selectedTaskRuntime.estimatedDuration }} 分钟</template>
              </p>
            </div>
            <div class="detail-field">
              <span class="node-label">前置依赖（{{ selectedPrerequisites.length }}）</span>
              <ul v-if="selectedPrerequisites.length" class="criteria-list dependency-list">
                <li v-for="link in selectedPrerequisites" :key="link.id">
                  {{ link.title }}
                  <span v-if="link.status" class="tiny muted">· {{ taskStatusLabel(link.status) }}</span>
                </li>
              </ul>
              <p v-else class="node-text">没有前置依赖。</p>
            </div>
            <div class="detail-field">
              <span class="node-label">后续依赖此任务（{{ selectedDependents.length }}）</span>
              <ul v-if="selectedDependents.length" class="criteria-list dependency-list">
                <li v-for="link in selectedDependents" :key="link.id">
                  {{ link.title }}
                  <span v-if="link.status" class="tiny muted">· {{ taskStatusLabel(link.status) }}</span>
                </li>
              </ul>
              <p v-else class="node-text">没有其他任务依赖它。</p>
            </div>
          </template>

          <section class="detail-findings">
            <h3 class="detail-section-title"><AlertTriangle :size="15" aria-hidden="true" />AI 审查发现（{{ selectedFindings.length }}）</h3>
            <p v-if="selectedFindings.length === 0" class="tiny muted">该节点没有 AI 审查发现。</p>
            <div
              v-for="finding in selectedFindings"
              :key="finding.id"
              class="finding-card"
              :class="`severity-${finding.severity.toLowerCase()}`"
            >
              <button
                type="button"
                class="finding-toggle"
                :aria-expanded="selectedFindingId === finding.id"
                @click="selectedFindingId = selectedFindingId === finding.id ? null : finding.id"
              >
                <span class="severity-dot" :class="`severity-${finding.severity.toLowerCase()}`" aria-hidden="true" />
                <span class="finding-title">{{ finding.title }}</span>
                <span class="badge" :class="finding.severity === 'HIGH' ? 'badge-danger' : finding.severity === 'MEDIUM' ? 'badge-warning' : 'badge-info'">
                  {{ severityLabel(finding.severity) }}
                </span>
                <ChevronRight v-if="selectedFindingId !== finding.id" :size="16" aria-hidden="true" />
                <ChevronDown v-else :size="16" aria-hidden="true" />
              </button>
              <div v-if="selectedFindingId === finding.id" class="finding-body">
                <p class="finding-description">{{ finding.description }}</p>
                <div class="finding-section">
                  <h4>审查依据</h4>
                  <ul class="criteria-list">
                    <li v-for="(evidence, index) in finding.evidence" :key="index">{{ evidence }}</li>
                  </ul>
                </div>
                <div class="finding-section suggestion">
                  <h4>修改建议</h4>
                  <p>{{ finding.suggestion }}</p>
                </div>
              </div>
            </div>
          </section>
        </aside>
      </div>

      <div class="review-legend">
        <span v-if="viewMode === 'graph'" class="legend-item"><span class="legend-line solid" aria-hidden="true"></span>实线连接：Goal → Phase → Task 的归属关系</span>
        <span v-else class="legend-item"><span class="legend-arrow" aria-hidden="true">≡</span>列表视图：纵向展示 Goal → Phase → Task 归属，不绘制依赖箭头</span>
        <span v-if="viewMode === 'graph'" class="legend-item"><span class="legend-arrow" aria-hidden="true">→</span>带箭头的曲线：真实任务依赖（前置任务 → 依赖它的任务）</span>
        <span class="legend-item"><span class="severity-dot severity-high" aria-hidden="true"></span>AI 审查发现标记（按严重程度着色）</span>
        <span class="legend-item muted">不根据阶段顺序或卡片排列推断阶段依赖或任务依赖；本页只读，不修改任何计划数据。</span>
      </div>
    </template>

    <BaseModal
      :open="promptModalOpen"
      size="xl"
      title="AI 审查提示词 · WorkPlan 全量审阅"
      subtitle="复制给外部 AI；拿到审查发现 JSON 后再导入本页"
      @close="promptModalOpen = false"
    >
      <div class="stack">
        <div class="alert alert-info">
          提示词会提供完整 Working Plan、目标 / 阶段 / 任务运行时状态、验收数据与相关执行记录（最多 100 条记录、50 条反馈）。AI 只能返回审查发现，不会修改任何计划数据。
        </div>
        <div v-if="promptLoading" class="card card-pad"><LoadingBlock :rows="4" label="正在生成审查提示词" /></div>
        <div v-else-if="promptError" class="alert alert-danger" role="alert">
          {{ promptError }}
          <button type="button" class="btn btn-sm btn-secondary" style="margin-left: 0.5rem" @click="loadReviewPrompt">重试</button>
        </div>
        <template v-else-if="promptResult">
          <div class="row wrap-row">
            <span class="badge badge-success">JSON 输出 · 只读审查</span>
            <span class="mono tiny">requestId · {{ promptResult.requestId }}</span>
            <span class="tiny muted">基准 revision {{ promptResult.workspaceRevision }}</span>
          </div>
          <div class="field">
            <label class="label" for="review-prompt-text">完整审查提示词</label>
            <textarea id="review-prompt-text" class="textarea prompt-text" readonly rows="16" :value="promptResult.prompt" />
          </div>
          <div class="alert alert-info">
            把提示词发给外部 AI，把它返回的 JSON 通过本页的「导入审查结果」粘贴回来。导入时系统会校验节点引用和计划版本基准。
          </div>
        </template>
      </div>
      <template #footer>
        <button type="button" class="btn btn-secondary" @click="promptModalOpen = false">关闭</button>
        <button v-if="promptResult" type="button" class="btn btn-secondary" @click="downloadReviewPrompt">
          <Download :size="15" aria-hidden="true" />下载提示词
        </button>
        <button v-if="promptResult" type="button" class="btn btn-primary" @click="copyReviewPrompt">
          <Copy :size="15" aria-hidden="true" />{{ copiedPrompt ? '已复制' : '复制提示词' }}
        </button>
      </template>
    </BaseModal>

    <BaseModal
      :open="importModalOpen"
      size="lg"
      title="导入 AI 审查结果"
      subtitle="粘贴外部 AI 返回的审查 JSON；只读显示，不修改计划"
      @close="importModalOpen = false"
    >
      <div class="stack">
        <div class="alert alert-info">
          支持纯 JSON、Markdown 代码块或带少量说明文字的文本。系统会校验结构、requestId / baseVersionId / revision，以及每个发现指向的节点是否真实存在；校验通过后只保存审查发现。
        </div>
        <div class="field">
          <label class="label" for="review-import-text">AI 返回的审查结果 JSON</label>
          <textarea
            id="review-import-text"
            v-model="rawReviewJson"
            class="textarea json-text"
            rows="12"
            spellcheck="false"
            placeholder="把外部 AI 返回的审查发现 JSON 粘贴到这里"
          />
          <p class="help">校验失败时粘贴内容会保留，可修正后重试；导入成功后输入框会清空。</p>
        </div>
        <div v-if="reviewImportError" class="alert alert-danger" role="alert">导入失败：{{ reviewImportError }}</div>
        <div v-if="reviewImportResult && !reviewImportResult.valid" class="alert alert-danger" role="alert">
          <strong>校验未通过：发现 {{ reviewImportResult.errors.length }} 个问题，未保存审查结果。</strong>
          <p class="small" style="margin: 0.3rem 0 0">请修正 AI 输出后重新粘贴；你当前粘贴的内容仍保留在上方输入框中。</p>
          <ul class="issue-list">
            <li v-for="(issue, index) in reviewImportResult.errors" :key="index">
              <span class="mono tiny">{{ issue.path }}</span>
              <span class="badge badge-danger tiny-badge">{{ issue.code }}</span>
              <span class="small">{{ issue.message }}</span>
            </li>
          </ul>
        </div>
      </div>
      <template #footer>
        <button type="button" class="btn btn-secondary" :disabled="reviewImporting" @click="importModalOpen = false">取消</button>
        <button type="button" class="btn btn-ghost" :disabled="reviewImporting || !rawReviewJson.trim()" @click="rawReviewJson = ''">清空</button>
        <button type="button" class="btn btn-primary" :disabled="reviewImporting || !rawReviewJson.trim()" @click="importReview">
          <LoaderCircle v-if="reviewImporting" :size="16" class="spin" aria-hidden="true" />
          <ClipboardPaste v-else :size="16" aria-hidden="true" />
          {{ reviewImporting ? '正在解析与校验…' : '解析并导入' }}
        </button>
      </template>
    </BaseModal>
  </div>
</template>

<style scoped>
.review-page {
  min-width: 0;
}

.review-toolbar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--space-sm) var(--space-md);
  padding: var(--space-sm) var(--space-md);
  position: sticky;
  top: 0.25rem;
  z-index: 5;
  background: rgba(255, 255, 255, 0.96);
  backdrop-filter: blur(6px);
}

.review-toolbar-group {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--space-xs);
}

.toolbar-label {
  font-size: 0.72rem;
  font-weight: 700;
  letter-spacing: 0.08em;
  color: var(--color-muted-foreground);
  text-transform: uppercase;
}

.review-toolbar .btn-icon {
  min-width: 36px;
  width: 36px;
  padding: 0.3rem;
}

.zoom-value {
  min-width: 3.2rem;
  text-align: center;
  font-variant-numeric: tabular-nums;
  font-weight: 700;
  font-size: 0.85rem;
  color: var(--color-primary-dark);
}

.review-ai-actions {
  margin-left: auto;
}

.review-ai-empty {
  display: flex;
  gap: 0.7rem;
  align-items: flex-start;
  padding: 0.85rem 1rem;
  border: 1px dashed var(--color-border-strong);
  border-radius: var(--radius-md);
  background: var(--color-surface-soft);
  color: var(--color-primary-dark);
}

.review-findings-strip {
  padding: 0.85rem 1rem;
}

.review-findings-head {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 0.4rem 1rem;
}

.review-findings-title {
  display: inline-flex;
  align-items: center;
  gap: 0.35rem;
  color: var(--color-primary-dark);
}

.review-findings-summary {
  margin: 0.5rem 0 0;
  color: var(--color-muted-foreground);
}

.finding-pills {
  display: flex;
  flex-wrap: wrap;
  gap: 0.45rem;
  margin-top: 0.6rem;
}

.finding-pill {
  display: inline-flex;
  align-items: center;
  gap: 0.4rem;
  max-width: 100%;
  padding: 0.35rem 0.6rem;
  border-radius: 999px;
  border: 1px solid var(--color-border);
  background: var(--color-surface);
  color: var(--color-foreground);
  font-size: 0.78rem;
  line-height: 1.3;
  text-align: left;
}

.finding-pill:hover,
.finding-pill.active {
  border-color: var(--color-primary);
  background: var(--color-primary-soft);
}

.finding-pill.severity-high {
  border-color: #f0b5b5;
  background: #fff7f7;
}

.finding-pill.severity-medium {
  border-color: #f0d49a;
  background: #fffdf5;
}

.finding-pill-node {
  font-weight: 700;
  color: var(--color-primary-dark);
  white-space: nowrap;
}

.finding-pill-title {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.severity-dot {
  display: inline-block;
  width: 9px;
  height: 9px;
  border-radius: 50%;
  flex: 0 0 auto;
  background: var(--color-muted-foreground);
}

.severity-dot.severity-high {
  background: #dc2626;
}

.severity-dot.severity-medium {
  background: #d97706;
}

.severity-dot.severity-low {
  background: #0284c7;
}

.review-shell {
  display: flex;
  gap: var(--space-md);
  align-items: stretch;
  min-width: 0;
}

.review-viewport {
  flex: 1 1 auto;
  min-width: 0;
  height: clamp(560px, calc(100vh - 280px), 960px);
  overflow: auto;
  padding: 1.25rem 1rem 2rem;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-lg);
  background-color: #eef6f2;
  background-image: radial-gradient(circle at 1px 1px, rgba(15, 118, 110, 0.16) 1px, transparent 0);
  background-size: 18px 18px;
  overscroll-behavior: contain;
}

.review-stage {
  position: relative;
  margin: 0 auto;
}

.review-canvas {
  position: relative;
  transform-origin: top left;
  padding: 0.6rem 0.4rem 1.4rem;
}

.review-dependency-layer {
  position: absolute;
  inset: 0;
  z-index: 0;
  overflow: visible;
  pointer-events: none;
}

.dependency-arrow {
  fill: none;
  stroke: var(--color-primary-strong);
  stroke-width: 2;
  opacity: 0.82;
  transition: opacity 160ms ease, stroke 160ms ease;
}

.review-arrowhead {
  fill: var(--color-primary-strong);
}

.review-arrowhead.related {
  fill: var(--color-accent-strong);
}

.dependency-arrow.related {
  stroke: var(--color-accent-strong);
  stroke-width: 2.8;
  opacity: 1;
}

.dependency-arrow.dimmed {
  opacity: 0.18;
}

.review-node {
  position: relative;
  z-index: 1;
  outline-offset: 4px;
}

.review-node:hover:not(.selected) {
  border-color: var(--color-border-strong);
}

.review-node.has-findings {
  border-color: #e5b779;
}

.review-node.has-findings.selected {
  border-color: var(--color-accent-strong);
}

.review-node:focus-visible {
  outline: 3px solid var(--color-ring);
}

.goal-node {
  max-width: 880px;
  margin: 0 auto;
  padding: var(--space-md) var(--space-lg);
  background: linear-gradient(180deg, #ffffff 0%, #f8fcfb 100%);
}

.goal-node-title {
  margin: 0.35rem 0 0;
  font-size: 1.35rem;
  color: var(--color-primary-dark);
}

.goal-connector {
  position: relative;
  width: 2px;
  height: 30px;
  margin: 0 auto;
  background: var(--color-primary);
}

.goal-connector::after {
  content: '';
  position: absolute;
  left: 50%;
  bottom: -1px;
  width: 8px;
  height: 8px;
  border-radius: 50%;
  background: var(--color-primary);
  transform: translate(-50%, 50%);
}

.phase-stack {
  position: relative;
  display: flex;
  flex-direction: column;
  gap: 26px;
  padding-left: 30px;
}

.phase-stack::before {
  content: '';
  position: absolute;
  left: 7px;
  top: -2px;
  bottom: 24px;
  width: 2px;
  background: var(--color-primary);
  opacity: 0.65;
}

.phase-wrap {
  position: relative;
  min-width: 0;
}

.phase-wrap::before {
  content: '';
  position: absolute;
  left: -23px;
  top: 30px;
  width: 23px;
  height: 2px;
  background: var(--color-primary);
  opacity: 0.65;
}

.phase-wrap::after {
  content: '';
  position: absolute;
  left: -26px;
  top: 26px;
  width: 10px;
  height: 10px;
  border-radius: 50%;
  background: var(--color-surface);
  border: 2px solid var(--color-primary);
}

.phase-node {
  padding: var(--space-md) var(--space-lg);
}

.phase-node.collapsed {
  padding-bottom: var(--space-sm);
}

.phase-node.unphased-node {
  border-style: dashed;
  background: #fbfdfc;
}

.phase-node.unphased-node .phase-node-title {
  color: var(--color-muted-foreground);
}

.phase-node-title {
  margin: 0.35rem 0 0;
  font-size: 1.15rem;
  color: var(--color-primary-dark);
}

.task-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(238px, 1fr));
  gap: var(--space-sm);
  align-items: start;
}

.phase-tasks-head {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 0.75rem;
  margin: 0.9rem 0 0.5rem;
  padding-top: 0.7rem;
  border-top: 1px dashed var(--color-border);
}

.task-node {
  padding: var(--space-sm) var(--space-md);
  cursor: pointer;
}

.task-node.expanded {
  background: #fbfefd;
}

.task-node-title {
  margin: 0.3rem 0 0;
  font-size: 0.98rem;
  line-height: 1.35;
  color: var(--color-primary-dark);
}

.task-quick-meta {
  display: flex;
  flex-wrap: wrap;
  gap: 0.25rem 0.55rem;
  margin-top: 0.3rem;
  font-size: 0.72rem;
  color: var(--color-muted-foreground);
}

.task-collapsed-hint,
.collapsed-hint,
.empty-inline,
.no-groups {
  margin: 0.55rem 0 0;
}

.collapsed-hint {
  padding-top: 0.45rem;
  border-top: 1px dashed var(--color-border);
}

.node-head {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 0.4rem;
}

.node-label {
  display: block;
  font-size: 0.7rem;
  font-weight: 750;
  letter-spacing: 0.05em;
  color: var(--color-muted-foreground);
  margin-bottom: 0.2rem;
}

.node-block {
  margin-top: 0.65rem;
}

.node-text {
  margin: 0;
  font-size: 0.86rem;
  line-height: 1.55;
  color: var(--color-foreground);
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}

.node-desc {
  margin: 0.45rem 0 0;
  font-size: 0.84rem;
  line-height: 1.55;
  color: var(--color-muted-foreground);
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}

.criteria-list {
  margin: 0;
  padding-left: 1.15rem;
  display: flex;
  flex-direction: column;
  gap: 0.22rem;
  font-size: 0.84rem;
  line-height: 1.5;
  color: var(--color-foreground);
}

.criteria-list li {
  overflow-wrap: anywhere;
}

.execution-list strong {
  color: var(--color-primary-strong);
  margin-right: 0.2rem;
}

.dependency-list li {
  color: var(--color-primary-dark);
}

.node-meta {
  display: flex;
  flex-wrap: wrap;
  gap: 0.25rem 1rem;
  margin-top: 0.7rem;
  padding-top: 0.55rem;
  border-top: 1px dashed var(--color-border);
  font-size: 0.72rem;
  color: var(--color-muted-foreground);
}

.node-meta span {
  display: inline-flex;
  align-items: center;
  gap: 0.25rem;
}

.node-toggle {
  width: 30px;
  height: 30px;
  min-width: 30px;
  border-radius: 8px;
  color: var(--color-primary-strong);
}

.review-detail {
  flex: 0 0 340px;
  width: 340px;
  align-self: flex-start;
  position: sticky;
  top: 4rem;
  max-height: clamp(560px, calc(100vh - 280px), 960px);
  overflow: auto;
  padding: var(--space-md);
}

.detail-top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 0.6rem;
}

.detail-title {
  margin: 0.4rem 0 0;
  font-size: 1.15rem;
  color: var(--color-primary-dark);
  overflow-wrap: anywhere;
}

.detail-badges {
  margin-top: 0.5rem;
}

.detail-links {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--space-sm);
  margin-top: var(--space-sm);
}

.detail-link-note {
  margin: 0;
  padding: var(--space-xs) var(--space-sm);
  border-left: 3px solid var(--color-border-strong);
  border-radius: 0 var(--radius-sm) var(--radius-sm) 0;
  background: var(--color-surface-soft);
  color: var(--color-muted-foreground);
  font-size: 0.78rem;
  line-height: 1.5;
}

.detail-field {
  margin-top: 0.75rem;
}

.detail-findings {
  margin-top: 1rem;
  padding-top: 0.8rem;
  border-top: 1px solid var(--color-border);
}

.detail-section-title {
  display: flex;
  align-items: center;
  gap: 0.35rem;
  margin: 0 0 0.55rem;
  font-size: 0.88rem;
  color: var(--color-primary-dark);
}

.finding-card {
  border: 1px solid var(--color-border);
  border-left: 4px solid var(--color-border-strong);
  border-radius: var(--radius-sm);
  background: var(--color-surface);
  margin-top: 0.55rem;
  overflow: hidden;
}

.finding-card.severity-high {
  border-left-color: #dc2626;
}

.finding-card.severity-medium {
  border-left-color: #d97706;
}

.finding-card.severity-low {
  border-left-color: #0284c7;
}

.finding-toggle {
  display: flex;
  align-items: flex-start;
  gap: 0.4rem;
  width: 100%;
  padding: 0.55rem 0.6rem;
  border: 0;
  background: transparent;
  color: var(--color-foreground);
  text-align: left;
}

.finding-toggle:hover {
  background: var(--color-surface-soft);
}

.finding-toggle .severity-dot {
  margin-top: 0.32rem;
}

.finding-title {
  flex: 1 1 auto;
  font-size: 0.82rem;
  font-weight: 700;
  line-height: 1.45;
  overflow-wrap: anywhere;
}

.finding-body {
  padding: 0 0.65rem 0.7rem;
  font-size: 0.8rem;
  line-height: 1.55;
}

.finding-description {
  margin: 0 0 0.45rem;
  color: var(--color-foreground);
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}

.finding-section {
  margin-top: 0.5rem;
}

.finding-section h4 {
  margin: 0 0 0.2rem;
  font-size: 0.72rem;
  letter-spacing: 0.04em;
  color: var(--color-muted-foreground);
}

.finding-section p {
  margin: 0;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}

.finding-section.suggestion {
  padding: 0.45rem 0.55rem;
  border-radius: var(--radius-sm);
  background: var(--color-primary-soft);
  color: var(--color-primary-dark);
}

.review-legend {
  display: flex;
  flex-wrap: wrap;
  gap: 0.35rem 1.2rem;
  font-size: 0.75rem;
  color: var(--color-muted-foreground);
}

.legend-item {
  display: inline-flex;
  align-items: center;
  gap: 0.35rem;
}

.legend-item.muted {
  opacity: 0.85;
}

.legend-line {
  display: inline-block;
  width: 24px;
  height: 2px;
  background: var(--color-primary);
}

.legend-arrow {
  color: var(--color-accent-strong);
  font-weight: 800;
}

.issue-list {
  list-style: none;
  margin: 0.5rem 0 0;
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: 0.35rem;
}

.issue-list li {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  gap: 0.4rem;
}

.tiny-badge {
  font-size: 0.66rem;
  padding: 0.1rem 0.4rem;
}

@media (max-width: 1100px) {
  .review-shell {
    flex-direction: column;
  }

  .review-detail {
    flex: 1 1 auto;
    width: 100%;
    position: static;
    max-height: none;
  }

  .review-ai-actions {
    margin-left: 0;
  }
}

@media (max-width: 640px) {
  .review-toolbar {
    position: static;
  }

  .review-viewport {
    height: 68vh;
    padding: 0.85rem 0.6rem 1.4rem;
  }

  .phase-stack {
    padding-left: 20px;
  }

  .phase-wrap::before {
    left: -17px;
    width: 17px;
  }

  .phase-wrap::after {
    left: -20px;
  }

  .task-grid {
    grid-template-columns: repeat(auto-fill, minmax(210px, 1fr));
  }
}
</style>

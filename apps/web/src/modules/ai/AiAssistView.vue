<script setup lang="ts">
import { computed, nextTick, onMounted, reactive, ref, watch } from 'vue'
import { RouterLink, useRoute, useRouter } from 'vue-router'
import {
  ArrowLeft,
  ArrowRight,
  Braces,
  CircleAlert,
  CircleCheck,
  Copy,
  Download,
  FileCheck2,
  FilePenLine,
  LoaderCircle,
  RefreshCw,
  Sparkles,
  Star,
  Trash2,
} from 'lucide-vue-next'
import { api, ApiError, errorMessage } from '../../shared/api/client'
import type {
  AiApplyResult,
  AiDraftDetail,
  AiDraftListItem,
  AiExchangeResponse,
  AiImportResult,
  AiPromptFieldDefinition,
  AiPromptScene,
  AiScenesResponse,
  AiValidationIssue,
  GoalOverview,
  Workspace,
} from '../../shared/api/types'
import BaseModal from '../../shared/components/BaseModal.vue'
import ConfirmDialog from '../../shared/components/ConfirmDialog.vue'
import EmptyState from '../../shared/components/EmptyState.vue'
import ErrorBlock from '../../shared/components/ErrorBlock.vue'
import LoadingBlock from '../../shared/components/LoadingBlock.vue'
import { useAppStore } from '../../stores/app'
import { formatDateTime, phaseStatusLabel } from '../../shared/utils/format'

const route = useRoute()
const router = useRouter()
const app = useAppStore()
const goalId = computed(() => String(route.params.goalId))

const loading = ref(true)
const error = ref('')
const overview = ref<GoalOverview | null>(null)
const workspace = ref<Workspace | null>(null)
const scenes = ref<AiPromptScene[]>([])
const selectedSceneCode = ref('PLAN-001')
const formValues = reactive<Record<string, any>>({})
const formError = ref('')
const formErrorDetails = ref<Array<{ path?: string; message: string }>>([])
const generating = ref(false)

const exchange = ref<AiExchangeResponse | null>(null)
const promptModalOpen = ref(false)
const copiedPrompt = ref(false)
let copiedTimer: number | undefined

const importModalOpen = ref(false)
const rawJson = ref('')
const importing = ref(false)
const importResult = ref<AiImportResult | null>(null)
const importError = ref('')

const drafts = ref<AiDraftListItem[]>([])
const selectedDraft = ref<AiDraftDetail | null>(null)
const selectedDraftId = ref('')
const draftLoading = ref(false)
const draftError = ref('')
const savingDraft = ref('')
const applying = ref(false)

const confirmDialog = ref<null | {
  title: string
  message: string
  label: string
  tone: 'primary' | 'danger'
  action: () => Promise<unknown> | void
}>(null)
const confirmBusy = ref(false)

const CATEGORY_LABELS: Record<string, string> = {
  GOAL: '目标定义',
  PHASE_ADDED: '新增阶段',
  PHASE_MODIFIED: '修改阶段',
  PHASE_REMOVED: '移出阶段',
  PHASE_ORDER: '阶段顺序',
  TASK_ADDED: '新增任务',
  TASK_MODIFIED: '修改任务',
  TASK_REMOVED: '移出任务',
  TASK_OWNERSHIP: '任务归属',
  DEPENDENCY_ADDED: '新增依赖',
  DEPENDENCY_REMOVED: '移除依赖',
  ENVIRONMENT_ADDED: '新增环境关联',
  ENVIRONMENT_REMOVED: '移除环境关联',
  REOPEN_ACCEPTED_PHASE: '需重新打开已验收阶段',
}

const STATUS_LABELS: Record<string, string> = {
  OPEN: '待审阅',
  APPLIED: '已应用',
  DISCARDED: '已放弃',
}

const STATUS_BADGES: Record<string, string> = {
  OPEN: 'badge-pending',
  APPLIED: 'badge-success',
  DISCARDED: 'badge-neutral',
}

const jsonScenes = computed(() => scenes.value.filter((scene) => scene.outputMode === 'JSON'))
const textScenes = computed(() => scenes.value.filter((scene) => scene.outputMode === 'TEXT'))
const selectedScene = computed(() => scenes.value.find((scene) => scene.code === selectedSceneCode.value) ?? null)
const sortedDrafts = computed(() =>
  [...drafts.value].sort((a, b) => {
    if (a.retained !== b.retained) return a.retained ? -1 : 1
    return b.createdAt.localeCompare(a.createdAt)
  }),
)
const phaseOptions = computed(
  () =>
    overview.value?.phases.map((phase) => ({
      value: phase.id,
      label: `#${phase.sequence} ${phase.name}（${phaseStatusLabel(phase.status)}）`,
    })) ?? [],
)
const taskOptions = computed(
  () =>
    overview.value?.tasks.map((task) => ({
      value: task.id,
      label: `${task.title}${task.phaseName ? ` · ${task.phaseName}` : ' · 无阶段'}`,
    })) ?? [],
)
const confirmLoading = computed(() => confirmBusy.value || applying.value || savingDraft.value !== '')

function categoryLabel(category: string): string {
  return CATEGORY_LABELS[category] ?? category
}

function statusLabel(status: string): string {
  return STATUS_LABELS[status] ?? status
}

function statusBadge(status: string): string {
  return STATUS_BADGES[status] ?? 'badge-neutral'
}

function modeLabel(mode: AiPromptScene['outputMode']): string {
  return mode === 'JSON' ? 'JSON 输出 · 可导入草稿' : '文本输出 · 仅供阅读'
}

function outputModeLabel(scene: AiPromptScene): string {
  return modeLabel(scene.outputMode)
}

function emptyFieldValue(field: AiPromptFieldDefinition): unknown {
  if (field.defaultValue !== undefined) {
    return Array.isArray(field.defaultValue) ? [...field.defaultValue] : field.defaultValue
  }
  switch (field.type) {
    case 'boolean':
      return false
    case 'multiselect':
      return []
    case 'date-range':
      return { start: '', end: '' }
    default:
      return ''
  }
}

function entityOptionsFor(field: AiPromptFieldDefinition): Array<{ value: string; label: string }> {
  const entityType = field.entityType ?? (formValues.target_entity_type === 'PHASE' ? 'PHASE' : 'TASK')
  return entityType === 'PHASE' ? phaseOptions.value : taskOptions.value
}

function resetForm(scene: AiPromptScene | null) {
  for (const key of Object.keys(formValues)) delete formValues[key]
  if (!scene) return
  for (const field of scene.fields) formValues[field.key] = emptyFieldValue(field)
  for (const field of scene.fields) {
    if (field.autoFill === 'goalId') formValues[field.key] = goalId.value
    else if (field.autoFill === 'today') formValues[field.key] = app.today
  }
  if (scene.code === 'PLAN-001' && overview.value) {
    const goal = overview.value.goal
    if (!formValues.goal_description) formValues.goal_description = goal.description || goal.title
    if (!formValues.expected_outcome) formValues.expected_outcome = goal.expectedResult
    if (!formValues.deadline && goal.dueDate) formValues.deadline = goal.dueDate
    if (!formValues.priority) formValues.priority = goal.priority
  }
  if (scene.code === 'PLAN-002') {
    if (!formValues.target_entity_type) formValues.target_entity_type = 'TASK'
    if (!formValues.target_entity_id) {
      const options = formValues.target_entity_type === 'PHASE' ? phaseOptions.value : taskOptions.value
      formValues.target_entity_id = options[0]?.value ?? ''
    }
  }
  if (scene.code === 'EXEC-002' && !formValues.task_id) {
    formValues.task_id = taskOptions.value[0]?.value ?? ''
  }
  if (scene.code === 'ACCEPT-001' && !formValues.phase_id) {
    formValues.phase_id = phaseOptions.value[0]?.value ?? ''
  }
}

watch(selectedSceneCode, () => {
  formError.value = ''
  formErrorDetails.value = []
  resetForm(selectedScene.value)
})

watch(
  () => formValues.target_entity_type,
  (entityType) => {
    if (selectedSceneCode.value !== 'PLAN-002') return
    const options = entityType === 'PHASE' ? phaseOptions.value : taskOptions.value
    if (!options.some((option) => option.value === formValues.target_entity_id)) {
      formValues.target_entity_id = options[0]?.value ?? ''
    }
  },
)

function buildInputsPayload(): Record<string, unknown> {
  const scene = selectedScene.value
  if (!scene) return {}
  const payload: Record<string, unknown> = {}
  for (const field of scene.fields) {
    const value = formValues[field.key]
    if (value === undefined || value === null) continue
    if (field.type === 'lines') {
      const text = typeof value === 'string' ? value : Array.isArray(value) ? value.join('\n') : ''
      const items = text
        .split('\n')
        .map((line) => line.replace(/^[-*]\s*/, '').trim())
        .filter(Boolean)
      if (items.length > 0) payload[field.key] = items
      continue
    }
    if (field.type === 'date-range') {
      const range = value as { start?: string; end?: string }
      if (range?.start || range?.end) payload[field.key] = { start: range.start ?? '', end: range.end ?? '' }
      continue
    }
    if (field.type === 'number') {
      if (value === '') continue
      const parsed = Number(value)
      if (Number.isFinite(parsed)) payload[field.key] = parsed
      continue
    }
    if (field.type === 'boolean') {
      payload[field.key] = Boolean(value)
      continue
    }
    if (field.type === 'multiselect') {
      const list = Array.isArray(value) ? value.filter(Boolean) : []
      if (list.length > 0) payload[field.key] = list
      continue
    }
    if (typeof value === 'string') {
      const text = value.trim()
      if (text) payload[field.key] = text
      continue
    }
    payload[field.key] = value
  }
  return payload
}

async function generatePrompt() {
  if (!selectedScene.value || generating.value) return
  generating.value = true
  formError.value = ''
  formErrorDetails.value = []
  try {
    const result = await api.post<AiExchangeResponse>(`/goals/${goalId.value}/ai/exchanges`, {
      sceneCode: selectedScene.value.code,
      inputs: buildInputsPayload(),
    })
    exchange.value = result.data
    copiedPrompt.value = false
    promptModalOpen.value = true
    importResult.value = null
    importError.value = ''
  } catch (e) {
    formError.value = errorMessage(e)
    if (e instanceof ApiError) formErrorDetails.value = e.details
  } finally {
    generating.value = false
  }
}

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

async function copyPrompt() {
  if (!exchange.value) return
  const copied = await copyText(exchange.value.prompt, '提示词')
  if (copied) {
    copiedPrompt.value = true
    if (copiedTimer) window.clearTimeout(copiedTimer)
    copiedTimer = window.setTimeout(() => {
      copiedPrompt.value = false
    }, 2200)
  }
}

function downloadPrompt() {
  if (!exchange.value) return
  const blob = new Blob([exchange.value.prompt], { type: 'text/plain;charset=utf-8' })
  const url = URL.createObjectURL(blob)
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = `actionos-ai-prompt-${exchange.value.sceneCode}-${exchange.value.requestId}.txt`
  document.body.appendChild(anchor)
  anchor.click()
  anchor.remove()
  URL.revokeObjectURL(url)
  app.notify('提示词已下载为文本文件。', 'info')
}

function openImportModal() {
  importError.value = ''
  importResult.value = null
  importModalOpen.value = true
}

async function importJson() {
  if (importing.value) return
  importError.value = ''
  importResult.value = null
  if (!rawJson.value.trim()) {
    importError.value = '请先粘贴从外部 AI 复制回来的文本或 JSON。'
    return
  }
  importing.value = true
  try {
    const result = await api.post<AiImportResult>(`/goals/${goalId.value}/ai/import`, {
      rawJson: rawJson.value,
    })
    importResult.value = result.data
    if (result.data.valid && result.data.draft) {
      rawJson.value = ''
      importModalOpen.value = false
      selectedDraftId.value = result.data.draft.id
      selectedDraft.value = result.data.draft
      await refreshDraftList()
      app.notify('校验通过，已生成 AI 草稿。请审阅差异后再决定是否应用到 Working Plan。', 'success')
      await nextTick()
      document.getElementById('ai-draft-detail')?.scrollIntoView({ behavior: 'smooth', block: 'start' })
    } else {
      app.notify(`校验未通过：发现 ${result.data.errors.length} 个问题。你粘贴的内容已保留。`, 'error')
    }
  } catch (e) {
    importError.value = errorMessage(e)
  } finally {
    importing.value = false
  }
}

async function load(keepSelection = true) {
  loading.value = true
  error.value = ''
  try {
    const [overviewResult, workspaceResult, draftsResult, scenesResult] = await Promise.all([
      api.get<GoalOverview>(`/goals/${goalId.value}/overview`),
      api.get<Workspace>(`/goals/${goalId.value}/working-plan`),
      api.get<AiDraftListItem[]>(`/goals/${goalId.value}/ai/drafts`),
      scenes.value.length === 0 ? api.get<AiScenesResponse>('/ai/scenes') : Promise.resolve(null),
    ])
    overview.value = overviewResult.data
    workspace.value = workspaceResult.data
    drafts.value = draftsResult.data
    if (scenesResult) {
      scenes.value = scenesResult.data.scenes
      if (!scenes.value.some((scene) => scene.code === selectedSceneCode.value)) {
        selectedSceneCode.value = scenes.value[0]?.code ?? ''
      }
    }
    if (!keepSelection || scenesResult) resetForm(selectedScene.value)
    if (keepSelection && selectedDraftId.value && drafts.value.some((item) => item.id === selectedDraftId.value)) {
      await selectDraft(selectedDraftId.value)
    } else if (!keepSelection) {
      selectedDraftId.value = ''
      selectedDraft.value = null
    } else if (selectedDraftId.value && !drafts.value.some((item) => item.id === selectedDraftId.value)) {
      selectedDraftId.value = ''
      selectedDraft.value = null
    }
  } catch (e) {
    error.value = errorMessage(e)
  } finally {
    loading.value = false
  }
}

async function refreshDraftList() {
  try {
    const result = await api.get<AiDraftListItem[]>(`/goals/${goalId.value}/ai/drafts`)
    drafts.value = result.data
  } catch {
    // Keep the selected draft visible even if a background list refresh fails.
  }
}

async function selectDraft(draftId: string) {
  if (!draftId) return
  selectedDraftId.value = draftId
  draftLoading.value = true
  draftError.value = ''
  try {
    const result = await api.get<AiDraftDetail>(`/goals/${goalId.value}/ai/drafts/${draftId}`)
    selectedDraft.value = result.data
  } catch (e) {
    draftError.value = errorMessage(e)
    selectedDraft.value = null
  } finally {
    draftLoading.value = false
  }
}

async function toggleRetain(draft: AiDraftDetail) {
  if (savingDraft.value) return
  savingDraft.value = 'retain'
  try {
    const result = await api.patch<AiDraftDetail>(`/goals/${goalId.value}/ai/drafts/${draft.id}`, {
      retained: !draft.retained,
    })
    selectedDraft.value = result.data
    await refreshDraftList()
    app.notify(result.data.retained ? '已保留该 AI 草稿，便于后续比较或作为修改起点。' : '已取消保留。', 'success')
  } catch (e) {
    app.notify(errorMessage(e), 'error')
  } finally {
    savingDraft.value = ''
  }
}

function askDiscard(draft: AiDraftDetail) {
  confirmDialog.value = {
    title: '放弃这个 AI 草稿？',
    message:
      '放弃后该草稿不能再应用到 Working Plan；不会影响正式计划、Working Plan 或任何执行与验收事实。',
    label: '放弃草稿',
    tone: 'danger',
    action: async () => {
      savingDraft.value = 'discard'
      try {
        const result = await api.post<AiDraftDetail>(`/goals/${goalId.value}/ai/drafts/${draft.id}/discard`, {})
        selectedDraft.value = result.data
        await refreshDraftList()
        app.notify('AI 草稿已放弃。', 'success')
      } catch (e) {
        app.notify(errorMessage(e), 'error')
      } finally {
        savingDraft.value = ''
      }
    },
  }
}

function askApply(draft: AiDraftDetail) {
  if (!workspace.value) return
  if (!draft.applicable) {
    app.notify(draft.conflictReason || '该草稿当前不能应用，请重新生成提示词或刷新工作区。', 'error')
    return
  }
  const currentWorkspace = workspace.value
  confirmDialog.value = {
    title: '将 AI 草稿应用到 Working Plan？',
    message: `这会把当前 Working Plan 草稿（revision ${currentWorkspace.revision}）替换为 AI 草稿内容。\n不会创建新的正式 PlanVersion，不会修改运行时状态、执行记录、反馈或验收事实。应用后你仍需在 Working Plan 中审阅并正式提交。`,
    label: '应用到 Working Plan',
    tone: 'primary',
    action: async () => {
      applying.value = true
      draftError.value = ''
      try {
        await api.post<AiApplyResult>(
          `/goals/${goalId.value}/ai/drafts/${draft.id}/apply`,
          { expectedRevision: currentWorkspace.revision },
          { headers: { 'If-Match': currentWorkspace.etag } },
        )
        app.notify('AI 草稿已应用到 Working Plan；正式版本尚未改变，请审阅并正式提交。', 'success')
        await router.push(`/goals/${goalId.value}/plan`)
      } catch (e) {
        if (e instanceof ApiError && e.code === 'VERSION_CONFLICT') {
          app.notify(
            'Working Plan 已发生变化，草稿未应用。已刷新最新状态，请重新生成提示词或重新导入。',
            'error',
            true,
          )
          await load(true)
        } else {
          draftError.value = errorMessage(e)
          app.notify(draftError.value, 'error')
        }
      } finally {
        applying.value = false
      }
    },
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

function issueTone(issue: AiValidationIssue): string {
  return issue.code === 'FORBIDDEN_FIELD' || issue.code === 'BUSINESS_RULE_VIOLATION' ? 'issue-danger' : 'issue-warning'
}

watch(
  () => route.params.goalId,
  () => {
    exchange.value = null
    promptModalOpen.value = false
    importResult.value = null
    importError.value = ''
    rawJson.value = ''
    selectedDraftId.value = ''
    selectedDraft.value = null
    void load(false)
  },
)

onMounted(() => void load(false))
</script>

<template>
  <div class="page ai-page">
    <div class="editor-topline">
      <RouterLink :to="`/goals/${goalId}`" class="back-link">
        <ArrowLeft :size="16" aria-hidden="true" />返回目标详情
      </RouterLink>
      <RouterLink :to="`/goals/${goalId}/plan`" class="text-link">
        <FilePenLine :size="16" aria-hidden="true" />打开 Working Plan
      </RouterLink>
    </div>

    <ErrorBlock v-if="error" :message="error" @retry="load(false)" />
    <section v-else-if="loading && !overview" class="card card-pad">
      <LoadingBlock :rows="6" label="正在读取 AI 提示词场景" />
    </section>

    <template v-else-if="overview && workspace">
      <header class="page-header">
        <div class="page-heading">
          <p class="eyebrow">AI 计划辅助 · 第一阶段（外部 AI 手动交换）</p>
          <h1 class="page-title">AI 提示词与计划草稿「{{ overview.goal.title }}」</h1>
          <p class="page-subtitle">
            选择场景并填写必要输入 → 生成提示词并复制给外部 AI → 点击「JSON 导入」粘贴 AI 返回的文本 → 解析校验为 AI 草稿 → 审阅差异 → 应用到 Working Plan。
            应用不会创建正式版本，也不会修改运行时状态、执行记录、反馈或验收事实。
          </p>
        </div>
        <div class="editor-actions">
          <button type="button" class="btn btn-primary" @click="openImportModal">
            <Braces :size="17" aria-hidden="true" />JSON 导入
          </button>
          <RouterLink :to="`/goals/${goalId}/plan`" class="btn btn-secondary">
            <FilePenLine :size="16" aria-hidden="true" />打开 Working Plan
          </RouterLink>
        </div>
      </header>

      <div class="alert alert-info">
        <strong>手动交换模式：</strong>
        Action OS 不会联网，也不会调用任何模型 API。提示词由内置通用规则（SYS-001）+ docs/17 场景模板 + 当前业务数据自动拼装；
        请把提示词复制到外部 LLM（如 ChatGPT、Claude、DeepSeek 等），再把返回结果通过「JSON 导入」粘贴回来。
      </div>

      <div class="ai-layout">
        <div class="ai-main stack-lg">
          <section class="card card-pad">
            <div class="section-heading">
              <div>
                <p class="eyebrow" style="margin-bottom: 0.25rem">STEP 1 / 选择场景并填写输入</p>
                <h2 class="section-title">生成提示词</h2>
                <p class="section-kicker">
                  通用规则、场景提示词和已有业务数据由应用自动组织；你只需要填写当前场景需要的结构化输入。
                </p>
              </div>
            </div>

            <div class="field">
              <label class="label" for="ai-scene-select">提示词场景</label>
              <select id="ai-scene-select" v-model="selectedSceneCode" class="select">
                <optgroup label="JSON 输出 · 可导入为 AI 草稿">
                  <option v-for="scene in jsonScenes" :key="scene.code" :value="scene.code">
                    {{ scene.code }} · {{ scene.name }}
                  </option>
                </optgroup>
                <optgroup label="文本输出 · 仅供阅读与参考">
                  <option v-for="scene in textScenes" :key="scene.code" :value="scene.code">
                    {{ scene.code }} · {{ scene.name }}
                  </option>
                </optgroup>
              </select>
            </div>

            <div v-if="selectedScene" class="scene-info">
              <div class="row wrap-row">
                <span class="badge badge-info">{{ selectedScene.code }}</span>
                <span class="badge" :class="selectedScene.outputMode === 'JSON' ? 'badge-success' : 'badge-neutral'">
                  {{ outputModeLabel(selectedScene) }}
                </span>
                <span v-if="selectedScene.operation" class="mono tiny muted">{{ selectedScene.operation }}</span>
              </div>
              <p class="small muted" style="margin: 0.5rem 0 0">{{ selectedScene.usage }}</p>
            </div>

            <div v-if="selectedScene" class="form-grid scene-form">
              <template v-for="field in selectedScene.fields" :key="field.key">
                <div
                  v-if="field.type === 'boolean'"
                  class="field span-2"
                >
                  <label class="checkbox">
                    <input v-model="formValues[field.key]" type="checkbox" />
                    <span>
                      <strong>{{ field.label }}</strong>
                      <span v-if="field.required" class="required-mark">必填</span>
                    </span>
                  </label>
                  <p v-if="field.description" class="help">{{ field.description }}</p>
                </div>

                <div
                  v-else
                  class="field"
                  :class="{ 'span-2': ['textarea', 'lines', 'multiselect', 'date-range'].includes(field.type) }"
                >
                  <label class="label" :for="`ai-field-${field.key}`">
                    {{ field.label }}
                    <span v-if="field.required" class="required-mark">必填</span>
                    <span v-else class="required-mark optional-mark">选填</span>
                  </label>

                  <template v-if="field.type === 'text'">
                    <input
                      :id="`ai-field-${field.key}`"
                      v-model="formValues[field.key]"
                      class="input"
                      :maxlength="field.maxLength ?? 500"
                      :placeholder="field.placeholder"
                    />
                  </template>

                  <template v-else-if="field.type === 'textarea'">
                    <textarea
                      :id="`ai-field-${field.key}`"
                      v-model="formValues[field.key]"
                      class="textarea textarea-sm"
                      rows="3"
                      :maxlength="field.maxLength ?? 5000"
                      :placeholder="field.placeholder"
                    />
                  </template>

                  <template v-else-if="field.type === 'lines'">
                    <textarea
                      :id="`ai-field-${field.key}`"
                      v-model="formValues[field.key]"
                      class="textarea textarea-sm"
                      rows="3"
                      :placeholder="field.placeholder ?? '每行一条'"
                    />
                  </template>

                  <template v-else-if="field.type === 'date'">
                    <input :id="`ai-field-${field.key}`" v-model="formValues[field.key]" class="input" type="date" />
                  </template>

                  <template v-else-if="field.type === 'date-range'">
                    <div class="date-range">
                      <label class="tiny muted" :for="`ai-field-${field.key}-start`">开始</label>
                      <input
                        :id="`ai-field-${field.key}-start`"
                        v-model="formValues[field.key].start"
                        class="input"
                        type="date"
                      />
                      <label class="tiny muted" :for="`ai-field-${field.key}-end`">结束</label>
                      <input
                        :id="`ai-field-${field.key}-end`"
                        v-model="formValues[field.key].end"
                        class="input"
                        type="date"
                      />
                    </div>
                  </template>

                  <template v-else-if="field.type === 'number'">
                    <input
                      :id="`ai-field-${field.key}`"
                      v-model.number="formValues[field.key]"
                      class="input"
                      type="number"
                      :min="field.min"
                      :max="field.max"
                      :placeholder="field.placeholder"
                    />
                  </template>

                  <template v-else-if="field.type === 'select'">
                    <select :id="`ai-field-${field.key}`" v-model="formValues[field.key]" class="select">
                      <option value="">请选择</option>
                      <option v-for="option in field.options ?? []" :key="option.value" :value="option.value">
                        {{ option.label }}
                      </option>
                    </select>
                  </template>

                  <template v-else-if="field.type === 'multiselect'">
                    <div class="multi-grid" role="group" :aria-label="field.label">
                      <label v-for="option in field.options ?? []" :key="option.value" class="checkbox">
                        <input v-model="formValues[field.key]" type="checkbox" :value="option.value" />
                        <span>{{ option.label }}</span>
                      </label>
                    </div>
                  </template>

                  <template v-else-if="field.type === 'plan-entity'">
                    <select :id="`ai-field-${field.key}`" v-model="formValues[field.key]" class="select">
                      <option value="">请选择</option>
                      <option v-for="option in entityOptionsFor(field)" :key="option.value" :value="option.value">
                        {{ option.label }}
                      </option>
                    </select>
                    <p v-if="entityOptionsFor(field).length === 0" class="help">
                      当前计划中没有可选项，请先在 Working Plan 中创建阶段或任务。
                    </p>
                  </template>

                  <p v-if="field.description" class="help">{{ field.description }}</p>
                </div>
              </template>
            </div>

            <div v-if="formError" class="alert alert-danger" role="alert" style="margin-top: 0.9rem">
              <strong>{{ formError }}</strong>
              <ul v-if="formErrorDetails.length" class="issue-list">
                <li v-for="(detail, index) in formErrorDetails" :key="index">
                  <span v-if="detail.path" class="mono tiny">{{ detail.path }}</span>
                  <span class="small">{{ detail.message }}</span>
                </li>
              </ul>
            </div>

            <div class="row wrap-row" style="margin-top: 1rem">
              <button
                type="button"
                class="btn btn-primary"
                :disabled="generating || !selectedScene"
                @click="generatePrompt"
              >
                <LoaderCircle v-if="generating" :size="16" class="spin" aria-hidden="true" />
                <Sparkles v-else :size="16" aria-hidden="true" />
                {{ generating ? '正在生成提示词…' : '生成提示词' }}
              </button>
              <span class="tiny muted">
                当前基准：{{ overview.headVersion ? `V${overview.headVersion.versionNumber}` : '当前正式版本' }} ·
                Working Plan revision {{ workspace.revision }} · 点击后弹窗预览全文并可一键复制
              </span>
            </div>
          </section>
        </div>

        <aside class="ai-side stack-lg">
          <section class="card card-pad">
            <div class="section-heading">
              <div>
                <p class="eyebrow" style="margin-bottom: 0.25rem">STEP 2 / 草稿与差异</p>
                <h2 class="section-title">AI 草稿</h2>
                <p class="section-kicker">AI 草稿只是候选内容，不是正式计划版本，也不会直接改变任何正式业务实体。</p>
              </div>
              <button type="button" class="btn btn-ghost btn-sm" :disabled="loading" @click="load(true)">
                <RefreshCw :size="15" aria-hidden="true" />刷新
              </button>
            </div>

            <div v-if="sortedDrafts.length === 0">
              <EmptyState
                title="还没有 AI 草稿"
                description="先生成提示词并复制给外部 AI，再点击「JSON 导入」粘贴 AI 返回的结果。"
              />
            </div>
            <ul v-else class="list-reset draft-list">
              <li v-for="item in sortedDrafts" :key="item.id">
                <button
                  type="button"
                  class="draft-item"
                  :class="{ active: selectedDraftId === item.id }"
                  @click="selectDraft(item.id)"
                >
                  <div class="draft-item-head">
                    <span class="badge badge-info">{{ item.operationLabel }}</span>
                    <span class="badge" :class="statusBadge(item.status)">{{ statusLabel(item.status) }}</span>
                    <span v-if="item.retained" class="badge badge-warning"><Star :size="12" aria-hidden="true" />已保留</span>
                  </div>
                  <p class="draft-summary">{{ item.summary }}</p>
                  <div class="meta-line tiny muted">
                    <span>{{ formatDateTime(item.createdAt) }}</span>
                    <span>新增 {{ item.diff.summary.added }} · 修改 {{ item.diff.summary.modified }} · 移出 {{ item.diff.summary.removed }}</span>
                  </div>
                </button>
              </li>
            </ul>
          </section>

          <section v-if="draftLoading" class="card card-pad">
            <LoadingBlock :rows="5" label="正在读取草稿详情" />
          </section>

          <section v-else-if="draftError" class="card card-pad">
            <div class="alert alert-danger" role="alert">{{ draftError }}</div>
          </section>

          <section v-else-if="selectedDraft" id="ai-draft-detail" class="card card-pad draft-detail">
            <div class="section-heading">
              <div>
                <p class="eyebrow" style="margin-bottom: 0.25rem">草稿详情</p>
                <h2 class="section-title">{{ selectedDraft.operationLabel }} · {{ statusLabel(selectedDraft.status) }}</h2>
              </div>
              <span v-if="selectedDraft.retained" class="badge badge-warning"><Star :size="12" aria-hidden="true" />已保留</span>
            </div>

            <p class="draft-detail-summary">{{ selectedDraft.summary }}</p>

            <div class="key-value tiny">
              <div><span class="muted">requestId</span><span class="mono">{{ selectedDraft.requestId }}</span></div>
              <div><span class="muted">基准版本</span><span class="mono">{{ selectedDraft.baseVersionId.slice(0, 12) }}…</span></div>
              <div><span class="muted">草稿 revision</span><span>{{ selectedDraft.workspaceRevision }}</span></div>
              <div><span class="muted">创建时间</span><span>{{ formatDateTime(selectedDraft.createdAt) }}</span></div>
              <div v-if="selectedDraft.appliedAt"><span class="muted">应用时间</span><span>{{ formatDateTime(selectedDraft.appliedAt) }}</span></div>
            </div>

            <div v-if="selectedDraft.status === 'OPEN' && !selectedDraft.applicable" class="alert alert-warning" role="alert">
              <CircleAlert :size="17" aria-hidden="true" style="vertical-align: -3px; margin-right: 4px" />
              {{ selectedDraft.conflictReason || '草稿已过期，不能应用。' }}
              <button type="button" class="btn btn-sm btn-secondary" style="margin-left: 0.5rem" @click="load(true)">
                <RefreshCw :size="14" aria-hidden="true" />刷新工作区
              </button>
            </div>

            <div v-if="selectedDraft.status === 'APPLIED'" class="alert alert-success">
              该草稿已应用到 Working Plan。正式版本尚未改变，请到 Working Plan 审阅并正式提交。
            </div>
            <div v-else-if="selectedDraft.status === 'DISCARDED'" class="alert alert-info">该草稿已放弃，不能再应用。</div>

            <div v-if="selectedDraft.assumptions.length" class="draft-section">
              <h3 class="draft-section-title">AI 使用的假设</h3>
              <ul class="criteria-list small">
                <li v-for="(item, index) in selectedDraft.assumptions" :key="index">{{ item }}</li>
              </ul>
            </div>

            <div v-if="selectedDraft.warnings.length" class="draft-section">
              <h3 class="draft-section-title">提醒与不确定性</h3>
              <ul class="criteria-list small">
                <li v-for="(item, index) in selectedDraft.warnings" :key="index">{{ item }}</li>
              </ul>
            </div>

            <div v-if="selectedDraft.requiredReopenPhaseIds.length" class="alert alert-warning" style="margin-top: 0.75rem">
              该草稿修改了已验收阶段的正式定义。应用草稿不会改变阶段状态；之后在 Working Plan 正式提交时，必须明确选择重新打开受影响阶段。
            </div>

            <div class="draft-section">
              <div class="row between" style="align-items: baseline">
                <h3 class="draft-section-title">与当前 Working Plan 的差异</h3>
                <span class="tiny muted">
                  新增 {{ selectedDraft.diff.summary.added }} · 修改 {{ selectedDraft.diff.summary.modified }} · 移出
                  {{ selectedDraft.diff.summary.removed }}
                </span>
              </div>
              <p v-if="selectedDraft.diff.changes.length === 0" class="small muted" style="margin: 0.4rem 0 0">
                当前草稿与 Working Plan 一致，没有可应用的差异。
              </p>
              <ul v-else class="list-reset change-list">
                <li v-for="(change, index) in selectedDraft.diff.changes" :key="index" class="change-item">
                  <span class="badge badge-neutral change-badge">{{ categoryLabel(change.category) }}</span>
                  <div class="grow">
                    <p class="small" style="margin: 0"><strong>{{ change.title }}</strong></p>
                    <p class="tiny muted" style="margin: 0.15rem 0 0">{{ change.description }}</p>
                  </div>
                </li>
              </ul>
            </div>

            <div class="draft-actions">
              <template v-if="selectedDraft.status === 'OPEN'">
                <button
                  type="button"
                  class="btn btn-primary"
                  :disabled="!selectedDraft.applicable || applying || savingDraft !== ''"
                  @click="askApply(selectedDraft)"
                >
                  <ArrowRight :size="16" aria-hidden="true" />应用到 Working Plan
                </button>
                <button
                  type="button"
                  class="btn btn-secondary"
                  :disabled="savingDraft !== '' || applying"
                  @click="toggleRetain(selectedDraft)"
                >
                  <Star :size="15" aria-hidden="true" />{{ selectedDraft.retained ? '取消保留' : '保留草稿' }}
                </button>
                <button
                  type="button"
                  class="btn btn-ghost danger-text"
                  :disabled="savingDraft !== '' || applying"
                  @click="askDiscard(selectedDraft)"
                >
                  <Trash2 :size="15" aria-hidden="true" />放弃草稿
                </button>
              </template>
              <RouterLink v-else :to="`/goals/${goalId}/plan`" class="btn btn-secondary">
                <FilePenLine :size="16" aria-hidden="true" />前往 Working Plan
              </RouterLink>
            </div>
          </section>

          <section v-else class="card card-pad">
            <EmptyState
              title="选择一个 AI 草稿查看详情"
              description="草稿详情会展示 AI 的假设、提醒、与当前 Working Plan 的差异，以及可执行的保留、放弃或应用操作。"
            />
          </section>
        </aside>
      </div>

      <BaseModal
        :open="promptModalOpen"
        size="xl"
        :title="`提示词预览 · ${exchange?.sceneName ?? ''}`"
        :subtitle="exchange ? `${exchange.sceneCode} · ${modeLabel(exchange.outputMode)}` : ''"
        @close="promptModalOpen = false"
      >
        <div v-if="exchange" class="prompt-modal-body">
          <div class="row wrap-row">
            <span class="badge" :class="exchange.outputMode === 'JSON' ? 'badge-success' : 'badge-neutral'">
              {{ exchange.outputMode === 'JSON' ? 'JSON 输出 · 可导入草稿' : '文本输出 · 仅供阅读' }}
            </span>
            <span class="mono tiny">requestId · {{ exchange.requestId }}</span>
            <span class="tiny muted">生成于 {{ formatDateTime(exchange.generatedAt) }}</span>
            <span class="tiny muted">基准 revision {{ exchange.workspaceRevision }}</span>
          </div>

          <div class="data-scope">
            <p class="tiny muted" style="margin: 0 0 0.3rem"><strong>本次提示词包含的数据范围：</strong></p>
            <ul class="scope-list tiny muted">
              <li v-for="(item, index) in exchange.dataScope" :key="index">{{ item }}</li>
            </ul>
          </div>

          <div class="field">
            <label class="label" for="ai-prompt-preview">完整提示词（通用规则 SYS-001 + 场景提示词 + 动态上下文）</label>
            <textarea
              id="ai-prompt-preview"
              class="textarea prompt-text"
              readonly
              rows="16"
              :value="exchange.prompt"
            />
          </div>

          <div v-if="exchange.outputMode === 'JSON'" class="alert alert-info">
            复制并发送给外部 AI。AI 应只返回一个 JSON 对象；拿到结果后，点击本页右上角的「JSON 导入」粘贴回来，系统会解析校验并生成 AI 草稿。
          </div>
          <div v-else class="alert alert-info">
            该场景输出文本建议（仅供阅读与参考），不会生成可导入的 JSON 草稿。你可以把 AI 返回的文本作为决策参考，手动在 Working Plan 中调整计划。
          </div>
        </div>
        <template #footer>
          <button type="button" class="btn btn-secondary" @click="promptModalOpen = false">关闭</button>
          <button v-if="exchange" type="button" class="btn btn-secondary" @click="downloadPrompt">
            <Download :size="15" aria-hidden="true" />下载提示词
          </button>
          <button v-if="exchange" type="button" class="btn btn-primary" @click="copyPrompt">
            <CircleCheck v-if="copiedPrompt" :size="16" aria-hidden="true" />
            <Copy v-else :size="16" aria-hidden="true" />
            {{ copiedPrompt ? '已复制' : '复制提示词' }}
          </button>
        </template>
      </BaseModal>

      <BaseModal
        :open="importModalOpen"
        size="lg"
        title="JSON 导入"
        subtitle="粘贴从外部 AI 复制回来的文本或 JSON，系统会解析并校验为 AI 草稿"
        @close="importModalOpen = false"
      >
        <div class="stack">
          <div class="alert alert-info">
            支持纯 JSON、Markdown 代码块（```json）或带少量说明文字的文本；系统只会提取其中语法合法的 JSON 对象，
            并继续执行完整 Schema、禁止字段、业务规则与版本基准校验。校验通过后只生成 AI 草稿，不会直接修改 Working Plan。
          </div>

          <div class="field">
            <label class="label" for="ai-import-text">AI 返回的文本或 JSON</label>
            <textarea
              id="ai-import-text"
              v-model="rawJson"
              class="textarea json-text"
              rows="12"
              spellcheck="false"
              placeholder="把外部 AI 复制回来的内容粘贴到这里"
            />
            <p class="help">校验失败时你粘贴的内容会保留，可修正后重试；导入成功后输入框会清空。</p>
          </div>

          <div v-if="importError" class="alert alert-danger" role="alert">导入失败：{{ importError }}</div>

          <div v-if="importResult && !importResult.valid" class="alert alert-danger import-result" role="alert">
            <div class="row align-start">
              <CircleAlert :size="20" aria-hidden="true" style="flex: 0 0 auto; margin-top: 2px" />
              <div>
                <strong>校验未通过：发现 {{ importResult.errors.length }} 个问题，未创建 AI 草稿。</strong>
                <p class="small" style="margin: 0.3rem 0 0">请修正 AI 输出后重新粘贴；你当前粘贴的内容仍保留在上方输入框中。</p>
              </div>
            </div>
            <ul class="issue-list">
              <li v-for="(issue, index) in importResult.errors" :key="index" :class="issueTone(issue)">
                <span class="mono tiny">{{ issue.path }}</span>
                <span class="badge badge-danger tiny-badge">{{ issue.code }}</span>
                <span class="small">{{ issue.message }}</span>
              </li>
            </ul>
            <div v-if="importResult.warnings.length" class="issue-warnings">
              <p class="tiny muted" style="margin: 0.6rem 0 0.2rem">提醒：</p>
              <ul class="issue-list">
                <li v-for="(issue, index) in importResult.warnings" :key="index">
                  <span class="mono tiny">{{ issue.path }}</span>
                  <span class="small">{{ issue.message }}</span>
                </li>
              </ul>
            </div>
          </div>
        </div>
        <template #footer>
          <button type="button" class="btn btn-secondary" :disabled="importing" @click="importModalOpen = false">取消</button>
          <button type="button" class="btn btn-ghost" :disabled="importing || !rawJson.trim()" @click="rawJson = ''">清空</button>
          <button type="button" class="btn btn-primary" :disabled="importing || !rawJson.trim()" @click="importJson">
            <LoaderCircle v-if="importing" :size="16" class="spin" aria-hidden="true" />
            <FileCheck2 v-else :size="16" aria-hidden="true" />
            {{ importing ? '正在解析与校验…' : '解析并导入' }}
          </button>
        </template>
      </BaseModal>

      <ConfirmDialog
        :open="Boolean(confirmDialog)"
        :title="confirmDialog?.title ?? ''"
        :message="confirmDialog?.message ?? ''"
        :confirm-label="confirmDialog?.label"
        :tone="confirmDialog?.tone ?? 'primary'"
        :loading="confirmLoading"
        @confirm="runConfirm"
        @cancel="confirmDialog = null"
      />
    </template>
  </div>
</template>

<style scoped>
.ai-layout {
  display: grid;
  grid-template-columns: minmax(0, 1.15fr) minmax(0, 0.95fr);
  gap: 1.25rem;
  align-items: start;
}

.ai-main,
.ai-side {
  min-width: 0;
}

.scene-info {
  margin-top: 0.75rem;
  padding: 0.65rem 0.8rem;
  border-radius: 10px;
  background: var(--color-surface-muted, #f5f7fb);
}

.scene-form {
  margin-top: 1rem;
}

.multi-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(140px, 1fr));
  gap: 0.35rem 0.75rem;
}

.date-range {
  display: grid;
  grid-template-columns: auto minmax(0, 1fr) auto minmax(0, 1fr);
  gap: 0.45rem;
  align-items: center;
}

.optional-mark {
  color: var(--color-text-muted, #6b7280);
  font-weight: 400;
}

.prompt-modal-body {
  display: flex;
  flex-direction: column;
  gap: 0.75rem;
}

.data-scope {
  padding: 0.65rem 0.8rem;
  border-radius: 10px;
  background: var(--color-surface-muted, #f5f7fb);
}

.scope-list {
  margin: 0;
  padding-left: 1.1rem;
}

.prompt-text,
.json-text {
  font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  font-size: 0.78rem;
  line-height: 1.55;
}

.prompt-text {
  min-height: 240px;
}

.wrap-row {
  flex-wrap: wrap;
  gap: 0.5rem;
}

.import-result {
  margin-top: 0.25rem;
}

.issue-list {
  list-style: none;
  margin: 0.6rem 0 0;
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: 0.4rem;
}

.issue-list li {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  gap: 0.4rem;
  padding: 0.45rem 0.55rem;
  border-radius: 8px;
  background: rgba(255, 255, 255, 0.6);
}

.issue-list li.issue-danger {
  border-left: 3px solid var(--color-destructive, #d64545);
}

.issue-list li.issue-warning {
  border-left: 3px solid var(--color-warning, #d99a1e);
}

.tiny-badge {
  font-size: 0.66rem;
}

.draft-list {
  display: flex;
  flex-direction: column;
  gap: 0.55rem;
  margin-top: 0.8rem;
}

.draft-item {
  width: 100%;
  text-align: left;
  padding: 0.7rem 0.8rem;
  border: 1px solid var(--color-border, #d8dee9);
  border-radius: 10px;
  background: var(--color-surface, #fff);
  cursor: pointer;
  display: flex;
  flex-direction: column;
  gap: 0.4rem;
}

.draft-item:hover {
  border-color: var(--color-primary, #2f6fed);
}

.draft-item.active {
  border-color: var(--color-primary, #2f6fed);
  background: color-mix(in srgb, var(--color-primary, #2f6fed) 6%, #fff);
}

.draft-item-head {
  display: flex;
  flex-wrap: wrap;
  gap: 0.35rem;
  align-items: center;
}

.draft-summary {
  margin: 0;
  font-size: 0.86rem;
  line-height: 1.45;
}

.draft-detail-summary {
  margin: 0.5rem 0 0.75rem;
  padding: 0.65rem 0.8rem;
  border-radius: 10px;
  background: var(--color-surface-muted, #f5f7fb);
  font-size: 0.86rem;
  line-height: 1.5;
}

.draft-section {
  margin-top: 0.9rem;
}

.draft-section-title {
  margin: 0 0 0.4rem;
  font-size: 0.86rem;
}

.change-list {
  display: flex;
  flex-direction: column;
  gap: 0.45rem;
  margin-top: 0.5rem;
}

.change-item {
  display: flex;
  gap: 0.55rem;
  align-items: flex-start;
  padding: 0.5rem 0.55rem;
  border-radius: 8px;
  background: var(--color-surface-muted, #f5f7fb);
}

.change-badge {
  flex: 0 0 auto;
}

.draft-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 0.55rem;
  margin-top: 1rem;
  padding-top: 0.9rem;
  border-top: 1px dashed var(--color-border, #d8dee9);
}

@media (max-width: 1080px) {
  .ai-layout {
    grid-template-columns: minmax(0, 1fr);
  }
}

@media (max-width: 640px) {
  .date-range {
    grid-template-columns: minmax(0, 1fr);
  }
}
</style>

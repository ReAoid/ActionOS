<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import { RouterLink, useRoute, useRouter } from 'vue-router'
import {
  ArrowLeft,
  ArrowRight,
  CircleAlert,
  LoaderCircle,
  Pause,
  Play,
  RotateCcw,
  ShieldCheck,
  Trash2,
} from 'lucide-vue-next'
import { api, errorMessage } from '../../shared/api/client'
import type { PhaseDetail, Task } from '../../shared/api/types'
import ConfirmDialog from '../../shared/components/ConfirmDialog.vue'
import EmptyState from '../../shared/components/EmptyState.vue'
import ErrorBlock from '../../shared/components/ErrorBlock.vue'
import LoadingBlock from '../../shared/components/LoadingBlock.vue'
import StatusBadge from '../../shared/components/StatusBadge.vue'
import { useAppStore } from '../../stores/app'
import {
  acceptanceResultLabel,
  formatDateTime,
  formatEvidence,
  goalStatusLabel,
  phaseStatusLabel,
  priorityLabel,
  taskStatusLabel,
  truncate,
} from '../../shared/utils/format'
import AcceptanceModal from './AcceptanceModal.vue'

const route = useRoute()
const router = useRouter()
const app = useAppStore()
const goalId = computed(() => String(route.params.goalId))
const phaseId = computed(() => String(route.params.phaseId))
const phase = ref<PhaseDetail | null>(null)
const loading = ref(true)
const error = ref('')
const actionLoading = ref('')
const acceptanceOpen = ref(false)
const deleteOpen = ref(false)
const deleting = ref(false)

const completedCount = computed(() => phase.value?.tasks.filter((task) => task.status === 'COMPLETED').length ?? 0)
const currentTaskCount = computed(() => phase.value?.tasks.filter((task) => !task.removedFromPlanAt && task.status !== 'CANCELLED').length ?? 0)
const isReopened = computed(() => phase.value?.status === 'ON_HOLD' && phase.value.statusBeforeHold === 'ACCEPTED')

async function load() {
  loading.value = true
  error.value = ''
  try {
    const result = await api.get<PhaseDetail>(`/phases/${phaseId.value}`)
    phase.value = result.data
  } catch (e) {
    error.value = errorMessage(e)
  } finally {
    loading.value = false
  }
}

async function action(kind: 'START' | 'PAUSE' | 'RESUME') {
  if (!phase.value || actionLoading.value) return
  actionLoading.value = kind
  try {
    await api.post(`/phases/${phaseId.value}/actions`, { action: kind })
    app.notify(kind === 'START' ? '阶段已开始。' : kind === 'PAUSE' ? '阶段已暂停；任务自身状态不会被批量改动。' : '阶段已恢复。', 'success')
    await load()
  } catch (e) {
    app.notify(errorMessage(e), 'error')
  } finally {
    actionLoading.value = ''
  }
}

async function softDelete() {
  if (deleting.value) return
  deleting.value = true
  try {
    await api.delete(`/phases/${phaseId.value}`)
    app.notify('阶段已软删除，历史验收与任务不会被删除；可在正式计划或已删除视图中处理后续。', 'success')
    deleteOpen.value = false
    await router.push(`/goals/${goalId.value}`)
  } catch (e) {
    app.notify(errorMessage(e), 'error')
  } finally {
    deleting.value = false
  }
}

function openReopen() {
  void router.push({ path: `/goals/${goalId.value}/plan`, query: { reopen: phaseId.value } })
}

function taskLink(task: Task) {
  return `/tasks/${task.id}`
}

watch(
  () => [route.params.goalId, route.params.phaseId],
  () => void load(),
)
onMounted(() => void load())
</script>

<template>
  <div class="page phase-detail-page">
    <RouterLink :to="`/goals/${goalId}`" class="back-link"><ArrowLeft :size="16" aria-hidden="true" />返回目标</RouterLink>

    <ErrorBlock v-if="error" :message="error" @retry="load" />
    <section v-else-if="loading && !phase" class="card card-pad"><LoadingBlock :rows="4" label="正在读取阶段详情" /></section>
    <template v-else-if="phase">
      <header class="phase-header">
        <div class="phase-header-main">
          <div class="badge-row">
            <span class="badge badge-neutral">第 {{ phase.sequence }} 阶段</span>
            <StatusBadge :status="phase.status" :label="phaseStatusLabel(phase.status)" />
            <span v-if="phase.statusBeforeHold" class="badge badge-warning">暂停前：{{ phaseStatusLabel(phase.statusBeforeHold) }}</span>
          </div>
          <p class="eyebrow" style="margin-top: 0.8rem">Phase / 阶段详情</p>
          <h1 class="page-title">{{ phase.name }}</h1>
          <p class="page-subtitle">{{ phase.goal.title }} · {{ goalStatusLabel(phase.goal.status) }}</p>
        </div>
        <div class="phase-header-actions">
          <button v-if="phase.status === 'NOT_STARTED'" type="button" class="btn btn-primary" :disabled="Boolean(actionLoading)" @click="action('START')"><LoaderCircle v-if="actionLoading === 'START'" :size="16" class="spin" aria-hidden="true" /><Play v-else :size="16" aria-hidden="true" />开始阶段</button>
          <button v-if="phase.status === 'ACTIVE'" type="button" class="btn btn-secondary" :disabled="Boolean(actionLoading)" @click="action('PAUSE')"><LoaderCircle v-if="actionLoading === 'PAUSE'" :size="16" class="spin" aria-hidden="true" /><Pause v-else :size="16" aria-hidden="true" />暂停阶段</button>
          <button v-if="phase.status === 'PENDING_ACCEPTANCE'" type="button" class="btn btn-accent" @click="acceptanceOpen = true"><ShieldCheck :size="17" aria-hidden="true" />执行阶段验收</button>
          <button v-if="phase.status === 'ON_HOLD'" type="button" class="btn btn-primary" :disabled="Boolean(actionLoading)" @click="action('RESUME')"><LoaderCircle v-if="actionLoading === 'RESUME'" :size="16" class="spin" aria-hidden="true" /><Play v-else :size="16" aria-hidden="true" />{{ isReopened ? '明确恢复阶段' : '恢复阶段' }}</button>
          <button v-if="phase.status === 'ACCEPTED'" type="button" class="btn btn-secondary" @click="openReopen"><RotateCcw :size="16" aria-hidden="true" />通过正式计划重新打开</button>
          <button type="button" class="btn btn-ghost danger-text" @click="deleteOpen = true"><Trash2 :size="16" aria-hidden="true" />软删除阶段</button>
        </div>
      </header>

      <div v-if="isReopened" class="alert alert-warning">
        <CircleAlert :size="18" aria-hidden="true" style="vertical-align: -3px; margin-right: 5px" />
        这个已验收阶段已通过正式计划重新打开，目前等待你明确恢复。恢复后不会立即通过验收；当前阶段重新验收通过前，后续阶段必须保持暂停且不能提前恢复。原 PhaseAcceptance 记录全部保留。
      </div>
      <div v-else-if="phase.status === 'ON_HOLD'" class="alert alert-info">
        阶段已暂停。恢复时会回到暂停前状态（{{ phaseStatusLabel(phase.statusBeforeHold ?? 'ACTIVE') }}），不会自动批量修改任务的生命周期状态。
      </div>

      <div class="phase-summary-grid">
        <section class="card card-pad">
          <h2 class="section-title" style="margin-bottom: 0.8rem">阶段预期成果</h2>
          <p class="preline">{{ phase.expectedResult }}</p>
          <p v-if="phase.description" class="small muted preline" style="margin-top: 0.75rem">{{ phase.description }}</p>
        </section>
        <section class="card card-pad">
          <h2 class="section-title" style="margin-bottom: 0.8rem">阶段状态</h2>
          <dl class="mini-kv">
            <div><dt>生命周期</dt><dd><StatusBadge :status="phase.status" :label="phaseStatusLabel(phase.status)" /></dd></div>
            <div><dt>任务完成</dt><dd>{{ completedCount }} / {{ currentTaskCount }} 项已完成</dd></div>
            <div><dt>计划日期</dt><dd>{{ phase.startDate ?? '未设置' }} → {{ phase.dueDate ?? '未设置' }}</dd></div>
            <div><dt>当前计划归属</dt><dd>{{ phase.removedFromPlanAt ? '已移出当前计划' : '属于当前正式计划' }}</dd></div>
          </dl>
        </section>
      </div>

      <div class="split-2">
        <div class="stack-lg">
          <section class="card card-pad">
            <div class="section-heading">
              <div>
                <h2 class="section-title">验收标准与必需证据</h2>
                <p class="section-kicker">任务全部完成只让你可以进入验收，不会自动通过。</p>
              </div>
            </div>
            <div class="criteria-columns">
              <div>
                <h3>验收标准</h3>
                <ul class="standard-list">
                  <li v-for="(item, index) in phase.acceptanceCriteria" :key="index">{{ item }}</li>
                </ul>
              </div>
              <div>
                <h3>必需证据</h3>
                <ul v-if="phase.requiredEvidence.length" class="standard-list evidence-list">
                  <li v-for="(item, index) in phase.requiredEvidence" :key="index">{{ item }}</li>
                </ul>
                <p v-else class="help">该阶段未额外列出必需证据；仍然需要你根据验收标准独立判断。</p>
              </div>
            </div>
          </section>

          <section class="card card-pad">
            <div class="section-heading">
              <div>
                <h2 class="section-title">阶段内任务</h2>
                <p class="section-kicker">任务完成必须由用户依据整体完成标准明确确认；单次执行 100% 不会自动完成。</p>
              </div>
              <RouterLink :to="`/goals/${goalId}/plan`" class="text-link">在 Working Plan 中编辑<ArrowRight :size="15" aria-hidden="true" /></RouterLink>
            </div>
            <ul v-if="phase.tasks.length" class="list-reset stack">
              <li v-for="task in phase.tasks" :key="task.id" class="task-row">
                <div class="grow">
                  <div class="row" style="flex-wrap: wrap">
                    <RouterLink :to="taskLink(task)" class="task-name">{{ task.title }}</RouterLink>
                    <StatusBadge :status="task.status" :label="taskStatusLabel(task.status)" />
                    <span v-if="task.removedFromPlanAt" class="badge badge-neutral">已移出当前计划</span>
                    <span v-if="task.deletedAt" class="badge badge-danger">已删除</span>
                  </div>
                  <p class="small muted" style="margin: 0.35rem 0 0">{{ truncate(task.description || task.completionCriteria.join('；'), 100) }}</p>
                  <div class="meta-line">
                    <span>{{ priorityLabel(task.priority) }}优先级</span>
                    <span v-if="task.plannedDate">当前安排 {{ task.plannedDate }} {{ task.plannedTime ?? '' }}</span>
                    <span>整体完成标准：{{ task.completionCriteria.join('；') }}</span>
                  </div>
                </div>
                <RouterLink :to="taskLink(task)" class="btn btn-secondary btn-sm">查看任务<ArrowRight :size="14" aria-hidden="true" /></RouterLink>
              </li>
            </ul>
            <EmptyState v-else title="这个阶段还没有任务" description="请到所属目标的 Working Plan 中添加具体任务并正式提交，任务全部完成后才具备阶段验收条件。">
              <RouterLink :to="`/goals/${goalId}/plan`" class="btn btn-primary">打开 Working Plan</RouterLink>
            </EmptyState>
          </section>
        </div>

        <aside class="stack-lg">
          <section class="card card-pad">
            <div class="section-heading">
              <div>
                <h2 class="section-title">阶段验收历史</h2>
                <p class="section-kicker">每次验收都新增记录；重新打开不会删除历史。</p>
              </div>
            </div>
            <ul v-if="phase.acceptances.length" class="list-reset stack">
              <li v-for="item in phase.acceptances" :key="item.id" class="acceptance-history">
                <div class="row between align-start">
                  <span class="badge" :class="item.result === 'PASS' ? 'badge-success' : 'badge-danger'">{{ item.result }} · {{ acceptanceResultLabel(item.result) }}</span>
                  <time class="tiny muted">{{ formatDateTime(item.acceptedAt) }}</time>
                </div>
                <p v-if="item.reason" class="small" style="margin: 0.5rem 0 0">{{ item.reason }}</p>
                <ul v-if="item.evidence.length" class="evidence-list small">
                  <li v-for="(evidence, index) in item.evidence" :key="index">{{ formatEvidence(evidence) }}</li>
                </ul>
                <p class="tiny muted" style="margin: 0.45rem 0 0">验收版本 · <span class="mono">{{ item.planVersionId.slice(0, 12) }}…</span></p>
              </li>
            </ul>
            <EmptyState v-else title="还没有阶段验收记录" description="当阶段进入 PENDING_ACCEPTANCE 后，你可以在这里独立记录 PASS / FAIL。" />
          </section>

          <section v-if="phase.status === 'ACCEPTED'" class="card card-pad reopen-card">
            <h2 class="section-title">需要重新执行这个阶段？</h2>
            <p class="small muted">重新打开已验收阶段属于正式计划变更，不能通过普通状态按钮完成。系统会保存当前及后续阶段的暂停前状态，原验收记录保留；重新验收通过后，后续阶段才恢复原适用状态。</p>
            <button type="button" class="btn btn-secondary" style="margin-top: 0.8rem" @click="openReopen"><RotateCcw :size="16" aria-hidden="true" />前往 Working Plan 发起重新打开</button>
          </section>
        </aside>
      </div>
    </template>

    <AcceptanceModal
      v-if="phase"
      :open="acceptanceOpen"
      target-type="phase"
      :target-id="phase.id"
      :target-name="phase.name"
      :criteria="phase.acceptanceCriteria"
      :required-evidence="phase.requiredEvidence"
      @close="acceptanceOpen = false"
      @accepted="load"
    />

    <ConfirmDialog
      :open="deleteOpen"
      title="软删除这个阶段？"
      :message="phase ? `将软删除阶段「${phase.name}」。\n这只设置 deletedAt：不会删除阶段任务、历史验收记录或执行事实，也不会自动把它从正式计划移出。删除后可以通过恢复操作回到原实体。` : ''"
      confirm-label="软删除阶段"
      tone="danger"
      :loading="deleting"
      @cancel="deleteOpen = false"
      @confirm="softDelete"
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

.phase-header {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 1rem;
}

.phase-header-main {
  flex: 1 1 24rem;
  min-width: 0;
}

.phase-header-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 0.45rem;
  justify-content: flex-end;
}

.phase-summary-grid {
  display: grid;
  grid-template-columns: minmax(0, 1.4fr) minmax(16rem, 0.8fr);
  gap: 1rem;
}

.preline {
  margin: 0;
  white-space: pre-line;
  line-height: 1.7;
}

.mini-kv {
  display: flex;
  flex-direction: column;
  gap: 0.65rem;
  margin: 0;
}

.mini-kv > div {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 0.75rem;
  flex-wrap: wrap;
}

.mini-kv dt {
  color: var(--color-muted-foreground);
  font-size: 0.8rem;
}

.mini-kv dd {
  margin: 0;
  font-size: 0.84rem;
  text-align: right;
}

.criteria-columns {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 1.25rem;
}

.criteria-columns h3 {
  margin: 0 0 0.45rem;
  font-size: 0.86rem;
  color: var(--color-primary-dark);
}

.standard-list {
  margin: 0;
  padding-left: 1.2rem;
  display: flex;
  flex-direction: column;
  gap: 0.3rem;
  font-size: 0.88rem;
}

.evidence-list li::marker {
  color: var(--color-accent-strong);
}

.task-row {
  display: flex;
  align-items: center;
  gap: 0.8rem;
  flex-wrap: wrap;
  padding: 0.8rem 0;
  border-bottom: 1px solid var(--color-border);
}

.task-row:last-child {
  border-bottom: 0;
  padding-bottom: 0;
}

.task-name {
  font-weight: 700;
  color: var(--color-primary-dark);
}

.acceptance-history {
  padding: 0.8rem;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-md);
}

.evidence-list {
  margin: 0.5rem 0 0;
  padding-left: 1.2rem;
  color: var(--color-muted-foreground);
}

.reopen-card {
  border-top: 3px solid var(--color-accent);
}

.reopen-card p {
  margin: 0.55rem 0 0;
  line-height: 1.65;
}

.spin {
  animation: spin 0.8s linear infinite;
}

@keyframes spin {
  to {
    transform: rotate(360deg);
  }
}

@media (max-width: 900px) {
  .phase-summary-grid {
    grid-template-columns: minmax(0, 1fr);
  }
}

@media (max-width: 620px) {
  .criteria-columns {
    grid-template-columns: minmax(0, 1fr);
  }

  .phase-header-actions {
    justify-content: flex-start;
    width: 100%;
  }
}
</style>

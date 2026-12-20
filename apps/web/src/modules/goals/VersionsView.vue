<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import { RouterLink, useRoute, useRouter } from 'vue-router'
import {
  ArrowLeft,
  ArrowRight,
  Clock3,
  Eye,
  GitBranch,
  History,
  RotateCcw,
} from 'lucide-vue-next'
import { api, ApiError, errorMessage } from '../../shared/api/client'
import type { GoalOverview, PlanVersion } from '../../shared/api/types'
import BaseModal from '../../shared/components/BaseModal.vue'
import ConfirmDialog from '../../shared/components/ConfirmDialog.vue'
import EmptyState from '../../shared/components/EmptyState.vue'
import ErrorBlock from '../../shared/components/ErrorBlock.vue'
import LoadingBlock from '../../shared/components/LoadingBlock.vue'
import { useAppStore } from '../../stores/app'
import { formatDateTime } from '../../shared/utils/format'

const route = useRoute()
const router = useRouter()
const app = useAppStore()
const goalId = computed(() => String(route.params.goalId))
const versions = ref<PlanVersion[]>([])
const overview = ref<GoalOverview | null>(null)
const loading = ref(true)
const error = ref('')
const snapshot = ref<any | null>(null)
const snapshotLoading = ref(false)
const snapshotError = ref('')
const snapshotVersion = ref<PlanVersion | null>(null)
const snapshotOpen = ref(false)
const restoreTarget = ref<PlanVersion | null>(null)
const restoring = ref(false)

const headId = computed(() => overview.value?.headVersion?.id ?? null)
const headNumber = computed(() => overview.value?.headVersion?.versionNumber ?? null)

async function load() {
  loading.value = true
  error.value = ''
  try {
    const [versionsResult, overviewResult] = await Promise.all([
      api.get<PlanVersion[]>(`/goals/${goalId.value}/plan-versions`),
      api.get<GoalOverview>(`/goals/${goalId.value}/overview`),
    ])
    versions.value = versionsResult.data
    overview.value = overviewResult.data
  } catch (e) {
    error.value = errorMessage(e)
  } finally {
    loading.value = false
  }
}

async function openSnapshot(version: PlanVersion) {
  snapshotVersion.value = version
  snapshot.value = null
  snapshotError.value = ''
  snapshotOpen.value = true
  snapshotLoading.value = true
  try {
    const result = await api.get<{ version: PlanVersion; snapshot: any }>(`/plan-versions/${version.id}/snapshot`)
    snapshot.value = result.data.snapshot
  } catch (e) {
    snapshotError.value = errorMessage(e)
  } finally {
    snapshotLoading.value = false
  }
}

function askRestore(version: PlanVersion) {
  restoreTarget.value = version
}

async function restore() {
  if (!restoreTarget.value || restoring.value || !overview.value?.headVersion) return
  restoring.value = true
  const target = restoreTarget.value
  try {
    await api.post(`/goals/${goalId.value}/working-plan/restore`, {
      sourceVersionId: target.id,
      baseVersionId: overview.value.headVersion.id,
    })
    app.notify(`V${target.versionNumber} 已复制到 Working Plan；正式 HEAD 仍是 V${headNumber.value}。请重新审阅并另行正式提交。`, 'success')
    restoreTarget.value = null
    await router.push({ path: `/goals/${goalId.value}/plan` })
  } catch (e) {
    app.notify(errorMessage(e), 'error')
    if (e instanceof ApiError && e.code === 'VERSION_CONFLICT') {
      await load()
    }
  } finally {
    restoring.value = false
  }
}

function snapshotSummary(snapshotValue: any): { phases: number; tasks: number; dependencies: number; environments: number } {
  return {
    phases: snapshotValue?.phases?.length ?? 0,
    tasks: snapshotValue?.tasks?.length ?? 0,
    dependencies: snapshotValue?.taskDependencies?.length ?? 0,
    environments: snapshotValue?.environmentRelations?.length ?? 0,
  }
}

function taskName(snapshotValue: any, id: string): string {
  return snapshotValue.tasks.find((task: any) => task.id === id)?.title ?? id
}

watch(goalId, () => void load())
onMounted(() => void load())
</script>

<template>
  <div class="page versions-page">
    <RouterLink :to="`/goals/${goalId}`" class="back-link"><ArrowLeft :size="16" aria-hidden="true" />返回目标详情</RouterLink>

    <header class="page-header">
      <div class="page-heading">
        <p class="eyebrow">PlanVersion / 正式版本历史</p>
        <h1 class="page-title">一条线性的正式计划历史</h1>
        <p class="page-subtitle">每个版本都是不可覆盖的正式计划定义快照，只包含 Goal、Phase、Task、依赖和环境关联；不保存状态、优先级、日程、执行事实或验收记录。</p>
      </div>
      <RouterLink :to="`/goals/${goalId}/plan`" class="btn btn-primary"><History :size="17" aria-hidden="true" />前往 Working Plan</RouterLink>
    </header>

    <ErrorBlock v-if="error" :message="error" @retry="load" />
    <section v-else-if="loading" class="card card-pad"><LoadingBlock :rows="5" label="正在读取版本历史" /></section>
    <template v-else>
      <div class="version-head-banner">
        <div class="version-head-icon" aria-hidden="true"><GitBranch :size="24" /></div>
        <div class="grow">
          <span class="eyebrow" style="margin-bottom: 0.2rem">当前正式 HEAD</span>
          <h2>V{{ headNumber ?? '—' }} <small v-if="overview?.goal">{{ overview.goal.title }}</small></h2>
          <p class="small muted">历史版本不能编辑、删除、分支或合并，也不能直接回退 HEAD。要采用旧版本，只能先将它复制到 Working Plan，再正式提交生成新的版本。</p>
        </div>
        <div class="head-actions">
          <RouterLink :to="`/goals/${goalId}/plan`" class="btn btn-secondary">打开 Working Plan<ArrowRight :size="16" aria-hidden="true" /></RouterLink>
        </div>
      </div>

      <section v-if="versions.length === 0" class="card">
        <EmptyState title="还没有正式版本历史" description="创建目标时会自动生成 V1；如果这里没有记录，说明数据状态不完整。" />
      </section>
      <section v-else class="version-timeline" aria-label="正式版本线性历史">
        <article v-for="(version, index) in versions" :key="version.id" class="version-card card" :class="{ head: version.id === headId }">
          <div class="timeline-rail" aria-hidden="true"><span class="timeline-dot" :class="{ head: version.id === headId }" /><span v-if="index < versions.length - 1" class="timeline-line" /></div>
          <div class="version-body card-pad">
            <div class="version-top">
              <div class="version-title-wrap">
                <span class="version-number">V{{ version.versionNumber }}</span>
                <span v-if="version.id === headId" class="badge badge-success">当前 HEAD</span>
                <span v-if="version.parentVersionId === null" class="badge badge-neutral">初始版本</span>
              </div>
              <time class="tiny muted"><Clock3 :size="13" aria-hidden="true" style="vertical-align: -2px; margin-right: 3px" />{{ formatDateTime(version.createdAt) }}</time>
            </div>
            <p class="version-reason">{{ version.changeReason }}</p>
            <div class="version-meta">
              <span>父版本：{{ version.parentVersionId ? `V${versions.find((item) => item.id === version.parentVersionId)?.versionNumber ?? '—'}` : '无（V1 初始版本）' }}</span>
              <span class="mono">ID {{ version.id.slice(0, 12) }}…</span>
              <span>提交来源：正式计划工作区</span>
            </div>
            <div class="version-actions">
              <button type="button" class="btn btn-secondary btn-sm" @click="openSnapshot(version)"><Eye :size="15" aria-hidden="true" />查看只读快照</button>
              <button type="button" class="btn btn-secondary btn-sm" @click="askRestore(version)"><RotateCcw :size="15" aria-hidden="true" />恢复到工作区</button>
              <span v-if="version.id === headId" class="tiny muted">HEAD 保持不变；恢复后仍需重新审阅和提交</span>
            </div>
          </div>
        </article>
      </section>
    </template>

    <BaseModal
      :open="snapshotOpen"
      :title="snapshotVersion ? `V${snapshotVersion.versionNumber} · 正式计划快照` : '正式计划快照'"
      :subtitle="snapshotVersion ? `${snapshotVersion.changeReason} · ${formatDateTime(snapshotVersion.createdAt)}` : ''"
      size="xl"
      @close="snapshotOpen = false"
    >
      <div v-if="snapshotLoading" class="loading-block"><LoadingBlock :rows="5" label="正在读取正式快照" /></div>
      <ErrorBlock v-else-if="snapshotError" :message="snapshotError" @retry="snapshotVersion && openSnapshot(snapshotVersion)" />
      <div v-else-if="snapshot" class="snapshot-content">
        <div class="alert alert-info">这是只读历史快照。它只保存正式计划定义，不包含当前生命周期状态、优先级、日常排程、执行记录、反馈或验收事实。</div>
        <div class="snapshot-counts">
          <div><strong>{{ snapshotSummary(snapshot).phases }}</strong><span>阶段</span></div>
          <div><strong>{{ snapshotSummary(snapshot).tasks }}</strong><span>任务</span></div>
          <div><strong>{{ snapshotSummary(snapshot).dependencies }}</strong><span>前置依赖</span></div>
          <div><strong>{{ snapshotSummary(snapshot).environments }}</strong><span>环境关联</span></div>
        </div>
        <section class="snapshot-section">
          <h3>Goal 正式定义</h3>
          <dl class="snapshot-kv">
            <div><dt>ID</dt><dd class="mono">{{ snapshot.goal.id }}</dd></div>
            <div><dt>名称</dt><dd>{{ snapshot.goal.title }}</dd></div>
            <div><dt>描述</dt><dd>{{ snapshot.goal.description || '—' }}</dd></div>
            <div><dt>预期结果</dt><dd>{{ snapshot.goal.expectedResult }}</dd></div>
            <div><dt>完成标准</dt><dd><ul class="snapshot-list"><li v-for="(item, i) in snapshot.goal.completionCriteria" :key="i">{{ item }}</li></ul></dd></div>
            <div><dt>正式日期</dt><dd>{{ snapshot.goal.startDate ?? '未设置开始' }} → {{ snapshot.goal.dueDate ?? '未设置截止' }}</dd></div>
          </dl>
        </section>
        <section class="snapshot-section">
          <h3>Phase（{{ snapshot.phases.length }}）</h3>
          <article v-for="phase in snapshot.phases" :key="phase.id" class="snapshot-item">
            <div class="row between align-start"><strong>{{ phase.sequence }} · {{ phase.name }}</strong><span class="mono tiny">{{ phase.id }}</span></div>
            <p class="small" style="margin: 0.35rem 0 0">预期成果：{{ phase.expectedResult }}</p>
            <p class="small muted" style="margin: 0.25rem 0 0">验收标准：{{ phase.acceptanceCriteria.join('；') }}</p>
            <p v-if="phase.requiredEvidence.length" class="small muted" style="margin: 0.25rem 0 0">必需证据：{{ phase.requiredEvidence.join('；') }}</p>
          </article>
          <p v-if="snapshot.phases.length === 0" class="help">该版本没有 Phase，是无阶段目标。这是合法的计划结构。</p>
        </section>
        <section class="snapshot-section">
          <h3>Task（{{ snapshot.tasks.length }}）</h3>
          <article v-for="task in snapshot.tasks" :key="task.id" class="snapshot-item">
            <div class="row between align-start"><strong>{{ task.title }}</strong><span class="mono tiny">{{ task.id }}</span></div>
            <p class="small muted" style="margin: 0.3rem 0 0">所属：{{ snapshot.phases.find((p: any) => p.id === task.phaseId)?.name ?? '无阶段' }} · Goal {{ task.goalId.slice(0, 10) }}…</p>
            <p class="small" style="margin: 0.3rem 0 0">{{ task.description || '未填写描述' }}</p>
            <div class="task-standards">
              <span><b>30%</b>{{ task.execution30 }}</span><span><b>60%</b>{{ task.execution60 }}</span><span><b>100%</b>{{ task.execution100 }}</span>
            </div>
            <p class="small muted" style="margin: 0.3rem 0 0">整体完成标准：{{ task.completionCriteria.join('；') }}</p>
          </article>
          <p v-if="snapshot.tasks.length === 0" class="help">该版本没有 Task。</p>
        </section>
        <section class="snapshot-section">
          <h3>正式依赖与环境关联</h3>
          <ul v-if="snapshot.taskDependencies.length" class="snapshot-list">
            <li v-for="(item, index) in snapshot.taskDependencies" :key="index">{{ taskName(snapshot, item.taskId) }} 依赖 {{ taskName(snapshot, item.dependsOnTaskId) }}</li>
          </ul>
          <p v-else class="help">无任务前置依赖。</p>
          <ul v-if="snapshot.environmentRelations.length" class="snapshot-list" style="margin-top: 0.5rem">
            <li v-for="(item, index) in snapshot.environmentRelations" :key="index">{{ taskName(snapshot, item.taskId) }} ↔ {{ item.environmentName }}（{{ item.environmentId }}）{{ item.environmentDescription ? ` · ${item.environmentDescription}` : '' }}</li>
          </ul>
          <p v-else class="help">无环境关联。</p>
        </section>
      </div>
    </BaseModal>

    <ConfirmDialog
      :open="Boolean(restoreTarget)"
      title="将这个历史版本恢复到工作区？"
      :message="restoreTarget ? `将把 V${restoreTarget.versionNumber} 的正式计划定义复制到 Working Plan。\n\n它不会改变当前正式 HEAD（V${headNumber}），不会删除 V${restoreTarget.versionNumber} 之后的版本，不会覆盖运行时状态，也不会恢复或删除任何执行记录、反馈、阶段验收或目标验收事实。\n\n恢复后你仍需要重新审阅，并另行正式提交，才会生成新的计划版本。` : ''"
      confirm-label="只恢复到工作区"
      :loading="restoring"
      @cancel="restoreTarget = null"
      @confirm="restore"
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

.version-head-banner {
  display: flex;
  align-items: center;
  gap: 1rem;
  flex-wrap: wrap;
  padding: 1.25rem;
  border-radius: var(--radius-xl);
  background: var(--color-primary-dark);
  color: #e6f6f2;
}

.version-head-icon {
  display: grid;
  place-items: center;
  width: 52px;
  height: 52px;
  flex: 0 0 auto;
  border-radius: 15px;
  background: rgba(255, 255, 255, 0.1);
  color: #8fe0d2;
}

.version-head-banner h2 {
  margin: 0;
  color: #fff;
  font-size: 1.55rem;
}

.version-head-banner h2 small {
  margin-left: 0.5rem;
  font-size: 0.82rem;
  font-weight: 500;
  color: #b4d9d1;
}

.version-head-banner p {
  margin: 0.4rem 0 0;
  color: #b4d9d1;
  max-width: 75ch;
}

.version-head-banner .muted {
  color: #b4d9d1;
}

.version-timeline {
  display: flex;
  flex-direction: column;
  gap: 0;
}

.version-card {
  display: flex;
  gap: 0.85rem;
  border: 0;
  background: transparent;
}

.timeline-rail {
  position: relative;
  width: 20px;
  flex: 0 0 auto;
  display: flex;
  flex-direction: column;
  align-items: center;
  padding-top: 1.4rem;
}

.timeline-dot {
  z-index: 1;
  width: 12px;
  height: 12px;
  flex: 0 0 auto;
  border: 2px solid var(--color-primary);
  border-radius: 50%;
  background: var(--color-background);
}

.timeline-dot.head {
  border-color: var(--color-accent);
  background: var(--color-accent);
  box-shadow: 0 0 0 4px var(--color-accent-soft);
}

.timeline-line {
  flex: 1 1 auto;
  width: 2px;
  min-height: 2rem;
  margin: 0.35rem 0;
  background: var(--color-border-strong);
}

.version-body {
  flex: 1 1 auto;
  min-width: 0;
  margin-bottom: 0.9rem;
}

.version-card.head .version-body {
  border-color: var(--color-border-strong);
}

.version-top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 0.65rem;
}

.version-title-wrap {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 0.5rem;
}

.version-number {
  font-size: 1.25rem;
  font-weight: 750;
  letter-spacing: -0.03em;
  color: var(--color-primary-dark);
}

.version-reason {
  margin: 0.6rem 0 0;
  font-size: 0.93rem;
  line-height: 1.6;
  white-space: pre-line;
}

.version-meta {
  display: flex;
  flex-wrap: wrap;
  gap: 0.35rem 0.9rem;
  margin-top: 0.5rem;
  font-size: 0.76rem;
  color: var(--color-muted-foreground);
}

.version-actions {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 0.45rem;
  margin-top: 0.8rem;
  padding-top: 0.75rem;
  border-top: 1px solid var(--color-border);
}

.snapshot-content {
  display: flex;
  flex-direction: column;
  gap: 1rem;
}

.snapshot-counts {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 0.6rem;
}

.snapshot-counts > div {
  display: flex;
  flex-direction: column;
  align-items: center;
  padding: 0.7rem;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-md);
  background: var(--color-surface-soft);
}

.snapshot-counts strong {
  font-size: 1.4rem;
  color: var(--color-primary-dark);
  line-height: 1.2;
}

.snapshot-counts span {
  font-size: 0.73rem;
  color: var(--color-muted-foreground);
}

.snapshot-section {
  padding-top: 0.85rem;
  border-top: 1px solid var(--color-border);
}

.snapshot-section h3 {
  margin: 0 0 0.6rem;
  font-size: 0.95rem;
  color: var(--color-primary-dark);
}

.snapshot-kv {
  display: flex;
  flex-direction: column;
  gap: 0.45rem;
  margin: 0;
  font-size: 0.86rem;
}

.snapshot-kv > div {
  display: grid;
  grid-template-columns: 6rem minmax(0, 1fr);
  gap: 0.75rem;
}

.snapshot-kv dt {
  color: var(--color-muted-foreground);
  font-size: 0.78rem;
}

.snapshot-kv dd {
  margin: 0;
  overflow-wrap: anywhere;
  white-space: pre-line;
}

.snapshot-list {
  margin: 0;
  padding-left: 1.2rem;
  display: flex;
  flex-direction: column;
  gap: 0.25rem;
  font-size: 0.84rem;
}

.snapshot-item {
  margin-bottom: 0.65rem;
  padding: 0.75rem;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-md);
  background: var(--color-surface-soft);
}

.task-standards {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 0.45rem;
  margin-top: 0.6rem;
}

.task-standards span {
  display: flex;
  flex-direction: column;
  gap: 0.2rem;
  padding: 0.5rem;
  border-radius: 8px;
  background: var(--color-surface);
  border: 1px solid var(--color-border);
  font-size: 0.76rem;
  line-height: 1.5;
}

.task-standards b {
  color: var(--color-accent-strong);
  font-size: 0.7rem;
}

@media (max-width: 650px) {
  .snapshot-counts {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }

  .task-standards {
    grid-template-columns: minmax(0, 1fr);
  }

  .snapshot-kv > div {
    grid-template-columns: minmax(0, 1fr);
    gap: 0.15rem;
  }

  .timeline-rail {
    display: none;
  }
}
</style>

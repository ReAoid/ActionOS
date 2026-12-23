<script setup lang="ts">
import { computed } from 'vue'
import { RouterLink } from 'vue-router'
import type { ExecutionRecordItem, Task, TaskListItem } from '../../../shared/api/types'
import ErrorBlock from '../../../shared/components/ErrorBlock.vue'
import LoadingBlock from '../../../shared/components/LoadingBlock.vue'
import ResultBadge from '../../../shared/components/ResultBadge.vue'
import StatusBadge from '../../../shared/components/StatusBadge.vue'
import { formatDate, recordStatusLabel, resultLabel, taskStatusLabel } from '../../../shared/utils/format'
import { routes } from '../../../shared/utils/routes'

interface PhaseExecutionRegionState {
  items: ExecutionRecordItem[]
  loading: boolean
  error: string
  total: number | null
  requestId: string
}

const props = defineProps<{
  recent: PhaseExecutionRegionState
  blocked: PhaseExecutionRegionState
  pending: PhaseExecutionRegionState
  tasks: Task[]
  taskItems: TaskListItem[]
  taskSummaryLoading: boolean
  taskSummaryError: string
  taskSummaryRequestId: string
}>()

const emit = defineEmits<{
  retryRecent: []
  retryBlocked: []
  retryPending: []
  retryTaskSummary: []
}>()

const taskMap = computed(() => new Map(props.taskItems.map((item) => [item.id, item])))
const taskRows = computed(() =>
  props.tasks.map((task) => ({
    task,
    latest: taskMap.value.get(task.id)?.latestExecution ?? null,
  })),
)

function snapshotTitle(record: ExecutionRecordItem): string {
  return record.taskSnapshot?.title || record.taskTitle || '已不存在的任务'
}

</script>

<template>
  <section class="card card-pad execution-overview" data-testid="phase-execution-overview">
    <div class="section-heading">
      <div>
        <h2 class="section-title">阶段执行情况</h2>
        <p class="section-kicker">
          这里展示阶段历史执行事实，按执行记录保存时的阶段快照归属（taskSnapshot.phaseId）筛选；不等于阶段完成度，也不替代阶段独立验收。
        </p>
      </div>
    </div>

    <div class="execution-grid">
      <section class="execution-block" data-testid="recent-executions">
        <div class="block-head">
          <h3>最近行动记录</h3>
          <p class="help">按记录日期倒序展示最近 5 条未软删除的阶段历史执行记录。</p>
        </div>
        <template v-if="recent.error">
          <ErrorBlock
            :message="recent.error"
            title="最近行动记录加载失败"
            @retry="emit('retryRecent')"
          />
          <p v-if="recent.requestId" class="tiny muted request-id">
            请求编号：{{ recent.requestId }}
          </p>
        </template>
        <LoadingBlock v-else-if="recent.loading" :rows="2" label="正在读取最近行动记录" />
        <template v-else>
          <ul v-if="recent.items.length" class="list-reset stack execution-list">
            <li
              v-for="record in recent.items"
              :key="record.id"
              class="execution-item"
              data-testid="recent-execution-item"
            >
              <div class="item-head">
                <RouterLink :to="routes.recordDetail(record.id)" class="execution-title">
                  {{ snapshotTitle(record) }}
                </RouterLink>
                <StatusBadge :status="record.status" :label="recordStatusLabel(record.status)" />
              </div>
              <div class="meta-line">
                <span>{{ record.recordDate ? formatDate(record.recordDate) : '无记录日期' }}</span>
                <ResultBadge :result="record.result" :label="resultLabel(record.result)" />
              </div>
              <p v-if="record.actualContent" class="small muted item-text">{{ record.actualContent }}</p>
              <p v-if="record.result === 0 && record.blocker" class="small item-text">
                <strong>Blocker：</strong>{{ record.blocker }}
              </p>
              <div class="cluster item-links">
                <RouterLink :to="routes.recordDetail(record.id)" class="text-link tiny">查看执行记录</RouterLink>
                <RouterLink :to="routes.taskDetail(record.taskId)" class="text-link tiny">查看任务</RouterLink>
              </div>
            </li>
          </ul>
          <p v-else class="help empty-inline" data-testid="recent-executions-empty">
            这个阶段还没有历史执行记录。
          </p>
        </template>
      </section>

      <section class="execution-block" data-testid="blocked-executions">
        <div class="block-head">
          <h3>最近受阻记录</h3>
          <p class="help">仅展示已确认（CONFIRMED）且结果为 0% 的受阻记录；待确认记录与未执行不属于已确认受阻。</p>
        </div>
        <template v-if="blocked.error">
          <ErrorBlock
            :message="blocked.error"
            title="最近受阻记录加载失败"
            @retry="emit('retryBlocked')"
          />
          <p v-if="blocked.requestId" class="tiny muted request-id">
            请求编号：{{ blocked.requestId }}
          </p>
        </template>
        <LoadingBlock v-else-if="blocked.loading" :rows="2" label="正在读取最近受阻记录" />
        <template v-else>
          <ul v-if="blocked.items.length" class="list-reset stack execution-list">
            <li
              v-for="record in blocked.items"
              :key="record.id"
              class="execution-item"
              data-testid="blocked-execution-item"
            >
              <div class="item-head">
                <RouterLink :to="routes.recordDetail(record.id)" class="execution-title">
                  {{ snapshotTitle(record) }}
                </RouterLink>
                <span class="badge badge-danger">0% 受阻</span>
              </div>
              <div class="meta-line">
                <span>{{ record.recordDate ? formatDate(record.recordDate) : '无记录日期' }}</span>
                <ResultBadge :result="record.result" :label="resultLabel(record.result)" />
              </div>
              <p v-if="record.blocker" class="small item-text"><strong>Blocker：</strong>{{ record.blocker }}</p>
              <p v-else class="small muted item-text">这条历史记录没有填写 Blocker 说明。</p>
              <div class="cluster item-links">
                <RouterLink :to="routes.recordDetail(record.id)" class="text-link tiny">查看执行记录</RouterLink>
                <RouterLink :to="routes.taskDetail(record.taskId)" class="text-link tiny">查看任务</RouterLink>
              </div>
            </li>
          </ul>
          <p v-else class="help empty-inline" data-testid="blocked-executions-empty">
            这个阶段还没有已确认的 0% 受阻记录。
          </p>
        </template>
      </section>

      <section class="execution-block" data-testid="pending-executions">
        <div class="block-head">
          <h3>待确认执行记录</h3>
          <p class="help">待确认数量来自分页元数据中的完整总数，不按当前页条数计算。</p>
        </div>
        <div class="pending-summary">
          <p v-if="pending.error" class="pending-count error-text" data-testid="pending-total">
            待确认数量暂不可用
          </p>
          <p v-else-if="pending.loading && pending.total === null" class="pending-count" data-testid="pending-total">
            正在统计待确认数量…
          </p>
          <p v-else class="pending-count" data-testid="pending-total">
            当前阶段有 {{ pending.total ?? 0 }} 条待确认执行记录
          </p>
          <RouterLink :to="routes.records()" class="text-link tiny">前往执行记录页</RouterLink>
        </div>
        <template v-if="pending.error">
          <ErrorBlock
            :message="pending.error"
            title="待确认执行记录加载失败"
            @retry="emit('retryPending')"
          />
          <p v-if="pending.requestId" class="tiny muted request-id">
            请求编号：{{ pending.requestId }}
          </p>
        </template>
        <LoadingBlock v-else-if="pending.loading" :rows="2" label="正在读取待确认执行记录" />
        <template v-else>
          <ul v-if="pending.items.length" class="list-reset stack execution-list">
            <li
              v-for="record in pending.items"
              :key="record.id"
              class="execution-item"
              data-testid="pending-execution-item"
            >
              <div class="item-head">
                <RouterLink :to="routes.recordDetail(record.id)" class="execution-title">
                  {{ snapshotTitle(record) }}
                </RouterLink>
                <StatusBadge :status="record.status" :label="recordStatusLabel(record.status)" />
              </div>
              <div class="meta-line">
                <span>{{ record.recordDate ? formatDate(record.recordDate) : '无记录日期' }}</span>
                <ResultBadge :result="record.result" :label="resultLabel(record.result)" />
              </div>
              <div class="cluster item-links">
                <RouterLink :to="routes.recordDetail(record.id)" class="text-link tiny">查看执行记录</RouterLink>
                <RouterLink :to="routes.taskDetail(record.taskId)" class="text-link tiny">查看任务</RouterLink>
              </div>
            </li>
          </ul>
          <p v-else class="help empty-inline" data-testid="pending-executions-empty">
            当前阶段没有待确认执行记录。
          </p>
        </template>
      </section>
    </div>

    <section class="task-summary" data-testid="task-execution-summary">
      <div class="block-head">
        <h3>当前任务最近记录</h3>
        <p class="help">
          按 Task 当前阶段归属（Task.phaseId）匹配每个任务的最近创建记录；最近记录按创建时间选取，展示日期使用记录自身的 recordDate，不代表绝对意义上的最近发生行动。
        </p>
      </div>
      <ErrorBlock
        v-if="taskSummaryError"
        :message="taskSummaryError"
        title="当前任务最近记录加载失败"
        @retry="emit('retryTaskSummary')"
      />
      <p v-if="taskSummaryError && taskSummaryRequestId" class="tiny muted request-id">
        请求编号：{{ taskSummaryRequestId }}
      </p>
      <LoadingBlock v-else-if="taskSummaryLoading" :rows="2" label="正在读取当前任务最近记录" />
      <p v-if="!tasks.length" class="help empty-inline" data-testid="task-execution-summary-empty">
        当前阶段没有任务。
      </p>
      <ul v-else class="list-reset stack task-summary-list">
        <li
          v-for="row in taskRows"
          :key="row.task.id"
          class="task-summary-row"
          data-testid="task-summary-row"
          :data-task-id="row.task.id"
        >
          <div class="task-summary-main">
            <RouterLink :to="routes.taskDetail(row.task.id)" class="execution-title">
              {{ row.task.title }}
            </RouterLink>
            <div class="badge-row">
              <StatusBadge :status="row.task.status" :label="taskStatusLabel(row.task.status)" />
              <span v-if="row.task.removedFromPlanAt" class="badge badge-neutral">已移出当前计划</span>
              <span v-if="row.task.deletedAt" class="badge badge-danger">已删除</span>
            </div>
          </div>
          <div class="task-summary-latest" data-testid="task-summary-latest">
            <span v-if="taskSummaryError" class="muted">暂不可用</span>
            <span v-else-if="taskSummaryLoading" class="muted">读取中…</span>
            <RouterLink
              v-else-if="row.latest"
              :to="routes.recordDetail(row.latest.id)"
              class="text-link"
            >
              {{ row.latest.recordDate ? formatDate(row.latest.recordDate) : '无记录日期' }} · <ResultBadge :result="row.latest.result" />
            </RouterLink>
            <span v-else class="muted">尚无执行记录</span>
          </div>
        </li>
      </ul>
    </section>
  </section>
</template>

<style scoped>
.execution-overview {
  display: flex;
  flex-direction: column;
  gap: 1rem;
  min-width: 0;
}

.execution-grid {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 1rem;
  min-width: 0;
}

.execution-block,
.task-summary {
  min-width: 0;
  padding: 0.9rem;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-md);
  background: var(--color-surface-soft);
  display: flex;
  flex-direction: column;
  gap: 0.6rem;
}

.block-head h3 {
  margin: 0 0 0.3rem;
  font-size: 0.9rem;
  color: var(--color-primary-dark);
}

.block-head .help {
  margin: 0;
  line-height: 1.55;
}

.execution-list {
  gap: 0.6rem;
}

.execution-item {
  min-width: 0;
  padding: 0.7rem;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-md);
  background: var(--color-surface);
}

.item-head {
  display: flex;
  justify-content: space-between;
  align-items: flex-start;
  flex-wrap: wrap;
  gap: 0.45rem;
}

.execution-title {
  font-weight: 700;
  color: var(--color-primary-dark);
  overflow-wrap: anywhere;
}

.item-text {
  margin: 0.4rem 0 0;
  line-height: 1.55;
  overflow-wrap: anywhere;
}

.item-links {
  margin-top: 0.5rem;
  flex-wrap: wrap;
}

.empty-inline {
  margin: 0;
}

.request-id {
  margin: 0;
  overflow-wrap: anywhere;
}

.pending-summary {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 0.5rem;
}

.pending-count {
  margin: 0;
  font-size: 0.86rem;
  font-weight: 700;
  color: var(--color-primary-dark);
}

.task-summary-list {
  gap: 0.55rem;
}

.task-summary-row {
  display: grid;
  grid-template-columns: minmax(0, 1.4fr) minmax(0, 1fr);
  align-items: center;
  gap: 0.75rem;
  padding: 0.65rem 0.75rem;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-md);
  background: var(--color-surface);
  min-width: 0;
}

.task-summary-main {
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 0.35rem;
}

.task-summary-latest {
  min-width: 0;
  font-size: 0.85rem;
  overflow-wrap: anywhere;
}

@media (max-width: 1080px) {
  .execution-grid {
    grid-template-columns: minmax(0, 1fr);
  }
}

@media (max-width: 640px) {
  .task-summary-row {
    grid-template-columns: minmax(0, 1fr);
    gap: 0.4rem;
  }
}
</style>

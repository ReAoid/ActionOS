<script setup lang="ts">
import { computed } from 'vue'
import { RouterLink } from 'vue-router'
import { ArrowRight, Check, History, LoaderCircle, RotateCcw, Trash2 } from 'lucide-vue-next'
import type { ExecutionRecordItem } from '../../../shared/api/types'
import { formatShortDate, priorityLabel, recordStatusLabel, shortResultLabel, taskStatusLabel } from '../../../shared/utils/format'
import { routes } from '../../../shared/utils/routes'

const props = withDefaults(defineProps<{
  record: ExecutionRecordItem
  showSelect?: boolean
  selected?: boolean
  selectable?: boolean
  showActions?: boolean
  restoringId?: string
}>(), {
  showSelect: false,
  selected: false,
  selectable: false,
  showActions: false,
  restoringId: '',
})

const emit = defineEmits<{
  'toggle-select': [record: ExecutionRecordItem]
  confirm: [record: ExecutionRecordItem]
  delete: [record: ExecutionRecordItem]
  restore: [record: ExecutionRecordItem]
}>()

const canConfirm = computed(() => props.record.status === 'PENDING' && !props.record.deletedAt)
const restoring = computed(() => props.restoringId === props.record.id)
const resultText = computed(() => props.record.result === null ? '尚未确认' : shortResultLabel(props.record.result))
const actualText = computed(() => {
  const record = props.record
  if (record.result === null) return '等待你确认执行结果'
  if (record.result === 0) return record.blocker ?? '尝试了但没有有效成果'
  return record.actualContent ?? '未填写实际成果描述'
})
</script>

<template>
  <article class="record-card card" :class="{ deleted: record.deletedAt, selected }">
    <div v-if="showSelect" class="record-select">
      <label
        v-if="canConfirm"
        class="select-checkbox"
        :title="selectable ? '选择这条 PENDING 记录进行批量确认' : '批量确认只能选择同一个 Task 的记录'"
      >
        <input
          type="checkbox"
          :checked="selected"
          :disabled="!selectable"
          :aria-label="`选择 ${record.taskTitle} 在 ${record.recordDate} 的待确认记录`"
          @change="emit('toggle-select', record)"
        />
      </label>
      <span v-else class="select-placeholder" aria-hidden="true"><History :size="17" /></span>
    </div>

    <div class="grow record-main">
      <div class="record-head">
        <div class="grow">
          <RouterLink :to="routes.taskDetail(record.taskId)" class="record-task-title">{{ record.taskTitle }}</RouterLink>
          <div class="meta-line">
            <RouterLink
              v-if="record.goalAvailable"
              :to="routes.goalDetail(record.goalId)"
              data-testid="record-goal-link"
            >当前目标：{{ record.goalTitle }}</RouterLink>
            <span v-else data-testid="record-goal-unavailable" :title="'当前目标已删除或不可用'">
              {{ record.goalTitle }} · 当前目标不可用
            </span>
            <RouterLink
              v-if="record.phaseId && record.phaseAvailable && record.goalAvailable"
              :to="routes.phaseDetail(record.goalId, record.phaseId)"
              data-testid="record-phase-link"
            >当前阶段：{{ record.phaseName ?? '未命名阶段' }}</RouterLink>
            <span v-else-if="record.phaseAvailable === null" data-testid="record-phase-text">无阶段</span>
            <span v-else data-testid="record-phase-text" :title="'当前目标或阶段已删除，不能打开阶段详情'">
              当前阶段：{{ record.phaseName ?? '阶段信息不可用' }} · 不可访问
            </span>
            <span>{{ priorityLabel(record.taskPriority) }}优先级</span>
            <span>任务：{{ taskStatusLabel(record.taskStatus) }}</span>
          </div>
        </div>
        <div class="badge-row record-badges">
          <span class="badge" :class="record.status === 'PENDING' ? 'badge-pending' : 'badge-neutral'">{{ recordStatusLabel(record.status) }}</span>
          <span class="badge" :class="record.result === null ? 'badge-neutral' : record.result === 0 ? 'badge-warning' : record.result === 'NOT_EXECUTED' ? 'badge-neutral' : 'badge-success'">{{ resultText }}</span>
          <span v-if="record.source === 'MANUAL'" class="badge badge-info">手动补录</span>
          <span v-if="record.deletedAt" class="badge badge-danger">已软删除</span>
        </div>
      </div>

      <div class="record-date-grid">
        <div><span>记录日期</span><strong>{{ formatShortDate(record.recordDate) }}</strong></div>
        <div><span>原计划日期</span><strong>{{ record.plannedDate ? formatShortDate(record.plannedDate) : '不适用' }}</strong></div>
        <div><span>实际执行日期</span><strong>{{ record.actualDate ? formatShortDate(record.actualDate) : '—' }}</strong></div>
        <div><span>实际内容</span><p :class="{ 'danger-text': record.result === 0 }">{{ actualText }}</p></div>
      </div>

      <div class="record-actions">
        <button v-if="canConfirm" type="button" class="btn btn-primary btn-sm" @click="emit('confirm', record)">
          <Check :size="15" aria-hidden="true" />填写执行结果
        </button>
        <RouterLink :to="routes.recordDetail(record.id)" class="btn btn-secondary btn-sm">
          查看记录与反馈<ArrowRight :size="15" aria-hidden="true" />
        </RouterLink>
        <template v-if="showActions">
          <button
            v-if="record.deletedAt"
            type="button"
            class="btn btn-secondary btn-sm"
            :disabled="restoring"
            :aria-busy="restoring"
            @click="emit('restore', record)"
          >
            <LoaderCircle v-if="restoring" :size="15" class="spin" aria-hidden="true" />
            <RotateCcw v-else :size="15" aria-hidden="true" />{{ restoring ? '正在恢复…' : '恢复记录' }}
          </button>
          <button v-else type="button" class="btn btn-ghost btn-sm danger-text" @click="emit('delete', record)">
            <Trash2 :size="15" aria-hidden="true" />软删除记录
          </button>
        </template>
      </div>
    </div>
  </article>
</template>

<style scoped>
.record-card {
  display: flex;
  align-items: stretch;
  gap: 0.75rem;
  padding: 1rem;
  min-width: 0;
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
  display: inline-block;
  max-width: 100%;
  font-size: 1.03rem;
  font-weight: 700;
  color: var(--color-primary-dark);
  overflow-wrap: anywhere;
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

.record-date-grid > div {
  min-width: 0;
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
  white-space: pre-line;
}

.record-actions {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 0.45rem;
  margin-top: 0.75rem;
}

.spin {
  animation: spin 0.8s linear infinite;
}

@keyframes spin {
  to { transform: rotate(360deg); }
}

@media (max-width: 860px) {
  .record-date-grid {
    grid-template-columns: repeat(3, minmax(0, 1fr));
  }

  .record-date-grid > div:last-child {
    grid-column: 1 / -1;
  }
}

@media (max-width: 600px) {
  .record-card {
    padding: 0.85rem;
  }

  .record-date-grid {
    grid-template-columns: minmax(0, 1fr);
  }

  .record-date-grid > div:last-child {
    grid-column: auto;
  }

  .record-badges {
    justify-content: flex-start;
  }
}

@media (prefers-reduced-motion: reduce) {
  .spin { animation: none; }
}
</style>

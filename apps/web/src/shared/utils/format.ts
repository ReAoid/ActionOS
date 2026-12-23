import {
  ACCEPTANCE_RESULT_LABELS,
  GOAL_STATUS_LABELS,
  PHASE_STATUS_LABELS,
  PRIORITY_LABELS,
  RECORD_STATUS_LABELS,
  RESULT_LABELS,
  TASK_STATUS_LABELS,
  type AcceptanceResult,
  type ExecutionResult,
  type GoalStatus,
  type PhaseStatus,
  type Priority,
  type RecordStatus,
  type StoredExecutionResult,
  type TaskStatus,
} from '@actionos/shared'

export const goalStatusLabel = (value: GoalStatus): string => GOAL_STATUS_LABELS[value] ?? value
export const phaseStatusLabel = (value: PhaseStatus): string => PHASE_STATUS_LABELS[value] ?? value
export const taskStatusLabel = (value: TaskStatus): string => TASK_STATUS_LABELS[value] ?? value
export const recordStatusLabel = (value: RecordStatus): string => RECORD_STATUS_LABELS[value] ?? value
export const priorityLabel = (value: Priority): string => PRIORITY_LABELS[value] ?? value
export const acceptanceResultLabel = (value: AcceptanceResult): string => ACCEPTANCE_RESULT_LABELS[value] ?? value

export function resultLabel(value: ExecutionResult | null): string {
  if (value === null) return '尚未确认'
  if (value === 'NOT_EXECUTED') return RESULT_LABELS.NOT_EXECUTED
  return RESULT_LABELS[String(value) as StoredExecutionResult]
}

export function shortResultLabel(value: ExecutionResult | null): string {
  if (value === null) return '待确认'
  if (value === 'NOT_EXECUTED') return '未执行'
  return `${value}%`
}

export function statusTone(status: string): string {
  if (['ACTIVE', 'IN_PROGRESS'].includes(status)) return 'active'
  if (['PENDING', 'PENDING_ACCEPTANCE', 'TODO', 'NOT_STARTED'].includes(status)) return 'pending'
  if (['ACCEPTED', 'COMPLETED', 'CONFIRMED', 'PASS'].includes(status)) return 'success'
  if (['ON_HOLD', 'PAUSED'].includes(status)) return 'warning'
  if (['TERMINATED', 'CANCELLED', 'FAIL'].includes(status)) return 'danger'
  return 'neutral'
}

export type ResultTone = 'pending' | 'success' | 'warning' | 'neutral'

export function resultTone(result: ExecutionResult | null): ResultTone {
  if (result === null) return 'pending'
  if (result === 0) return 'warning'
  if (result === 'NOT_EXECUTED') return 'neutral'
  return 'success'
}

export function formatDateTime(value: string | null | undefined): string {
  if (!value) return '—'
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return value
  return new Intl.DateTimeFormat('zh-CN', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(date)
}

export function formatDate(value: string | null | undefined): string {
  if (!value) return '未设置'
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value)
  if (match) return `${match[1]}年${Number(match[2])}月${Number(match[3])}日`
  return value
}

export function formatShortDate(value: string | null | undefined): string {
  if (!value) return '—'
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value)
  if (match) return `${Number(match[2])}月${Number(match[3])}日`
  return value
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B'
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / 1024 / 1024).toFixed(2)} MB`
}

export function truncate(value: string, max = 120): string {
  return value.length > max ? `${value.slice(0, max).trimEnd()}…` : value
}

export function formatEvidence(item: unknown): string {
  if (typeof item === 'string') return item
  try {
    return JSON.stringify(item)
  } catch {
    return String(item)
  }
}

export const GOAL_STATUSES = ['ACTIVE', 'ON_HOLD', 'PENDING_ACCEPTANCE', 'COMPLETED', 'TERMINATED'] as const
export type GoalStatus = (typeof GOAL_STATUSES)[number]

export const PHASE_STATUSES = [
  'NOT_STARTED',
  'ACTIVE',
  'PENDING_ACCEPTANCE',
  'ACCEPTED',
  'ON_HOLD',
  'CANCELLED',
] as const
export type PhaseStatus = (typeof PHASE_STATUSES)[number]

export const TASK_STATUSES = ['TODO', 'IN_PROGRESS', 'PAUSED', 'COMPLETED', 'CANCELLED'] as const
export type TaskStatus = (typeof TASK_STATUSES)[number]

export const PRIORITIES = ['HIGH', 'MEDIUM', 'LOW'] as const
export type Priority = (typeof PRIORITIES)[number]

export const RECORD_STATUSES = ['PENDING', 'CONFIRMED'] as const
export type RecordStatus = (typeof RECORD_STATUSES)[number]

export const EXECUTION_RESULT_VALUES = ['30', '60', '100', '0', 'NOT_EXECUTED'] as const
export type StoredExecutionResult = (typeof EXECUTION_RESULT_VALUES)[number]
export type ExecutionResult = 30 | 60 | 100 | 0 | 'NOT_EXECUTED'

export const ACTUAL_EXECUTION_RESULTS = [30, 60, 100, 0] as const

export const ACCEPTANCE_RESULTS = ['PASS', 'FAIL'] as const
export type AcceptanceResult = (typeof ACCEPTANCE_RESULTS)[number]

export const GOAL_ACTIONS = ['PAUSE', 'RESUME', 'TERMINATE', 'REQUEST_ACCEPTANCE'] as const
export type GoalAction = (typeof GOAL_ACTIONS)[number]

export const PHASE_ACTIONS = ['START', 'PAUSE', 'RESUME'] as const
export type PhaseAction = (typeof PHASE_ACTIONS)[number]

export const TASK_ACTIONS = ['START', 'PAUSE', 'RESUME', 'RESET', 'COMPLETE', 'CANCEL'] as const
export type TaskAction = (typeof TASK_ACTIONS)[number]

export const ERROR_CODES = [
  'VALIDATION_ERROR',
  'REQUIRED_FIELD',
  'INVALID_ENUM',
  'RESOURCE_NOT_FOUND',
  'BUSINESS_RULE_VIOLATION',
  'INVALID_STATE_TRANSITION',
  'VERSION_CONFLICT',
  'DUPLICATE_RESOURCE',
  'IDEMPOTENCY_KEY_CONFLICT',
  'RECORD_ALREADY_CONFIRMED',
  'INVALID_BATCH_OPERATION',
  'DEPENDENCY_VIOLATION',
  'DATABASE_UNAVAILABLE',
  'BACKUP_INVALID',
  'RESTORE_FAILED',
  'FORBIDDEN',
  'UNSUPPORTED_MEDIA_TYPE',
  'PAYLOAD_TOO_LARGE',
  'INTERNAL_ERROR',
] as const
export type ErrorCode = (typeof ERROR_CODES)[number]

export const ERROR_HTTP_STATUS: Record<ErrorCode, number> = {
  VALIDATION_ERROR: 400,
  REQUIRED_FIELD: 400,
  INVALID_ENUM: 400,
  RESOURCE_NOT_FOUND: 404,
  BUSINESS_RULE_VIOLATION: 422,
  INVALID_STATE_TRANSITION: 409,
  VERSION_CONFLICT: 409,
  DUPLICATE_RESOURCE: 409,
  IDEMPOTENCY_KEY_CONFLICT: 409,
  RECORD_ALREADY_CONFIRMED: 409,
  INVALID_BATCH_OPERATION: 422,
  DEPENDENCY_VIOLATION: 422,
  DATABASE_UNAVAILABLE: 503,
  BACKUP_INVALID: 422,
  RESTORE_FAILED: 500,
  FORBIDDEN: 403,
  UNSUPPORTED_MEDIA_TYPE: 415,
  PAYLOAD_TOO_LARGE: 413,
  INTERNAL_ERROR: 500,
}

export const SCHEMA_VERSION = 1
export const APP_VERSION = '0.1.0'
export const API_PREFIX = '/api/v1'
export const BUSINESS_DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/
export const TIME_PATTERN = /^([01]\d|2[0-3]):[0-5]\d$/
export const LOCAL_REQUEST_HEADER = 'x-actionos-local'

export const GOAL_STATUS_LABELS: Record<GoalStatus, string> = {
  ACTIVE: '进行中',
  ON_HOLD: '已暂停',
  PENDING_ACCEPTANCE: '待验收',
  COMPLETED: '已完成',
  TERMINATED: '已终止',
}

export const PHASE_STATUS_LABELS: Record<PhaseStatus, string> = {
  NOT_STARTED: '未开始',
  ACTIVE: '进行中',
  PENDING_ACCEPTANCE: '待验收',
  ACCEPTED: '已验收',
  ON_HOLD: '已暂停',
  CANCELLED: '已取消',
}

export const TASK_STATUS_LABELS: Record<TaskStatus, string> = {
  TODO: '待执行',
  IN_PROGRESS: '进行中',
  PAUSED: '已暂停',
  COMPLETED: '已完成',
  CANCELLED: '已取消',
}

export const RECORD_STATUS_LABELS: Record<RecordStatus, string> = {
  PENDING: '待确认',
  CONFIRMED: '已确认',
}

export const PRIORITY_LABELS: Record<Priority, string> = {
  HIGH: '高',
  MEDIUM: '中',
  LOW: '低',
}

export const RESULT_LABELS: Record<StoredExecutionResult, string> = {
  '30': '30% · 最小有效执行',
  '60': '60% · 正常执行',
  '100': '100% · 达到执行标准',
  '0': '0% · 尝试但无有效成果',
  NOT_EXECUTED: '未执行',
}

export const ACCEPTANCE_RESULT_LABELS: Record<AcceptanceResult, string> = {
  PASS: '通过',
  FAIL: '未通过',
}

export function storedResultToApi(value: string | null): ExecutionResult | null {
  if (value === null) return null
  if (value === 'NOT_EXECUTED') return 'NOT_EXECUTED'
  return Number(value) as 30 | 60 | 100 | 0
}

export function apiResultToStored(value: ExecutionResult): StoredExecutionResult {
  return String(value) as StoredExecutionResult
}

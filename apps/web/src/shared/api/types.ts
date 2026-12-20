import type {
  AcceptanceResult,
  ExecutionResult,
  GoalStatus,
  PhaseStatus,
  Priority,
  RecordStatus,
  TaskStatus,
} from '@actionos/shared'
import type { WorkingPlan } from '@actionos/schemas'

export interface Pagination {
  page: number
  pageSize: number
  total: number
  totalPages: number
}

export interface Goal {
  id: string
  title: string
  description: string
  expectedResult: string
  completionCriteria: string[]
  startDate: string | null
  dueDate: string | null
  priority: Priority
  status: GoalStatus
  createdAt: string
  updatedAt: string
  deletedAt: string | null
}

export interface GoalListItem extends Goal {
  hasPhases: boolean
  phaseCount: number
  acceptedPhaseCount: number
  currentPhase: { id: string; name: string; sequence: number; status: PhaseStatus } | null
  taskCount: number
  completedTaskCount: number
}

export interface Phase {
  id: string
  goalId: string
  name: string
  description: string
  expectedResult: string
  acceptanceCriteria: string[]
  requiredEvidence: string[]
  sequence: number
  startDate: string | null
  dueDate: string | null
  status: PhaseStatus
  statusBeforeHold: PhaseStatus | null
  createdAt: string
  updatedAt: string
  removedFromPlanAt: string | null
  deletedAt: string | null
}

export interface PhaseAcceptance {
  id: string
  phaseId: string
  planVersionId: string
  result: AcceptanceResult
  evidence: unknown[]
  reason: string | null
  acceptedAt: string
  createdAt: string
}

export interface GoalAcceptance {
  id: string
  goalId: string
  planVersionId: string
  result: AcceptanceResult
  evidence: unknown[]
  reason: string | null
  acceptedAt: string
  createdAt: string
}

export interface PhaseSummary extends Phase {
  taskSummary: { total: number; completed: number }
  latestAcceptance: PhaseAcceptance | null
}

export interface PhaseDetail extends Phase {
  goal: { id: string; title: string; status: GoalStatus }
  tasks: Task[]
  acceptances: PhaseAcceptance[]
}

export interface Task {
  id: string
  goalId: string
  phaseId: string | null
  title: string
  description: string
  completionCriteria: string[]
  execution30: string
  execution60: string
  execution100: string
  plannedDate: string | null
  plannedTime: string | null
  estimatedDuration: number | null
  priority: Priority
  status: TaskStatus
  createdAt: string
  updatedAt: string
  removedFromPlanAt: string | null
  deletedAt: string | null
}

export interface TaskListItem extends Task {
  goalTitle: string | null
  phaseName: string | null
  latestExecution: { id: string; status: RecordStatus; result: ExecutionResult | null; recordDate: string | null } | null
}

export interface TaskDetail extends Task {
  goal: Goal
  phase: Phase | null
  dependencies: Array<{ id: string; title: string; status: TaskStatus | null; removedFromPlanAt: string | null }>
  dependents: Array<{ id: string; title: string; status: TaskStatus | null }>
  executionRecords: ExecutionRecordItem[]
  feedbacks: Feedback[]
}

export interface TaskSnapshot {
  id: string
  goalId: string
  phaseId: string | null
  title: string
  description: string
  completionCriteria: string[]
  execution30: string
  execution60: string
  execution100: string
}

export interface ExecutionRecord {
  id: string
  taskId: string
  planVersionId: string | null
  plannedDate: string | null
  actualDate: string | null
  recordDate: string | null
  result: ExecutionResult | null
  actualContent: string | null
  blocker: string | null
  note: string | null
  status: RecordStatus
  taskSnapshot: TaskSnapshot
  source: 'PLANNED' | 'MANUAL'
  createdAt: string
  updatedAt: string
  deletedAt: string | null
}

export interface ExecutionRecordItem extends ExecutionRecord {
  taskTitle: string
  taskStatus: TaskStatus
  taskPriority: Priority
  taskExecution30: string
  taskExecution60: string
  taskExecution100: string
  taskCompletionCriteria: string[]
  taskPlannedDate: string | null
  taskPlannedTime: string | null
  taskEstimatedDuration: number | null
  taskRemovedFromPlanAt: string | null
  taskDeletedAt: string | null
  goalId: string
  goalTitle: string
  goalStatus: GoalStatus
  phaseId: string | null
  phaseName: string | null
  phaseStatus: PhaseStatus | null
  phaseSequence: number | null
}

export interface ExecutionRecordDetail extends ExecutionRecordItem {
  task: Task
  goal: Goal
  phase: Phase | null
  feedbacks: Feedback[]
}

export interface Feedback {
  id: string
  goalId: string | null
  taskId: string | null
  executionRecordId: string | null
  observedAt: string
  originalPlan: string
  actualResult: string
  deviation: string
  problem: string
  causeAnalysis: string
  nextAction: string
  createdAt: string
  updatedAt: string
  deletedAt: string | null
}

export interface PlanVersion {
  id: string
  goalId: string
  versionNumber: number
  parentVersionId: string | null
  changeReason: string
  createdAt: string
}

export interface Workspace {
  id: string
  goalId: string
  baseVersionId: string
  plan: WorkingPlan
  revision: number
  updatedAt: string
  etag: string
}

export interface PlanChange {
  category: string
  entityType: string
  entityId: string
  title: string
  description: string
  details?: Record<string, unknown>
}

export interface PlanDiff {
  summary: { added: number; modified: number; removed: number; hasChanges: boolean }
  changes: PlanChange[]
}

export interface PlanValidation {
  valid: boolean
  errors: Array<{ path: string; message: string; code?: string }>
  warnings: Array<{ path: string; message: string; code?: string }>
  requiredConfirmations: Array<{ path: string; message: string; code: string; phaseId?: string }>
  baseVersionId: string
  headVersionId: string
  baseMatchesHead: boolean
  diff: PlanDiff
}

export interface GoalOverview {
  goal: Goal
  headVersion: PlanVersion | null
  workspace: { baseVersionId: string; revision: number; updatedAt: string; hasUncommittedChanges: boolean }
  hasPhases: boolean
  currentPhase: { id: string; name: string; sequence: number; status: PhaseStatus } | null
  progress: { acceptedPhases: number; totalPhases: number } | null
  phases: Array<Phase & {
    progress: { completedTasks: number; totalTasks: number }
    latestAcceptance: PhaseAcceptance | null
  }>
  tasks: Array<Task & { phaseName: string | null; dependencyCount: number }>
  recentRecords: Array<ExecutionRecordItem & { taskTitle: string; phaseName: string | null }>
  recentFeedbacks: Feedback[]
  goalAcceptances: GoalAcceptance[]
  prerequisites: { met: boolean; reasons: string[] }
  schemaVersion: number
  generatedAt: string
}

export interface GoalDetailResponse {
  goal: Goal
  headVersion: PlanVersion | null
}

export type ScheduleItem = ExecutionRecordItem

export interface ScheduleResponse {
  date: string
  timeZone: string
  items: ScheduleItem[]
  pendingCount: number
  confirmedCount: number
  pendingRecordIds: string[]
  focusRecordId: string | null
  counts: {
    total: number
    pending: number
    confirmed: number
    blockedZero: number
    notExecuted: number
    achieved: number
  }
}

export interface Backup {
  id: string
  fileName: string
  size: number
  createdAt: string
  schemaVersion: number
  sha256: string
  integrityCheck: 'ok'
  appVersion: string
  reason: string
  source: 'manual' | 'safety' | 'uploaded'
  valid: boolean
}

export interface Settings {
  timeZone: string
  businessTimezone: string
  updatedAt: string
  schemaVersion: number
  appVersion: string
  dataDirectory: string
}

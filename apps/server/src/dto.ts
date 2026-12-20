import type {
  appSettings,
  environments,
  executionRecords,
  feedbacks,
  goalAcceptances,
  goals,
  phaseAcceptances,
  phases,
  planVersions,
  planWorkspaces,
  tasks,
} from './db/schema.js'
import { storedResultToApi } from '@actionos/shared'
import { parseJson } from './lib/json.js'
import { z } from 'zod'
import { workingPlanSchema } from '@actionos/schemas'

type GoalRow = typeof goals.$inferSelect
type PhaseRow = typeof phases.$inferSelect
type TaskRow = typeof tasks.$inferSelect
type PlanVersionRow = typeof planVersions.$inferSelect
type WorkspaceRow = typeof planWorkspaces.$inferSelect
type ExecutionRow = typeof executionRecords.$inferSelect
type PhaseAcceptanceRow = typeof phaseAcceptances.$inferSelect
type GoalAcceptanceRow = typeof goalAcceptances.$inferSelect
type FeedbackRow = typeof feedbacks.$inferSelect
type EnvironmentRow = typeof environments.$inferSelect
type SettingRow = typeof appSettings.$inferSelect

const criteriaSchema = z.array(z.string())
const evidenceSchema = z.array(z.any())
const taskSnapshotSchema = z.object({
  id: z.string(),
  goalId: z.string(),
  phaseId: z.string().nullable(),
  title: z.string(),
  description: z.string(),
  completionCriteria: criteriaSchema,
  execution30: z.string(),
  execution60: z.string(),
  execution100: z.string(),
})

export function goalDto(row: GoalRow) {
  return {
    id: row.id,
    title: row.title,
    description: row.description,
    expectedResult: row.expectedResult,
    completionCriteria: parseJson(row.completionCriteriaJson, criteriaSchema, 'goals.completion_criteria_json'),
    startDate: row.startDate,
    dueDate: row.dueDate,
    priority: row.priority,
    status: row.status,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    deletedAt: row.deletedAt,
  }
}

export function phaseDto(row: PhaseRow) {
  return {
    id: row.id,
    goalId: row.goalId,
    name: row.name,
    description: row.description,
    expectedResult: row.expectedResult,
    acceptanceCriteria: parseJson(row.acceptanceCriteriaJson, criteriaSchema, 'phases.acceptance_criteria_json'),
    requiredEvidence: parseJson(row.requiredEvidenceJson, criteriaSchema, 'phases.required_evidence_json'),
    sequence: row.sequence,
    startDate: row.startDate,
    dueDate: row.dueDate,
    status: row.status,
    statusBeforeHold: row.statusBeforeHold,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    removedFromPlanAt: row.removedFromPlanAt,
    deletedAt: row.deletedAt,
  }
}

export function taskDto(row: TaskRow) {
  return {
    id: row.id,
    goalId: row.goalId,
    phaseId: row.phaseId,
    title: row.title,
    description: row.description,
    completionCriteria: parseJson(row.completionCriteriaJson, criteriaSchema, 'tasks.completion_criteria_json'),
    execution30: row.execution30,
    execution60: row.execution60,
    execution100: row.execution100,
    plannedDate: row.plannedDate,
    plannedTime: row.plannedTime,
    estimatedDuration: row.estimatedDuration,
    priority: row.priority,
    status: row.status,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    removedFromPlanAt: row.removedFromPlanAt,
    deletedAt: row.deletedAt,
  }
}

export function taskSnapshotDto(row: TaskRow) {
  return {
    id: row.id,
    goalId: row.goalId,
    phaseId: row.phaseId,
    title: row.title,
    description: row.description,
    completionCriteria: parseJson(row.completionCriteriaJson, criteriaSchema, 'tasks.completion_criteria_json'),
    execution30: row.execution30,
    execution60: row.execution60,
    execution100: row.execution100,
  }
}

export function planVersionDto(row: PlanVersionRow) {
  return {
    id: row.id,
    goalId: row.goalId,
    versionNumber: row.versionNumber,
    parentVersionId: row.parentVersionId,
    changeReason: row.changeReason,
    createdAt: row.createdAt,
  }
}

export function workspaceDto(row: WorkspaceRow) {
  const plan = parseJson(row.workingPlanJson, workingPlanSchema, 'plan_workspaces.working_plan_json')
  return {
    id: row.id,
    goalId: row.goalId,
    baseVersionId: row.baseVersionId,
    plan,
    revision: row.revision,
    updatedAt: row.updatedAt,
  }
}

export function executionRecordDto(row: ExecutionRow) {
  return {
    id: row.id,
    taskId: row.taskId,
    planVersionId: row.planVersionId,
    plannedDate: row.plannedDate,
    actualDate: row.actualDate,
    recordDate: row.actualDate ?? row.plannedDate,
    result: storedResultToApi(row.result),
    actualContent: row.actualContent,
    blocker: row.blocker,
    note: row.note,
    status: row.status,
    taskSnapshot: parseJson(row.taskSnapshotJson, taskSnapshotSchema, 'execution_records.task_snapshot_json'),
    source: row.plannedDate === null && row.planVersionId === null ? 'MANUAL' : 'PLANNED',
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    deletedAt: row.deletedAt,
  }
}

export function phaseAcceptanceDto(row: PhaseAcceptanceRow) {
  return {
    id: row.id,
    phaseId: row.phaseId,
    planVersionId: row.planVersionId,
    result: row.result,
    evidence: parseJson(row.evidenceJson, evidenceSchema, 'phase_acceptances.evidence_json'),
    reason: row.reason,
    acceptedAt: row.acceptedAt,
    createdAt: row.createdAt,
  }
}

export function goalAcceptanceDto(row: GoalAcceptanceRow) {
  return {
    id: row.id,
    goalId: row.goalId,
    planVersionId: row.planVersionId,
    result: row.result,
    evidence: parseJson(row.evidenceJson, evidenceSchema, 'goal_acceptances.evidence_json'),
    reason: row.reason,
    acceptedAt: row.acceptedAt,
    createdAt: row.createdAt,
  }
}

export function feedbackDto(row: FeedbackRow) {
  return {
    id: row.id,
    goalId: row.goalId,
    taskId: row.taskId,
    executionRecordId: row.executionRecordId,
    observedAt: row.observedAt,
    originalPlan: row.originalPlan,
    actualResult: row.actualResult,
    deviation: row.deviation,
    problem: row.problem,
    causeAnalysis: row.causeAnalysis,
    nextAction: row.nextAction,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    deletedAt: row.deletedAt,
  }
}

export function environmentDto(row: EnvironmentRow) {
  return {
    id: row.id,
    name: row.name,
    category: row.category,
    description: row.description,
    readinessStatus: row.readinessStatus,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    deletedAt: row.deletedAt,
  }
}

export function settingDto(row: SettingRow) {
  return {
    key: row.key,
    value: JSON.parse(row.valueJson) as unknown,
    updatedAt: row.updatedAt,
  }
}

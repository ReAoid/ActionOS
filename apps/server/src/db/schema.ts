import { sql } from 'drizzle-orm'
import {
  type AnySQLiteColumn,
  check,
  index,
  integer,
  primaryKey,
  sqliteTable,
  text,
  uniqueIndex,
} from 'drizzle-orm/sqlite-core'

const timestamps = {
  createdAt: text('created_at').notNull(),
  updatedAt: text('updated_at').notNull(),
}

export const goals = sqliteTable(
  'goals',
  {
    id: text('id').primaryKey(),
    title: text('title').notNull(),
    description: text('description').notNull().default(''),
    expectedResult: text('expected_result').notNull(),
    completionCriteriaJson: text('completion_criteria_json').notNull(),
    startDate: text('start_date'),
    dueDate: text('due_date'),
    priority: text('priority').notNull(),
    status: text('status').notNull(),
    ...timestamps,
    deletedAt: text('deleted_at'),
  },
  (t) => [
    check('goals_status_check', sql`${t.status} IN ('ACTIVE','ON_HOLD','PENDING_ACCEPTANCE','COMPLETED','TERMINATED')`),
    check('goals_priority_check', sql`${t.priority} IN ('HIGH','MEDIUM','LOW')`),
    check('goals_title_check', sql`length(trim(${t.title})) > 0`),
    check('goals_expected_result_check', sql`length(trim(${t.expectedResult})) > 0`),
  ],
)

export const phases = sqliteTable(
  'phases',
  {
    id: text('id').primaryKey(),
    goalId: text('goal_id')
      .notNull()
      .references(() => goals.id, { onDelete: 'restrict', onUpdate: 'restrict' }),
    name: text('name').notNull(),
    description: text('description').notNull().default(''),
    expectedResult: text('expected_result').notNull(),
    acceptanceCriteriaJson: text('acceptance_criteria_json').notNull(),
    requiredEvidenceJson: text('required_evidence_json').notNull(),
    sequence: integer('sequence').notNull(),
    startDate: text('start_date'),
    dueDate: text('due_date'),
    status: text('status').notNull(),
    statusBeforeHold: text('status_before_hold'),
    ...timestamps,
    removedFromPlanAt: text('removed_from_plan_at'),
    deletedAt: text('deleted_at'),
  },
  (t) => [
    uniqueIndex('uq_phases_goal_sequence').on(t.goalId, t.sequence),
    index('idx_phases_goal_sequence').on(t.goalId, t.sequence),
    check(
      'phases_status_check',
      sql`${t.status} IN ('NOT_STARTED','ACTIVE','PENDING_ACCEPTANCE','ACCEPTED','ON_HOLD','CANCELLED')`,
    ),
    check(
      'phases_before_hold_check',
      sql`${t.statusBeforeHold} IS NULL OR ${t.statusBeforeHold} IN ('NOT_STARTED','ACTIVE','PENDING_ACCEPTANCE','ACCEPTED','ON_HOLD')`,
    ),
  ],
)

export const tasks = sqliteTable(
  'tasks',
  {
    id: text('id').primaryKey(),
    goalId: text('goal_id')
      .notNull()
      .references(() => goals.id, { onDelete: 'restrict', onUpdate: 'restrict' }),
    phaseId: text('phase_id').references(() => phases.id, { onDelete: 'restrict', onUpdate: 'restrict' }),
    title: text('title').notNull(),
    description: text('description').notNull().default(''),
    completionCriteriaJson: text('completion_criteria_json').notNull(),
    execution30: text('execution_30').notNull(),
    execution60: text('execution_60').notNull(),
    execution100: text('execution_100').notNull(),
    plannedDate: text('planned_date'),
    plannedTime: text('planned_time'),
    estimatedDuration: integer('estimated_duration'),
    priority: text('priority').notNull(),
    status: text('status').notNull(),
    ...timestamps,
    removedFromPlanAt: text('removed_from_plan_at'),
    deletedAt: text('deleted_at'),
  },
  (t) => [
    index('idx_tasks_goal_status').on(t.goalId, t.status),
    index('idx_tasks_phase').on(t.phaseId),
    index('idx_tasks_removed').on(t.removedFromPlanAt),
    check('tasks_status_check', sql`${t.status} IN ('TODO','IN_PROGRESS','PAUSED','COMPLETED','CANCELLED')`),
    check('tasks_priority_check', sql`${t.priority} IN ('HIGH','MEDIUM','LOW')`),
    check(
      'tasks_estimated_duration_check',
      sql`${t.estimatedDuration} IS NULL OR ${t.estimatedDuration} > 0`,
    ),
  ],
)

export const taskDependencies = sqliteTable(
  'task_dependencies',
  {
    taskId: text('task_id')
      .notNull()
      .references(() => tasks.id, { onDelete: 'restrict', onUpdate: 'restrict' }),
    dependsOnTaskId: text('depends_on_task_id')
      .notNull()
      .references(() => tasks.id, { onDelete: 'restrict', onUpdate: 'restrict' }),
    createdAt: text('created_at').notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.taskId, t.dependsOnTaskId] }),
    check('task_dependencies_no_self_check', sql`${t.taskId} <> ${t.dependsOnTaskId}`),
  ],
)

export const environments = sqliteTable('environments', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  category: text('category').notNull(),
  description: text('description'),
  readinessStatus: text('readiness_status').notNull(),
  ...timestamps,
  deletedAt: text('deleted_at'),
})

export const taskEnvironments = sqliteTable(
  'task_environments',
  {
    taskId: text('task_id')
      .notNull()
      .references(() => tasks.id, { onDelete: 'restrict', onUpdate: 'restrict' }),
    environmentId: text('environment_id')
      .notNull()
      .references(() => environments.id, { onDelete: 'restrict', onUpdate: 'restrict' }),
  },
  (t) => [primaryKey({ columns: [t.taskId, t.environmentId] })],
)

export const planVersions = sqliteTable(
  'plan_versions',
  {
    id: text('id').primaryKey(),
    goalId: text('goal_id')
      .notNull()
      .references(() => goals.id, { onDelete: 'restrict', onUpdate: 'restrict' }),
    versionNumber: integer('version_number').notNull(),
    parentVersionId: text('parent_version_id').references((): AnySQLiteColumn => planVersions.id, {
      onDelete: 'restrict',
      onUpdate: 'restrict',
    }),
    snapshotJson: text('snapshot_json').notNull(),
    changeReason: text('change_reason').notNull(),
    createdAt: text('created_at').notNull(),
  },
  (t) => [
    uniqueIndex('uq_plan_version_number').on(t.goalId, t.versionNumber),
    index('idx_plan_versions_goal_version').on(t.goalId, t.versionNumber),
    check('plan_versions_version_number_check', sql`${t.versionNumber} >= 1`),
  ],
)

export const planWorkspaces = sqliteTable(
  'plan_workspaces',
  {
    id: text('id').primaryKey(),
    goalId: text('goal_id')
      .notNull()
      .references(() => goals.id, { onDelete: 'restrict', onUpdate: 'restrict' }),
    baseVersionId: text('base_version_id')
      .notNull()
      .references(() => planVersions.id, { onDelete: 'restrict', onUpdate: 'restrict' }),
    workingPlanJson: text('working_plan_json').notNull(),
    revision: integer('revision').notNull().default(0),
    updatedAt: text('updated_at').notNull(),
  },
  (t) => [uniqueIndex('uq_plan_workspace_goal').on(t.goalId)],
)

export const executionRecords = sqliteTable(
  'execution_records',
  {
    id: text('id').primaryKey(),
    taskId: text('task_id')
      .notNull()
      .references(() => tasks.id, { onDelete: 'restrict', onUpdate: 'restrict' }),
    planVersionId: text('plan_version_id').references(() => planVersions.id, {
      onDelete: 'restrict',
      onUpdate: 'restrict',
    }),
    plannedDate: text('planned_date'),
    actualDate: text('actual_date'),
    result: text('result'),
    actualContent: text('actual_content'),
    blocker: text('blocker'),
    note: text('note'),
    status: text('status').notNull(),
    taskSnapshotJson: text('task_snapshot_json').notNull(),
    recurrenceInstanceKey: text('recurrence_instance_key'),
    ...timestamps,
    deletedAt: text('deleted_at'),
  },
  (t) => [
    index('idx_execution_task_planned_date').on(t.taskId, t.plannedDate),
    index('idx_execution_actual_date').on(t.actualDate),
    index('idx_execution_status').on(t.status),
    index('idx_execution_deleted_at').on(t.deletedAt),
    check(
      'execution_records_shape_check',
      sql`(
        (
          ${t.status} = 'PENDING'
          AND ${t.result} IS NULL
          AND ${t.plannedDate} IS NOT NULL
          AND ${t.actualDate} IS NULL
          AND ${t.planVersionId} IS NOT NULL
        )
        OR
        (
          ${t.status} = 'CONFIRMED'
          AND ${t.result} IN ('30', '60', '100', '0')
          AND ${t.actualDate} IS NOT NULL
          AND (
            (${t.plannedDate} IS NOT NULL AND ${t.planVersionId} IS NOT NULL)
            OR (${t.plannedDate} IS NULL AND ${t.planVersionId} IS NULL)
          )
        )
        OR
        (
          ${t.status} = 'CONFIRMED'
          AND ${t.result} = 'NOT_EXECUTED'
          AND ${t.plannedDate} IS NOT NULL
          AND ${t.actualDate} IS NULL
          AND ${t.planVersionId} IS NOT NULL
        )
      )`,
    ),
    check(
      'execution_records_result_check',
      sql`${t.result} IS NULL OR ${t.result} IN ('30', '60', '100', '0', 'NOT_EXECUTED')`,
    ),
  ],
)

/**
 * Persisted ordinary-schedule idempotency. This is intentionally separate from
 * recurrence_instance_key, which is reserved for the future RecurrenceRule module.
 */
export const scheduleRequests = sqliteTable(
  'schedule_requests',
  {
    idempotencyKey: text('idempotency_key').primaryKey(),
    taskId: text('task_id')
      .notNull()
      .references(() => tasks.id, { onDelete: 'restrict', onUpdate: 'restrict' }),
    requestHash: text('request_hash').notNull(),
    executionRecordId: text('execution_record_id')
      .notNull()
      .references(() => executionRecords.id, { onDelete: 'restrict', onUpdate: 'restrict' }),
    createdAt: text('created_at').notNull(),
  },
  (t) => [index('idx_schedule_requests_record').on(t.executionRecordId)],
)

export const phaseAcceptances = sqliteTable(
  'phase_acceptances',
  {
    id: text('id').primaryKey(),
    phaseId: text('phase_id')
      .notNull()
      .references(() => phases.id, { onDelete: 'restrict', onUpdate: 'restrict' }),
    planVersionId: text('plan_version_id')
      .notNull()
      .references(() => planVersions.id, { onDelete: 'restrict', onUpdate: 'restrict' }),
    result: text('result').notNull(),
    evidenceJson: text('evidence_json').notNull(),
    reason: text('reason'),
    acceptedAt: text('accepted_at').notNull(),
    createdAt: text('created_at').notNull(),
  },
  (t) => [check('phase_acceptances_result_check', sql`${t.result} IN ('PASS','FAIL')`)],
)

/**
 * Internal bookkeeping for a formal phase reopen. It preserves the exact
 * runtime state of later phases so they can be restored only after the
 * reopened phase passes a new PhaseAcceptance.
 */
export const phaseReopenScopes = sqliteTable(
  'phase_reopen_scopes',
  {
    id: text('id').primaryKey(),
    goalId: text('goal_id')
      .notNull()
      .references(() => goals.id, { onDelete: 'restrict', onUpdate: 'restrict' }),
    targetPhaseId: text('target_phase_id')
      .notNull()
      .references(() => phases.id, { onDelete: 'restrict', onUpdate: 'restrict' }),
    phaseId: text('phase_id')
      .notNull()
      .references(() => phases.id, { onDelete: 'restrict', onUpdate: 'restrict' }),
    priorStatus: text('prior_status').notNull(),
    priorBeforeHold: text('prior_before_hold'),
    createdAt: text('created_at').notNull(),
  },
  (t) => [uniqueIndex('uq_phase_reopen_scope_target_phase').on(t.targetPhaseId, t.phaseId)],
)

export const goalAcceptances = sqliteTable(
  'goal_acceptances',
  {
    id: text('id').primaryKey(),
    goalId: text('goal_id')
      .notNull()
      .references(() => goals.id, { onDelete: 'restrict', onUpdate: 'restrict' }),
    planVersionId: text('plan_version_id')
      .notNull()
      .references(() => planVersions.id, { onDelete: 'restrict', onUpdate: 'restrict' }),
    result: text('result').notNull(),
    evidenceJson: text('evidence_json').notNull(),
    reason: text('reason'),
    acceptedAt: text('accepted_at').notNull(),
    createdAt: text('created_at').notNull(),
  },
  (t) => [check('goal_acceptances_result_check', sql`${t.result} IN ('PASS','FAIL')`)],
)

export const feedbacks = sqliteTable(
  'feedbacks',
  {
    id: text('id').primaryKey(),
    goalId: text('goal_id').references(() => goals.id, { onDelete: 'restrict', onUpdate: 'restrict' }),
    taskId: text('task_id').references(() => tasks.id, { onDelete: 'restrict', onUpdate: 'restrict' }),
    executionRecordId: text('execution_record_id').references(() => executionRecords.id, {
      onDelete: 'restrict',
      onUpdate: 'restrict',
    }),
    observedAt: text('observed_at').notNull(),
    originalPlan: text('original_plan'),
    actualResult: text('actual_result'),
    deviation: text('deviation'),
    problem: text('problem'),
    causeAnalysis: text('cause_analysis'),
    nextAction: text('next_action'),
    ...timestamps,
    deletedAt: text('deleted_at'),
  },
  (t) => [
    index('idx_feedback_goal_created').on(t.goalId, t.createdAt),
    index('idx_feedback_task_created').on(t.taskId, t.createdAt),
    check(
      'feedbacks_association_check',
      sql`${t.goalId} IS NOT NULL OR ${t.taskId} IS NOT NULL`,
    ),
  ],
)

export const appSettings = sqliteTable('app_settings', {
  key: text('key').primaryKey(),
  valueJson: text('value_json').notNull(),
  updatedAt: text('updated_at').notNull(),
})

/**
 * One issued manual AI exchange (prompt + input context). It records which
 * Working Plan revision the prompt was generated from so imports can detect
 * stale AI responses. AI drafts are candidates, never formal plan versions.
 */
export const aiExchanges = sqliteTable(
  'ai_exchanges',
  {
    id: text('id').primaryKey(),
    goalId: text('goal_id')
      .notNull()
      .references(() => goals.id, { onDelete: 'restrict', onUpdate: 'restrict' }),
    sceneCode: text('scene_code').notNull(),
    operation: text('operation'),
    baseVersionId: text('base_version_id')
      .notNull()
      .references(() => planVersions.id, { onDelete: 'restrict', onUpdate: 'restrict' }),
    workspaceRevision: integer('workspace_revision').notNull(),
    /** Legacy column kept for migration compatibility; new code stores scene inputs in userInputJson. */
    userInstructions: text('user_instructions').notNull().default(''),
    userInputJson: text('user_input_json').notNull().default('{}'),
    createdAt: text('created_at').notNull(),
  },
  (t) => [
    index('idx_ai_exchanges_goal_created').on(t.goalId, t.createdAt),
    check(
      'ai_exchanges_operation_check',
      sql`${t.operation} IS NULL OR ${t.operation} IN ('PLAN_GENERATION','TASK_DECOMPOSITION','PLAN_REVISION')`,
    ),
  ],
)

export const aiDrafts = sqliteTable(
  'ai_drafts',
  {
    id: text('id').primaryKey(),
    goalId: text('goal_id')
      .notNull()
      .references(() => goals.id, { onDelete: 'restrict', onUpdate: 'restrict' }),
    operation: text('operation').notNull(),
    requestId: text('request_id').notNull(),
    schemaVersion: text('schema_version').notNull(),
    baseVersionId: text('base_version_id')
      .notNull()
      .references(() => planVersions.id, { onDelete: 'restrict', onUpdate: 'restrict' }),
    workspaceRevision: integer('workspace_revision').notNull(),
    summary: text('summary').notNull(),
    assumptionsJson: text('assumptions_json').notNull(),
    warningsJson: text('warnings_json').notNull(),
    rawResponseJson: text('raw_response_json').notNull(),
    draftPlanJson: text('draft_plan_json').notNull(),
    status: text('status').notNull(),
    retained: integer('retained').notNull().default(0),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at').notNull(),
    appliedAt: text('applied_at'),
  },
  (t) => [
    index('idx_ai_drafts_goal_created').on(t.goalId, t.createdAt),
    check('ai_drafts_operation_check', sql`${t.operation} IN ('PLAN_GENERATION','TASK_DECOMPOSITION','PLAN_REVISION')`),
    check('ai_drafts_status_check', sql`${t.status} IN ('OPEN','APPLIED','DISCARDED')`),
    check('ai_drafts_retained_check', sql`${t.retained} IN (0, 1)`),
  ],
)

export const schema = {
  goals,
  phases,
  tasks,
  taskDependencies,
  environments,
  taskEnvironments,
  planVersions,
  planWorkspaces,
  executionRecords,
  scheduleRequests,
  phaseAcceptances,
  phaseReopenScopes,
  goalAcceptances,
  feedbacks,
  appSettings,
  aiExchanges,
  aiDrafts,
}

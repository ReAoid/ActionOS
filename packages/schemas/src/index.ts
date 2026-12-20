import { z } from 'zod'
import {
  ACCEPTANCE_RESULTS,
  GOAL_ACTIONS,
  GOAL_STATUSES,
  PHASE_ACTIONS,
  PRIORITIES,
  TASK_ACTIONS,
  TASK_STATUSES,
  RECORD_STATUSES,
  EXECUTION_RESULT_VALUES,
} from '@actionos/shared'

const trimmed = (min: number, max: number) => z.string().trim().min(min).max(max)
const nullableText = (max = 5000) => trimmed(1, max).nullable().optional()

export function isValidDateString(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false
  const [year, month, day] = value.split('-').map(Number)
  const date = new Date(Date.UTC(year!, month! - 1, day!))
  return (
    date.getUTCFullYear() === year &&
    date.getUTCMonth() === month! - 1 &&
    date.getUTCDate() === day
  )
}

export const dateStringSchema = z
  .string()
  .refine(isValidDateString, { message: '必须是有效的 YYYY-MM-DD 业务日期' })
export const nullableDateSchema = dateStringSchema.nullable().optional()
export const timeStringSchema = z
  .string()
  .regex(/^([01]\d|2[0-3]):[0-5]\d$/, '必须是有效的 HH:mm 时间')
export const isoDateTimeSchema = z.string().datetime({ offset: true })
export const idSchema = z.string().trim().min(1).max(100)
const criteriaSchema = z.array(trimmed(1, 500)).min(1).max(50)
const evidenceListSchema = z.array(z.any()).max(100)
const optionalCriteriaSchema = z.array(z.string().trim().min(1).max(500)).max(50).default([])

export const goalCreateSchema = z
  .object({
    title: trimmed(1, 200),
    description: z.string().trim().max(5000).default(''),
    expectedResult: trimmed(1, 5000),
    completionCriteria: criteriaSchema,
    startDate: nullableDateSchema,
    dueDate: nullableDateSchema,
    priority: z.enum(PRIORITIES).default('MEDIUM'),
  })
  .strict()
  .refine((v) => !v.startDate || !v.dueDate || v.dueDate >= v.startDate, {
    path: ['dueDate'],
    message: '目标截止日期不能早于开始日期',
  })

export const goalRuntimePatchSchema = z.object({ priority: z.enum(PRIORITIES) }).strict()

export const goalActionSchema = z.object({ action: z.enum(GOAL_ACTIONS) }).strict()

export const phaseRuntimePatchSchema = z
  .object({ startDate: nullableDateSchema, dueDate: nullableDateSchema })
  .strict()
  .refine((v) => v.startDate !== undefined || v.dueDate !== undefined, {
    message: '至少提供一个运行时字段',
  })
  .refine((v) => !v.startDate || !v.dueDate || v.dueDate >= v.startDate, {
    path: ['dueDate'],
    message: '阶段截止日期不能早于开始日期',
  })

export const phaseActionSchema = z.object({ action: z.enum(PHASE_ACTIONS) }).strict()
export const taskActionSchema = z.object({ action: z.enum(TASK_ACTIONS) }).strict()

export const taskRuntimePatchSchema = z
  .object({
    priority: z.enum(PRIORITIES).optional(),
    estimatedDuration: z.number().int().min(1).max(1440).nullable().optional(),
  })
  .strict()
  .refine((v) => v.priority !== undefined || v.estimatedDuration !== undefined, {
    message: '至少提供一个运行时字段',
  })

export const scheduleBodySchema = z
  .object({
    plannedDate: dateStringSchema,
    plannedTime: timeStringSchema.nullable().optional(),
    estimatedDuration: z.number().int().min(1).max(1440).nullable().optional(),
  })
  .strict()

const actualResultSchema = z.union([z.literal(30), z.literal(60), z.literal(100), z.literal(0)])
export const confirmResultSchema = z.union([actualResultSchema, z.literal('NOT_EXECUTED')])
export const manualResultSchema = actualResultSchema

export const confirmRecordSchema = z
  .object({
    result: confirmResultSchema,
    actualDate: nullableDateSchema,
    actualContent: nullableText(10000),
    blocker: nullableText(2000),
    note: nullableText(2000),
  })
  .strict()

export const manualRecordSchema = z
  .object({
    actualDate: dateStringSchema,
    result: manualResultSchema,
    actualContent: nullableText(10000),
    blocker: nullableText(2000),
    note: nullableText(2000),
  })
  .strict()

export const batchConfirmSchema = z
  .object({
    taskId: idSchema,
    items: z
      .array(
        z
          .object({
            recordId: idSchema,
            result: confirmResultSchema,
            actualDate: nullableDateSchema,
            actualContent: nullableText(10000),
            blocker: nullableText(2000),
            note: nullableText(2000),
          })
          .strict(),
      )
      .min(1)
      .max(100),
  })
  .strict()
  .refine((v) => new Set(v.items.map((i) => i.recordId)).size === v.items.length, {
    path: ['items'],
    message: '批量确认中不能重复选择同一条记录',
  })

export const acceptanceSchema = z
  .object({
    result: z.enum(ACCEPTANCE_RESULTS),
    reason: z.string().trim().max(5000).optional().default(''),
    evidence: evidenceListSchema.optional().default([]),
  })
  .strict()

export const feedbackCreateSchema = z
  .object({
    goalId: idSchema.nullable().optional(),
    taskId: idSchema.nullable().optional(),
    executionRecordId: idSchema.nullable().optional(),
    observedAt: isoDateTimeSchema.optional(),
    originalPlan: z.string().trim().max(8000).optional().default(''),
    actualResult: z.string().trim().max(8000).optional().default(''),
    deviation: z.string().trim().max(8000).optional().default(''),
    problem: z.string().trim().max(8000).optional().default(''),
    causeAnalysis: z.string().trim().max(8000).optional().default(''),
    nextAction: z.string().trim().max(8000).optional().default(''),
  })
  .strict()
  .refine((v) => Boolean(v.goalId || v.taskId || v.executionRecordId), {
    message: 'Feedback 至少需要关联 Goal、Task 或 ExecutionRecord 之一',
  })

export const feedbackPatchSchema = z
  .object({
    observedAt: isoDateTimeSchema.optional(),
    originalPlan: z.string().trim().max(8000).optional(),
    actualResult: z.string().trim().max(8000).optional(),
    deviation: z.string().trim().max(8000).optional(),
    problem: z.string().trim().max(8000).optional(),
    causeAnalysis: z.string().trim().max(8000).optional(),
    nextAction: z.string().trim().max(8000).optional(),
  })
  .strict()
  .refine((v) => Object.keys(v).length > 0, { message: '至少提供一个可编辑字段' })

export const goalDefinitionSchema = z
  .object({
    id: idSchema,
    title: trimmed(1, 200),
    description: z.string().trim().max(5000).default(''),
    expectedResult: trimmed(1, 5000),
    completionCriteria: criteriaSchema,
    startDate: nullableDateSchema,
    dueDate: nullableDateSchema,
  })
  .strict()
  .refine((v) => !v.startDate || !v.dueDate || v.dueDate >= v.startDate, {
    path: ['dueDate'],
    message: '目标截止日期不能早于开始日期',
  })

export const phaseDefinitionSchema = z
  .object({
    id: idSchema,
    goalId: idSchema,
    name: trimmed(1, 200),
    description: z.string().trim().max(5000).default(''),
    expectedResult: trimmed(1, 5000),
    acceptanceCriteria: criteriaSchema,
    requiredEvidence: optionalCriteriaSchema,
    sequence: z.number().int().min(1).max(10000),
  })
  .strict()

export const taskDefinitionSchema = z
  .object({
    id: idSchema,
    goalId: idSchema,
    phaseId: idSchema.nullable().optional().default(null),
    title: trimmed(1, 200),
    description: z.string().trim().max(8000).default(''),
    completionCriteria: criteriaSchema,
    execution30: trimmed(1, 3000),
    execution60: trimmed(1, 3000),
    execution100: trimmed(1, 3000),
  })
  .strict()

export const taskDependencySchema = z
  .object({ taskId: idSchema, dependsOnTaskId: idSchema })
  .strict()

export const environmentRelationSchema = z
  .object({
    taskId: idSchema,
    environmentId: idSchema,
  })
  .strict()

export const workingPlanSchema = z
  .object({
    goal: goalDefinitionSchema,
    phases: z.array(phaseDefinitionSchema).max(100).default([]),
    tasks: z.array(taskDefinitionSchema).max(1000).default([]),
    taskDependencies: z.array(taskDependencySchema).max(2000).default([]),
    environmentRelations: z.array(environmentRelationSchema).max(2000).default([]),
  })
  .strict()

export const environmentSnapshotSchema = environmentRelationSchema
  .extend({
    environmentName: trimmed(1, 200),
    environmentDescription: z.string().max(2000).nullable(),
  })
  .strict()

export const formalSnapshotSchema = workingPlanSchema
  .extend({ environmentRelations: z.array(environmentSnapshotSchema).max(2000) })
  .strict()

export const workingPlanUpdateSchema = z
  .object({
    baseVersionId: idSchema,
    expectedRevision: z.number().int().min(0).optional(),
    plan: workingPlanSchema,
  })
  .strict()

export const workingPlanValidateSchema = z
  .object({
    baseVersionId: idSchema.optional(),
    plan: workingPlanSchema.optional(),
  })
  .strict()

export const workingPlanCommitSchema = z
  .object({
    baseVersionId: idSchema,
    changeReason: trimmed(1, 1000),
    reopenPhaseIds: z.array(idSchema).max(100).optional().default([]),
  })
  .strict()

export const workingPlanRestoreSchema = z
  .object({ sourceVersionId: idSchema, baseVersionId: idSchema })
  .strict()

export const timeZoneUpdateSchema = z.object({ timeZone: trimmed(1, 100) }).strict()
export const settingsPatchSchema = z.object({ timeZone: trimmed(1, 100).optional() }).strict()

export const backupValidateBodySchema = z.object({ backupId: idSchema }).strict()
export const backupRestoreBodySchema = z
  .object({
    backupId: idSchema,
    confirm: z.boolean().optional(),
    confirmation: z.string().max(100).optional(),
  })
  .strict()
  .refine((v) => v.confirm === true || v.confirmation === v.backupId, {
    message: '恢复备份需要明确确认（confirm: true 或 confirmation 等于 backupId）',
  })

const booleanString = z.preprocess((v) => {
  if (v === 'true' || v === '1') return true
  if (v === 'false' || v === '0') return false
  return v
}, z.boolean())

export const paginationQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(200).default(20),
})

export const goalsQuerySchema = paginationQuerySchema.extend({
  status: z.enum(GOAL_STATUSES).optional(),
  priority: z.enum(PRIORITIES).optional(),
  keyword: z.string().trim().max(200).optional(),
  includeDeleted: booleanString.optional(),
})

export const phasesQuerySchema = z.object({
  includeRemoved: booleanString.optional(),
  includeDeleted: booleanString.optional(),
  includeCancelled: booleanString.optional(),
})

export const tasksQuerySchema = paginationQuerySchema.extend({
  goalId: idSchema.optional(),
  phaseId: idSchema.optional(),
  status: z.enum(TASK_STATUSES).optional(),
  keyword: z.string().trim().max(200).optional(),
  plannedDate: dateStringSchema.optional(),
  priority: z.enum(PRIORITIES).optional(),
  includeRemoved: booleanString.optional(),
  includeDeleted: booleanString.optional(),
})

export const executionQuerySchema = paginationQuerySchema.extend({
  keyword: z.string().trim().max(200).optional(),
  taskId: idSchema.optional(),
  goalId: idSchema.optional(),
  phaseId: idSchema.optional(),
  status: z.enum(RECORD_STATUSES).optional(),
  result: z.enum(EXECUTION_RESULT_VALUES).optional(),
  recordDate: dateStringSchema.optional(),
  plannedDate: dateStringSchema.optional(),
  actualDate: dateStringSchema.optional(),
  startDate: dateStringSchema.optional(),
  endDate: dateStringSchema.optional(),
  includeDeleted: booleanString.optional(),
  source: z.enum(['PLANNED', 'MANUAL']).optional(),
  sortBy: z.enum(['createdAt', 'updatedAt', 'recordDate', 'plannedDate', 'actualDate']).optional().default('recordDate'),
  sortOrder: z.enum(['asc', 'desc']).optional().default('desc'),
})

export const feedbackQuerySchema = paginationQuerySchema.extend({
  goalId: idSchema.optional(),
  taskId: idSchema.optional(),
  executionRecordId: idSchema.optional(),
  startDate: dateStringSchema.optional(),
  endDate: dateStringSchema.optional(),
  includeDeleted: booleanString.optional(),
})

export const scheduleQuerySchema = z.object({ date: dateStringSchema.optional() }).strict()

export type GoalCreateInput = z.infer<typeof goalCreateSchema>
export type WorkingPlan = z.infer<typeof workingPlanSchema>
export type GoalDefinition = z.infer<typeof goalDefinitionSchema>
export type PhaseDefinition = z.infer<typeof phaseDefinitionSchema>
export type TaskDefinition = z.infer<typeof taskDefinitionSchema>
export type TaskDependencyDefinition = z.infer<typeof taskDependencySchema>
export type EnvironmentRelationDefinition = z.infer<typeof environmentRelationSchema>
export type FormalPlanSnapshot = z.infer<typeof formalSnapshotSchema>
export type ConfirmRecordInput = z.infer<typeof confirmRecordSchema>
export type ManualRecordInput = z.infer<typeof manualRecordSchema>
export type FeedbackCreateInput = z.infer<typeof feedbackCreateSchema>
export type FeedbackPatchInput = z.infer<typeof feedbackPatchSchema>

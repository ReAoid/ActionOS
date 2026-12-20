import { z } from 'zod'
import { criteriaSchema, idSchema, nullableDateSchema, optionalCriteriaSchema, trimmed } from './base'

export const AI_SCHEMA_VERSION = '1.0'
export const AI_PLAN_OPERATIONS = ['PLAN_GENERATION', 'TASK_DECOMPOSITION', 'PLAN_REVISION'] as const
export type AiPlanOperation = (typeof AI_PLAN_OPERATIONS)[number]

/**
 * Business fields that AI must never generate or modify. They are rejected with
 * FORBIDDEN_FIELD instead of being silently ignored (docs/08 §5.3, §6.4).
 */
export const AI_FORBIDDEN_PROPOSAL_KEYS = [
  'id',
  'goalId',
  'status',
  'priority',
  'plannedDate',
  'plannedTime',
  'estimatedDuration',
  'result',
  'actualDate',
  'actualResult',
  'recordDate',
  'planVersionId',
  'versionNumber',
  'deletedAt',
  'removedFromPlanAt',
  'statusBeforeHold',
  'createdAt',
  'updatedAt',
] as const

const aiGoalPatchSchema = z
  .object({
    title: trimmed(1, 200).optional(),
    description: z.string().trim().max(5000).optional(),
    expectedResult: trimmed(1, 5000).optional(),
    completionCriteria: criteriaSchema.optional(),
    startDate: nullableDateSchema,
    dueDate: nullableDateSchema,
  })
  .strict()

export const aiPhaseProposalSchema = z
  .object({
    clientRef: idSchema.optional(),
    phaseId: idSchema.optional(),
    name: trimmed(1, 200),
    description: z.string().trim().max(5000).optional(),
    expectedResult: trimmed(1, 5000),
    acceptanceCriteria: criteriaSchema,
    requiredEvidence: optionalCriteriaSchema,
  })
  .strict()
  .superRefine((value, ctx) => {
    const hasRef = value.clientRef !== undefined
    const hasId = value.phaseId !== undefined
    if (hasRef === hasId) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: hasRef ? ['phaseId'] : ['clientRef'],
        message: '阶段必须且只能提供 clientRef（新阶段）或 phaseId（已有阶段）之一。',
      })
    }
  })

export const aiTaskProposalSchema = z
  .object({
    clientRef: idSchema.optional(),
    taskId: idSchema.optional(),
    phaseRef: idSchema.nullable().optional(),
    phaseId: idSchema.nullable().optional(),
    title: trimmed(1, 200),
    description: z.string().trim().max(8000).optional(),
    completionCriteria: criteriaSchema,
    execution30: trimmed(1, 3000),
    execution60: trimmed(1, 3000),
    execution100: trimmed(1, 3000),
  })
  .strict()
  .superRefine((value, ctx) => {
    const hasRef = value.clientRef !== undefined
    const hasId = value.taskId !== undefined
    if (hasRef === hasId) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: hasRef ? ['taskId'] : ['clientRef'],
        message: '任务必须且只能提供 clientRef（新任务）或 taskId（已有任务）之一。',
      })
    }
    if (value.phaseRef !== undefined && value.phaseId !== undefined) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['phaseId'],
        message: '任务的所属阶段只能通过 phaseRef（新阶段）或 phaseId（已有阶段）之一指定。',
      })
    }
  })

export const aiTaskDependencyProposalSchema = z
  .object({ task: idSchema, dependsOn: idSchema })
  .strict()

export const aiEnvironmentRelationProposalSchema = z
  .object({ task: idSchema, environmentId: idSchema })
  .strict()

export const aiPlanProposalSchema = z
  .object({
    goal: aiGoalPatchSchema.optional(),
    phases: z.array(aiPhaseProposalSchema).max(100).optional(),
    tasks: z.array(aiTaskProposalSchema).max(1000).optional(),
    taskDependencies: z.array(aiTaskDependencyProposalSchema).max(2000).optional(),
    environmentRelations: z.array(aiEnvironmentRelationProposalSchema).max(2000).optional(),
    removePhaseIds: z.array(idSchema).max(100).optional(),
    removeTaskIds: z.array(idSchema).max(1000).optional(),
  })
  .strict()

/**
 * First-pass envelope used to validate protocol metadata and reject forbidden
 * business fields before parsing the operation-specific proposal.
 */
export const aiResponseEnvelopeBaseSchema = z
  .object({
    schemaVersion: trimmed(1, 20),
    requestId: idSchema,
    operation: trimmed(1, 100),
    baseVersionId: idSchema.optional(),
    summary: trimmed(1, 5000),
    proposal: z.unknown(),
    assumptions: z.array(trimmed(1, 2000)).max(50).default([]),
    warnings: z.array(trimmed(1, 2000)).max(50).default([]),
  })
  .strict()

export const aiResponseEnvelopeSchema = z
  .object({
    schemaVersion: trimmed(1, 20),
    requestId: idSchema,
    operation: z.enum(AI_PLAN_OPERATIONS),
    baseVersionId: idSchema.optional(),
    summary: trimmed(1, 5000),
    proposal: aiPlanProposalSchema,
    assumptions: z.array(trimmed(1, 2000)).max(50).default([]),
    warnings: z.array(trimmed(1, 2000)).max(50).default([]),
  })
  .strict()

export const aiExchangeCreateSchema = z
  .object({
    sceneCode: trimmed(1, 40),
    inputs: z.record(z.unknown()).optional().default({}),
  })
  .strict()

export const aiImportSchema = z
  .object({
    rawJson: z.string().min(1).max(500_000),
    expectedOperation: z.enum(AI_PLAN_OPERATIONS).optional(),
  })
  .strict()

export const aiDraftPatchSchema = z.object({ retained: z.boolean() }).strict()

export const aiDraftApplySchema = z
  .object({ expectedRevision: z.number().int().min(0).optional() })
  .strict()

export type AiGoalPatch = z.infer<typeof aiGoalPatchSchema>
export type AiPhaseProposal = z.infer<typeof aiPhaseProposalSchema>
export type AiTaskProposal = z.infer<typeof aiTaskProposalSchema>
export type AiPlanProposal = z.infer<typeof aiPlanProposalSchema>
export type AiResponseEnvelopeBase = z.infer<typeof aiResponseEnvelopeBaseSchema>
export type AiResponseEnvelope = z.infer<typeof aiResponseEnvelopeSchema>
export type AiExchangeCreateInput = z.infer<typeof aiExchangeCreateSchema>
export type AiImportInput = z.infer<typeof aiImportSchema>
export type AiDraftPatchInput = z.infer<typeof aiDraftPatchSchema>
export type AiDraftApplyInput = z.infer<typeof aiDraftApplySchema>

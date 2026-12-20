import { z } from 'zod'
import { idSchema, trimmed } from './base'

/**
 * Read-only WorkPlan full review: an external AI receives the whole Working
 * Plan and returns findings attached to real Goal / Phase / Task nodes. The
 * review never mutates plan definitions or runtime facts (docs/09 §9.6).
 */
export const WORKPLAN_REVIEW_OPERATION = 'WORKPLAN_REVIEW'
export const WORKPLAN_REVIEW_SCHEMA_VERSION = '1.0'

export const workplanReviewNodeTypeSchema = z.enum(['GOAL', 'PHASE', 'TASK'])
export const workplanReviewSeveritySchema = z.enum(['HIGH', 'MEDIUM', 'LOW'])

export const workplanReviewFindingSchema = z
  .object({
    nodeType: workplanReviewNodeTypeSchema,
    nodeId: idSchema,
    severity: workplanReviewSeveritySchema,
    title: trimmed(1, 200),
    description: trimmed(1, 2000),
    evidence: z.array(trimmed(1, 1000)).min(1).max(20),
    suggestion: trimmed(1, 4000),
  })
  .strict()

export const workplanReviewResponseSchema = z
  .object({
    schemaVersion: z.literal(WORKPLAN_REVIEW_SCHEMA_VERSION),
    requestId: idSchema,
    operation: z.literal(WORKPLAN_REVIEW_OPERATION),
    baseVersionId: idSchema,
    summary: trimmed(1, 5000),
    findings: z.array(workplanReviewFindingSchema).max(200),
  })
  .strict()

export const workplanReviewImportSchema = z
  .object({ rawJson: z.string().min(1).max(500_000) })
  .strict()

export type WorkplanReviewNodeType = z.infer<typeof workplanReviewNodeTypeSchema>
export type WorkplanReviewSeverity = z.infer<typeof workplanReviewSeveritySchema>
export type WorkplanReviewFindingInput = z.infer<typeof workplanReviewFindingSchema>
export type WorkplanReviewResponse = z.infer<typeof workplanReviewResponseSchema>

import { z, type ZodError } from 'zod'
import {
  AI_SCHEMA_VERSION,
  aiResponseEnvelopeBaseSchema,
  type AiPlanOperation,
  type AiPlanProposal,
  type AiResponseEnvelopeBase,
  type WorkingPlan,
} from '@actionos/schemas'
import { findForbiddenFields, resolveProposalToPlan, type AiIssue } from '../../domain/ai.js'
import { acceptedPhaseChanged, validatePlanDocument } from '../../domain/plan.js'
import type { Repositories } from '../../repositories/index.js'
import { newId } from '../../lib/time.js'
import {
  getAiOperationDefinition,
  isSupportedAiOperation,
  isSupportedAiSchemaVersion,
} from './ai-schema-registry.js'

export interface RequiredConfirmation {
  path: string
  code: string
  message: string
  phaseId?: string
}

export interface ParsedAiResponse {
  ok: boolean
  errors: AiIssue[]
  warnings: AiIssue[]
  envelope?: AiResponseEnvelopeBase
  operation?: AiPlanOperation
  proposal?: AiPlanProposal
  plan?: WorkingPlan
  resolveWarnings?: string[]
  extractionNote?: string
}

export interface PlanCheckResult {
  errors: AiIssue[]
  warnings: AiIssue[]
  requiredConfirmations: RequiredConfirmation[]
}

function fail(errors: AiIssue[], warnings: AiIssue[] = []): ParsedAiResponse {
  return { ok: false, errors, warnings }
}

export function zodIssuesToAiIssues(error: ZodError, basePath = ''): AiIssue[] {
  return error.issues.map((issue) => {
    const parts: Array<string | number> = [...issue.path]
    let code = 'SCHEMA_VALIDATION_ERROR'
    let message = issue.message
    if (issue.code === z.ZodIssueCode.invalid_type) {
      if (issue.received === 'undefined') code = 'REQUIRED_FIELD'
    } else if (issue.code === z.ZodIssueCode.unrecognized_keys) {
      parts.push(...issue.keys)
      message = `包含未定义字段：${issue.keys.join('、')}`
    }
    let path = basePath
    for (const part of parts) {
      if (typeof part === 'number') path += `[${part}]`
      else path += path ? `.${part}` : part
    }
    return { path: path || '$', code, message }
  })
}

function locateJsonError(raw: string, error: unknown): AiIssue {
  const message = error instanceof Error ? error.message : String(error)
  const match = /position (\d+)/.exec(message)
  let detail = ''
  if (match) {
    const position = Math.min(Number(match[1]), raw.length)
    const before = raw.slice(0, position)
    const line = before.split('\n').length
    const column = position - before.lastIndexOf('\n')
    detail = `第 ${line} 行第 ${column} 列附近`
  }
  return {
    path: '$',
    code: 'JSON_PARSE_ERROR',
    message: `JSON 语法错误${detail ? `（${detail}）` : ''}：${message}`,
  }
}

/**
 * Users often copy AI output that is wrapped in a Markdown code fence or has
 * short surrounding prose. This only unwraps a fence or extracts a substring
 * that is itself valid JSON; arbitrary text is never guessed into business JSON.
 */
export function extractJsonText(rawInput: string): { text: string; note?: string } {
  const raw = rawInput.trim()
  if (!raw || raw.startsWith('{')) return { text: raw }
  const fence = /```(?:json)?\s*([\s\S]*?)```/i.exec(raw)
  if (fence?.[1]) {
    const inner = fence[1].trim()
    if (inner.startsWith('{')) {
      return { text: inner, note: '输入包含 Markdown 代码块，系统已提取其中的 JSON 对象。' }
    }
  }
  const start = raw.indexOf('{')
  const end = raw.lastIndexOf('}')
  if (start >= 0 && end > start) {
    const candidate = raw.slice(start, end + 1)
    try {
      JSON.parse(candidate)
      return {
        text: candidate,
        note: '输入包含 JSON 以外的文本，系统已提取其中的 JSON 对象；请确认内容来源。',
      }
    } catch {
      // Fall through to strict parsing so the syntax error position is reported.
    }
  }
  return { text: raw }
}

/**
 * Validation layers for AI output (docs/08 §6): JSON syntax → envelope Zod →
 * protocol metadata → forbidden fields → operation proposal Zod → domain rules.
 */
export class AiValidationService {
  parseResponse(
    rawJson: string,
    options: { basePlan: WorkingPlan; expectedOperation?: AiPlanOperation },
  ): ParsedAiResponse {
    const { text: raw, note: extractionNote } = extractJsonText(rawJson)
    if (!raw) {
      return fail([{ path: '$', code: 'JSON_PARSE_ERROR', message: '输入为空，请粘贴 AI 返回的 JSON。' }])
    }
    let parsed: unknown
    try {
      parsed = JSON.parse(raw)
    } catch (error) {
      return fail([locateJsonError(raw, error)])
    }
    if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return fail([{ path: '$', code: 'SCHEMA_VALIDATION_ERROR', message: 'AI 输出必须是一个 JSON 对象。' }])
    }
    const rawObject = parsed as Record<string, unknown>
    if (typeof rawObject.schemaVersion === 'string' && !isSupportedAiSchemaVersion(rawObject.schemaVersion)) {
      return fail([
        {
          path: 'schemaVersion',
          code: 'SCHEMA_VERSION_UNSUPPORTED',
          message: `不支持的 schemaVersion “${rawObject.schemaVersion}”，当前仅支持 “${AI_SCHEMA_VERSION}”。`,
        },
      ])
    }

    const baseParsed = aiResponseEnvelopeBaseSchema.safeParse(parsed)
    if (!baseParsed.success) return fail(zodIssuesToAiIssues(baseParsed.error))
    const envelope = baseParsed.data

    if (!isSupportedAiOperation(envelope.operation)) {
      return fail([
        {
          path: 'operation',
          code: 'UNKNOWN_OPERATION',
          message: `不支持的操作类型 “${envelope.operation}”，当前仅支持 PLAN_GENERATION、TASK_DECOMPOSITION、PLAN_REVISION。`,
        },
      ])
    }
    if (options.expectedOperation && envelope.operation !== options.expectedOperation) {
      return fail([
        {
          path: 'operation',
          code: 'OPERATION_MISMATCH',
          message: `期望操作 ${options.expectedOperation}，但 AI 输出为 ${envelope.operation}。`,
        },
      ])
    }

    const forbidden: AiIssue[] = []
    findForbiddenFields(envelope.proposal, 'proposal', forbidden)
    if (forbidden.length > 0) return fail(forbidden)

    const definition = getAiOperationDefinition(envelope.operation)
    const proposalParsed = definition.proposalSchema.safeParse(envelope.proposal)
    if (!proposalParsed.success) {
      return fail(zodIssuesToAiIssues(proposalParsed.error, 'proposal'))
    }
    const proposal = proposalParsed.data as AiPlanProposal

    const resolved = resolveProposalToPlan({
      operation: envelope.operation,
      basePlan: options.basePlan,
      proposal,
      newId,
    })
    if (!resolved.ok) return fail(resolved.errors)

    return {
      ok: true,
      errors: [],
      warnings: [],
      envelope,
      operation: envelope.operation,
      proposal,
      plan: resolved.plan,
      resolveWarnings: resolved.warnings,
      extractionNote,
    }
  }

  validatePlanAgainstCurrent(
    plan: WorkingPlan,
    options: {
      goalId: string
      repos: Repositories
      headPlan: WorkingPlan
      acceptedPhaseIds: Set<string>
    },
  ): PlanCheckResult {
    const { goalId, repos, headPlan, acceptedPhaseIds } = options
    const errors: AiIssue[] = []
    const warnings: AiIssue[] = []
    const requiredConfirmations: RequiredConfirmation[] = []

    const domain = validatePlanDocument(plan, {
      goalId,
      environmentIds: repos.plans.listActiveEnvironmentIds(),
      acceptedPhaseIds,
    })
    for (const issue of domain.errors) {
      errors.push({
        path: `plan.${issue.path}`,
        code: 'BUSINESS_RULE_VIOLATION',
        message: issue.message,
      })
    }
    for (const issue of domain.warnings) {
      warnings.push({
        path: `plan.${issue.path}`,
        code: issue.code ?? 'PLAN_WARNING',
        message: issue.message,
      })
    }

    for (const collision of repos.phases.findGoalIdsByIds(plan.phases.map((phase) => phase.id))) {
      if (collision.goalId !== goalId) {
        errors.push({
          path: 'plan.phases',
          code: 'ENTITY_IDENTITY_CONFLICT',
          message: `阶段 ID ${collision.id} 已属于其他目标。`,
        })
      }
    }
    for (const collision of repos.tasks.findGoalIdsByIds(plan.tasks.map((task) => task.id))) {
      if (collision.goalId !== goalId) {
        errors.push({
          path: 'plan.tasks',
          code: 'ENTITY_IDENTITY_CONFLICT',
          message: `任务 ID ${collision.id} 已属于其他目标。`,
        })
      }
    }

    for (const phase of plan.phases) {
      if (acceptedPhaseIds.has(phase.id) && acceptedPhaseChanged(headPlan, plan, phase.id)) {
        requiredConfirmations.push({
          path: `phases.${phase.id}`,
          code: 'REOPEN_ACCEPTED_PHASE',
          phaseId: phase.id,
          message: `阶段“${phase.name}”已验收通过；应用草稿不会修改正式阶段，但之后正式提交时需明确选择重新打开该阶段。`,
        })
      }
    }

    return { errors, warnings, requiredConfirmations }
  }
}

import { z } from 'zod'
import {
  WORKPLAN_REVIEW_OPERATION,
  WORKPLAN_REVIEW_SCHEMA_VERSION,
  idSchema,
  workplanReviewFindingSchema,
  workplanReviewResponseSchema,
  type WorkplanReviewFindingInput,
  type WorkingPlan,
} from '@actionos/schemas'
import type { AppDatabase } from '../db/database.js'
import type { AiIssue } from '../domain/ai.js'
import { parseWorkingPlanJson } from '../domain/plan.js'
import { appError, notFound } from '../errors.js'
import { newId, nowIso } from '../lib/time.js'
import { createRepositories, type Repositories } from '../repositories/index.js'
import { getHeadVersion } from './workflow.js'
import { AiContextService } from './ai/ai-context-service.js'
import { getPromptScene, getSystemPrompt } from './ai/ai-prompt-library.js'
import { formatNowInTimeZone } from './ai/ai-prompt-service.js'
import { extractJsonText, zodIssuesToAiIssues } from './ai/ai-validation-service.js'
import type { SettingsService } from './settings-service.js'

export const WORKPLAN_REVIEW_SCENE_CODE = 'WORKPLAN-REVIEW'

export interface WorkPlanReviewFinding extends WorkplanReviewFindingInput {
  id: string
}

export interface WorkPlanReviewRecord {
  requestId: string
  goalId: string
  baseVersionId: string
  workspaceRevision: number
  summary: string
  findings: WorkPlanReviewFinding[]
  createdAt: string
}

export interface WorkPlanReviewView {
  review: WorkPlanReviewRecord | null
  stale: boolean
  staleReason: string | null
}

export interface WorkPlanReviewPromptResult {
  requestId: string
  goalId: string
  baseVersionId: string
  workspaceRevision: number
  generatedAt: string
  prompt: string
}

export interface WorkPlanReviewImportResult {
  valid: boolean
  errors: AiIssue[]
  warnings: AiIssue[]
  review: WorkPlanReviewRecord | null
}

const storedFindingSchema = workplanReviewFindingSchema.extend({ id: idSchema })
const storedReviewSchema = z
  .object({
    requestId: idSchema,
    goalId: idSchema,
    baseVersionId: idSchema,
    workspaceRevision: z.number().int().min(0),
    summary: z.string(),
    findings: z.array(storedFindingSchema),
    createdAt: z.string(),
  })
  .strict()

function reviewStorageKey(goalId: string): string {
  return `workplan_review:${goalId}`
}

const REVIEW_PROMPT_TEMPLATE = `本次任务：对当前 Working Plan 做一次只读的全量审阅，找出影响计划可执行性、结构完整性和验收有效性的真实问题，并把每个问题标记到对应节点。

请只基于下面提供的数据进行判断。不得虚构节点、依赖、执行事实或验收结论。

【当前时间与时区】
当前日期时间：{{CURRENT_DATETIME}}
业务时区：{{TIMEZONE}}

【目标与运行状态】
{{GOAL_CONTEXT_JSON}}

【待审阅的完整 Working Plan】
{{WORKING_PLAN_JSON}}

【版本与工作区基准】
{{PLAN_VERSION_CONTEXT_JSON}}

【任务运行时状态与日程】
{{TASK_CONTEXT_JSON}}

【阶段与目标验收数据】
{{ACCEPTANCE_CONTEXT_JSON}}

【相关执行记录与反馈】
{{EXECUTION_RECORDS_JSON}}

一、审阅范围

1. 目标：目标是否清晰、可验收，验收标准是否可验证，目标与阶段、任务的覆盖关系是否成立。
2. 阶段：阶段划分是否合理，阶段预期成果与验收标准是否明确，阶段之间是否存在冲突、重复或缺口。
3. 任务：任务是否可执行，粒度是否合理，完成标准与 30 / 60 / 100 执行标准是否清晰，是否存在遗漏、重复或过大的任务。
4. 依赖：只依据 taskDependencies 判断依赖关系，不根据阶段顺序或任务排列推断依赖。检查循环依赖、缺失前置、明显不合理的串行依赖等问题。
5. 可行性与一致性：结合目标优先级、当前状态、日程与执行记录，检查是否存在明显的时间不足、长期无法启动、验收标准与目标不一致等问题。

二、审查发现要求

1. 只报告有明确依据的问题，不要为了显得全面而制造问题。
2. 每个问题必须指向真实存在的节点：nodeType 为 GOAL / PHASE / TASK，nodeId 必须使用上下文中对应的 goal.id / phase.id / task.id，不得编造 ID。
3. 每个问题必须包含：
   - severity：HIGH（严重影响目标实现或计划可执行）、MEDIUM（很可能降低执行效率或产生后续问题）、LOW（存在改进空间）；
   - title：简短的问题标题；
   - description：问题说明；
   - evidence：审查依据数组，引用上下文中实际存在的数据、字段、ID 或执行记录，不得编造；
   - suggestion：具体的修改建议，仅作为建议，不会自动修改计划。
4. 如果同一个问题涉及多个节点，请拆成多条 finding，分别指向对应节点。
5. 如果未发现真实问题，findings 返回空数组。
6. 本任务只输出审查发现，不得修改任何计划定义、运行时状态、执行记录或验收结果。

三、输出格式

只输出一个 JSON 对象，必须严格符合以下结构，不得增加未允许的字段：

{
  "schemaVersion": "${WORKPLAN_REVIEW_SCHEMA_VERSION}",
  "requestId": "{{REVIEW_REQUEST_ID}}",
  "operation": "${WORKPLAN_REVIEW_OPERATION}",
  "baseVersionId": "{{REVIEW_BASE_VERSION_ID}}",
  "summary": "本次全量审阅的总体结论（非空字符串）",
  "findings": [
    {
      "nodeType": "GOAL",
      "nodeId": "<真实节点 ID>",
      "severity": "HIGH",
      "title": "问题标题",
      "description": "问题说明",
      "evidence": ["引用上下文中真实存在的数据或事实"],
      "suggestion": "具体修改建议"
    }
  ]
}

- schemaVersion 必须为 "${WORKPLAN_REVIEW_SCHEMA_VERSION}"。
- requestId 必须原样回传为 "{{REVIEW_REQUEST_ID}}"。
- operation 必须为 "${WORKPLAN_REVIEW_OPERATION}"。
- baseVersionId 必须原样回传为 "{{REVIEW_BASE_VERSION_ID}}"。
- findings 可以为空数组，最多 200 条。
- evidence 至少 1 条、最多 20 条。
- 不得使用 Markdown 代码围栏，不得在 JSON 前后添加解释文字。`

/**
 * Read-only WorkPlan full review service.
 *
 * It issues a review prompt for an external AI and imports the structured
 * findings back into local review storage. It never writes Working Plan
 * definitions, runtime status, execution facts or acceptance history.
 */
export class WorkPlanReviewService {
  private readonly contextService = new AiContextService()

  constructor(
    private readonly database: AppDatabase,
    private readonly settings: SettingsService,
  ) {}

  private repos(): Repositories {
    return createRepositories(this.database.db)
  }

  private getGoalRow(repos: Repositories, goalId: string) {
    const row = repos.goals.findById(goalId)
    if (!row || row.deletedAt) throw notFound('目标')
    return row
  }

  private getWorkspaceRow(repos: Repositories, goalId: string) {
    const row = repos.plans.findWorkspaceByGoal(goalId)
    if (!row) throw appError('DATABASE_UNAVAILABLE', '目标缺少 Working Plan，数据状态不完整。')
    return row
  }

  private currentPlan(repos: Repositories, goalId: string): WorkingPlan {
    const workspace = this.getWorkspaceRow(repos, goalId)
    return parseWorkingPlanJson(workspace.workingPlanJson)
  }

  getReview(goalId: string): WorkPlanReviewView {
    const repos = this.repos()
    this.getGoalRow(repos, goalId)
    const workspace = this.getWorkspaceRow(repos, goalId)
    const row = repos.settings.findByKey(reviewStorageKey(goalId))
    if (!row) return { review: null, stale: false, staleReason: null }

    let review: WorkPlanReviewRecord | null = null
    try {
      const parsed = storedReviewSchema.safeParse(JSON.parse(row.valueJson))
      if (parsed.success) review = parsed.data
    } catch {
      review = null
    }
    if (!review || review.goalId !== goalId) {
      return { review: null, stale: false, staleReason: null }
    }

    let staleReason: string | null = null
    if (review.baseVersionId !== workspace.baseVersionId) {
      staleReason = 'Working Plan 的基准正式版本已经变化，审查结果可能基于旧计划，请重新生成审查提示词并导入新的审查结果。'
    } else if (review.workspaceRevision !== workspace.revision) {
      staleReason = 'Working Plan 在本次审查后已经发生变化，部分发现可能不再适用，请重新审查。'
    }
    return { review, stale: staleReason !== null, staleReason }
  }

  createPrompt(goalId: string): WorkPlanReviewPromptResult {
    const repos = this.repos()
    this.getGoalRow(repos, goalId)
    const workspace = this.getWorkspaceRow(repos, goalId)
    const head = getHeadVersion(repos, goalId)
    if (!head) throw appError('DATABASE_UNAVAILABLE', '目标缺少正式版本。')
    if (workspace.baseVersionId !== head.id) {
      throw appError('VERSION_CONFLICT', 'Working Plan 基准与当前正式 HEAD 不一致，请先重新读取工作区。')
    }

    const now = new Date()
    const timeZone = this.settings.getTimeZone(repos)
    const requestId = `review-${newId()}`
    const generatedAt = now.toISOString()
    const diagScene = getPromptScene('DIAG-001')
    if (!diagScene) throw appError('INTERNAL_ERROR', '缺少 WorkPlan 审阅上下文模板。')
    const built = this.contextService.build({
      repos,
      goalId,
      scene: diagScene,
      userInput: {},
      now,
      timeZone,
    })
    const values: Record<string, string> = {
      ...built.placeholders,
      CURRENT_DATETIME: formatNowInTimeZone(now, timeZone),
      TIMEZONE: timeZone,
      REVIEW_REQUEST_ID: requestId,
      REVIEW_BASE_VERSION_ID: workspace.baseVersionId,
    }
    const rendered = REVIEW_PROMPT_TEMPLATE.replace(/\{\{([A-Z_]+)\}\}/g, (match, key: string) =>
      Object.prototype.hasOwnProperty.call(values, key) ? values[key]! : match,
    )
    const prompt = [
      `# 通用系统提示词（SYS-001 · Action OS 通用业务规则）\n\n${getSystemPrompt()}`,
      `# 场景提示词（${WORKPLAN_REVIEW_SCENE_CODE} · WorkPlan 全量审阅）\n\n${rendered}`,
    ].join('\n\n---\n\n')

    repos.ai.insertExchange({
      id: requestId,
      goalId,
      sceneCode: WORKPLAN_REVIEW_SCENE_CODE,
      operation: null,
      baseVersionId: workspace.baseVersionId,
      workspaceRevision: workspace.revision,
      userInstructions: '',
      userInputJson: '{}',
      createdAt: generatedAt,
    })

    return {
      requestId,
      goalId,
      baseVersionId: workspace.baseVersionId,
      workspaceRevision: workspace.revision,
      generatedAt,
      prompt,
    }
  }

  importReview(goalId: string, rawJson: string): WorkPlanReviewImportResult {
    const repos = this.repos()
    this.getGoalRow(repos, goalId)
    const workspace = this.getWorkspaceRow(repos, goalId)
    const head = getHeadVersion(repos, goalId)
    if (!head) throw appError('DATABASE_UNAVAILABLE', '目标缺少正式版本。')
    const plan = this.currentPlan(repos, goalId)
    const fail = (errors: AiIssue[], warnings: AiIssue[] = []): WorkPlanReviewImportResult => ({
      valid: false,
      errors,
      warnings,
      review: null,
    })

    const { text, note } = extractJsonText(rawJson)
    if (!text) {
      return fail([{ path: '$', code: 'JSON_PARSE_ERROR', message: '输入为空，请粘贴 AI 返回的审查结果 JSON。' }])
    }
    let parsed: unknown
    try {
      parsed = JSON.parse(text)
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      return fail([{ path: '$', code: 'JSON_PARSE_ERROR', message: `JSON 语法错误：${message}` }])
    }
    if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return fail([{ path: '$', code: 'SCHEMA_VALIDATION_ERROR', message: 'AI 审查结果必须是一个 JSON 对象。' }])
    }
    const parsedResponse = workplanReviewResponseSchema.safeParse(parsed)
    if (!parsedResponse.success) {
      return fail(zodIssuesToAiIssues(parsedResponse.error))
    }
    const response = parsedResponse.data
    const warnings: AiIssue[] = []
    if (note) warnings.push({ path: '$', code: 'JSON_EXTRACTED', message: note })

    const versionErrors: AiIssue[] = []
    const exchange = repos.ai.findExchangeById(response.requestId)
    if (!exchange) {
      versionErrors.push({
        path: 'requestId',
        code: 'REQUEST_ID_NOT_FOUND',
        message: 'requestId 不是本应用生成的 WorkPlan 审查请求，请从全量审阅页重新生成审查提示词。',
      })
    } else {
      if (exchange.goalId !== goalId) {
        versionErrors.push({
          path: 'requestId',
          code: 'ENTITY_IDENTITY_CONFLICT',
          message: 'requestId 不属于当前目标。',
        })
      }
      if (exchange.sceneCode !== WORKPLAN_REVIEW_SCENE_CODE) {
        versionErrors.push({
          path: 'requestId',
          code: 'OPERATION_MISMATCH',
          message: 'requestId 对应的不是 WorkPlan 全量审阅请求，请使用本页面生成的审查提示词。',
        })
      }
      if (workspace.baseVersionId !== head.id || exchange.baseVersionId !== workspace.baseVersionId) {
        versionErrors.push({
          path: 'baseVersionId',
          code: 'VERSION_CONFLICT',
          message: '正式计划基准已变化，请重新生成审查提示词并让 AI 重新输出。',
        })
      }
      if (exchange.workspaceRevision !== workspace.revision) {
        versionErrors.push({
          path: 'baseVersionId',
          code: 'VERSION_CONFLICT',
          message: `Working Plan 在提示词生成后已发生变化（生成时 revision ${exchange.workspaceRevision}，当前 ${workspace.revision}），请重新生成审查提示词。`,
        })
      }
    }
    if (response.baseVersionId !== workspace.baseVersionId) {
      versionErrors.push({
        path: 'baseVersionId',
        code: 'VERSION_CONFLICT',
        message: 'baseVersionId 与当前 Working Plan 的正式基准不一致，请重新生成审查提示词并让 AI 重新输出。',
      })
    }
    if (versionErrors.length > 0) return fail(versionErrors, warnings)

    const phaseIds = new Set(plan.phases.map((phase) => phase.id))
    const taskIds = new Set(plan.tasks.map((task) => task.id))
    const referenceErrors: AiIssue[] = []
    response.findings.forEach((finding, index) => {
      let exists = false
      if (finding.nodeType === 'GOAL') exists = finding.nodeId === plan.goal.id
      else if (finding.nodeType === 'PHASE') exists = phaseIds.has(finding.nodeId)
      else exists = taskIds.has(finding.nodeId)
      if (!exists) {
        referenceErrors.push({
          path: `findings[${index}].nodeId`,
          code: 'ENTITY_NOT_FOUND',
          message: `nodeType 为 ${finding.nodeType} 的节点 ${finding.nodeId} 不在当前 Working Plan 中，不能标记审查发现。`,
        })
      }
    })
    if (referenceErrors.length > 0) return fail(referenceErrors, warnings)

    const createdAt = nowIso()
    const review: WorkPlanReviewRecord = {
      requestId: response.requestId,
      goalId,
      baseVersionId: workspace.baseVersionId,
      workspaceRevision: workspace.revision,
      summary: response.summary,
      findings: response.findings.map((finding, index) => ({
        ...finding,
        id: `${response.requestId}-f${index + 1}`,
      })),
      createdAt,
    }
    repos.settings.upsert({
      key: reviewStorageKey(goalId),
      valueJson: JSON.stringify(review),
      updatedAt: createdAt,
    })
    return { valid: true, errors: [], warnings, review }
  }
}

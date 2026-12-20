import type { z } from 'zod'
import {
  aiDraftApplySchema,
  aiDraftPatchSchema,
  aiExchangeCreateSchema,
  aiImportSchema,
  type WorkingPlan,
} from '@actionos/schemas'
import type { AppDatabase } from '../../db/database.js'
import type { planWorkspaces } from '../../db/schema.js'
import type { AiIssue } from '../../domain/ai.js'
import { diffPlans, diffSummary, parseSnapshotJson, parseWorkingPlanJson } from '../../domain/plan.js'
import { workspaceDto } from '../../dto.js'
import { appError, businessError, invalidState, notFound } from '../../errors.js'
import { newId, nowIso } from '../../lib/time.js'
import { createRepositories, type Repositories } from '../../repositories/index.js'
import { assertWorkspaceToken, etagForWorkspace, type WorkspaceToken } from '../plan-service.js'
import { getHeadVersion } from '../workflow.js'
import { AiContextService } from './ai-context-service.js'
import { AiDiffService } from './ai-diff-service.js'
import { AiDraftService, type AiDraftDetail, type AiDraftListItem } from './ai-draft-service.js'
import { AiExportService, type AiExchangeResponse } from './ai-export-service.js'
import { getPromptScene, listPromptScenes, validateSceneInputs, type AiPromptSceneDefinition } from './ai-prompt-library.js'
import { AiPromptService } from './ai-prompt-service.js'
import { AiValidationService, type RequiredConfirmation } from './ai-validation-service.js'
import type { SettingsService } from '../settings-service.js'

type ExchangeInput = z.infer<typeof aiExchangeCreateSchema>
type ImportInput = z.infer<typeof aiImportSchema>
type DraftPatchInput = z.infer<typeof aiDraftPatchSchema>
type DraftApplyInput = z.infer<typeof aiDraftApplySchema>

export interface AiImportResult {
  valid: boolean
  errors: AiIssue[]
  warnings: AiIssue[]
  requiredConfirmations: RequiredConfirmation[]
  draft: AiDraftDetail | null
}

export interface AiApplyResult {
  draft: AiDraftDetail
  workingPlan: ReturnType<typeof workspaceDto> & { etag: string }
  appliedDiff: { summary: ReturnType<typeof diffSummary>; changes: ReturnType<typeof diffPlans> }
}

function workspaceWithEtag(row: typeof planWorkspaces.$inferSelect) {
  return { ...workspaceDto(row), etag: etagForWorkspace(row) }
}

/**
 * Phase 1 AI assistance: manual exchange with an external LLM. The application
 * generates prompts/context and parses returned JSON into validated drafts, but
 * never calls an external model and never modifies formal business facts.
 */
export class AiService {
  private readonly contextService = new AiContextService()
  private readonly promptService = new AiPromptService()
  private readonly exportService = new AiExportService(this.promptService)
  private readonly validationService = new AiValidationService()
  private readonly diffService = new AiDiffService()
  private readonly draftService = new AiDraftService(this.diffService)

  constructor(
    private readonly database: AppDatabase,
    private readonly settings: SettingsService,
  ) {}

  /** Public prompt-library metadata for the UI (docs/17 scene definitions). */
  listScenes() {
    return listPromptScenes().map((scene) => ({
      code: scene.code,
      name: scene.name,
      outputMode: scene.outputMode,
      operation: scene.operation ?? null,
      usage: scene.usage,
      contextPlaceholders: scene.contextPlaceholders,
      fields: scene.fields,
    }))
  }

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

  private acceptedPhaseIds(repos: Repositories, goalId: string): Set<string> {
    return new Set(
      repos.phases
        .findByGoal(goalId)
        .filter((phase) => phase.status === 'ACCEPTED' && !phase.deletedAt && !phase.removedFromPlanAt)
        .map((phase) => phase.id),
    )
  }

  createExchange(goalId: string, input: ExchangeInput): AiExchangeResponse {
    const parsed = aiExchangeCreateSchema.parse(input)
    const scene: AiPromptSceneDefinition | undefined = getPromptScene(parsed.sceneCode)
    if (!scene) {
      throw appError('VALIDATION_ERROR', `不支持的提示词场景：${parsed.sceneCode}。`, [
        { path: 'sceneCode', message: '请选择提示词库中定义的场景。' },
      ])
    }
    const validatedInputs = validateSceneInputs(scene, parsed.inputs ?? {})
    if (!validatedInputs.ok) {
      throw appError(
        'VALIDATION_ERROR',
        '场景输入未通过校验，请检查标记的字段。',
        validatedInputs.errors.map((issue) => ({ path: issue.path, message: `${issue.message}（${issue.code}）` })),
      )
    }
    const userInput = validatedInputs.value
    return this.database.db.transaction((tx) => {
      const repos = createRepositories(tx)
      this.getGoalRow(repos, goalId)
      const workspace = this.getWorkspaceRow(repos, goalId)
      const head = getHeadVersion(repos, goalId)
      if (!head) throw appError('DATABASE_UNAVAILABLE', '目标缺少正式版本。')
      if (workspace.baseVersionId !== head.id) {
        throw appError('VERSION_CONFLICT', 'Working Plan 基准与当前正式 HEAD 不一致，请先重新读取工作区。')
      }
      const nowDate = new Date()
      const now = nowDate.toISOString()
      const requestId = `ai-${newId()}`
      const context = this.contextService.build({
        repos,
        goalId,
        scene,
        userInput,
        now: nowDate,
        timeZone: this.settings.getTimeZone(),
      })
      const response = this.exportService.buildExchange({
        scene,
        userInput,
        placeholders: context.placeholders,
        dataScope: context.dataScope,
        goalId,
        requestId,
        baseVersionId: workspace.baseVersionId,
        workspaceRevision: workspace.revision,
        generatedAt: now,
      })
      repos.ai.insertExchange({
        id: requestId,
        goalId,
        sceneCode: scene.code,
        operation: scene.operation ?? null,
        baseVersionId: workspace.baseVersionId,
        workspaceRevision: workspace.revision,
        userInputJson: JSON.stringify(userInput),
        createdAt: now,
      })
      return response
    })
  }

  importResponse(goalId: string, input: ImportInput): AiImportResult {
    const parsedInput = aiImportSchema.parse(input)
    const repos = this.repos()
    this.getGoalRow(repos, goalId)
    const workspace = this.getWorkspaceRow(repos, goalId)
    const head = getHeadVersion(repos, goalId)
    if (!head) throw appError('DATABASE_UNAVAILABLE', '目标缺少正式版本。')

    const basePlan = parseWorkingPlanJson(workspace.workingPlanJson)
    const parsed = this.validationService.parseResponse(parsedInput.rawJson, {
      basePlan,
      expectedOperation: parsedInput.expectedOperation,
    })
    if (!parsed.ok || !parsed.envelope || !parsed.operation || !parsed.plan) {
      return {
        valid: false,
        errors: parsed.errors,
        warnings: parsed.warnings,
        requiredConfirmations: [],
        draft: null,
      }
    }

    const envelope = parsed.envelope
    const versionErrors: AiIssue[] = []
    const exchange = repos.ai.findExchangeById(envelope.requestId)
    if (exchange) {
      if (exchange.goalId !== goalId) {
        versionErrors.push({ path: 'requestId', code: 'ENTITY_IDENTITY_CONFLICT', message: 'requestId 不属于当前目标。' })
      }
      if (exchange.operation !== parsed.operation) {
        versionErrors.push({
          path: 'operation',
          code: 'OPERATION_MISMATCH',
          message:
            exchange.operation === null
              ? `requestId 对应的场景 ${exchange.sceneCode} 输出文本建议，不产生可导入的 JSON 草稿。`
              : `requestId 对应的操作是 ${exchange.operation}，与输出的 ${parsed.operation} 不一致。`,
        })
      }
      if (workspace.baseVersionId !== head.id || exchange.baseVersionId !== workspace.baseVersionId) {
        versionErrors.push({
          path: 'baseVersionId',
          code: 'VERSION_CONFLICT',
          message: '正式计划基准已变化，请重新生成提示词并让 AI 重新输出。',
        })
      }
      if (exchange.workspaceRevision !== workspace.revision) {
        versionErrors.push({
          path: 'workspaceRevision',
          code: 'VERSION_CONFLICT',
          message: `Working Plan 在提示词生成后已发生变化（生成时 revision ${exchange.workspaceRevision}，当前 ${workspace.revision}），请重新生成提示词。`,
        })
      }
    } else {
      if (parsed.operation !== 'PLAN_GENERATION' && envelope.baseVersionId === undefined) {
        versionErrors.push({
          path: 'baseVersionId',
          code: 'REQUIRED_FIELD',
          message: `${parsed.operation} 必须回传生成提示词时的 baseVersionId。`,
        })
      }
      if (workspace.baseVersionId !== head.id) {
        versionErrors.push({
          path: 'baseVersionId',
          code: 'VERSION_CONFLICT',
          message: 'Working Plan 基准与当前正式 HEAD 不一致，请重新读取工作区。',
        })
      }
    }
    if (envelope.baseVersionId !== undefined && envelope.baseVersionId !== workspace.baseVersionId) {
      versionErrors.push({
        path: 'baseVersionId',
        code: 'VERSION_CONFLICT',
        message: 'baseVersionId 与当前 Working Plan 的正式基准不一致，请重新生成提示词并让 AI 重新输出。',
      })
    }
    if (versionErrors.length > 0) {
      return { valid: false, errors: versionErrors, warnings: [], requiredConfirmations: [], draft: null }
    }

    const headPlan = parseSnapshotJson(head.snapshotJson)
    const accepted = this.acceptedPhaseIds(repos, goalId)
    const check = this.validationService.validatePlanAgainstCurrent(parsed.plan, {
      goalId,
      repos,
      headPlan,
      acceptedPhaseIds: accepted,
    })
    if (check.errors.length > 0) {
      return {
        valid: false,
        errors: check.errors,
        warnings: check.warnings,
        requiredConfirmations: check.requiredConfirmations,
        draft: null,
      }
    }

    const now = nowIso()
    const draftId = newId()
    const warnings = [
      ...(envelope.warnings ?? []),
      ...(parsed.extractionNote ? [parsed.extractionNote] : []),
      ...(parsed.resolveWarnings ?? []),
      ...check.warnings.map((issue) => issue.message),
    ]
    repos.ai.insertDraft({
      id: draftId,
      goalId,
      operation: parsed.operation,
      requestId: envelope.requestId,
      schemaVersion: envelope.schemaVersion,
      baseVersionId: workspace.baseVersionId,
      workspaceRevision: workspace.revision,
      summary: envelope.summary,
      assumptionsJson: JSON.stringify(envelope.assumptions ?? []),
      warningsJson: JSON.stringify(warnings),
      rawResponseJson: JSON.stringify(envelope),
      draftPlanJson: JSON.stringify(parsed.plan),
      status: 'OPEN',
      retained: 0,
      createdAt: now,
      updatedAt: now,
      appliedAt: null,
    })
    const draft = this.draftService.detail(repos, goalId, draftId, workspace, head, accepted)
    return {
      valid: true,
      errors: [],
      warnings: check.warnings,
      requiredConfirmations: check.requiredConfirmations,
      draft,
    }
  }

  listDrafts(goalId: string): AiDraftListItem[] {
    const repos = this.repos()
    this.getGoalRow(repos, goalId)
    const workspace = this.getWorkspaceRow(repos, goalId)
    const head = getHeadVersion(repos, goalId)
    if (!head) throw appError('DATABASE_UNAVAILABLE', '目标缺少正式版本。')
    return this.draftService.list(repos, goalId, workspace, head, this.acceptedPhaseIds(repos, goalId))
  }

  getDraft(goalId: string, draftId: string): AiDraftDetail {
    const repos = this.repos()
    this.getGoalRow(repos, goalId)
    const workspace = this.getWorkspaceRow(repos, goalId)
    const head = getHeadVersion(repos, goalId)
    if (!head) throw appError('DATABASE_UNAVAILABLE', '目标缺少正式版本。')
    return this.draftService.detail(repos, goalId, draftId, workspace, head, this.acceptedPhaseIds(repos, goalId))
  }

  updateDraft(goalId: string, draftId: string, input: DraftPatchInput): AiDraftDetail {
    const parsed = aiDraftPatchSchema.parse(input)
    return this.database.db.transaction((tx) => {
      const repos = createRepositories(tx)
      this.getGoalRow(repos, goalId)
      const row = repos.ai.findDraftById(draftId)
      if (!row || row.goalId !== goalId) throw notFound('AI 草稿')
      if (row.status !== 'OPEN') {
        throw invalidState('只有待审阅的 AI 草稿可以修改保留状态。')
      }
      repos.ai.updateDraft(draftId, { retained: parsed.retained ? 1 : 0, updatedAt: nowIso() })
      const workspace = this.getWorkspaceRow(repos, goalId)
      const head = getHeadVersion(repos, goalId)
      if (!head) throw appError('DATABASE_UNAVAILABLE', '目标缺少正式版本。')
      return this.draftService.detail(repos, goalId, draftId, workspace, head, this.acceptedPhaseIds(repos, goalId))
    })
  }

  discardDraft(goalId: string, draftId: string): AiDraftDetail {
    return this.database.db.transaction((tx) => {
      const repos = createRepositories(tx)
      this.getGoalRow(repos, goalId)
      const row = repos.ai.findDraftById(draftId)
      if (!row || row.goalId !== goalId) throw notFound('AI 草稿')
      if (row.status === 'APPLIED') throw invalidState('已应用到 Working Plan 的 AI 草稿不能放弃。')
      if (row.status === 'OPEN') {
        repos.ai.updateDraft(draftId, { status: 'DISCARDED', retained: 0, updatedAt: nowIso() })
      }
      const workspace = this.getWorkspaceRow(repos, goalId)
      const head = getHeadVersion(repos, goalId)
      if (!head) throw appError('DATABASE_UNAVAILABLE', '目标缺少正式版本。')
      return this.draftService.detail(repos, goalId, draftId, workspace, head, this.acceptedPhaseIds(repos, goalId))
    })
  }

  applyDraft(
    goalId: string,
    draftId: string,
    input: DraftApplyInput,
    token: WorkspaceToken,
  ): AiApplyResult {
    const parsedInput = aiDraftApplySchema.parse(input)
    return this.database.db.transaction((tx) => {
      const repos = createRepositories(tx)
      this.getGoalRow(repos, goalId)
      const draftRow = repos.ai.findDraftById(draftId)
      if (!draftRow || draftRow.goalId !== goalId) throw notFound('AI 草稿')
      if (draftRow.status !== 'OPEN') {
        throw invalidState(
          draftRow.status === 'APPLIED'
            ? '该 AI 草稿已经应用到 Working Plan。'
            : '该 AI 草稿已放弃，不能再应用到 Working Plan。',
        )
      }
      const workspace = this.getWorkspaceRow(repos, goalId)
      const head = getHeadVersion(repos, goalId)
      if (!head || workspace.baseVersionId !== head.id || draftRow.baseVersionId !== workspace.baseVersionId) {
        throw appError('VERSION_CONFLICT', '正式计划基准已变化，请重新生成提示词并导入 AI 结果。', [
          { path: 'baseVersionId', message: 'baseVersionId 与当前正式 HEAD 不一致。' },
        ])
      }
      if (draftRow.workspaceRevision !== workspace.revision) {
        throw appError('VERSION_CONFLICT', 'Working Plan 在 AI 草稿创建后已发生变化，请重新生成提示词或重新导入 AI 结果。', [
          { path: 'workspaceRevision', message: `草稿基于 revision ${draftRow.workspaceRevision}，当前为 ${workspace.revision}。` },
        ])
      }
      assertWorkspaceToken(workspace, {
        expectedRevision: parsedInput.expectedRevision ?? token.expectedRevision,
        ifMatch: token.ifMatch,
      })
      const draftPlan: WorkingPlan = parseWorkingPlanJson(draftRow.draftPlanJson)
      if (draftPlan.goal.id !== goalId) {
        throw businessError('AI 草稿中的 Goal ID 与目标不一致。', [
          { path: 'plan.goal.id', message: '不允许在目标工作区中修改 Goal ID。' },
        ])
      }
      const headPlan = parseSnapshotJson(head.snapshotJson)
      const accepted = this.acceptedPhaseIds(repos, goalId)
      const check = this.validationService.validatePlanAgainstCurrent(draftPlan, {
        goalId,
        repos,
        headPlan,
        acceptedPhaseIds: accepted,
      })
      if (check.errors.length > 0) {
        throw businessError(
          'AI 草稿已不满足当前业务规则，未应用到 Working Plan。',
          check.errors.map((issue) => ({ path: issue.path, message: issue.message })),
        )
      }
      const currentPlan = parseWorkingPlanJson(workspace.workingPlanJson)
      const changes = diffPlans(currentPlan, draftPlan, accepted)
      if (changes.length === 0) {
        throw businessError('AI 草稿与当前 Working Plan 一致，没有可应用的变更。')
      }
      const now = nowIso()
      repos.plans.updateWorkspace(workspace.id, {
        workingPlanJson: JSON.stringify(draftPlan),
        revision: workspace.revision + 1,
        updatedAt: now,
      })
      repos.ai.updateDraft(draftRow.id, { status: 'APPLIED', appliedAt: now, updatedAt: now })
      const updatedWorkspace = this.getWorkspaceRow(repos, goalId)
      return {
        draft: this.draftService.detail(repos, goalId, draftRow.id, updatedWorkspace, head, accepted),
        workingPlan: workspaceWithEtag(updatedWorkspace),
        appliedDiff: { summary: diffSummary(changes), changes },
      }
    })
  }
}

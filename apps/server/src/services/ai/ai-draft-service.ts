import type { WorkingPlan } from '@actionos/schemas'
import type { aiDrafts, planVersions, planWorkspaces } from '../../db/schema.js'
import { parseWorkingPlanJson, type PlanChange } from '../../domain/plan.js'
import { notFound } from '../../errors.js'
import type { Repositories } from '../../repositories/index.js'
import { AiDiffService, type AiPlanDiff } from './ai-diff-service.js'
import { getAiOperationDefinition } from './ai-schema-registry.js'

export type AiDraftStatus = 'OPEN' | 'APPLIED' | 'DISCARDED'

export interface AiDraftListItem {
  id: string
  goalId: string
  operation: string
  operationLabel: string
  requestId: string
  schemaVersion: string
  baseVersionId: string
  workspaceRevision: number
  summary: string
  assumptions: string[]
  warnings: string[]
  status: AiDraftStatus
  retained: boolean
  createdAt: string
  updatedAt: string
  appliedAt: string | null
  baseMatchesHead: boolean
  revisionMatches: boolean
  applicable: boolean
  conflictReason: string
  diff: {
    summary: AiPlanDiff['summary']
    changes: PlanChange[]
  }
  requiredReopenPhaseIds: string[]
}

export interface AiDraftDetail extends AiDraftListItem {
  draftPlan: WorkingPlan
}

function parseStringArray(raw: string): string[] {
  try {
    const value = JSON.parse(raw) as unknown
    return Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : []
  } catch {
    return []
  }
}

export class AiDraftService {
  constructor(private readonly diffService: AiDiffService) {}

  list(
    repos: Repositories,
    goalId: string,
    workspace: typeof planWorkspaces.$inferSelect,
    head: typeof planVersions.$inferSelect,
    acceptedPhaseIds: Set<string>,
  ): AiDraftListItem[] {
    return repos.ai
      .listDraftsByGoal(goalId)
      .map((row) => this.toDto(row, workspace, head, acceptedPhaseIds))
  }

  detail(
    repos: Repositories,
    goalId: string,
    draftId: string,
    workspace: typeof planWorkspaces.$inferSelect,
    head: typeof planVersions.$inferSelect,
    acceptedPhaseIds: Set<string>,
  ): AiDraftDetail {
    const row = repos.ai.findDraftById(draftId)
    if (!row || row.goalId !== goalId) throw notFound('AI 草稿')
    return {
      ...this.toDto(row, workspace, head, acceptedPhaseIds),
      draftPlan: parseWorkingPlanJson(row.draftPlanJson),
    }
  }

  private toDto(
    row: typeof aiDrafts.$inferSelect,
    workspace: typeof planWorkspaces.$inferSelect,
    head: typeof planVersions.$inferSelect,
    acceptedPhaseIds: Set<string>,
  ): AiDraftListItem {
    const currentPlan = parseWorkingPlanJson(workspace.workingPlanJson)
    const draftPlan = parseWorkingPlanJson(row.draftPlanJson)
    const diff = this.diffService.diff(currentPlan, draftPlan, acceptedPhaseIds)
    const status = row.status as AiDraftStatus
    const baseMatchesHead = workspace.baseVersionId === head.id && row.baseVersionId === workspace.baseVersionId
    const revisionMatches = row.workspaceRevision === workspace.revision
    let conflictReason = ''
    if (status === 'OPEN') {
      if (!baseMatchesHead) conflictReason = '正式计划基准已变化，请重新生成提示词并导入 AI 结果。'
      else if (!revisionMatches) conflictReason = 'Working Plan 在草稿创建后已发生变化，请重新生成提示词或重新导入 AI 结果。'
    }
    let operationLabel = row.operation
    try {
      operationLabel = getAiOperationDefinition(row.operation as never).label
    } catch {
      // Keep stored operation name when it is not a known operation.
    }
    return {
      id: row.id,
      goalId: row.goalId,
      operation: row.operation,
      operationLabel,
      requestId: row.requestId,
      schemaVersion: row.schemaVersion,
      baseVersionId: row.baseVersionId,
      workspaceRevision: row.workspaceRevision,
      summary: row.summary,
      assumptions: parseStringArray(row.assumptionsJson),
      warnings: parseStringArray(row.warningsJson),
      status,
      retained: Boolean(row.retained),
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
      appliedAt: row.appliedAt,
      baseMatchesHead,
      revisionMatches,
      applicable: status === 'OPEN' && baseMatchesHead && revisionMatches,
      conflictReason,
      diff: { summary: diff.summary, changes: diff.changes },
      requiredReopenPhaseIds: diff.requiredReopenPhaseIds,
    }
  }
}

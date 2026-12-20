import type { ZodTypeAny } from 'zod'
import {
  AI_PLAN_OPERATIONS,
  AI_SCHEMA_VERSION,
  aiPlanProposalSchema,
  type AiPlanOperation,
} from '@actionos/schemas'

export interface AiOperationDefinition {
  operation: AiPlanOperation
  label: string
  description: string
  createsDraft: boolean
  proposalSchema: ZodTypeAny
}

const OPERATIONS: Record<AiPlanOperation, AiOperationDefinition> = {
  PLAN_GENERATION: {
    operation: 'PLAN_GENERATION',
    label: '生成计划',
    description: '根据当前目标定义生成阶段与任务，追加到 Working Plan 草稿；不会修改或删除已有正式定义。',
    createsDraft: true,
    proposalSchema: aiPlanProposalSchema,
  },
  TASK_DECOMPOSITION: {
    operation: 'TASK_DECOMPOSITION',
    label: '任务拆解',
    description: '将指定阶段或任务拆解为更小的执行任务；已有实体保留稳定 ID，新任务使用 clientRef。',
    createsDraft: true,
    proposalSchema: aiPlanProposalSchema,
  },
  PLAN_REVISION: {
    operation: 'PLAN_REVISION',
    label: '修改现有计划',
    description: '基于当前 Working Plan 修改、新增或移出阶段与任务；已有实体必须使用稳定 ID。',
    createsDraft: true,
    proposalSchema: aiPlanProposalSchema,
  },
}

export function isSupportedAiOperation(value: string): value is AiPlanOperation {
  return (AI_PLAN_OPERATIONS as readonly string[]).includes(value)
}

export function isSupportedAiSchemaVersion(value: string): boolean {
  return value === AI_SCHEMA_VERSION
}

export function getAiOperationDefinition(operation: AiPlanOperation): AiOperationDefinition {
  return OPERATIONS[operation]
}

export function listAiOperationDefinitions(): AiOperationDefinition[] {
  return AI_PLAN_OPERATIONS.map((operation) => OPERATIONS[operation])
}

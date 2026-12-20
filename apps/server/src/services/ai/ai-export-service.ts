import { AI_SCHEMA_VERSION, type AiPlanOperation } from '@actionos/schemas'
import type { AiPromptOutputMode, AiPromptSceneDefinition } from './ai-prompt-library.js'
import { AiPromptService } from './ai-prompt-service.js'

export interface AiExchangeResponse {
  schemaVersion: string
  requestId: string
  sceneCode: string
  sceneName: string
  outputMode: AiPromptOutputMode
  operation: AiPlanOperation | null
  goalId: string
  baseVersionId: string
  workspaceRevision: number
  generatedAt: string
  dataScope: string[]
  userInput: Record<string, unknown>
  inputJson: string
  prompt: string
}

export interface BuildExchangeInput {
  scene: AiPromptSceneDefinition
  userInput: Record<string, unknown>
  placeholders: Record<string, string>
  dataScope: string[]
  goalId: string
  requestId: string
  baseVersionId: string
  workspaceRevision: number
  generatedAt: string
}

export class AiExportService {
  constructor(private readonly promptService: AiPromptService) {}

  buildExchange(input: BuildExchangeInput): AiExchangeResponse {
    const { scene } = input
    const prompt = this.promptService.render({
      scene,
      placeholders: input.placeholders,
      requestId: input.requestId,
      baseVersionId: input.baseVersionId,
    })
    const inputEnvelope = {
      schemaVersion: AI_SCHEMA_VERSION,
      requestId: input.requestId,
      sceneCode: scene.code,
      sceneName: scene.name,
      outputMode: scene.outputMode,
      operation: scene.operation ?? null,
      baseVersionId: input.baseVersionId,
      goalId: input.goalId,
      userInput: input.userInput,
    }
    return {
      schemaVersion: AI_SCHEMA_VERSION,
      requestId: input.requestId,
      sceneCode: scene.code,
      sceneName: scene.name,
      outputMode: scene.outputMode,
      operation: scene.operation ?? null,
      goalId: input.goalId,
      baseVersionId: input.baseVersionId,
      workspaceRevision: input.workspaceRevision,
      generatedAt: input.generatedAt,
      dataScope: input.dataScope,
      userInput: input.userInput,
      inputJson: JSON.stringify(inputEnvelope, null, 2),
      prompt,
    }
  }
}

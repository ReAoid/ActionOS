import { AI_FORBIDDEN_PROPOSAL_KEYS, AI_SCHEMA_VERSION, type AiPlanOperation } from '@actionos/schemas'
import {
  getPromptScene,
  getSceneTemplate,
  getSystemPrompt,
  type AiPromptSceneDefinition,
} from './ai-prompt-library.js'

export const FAIL_REASON_OPTIONS_TEXT =
  'Action OS 当前未预设固定的验收失败原因选项；阶段验收失败原因由用户在正式验收时填写自由文本（reason）。如果现有信息无法归类，请说明需要用户补充自由文本，不要自行创建系统选项。'

export function formatNowInTimeZone(now: Date, timeZone: string): string {
  try {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hourCycle: 'h23',
    }).formatToParts(now)
    const pick = (type: string) => parts.find((part) => part.type === type)?.value ?? ''
    return `${pick('year')}-${pick('month')}-${pick('day')} ${pick('hour')}:${pick('minute')}:${pick('second')}`
  } catch {
    return now.toISOString().replace('T', ' ').slice(0, 19)
  }
}

const ENVELOPE_RULES = (operation: AiPlanOperation, requestId: string, baseVersionId: string) =>
  `必须只输出一个 JSON 对象，顶层字段严格为：schemaVersion、requestId、operation、baseVersionId、summary、proposal、assumptions、warnings。不得包含其他顶层字段，不得使用 Markdown 代码围栏、注释或 JSON 之外的任何文字。
- schemaVersion 必须为 "${AI_SCHEMA_VERSION}"。
- requestId 必须原样回传为 "${requestId}"。
- operation 必须为 "${operation}"。
- baseVersionId 必须原样回传为 "${baseVersionId}"。
- summary 为非空字符串；assumptions、warnings 为字符串数组（可为空数组）。
- proposal 只允许出现 goal、phases、tasks、taskDependencies、environmentRelations、removePhaseIds、removeTaskIds 字段。
- proposal 任意层级禁止出现以下字段：${AI_FORBIDDEN_PROPOSAL_KEYS.join('、')}。
- 新阶段 / 新任务使用 clientRef 临时引用；已有阶段 / 任务必须使用上下文中提供的 phaseId / taskId，不得自行编造正式 ID。
- 每个阶段条目必须包含 name、expectedResult、acceptanceCriteria；每个任务条目必须包含 title、completionCriteria、execution30、execution60、execution100。
- 任务依赖与环境关联中的 task / dependsOn 使用已有任务的 taskId 或本次新增任务的 clientRef；environmentId 只能来自上下文中提供的环境列表。`

const PROPOSAL_FIELD_RULES = `proposal 字段结构：
- goal（可选）：可提供 title、description、expectedResult、completionCriteria、startDate、dueDate；未提供字段保持原值。
- phases（可选）：阶段条目，新增使用 { "clientRef": "...", "name", "description"?, "expectedResult", "acceptanceCriteria": ["..."], "requiredEvidence": ["..."] }；修改已有使用 { "phaseId": "<已有阶段 ID>", ...同样字段... }。
- tasks（可选）：任务条目，新增使用 { "clientRef": "...", "phaseRef": "<本次新增阶段 clientRef 或 null>" 或 "phaseId": "<已有阶段 ID 或 null>", "title", "description"?, "completionCriteria": ["..."], "execution30", "execution60", "execution100" }；修改已有使用 { "taskId": "<已有任务 ID>", "phaseId" 或 "phaseRef" 可选, ...同样完整字段... }。
- taskDependencies（可选）：完整目标列表 [{ "task": "<taskId 或 clientRef>", "dependsOn": "<taskId 或 clientRef>" }]；提供时会整体替换现有依赖，不提供则保持现有列表。
- environmentRelations（可选）：完整目标列表 [{ "task": "<taskId 或 clientRef>", "environmentId": "<环境 ID>" }]；提供时会整体替换现有环境关联。
- removePhaseIds / removeTaskIds（仅修改类操作可选）：要从当前计划移出的阶段 / 任务 ID 列表。`

const GENERATION_EXAMPLE = `{
  "schemaVersion": "1.0",
  "requestId": "<原样回传输入中的 requestId>",
  "operation": "PLAN_GENERATION",
  "baseVersionId": "<原样回传输入中的 baseVersionId>",
  "summary": "生成结果的简要说明",
  "proposal": {
    "goal": {
      "title": "可选：细化后的目标名称",
      "description": "可选：细化后的目标描述",
      "expectedResult": "可选：细化后的预期结果",
      "completionCriteria": ["可选：细化后的整体完成标准"],
      "startDate": "YYYY-MM-DD 或 null",
      "dueDate": "YYYY-MM-DD 或 null"
    },
    "phases": [
      {
        "clientRef": "phase-1",
        "name": "阶段名称",
        "description": "阶段描述",
        "expectedResult": "阶段预期成果",
        "acceptanceCriteria": ["阶段验收标准"],
        "requiredEvidence": ["必需验收证据"]
      }
    ],
    "tasks": [
      {
        "clientRef": "task-1",
        "phaseRef": "phase-1",
        "title": "任务名称",
        "description": "任务描述",
        "completionCriteria": ["任务整体完成标准"],
        "execution30": "达到 30% 的最小有效执行标准",
        "execution60": "达到 60% 的正常执行标准",
        "execution100": "达到 100% 的拓展执行标准"
      }
    ],
    "taskDependencies": [
      { "task": "task-2", "dependsOn": "task-1" }
    ]
  },
  "assumptions": ["你使用的假设"],
  "warnings": ["风险或不确定性"]
}`

const DECOMPOSITION_EXAMPLE = `{
  "schemaVersion": "1.0",
  "requestId": "<原样回传输入中的 requestId>",
  "operation": "TASK_DECOMPOSITION",
  "baseVersionId": "<原样回传输入中的 baseVersionId>",
  "summary": "任务拆解结果的简要说明",
  "proposal": {
    "tasks": [
      {
        "clientRef": "task-new-1",
        "phaseId": "<目标阶段 ID，或 null 表示无阶段>",
        "title": "拆解后的第一个任务",
        "description": "任务描述",
        "completionCriteria": ["任务整体完成标准"],
        "execution30": "30% 执行标准",
        "execution60": "60% 执行标准",
        "execution100": "100% 执行标准"
      },
      {
        "clientRef": "task-new-2",
        "phaseId": "<目标阶段 ID，或 null 表示无阶段>",
        "title": "拆解后的第二个任务",
        "description": "任务描述",
        "completionCriteria": ["任务整体完成标准"],
        "execution30": "30% 执行标准",
        "execution60": "60% 执行标准",
        "execution100": "100% 执行标准"
      }
    ],
    "taskDependencies": [
      { "task": "task-new-2", "dependsOn": "task-new-1" }
    ],
    "removeTaskIds": []
  },
  "assumptions": ["你使用的假设"],
  "warnings": ["风险或不确定性"]
}`

const REVISION_EXAMPLE = `{
  "schemaVersion": "1.0",
  "requestId": "<原样回传输入中的 requestId>",
  "operation": "PLAN_REVISION",
  "baseVersionId": "<原样回传输入中的 baseVersionId>",
  "summary": "修改结果的简要说明",
  "proposal": {
    "goal": {
      "title": "可选：调整后的目标名称",
      "completionCriteria": ["可选：调整后的整体完成标准"]
    },
    "phases": [
      {
        "phaseId": "<已有阶段 ID>",
        "name": "调整后的阶段名称",
        "description": "阶段描述",
        "expectedResult": "阶段预期成果",
        "acceptanceCriteria": ["阶段验收标准"],
        "requiredEvidence": []
      }
    ],
    "tasks": [
      {
        "taskId": "<已有任务 ID>",
        "phaseId": "<已有阶段 ID 或 null（省略表示保持原归属）>",
        "title": "调整后的任务名称",
        "description": "任务描述",
        "completionCriteria": ["任务整体完成标准"],
        "execution30": "30% 执行标准",
        "execution60": "60% 执行标准",
        "execution100": "100% 执行标准"
      },
      {
        "clientRef": "task-new-1",
        "phaseId": "<已有阶段 ID 或 null>",
        "title": "新增任务名称",
        "description": "任务描述",
        "completionCriteria": ["任务整体完成标准"],
        "execution30": "30% 执行标准",
        "execution60": "60% 执行标准",
        "execution100": "100% 执行标准"
      }
    ],
    "taskDependencies": [
      { "task": "<已有任务 ID 或 clientRef>", "dependsOn": "<已有任务 ID 或 clientRef>" }
    ],
    "removeTaskIds": []
  },
  "assumptions": ["你使用的假设"],
  "warnings": ["风险或不确定性"]
}`

export function buildOutputJsonSchema(operation: AiPlanOperation, requestId: string, baseVersionId: string): string {
  const common = `${ENVELOPE_RULES(operation, requestId, baseVersionId)}\n\n${PROPOSAL_FIELD_RULES}`
  if (operation === 'PLAN_GENERATION') {
    return `${common}

PLAN_GENERATION 专属规则：
- 只能新增阶段与任务（使用 clientRef），不能引用已有 phaseId / taskId，不能移除已有实体。
- 新阶段追加在现有阶段之后；新任务通过 phaseRef 指向本次新增阶段的 clientRef，或使用 phaseRef: null 表示无阶段。
- 可以补充或细化 goal 的正式定义字段；未提供的字段保持原值。
- taskDependencies / environmentRelations 可省略；提供时只引用本次新增任务的 clientRef（或当前计划中已有任务 ID）。

输出示例（仅示意结构，请根据实际目标与上下文生成内容）：
${GENERATION_EXAMPLE}`
  }
  if (operation === 'TASK_DECOMPOSITION') {
    return `${common}

TASK_DECOMPOSITION 专属规则：
- 主要输出新增任务（使用 clientRef），通过 phaseId 关联目标阶段（或使用 null 表示无阶段）。
- 如用户要求优先保留已有任务，不得无故重建或修改已有任务；仅在用户明确要求时修改已有任务（使用 taskId 并提供完整正式定义字段）。
- 仅在用户明确要求替换或移除原任务时使用 removeTaskIds；移出当前计划不等于删除历史数据。
- 不要修改阶段定义（phases 可省略）；如确需调整阶段，必须提供完整阶段字段并使用 phaseId。

输出示例（仅示意结构，请根据实际上下文生成内容）：
${DECOMPOSITION_EXAMPLE}`
  }
  return `${common}

PLAN_REVISION 专属规则：
- 修改已有阶段 / 任务时必须提供对应 phaseId / taskId 及完整正式定义字段；新增阶段 / 任务使用 clientRef。
- 已有任务可通过 phaseId（已有阶段）、phaseRef（本次新增阶段）或 null（无阶段）调整归属；省略该字段表示保持原归属。
- 可通过 removePhaseIds / removeTaskIds 从当前计划移出阶段或任务；被移出的阶段不能仍有任务归属于它，除非这些任务同时被移出或调整归属。
- 如果提供 taskDependencies 或 environmentRelations，请给出你希望保留的完整列表。
- 未要求调整的内容原则上保持不变，不得大幅重构整个计划。

输出示例（仅示意结构，请根据实际上下文生成内容）：
${REVISION_EXAMPLE}`
}

export interface RenderPromptInput {
  scene: AiPromptSceneDefinition
  placeholders: Record<string, string>
  requestId: string
  baseVersionId: string
}

/**
 * Assembles the final prompt per docs/17 §1.2: universal system rules
 * (SYS-001) + scene prompt template + dynamically filled context placeholders.
 */
export class AiPromptService {
  render(input: RenderPromptInput): string {
    const { scene, requestId, baseVersionId } = input
    const template = getSceneTemplate(scene.code)
    const values: Record<string, string> = { ...input.placeholders }
    if (scene.outputMode === 'JSON' && scene.operation) {
      values.OUTPUT_JSON_SCHEMA = buildOutputJsonSchema(scene.operation, requestId, baseVersionId)
    }
    values.FAIL_REASON_OPTIONS = FAIL_REASON_OPTIONS_TEXT
    const rendered = template.replace(/\{\{([A-Z_]+)\}\}/g, (match, key: string) => {
      return Object.prototype.hasOwnProperty.call(values, key) ? values[key]! : match
    })
    const sections = [
      `# 通用系统提示词（SYS-001 · Action OS 通用业务规则）\n\n${getSystemPrompt()}`,
      `# 场景提示词（${scene.code} · ${scene.name}）\n\n${rendered}`,
    ]
    if (scene.outputMode === 'JSON' && scene.operation) {
      sections.push(
        `# 导入上下文（IMPORT_CONTEXT_JSON）\n\n${JSON.stringify(
          {
            schemaVersion: AI_SCHEMA_VERSION,
            requestId,
            operation: scene.operation,
            baseVersionId,
            sceneCode: scene.code,
          },
          null,
          2,
        )}\n\n请再次确认：只输出一个符合上述 JSON 结构要求的 JSON 对象，不要使用 Markdown 代码围栏，不要在 JSON 前后添加解释文字。`,
      )
    }
    return sections.join('\n\n---\n\n')
  }

  build(sceneCode: string, input: Omit<RenderPromptInput, 'scene'>): string {
    const scene = getPromptScene(sceneCode)
    if (!scene) throw new Error(`未知提示词场景：${sceneCode}`)
    return this.render({ ...input, scene })
  }
}

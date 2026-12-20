import { isValidDateString, type AiPlanOperation } from '@actionos/schemas'
import type { AiIssue } from '../../domain/ai.js'
import { AI_SCENE_TEMPLATES, AI_SYSTEM_PROMPT, type AiSceneTemplateCode } from './ai-prompt-templates.js'

export const AI_PROMPT_SCENE_CODES = [
  'PLAN-001',
  'PLAN-002',
  'PLAN-003',
  'PLAN-004',
  'EXEC-001',
  'EXEC-002',
  'ACCEPT-001',
  'ACCEPT-002',
  'DIAG-001',
] as const
export type AiPromptSceneCode = (typeof AI_PROMPT_SCENE_CODES)[number]
export type AiPromptOutputMode = 'JSON' | 'TEXT'
export type AiPromptFieldType =
  | 'text'
  | 'textarea'
  | 'lines'
  | 'date'
  | 'date-range'
  | 'number'
  | 'select'
  | 'multiselect'
  | 'boolean'
  | 'plan-entity'

export interface AiPromptFieldOption {
  value: string
  label: string
}

export interface AiPromptFieldDefinition {
  key: string
  label: string
  type: AiPromptFieldType
  required: boolean
  description?: string
  placeholder?: string
  options?: AiPromptFieldOption[]
  defaultValue?: string | number | boolean | string[]
  min?: number
  max?: number
  maxLength?: number
  entityType?: 'PHASE' | 'TASK'
  autoFill?: 'goalId' | 'today'
}

export interface AiPromptSceneDefinition {
  code: AiPromptSceneCode
  name: string
  outputMode: AiPromptOutputMode
  operation?: AiPlanOperation
  usage: string
  contextPlaceholders: string[]
  fields: AiPromptFieldDefinition[]
}

const PRIORITY_OPTIONS: AiPromptFieldOption[] = [
  { value: 'HIGH', label: '高' },
  { value: 'MEDIUM', label: '中' },
  { value: 'LOW', label: '低' },
]

const CONCLUSION_OPTIONS: AiPromptFieldOption[] = [
  { value: 'PASS_LIKELY', label: '倾向通过' },
  { value: 'FAIL_LIKELY', label: '倾向不通过' },
  { value: 'UNCERTAIN', label: '不确定' },
]

const SCENE_DEFINITIONS: Record<AiPromptSceneCode, AiPromptSceneDefinition> = {
  'PLAN-001': {
    code: 'PLAN-001',
    name: '新目标规划',
    outputMode: 'JSON',
    operation: 'PLAN_GENERATION',
    usage: '用户创建目标后，希望 AI 帮助设计实现路径，生成目标、阶段和任务计划草稿。',
    contextPlaceholders: ['GOAL_CONTEXT_JSON', 'WORKING_PLAN_JSON'],
    fields: [
      { key: 'goal_description', label: '目标描述', type: 'textarea', required: true, description: '你希望实现什么目标', placeholder: '例如：在 6 个月内通过 XX 考试', maxLength: 5000 },
      { key: 'goal_reason', label: '目标原因', type: 'textarea', required: false, description: '为什么要实现这个目标', maxLength: 3000 },
      { key: 'expected_outcome', label: '期望成果', type: 'textarea', required: true, description: '希望最终得到什么成果', maxLength: 5000 },
      { key: 'deadline', label: '截止日期', type: 'date', required: false, description: '目标截止日期（YYYY-MM-DD）' },
      { key: 'priority', label: '目标优先级', type: 'select', required: true, options: PRIORITY_OPTIONS, defaultValue: 'MEDIUM', description: '由你自己选择，AI 不得擅自修改' },
      { key: 'available_time', label: '可投入时间', type: 'textarea', required: false, description: '你预计可以投入的时间', placeholder: '例如：工作日晚上 1 小时，周末每天 3 小时', maxLength: 2000 },
      { key: 'current_baseline', label: '当前基础', type: 'textarea', required: false, description: '当前基础或已有成果', maxLength: 3000 },
      { key: 'constraints', label: '约束条件', type: 'lines', required: false, description: '资源、时间、条件等约束（每行一条）', maxLength: 500 },
      { key: 'special_requirements', label: '额外要求', type: 'textarea', required: false, description: '用户额外要求', maxLength: 3000 },
    ],
  },
  'PLAN-002': {
    code: 'PLAN-002',
    name: '任务拆解',
    outputMode: 'JSON',
    operation: 'TASK_DECOMPOSITION',
    usage: '用户认为某个阶段或任务过于庞大，希望 AI 将其拆解为更小的执行单元。',
    contextPlaceholders: ['GOAL_CONTEXT_JSON', 'WORKING_PLAN_JSON', 'PHASE_CONTEXT_JSON', 'TASK_CONTEXT_JSON'],
    fields: [
      {
        key: 'target_entity_type',
        label: '拆解对象类型',
        type: 'select',
        required: true,
        options: [
          { value: 'PHASE', label: '阶段（Phase）' },
          { value: 'TASK', label: '任务（Task）' },
        ],
        defaultValue: 'TASK',
      },
      { key: 'target_entity_id', label: '拆解对象', type: 'plan-entity', required: true, description: '选择当前计划中的阶段或任务' },
      { key: 'decomposition_goal', label: '拆解目标', type: 'textarea', required: false, description: '希望本次拆解解决什么问题', maxLength: 3000 },
      {
        key: 'preferred_granularity',
        label: '拆解粒度',
        type: 'select',
        required: false,
        options: [
          { value: 'COARSE', label: '较粗' },
          { value: 'MEDIUM', label: '适中' },
          { value: 'FINE', label: '较细' },
        ],
      },
      { key: 'time_per_execution', label: '单次可投入时间（分钟）', type: 'number', required: false, min: 1, max: 1440 },
      { key: 'preserve_existing_tasks', label: '优先保留已有任务', type: 'boolean', required: true, defaultValue: true, description: '是否优先保留已有任务，不为方便拆解而无故重建' },
      { key: 'additional_constraints', label: '其他拆解要求', type: 'textarea', required: false, maxLength: 3000 },
    ],
  },
  'PLAN-003': {
    code: 'PLAN-003',
    name: 'Working Plan 调整',
    outputMode: 'JSON',
    operation: 'PLAN_REVISION',
    usage: '用户根据实际情况，希望调整当前计划，但不想破坏已经确定的其他内容。',
    contextPlaceholders: [
      'GOAL_CONTEXT_JSON',
      'WORKING_PLAN_JSON',
      'PLAN_VERSION_CONTEXT_JSON',
      'TASK_CONTEXT_JSON',
      'EXECUTION_RECORDS_JSON',
      'ACCEPTANCE_CONTEXT_JSON',
    ],
    fields: [
      {
        key: 'change_reason',
        label: '调整原因',
        type: 'select',
        required: true,
        options: [
          { value: 'PLAN_UNREASONABLE', label: '原计划不合理' },
          { value: 'GOAL_OR_CONDITION_CHANGED', label: '目标或外部条件发生变化' },
          { value: 'TASK_DECOMPOSITION_UNREASONABLE', label: '任务拆解不合理' },
          { value: 'TIME_OR_RESOURCE_CHANGED', label: '时间或资源发生变化' },
          { value: 'NEW_DEPENDENCY', label: '发现新的依赖关系' },
          { value: 'PHASE_ACCEPTANCE_FAILED', label: '阶段验收未通过' },
          { value: 'OTHER', label: '其他原因' },
        ],
      },
      { key: 'change_description', label: '调整说明', type: 'textarea', required: true, description: '你希望如何调整', placeholder: '例如：第二阶段任务太笼统，请拆成 3 个可在一晚内完成的任务', maxLength: 5000 },
      { key: 'affected_scope', label: '受影响范围', type: 'lines', required: false, description: '指定目标、阶段或任务（每行一条）', maxLength: 300 },
      { key: 'preserve_items', label: '要求保留的内容', type: 'lines', required: false, description: '明确要求保留的内容（每行一条）', maxLength: 300 },
      { key: 'forbidden_changes', label: '禁止修改的内容', type: 'lines', required: false, description: '明确禁止修改的内容（每行一条）', maxLength: 300 },
      { key: 'desired_result', label: '期望调整效果', type: 'textarea', required: false, maxLength: 3000 },
    ],
  },
  'PLAN-004': {
    code: 'PLAN-004',
    name: '每日任务安排建议',
    outputMode: 'TEXT',
    usage: '用户希望根据今天可用的时间和当前任务情况，确定今天应该做什么。',
    contextPlaceholders: [
      'GOAL_CONTEXT_JSON',
      'PHASE_CONTEXT_JSON',
      'TASK_CONTEXT_JSON',
      'AVAILABLE_TIME_JSON',
      'SCHEDULE_CONTEXT_JSON',
    ],
    fields: [
      { key: 'plan_date', label: '安排日期', type: 'date', required: true, autoFill: 'today' },
      { key: 'available_minutes', label: '今日可用总时间（分钟）', type: 'number', required: true, min: 1, max: 1440, placeholder: '例如：180' },
      { key: 'available_time_slots', label: '具体可用时段', type: 'lines', required: false, description: '每行一个时段', placeholder: '例如：20:00-21:30', maxLength: 100 },
      { key: 'temporary_constraints', label: '今日临时约束', type: 'textarea', required: false, maxLength: 2000 },
      { key: 'preferred_task_count', label: '希望安排的任务数量', type: 'number', required: false, min: 1, max: 50 },
      { key: 'special_focus', label: '今天特别想推进的事项', type: 'textarea', required: false, maxLength: 2000 },
    ],
  },
  'EXEC-001': {
    code: 'EXEC-001',
    name: '执行记录复盘',
    outputMode: 'TEXT',
    usage: '用户希望分析一段时间内的执行情况，找出执行效果不佳的原因。',
    contextPlaceholders: ['GOAL_CONTEXT_JSON', 'PHASE_CONTEXT_JSON', 'TASK_CONTEXT_JSON', 'EXECUTION_RECORDS_JSON'],
    fields: [
      { key: 'review_period', label: '复盘时间范围', type: 'date-range', required: true, description: '开始与结束日期' },
      {
        key: 'review_focus',
        label: '复盘重点',
        type: 'multiselect',
        required: false,
        options: [
          { value: 'EXECUTION_VOLUME', label: '执行量' },
          { value: 'EXECUTION_QUALITY', label: '执行质量' },
          { value: 'TIME_ARRANGEMENT', label: '时间安排' },
          { value: 'CONSISTENCY', label: '持续性' },
          { value: 'BLOCKERS', label: '阻碍' },
          { value: 'OTHER', label: '其他' },
        ],
      },
      { key: 'user_reflection', label: '你的主观感受', type: 'textarea', required: false, maxLength: 3000 },
      { key: 'known_external_events', label: '期间特殊情况', type: 'textarea', required: false, maxLength: 3000 },
      { key: 'desired_improvement', label: '希望重点改善的方面', type: 'textarea', required: false, maxLength: 3000 },
    ],
  },
  'EXEC-002': {
    code: 'EXEC-002',
    name: '执行阻碍诊断',
    outputMode: 'TEXT',
    usage: '某项任务没有执行，或者执行后没有取得有效成果，需要分析具体原因。',
    contextPlaceholders: ['GOAL_CONTEXT_JSON', 'PHASE_CONTEXT_JSON', 'TASK_CONTEXT_JSON', 'EXECUTION_RECORDS_JSON'],
    fields: [
      { key: 'task_id', label: '任务', type: 'plan-entity', required: true, entityType: 'TASK', description: '选择要诊断的任务' },
      {
        key: 'execution_result',
        label: '执行结果',
        type: 'select',
        required: true,
        options: [
          { value: 'NOT_EXECUTED', label: '未执行（NOT_EXECUTED）' },
          { value: '0', label: '执行受阻（0%）' },
        ],
      },
      {
        key: 'blocker_category',
        label: '初步阻碍类型',
        type: 'select',
        required: false,
        options: [
          { value: 'TASK_DESIGN', label: '任务设计问题' },
          { value: 'RESOURCE_ENVIRONMENT', label: '资源与环境问题' },
          { value: 'KNOWLEDGE_SKILL', label: '能力与知识问题' },
          { value: 'TIME_ARRANGEMENT', label: '时间安排问题' },
          { value: 'STARTUP_DIFFICULTY', label: '行动启动问题' },
          { value: 'GOAL_UNDERSTANDING', label: '目标理解问题' },
          { value: 'OTHER', label: '其他' },
        ],
      },
      { key: 'actual_situation', label: '实际情况', type: 'textarea', required: true, description: '实际发生了什么', maxLength: 5000 },
      { key: 'attempted_actions', label: '已经尝试的行动', type: 'textarea', required: false, maxLength: 3000 },
      { key: 'external_constraints', label: '外部约束', type: 'textarea', required: false, maxLength: 3000 },
      { key: 'user_judgment', label: '你自己的判断', type: 'textarea', required: false, maxLength: 3000 },
    ],
  },
  'ACCEPT-001': {
    code: 'ACCEPT-001',
    name: '阶段验收分析',
    outputMode: 'TEXT',
    usage: '用户准备验收一个阶段，希望 AI 根据验收标准和实际成果进行辅助分析。',
    contextPlaceholders: [
      'GOAL_CONTEXT_JSON',
      'PHASE_CONTEXT_JSON',
      'TASK_CONTEXT_JSON',
      'WORKING_PLAN_JSON',
      'EXECUTION_RECORDS_JSON',
      'ACCEPTANCE_CONTEXT_JSON',
      'FAIL_REASON_OPTIONS',
    ],
    fields: [
      { key: 'phase_id', label: '待验收阶段', type: 'plan-entity', required: true, entityType: 'PHASE', description: '选择要验收的阶段' },
      { key: 'user_conclusion', label: '目前的初步判断', type: 'select', required: false, options: CONCLUSION_OPTIONS },
      { key: 'completion_evidence', label: '实际成果和证明材料', type: 'textarea', required: true, description: '阶段实际产生的成果、材料或证据', maxLength: 20000 },
      { key: 'known_gaps', label: '已发现的问题', type: 'textarea', required: false, maxLength: 5000 },
      { key: 'additional_notes', label: '其他补充信息', type: 'textarea', required: false, maxLength: 5000 },
    ],
  },
  'ACCEPT-002': {
    code: 'ACCEPT-002',
    name: '目标验收分析',
    outputMode: 'TEXT',
    usage: '用户希望判断一个目标是否真正达成。',
    contextPlaceholders: [
      'GOAL_CONTEXT_JSON',
      'WORKING_PLAN_JSON',
      'PHASE_CONTEXT_JSON',
      'TASK_CONTEXT_JSON',
      'EXECUTION_RECORDS_JSON',
      'ACCEPTANCE_CONTEXT_JSON',
    ],
    fields: [
      { key: 'goal_id', label: '待验收目标', type: 'text', required: true, autoFill: 'goalId', description: '当前目标 ID' },
      { key: 'completion_evidence', label: '最终成果或证明材料', type: 'textarea', required: true, maxLength: 20000 },
      { key: 'user_conclusion', label: '你目前的判断', type: 'select', required: false, options: CONCLUSION_OPTIONS },
      { key: 'known_gaps', label: '尚未解决的问题', type: 'textarea', required: false, maxLength: 5000 },
      { key: 'additional_notes', label: '其他信息', type: 'textarea', required: false, maxLength: 5000 },
    ],
  },
  'DIAG-001': {
    code: 'DIAG-001',
    name: '计划合理性诊断',
    outputMode: 'TEXT',
    usage: '用户希望对当前目标和计划进行一次全面检查，发现遗漏、矛盾、拆解不合理等问题。',
    contextPlaceholders: [
      'GOAL_CONTEXT_JSON',
      'WORKING_PLAN_JSON',
      'PLAN_VERSION_CONTEXT_JSON',
      'TASK_CONTEXT_JSON',
      'EXECUTION_RECORDS_JSON',
      'ACCEPTANCE_CONTEXT_JSON',
    ],
    fields: [
      {
        key: 'diagnosis_scope',
        label: '诊断范围',
        type: 'select',
        required: true,
        options: [
          { value: 'ENTIRE_GOAL', label: '整个目标' },
          { value: 'PHASE', label: '指定阶段' },
          { value: 'TASK', label: '指定任务' },
        ],
        defaultValue: 'ENTIRE_GOAL',
      },
      {
        key: 'diagnosis_focus',
        label: '诊断重点',
        type: 'multiselect',
        required: false,
        options: [
          { value: 'COMPLETENESS', label: '完整性' },
          { value: 'RATIONALITY', label: '合理性' },
          { value: 'EXECUTION_DIFFICULTY', label: '执行难度' },
          { value: 'TIME', label: '时间' },
          { value: 'DEPENDENCY', label: '依赖' },
          { value: 'ACCEPTANCE_CRITERIA', label: '验收标准' },
        ],
      },
      { key: 'specific_concerns', label: '特别担心的问题', type: 'textarea', required: false, maxLength: 5000 },
      {
        key: 'desired_depth',
        label: '检查深度',
        type: 'select',
        required: false,
        options: [
          { value: 'NORMAL', label: '常规检查' },
          { value: 'DEEP', label: '深入检查' },
        ],
      },
    ],
  },
}

function usedPlaceholders(code: AiPromptSceneCode): string[] {
  const template: string = AI_SCENE_TEMPLATES[code as AiSceneTemplateCode]
  return [...new Set([...template.matchAll(/\{\{([A-Z_]+)\}\}/g)].map((match) => match[1]!))]
}

export function getPromptScene(code: string): AiPromptSceneDefinition | undefined {
  if (!(AI_PROMPT_SCENE_CODES as readonly string[]).includes(code)) return undefined
  return SCENE_DEFINITIONS[code as AiPromptSceneCode]
}

export function listPromptScenes(): AiPromptSceneDefinition[] {
  return AI_PROMPT_SCENE_CODES.map((code) => SCENE_DEFINITIONS[code])
}

export function getSceneTemplate(code: AiPromptSceneCode): string {
  return AI_SCENE_TEMPLATES[code as AiSceneTemplateCode]
}

export function getSystemPrompt(): string {
  return AI_SYSTEM_PROMPT
}

export function sceneTemplatePlaceholders(code: AiPromptSceneCode): string[] {
  return usedPlaceholders(code)
}

function isEmptyValue(value: unknown): boolean {
  if (value === undefined || value === null) return true
  if (typeof value === 'string') return value.trim() === ''
  if (Array.isArray(value)) return value.length === 0
  return false
}

export type SceneInputValidation =
  | { ok: true; value: Record<string, unknown> }
  | { ok: false; errors: AiIssue[] }

/**
 * Validates and normalizes structured scene inputs against the field
 * definitions from docs/17. Unknown keys are rejected to avoid silently
 * dropping user input.
 */
export function validateSceneInputs(scene: AiPromptSceneDefinition, raw: unknown): SceneInputValidation {
  const errors: AiIssue[] = []
  if (raw === undefined || raw === null) raw = {}
  if (typeof raw !== 'object' || Array.isArray(raw)) {
    return { ok: false, errors: [{ path: 'inputs', code: 'SCHEMA_VALIDATION_ERROR', message: 'inputs 必须是对象。' }] }
  }
  const input = raw as Record<string, unknown>
  const fieldKeys = new Set(scene.fields.map((field) => field.key))
  for (const key of Object.keys(input)) {
    if (!fieldKeys.has(key)) {
      errors.push({ path: `inputs.${key}`, code: 'SCHEMA_VALIDATION_ERROR', message: `未定义的输入字段：${key}` })
    }
  }
  const value: Record<string, unknown> = {}
  for (const field of scene.fields) {
    const path = `inputs.${field.key}`
    const rawValue = input[field.key]
    if (isEmptyValue(rawValue)) {
      if (field.required) {
        errors.push({ path, code: 'REQUIRED_FIELD', message: `请填写「${field.label}」。` })
      }
      continue
    }
    switch (field.type) {
      case 'text':
      case 'textarea': {
        if (typeof rawValue !== 'string') {
          errors.push({ path, code: 'SCHEMA_VALIDATION_ERROR', message: `「${field.label}」必须是文本。` })
          break
        }
        const text = rawValue.trim()
        const max = field.maxLength ?? 5000
        if (text.length > max) {
          errors.push({ path, code: 'SCHEMA_VALIDATION_ERROR', message: `「${field.label}」不能超过 ${max} 个字符。` })
          break
        }
        value[field.key] = text
        break
      }
      case 'lines': {
        let items: string[] = []
        if (typeof rawValue === 'string') {
          items = rawValue.split('\n')
        } else if (Array.isArray(rawValue)) {
          if (rawValue.some((item) => typeof item !== 'string')) {
            errors.push({ path, code: 'SCHEMA_VALIDATION_ERROR', message: `「${field.label}」必须是文本列表。` })
            break
          }
          items = rawValue as string[]
        } else {
          errors.push({ path, code: 'SCHEMA_VALIDATION_ERROR', message: `「${field.label}」必须是文本列表。` })
          break
        }
        const max = field.maxLength ?? 500
        const normalized = items.map((item) => item.replace(/^[-*]\s*/, '').trim()).filter(Boolean)
        if (normalized.length > 50) {
          errors.push({ path, code: 'SCHEMA_VALIDATION_ERROR', message: `「${field.label}」最多 50 条。` })
          break
        }
        if (normalized.some((item) => item.length > max)) {
          errors.push({ path, code: 'SCHEMA_VALIDATION_ERROR', message: `「${field.label}」每条不能超过 ${max} 个字符。` })
          break
        }
        value[field.key] = normalized
        break
      }
      case 'date': {
        if (typeof rawValue !== 'string' || !isValidDateString(rawValue.trim())) {
          errors.push({ path, code: 'SCHEMA_VALIDATION_ERROR', message: `「${field.label}」必须是有效的 YYYY-MM-DD 日期。` })
          break
        }
        value[field.key] = rawValue.trim()
        break
      }
      case 'date-range': {
        const range = rawValue as { start?: unknown; end?: unknown } | null
        const start = typeof range?.start === 'string' ? range.start.trim() : ''
        const end = typeof range?.end === 'string' ? range.end.trim() : ''
        if (!isValidDateString(start) || !isValidDateString(end)) {
          errors.push({ path, code: 'SCHEMA_VALIDATION_ERROR', message: `「${field.label}」需要提供有效的开始和结束日期。` })
          break
        }
        if (end < start) {
          errors.push({ path: `${path}.end`, code: 'SCHEMA_VALIDATION_ERROR', message: '结束日期不能早于开始日期。' })
          break
        }
        value[field.key] = { start, end }
        break
      }
      case 'number': {
        if (typeof rawValue !== 'number' || !Number.isFinite(rawValue) || !Number.isInteger(rawValue)) {
          errors.push({ path, code: 'SCHEMA_VALIDATION_ERROR', message: `「${field.label}」必须是整数。` })
          break
        }
        if (field.min !== undefined && rawValue < field.min) {
          errors.push({ path, code: 'SCHEMA_VALIDATION_ERROR', message: `「${field.label}」不能小于 ${field.min}。` })
          break
        }
        if (field.max !== undefined && rawValue > field.max) {
          errors.push({ path, code: 'SCHEMA_VALIDATION_ERROR', message: `「${field.label}」不能大于 ${field.max}。` })
          break
        }
        value[field.key] = rawValue
        break
      }
      case 'select': {
        if (typeof rawValue !== 'string' || !field.options?.some((option) => option.value === rawValue)) {
          errors.push({ path, code: 'INVALID_ENUM', message: `「${field.label}」不在允许的选项中。` })
          break
        }
        value[field.key] = rawValue
        break
      }
      case 'multiselect': {
        if (!Array.isArray(rawValue) || rawValue.some((item) => typeof item !== 'string')) {
          errors.push({ path, code: 'SCHEMA_VALIDATION_ERROR', message: `「${field.label}」必须是选项列表。` })
          break
        }
        const allowed = new Set(field.options?.map((option) => option.value) ?? [])
        const invalid = rawValue.find((item) => !allowed.has(item as string))
        if (invalid !== undefined) {
          errors.push({ path, code: 'INVALID_ENUM', message: `「${field.label}」包含不允许的选项：${String(invalid)}` })
          break
        }
        value[field.key] = [...new Set(rawValue as string[])]
        break
      }
      case 'boolean': {
        if (typeof rawValue !== 'boolean') {
          errors.push({ path, code: 'SCHEMA_VALIDATION_ERROR', message: `「${field.label}」必须是布尔值。` })
          break
        }
        value[field.key] = rawValue
        break
      }
      case 'plan-entity': {
        if (typeof rawValue !== 'string' || !rawValue.trim() || rawValue.trim().length > 100) {
          errors.push({ path, code: 'SCHEMA_VALIDATION_ERROR', message: `「${field.label}」必须是有效的实体 ID。` })
          break
        }
        value[field.key] = rawValue.trim()
        break
      }
    }
  }
  if (errors.length > 0) return { ok: false, errors }
  return { ok: true, value }
}

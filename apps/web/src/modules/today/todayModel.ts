import type { GoalStatus } from '@actionos/shared'
import type { ExecutionRecordItem, ScheduleResponse } from '../../shared/api/types'

/**
 * Today 的纯函数模型：只描述展示分组、目标聚合和完成标准摘要，
 * 不改变执行事实，也不复制服务端 focus / counts 的排序或统计口径。
 */

export const COMPLETION_CRITERIA_MAX_LENGTH = 120
export const EMPTY_COMPLETION_CRITERIA_TEXT = '未设置完成标准'

export type CompletionCriteriaLabel = '当前完成标准' | '记录时完成标准'

export interface TodayScheduleGroups {
  /** 尚未留下结果，当前仍可确认。 */
  pending: ExecutionRecordItem[]
  /** 已确认且结果为 0%：已经尝试但没有取得有效成果。 */
  blocked: ExecutionRecordItem[]
  /** 已确认的其他结果：30% / 60% / 100% / NOT_EXECUTED。 */
  otherConfirmed: ExecutionRecordItem[]
}

/**
 * Today 主列表的三组唯一分区：
 * pending = PENDING；blocked = CONFIRMED && result === 0；
 * otherConfirmed = CONFIRMED && result !== 0（包含 NOT_EXECUTED）。
 * 三组互斥且合起来覆盖全部记录，顺序固定为待确认 → 0% 受阻 → 其他已确认。
 */
export function partitionTodayRecords(
  items: readonly ExecutionRecordItem[] | null | undefined,
): TodayScheduleGroups {
  const groups: TodayScheduleGroups = { pending: [], blocked: [], otherConfirmed: [] }
  for (const item of items ?? []) {
    if (item.status === 'PENDING') {
      groups.pending.push(item)
    } else if (item.status === 'CONFIRMED' && item.result === 0) {
      groups.blocked.push(item)
    } else if (item.status === 'CONFIRMED') {
      groups.otherConfirmed.push(item)
    }
  }
  return groups
}

export interface TodayGoalPhaseSummary {
  id: string
  name: string
  /** 目标与阶段都可访问时才允许生成链接；否则只保留名称。 */
  available: boolean
}

export interface TodayGoalSummary {
  id: string
  title: string
  status: GoalStatus
  /** goalAvailable 为 true 时才允许生成目标链接。 */
  available: boolean
  count: number
  /** 按 phaseId 去重并保持首次出现顺序；同一目标可以同时包含阶段与无阶段记录。 */
  phases: TodayGoalPhaseSummary[]
  /** 该目标当天是否存在无阶段记录；无阶段不会遮蔽后面的阶段。 */
  hasUnphased: boolean
  /**
   * phaseId 为空但 phaseAvailable 明确为 false 的异常悬空关系。
   * 这种数据不能当作正常的“无阶段”记录展示。
   */
  hasAnomalousPhase: boolean
}

function displayGoalTitle(item: ExecutionRecordItem): string {
  const title = item.goalTitle?.trim()
  if (title) return title
  return item.goalAvailable ? '未命名目标' : '目标不可用'
}

function displayPhaseName(item: ExecutionRecordItem): string {
  const name = item.phaseName?.trim()
  if (name) return name
  return item.goalAvailable && item.phaseAvailable ? '未命名阶段' : '阶段不可用'
}

/**
 * 聚合当天关联的目标。返回全部目标，不做 slice；阶段按 phaseId 去重，
 * 无阶段记录只设置 hasUnphased，不会覆盖或遮蔽已有阶段。
 */
export function aggregateTodayGoals(
  items: readonly ExecutionRecordItem[] | null | undefined,
): TodayGoalSummary[] {
  const entries = new Map<
    string,
    { summary: TodayGoalSummary; phaseIndex: Map<string, number> }
  >()
  for (const item of items ?? []) {
    let entry = entries.get(item.goalId)
    if (!entry) {
      entry = {
        summary: {
          id: item.goalId,
          title: displayGoalTitle(item),
          status: item.goalStatus,
          available: false,
          count: 0,
          phases: [],
          hasUnphased: false,
          hasAnomalousPhase: false,
        },
        phaseIndex: new Map(),
      }
      entries.set(item.goalId, entry)
    }
    const goal = entry.summary
    goal.count += 1
    if (item.goalAvailable === true) goal.available = true
    if (!item.phaseId) {
      // 正常无阶段：phaseAvailable === null。若明确为 false，则是悬空关系，不能冒充“无阶段”。
      if (item.phaseAvailable === false) goal.hasAnomalousPhase = true
      else goal.hasUnphased = true
      continue
    }
    const phaseAvailable = item.goalAvailable === true && item.phaseAvailable === true
    const existingIndex = entry.phaseIndex.get(item.phaseId)
    if (existingIndex === undefined) {
      entry.phaseIndex.set(item.phaseId, goal.phases.length)
      goal.phases.push({
        id: item.phaseId,
        name: displayPhaseName(item),
        available: phaseAvailable,
      })
    } else if (phaseAvailable) {
      goal.phases[existingIndex]!.available = true
    }
  }
  return [...entries.values()].map((entry) => entry.summary)
}

export interface GoalLinkState {
  available: boolean
  note: string
}

/** 目标可用性降级：不可用时保留名称供回看，并给出不可跳转的原因。 */
export function getGoalLinkState(record: ExecutionRecordItem): GoalLinkState {
  if (record.goalAvailable === true) return { available: true, note: '' }
  return { available: false, note: record.goalTitle?.trim() ? '目标不可用' : '' }
}

export interface PhaseLinkState {
  hasPhase: boolean
  available: boolean
  note: string
}

/**
 * 阶段可用性降级：无阶段是正常事实（只显示“无阶段”）；
 * 阶段不可访问时保留名称、不生成链接。目标不可访问时阶段同样不可访问。
 */
export function getPhaseLinkState(record: ExecutionRecordItem): PhaseLinkState {
  if (!record.phaseId) {
    // 契约里无阶段时 phaseAvailable 应为 null；若为 false，说明阶段可用性与归属不一致。
    if (record.phaseAvailable === false) {
      return { hasPhase: true, available: false, note: '阶段关系异常，无法确认当前阶段' }
    }
    return { hasPhase: false, available: false, note: '' }
  }
  if (record.goalAvailable === true && record.phaseAvailable === true) {
    return { hasPhase: true, available: true, note: '' }
  }
  const fallback = !record.phaseName?.trim() && record.phaseAvailable !== true ? '' : '所属阶段不可访问'
  return { hasPhase: true, available: false, note: fallback }
}

/** 无阶段与不可访问是不同事实；不可访问时仍显示原名称。 */
export function getPhaseDisplayName(record: ExecutionRecordItem): string {
  if (!record.phaseId) return record.phaseAvailable === false ? '阶段信息异常' : '无阶段'
  return displayPhaseName(record)
}

export function getGoalDisplayName(record: ExecutionRecordItem): string {
  return displayGoalTitle(record)
}

/**
 * 只使用服务端 focusRecordId 定位，不重新实现优先级/时间排序。
 * 异常指向不存在的记录或非 PENDING 记录时，不返回可确认焦点。
 */
export function resolveTodayFocusRecord(
  items: readonly ExecutionRecordItem[] | null | undefined,
  focusRecordId: string | null | undefined,
): ExecutionRecordItem | null {
  if (!focusRecordId) return null
  const record = (items ?? []).find((item) => item.id === focusRecordId)
  return record && record.status === 'PENDING' ? record : null
}

export function isRecordConfirmed(record: ExecutionRecordItem): boolean {
  return record.status === 'CONFIRMED'
}

export function getCompletionCriteriaLabel(record: ExecutionRecordItem): CompletionCriteriaLabel {
  return isRecordConfirmed(record) ? '记录时完成标准' : '当前完成标准'
}

/**
 * PENDING / 当前行动使用当前任务定义；CONFIRMED 只使用记录创建时的快照，
 * 任务后来修改完成标准不会回写已确认记录的历史展示。
 */
export function getCompletionCriteriaSource(record: ExecutionRecordItem): string[] | null | undefined {
  return isRecordConfirmed(record)
    ? record.taskSnapshot?.completionCriteria
    : record.taskCompletionCriteria
}

function normalizeCriteria(criteria: unknown): string[] {
  if (!Array.isArray(criteria)) return []
  return criteria
    .filter((entry): entry is string => typeof entry === 'string')
    .map((entry) => entry.trim())
    .filter((entry) => entry.length > 0)
}

export interface CompletionCriteriaTextSummary {
  /** 清理空项并用“；”连接后的完整文本；空标准时为空字符串。 */
  fullText: string
  /** 展示文本；空标准为“未设置完成标准”，超长时截断并追加省略号。 */
  text: string
  empty: boolean
  truncated: boolean
}

export function summarizeCompletionCriteria(
  criteria: readonly string[] | null | undefined,
  maxLength: number = COMPLETION_CRITERIA_MAX_LENGTH,
): CompletionCriteriaTextSummary {
  const items = normalizeCriteria(criteria)
  if (items.length === 0) {
    return { fullText: '', text: EMPTY_COMPLETION_CRITERIA_TEXT, empty: true, truncated: false }
  }
  const fullText = items.join('；')
  const limit = Number.isFinite(maxLength) && maxLength >= 1 ? Math.floor(maxLength) : COMPLETION_CRITERIA_MAX_LENGTH
  const characters = Array.from(fullText)
  if (characters.length <= limit) {
    return { fullText, text: fullText, empty: false, truncated: false }
  }
  const truncated = `${characters.slice(0, limit).join('').trimEnd()}…`
  return { fullText, text: truncated, empty: false, truncated: true }
}

export interface CompletionCriteriaSummary extends CompletionCriteriaTextSummary {
  label: CompletionCriteriaLabel
}

export function getCompletionCriteriaSummary(
  record: ExecutionRecordItem,
  maxLength: number = COMPLETION_CRITERIA_MAX_LENGTH,
): CompletionCriteriaSummary {
  const source = getCompletionCriteriaSource(record)
  return {
    label: getCompletionCriteriaLabel(record),
    ...summarizeCompletionCriteria(source, maxLength),
  }
}

/**
 * 确认成功后先把弹窗返回的完整记录合并进当前日期的数据，再刷新。
 * 记录按 recordDate 归属：actualDate 跨日时，recordDate 改变，原日期不再保留它。
 * 计数与 focusRecordId 仍保持服务端上次返回的值，由随后刷新收敛。
 */
export function applyConfirmedRecord(
  schedule: ScheduleResponse,
  updated: ExecutionRecordItem,
): ScheduleResponse {
  const index = schedule.items.findIndex((item) => item.id === updated.id)
  if (index < 0) return schedule
  if (updated.recordDate !== schedule.date) {
    return { ...schedule, items: schedule.items.filter((item) => item.id !== updated.id) }
  }
  const items = schedule.items.slice()
  items[index] = updated
  return { ...schedule, items }
}

const ISO_DATE_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/

/** 只接受真实存在的 YYYY-MM-DD；空值、非法月和日都是无效日期。 */
export function isValidIsoDate(value: unknown): value is string {
  if (typeof value !== 'string') return false
  const match = ISO_DATE_PATTERN.exec(value)
  if (!match) return false
  const year = Number(match[1])
  const month = Number(match[2])
  const day = Number(match[3])
  if (month < 1 || month > 12 || day < 1 || day > 31) return false
  const date = new Date(0)
  date.setUTCHours(0, 0, 0, 0)
  date.setUTCFullYear(year, month - 1, day)
  return (
    date.getUTCFullYear() === year &&
    date.getUTCMonth() === month - 1 &&
    date.getUTCDate() === day
  )
}

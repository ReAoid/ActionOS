import { PRIORITIES, TASK_STATUSES, type Priority, type TaskStatus } from '@actionos/shared'
import type { TaskListItem } from '../../shared/api/types'

export type TaskViewMode = 'all' | 'goal' | 'phase'

export const TASK_VIEW_MODES: readonly TaskViewMode[] = ['all', 'goal', 'phase']

export const TASK_VIEW_LABELS: Record<TaskViewMode, string> = {
  all: '全部任务',
  goal: '按目标',
  phase: '按阶段',
}

export const TASK_PAGE_SIZE = 20
export const TASK_KEYWORD_DEBOUNCE_MS = 300
export const TASK_KEYWORD_MAX_LENGTH = 200

export interface TaskFilters {
  keyword: string
  goalId: string
  status: '' | TaskStatus
  priority: '' | Priority
  plannedDate: string
  includeRemoved: boolean
  includeDeleted: boolean
}

export interface TaskQueryState {
  viewMode: TaskViewMode
  filters: TaskFilters
  page: number
}

export interface TaskGroup {
  key: string
  goalId: string
  goalTitle: string | null
  goalLabel: string
  goalAvailable: boolean
  phaseId: string | null
  phaseName: string | null
  phaseLabel: string | null
  phaseAvailable: boolean | null
  tasks: TaskListItem[]
}

export interface TaskDescriptionSummary {
  kind: 'description' | 'criteria' | 'none'
  label: string
  text: string
}

export interface TaskPageRangeInput {
  page: number
  total: number
  totalPages: number
  itemCount: number
}

type QueryRecord = Record<string, unknown>

export function createDefaultTaskFilters(): TaskFilters {
  return {
    keyword: '',
    goalId: '',
    status: '',
    priority: '',
    plannedDate: '',
    includeRemoved: false,
    includeDeleted: false,
  }
}

export function createDefaultTaskQueryState(): TaskQueryState {
  return {
    viewMode: 'all',
    filters: createDefaultTaskFilters(),
    page: 1,
  }
}

function isValidDateString(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false
  const [year, month, day] = value.split('-').map(Number)
  const date = new Date(Date.UTC(year!, month! - 1, day!))
  return (
    date.getUTCFullYear() === year &&
    date.getUTCMonth() === month! - 1 &&
    date.getUTCDate() === day
  )
}

function firstQueryValue(value: unknown): string | undefined {
  if (typeof value === 'string') return value
  if (Array.isArray(value)) {
    const first = value.find((item) => typeof item === 'string')
    return typeof first === 'string' ? first : undefined
  }
  return undefined
}

function parseBooleanQuery(value: unknown): boolean {
  const raw = firstQueryValue(value)
  return raw === '1' || raw === 'true'
}

function parsePageQuery(value: unknown): number {
  const raw = firstQueryValue(value)
  if (!raw || !/^\d+$/.test(raw)) return 1
  const page = Number(raw)
  return Number.isSafeInteger(page) && page >= 1 ? page : 1
}

function isTaskViewMode(value: string): value is TaskViewMode {
  return (TASK_VIEW_MODES as readonly string[]).includes(value)
}

function isTaskStatus(value: string): value is TaskStatus {
  return (TASK_STATUSES as readonly string[]).includes(value)
}

function isPriority(value: string): value is Priority {
  return (PRIORITIES as readonly string[]).includes(value)
}

function normalizeKeyword(value: unknown): string {
  if (typeof value !== 'string') return ''
  return value.trim().slice(0, TASK_KEYWORD_MAX_LENGTH)
}

function normalizeTextId(value: unknown): string {
  if (typeof value !== 'string') return ''
  return value.trim().slice(0, 100)
}

export function normalizeTaskFilters(input: Partial<TaskFilters> = {}): TaskFilters {
  const status = typeof input.status === 'string' && isTaskStatus(input.status) ? input.status : ''
  const priority = typeof input.priority === 'string' && isPriority(input.priority) ? input.priority : ''
  const plannedDate = typeof input.plannedDate === 'string' ? input.plannedDate.trim() : ''
  return {
    keyword: normalizeKeyword(input.keyword),
    goalId: normalizeTextId(input.goalId),
    status,
    priority,
    plannedDate: isValidDateString(plannedDate) ? plannedDate : '',
    includeRemoved: Boolean(input.includeRemoved),
    includeDeleted: Boolean(input.includeDeleted),
  }
}

export function parseTaskQuery(query: QueryRecord): TaskQueryState {
  const rawView = firstQueryValue(query.view)
  const viewMode = rawView && isTaskViewMode(rawView) ? rawView : 'all'
  const filters = normalizeTaskFilters({
    keyword: firstQueryValue(query.keyword) ?? '',
    goalId: firstQueryValue(query.goalId) ?? '',
    status: (firstQueryValue(query.status) ?? '') as TaskFilters['status'],
    priority: (firstQueryValue(query.priority) ?? '') as TaskFilters['priority'],
    plannedDate: firstQueryValue(query.plannedDate) ?? '',
    includeRemoved: parseBooleanQuery(query.includeRemoved),
    includeDeleted: parseBooleanQuery(query.includeDeleted),
  })
  return {
    viewMode,
    filters,
    page: parsePageQuery(query.page),
  }
}

export function serializeTaskQuery(state: TaskQueryState): Record<string, string> {
  const filters = normalizeTaskFilters(state.filters)
  const query: Record<string, string> = {}
  if (state.viewMode !== 'all') query.view = state.viewMode
  if (filters.keyword) query.keyword = filters.keyword
  if (filters.goalId) query.goalId = filters.goalId
  if (filters.status) query.status = filters.status
  if (filters.priority) query.priority = filters.priority
  if (filters.plannedDate) query.plannedDate = filters.plannedDate
  if (filters.includeRemoved) query.includeRemoved = '1'
  if (filters.includeDeleted) query.includeDeleted = '1'
  if (state.page > 1) query.page = String(state.page)
  return query
}

export function buildTaskQuery(input: {
  filters: Partial<TaskFilters>
  page: number
  pageSize?: number
}): URLSearchParams {
  const filters = normalizeTaskFilters(input.filters)
  const pageSize = input.pageSize ?? TASK_PAGE_SIZE
  const params = new URLSearchParams({
    page: String(Number.isSafeInteger(input.page) && input.page >= 1 ? input.page : 1),
    pageSize: String(pageSize),
  })
  if (filters.keyword) params.set('keyword', filters.keyword)
  if (filters.goalId) params.set('goalId', filters.goalId)
  if (filters.status) params.set('status', filters.status)
  if (filters.priority) params.set('priority', filters.priority)
  if (filters.plannedDate) params.set('plannedDate', filters.plannedDate)
  if (filters.includeRemoved) params.set('includeRemoved', 'true')
  if (filters.includeDeleted) params.set('includeDeleted', 'true')
  return params
}

export function hasActiveTaskFilters(input: Partial<TaskFilters>): boolean {
  const filters = normalizeTaskFilters(input)
  return Boolean(
    filters.keyword ||
      filters.goalId ||
      filters.status ||
      filters.priority ||
      filters.plannedDate ||
      filters.includeRemoved ||
      filters.includeDeleted,
  )
}

export function areTaskFiltersEqual(left: TaskFilters, right: TaskFilters): boolean {
  const a = normalizeTaskFilters(left)
  const b = normalizeTaskFilters(right)
  return (
    a.keyword === b.keyword &&
    a.goalId === b.goalId &&
    a.status === b.status &&
    a.priority === b.priority &&
    a.plannedDate === b.plannedDate &&
    a.includeRemoved === b.includeRemoved &&
    a.includeDeleted === b.includeDeleted
  )
}

export function areTaskQueryStatesEqual(left: TaskQueryState, right: TaskQueryState): boolean {
  return left.viewMode === right.viewMode && left.page === right.page && areTaskFiltersEqual(left.filters, right.filters)
}

function goalLabelFor(task: TaskListItem): { title: string | null; label: string } {
  const title = task.goalTitle?.trim() || null
  if (title) return { title, label: title }
  return { title: null, label: task.goalAvailable ? '未命名目标' : '目标不可用' }
}

export function groupTasksByGoal(tasks: readonly TaskListItem[]): TaskGroup[] {
  const groups = new Map<string, TaskGroup>()
  for (const task of tasks) {
    let group = groups.get(task.goalId)
    if (!group) {
      const { title, label } = goalLabelFor(task)
      group = {
        key: `goal:${task.goalId}`,
        goalId: task.goalId,
        goalTitle: title,
        goalLabel: label,
        goalAvailable: task.goalAvailable === true,
        phaseId: null,
        phaseName: null,
        phaseLabel: null,
        phaseAvailable: null,
        tasks: [],
      }
      groups.set(task.goalId, group)
    }
    group.tasks.push(task)
  }
  return [...groups.values()]
}

function phaseGroupKey(goalId: string, phaseId: string | null): string {
  return `phase:${JSON.stringify([goalId, phaseId])}`
}

export function groupTasksByPhase(tasks: readonly TaskListItem[]): TaskGroup[] {
  const groups = new Map<string, TaskGroup>()
  for (const task of tasks) {
    const phaseId = task.phaseId ?? null
    const key = phaseGroupKey(task.goalId, phaseId)
    let group = groups.get(key)
    if (!group) {
      const { title: goalTitle, label: goalLabel } = goalLabelFor(task)
      const phaseName = phaseId ? task.phaseName?.trim() || null : null
      const phaseAvailable = phaseId ? task.phaseAvailable === true : null
      const phaseLabel =
        phaseId === null
          ? '无阶段'
          : phaseAvailable
            ? phaseName ?? '未命名阶段'
            : phaseName ?? '阶段不可用'
      group = {
        key,
        goalId: task.goalId,
        goalTitle,
        goalLabel,
        goalAvailable: task.goalAvailable === true,
        phaseId,
        phaseName,
        phaseLabel,
        phaseAvailable,
        tasks: [],
      }
      groups.set(key, group)
    }
    group.tasks.push(task)
  }
  return [...groups.values()]
}

export function isTaskPageOutOfRange(input: TaskPageRangeInput): boolean {
  return input.total > 0 && input.itemCount === 0 && input.page > input.totalPages
}

export function getTaskFallbackPage(input: TaskPageRangeInput): number | null {
  if (!isTaskPageOutOfRange(input)) return null
  const targetPage = Math.max(1, input.totalPages)
  return targetPage < input.page ? targetPage : null
}

export function getTaskDescriptionSummary(
  task: Pick<TaskListItem, 'description' | 'completionCriteria'>,
): TaskDescriptionSummary {
  const description = task.description.trim()
  if (description) {
    return {
      kind: 'description',
      label: '',
      text: description.length > 130 ? `${description.slice(0, 130).trimEnd()}…` : description,
    }
  }
  const criteria = task.completionCriteria.map((item) => item.trim()).filter(Boolean)
  if (criteria.length > 0) {
    const joined = criteria.join('；')
    return {
      kind: 'criteria',
      label: '完成标准：',
      text: joined.length > 130 ? `${joined.slice(0, 130).trimEnd()}…` : joined,
    }
  }
  return { kind: 'none', label: '', text: '' }
}

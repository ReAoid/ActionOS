import { RECORD_STATUSES } from '@actionos/shared'
import { isValidDateString } from '@actionos/schemas'

export interface RecordFilters {
  keyword: string
  taskId: string
  goalId: string
  phaseId: string
  status: string
  result: string
  recordDate: string
  plannedDate: string
  actualDate: string
  startDate: string
  endDate: string
  source: string
  includeDeleted: boolean
}

export type RouteFilterKey = 'taskId' | 'goalId' | 'phaseId' | 'status' | 'result' | 'recordDate'
export type RouteFilterValues = Partial<Record<RouteFilterKey, string>>
export type QueryLike = Record<string, unknown>

const routeKeys: RouteFilterKey[] = ['taskId', 'goalId', 'phaseId', 'status', 'result', 'recordDate']
const resultValues = new Set(['0', '30', '60', '100', 'NOT_EXECUTED'])
const statusValues = new Set<string>(RECORD_STATUSES)
const batchExcludedKeys: Array<Exclude<keyof RecordFilters, 'includeDeleted'>> = [
  'goalId', 'phaseId', 'result', 'recordDate', 'plannedDate', 'actualDate', 'startDate', 'endDate',
]

function queryString(value: unknown): string | null {
  return typeof value === 'string' ? value : null
}

function validId(value: unknown): string | null {
  const text = queryString(value)?.trim() ?? ''
  return text && text.length <= 100 ? text : null
}

function validRouteValue(key: RouteFilterKey, value: unknown): string | null {
  if (key === 'taskId' || key === 'goalId' || key === 'phaseId') return validId(value)
  const text = queryString(value)
  if (!text) return null
  if (key === 'status') return statusValues.has(text) ? text : null
  if (key === 'result') return resultValues.has(text) ? text : null
  return isValidDateString(text) ? text : null
}

/**
 * Merge route-owned filters without erasing unrelated user form input. When a
 * route parameter disappears, only the value previously injected by the route
 * is removed; a value subsequently edited by the user is left alone.
 */
export function resolveRouteFilters(
  query: QueryLike,
  current: RecordFilters,
  previousRouteValues: RouteFilterValues,
): { filters: RecordFilters; routeValues: RouteFilterValues; batchTaskId: string | null } {
  const filters: RecordFilters = { ...current }
  const routeValues: RouteFilterValues = {}

  for (const key of routeKeys) {
    const previous = previousRouteValues[key]
    if (previous !== undefined && filters[key] === previous) filters[key] = ''
  }

  const queryTaskId = validId(query.taskId)
  const batchTaskId = query.batch === '1' ? queryTaskId : null
  if (batchTaskId) {
    filters.taskId = batchTaskId
    filters.status = 'PENDING'
    routeValues.taskId = batchTaskId
    routeValues.status = 'PENDING'
    for (const key of batchExcludedKeys) filters[key] = ''
    return { filters, routeValues, batchTaskId }
  }

  for (const key of routeKeys) {
    if (!(key in query)) continue
    const value = validRouteValue(key, query[key])
    if (value !== null) {
      filters[key] = value
      routeValues[key] = value
    }
  }
  return { filters, routeValues, batchTaskId: null }
}

export function hasRecordFilters(filters: RecordFilters): boolean {
  return Object.entries(filters).some(([key, value]) => key !== 'includeDeleted' ? Boolean(value) : value === true)
}

export function createRecordQueryParams(filters: RecordFilters, page: number, pageSize: number): URLSearchParams {
  const params = new URLSearchParams({ page: String(page), pageSize: String(pageSize) })
  if (filters.keyword.trim()) params.set('keyword', filters.keyword.trim())
  for (const key of ['taskId', 'goalId', 'phaseId', 'status', 'result', 'recordDate', 'plannedDate', 'actualDate', 'startDate', 'endDate', 'source'] as const) {
    if (filters[key]) params.set(key, filters[key])
  }
  if (filters.includeDeleted) params.set('includeDeleted', 'true')
  return params
}

export function canonicalRecordPage(requestedPage: number, total: number, totalPages: number): number {
  if (total <= 0) return 1
  return Math.min(Math.max(1, requestedPage), Math.max(1, totalPages))
}

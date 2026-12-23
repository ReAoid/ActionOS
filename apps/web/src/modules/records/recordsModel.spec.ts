import { describe, expect, it } from 'vitest'
import {
  canonicalRecordPage,
  createRecordQueryParams,
  hasRecordFilters,
  resolveRouteFilters,
  type RecordFilters,
} from './recordsModel'

function makeFilters(overrides: Partial<RecordFilters> = {}): RecordFilters {
  return {
    keyword: '', taskId: '', goalId: '', phaseId: '', status: '', result: '', recordDate: '',
    plannedDate: '', actualDate: '', startDate: '', endDate: '', source: '', includeDeleted: false,
    ...overrides,
  }
}

describe('recordsModel 路由与查询', () => {
  it('把 goalId、phaseId 与全部有效筛选编码到 API query', () => {
    const params = createRecordQueryParams(makeFilters({
      keyword: '  成果  ', taskId: 'task-1', goalId: 'goal-1', phaseId: 'phase-1', status: 'PENDING',
      result: '0', recordDate: '2026-12-23', plannedDate: '2026-12-22', actualDate: '2026-12-21',
      startDate: '2026-12-01', endDate: '2026-12-31', source: 'MANUAL', includeDeleted: true,
    }), 2, 20)
    expect(Object.fromEntries(params)).toEqual({
      page: '2', pageSize: '20', keyword: '成果', taskId: 'task-1', goalId: 'goal-1', phaseId: 'phase-1',
      status: 'PENDING', result: '0', recordDate: '2026-12-23', plannedDate: '2026-12-22',
      actualDate: '2026-12-21', startDate: '2026-12-01', endDate: '2026-12-31', source: 'MANUAL', includeDeleted: 'true',
    })
  })

  it('phaseId 也参与真实筛选状态', () => {
    expect(hasRecordFilters(makeFilters())).toBe(false)
    expect(hasRecordFilters(makeFilters({ phaseId: 'phase-1' }))).toBe(true)
    expect(hasRecordFilters(makeFilters({ includeDeleted: true }))).toBe(true)
  })

  it('读取合法 route query，并拒绝非法枚举、日期和数组值', () => {
    const valid = resolveRouteFilters({
      goalId: ' goal-1 ', phaseId: 'phase-1', status: 'CONFIRMED', result: '60', recordDate: '2026-12-23',
    }, makeFilters(), {})
    expect(valid.filters).toMatchObject({
      goalId: 'goal-1', phaseId: 'phase-1', status: 'CONFIRMED', result: '60', recordDate: '2026-12-23',
    })
    expect(valid.batchTaskId).toBeNull()

    const invalid = resolveRouteFilters({
      taskId: ['task-1'], goalId: '', phaseId: 'x'.repeat(101), status: 'INVALID', result: '99', recordDate: '2026-02-30',
    }, makeFilters({ keyword: '用户关键词' }), {})
    expect(invalid.filters).toEqual(makeFilters({ keyword: '用户关键词' }))
    expect(invalid.routeValues).toEqual({})
  })

  it('query 消失时只清除此前 route 注入值，保留用户后来修改的表单字段', () => {
    const initial = resolveRouteFilters({ taskId: 'task-a', goalId: 'goal-a', status: 'PENDING' }, makeFilters(), {})
    const userEdited = makeFilters({
      ...initial.filters,
      taskId: 'task-user',
      keyword: '用户保留',
      plannedDate: '2026-12-20',
    })
    const next = resolveRouteFilters({ unrelated: '1' }, userEdited, initial.routeValues)
    expect(next.filters.taskId).toBe('task-user')
    expect(next.filters.goalId).toBe('')
    expect(next.filters.status).toBe('')
    expect(next.filters.keyword).toBe('用户保留')
    expect(next.filters.plannedDate).toBe('2026-12-20')
  })

  it('新深链完整替换旧 route 注入，避免 task A 残留到 goal G', () => {
    const first = resolveRouteFilters({ taskId: 'task-a', batch: '1' }, makeFilters(), {})
    const second = resolveRouteFilters({ goalId: 'goal-g' }, first.filters, first.routeValues)
    expect(second.filters.taskId).toBe('')
    expect(second.filters.status).toBe('')
    expect(second.filters.goalId).toBe('goal-g')
    expect(second.batchTaskId).toBeNull()
  })

  it('合法 taskId + batch=1 强制同任务 PENDING，并清除冲突结果和日期', () => {
    const result = resolveRouteFilters({
      taskId: 'task-a', batch: '1', goalId: 'other-goal', phaseId: 'other-phase', status: 'CONFIRMED',
      result: '100', recordDate: '2026-12-01',
    }, makeFilters({ keyword: '保留关键词', plannedDate: '2026-12-02', actualDate: '2026-12-03' }), {})
    expect(result.batchTaskId).toBe('task-a')
    expect(result.filters).toMatchObject({ taskId: 'task-a', status: 'PENDING', keyword: '保留关键词' })
    for (const key of ['goalId', 'phaseId', 'result', 'recordDate', 'plannedDate', 'actualDate', 'startDate', 'endDate'] as const) {
      expect(result.filters[key]).toBe('')
    }
    expect(result.routeValues).toEqual({ taskId: 'task-a', status: 'PENDING' })
  })

  it('没有合法 taskId 时不进入批量，也不强制 PENDING', () => {
    const missing = resolveRouteFilters({ batch: '1', status: 'CONFIRMED' }, makeFilters(), {})
    expect(missing.batchTaskId).toBeNull()
    expect(missing.filters.status).toBe('CONFIRMED')
    const invalid = resolveRouteFilters({ batch: '1', taskId: ['task-a'] }, makeFilters(), {})
    expect(invalid.batchTaskId).toBeNull()
  })

  it('末页自动钳制，空结果统一回到第 1 页', () => {
    expect(canonicalRecordPage(9, 41, 3)).toBe(3)
    expect(canonicalRecordPage(2, 41, 3)).toBe(2)
    expect(canonicalRecordPage(4, 0, 1)).toBe(1)
    expect(canonicalRecordPage(0, 10, 1)).toBe(1)
  })
})

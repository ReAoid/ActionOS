import { describe, expect, it } from 'vitest'
import type { TaskListItem } from '../../shared/api/types'
import {
  TASK_PAGE_SIZE,
  areTaskFiltersEqual,
  areTaskQueryStatesEqual,
  buildTaskQuery,
  createDefaultTaskFilters,
  createDefaultTaskQueryState,
  getTaskDescriptionSummary,
  getTaskFallbackPage,
  groupTasksByGoal,
  groupTasksByPhase,
  hasActiveTaskFilters,
  isTaskPageOutOfRange,
  normalizeTaskFilters,
  parseTaskQuery,
  serializeTaskQuery,
} from './tasksModel'

function makeTask(overrides: Partial<TaskListItem> = {}): TaskListItem {
  return {
    id: 'task-1',
    goalId: 'goal-1',
    phaseId: 'phase-1',
    title: '任务一',
    description: '任务描述',
    completionCriteria: ['完成标准'],
    execution30: '30',
    execution60: '60',
    execution100: '100',
    plannedDate: '2026-12-22',
    plannedTime: '09:00',
    estimatedDuration: 30,
    priority: 'MEDIUM',
    status: 'TODO',
    createdAt: '2026-12-20T00:00:00.000Z',
    updatedAt: '2026-12-22T00:00:00.000Z',
    removedFromPlanAt: null,
    deletedAt: null,
    goalTitle: '目标一',
    phaseName: '阶段一',
    goalAvailable: true,
    phaseAvailable: true,
    latestExecution: null,
    ...overrides,
  }
}

describe('任务查询参数纯函数', () => {
  it('默认查询只包含分页参数', () => {
    const params = buildTaskQuery({ filters: createDefaultTaskFilters(), page: 1 })
    expect(params.get('page')).toBe('1')
    expect(params.get('pageSize')).toBe(String(TASK_PAGE_SIZE))
    expect([...params.keys()].sort()).toEqual(['page', 'pageSize'])
  })

  it('关键词在保存和请求前 trim，空白关键词不发送', () => {
    const normalized = normalizeTaskFilters({ keyword: '  学习 TypeScript  ' })
    expect(normalized.keyword).toBe('学习 TypeScript')
    const params = buildTaskQuery({ filters: normalized, page: 1 })
    expect(params.get('keyword')).toBe('学习 TypeScript')

    const blank = buildTaskQuery({ filters: { keyword: '   ' }, page: 1 })
    expect(blank.has('keyword')).toBe(false)
    expect(hasActiveTaskFilters({ keyword: '   ' })).toBe(false)
  })

  it('各个筛选条件单独生效', () => {
    expect(buildTaskQuery({ filters: { goalId: 'goal-9' }, page: 1 }).get('goalId')).toBe('goal-9')
    expect(buildTaskQuery({ filters: { status: 'IN_PROGRESS' }, page: 1 }).get('status')).toBe('IN_PROGRESS')
    expect(buildTaskQuery({ filters: { priority: 'HIGH' }, page: 1 }).get('priority')).toBe('HIGH')
    expect(buildTaskQuery({ filters: { plannedDate: '2026-12-22' }, page: 1 }).get('plannedDate')).toBe('2026-12-22')
    expect(buildTaskQuery({ filters: { includeRemoved: true }, page: 1 }).get('includeRemoved')).toBe('true')
    expect(buildTaskQuery({ filters: { includeDeleted: true }, page: 1 }).get('includeDeleted')).toBe('true')
  })

  it('多条件组合与布尔条件只在开启时发送', () => {
    const params = buildTaskQuery({
      filters: {
        keyword: '  报告  ',
        goalId: ' goal-1 ',
        status: 'PAUSED',
        priority: 'LOW',
        plannedDate: '2026-12-31',
        includeRemoved: true,
        includeDeleted: false,
      },
      page: 3,
      pageSize: 50,
    })
    expect(params.get('page')).toBe('3')
    expect(params.get('pageSize')).toBe('50')
    expect(params.get('keyword')).toBe('报告')
    expect(params.get('goalId')).toBe('goal-1')
    expect(params.get('status')).toBe('PAUSED')
    expect(params.get('priority')).toBe('LOW')
    expect(params.get('plannedDate')).toBe('2026-12-31')
    expect(params.get('includeRemoved')).toBe('true')
    expect(params.has('includeDeleted')).toBe(false)
  })

  it('非法 URL query 回退默认值，不把非法状态、优先级或日期带入请求', () => {
    const state = parseTaskQuery({
      view: 'unknown',
      keyword: '  ',
      goalId: '  ',
      status: 'BROKEN',
      priority: 'URGENT',
      plannedDate: '2026-02-30',
      includeRemoved: 'maybe',
      includeDeleted: '0',
      page: 'abc',
    })
    expect(state.viewMode).toBe('all')
    expect(state.filters).toEqual(createDefaultTaskFilters())
    expect(state.page).toBe(1)
    const params = buildTaskQuery({ filters: state.filters, page: state.page })
    expect([...params.keys()].sort()).toEqual(['page', 'pageSize'])
  })

  it('URL 默认值省略，parse 与 serialize 往返一致', () => {
    const defaults = createDefaultTaskQueryState()
    expect(serializeTaskQuery(defaults)).toEqual({})

    const state = parseTaskQuery({
      view: 'phase',
      keyword: '  任务  ',
      goalId: 'goal-1',
      status: 'COMPLETED',
      priority: 'HIGH',
      plannedDate: '2026-12-22',
      includeRemoved: '1',
      includeDeleted: 'true',
      page: '4',
    })
    const serialized = serializeTaskQuery(state)
    expect(serialized).toEqual({
      view: 'phase',
      keyword: '任务',
      goalId: 'goal-1',
      status: 'COMPLETED',
      priority: 'HIGH',
      plannedDate: '2026-12-22',
      includeRemoved: '1',
      includeDeleted: '1',
      page: '4',
    })
    expect(parseTaskQuery(serialized)).toEqual(state)
  })

  it('查询状态比较使用规范化后的筛选值', () => {
    const left = { ...createDefaultTaskFilters(), keyword: '  abc  ', includeRemoved: true }
    const right = { ...createDefaultTaskFilters(), keyword: 'abc', includeRemoved: true }
    expect(areTaskFiltersEqual(left, right)).toBe(true)
    expect(
      areTaskQueryStatesEqual(
        { viewMode: 'goal', filters: left, page: 2 },
        { viewMode: 'goal', filters: right, page: 2 },
      ),
    ).toBe(true)
    expect(
      areTaskQueryStatesEqual(
        { viewMode: 'goal', filters: left, page: 2 },
        { viewMode: 'phase', filters: right, page: 2 },
      ),
    ).toBe(false)
  })
})

describe('当前页任务分组', () => {
  it('按目标分组保持首次出现顺序、组内顺序，且不丢不重', () => {
    const first = makeTask({ id: 't1', goalId: 'g1', goalTitle: '目标一' })
    const second = makeTask({ id: 't2', goalId: 'g2', goalTitle: '目标二' })
    const third = makeTask({ id: 't3', goalId: 'g1', goalTitle: '目标一' })
    const groups = groupTasksByGoal([first, second, third])
    expect(groups.map((group) => group.goalId)).toEqual(['g1', 'g2'])
    expect(groups[0]!.tasks.map((task) => task.id)).toEqual(['t1', 't3'])
    expect(groups[1]!.tasks.map((task) => task.id)).toEqual(['t2'])
    expect(groups[0]!.tasks[0]).toBe(first)
    expect(groups.flatMap((group) => group.tasks.map((task) => task.id))).toEqual(['t1', 't3', 't2'])
    expect(new Set(groups.flatMap((group) => group.tasks.map((task) => task.id))).size).toBe(3)
  })

  it('空列表、空目标名称、目标可用与不可用', () => {
    expect(groupTasksByGoal([])).toEqual([])

    const unnamed = makeTask({ id: 't1', goalId: 'g1', goalTitle: '   ', goalAvailable: true })
    const missing = makeTask({ id: 't2', goalId: 'g2', goalTitle: null, goalAvailable: false })
    const deleted = makeTask({ id: 't3', goalId: 'g3', goalTitle: '已删除目标', goalAvailable: false })
    const groups = groupTasksByGoal([unnamed, missing, deleted])
    expect(groups[0]!.goalLabel).toBe('未命名目标')
    expect(groups[1]!.goalLabel).toBe('目标不可用')
    expect(groups[2]!.goalLabel).toBe('已删除目标')
    expect(groups[2]!.goalAvailable).toBe(false)
  })

  it('按阶段分组使用目标与阶段组合键，同名阶段不跨目标合并', () => {
    const sameNameA = makeTask({
      id: 't1',
      goalId: 'g1',
      goalTitle: '目标一',
      phaseId: 'p1',
      phaseName: '基础阶段',
    })
    const sameNameB = makeTask({
      id: 't2',
      goalId: 'g2',
      goalTitle: '目标二',
      phaseId: 'p2',
      phaseName: '基础阶段',
    })
    const sameIdOtherGoal = makeTask({
      id: 't3',
      goalId: 'g2',
      goalTitle: '目标二',
      phaseId: 'p1',
      phaseName: '基础阶段',
    })
    const groups = groupTasksByPhase([sameNameA, sameNameB, sameIdOtherGoal])
    expect(groups).toHaveLength(3)
    expect(groups.map((group) => group.tasks.map((task) => task.id))).toEqual([['t1'], ['t2'], ['t3']])
    expect(groups[0]!.key).not.toBe(groups[1]!.key)
    expect(groups[1]!.key).not.toBe(groups[2]!.key)
  })

  it('同一目标的多个阶段分开，无阶段任务单独成组', () => {
    const phaseA = makeTask({ id: 't1', goalId: 'g1', phaseId: 'p1', phaseName: '阶段一' })
    const phaseB = makeTask({ id: 't2', goalId: 'g1', phaseId: 'p2', phaseName: '阶段二' })
    const unphased1 = makeTask({
      id: 't3',
      goalId: 'g1',
      phaseId: null,
      phaseName: null,
      phaseAvailable: null,
    })
    const unphased2 = makeTask({
      id: 't4',
      goalId: 'g1',
      phaseId: null,
      phaseName: null,
      phaseAvailable: null,
    })
    const groups = groupTasksByPhase([phaseA, unphased1, phaseB, unphased2])
    expect(groups.map((group) => group.phaseLabel)).toEqual(['阶段一', '无阶段', '阶段二'])
    expect(groups[1]!.phaseId).toBeNull()
    expect(groups[1]!.phaseAvailable).toBeNull()
    expect(groups[1]!.tasks.map((task) => task.id)).toEqual(['t3', 't4'])
    expect(groups.flatMap((group) => group.tasks.map((task) => task.id))).toEqual(['t1', 't3', 't4', 't2'])
  })

  it('阶段或目标不可用时保留名称并标记不可用', () => {
    const deletedPhaseNamed = makeTask({
      id: 't1',
      goalId: 'g1',
      phaseId: 'p1',
      phaseName: '旧阶段',
      phaseAvailable: false,
    })
    const deletedPhaseUnnamed = makeTask({
      id: 't2',
      goalId: 'g2',
      phaseId: 'p2',
      phaseName: null,
      phaseAvailable: false,
    })
    const deletedGoal = makeTask({
      id: 't3',
      goalId: 'g3',
      goalTitle: '旧目标',
      goalAvailable: false,
      phaseId: 'p3',
      phaseName: '阶段三',
      phaseAvailable: true,
    })
    const groups = groupTasksByPhase([deletedPhaseNamed, deletedPhaseUnnamed, deletedGoal])
    expect(groups[0]!.phaseLabel).toBe('旧阶段')
    expect(groups[0]!.phaseAvailable).toBe(false)
    expect(groups[1]!.phaseLabel).toBe('阶段不可用')
    expect(groups[1]!.phaseAvailable).toBe(false)
    expect(groups[2]!.goalAvailable).toBe(false)
    expect(groups[2]!.goalLabel).toBe('旧目标')
    expect(groups[2]!.phaseAvailable).toBe(true)
  })

  it('空列表按阶段分组返回空数组', () => {
    expect(groupTasksByPhase([])).toEqual([])
  })
})

describe('分页边界纯函数', () => {
  it('total 为 0 或正常页不判定越界', () => {
    expect(isTaskPageOutOfRange({ page: 1, total: 0, totalPages: 1, itemCount: 0 })).toBe(false)
    expect(isTaskPageOutOfRange({ page: 2, total: 25, totalPages: 2, itemCount: 5 })).toBe(false)
    expect(getTaskFallbackPage({ page: 1, total: 0, totalPages: 1, itemCount: 0 })).toBeNull()
  })

  it('总数变化导致当前页越界时回退到最后一页', () => {
    const input = { page: 3, total: 25, totalPages: 2, itemCount: 0 }
    expect(isTaskPageOutOfRange(input)).toBe(true)
    expect(getTaskFallbackPage(input)).toBe(2)
  })

  it('当前页无数据但 total 非零且页码未超界时不自动回退', () => {
    const input = { page: 2, total: 25, totalPages: 2, itemCount: 0 }
    expect(isTaskPageOutOfRange(input)).toBe(false)
    expect(getTaskFallbackPage(input)).toBeNull()
  })

  it('totalPages 至少为 1，回退页码严格小于当前页以避免无限循环', () => {
    expect(getTaskFallbackPage({ page: 5, total: 10, totalPages: 0, itemCount: 0 })).toBe(1)
    expect(getTaskFallbackPage({ page: 1, total: 10, totalPages: 1, itemCount: 0 })).toBeNull()
  })
})

describe('任务描述摘要', () => {
  it('有描述时显示描述摘要，并截断过长内容', () => {
    const task = makeTask({ description: '描述内容', completionCriteria: ['不应出现'] })
    const summary = getTaskDescriptionSummary(task)
    expect(summary.kind).toBe('description')
    expect(summary.text).toBe('描述内容')
    expect(summary.label).toBe('')

    const long = getTaskDescriptionSummary(makeTask({ description: 'a'.repeat(150) }))
    expect(long.text).toHaveLength(131)
    expect(long.text.endsWith('…')).toBe(true)
  })

  it('描述为空但完成标准非空时明确显示“完成标准：”', () => {
    const summary = getTaskDescriptionSummary(
      makeTask({ description: '   ', completionCriteria: ['标准一', ' 标准二 '] }),
    )
    expect(summary.kind).toBe('criteria')
    expect(summary.label).toBe('完成标准：')
    expect(summary.text).toBe('标准一；标准二')
  })

  it('描述与完成标准都为空时不虚构内容', () => {
    const summary = getTaskDescriptionSummary(
      makeTask({ description: '   ', completionCriteria: ['  ', ''] }),
    )
    expect(summary).toEqual({ kind: 'none', label: '', text: '' })
  })
})

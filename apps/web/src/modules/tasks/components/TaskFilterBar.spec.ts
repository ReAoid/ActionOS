import { mount } from '@vue/test-utils'
import { describe, expect, it } from 'vitest'
import type { GoalListItem } from '../../../shared/api/types'
import { createDefaultTaskFilters } from '../tasksModel'
import TaskFilterBar from './TaskFilterBar.vue'

function makeGoal(overrides: Partial<GoalListItem> = {}): GoalListItem {
  return {
    id: 'goal-1',
    title: '目标一',
    description: '',
    expectedResult: '',
    completionCriteria: [],
    startDate: null,
    dueDate: null,
    priority: 'MEDIUM',
    status: 'ACTIVE',
    createdAt: '2026-12-01T00:00:00.000Z',
    updatedAt: '2026-12-01T00:00:00.000Z',
    deletedAt: null,
    hasPhases: false,
    phaseCount: 0,
    acceptedPhaseCount: 0,
    currentPhase: null,
    taskCount: 0,
    completedTaskCount: 0,
    ...overrides,
  }
}

function mountBar(overrides: Record<string, unknown> = {}) {
  const filters = {
    ...createDefaultTaskFilters(),
    ...((overrides.filters as Record<string, unknown> | undefined) ?? {}),
  }
  return mount(TaskFilterBar, {
    props: {
      ...overrides,
      filters,
      goals: (overrides.goals as GoalListItem[] | undefined) ?? [makeGoal()],
    },
  })
}

describe('TaskFilterBar 筛选栏', () => {
  it('关键词输入同步事件，不在组件内部请求或改写筛选副本', async () => {
    const wrapper = mountBar()
    const input = wrapper.get('#task-keyword')
    expect((input.element as HTMLInputElement).value).toBe('')
    await input.setValue('  报告  ')
    expect(wrapper.emitted('keyword-change')).toEqual([['  报告  ']])
    expect(wrapper.emitted('clear')).toBeUndefined()
  })

  it('所属目标、生命周期、优先级、安排日期选择后立即触发事件', async () => {
    const wrapper = mountBar({
      filters: { goalId: 'goal-1' },
      goals: [
        makeGoal(),
        makeGoal({ id: 'goal-2', title: '已删除目标', deletedAt: '2026-12-20T00:00:00.000Z' }),
      ],
    })
    await wrapper.get('#task-goal-filter').setValue('goal-2')
    await wrapper.get('#task-status-filter').setValue('IN_PROGRESS')
    await wrapper.get('#task-priority-filter').setValue('HIGH')
    await wrapper.get('#task-date-filter').setValue('2026-12-22')

    expect(wrapper.emitted('goal-change')).toEqual([['goal-2']])
    expect(wrapper.emitted('status-change')).toEqual([['IN_PROGRESS']])
    expect(wrapper.emitted('priority-change')).toEqual([['HIGH']])
    expect(wrapper.emitted('planned-date-change')).toEqual([['2026-12-22']])
    expect(wrapper.text()).toContain('已删除目标（已删除）')
  })

  it('两个包含条件独立触发布尔事件', async () => {
    const wrapper = mountBar()
    const checkboxes = wrapper.findAll('input[type="checkbox"]')
    expect(checkboxes).toHaveLength(2)
    await checkboxes[0]!.setValue(true)
    await checkboxes[1]!.setValue(true)
    expect(wrapper.emitted('include-removed-change')).toEqual([[true]])
    expect(wrapper.emitted('include-deleted-change')).toEqual([[true]])
  })

  it('清除筛选只在存在有效筛选时出现，点击后触发 clear', async () => {
    const blank = mountBar({ filters: { keyword: '   ' } })
    expect(blank.find('.clear-button').exists()).toBe(false)

    const active = mountBar({
      filters: { keyword: '任务', includeDeleted: true },
    })
    expect(active.find('.clear-button').exists()).toBe(true)
    await active.get('.clear-button').trigger('click')
    expect(active.emitted('clear')).toEqual([[]])
  })

  it('所有输入都有正确关联的 label', () => {
    const wrapper = mountBar()
    expect(wrapper.get('label[for="task-keyword"]').text()).toBe('关键词')
    expect(wrapper.get('label[for="task-goal-filter"]').text()).toBe('所属目标')
    expect(wrapper.get('label[for="task-status-filter"]').text()).toBe('生命周期')
    expect(wrapper.get('label[for="task-priority-filter"]').text()).toBe('优先级')
    expect(wrapper.get('label[for="task-date-filter"]').text()).toBe('安排日期')
    expect(wrapper.find('#task-keyword').exists()).toBe(true)
    expect(wrapper.find('#task-goal-filter').exists()).toBe(true)
    expect(wrapper.find('#task-status-filter').exists()).toBe(true)
    expect(wrapper.find('#task-priority-filter').exists()).toBe(true)
    expect(wrapper.find('#task-date-filter').exists()).toBe(true)
    const checkboxLabels = wrapper.findAll('.checkbox')
    expect(checkboxLabels.map((label) => label.text())).toEqual(['包含已移出计划', '包含已软删除'])
    for (const label of checkboxLabels) {
      expect(label.find('input[type="checkbox"]').exists()).toBe(true)
    }
  })

  it('折叠筛选按钮具有 aria-expanded 与 aria-controls，并控制详情区域展开状态', async () => {
    const wrapper = mountBar({ filters: { status: 'TODO', includeRemoved: true } })
    const toggle = wrapper.get('.filter-toggle')
    const details = wrapper.get('#task-filter-details')
    expect(toggle.attributes('aria-expanded')).toBe('false')
    expect(toggle.attributes('aria-controls')).toBe('task-filter-details')
    expect(details.classes()).not.toContain('is-expanded')
    expect(toggle.text()).toContain('更多筛选')
    expect(toggle.text()).toContain('2')
    expect(wrapper.get('.filter-summary-mobile').text()).toContain('生命周期：待执行')
    expect(wrapper.get('.filter-summary-mobile').text()).toContain('包含已移出计划')

    await toggle.trigger('click')
    expect(toggle.attributes('aria-expanded')).toBe('true')
    expect(details.classes()).toContain('is-expanded')
    expect(toggle.text()).toContain('收起筛选')
    expect(wrapper.find('.filter-summary-mobile').exists()).toBe(false)
  })

  it('目标选项加载失败时显示错误和独立重试入口，不静默伪装完整', async () => {
    const wrapper = mountBar({
      goals: [],
      goalsError: '无法连接本地 Action OS 服务。',
    })
    expect(wrapper.get('.goal-filter-error').text()).toContain('目标选项加载失败：无法连接本地 Action OS 服务。')
    const retry = wrapper.get('.goal-filter-error button')
    expect(retry.text()).toBe('重试加载目标')
    await retry.trigger('click')
    expect(wrapper.emitted('retry-goals')).toEqual([[]])
  })

  it('目标选项加载中与超过 200 个目标时显示准确说明', () => {
    const loading = mountBar({ goalsLoading: true })
    expect(loading.text()).toContain('正在加载目标选项…')

    const truncated = mountBar({
      goalsTotal: 250,
      goals: Array.from({ length: 200 }, (_, index) =>
        makeGoal({ id: `goal-${index}`, title: `目标 ${index}` }),
      ),
    })
    expect(truncated.text()).toContain('当前仅加载前 200 个目标，部分目标可能未显示。')
  })

  it('当前筛选目标不在已加载选项中时保留可识别的选项，不伪装成全部目标', () => {
    const wrapper = mountBar({
      filters: { goalId: 'goal-missing' },
      goals: [],
      goalsError: '加载失败',
    })
    const select = wrapper.get('#task-goal-filter')
    expect((select.element as HTMLSelectElement).value).toBe('goal-missing')
    expect(select.text()).toContain('当前筛选目标（选项未加载）')
  })
})

import { mount } from '@vue/test-utils'
import { describe, expect, it } from 'vitest'
import type { GoalListItem } from '../../../shared/api/types'
import { GOAL_GROUP_KEYS, type GoalGroupKey } from '../overviewModel'
import type { GoalGroupState } from '../useOverviewData'
import OverviewGoalList from './OverviewGoalList.vue'

const RouterLinkStub = {
  props: ['to'],
  template: '<a :href="typeof to === \'string\' ? to : undefined"><slot /></a>',
}

function makeGoal(id: string, title = `目标 ${id}`): GoalListItem {
  return {
    id,
    title,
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
  }
}

function makeGroup(status: GoalGroupKey, overrides: Partial<GoalGroupState> = {}): GoalGroupState {
  return {
    status,
    items: [],
    total: 0,
    totalPages: 1,
    page: 1,
    pageSize: 2,
    loading: false,
    loadingMore: false,
    error: '',
    loadMoreError: '',
    ...overrides,
  }
}

function makeGroups(overrides: Partial<Record<GoalGroupKey, Partial<GoalGroupState>>> = {}) {
  return Object.fromEntries(
    GOAL_GROUP_KEYS.map((status) => [status, makeGroup(status, overrides[status] ?? {})]),
  ) as Record<GoalGroupKey, GoalGroupState>
}

function mountList(goalGroups: Record<GoalGroupKey, GoalGroupState>) {
  return mount(OverviewGoalList, {
    props: { goalGroups, phaseStates: {}, expandedGoalIds: [] },
    global: { stubs: { RouterLink: RouterLinkStub } },
  })
}

describe('OverviewGoalList 显示更多', () => {
  it('每个分组都有显示更多按钮，展示剩余数量与准确范围，并发出分组事件', async () => {
    const goalGroups = makeGroups({
      ACTIVE: { items: [makeGoal('a-1')], total: 3, totalPages: 3, pageSize: 1 },
      PENDING_ACCEPTANCE: { items: [makeGoal('p-1')], total: 2, totalPages: 2, pageSize: 1 },
      ON_HOLD: { items: [makeGoal('h-1')], total: 4, totalPages: 4, pageSize: 1 },
    })
    const wrapper = mountList(goalGroups)

    const activeButton = wrapper.get('[data-testid="goal-group-load-more-ACTIVE"]')
    expect(activeButton.text()).toContain('显示更多（剩余 2 个）')
    expect(wrapper.get('[data-testid="goal-group-load-more-PENDING_ACCEPTANCE"]').text()).toContain(
      '显示更多（剩余 1 个）',
    )
    expect(wrapper.get('[data-testid="goal-group-load-more-ON_HOLD"]').text()).toContain('显示更多（剩余 3 个）')

    const activeGroup = wrapper.get('[data-goal-group="ACTIVE"]')
    expect(activeGroup.text()).toContain('已加载第 1 页，共 3 页 · 1 / 3 个')

    await activeButton.trigger('click')
    await wrapper.get('[data-testid="goal-group-load-more-ON_HOLD"]').trigger('click')
    expect(wrapper.emitted('loadMoreGroup')).toEqual([['ACTIVE'], ['ON_HOLD']])
  })

  it('加载更多中禁用按钮并说明状态；全部页加载完成后按钮消失，范围包含已加载页区间', () => {
    const loading = mountList(
      makeGroups({
        ACTIVE: { items: [makeGoal('a-1'), makeGoal('a-2')], total: 3, totalPages: 2, loadingMore: true },
      }),
    )
    const loadingButton = loading.get('[data-testid="goal-group-load-more-ACTIVE"]')
    expect(loadingButton.attributes('disabled')).toBeDefined()
    expect(loadingButton.attributes('aria-busy')).toBe('true')
    expect(loadingButton.text()).toContain('正在加载更多')
    expect(loadingButton.text()).not.toContain('显示更多')

    const complete = mountList(
      makeGroups({
        ACTIVE: {
          items: [makeGoal('a-1'), makeGoal('a-2'), makeGoal('a-3')],
          total: 3,
          totalPages: 2,
          page: 2,
        },
      }),
    )
    expect(complete.find('[data-testid="goal-group-load-more-ACTIVE"]').exists()).toBe(false)
    expect(complete.get('[data-goal-group="ACTIVE"]').text()).toContain(
      '已加载第 1–2 页，共 2 页 · 3 / 3 个',
    )
  })

  it('加载更多失败时保留已加载卡片与范围，并提供可重试错误', async () => {
    const wrapper = mountList(
      makeGroups({
        ACTIVE: {
          items: [makeGoal('a-1'), makeGoal('a-2')],
          total: 5,
          totalPages: 3,
          loadMoreError: '后续页网络失败',
        },
      }),
    )

    const activeGroup = wrapper.get('[data-goal-group="ACTIVE"]')
    expect(activeGroup.findAll('[data-goal-card]')).toHaveLength(2)
    expect(activeGroup.text()).toContain('已加载第 1 页，共 3 页 · 2 / 5 个')
    expect(activeGroup.get('.group-more-error').attributes('role')).toBe('alert')
    expect(activeGroup.get('.group-more-error').text()).toContain('后续页网络失败')
    expect(activeGroup.get('.group-more-error').text()).toContain('2 / 共 5 个仍保留')
    expect(wrapper.find('[data-testid="goal-group-load-more-ACTIVE"]').exists()).toBe(false)

    await wrapper.get('[data-testid="goal-group-load-more-retry-ACTIVE"]').trigger('click')
    expect(wrapper.emitted('loadMoreGroup')).toEqual([['ACTIVE']])
  })
})

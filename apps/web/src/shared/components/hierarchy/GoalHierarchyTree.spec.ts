import { h } from 'vue'
import { mount } from '@vue/test-utils'
import { describe, expect, it } from 'vitest'
import GoalHierarchyTree from './GoalHierarchyTree.vue'
import type { HierarchyPhase, HierarchyTask } from './hierarchyModel'

const RouterLinkStub = {
  props: ['to'],
  template: '<a :data-to="typeof to === \'string\' ? to : JSON.stringify(to)"><slot /></a>',
}

function makePhase(overrides: Partial<HierarchyPhase> & Pick<HierarchyPhase, 'id' | 'sequence'>): HierarchyPhase {
  const base: HierarchyPhase = {
    id: overrides.id,
    goalId: 'goal-1',
    name: `阶段 ${overrides.sequence}`,
    description: '',
    expectedResult: '',
    acceptanceCriteria: [],
    requiredEvidence: [],
    sequence: overrides.sequence,
    startDate: null,
    dueDate: null,
    status: 'NOT_STARTED',
    statusBeforeHold: null,
    createdAt: '2026-12-22T00:00:00.000Z',
    updatedAt: '2026-12-22T00:00:00.000Z',
    removedFromPlanAt: null,
    deletedAt: null,
    progress: { completedTasks: 0, totalTasks: 0 },
    latestAcceptance: null,
  }
  return { ...base, ...overrides }
}

function makeTask(overrides: Partial<HierarchyTask> & Pick<HierarchyTask, 'id' | 'phaseId'>): HierarchyTask {
  const base: HierarchyTask = {
    id: overrides.id,
    goalId: 'goal-1',
    phaseId: overrides.phaseId,
    title: `任务 ${overrides.id}`,
    description: '',
    completionCriteria: [],
    execution30: '',
    execution60: '',
    execution100: '',
    plannedDate: null,
    plannedTime: null,
    estimatedDuration: null,
    priority: 'MEDIUM',
    status: 'TODO',
    createdAt: '2026-12-22T00:00:00.000Z',
    updatedAt: '2026-12-22T00:00:00.000Z',
    removedFromPlanAt: null,
    deletedAt: null,
    phaseName: null,
    dependencyCount: 0,
  }
  return { ...base, ...overrides }
}

function makeFixtures() {
  const phases = [
    makePhase({
      id: 'phase-1',
      sequence: 1,
      name: 'Java 基础',
      expectedResult: '掌握基础语法',
      status: 'ACTIVE',
      progress: { completedTasks: 1, totalTasks: 2 },
    }),
    makePhase({ id: 'phase-2', sequence: 2, name: '项目实战', status: 'NOT_STARTED' }),
  ]
  const tasks = [
    makeTask({
      id: 'task-1',
      phaseId: 'phase-1',
      phaseName: 'Java 基础',
      title: '完成语法练习',
      description: '完成第一章的核心练习并整理错题。',
      status: 'COMPLETED',
      priority: 'HIGH',
      plannedDate: '2026-12-22',
      plannedTime: '09:30',
      dependencyCount: 99,
    }),
    makeTask({
      id: 'task-2',
      phaseId: 'phase-1',
      phaseName: 'Java 基础',
      title: '整理笔记',
      status: 'IN_PROGRESS',
    }),
    makeTask({ id: 'task-3', phaseId: null, title: '独立任务' }),
    makeTask({
      id: 'task-4',
      phaseId: 'phase-deleted',
      phaseName: '已删除阶段',
      title: '孤儿任务',
    }),
  ]
  return { phases, tasks }
}

function mountTree(options: {
  phases?: HierarchyPhase[]
  tasks?: HierarchyTask[]
  goalId?: string
  slots?: Record<string, unknown>
} = {}) {
  const { phases = [], tasks = [] } = options
  return mount(GoalHierarchyTree, {
    props: {
      goalId: options.goalId ?? 'goal-1',
      phases,
      tasks,
    },
    slots: options.slots as never,
    global: { stubs: { RouterLink: RouterLinkStub } },
  })
}

describe('GoalHierarchyTree', () => {
  it('renders phase groups, task rows and explicit phase names in server order', () => {
    const { phases, tasks } = makeFixtures()
    const wrapper = mountTree({ phases, tasks })

    const phaseNodes = wrapper.findAll('[data-testid="phase-node"]')
    expect(phaseNodes).toHaveLength(2)
    expect(phaseNodes[0]!.text()).toContain('Java 基础')
    expect(phaseNodes[1]!.text()).toContain('项目实战')

    const phaseLinks = wrapper.findAll('a.phase-name')
    expect(phaseLinks.map((link) => link.attributes('data-to'))).toEqual([
      '/goals/goal-1/phases/phase-1',
      '/goals/goal-1/phases/phase-2',
    ])

    const phaseOneTasks = phaseNodes[0]!.findAll('[data-testid="task-node"]')
    expect(phaseOneTasks.map((node) => node.attributes('data-task-id'))).toEqual(['task-1', 'task-2'])
    expect(phaseOneTasks[0]!.text()).toContain('完成语法练习')
    expect(phaseOneTasks[0]!.text()).toContain('所属阶段：Java 基础')
    expect(phaseOneTasks[0]!.text()).toContain('优先级：高')
    expect(phaseOneTasks[0]!.text()).toContain('计划：12月22日 09:30')
    expect(phaseOneTasks[0]!.find('a.task-title-link').attributes('data-to')).toBe('/tasks/task-1')
    expect(phaseOneTasks[0]!.find('a.task-view-link').attributes('data-to')).toBe('/tasks/task-1')
    expect(phaseNodes[1]!.findAll('[data-testid="task-node"]')).toHaveLength(0)
  })

  it('expands all phases by default and toggles a single phase with aria attributes', async () => {
    const { phases, tasks } = makeFixtures()
    const wrapper = mountTree({ phases, tasks })

    const toggle = wrapper.get('button[aria-label="折叠阶段：Java 基础"]')
    expect(toggle.attributes('aria-expanded')).toBe('true')
    const panelId = toggle.attributes('aria-controls')
    expect(panelId).toBe('phase-panel-phase-1')
    expect(wrapper.get(`#${panelId}`).isVisible()).toBe(true)

    await toggle.trigger('click')

    const collapsedToggle = wrapper.get('button[aria-label="展开阶段：Java 基础"]')
    expect(collapsedToggle.attributes('aria-expanded')).toBe('false')
    expect(collapsedToggle.attributes('aria-controls')).toBe(panelId)
    expect(wrapper.get(`#${panelId}`).attributes('style')).toContain('display: none')
    expect(wrapper.get(`#${panelId}`).text()).toContain('完成语法练习')

    await collapsedToggle.trigger('click')
    expect(wrapper.get('button[aria-label="折叠阶段：Java 基础"]').attributes('aria-expanded')).toBe('true')
    expect(wrapper.get(`#${panelId}`).attributes('style') ?? '').not.toContain('display: none')
  })

  it('supports collapse all and expand all', async () => {
    const { phases, tasks } = makeFixtures()
    const wrapper = mountTree({ phases, tasks })

    const toolbar = wrapper.get('[role="group"][aria-label="阶段展开与折叠"]')
    const collapseAllButton = toolbar.findAll('button').find((button) => button.text() === '折叠全部')!
    await collapseAllButton.trigger('click')

    expect(wrapper.findAll('.phase-toggle').every((button) => button.attributes('aria-expanded') === 'false')).toBe(true)
    expect(wrapper.find('#phase-panel-phase-1').attributes('style')).toContain('display: none')
    expect(wrapper.find('#phase-panel-phase-2').attributes('style')).toContain('display: none')

    const expandAllButton = toolbar.findAll('button').find((button) => button.text() === '展开全部')!
    await expandAllButton.trigger('click')
    expect(wrapper.findAll('.phase-toggle').every((button) => button.attributes('aria-expanded') === 'true')).toBe(true)
  })

  it('keeps phase actions visible and usable when a phase is collapsed', async () => {
    const { phases, tasks } = makeFixtures()
    const wrapper = mountTree({
      phases,
      tasks,
      slots: {
        'phase-actions': (slotProps: { phase: HierarchyPhase }) =>
          h('button', { class: 'slot-action' }, `${slotProps.phase.name} 操作`),
      },
    })

    const actionButtons = wrapper.findAll('.slot-action')
    expect(actionButtons).toHaveLength(2)
    expect(actionButtons[0]!.text()).toBe('Java 基础 操作')

    await wrapper.get('button[aria-label="折叠阶段：Java 基础"]').trigger('click')
    expect(wrapper.findAll('.slot-action')[0]!.isVisible()).toBe(true)
  })

  it('shows an explicit empty state for phases without tasks', () => {
    const { phases, tasks } = makeFixtures()
    const wrapper = mountTree({ phases, tasks })

    const secondPhase = wrapper.findAll('[data-testid="phase-node"]')[1]!
    expect(secondPhase.text()).toContain('该阶段还没有任务。请在 Working Plan 中添加任务并正式提交。')
  })

  it('renders unphased and orphan task groups separately', () => {
    const { phases, tasks } = makeFixtures()
    const wrapper = mountTree({ phases, tasks })

    const unphased = wrapper.get('[data-testid="unphased-group"]')
    expect(unphased.text()).toContain('无阶段任务')
    expect(unphased.text()).toContain('这些任务直接归属于目标，不属于任何阶段。')
    expect(unphased.find('[data-task-id="task-3"]').exists()).toBe(true)

    const orphan = wrapper.get('[data-testid="orphan-group"]')
    expect(orphan.text()).toContain('未归入当前阶段的任务')
    expect(orphan.text()).toContain('这些任务引用的所属阶段已不在当前有效阶段列表中，可能已被移出、取消或软删除。')
    expect(orphan.find('[data-task-id="task-4"]').exists()).toBe(true)
    expect(orphan.text()).toContain('原所属阶段：已删除阶段')
    expect(orphan.text()).not.toContain('所属阶段：原所属阶段：')
    expect(orphan.find('[data-to*="/phases/phase-deleted"]').exists()).toBe(false)
  })

  it('keeps the default phase label prefix and avoids duplicated prefixes for orphan tasks', () => {
    const { phases } = makeFixtures()
    const tasks = [
      makeTask({ id: 'task-normal', phaseId: 'phase-1', phaseName: 'Java 基础', title: '正常任务' }),
      makeTask({ id: 'task-unphased', phaseId: null, title: '无阶段任务' }),
      makeTask({ id: 'task-orphan', phaseId: 'phase-gone', phaseName: '旧阶段', title: '孤儿任务' }),
      makeTask({ id: 'task-orphan-unknown', phaseId: 'phase-gone-2', phaseName: null, title: '未知阶段孤儿' }),
    ]
    const wrapper = mountTree({ phases, tasks })
    const metaTexts = (taskId: string) =>
      wrapper.get(`[data-task-id="${taskId}"]`).findAll('.task-meta-item').map((item) => item.text())

    expect(metaTexts('task-normal')).toContain('所属阶段：Java 基础')
    expect(metaTexts('task-unphased')).toContain('所属阶段：无阶段')
    expect(metaTexts('task-orphan')).toContain('原所属阶段：旧阶段')
    expect(metaTexts('task-orphan-unknown')).toContain('原所属阶段：未知')
    expect(metaTexts('task-orphan')).not.toContain('所属阶段：原所属阶段：旧阶段')
    expect(wrapper.text()).not.toContain('所属阶段：原所属阶段：')
  })

  it('handles a goal without phases and an entirely empty goal', () => {
    const unphasedGoal = mountTree({
      phases: [],
      tasks: [makeTask({ id: 'task-a', phaseId: null })],
    })
    expect(unphasedGoal.find('[data-testid="phase-node"]').exists()).toBe(false)
    expect(unphasedGoal.text()).toContain('这是一个无阶段目标。')
    expect(unphasedGoal.get('[data-testid="unphased-group"]').text()).toContain('task-a')
    expect(unphasedGoal.text()).toContain('按正式阶段顺序展示，不表示显式依赖关系。')
    expect(unphasedGoal.text()).toContain('同一阶段内的任务并行推进，不表示先后顺序。')

    const emptyGoal = mountTree({ phases: [], tasks: [] })
    expect(emptyGoal.text()).toContain('还没有当前计划任务')
    expect(emptyGoal.find('a.btn-primary').attributes('data-to')).toBe('/goals/goal-1/plan')
  })

  it('does not render dependencyCount, execution modes or dependency arrows', () => {
    const { phases, tasks } = makeFixtures()
    const wrapper = mountTree({ phases, tasks })

    const text = wrapper.text()
    expect(text).not.toContain('99')
    expect(text).not.toContain('依赖数量')
    expect(text).not.toContain('daily')
    expect(text).not.toContain('weekly')
    expect(text).not.toContain('每日')
    expect(text).not.toContain('每周')
    expect(wrapper.find('.dependency-arrow').exists()).toBe(false)
    expect(wrapper.find('[data-testid="task-node"]').attributes('dependencycount')).toBeUndefined()
  })

  it('prunes collapsed state when a phase disappears and resets when goal changes', async () => {
    const { phases, tasks } = makeFixtures()
    const wrapper = mountTree({ phases, tasks })

    await wrapper.get('button[aria-label="折叠阶段：Java 基础"]').trigger('click')
    await wrapper.get('button[aria-label="折叠阶段：项目实战"]').trigger('click')
    expect(wrapper.find('button[aria-label="展开阶段：Java 基础"]').exists()).toBe(true)

    await wrapper.setProps({ phases: [phases[0]!] })
    expect(wrapper.find('button[aria-label="展开阶段：Java 基础"]').exists()).toBe(true)

    await wrapper.setProps({ phases: [phases[0]!, phases[1]!] })
    expect(wrapper.find('button[aria-label="折叠阶段：项目实战"]').exists()).toBe(true)

    await wrapper.setProps({ goalId: 'goal-2' })
    expect(wrapper.find('button[aria-label="折叠阶段：Java 基础"]').exists()).toBe(true)
  })
})

import { mount } from '@vue/test-utils'
import { describe, expect, it } from 'vitest'
import type { TaskListItem } from '../../../shared/api/types'
import TaskListItemRow from './TaskListItem.vue'

const RouterLinkStub = {
  props: ['to'],
  template: '<a :href="typeof to === \'string\' ? to : undefined"><slot /></a>',
}

function makeTask(overrides: Partial<TaskListItem> = {}): TaskListItem {
  return {
    id: 'task-1',
    goalId: 'goal-1',
    phaseId: 'phase-1',
    title: '完成任务一',
    description: '这是任务描述。',
    completionCriteria: ['完成标准一'],
    execution30: '30',
    execution60: '60',
    execution100: '100',
    plannedDate: '2026-12-22',
    plannedTime: '09:00',
    estimatedDuration: 45,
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

function mountRow(task: TaskListItem, props: Record<string, unknown> = {}) {
  return mount(TaskListItemRow, {
    props: { task, ...props },
    global: {
      stubs: { RouterLink: RouterLinkStub },
    },
  })
}

describe('TaskListItem 任务列表行', () => {
  it('展示正常任务的核心信息与导航链接', () => {
    const task = makeTask()
    const wrapper = mountRow(task)
    expect(wrapper.get('h3').text()).toBe('完成任务一')
    expect(wrapper.get('h3 a').attributes('href')).toBe('/tasks/task-1')
    expect(wrapper.text()).toContain('待执行')
    expect(wrapper.text()).toContain('中优先级')
    expect(wrapper.text()).toContain('12月22日 09:00')
    expect(wrapper.text()).toContain('预计 45 分钟')
    expect(wrapper.get('[data-testid="task-goal-link"]').attributes('href')).toBe('/goals/goal-1')
    expect(wrapper.get('[data-testid="task-phase-link"]').attributes('href')).toBe(
      '/goals/goal-1/phases/phase-1',
    )
    expect(wrapper.text()).toContain('这是任务描述。')
    expect(wrapper.text()).toContain('暂无最近执行记录')
    const links = wrapper.findAll('a').map((link) => link.text().trim())
    expect(links).toContain('查看任务')
    expect(wrapper.text()).not.toContain(task.id)
  })

  it.each([
    ['TODO', '待执行'],
    ['IN_PROGRESS', '进行中'],
    ['PAUSED', '已暂停'],
    ['COMPLETED', '已完成'],
    ['CANCELLED', '已取消'],
  ] as const)('生命周期状态 %s 显示真实标签 %s', (status, label) => {
    const wrapper = mountRow(makeTask({ status }))
    expect(wrapper.text()).toContain(label)
  })

  it('已移出计划、已软删除及两者同时存在时独立展示 badge', () => {
    const removed = mountRow(makeTask({ removedFromPlanAt: '2026-12-21T00:00:00.000Z' }))
    expect(removed.text()).toContain('已移出当前计划')
    expect(removed.text()).not.toContain('已软删除 · 可恢复')
    expect(removed.findAll('button')).toHaveLength(0)

    const deleted = mountRow(makeTask({ deletedAt: '2026-12-21T00:00:00.000Z' }))
    expect(deleted.text()).toContain('已软删除 · 可恢复')
    expect(deleted.text()).not.toContain('已移出当前计划')
    expect(deleted.get('button').text()).toContain('恢复任务')

    const both = mountRow(
      makeTask({
        removedFromPlanAt: '2026-12-21T00:00:00.000Z',
        deletedAt: '2026-12-22T00:00:00.000Z',
      }),
    )
    expect(both.text()).toContain('已移出当前计划')
    expect(both.text()).toContain('已软删除 · 可恢复')
    expect(both.get('button').text()).toContain('恢复任务')
  })

  it('目标可用时生成目标链接，不可用时降级为文本且不生成坏链', () => {
    const available = mountRow(makeTask())
    expect(available.get('[data-testid="task-goal-link"]').attributes('href')).toBe('/goals/goal-1')

    const unavailable = mountRow(
      makeTask({ goalTitle: '旧目标', goalAvailable: false, phaseAvailable: true }),
    )
    expect(unavailable.find('[data-testid="task-goal-link"]').exists()).toBe(false)
    const goalText = unavailable.get('[data-testid="task-goal-unavailable"]')
    expect(goalText.text()).toContain('旧目标')
    expect(goalText.text()).toContain('目标不可用')
    expect(unavailable.find('[data-testid="task-phase-link"]').exists()).toBe(false)
    expect(unavailable.get('[data-testid="task-phase-text"]').text()).toContain('所属阶段不可访问')
    expect(unavailable.get('h3 a').attributes('href')).toBe('/tasks/task-1')
  })

  it('目标名称缺失且不可用时显示准确降级文案', () => {
    const wrapper = mountRow(
      makeTask({ goalTitle: null, goalAvailable: false, phaseAvailable: false }),
    )
    const goalText = wrapper.get('[data-testid="task-goal-unavailable"]')
    expect(goalText.text()).toContain('目标不可用')
    expect(goalText.text()).not.toContain('目标不可用 · 目标不可用')
  })

  it('阶段可用时生成阶段链接；阶段不可用或无阶段时降级', () => {
    const available = mountRow(makeTask())
    expect(available.get('[data-testid="task-phase-link"]').attributes('href')).toBe(
      '/goals/goal-1/phases/phase-1',
    )

    const deletedPhase = mountRow(
      makeTask({ phaseName: '旧阶段', phaseAvailable: false }),
    )
    expect(deletedPhase.find('[data-testid="task-phase-link"]').exists()).toBe(false)
    const phaseText = deletedPhase.get('[data-testid="task-phase-text"]')
    expect(phaseText.text()).toContain('旧阶段')
    expect(phaseText.text()).toContain('所属阶段不可访问')

    const missingPhase = mountRow(
      makeTask({ phaseName: null, phaseAvailable: false }),
    )
    expect(missingPhase.get('[data-testid="task-phase-text"]').text()).toContain('阶段不可用')

    const noPhase = mountRow(
      makeTask({ phaseId: null, phaseName: null, phaseAvailable: null }),
    )
    expect(noPhase.find('[data-testid="task-phase-link"]').exists()).toBe(false)
    expect(noPhase.get('[data-testid="task-phase-text"]').text()).toContain('无阶段')
    expect(noPhase.text()).not.toContain('所属阶段不可访问')
  })

  it('描述摘要与完成标准摘要明确区分，两者都为空时不虚构内容', () => {
    const description = mountRow(makeTask({ description: '任务描述', completionCriteria: ['标准'] }))
    expect(description.get('.task-summary').text()).toBe('任务描述')
    expect(description.text()).not.toContain('完成标准：')

    const criteria = mountRow(makeTask({ description: '  ', completionCriteria: ['标准一', '标准二'] }))
    const criteriaText = criteria.get('.task-summary').text()
    expect(criteriaText).toContain('完成标准：')
    expect(criteriaText).toContain('标准一；标准二')

    const empty = mountRow(makeTask({ description: '', completionCriteria: [] }))
    expect(empty.find('.task-summary').exists()).toBe(false)
  })

  it('最近执行记录为空时显示暂无最近执行记录', () => {
    const wrapper = mountRow(makeTask({ latestExecution: null }))
    expect(wrapper.get('[data-testid="task-latest-execution"]').text()).toContain('暂无最近执行记录')
    expect(wrapper.text()).not.toContain('不代表任务完成')
  })

  it('PENDING 最近执行记录显示待确认真实语义', () => {
    const wrapper = mountRow(
      makeTask({
        latestExecution: {
          id: 'record-1',
          status: 'PENDING',
          result: null,
          recordDate: '2026-12-22',
        },
      }),
    )
    const block = wrapper.get('[data-testid="task-latest-execution"]')
    expect(block.text()).toContain('最近执行记录（单条）')
    expect(block.text()).toContain('尚未留下结果')
    expect(block.text()).toContain('待确认')
    expect(block.text()).toContain('12月22日')
    expect(block.text()).toContain('不代表任务完成')
  })

  it.each([
    [0, '0%'],
    [30, '30%'],
    [60, '60%'],
    [100, '100%'],
    ['NOT_EXECUTED', '未执行'],
  ] as const)('已确认执行结果 %s 显示真实标签 %s 且不把 100%% 显示为任务完成', (result, label) => {
    const wrapper = mountRow(
      makeTask({
        status: 'IN_PROGRESS',
        latestExecution: {
          id: 'record-1',
          status: 'CONFIRMED',
          result,
          recordDate: '2026-12-22',
        },
      }),
    )
    const block = wrapper.get('[data-testid="task-latest-execution"]')
    expect(block.text()).toContain(label)
    expect(block.text()).toContain('已确认')
    expect(block.text()).toContain('12月22日')
    expect(block.text()).toContain('不代表任务完成')
    expect(wrapper.text()).toContain('进行中')
    expect(wrapper.text()).not.toContain('任务完成度')
    expect(wrapper.find('.progress-track').exists()).toBe(false)
  })

  it('恢复操作触发 restore 事件并传递任务', async () => {
    const task = makeTask({ deletedAt: '2026-12-21T00:00:00.000Z' })
    const wrapper = mountRow(task)
    await wrapper.get('button').trigger('click')
    expect(wrapper.emitted('restore')).toEqual([[task]])
  })

  it('恢复 loading 时禁用按钮并显示加载状态', () => {
    const wrapper = mountRow(makeTask({ deletedAt: '2026-12-21T00:00:00.000Z' }), {
      restoring: true,
    })
    const button = wrapper.get('button')
    expect(button.attributes('disabled')).toBeDefined()
    expect(button.attributes('aria-busy')).toBe('true')
    expect(button.text()).toContain('正在恢复…')
  })

  it('长文本不会破坏列表行结构，且不展示内部任务 ID', () => {
    const wrapper = mountRow(
      makeTask({
        id: 'task-internal-id-1234567890',
        title: '超长标题'.repeat(60),
        goalTitle: '超长目标'.repeat(50),
        phaseName: '超长阶段'.repeat(50),
        description: '超长描述'.repeat(100),
      }),
    )
    expect(wrapper.findAll('article')).toHaveLength(1)
    expect(wrapper.findAll('h3')).toHaveLength(1)
    expect(wrapper.get('.task-summary').text().endsWith('…')).toBe(true)
    expect(wrapper.text()).not.toContain('task-internal-id-1234567890')
  })

  it('不提供任务生命周期快捷操作或批量操作', () => {
    const wrapper = mountRow(makeTask({ status: 'IN_PROGRESS' }))
    expect(wrapper.findAll('button')).toHaveLength(0)
    expect(wrapper.findAll('input[type="checkbox"]')).toHaveLength(0)
    for (const forbidden of ['开始执行', '暂停', '确认整体完成', '取消任务', '批量']) {
      expect(wrapper.text()).not.toContain(forbidden)
    }
  })
})

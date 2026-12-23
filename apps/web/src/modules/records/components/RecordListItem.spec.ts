import { mount } from '@vue/test-utils'
import { describe, expect, it } from 'vitest'
import type { ExecutionRecordItem } from '../../../shared/api/types'
import RecordListItem from './RecordListItem.vue'

const RouterLinkStub = {
  props: ['to'],
  template: '<a :href="typeof to === \'string\' ? to : undefined"><slot /></a>',
}

function makeRecord(overrides: Partial<ExecutionRecordItem> = {}): ExecutionRecordItem {
  return {
    id: 'record-1',
    taskId: 'task-1',
    planVersionId: 'version-1',
    plannedDate: '2026-12-21',
    actualDate: null,
    recordDate: '2026-12-21',
    result: null,
    actualContent: null,
    blocker: null,
    note: null,
    status: 'PENDING',
    taskSnapshot: {
      id: 'task-1', goalId: 'goal-1', phaseId: 'phase-1', title: '快照任务', description: '',
      completionCriteria: ['快照标准'], execution30: '30', execution60: '60', execution100: '100',
    },
    source: 'PLANNED',
    createdAt: '2026-12-20T00:00:00.000Z',
    updatedAt: '2026-12-20T00:00:00.000Z',
    deletedAt: null,
    taskTitle: '任务一',
    taskStatus: 'IN_PROGRESS',
    taskPriority: 'HIGH',
    taskExecution30: '30', taskExecution60: '60', taskExecution100: '100',
    taskCompletionCriteria: ['当前标准'],
    taskPlannedDate: '2026-12-21', taskPlannedTime: '09:00', taskEstimatedDuration: 30,
    taskRemovedFromPlanAt: null, taskDeletedAt: null,
    goalId: 'goal-1', goalTitle: '目标一', goalStatus: 'ACTIVE', goalAvailable: true,
    phaseId: 'phase-1', phaseName: '阶段一', phaseStatus: 'ACTIVE', phaseSequence: 1, phaseAvailable: true,
    ...overrides,
  }
}

function mountItem(record = makeRecord(), props: Record<string, unknown> = {}) {
  return mount(RecordListItem, {
    props: { record, ...props },
    global: { stubs: { RouterLink: RouterLinkStub } },
  })
}

describe('RecordListItem', () => {
  it('默认不渲染选择列或管理操作，但保留待确认与详情入口', () => {
    const wrapper = mountItem()
    expect(wrapper.find('.record-select').exists()).toBe(false)
    expect(wrapper.find('input[type="checkbox"]').exists()).toBe(false)
    expect(wrapper.text()).toContain('填写执行结果')
    expect(wrapper.text()).toContain('查看记录与反馈')
    expect(wrapper.text()).not.toContain('软删除记录')
    expect(wrapper.text()).not.toContain('恢复记录')
    expect(wrapper.get('.record-task-title').attributes('href')).toBe('/tasks/task-1')
    expect(wrapper.get('[data-testid="record-goal-link"]').attributes('href')).toBe('/goals/goal-1')
    expect(wrapper.get('[data-testid="record-phase-link"]').attributes('href')).toBe('/goals/goal-1/phases/phase-1')
  })

  it('选择列受控渲染 selected 与 selectable，并 emit 完整记录', async () => {
    const record = makeRecord()
    const wrapper = mountItem(record, { showSelect: true, selected: true, selectable: true })
    expect(wrapper.get('.record-card').classes()).toContain('selected')
    const checkbox = wrapper.get('input[type="checkbox"]')
    expect((checkbox.element as HTMLInputElement).checked).toBe(true)
    await checkbox.trigger('change')
    expect(wrapper.emitted('toggle-select')).toEqual([[record]])
    await wrapper.setProps({ selected: false, selectable: false })
    expect((checkbox.element as HTMLInputElement).checked).toBe(false)
    expect(checkbox.attributes('disabled')).toBeDefined()
  })

  it('非 PENDING 或已删除记录显示选择占位而不是可用复选框', () => {
    const confirmed = mountItem(makeRecord({ status: 'CONFIRMED', result: 30 }), { showSelect: true })
    expect(confirmed.find('input[type="checkbox"]').exists()).toBe(false)
    expect(confirmed.find('.select-placeholder').exists()).toBe(true)
    const deleted = mountItem(makeRecord({ deletedAt: '2026-12-22T00:00:00.000Z' }), { showSelect: true })
    expect(deleted.find('input[type="checkbox"]').exists()).toBe(false)
    expect(deleted.text()).not.toContain('填写执行结果')
  })

  it('确认、删除和恢复事件只在父组件处理并携带完整记录', async () => {
    const pending = makeRecord()
    const wrapper = mountItem(pending, { showActions: true })
    await wrapper.get('.record-actions .btn-primary').trigger('click')
    expect(wrapper.emitted('confirm')).toEqual([[pending]])
    await wrapper.get('.danger-text').trigger('click')
    expect(wrapper.emitted('delete')).toEqual([[pending]])

    const deleted = makeRecord({ deletedAt: '2026-12-22T00:00:00.000Z' })
    const restoring = mountItem(deleted, { showActions: true, restoringId: deleted.id })
    const restore = restoring.get('.record-actions button')
    expect(restore.attributes('disabled')).toBeDefined()
    expect(restore.attributes('aria-busy')).toBe('true')
    expect(restore.text()).toContain('正在恢复')
    await restoring.setProps({ restoringId: '' })
    await restore.trigger('click')
    expect(restoring.emitted('restore')).toEqual([[deleted]])
  })

  it.each([
    [null, '尚未确认', '等待你确认执行结果'],
    [0, '0%', '依赖服务不可用'],
    [30, '30%', '完成最小成果'],
    [60, '60%', '完成正常成果'],
    [100, '100%', '完成全部成果'],
    ['NOT_EXECUTED', '未执行', '未填写实际成果描述'],
  ] as const)('结果 %s 使用真实文案并优先展示 0%% blocker', (result, label, content) => {
    const wrapper = mountItem(makeRecord({
      status: result === null ? 'PENDING' : 'CONFIRMED',
      result,
      blocker: '依赖服务不可用',
      actualContent: typeof result === 'number' && result > 0 ? content : null,
    }))
    expect(wrapper.text()).toContain(label)
    expect(wrapper.text()).toContain(content)
    expect(wrapper.text()).toContain('实际内容')
    expect(wrapper.text()).not.toContain('反应内容')
  })

  it('展示日期、来源、任务状态和删除事实', () => {
    const wrapper = mountItem(makeRecord({
      source: 'MANUAL', plannedDate: null, actualDate: '2026-12-20', recordDate: '2026-12-20',
      status: 'CONFIRMED', result: 60, actualContent: '真实成果', deletedAt: '2026-12-22T00:00:00.000Z',
    }))
    expect(wrapper.text()).toContain('手动补录')
    expect(wrapper.text()).toContain('已软删除')
    expect(wrapper.text()).toContain('任务：进行中')
    expect(wrapper.text()).toContain('12月20日')
    expect(wrapper.text()).toContain('不适用')
    expect(wrapper.get('.record-card').classes()).toContain('deleted')
  })

  it('目标不可用时目标与阶段均降级为说明文本，任务链接保留', () => {
    const wrapper = mountItem(makeRecord({ goalAvailable: false, phaseAvailable: false }))
    expect(wrapper.find('[data-testid="record-goal-link"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="record-phase-link"]').exists()).toBe(false)
    expect(wrapper.get('[data-testid="record-goal-unavailable"]').text()).toContain('当前目标不可用')
    expect(wrapper.get('[data-testid="record-phase-text"]').text()).toContain('不可访问')
    expect(wrapper.get('.record-task-title').attributes('href')).toBe('/tasks/task-1')
  })

  it('阶段删除时只降级阶段；无阶段不虚构链接', () => {
    const deleted = mountItem(makeRecord({ phaseAvailable: false }))
    expect(deleted.get('[data-testid="record-goal-link"]').attributes('href')).toBe('/goals/goal-1')
    expect(deleted.find('[data-testid="record-phase-link"]').exists()).toBe(false)
    expect(deleted.get('[data-testid="record-phase-text"]').text()).toContain('阶段一')
    expect(deleted.get('[data-testid="record-phase-text"]').text()).toContain('当前阶段')

    const unphased = mountItem(makeRecord({ phaseId: null, phaseName: null, phaseStatus: null, phaseSequence: null, phaseAvailable: null }))
    expect(unphased.find('[data-testid="record-phase-link"]').exists()).toBe(false)
    expect(unphased.get('[data-testid="record-phase-text"]').text()).toBe('无阶段')
    expect(unphased.text()).not.toContain('不可访问')
  })

  it('长标题与长 blocker 保持单一卡片结构并允许换行', () => {
    const wrapper = mountItem(makeRecord({
      taskTitle: '超长任务'.repeat(80), goalTitle: '超长目标'.repeat(60), phaseName: '超长阶段'.repeat(60),
      status: 'CONFIRMED', result: 0, blocker: '超长受阻原因'.repeat(200),
    }))
    expect(wrapper.findAll('article.record-card')).toHaveLength(1)
    expect(wrapper.get('.record-task-title').text()).toContain('超长任务')
    expect(wrapper.get('.record-date-grid p').text()).toContain('超长受阻原因')
  })
})

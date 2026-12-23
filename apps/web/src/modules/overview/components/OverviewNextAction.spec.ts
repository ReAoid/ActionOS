import { mount } from '@vue/test-utils'
import { describe, expect, it } from 'vitest'
import type { NextActionRecommendation } from '../overviewModel'
import OverviewNextAction from './OverviewNextAction.vue'

const RouterLinkStub = {
  props: ['to'],
  template: '<a :href="typeof to === \'string\' ? to : undefined"><slot /></a>',
}

const recommendation: NextActionRecommendation = {
  taskId: 'task-1',
  taskTitle: '任务一',
  goalId: 'goal-1',
  goalTitle: '目标一',
  goalStatus: 'ACTIVE',
  goalPriority: 'HIGH',
  goalDueDate: null,
  phaseId: 'phase-1',
  phaseName: '阶段一',
  phaseStatus: 'ACTIVE',
  taskStatus: 'TODO',
  taskPriority: 'MEDIUM',
  taskPlannedDate: null,
  taskPlannedTime: null,
  reasons: ['今天有等待确认的执行安排'],
  score: 60,
  source: 'PENDING_RECORD',
}

function mountAction(props: Record<string, unknown> = {}) {
  return mount(OverviewNextAction, {
    props: {
      recommendation,
      availability: { status: 'ready', message: '' },
      allIgnored: false,
      ignoredCount: 0,
      ...props,
    },
    global: { stubs: { RouterLink: RouterLinkStub } },
  })
}

describe('OverviewNextAction 恢复已忽略', () => {
  it('仍有推荐但部分已忽略时也显示恢复按钮，并发出恢复事件', async () => {
    const wrapper = mountAction({ ignoredCount: 2 })

    const restore = wrapper.get('[data-testid="restore-ignored"]')
    expect(restore.text()).toContain('恢复已忽略')
    expect(restore.text()).toContain('2')
    expect(wrapper.get('[data-testid="recommendation-task-title"]').text()).toBe('任务一')

    await restore.trigger('click')
    expect(wrapper.emitted('restoreIgnored')).toEqual([[]])
  })

  it('没有已忽略项时不显示恢复按钮', () => {
    const wrapper = mountAction()
    expect(wrapper.find('[data-testid="restore-ignored"]').exists()).toBe(false)
  })

  it('全部忽略且没有推荐时保留空态与恢复按钮', async () => {
    const wrapper = mountAction({
      recommendation: null,
      allIgnored: true,
      ignoredCount: 1,
    })

    expect(wrapper.get('[data-testid="recommendation-empty"]').text()).toContain('已忽略当前推荐')
    const restore = wrapper.get('[data-testid="restore-ignored"]')
    expect(restore.text()).toContain('恢复已忽略')
    await restore.trigger('click')
    expect(wrapper.emitted('restoreIgnored')).toEqual([[]])
  })
})

import { mount } from '@vue/test-utils'
import { describe, expect, it } from 'vitest'
import type { SummaryCard } from '../overviewModel'
import OverviewSummaryCards from './OverviewSummaryCards.vue'

const RouterLinkStub = {
  props: ['to'],
  template: '<a :href="typeof to === \'string\' ? to : undefined"><slot /></a>',
}

function makeCards(): SummaryCard[] {
  return [
    {
      key: 'pending-items',
      label: '待处理事项',
      value: null,
      hint: '待确认记录 5 · 待验收目标 2（待确认记录为全部 PENDING 执行记录，不按日期过滤；任一来源不可用时不显示合计）',
      loading: false,
      unavailable: true,
      icon: 'records',
    },
    {
      key: 'today-blocked',
      label: '今日 0% 受阻',
      value: 3,
      hint: '今日已确认且成果为 0% 的执行记录（CONFIRMED + result=0）',
      to: '/today',
      loading: false,
      unavailable: false,
      icon: 'blocked',
    },
  ]
}

function mountCards(cards = makeCards()) {
  return mount(OverviewSummaryCards, {
    props: { cards },
    global: { stubs: { RouterLink: RouterLinkStub } },
  })
}

describe('OverviewSummaryCards', () => {
  it('合并卡没有 to 时不渲染跳转链接，仅显示不可用状态与重试入口', async () => {
    const wrapper = mountCards()
    const pending = wrapper.get('[data-summary-card="pending-items"]')

    expect(pending.find('a').exists()).toBe(false)
    expect(pending.get('[data-summary-value="pending-items"]').text()).toBe('—')
    expect(pending.text()).toContain('数据不可用，未以 0 代替。')
    expect(pending.find('svg').exists()).toBe(true)

    await pending.get('.summary-retry').trigger('click')
    expect(wrapper.emitted('retry')).toEqual([['pending-items']])
  })

  it('今日 0% 受阻卡使用独立图标与今日入口，成功值不显示重试', () => {
    const wrapper = mountCards()
    const blocked = wrapper.get('[data-summary-card="today-blocked"]')

    expect(blocked.find('svg').exists()).toBe(true)
    expect(blocked.get('[data-summary-value="today-blocked"]').text()).toBe('3')
    expect(blocked.get('a').attributes('href')).toBe('/today')
    expect(blocked.find('.summary-retry').exists()).toBe(false)
  })
})

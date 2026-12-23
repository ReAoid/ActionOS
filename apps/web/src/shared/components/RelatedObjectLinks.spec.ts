import { mount } from '@vue/test-utils'
import { describe, expect, it } from 'vitest'
import RelatedObjectLinks from './RelatedObjectLinks.vue'

const RouterLinkStub = {
  props: ['to'],
  template: '<a :data-to="typeof to === \'string\' ? to : JSON.stringify(to)"><slot /></a>',
}

describe('RelatedObjectLinks', () => {
  it('renders clickable links, degraded text items and status badges', () => {
    const wrapper = mount(RelatedObjectLinks, {
      props: {
        label: '所属关系',
        items: [
          { label: '目标 A', to: '/goals/goal-a', status: 'ACTIVE', statusLabel: '进行中' },
          { label: '无阶段任务' },
        ],
      },
      global: { stubs: { RouterLink: RouterLinkStub } },
    })

    expect(wrapper.attributes('role')).toBe('group')
    expect(wrapper.attributes('aria-label')).toBe('关联对象导航')
    expect(wrapper.get('.related-label').text()).toBe('所属关系')
    const link = wrapper.get('a.related-link')
    expect(link.attributes('data-to')).toBe('/goals/goal-a')
    expect(link.text()).toContain('目标 A')
    expect(link.text()).toContain('进行中')
    expect(link.find('.badge').classes()).toContain('badge-active')
    const text = wrapper.get('span.related-text')
    expect(text.text()).toBe('无阶段任务')
    expect(text.find('a').exists()).toBe(false)
  })

  it('supports a custom aria label', () => {
    const wrapper = mount(RelatedObjectLinks, {
      props: { ariaLabel: '任务上下文', items: [{ label: '无阶段' }] },
    })
    expect(wrapper.attributes('aria-label')).toBe('任务上下文')
  })
})

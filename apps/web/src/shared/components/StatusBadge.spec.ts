import { mount } from '@vue/test-utils'
import { describe, expect, it } from 'vitest'
import StatusBadge from './StatusBadge.vue'

describe('StatusBadge', () => {
  it('不只依赖颜色：渲染明确中文标签并附加语义 class', () => {
    const wrapper = mount(StatusBadge, { props: { status: 'PENDING', label: '待确认' } })
    expect(wrapper.text()).toBe('待确认')
    expect(wrapper.classes()).toContain('badge-pending')
  })

  it('works without a custom label', () => {
    const wrapper = mount(StatusBadge, { props: { status: 'ACCEPTED' } })
    expect(wrapper.text()).toBe('ACCEPTED')
    expect(wrapper.classes()).toContain('badge-success')
  })
})

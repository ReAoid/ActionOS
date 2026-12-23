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

  it('进行中状态使用 primary 系的 active 语义色', () => {
    const active = mount(StatusBadge, { props: { status: 'ACTIVE', label: '进行中' } })
    expect(active.text()).toBe('进行中')
    expect(active.classes()).toContain('badge-active')

    const inProgress = mount(StatusBadge, { props: { status: 'IN_PROGRESS', label: '进行中' } })
    expect(inProgress.classes()).toContain('badge-active')
  })
})

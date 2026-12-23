import { mount } from '@vue/test-utils'
import { describe, expect, it } from 'vitest'
import ResultBadge from './ResultBadge.vue'

describe('ResultBadge', () => {
  it.each([
    [null, '待确认', 'badge-pending'],
    [0, '0%', 'badge-warning'],
    ['NOT_EXECUTED', '未执行', 'badge-neutral'],
    [30, '30%', 'badge-success'],
    [60, '60%', 'badge-success'],
    [100, '100%', 'badge-success'],
  ] as const)('结果 %s 使用明确文案和语义色（非仅颜色）', (result, label, toneClass) => {
    const wrapper = mount(ResultBadge, { props: { result } })
    expect(wrapper.text()).toBe(label)
    expect(wrapper.classes()).toContain('badge')
    expect(wrapper.classes()).toContain(toneClass)
  })

  it('支持调用方覆盖完整文案但保留语义色', () => {
    const wrapper = mount(ResultBadge, { props: { result: 0, label: '0% · 尝试但无有效成果' } })
    expect(wrapper.text()).toBe('0% · 尝试但无有效成果')
    expect(wrapper.classes()).toContain('badge-warning')
  })

  it('透传根元素上的测试与无障碍属性', () => {
    const wrapper = mount(ResultBadge, {
      props: { result: 60 },
      attrs: { 'data-testid': 'result-badge', 'aria-label': '执行结果 60%' },
    })
    expect(wrapper.attributes('data-testid')).toBe('result-badge')
    expect(wrapper.attributes('aria-label')).toBe('执行结果 60%')
  })
})

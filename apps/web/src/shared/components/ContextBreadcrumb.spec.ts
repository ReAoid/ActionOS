import { mount } from '@vue/test-utils'
import { describe, expect, it } from 'vitest'
import ContextBreadcrumb from './ContextBreadcrumb.vue'

const RouterLinkStub = {
  props: ['to'],
  template: '<a :data-to="typeof to === \'string\' ? to : JSON.stringify(to)"><slot /></a>',
}

function mountBreadcrumb(items: Array<{ label: string; to?: string }>) {
  return mount(ContextBreadcrumb, {
    props: { items },
    global: { stubs: { RouterLink: RouterLinkStub } },
  })
}

describe('ContextBreadcrumb', () => {
  it('renders links for parent items and marks the last item as current', () => {
    const wrapper = mountBreadcrumb([
      { label: '目标', to: '/goals' },
      { label: '目标 A', to: '/goals/goal-a' },
      { label: '阶段二' },
    ])

    const nav = wrapper.get('nav')
    expect(nav.attributes('aria-label')).toBe('面包屑导航')
    const links = wrapper.findAll('a')
    expect(links).toHaveLength(2)
    expect(links[0]!.attributes('data-to')).toBe('/goals')
    expect(links[1]!.text()).toBe('目标 A')
    const current = wrapper.get('[aria-current="page"]')
    expect(current.text()).toBe('阶段二')
    expect(current.element.tagName).toBe('SPAN')
  })

  it('omits empty segments and renders no nav when nothing is visible', () => {
    const wrapper = mountBreadcrumb([
      { label: '目标', to: '/goals' },
      { label: '   ' },
      { label: '任务' },
    ])
    expect(wrapper.findAll('li')).toHaveLength(2)
    expect(wrapper.findAll('a')).toHaveLength(1)
    expect(wrapper.get('a').attributes('data-to')).toBe('/goals')
    expect(wrapper.get('[aria-current="page"]').text()).toBe('任务')

    const empty = mountBreadcrumb([{ label: ' ' }])
    expect(empty.find('nav').exists()).toBe(false)
  })

  it('does not fabricate a phase segment when the caller omits it', () => {
    const wrapper = mountBreadcrumb([
      { label: '目标', to: '/goals' },
      { label: '任务 A' },
    ])
    expect(wrapper.findAll('li')).toHaveLength(2)
    expect(wrapper.findAll('a')).toHaveLength(1)
    expect(wrapper.find('[data-to*="/phases/"]').exists()).toBe(false)
    expect(wrapper.text()).not.toContain('阶段')
  })

  it('renders a non-last item without a link as unavailable text rather than the current page', () => {
    const wrapper = mountBreadcrumb([
      { label: '任务中心', to: '/tasks' },
      { label: '学习目标' },
      { label: '每日阅读' },
    ])

    const unavailable = wrapper.get('.breadcrumb-unavailable')
    expect(unavailable.text()).toBe('学习目标')
    expect(unavailable.element.tagName).toBe('SPAN')
    expect(unavailable.attributes('aria-current')).toBeUndefined()
    expect(unavailable.classes()).not.toContain('breadcrumb-current')
    expect(wrapper.findAll('a')).toHaveLength(1)
    expect(wrapper.get('a').attributes('data-to')).toBe('/tasks')
    expect(wrapper.get('[aria-current="page"]').text()).toBe('每日阅读')
  })

  it('always marks the last item as current even when a to location is supplied', () => {
    const wrapper = mountBreadcrumb([
      { label: '目标', to: '/goals' },
      { label: '任务 A', to: '/tasks/task-a' },
    ])

    expect(wrapper.findAll('a')).toHaveLength(1)
    expect(wrapper.findAll('a')[0]!.text()).toBe('目标')
    const current = wrapper.get('[aria-current="page"]')
    expect(current.text()).toBe('任务 A')
    expect(current.classes()).toContain('breadcrumb-current')
    expect(wrapper.find('.breadcrumb-unavailable').exists()).toBe(false)
  })
})

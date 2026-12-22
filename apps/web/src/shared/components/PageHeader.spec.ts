import { mount } from '@vue/test-utils'
import { describe, expect, it } from 'vitest'
import PageHeader from './PageHeader.vue'

describe('PageHeader', () => {
  it('renders the shared page header structure with title, eyebrow, description, meta and actions', () => {
    const wrapper = mount(PageHeader, {
      props: {
        eyebrow: 'GOALS / 目标管理',
        title: '我的目标',
        description: '管理你想实现的结果。',
        titleId: 'page-title-id',
      },
      slots: {
        meta: '<span data-test="meta">元信息</span>',
        default: '<p data-test="default">附加内容</p>',
        actions: '<button data-test="action">新建目标</button>',
      },
    })

    expect(wrapper.classes()).toContain('page-header')
    expect(wrapper.get('.eyebrow').text()).toBe('GOALS / 目标管理')
    const title = wrapper.get('h1.page-title')
    expect(title.text()).toBe('我的目标')
    expect(title.attributes('id')).toBe('page-title-id')
    expect(wrapper.get('.page-subtitle').text()).toBe('管理你想实现的结果。')
    expect(wrapper.find('[data-test="meta"]').exists()).toBe(true)
    expect(wrapper.find('[data-test="default"]').exists()).toBe(true)
    expect(wrapper.get('[data-test="action"]').text()).toBe('新建目标')
    expect(wrapper.get('header').element.lastElementChild?.getAttribute('data-test')).toBe('action')
  })

  it('omits optional blocks when not provided', () => {
    const wrapper = mount(PageHeader, { props: { title: '总览' } })
    expect(wrapper.find('.eyebrow').exists()).toBe(false)
    expect(wrapper.find('.page-subtitle').exists()).toBe(false)
    expect(wrapper.findAll('button')).toHaveLength(0)
  })
})

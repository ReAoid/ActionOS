import { flushPromises, mount } from '@vue/test-utils'
import { createPinia } from 'pinia'
import { afterEach, describe, expect, it, vi } from 'vitest'
import SettingsView from './SettingsView.vue'

const baseSettings = {
  timeZone: 'Asia/Shanghai',
  businessTimezone: 'Asia/Shanghai',
  updatedAt: '2026-12-21T00:00:00.000Z',
  schemaVersion: 1,
  appVersion: '0.1.0',
  dataDirectory: 'D:\\ActionOS\\data-a',
  dataDirectorySource: 'saved' as 'env' | 'saved' | 'default',
}

function jsonResponse(payload: unknown): Response {
  return new Response(JSON.stringify(payload), {
    status: 200,
    headers: { 'Content-Type': 'application/json' },
  })
}

function mockApi(initial: typeof baseSettings) {
  let current = { ...initial }
  const calls: Array<{ url: string; method: string; body: any }> = []
  const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input)
    const method = init?.method ?? 'GET'
    const body = typeof init?.body === 'string' ? JSON.parse(init.body) : undefined
    calls.push({ url, method, body })
    if (url.endsWith('/settings') && method === 'GET') {
      return jsonResponse({ success: true, data: current, meta: { requestId: 'test' } })
    }
    if (url.endsWith('/backups') && method === 'GET') {
      return jsonResponse({ success: true, data: [], meta: { requestId: 'test' } })
    }
    if (url.endsWith('/settings/data-directory') && method === 'PUT') {
      const previousDataDirectory = current.dataDirectory
      current = { ...current, dataDirectory: body.dataDirectory, dataDirectorySource: 'saved' }
      return jsonResponse({
        success: true,
        data: { ...current, previousDataDirectory },
        meta: { requestId: 'test' },
      })
    }
    return jsonResponse({ success: false, error: { code: 'RESOURCE_NOT_FOUND', message: 'not found' }, meta: { requestId: 'test' } })
  })
  vi.stubGlobal('fetch', fetchMock)
  return { calls, fetchMock }
}

afterEach(() => {
  vi.unstubAllGlobals()
  document.body.innerHTML = ''
})

describe('SettingsView 本地数据目录', () => {
  it('编辑数据目录，确认后调用迁移接口并显示新目录', async () => {
    const { calls } = mockApi(baseSettings)
    const wrapper = mount(SettingsView, {
      attachTo: document.body,
      global: { plugins: [createPinia()] },
    })
    await flushPromises()

    const input = wrapper.get('#data-dir-input')
    expect((input.element as HTMLInputElement).disabled).toBe(false)
    expect((input.element as HTMLInputElement).value).toBe(baseSettings.dataDirectory)

    const nextDir = 'E:\\ActionOS\\data-b'
    await input.setValue(nextDir)
    await wrapper.get('form.data-dir-form').trigger('submit')
    await flushPromises()

    const confirmButton = Array.from(document.body.querySelectorAll('button')).find((button) =>
      button.textContent?.includes('确认迁移数据目录'),
    )
    expect(confirmButton).toBeTruthy()
    confirmButton!.click()
    await flushPromises()

    const putCall = calls.find((call) => call.method === 'PUT' && call.url.endsWith('/settings/data-directory'))
    expect(putCall?.body).toEqual({ dataDirectory: nextDir })
    expect(wrapper.text()).toContain(`本地数据目录已迁移到 ${nextDir}`)
    expect((wrapper.get('#data-dir-input').element as HTMLInputElement).value).toBe(nextDir)
    wrapper.unmount()
  })

  it('环境变量指定数据目录时输入框禁用并显示说明', async () => {
    mockApi({ ...baseSettings, dataDirectorySource: 'env' })
    const wrapper = mount(SettingsView, {
      attachTo: document.body,
      global: { plugins: [createPinia()] },
    })
    await flushPromises()

    const input = wrapper.get('#data-dir-input')
    expect((input.element as HTMLInputElement).disabled).toBe(true)
    expect(wrapper.text()).toContain('ACTIONOS_DATA_DIR')
    expect(wrapper.find('form.data-dir-form button[type="submit"]').exists()).toBe(false)
    wrapper.unmount()
  })
})

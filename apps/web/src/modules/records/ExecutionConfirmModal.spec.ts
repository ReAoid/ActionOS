import { mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { nextTick } from 'vue'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ExecutionRecordItem } from '../../shared/api/types'
import { api, ApiError, type ApiResult } from '../../shared/api/client'
import { useAppStore } from '../../stores/app'
import ExecutionConfirmModal from './ExecutionConfirmModal.vue'

vi.mock('../../shared/api/client', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../shared/api/client')>()
  return { ...actual, api: { ...actual.api, post: vi.fn() } }
})

const postMock = vi.mocked(api.post)

function ok<T>(data: T): ApiResult<T> {
  return { data, meta: { requestId: 'test' }, status: 200, headers: new Headers() }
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
      id: 'task-1',
      goalId: 'goal-1',
      phaseId: 'phase-1',
      title: '历史快照标题',
      description: '历史快照描述',
      completionCriteria: ['历史快照完成标准'],
      execution30: '快照 30 标准',
      execution60: '快照 60 标准',
      execution100: '快照 100 标准',
    },
    source: 'PLANNED',
    createdAt: '2026-12-20T00:00:00.000Z',
    updatedAt: '2026-12-20T00:00:00.000Z',
    deletedAt: null,
    taskTitle: '真实任务标题',
    taskStatus: 'TODO',
    taskPriority: 'MEDIUM',
    taskExecution30: '真实 30 标准',
    taskExecution60: '真实 60 标准',
    taskExecution100: '真实 100 标准',
    taskCompletionCriteria: ['真实完成标准'],
    taskPlannedDate: '2026-12-22',
    taskPlannedTime: '09:00',
    taskEstimatedDuration: 30,
    taskRemovedFromPlanAt: null,
    taskDeletedAt: null,
    goalId: 'goal-1',
    goalTitle: '学习目标',
    goalStatus: 'ACTIVE',
    goalAvailable: true,
    phaseId: 'phase-1',
    phaseName: '基础阶段',
    phaseStatus: 'ACTIVE',
    phaseSequence: 1,
    phaseAvailable: true,
    ...overrides,
  }
}

let mounted: ReturnType<typeof mount>[] = []

beforeEach(() => {
  postMock.mockReset()
})

async function mountModal(record: ExecutionRecordItem) {
  const pinia = createPinia()
  setActivePinia(pinia)
  const wrapper = mount(ExecutionConfirmModal, {
    attachTo: document.body,
    props: { open: true, record },
    global: { plugins: [pinia], stubs: { teleport: true } },
  })
  mounted.push(wrapper)
  await nextTick()
  await nextTick()
  return wrapper
}

afterEach(() => {
  for (const wrapper of mounted) {
    try {
      wrapper.unmount()
    } catch {
      // Already unmounted.
    }
  }
  mounted = []
  document.body.innerHTML = ''
  document.body.style.overflow = ''
})

describe('ExecutionConfirmModal 真实 DTO 与历史快照', () => {
  it('F21: 优先使用执行记录分页 DTO 中的任务标题与执行标准', async () => {
    await mountModal(makeRecord())
    const text = document.body.textContent ?? ''
    expect(text).toContain('确认「真实任务标题」的执行结果')
    expect(text).toContain('真实 30 标准')
    expect(text).toContain('真实 60 标准')
    expect(text).toContain('真实 100 标准')
    expect(text).not.toContain('快照 30 标准')
  })

  it('F21: 当前任务字段缺失时回退使用 taskSnapshot 中的历史快照', async () => {
    await mountModal(
      makeRecord({
        taskTitle: '',
        taskExecution30: '',
        taskExecution60: '',
        taskExecution100: '',
      }),
    )
    const text = document.body.textContent ?? ''
    expect(text).toContain('确认「历史快照标题」的执行结果')
    expect(text).toContain('快照 30 标准')
    expect(text).toContain('快照 60 标准')
    expect(text).toContain('快照 100 标准')
  })

  it('提交 0% 时保存实际日期与必填 blocker，并发出完整记录和 close', async () => {
    const original = makeRecord()
    const confirmed = makeRecord({ status: 'CONFIRMED', result: 0, actualDate: '2026-12-21', blocker: '外部依赖不可用' })
    postMock.mockResolvedValue(ok(confirmed))
    const wrapper = await mountModal(original)
    await wrapper.get('input[value="0"]').setValue(true)
    await wrapper.get('#confirm-actual-date').setValue('2026-12-21')
    await wrapper.get('#confirm-blocker').setValue('外部依赖不可用')
    await wrapper.get('button.btn-primary').trigger('click')
    await nextTick()
    await nextTick()
    expect(postMock).toHaveBeenCalledTimes(1)
    expect(postMock).toHaveBeenCalledWith('/execution-records/record-1/confirm', {
      result: 0,
      actualDate: '2026-12-21',
      actualContent: null,
      blocker: '外部依赖不可用',
      note: null,
    })
    expect(wrapper.emitted('confirmed')).toEqual([[confirmed]])
    expect(wrapper.emitted('close')).toHaveLength(1)
  })

  it('确认成功但反馈失败时不否定执行事实，仍发出 confirmed 并明确提示', async () => {
    const confirmed = makeRecord({ status: 'CONFIRMED', result: 60, actualDate: '2026-12-21' })
    postMock.mockImplementation((path: string) => {
      if (path === '/execution-records/record-1/confirm') return Promise.resolve(ok(confirmed))
      return Promise.reject(new Error('反馈保存失败'))
    })
    const wrapper = await mountModal(makeRecord())
    await wrapper.get('input[value="60"]').setValue(true)
    await wrapper.get('#confirm-actual-date').setValue('2026-12-21')
    await wrapper.get('#confirm-feedback-actual').setValue('独立反馈事实')
    await wrapper.get('button.btn-primary').trigger('click')
    await nextTick()
    await nextTick()
    await nextTick()
    expect(postMock).toHaveBeenCalledTimes(2)
    expect(postMock.mock.calls[1]![0]).toBe('/feedback')
    expect(wrapper.emitted('confirmed')).toEqual([[confirmed]])
    expect(wrapper.emitted('close')).toHaveLength(1)
    const app = useAppStore()
    expect(app.toasts.some((toast) => toast.message.includes('执行结果已确认') && toast.message.includes('反馈保存失败'))).toBe(true)
  })

  it('重复确认冲突发出 conflict，不发出 confirmed 或自动 close', async () => {
    postMock.mockRejectedValue(new ApiError('RECORD_ALREADY_CONFIRMED', '记录已确认', 409))
    const wrapper = await mountModal(makeRecord())
    await wrapper.get('input[value="NOT_EXECUTED"]').setValue(true)
    await wrapper.get('button.btn-primary').trigger('click')
    await nextTick()
    await nextTick()
    expect(wrapper.emitted('conflict')).toHaveLength(1)
    expect(wrapper.emitted('confirmed')).toBeUndefined()
    expect(wrapper.emitted('close')).toBeUndefined()
    expect(document.body.textContent).toContain('记录已确认')
  })
})

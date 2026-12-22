import { mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { nextTick } from 'vue'
import { afterEach, describe, expect, it } from 'vitest'
import type { ExecutionRecordItem } from '../../shared/api/types'
import ExecutionConfirmModal from './ExecutionConfirmModal.vue'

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
    phaseId: 'phase-1',
    phaseName: '基础阶段',
    phaseStatus: 'ACTIVE',
    phaseSequence: 1,
    ...overrides,
  }
}

let mounted: ReturnType<typeof mount>[] = []

async function mountModal(record: ExecutionRecordItem) {
  const pinia = createPinia()
  setActivePinia(pinia)
  const wrapper = mount(ExecutionConfirmModal, {
    attachTo: document.body,
    props: { open: true, record },
    global: { plugins: [pinia] },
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
})

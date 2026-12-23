import { mount } from '@vue/test-utils'
import { describe, expect, it, vi } from 'vitest'
import type { GoalDefinition, PhaseDefinition, TaskDefinition } from '@actionos/schemas'
import type { GoalOverview, WorkPlanReviewFinding } from '../../../shared/api/types'
import ReviewListView from './ReviewListView.vue'
import type { ReviewGroup, ReviewTaskLink } from '../reviewTypes'

const goal: GoalDefinition = {
  id: 'goal-1',
  title: '通过考试',
  description: '准备考试',
  expectedResult: '通过最终考试',
  completionCriteria: ['完成全部章节'],
  startDate: '2026-12-20',
  dueDate: '2027-06-30',
}

function makePhase(overrides: Partial<PhaseDefinition> = {}): PhaseDefinition {
  return {
    id: 'phase-1',
    goalId: goal.id,
    name: '基础阶段',
    description: '打牢基础',
    expectedResult: '掌握基础概念',
    acceptanceCriteria: ['完成基础练习'],
    requiredEvidence: [],
    sequence: 1,
    ...overrides,
  }
}

function makeTask(overrides: Partial<TaskDefinition> = {}): TaskDefinition {
  return {
    id: 'task-a',
    goalId: goal.id,
    phaseId: 'phase-1',
    title: '整理知识清单',
    description: '整理考试范围',
    completionCriteria: ['形成完整知识清单'],
    execution30: '列出目录',
    execution60: '完成一半知识点',
    execution100: '完成全部知识点',
    ...overrides,
  }
}

function makeGroups(): ReviewGroup[] {
  const phase = makePhase()
  return [
    {
      id: phase.id,
      pseudo: false,
      phase,
      runtime: { status: 'ACTIVE' } as ReviewGroup['runtime'],
      tasks: [
        {
          task: makeTask(),
          runtime: {
            status: 'IN_PROGRESS',
            priority: 'HIGH',
            plannedDate: '2026-12-22',
            estimatedDuration: 30,
          } as ReviewGroup['tasks'][number]['runtime'],
        },
        {
          task: makeTask({ id: 'task-draft', title: '草稿任务' }),
          runtime: null,
        },
      ],
    },
    {
      id: '__unphased__',
      pseudo: true,
      phase: null,
      runtime: null,
      tasks: [{ task: makeTask({ id: 'task-unphased', phaseId: null, title: '无阶段任务' }), runtime: null }],
    },
  ]
}

const overview = {
  goal: { status: 'ACTIVE', priority: 'HIGH' },
} as unknown as GoalOverview

function mountList(props: {
  reviewGroups?: ReviewGroup[]
  selectedNode?: { kind: 'GOAL' | 'PHASE' | 'TASK'; id: string } | null
  collapsedGroupIds?: string[]
  expandedTaskIds?: string[]
  prerequisitesByTask?: Map<string, ReviewTaskLink[]>
  findingsByNode?: Map<string, WorkPlanReviewFinding[]>
} = {}) {
  return mount(ReviewListView, {
    props: {
      goal,
      reviewGroups: props.reviewGroups ?? makeGroups(),
      overview,
      selectedNode: props.selectedNode ?? null,
      collapsedGroupIds: new Set(props.collapsedGroupIds ?? []),
      expandedTaskIds: new Set(props.expandedTaskIds ?? []),
      prerequisitesByTask: props.prerequisitesByTask ?? new Map(),
      findingsByNode: props.findingsByNode ?? new Map(),
    },
  })
}

describe('ReviewListView', () => {
  it('纵向展示 Goal → Phase → Task，并区分草稿与无阶段分组', () => {
    const wrapper = mountList()

    const goalNode = wrapper.get('[data-node-kind="GOAL"]')
    expect(goalNode.text()).toContain('通过考试')
    expect(goalNode.classes()).toContain('hierarchy-node--goal')
    expect(goalNode.get('.hierarchy-kind').classes()).toContain('hierarchy-kind--goal')

    const phaseNode = wrapper.get('[data-node-kind="PHASE"]')
    expect(phaseNode.text()).toContain('基础阶段')
    expect(phaseNode.classes()).toContain('hierarchy-node--phase')
    expect(phaseNode.get('.hierarchy-kind').classes()).toContain('hierarchy-kind--phase')
    expect(phaseNode.text()).toContain('进行中')
    expect(phaseNode.text()).toContain('2 个任务')

    const taskNodes = wrapper.findAll('[data-node-kind="TASK"]')
    expect(taskNodes).toHaveLength(3)
    const runtimeTask = wrapper.get('[data-node-id="task-a"]')
    expect(runtimeTask.classes()).toContain('hierarchy-node--task')
    expect(runtimeTask.text()).toContain('整理知识清单')
    expect(runtimeTask.text()).toContain('高优先级')
    expect(runtimeTask.text()).toContain('计划 12月22日')
    expect(runtimeTask.text()).toContain('预计 30 分钟')
    expect(wrapper.get('[data-node-id="task-draft"]').text()).toContain('草稿')

    const unphased = wrapper.get('[data-group-id="__unphased__"]')
    expect(unphased.text()).toContain('无阶段')
    expect(unphased.text()).toContain('未归入阶段的任务')
    expect(unphased.find('[data-node-kind="TASK"]').text()).toContain('无阶段任务')
    expect(wrapper.text()).not.toContain('依赖箭头')
  })

  it('点击节点标题选中，并用 selected 与 aria-pressed 同时表达状态', async () => {
    const selected = mountList({ selectedNode: { kind: 'TASK', id: 'task-a' } })
    const selectedTask = selected.get('[data-node-id="task-a"]')
    expect(selectedTask.classes()).toContain('selected')
    const pressed = selectedTask.findAll('button').find((button) => button.text() === '整理知识清单')!
    expect(pressed.attributes('aria-pressed')).toBe('true')
    expect(selected.get('[data-node-id="task-draft"]').classes()).not.toContain('selected')

    const wrapper = mountList()
    const taskTitle = wrapper
      .get('[data-node-id="task-a"]')
      .findAll('button')
      .find((button) => button.text() === '整理知识清单')!
    await taskTitle.trigger('click')
    expect(wrapper.emitted('select')).toEqual([['TASK', 'task-a']])

    await wrapper
      .get('[data-node-id="phase-1"]')
      .findAll('button')
      .find((button) => button.text() === '基础阶段')!
      .trigger('click')
    expect(wrapper.emitted('select')?.[1]).toEqual(['PHASE', 'phase-1'])

    await wrapper
      .get('[data-node-kind="GOAL"]')
      .findAll('button')
      .find((button) => button.text() === '通过考试')!
      .trigger('click')
    expect(wrapper.emitted('select')?.[2]).toEqual(['GOAL', 'goal-1'])
  })

  it('支持阶段折叠与任务展开，交互状态由父级传入并回传事件', async () => {
    const collapsed = mountList({ collapsedGroupIds: ['phase-1'] })
    expect(collapsed.find('[data-node-id="task-a"]').exists()).toBe(false)
    const expandGroup = collapsed.get('button[aria-label="展开阶段 基础阶段"]')
    expect(expandGroup.attributes('aria-expanded')).toBe('false')
    await expandGroup.trigger('click')
    expect(collapsed.emitted('toggleGroup')).toEqual([['phase-1']])

    const wrapper = mountList()
    expect(wrapper.get('button[aria-label="折叠阶段 基础阶段"]').attributes('aria-expanded')).toBe('true')
    expect(wrapper.get('[data-node-id="task-a"]').text()).toContain('点击箭头展开任务详情')
    await wrapper.get('button[aria-label="展开任务 整理知识清单"]').trigger('click')
    expect(wrapper.emitted('toggleTask')).toEqual([['task-a']])

    const expanded = mountList({ expandedTaskIds: ['task-a'] })
    const task = expanded.get('[data-node-id="task-a"]')
    expect(task.text()).toContain('任务完成标准')
    expect(task.text()).toContain('形成完整知识清单')
    expect(task.text()).toContain('执行标准')
    expect(task.text()).toContain('完成全部知识点')
    expect(task.get('button[aria-label="折叠任务 整理知识清单"]').attributes('aria-expanded')).toBe('true')
  })

  it('只读展示真实前置依赖，不展示为阶段依赖', () => {
    const prerequisitesByTask = new Map<string, ReviewTaskLink[]>([
      ['task-a', [{ id: 'task-pre', title: '整理考试大纲', status: 'COMPLETED' }]],
    ])
    const wrapper = mountList({ prerequisitesByTask })
    expect(wrapper.get('[data-node-id="task-a"]').text()).toContain('前置依赖：整理考试大纲')
    expect(wrapper.get('[data-node-id="task-draft"]').text()).toContain('前置依赖：无')
    expect(wrapper.text()).not.toContain('阶段依赖：')
  })

  it('展示 AI 发现数量并触发定位事件', async () => {
    const findingsByNode = new Map<string, WorkPlanReviewFinding[]>([
      [
        'TASK:task-a',
        [
          {
            id: 'finding-1',
            nodeType: 'TASK',
            nodeId: 'task-a',
            severity: 'HIGH',
            title: '完成标准不够可验证',
            description: '缺少量化口径',
            evidence: [],
            suggestion: '补充套数',
          },
        ],
      ],
    ])
    const wrapper = mountList({ findingsByNode })
    const chip = wrapper.get('[data-node-id="task-a"] .finding-chip')
    expect(chip.classes()).toContain('severity-high')
    expect(chip.text()).toBe('1')
    await chip.trigger('click')
    expect(wrapper.emitted('openFinding')).toEqual([['TASK', 'task-a']])
  })

  it('expose scrollToNode 并滚动到已渲染节点', () => {
    const scrollIntoView = vi.fn()
    const original = HTMLElement.prototype.scrollIntoView
    HTMLElement.prototype.scrollIntoView = scrollIntoView
    try {
      const wrapper = mountList()
      ;(wrapper.vm as unknown as { scrollToNode: (kind: string, id: string) => void }).scrollToNode('TASK', 'task-a')
      expect(scrollIntoView).toHaveBeenCalledWith({ behavior: 'smooth', block: 'center', inline: 'nearest' })
    } finally {
      HTMLElement.prototype.scrollIntoView = original
    }
  })
})

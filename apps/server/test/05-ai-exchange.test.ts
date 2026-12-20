import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { WorkingPlan } from '@actionos/schemas'
import {
  api,
  commitWorkspace,
  createGoal,
  createHarness,
  createPlanFixture,
  expectStatus,
  getWorkspace,
  ok,
  saveWorkspace,
  scheduleTask,
  type TestHarness,
} from './helpers.js'

let h: TestHarness
beforeEach(async () => {
  h = await createHarness()
})
afterEach(async () => {
  await h.close()
})

const GENERATION_INPUTS = {
  goal_description: '在 6 个月内通过考试',
  expected_outcome: '达到录取标准',
  priority: 'MEDIUM',
  special_requirements: '请拆成两个阶段，每周至少留一天复习',
}
const REVISION_INPUTS = {
  change_reason: 'PLAN_UNREASONABLE',
  change_description: '调整现有计划',
}

async function createExchange(goalId: string, sceneCode: string, inputs: Record<string, unknown> = {}) {
  return ok<any>(
    api(h.app, 'POST', `/api/v1/goals/${goalId}/ai/exchanges`, { sceneCode, inputs }),
  )
}

function buildResponse(exchange: any, proposal: Record<string, unknown>, extra: Record<string, unknown> = {}) {
  const input = JSON.parse(exchange.inputJson)
  return {
    schemaVersion: '1.0',
    requestId: input.requestId,
    operation: input.operation,
    baseVersionId: input.baseVersionId,
    summary: '测试用 AI 建议',
    proposal,
    assumptions: ['每天可投入 2 小时'],
    warnings: [],
    ...extra,
  }
}

async function importRaw(goalId: string, payload: unknown, expectedOperation?: 'PLAN_GENERATION' | 'TASK_DECOMPOSITION' | 'PLAN_REVISION') {
  const rawJson = typeof payload === 'string' ? payload : JSON.stringify(payload)
  return ok<any>(
    api(h.app, 'POST', `/api/v1/goals/${goalId}/ai/import`, {
      rawJson,
      ...(expectedOperation ? { expectedOperation } : {}),
    }),
  )
}

const generationProposal = {
  goal: { completionCriteria: ['完成所有考试科目', '模拟考达到及格线'] },
  phases: [
    {
      clientRef: 'phase-1',
      name: '基础阶段',
      description: '打基础',
      expectedResult: '掌握核心知识',
      acceptanceCriteria: ['完成基础知识练习'],
      requiredEvidence: ['练习记录'],
    },
    {
      clientRef: 'phase-2',
      name: '冲刺阶段',
      description: '冲刺',
      expectedResult: '通过考试',
      acceptanceCriteria: ['模拟考试达到及格线'],
    },
  ],
  tasks: [
    {
      clientRef: 'task-1',
      phaseRef: 'phase-1',
      title: '整理知识清单',
      description: '整理考试范围',
      completionCriteria: ['形成完整清单'],
      execution30: '列出目录',
      execution60: '完成一半知识点',
      execution100: '完成全部知识点',
    },
    {
      clientRef: 'task-2',
      phaseRef: 'phase-1',
      title: '完成基础练习',
      description: '',
      completionCriteria: ['完成基础题库'],
      execution30: '完成 1 套',
      execution60: '完成 3 套',
      execution100: '完成 5 套',
    },
    {
      clientRef: 'task-3',
      phaseRef: 'phase-2',
      title: '模拟考试',
      description: '',
      completionCriteria: ['模拟考达到及格线'],
      execution30: '完成 1 次',
      execution60: '完成 2 次',
      execution100: '完成 3 次并复盘',
    },
  ],
  taskDependencies: [
    { task: 'task-2', dependsOn: 'task-1' },
    { task: 'task-3', dependsOn: 'task-2' },
  ],
}

describe('AI 手动交换 · 提示词与上下文导出', () => {
  it('生成 PLAN-001 提示词：通用规则 + 场景模板 + 最小上下文，占位符全部替换', async () => {
    const created = await createGoal(h.app)
    const goalId = created.goal.id
    const exchange = await createExchange(goalId, 'PLAN-001', GENERATION_INPUTS)

    expect(exchange.schemaVersion).toBe('1.0')
    expect(exchange.sceneCode).toBe('PLAN-001')
    expect(exchange.sceneName).toBe('新目标规划')
    expect(exchange.outputMode).toBe('JSON')
    expect(exchange.operation).toBe('PLAN_GENERATION')
    expect(exchange.requestId).toMatch(/^ai-/)
    expect(exchange.baseVersionId).toBe(created.workingPlan.baseVersionId)
    expect(exchange.workspaceRevision).toBe(0)
    expect(exchange.userInput).toMatchObject({ goal_description: '在 6 个月内通过考试', priority: 'MEDIUM' })
    expect(exchange.prompt).toContain('你是 Action OS 的外部 AI 助手')
    expect(exchange.prompt).toContain('本次任务：根据用户提供的目标信息，设计一份可执行的 Action OS 计划')
    expect(exchange.prompt).toContain('请拆成两个阶段，每周至少留一天复习')
    expect(exchange.prompt).toContain('通过考试')
    expect(exchange.prompt).toContain(exchange.requestId)
    expect(exchange.prompt).toContain('proposal 字段结构')
    expect(exchange.prompt).toContain('禁止使用 HTML 实体编码，例如 &#x20;。')
    expect(exchange.prompt).toContain('禁止在行尾添加反斜杠作为换行符。')
    expect(exchange.prompt).toContain('禁止对 JSON 的缩进空格进行 HTML 转义。')
    expect(exchange.prompt).toContain('禁止使用 Markdown 或 HTML 包装 JSON。')
    expect(exchange.prompt).toContain('禁止在 JSON 前后添加任何非 JSON 内容。')
    expect(exchange.prompt).not.toContain('{{USER_INPUT_JSON}}')
    expect(exchange.prompt).not.toContain('{{GOAL_CONTEXT_JSON}}')
    expect(exchange.prompt).not.toContain('{{OUTPUT_JSON_SCHEMA}}')
    expect(exchange.prompt).toContain('availableEnvironments')
    expect(exchange.dataScope.join('\n')).toContain('目标正式定义')
    expect(exchange.dataScope.join('\n')).toContain('不包含')

    const input = JSON.parse(exchange.inputJson)
    expect(input.schemaVersion).toBe('1.0')
    expect(input.requestId).toBe(exchange.requestId)
    expect(input.sceneCode).toBe('PLAN-001')
    expect(input.operation).toBe('PLAN_GENERATION')
    expect(input.baseVersionId).toBe(exchange.baseVersionId)
    expect(input.userInput.goal_description).toBe('在 6 个月内通过考试')
  })

  it('PLAN-003 调整提示词包含当前计划、运行时任务数据与版本信息，但不泄露数据库路径', async () => {
    const fixture = await createPlanFixture(h.app, {
      phases: [{ name: '基础阶段' }],
      tasks: [{ title: '任务 A', phaseIndex: 0 }],
    })
    const goalId = fixture.goalId
    await ok(api(h.app, 'POST', `/api/v1/phases/${fixture.phases[0]!.id}/actions`, { action: 'START' }))
    await scheduleTask(h.app, fixture.tasks[0]!.id, '2026-12-21')
    const exchange = await createExchange(goalId, 'PLAN-003', REVISION_INPUTS)
    expect(exchange.sceneName).toBe('Working Plan 调整')
    expect(exchange.operation).toBe('PLAN_REVISION')
    expect(exchange.outputMode).toBe('JSON')
    expect(exchange.prompt).toContain('本次任务：根据用户提出的调整要求，修改当前 Working Plan 的计划定义')
    expect(exchange.prompt).toContain('任务 A')
    expect(exchange.prompt).toContain(fixture.tasks[0]!.id)
    expect(exchange.prompt).toContain('"plannedDate": "2026-12-21"')
    expect(exchange.prompt).toContain('baseMatchesHead')
    expect(exchange.prompt).not.toContain('{{')
    expect(exchange.dataScope.join('\n')).toContain('执行记录与反馈')
    expect(exchange.prompt).not.toContain(h.dir)
  })
})

describe('AI 手动交换 · JSON 导入与校验', () => {
  it('合法 PLAN_GENERATION JSON 生成草稿与 Diff，但不改变正式版本与 Working Plan', async () => {
    const created = await createGoal(h.app)
    const goalId = created.goal.id
    const exchange = await createExchange(goalId, 'PLAN-001', GENERATION_INPUTS)
    const response = buildResponse(exchange, generationProposal)
    const result = await importRaw(goalId, response, 'PLAN_GENERATION')

    expect(result.valid).toBe(true)
    expect(result.errors).toEqual([])
    expect(result.draft).toBeTruthy()
    const draft = result.draft
    expect(draft.status).toBe('OPEN')
    expect(draft.operation).toBe('PLAN_GENERATION')
    expect(draft.retained).toBe(false)
    expect(draft.summary).toBe('测试用 AI 建议')
    expect(draft.assumptions).toEqual(['每天可投入 2 小时'])
    expect(draft.applicable).toBe(true)
    expect(draft.draftPlan.goal.id).toBe(goalId)
    expect(draft.draftPlan.goal.completionCriteria).toEqual(['完成所有考试科目', '模拟考达到及格线'])
    expect(draft.draftPlan.phases.map((p: any) => p.sequence)).toEqual([1, 2])
    expect(draft.draftPlan.tasks).toHaveLength(3)
    expect(draft.draftPlan.taskDependencies).toHaveLength(2)
    expect(draft.diff.summary).toMatchObject({ added: 7, modified: 1, removed: 0, hasChanges: true })
    const categories = draft.diff.changes.map((change: any) => change.category)
    expect(categories).toContain('PHASE_ADDED')
    expect(categories).toContain('TASK_ADDED')
    expect(categories).toContain('DEPENDENCY_ADDED')
    expect(categories).toContain('GOAL')

    const workspace = await getWorkspace(h.app, goalId)
    expect(workspace.revision).toBe(0)
    expect(workspace.plan.phases).toEqual([])
    const versions = await ok<any[]>(api(h.app, 'GET', `/api/v1/goals/${goalId}/plan-versions`))
    expect(versions).toHaveLength(1)
    const drafts = await ok<any[]>(api(h.app, 'GET', `/api/v1/goals/${goalId}/ai/drafts`))
    expect(drafts).toHaveLength(1)
    expect(drafts[0].id).toBe(draft.id)
  })

  it('JSON 语法错误返回具体行列位置且不创建草稿', async () => {
    const created = await createGoal(h.app)
    const goalId = created.goal.id
    const result = await importRaw(goalId, '{"schemaVersion": "1.0", ')
    expect(result.valid).toBe(false)
    expect(result.draft).toBeNull()
    expect(result.errors[0].code).toBe('JSON_PARSE_ERROR')
    expect(result.errors[0].path).toBe('$')
    expect(result.errors[0].message).toContain('第 1 行')
    const drafts = await ok<any[]>(api(h.app, 'GET', `/api/v1/goals/${goalId}/ai/drafts`))
    expect(drafts).toHaveLength(0)
  })

  it('拒绝不支持的 schemaVersion、未知操作类型与操作不匹配', async () => {
    const created = await createGoal(h.app)
    const goalId = created.goal.id
    const exchange = await createExchange(goalId, 'PLAN-001', GENERATION_INPUTS)
    const base = buildResponse(exchange, generationProposal)

    const unsupported = await importRaw(goalId, { ...base, schemaVersion: '2.0' })
    expect(unsupported.valid).toBe(false)
    expect(unsupported.errors[0]).toMatchObject({ code: 'SCHEMA_VERSION_UNSUPPORTED', path: 'schemaVersion' })

    const unknown = await importRaw(goalId, { ...base, operation: 'EXECUTION_ANALYSIS' })
    expect(unknown.valid).toBe(false)
    expect(unknown.errors[0]).toMatchObject({ code: 'UNKNOWN_OPERATION', path: 'operation' })

    const mismatch = await importRaw(goalId, base, 'PLAN_REVISION')
    expect(mismatch.valid).toBe(false)
    expect(mismatch.errors[0]).toMatchObject({ code: 'OPERATION_MISMATCH', path: 'operation' })
  })

  it('禁止 AI 输出业务运行时字段（FORBIDDEN_FIELD）并指出字段路径', async () => {
    const created = await createGoal(h.app)
    const goalId = created.goal.id
    const exchange = await createExchange(goalId, 'PLAN-001', GENERATION_INPUTS)
    const proposal = JSON.parse(JSON.stringify(generationProposal))
    proposal.tasks[0].status = 'COMPLETED'
    proposal.tasks[0].priority = 'HIGH'
    proposal.tasks[1].plannedDate = '2026-12-21'
    const result = await importRaw(goalId, buildResponse(exchange, proposal))
    expect(result.valid).toBe(false)
    expect(result.draft).toBeNull()
    const paths = result.errors.map((issue: any) => issue.path)
    expect(paths).toContain('proposal.tasks[0].status')
    expect(paths).toContain('proposal.tasks[0].priority')
    expect(paths).toContain('proposal.tasks[1].plannedDate')
    expect(result.errors.every((issue: any) => issue.code === 'FORBIDDEN_FIELD')).toBe(true)
  })

  it('Zod 结构校验返回 REQUIRED_FIELD 与未定义字段错误', async () => {
    const created = await createGoal(h.app)
    const goalId = created.goal.id
    const exchange = await createExchange(goalId, 'PLAN-001', GENERATION_INPUTS)
    const proposal = JSON.parse(JSON.stringify(generationProposal))
    delete proposal.tasks[0].execution30
    proposal.extraField = 'unexpected'
    const result = await importRaw(goalId, buildResponse(exchange, proposal))
    expect(result.valid).toBe(false)
    const missing = result.errors.find((issue: any) => issue.path === 'proposal.tasks[0].execution30')
    expect(missing?.code).toBe('REQUIRED_FIELD')
    const unknown = result.errors.find((issue: any) => issue.path.includes('extraField'))
    expect(unknown?.code).toBe('SCHEMA_VALIDATION_ERROR')
  })

  it('业务校验拒绝依赖环、未知引用、未知环境与非法目标日期', async () => {
    const created = await createGoal(h.app)
    const goalId = created.goal.id
    const exchange = await createExchange(goalId, 'PLAN-001', GENERATION_INPUTS)

    const cycleProposal = JSON.parse(JSON.stringify(generationProposal))
    cycleProposal.taskDependencies = [
      { task: 'task-1', dependsOn: 'task-2' },
      { task: 'task-2', dependsOn: 'task-1' },
    ]
    const cycle = await importRaw(goalId, buildResponse(exchange, cycleProposal))
    expect(cycle.valid).toBe(false)
    expect(cycle.errors.some((issue: any) => issue.path === 'plan.taskDependencies' && issue.message.includes('有向环'))).toBe(true)

    const unknownRefProposal = JSON.parse(JSON.stringify(generationProposal))
    unknownRefProposal.taskDependencies = [{ task: 'task-1', dependsOn: 'missing-task' }]
    const unknownRef = await importRaw(goalId, buildResponse(exchange, unknownRefProposal))
    expect(unknownRef.valid).toBe(false)
    expect(unknownRef.errors[0]).toMatchObject({
      path: 'proposal.taskDependencies[0].dependsOn',
      code: 'INVALID_REFERENCE',
    })

    const envProposal = JSON.parse(JSON.stringify(generationProposal))
    envProposal.environmentRelations = [{ task: 'task-1', environmentId: 'missing-env' }]
    const unknownEnv = await importRaw(goalId, buildResponse(exchange, envProposal))
    expect(unknownEnv.valid).toBe(false)
    expect(unknownEnv.errors[0]).toMatchObject({
      path: 'plan.environmentRelations.0.environmentId',
      code: 'BUSINESS_RULE_VIOLATION',
    })

    const dateProposal = JSON.parse(JSON.stringify(generationProposal))
    dateProposal.goal = { startDate: '2026-12-21', dueDate: '2026-12-20' }
    const badDate = await importRaw(goalId, buildResponse(exchange, dateProposal))
    expect(badDate.valid).toBe(false)
    expect(badDate.errors[0].path).toBe('plan.goal.dueDate')
  })

  it('PLAN_GENERATION 不能引用已有 phaseId/taskId 或移除已有实体', async () => {
    const fixture = await createPlanFixture(h.app, {
      phases: [{ name: '基础阶段' }],
      tasks: [{ title: '任务 A', phaseIndex: 0 }],
    })
    const goalId = fixture.goalId
    const exchange = await createExchange(goalId, 'PLAN-001', GENERATION_INPUTS)
    const response = buildResponse(exchange, {
      phases: [
        {
          phaseId: fixture.phases[0]!.id,
          name: '改写已有阶段',
          description: '',
          expectedResult: 'x',
          acceptanceCriteria: ['x'],
        },
      ],
      removeTaskIds: [fixture.tasks[0]!.id],
    })
    const result = await importRaw(goalId, response)
    expect(result.valid).toBe(false)
    const paths = result.errors.map((issue: any) => issue.path)
    expect(paths).toContain('proposal.phases[0].phaseId')
    expect(paths).toContain('proposal.removeTaskIds')
    expect(result.errors.every((issue: any) => issue.code === 'BUSINESS_RULE_VIOLATION')).toBe(true)
  })

  it('提示词生成后 Working Plan 发生变化时，导入返回 VERSION_CONFLICT', async () => {
    const fixture = await createPlanFixture(h.app, {
      phases: [{ name: '基础阶段' }],
      tasks: [{ title: '任务 A', phaseIndex: 0 }],
    })
    const goalId = fixture.goalId
    const exchange = await createExchange(goalId, 'PLAN-003', REVISION_INPUTS)
    const workspace = await getWorkspace(h.app, goalId)
    const changed = JSON.parse(JSON.stringify(workspace.plan)) as WorkingPlan
    changed.tasks[0]!.title = '任务 A（手工修改）'
    await saveWorkspace(h.app, goalId, changed, workspace)

    const response = buildResponse(exchange, {
      tasks: [
        {
          taskId: fixture.tasks[0]!.id,
          phaseId: fixture.phases[0]!.id,
          title: '任务 A（AI 修改）',
          description: '',
          completionCriteria: ['完成'],
          execution30: '30',
          execution60: '60',
          execution100: '100',
        },
      ],
    })
    const result = await importRaw(goalId, response, 'PLAN_REVISION')
    expect(result.valid).toBe(false)
    expect(result.draft).toBeNull()
    expect(result.errors.some((issue: any) => issue.code === 'VERSION_CONFLICT' && issue.path === 'workspaceRevision')).toBe(true)
  })

  it('PLAN_REVISION 必须回传 baseVersionId，且不能使用过期基准', async () => {
    const created = await createGoal(h.app)
    const goalId = created.goal.id
    const input = {
      schemaVersion: '1.0',
      requestId: 'manual-request-001',
      operation: 'PLAN_REVISION',
      summary: '手工构造',
      proposal: {},
    }
    const missingBase = await importRaw(goalId, input, 'PLAN_REVISION')
    expect(missingBase.valid).toBe(false)
    expect(missingBase.errors[0]).toMatchObject({ path: 'baseVersionId', code: 'REQUIRED_FIELD' })

    const wrongBase = await importRaw(goalId, { ...input, baseVersionId: 'not-current-base' }, 'PLAN_REVISION')
    expect(wrongBase.valid).toBe(false)
    expect(wrongBase.errors[0]).toMatchObject({ path: 'baseVersionId', code: 'VERSION_CONFLICT' })
  })
})

describe('AI 手动交换 · 草稿应用到 Working Plan', () => {
  it('应用草稿只更新 Working Plan（不创建正式版本），再次提交才生成 V2', async () => {
    const created = await createGoal(h.app)
    const goalId = created.goal.id
    const exchange = await createExchange(goalId, 'PLAN-001', GENERATION_INPUTS)
    const imported = await importRaw(goalId, buildResponse(exchange, generationProposal))
    const draft = imported.draft
    const workspace = await getWorkspace(h.app, goalId)

    const applied = await ok<any>(
      api(
        h.app,
        'POST',
        `/api/v1/goals/${goalId}/ai/drafts/${draft.id}/apply`,
        { expectedRevision: workspace.revision },
        { 'If-Match': workspace.etag },
      ),
    )
    expect(applied.workingPlan.revision).toBe(1)
    expect(applied.workingPlan.baseVersionId).toBe(workspace.baseVersionId)
    expect(applied.workingPlan.plan.phases).toHaveLength(2)
    expect(applied.workingPlan.plan.tasks).toHaveLength(3)
    expect(applied.workingPlan.plan.phases.map((p: any) => p.id)).toEqual(draft.draftPlan.phases.map((p: any) => p.id))
    expect(applied.draft.status).toBe('APPLIED')
    expect(applied.draft.appliedAt).toBeTruthy()
    expect(applied.appliedDiff.summary.added).toBe(7)

    const versionsAfterApply = await ok<any[]>(api(h.app, 'GET', `/api/v1/goals/${goalId}/plan-versions`))
    expect(versionsAfterApply).toHaveLength(1)
    const overview = await ok<any>(api(h.app, 'GET', `/api/v1/goals/${goalId}/overview`))
    expect(overview.workspace.hasUncommittedChanges).toBe(true)

    const again = await expectStatus(
      api(
        h.app,
        'POST',
        `/api/v1/goals/${goalId}/ai/drafts/${draft.id}/apply`,
        { expectedRevision: 1 },
        { 'If-Match': applied.workingPlan.etag },
      ),
      409,
      'INVALID_STATE_TRANSITION',
    )
    expect(again.error.message).toContain('已经应用')

    const committed = await commitWorkspace(h.app, goalId, '采用 AI 生成的计划')
    expect(committed.planVersion.versionNumber).toBe(2)
    expect(committed.workingPlan.plan.phases).toHaveLength(2)
    expect(committed.workingPlan.plan.tasks).toHaveLength(3)
    const committedTaskIds = committed.workingPlan.plan.tasks.map((t: any) => t.id)
    for (const tempId of draft.draftPlan.tasks.map((t: any) => t.id)) {
      expect(committedTaskIds).not.toContain(tempId)
    }
  })

  it('应用草稿需要并发令牌，过期 revision 返回 VERSION_CONFLICT', async () => {
    const created = await createGoal(h.app)
    const goalId = created.goal.id
    const exchange = await createExchange(goalId, 'PLAN-001', GENERATION_INPUTS)
    const imported = await importRaw(goalId, buildResponse(exchange, generationProposal))
    const draft = imported.draft
    const workspace = await getWorkspace(h.app, goalId)

    await expectStatus(
      api(h.app, 'POST', `/api/v1/goals/${goalId}/ai/drafts/${draft.id}/apply`, {}),
      400,
      'VALIDATION_ERROR',
    )

    const changed = JSON.parse(JSON.stringify(workspace.plan)) as WorkingPlan
    changed.goal.description = '手工修改了工作区'
    const saved = await saveWorkspace(h.app, goalId, changed, workspace)
    expect(saved.revision).toBe(1)

    const conflict = await expectStatus(
      api(
        h.app,
        'POST',
        `/api/v1/goals/${goalId}/ai/drafts/${draft.id}/apply`,
        { expectedRevision: workspace.revision },
        { 'If-Match': workspace.etag },
      ),
      409,
      'VERSION_CONFLICT',
    )
    expect(conflict.error.message).toContain('Working Plan 在 AI 草稿创建后已发生变化')
  })

  it('PLAN_REVISION 修改已有任务时保留稳定 ID，新增任务使用 clientRef，并支持移除任务', async () => {
    const fixture = await createPlanFixture(h.app, {
      phases: [{ name: '基础阶段' }],
      tasks: [
        { title: '任务 A', phaseIndex: 0 },
        { title: '任务 B', phaseIndex: 0 },
      ],
    })
    const goalId = fixture.goalId
    const phase = fixture.phases[0]!
    const taskA = fixture.tasks[0]!
    const taskB = fixture.tasks[1]!
    await ok(api(h.app, 'POST', `/api/v1/phases/${phase.id}/actions`, { action: 'START' }))
    await scheduleTask(h.app, taskA.id, '2026-12-21')

    const exchange = await createExchange(goalId, 'PLAN-003', REVISION_INPUTS)
    const response = buildResponse(exchange, {
      goal: { title: '通过考试（修订）' },
      phases: [
        {
          phaseId: phase.id,
          name: '基础阶段（修订）',
          description: '修订后的阶段说明',
          expectedResult: '扎实掌握基础',
          acceptanceCriteria: ['完成基础练习与自测'],
          requiredEvidence: [],
        },
      ],
      tasks: [
        {
          taskId: taskA.id,
          phaseId: phase.id,
          title: '任务 A（修订）',
          description: '修订后的任务 A',
          completionCriteria: ['完成 A 的修订标准'],
          execution30: 'A30',
          execution60: 'A60',
          execution100: 'A100',
        },
        {
          clientRef: 'new-task-1',
          phaseRef: null,
          title: '任务 C',
          description: '新增任务',
          completionCriteria: ['完成 C'],
          execution30: 'C30',
          execution60: 'C60',
          execution100: 'C100',
        },
      ],
      removeTaskIds: [taskB.id],
      taskDependencies: [{ task: 'new-task-1', dependsOn: taskA.id }],
    })
    const imported = await importRaw(goalId, response, 'PLAN_REVISION')
    expect(imported.valid).toBe(true)
    const draft = imported.draft
    const categories = draft.diff.changes.map((change: any) => change.category)
    expect(categories).toEqual(
      expect.arrayContaining(['GOAL', 'PHASE_MODIFIED', 'TASK_MODIFIED', 'TASK_ADDED', 'TASK_REMOVED', 'DEPENDENCY_ADDED']),
    )

    const plan = draft.draftPlan as WorkingPlan
    const updatedA = plan.tasks.find((task) => task.id === taskA.id)
    expect(updatedA?.title).toBe('任务 A（修订）')
    expect(updatedA?.phaseId).toBe(phase.id)
    expect(plan.tasks.some((task) => task.id === taskB.id)).toBe(false)
    const newTask = plan.tasks.find((task) => task.title === '任务 C')
    expect(newTask?.phaseId).toBeNull()
    expect(newTask?.id).not.toBe(taskA.id)
    expect(plan.taskDependencies).toEqual([{ taskId: newTask!.id, dependsOnTaskId: taskA.id }])

    const workspace = await getWorkspace(h.app, goalId)
    const applied = await ok<any>(
      api(
        h.app,
        'POST',
        `/api/v1/goals/${goalId}/ai/drafts/${draft.id}/apply`,
        { expectedRevision: workspace.revision },
        { 'If-Match': workspace.etag },
      ),
    )
    expect(applied.workingPlan.plan.goal.title).toBe('通过考试（修订）')
    expect(applied.workingPlan.plan.phases[0].id).toBe(phase.id)

    // Runtime state of existing tasks is untouched by applying an AI draft.
    const taskDetail = await ok<any>(api(h.app, 'GET', `/api/v1/tasks/${taskA.id}`))
    expect(taskDetail.title).toBe('任务 A')
    expect(taskDetail.plannedDate).toBe('2026-12-21')
    expect(taskDetail.status).toBe('TODO')
  })

  it('移出仍有任务的阶段会被拒绝，提示先调整任务归属', async () => {
    const fixture = await createPlanFixture(h.app, {
      phases: [{ name: '基础阶段' }, { name: '冲刺阶段' }],
      tasks: [{ title: '任务 A', phaseIndex: 0 }],
    })
    const goalId = fixture.goalId
    const exchange = await createExchange(goalId, 'PLAN-003', REVISION_INPUTS)
    const response = buildResponse(exchange, {
      removePhaseIds: [fixture.phases[0]!.id],
    })
    const result = await importRaw(goalId, response, 'PLAN_REVISION')
    expect(result.valid).toBe(false)
    expect(result.errors.some((issue: any) => issue.code === 'INVALID_REFERENCE' && issue.message.includes('仍归属于'))).toBe(true)
  })

  it('草稿可以保留、放弃；放弃后不能应用，已应用后不能放弃', async () => {
    const created = await createGoal(h.app)
    const goalId = created.goal.id
    const exchange = await createExchange(goalId, 'PLAN-001', GENERATION_INPUTS)
    const imported = await importRaw(goalId, buildResponse(exchange, generationProposal))
    const draftId = imported.draft.id

    const retained = await ok<any>(
      api(h.app, 'PATCH', `/api/v1/goals/${goalId}/ai/drafts/${draftId}`, { retained: true }),
    )
    expect(retained.retained).toBe(true)
    const drafts = await ok<any[]>(api(h.app, 'GET', `/api/v1/goals/${goalId}/ai/drafts`))
    expect(drafts[0].retained).toBe(true)

    const discarded = await ok<any>(
      api(h.app, 'POST', `/api/v1/goals/${goalId}/ai/drafts/${draftId}/discard`, {}),
    )
    expect(discarded.status).toBe('DISCARDED')
    expect(discarded.retained).toBe(false)
    await expectStatus(
      api(h.app, 'PATCH', `/api/v1/goals/${goalId}/ai/drafts/${draftId}`, { retained: true }),
      409,
      'INVALID_STATE_TRANSITION',
    )
    const workspace = await getWorkspace(h.app, goalId)
    await expectStatus(
      api(
        h.app,
        'POST',
        `/api/v1/goals/${goalId}/ai/drafts/${draftId}/apply`,
        { expectedRevision: workspace.revision },
        { 'If-Match': workspace.etag },
      ),
      409,
      'INVALID_STATE_TRANSITION',
    )
  })
})

describe('AI 手动交换 · 提示词库场景与结构化输入', () => {
  it('列出 docs/17 的 9 个提示词场景及其字段定义', async () => {
    const result = await ok<any>(api(h.app, 'GET', '/api/v1/ai/scenes'))
    expect(result.scenes).toHaveLength(9)
    const codes = result.scenes.map((scene: any) => scene.code)
    expect(codes).toEqual([
      'PLAN-001',
      'PLAN-002',
      'PLAN-003',
      'PLAN-004',
      'EXEC-001',
      'EXEC-002',
      'ACCEPT-001',
      'ACCEPT-002',
      'DIAG-001',
    ])
    const generation = result.scenes.find((scene: any) => scene.code === 'PLAN-001')
    expect(generation).toMatchObject({ outputMode: 'JSON', operation: 'PLAN_GENERATION' })
    expect(generation.fields.find((field: any) => field.key === 'goal_description')).toMatchObject({ required: true })
    const daily = result.scenes.find((scene: any) => scene.code === 'PLAN-004')
    expect(daily).toMatchObject({ outputMode: 'TEXT', operation: null })
    expect(daily.fields.map((field: any) => field.key)).toContain('available_minutes')
    const diagnosis = result.scenes.find((scene: any) => scene.code === 'DIAG-001')
    expect(diagnosis.fields.map((field: any) => field.key)).toContain('diagnosis_focus')
  })

  it('场景输入校验：缺少必填字段、未知字段与无效实体返回明确字段路径', async () => {
    const created = await createGoal(h.app)
    const goalId = created.goal.id
    const missing = await expectStatus(
      api(h.app, 'POST', `/api/v1/goals/${goalId}/ai/exchanges`, {
        sceneCode: 'PLAN-001',
        inputs: { goal_description: '通过考试' },
      }),
      400,
      'VALIDATION_ERROR',
    )
    const details = missing.error.details as Array<{ path: string; message: string }>
    expect(details.map((item) => item.path)).toEqual(
      expect.arrayContaining(['inputs.expected_outcome', 'inputs.priority']),
    )

    const unknownField = await expectStatus(
      api(h.app, 'POST', `/api/v1/goals/${goalId}/ai/exchanges`, {
        sceneCode: 'PLAN-001',
        inputs: { goal_description: '通过考试', expected_outcome: '通过', priority: 'HIGH', extra: 'x' },
      }),
      400,
      'VALIDATION_ERROR',
    )
    expect(unknownField.error.details.some((item: any) => item.path === 'inputs.extra')).toBe(true)

    const invalidScene = await expectStatus(
      api(h.app, 'POST', `/api/v1/goals/${goalId}/ai/exchanges`, { sceneCode: 'UNKNOWN-999', inputs: {} }),
      400,
      'VALIDATION_ERROR',
    )
    expect(invalidScene.error.details[0].path).toBe('sceneCode')

    const fixture = await createPlanFixture(h.app, {
      phases: [{ name: '基础阶段' }],
      tasks: [{ title: '任务 A', phaseIndex: 0 }],
    })
    const invalidEntity = await expectStatus(
      api(h.app, 'POST', `/api/v1/goals/${fixture.goalId}/ai/exchanges`, {
        sceneCode: 'PLAN-002',
        inputs: { target_entity_type: 'TASK', target_entity_id: 'not-exists', preserve_existing_tasks: true },
      }),
      400,
      'VALIDATION_ERROR',
    )
    expect(invalidEntity.error.details[0].path).toBe('inputs.target_entity_id')
  })

  it('TEXT 场景 PLAN-004 生成文本建议提示词，不产生可导入的 operation', async () => {
    const fixture = await createPlanFixture(h.app, {
      phases: [{ name: '基础阶段' }],
      tasks: [{ title: '任务 A', phaseIndex: 0 }],
    })
    const goalId = fixture.goalId
    const exchange = await createExchange(goalId, 'PLAN-004', {
      plan_date: '2026-12-21',
      available_minutes: 180,
      available_time_slots: ['20:00-21:30'],
      special_focus: '推进任务 A',
    })
    expect(exchange.sceneName).toBe('每日任务安排建议')
    expect(exchange.outputMode).toBe('TEXT')
    expect(exchange.operation).toBeNull()
    expect(exchange.prompt).toContain('你是 Action OS 的外部 AI 助手')
    expect(exchange.prompt).toContain('本次任务：根据当前计划、执行情况和用户今天的实际时间，给出每日任务安排建议')
    expect(exchange.prompt).toContain('2026-12-21')
    expect(exchange.prompt).toContain('推进任务 A')
    expect(exchange.prompt).toContain('"available_minutes": 180')
    expect(exchange.prompt).not.toContain('{{')
    expect(exchange.dataScope.join('\n')).toContain('可用时间')
    expect(exchange.dataScope.join('\n')).toContain('指定日期的已有安排')

    const input = JSON.parse(exchange.inputJson)
    expect(input.operation).toBeNull()
    expect(input.sceneCode).toBe('PLAN-004')

    // TEXT 场景的 requestId 不能用来导入 JSON 草稿。
    const response = {
      schemaVersion: '1.0',
      requestId: input.requestId,
      operation: 'PLAN_GENERATION',
      baseVersionId: input.baseVersionId,
      summary: '不应通过',
      proposal: {},
      assumptions: [],
      warnings: [],
    }
    const imported = await importRaw(goalId, response)
    expect(imported.valid).toBe(false)
    expect(imported.errors.some((issue: any) => issue.code === 'OPERATION_MISMATCH')).toBe(true)
  })

  it('PLAN-002 任务拆解对应 TASK_DECOMPOSITION：生成新任务草稿并保留目标阶段与已有任务', async () => {
    const fixture = await createPlanFixture(h.app, {
      phases: [{ name: '基础阶段' }],
      tasks: [{ title: '任务 A', phaseIndex: 0 }],
    })
    const goalId = fixture.goalId
    const phase = fixture.phases[0]!
    const taskA = fixture.tasks[0]!
    const exchange = await createExchange(goalId, 'PLAN-002', {
      target_entity_type: 'TASK',
      target_entity_id: taskA.id,
      decomposition_goal: '拆成更小的执行单元',
      preserve_existing_tasks: true,
    })
    expect(exchange.sceneName).toBe('任务拆解')
    expect(exchange.operation).toBe('TASK_DECOMPOSITION')
    expect(exchange.prompt).toContain('本次任务：对指定阶段或任务进行拆解，生成更合理的执行任务结构')
    expect(exchange.prompt).toContain(taskA.title)
    expect(exchange.prompt).toContain(phase.id)

    const response = buildResponse(exchange, {
      tasks: [
        {
          clientRef: 'sub-1',
          phaseId: phase.id,
          title: '任务 A · 子任务 1',
          description: '',
          completionCriteria: ['完成子任务 1'],
          execution30: '30',
          execution60: '60',
          execution100: '100',
        },
        {
          clientRef: 'sub-2',
          phaseId: phase.id,
          title: '任务 A · 子任务 2',
          description: '',
          completionCriteria: ['完成子任务 2'],
          execution30: '30',
          execution60: '60',
          execution100: '100',
        },
      ],
      taskDependencies: [{ task: 'sub-2', dependsOn: 'sub-1' }],
    })
    const imported = await importRaw(goalId, response, 'TASK_DECOMPOSITION')
    expect(imported.valid).toBe(true)
    const draft = imported.draft
    expect(draft.operation).toBe('TASK_DECOMPOSITION')
    expect(draft.operationLabel).toBe('任务拆解')
    const plan = draft.draftPlan as WorkingPlan
    expect(plan.tasks).toHaveLength(3)
    expect(plan.tasks.find((task) => task.id === taskA.id)?.title).toBe('任务 A')
    const added = plan.tasks.filter((task) => task.title.startsWith('任务 A · 子任务'))
    expect(added).toHaveLength(2)
    expect(added.every((task) => task.phaseId === phase.id)).toBe(true)
    const categories = draft.diff.changes.map((change: any) => change.category)
    expect(categories).toContain('TASK_ADDED')
    expect(categories).toContain('DEPENDENCY_ADDED')
  })

  it('粘贴文本包含 Markdown 代码块或说明文字时，系统提取其中合法 JSON 并记录提醒', async () => {
    const created = await createGoal(h.app)
    const goalId = created.goal.id
    const exchange = await createExchange(goalId, 'PLAN-001', GENERATION_INPUTS)
    const response = buildResponse(exchange, generationProposal)
    const fenced = '这是 AI 返回的计划建议：\n```json\n' + JSON.stringify(response, null, 2) + '\n```\n希望对你有帮助。'
    const result = await importRaw(goalId, fenced)
    expect(result.valid).toBe(true)
    expect(result.draft.warnings.some((warning: string) => warning.includes('提取'))).toBe(true)

    const exchange2 = await createExchange(goalId, 'PLAN-001', GENERATION_INPUTS)
    const response2 = buildResponse(exchange2, { tasks: [] })
    const prose = '好的，下面是结果： ' + JSON.stringify(response2) + ' 以上。'
    const result2 = await importRaw(goalId, prose)
    expect(result2.valid).toBe(true)
    expect(result2.draft.warnings.some((warning: string) => warning.includes('提取'))).toBe(true)

    const garbage = await importRaw(goalId, '这里没有任何结构化内容')
    expect(garbage.valid).toBe(false)
    expect(garbage.errors[0].code).toBe('JSON_PARSE_ERROR')
  })
})

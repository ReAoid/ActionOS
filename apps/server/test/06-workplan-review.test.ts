import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { WorkingPlan } from '@actionos/schemas'
import {
  api,
  createHarness,
  createPlanFixture,
  getWorkspace,
  ok,
  saveWorkspace,
  type TestHarness,
} from './helpers.js'

let h: TestHarness

beforeEach(async () => {
  h = await createHarness()
})

afterEach(async () => {
  await h.close()
})

async function createReviewFixture() {
  const fixture = await createPlanFixture(h.app, {
    phases: [{ name: '基础阶段' }, { name: '冲刺阶段' }],
    tasks: [
      { title: '整理知识清单', phaseIndex: 0 },
      { title: '完成基础练习', phaseIndex: 0 },
      { title: '模拟考试', phaseIndex: 1 },
    ],
  })
  const workspace = await getWorkspace(h.app, fixture.goalId)
  const plan = workspace.plan as WorkingPlan
  plan.taskDependencies = [
    { taskId: fixture.tasks[1]!.id, dependsOnTaskId: fixture.tasks[0]!.id },
    { taskId: fixture.tasks[2]!.id, dependsOnTaskId: fixture.tasks[1]!.id },
  ]
  const saved = await saveWorkspace(h.app, fixture.goalId, plan, workspace)
  return { ...fixture, workspace: saved }
}

async function createReviewPrompt(goalId: string) {
  return ok<any>(api(h.app, 'POST', `/api/v1/goals/${goalId}/workplan-review/prompt`))
}

function buildReview(
  prompt: { requestId: string; baseVersionId: string },
  findings: Array<Record<string, unknown>>,
  extra: Record<string, unknown> = {},
) {
  return {
    schemaVersion: '1.0',
    requestId: prompt.requestId,
    operation: 'WORKPLAN_REVIEW',
    baseVersionId: prompt.baseVersionId,
    summary: '计划整体清晰，但有一个任务的验收标准需要更明确。',
    findings,
    ...extra,
  }
}

function validFinding(nodeType: 'GOAL' | 'PHASE' | 'TASK', nodeId: string, overrides: Record<string, unknown> = {}) {
  return {
    nodeType,
    nodeId,
    severity: 'MEDIUM',
    title: '完成标准不够可验证',
    description: '该节点的完成标准过于笼统，无法判断是否真正达成。',
    evidence: ['completionCriteria: 完成基础练习'],
    suggestion: '补充可检查的产出物或量化标准。',
    ...overrides,
  }
}

async function importReview(goalId: string, payload: unknown) {
  return ok<any>(
    api(h.app, 'POST', `/api/v1/goals/${goalId}/workplan-review/import`, {
      rawJson: typeof payload === 'string' ? payload : JSON.stringify(payload),
    }),
  )
}

describe('WorkPlan 全量审阅 · 提示词与审查发现导入', () => {
  it('生成只读审阅提示词：包含完整计划节点 ID、版本基准与真实依赖，并记录审查请求', async () => {
    const fixture = await createReviewFixture()
    const prompt = await createReviewPrompt(fixture.goalId)

    expect(prompt.requestId).toMatch(/^review-/)
    expect(prompt.goalId).toBe(fixture.goalId)
    expect(prompt.baseVersionId).toBe(fixture.workspace.baseVersionId)
    expect(prompt.prompt).toContain('你是 Action OS 的外部 AI 助手')
    expect(prompt.prompt).toContain('WORKPLAN_REVIEW')
    expect(prompt.prompt).toContain(prompt.requestId)
    expect(prompt.prompt).toContain(fixture.workspace.baseVersionId)
    expect(prompt.prompt).toContain(fixture.goalId)
    expect(prompt.prompt).toContain(fixture.phases[0]!.id)
    expect(prompt.prompt).toContain(fixture.tasks[2]!.id)
    expect(prompt.prompt).toContain('禁止使用 HTML 实体编码')
    expect(prompt.prompt).not.toContain('{{')

    const exchange = h.ctx.database.raw
      .prepare('SELECT id, goal_id, scene_code, operation, base_version_id, workspace_revision FROM ai_exchanges WHERE id = ?')
      .get(prompt.requestId) as Record<string, unknown>
    expect(exchange.goal_id).toBe(fixture.goalId)
    expect(exchange.scene_code).toBe('WORKPLAN-REVIEW')
    expect(exchange.operation).toBeNull()
    expect(exchange.base_version_id).toBe(fixture.workspace.baseVersionId)
    expect(exchange.workspace_revision).toBe(fixture.workspace.revision)
  })

  it('导入合法审查 JSON 后只保存发现，不修改 Working Plan、运行时或正式版本', async () => {
    const fixture = await createReviewFixture()
    const prompt = await createReviewPrompt(fixture.goalId)
    const beforeWorkspace = await getWorkspace(h.app, fixture.goalId)
    const beforeReview = await ok<any>(api(h.app, 'GET', `/api/v1/goals/${fixture.goalId}/workplan-review`))
    expect(beforeReview.review).toBeNull()

    const response = buildReview(prompt, [
      validFinding('GOAL', fixture.goalId),
      validFinding('PHASE', fixture.phases[0]!.id, { severity: 'HIGH', title: '阶段任务顺序存在依赖缺口' }),
      validFinding('TASK', fixture.tasks[1]!.id),
    ])
    const result = await importReview(fixture.goalId, response)
    expect(result.valid).toBe(true)
    expect(result.errors).toEqual([])
    expect(result.review.findings).toHaveLength(3)
    expect(result.review.findings[1].severity).toBe('HIGH')
    expect(result.review.findings[0].id).toContain(prompt.requestId)

    const afterReview = await ok<any>(api(h.app, 'GET', `/api/v1/goals/${fixture.goalId}/workplan-review`))
    expect(afterReview.stale).toBe(false)
    expect(afterReview.review.summary).toBe(response.summary)
    expect(afterReview.review.findings.map((finding: any) => finding.nodeId)).toEqual([
      fixture.goalId,
      fixture.phases[0]!.id,
      fixture.tasks[1]!.id,
    ])

    const afterWorkspace = await getWorkspace(h.app, fixture.goalId)
    expect(afterWorkspace.revision).toBe(beforeWorkspace.revision)
    expect(afterWorkspace.baseVersionId).toBe(beforeWorkspace.baseVersionId)
    expect(afterWorkspace.plan).toEqual(beforeWorkspace.plan)
    const overview = await ok<any>(api(h.app, 'GET', `/api/v1/goals/${fixture.goalId}/overview`))
    expect(overview.goal.status).toBe('ACTIVE')
  })

  it('拒绝指向不存在节点的发现，且不会保存这次审查结果', async () => {
    const fixture = await createReviewFixture()
    const prompt = await createReviewPrompt(fixture.goalId)
    const result = await importReview(
      fixture.goalId,
      buildReview(prompt, [validFinding('TASK', 'not-a-real-task-id')]),
    )
    expect(result.valid).toBe(false)
    expect(result.errors[0].code).toBe('ENTITY_NOT_FOUND')
    expect(result.errors[0].path).toBe('findings[0].nodeId')
    expect(result.review).toBeNull()

    const review = await ok<any>(api(h.app, 'GET', `/api/v1/goals/${fixture.goalId}/workplan-review`))
    expect(review.review).toBeNull()
  })

  it('拒绝旧版本基准或生成提示词后已变化的工作区，要求重新审查', async () => {
    const fixture = await createReviewFixture()
    const prompt = await createReviewPrompt(fixture.goalId)
    const workspace = await getWorkspace(h.app, fixture.goalId)
    const plan = workspace.plan as WorkingPlan
    plan.goal.description = '工作区已修改'
    await saveWorkspace(h.app, fixture.goalId, plan, workspace)

    const staleResult = await importReview(fixture.goalId, buildReview(prompt, [validFinding('GOAL', fixture.goalId)]))
    expect(staleResult.valid).toBe(false)
    expect(staleResult.errors.some((issue: any) => issue.code === 'VERSION_CONFLICT')).toBe(true)

    const result = await importReview(
      fixture.goalId,
      buildReview({ ...prompt, baseVersionId: 'old-version-id' }, [validFinding('GOAL', fixture.goalId)]),
    )
    expect(result.valid).toBe(false)
    expect(result.errors.some((issue: any) => issue.code === 'VERSION_CONFLICT')).toBe(true)
  })

  it('校验严格结构、requestId 归属与 JSON 语法', async () => {
    const fixture = await createReviewFixture()
    const prompt = await createReviewPrompt(fixture.goalId)

    const badSyntax = await importReview(fixture.goalId, '{ not json')
    expect(badSyntax.valid).toBe(false)
    expect(badSyntax.errors[0].code).toBe('JSON_PARSE_ERROR')

    const extraField = await importReview(fixture.goalId, {
      ...buildReview(prompt, []),
      extra: 'not allowed',
    })
    expect(extraField.valid).toBe(false)
    expect(extraField.errors.some((issue: any) => issue.code === 'SCHEMA_VALIDATION_ERROR')).toBe(true)

    const wrongRequest = await importReview(
      fixture.goalId,
      buildReview({ ...prompt, requestId: 'review-unknown' }, [validFinding('GOAL', fixture.goalId)]),
    )
    expect(wrongRequest.valid).toBe(false)
    expect(wrongRequest.errors.some((issue: any) => issue.code === 'REQUEST_ID_NOT_FOUND')).toBe(true)

    const wrapped = '```json\n' + JSON.stringify(buildReview(prompt, [validFinding('GOAL', fixture.goalId)])) + '\n```'
    const wrappedResult = await importReview(fixture.goalId, wrapped)
    expect(wrappedResult.valid).toBe(true)
    expect(wrappedResult.warnings.some((issue: any) => issue.code === 'JSON_EXTRACTED')).toBe(true)
  })

  it('审查后工作区再次变化时，已保存的审查结果会被标记为过期', async () => {
    const fixture = await createReviewFixture()
    const prompt = await createReviewPrompt(fixture.goalId)
    await importReview(fixture.goalId, buildReview(prompt, [validFinding('GOAL', fixture.goalId)]))

    const workspace = await getWorkspace(h.app, fixture.goalId)
    const plan = workspace.plan as WorkingPlan
    plan.goal.title = '调整后的目标名称'
    await saveWorkspace(h.app, fixture.goalId, plan, workspace)

    const review = await ok<any>(api(h.app, 'GET', `/api/v1/goals/${fixture.goalId}/workplan-review`))
    expect(review.review).not.toBeNull()
    expect(review.stale).toBe(true)
    expect(review.staleReason).toContain('已经发生变化')
  })
})

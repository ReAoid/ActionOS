import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { WorkingPlan } from '@actionos/schemas'
import {
  api,
  commitWorkspace,
  confirmRecord,
  createGoal,
  createHarness,
  createPlanFixture,
  expectStatus,
  getWorkspace,
  ok,
  phaseInput,
  saveWorkspace,
  scheduleTask,
  taskInput,
  type TestHarness,
} from './helpers.js'

let h: TestHarness
beforeEach(async () => {
  h = await createHarness()
})
afterEach(async () => {
  await h.close()
})

describe('Goal 创建与初始正式版本', () => {
  it('在同一事务中创建 Goal、V1、Working Plan 并指向 V1', async () => {
    const created = await createGoal(h.app)
    expect(created.goal.status).toBe('ACTIVE')
    expect(created.goal.priority).toBe('MEDIUM')
    expect(created.planVersion.versionNumber).toBe(1)
    expect(created.planVersion.parentVersionId).toBeNull()
    expect(created.workingPlan.baseVersionId).toBe(created.planVersion.id)
    expect(created.workingPlan.revision).toBe(0)
    expect(created.workingPlan.plan.goal.id).toBe(created.goal.id)
    expect(created.workingPlan.plan.phases).toEqual([])
    expect(created.workingPlan.plan.tasks).toEqual([])
    expect(created.workingPlan.plan).not.toHaveProperty('status')
    expect(created.workingPlan.plan.goal).not.toHaveProperty('priority')
    const overview = await ok(api(h.app, 'GET', `/api/v1/goals/${created.goal.id}/overview`))
    expect(overview.hasPhases).toBe(false)
    expect(overview.progress).toBeNull()
    expect(overview.headVersion.id).toBe(created.planVersion.id)
  })

  it('创建 Goal 的输入校验拒绝空标题和日期逆序', async () => {
    await expectStatus(
      api(h.app, 'POST', '/api/v1/goals', {
        title: ' ',
        expectedResult: 'x',
        completionCriteria: ['x'],
      }),
      400,
      'VALIDATION_ERROR',
    )
    await expectStatus(
      api(h.app, 'POST', '/api/v1/goals', {
        title: 'x',
        expectedResult: 'x',
        completionCriteria: ['x'],
        startDate: '2026-12-21',
        dueDate: '2026-12-20',
      }),
      400,
      'VALIDATION_ERROR',
    )
  })

  it('列表支持状态、优先级、关键词筛选且默认排除软删除', async () => {
    const first = await createGoal(h.app, { title: '学习 TypeScript', priority: 'HIGH' })
    await createGoal(h.app, { title: '锻炼身体', priority: 'LOW' })
    const filtered = await api(h.app, 'GET', '/api/v1/goals?priority=HIGH&keyword=TypeScript')
    const body = filtered.json()
    expect(body.data).toHaveLength(1)
    expect(body.data[0].id).toBe(first.goal.id)
    expect(body.data[0].hasPhases).toBe(false)
    await ok(api(h.app, 'DELETE', `/api/v1/goals/${first.goal.id}`))
    const visible = await api(h.app, 'GET', '/api/v1/goals')
    expect(visible.json().data.map((g: any) => g.id)).not.toContain(first.goal.id)
    const withDeleted = await api(h.app, 'GET', '/api/v1/goals?includeDeleted=true')
    expect(withDeleted.json().data.map((g: any) => g.id)).toContain(first.goal.id)
    await ok(api(h.app, 'POST', `/api/v1/goals/${first.goal.id}/restore`))
    expect((await ok(api(h.app, 'GET', `/api/v1/goals/${first.goal.id}`))).goal.deletedAt).toBeNull()
  })

  it('Goal 生命周期操作受状态机约束，暂停不批量改子实体', async () => {
    const fixture = await createPlanFixture(h.app, {
      phases: [{ name: '阶段一' }],
      tasks: [{ title: '任务一', phaseIndex: 0 }],
    })
    const goalId = fixture.goalId
    const paused = await ok(api(h.app, 'POST', `/api/v1/goals/${goalId}/actions`, { action: 'PAUSE' }))
    expect(paused.status).toBe('ON_HOLD')
    const phase = await ok(api(h.app, 'GET', `/api/v1/phases/${fixture.phases[0]!.id}`))
    expect(phase.status).toBe('NOT_STARTED')
    const task = await ok(api(h.app, 'GET', `/api/v1/tasks/${fixture.tasks[0]!.id}`))
    expect(task.status).toBe('TODO')
    await expectStatus(api(h.app, 'POST', `/api/v1/goals/${goalId}/actions`, { action: 'PAUSE' }), 409, 'INVALID_STATE_TRANSITION')
    const resumed = await ok(api(h.app, 'POST', `/api/v1/goals/${goalId}/actions`, { action: 'RESUME' }))
    expect(resumed.status).toBe('ACTIVE')
    const terminated = await ok(api(h.app, 'POST', `/api/v1/goals/${goalId}/actions`, { action: 'TERMINATE' }))
    expect(terminated.status).toBe('TERMINATED')
    await expectStatus(api(h.app, 'POST', `/api/v1/goals/${goalId}/actions`, { action: 'RESUME' }), 409, 'INVALID_STATE_TRANSITION')
    await expectStatus(api(h.app, 'POST', `/api/v1/goals/${goalId}/actions`, { action: 'TERMINATE' }), 409, 'INVALID_STATE_TRANSITION')
  })

  it('运行时 PATCH 只能修改优先级，不修改正式定义', async () => {
    const created = await createGoal(h.app)
    const goalId = created.goal.id
    const updated = await ok(api(h.app, 'PATCH', `/api/v1/goals/${goalId}/runtime`, { priority: 'HIGH' }))
    expect(updated.priority).toBe('HIGH')
    await expectStatus(
      api(h.app, 'PATCH', `/api/v1/goals/${goalId}/runtime`, { title: '不能这样改', priority: 'HIGH' }),
      400,
      'VALIDATION_ERROR',
    )
    const detail = await ok(api(h.app, 'GET', `/api/v1/goals/${goalId}`))
    expect(detail.goal.title).toBe(created.goal.title)
  })

  it('Goal 详情返回当前正式版本与必要的 Phase / Task 摘要', async () => {
    const f = await createPlanFixture(h.app, {
      phases: [{ name: '阶段一' }],
      tasks: [{ title: '任务一', phaseIndex: 0 }],
    })
    const detail = await ok(api(h.app, 'GET', `/api/v1/goals/${f.goalId}`))
    expect(detail.goal.id).toBe(f.goalId)
    expect(detail.headVersion.id).toBe(f.commit.planVersion.id)
    expect(detail.phases).toHaveLength(1)
    expect(detail.phases[0].id).toBe(f.phases[0]!.id)
    expect(detail.phases[0].progress).toEqual({ completedTasks: 0, totalTasks: 1 })
    expect(detail.tasks).toHaveLength(1)
    expect(detail.tasks[0].id).toBe(f.tasks[0]!.id)
    expect(detail.tasks[0].phaseName).toBe('阶段一')
  })
})

describe('Working Plan 与 PlanVersion', () => {
  it('保存草稿不影响正式版本；正式提交生成线性 V2 并保留稳定 ID', async () => {
    const created = await createGoal(h.app)
    const goalId = created.goal.id
    const ws = await getWorkspace(h.app, goalId)
    const plan = ws.plan as WorkingPlan
    const phase = phaseInput(goalId, 1, '基础阶段')
    const task = taskInput(goalId, phase.id, '学习第一章')
    plan.phases = [phase]
    plan.tasks = [task]
    const saved = await saveWorkspace(h.app, goalId, plan, ws)
    expect(saved.revision).toBe(1)
    expect(saved.baseVersionId).toBe(created.planVersion.id)
    // Saving a draft must not alter the official tables or create a version.
    expect((await ok(api(h.app, 'GET', `/api/v1/goals/${goalId}/plan-versions`)))).toHaveLength(1)
    expect((await api(h.app, 'GET', `/api/v1/tasks/${task.id}`)).statusCode).toBe(404)
    const diff = await ok(api(h.app, 'GET', `/api/v1/goals/${goalId}/working-plan/diff`))
    expect(diff.summary.added).toBe(2)
    const validated = await ok(api(h.app, 'POST', `/api/v1/goals/${goalId}/working-plan/validate`, {}))
    expect(validated.valid).toBe(true)
    const committed = await commitWorkspace(h.app, goalId, '创建阶段和任务', { baseVersionId: saved.baseVersionId })
    expect(committed.planVersion.versionNumber).toBe(2)
    expect(committed.planVersion.parentVersionId).toBe(created.planVersion.id)
    expect(committed.workingPlan.baseVersionId).toBe(committed.planVersion.id)
    const officialTask = committed.workingPlan.plan.tasks[0]
    expect(officialTask.id).not.toBe(task.id)
    const taskDetail = await ok(api(h.app, 'GET', `/api/v1/tasks/${officialTask.id}`))
    expect(taskDetail.title).toBe('学习第一章')
    expect(taskDetail.status).toBe('TODO')
    expect(taskDetail.priority).toBe('MEDIUM')
    const overview = await ok(api(h.app, 'GET', `/api/v1/goals/${goalId}/overview`))
    expect(overview.hasPhases).toBe(true)
    expect(overview.progress).toEqual({ acceptedPhases: 0, totalPhases: 1 })
    expect(overview.currentPhase.name).toBe('基础阶段')
  })

  it('并发令牌缺失或过期时拒绝覆盖；冲突后草稿保持', async () => {
    const created = await createGoal(h.app)
    const goalId = created.goal.id
    const ws = await getWorkspace(h.app, goalId)
    await expectStatus(
      api(h.app, 'PUT', `/api/v1/goals/${goalId}/working-plan`, {
        baseVersionId: ws.baseVersionId,
        plan: ws.plan,
      }),
      400,
      'VALIDATION_ERROR',
    )
    await expectStatus(
      api(h.app, 'PUT', `/api/v1/goals/${goalId}/working-plan`, {
        baseVersionId: ws.baseVersionId,
        expectedRevision: 99,
        plan: ws.plan,
      }),
      409,
      'VERSION_CONFLICT',
    )
    const plan = ws.plan as WorkingPlan
    plan.phases = [phaseInput(goalId, 1, '阶段')]
    const saved = await saveWorkspace(h.app, goalId, plan, ws)
    expect(saved.revision).toBe(1)
    await expectStatus(
      api(h.app, 'PUT', `/api/v1/goals/${goalId}/working-plan`, {
        baseVersionId: ws.baseVersionId,
        expectedRevision: ws.revision,
        plan: ws.plan,
      }),
      409,
      'VERSION_CONFLICT',
    )
    const latest = await getWorkspace(h.app, goalId)
    expect(latest.revision).toBe(1)
  })

  it('正式提交必须携带并匹配当前工作区 revision，过期 revision 不创建新版本', async () => {
    const created = await createGoal(h.app)
    const goalId = created.goal.id
    const ws = await getWorkspace(h.app, goalId)
    const plan = ws.plan as WorkingPlan
    plan.goal.title = '提交并发保护'
    const saved = await saveWorkspace(h.app, goalId, plan, ws)

    await expectStatus(
      api(h.app, 'POST', `/api/v1/goals/${goalId}/working-plan/commit`, {
        baseVersionId: saved.baseVersionId,
        changeReason: '缺少 revision 令牌',
        reopenPhaseIds: [],
      }),
      400,
      'VALIDATION_ERROR',
    )
    await expectStatus(
      api(h.app, 'POST', `/api/v1/goals/${goalId}/working-plan/commit`, {
        baseVersionId: saved.baseVersionId,
        expectedRevision: saved.revision - 1,
        changeReason: '过期 revision',
        reopenPhaseIds: [],
      }),
      409,
      'VERSION_CONFLICT',
    )
    expect(await ok(api(h.app, 'GET', `/api/v1/goals/${goalId}/plan-versions`))).toHaveLength(1)

    // 草稿被后续编辑推高 revision 后，之前锁定的 revision 不能提交。
    const later = await getWorkspace(h.app, goalId)
    const nextPlan = later.plan as WorkingPlan
    nextPlan.goal.description = '另一个编辑者继续修改草稿'
    const nextSaved = await saveWorkspace(h.app, goalId, nextPlan, later)
    expect(nextSaved.revision).toBe(saved.revision + 1)
    await expectStatus(
      api(h.app, 'POST', `/api/v1/goals/${goalId}/working-plan/commit`, {
        baseVersionId: nextSaved.baseVersionId,
        expectedRevision: saved.revision,
        changeReason: '使用过期 revision 提交',
        reopenPhaseIds: [],
      }),
      409,
      'VERSION_CONFLICT',
    )
    expect(await ok(api(h.app, 'GET', `/api/v1/goals/${goalId}/plan-versions`))).toHaveLength(1)
  })

  it('正式提交后更新正式定义但保留 Task ID、优先级、日程与执行事实', async () => {
    const fixture = await createPlanFixture(h.app, {
      phases: [{ name: '阶段一' }],
      tasks: [{ title: '原始任务', phaseIndex: 0 }],
    })
    const goalId = fixture.goalId
    const taskId = fixture.tasks[0]!.id
    const phaseId = fixture.phases[0]!.id
    await ok(api(h.app, 'POST', `/api/v1/phases/${phaseId}/actions`, { action: 'START' }))
    await ok(api(h.app, 'PATCH', `/api/v1/tasks/${taskId}/runtime`, { priority: 'HIGH', estimatedDuration: 45 }))
    const pending = await scheduleTask(h.app, taskId, '2026-12-21', { estimatedDuration: 45 })
    const ws = await getWorkspace(h.app, goalId)
    const plan = ws.plan as WorkingPlan
    plan.goal.title = '修改后的目标'
    plan.tasks[0]!.title = '修改后的任务'
    plan.tasks[0]!.execution30 = '修改后的30%标准'
    const saved = await saveWorkspace(h.app, goalId, plan, ws)
    const committed = await commitWorkspace(h.app, goalId, '调整任务定义', { baseVersionId: saved.baseVersionId })
    expect(committed.planVersion.versionNumber).toBe(3)
    const detail = await ok(api(h.app, 'GET', `/api/v1/tasks/${taskId}`))
    expect(detail.id).toBe(taskId)
    expect(detail.title).toBe('修改后的任务')
    expect(detail.priority).toBe('HIGH')
    expect(detail.estimatedDuration).toBe(45)
    expect(detail.plannedDate).toBe('2026-12-21')
    expect(detail.status).toBe('TODO')
    expect(detail.executionRecords).toHaveLength(1)
    expect(detail.executionRecords[0].id).toBe(pending.id)
    expect(detail.executionRecords[0].taskSnapshot.title).toBe('原始任务')
    const goal = await ok(api(h.app, 'GET', `/api/v1/goals/${goalId}`))
    expect(goal.goal.title).toBe('修改后的目标')
    expect(goal.goal.status).toBe('ACTIVE')
    const phase = await ok(api(h.app, 'GET', `/api/v1/phases/${phaseId}`))
    expect(phase.status).toBe('ACTIVE')
  })

  it('恢复历史版本只复制到工作区，不改变 HEAD；再次提交生成线性新版本', async () => {
    const fixture = await createPlanFixture(h.app, {
      phases: [{ name: '阶段一' }],
      tasks: [{ title: '任务一', phaseIndex: 0 }],
    })
    const goalId = fixture.goalId
    const v2Id = fixture.commit.planVersion.id
    const ws = await getWorkspace(h.app, goalId)
    const plan = ws.plan as WorkingPlan
    plan.goal.description = '第二版描述'
    plan.tasks[0]!.title = '任务一改名'
    const saved = await saveWorkspace(h.app, goalId, plan, ws)
    const v3 = await commitWorkspace(h.app, goalId, '调整任务', { baseVersionId: saved.baseVersionId })
    const v3Id = v3.planVersion.id
    const v1 = (await ok(api(h.app, 'GET', `/api/v1/goals/${goalId}/plan-versions`))).find((v: any) => v.versionNumber === 1)
    const restored = await ok(
      api(h.app, 'POST', `/api/v1/goals/${goalId}/working-plan/restore`, {
        sourceVersionId: v1.id,
        baseVersionId: v3Id,
      }),
    )
    expect(restored.headVersionId).toBe(v3Id)
    expect(restored.workingPlan.baseVersionId).toBe(v3Id)
    expect(restored.workingPlan.plan.phases).toEqual([])
    const versions = await ok(api(h.app, 'GET', `/api/v1/goals/${goalId}/plan-versions`))
    expect(versions.map((v: any) => v.versionNumber)).toEqual([3, 2, 1])
    const taskStillExists = await ok(api(h.app, 'GET', `/api/v1/tasks/${fixture.tasks[0]!.id}`))
    // Restoring a historical version only changes the editable workspace. The
    // current formal plan (and its membership flags) remain untouched until commit.
    expect(taskStillExists.removedFromPlanAt).toBeNull()
    const v4 = await commitWorkspace(h.app, goalId, '重新采用初始目标定义')
    expect(v4.planVersion.versionNumber).toBe(4)
    expect(v4.planVersion.parentVersionId).toBe(v3Id)
    const snapshot = await ok(api(h.app, 'GET', `/api/v1/plan-versions/${v2Id}/snapshot`))
    expect(snapshot.snapshot.tasks[0].title).toBe('任务一')
    const detail = await ok(api(h.app, 'GET', `/api/v1/tasks/${fixture.tasks[0]!.id}`))
    expect(detail.removedFromPlanAt).not.toBeNull()
    expect(detail.id).toBe(fixture.tasks[0]!.id)
    expect(detail.status).toBe('TODO')
  })

  it('已从当前计划移出的任务保留历史事实，重新加入沿用原 ID', async () => {
    const fixture = await createPlanFixture(h.app, {
      phases: [{ name: '阶段一' }],
      tasks: [{ title: '任务一', phaseIndex: 0 }],
    })
    const goalId = fixture.goalId
    const taskId = fixture.tasks[0]!.id
    await ok(api(h.app, 'POST', `/api/v1/phases/${fixture.phases[0]!.id}/actions`, { action: 'START' }))
    const record = await scheduleTask(h.app, taskId, '2026-12-22')
    const ws = await getWorkspace(h.app, goalId)
    const plan = ws.plan as WorkingPlan
    const removedTask = plan.tasks[0]!
    plan.tasks = []
    const saved = await saveWorkspace(h.app, goalId, plan, ws)
    const v3 = await commitWorkspace(h.app, goalId, '从当前计划移出任务', { baseVersionId: saved.baseVersionId })
    expect(v3.planVersion.versionNumber).toBe(3)
    const removed = await ok(api(h.app, 'GET', `/api/v1/tasks/${taskId}`))
    expect(removed.removedFromPlanAt).not.toBeNull()
    expect(removed.deletedAt).toBeNull()
    expect(removed.status).toBe('TODO')
    expect(removed.executionRecords[0].status).toBe('PENDING')
    const currentTasks = await api(h.app, 'GET', `/api/v1/goals/${goalId}/tasks`)
    expect(currentTasks.json().data).toHaveLength(0)
    const ws2 = await getWorkspace(h.app, goalId)
    const plan2 = ws2.plan as WorkingPlan
    plan2.tasks = [removedTask]
    const saved2 = await saveWorkspace(h.app, goalId, plan2, ws2)
    const v4 = await commitWorkspace(h.app, goalId, '重新加入任务', { baseVersionId: saved2.baseVersionId })
    expect(v4.planVersion.versionNumber).toBe(4)
    const readded = await ok(api(h.app, 'GET', `/api/v1/tasks/${taskId}`))
    expect(readded.removedFromPlanAt).toBeNull()
    expect(readded.executionRecords[0].id).toBe(record.id)
  })

  it('校验拒绝环依赖、自依赖、未知阶段、跨 Goal ID 和重复阶段顺序', async () => {
    const created = await createGoal(h.app)
    const other = await createGoal(h.app)
    const goalId = created.goal.id
    const ws = await getWorkspace(h.app, goalId)
    const plan = ws.plan as WorkingPlan
    const a = taskInput(goalId, null, 'A')
    const b = taskInput(goalId, null, 'B')
    plan.phases = [phaseInput(goalId, 1, 'P1'), phaseInput(goalId, 1, 'P2')]
    plan.tasks = [a, b]
    plan.taskDependencies = [
      { taskId: a.id, dependsOnTaskId: b.id },
      { taskId: b.id, dependsOnTaskId: a.id },
      { taskId: a.id, dependsOnTaskId: a.id },
    ]
    const validation = await ok(api(h.app, 'POST', `/api/v1/goals/${goalId}/working-plan/validate`, { plan }))
    expect(validation.valid).toBe(false)
    expect(validation.errors.map((e: any) => e.code)).toEqual(expect.arrayContaining(['DEPENDENCY_CYCLE', 'SELF_DEPENDENCY', 'PHASE_SEQUENCE']))
    await expectStatus(
      api(h.app, 'PUT', `/api/v1/goals/${goalId}/working-plan`, {
        baseVersionId: ws.baseVersionId,
        expectedRevision: ws.revision,
        plan,
      }, { 'If-Match': ws.etag }),
      422,
      'BUSINESS_RULE_VIOLATION',
    )
    const otherPhase = phaseInput(other.goal.id, 1, '其他目标阶段')
    const plan2 = (await getWorkspace(h.app, goalId)).plan as WorkingPlan
    plan2.phases = [otherPhase]
    await expectStatus(
      api(h.app, 'PUT', `/api/v1/goals/${goalId}/working-plan`, {
        baseVersionId: ws.baseVersionId,
        expectedRevision: ws.revision,
        plan: plan2,
      }, { 'If-Match': ws.etag }),
      422,
      'BUSINESS_RULE_VIOLATION',
    )
  })

  it('同一阶段内的前置依赖是警告而不阻断提交', async () => {
    const created = await createGoal(h.app)
    const goalId = created.goal.id
    const ws = await getWorkspace(h.app, goalId)
    const plan = ws.plan as WorkingPlan
    const phase = phaseInput(goalId, 1, '阶段一')
    const a = taskInput(goalId, phase.id, 'A')
    const b = taskInput(goalId, phase.id, 'B')
    plan.phases = [phase]
    plan.tasks = [a, b]
    plan.taskDependencies = [{ taskId: b.id, dependsOnTaskId: a.id }]
    const validation = await ok(api(h.app, 'POST', `/api/v1/goals/${goalId}/working-plan/validate`, { plan }))
    expect(validation.valid).toBe(true)
    expect(validation.warnings.map((w: any) => w.code)).toContain('SAME_PHASE_DEPENDENCY')
  })

  it('同一 Goal 只能有一个 Working Plan，PlanVersion 不可更新或删除', async () => {
    const created = await createGoal(h.app)
    const goalId = created.goal.id
    expect(h.ctx.database.raw.prepare('SELECT COUNT(*) AS n FROM plan_workspaces WHERE goal_id = ?').get(goalId)).toEqual({ n: 1 })
    const versionId = created.planVersion.id
    expect(() => h.ctx.database.raw.prepare('UPDATE plan_versions SET change_reason = ? WHERE id = ?').run('篡改', versionId)).toThrow()
    expect(() => h.ctx.database.raw.prepare('DELETE FROM plan_versions WHERE id = ?').run(versionId)).toThrow()
    expect((await api(h.app, 'DELETE', `/api/v1/plan-versions/${versionId}`)).statusCode).toBe(404)
  })
})

describe('任务列表查询与父级可用性', () => {
  async function removeTaskFromPlan(goalId: string, taskId: string) {
    const ws = await getWorkspace(h.app, goalId)
    const plan = ws.plan as WorkingPlan
    plan.tasks = plan.tasks.filter((task) => task.id !== taskId)
    plan.taskDependencies = plan.taskDependencies.filter(
      (dependency) => dependency.taskId !== taskId && dependency.dependsOnTaskId !== taskId,
    )
    const saved = await saveWorkspace(h.app, goalId, plan, ws)
    return commitWorkspace(h.app, goalId, '从当前计划移出任务', { baseVersionId: saved.baseVersionId })
  }

  it('返回 goalAvailable / phaseAvailable，正常目标与阶段、无阶段任务及旧字段保持不变', async () => {
    const fixture = await createPlanFixture(h.app, {
      phases: [{ name: '阶段一' }],
      tasks: [
        { title: '阶段任务', phaseIndex: 0 },
        { title: '无阶段任务', phaseIndex: null },
      ],
    })
    const body = (await api(h.app, 'GET', '/api/v1/tasks?pageSize=20')).json()
    expect(body.success).toBe(true)
    expect(body.meta.pagination.total).toBe(2)

    const phaseTask = body.data.find((task: any) => task.id === fixture.tasks[0]!.id)
    expect(phaseTask).toMatchObject({
      id: fixture.tasks[0]!.id,
      goalId: fixture.goalId,
      goalTitle: '通过考试',
      phaseName: '阶段一',
      goalAvailable: true,
      phaseAvailable: true,
      latestExecution: null,
      status: 'TODO',
      removedFromPlanAt: null,
      deletedAt: null,
    })
    expect(phaseTask.phaseId).toBe(fixture.phases[0]!.id)
    expect(phaseTask).toHaveProperty('description')
    expect(phaseTask).toHaveProperty('completionCriteria')
    expect(phaseTask).toHaveProperty('execution30')

    const unphasedTask = body.data.find((task: any) => task.id === fixture.tasks[1]!.id)
    expect(unphasedTask).toMatchObject({
      goalTitle: '通过考试',
      phaseId: null,
      phaseName: null,
      goalAvailable: true,
      phaseAvailable: null,
    })
  })

  it('父级软删除后任务仍按原规则返回，可用性字段准确降级；恢复后重新可用', async () => {
    const fixture = await createPlanFixture(h.app, {
      phases: [{ name: '阶段一' }],
      tasks: [{ title: '父级测试任务', phaseIndex: 0 }],
    })
    const goalId = fixture.goalId
    const phaseId = fixture.phases[0]!.id
    const taskId = fixture.tasks[0]!.id

    await ok(api(h.app, 'DELETE', `/api/v1/goals/${goalId}`))
    const afterGoalDelete = (await api(h.app, 'GET', '/api/v1/tasks?pageSize=20')).json()
    expect(afterGoalDelete.meta.pagination.total).toBe(1)
    expect(afterGoalDelete.data[0]).toMatchObject({
      id: taskId,
      goalId,
      goalTitle: '通过考试',
      phaseName: '阶段一',
      goalAvailable: false,
      phaseAvailable: true,
      deletedAt: null,
    })
    const withDeletedGoal = (await api(h.app, 'GET', '/api/v1/tasks?includeDeleted=true')).json()
    expect(withDeletedGoal.data[0]).toMatchObject({ id: taskId, goalAvailable: false, phaseAvailable: true })

    await ok(api(h.app, 'POST', `/api/v1/goals/${goalId}/restore`))
    const afterGoalRestore = (await api(h.app, 'GET', '/api/v1/tasks')).json()
    expect(afterGoalRestore.data[0]).toMatchObject({ id: taskId, goalAvailable: true, phaseAvailable: true })

    await ok(api(h.app, 'DELETE', `/api/v1/phases/${phaseId}`))
    const afterPhaseDelete = (await api(h.app, 'GET', '/api/v1/tasks')).json()
    expect(afterPhaseDelete.meta.pagination.total).toBe(1)
    expect(afterPhaseDelete.data[0]).toMatchObject({
      id: taskId,
      goalTitle: '通过考试',
      phaseName: '阶段一',
      goalAvailable: true,
      phaseAvailable: false,
    })
    const withDeletedPhase = (await api(h.app, 'GET', '/api/v1/tasks?includeDeleted=true')).json()
    expect(withDeletedPhase.data[0]).toMatchObject({ id: taskId, goalAvailable: true, phaseAvailable: false })

    await ok(api(h.app, 'POST', `/api/v1/phases/${phaseId}/restore`))
    const afterPhaseRestore = (await api(h.app, 'GET', '/api/v1/tasks')).json()
    expect(afterPhaseRestore.data[0]).toMatchObject({ id: taskId, goalAvailable: true, phaseAvailable: true })
  })

  it('默认范围包含已完成和已取消，排除已移出与已软删除；include 参数保持“是否包含”语义', async () => {
    const fixture = await createPlanFixture(h.app, {
      phases: [{ name: '阶段一' }],
      tasks: [
        { title: '待执行任务', phaseIndex: 0 },
        { title: '已完成任务', phaseIndex: 0 },
        { title: '已取消任务', phaseIndex: 0 },
        { title: '已移出任务', phaseIndex: 0 },
        { title: '已删除任务', phaseIndex: 0 },
      ],
    })
    const [todo, completed, cancelled, removed, deleted] = fixture.tasks
    await ok(api(h.app, 'POST', `/api/v1/phases/${fixture.phases[0]!.id}/actions`, { action: 'START' }))
    await ok(api(h.app, 'POST', `/api/v1/tasks/${completed!.id}/actions`, { action: 'START' }))
    await ok(api(h.app, 'POST', `/api/v1/tasks/${completed!.id}/actions`, { action: 'COMPLETE' }))
    await ok(api(h.app, 'POST', `/api/v1/tasks/${cancelled!.id}/actions`, { action: 'CANCEL' }))
    await removeTaskFromPlan(fixture.goalId, removed!.id)
    await ok(api(h.app, 'DELETE', `/api/v1/tasks/${deleted!.id}`))

    const defaultList = (await api(h.app, 'GET', '/api/v1/tasks?pageSize=20')).json()
    expect(defaultList.meta.pagination.total).toBe(3)
    expect(defaultList.data.map((task: any) => task.id).sort()).toEqual(
      [todo!.id, completed!.id, cancelled!.id].sort(),
    )
    expect(defaultList.data.map((task: any) => task.status).sort()).toEqual(['CANCELLED', 'COMPLETED', 'TODO'])

    const withRemoved = (await api(h.app, 'GET', '/api/v1/tasks?includeRemoved=true&pageSize=20')).json()
    expect(withRemoved.meta.pagination.total).toBe(4)
    expect(withRemoved.data.map((task: any) => task.id)).toContain(removed!.id)
    expect(withRemoved.data.map((task: any) => task.id)).not.toContain(deleted!.id)

    const withDeleted = (await api(h.app, 'GET', '/api/v1/tasks?includeDeleted=true&pageSize=20')).json()
    expect(withDeleted.meta.pagination.total).toBe(4)
    expect(withDeleted.data.map((task: any) => task.id)).toContain(deleted!.id)
    expect(withDeleted.data.map((task: any) => task.id)).not.toContain(removed!.id)

    const withBoth = (await api(h.app, 'GET', '/api/v1/tasks?includeRemoved=true&includeDeleted=true&pageSize=20')).json()
    expect(withBoth.meta.pagination.total).toBe(5)
    expect(withBoth.data.map((task: any) => task.id).sort()).toEqual(
      [todo!.id, completed!.id, cancelled!.id, removed!.id, deleted!.id].sort(),
    )
    const bothRemovedAndDeleted = withBoth.data.find((task: any) => task.id === removed!.id)
    expect(bothRemovedAndDeleted.removedFromPlanAt).not.toBeNull()
    const deletedTask = withBoth.data.find((task: any) => task.id === deleted!.id)
    expect(deletedTask.deletedAt).not.toBeNull()
    expect(deletedTask.removedFromPlanAt).toBeNull()
  })

  it('分页、最近更新排序、最近执行字段与软删除恢复历史事实保持不变', async () => {
    const fixture = await createPlanFixture(h.app, {
      phases: [{ name: '阶段一' }],
      tasks: [
        { title: '任务一', phaseIndex: 0 },
        { title: '任务二', phaseIndex: 0 },
        { title: '任务三', phaseIndex: 0 },
      ],
    })
    const [task1, task2, task3] = fixture.tasks
    const phaseId = fixture.phases[0]!.id
    await ok(api(h.app, 'POST', `/api/v1/phases/${phaseId}/actions`, { action: 'START' }))

    const page1 = (await api(h.app, 'GET', '/api/v1/tasks?page=1&pageSize=2')).json()
    expect(page1.meta.pagination).toEqual({ page: 1, pageSize: 2, total: 3, totalPages: 2 })
    expect(page1.data).toHaveLength(2)
    const page2 = (await api(h.app, 'GET', '/api/v1/tasks?page=2&pageSize=2')).json()
    expect(page2.meta.pagination).toEqual({ page: 2, pageSize: 2, total: 3, totalPages: 2 })
    expect(page2.data).toHaveLength(1)

    // 更新一个任务的 updatedAt 后，它应排到列表首位，排序语义仍为 updatedAt DESC。
    await new Promise((resolve) => setTimeout(resolve, 5))
    await ok(api(h.app, 'PATCH', `/api/v1/tasks/${task2!.id}/runtime`, { priority: 'HIGH' }))
    const reordered = (await api(h.app, 'GET', '/api/v1/tasks?pageSize=20')).json()
    expect(reordered.data[0].id).toBe(task2!.id)

    const pending = await scheduleTask(h.app, task1!.id, '2026-12-22', { plannedTime: '09:00', estimatedDuration: 30 })
    let listed = (await api(h.app, 'GET', '/api/v1/tasks?pageSize=20')).json()
    expect(listed.data.find((task: any) => task.id === task1!.id).latestExecution).toEqual({
      id: pending.id,
      status: 'PENDING',
      result: null,
      recordDate: '2026-12-22',
    })

    const confirmed = await confirmRecord(h.app, pending.id, 100, {
      actualDate: '2026-12-22',
      actualContent: '完成全部内容',
    })
    listed = (await api(h.app, 'GET', '/api/v1/tasks?pageSize=20')).json()
    expect(listed.data.find((task: any) => task.id === task1!.id).latestExecution).toEqual({
      id: confirmed.id,
      status: 'CONFIRMED',
      result: 100,
      recordDate: '2026-12-22',
    })

    // 软删除只设置 deletedAt；恢复后任务状态、计划归属与历史执行事实保持不变。
    await ok(api(h.app, 'DELETE', `/api/v1/tasks/${task3!.id}`))
    const withDeleted = (await api(h.app, 'GET', '/api/v1/tasks?includeDeleted=true&pageSize=20')).json()
    expect(withDeleted.data.find((task: any) => task.id === task3!.id).deletedAt).not.toBeNull()
    expect(withDeleted.data.find((task: any) => task.id === task3!.id).removedFromPlanAt).toBeNull()

    const restored = await ok(api(h.app, 'POST', `/api/v1/tasks/${task3!.id}/restore`))
    expect(restored).toMatchObject({
      id: task3!.id,
      status: 'TODO',
      removedFromPlanAt: null,
      deletedAt: null,
    })
    const detail = await ok(api(h.app, 'GET', `/api/v1/tasks/${task3!.id}`))
    expect(detail.status).toBe('TODO')
    expect(detail.removedFromPlanAt).toBeNull()
    expect(detail.executionRecords).toEqual([])

    const task1Detail = await ok(api(h.app, 'GET', `/api/v1/tasks/${task1!.id}`))
    expect(task1Detail.status).toBe('TODO')
    expect(task1Detail.executionRecords).toHaveLength(1)
    expect(task1Detail.executionRecords[0].id).toBe(pending.id)
    expect(task1Detail.executionRecords[0].result).toBe(100)
  })
})

import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { WorkingPlan } from '@actionos/schemas'
import {
  api,
  commitWorkspace,
  completeTask,
  createHarness,
  createPlanFixture,
  expectStatus,
  getWorkspace,
  ok,
  saveWorkspace,
  startTask,
  type TestHarness,
} from './helpers.js'

let h: TestHarness
beforeEach(async () => {
  h = await createHarness()
})
afterEach(async () => {
  await h.close()
})

describe('无阶段 Goal 验收闭环', () => {
  it('全部必要任务完成后进入 PENDING_ACCEPTANCE，FAIL 后继续，最终必须独立 GoalAcceptance', async () => {
    const f = await createPlanFixture(h.app, {
      phases: [],
      tasks: [{ title: '任务A' }, { title: '任务B' }],
    })
    expect(f.phases).toHaveLength(0)
    expect((await ok(api(h.app, 'GET', `/api/v1/goals/${f.goalId}/overview`))).hasPhases).toBe(false)
    const [a, b] = f.tasks
    await startTask(h.app, a!.id)
    await completeTask(h.app, a!.id)
    expect((await ok(api(h.app, 'GET', `/api/v1/goals/${f.goalId}`))).goal.status).toBe('ACTIVE')
    await expectStatus(
      api(h.app, 'POST', `/api/v1/goals/${f.goalId}/acceptance`, { result: 'PASS', evidence: ['x'], reason: 'ok' }),
      409,
      'INVALID_STATE_TRANSITION',
    )
    await startTask(h.app, b!.id)
    await completeTask(h.app, b!.id)
    const pending = await ok(api(h.app, 'GET', `/api/v1/goals/${f.goalId}`))
    expect(pending.goal.status).toBe('PENDING_ACCEPTANCE')
    const overview = await ok(api(h.app, 'GET', `/api/v1/goals/${f.goalId}/overview`))
    expect(overview.hasPhases).toBe(false)
    expect(overview.progress).toBeNull()
    expect(overview.tasks.every((task: any) => task.status === 'COMPLETED')).toBe(true)
    await expectStatus(
      api(h.app, 'POST', `/api/v1/goals/${f.goalId}/acceptance`, { result: 'FAIL', evidence: [] }),
      422,
      'BUSINESS_RULE_VIOLATION',
    )
    await expectStatus(
      api(h.app, 'POST', `/api/v1/goals/${f.goalId}/acceptance`, { result: 'PASS', evidence: [], reason: '没有证据' }),
      422,
      'BUSINESS_RULE_VIOLATION',
    )
    const failed = await ok(
      api(h.app, 'POST', `/api/v1/goals/${f.goalId}/acceptance`, {
        result: 'FAIL',
        reason: '成果仍需补充',
        evidence: ['暂未达到最终标准'],
      }),
    )
    expect(failed.acceptance.result).toBe('FAIL')
    expect(failed.goal.status).toBe('ACTIVE')
    await ok(api(h.app, 'POST', `/api/v1/goals/${f.goalId}/actions`, { action: 'REQUEST_ACCEPTANCE' }))
    expect((await ok(api(h.app, 'GET', `/api/v1/goals/${f.goalId}`))).goal.status).toBe('PENDING_ACCEPTANCE')
    const passed = await ok(
      api(h.app, 'POST', `/api/v1/goals/${f.goalId}/acceptance`, {
        result: 'PASS',
        reason: '完成标准已满足',
        evidence: ['所有科目的通过证明'],
      }),
    )
    expect(passed.acceptance.result).toBe('PASS')
    expect(passed.goal.status).toBe('COMPLETED')
    const acceptances = await ok(api(h.app, 'GET', `/api/v1/goals/${f.goalId}/acceptances`))
    expect(acceptances.map((item: any) => item.result)).toEqual(['PASS', 'FAIL'])
  })

  it('无阶段目标在零任务时不能请求验收，避免空目标被误确认', async () => {
    const created = await createPlanFixture(h.app, { phases: [], tasks: [] })
    await expectStatus(
      api(h.app, 'POST', `/api/v1/goals/${created.goalId}/actions`, { action: 'REQUEST_ACCEPTANCE' }),
      422,
      'BUSINESS_RULE_VIOLATION',
    )
  })
})

describe('阶段推进、阶段验收与重新打开', () => {
  it('阶段任务全部完成后进入待验收，验收通过后才能开始下一阶段，目标仍需独立验收', async () => {
    const f = await createPlanFixture(h.app, {
      phases: [{ name: '阶段一' }, { name: '阶段二' }],
      tasks: [
        { title: '任务一', phaseIndex: 0 },
        { title: '任务二', phaseIndex: 1 },
      ],
    })
    const [p1, p2] = f.phases
    const [t1, t2] = f.tasks
    await expectStatus(api(h.app, 'POST', `/api/v1/phases/${p2!.id}/actions`, { action: 'START' }), 409, 'INVALID_STATE_TRANSITION')
    await ok(api(h.app, 'POST', `/api/v1/phases/${p1!.id}/actions`, { action: 'START' }))
    await expectStatus(api(h.app, 'POST', `/api/v1/tasks/${t1!.id}/actions`, { action: 'COMPLETE' }), 409, 'INVALID_STATE_TRANSITION')
    await startTask(h.app, t1!.id)
    await completeTask(h.app, t1!.id)
    let phase1 = await ok(api(h.app, 'GET', `/api/v1/phases/${p1!.id}`))
    expect(phase1.status).toBe('PENDING_ACCEPTANCE')
    let goal = await ok(api(h.app, 'GET', `/api/v1/goals/${f.goalId}`))
    expect(goal.goal.status).toBe('ACTIVE')
    const failed = await ok(
      api(h.app, 'POST', `/api/v1/phases/${p1!.id}/acceptance`, { result: 'FAIL', reason: '还需补充', evidence: [] }),
    )
    expect(failed.acceptance.result).toBe('FAIL')
    expect(failed.phase.status).toBe('ACTIVE')
    // Completing a task does not re-trigger pending automatically after an explicit FAIL.
    await ok(api(h.app, 'PATCH', `/api/v1/tasks/${t1!.id}/runtime`, { priority: 'HIGH' }))
    expect((await ok(api(h.app, 'GET', `/api/v1/phases/${p1!.id}`))).status).toBe('ACTIVE')
    // Use a formal plan change to create a fresh opportunity, or an explicit acceptance attempt would now be blocked.
    const ws = await getWorkspace(h.app, f.goalId)
    const plan = ws.plan as WorkingPlan
    plan.phases[0]!.description = '根据反馈补充说明'
    const saved = await saveWorkspace(h.app, f.goalId, plan, ws)
    await commitWorkspace(h.app, f.goalId, '根据阶段验收反馈调整阶段', { baseVersionId: saved.baseVersionId })
    phase1 = await ok(api(h.app, 'GET', `/api/v1/phases/${p1!.id}`))
    expect(phase1.status).toBe('PENDING_ACCEPTANCE')
    const passed1 = await ok(
      api(h.app, 'POST', `/api/v1/phases/${p1!.id}/acceptance`, { result: 'PASS', reason: '阶段成果达标', evidence: [] }),
    )
    expect(passed1.acceptance.result).toBe('PASS')
    expect(passed1.phase.status).toBe('ACCEPTED')
    goal = await ok(api(h.app, 'GET', `/api/v1/goals/${f.goalId}`))
    expect(goal.goal.status).toBe('ACTIVE')
    await ok(api(h.app, 'POST', `/api/v1/phases/${p2!.id}/actions`, { action: 'START' }))
    await startTask(h.app, t2!.id)
    await completeTask(h.app, t2!.id)
    await ok(api(h.app, 'POST', `/api/v1/phases/${p2!.id}/acceptance`, { result: 'PASS', reason: '第二阶段达标', evidence: [] }))
    goal = await ok(api(h.app, 'GET', `/api/v1/goals/${f.goalId}`))
    expect(goal.goal.status).toBe('PENDING_ACCEPTANCE')
    const overview = await ok(api(h.app, 'GET', `/api/v1/goals/${f.goalId}/overview`))
    expect(overview.progress).toEqual({ acceptedPhases: 2, totalPhases: 2 })
    expect(overview.prerequisites.met).toBe(true)
    const completed = await ok(
      api(h.app, 'POST', `/api/v1/goals/${f.goalId}/acceptance`, {
        result: 'PASS',
        reason: '目标验收通过',
        evidence: ['最终成果'],
      }),
    )
    expect(completed.goal.status).toBe('COMPLETED')
    const phaseHistory = await ok(api(h.app, 'GET', `/api/v1/phases/${p1!.id}/acceptances`))
    expect(phaseHistory.map((item: any) => item.result)).toEqual(['PASS', 'FAIL'])
  })

  it('重新打开已验收阶段必须通过正式提交；保存暂停前状态，等待明确恢复，重新验收后才恢复后续阶段', async () => {
    const f = await createPlanFixture(h.app, {
      phases: [{ name: '阶段一' }, { name: '阶段二' }],
      tasks: [
        { title: '任务一', phaseIndex: 0 },
        { title: '任务二', phaseIndex: 1 },
      ],
    })
    const [p1, p2] = f.phases
    const [t1, t2] = f.tasks
    for (const [phase, task] of [[p1!, t1!], [p2!, t2!]] as const) {
      await ok(api(h.app, 'POST', `/api/v1/phases/${phase.id}/actions`, { action: 'START' }))
      await startTask(h.app, task.id)
      await completeTask(h.app, task.id)
      await ok(api(h.app, 'POST', `/api/v1/phases/${phase.id}/acceptance`, { result: 'PASS', reason: '达标', evidence: [] }))
    }
    expect((await ok(api(h.app, 'GET', `/api/v1/goals/${f.goalId}`))).goal.status).toBe('PENDING_ACCEPTANCE')
    const ws = await getWorkspace(h.app, f.goalId)
    const plan = ws.plan as WorkingPlan
    plan.goal.description = '重新打开第一阶段以补齐成果'
    plan.phases[0]!.description = '重新打开阶段一后的新说明'
    const saved = await saveWorkspace(h.app, f.goalId, plan, ws)
    const validation = await ok(api(h.app, 'POST', `/api/v1/goals/${f.goalId}/working-plan/validate`, {}))
    expect(validation.requiredConfirmations.map((item: any) => item.phaseId)).toContain(p1!.id)
    await expectStatus(
      api(h.app, 'POST', `/api/v1/goals/${f.goalId}/working-plan/commit`, {
        baseVersionId: saved.baseVersionId,
        expectedRevision: saved.revision,
        changeReason: '只修改目标描述但不重开已验收阶段',
        reopenPhaseIds: [],
      }),
      422,
      'BUSINESS_RULE_VIOLATION',
    )
    const reopened = await commitWorkspace(h.app, f.goalId, '重新打开第一阶段', {
      baseVersionId: saved.baseVersionId,
      expectedRevision: saved.revision,
      reopenPhaseIds: [p1!.id],
    })
    expect(reopened.reopenedPhaseIds).toEqual([p1!.id])
    expect((await ok(api(h.app, 'GET', `/api/v1/goals/${f.goalId}`))).goal.status).toBe('ACTIVE')
    let phase1 = await ok(api(h.app, 'GET', `/api/v1/phases/${p1!.id}`))
    let phase2 = await ok(api(h.app, 'GET', `/api/v1/phases/${p2!.id}`))
    expect(phase1.status).toBe('ON_HOLD')
    expect(phase1.statusBeforeHold).toBe('ACCEPTED')
    expect(phase2.status).toBe('ON_HOLD')
    expect(phase2.statusBeforeHold).toBe('ACCEPTED')
    await expectStatus(api(h.app, 'POST', `/api/v1/phases/${p2!.id}/actions`, { action: 'RESUME' }), 409, 'INVALID_STATE_TRANSITION')
    const resumed = await ok(api(h.app, 'POST', `/api/v1/phases/${p1!.id}/actions`, { action: 'RESUME' }))
    // All tasks were already complete, so the explicitly resumed reopened phase
    // is immediately ready for a new acceptance (not auto-accepted).
    expect(resumed.status).toBe('PENDING_ACCEPTANCE')
    expect(resumed.statusBeforeHold).toBe('ACCEPTED')
    expect((await ok(api(h.app, 'GET', `/api/v1/phases/${p2!.id}`))).status).toBe('ON_HOLD')
    const failed = await ok(
      api(h.app, 'POST', `/api/v1/phases/${p1!.id}/acceptance`, { result: 'FAIL', reason: '还需要继续完善', evidence: [] }),
    )
    expect(failed.phase.status).toBe('ACTIVE')
    expect((await ok(api(h.app, 'GET', `/api/v1/phases/${p2!.id}`))).status).toBe('ON_HOLD')
    // Move the reopened phase back to pending through a formal change after the failed re-acceptance.
    const ws2 = await getWorkspace(h.app, f.goalId)
    const plan2 = ws2.plan as WorkingPlan
    plan2.phases[0]!.description = '再次补充阶段说明'
    const saved2 = await saveWorkspace(h.app, f.goalId, plan2, ws2)
    await commitWorkspace(h.app, f.goalId, '补充阶段一说明', { baseVersionId: saved2.baseVersionId })
    phase1 = await ok(api(h.app, 'GET', `/api/v1/phases/${p1!.id}`))
    expect(phase1.status).toBe('PENDING_ACCEPTANCE')
    const passed = await ok(
      api(h.app, 'POST', `/api/v1/phases/${p1!.id}/acceptance`, { result: 'PASS', reason: '重新验收通过', evidence: [] }),
    )
    expect(passed.phase.status).toBe('ACCEPTED')
    phase2 = await ok(api(h.app, 'GET', `/api/v1/phases/${p2!.id}`))
    expect(phase2.status).toBe('ACCEPTED')
    expect(phase2.statusBeforeHold).toBeNull()
    const goal = await ok(api(h.app, 'GET', `/api/v1/goals/${f.goalId}`))
    expect(goal.goal.status).toBe('PENDING_ACCEPTANCE')
    const phaseHistory = await ok(api(h.app, 'GET', `/api/v1/phases/${p1!.id}/acceptances`))
    expect(phaseHistory.map((item: any) => item.result)).toEqual(['PASS', 'FAIL', 'PASS'])
    expect(phaseHistory).toHaveLength(3)
    const phase2History = await ok(api(h.app, 'GET', `/api/v1/phases/${p2!.id}/acceptances`))
    expect(phase2History).toHaveLength(1)
  })

  it('已验收阶段不能通过普通 RESUME 绕过；阶段暂停不批量修改任务状态', async () => {
    const f = await createPlanFixture(h.app, {
      phases: [{ name: '阶段一' }, { name: '阶段二' }],
      tasks: [{ title: '任务一', phaseIndex: 0 }, { title: '任务二', phaseIndex: 1 }],
    })
    const [p1, p2] = f.phases
    const [t1] = f.tasks
    await ok(api(h.app, 'POST', `/api/v1/phases/${p1!.id}/actions`, { action: 'START' }))
    await startTask(h.app, t1!.id)
    await ok(api(h.app, 'POST', `/api/v1/phases/${p1!.id}/actions`, { action: 'PAUSE' }))
    let paused = await ok(api(h.app, 'GET', `/api/v1/phases/${p1!.id}`))
    expect(paused.status).toBe('ON_HOLD')
    expect(paused.statusBeforeHold).toBe('ACTIVE')
    expect((await ok(api(h.app, 'GET', `/api/v1/tasks/${t1!.id}`))).status).toBe('IN_PROGRESS')
    paused = await ok(api(h.app, 'POST', `/api/v1/phases/${p1!.id}/actions`, { action: 'RESUME' }))
    expect(paused.status).toBe('ACTIVE')
    expect(paused.statusBeforeHold).toBeNull()
    await completeTask(h.app, t1!.id)
    await ok(api(h.app, 'POST', `/api/v1/phases/${p1!.id}/acceptance`, { result: 'PASS', reason: '通过', evidence: [] }))
    await expectStatus(api(h.app, 'POST', `/api/v1/phases/${p1!.id}/actions`, { action: 'RESUME' }), 409, 'INVALID_STATE_TRANSITION')
    await expectStatus(api(h.app, 'POST', `/api/v1/phases/${p1!.id}/actions`, { action: 'START' }), 409, 'INVALID_STATE_TRANSITION')
    // A soft delete only changes deletedAt; a second active phase is still blocked by the business state check.
    await ok(api(h.app, 'POST', `/api/v1/phases/${p2!.id}/actions`, { action: 'START' }))
    expect((await ok(api(h.app, 'GET', `/api/v1/phases/${p2!.id}`))).status).toBe('ACTIVE')
  })
})

describe('任务状态机、依赖与 Goal 重新打开', () => {
  it('Task START/PAUSE/RESUME/RESET/COMPLETE/CANCEL 受状态与依赖约束', async () => {
    const f = await createPlanFixture(h.app, {
      phases: [{ name: '阶段一' }],
      tasks: [{ title: '前置任务', phaseIndex: 0 }, { title: '下游任务', phaseIndex: 0 }],
    })
    const [a, b] = f.tasks
    const plan = f.plan
    plan.taskDependencies = [{ taskId: b!.id, dependsOnTaskId: a!.id }]
    const ws = await getWorkspace(h.app, f.goalId)
    const saved = await saveWorkspace(h.app, f.goalId, { ...ws.plan, taskDependencies: plan.taskDependencies }, ws)
    await commitWorkspace(h.app, f.goalId, '添加前置依赖', { baseVersionId: saved.baseVersionId })
    await ok(api(h.app, 'POST', `/api/v1/phases/${f.phases[0]!.id}/actions`, { action: 'START' }))
    await expectStatus(api(h.app, 'POST', `/api/v1/tasks/${b!.id}/actions`, { action: 'START' }), 422, 'BUSINESS_RULE_VIOLATION')
    await startTask(h.app, a!.id)
    const pausedTask = await ok(api(h.app, 'POST', `/api/v1/tasks/${a!.id}/actions`, { action: 'PAUSE' }))
    expect(pausedTask.status).toBe('PAUSED')
    const resumedTask = await ok(api(h.app, 'POST', `/api/v1/tasks/${a!.id}/actions`, { action: 'RESUME' }))
    expect(resumedTask.status).toBe('IN_PROGRESS')
    const resetTask = await ok(api(h.app, 'POST', `/api/v1/tasks/${a!.id}/actions`, { action: 'PAUSE' }))
    expect(resetTask.status).toBe('PAUSED')
    expect((await ok(api(h.app, 'POST', `/api/v1/tasks/${a!.id}/actions`, { action: 'RESET' }))).status).toBe('TODO')
    await startTask(h.app, a!.id)
    await completeTask(h.app, a!.id)
    await startTask(h.app, b!.id)
    await completeTask(h.app, b!.id)
    expect((await ok(api(h.app, 'GET', `/api/v1/phases/${f.phases[0]!.id}`))).status).toBe('PENDING_ACCEPTANCE')
    // A new task can still be cancelled; cancellation is not a physical delete.
    const ws2 = await getWorkspace(h.app, f.goalId)
    const plan2 = ws2.plan
    plan2.tasks.push({
      id: '01900000-0000-7000-8000-000000000001',
      goalId: f.goalId,
      phaseId: f.phases[0]!.id,
      title: '额外任务',
      description: '',
      completionCriteria: ['完成'],
      execution30: '30',
      execution60: '60',
      execution100: '100',
    })
    const saved2 = await saveWorkspace(h.app, f.goalId, plan2, ws2)
    const extraCommit = await commitWorkspace(h.app, f.goalId, '加入额外任务', { baseVersionId: saved2.baseVersionId })
    const extra = extraCommit.workingPlan.plan.tasks[2]
    const cancelled = await ok(api(h.app, 'POST', `/api/v1/tasks/${extra.id}/actions`, { action: 'CANCEL' }))
    expect(cancelled.status).toBe('CANCELLED')
    const stillThere = await ok(api(h.app, 'GET', `/api/v1/tasks/${extra.id}`))
    expect(stillThere.id).toBe(extra.id)
    expect(stillThere.deletedAt).toBeNull()
    await expectStatus(api(h.app, 'POST', `/api/v1/tasks/${extra.id}/actions`, { action: 'START' }), 409, 'INVALID_STATE_TRANSITION')
  })

  it('Goal ON_HOLD 是上层门禁，不覆盖 Phase 与 Task 自身状态', async () => {
    const f = await createPlanFixture(h.app, {
      phases: [{ name: '阶段一' }],
      tasks: [{ title: '任务一', phaseIndex: 0 }],
    })
    await ok(api(h.app, 'POST', `/api/v1/phases/${f.phases[0]!.id}/actions`, { action: 'START' }))
    await ok(api(h.app, 'POST', `/api/v1/goals/${f.goalId}/actions`, { action: 'PAUSE' }))
    await expectStatus(api(h.app, 'POST', `/api/v1/tasks/${f.tasks[0]!.id}/actions`, { action: 'START' }), 409, 'INVALID_STATE_TRANSITION')
    expect((await ok(api(h.app, 'GET', `/api/v1/phases/${f.phases[0]!.id}`))).status).toBe('ACTIVE')
    expect((await ok(api(h.app, 'GET', `/api/v1/tasks/${f.tasks[0]!.id}`))).status).toBe('TODO')
    await ok(api(h.app, 'POST', `/api/v1/goals/${f.goalId}/actions`, { action: 'RESUME' }))
    await startTask(h.app, f.tasks[0]!.id)
    expect((await ok(api(h.app, 'GET', `/api/v1/tasks/${f.tasks[0]!.id}`))).status).toBe('IN_PROGRESS')
  })

  it('已完成 Goal 只能通过正式计划变更重新打开，历史 GoalAcceptance 保留', async () => {
    const f = await createPlanFixture(h.app, {
      phases: [],
      tasks: [{ title: '任务一' }],
    })
    await startTask(h.app, f.tasks[0]!.id)
    await completeTask(h.app, f.tasks[0]!.id)
    await ok(api(h.app, 'POST', `/api/v1/goals/${f.goalId}/acceptance`, { result: 'PASS', reason: '达标', evidence: ['成果'] }))
    expect((await ok(api(h.app, 'GET', `/api/v1/goals/${f.goalId}`))).goal.status).toBe('COMPLETED')
    await expectStatus(api(h.app, 'POST', `/api/v1/goals/${f.goalId}/actions`, { action: 'RESUME' }), 409, 'INVALID_STATE_TRANSITION')
    await expectStatus(api(h.app, 'POST', `/api/v1/goals/${f.goalId}/actions`, { action: 'TERMINATE' }), 409, 'INVALID_STATE_TRANSITION')
    const ws = await getWorkspace(h.app, f.goalId)
    const plan = ws.plan as WorkingPlan
    plan.goal.expectedResult = '追加新的预期结果'
    const saved = await saveWorkspace(h.app, f.goalId, plan, ws)
    const reopened = await commitWorkspace(h.app, f.goalId, '正式重新打开已完成目标', { baseVersionId: saved.baseVersionId })
    expect(reopened.goal.status).toBe('ACTIVE')
    const history = await ok(api(h.app, 'GET', `/api/v1/goals/${f.goalId}/acceptances`))
    expect(history).toHaveLength(1)
    expect(history[0].result).toBe('PASS')
    // Reopened goal must satisfy prerequisites again before a new acceptance.
    await expectStatus(
      api(h.app, 'POST', `/api/v1/goals/${f.goalId}/acceptance`, { result: 'PASS', reason: '直接通过', evidence: ['x'] }),
      409,
      'INVALID_STATE_TRANSITION',
    )
    await ok(api(h.app, 'POST', `/api/v1/goals/${f.goalId}/actions`, { action: 'REQUEST_ACCEPTANCE' }))
    await ok(api(h.app, 'POST', `/api/v1/goals/${f.goalId}/acceptance`, { result: 'PASS', reason: '再次验收', evidence: ['新成果'] }))
    expect((await ok(api(h.app, 'GET', `/api/v1/goals/${f.goalId}/acceptances`))).length).toBe(2)
  })
})

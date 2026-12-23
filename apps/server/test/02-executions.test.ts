import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  api,
  commitWorkspace,
  completeTask,
  confirmRecord,
  createHarness,
  createPlanFixture,
  expectStatus,
  getWorkspace,
  ok,
  saveWorkspace,
  scheduleTask,
  startTask,
  type TestHarness,
} from './helpers.js'
import { newId } from '../src/lib/time.js'

let h: TestHarness
beforeEach(async () => {
  h = await createHarness()
})
afterEach(async () => {
  await h.close()
})

async function readyFixture() {
  const fixture = await createPlanFixture(h.app, {
    phases: [{ name: '阶段一' }],
    tasks: [{ title: '学习任务', phaseIndex: 0 }],
  })
  await ok(api(h.app, 'POST', `/api/v1/phases/${fixture.phases[0]!.id}/actions`, { action: 'START' }))
  return { ...fixture, phaseId: fixture.phases[0]!.id, taskId: fixture.tasks[0]!.id }
}

describe('日程安排与幂等', () => {
  it('每次安排生成独立 PENDING 记录并保存任务快照和正式版本', async () => {
    const f = await readyFixture()
    const record = await scheduleTask(h.app, f.taskId, '2026-12-21', { plannedTime: '09:30', estimatedDuration: 60 }, 'key-1')
    expect(record.id).toBeTruthy()
    expect(record.status).toBe('PENDING')
    expect(record.result).toBeNull()
    expect(record.actualDate).toBeNull()
    expect(record.plannedDate).toBe('2026-12-21')
    expect(record.recordDate).toBe('2026-12-21')
    expect(record.planVersionId).toBe(f.commit.planVersion.id)
    expect(record.taskSnapshot.title).toBe('学习任务')
    expect(record.replayed).toBe(false)
    const task = await ok(api(h.app, 'GET', `/api/v1/tasks/${f.taskId}`))
    expect(task.plannedDate).toBe('2026-12-21')
    expect(task.plannedTime).toBe('09:30')
    expect(task.estimatedDuration).toBe(60)
    const schedule = await ok(api(h.app, 'GET', '/api/v1/schedule?date=2026-12-21'))
    expect(schedule.items).toHaveLength(1)
    expect(schedule.pendingCount).toBe(1)
    expect(schedule.items[0].id).toBe(record.id)
  })

  it('相同幂等键与相同请求返回原记录；不同请求返回冲突；不同键可同日多条', async () => {
    const f = await readyFixture()
    const first = await scheduleTask(h.app, f.taskId, '2026-12-21', {}, 'idem-a')
    const replay = await scheduleTask(h.app, f.taskId, '2026-12-21', {}, 'idem-a')
    expect(replay.id).toBe(first.id)
    expect(replay.replayed).toBe(true)
    const countAfterReplay = await ok(api(h.app, 'GET', '/api/v1/execution-records'))
    expect(countAfterReplay).toHaveLength(1)
    await expectStatus(
      api(
        h.app,
        'PUT',
        `/api/v1/tasks/${f.taskId}/schedule`,
        { plannedDate: '2026-12-22', plannedTime: '09:00', estimatedDuration: 30 },
        { 'Idempotency-Key': 'idem-a' },
      ),
      409,
      'IDEMPOTENCY_KEY_CONFLICT',
    )
    const second = await scheduleTask(h.app, f.taskId, '2026-12-21', {}, 'idem-b')
    expect(second.id).not.toBe(first.id)
    const all = await ok(api(h.app, 'GET', `/api/v1/execution-records?taskId=${f.taskId}`))
    expect(all).toHaveLength(2)
    const schedule = await ok(api(h.app, 'GET', '/api/v1/schedule?date=2026-12-21'))
    expect(schedule.items).toHaveLength(2)
  })

  it('缺少幂等键或格式错误被拒绝', async () => {
    const f = await readyFixture()
    await expectStatus(
      api(h.app, 'PUT', `/api/v1/tasks/${f.taskId}/schedule`, { plannedDate: '2026-12-21' }),
      400,
      'REQUIRED_FIELD',
    )
    await expectStatus(
      api(h.app, 'PUT', `/api/v1/tasks/${f.taskId}/schedule`, { plannedDate: '2026-13-99' }, { 'Idempotency-Key': 'x' }),
      400,
      'VALIDATION_ERROR',
    )
  })

  it('只有具备执行资格的 Task 可以安排：Goal 暂停、Phase 未开始、Task 已取消均被拒绝', async () => {
    const f = await readyFixture()
    await ok(api(h.app, 'POST', `/api/v1/goals/${f.goalId}/actions`, { action: 'PAUSE' }))
    await expectStatus(
      api(h.app, 'PUT', `/api/v1/tasks/${f.taskId}/schedule`, { plannedDate: '2026-12-21' }, { 'Idempotency-Key': newId() }),
      409,
      'INVALID_STATE_TRANSITION',
    )
    await ok(api(h.app, 'POST', `/api/v1/goals/${f.goalId}/actions`, { action: 'RESUME' }))
    await ok(api(h.app, 'POST', `/api/v1/tasks/${f.taskId}/actions`, { action: 'CANCEL' }))
    await expectStatus(
      api(h.app, 'PUT', `/api/v1/tasks/${f.taskId}/schedule`, { plannedDate: '2026-12-21' }, { 'Idempotency-Key': newId() }),
      409,
      'INVALID_STATE_TRANSITION',
    )
  })

  it('过去的 PENDING 不会自动变为未执行', async () => {
    const f = await readyFixture()
    const record = await scheduleTask(h.app, f.taskId, '2020-01-01')
    const read = await ok(api(h.app, 'GET', `/api/v1/execution-records/${record.id}`))
    expect(read.status).toBe('PENDING')
    expect(read.result).toBeNull()
    expect(read.actualDate).toBeNull()
  })

  it('已暂停任务仍可调整计划日期，且安排不会把 PAUSED 改成 TODO', async () => {
    const f = await readyFixture()
    await startTask(h.app, f.taskId)
    const paused = await ok(api(h.app, 'POST', `/api/v1/tasks/${f.taskId}/actions`, { action: 'PAUSE' }))
    expect(paused.status).toBe('PAUSED')
    const record = await scheduleTask(h.app, f.taskId, '2026-12-23', { plannedTime: '14:00' })
    expect(record.status).toBe('PENDING')
    expect(record.plannedDate).toBe('2026-12-23')
    const task = await ok(api(h.app, 'GET', `/api/v1/tasks/${f.taskId}`))
    expect(task.status).toBe('PAUSED')
    expect(task.plannedDate).toBe('2026-12-23')
    expect(task.plannedTime).toBe('14:00')
  })
})

describe('单条确认与执行事实', () => {
  it('确认 30/60/100/0/未执行遵守组合约束，100% 不自动完成 Task', async () => {
    const f = await readyFixture()
    const r1 = await scheduleTask(h.app, f.taskId, '2026-12-21', {}, 'r1')
    await expectStatus(
      api(h.app, 'POST', `/api/v1/execution-records/${r1.id}/confirm`, { result: 0, actualDate: '2026-12-20' }),
      422,
      'BUSINESS_RULE_VIOLATION',
    )
    await expectStatus(
      api(h.app, 'POST', `/api/v1/execution-records/${r1.id}/confirm`, { result: 60, actualDate: null }),
      422,
      'BUSINESS_RULE_VIOLATION',
    )
    await expectStatus(
      api(h.app, 'POST', `/api/v1/execution-records/${r1.id}/confirm`, {
        result: 'NOT_EXECUTED',
        actualDate: '2026-12-20',
      }),
      422,
      'BUSINESS_RULE_VIOLATION',
    )
    const confirmed = await confirmRecord(h.app, r1.id, 100, { actualDate: '2026-12-20', actualContent: '完成全部', note: '顺利' })
    expect(confirmed.status).toBe('CONFIRMED')
    expect(confirmed.result).toBe(100)
    expect(confirmed.actualDate).toBe('2026-12-20')
    expect(confirmed.recordDate).toBe('2026-12-20')
    const task = await ok(api(h.app, 'GET', `/api/v1/tasks/${f.taskId}`))
    expect(task.status).toBe('TODO')
    await expectStatus(
      api(h.app, 'POST', `/api/v1/execution-records/${r1.id}/confirm`, {
        result: 60,
        actualDate: '2026-12-20',
      }),
      409,
      'RECORD_ALREADY_CONFIRMED',
    )

    const r2 = await scheduleTask(h.app, f.taskId, '2026-12-22', {}, 'r2')
    const zero = await confirmRecord(h.app, r2.id, 0, { actualDate: '2026-12-22', blocker: '资料缺失' })
    expect(zero.result).toBe(0)
    expect(zero.blocker).toBe('资料缺失')
    const r3 = await scheduleTask(h.app, f.taskId, '2026-12-23', {}, 'r3')
    const notExecuted = await confirmRecord(h.app, r3.id, 'NOT_EXECUTED', { actualDate: null, note: '当天没有行动' })
    expect(notExecuted.result).toBe('NOT_EXECUTED')
    expect(notExecuted.actualDate).toBeNull()
    expect(notExecuted.recordDate).toBe('2026-12-23')
    const r4 = await scheduleTask(h.app, f.taskId, '2026-12-24', {}, 'r4')
    const thirty = await confirmRecord(h.app, r4.id, 30, { actualDate: '2026-12-24' })
    expect(thirty.result).toBe(30)
    const r5 = await scheduleTask(h.app, f.taskId, '2026-12-25', {}, 'r5')
    const sixty = await confirmRecord(h.app, r5.id, 60, { actualDate: '2026-12-25' })
    expect(sixty.result).toBe(60)
  })

  it('批量确认仅允许同一 Task 的 PENDING 记录，每条结果独立，任一条失败整批回滚', async () => {
    const f = await readyFixture()
    const r1 = await scheduleTask(h.app, f.taskId, '2026-12-18', {}, 'b1')
    const r2 = await scheduleTask(h.app, f.taskId, '2026-12-19', {}, 'b2')
    const r3 = await scheduleTask(h.app, f.taskId, '2026-12-20', {}, 'b3')
    await expectStatus(
      api(h.app, 'POST', '/api/v1/execution-records/batch-confirm', {
        taskId: f.taskId,
        items: [
          { recordId: r1.id, result: 100, actualDate: '2026-12-18' },
          { recordId: r2.id, result: 0, actualDate: '2026-12-19' },
          { recordId: r3.id, result: 'NOT_EXECUTED', actualDate: null },
        ],
      }),
      422,
      'BUSINESS_RULE_VIOLATION',
    )
    const afterFailure = await ok(api(h.app, 'GET', `/api/v1/execution-records?taskId=${f.taskId}`))
    expect(afterFailure.every((r: any) => r.status === 'PENDING')).toBe(true)
    const result = await ok(
      api(h.app, 'POST', '/api/v1/execution-records/batch-confirm', {
        taskId: f.taskId,
        items: [
          { recordId: r1.id, result: 100, actualDate: '2026-12-18', actualContent: '完成' },
          { recordId: r2.id, result: 60, actualDate: '2026-12-19', actualContent: '大部分完成' },
          { recordId: r3.id, result: 'NOT_EXECUTED', actualDate: null, note: '没有行动' },
        ],
      }),
    )
    expect(result.updated.map((r: any) => r.result)).toEqual([100, 60, 'NOT_EXECUTED'])
    expect(result.updated.map((r: any) => r.status)).toEqual(['CONFIRMED', 'CONFIRMED', 'CONFIRMED'])
    await expectStatus(
      api(h.app, 'POST', '/api/v1/execution-records/batch-confirm', {
        taskId: f.taskId,
        items: [{ recordId: r1.id, result: 30, actualDate: '2026-12-18' }],
      }),
      422,
      'INVALID_BATCH_OPERATION',
    )
  })

  it('批量确认拒绝跨 Task 的记录并整批回滚', async () => {
    const f = await createPlanFixture(h.app, {
      phases: [{ name: '阶段一' }],
      tasks: [
        { title: '任务A', phaseIndex: 0 },
        { title: '任务B', phaseIndex: 0 },
      ],
    })
    await ok(api(h.app, 'POST', `/api/v1/phases/${f.phases[0]!.id}/actions`, { action: 'START' }))
    const a = await scheduleTask(h.app, f.tasks[0]!.id, '2026-12-20', {}, 'a')
    const b = await scheduleTask(h.app, f.tasks[1]!.id, '2026-12-20', {}, 'b')
    await expectStatus(
      api(h.app, 'POST', '/api/v1/execution-records/batch-confirm', {
        taskId: f.tasks[0]!.id,
        items: [
          { recordId: a.id, result: 100, actualDate: '2026-12-20' },
          { recordId: b.id, result: 100, actualDate: '2026-12-20' },
        ],
      }),
      422,
      'INVALID_BATCH_OPERATION',
    )
    const checkA = await ok(api(h.app, 'GET', `/api/v1/execution-records/${a.id}`))
    expect(checkA.status).toBe('PENDING')
  })

  it('手动补录强制 CONFIRMED、无计划日期和版本，允许已完成/已移出任务且不重新激活', async () => {
    const f = await readyFixture()
    await startTask(h.app, f.taskId)
    await completeTask(h.app, f.taskId)
    const manual = await ok(
      api(h.app, 'POST', `/api/v1/tasks/${f.taskId}/execution-records/manual`, {
        actualDate: '2026-12-18',
        result: 100,
        actualContent: '历史实际完成',
        note: '手动补录',
      }),
    )
    expect(manual.status).toBe('CONFIRMED')
    expect(manual.plannedDate).toBeNull()
    expect(manual.planVersionId).toBeNull()
    expect(manual.actualDate).toBe('2026-12-18')
    expect(manual.recordDate).toBe('2026-12-18')
    expect(manual.source).toBe('MANUAL')
    expect(manual.taskSnapshot.title).toBe('学习任务')
    const task = await ok(api(h.app, 'GET', `/api/v1/tasks/${f.taskId}`))
    expect(task.status).toBe('COMPLETED')
    await expectStatus(
      api(h.app, 'POST', `/api/v1/tasks/${f.taskId}/execution-records/manual`, {
        actualDate: '2026-12-18',
        result: 'NOT_EXECUTED',
      }),
      400,
      'VALIDATION_ERROR',
    )
    await expectStatus(
      api(h.app, 'POST', `/api/v1/tasks/${f.taskId}/execution-records/manual`, {
        actualDate: '2099-01-01',
        result: 30,
      }),
      422,
      'BUSINESS_RULE_VIOLATION',
    )
    await expectStatus(
      api(h.app, 'POST', `/api/v1/tasks/${f.taskId}/execution-records/manual`, {
        actualDate: '2026-12-18',
        result: 0,
      }),
      422,
      'BUSINESS_RULE_VIOLATION',
    )
    // Remove the completed task from the current plan and manually record another real action.
    const ws = await getWorkspace(h.app, f.goalId)
    const plan = ws.plan
    plan.tasks = []
    const saved = await ok(
      api(h.app, 'PUT', `/api/v1/goals/${f.goalId}/working-plan`, {
        baseVersionId: ws.baseVersionId,
        expectedRevision: ws.revision,
        plan,
      }, { 'If-Match': ws.etag }),
    )
    await commitWorkspace(h.app, f.goalId, '移出任务', { baseVersionId: saved.baseVersionId })
    const removed = await ok(api(h.app, 'GET', `/api/v1/tasks/${f.taskId}`))
    expect(removed.removedFromPlanAt).not.toBeNull()
    const manualRemoved = await ok(
      api(h.app, 'POST', `/api/v1/tasks/${f.taskId}/execution-records/manual`, {
        actualDate: '2026-12-17',
        result: 60,
      }),
    )
    expect(manualRemoved.status).toBe('CONFIRMED')
    expect((await ok(api(h.app, 'GET', `/api/v1/tasks/${f.taskId}`))).status).toBe('COMPLETED')
  })

  it('已确认事实和任务快照不能通过普通接口或 SQL 覆盖；软删除/恢复保持原状态', async () => {
    const f = await readyFixture()
    const record = await scheduleTask(h.app, f.taskId, '2026-12-21', {}, 'immutable')
    await confirmRecord(h.app, record.id, 60, { actualDate: '2026-12-20', actualContent: '原始事实' })
    expect(() =>
      h.ctx.database.raw.prepare('UPDATE execution_records SET result = ? WHERE id = ?').run('100', record.id),
    ).toThrow(/immutable/)
    expect(() =>
      h.ctx.database.raw.prepare('UPDATE execution_records SET task_snapshot_json = ? WHERE id = ?').run('{}', record.id),
    ).toThrow(/immutable/)
    const deleted = await ok(api(h.app, 'DELETE', `/api/v1/execution-records/${record.id}`))
    expect(deleted.deletedAt).not.toBeNull()
    expect(deleted.result).toBe(60)
    expect(deleted.actualContent).toBe('原始事实')
    const defaultList = await ok(api(h.app, 'GET', `/api/v1/execution-records?taskId=${f.taskId}`))
    expect(defaultList).toHaveLength(0)
    const all = await ok(api(h.app, 'GET', `/api/v1/execution-records?taskId=${f.taskId}&includeDeleted=true`))
    expect(all).toHaveLength(1)
    await expectStatus(
      api(h.app, 'POST', `/api/v1/execution-records/${record.id}/confirm`, { result: 100, actualDate: '2026-12-20' }),
      404,
      'RESOURCE_NOT_FOUND',
    )
    const restored = await ok(api(h.app, 'POST', `/api/v1/execution-records/${record.id}/restore`))
    expect(restored.deletedAt).toBeNull()
    expect(restored.status).toBe('CONFIRMED')
    expect(restored.result).toBe(60)
  })

  it('数据库 CHECK 拒绝非法状态/结果/日期组合', () => {
    const f = h.ctx.database.raw.prepare('SELECT id FROM tasks LIMIT 1').get() as { id: string } | undefined
    void f
    const goal = h.ctx.database.raw.prepare('SELECT id FROM goals LIMIT 1').get() as { id: string } | undefined
    void goal
    expect(() =>
      h.ctx.database.raw
        .prepare(
          `INSERT INTO execution_records
           (id, task_id, plan_version_id, planned_date, actual_date, result, status, task_snapshot_json, created_at, updated_at)
           VALUES ('bad', 'missing', NULL, NULL, NULL, NULL, 'PENDING', '{}', 'x', 'x')`,
        )
        .run(),
    ).toThrow()
  })
})

describe('查询与日期语义', () => {
  it('recordDate = COALESCE(actualDate, plannedDate)，筛选、排序与软删除语义一致', async () => {
    const f = await readyFixture()
    const pending = await scheduleTask(h.app, f.taskId, '2026-12-21', {}, 'q1')
    const actual = await scheduleTask(h.app, f.taskId, '2026-12-22', {}, 'q2')
    await confirmRecord(h.app, actual.id, 60, { actualDate: '2026-12-20' })
    const skipped = await scheduleTask(h.app, f.taskId, '2026-12-23', {}, 'q3')
    await confirmRecord(h.app, skipped.id, 'NOT_EXECUTED', { actualDate: null })
    const manual = await ok(
      api(h.app, 'POST', `/api/v1/tasks/${f.taskId}/execution-records/manual`, {
        actualDate: '2026-12-18',
        result: 30,
      }),
    )
    const dec20 = await ok(api(h.app, 'GET', '/api/v1/execution-records?recordDate=2026-12-20'))
    expect(dec20.map((r: any) => r.id)).toEqual([actual.id])
    const dec21 = await ok(api(h.app, 'GET', '/api/v1/execution-records?recordDate=2026-12-21'))
    expect(dec21.map((r: any) => r.id)).toEqual([pending.id])
    const dec23 = await ok(api(h.app, 'GET', '/api/v1/execution-records?recordDate=2026-12-23'))
    expect(dec23.map((r: any) => r.id)).toEqual([skipped.id])
    expect((await ok(api(h.app, 'GET', '/api/v1/execution-records?recordDate=2026-12-18')))[0].id).toBe(manual.id)
    const range = await ok(api(h.app, 'GET', '/api/v1/execution-records?startDate=2026-12-20&endDate=2026-12-22&sortOrder=asc'))
    expect(range.map((r: any) => r.id)).toEqual([actual.id, pending.id])
    const source = await ok(api(h.app, 'GET', '/api/v1/execution-records?source=MANUAL'))
    expect(source.map((r: any) => r.id)).toEqual([manual.id])
    const confirmed = await ok(api(h.app, 'GET', '/api/v1/execution-records?status=CONFIRMED'))
    expect(confirmed).toHaveLength(3)
    const resultFilter = await ok(api(h.app, 'GET', '/api/v1/execution-records?result=NOT_EXECUTED'))
    expect(resultFilter.map((r: any) => r.id)).toEqual([skipped.id])
    await ok(api(h.app, 'DELETE', `/api/v1/execution-records/${pending.id}`))
    const rangeAfter = await ok(api(h.app, 'GET', '/api/v1/execution-records?startDate=2026-12-20&endDate=2026-12-22&sortOrder=asc'))
    expect(rangeAfter.map((r: any) => r.id)).toEqual([actual.id])
  })
})

describe('执行记录 DTO 的 Goal / Phase 可用性（D-01）', () => {
  function byId(items: any[], id: string) {
    const item = items.find((candidate: any) => candidate.id === id)
    expect(item).toBeTruthy()
    return item
  }

  it('列表、详情、schedule、确认、批量确认和补录都返回可用性字段，无阶段任务为 null', async () => {
    const fixture = await createPlanFixture(h.app, {
      phases: [{ name: '阶段一' }],
      tasks: [
        { title: '阶段任务', phaseIndex: 0 },
        { title: '无阶段任务', phaseIndex: null },
      ],
    })
    const phaseId = fixture.phases[0]!.id
    const phasedTaskId = fixture.tasks[0]!.id
    const unphasedTaskId = fixture.tasks[1]!.id
    await ok(api(h.app, 'POST', `/api/v1/phases/${phaseId}/actions`, { action: 'START' }))

    const planned = await scheduleTask(h.app, phasedTaskId, '2026-12-21', {}, 'availability-normal')
    expect(planned).toMatchObject({
      goalId: fixture.goalId,
      goalTitle: '通过考试',
      goalAvailable: true,
      phaseId,
      phaseName: '阶段一',
      phaseAvailable: true,
    })
    expect(planned.taskSnapshot.phaseId).toBe(phaseId)

    const unphased = await scheduleTask(h.app, unphasedTaskId, '2026-12-21', {}, 'availability-unphased')
    expect(unphased).toMatchObject({
      goalAvailable: true,
      phaseId: null,
      phaseName: null,
      phaseStatus: null,
      phaseSequence: null,
      phaseAvailable: null,
    })
    expect(unphased.taskSnapshot.phaseId).toBeNull()

    const list = await ok(api(h.app, 'GET', '/api/v1/execution-records?pageSize=20'))
    expect(list).toHaveLength(2)
    expect(byId(list, planned.id)).toMatchObject({
      goalAvailable: true,
      phaseId,
      phaseName: '阶段一',
      phaseAvailable: true,
    })
    expect(byId(list, unphased.id)).toMatchObject({
      goalAvailable: true,
      phaseId: null,
      phaseName: null,
      phaseAvailable: null,
    })

    const schedule = await ok(api(h.app, 'GET', '/api/v1/schedule?date=2026-12-21'))
    expect(schedule.items).toHaveLength(2)
    expect(byId(schedule.items, planned.id)).toMatchObject({
      goalAvailable: true,
      phaseId,
      phaseAvailable: true,
    })
    expect(byId(schedule.items, unphased.id)).toMatchObject({
      goalAvailable: true,
      phaseId: null,
      phaseAvailable: null,
    })

    const detail = await ok(api(h.app, 'GET', `/api/v1/execution-records/${planned.id}`))
    expect(detail).toMatchObject({ goalAvailable: true, phaseId, phaseName: '阶段一', phaseAvailable: true })
    expect(detail.goal.deletedAt).toBeNull()
    expect(detail.phase.deletedAt).toBeNull()
    const unphasedDetail = await ok(api(h.app, 'GET', `/api/v1/execution-records/${unphased.id}`))
    expect(unphasedDetail).toMatchObject({
      goalAvailable: true,
      phaseId: null,
      phaseName: null,
      phaseAvailable: null,
    })
    expect(unphasedDetail.phase).toBeNull()

    const confirmed = await confirmRecord(h.app, planned.id, 60, {
      actualDate: '2026-12-21',
      actualContent: '完成',
    })
    expect(confirmed).toMatchObject({ status: 'CONFIRMED', goalAvailable: true, phaseId, phaseAvailable: true })
    const unphasedConfirmed = await confirmRecord(h.app, unphased.id, 100, { actualDate: '2026-12-21' })
    expect(unphasedConfirmed).toMatchObject({
      status: 'CONFIRMED',
      goalAvailable: true,
      phaseId: null,
      phaseAvailable: null,
    })

    const pendingA = await scheduleTask(h.app, phasedTaskId, '2026-12-22', {}, 'availability-batch-a')
    const pendingB = await scheduleTask(h.app, phasedTaskId, '2026-12-23', {}, 'availability-batch-b')
    const batch = await ok(
      api(h.app, 'POST', '/api/v1/execution-records/batch-confirm', {
        taskId: phasedTaskId,
        items: [
          { recordId: pendingA.id, result: 100, actualDate: '2026-12-22' },
          { recordId: pendingB.id, result: 'NOT_EXECUTED', actualDate: null },
        ],
      }),
    )
    expect(batch.updated).toHaveLength(2)
    for (const updated of batch.updated) {
      expect(updated).toMatchObject({ goalAvailable: true, phaseId, phaseAvailable: true })
    }

    const manual = await ok(
      api(h.app, 'POST', `/api/v1/tasks/${phasedTaskId}/execution-records/manual`, {
        actualDate: '2026-12-18',
        result: 30,
      }),
    )
    expect(manual).toMatchObject({ goalAvailable: true, phaseId, phaseName: '阶段一', phaseAvailable: true })
    const manualUnphased = await ok(
      api(h.app, 'POST', `/api/v1/tasks/${unphasedTaskId}/execution-records/manual`, {
        actualDate: '2026-12-18',
        result: 30,
      }),
    )
    expect(manualUnphased).toMatchObject({ goalAvailable: true, phaseId: null, phaseAvailable: null })
  })

  it('Goal 软删除后历史记录仍返回，Goal 与 Phase 均不可链接；恢复后重新可用', async () => {
    const f = await readyFixture()
    const confirmedRecord = await scheduleTask(h.app, f.taskId, '2026-12-21', {}, 'availability-goal-confirmed')
    await confirmRecord(h.app, confirmedRecord.id, 60, { actualDate: '2026-12-21' })
    const pendingRecord = await scheduleTask(h.app, f.taskId, '2026-12-22', {}, 'availability-goal-pending')

    await ok(api(h.app, 'DELETE', `/api/v1/goals/${f.goalId}`))

    const list = await ok(api(h.app, 'GET', `/api/v1/execution-records?taskId=${f.taskId}&pageSize=20`))
    expect(list.map((record: any) => record.id).sort()).toEqual(
      [confirmedRecord.id, pendingRecord.id].sort(),
    )
    for (const record of list) {
      expect(record).toMatchObject({
        goalId: f.goalId,
        goalTitle: '通过考试',
        goalAvailable: false,
        phaseId: f.phaseId,
        phaseName: '阶段一',
        phaseAvailable: false,
      })
    }
    const byGoal = await ok(api(h.app, 'GET', `/api/v1/execution-records?goalId=${f.goalId}`))
    expect(byGoal).toHaveLength(2)

    const detail = await ok(api(h.app, 'GET', `/api/v1/execution-records/${confirmedRecord.id}`))
    expect(detail).toMatchObject({
      goalAvailable: false,
      phaseId: f.phaseId,
      phaseName: '阶段一',
      phaseAvailable: false,
    })
    expect(detail.goal.deletedAt).not.toBeNull()
    expect(detail.phase.deletedAt).toBeNull()

    const schedule = await ok(api(h.app, 'GET', '/api/v1/schedule?date=2026-12-22'))
    expect(schedule.items).toHaveLength(1)
    expect(schedule.items[0]).toMatchObject({
      id: pendingRecord.id,
      goalAvailable: false,
      phaseId: f.phaseId,
      phaseAvailable: false,
    })

    const confirmed = await confirmRecord(h.app, pendingRecord.id, 100, { actualDate: '2026-12-22' })
    expect(confirmed).toMatchObject({ status: 'CONFIRMED', goalAvailable: false, phaseAvailable: false })

    const manual = await ok(
      api(h.app, 'POST', `/api/v1/tasks/${f.taskId}/execution-records/manual`, {
        actualDate: '2026-12-18',
        result: 30,
      }),
    )
    expect(manual).toMatchObject({ goalAvailable: false, phaseId: f.phaseId, phaseAvailable: false })

    await ok(api(h.app, 'POST', `/api/v1/goals/${f.goalId}/restore`))
    const restored = await ok(api(h.app, 'GET', `/api/v1/execution-records/${confirmedRecord.id}`))
    expect(restored).toMatchObject({ goalAvailable: true, phaseId: f.phaseId, phaseAvailable: true })
  })

  it('Phase 软删除后历史记录仍返回，仅 Phase 不可链接；恢复后重新可用，Task 软删除不改变规则', async () => {
    const f = await readyFixture()
    const record = await scheduleTask(h.app, f.taskId, '2026-12-21', {}, 'availability-phase-deleted')
    await ok(api(h.app, 'DELETE', `/api/v1/phases/${f.phaseId}`))

    const list = await ok(api(h.app, 'GET', `/api/v1/execution-records?taskId=${f.taskId}`))
    expect(list).toHaveLength(1)
    expect(list[0]).toMatchObject({
      id: record.id,
      goalId: f.goalId,
      goalTitle: '通过考试',
      goalAvailable: true,
      phaseId: f.phaseId,
      phaseName: '阶段一',
      phaseAvailable: false,
    })
    const detail = await ok(api(h.app, 'GET', `/api/v1/execution-records/${record.id}`))
    expect(detail).toMatchObject({
      goalAvailable: true,
      phaseId: f.phaseId,
      phaseName: '阶段一',
      phaseAvailable: false,
    })
    expect(detail.goal.deletedAt).toBeNull()
    expect(detail.phase.deletedAt).not.toBeNull()

    const schedule = await ok(api(h.app, 'GET', '/api/v1/schedule?date=2026-12-21'))
    expect(schedule.items).toHaveLength(1)
    expect(schedule.items[0]).toMatchObject({
      goalAvailable: true,
      phaseId: f.phaseId,
      phaseAvailable: false,
    })

    const confirmed = await confirmRecord(h.app, record.id, 60, { actualDate: '2026-12-21' })
    expect(confirmed).toMatchObject({
      status: 'CONFIRMED',
      goalAvailable: true,
      phaseId: f.phaseId,
      phaseAvailable: false,
    })

    await ok(api(h.app, 'POST', `/api/v1/phases/${f.phaseId}/restore`))
    const restored = await ok(api(h.app, 'GET', `/api/v1/execution-records/${record.id}`))
    expect(restored).toMatchObject({ goalAvailable: true, phaseId: f.phaseId, phaseAvailable: true })

    await ok(api(h.app, 'DELETE', `/api/v1/tasks/${f.taskId}`))
    const afterTaskDelete = await ok(api(h.app, 'GET', `/api/v1/execution-records?taskId=${f.taskId}`))
    expect(afterTaskDelete).toHaveLength(1)
    expect(afterTaskDelete[0]).toMatchObject({
      id: record.id,
      goalAvailable: true,
      phaseId: f.phaseId,
      phaseAvailable: true,
      taskDeletedAt: expect.any(String),
    })
    const detailAfterTaskDelete = await ok(api(h.app, 'GET', `/api/v1/execution-records/${record.id}`))
    expect(detailAfterTaskDelete).toMatchObject({ goalAvailable: true, phaseAvailable: true })
  })

  it('Phase 已移出当前计划但未软删除时仍可链接；Task 移出也不改变 Goal/Phase 可用性', async () => {
    const f = await readyFixture()
    const record = await scheduleTask(h.app, f.taskId, '2026-12-21', {}, 'availability-phase-removed')
    const workspace = await getWorkspace(h.app, f.goalId)
    const plan = workspace.plan
    plan.phases = plan.phases.filter((phase: any) => phase.id !== f.phaseId)
    plan.tasks = plan.tasks.filter((task: any) => task.id !== f.taskId)
    plan.taskDependencies = []
    const saved = await saveWorkspace(h.app, f.goalId, plan, workspace)
    await commitWorkspace(h.app, f.goalId, '移出阶段与任务', { baseVersionId: saved.baseVersionId })

    const task = await ok(api(h.app, 'GET', `/api/v1/tasks/${f.taskId}?includeHistory=false`))
    expect(task.removedFromPlanAt).toBeTruthy()
    expect(task.phaseId).toBe(f.phaseId)
    const phase = await ok(api(h.app, 'GET', `/api/v1/phases/${f.phaseId}`))
    expect(phase.removedFromPlanAt).toBeTruthy()
    expect(phase.deletedAt).toBeNull()

    const list = await ok(api(h.app, 'GET', `/api/v1/execution-records?taskId=${f.taskId}`))
    expect(list).toHaveLength(1)
    expect(list[0]).toMatchObject({
      id: record.id,
      goalAvailable: true,
      phaseId: f.phaseId,
      phaseName: '阶段一',
      phaseAvailable: true,
      taskRemovedFromPlanAt: expect.any(String),
    })
    const detail = await ok(api(h.app, 'GET', `/api/v1/execution-records/${record.id}`))
    expect(detail).toMatchObject({ goalAvailable: true, phaseId: f.phaseId, phaseAvailable: true })

    // Existing schedule scope still excludes removed tasks; this is not a DTO change.
    const schedule = await ok(api(h.app, 'GET', '/api/v1/schedule?date=2026-12-21'))
    expect(schedule.items).toHaveLength(0)

    // Goal deletion still degrades a removed-but-not-deleted Phase.
    await ok(api(h.app, 'DELETE', `/api/v1/goals/${f.goalId}`))
    const afterGoalDelete = await ok(api(h.app, 'GET', `/api/v1/execution-records/${record.id}`))
    expect(afterGoalDelete).toMatchObject({
      goalAvailable: false,
      phaseId: f.phaseId,
      phaseAvailable: false,
    })
  })

  it('任务迁移阶段后可用性按当前联表关系计算，snapshotPhaseId 历史归属保持不变', async () => {
    const fixture = await createPlanFixture(h.app, {
      phases: [{ name: '阶段 A' }, { name: '阶段 B' }],
      tasks: [
        { title: '迁移任务', phaseIndex: 0 },
        { title: '阶段 A 收尾任务', phaseIndex: 0 },
      ],
    })
    const phaseA = fixture.phases[0]!
    const phaseB = fixture.phases[1]!
    const taskId = fixture.tasks[0]!.id
    await ok(api(h.app, 'POST', `/api/v1/phases/${phaseA.id}/actions`, { action: 'START' }))
    const record = await scheduleTask(h.app, taskId, '2026-12-10', {}, 'availability-migration')
    expect(record).toMatchObject({
      goalAvailable: true,
      phaseId: phaseA.id,
      phaseName: '阶段 A',
      phaseAvailable: true,
    })
    expect(record.taskSnapshot.phaseId).toBe(phaseA.id)

    const workspace = await getWorkspace(h.app, fixture.goalId)
    const plan = workspace.plan
    const planTask = plan.tasks.find((task: any) => task.id === taskId)
    planTask.phaseId = phaseB.id
    const saved = await saveWorkspace(h.app, fixture.goalId, plan, workspace)
    await commitWorkspace(h.app, fixture.goalId, '将迁移任务移动到阶段 B', {
      baseVersionId: saved.baseVersionId,
    })

    const list = await ok(api(h.app, 'GET', `/api/v1/execution-records?taskId=${taskId}`))
    expect(list).toHaveLength(1)
    expect(list[0]).toMatchObject({
      id: record.id,
      goalAvailable: true,
      phaseId: phaseB.id,
      phaseName: '阶段 B',
      phaseAvailable: true,
    })
    expect(list[0].taskSnapshot.phaseId).toBe(phaseA.id)

    const bySnapshot = await ok(
      api(h.app, 'GET', `/api/v1/execution-records?snapshotPhaseId=${phaseA.id}`),
    )
    expect(bySnapshot.map((item: any) => item.id)).toEqual([record.id])
    expect(bySnapshot[0]).toMatchObject({
      goalAvailable: true,
      phaseId: phaseB.id,
      phaseName: '阶段 B',
      phaseAvailable: true,
    })
    expect(bySnapshot[0].taskSnapshot.phaseId).toBe(phaseA.id)

    const detail = await ok(api(h.app, 'GET', `/api/v1/execution-records/${record.id}`))
    expect(detail).toMatchObject({
      goalAvailable: true,
      phaseId: phaseB.id,
      phaseName: '阶段 B',
      phaseAvailable: true,
    })
    expect(detail.taskSnapshot.phaseId).toBe(phaseA.id)

    // Availability follows the current phase link; the historical snapshot still says A.
    await ok(api(h.app, 'DELETE', `/api/v1/phases/${phaseB.id}`))
    const afterDelete = await ok(api(h.app, 'GET', `/api/v1/execution-records/${record.id}`))
    expect(afterDelete).toMatchObject({
      goalAvailable: true,
      phaseId: phaseB.id,
      phaseName: '阶段 B',
      phaseAvailable: false,
    })
    expect(afterDelete.taskSnapshot.phaseId).toBe(phaseA.id)
  })

  it('task.phaseId 指向不存在的阶段时 phaseId 输出仍为 null，phaseAvailable 为 false', async () => {
    const f = await readyFixture()
    await scheduleTask(h.app, f.taskId, '2026-12-21', {}, 'availability-dangling')
    const raw = h.ctx.database.raw
    raw.pragma('foreign_keys = OFF')
    try {
      raw.prepare('UPDATE tasks SET phase_id = ? WHERE id = ?').run('missing-phase', f.taskId)
    } finally {
      raw.pragma('foreign_keys = ON')
    }

    const list = await ok(api(h.app, 'GET', `/api/v1/execution-records?taskId=${f.taskId}`))
    expect(list).toHaveLength(1)
    expect(list[0]).toMatchObject({
      goalAvailable: true,
      phaseId: null,
      phaseName: null,
      phaseStatus: null,
      phaseSequence: null,
      phaseAvailable: false,
    })
    expect(list[0].taskSnapshot.phaseId).toBe(f.phaseId)
    const detail = await ok(api(h.app, 'GET', `/api/v1/execution-records/${list[0].id}`))
    expect(detail).toMatchObject({
      goalAvailable: true,
      phaseId: null,
      phaseName: null,
      phaseAvailable: false,
    })
    expect(detail.phase).toBeNull()
  })
})

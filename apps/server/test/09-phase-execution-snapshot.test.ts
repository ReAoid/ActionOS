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

let h: TestHarness

beforeEach(async () => {
  h = await createHarness()
})

afterEach(async () => {
  await h.close()
})

function setCreatedAt(id: string, createdAt: string) {
  h.ctx.database.raw
    .prepare('UPDATE execution_records SET created_at = ? WHERE id = ?')
    .run(createdAt, id)
}

function capturePreparedSql() {
  const statements: string[] = []
  const raw = h.ctx.database.raw as unknown as {
    prepare: (sql: string, ...args: unknown[]) => unknown
  }
  const original = raw.prepare
  raw.prepare = function (this: unknown, sql: string, ...args: unknown[]) {
    statements.push(sql)
    return original.call(raw, sql, ...args)
  }
  return {
    statements,
    restore: () => {
      raw.prepare = original
    },
  }
}

/**
 * 真实通过 Working Plan 将任务从阶段 A 迁移到阶段 B：
 * - R1 在阶段 A 产生（快照 phaseId = A）
 * - R2 在阶段 B 产生（快照 phaseId = B）
 */
async function createMigratedFixture() {
  const fixture = await createPlanFixture(h.app, {
    phases: [{ name: '阶段 A' }, { name: '阶段 B' }],
    tasks: [
      { title: '迁移任务', phaseIndex: 0 },
      { title: '阶段 A 收尾任务', phaseIndex: 0 },
    ],
  })
  const phaseA = fixture.phases[0]!
  const phaseB = fixture.phases[1]!
  const movedTask = fixture.tasks[0]!
  const closingTask = fixture.tasks[1]!

  await ok(api(h.app, 'POST', `/api/v1/phases/${phaseA.id}/actions`, { action: 'START' }))
  const r1 = await scheduleTask(h.app, movedTask.id, '2026-12-10')
  await confirmRecord(h.app, r1.id, 60, {
    actualDate: '2026-12-10',
    actualContent: '阶段 A 历史记录',
  })

  const workspace = await getWorkspace(h.app, fixture.goalId)
  const plan = workspace.plan
  const planTask = plan.tasks.find((task: any) => task.id === movedTask.id)
  planTask.phaseId = phaseB.id
  const saved = await saveWorkspace(h.app, fixture.goalId, plan, workspace)
  await commitWorkspace(h.app, fixture.goalId, '将迁移任务移动到阶段 B', {
    baseVersionId: saved.baseVersionId,
  })

  // 完成阶段 A 的剩余任务并验收，然后开始阶段 B，为迁移后的任务创建 R2。
  await startTask(h.app, closingTask.id)
  await completeTask(h.app, closingTask.id)
  await ok(
    api(h.app, 'POST', `/api/v1/phases/${phaseA.id}/acceptance`, {
      result: 'PASS',
      reason: '',
      evidence: [],
    }),
  )
  await ok(api(h.app, 'POST', `/api/v1/phases/${phaseB.id}/actions`, { action: 'START' }))

  const r2 = await scheduleTask(h.app, movedTask.id, '2026-12-12')
  await confirmRecord(h.app, r2.id, 100, {
    actualDate: '2026-12-12',
    actualContent: '阶段 B 历史记录',
  })

  return {
    ...fixture,
    phaseA,
    phaseB,
    movedTask,
    closingTask,
    r1,
    r2,
  }
}

describe('GET /execution-records snapshotPhaseId', () => {
  it('B1: 不传 snapshotPhaseId 时保持现有查询行为与原 phaseId 语义', async () => {
    const f = await createMigratedFixture()
    const all = await ok(api(h.app, 'GET', '/api/v1/execution-records?page=1&pageSize=50'))
    expect(all.map((record: any) => record.id).sort()).toEqual([f.r1.id, f.r2.id].sort())

    // 原有 phaseId 仍按 Task 当前 phaseId 过滤：任务已迁移到 B，因此 phaseId=B 同时返回 R1 与 R2。
    const byCurrentPhaseB = await ok(
      api(h.app, 'GET', `/api/v1/execution-records?phaseId=${f.phaseB.id}&page=1&pageSize=50`),
    )
    expect(byCurrentPhaseB.map((record: any) => record.id).sort()).toEqual(
      [f.r1.id, f.r2.id].sort(),
    )
    // 任务已不在 A，原 phaseId=A 不再返回其任何记录。
    const byCurrentPhaseA = await ok(
      api(h.app, 'GET', `/api/v1/execution-records?phaseId=${f.phaseA.id}&page=1&pageSize=50`),
    )
    expect(byCurrentPhaseA).toEqual([])
  })

  it('B2: 按 snapshotPhaseId 查询只返回该历史阶段的记录', async () => {
    const f = await createMigratedFixture()
    const listA = await ok(
      api(h.app, 'GET', `/api/v1/execution-records?snapshotPhaseId=${f.phaseA.id}&page=1&pageSize=50`),
    )
    expect(listA.map((record: any) => record.id)).toEqual([f.r1.id])
    expect(listA[0].taskSnapshot.phaseId).toBe(f.phaseA.id)
    expect(listA[0].taskSnapshot.title).toBe('迁移任务')

    const listB = await ok(
      api(h.app, 'GET', `/api/v1/execution-records?snapshotPhaseId=${f.phaseB.id}&page=1&pageSize=50`),
    )
    expect(listB.map((record: any) => record.id)).toEqual([f.r2.id])
    expect(listB[0].taskSnapshot.phaseId).toBe(f.phaseB.id)
  })

  it('B3: 任务当前阶段与历史阶段相同也能正常返回', async () => {
    const fixture = await createPlanFixture(h.app, {
      phases: [{ name: '单阶段' }],
      tasks: [{ title: '阶段内任务', phaseIndex: 0 }],
    })
    const phase = fixture.phases[0]!
    const task = fixture.tasks[0]!
    await ok(api(h.app, 'POST', `/api/v1/phases/${phase.id}/actions`, { action: 'START' }))
    const record = await scheduleTask(h.app, task.id, '2026-12-15')

    const list = await ok(
      api(h.app, 'GET', `/api/v1/execution-records?snapshotPhaseId=${phase.id}`),
    )
    expect(list.map((item: any) => item.id)).toEqual([record.id])
    expect(list[0].taskSnapshot.phaseId).toBe(phase.id)
  })

  it('B4: 任务从 A 移至 B 后，查询 A 仍返回迁移前在 A 产生的记录', async () => {
    const f = await createMigratedFixture()
    const detail = await ok(
      api(h.app, 'GET', `/api/v1/tasks/${f.movedTask.id}?includeHistory=false`),
    )
    expect(detail.phaseId).toBe(f.phaseB.id)

    const listA = await ok(
      api(h.app, 'GET', `/api/v1/execution-records?snapshotPhaseId=${f.phaseA.id}`),
    )
    expect(listA.map((record: any) => record.id)).toEqual([f.r1.id])
    expect(listA[0].taskSnapshot.phaseId).toBe(f.phaseA.id)
    expect(listA[0].actualContent).toBe('阶段 A 历史记录')
  })

  it('B5: 任务从 A 移至 B 后，查询 B 返回迁移后在 B 产生的记录', async () => {
    const f = await createMigratedFixture()
    const listB = await ok(
      api(h.app, 'GET', `/api/v1/execution-records?snapshotPhaseId=${f.phaseB.id}`),
    )
    expect(listB.map((record: any) => record.id)).toEqual([f.r2.id])
    expect(listB[0].taskSnapshot.phaseId).toBe(f.phaseB.id)
    expect(listB[0].actualContent).toBe('阶段 B 历史记录')
  })

  it('B6: 同一任务在 A、B 都有记录时，两个阶段各自获得正确记录且历史快照不被修改', async () => {
    const f = await createMigratedFixture()
    const listA = await ok(
      api(h.app, 'GET', `/api/v1/execution-records?snapshotPhaseId=${f.phaseA.id}`),
    )
    const listB = await ok(
      api(h.app, 'GET', `/api/v1/execution-records?snapshotPhaseId=${f.phaseB.id}`),
    )
    expect(listA.map((record: any) => record.id)).toEqual([f.r1.id])
    expect(listB.map((record: any) => record.id)).toEqual([f.r2.id])
    expect(listA[0].taskSnapshot).toMatchObject({
      id: f.movedTask.id,
      phaseId: f.phaseA.id,
      title: '迁移任务',
    })
    expect(listB[0].taskSnapshot).toMatchObject({
      id: f.movedTask.id,
      phaseId: f.phaseB.id,
      title: '迁移任务',
    })
    // 记录本身与快照都保持原样。
    expect(listA[0].result).toBe(60)
    expect(listB[0].result).toBe(100)
    expect(listA[0].taskSnapshot.phaseId).not.toBe(listB[0].taskSnapshot.phaseId)
  })

  it('B7: 任务已软删除后，未删除的历史执行记录仍可按快照阶段查询', async () => {
    const f = await createMigratedFixture()
    await ok(api(h.app, 'DELETE', `/api/v1/tasks/${f.movedTask.id}`))

    const listA = await ok(
      api(h.app, 'GET', `/api/v1/execution-records?snapshotPhaseId=${f.phaseA.id}`),
    )
    const listB = await ok(
      api(h.app, 'GET', `/api/v1/execution-records?snapshotPhaseId=${f.phaseB.id}`),
    )
    expect(listA.map((record: any) => record.id)).toEqual([f.r1.id])
    expect(listB.map((record: any) => record.id)).toEqual([f.r2.id])
  })

  it('B8: 任务已移出当前计划后，未删除的历史执行记录仍可按快照阶段查询', async () => {
    const fixture = await createPlanFixture(h.app, {
      phases: [{ name: '移出阶段' }],
      tasks: [{ title: '将被移出的任务', phaseIndex: 0 }],
    })
    const phase = fixture.phases[0]!
    const task = fixture.tasks[0]!
    await ok(api(h.app, 'POST', `/api/v1/phases/${phase.id}/actions`, { action: 'START' }))
    const record = await scheduleTask(h.app, task.id, '2026-12-16')

    const workspace = await getWorkspace(h.app, fixture.goalId)
    const plan = workspace.plan
    plan.tasks = plan.tasks.filter((item: any) => item.id !== task.id)
    plan.taskDependencies = []
    const saved = await saveWorkspace(h.app, fixture.goalId, plan, workspace)
    await commitWorkspace(h.app, fixture.goalId, '将任务移出当前计划', {
      baseVersionId: saved.baseVersionId,
    })

    const detail = await ok(
      api(h.app, 'GET', `/api/v1/tasks/${task.id}?includeHistory=false`),
    )
    expect(detail.removedFromPlanAt).toBeTruthy()

    const list = await ok(
      api(h.app, 'GET', `/api/v1/execution-records?snapshotPhaseId=${phase.id}`),
    )
    expect(list.map((item: any) => item.id)).toEqual([record.id])
    expect(list[0].taskSnapshot.phaseId).toBe(phase.id)
  })

  it('B9: ExecutionRecord 自身已软删除时默认不返回，includeDeleted=true 时返回', async () => {
    const f = await createMigratedFixture()
    await ok(api(h.app, 'DELETE', `/api/v1/execution-records/${f.r1.id}`))

    const defaultList = await ok(
      api(h.app, 'GET', `/api/v1/execution-records?snapshotPhaseId=${f.phaseA.id}`),
    )
    expect(defaultList).toEqual([])

    const withDeleted = await ok(
      api(
        h.app,
        'GET',
        `/api/v1/execution-records?snapshotPhaseId=${f.phaseA.id}&includeDeleted=true`,
      ),
    )
    expect(withDeleted.map((record: any) => record.id)).toEqual([f.r1.id])
    // 阶段 B 的记录不受影响。
    const listB = await ok(
      api(h.app, 'GET', `/api/v1/execution-records?snapshotPhaseId=${f.phaseB.id}`),
    )
    expect(listB.map((record: any) => record.id)).toEqual([f.r2.id])
  })

  it('B10: 与原 phaseId 同时使用时按 AND 组合', async () => {
    const f = await createMigratedFixture()

    const phaseAOnly = await ok(
      api(h.app, 'GET', `/api/v1/execution-records?phaseId=${f.phaseA.id}`),
    )
    expect(phaseAOnly).toEqual([])
    const snapshotAOnly = await ok(
      api(h.app, 'GET', `/api/v1/execution-records?snapshotPhaseId=${f.phaseA.id}`),
    )
    expect(snapshotAOnly.map((record: any) => record.id)).toEqual([f.r1.id])

    const andNone = await ok(
      api(
        h.app,
        'GET',
        `/api/v1/execution-records?phaseId=${f.phaseA.id}&snapshotPhaseId=${f.phaseA.id}`,
      ),
    )
    expect(andNone).toEqual([])

    const andR1Response = await api(
      h.app,
      'GET',
      `/api/v1/execution-records?phaseId=${f.phaseB.id}&snapshotPhaseId=${f.phaseA.id}`,
    )
    expect(andR1Response.statusCode).toBe(200)
    const andR1Body = andR1Response.json()
    expect(andR1Body.data.map((record: any) => record.id)).toEqual([f.r1.id])
    expect(andR1Body.meta.pagination.total).toBe(1)

    const andR2 = await ok(
      api(
        h.app,
        'GET',
        `/api/v1/execution-records?phaseId=${f.phaseB.id}&snapshotPhaseId=${f.phaseB.id}`,
      ),
    )
    expect(andR2.map((record: any) => record.id)).toEqual([f.r2.id])
  })

  it('B11: snapshotPhaseId 非法时返回项目既有 Schema 校验错误', async () => {
    const queries = [
      'snapshotPhaseId=',
      'snapshotPhaseId=%20%20',
      `snapshotPhaseId=${'x'.repeat(101)}`,
    ]
    for (const query of queries) {
      const body = await expectStatus(
        api(h.app, 'GET', `/api/v1/execution-records?${query}`),
        400,
        'VALIDATION_ERROR',
      )
      expect(body.success).toBe(false)
      expect(Array.isArray(body.error.details)).toBe(true)
    }
  })

  it('B12: 分页 total 与实际快照过滤总数一致', async () => {
    const fixture = await createPlanFixture(h.app, {
      phases: [{ name: '分页阶段' }],
      tasks: [{ title: '分页任务', phaseIndex: 0 }],
    })
    const phase = fixture.phases[0]!
    const task = fixture.tasks[0]!
    await ok(api(h.app, 'POST', `/api/v1/phases/${phase.id}/actions`, { action: 'START' }))
    const records: any[] = []
    for (let index = 0; index < 7; index += 1) {
      records.push(await scheduleTask(h.app, task.id, `2026-12-${String(10 + index).padStart(2, '0')}`))
    }

    const page1 = await api(
      h.app,
      'GET',
      `/api/v1/execution-records?snapshotPhaseId=${phase.id}&page=1&pageSize=2`,
    )
    expect(page1.statusCode).toBe(200)
    const body1 = page1.json()
    expect(body1.meta.pagination).toEqual({ page: 1, pageSize: 2, total: 7, totalPages: 4 })
    expect(body1.data).toHaveLength(2)

    const page4 = await api(
      h.app,
      'GET',
      `/api/v1/execution-records?snapshotPhaseId=${phase.id}&page=4&pageSize=2`,
    )
    const body4 = page4.json()
    expect(body4.meta.pagination).toEqual({ page: 4, pageSize: 2, total: 7, totalPages: 4 })
    expect(body4.data).toHaveLength(1)
    expect(body4.data[0].id).toBe(records[0]!.id)
  })

  it('B13: 排序为 recordDate DESC、createdAt DESC', async () => {
    const fixture = await createPlanFixture(h.app, {
      phases: [{ name: '排序阶段' }],
      tasks: [{ title: '排序任务', phaseIndex: 0 }],
    })
    const phase = fixture.phases[0]!
    const task = fixture.tasks[0]!
    await ok(api(h.app, 'POST', `/api/v1/phases/${phase.id}/actions`, { action: 'START' }))
    const rA = await scheduleTask(h.app, task.id, '2026-12-10')
    const rB = await scheduleTask(h.app, task.id, '2026-12-12')
    const rC = await scheduleTask(h.app, task.id, '2026-12-12')
    const rD = await scheduleTask(h.app, task.id, '2026-12-11')
    setCreatedAt(rB.id, '2026-12-12T01:00:00.000Z')
    setCreatedAt(rC.id, '2026-12-12T02:00:00.000Z')
    setCreatedAt(rD.id, '2026-12-11T01:00:00.000Z')
    setCreatedAt(rA.id, '2026-12-10T01:00:00.000Z')

    const explicit = await ok(
      api(
        h.app,
        'GET',
        `/api/v1/execution-records?snapshotPhaseId=${phase.id}&page=1&pageSize=10&sortBy=recordDate&sortOrder=desc`,
      ),
    )
    expect(explicit.map((record: any) => record.id)).toEqual([
      rC.id,
      rB.id,
      rD.id,
      rA.id,
    ])

    // 默认排序参数同样为 recordDate DESC。
    const defaultOrder = await ok(
      api(
        h.app,
        'GET',
        `/api/v1/execution-records?snapshotPhaseId=${phase.id}&page=1&pageSize=10`,
      ),
    )
    expect(defaultOrder.map((record: any) => record.id)).toEqual([
      rC.id,
      rB.id,
      rD.id,
      rA.id,
    ])
  })

  it('B14: 与原 result/status 等组合过滤规则兼容', async () => {
    const fixture = await createPlanFixture(h.app, {
      phases: [{ name: '组合过滤阶段' }],
      tasks: [{ title: '组合过滤任务', phaseIndex: 0 }],
    })
    const phase = fixture.phases[0]!
    const task = fixture.tasks[0]!
    await ok(api(h.app, 'POST', `/api/v1/phases/${phase.id}/actions`, { action: 'START' }))
    const pending = await scheduleTask(h.app, task.id, '2026-12-20')
    const blocked = await scheduleTask(h.app, task.id, '2026-12-21')
    const normal = await scheduleTask(h.app, task.id, '2026-12-22')
    const notExecuted = await scheduleTask(h.app, task.id, '2026-12-23')
    await confirmRecord(h.app, blocked.id, 0, {
      actualDate: '2026-12-21',
      blocker: '天气原因',
    })
    await confirmRecord(h.app, normal.id, 60, { actualDate: '2026-12-22' })
    await confirmRecord(h.app, notExecuted.id, 'NOT_EXECUTED', { blocker: '临时有事' })

    const blockedList = await ok(
      api(
        h.app,
        'GET',
        `/api/v1/execution-records?snapshotPhaseId=${phase.id}&status=CONFIRMED&result=0`,
      ),
    )
    expect(blockedList.map((record: any) => record.id)).toEqual([blocked.id])

    const pendingList = await ok(
      api(
        h.app,
        'GET',
        `/api/v1/execution-records?snapshotPhaseId=${phase.id}&status=PENDING`,
      ),
    )
    expect(pendingList.map((record: any) => record.id)).toEqual([pending.id])

    const resultZero = await ok(
      api(
        h.app,
        'GET',
        `/api/v1/execution-records?snapshotPhaseId=${phase.id}&result=0`,
      ),
    )
    expect(resultZero.map((record: any) => record.id)).toEqual([blocked.id])

    const normalList = await ok(
      api(
        h.app,
        'GET',
        `/api/v1/execution-records?snapshotPhaseId=${phase.id}&status=CONFIRMED&result=60`,
      ),
    )
    expect(normalList.map((record: any) => record.id)).toEqual([normal.id])
  })

  it('B15: 使用精确 JSON 字段过滤，不使用字符串匹配', async () => {
    const f = await createMigratedFixture()
    const capture = capturePreparedSql()
    let list: any[] = []
    try {
      list = await ok(
        api(
          h.app,
          'GET',
          `/api/v1/execution-records?snapshotPhaseId=${f.phaseA.id}&page=1&pageSize=1`,
        ),
      )
    } finally {
      capture.restore()
    }
    expect(list.map((record: any) => record.id)).toEqual([f.r1.id])

    const jsonStatements = capture.statements.filter((sql) => /task_snapshot_json/i.test(sql))
    expect(jsonStatements.length).toBeGreaterThanOrEqual(2)
    for (const sql of jsonStatements) {
      expect(sql).toContain('json_extract')
      expect(sql).toContain('task_snapshot_json')
      expect(sql).toContain('$.phaseId')
      expect(sql).not.toMatch(/task_snapshot_json[^)]*like/i)
      expect(sql).not.toMatch(/like[^)]*task_snapshot_json/i)
    }
    // count 查询与列表查询必须使用相同的快照过滤条件。
    expect(
      capture.statements.some((sql) => /count\(/i.test(sql) && /json_extract/i.test(sql)),
    ).toBe(true)
    expect(
      capture.statements.some(
        (sql) =>
          /from\s+"?execution_records"?/i.test(sql) &&
          /json_extract/i.test(sql) &&
          !/count\(/i.test(sql),
      ),
    ).toBe(true)
  })
})

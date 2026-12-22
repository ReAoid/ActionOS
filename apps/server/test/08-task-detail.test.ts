import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  api,
  confirmRecord,
  createHarness,
  createPlanFixture,
  expectStatus,
  ok,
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

async function createDetailFixture() {
  const fixture = await createPlanFixture(h.app, {
    phases: [{ name: '阶段一' }],
    tasks: [{ title: '每日任务', phaseIndex: 0 }],
  })
  const taskId = fixture.tasks[0]!.id
  await ok(
    api(h.app, 'POST', `/api/v1/phases/${fixture.phases[0]!.id}/actions`, { action: 'START' }),
  )
  const record1 = await scheduleTask(h.app, taskId, '2026-12-18')
  const record2 = await scheduleTask(h.app, taskId, '2026-12-20')
  const record3 = await scheduleTask(h.app, taskId, '2026-12-19')
  await confirmRecord(h.app, record2.id, 60, { actualDate: '2026-12-20' })
  const feedback1 = await ok(
    api(h.app, 'POST', '/api/v1/feedback', {
      taskId,
      executionRecordId: record2.id,
      actualResult: '第一次反馈',
    }),
  )
  const feedback2 = await ok(
    api(h.app, 'POST', '/api/v1/feedback', {
      taskId,
      actualResult: '第二次反馈',
    }),
  )
  return {
    ...fixture,
    taskId,
    records: [record1, record2, record3],
    feedbacks: [feedback1, feedback2],
  }
}

function setCreatedAt(table: 'execution_records' | 'feedbacks', id: string, createdAt: string) {
  h.ctx.database.raw.prepare(`UPDATE ${table} SET created_at = ? WHERE id = ?`).run(createdAt, id)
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

describe('GET /tasks/:taskId includeHistory', () => {
  it('B1: 不传 includeHistory 时保持原有完整响应', async () => {
    const f = await createDetailFixture()
    const detail = await ok(api(h.app, 'GET', `/api/v1/tasks/${f.taskId}`))
    expect(detail.id).toBe(f.taskId)
    expect(detail.executionRecords).toHaveLength(3)
    expect(detail.feedbacks).toHaveLength(2)
    expect(detail.executionRecords.map((record: any) => record.id).sort()).toEqual(
      f.records.map((record: any) => record.id).sort(),
    )
    expect(detail.feedbacks.map((feedback: any) => feedback.id).sort()).toEqual(
      f.feedbacks.map((feedback: any) => feedback.id).sort(),
    )
    // 详情接口使用基础 ExecutionRecord DTO，而不是分页列表的联表 DTO。
    expect(detail.executionRecords[0]).not.toHaveProperty('taskTitle')
    expect(detail.executionRecords[0].taskSnapshot.title).toBe('每日任务')
  })

  it('B2: includeHistory=true 正常返回历史数组', async () => {
    const f = await createDetailFixture()
    const detail = await ok(api(h.app, 'GET', `/api/v1/tasks/${f.taskId}?includeHistory=true`))
    expect(detail.executionRecords).toHaveLength(3)
    expect(detail.feedbacks).toHaveLength(2)
  })

  it('B3: includeHistory=false 真正跳过执行记录与反馈查询', async () => {
    const f = await createDetailFixture()
    const capture = capturePreparedSql()
    let detail: any
    try {
      detail = await ok(api(h.app, 'GET', `/api/v1/tasks/${f.taskId}?includeHistory=false`))
    } finally {
      capture.restore()
    }
    expect(detail.executionRecords).toEqual([])
    expect(detail.feedbacks).toEqual([])
    expect(capture.statements.length).toBeGreaterThan(0)
    expect(capture.statements.some((sql) => /execution_records/i.test(sql))).toBe(false)
    expect(capture.statements.some((sql) => /feedbacks/i.test(sql))).toBe(false)

    // 对照：默认查询确实会访问这两张表，证明捕获方式有效。
    const baseline = capturePreparedSql()
    try {
      await ok(api(h.app, 'GET', `/api/v1/tasks/${f.taskId}`))
    } finally {
      baseline.restore()
    }
    expect(baseline.statements.some((sql) => /execution_records/i.test(sql))).toBe(true)
    expect(baseline.statements.some((sql) => /feedbacks/i.test(sql))).toBe(true)
  })

  it('B4: includeHistory=false 的 DTO 结构与完整响应保持兼容', async () => {
    const f = await createDetailFixture()
    const full = await ok(api(h.app, 'GET', `/api/v1/tasks/${f.taskId}`))
    const withoutHistory = await ok(
      api(h.app, 'GET', `/api/v1/tasks/${f.taskId}?includeHistory=false`),
    )
    expect(Object.keys(withoutHistory).sort()).toEqual(Object.keys(full).sort())
    expect(withoutHistory).toMatchObject({
      id: full.id,
      goalId: full.goalId,
      phaseId: full.phaseId,
      title: full.title,
      status: full.status,
      goal: full.goal,
      phase: full.phase,
      dependencies: full.dependencies,
      dependents: full.dependents,
      executionRecords: [],
      feedbacks: [],
    })
  })

  it('B5: 字符串布尔参数按真实布尔值解析', async () => {
    const f = await createDetailFixture()
    for (const value of ['false', '0']) {
      const detail = await ok(
        api(h.app, 'GET', `/api/v1/tasks/${f.taskId}?includeHistory=${value}`),
      )
      expect(detail.executionRecords, `includeHistory=${value}`).toEqual([])
      expect(detail.feedbacks, `includeHistory=${value}`).toEqual([])
    }
    for (const value of ['true', '1']) {
      const detail = await ok(
        api(h.app, 'GET', `/api/v1/tasks/${f.taskId}?includeHistory=${value}`),
      )
      expect(detail.executionRecords, `includeHistory=${value}`).toHaveLength(3)
      expect(detail.feedbacks, `includeHistory=${value}`).toHaveLength(2)
    }
  })

  it('B6: 非法参数返回现有校验错误', async () => {
    const f = await createDetailFixture()
    for (const query of ['includeHistory=maybe', 'includeHistory=', 'includeHistory=TRUE', 'unknown=1']) {
      const body = await expectStatus(
        api(h.app, 'GET', `/api/v1/tasks/${f.taskId}?${query}`),
        400,
        'VALIDATION_ERROR',
      )
      expect(body.success).toBe(false)
      expect(Array.isArray(body.error.details)).toBe(true)
    }
  })

  it('B7: 详情主体查询不受历史加载开关影响（含已软删除任务）', async () => {
    const f = await createDetailFixture()
    const full = await ok(api(h.app, 'GET', `/api/v1/tasks/${f.taskId}`))
    const withoutHistory = await ok(
      api(h.app, 'GET', `/api/v1/tasks/${f.taskId}?includeHistory=false`),
    )
    const { executionRecords: _fullRecords, feedbacks: _fullFeedbacks, ...fullSubject } = full
    const {
      executionRecords: _emptyRecords,
      feedbacks: _emptyFeedbacks,
      ...withoutHistorySubject
    } = withoutHistory
    expect(withoutHistorySubject).toEqual(fullSubject)

    await ok(api(h.app, 'DELETE', `/api/v1/tasks/${f.taskId}`))
    const deleted = await ok(
      api(h.app, 'GET', `/api/v1/tasks/${f.taskId}?includeHistory=false`),
    )
    expect(deleted.id).toBe(f.taskId)
    expect(deleted.deletedAt).toBeTruthy()
    expect(deleted.goal.title).toBe(f.goal.title)
    expect(deleted.executionRecords).toEqual([])
    expect(deleted.feedbacks).toEqual([])
  })

  it('B8: 详情接口历史默认排序规则未被改变', async () => {
    const f = await createDetailFixture()
    // 详情默认历史按 createdAt DESC 返回（原有行为），与分页列表的 recordDate 排序口径不同。
    setCreatedAt('execution_records', f.records[0]!.id, '2026-12-20T01:00:00.000Z')
    setCreatedAt('execution_records', f.records[1]!.id, '2026-12-18T01:00:00.000Z')
    setCreatedAt('execution_records', f.records[2]!.id, '2026-12-19T01:00:00.000Z')
    setCreatedAt('feedbacks', f.feedbacks[0]!.id, '2026-12-18T01:00:00.000Z')
    setCreatedAt('feedbacks', f.feedbacks[1]!.id, '2026-12-21T01:00:00.000Z')

    const detail = await ok(api(h.app, 'GET', `/api/v1/tasks/${f.taskId}`))
    expect(detail.executionRecords.map((record: any) => record.id)).toEqual([
      f.records[0]!.id,
      f.records[2]!.id,
      f.records[1]!.id,
    ])
    expect(detail.feedbacks.map((feedback: any) => feedback.id)).toEqual([
      f.feedbacks[1]!.id,
      f.feedbacks[0]!.id,
    ])
  })

  it('分页执行记录按 recordDate DESC、createdAt DESC 排序，并返回完整分页信息', async () => {
    const f = await createDetailFixture()
    const extra = await scheduleTask(h.app, f.taskId, '2026-12-20')
    setCreatedAt('execution_records', f.records[0]!.id, '2026-12-20T01:00:00.000Z')
    setCreatedAt('execution_records', f.records[1]!.id, '2026-12-18T01:00:00.000Z')
    setCreatedAt('execution_records', f.records[2]!.id, '2026-12-19T01:00:00.000Z')
    setCreatedAt('execution_records', extra.id, '2026-12-22T01:00:00.000Z')

    const page1 = await api(h.app, 'GET', `/api/v1/tasks/${f.taskId}/execution-records?page=1&pageSize=2`)
    expect(page1.statusCode).toBe(200)
    const body = page1.json()
    expect(body.meta.pagination).toEqual({ page: 1, pageSize: 2, total: 4, totalPages: 2 })
    expect(body.data.map((record: any) => record.id)).toEqual([extra.id, f.records[1]!.id])

    const page2 = await ok(
      api(h.app, 'GET', `/api/v1/tasks/${f.taskId}/execution-records?page=2&pageSize=2`),
    )
    expect(page2.map((record: any) => record.id)).toEqual([f.records[2]!.id, f.records[0]!.id])

    const pending = await api(
      h.app,
      'GET',
      `/api/v1/tasks/${f.taskId}/execution-records?status=PENDING&page=1&pageSize=1`,
    )
    expect(pending.json().meta.pagination).toEqual({ page: 1, pageSize: 1, total: 3, totalPages: 3 })
    expect(pending.json().data).toHaveLength(1)
  })

  it('反馈分页按 createdAt DESC 排序并返回完整分页信息', async () => {
    const f = await createDetailFixture()
    setCreatedAt('feedbacks', f.feedbacks[0]!.id, '2026-12-18T01:00:00.000Z')
    setCreatedAt('feedbacks', f.feedbacks[1]!.id, '2026-12-21T01:00:00.000Z')

    const response = await api(h.app, 'GET', `/api/v1/feedback?taskId=${f.taskId}&page=1&pageSize=1`)
    expect(response.statusCode).toBe(200)
    const body = response.json()
    expect(body.meta.pagination).toEqual({ page: 1, pageSize: 1, total: 2, totalPages: 2 })
    expect(body.data.map((feedback: any) => feedback.id)).toEqual([f.feedbacks[1]!.id])

    const page2 = await ok(api(h.app, 'GET', `/api/v1/feedback?taskId=${f.taskId}&page=2&pageSize=1`))
    expect(page2.map((feedback: any) => feedback.id)).toEqual([f.feedbacks[0]!.id])
  })
})

import fs from 'node:fs'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  api,
  confirmRecord,
  createGoal,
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

describe('Feedback 独立事实与关联约束', () => {
  it('Feedback 至少关联 Goal/Task；关联 ExecutionRecord 时推导 Task 与 Goal；独立更新不影响执行记录', async () => {
    const f = await createPlanFixture(h.app, {
      phases: [{ name: '阶段一' }],
      tasks: [{ title: '任务一', phaseIndex: 0 }],
    })
    await ok(api(h.app, 'POST', `/api/v1/phases/${f.phases[0]!.id}/actions`, { action: 'START' }))
    const record = await scheduleTask(h.app, f.tasks[0]!.id, '2026-12-20')
    await confirmRecord(h.app, record.id, 60, { actualDate: '2026-12-20', actualContent: '原始成果' })
    await expectStatus(
      api(h.app, 'POST', '/api/v1/feedback', { actualResult: '无关联' }),
      400,
      'VALIDATION_ERROR',
    )
    await expectStatus(
      api(h.app, 'POST', '/api/v1/feedback', {
        goalId: f.goalId,
        taskId: f.tasks[0]!.id,
        executionRecordId: record.id,
        goalIdWrong: true,
      }),
      400,
      'VALIDATION_ERROR',
    )
    const created = await ok(
      api(h.app, 'POST', '/api/v1/feedback', {
        executionRecordId: record.id,
        originalPlan: '完成正常标准',
        actualResult: '完成了主要部分',
        deviation: '少做一项',
        problem: '时间不足',
        causeAnalysis: '任务估计偏差（解释）',
        nextAction: '下次预留更多时间',
      }),
    )
    expect(created.taskId).toBe(f.tasks[0]!.id)
    expect(created.goalId).toBe(f.goalId)
    expect(created.executionRecordId).toBe(record.id)
    expect(created.actualResult).toBe('完成了主要部分')
    const updated = await ok(
      api(h.app, 'PATCH', `/api/v1/feedback/${created.id}`, {
        causeAnalysis: '修正后的原因解释',
        nextAction: '修改后的下一步',
      }),
    )
    expect(updated.causeAnalysis).toBe('修正后的原因解释')
    const recordAfter = await ok(api(h.app, 'GET', `/api/v1/execution-records/${record.id}`))
    expect(recordAfter.actualContent).toBe('原始成果')
    expect(recordAfter.result).toBe(60)
    expect(recordAfter.feedbacks).toHaveLength(1)
    const deleted = await ok(api(h.app, 'DELETE', `/api/v1/feedback/${created.id}`))
    expect(deleted.deletedAt).not.toBeNull()
    const list = await ok(api(h.app, 'GET', `/api/v1/feedback?taskId=${f.tasks[0]!.id}`))
    expect(list).toHaveLength(0)
    const detailRecord = await ok(api(h.app, 'GET', `/api/v1/execution-records/${record.id}`))
    expect(detailRecord.feedbacks).toHaveLength(0)
    const restored = await ok(api(h.app, 'POST', `/api/v1/feedback/${created.id}/restore`))
    expect(restored.deletedAt).toBeNull()
    expect((await ok(api(h.app, 'GET', '/api/v1/feedback?includeDeleted=true')))).toHaveLength(1)
  })

  it('Feedback 日期筛选按固定业务时区计算，并规范化 observedAt 为 UTC', async () => {
    const goal = await createGoal(h.app)
    await ok(api(h.app, 'PUT', '/api/v1/settings/time-zone', { timeZone: 'Asia/Shanghai' }))
    const late = await ok(
      api(h.app, 'POST', '/api/v1/feedback', {
        goalId: goal.goal.id,
        observedAt: '2026-12-21T01:30:00+08:00',
        actualResult: '跨日反馈',
      }),
    )
    const early = await ok(
      api(h.app, 'POST', '/api/v1/feedback', {
        goalId: goal.goal.id,
        observedAt: '2026-12-20T23:30:00+08:00',
        actualResult: '当日反馈',
      }),
    )
    expect(late.observedAt).toBe('2026-12-20T17:30:00.000Z')
    expect(early.observedAt).toBe('2026-12-20T15:30:00.000Z')
    const day21 = await ok(
      api(h.app, 'GET', `/api/v1/feedback?goalId=${goal.goal.id}&startDate=2026-12-21&endDate=2026-12-21`),
    )
    expect(day21.map((item: any) => item.id)).toEqual([late.id])
    const day20 = await ok(
      api(h.app, 'GET', `/api/v1/feedback?goalId=${goal.goal.id}&startDate=2026-12-20&endDate=2026-12-20`),
    )
    expect(day20.map((item: any) => item.id)).toEqual([early.id])
  })

  it('拒绝不匹配的 Goal/Task/ExecutionRecord 关联', async () => {
    const first = await createPlanFixture(h.app, {
      phases: [{ name: '阶段一' }],
      tasks: [{ title: '任务一', phaseIndex: 0 }],
    })
    const second = await createGoal(h.app)
    await ok(api(h.app, 'POST', `/api/v1/phases/${first.phases[0]!.id}/actions`, { action: 'START' }))
    const record = await scheduleTask(h.app, first.tasks[0]!.id, '2026-12-20')
    await expectStatus(
      api(h.app, 'POST', '/api/v1/feedback', {
        goalId: second.goal.id,
        taskId: first.tasks[0]!.id,
      }),
      422,
      'BUSINESS_RULE_VIOLATION',
    )
    await expectStatus(
      api(h.app, 'POST', '/api/v1/feedback', {
        taskId: second.goal.id,
        executionRecordId: record.id,
      }),
      422,
      'BUSINESS_RULE_VIOLATION',
    )
  })
})

describe('Settings 时区与备份恢复', () => {
  it('业务时区必须是有效 IANA 标识，修改不重写历史业务日期', async () => {
    const initial = await ok(api(h.app, 'GET', '/api/v1/settings/time-zone'))
    expect(initial.timeZone).toBeTruthy()
    await expectStatus(
      api(h.app, 'PUT', '/api/v1/settings/time-zone', { timeZone: 'Mars/Phobos' }),
      400,
      'VALIDATION_ERROR',
    )
    const f = await createPlanFixture(h.app, {
      phases: [{ name: '阶段一' }],
      tasks: [{ title: '任务一', phaseIndex: 0 }],
    })
    await ok(api(h.app, 'POST', `/api/v1/phases/${f.phases[0]!.id}/actions`, { action: 'START' }))
    const record = await scheduleTask(h.app, f.tasks[0]!.id, '2026-12-20')
    const updated = await ok(api(h.app, 'PUT', '/api/v1/settings/time-zone', { timeZone: 'Asia/Tokyo' }))
    expect(updated.timeZone).toBe('Asia/Tokyo')
    const settings = await ok(api(h.app, 'GET', '/api/v1/settings'))
    expect(settings.timeZone).toBe('Asia/Tokyo')
    expect(settings.schemaVersion).toBe(1)
    expect(settings.appVersion).toBeTruthy()
    expect(settings.dataDirectory).toBe(h.dir)
    const recordAfter = await ok(api(h.app, 'GET', `/api/v1/execution-records/${record.id}`))
    expect(recordAfter.plannedDate).toBe('2026-12-20')
    expect(recordAfter.actualDate).toBeNull()
  })

  it('创建一致性备份、校验并安全恢复；恢复前自动保存安全备份且当前新数据被替换', async () => {
    const first = await createGoal(h.app, { title: '备份中的目标' })
    const backup = await ok(api(h.app, 'POST', '/api/v1/backups', { reason: '集成测试备份' }))
    expect(backup.valid).toBe(true)
    expect(backup.integrityCheck).toBe('ok')
    expect(backup.schemaVersion).toBe(1)
    expect(backup.sha256).toMatch(/^[0-9a-f]{64}$/)
    expect(backup.fileName).not.toContain(h.dir)
    expect(backup.fileName).toMatch(/^action-os-backup-\d{8}-\d{6}\.sqlite$/)
    const listed = await ok(api(h.app, 'GET', '/api/v1/backups'))
    expect(listed.some((item: any) => item.id === backup.id && item.valid)).toBe(true)
    const validated = await ok(api(h.app, 'POST', '/api/v1/backups/validate', { backupId: backup.id }))
    expect(validated.valid).toBe(true)
    expect(validated.checks.foreignKeyCheck).toBe('ok')
    const download = await h.app.inject({ method: 'GET', url: `/api/v1/backups/${backup.id}/download` })
    expect(download.statusCode).toBe(200)
    expect(download.headers['content-disposition']).toContain('attachment')
    expect(download.headers['content-type']).toContain('application/vnd.sqlite3')
    const second = await createGoal(h.app, { title: '备份之后的临时目标' })
    await expectStatus(
      api(h.app, 'POST', '/api/v1/backups/restore', { backupId: backup.id }),
      400,
      'VALIDATION_ERROR',
    )
    const restored = await ok(
      api(h.app, 'POST', '/api/v1/backups/restore', { backupId: backup.id, confirm: true }),
    )
    expect(restored.restored).toBe(true)
    expect(restored.safetyBackup.source).toBe('safety')
    expect(restored.safetyBackup.id).not.toBe(backup.id)
    const goals = await ok(api(h.app, 'GET', '/api/v1/goals'))
    expect(goals.map((goal: any) => goal.id)).toEqual([first.goal.id])
    expect((await api(h.app, 'GET', `/api/v1/goals/${second.goal.id}`)).statusCode).toBe(404)
    const after = await ok(api(h.app, 'GET', '/api/v1/backups'))
    expect(after.some((item: any) => item.id === restored.safetyBackup.id)).toBe(true)
    // The safety backup is a valid backup containing the data present before restore.
    expect((await ok(api(h.app, 'POST', '/api/v1/backups/validate', { backupId: restored.safetyBackup.id }))).valid).toBe(true)
  })

  it('拒绝篡改的备份文件并接受合法的 multipart 上传备份', async () => {
    await createGoal(h.app)
    const backup = await ok(api(h.app, 'POST', '/api/v1/backups', { reason: '上传来源' }))
    const sourceFile = path.join(h.dir, 'backups', `${backup.id}.sqlite`)
    const bytes = fs.readFileSync(sourceFile)
    const boundary = '----ActionOSTestBoundary'
    const multipart = Buffer.concat([
      Buffer.from(
        `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="uploaded.sqlite"\r\nContent-Type: application/octet-stream\r\n\r\n`,
      ),
      bytes,
      Buffer.from(`\r\n--${boundary}--\r\n`),
    ])
    const uploaded = await h.app.inject({
      method: 'POST',
      url: '/api/v1/backups/validate',
      headers: { 'content-type': `multipart/form-data; boundary=${boundary}` },
      payload: multipart,
    })
    expect(uploaded.statusCode, uploaded.body).toBe(200)
    const uploadedBody = uploaded.json()
    expect(uploadedBody.data.valid).toBe(true)
    expect(uploadedBody.data.backup.source).toBe('uploaded')
    expect(fs.existsSync(path.join(h.dir, 'backups', `${uploadedBody.data.backup.id}.sqlite`))).toBe(true)
    // Corrupt one stored backup. Its manifest checksum must reject it.
    fs.writeFileSync(sourceFile, Buffer.concat([Buffer.from('SQLite format 3\0'), Buffer.alloc(200, 7)]))
    await expectStatus(
      api(h.app, 'POST', '/api/v1/backups/validate', { backupId: backup.id }),
      422,
      'BACKUP_INVALID',
    )
    // Uploading a non-SQLite file is rejected and leaves no usable backup entry.
    const badBoundary = '----ActionOSBadBoundary'
    const badPayload = Buffer.concat([
      Buffer.from(
        `--${badBoundary}\r\nContent-Disposition: form-data; name="file"; filename="fake.sqlite"\r\nContent-Type: application/octet-stream\r\n\r\nnot a database`,
      ),
      Buffer.from(`\r\n--${badBoundary}--\r\n`),
    ])
    const bad = await h.app.inject({
      method: 'POST',
      url: '/api/v1/backups/validate',
      headers: { 'content-type': `multipart/form-data; boundary=${badBoundary}` },
      payload: badPayload,
    })
    expect(bad.statusCode).toBe(422)
    expect(bad.json().error.code).toBe('BACKUP_INVALID')
  })
})

describe('本地 API 安全边界与统一错误响应', () => {
  it('拒绝未知 Origin、非回环 Host 和跨站 Fetch', async () => {
    const evil = await api(h.app, 'GET', '/api/v1/goals', undefined, { Origin: 'https://evil.example' })
    expect(evil.statusCode).toBe(403)
    expect(evil.json().error.code).toBe('FORBIDDEN')
    const allowed = await api(h.app, 'GET', '/api/v1/goals', undefined, { Origin: 'http://127.0.0.1:5173' })
    expect(allowed.statusCode).toBe(200)
    expect(allowed.headers['access-control-allow-origin']).toBe('http://127.0.0.1:5173')
    expect(allowed.headers['access-control-allow-origin']).not.toBe('*')
    const badHost = await api(h.app, 'GET', '/api/v1/goals', undefined, { Host: 'attacker.example:3456' })
    expect(badHost.statusCode).toBe(403)
    const crossSite = await api(h.app, 'POST', '/api/v1/goals', {
      title: 'x',
      expectedResult: 'x',
      completionCriteria: ['x'],
    }, { 'Sec-Fetch-Site': 'cross-site' })
    expect(crossSite.statusCode).toBe(403)
  })

  it('写请求拒绝不支持的 Content-Type，坏 JSON 返回统一 400 结构', async () => {
    const textPlain = await h.app.inject({
      method: 'POST',
      url: '/api/v1/goals',
      headers: { 'content-type': 'text/plain' },
      payload: '{}',
    })
    expect(textPlain.statusCode).toBe(415)
    expect(textPlain.json().success).toBe(false)
    expect(textPlain.json().error.code).toBe('UNSUPPORTED_MEDIA_TYPE')
    const badJson = await h.app.inject({
      method: 'POST',
      url: '/api/v1/goals',
      headers: { 'content-type': 'application/json' },
      payload: '{broken',
    })
    expect(badJson.statusCode).toBe(400)
    expect(badJson.json().success).toBe(false)
    expect(badJson.json().error.code).toBe('VALIDATION_ERROR')
    expect(badJson.json().meta.requestId).toBeTruthy()
    expect(badJson.body).not.toContain('SQLITE')
    expect(badJson.body).not.toContain(h.dir)
  })

  it('未知接口返回统一 404，过大请求返回 413，错误不泄露内部栈', async () => {
    const unknown = await api(h.app, 'GET', '/api/v1/does-not-exist')
    expect(unknown.statusCode).toBe(404)
    expect(unknown.json().error.code).toBe('RESOURCE_NOT_FOUND')
    const huge = await h.app.inject({
      method: 'POST',
      url: '/api/v1/goals',
      headers: { 'content-type': 'application/json' },
      payload: JSON.stringify({ title: 'x'.repeat(1_100_000) }),
    })
    expect(huge.statusCode).toBe(413)
    expect(huge.json().error.code).toBe('PAYLOAD_TOO_LARGE')
    expect(huge.body).not.toContain('stack')
  })
})

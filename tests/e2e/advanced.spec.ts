import { expect, test, type APIRequestContext } from '@playwright/test'

async function data<T = any>(response: any): Promise<T> {
  const body = await response.json()
  expect(response.ok(), JSON.stringify(body)).toBeTruthy()
  expect(body.success).toBe(true)
  return body.data as T
}

async function seedGoal(request: APIRequestContext, title: string) {
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Hong_Kong' }).format(new Date())
  const created = await data<any>(
    await request.post('/api/v1/goals', {
      data: {
        title,
        description: '高级端到端验证',
        expectedResult: '完成两个阶段',
        completionCriteria: ['两个阶段全部验收', '通过最终自测'],
        startDate: today,
        dueDate: today,
      },
    }),
  )
  const goalId = created.goal.id as string
  const workspace = await data<any>(await request.get(`/api/v1/goals/${goalId}/working-plan`))
  const plan = workspace.plan
  const phase1 = {
    id: crypto.randomUUID(),
    goalId,
    name: '基础阶段',
    description: '阶段一',
    expectedResult: '完成基础练习',
    acceptanceCriteria: ['完成基础练习'],
    requiredEvidence: [],
    sequence: 1,
  }
  const phase2 = {
    id: crypto.randomUUID(),
    goalId,
    name: '进阶阶段',
    description: '阶段二',
    expectedResult: '完成进阶练习',
    acceptanceCriteria: ['完成进阶练习'],
    requiredEvidence: [],
    sequence: 2,
  }
  const makeTask = (phaseId: string, taskTitle: string, suffix: string) => ({
    id: crypto.randomUUID(),
    goalId,
    phaseId,
    title: taskTitle,
    description: `${taskTitle}的内容`,
    completionCriteria: [`${taskTitle}完成`],
    execution30: `30-${suffix}`,
    execution60: `60-${suffix}`,
    execution100: `100-${suffix}`,
  })
  const task1 = makeTask(phase1.id, '基础任务', 'base')
  const task2 = makeTask(phase2.id, '进阶任务', 'adv')
  plan.phases = [phase1, phase2]
  plan.tasks = [task1, task2]
  const saved = await data<any>(
    await request.put(`/api/v1/goals/${goalId}/working-plan`, {
      data: { baseVersionId: workspace.baseVersionId, expectedRevision: workspace.revision, plan },
      headers: { 'If-Match': workspace.etag },
    }),
  )
  const committed = await data<any>(
    await request.post(`/api/v1/goals/${goalId}/working-plan/commit`, {
      data: { baseVersionId: saved.baseVersionId, expectedRevision: saved.revision, changeReason: '建立两个阶段和任务' },
    }),
  )
  // The server assigns formal persistent IDs to new plan objects during commit.
  // Continue with the official IDs returned in the committed working plan.
  const officialPlan = committed.workingPlan.plan
  phase1.id = officialPlan.phases.find((phase: any) => phase.sequence === 1).id
  phase2.id = officialPlan.phases.find((phase: any) => phase.sequence === 2).id
  task1.id = officialPlan.tasks.find((task: any) => task.title === '基础任务').id
  task2.id = officialPlan.tasks.find((task: any) => task.title === '进阶任务').id
  task1.phaseId = phase1.id
  task2.phaseId = phase2.id
  return { goalId, phase1, phase2, task1, task2, committed, today }
}

test('版本历史只读快照与恢复到工作区：不直接回退 HEAD，再次提交生成 V3', async ({ page, request }) => {
  const stamp = Date.now()
  const title = `版本验证目标 ${stamp}`
  const seed = await seedGoal(request, title)
  // Complete both phases and the Goal through the formal service APIs.
  await data(await request.post(`/api/v1/phases/${seed.phase1.id}/actions`, { data: { action: 'START' } }))
  await data(await request.post(`/api/v1/tasks/${seed.task1.id}/actions`, { data: { action: 'START' } }))
  await data(await request.post(`/api/v1/tasks/${seed.task1.id}/actions`, { data: { action: 'COMPLETE' } }))
  await data(await request.post(`/api/v1/phases/${seed.phase1.id}/acceptance`, { data: { result: 'PASS', reason: '达标', evidence: [] } }))
  await data(await request.post(`/api/v1/phases/${seed.phase2.id}/actions`, { data: { action: 'START' } }))
  await data(await request.post(`/api/v1/tasks/${seed.task2.id}/actions`, { data: { action: 'START' } }))
  await data(await request.post(`/api/v1/tasks/${seed.task2.id}/actions`, { data: { action: 'COMPLETE' } }))
  await data(await request.post(`/api/v1/phases/${seed.phase2.id}/acceptance`, { data: { result: 'PASS', reason: '达标', evidence: [] } }))
  await data(await request.post(`/api/v1/goals/${seed.goalId}/acceptance`, { data: { result: 'PASS', reason: '最终达标', evidence: ['最终自测通过'] } }))

  await page.goto(`/goals/${seed.goalId}/versions`)
  await expect(page.getByRole('heading', { level: 1 })).toContainText('一条线性的正式计划历史')
  await expect(page.locator('.version-card')).toHaveCount(2)
  await expect(page.locator('.version-card').first().getByText('当前 HEAD')).toBeVisible()
  await expect(page.locator('.version-card').first().getByText('V2', { exact: true })).toBeVisible()

  await page.locator('.version-card').first().getByRole('button', { name: /查看只读快照/ }).click()
  const snapshotDialog = page.getByRole('dialog', { name: 'V2 · 正式计划快照' })
  await expect(snapshotDialog).toBeVisible()
  await expect(snapshotDialog.getByText('Goal 正式定义')).toBeVisible()
  await expect(snapshotDialog.getByText(/1 · 基础阶段/)).toBeVisible()
  await expect(snapshotDialog.getByText('正式依赖与环境关联')).toBeVisible()
  await snapshotDialog.getByRole('button', { name: '关闭对话框' }).click()
  await expect(snapshotDialog).toBeHidden()

  const v1Card = page.locator('.version-card').filter({ has: page.getByText('V1', { exact: true }) })
  await v1Card.getByRole('button', { name: /恢复到工作区/ }).click()
  const restoreDialog = page.getByRole('dialog', { name: '将这个历史版本恢复到工作区？' })
  await expect(restoreDialog).toContainText('不会改变当前正式 HEAD')
  await expect(restoreDialog).toContainText('不会删除')
  await restoreDialog.getByRole('button', { name: '只恢复到工作区' }).click()
  await expect(page).toHaveURL(/\/goals\/[^/]+\/plan$/)
  await expect(page.getByRole('heading', { level: 1 })).toContainText('的正式计划')
  // V1 only had Goal definition. The current official HEAD is still V2 until commit.
  await expect(page.locator('.phase-edit-card')).toHaveCount(0)
  await expect(page.getByText('这是一个无阶段目标。')).toBeVisible()
  await expect(page.getByText('基准正式版本').first()).toBeVisible()

  await page.getByRole('button', { name: /校验计划/ }).click()
  await expect(page.getByText('校验通过').first()).toBeVisible()
  await page.getByRole('button', { name: /审阅并正式提交/ }).click()
  const commitDialog = page.getByRole('dialog', { name: /正式提交新的计划版本/ })
  await expect(commitDialog).toContainText('提交后会创建 V3')
  await commitDialog.getByLabel(/变更理由/).fill('将 V1 快照恢复到工作区后重新正式提交')
  await commitDialog.getByRole('button', { name: /正式提交 V3/ }).click()
  await expect(page).toHaveURL(/\/goals\/[^/]+$/)
  await expect(page.getByText(/正式计划已提交/).first()).toBeVisible()
  await expect(page.locator('.goal-header').getByText('进行中').first()).toBeVisible()

  const versions = await data<any[]>(await request.get(`/api/v1/goals/${seed.goalId}/plan-versions`))
  expect(versions.map((item) => item.versionNumber)).toEqual([3, 2, 1])
  expect(versions[0].parentVersionId).toBe(seed.committed.planVersion.id)
  // Historical execution and acceptance facts survive the formal restore-and-commit flow.
  const records = await data<any[]>(await request.get(`/api/v1/execution-records?taskId=${seed.task1.id}`))
  expect(records.length).toBe(0)
  const acceptances = await data<any[]>(await request.get(`/api/v1/goals/${seed.goalId}/acceptances`))
  expect(acceptances).toHaveLength(1)
  expect(acceptances[0].result).toBe('PASS')
})

test('批量确认与手动补录 UI：同一 Task 每条独立结果，补录不回写计划', async ({ page, request }) => {
  const stamp = Date.now()
  const seed = await seedGoal(request, `批量和补录目标 ${stamp}`)
  await data(await request.post(`/api/v1/phases/${seed.phase1.id}/actions`, { data: { action: 'START' } }))
  const recordIds: string[] = []
  for (const [index, key] of ['batch-a', 'batch-b', 'batch-c'].entries()) {
    const record = await data<any>(
      await request.put(`/api/v1/tasks/${seed.task1.id}/schedule`, {
        data: { plannedDate: seed.today, plannedTime: `${String(8 + index).padStart(2, '0')}:00`, estimatedDuration: 30 },
        headers: { 'Idempotency-Key': `${key}-${stamp}` },
      }),
    )
    recordIds.push(record.id)
  }

  await page.goto(`/records?taskId=${seed.task1.id}&batch=1`)
  await expect(page.locator('.notice-bar').first()).toContainText('同任务跨日期批量确认')
  const cards = page.locator('.record-card').filter({ hasText: '基础任务' })
  await expect(cards).toHaveCount(3)
  await page.locator('.records-toolbar').getByRole('button', { name: '选择本页待确认' }).click()
  await expect(page.getByText('已选 3 条')).toBeVisible()
  await page.getByRole('button', { name: '批量确认（3）' }).click()

  const batchDialog = page.getByRole('dialog', { name: '批量确认同一 Task 的执行记录' })
  await expect(batchDialog).toBeVisible()
  const rows = batchDialog.locator('.batch-row')
  await expect(rows).toHaveCount(3)
  await rows.nth(0).getByLabel(/执行结果/).selectOption('100')
  await rows.nth(1).getByLabel(/执行结果/).selectOption('60')
  await rows.nth(2).getByLabel(/执行结果/).selectOption('NOT_EXECUTED')
  await batchDialog.getByRole('button', { name: /提交整批确认（3 条）/ }).click()
  await expect(page.getByText(/已批量确认 3 条同任务记录/).first()).toBeVisible()
  await expect(batchDialog).toBeHidden()
  await page.locator('.filter-bar').getByRole('button', { name: /清除/ }).click()
  await expect(cards.filter({ hasText: '100%' }).first()).toBeVisible()
  await expect(cards.filter({ hasText: '未执行' }).first()).toBeVisible()

  await page.locator('.page-header').getByRole('button', { name: /手动补录历史执行/ }).click()
  const manualDialog = page.getByRole('dialog', { name: '手动补录历史执行' })
  await expect(manualDialog).toBeVisible()
  await manualDialog.getByLabel(/关联任务/).selectOption(seed.task1.id)
  await manualDialog.getByLabel(/实际执行日期/).fill(seed.today)
  await manualDialog.getByLabel(/执行结果/).selectOption('30')
  await manualDialog.getByLabel(/实际成果描述/).fill('历史补录：实际完成了一小部分练习。')
  await manualDialog.getByRole('button', { name: '保存补录记录' }).click()
  await expect(page.getByText(/历史执行已补录为 CONFIRMED 记录/).first()).toBeVisible()
  await expect(page.locator('.record-card').filter({ hasText: '基础任务' }).filter({ hasText: '手动补录' }).first()).toBeVisible()
  // The manual record cannot flip Task lifecycle; it stays TODO in this fixture.
  const task = await data<any>(await request.get(`/api/v1/tasks/${seed.task1.id}`))
  expect(task.status).toBe('TODO')
  expect(task.executionRecords.length).toBe(4)
})

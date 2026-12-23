import { expect, test, type APIRequestContext } from '@playwright/test'

async function data<T = any>(response: any): Promise<T> {
  const body = await response.json()
  expect(response.ok(), JSON.stringify(body)).toBeTruthy()
  expect(body.success).toBe(true)
  return body.data as T
}

function today(): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Hong_Kong' }).format(new Date())
}

async function seedGoal(request: APIRequestContext, title: string) {
  const created = await data<any>(await request.post('/api/v1/goals', {
    data: {
      title,
      description: 'Phase 5 Records 与 GoalDetail 端到端验证',
      expectedResult: '真实记录、反向定位、分页与反馈均可用',
      completionCriteria: ['完成 Phase 5 端到端验证'],
    },
  }))
  const goalId = created.goal.id as string
  const workspace = await data<any>(await request.get(`/api/v1/goals/${goalId}/working-plan`))
  const plan = workspace.plan
  const phase = {
    id: crypto.randomUUID(), goalId, name: `当前阶段 ${Date.now()}`, description: '阶段描述',
    expectedResult: '阶段成果', acceptanceCriteria: ['阶段验收标准'], requiredEvidence: [], sequence: 1,
  }
  const task = {
    id: crypto.randomUUID(), goalId, phaseId: phase.id, title: `记录任务 ${Date.now()}`,
    description: '用于生成真实执行记录', completionCriteria: ['完成可检查的行动'],
    execution30: '完成最小行动', execution60: '完成正常行动', execution100: '完成完整行动',
  }
  plan.phases = [phase]
  plan.tasks = [task]
  const saved = await data<any>(await request.put(`/api/v1/goals/${goalId}/working-plan`, {
    data: { baseVersionId: workspace.baseVersionId, expectedRevision: workspace.revision, plan },
    headers: { 'If-Match': workspace.etag },
  }))
  const committed = await data<any>(await request.post(`/api/v1/goals/${goalId}/working-plan/commit`, {
    data: { baseVersionId: saved.baseVersionId, expectedRevision: saved.revision, changeReason: '建立 Phase 5 测试计划' },
  }))
  phase.id = committed.workingPlan.plan.phases[0].id
  task.id = committed.workingPlan.plan.tasks[0].id
  task.phaseId = phase.id
  await data(await request.post(`/api/v1/phases/${phase.id}/actions`, { data: { action: 'START' } }))
  return { goalId, phase, task }
}

async function schedule(request: APIRequestContext, taskId: string, date: string, key: string, time = '09:00') {
  return data<any>(await request.put(`/api/v1/tasks/${taskId}/schedule`, {
    data: { plannedDate: date, plannedTime: time, estimatedDuration: 30 },
    headers: { 'Idempotency-Key': key },
  }))
}

test('Records 深链、当前阶段链接与 Goal/Phase 软删除降级', async ({ page, request }, testInfo) => {
  const stamp = Date.now()
  const seed = await seedGoal(request, `Records 深链目标 ${stamp}`)
  const date = today()
  const first = await schedule(request, seed.task.id, date, `phase5-records-a-${stamp}`, '08:00')
  await schedule(request, seed.task.id, date, `phase5-records-b-${stamp}`, '09:00')

  await page.goto(`/records?goalId=${seed.goalId}`)
  await expect(page.locator('#record-goal-filter')).toHaveValue(seed.goalId)
  const cards = page.locator('.record-card')
  await expect(cards).toHaveCount(2)
  await expect(cards.first().getByTestId('record-goal-link')).toHaveAttribute('href', `/goals/${seed.goalId}`)
  await expect(cards.first().getByTestId('record-phase-link')).toHaveAttribute('href', `/goals/${seed.goalId}/phases/${seed.phase.id}`)
  await expect(cards.first()).toContainText('当前阶段')
  await expect(cards.first()).toContainText('实际内容')
  await expect(cards.first()).not.toContainText('反应内容')

  await page.goto(`/records?phaseId=${seed.phase.id}`)
  await expect(page.locator('.notice-bar')).toContainText('任务当前阶段筛选')
  await expect(page.locator('.notice-bar')).toContainText('不是记录创建时的快照阶段')
  await expect(cards).toHaveCount(2)

  await page.goto(`/records?taskId=${seed.task.id}&batch=1&result=100&recordDate=2020-01-01`)
  await expect(page.locator('.notice-bar')).toContainText('同任务跨日期批量确认')
  await expect(cards).toHaveCount(2)
  await expect(cards.first()).toContainText('待确认')
  await page.getByRole('button', { name: '退出批量模式' }).click()
  await expect(page).toHaveURL(/\/records$/)
  await expect(page.locator('.notice-bar')).toHaveCount(0)
  await expect(page.getByLabel('记录状态', { exact: true })).toHaveValue('')

  await data(await request.delete(`/api/v1/goals/${seed.goalId}`))
  await page.goto(`/records?goalId=${seed.goalId}`)
  await expect(cards).toHaveCount(2)
  await expect(cards.first().getByTestId('record-goal-link')).toHaveCount(0)
  await expect(cards.first().getByTestId('record-phase-link')).toHaveCount(0)
  await expect(cards.first().getByTestId('record-goal-unavailable')).toContainText('当前目标不可用')
  await expect(cards.first().getByTestId('record-phase-text')).toContainText('不可访问')
  await expect(cards.first().getByRole('link', { name: seed.task.title, exact: true })).toHaveAttribute('href', `/tasks/${seed.task.id}`)

  await data(await request.post(`/api/v1/goals/${seed.goalId}/restore`, { data: {} }))
  await data(await request.delete(`/api/v1/phases/${seed.phase.id}`))
  await page.goto(`/records?goalId=${seed.goalId}`)
  await expect(cards.first().getByTestId('record-goal-link')).toBeVisible()
  await expect(cards.first().getByTestId('record-phase-link')).toHaveCount(0)
  await expect(cards.first().getByTestId('record-phase-text')).toContainText(seed.phase.name)
  await expect(cards.first().getByTestId('record-phase-text')).toContainText('不可访问')

  const detail = await data<any>(await request.get(`/api/v1/execution-records/${first.id}`))
  expect(detail.goalAvailable).toBe(true)
  expect(detail.phaseAvailable).toBe(false)

  const blocker = `阶段删除后的长 Blocker ${stamp}：${'依赖尚未恢复，需要保留完整换行与记录定位。'.repeat(8)}`
  await data(await request.post(`/api/v1/execution-records/${first.id}/confirm`, {
    data: { result: 0, actualDate: date, blocker },
  }))
  await page.goto(`/records?goalId=${seed.goalId}`)
  await expect(page.locator('.record-card').filter({ hasText: '0%' }).first()).toContainText('阶段删除后的长 Blocker')
  for (const width of [1440, 1280, 1024, 768, 390, 320]) {
    await page.setViewportSize({ width, height: width <= 390 ? 844 : 1000 })
    await expect.poll(async () => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true)
    if (width === 390) await page.screenshot({ path: testInfo.outputPath('records-390.png'), fullPage: true })
  }

  await page.goto(`/records/${first.id}`)
  await expect(page.getByTestId('record-breadcrumb')).toBeVisible()
  await expect(page.getByTestId('record-breadcrumb')).toContainText('阶段已删除')
  await expect(page.getByText(blocker, { exact: true })).toBeVisible()
  for (const width of [1440, 1280, 1024, 768, 390, 320]) {
    await page.setViewportSize({ width, height: width <= 390 ? 844 : 1000 })
    await expect.poll(async () => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true)
    if (width === 390) await page.screenshot({ path: testInfo.outputPath('record-detail-390.png'), fullPage: true })
  }
})

test('GoalDetail 真实 10 条分页、确认与反馈双刷新、全部记录反向定位', async ({ page, request }, testInfo) => {
  const stamp = Date.now()
  const seed = await seedGoal(request, `GoalDetail 分页目标 ${stamp}`)
  const date = today()
  for (let index = 0; index < 12; index += 1) {
    await schedule(request, seed.task.id, date, `phase5-goal-${stamp}-${index}`, `${String(8 + (index % 10)).padStart(2, '0')}:00`)
  }

  await page.goto(`/goals/${seed.goalId}?tab=records&source=phase5`)
  const recordsTab = page.getByRole('tab', { name: /行动与反馈/ })
  await expect(recordsTab).toContainText('12')
  await expect(recordsTab).not.toContainText('最近')
  await expect(page.locator('.goal-records-list .record-card')).toHaveCount(10)
  await expect(page.getByLabel('目标行动记录分页')).toContainText('第 1 / 2 页 · 共 12 条')
  await page.getByLabel('目标行动记录分页').getByRole('button', { name: '下一页' }).click()
  await expect(page.locator('.goal-records-list .record-card')).toHaveCount(2)
  await expect(page.getByLabel('目标行动记录分页')).toContainText('第 2 / 2 页')

  await page.locator('.goal-records-list .record-card').first().getByRole('button', { name: '填写执行结果' }).click()
  const dialog = page.getByRole('dialog', { name: new RegExp(`确认「${seed.task.title}」的执行结果`) })
  await dialog.getByText('60% · 正常执行', { exact: true }).click()
  await dialog.locator('#confirm-actual-date').fill(date)
  await dialog.getByLabel(/实际成果描述/).fill('GoalDetail 确认后的真实成果')
  await dialog.getByLabel(/实际结果 · 事实/).fill('GoalDetail 确认后生成的独立反馈')
  await dialog.getByLabel(/下一步建议/).fill('继续保留真实反馈')
  await page.route('**/api/v1/execution-records/*/confirm', async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 400))
    await route.continue()
  })
  const confirmRequest = page.waitForRequest((request) => request.url().includes('/execution-records/') && request.url().endsWith('/confirm') && request.method() === 'POST')
  await dialog.getByRole('button', { name: '确认执行结果', exact: true }).click()
  await confirmRequest
  // BaseModal allows closing while saving. The late success must still refresh
  // both the record list and the overview instead of leaving a stale PENDING row.
  await page.keyboard.press('Escape')
  await expect(dialog).toBeHidden()
  await expect(page.locator('.goal-records-list .record-card')).toHaveCount(2)
  await expect(page.locator('.goal-records-list')).toContainText('60%')
  await expect(page.locator('.goal-records-list')).toContainText('GoalDetail 确认后的真实成果')
  await expect(page.locator('.feedback-mini').filter({ hasText: 'GoalDetail 确认后生成的独立反馈' })).toBeVisible()
  await expect(recordsTab).toContainText('12')

  for (const width of [1440, 1280, 1024, 768, 390, 320]) {
    await page.setViewportSize({ width, height: width <= 390 ? 844 : 1000 })
    await expect.poll(async () => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true)
    if (width === 1440 || width === 390) {
      await page.screenshot({ path: testInfo.outputPath(`goal-records-${width}.png`), fullPage: true })
    }
  }

  await page.setViewportSize({ width: 1440, height: 1000 })
  await page.getByRole('link', { name: /查看该目标全部行动记录/ }).click()
  await expect(page).toHaveURL(new RegExp(`/records\\?goalId=${seed.goalId}$`))
  await expect(page.locator('#record-goal-filter')).toHaveValue(seed.goalId)
  await expect(page.locator('.record-card')).toHaveCount(12)
})

test('GoalDetail 记录局部失败独立重试，非法 Tab 回退并保留其他 query', async ({ page, request }) => {
  const stamp = Date.now()
  const seed = await seedGoal(request, `GoalDetail 错误隔离目标 ${stamp}`)
  await schedule(request, seed.task.id, today(), `phase5-retry-${stamp}`)
  let intercepted = false
  await page.route('**/api/v1/execution-records?*', async (route) => {
    if (!intercepted && new URL(route.request().url()).searchParams.get('goalId') === seed.goalId) {
      intercepted = true
      await route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ success: false, error: { code: 'TEST_ERROR', message: '局部记录测试失败' } }) })
      return
    }
    await route.continue()
  })

  await page.goto(`/goals/${seed.goalId}?tab=records&keep=yes`)
  await expect(page.getByText('局部记录测试失败', { exact: true })).toBeVisible()
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(`GoalDetail 错误隔离目标 ${stamp}`)
  await page.getByRole('button', { name: '重试' }).click()
  await expect(page.locator('.goal-records-list .record-card')).toHaveCount(1)
  await expect(page.getByRole('tab', { name: /行动与反馈/ })).toContainText('1')

  await page.goto(`/goals/${seed.goalId}?tab=invalid&keep=yes`)
  await expect(page.getByRole('tab', { name: '概览', exact: true })).toHaveAttribute('aria-selected', 'true')
  await expect(page).toHaveURL(new RegExp(`/goals/${seed.goalId}\\?tab=overview&keep=yes$`))
})

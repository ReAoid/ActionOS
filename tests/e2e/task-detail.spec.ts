import { expect, test, type APIRequestContext, type Page } from '@playwright/test'

async function data<T = any>(response: any): Promise<T> {
  const body = await response.json()
  expect(response.ok(), JSON.stringify(body)).toBeTruthy()
  expect(body.success).toBe(true)
  return body.data as T
}

interface SeedTask {
  title: string
  phaseIndex?: number | null
}

interface SeedGoalInput {
  title: string
  phases?: Array<{ name: string }>
  tasks?: SeedTask[]
}

async function seedGoal(request: APIRequestContext, input: SeedGoalInput) {
  const created = await data<any>(
    await request.post('/api/v1/goals', {
      data: {
        title: input.title,
        description: '任务详情端到端验证',
        expectedResult: '验证任务详情真实数据与交互',
        completionCriteria: ['完成任务详情验证'],
        startDate: '2026-12-01',
        dueDate: '2027-12-31',
      },
    }),
  )
  const goalId = created.goal.id as string
  const workspace = await data<any>(await request.get(`/api/v1/goals/${goalId}/working-plan`))
  const plan = workspace.plan
  const phases = (input.phases ?? []).map((phase, index) => ({
    id: crypto.randomUUID(),
    goalId,
    name: phase.name,
    description: `${phase.name}描述`,
    expectedResult: `${phase.name}预期成果`,
    acceptanceCriteria: [`${phase.name}验收标准`],
    requiredEvidence: [],
    sequence: index + 1,
  }))
  const taskDefinitions = (input.tasks ?? []).map((task) => ({
    id: crypto.randomUUID(),
    goalId,
    phaseId:
      task.phaseIndex === null || task.phaseIndex === undefined
        ? null
        : phases[task.phaseIndex]!.id,
    title: task.title,
    description: `${task.title}的执行内容`,
    completionCriteria: [`${task.title}完成标准`],
    execution30: `${task.title}完成最小行动`,
    execution60: `${task.title}达到正常标准`,
    execution100: `${task.title}完成拓展标准`,
  }))
  plan.phases = phases
  plan.tasks = taskDefinitions
  if (phases.length > 0 || taskDefinitions.length > 0) {
    const saved = await data<any>(
      await request.put(`/api/v1/goals/${goalId}/working-plan`, {
        data: {
          baseVersionId: workspace.baseVersionId,
          expectedRevision: workspace.revision,
          plan,
        },
        headers: { 'If-Match': workspace.etag },
      }),
    )
    const committed = await data<any>(
      await request.post(`/api/v1/goals/${goalId}/working-plan/commit`, {
        data: {
          baseVersionId: saved.baseVersionId,
          expectedRevision: saved.revision,
          changeReason: '建立任务详情测试计划',
          reopenPhaseIds: [],
        },
      }),
    )
    const officialPlan = committed.workingPlan.plan
    const officialPhases = officialPlan.phases.map((phase: any) => ({
      id: phase.id as string,
      name: phase.name as string,
      sequence: phase.sequence as number,
    }))
    const tasks = new Map<string, any>()
    for (const definition of taskDefinitions) {
      const official = officialPlan.tasks.find((task: any) => task.title === definition.title)
      tasks.set(definition.title, official)
    }
    return { goalId, phases: officialPhases, tasks }
  }
  return { goalId, phases: [], tasks: new Map<string, any>() }
}

async function startPhase(request: APIRequestContext, phaseId: string) {
  return data(await request.post(`/api/v1/phases/${phaseId}/actions`, { data: { action: 'START' } }))
}

async function startTask(request: APIRequestContext, taskId: string) {
  return data(await request.post(`/api/v1/tasks/${taskId}/actions`, { data: { action: 'START' } }))
}

async function completeTask(request: APIRequestContext, taskId: string) {
  return data(await request.post(`/api/v1/tasks/${taskId}/actions`, { data: { action: 'COMPLETE' } }))
}

async function cancelTask(request: APIRequestContext, taskId: string) {
  return data(await request.post(`/api/v1/tasks/${taskId}/actions`, { data: { action: 'CANCEL' } }))
}

async function softDeleteTask(request: APIRequestContext, taskId: string) {
  return data(await request.delete(`/api/v1/tasks/${taskId}`))
}

async function softDeletePhase(request: APIRequestContext, phaseId: string) {
  return data(await request.delete(`/api/v1/phases/${phaseId}`))
}

async function softDeleteGoal(request: APIRequestContext, goalId: string) {
  return data(await request.delete(`/api/v1/goals/${goalId}`))
}

async function removeTaskFromPlan(request: APIRequestContext, goalId: string, taskId: string) {
  const workspace = await data<any>(await request.get(`/api/v1/goals/${goalId}/working-plan`))
  const plan = workspace.plan
  plan.tasks = plan.tasks.filter((task: any) => task.id !== taskId)
  plan.taskDependencies = (plan.taskDependencies ?? []).filter(
    (dependency: any) =>
      dependency.taskId !== taskId && dependency.dependsOnTaskId !== taskId,
  )
  const saved = await data<any>(
    await request.put(`/api/v1/goals/${goalId}/working-plan`, {
      data: {
        baseVersionId: workspace.baseVersionId,
        expectedRevision: workspace.revision,
        plan,
      },
      headers: { 'If-Match': workspace.etag },
    }),
  )
  return data<any>(
    await request.post(`/api/v1/goals/${goalId}/working-plan/commit`, {
      data: {
        baseVersionId: saved.baseVersionId,
        expectedRevision: saved.revision,
        changeReason: '从当前计划移出任务',
        reopenPhaseIds: [],
      },
    }),
  )
}

async function scheduleRecord(
  request: APIRequestContext,
  taskId: string,
  plannedDate: string,
  plannedTime = '09:00',
) {
  return data<any>(
    await request.put(`/api/v1/tasks/${taskId}/schedule`, {
      data: { plannedDate, plannedTime, estimatedDuration: 30 },
      headers: {
        'Idempotency-Key': `task-detail-e2e-${Date.now()}-${Math.random().toString(36).slice(2)}`,
      },
    }),
  )
}

async function createFeedback(request: APIRequestContext, taskId: string, actualResult: string) {
  return data<any>(
    await request.post('/api/v1/feedback', {
      data: { taskId, actualResult },
    }),
  )
}

function addDays(date: string, days: number): string {
  const value = new Date(`${date}T00:00:00.000Z`)
  value.setUTCDate(value.getUTCDate() + days)
  return value.toISOString().slice(0, 10)
}

async function gotoTaskDetail(page: Page, taskId: string, title: string) {
  await page.goto(`/tasks/${taskId}`)
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(title)
  await expect(page.locator('.loading-block')).toHaveCount(0)
}

test('任务详情场景一：查看基本信息、执行记录分页与反馈分页', async ({ page, request }) => {
  const stamp = Date.now()
  const title = `详情分页任务 ${stamp}`
  const goal = await seedGoal(request, {
    title: `详情分页目标 ${stamp}`,
    phases: [{ name: `详情分页阶段 ${stamp}` }],
    tasks: [{ title, phaseIndex: 0 }],
  })
  const task = goal.tasks.get(title)
  await startPhase(request, goal.phases[0]!.id)
  for (let index = 0; index < 21; index += 1) {
    await scheduleRecord(request, task.id, addDays('2026-11-01', index))
  }
  for (let index = 1; index <= 21; index += 1) {
    await createFeedback(request, task.id, `批量反馈 ${index}`)
  }

  const apiRequests: string[] = []
  page.on('request', (req) => {
    const url = new URL(req.url())
    if (
      url.pathname === `/api/v1/tasks/${task.id}` ||
      url.pathname === `/api/v1/tasks/${task.id}/execution-records` ||
      url.pathname === '/api/v1/feedback'
    ) {
      apiRequests.push(req.url())
    }
  })

  await gotoTaskDetail(page, task.id, title)

  expect(
    apiRequests.some((url) => url.includes(`/api/v1/tasks/${task.id}?includeHistory=false`)),
  ).toBe(true)
  expect(
    apiRequests.some(
      (url) =>
        url.includes(`/api/v1/tasks/${task.id}/execution-records?`) &&
        url.includes('pageSize=20') &&
        url.includes('sortBy=recordDate') &&
        url.includes('sortOrder=desc'),
    ),
  ).toBe(true)
  expect(
    apiRequests.some(
      (url) =>
        url.includes(`/api/v1/tasks/${task.id}/execution-records?`) &&
        url.includes('status=PENDING') &&
        url.includes('pageSize=1'),
    ),
  ).toBe(true)
  expect(
    apiRequests.some(
      (url) =>
        url.includes('/api/v1/feedback?') &&
        url.includes(`taskId=${task.id}`) &&
        url.includes('pageSize=20'),
    ),
  ).toBe(true)

  const execNav = page.getByRole('navigation', { name: '执行记录分页' })
  await expect(execNav).toContainText('第 1 / 2 页 · 共 21 项')
  await expect(page.locator('.execution-row')).toHaveCount(20)
  await expect(page.locator('.execution-row').first()).toContainText('2026年11月21日')

  await execNav.getByRole('button', { name: '下一页' }).click()
  await expect(execNav).toContainText('第 2 / 2 页 · 共 21 项')
  await expect(page.locator('.execution-row')).toHaveCount(1)
  await expect(page.locator('.execution-row').first()).toContainText('2026年11月1日')

  const feedbackNav = page.getByRole('navigation', { name: '反馈分页' })
  await expect(feedbackNav).toContainText('第 1 / 2 页 · 共 21 项')
  await expect(page.locator('.feedback-card')).toHaveCount(20)

  await feedbackNav.getByRole('button', { name: '下一页' }).click()
  await expect(feedbackNav).toContainText('第 2 / 2 页 · 共 21 项')
  await expect(page.locator('.feedback-card')).toHaveCount(1)
})

test('任务详情场景二：确认执行记录后刷新列表与待确认数量', async ({ page, request }) => {
  const stamp = Date.now()
  const title = `确认记录任务 ${stamp}`
  const goal = await seedGoal(request, {
    title: `确认记录目标 ${stamp}`,
    phases: [{ name: `确认记录阶段 ${stamp}` }],
    tasks: [{ title, phaseIndex: 0 }],
  })
  const task = goal.tasks.get(title)
  await startPhase(request, goal.phases[0]!.id)
  await scheduleRecord(request, task.id, '2026-12-18')
  await scheduleRecord(request, task.id, '2026-12-19')
  await scheduleRecord(request, task.id, '2026-12-20')

  await gotoTaskDetail(page, task.id, title)
  await expect(page.getByTestId('pending-notice')).toContainText('有 3 条 PENDING 记录尚未确认')
  await expect(page.locator('.execution-row')).toHaveCount(3)

  await page.locator('.execution-row').first().getByRole('button', { name: '填写结果' }).click()
  const dialog = page.getByRole('dialog')
  await expect(dialog).toBeVisible()
  await dialog.locator('label').filter({ hasText: '30% · 最小有效执行' }).click()
  await dialog.getByRole('button', { name: '确认执行结果' }).click()
  await expect(dialog).toHaveCount(0)

  await expect(page.getByTestId('pending-notice')).toContainText('有 2 条 PENDING 记录尚未确认')
  await expect(page.locator('.execution-row')).toHaveCount(3)
  await expect(page.locator('.execution-row').filter({ hasText: '已确认' })).toHaveCount(1)
  await expect(page.locator('.execution-row').filter({ hasText: '30%' })).toHaveCount(1)
})

test('任务详情场景三：编辑反馈只刷新反馈区域', async ({ page, request }) => {
  const stamp = Date.now()
  const title = `反馈编辑任务 ${stamp}`
  const goal = await seedGoal(request, {
    title: `反馈编辑目标 ${stamp}`,
    phases: [{ name: `反馈编辑阶段 ${stamp}` }],
    tasks: [{ title, phaseIndex: 0 }],
  })
  const task = goal.tasks.get(title)
  await startPhase(request, goal.phases[0]!.id)
  await scheduleRecord(request, task.id, '2026-12-20')
  await createFeedback(request, task.id, '原始反馈内容')

  const execRequests: string[] = []
  const detailRequests: string[] = []
  page.on('request', (req) => {
    const url = new URL(req.url())
    if (url.pathname === `/api/v1/tasks/${task.id}/execution-records`) execRequests.push(req.url())
    if (url.pathname === `/api/v1/tasks/${task.id}`) detailRequests.push(req.url())
  })

  await gotoTaskDetail(page, task.id, title)
  await expect(page.locator('.feedback-card')).toContainText('原始反馈内容')
  const execCountBefore = execRequests.length
  const detailCountBefore = detailRequests.length

  await page.getByRole('button', { name: '编辑反馈' }).click()
  const dialog = page.getByRole('dialog')
  await expect(dialog).toBeVisible()
  await dialog.locator('#feedback-actual').fill('更新后的反馈内容')
  await dialog.getByRole('button', { name: '保存反馈修改' }).click()
  await expect(dialog).toHaveCount(0)

  await expect(page.locator('.feedback-card')).toContainText('更新后的反馈内容')
  await page.waitForTimeout(300)
  expect(execRequests.length).toBe(execCountBefore)
  expect(detailRequests.length).toBe(detailCountBefore)
})

test('任务详情场景四：快速切换任务时旧请求延迟返回不覆盖新任务', async ({ page, request }) => {
  const stamp = Date.now()
  const titleA = `切换任务A ${stamp}`
  const titleB = `切换任务B ${stamp}`
  const goal = await seedGoal(request, {
    title: `切换任务目标 ${stamp}`,
    phases: [{ name: `切换任务阶段 ${stamp}` }],
    tasks: [
      { title: titleA, phaseIndex: 0 },
      { title: titleB, phaseIndex: 0 },
    ],
  })
  const taskA = goal.tasks.get(titleA)
  const taskB = goal.tasks.get(titleB)
  await startPhase(request, goal.phases[0]!.id)

  // 延迟任务 A 的详情请求，模拟旧请求晚于任务 B 返回。
  await page.route(`**/api/v1/tasks/${taskA.id}?includeHistory=false`, async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 1500))
    await route.continue().catch(() => {})
  })

  await page.goto(`/tasks?keyword=${encodeURIComponent(stamp)}`)
  await expect(page.locator('[data-testid="task-row"]')).toHaveCount(2)

  await page
    .locator('[data-testid="task-row"]')
    .filter({ hasText: titleA })
    .getByRole('link', { name: titleA })
    .click()
  await expect(page).toHaveURL(new RegExp(`/tasks/${taskA.id}$`))
  await expect(page.locator('.loading-block')).toHaveCount(1)

  // 在任务 A 请求尚未返回时切回任务列表并打开任务 B。
  await page.getByRole('link', { name: '返回任务列表' }).click()
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('任务中心')
  await page.fill('#task-keyword', String(stamp))
  await expect(page.locator('[data-testid="task-row"]')).toHaveCount(2)

  await page
    .locator('[data-testid="task-row"]')
    .filter({ hasText: titleB })
    .getByRole('link', { name: titleB })
    .click()
  await expect(page).toHaveURL(new RegExp(`/tasks/${taskB.id}$`))
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(titleB)

  // 等待任务 A 的延迟请求返回后，页面仍然展示任务 B，且没有错误覆盖。
  await page.waitForTimeout(2000)
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(titleB)
  await expect(page.getByText(titleA)).toHaveCount(0)
  await expect(page.locator('.error-block')).toHaveCount(0)
})

test('任务详情场景五：目标或阶段软删除后关联导航降级', async ({ page, request }) => {
  const stamp = Date.now()
  const goalDeletedTitle = `目标删除任务 ${stamp}`
  const goalDeleted = await seedGoal(request, {
    title: `已删除目标 ${stamp}`,
    phases: [{ name: `已删除目标阶段 ${stamp}` }],
    tasks: [{ title: goalDeletedTitle, phaseIndex: 0 }],
  })
  const taskWithDeletedGoal = goalDeleted.tasks.get(goalDeletedTitle)
  await softDeleteGoal(request, goalDeleted.goalId)

  await gotoTaskDetail(page, taskWithDeletedGoal.id, goalDeletedTitle)
  await expect(page.locator(`a[href="/goals/${goalDeleted.goalId}"]`)).toHaveCount(0)
  await expect(page.locator(`a[href="/goals/${goalDeleted.goalId}/plan"]`)).toHaveCount(0)
  await expect(page.getByText('目标已删除', { exact: true }).first()).toBeVisible()
  await expect(page.getByText('所属目标已软删除，无法进入 Working Plan 修改定义。')).toBeVisible()
  await expect(page.getByText(`已删除目标 ${stamp}`).first()).toBeVisible()

  const phaseDeletedTitle = `阶段删除任务 ${stamp}`
  const goalWithDeletedPhase = await seedGoal(request, {
    title: `阶段删除目标 ${stamp}`,
    phases: [{ name: `已删除阶段 ${stamp}` }],
    tasks: [{ title: phaseDeletedTitle, phaseIndex: 0 }],
  })
  const phaseId = goalWithDeletedPhase.phases[0]!.id
  const taskWithDeletedPhase = goalWithDeletedPhase.tasks.get(phaseDeletedTitle)
  await softDeletePhase(request, phaseId)

  await gotoTaskDetail(page, taskWithDeletedPhase.id, phaseDeletedTitle)
  await expect(
    page.locator(`a[href="/goals/${goalWithDeletedPhase.goalId}/phases/${phaseId}"]`),
  ).toHaveCount(0)
  await expect(page.getByText('阶段已删除', { exact: true }).first()).toBeVisible()
  await expect(page.locator(`a[href="/goals/${goalWithDeletedPhase.goalId}"]`).first()).toBeVisible()
  await expect(page.getByText(`已删除阶段 ${stamp}`).first()).toBeVisible()
})

test('任务详情场景六：已完成、已取消、已移出、已软删除任务不能创建新日常安排', async ({ page, request }) => {
  const stamp = Date.now()
  const titles = {
    completed: `已完成安排任务 ${stamp}`,
    cancelled: `已取消安排任务 ${stamp}`,
    removed: `已移出安排任务 ${stamp}`,
    deleted: `已删除安排任务 ${stamp}`,
  }
  const goal = await seedGoal(request, {
    title: `安排限制目标 ${stamp}`,
    phases: [{ name: `安排限制阶段 ${stamp}` }],
    tasks: [
      { title: titles.completed, phaseIndex: 0 },
      { title: titles.cancelled, phaseIndex: 0 },
      { title: titles.removed, phaseIndex: 0 },
      { title: titles.deleted, phaseIndex: 0 },
    ],
  })
  await startPhase(request, goal.phases[0]!.id)
  await startTask(request, goal.tasks.get(titles.completed).id)
  await completeTask(request, goal.tasks.get(titles.completed).id)
  await cancelTask(request, goal.tasks.get(titles.cancelled).id)
  await removeTaskFromPlan(request, goal.goalId, goal.tasks.get(titles.removed).id)
  await softDeleteTask(request, goal.tasks.get(titles.deleted).id)

  const cases: Array<{ title: string; reason: string }> = [
    { title: titles.completed, reason: '已完成的任务不能创建新的日常安排。' },
    { title: titles.cancelled, reason: '已取消的任务不能创建新的日常安排。' },
    {
      title: titles.removed,
      reason: '已移出当前计划的任务不能创建新的日常安排；请先通过 Working Plan 重新加入。',
    },
    {
      title: titles.deleted,
      reason: '已软删除的任务不能创建新的日常安排；恢复后可继续。',
    },
  ]

  for (const item of cases) {
    const task = goal.tasks.get(item.title)
    await gotoTaskDetail(page, task.id, item.title)
    await expect(page.getByRole('button', { name: '创建新的日常安排' })).toBeDisabled()
    await expect(page.getByText(item.reason)).toBeVisible()
  }
})

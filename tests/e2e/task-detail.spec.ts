import fs from 'node:fs'
import path from 'node:path'
import { expect, test, type APIRequestContext, type Locator, type Page } from '@playwright/test'

async function data<T = any>(response: any): Promise<T> {
  const body = await response.json()
  expect(response.ok(), JSON.stringify(body)).toBeTruthy()
  expect(body.success).toBe(true)
  return body.data as T
}

interface SeedTask {
  title: string
  phaseIndex?: number | null
  description?: string
  completionCriteria?: string[]
  execution30?: string
  execution60?: string
  execution100?: string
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
    description: task.description ?? `${task.title}的执行内容`,
    completionCriteria: task.completionCriteria ?? [`${task.title}完成标准`],
    execution30: task.execution30 ?? `${task.title}完成最小行动`,
    execution60: task.execution60 ?? `${task.title}达到正常标准`,
    execution100: task.execution100 ?? `${task.title}完成拓展标准`,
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

async function scheduleAndConfirm(
  request: APIRequestContext,
  taskId: string,
  date: string,
  result: 0 | 30 | 60 | 100 | 'NOT_EXECUTED',
  options: { actualContent?: string; blocker?: string } = {},
) {
  const record = await scheduleRecord(request, taskId, date)
  const body =
    result === 'NOT_EXECUTED'
      ? {
          result,
          actualDate: null,
          actualContent: null,
          blocker: options.blocker ?? null,
          note: null,
        }
      : {
          result,
          actualDate: date,
          actualContent: options.actualContent ?? null,
          blocker: options.blocker ?? null,
          note: null,
        }
  return data<any>(
    await request.post(`/api/v1/execution-records/${record.id}/confirm`, { data: body }),
  )
}

async function createFeedback(
  request: APIRequestContext,
  taskId: string,
  actualResult: string,
  extra: Record<string, unknown> = {},
) {
  return data<any>(
    await request.post('/api/v1/feedback', {
      data: { taskId, actualResult, ...extra },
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

  const breadcrumb = page.getByRole('navigation', { name: '面包屑导航' })
  await expect(breadcrumb.getByRole('link', { name: '任务中心', exact: true })).toHaveAttribute('href', '/tasks')
  await expect(breadcrumb.getByRole('link', { name: `详情分页目标 ${stamp}`, exact: true })).toHaveAttribute(
    'href',
    `/goals/${goal.goalId}`,
  )
  await expect(breadcrumb.getByRole('link', { name: `详情分页阶段 ${stamp}`, exact: true })).toHaveAttribute(
    'href',
    `/goals/${goal.goalId}/phases/${goal.phases[0]!.id}`,
  )
  await expect(breadcrumb.locator('[aria-current="page"]')).toHaveText(title)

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
  const deletedGoalBreadcrumb = page.getByRole('navigation', { name: '面包屑导航' })
  await expect(deletedGoalBreadcrumb.locator('.breadcrumb-unavailable').filter({ hasText: `已删除目标 ${stamp}` })).toHaveCount(1)
  await expect(deletedGoalBreadcrumb.locator('.breadcrumb-unavailable').filter({ hasText: `已删除目标阶段 ${stamp}` })).toHaveCount(1)
  await expect(deletedGoalBreadcrumb.locator('[aria-current="page"]')).toHaveText(goalDeletedTitle)
  await expect(page.locator(`a[href="/goals/${goalDeleted.goalId}"]`)).toHaveCount(0)
  await expect(page.locator(`a[href="/goals/${goalDeleted.goalId}/plan"]`)).toHaveCount(0)
  await expect(
    page.locator(`a[href="/goals/${goalDeleted.goalId}/phases/${goalDeleted.phases[0]!.id}"]`),
  ).toHaveCount(0)
  await expect(page.getByText('目标已删除', { exact: true }).first()).toBeVisible()
  await expect(page.getByText('所属目标已软删除，无法进入 Working Plan 修改定义。')).toBeVisible()
  await expect(page.getByText(`已删除目标 ${stamp}`).first()).toBeVisible()
  await expect(page.getByText(`已删除目标阶段 ${stamp}`).first()).toBeVisible()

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
  const deletedPhaseBreadcrumb = page.getByRole('navigation', { name: '面包屑导航' })
  await expect(deletedPhaseBreadcrumb.getByRole('link', { name: `阶段删除目标 ${stamp}`, exact: true })).toHaveAttribute(
    'href',
    `/goals/${goalWithDeletedPhase.goalId}`,
  )
  await expect(deletedPhaseBreadcrumb.locator('.breadcrumb-unavailable').filter({ hasText: `已删除阶段 ${stamp}` })).toHaveCount(1)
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

function boxesOverlap(
  a: { x: number; y: number; width: number; height: number },
  b: { x: number; y: number; width: number; height: number },
) {
  return (
    a.x < b.x + b.width - 0.5 &&
    a.x + a.width - 0.5 > b.x &&
    a.y < b.y + b.height - 0.5 &&
    a.y + a.height - 0.5 > b.y
  )
}

async function expectNoInnerOverflow(locator: Locator, label: string) {
  const count = await locator.count()
  expect(count, `${label} 应存在可检查元素`).toBeGreaterThan(0)
  for (let index = 0; index < count; index += 1) {
    const metrics = await locator.nth(index).evaluate((el) => {
      const rect = el.getBoundingClientRect()
      return {
        scrollWidth: el.scrollWidth,
        clientWidth: el.clientWidth,
        left: rect.left,
        right: rect.right,
        viewportWidth: window.innerWidth,
      }
    })
    expect(metrics.scrollWidth, `${label}[${index}] 内容不应横向溢出`).toBeLessThanOrEqual(
      metrics.clientWidth + 1,
    )
    expect(metrics.left, `${label}[${index}] 不应超出左边界`).toBeGreaterThanOrEqual(-1)
    expect(metrics.right, `${label}[${index}] 不应超出右边界`).toBeLessThanOrEqual(
      metrics.viewportWidth + 1,
    )
  }
}

async function expectActionableButtons(
  locator: Locator,
  label: string,
  viewportWidth: number,
  minHeight = 44,
) {
  const count = await locator.count()
  expect(count, `${label} 应存在可操作按钮`).toBeGreaterThan(0)
  for (let index = 0; index < count; index += 1) {
    const item = locator.nth(index)
    await item.scrollIntoViewIfNeeded()
    await expect(item, `${label}[${index}] 应可见`).toBeVisible()
    await expect(item, `${label}[${index}] 应可点击`).toBeEnabled()
    await item.click({ trial: true })
    const box = await item.boundingBox()
    expect(box, `${label}[${index}] 应有布局尺寸`).not.toBeNull()
    expect(box!.height, `${label}[${index}] 触控高度应约 44px`).toBeGreaterThanOrEqual(minHeight)
    expect(box!.width, `${label}[${index}] 触控宽度应不小于 44px`).toBeGreaterThanOrEqual(44)
    expect(box!.x, `${label}[${index}] 不应超出左边界`).toBeGreaterThanOrEqual(-1)
    expect(box!.x + box!.width, `${label}[${index}] 不应超出右边界`).toBeLessThanOrEqual(
      viewportWidth + 1,
    )
  }
}

test('任务详情响应式回归：五视口布局、长文本、分页与手机弹窗', async ({ page, request }) => {
  test.setTimeout(240_000)
  const stamp = Date.now()
  const longTitle = `响应式任务${'标'.repeat(150)} ${stamp}`
  const longDescription = `任务描述 ${stamp} ${'述'.repeat(500)}`
  const longCriteria = Array.from({ length: 6 }, (_, index) => `完成标准 ${index + 1} ${'准'.repeat(90)}`)
  const longBlocker = `阻塞原因 ${stamp} ${'堵'.repeat(400)}`
  const longActual = `执行成果 ${stamp} ${'果'.repeat(400)}`
  const longFeedback = `反馈正文 ${stamp} ${'馈'.repeat(300)}`

  const goal = await seedGoal(request, {
    title: `响应式目标 ${stamp}`,
    phases: [{ name: `响应式阶段 ${'阶'.repeat(80)} ${stamp}` }],
    tasks: [
      {
        title: longTitle,
        phaseIndex: 0,
        description: longDescription,
        completionCriteria: longCriteria,
        execution30: `最小执行 ${'最'.repeat(120)}`,
        execution60: `正常执行 ${'正'.repeat(120)}`,
        execution100: `超额执行 ${'超'.repeat(120)}`,
      },
    ],
  })
  const task = goal.tasks.get(longTitle)
  const phaseId = goal.phases[0]!.id
  await startPhase(request, phaseId)

  let linkedRecordId = ''
  for (let index = 0; index < 21; index += 1) {
    const date = addDays('2026-11-01', index)
    if (index === 2) {
      const confirmed = await scheduleAndConfirm(request, task.id, date, 60, {
        actualContent: longActual,
      })
      linkedRecordId = confirmed.id
    } else if (index === 1) {
      await scheduleAndConfirm(request, task.id, date, 0, {
        actualContent: `尝试记录 ${stamp}`,
        blocker: longBlocker,
      })
    } else if (index === 3 || index === 4) {
      // 保留两条 PENDING 记录，用于手机视口弹窗交互验证。
      await scheduleRecord(request, task.id, date)
    } else {
      await scheduleAndConfirm(request, task.id, date, 60, {
        actualContent: `常规执行 ${index} ${stamp}`,
      })
    }
  }
  for (let index = 0; index < 21; index += 1) {
    await createFeedback(request, task.id, `${longFeedback} ${index}`, {
      problem: `问题 ${index} ${'题'.repeat(160)}`,
      nextAction: `下一步 ${index} ${'步'.repeat(160)}`,
      executionRecordId: linkedRecordId,
    })
  }
  await startTask(request, task.id)

  await gotoTaskDetail(page, task.id, longTitle)
  await expect(page.locator('.execution-row')).toHaveCount(20)
  await expect(page.locator('.feedback-card')).toHaveCount(20)
  await expect(page.getByTestId('pending-notice')).toContainText('有 2 条 PENDING 记录尚未确认')

  const outputDir = path.resolve(process.cwd(), 'test-results-task-detail-responsive')
  fs.mkdirSync(outputDir, { recursive: true })

  const viewports = [
    { name: 'desktop-1440', width: 1440, height: 1000 },
    { name: 'desktop-1024', width: 1024, height: 900 },
    { name: 'tablet-768', width: 768, height: 900 },
    { name: 'mobile-390', width: 390, height: 844 },
    { name: 'mobile-375', width: 375, height: 812 },
  ]

  for (const viewport of viewports) {
    await page.setViewportSize({ width: viewport.width, height: viewport.height })
    await page.evaluate(() => window.scrollTo(0, 0))
    await page.waitForTimeout(150)

    // 1. 页面整体无横向溢出。
    await expect
      .poll(
        () => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1),
        { message: `${viewport.name} 页面出现横向溢出` },
      )
      .toBe(true)

    // 2. 标题正常换行，不挤压状态徽标与头部操作区。
    const heading = page.locator('h1.page-title')
    await expect(heading).toBeVisible()
    await expect(heading).toContainText(`响应式任务`)
    const headingMetrics = await heading.evaluate((el) => {
      const style = window.getComputedStyle(el)
      const lineHeight = Number.parseFloat(style.lineHeight) || Number.parseFloat(style.fontSize) * 1.2
      return {
        scrollWidth: el.scrollWidth,
        clientWidth: el.clientWidth,
        lineCount: Math.round(el.getBoundingClientRect().height / lineHeight),
      }
    })
    expect(headingMetrics.scrollWidth, `${viewport.name} 标题横向溢出`).toBeLessThanOrEqual(
      headingMetrics.clientWidth + 1,
    )
    expect(headingMetrics.lineCount, `${viewport.name} 超长标题应换行`).toBeGreaterThan(1)

    const headerGeometry = await page.evaluate(() => {
      const toRect = (el: Element) => {
        const r = el.getBoundingClientRect()
        return { x: r.x, y: r.y, width: r.width, height: r.height }
      }
      const h1 = document.querySelector('h1.page-title')!
      const badgeRow = document.querySelector('.task-header .badge-row')!
      const actions = Array.from(document.querySelectorAll('.task-header-actions .btn'))
      const main = document.querySelector('.task-header-main')!
      const actionArea = document.querySelector('.task-header-actions')!
      return {
        heading: toRect(h1),
        badgeRow: toRect(badgeRow),
        actions: actions.map((el) => toRect(el)),
        main: toRect(main),
        actionArea: toRect(actionArea),
        viewportWidth: window.innerWidth,
      }
    })
    expect(boxesOverlap(headerGeometry.heading, headerGeometry.badgeRow), `${viewport.name} 徽标遮挡标题`).toBe(false)
    for (const action of headerGeometry.actions) {
      expect(boxesOverlap(headerGeometry.heading, action), `${viewport.name} 头部操作遮挡标题`).toBe(false)
      expect(action.x, `${viewport.name} 头部操作超出左边界`).toBeGreaterThanOrEqual(-1)
      expect(action.x + action.width, `${viewport.name} 头部操作超出右边界`).toBeLessThanOrEqual(
        viewport.width + 1,
      )
    }
    expect(headerGeometry.main.x, `${viewport.name} 标题区域超出左边界`).toBeGreaterThanOrEqual(-1)
    expect(
      headerGeometry.main.x + headerGeometry.main.width,
      `${viewport.name} 标题区域超出右边界`,
    ).toBeLessThanOrEqual(viewport.width + 1)
    expect(
      headerGeometry.actionArea.x + headerGeometry.actionArea.width,
      `${viewport.name} 操作区域超出右边界`,
    ).toBeLessThanOrEqual(viewport.width + 1)

    // 3. 长描述、完成标准、执行标准正常换行。
    await expectNoInnerOverflow(page.locator('.task-description'), `${viewport.name} 任务描述`)
    await expectNoInnerOverflow(page.locator('.criteria-list li'), `${viewport.name} 完成标准`)
    await expectNoInnerOverflow(page.locator('.standard-card p'), `${viewport.name} 执行标准`)
    await expectNoInnerOverflow(page.locator('.relationship-list dd'), `${viewport.name} 所属关系`)
    await expectNoInnerOverflow(page.locator('.task-header-links'), `${viewport.name} 关联导航`)

    // 4. 执行记录、待确认提示与分页。
    await expectNoInnerOverflow(page.locator('.notice-bar'), `${viewport.name} 待确认提示`)
    await expectNoInnerOverflow(page.locator('.execution-row'), `${viewport.name} 执行记录`)
    const blockerText = page.locator('.execution-row p').filter({ hasText: `阻塞原因 ${stamp}` })
    await expect(blockerText).toHaveCount(1)
    await expect(blockerText).toContainText('堵'.repeat(50))
    await expectNoInnerOverflow(blockerText, `${viewport.name} Blocker 正文`)
    const actualText = page.locator('.execution-row p').filter({ hasText: `执行成果 ${stamp}` })
    await expect(actualText).toHaveCount(1)
    await expectNoInnerOverflow(actualText, `${viewport.name} 执行正文`)

    const recordOverlap = await page.evaluate(() => {
      const intersect = (a: DOMRect, b: DOMRect) =>
        a.left < b.right - 1 && a.right > b.left + 1 && a.top < b.bottom - 1 && a.bottom > b.top + 1
      return Array.from(document.querySelectorAll('.execution-row')).filter((row) => {
        const title = row.querySelector('.execution-title')?.getBoundingClientRect()
        if (!title) return true
        return Array.from(row.querySelectorAll('.badge')).some((badge) =>
          intersect(title, badge.getBoundingClientRect()),
        )
      }).length
    })
    expect(recordOverlap, `${viewport.name} 状态徽标遮挡执行记录标题`).toBe(0)

    // 5. 反馈列表与关联执行记录链接。
    await expectNoInnerOverflow(page.locator('.feedback-card'), `${viewport.name} 反馈卡片`)
    await expectNoInnerOverflow(page.locator('.feedback-record-link'), `${viewport.name} 反馈关联记录`)
    await expect(page.locator('.feedback-card').first()).toContainText(`反馈正文 ${stamp}`)

    const execNav = page.getByRole('navigation', { name: '执行记录分页' })
    const feedbackNav = page.getByRole('navigation', { name: '反馈分页' })
    await expectNoInnerOverflow(execNav, `${viewport.name} 执行记录分页`)
    await expectNoInnerOverflow(feedbackNav, `${viewport.name} 反馈分页`)
    await expect(execNav).toContainText('第 1 / 2 页 · 共 21 项')
    await expect(feedbackNav).toContainText('第 1 / 2 页 · 共 21 项')

    // 6. 手机视口检查关键操作按钮的可见性、触控高度与间距。
    if (viewport.width <= 390) {
      await expectActionableButtons(
        page.locator('.back-link'),
        `${viewport.name} 返回任务列表`,
        viewport.width,
      )
      await expectActionableButtons(
        page.locator('.task-header-links a'),
        `${viewport.name} 关联导航链接`,
        viewport.width,
      )
      await expectActionableButtons(
        page.locator('.task-header-actions .btn'),
        `${viewport.name} 头部操作`,
        viewport.width,
      )
      await expectActionableButtons(
        page.locator('.lifecycle-actions .btn'),
        `${viewport.name} 生命周期操作`,
        viewport.width,
      )
      await expectActionableButtons(
        page.locator('.section-heading .btn'),
        `${viewport.name} 区域操作`,
        viewport.width,
      )
      const pendingRow = page
        .locator('.execution-row')
        .filter({ has: page.getByRole('button', { name: '填写结果' }) })
        .first()
      await expectActionableButtons(
        pendingRow.locator('.cluster .btn, .cluster a.btn'),
        `${viewport.name} 执行记录操作`,
        viewport.width,
      )
      await expectActionableButtons(
        page.locator('.pagination .btn:not(:disabled)'),
        `${viewport.name} 分页按钮`,
        viewport.width,
      )
      await expectActionableButtons(
        page.locator('.feedback-card .text-link').first(),
        `${viewport.name} 编辑反馈`,
        viewport.width,
      )

      for (const [label, selector] of [
        ['头部操作', '.task-header-actions .btn'],
        ['生命周期操作', '.lifecycle-actions .btn'],
        ['执行记录操作', '.execution-row .cluster .btn, .execution-row .cluster a.btn'],
      ] as const) {
        const boxes = await page.locator(selector).evaluateAll(
          (els, labelName) =>
            els.map((el, index) => {
              const rect = el.getBoundingClientRect()
              return {
                name: `${labelName}[${index}]`,
                x: rect.x,
                y: rect.y,
                width: rect.width,
                height: rect.height,
              }
            }),
          label,
        )
        for (let i = 0; i < boxes.length; i += 1) {
          for (let j = i + 1; j < boxes.length; j += 1) {
            expect(boxesOverlap(boxes[i]!, boxes[j]!), `${viewport.name} ${boxes[i]!.name} 与 ${boxes[j]!.name} 重叠`).toBe(false)
          }
        }
      }
    }

    // 7. 分页真实翻页并检查第二页不溢出，再翻回第一页。
    await execNav.getByRole('button', { name: '下一页' }).click()
    await expect(execNav).toContainText('第 2 / 2 页 · 共 21 项')
    await expect(page.locator('.execution-row')).toHaveCount(1)
    await expect
      .poll(() => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1))
      .toBe(true)
    await execNav.getByRole('button', { name: '上一页' }).click()
    await expect(execNav).toContainText('第 1 / 2 页 · 共 21 项')
    await expect(page.locator('.execution-row')).toHaveCount(20)

    await feedbackNav.getByRole('button', { name: '下一页' }).click()
    await expect(feedbackNav).toContainText('第 2 / 2 页 · 共 21 项')
    await expect(page.locator('.feedback-card')).toHaveCount(1)
    await expect
      .poll(() => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1))
      .toBe(true)
    await feedbackNav.getByRole('button', { name: '上一页' }).click()
    await expect(feedbackNav).toContainText('第 1 / 2 页 · 共 21 项')
    await expect(page.locator('.feedback-card')).toHaveCount(20)

    await page.evaluate(() => window.scrollTo(0, 0))
    await page.waitForTimeout(150)

    const screenshot = async (suffix: string) => {
      await page.waitForTimeout(120)
      await page.screenshot({ path: path.join(outputDir, `${viewport.name}${suffix}.png`) })
    }
    const scrollToCard = async (title: string) => {
      await page
        .getByRole('heading', { name: title, exact: true })
        .first()
        .evaluate((el) => {
          const card = el.closest('.card') ?? el
          const top = card.getBoundingClientRect().top + window.scrollY - 80
          window.scrollTo(0, Math.max(0, top))
        })
    }

    await screenshot('')
    await scrollToCard('执行历史')
    await screenshot('-execution')
    await blockerText.evaluate((el) => el.scrollIntoView({ block: 'center' }))
    await screenshot('-execution-blocker')
    await execNav.evaluate((el) => el.scrollIntoView({ block: 'center' }))
    await screenshot('-pagination')
    await scrollToCard('相关反馈')
    await screenshot('-feedback')
    await scrollToCard('生命周期状态')
    await screenshot('-aside')
    if (viewport.width <= 390) {
      await page
        .locator('.task-header-actions')
        .evaluate((el) => el.scrollIntoView({ block: 'center' }))
      await screenshot('-header-actions')
    }
    await page.evaluate(() => window.scrollTo(0, 0))

    // 8. 手机视口真实验证执行确认弹窗的打开、滚动、操作与关闭。
    if (viewport.width <= 390) {
      const pendingRow = page
        .locator('.execution-row')
        .filter({ has: page.getByRole('button', { name: '填写结果' }) })
        .first()
      await pendingRow.scrollIntoViewIfNeeded()
      await pendingRow.getByRole('button', { name: '填写结果' }).click()

      const dialog = page.getByRole('dialog')
      await expect(dialog).toBeVisible()
      const panel = page.locator('.modal-panel')
      await expect(panel).toBeVisible()
      const panelBox = await panel.boundingBox()
      expect(panelBox, `${viewport.name} 弹窗应有布局尺寸`).not.toBeNull()
      expect(panelBox!.x, `${viewport.name} 弹窗超出左边界`).toBeGreaterThanOrEqual(-1)
      expect(panelBox!.y, `${viewport.name} 弹窗超出上边界`).toBeGreaterThanOrEqual(-1)
      expect(panelBox!.width, `${viewport.name} 弹窗宽度超过视口`).toBeLessThanOrEqual(viewport.width + 1)
      expect(panelBox!.x + panelBox!.width, `${viewport.name} 弹窗超出右边界`).toBeLessThanOrEqual(
        viewport.width + 1,
      )
      expect(panelBox!.y + panelBox!.height, `${viewport.name} 弹窗超出下边界`).toBeLessThanOrEqual(
        viewport.height + 1,
      )
      const panelMetrics = await panel.evaluate((el) => ({
        scrollWidth: el.scrollWidth,
        clientWidth: el.clientWidth,
        overflow: getComputedStyle(el).overflow,
      }))
      expect(panelMetrics.scrollWidth, `${viewport.name} 弹窗内容横向溢出`).toBeLessThanOrEqual(
        panelMetrics.clientWidth + 1,
      )
      await expectNoInnerOverflow(page.locator('.modal-title'), `${viewport.name} 弹窗标题`)
      await expectNoInnerOverflow(page.locator('.modal-subtitle'), `${viewport.name} 弹窗副标题`)

      const body = page.locator('.modal-body')
      const bodyMetrics = await body.evaluate((el) => {
        const style = window.getComputedStyle(el)
        const rect = el.getBoundingClientRect()
        return {
          overflowY: style.overflowY,
          scrollHeight: el.scrollHeight,
          clientHeight: el.clientHeight,
          scrollWidth: el.scrollWidth,
          clientWidth: el.clientWidth,
          top: rect.top,
          bottom: rect.bottom,
        }
      })
      expect(['auto', 'scroll'], `${viewport.name} 弹窗内容区应纵向滚动`).toContain(bodyMetrics.overflowY)
      expect(bodyMetrics.scrollWidth, `${viewport.name} 弹窗内容区横向溢出`).toBeLessThanOrEqual(
        bodyMetrics.clientWidth + 1,
      )
      expect(bodyMetrics.scrollHeight, `${viewport.name} 弹窗长内容应超出可视高度`).toBeGreaterThan(
        bodyMetrics.clientHeight,
      )

      const footer = page.locator('.modal-footer')
      await expect(footer).toBeVisible()
      const footerBox = await footer.boundingBox()
      expect(footerBox, `${viewport.name} 弹窗底部操作区应有布局尺寸`).not.toBeNull()
      expect(bodyMetrics.bottom, `${viewport.name} 弹窗内容区不应被底部按钮遮挡`).toBeLessThanOrEqual(
        footerBox!.y + 1,
      )
      expect(footerBox!.y + footerBox!.height, `${viewport.name} 弹窗底部操作区超出视口`).toBeLessThanOrEqual(
        viewport.height + 1,
      )
      await expectActionableButtons(
        footer.locator('.btn'),
        `${viewport.name} 弹窗底部按钮`,
        viewport.width,
      )
      const footerButtons = await footer.locator('.btn').evaluateAll((els) =>
        els.map((el, index) => {
          const rect = el.getBoundingClientRect()
          return { name: `弹窗按钮[${index}]`, x: rect.x, y: rect.y, width: rect.width, height: rect.height }
        }),
      )
      for (let i = 0; i < footerButtons.length; i += 1) {
        for (let j = i + 1; j < footerButtons.length; j += 1) {
          expect(
            boxesOverlap(footerButtons[i]!, footerButtons[j]!),
            `${viewport.name} 弹窗按钮重叠`,
          ).toBe(false)
        }
      }

      await page.screenshot({ path: path.join(outputDir, `modal-${viewport.name}.png`) })

      const scrolled = await body.evaluate((el) => {
        el.scrollTop = el.scrollHeight
        return el.scrollTop
      })
      expect(scrolled, `${viewport.name} 弹窗内容区应可实际滚动`).toBeGreaterThan(0)
      await expect(page.locator('#confirm-note')).toBeVisible()
      await expect(footer).toBeVisible()

      if (viewport.width === 390) {
        await dialog.locator('label').filter({ hasText: '30% · 最小有效执行' }).click()
        await expect(dialog.locator('label').filter({ hasText: '30% · 最小有效执行' })).toHaveClass(
          /selected/,
        )
        await dialog.getByRole('button', { name: '确认执行结果' }).click()
        await expect(dialog).toHaveCount(0)
        await expect(page.getByTestId('pending-notice')).toContainText('有 1 条 PENDING 记录尚未确认')
        await expect(page.locator('.loading-block')).toHaveCount(0)
        // 等待成功提示自动消失，避免影响下一个视口的截图证据。
        await expect(page.locator('.toast')).toHaveCount(0, { timeout: 8_000 })
      } else {
        await dialog.getByRole('button', { name: '关闭对话框' }).click()
        await expect(dialog).toHaveCount(0)
        await expect(page.getByTestId('pending-notice')).toContainText('有 1 条 PENDING 记录尚未确认')
      }

      await expect.poll(() => page.evaluate(() => document.body.style.overflow)).toBe('')
      await expect
        .poll(() => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1))
        .toBe(true)
    }
  }
})

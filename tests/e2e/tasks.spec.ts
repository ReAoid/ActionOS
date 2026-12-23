import { expect, test, type APIRequestContext, type Page } from '@playwright/test'

async function data<T = any>(response: any): Promise<T> {
  const body = await response.json()
  expect(response.ok(), JSON.stringify(body)).toBeTruthy()
  expect(body.success).toBe(true)
  return body.data as T
}

function todayInHongKong(): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Hong_Kong' }).format(new Date())
}

interface SeedTask {
  title: string
  phaseIndex?: number | null
  description?: string
  completionCriteria?: string[]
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
        description: '任务中心端到端验证',
        expectedResult: '验证任务中心真实数据与交互',
        completionCriteria: ['完成任务中心验证'],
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
    execution30: '完成最小行动',
    execution60: '达到正常标准',
    execution100: '完成拓展标准',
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
          changeReason: '建立任务中心测试计划',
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

async function scheduleAndConfirm(
  request: APIRequestContext,
  taskId: string,
  result: number,
  date = todayInHongKong(),
) {
  const record = await data<any>(
    await request.put(`/api/v1/tasks/${taskId}/schedule`, {
      data: { plannedDate: date, plannedTime: '09:00', estimatedDuration: 30 },
      headers: {
        'Idempotency-Key': `tasks-e2e-${Date.now()}-${Math.random().toString(36).slice(2)}`,
      },
    }),
  )
  return data<any>(
    await request.post(`/api/v1/execution-records/${record.id}/confirm`, {
      data: { result, actualDate: date, actualContent: '任务中心端到端执行事实' },
    }),
  )
}

function taskRow(page: Page, title: string) {
  return page.locator('[data-testid="task-row"]').filter({ hasText: title })
}

async function gotoFilteredTasks(page: Page, query: string) {
  await page.goto(`/tasks?${query}`)
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('任务中心')
  await expect(page.locator('.loading-block')).toHaveCount(0)
}

test('任务中心默认范围、三视图分组与当前页计数', async ({ page, request }) => {
  const stamp = Date.now()
  const phaseName = `同名阶段 ${stamp}`
  const goalATitle = `任务中心目标A ${stamp}`
  const goalBTitle = `任务中心目标B ${stamp}`
  const titles = {
    aPhase: `A阶段任务 ${stamp}`,
    aUnphased: `A无阶段任务 ${stamp}`,
    aCompleted: `A已完成任务 ${stamp}`,
    aCancelled: `A已取消任务 ${stamp}`,
    aRemoved: `A已移出任务 ${stamp}`,
    aDeleted: `A已删除任务 ${stamp}`,
    bPhase: `B阶段任务 ${stamp}`,
  }
  const goalA = await seedGoal(request, {
    title: goalATitle,
    phases: [{ name: phaseName }],
    tasks: [
      { title: titles.aPhase, phaseIndex: 0 },
      { title: titles.aUnphased, phaseIndex: null },
      { title: titles.aCompleted, phaseIndex: 0 },
      { title: titles.aCancelled, phaseIndex: 0 },
      { title: titles.aRemoved, phaseIndex: 0 },
      { title: titles.aDeleted, phaseIndex: 0 },
    ],
  })
  const goalB = await seedGoal(request, {
    title: goalBTitle,
    phases: [{ name: phaseName }],
    tasks: [{ title: titles.bPhase, phaseIndex: 0 }],
  })

  await startPhase(request, goalA.phases[0]!.id)
  await startTask(request, goalA.tasks.get(titles.aCompleted).id)
  await completeTask(request, goalA.tasks.get(titles.aCompleted).id)
  await cancelTask(request, goalA.tasks.get(titles.aCancelled).id)
  await removeTaskFromPlan(request, goalA.goalId, goalA.tasks.get(titles.aRemoved).id)
  await softDeleteTask(request, goalA.tasks.get(titles.aDeleted).id)

  const taskRequests: string[] = []
  page.on('request', (req) => {
    if (new URL(req.url()).pathname === '/api/v1/tasks') taskRequests.push(req.url())
  })

  await gotoFilteredTasks(page, `keyword=${encodeURIComponent(stamp)}`)
  await expect(page.locator('[data-testid="task-row"]')).toHaveCount(5)
  for (const visibleTitle of [
    titles.aPhase,
    titles.aUnphased,
    titles.aCompleted,
    titles.aCancelled,
    titles.bPhase,
  ]) {
    await expect(taskRow(page, visibleTitle)).toBeVisible()
  }
  await expect(taskRow(page, titles.aRemoved)).toHaveCount(0)
  await expect(taskRow(page, titles.aDeleted)).toHaveCount(0)
  await expect(taskRow(page, titles.aCompleted)).toContainText('已完成')
  await expect(taskRow(page, titles.aCancelled)).toContainText('已取消')
  await expect(
    page.getByText(
      '默认显示当前计划内的全部任务，包括已完成和已取消任务。已移出计划或已软删除任务可通过筛选纳入。',
    ),
  ).toBeVisible()

  const baselineRequests = taskRequests.length
  await page.getByRole('button', { name: '按目标' }).click()
  await expect(page).toHaveURL(/view=goal/)
  await expect(page.getByTestId('page-scope-notice')).toHaveText(
    '当前页按目标分组 · 第 1 / 1 页 · 共 5 项',
  )
  const goalGroups = page.locator('.task-group')
  await expect(goalGroups).toHaveCount(2)
  await expect(goalGroups.filter({ hasText: goalATitle })).toContainText('本页 4 项')
  await expect(goalGroups.filter({ hasText: goalBTitle })).toContainText('本页 1 项')
  expect(taskRequests.length).toBe(baselineRequests)

  await page.getByRole('button', { name: '按阶段' }).click()
  await expect(page).toHaveURL(/view=phase/)
  await expect(page.getByTestId('page-scope-notice')).toHaveText(
    '当前页按阶段分组 · 第 1 / 1 页 · 共 5 项',
  )
  await expect(page.locator('.task-group')).toHaveCount(3)
  await expect(page.locator('.task-group-head h2').filter({ hasText: phaseName })).toHaveCount(2)
  await expect(page.locator('.task-group-head h2').filter({ hasText: '无阶段' })).toHaveCount(1)
  await expect(
    page.locator('.task-group').filter({ hasText: titles.aUnphased }),
  ).toContainText('本页 1 项')
  await expect(
    page.locator('.task-group').filter({ hasText: titles.bPhase }),
  ).toContainText('本页 1 项')
  expect(taskRequests.length).toBe(baselineRequests)

  const phaseGroupB = page.locator('.task-group').filter({ hasText: titles.bPhase })
  await phaseGroupB.getByTestId('group-phase-link').click()
  await expect(page).toHaveURL(new RegExp(`/goals/${goalB.goalId}/phases/${goalB.phases[0]!.id}$`))
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(phaseName)
  await page.goBack()
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('任务中心')
  await expect(page.locator('.loading-block')).toHaveCount(0)

  await page.getByRole('button', { name: '按目标' }).click()
  const goalGroupA = page.locator('.task-group').filter({ hasText: goalATitle })
  await goalGroupA.getByTestId('group-goal-link').click()
  await expect(page).toHaveURL(new RegExp(`/goals/${goalA.goalId}$`))
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(goalATitle)
  await page.goBack()
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('任务中心')
  await expect(page.locator('.loading-block')).toHaveCount(0)
})

test('任务中心筛选即时生效、关键词防抖、清除与 URL 恢复', async ({ page, request }) => {
  const stamp = Date.now()
  const today = todayInHongKong()
  const goalATitle = `筛选目标A ${stamp}`
  const goalBTitle = `筛选目标B ${stamp}`
  const titles = {
    a1: `筛选任务A1 ${stamp}`,
    a2: `筛选任务A2 ${stamp}`,
    a3: `筛选任务A3 ${stamp}`,
    a4: `筛选任务A4 ${stamp}`,
    a5: `筛选任务A5 ${stamp}`,
    b1: `筛选任务B1 ${stamp}`,
  }
  const goalA = await seedGoal(request, {
    title: goalATitle,
    phases: [{ name: `筛选阶段A ${stamp}` }],
    tasks: [
      { title: titles.a1, phaseIndex: 0 },
      { title: titles.a2, phaseIndex: 0 },
      { title: titles.a3, phaseIndex: 0 },
      { title: titles.a4, phaseIndex: 0 },
      { title: titles.a5, phaseIndex: 0 },
    ],
  })
  const goalB = await seedGoal(request, {
    title: goalBTitle,
    phases: [{ name: `筛选阶段B ${stamp}` }],
    tasks: [{ title: titles.b1, phaseIndex: 0 }],
  })
  await startPhase(request, goalA.phases[0]!.id)
  await data(
    await request.patch(`/api/v1/tasks/${goalA.tasks.get(titles.a1).id}/runtime`, {
      data: { priority: 'HIGH' },
    }),
  )
  await data(
    await request.put(`/api/v1/tasks/${goalA.tasks.get(titles.a1).id}/schedule`, {
      data: { plannedDate: today, plannedTime: '09:00', estimatedDuration: 30 },
      headers: {
        'Idempotency-Key': `tasks-filter-${Date.now()}-${Math.random().toString(36).slice(2)}`,
      },
    }),
  )
  await data(
    await request.patch(`/api/v1/tasks/${goalB.tasks.get(titles.b1).id}/runtime`, {
      data: { priority: 'HIGH' },
    }),
  )
  await startTask(request, goalA.tasks.get(titles.a2).id)
  await cancelTask(request, goalA.tasks.get(titles.a3).id)
  await removeTaskFromPlan(request, goalA.goalId, goalA.tasks.get(titles.a4).id)
  await softDeleteTask(request, goalA.tasks.get(titles.a5).id)

  const taskRequests: string[] = []
  page.on('request', (req) => {
    if (new URL(req.url()).pathname === '/api/v1/tasks') taskRequests.push(req.url())
  })

  await gotoFilteredTasks(page, `keyword=${encodeURIComponent(stamp)}`)
  await expect(page.locator('[data-testid="task-row"]')).toHaveCount(4)
  await expect(page.locator('#task-goal-filter')).toContainText(goalATitle)
  await expect(page.locator('#task-goal-filter')).toContainText(goalBTitle)

  // 所属目标即时生效
  await page.selectOption('#task-goal-filter', goalA.goalId)
  await expect(page.locator('[data-testid="task-row"]')).toHaveCount(3)
  await expect(taskRow(page, titles.b1)).toHaveCount(0)
  await expect.poll(() => new URL(page.url()).searchParams.get('goalId')).toBe(goalA.goalId)
  const afterGoalFilter = new URL(taskRequests[taskRequests.length - 1]!).searchParams
  expect(afterGoalFilter.get('goalId')).toBe(goalA.goalId)
  expect(afterGoalFilter.has('status')).toBe(false)
  expect(afterGoalFilter.has('priority')).toBe(false)
  expect(afterGoalFilter.has('plannedDate')).toBe(false)

  // 生命周期即时生效，多条件组合只发送对应参数
  await page.selectOption('#task-status-filter', 'IN_PROGRESS')
  await expect(page.locator('[data-testid="task-row"]')).toHaveCount(1)
  await expect(taskRow(page, titles.a2)).toBeVisible()
  await expect.poll(() => new URL(page.url()).searchParams.get('status')).toBe('IN_PROGRESS')
  const afterStatusFilter = new URL(taskRequests[taskRequests.length - 1]!).searchParams
  expect(afterStatusFilter.get('goalId')).toBe(goalA.goalId)
  expect(afterStatusFilter.get('status')).toBe('IN_PROGRESS')

  // 清除筛选只触发一次请求
  const beforeClear = taskRequests.length
  await page.locator('.clear-button').click()
  await expect.poll(() => taskRequests.length).toBe(beforeClear + 1)
  await page.waitForTimeout(120)
  expect(taskRequests.length).toBe(beforeClear + 1)
  await expect(page).toHaveURL(/\/tasks$/)
  await expect(page.locator('#task-keyword')).toHaveValue('')
  await expect(page.locator('#task-status-filter')).toHaveValue('')
  await expect(page.locator('#task-goal-filter')).toHaveValue('')

  // 优先级筛选
  await page.selectOption('#task-goal-filter', goalA.goalId)
  await page.selectOption('#task-priority-filter', 'HIGH')
  await expect(page.locator('[data-testid="task-row"]')).toHaveCount(1)
  await expect(taskRow(page, titles.a1)).toBeVisible()
  await expect.poll(() => new URL(page.url()).searchParams.get('priority')).toBe('HIGH')

  // 安排日期筛选
  await page.locator('.clear-button').click()
  await expect(page).toHaveURL(/\/tasks$/)
  await page.selectOption('#task-goal-filter', goalA.goalId)
  await page.fill('#task-date-filter', today)
  await expect(page.locator('[data-testid="task-row"]')).toHaveCount(1)
  await expect(taskRow(page, titles.a1)).toBeVisible()
  await expect.poll(() => new URL(page.url()).searchParams.get('plannedDate')).toBe(today)

  // 已移出与已软删除独立语义
  await page.locator('.clear-button').click()
  await page.fill('#task-keyword', String(stamp))
  await expect.poll(() => new URL(page.url()).searchParams.get('keyword')).toBe(String(stamp))
  await expect(page.locator('[data-testid="task-row"]')).toHaveCount(4)
  await page.getByLabel('包含已移出计划').check()
  await expect(page.locator('[data-testid="task-row"]')).toHaveCount(5)
  await expect(taskRow(page, titles.a4)).toBeVisible()
  await page.getByLabel('包含已软删除').check()
  await expect(page.locator('[data-testid="task-row"]')).toHaveCount(6)
  await expect(taskRow(page, titles.a5)).toBeVisible()
  await expect.poll(() => new URL(page.url()).searchParams.get('includeRemoved')).toBe('1')
  await expect.poll(() => new URL(page.url()).searchParams.get('includeDeleted')).toBe('1')
  await page.getByLabel('包含已移出计划').uncheck()
  await expect(page.locator('[data-testid="task-row"]')).toHaveCount(5)
  await expect(taskRow(page, titles.a4)).toHaveCount(0)
  await expect(taskRow(page, titles.a5)).toBeVisible()
  await page.getByLabel('包含已软删除').uncheck()
  await expect(page.locator('[data-testid="task-row"]')).toHaveCount(4)

  // 关键词 300ms 防抖与 trim
  await page.locator('.clear-button').click()
  await expect(page).toHaveURL(/\/tasks$/)
  const beforeKeyword = taskRequests.length
  await page.fill('#task-keyword', `  ${stamp}  `)
  await page.waitForTimeout(150)
  expect(taskRequests.length).toBe(beforeKeyword)
  await expect.poll(() => taskRequests.length).toBe(beforeKeyword + 1)
  const keywordRequest = new URL(taskRequests[taskRequests.length - 1]!)
  expect(keywordRequest.searchParams.get('keyword')).toBe(String(stamp))
  await expect.poll(() => new URL(page.url()).searchParams.get('keyword')).toBe(String(stamp))
  await expect(page.locator('[data-testid="task-row"]')).toHaveCount(4)

  // 空白关键词不发送 keyword 参数
  await page.goto(`/tasks?goalId=${encodeURIComponent(goalA.goalId)}`)
  await expect(page.locator('[data-testid="task-row"]')).toHaveCount(3)
  const beforeBlank = taskRequests.length
  await page.fill('#task-keyword', '   ')
  await expect.poll(() => taskRequests.length).toBe(beforeBlank + 1)
  const blankRequest = new URL(taskRequests[taskRequests.length - 1]!)
  expect(blankRequest.searchParams.has('keyword')).toBe(false)
  await expect.poll(() => new URL(page.url()).searchParams.has('keyword')).toBe(false)
  await expect(page.locator('[data-testid="task-row"]')).toHaveCount(3)

  // URL 状态完整恢复、刷新与复制链接
  const combo = `/tasks?view=goal&keyword=${encodeURIComponent(stamp)}&goalId=${encodeURIComponent(
    goalA.goalId,
  )}&status=TODO&priority=HIGH&plannedDate=${today}&includeRemoved=1&includeDeleted=1`
  await page.goto(combo)
  await expect(page.locator('[data-testid="task-row"]')).toHaveCount(1)
  await expect(taskRow(page, titles.a1)).toBeVisible()
  await expect(page.getByRole('button', { name: '按目标' })).toHaveAttribute('aria-pressed', 'true')
  await expect(page.locator('#task-keyword')).toHaveValue(String(stamp))
  await expect(page.locator('#task-goal-filter')).toHaveValue(goalA.goalId)
  await expect(page.locator('#task-status-filter')).toHaveValue('TODO')
  await expect(page.locator('#task-priority-filter')).toHaveValue('HIGH')
  await expect(page.locator('#task-date-filter')).toHaveValue(today)
  await expect(page.getByLabel('包含已移出计划')).toBeChecked()
  await expect(page.getByLabel('包含已软删除')).toBeChecked()
  await expect(page.getByTestId('page-scope-notice')).toHaveText(
    '当前页按目标分组 · 第 1 / 1 页 · 共 1 项',
  )

  await page.reload()
  await expect(page.locator('[data-testid="task-row"]')).toHaveCount(1)
  await expect(page.locator('#task-keyword')).toHaveValue(String(stamp))
  await expect(page.locator('#task-status-filter')).toHaveValue('TODO')
  await expect(page.getByRole('button', { name: '按目标' })).toHaveAttribute('aria-pressed', 'true')

  const copiedUrl = page.url()
  await page.goto(copiedUrl)
  await expect(page.locator('[data-testid="task-row"]')).toHaveCount(1)
  await expect(taskRow(page, titles.a1)).toBeVisible()
  await expect(page.getByLabel('包含已软删除')).toBeChecked()

  // 非法 query 回退默认并清理 URL
  await page.goto(
    '/tasks?view=bad&status=BAD&priority=BAD&plannedDate=2026-02-30&page=abc&includeRemoved=maybe',
  )
  await expect(page).toHaveURL(/\/tasks$/)
  await expect(page.getByRole('button', { name: '全部任务' })).toHaveAttribute('aria-pressed', 'true')
  await expect(page.locator('#task-status-filter')).toHaveValue('')
  await expect(page.locator('#task-priority-filter')).toHaveValue('')
  await expect(page.locator('#task-date-filter')).toHaveValue('')
  await expect(page.getByLabel('包含已移出计划')).not.toBeChecked()
})

test('任务中心父级降级、恢复操作与导航边界', async ({ page, request }) => {
  const stamp = Date.now()
  const today = todayInHongKong()
  const availableGoalTitle = `可用目标 ${stamp}`
  const availablePhaseName = `可用阶段 ${stamp}`
  const degradedPhaseGoalTitle = `阶段降级目标 ${stamp}`
  const degradedPhaseName = `待删除阶段 ${stamp}`
  const degradedGoalTitle = `目标降级目标 ${stamp}`
  const degradedGoalPhaseName = `目标降级阶段 ${stamp}`
  const restoreGoalTitle = `恢复目标 ${stamp}`
  const titles = {
    available: `可用链接任务 ${stamp}`,
    unphased: `无阶段任务 ${stamp}`,
    phaseDegraded: `阶段降级任务 ${stamp}`,
    goalDegraded: `目标降级任务 ${stamp}`,
    restore: `恢复测试任务 ${stamp}`,
  }

  const available = await seedGoal(request, {
    title: availableGoalTitle,
    phases: [{ name: availablePhaseName }],
    tasks: [
      { title: titles.available, phaseIndex: 0 },
      { title: titles.unphased, phaseIndex: null },
    ],
  })
  const degradedPhaseGoal = await seedGoal(request, {
    title: degradedPhaseGoalTitle,
    phases: [{ name: degradedPhaseName }],
    tasks: [{ title: titles.phaseDegraded, phaseIndex: 0 }],
  })
  const degradedGoal = await seedGoal(request, {
    title: degradedGoalTitle,
    phases: [{ name: degradedGoalPhaseName }],
    tasks: [{ title: titles.goalDegraded, phaseIndex: 0 }],
  })
  const restoreGoal = await seedGoal(request, {
    title: restoreGoalTitle,
    phases: [{ name: `恢复阶段 ${stamp}` }],
    tasks: [{ title: titles.restore, phaseIndex: 0 }],
  })

  await softDeletePhase(request, degradedPhaseGoal.phases[0]!.id)
  await softDeleteGoal(request, degradedGoal.goalId)

  const restoreTaskId = restoreGoal.tasks.get(titles.restore).id as string
  await startPhase(request, restoreGoal.phases[0]!.id)
  await scheduleAndConfirm(request, restoreTaskId, 100, today)
  await removeTaskFromPlan(request, restoreGoal.goalId, restoreTaskId)
  await softDeleteTask(request, restoreTaskId)

  const listUrl = `/tasks?keyword=${encodeURIComponent(stamp)}&view=goal&includeRemoved=1&includeDeleted=1`
  await gotoFilteredTasks(page, listUrl.replace('/tasks?', ''))
  await expect(page.locator('[data-testid="task-row"]')).toHaveCount(5)

  const availableRow = taskRow(page, titles.available)
  const availableTaskId = available.tasks.get(titles.available).id as string
  await expect(availableRow.locator('h3 a')).toHaveAttribute('href', `/tasks/${availableTaskId}`)
  await expect(availableRow.getByRole('link', { name: '查看任务' })).toHaveAttribute(
    'href',
    `/tasks/${availableTaskId}`,
  )
  await expect(availableRow.getByTestId('task-goal-link')).toHaveAttribute(
    'href',
    `/goals/${available.goalId}`,
  )
  await expect(availableRow.getByTestId('task-phase-link')).toHaveAttribute(
    'href',
    `/goals/${available.goalId}/phases/${available.phases[0]!.id}`,
  )

  // 标题、查看任务、目标、阶段链接均可进入对应页面
  await availableRow.locator('h3 a').click()
  await expect(page).toHaveURL(new RegExp(`/tasks/${availableTaskId}$`))
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(titles.available)
  await page.goBack()
  await expect(page.locator('[data-testid="task-row"]')).toHaveCount(5)

  await taskRow(page, titles.available).getByRole('link', { name: '查看任务' }).click()
  await expect(page).toHaveURL(new RegExp(`/tasks/${availableTaskId}$`))
  await page.goBack()
  await expect(page.locator('[data-testid="task-row"]')).toHaveCount(5)

  await taskRow(page, titles.available).getByTestId('task-goal-link').click()
  await expect(page).toHaveURL(new RegExp(`/goals/${available.goalId}$`))
  await page.goBack()
  await expect(page.locator('[data-testid="task-row"]')).toHaveCount(5)

  await taskRow(page, titles.available).getByTestId('task-phase-link').click()
  await expect(page).toHaveURL(
    new RegExp(`/goals/${available.goalId}/phases/${available.phases[0]!.id}$`),
  )
  await page.goBack()
  await expect(page.locator('[data-testid="task-row"]')).toHaveCount(5)

  // 无阶段任务
  const unphasedRow = taskRow(page, titles.unphased)
  await expect(unphasedRow.getByTestId('task-phase-link')).toHaveCount(0)
  await expect(unphasedRow.getByTestId('task-phase-text')).toContainText('无阶段')
  await expect(unphasedRow.getByTestId('task-goal-link')).toBeVisible()

  // 已删除阶段：目标链接仍可用，阶段降级为文本
  const phaseDegradedRow = taskRow(page, titles.phaseDegraded)
  await expect(phaseDegradedRow.getByTestId('task-goal-link')).toBeVisible()
  await expect(phaseDegradedRow.getByTestId('task-phase-link')).toHaveCount(0)
  const phaseDegradedText = phaseDegradedRow.getByTestId('task-phase-text')
  await expect(phaseDegradedText).toContainText(degradedPhaseName)
  await expect(phaseDegradedText).toContainText('所属阶段不可访问')

  // 已删除目标：目标与阶段均不生成坏链，任务自身仍可进入详情
  const goalDegradedRow = taskRow(page, titles.goalDegraded)
  await expect(goalDegradedRow.getByTestId('task-goal-link')).toHaveCount(0)
  const goalDegradedText = goalDegradedRow.getByTestId('task-goal-unavailable')
  await expect(goalDegradedText).toContainText(degradedGoalTitle)
  await expect(goalDegradedText).toContainText('目标不可用')
  await expect(goalDegradedRow.getByTestId('task-phase-link')).toHaveCount(0)
  await expect(goalDegradedRow.getByTestId('task-phase-text')).toContainText('所属阶段不可访问')
  await expect(goalDegradedRow.locator('h3 a')).toHaveAttribute(
    'href',
    `/tasks/${degradedGoal.tasks.get(titles.goalDegraded).id}`,
  )

  // 恢复行：同时保留移出与软删除标记，最近执行 100% 不显示为任务完成
  const restoreRow = taskRow(page, titles.restore)
  await expect(restoreRow).toContainText('已移出当前计划')
  await expect(restoreRow).toContainText('已软删除 · 可恢复')
  await expect(restoreRow).toContainText('待执行')
  await expect(restoreRow.getByTestId('task-latest-execution')).toContainText('100%')
  await expect(restoreRow.getByTestId('task-latest-execution')).toContainText('已确认')
  await expect(restoreRow.getByRole('button', { name: '恢复任务' })).toBeVisible()

  // 不出现任务生命周期快捷操作或批量操作
  await expect(page.locator('[data-testid="task-row"] input[type="checkbox"]')).toHaveCount(0)
  await expect(
    page.locator('[data-testid="task-row"]').getByRole('button', { name: /开始|暂停|完成|取消/ }),
  ).toHaveCount(0)
  await expect(page.locator('.task-row button')).toHaveCount(1)
  await expect(page.getByRole('button', { name: /批量/ })).toHaveCount(0)

  // 恢复失败：保留当前列表与状态并显示错误通知
  await page.route('**/api/v1/tasks/*/restore', async (route) => {
    await route.fulfill({
      status: 500,
      contentType: 'application/json',
      body: JSON.stringify({
        success: false,
        error: { code: 'INTERNAL_ERROR', message: '模拟恢复失败' },
      }),
    })
  })
  await restoreRow.getByRole('button', { name: '恢复任务' }).click()
  await expect(page.locator('.toast-error')).toContainText('模拟恢复失败')
  await expect(taskRow(page, titles.restore)).toContainText('已软删除 · 可恢复')
  await expect(taskRow(page, titles.restore)).toContainText('已移出当前计划')
  await page.unroute('**/api/v1/tasks/*/restore')

  // 恢复成功：提示准确，计划归属与生命周期保持不变，历史执行事实保留
  await taskRow(page, titles.restore).getByRole('button', { name: '恢复任务' }).click()
  await expect(
    page
      .locator('.toast-success')
      .filter({ hasText: `已恢复任务「${titles.restore}」。` }),
  ).toContainText('任务的计划归属和生命周期状态保持不变，历史执行记录与快照保持不变。')
  await expect(taskRow(page, titles.restore)).toContainText('已移出当前计划')
  await expect(taskRow(page, titles.restore)).not.toContainText('已软删除 · 可恢复')
  await expect(taskRow(page, titles.restore)).toContainText('待执行')
  await expect(taskRow(page, titles.restore).getByTestId('task-latest-execution')).toContainText(
    '100%',
  )

  await taskRow(page, titles.restore).locator('h3 a').click()
  await expect(page).toHaveURL(new RegExp(`/tasks/${restoreTaskId}$`))
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(titles.restore)
  await expect(page.locator('.lifecycle-current')).toContainText('待执行')
  await expect(page.locator('.execution-row')).toHaveCount(1)
  await expect(page.locator('.execution-row').first()).toContainText('100%')
})

test('任务中心请求竞态：延迟筛选 A 后快速筛选 B，最终只显示 B', async ({ page, request }) => {
  const stamp = Date.now()
  const goalATitle = `竞态目标A ${stamp}`
  const goalBTitle = `竞态目标B ${stamp}`
  const taskATitle = `竞态任务A ${stamp}`
  const taskBTitle = `竞态任务B ${stamp}`
  const goalA = await seedGoal(request, {
    title: goalATitle,
    phases: [{ name: `竞态阶段A ${stamp}` }],
    tasks: [{ title: taskATitle, phaseIndex: 0 }],
  })
  const goalB = await seedGoal(request, {
    title: goalBTitle,
    phases: [{ name: `竞态阶段B ${stamp}` }],
    tasks: [{ title: taskBTitle, phaseIndex: 0 }],
  })

  await gotoFilteredTasks(page, `keyword=${encodeURIComponent(stamp)}`)
  await expect(page.locator('[data-testid="task-row"]')).toHaveCount(2)
  await expect(page.locator('#task-goal-filter')).toContainText(goalATitle)
  await expect(page.locator('#task-goal-filter')).toContainText(goalBTitle)

  let delayedStartedResolve!: () => void
  const delayedStarted = new Promise<void>((resolve) => {
    delayedStartedResolve = resolve
  })
  await page.route(/\/api\/v1\/tasks\?/, async (route) => {
    const url = new URL(route.request().url())
    if (url.searchParams.get('goalId') === goalA.goalId) {
      delayedStartedResolve()
      await new Promise((resolve) => setTimeout(resolve, 1000))
    }
    try {
      await route.continue()
    } catch {
      // 旧请求可能已被页面取消。
    }
  })

  await page.selectOption('#task-goal-filter', goalA.goalId)
  await delayedStarted
  await page.selectOption('#task-goal-filter', goalB.goalId)

  await expect.poll(() => new URL(page.url()).searchParams.get('goalId')).toBe(goalB.goalId)
  await expect(taskRow(page, taskBTitle)).toBeVisible()
  await expect(taskRow(page, taskATitle)).toHaveCount(0)

  await page.waitForTimeout(1200)
  await expect(taskRow(page, taskBTitle)).toBeVisible()
  await expect(taskRow(page, taskATitle)).toHaveCount(0)
  await expect.poll(() => new URL(page.url()).searchParams.get('goalId')).toBe(goalB.goalId)
  await page.unroute(/\/api\/v1\/tasks\?/)
})

test('任务中心分页：保留筛选条件并处理页码越界', async ({ page, request }) => {
  const stamp = Date.now()
  const prefix = `分页任务 ${stamp}`
  const tasks = Array.from({ length: 21 }, (_, index) => ({
    title: `${prefix} ${String(index + 1).padStart(2, '0')}`,
    phaseIndex: null,
  }))
  await seedGoal(request, { title: `分页目标 ${stamp}`, tasks })

  await gotoFilteredTasks(page, `keyword=${encodeURIComponent(prefix)}`)
  await expect(page.locator('[data-testid="task-row"]')).toHaveCount(20)
  await expect(page.locator('.pagination')).toContainText('第 1 / 2 页 · 共 21 项')

  await page.getByRole('button', { name: '下一页' }).click()
  await expect.poll(() => new URL(page.url()).searchParams.get('page')).toBe('2')
  expect(new URL(page.url()).searchParams.get('keyword')).toBe(prefix)
  await expect(page.locator('[data-testid="task-row"]')).toHaveCount(1)
  await expect(page.locator('.pagination')).toContainText('第 2 / 2 页 · 共 21 项')

  await page.goto(`/tasks?keyword=${encodeURIComponent(prefix)}&page=99`)
  await expect.poll(() => new URL(page.url()).searchParams.get('page')).toBe('2')
  await expect(page.locator('[data-testid="task-row"]')).toHaveCount(1)
  await expect(page.locator('.pagination')).toContainText('第 2 / 2 页 · 共 21 项')
})

test('任务中心响应式五视口与长文本不溢出', async ({ page, request }) => {
  const stamp = Date.now()
  const longGoalTitle = `长目标${'目'.repeat(180)}${stamp}`
  const longPhaseName = `长阶段${'段'.repeat(180)}${stamp}`
  const longTaskTitle = 'L'.repeat(200)
  const longDescription = `长描述${stamp}${'x'.repeat(400)}`
  const deletedTitle = `可恢复任务 ${stamp}`
  const goal = await seedGoal(request, {
    title: longGoalTitle,
    phases: [{ name: longPhaseName }],
    tasks: [
      { title: longTaskTitle, phaseIndex: 0, description: longDescription },
      { title: deletedTitle, phaseIndex: 0 },
    ],
  })
  await softDeleteTask(request, goal.tasks.get(deletedTitle).id)

  await gotoFilteredTasks(
    page,
    `view=goal&includeDeleted=1&keyword=${encodeURIComponent(stamp)}`,
  )
  await expect(page.locator('[data-testid="task-row"]')).toHaveCount(2)

  const viewports = [
    { width: 1440, height: 1000 },
    { width: 1024, height: 900 },
    { width: 768, height: 900 },
    { width: 390, height: 844 },
    { width: 375, height: 812 },
  ]

  for (const viewport of viewports) {
    await page.setViewportSize(viewport)
    await page.waitForTimeout(80)

    await expect
      .poll(async () =>
        page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1),
      )
      .toBe(true)
    await expect(page.getByRole('button', { name: '按目标' })).toBeVisible()
    await expect(page.getByRole('button', { name: '按阶段' })).toBeVisible()
    await expect(page.getByRole('navigation', { name: '任务分页' })).toBeVisible()

    const toggle = page.locator('.filter-toggle')
    if (viewport.width <= 760) {
      await expect(toggle).toBeVisible()
      if ((await toggle.getAttribute('aria-expanded')) === 'true') await toggle.click()
      await expect(toggle).toHaveAttribute('aria-expanded', 'false')
      await expect(toggle).toHaveAttribute('aria-controls', 'task-filter-details')
      await toggle.click()
      await expect(toggle).toHaveAttribute('aria-expanded', 'true')
      await expect(page.locator('#task-filter-details')).toBeVisible()
      await toggle.click()
      await expect(page.locator('#task-filter-details')).toBeHidden()
    } else {
      await expect(toggle).toBeHidden()
      await expect(page.locator('#task-filter-details')).toBeVisible()
    }

    const firstRow = page.locator('[data-testid="task-row"]').first()
    const mainBox = await firstRow.locator('.task-main').boundingBox()
    const sideBox = await firstRow.locator('.task-side').boundingBox()
    expect(mainBox).not.toBeNull()
    expect(sideBox).not.toBeNull()
    if (viewport.width <= 900) {
      expect(sideBox!.y).toBeGreaterThanOrEqual(mainBox!.y + mainBox!.height - 1)
    } else {
      expect(sideBox!.x).toBeGreaterThanOrEqual(mainBox!.x + mainBox!.width - 1)
    }

    const longTitle = page.locator('.task-title').filter({ hasText: 'LLLL' }).first()
    await expect(longTitle).toBeVisible()
    const titleOverflow = await longTitle.evaluate((el) => el.scrollWidth > el.clientWidth + 1)
    expect(titleOverflow).toBe(false)

    const restoreButton = taskRow(page, deletedTitle).getByRole('button', { name: '恢复任务' })
    await restoreButton.scrollIntoViewIfNeeded()
    const restoreBox = await restoreButton.boundingBox()
    expect(restoreBox?.height ?? 0).toBeGreaterThanOrEqual(44)

    const viewTaskLink = firstRow.getByRole('link', { name: '查看任务' })
    await viewTaskLink.scrollIntoViewIfNeeded()
    const viewTaskBox = await viewTaskLink.boundingBox()
    expect(viewTaskBox?.height ?? 0).toBeGreaterThanOrEqual(44)

    const viewButtonBox = await page.getByRole('button', { name: '按目标' }).boundingBox()
    expect(viewButtonBox?.height ?? 0).toBeGreaterThanOrEqual(44)
  }
})

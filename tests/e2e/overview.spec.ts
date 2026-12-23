import { expect, test, type APIRequestContext } from '@playwright/test'

async function data<T = any>(response: any): Promise<T> {
  const body = await response.json()
  expect(response.ok(), JSON.stringify(body)).toBeTruthy()
  expect(body.success).toBe(true)
  return body.data as T
}

function todayInHongKong(): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Hong_Kong' }).format(new Date())
}

interface SeedOptions {
  title: string
  priority?: 'HIGH' | 'MEDIUM' | 'LOW'
  phaseName?: string
  additionalPhaseNames?: string[]
  tasks: string[]
  dueDate?: string
}

async function seedGoal(request: APIRequestContext, options: SeedOptions) {
  const today = todayInHongKong()
  const created = await data<any>(
    await request.post('/api/v1/goals', {
      data: {
        title: options.title,
        description: 'Overview 端到端验证',
        expectedResult: '验证总览真实数据与交互',
        completionCriteria: ['完成总览验证'],
        startDate: today,
        dueDate: options.dueDate ?? today,
        priority: options.priority ?? 'HIGH',
      },
    }),
  )
  const goalId = created.goal.id as string
  const workspace = await data<any>(await request.get(`/api/v1/goals/${goalId}/working-plan`))
  const plan = workspace.plan
  const phaseId = crypto.randomUUID()
  const phase = {
    id: phaseId,
    goalId,
    name: options.phaseName ?? `执行阶段 ${Date.now()}`,
    description: '阶段说明',
    expectedResult: '阶段成果',
    acceptanceCriteria: ['阶段验收标准'],
    requiredEvidence: [],
    sequence: 1,
  }
  const taskDefinitions = options.tasks.map((taskTitle) => ({
    id: crypto.randomUUID(),
    goalId,
    phaseId,
    title: taskTitle,
    description: `${taskTitle} 的内容`,
    completionCriteria: [`${taskTitle} 完成`],
    execution30: '完成最小一步',
    execution60: '完成主要部分',
    execution100: '完成全部标准',
  }))
  plan.phases = [
    phase,
    ...(options.additionalPhaseNames ?? []).map((name, index) => ({
      id: crypto.randomUUID(),
      goalId,
      name,
      description: `${name} 的阶段说明`,
      expectedResult: `${name} 的阶段成果`,
      acceptanceCriteria: [`${name} 验收标准`],
      requiredEvidence: [],
      sequence: index + 2,
    })),
  ]
  plan.tasks = taskDefinitions
  const saved = await data<any>(
    await request.put(`/api/v1/goals/${goalId}/working-plan`, {
      data: { baseVersionId: workspace.baseVersionId, expectedRevision: workspace.revision, plan },
      headers: { 'If-Match': workspace.etag },
    }),
  )
  const committed = await data<any>(
    await request.post(`/api/v1/goals/${goalId}/working-plan/commit`, {
      data: { baseVersionId: saved.baseVersionId, expectedRevision: saved.revision, changeReason: '建立 Overview 测试计划' },
    }),
  )
  const officialPlan = committed.workingPlan.plan
  const officialPhase = officialPlan.phases.find((item: any) => item.sequence === 1)
  const tasks = new Map<string, any>()
  for (const task of taskDefinitions) {
    const official = officialPlan.tasks.find((item: any) => item.title === task.title)
    tasks.set(task.title, official)
  }
  return { goalId, phaseId: officialPhase.id as string, phaseName: officialPhase.name as string, tasks, today }
}

async function scheduleTask(
  request: APIRequestContext,
  taskId: string,
  plannedDate: string,
  plannedTime: string,
  key: string,
) {
  return data<any>(
    await request.put(`/api/v1/tasks/${taskId}/schedule`, {
      data: { plannedDate, plannedTime, estimatedDuration: 30 },
      headers: { 'Idempotency-Key': `${key}-${Date.now()}-${Math.random().toString(36).slice(2)}` },
    }),
  )
}

async function fetchGoalGroup(request: APIRequestContext, status: string) {
  const body = await (await request.get(`/api/v1/goals?status=${status}&page=1&pageSize=200`)).json()
  expect(body.success).toBe(true)
  return { items: body.data as any[], total: body.meta.pagination.total as number }
}

test('Overview 真实数据：统计、下一步行动、待处理、今日阻塞与按需阶段详情', async ({ page, request }) => {
  const stamp = Date.now()
  const today = todayInHongKong()
  const activeTitle = `Overview 活跃目标 ${stamp}`
  const recTaskTitle = `Overview 推荐任务 ${stamp}`
  const blockedTaskTitle = `Overview 阻塞任务 ${stamp}`
  const blockerText = `E2E 阻塞原因 ${stamp}`
  const acceptanceTitle = `Overview 待验收阶段目标 ${stamp}`
  const acceptancePhaseName = `待验收阶段 ${stamp}`
  const acceptanceTaskTitle = `待验收目标任务 ${stamp}`

  const active = await seedGoal(request, {
    title: activeTitle,
    priority: 'HIGH',
    phaseName: `执行阶段 ${stamp}`,
    additionalPhaseNames: [`后续阶段 ${stamp}`],
    tasks: [recTaskTitle, blockedTaskTitle],
    dueDate: today,
  })
  const recTask = active.tasks.get(recTaskTitle)
  const blockedTask = active.tasks.get(blockedTaskTitle)

  // 活跃目标：阶段进行中，推荐任务高优先级、进行中，并安排在今天最早的时段。
  await data(await request.post(`/api/v1/phases/${active.phaseId}/actions`, { data: { action: 'START' } }))
  await data(await request.patch(`/api/v1/tasks/${recTask.id}/runtime`, { data: { priority: 'HIGH' } }))
  await data(await request.post(`/api/v1/tasks/${recTask.id}/actions`, { data: { action: 'START' } }))
  await scheduleTask(request, recTask.id, today, '00:01', 'overview-rec')

  // 今日已确认阻塞：0% + CONFIRMED + blocker。
  const blockedRecord = await scheduleTask(request, blockedTask.id, today, '00:02', 'overview-blocked')
  await data(
    await request.post(`/api/v1/execution-records/${blockedRecord.id}/confirm`, {
      data: { result: 0, actualDate: today, actualContent: null, blocker: blockerText, note: null },
    }),
  )

  // 第二个目标：任务完成后阶段真实进入 PENDING_ACCEPTANCE。
  const acceptance = await seedGoal(request, {
    title: acceptanceTitle,
    priority: 'MEDIUM',
    phaseName: acceptancePhaseName,
    tasks: [acceptanceTaskTitle],
  })
  const acceptanceTask = acceptance.tasks.get(acceptanceTaskTitle)
  await data(await request.post(`/api/v1/phases/${acceptance.phaseId}/actions`, { data: { action: 'START' } }))
  await data(await request.post(`/api/v1/tasks/${acceptanceTask.id}/actions`, { data: { action: 'START' } }))
  await data(await request.post(`/api/v1/tasks/${acceptanceTask.id}/actions`, { data: { action: 'COMPLETE' } }))

  const overviewRequests: string[] = []
  page.on('request', (requestEvent) => {
    if (/\/api\/v1\/goals\/[^/]+\/overview(?:\?|$)/.test(requestEvent.url())) overviewRequests.push(requestEvent.url())
  })

  await page.goto('/overview')
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('总览')
  await expect(page.getByText('了解当前进展，明确下一步行动。')).toBeVisible()
  await expect(page.getByTestId('today-digest-section')).toBeVisible()
  await expect(page.locator('[data-summary-value="active-goals"]')).not.toHaveText('…')

  // 统计口径与服务端真实数据一致。
  const [activeGroup, pendingGroup, holdGroup] = await Promise.all([
    fetchGoalGroup(request, 'ACTIVE'),
    fetchGoalGroup(request, 'PENDING_ACCEPTANCE'),
    fetchGoalGroup(request, 'ON_HOLD'),
  ])
  const loadedGoals = [...activeGroup.items, ...pendingGroup.items, ...holdGroup.items]
  const expectedInProgress = loadedGoals.filter((goal) => goal.currentPhase?.status === 'ACTIVE').length
  const expectedPendingPhases = loadedGoals.filter((goal) => goal.currentPhase?.status === 'PENDING_ACCEPTANCE').length

  const pendingRecordsBody = await (
    await request.get('/api/v1/execution-records?status=PENDING&page=1&pageSize=200')
  ).json()
  expect(pendingRecordsBody.success).toBe(true)
  const expectedPendingRecords = pendingRecordsBody.meta.pagination.total as number

  const scheduleBody = await (await request.get(`/api/v1/schedule?date=${today}`)).json()
  expect(scheduleBody.success).toBe(true)
  const expectedBlocked = (scheduleBody.data.items as any[]).filter(
    (item) => item.status === 'CONFIRMED' && item.result === 0 && item.recordDate === today,
  ).length

  await expect(page.locator('[data-summary-value="active-goals"]')).toHaveText(String(activeGroup.total))
  await expect(page.locator('[data-summary-value="in-progress-phases"]')).toHaveText(String(expectedInProgress))
  await expect(page.locator('[data-summary-value="pending-items"]')).toHaveText(
    String(expectedPendingRecords + pendingGroup.total),
  )
  await expect(page.locator('[data-summary-value="today-blocked"]')).toHaveText(String(expectedBlocked))
  await expect(page.getByText(/仅统计当前已加载目标范围/).first()).toBeVisible()

  // 首屏不请求单目标 overview。
  expect(overviewRequests).toHaveLength(0)

  // 下一步行动：推荐、理由、接受、忽略、手动选择。
  const nextAction = page.getByTestId('next-action-section')
  await expect(nextAction.getByTestId('recommendation-task-title')).toHaveText(recTaskTitle)
  await expect(nextAction).toContainText(activeTitle)
  await expect(nextAction).toContainText('所属目标优先级较高')
  await expect(nextAction).toContainText('任务正在进行中')
  await expect(nextAction).toContainText('今天有等待确认的执行安排')
  await expect(page.getByTestId('accept-recommendation')).toHaveAttribute('href', `/tasks/${recTask.id}`)

  await page.getByTestId('accept-recommendation').click()
  await expect(page).toHaveURL(new RegExp(`/tasks/${recTask.id}$`))
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(recTaskTitle)
  await page.goBack()
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('总览')
  await expect(page.getByTestId('recommendation-task-title')).toHaveText(recTaskTitle)

  await page.getByTestId('ignore-recommendation').click()
  await expect(nextAction.getByText(recTaskTitle, { exact: true })).toHaveCount(0)
  await expect(nextAction.getByTestId('recommendation-task-title')).toHaveText(blockedTaskTitle)
  await nextAction.getByRole('button', { name: '恢复已忽略（1）', exact: true }).click()
  await expect(nextAction.getByTestId('recommendation-task-title')).toHaveText(recTaskTitle)

  await page.getByTestId('choose-other-task').click()
  await expect(page).toHaveURL(/\/tasks$/)
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('任务中心')
  await page.goBack()
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('总览')

  // 待确认执行记录：分开展示、计数一致、可进入记录。
  const pendingSection = page.getByTestId('pending-records-section')
  await expect(pendingSection.getByTestId('pending-records-count')).toHaveText(String(expectedPendingRecords))
  const pendingRow = pendingSection.locator('.attention-row').filter({ hasText: recTaskTitle }).first()
  await expect(pendingRow).toBeVisible()
  await pendingRow.getByRole('link', { name: '查看记录' }).click()
  await expect(page).toHaveURL(/\/records\/[^/]+$/)
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(recTaskTitle)
  await page.goBack()
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('总览')

  // 待验收阶段：独立统计、可进入阶段。
  const phaseSection = page.getByTestId('pending-phases-section')
  await expect(phaseSection.getByTestId('pending-phases-count')).toHaveText(String(expectedPendingPhases))
  const phaseRow = phaseSection.locator('.attention-row').filter({ hasText: acceptanceTitle }).first()
  await expect(phaseRow).toBeVisible()
  await expect(phaseRow).toContainText(acceptancePhaseName)
  await phaseRow.getByRole('link', { name: '进入阶段' }).click()
  await expect(page).toHaveURL(new RegExp(`/goals/${acceptance.goalId}/phases/${acceptance.phaseId}$`))
  await page.goBack()
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('总览')

  // 今日执行与已确认阻塞记录。
  const todaySection = page.getByTestId('today-digest-section')
  await expect(todaySection.getByTestId('today-blocked-count')).toHaveText(String(expectedBlocked))
  await expect(todaySection.getByTestId('today-blocked-section')).toContainText(blockerText)
  await todaySection.getByTestId('today-blocked-section').getByRole('link', { name: blockedTaskTitle }).click()
  await expect(page).toHaveURL(/\/records\/[^/]+$/)
  await page.goBack()
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('总览')

  // 目标概览：真实 GoalListItem，展开阶段时才按需加载单目标 overview。
  const activeCard = page.locator(`[data-goal-card="${active.goalId}"]`)
  await expect(activeCard).toBeVisible()
  await expect(activeCard).toContainText(activeTitle)
  await expect(activeCard).toContainText('高优先级')
  await expect(activeCard).toContainText(`执行阶段 ${stamp}`)
  await expect(activeCard).toContainText('阶段验收 0 / 2')
  await expect(activeCard.locator('.badge').filter({ hasText: '进行中' }).first()).toBeVisible()
  await expect(activeCard).not.toContainText('%')
  expect(overviewRequests).toHaveLength(0)

  const phaseFailureHandler = async (route: any) => route.fulfill({
    status: 500,
    contentType: 'application/json',
    body: JSON.stringify({
      success: false,
      error: { code: 'INTERNAL_ERROR', message: '单目标阶段详情失败' },
      meta: { requestId: 'overview-phase-failure' },
    }),
  })
  await page.route(`/api/v1/goals/${active.goalId}/overview`, phaseFailureHandler)
  await activeCard.getByRole('button', { name: '展开阶段详情' }).click()
  await expect(activeCard.locator('.phase-error')).toContainText('单目标阶段详情失败')
  await page.unroute(`/api/v1/goals/${active.goalId}/overview`, phaseFailureHandler)
  await activeCard.getByRole('button', { name: `重试加载 ${activeTitle} 的阶段详情` }).click()
  await expect(activeCard.locator(`[data-phase-panel="${active.goalId}"]`)).toContainText(`执行阶段 ${stamp}`)
  const phaseRows = activeCard.locator('.phase-row')
  await expect(phaseRows).toHaveCount(2)
  await expect(phaseRows.nth(0).locator('.phase-seq')).toHaveText('1')
  await expect(phaseRows.nth(0)).toContainText(`执行阶段 ${stamp}`)
  await expect(phaseRows.nth(0)).toContainText('当前阶段')
  await expect(phaseRows.nth(0)).toContainText('进行中')
  await expect(phaseRows.nth(1).locator('.phase-seq')).toHaveText('2')
  await expect(phaseRows.nth(1)).toContainText(`后续阶段 ${stamp}`)
  await expect(phaseRows.nth(1)).toContainText('未开始')
  await expect(activeCard.locator('.phase-note')).toHaveText('按正式阶段顺序展示，不表示显式依赖关系。')
  await expect(activeCard.locator('.dependency-arrow')).toHaveCount(0)
  expect(overviewRequests.some((url) => url.includes(`/goals/${active.goalId}/overview`))).toBe(true)
  await activeCard.getByRole('button', { name: '收起阶段详情' }).click()

  await page.getByRole('button', { name: '刷新总览' }).click()
  await expect(page.getByRole('button', { name: '刷新总览' })).toBeEnabled()
  await expect(page.locator(`[data-goal-card="${active.goalId}"]`)).toBeVisible()
})

test('Overview 部分数据不可用：显示 —、保留其他区域，重试只恢复失败区域', async ({ page, request }) => {
  const stamp = Date.now()
  const today = todayInHongKong()
  const title = `Overview 失败隔离目标 ${stamp}`
  const taskTitle = `Overview 失败隔离任务 ${stamp}`
  const seeded = await seedGoal(request, { title, tasks: [taskTitle] })
  const task = seeded.tasks.get(taskTitle)
  await data(await request.post(`/api/v1/phases/${seeded.phaseId}/actions`, { data: { action: 'START' } }))
  await scheduleTask(request, task.id, today, '00:03', 'overview-failure')

  const failureHandler = async (route: any) => {
    await route.fulfill({
      status: 500,
      contentType: 'application/json',
      body: JSON.stringify({
        success: false,
        error: { code: 'INTERNAL_ERROR', message: '模拟待确认记录接口失败' },
        meta: { requestId: 'test-failure' },
      }),
    })
  }
  await page.route(/\/api\/v1\/execution-records\?/, failureHandler)

  await page.goto('/overview')
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('总览')
  await expect(page.locator('[data-summary-value="pending-items"]')).toHaveText('—')
  await expect(page.locator('[data-summary-card="pending-items"]')).toContainText('数据不可用')

  // 其他区域保持可用，不白屏。
  await expect(page.getByTestId('today-digest-section')).toBeVisible()
  await expect(page.getByTestId('today-digest-section')).toContainText('今日安排')
  await expect(page.getByTestId('overview-goals-section')).toContainText(title)
  await expect(page.getByTestId('next-action-section')).toBeVisible()
  await expect(page.locator('[data-summary-value="active-goals"]')).not.toHaveText('—')

  const pendingSection = page.getByTestId('pending-records-section')
  await expect(pendingSection).toContainText('待确认执行记录加载失败')
  await expect(pendingSection).toContainText('模拟待确认记录接口失败')

  await page.unroute(/\/api\/v1\/execution-records\?/, failureHandler)
  await page.locator('[data-summary-card="pending-items"]').getByRole('button', { name: '重试' }).click()
  await expect(pendingSection).not.toContainText('待确认执行记录加载失败')
  await expect(page.locator('[data-summary-value="pending-items"]')).not.toHaveText('—')
  await expect(pendingSection.getByTestId('pending-records-count')).not.toHaveText('—')
  await expect(pendingSection.locator('.attention-row').filter({ hasText: taskTitle }).first()).toBeVisible()
})

test('Overview 目标分组与今日安排失败可独立重试，不用 0 代替缺失数据', async ({ page, request }) => {
  const stamp = Date.now()
  const title = `Overview 独立重试目标 ${stamp}`
  const taskTitle = `Overview 独立重试任务 ${stamp}`
  const seeded = await seedGoal(request, { title, tasks: [taskTitle] })
  let failActive = true
  let failSchedule = true
  const goalRequests: number[] = []
  const scheduleRequests: string[] = []

  await page.route(/\/api\/v1\/goals\?/, async (route) => {
    const url = new URL(route.request().url())
    if (url.searchParams.get('status') !== 'ACTIVE') return route.continue()
    const requestedPage = Number(url.searchParams.get('page'))
    goalRequests.push(requestedPage)
    if (!failActive) return route.continue()
    await route.fulfill({
      status: 500,
      contentType: 'application/json',
      body: JSON.stringify({
        success: false,
        error: { code: 'INTERNAL_ERROR', message: '进行中目标分组失败' },
        meta: { requestId: 'overview-active-failure' },
      }),
    })
  })
  await page.route(/\/api\/v1\/schedule\?/, async (route) => {
    scheduleRequests.push(route.request().url())
    if (!failSchedule) return route.continue()
    await route.fulfill({
      status: 500,
      contentType: 'application/json',
      body: JSON.stringify({
        success: false,
        error: { code: 'INTERNAL_ERROR', message: '今日安排独立失败' },
        meta: { requestId: 'overview-schedule-failure' },
      }),
    })
  })

  await page.goto('/overview')
  await expect(page.locator('[data-summary-value="active-goals"]')).toHaveText('—')
  await expect(page.locator('[data-summary-value="in-progress-phases"]')).toHaveText('—')
  await expect(page.locator('[data-summary-value="today-blocked"]')).toHaveText('—')
  await expect(page.locator('[data-goal-group="ACTIVE"]')).toContainText('进行中目标分组失败')
  await expect(page.getByTestId('today-digest-section')).toContainText('今日安排独立失败')
  await expect(page.getByTestId('next-action-section')).toContainText('推荐暂不可用')
  expect(goalRequests).toEqual([1])
  expect(scheduleRequests).toHaveLength(1)

  failActive = false
  await page.locator('[data-goal-group="ACTIVE"]').getByRole('button', { name: '重试该组' }).click()
  await expect(page.locator(`[data-goal-card="${seeded.goalId}"]`)).toBeVisible()
  await expect(page.locator('[data-summary-value="active-goals"]')).not.toHaveText('—')
  await expect(page.locator('[data-summary-value="in-progress-phases"]')).not.toHaveText('—')
  await expect(page.locator('[data-summary-value="today-blocked"]')).toHaveText('—')
  expect(goalRequests).toEqual([1, 1])
  expect(scheduleRequests).toHaveLength(1)

  failSchedule = false
  await page.locator('[data-summary-card="today-blocked"]').getByRole('button', { name: '重试' }).click()
  await expect(page.locator('[data-summary-value="today-blocked"]')).not.toHaveText('—')
  await expect(page.getByTestId('today-digest-section')).not.toContainText('今日安排独立失败')
  expect(goalRequests).toEqual([1, 1])
  expect(scheduleRequests).toHaveLength(2)
})

test('Overview 目标分页：显示更多追加去重，第二页失败保留首屏并可重试', async ({ page, request }) => {
  const stamp = Date.now()
  const title = `Overview 分页模板目标 ${stamp}`
  const seeded = await seedGoal(request, { title, tasks: [`Overview 分页模板任务 ${stamp}`] })
  const templateResponse = await request.get(
    `/api/v1/goals?status=ACTIVE&page=1&pageSize=1&keyword=${encodeURIComponent(title)}`,
  )
  const templateBody = await templateResponse.json()
  expect(templateBody.success).toBe(true)
  const template = templateBody.data[0]
  expect(template).toBeTruthy()
  const goals = Array.from({ length: 201 }, (_, index) => ({
    ...template,
    id: index === 200 ? seeded.goalId : `${seeded.goalId}-page-${index}`,
    title: `Overview 分页目标 ${stamp} · ${String(index + 1).padStart(3, '0')}`,
  }))
  const activePages: number[] = []
  const overviewRequests: string[] = []
  let failSecondPage = true
  page.on('request', (event) => {
    if (/\/api\/v1\/goals\/[^/]+\/overview(?:\?|$)/.test(event.url())) overviewRequests.push(event.url())
  })

  await page.route(/\/api\/v1\/goals\?/, async (route) => {
    const url = new URL(route.request().url())
    const status = url.searchParams.get('status')
    const pageNumber = Number(url.searchParams.get('page') ?? '1')
    if (status === 'ACTIVE') activePages.push(pageNumber)
    const pageSize = 200
    const total = status === 'ACTIVE' ? 201 : 0
    if (status === 'ACTIVE' && pageNumber === 2 && failSecondPage) {
      await route.fulfill({
        status: 500,
        contentType: 'application/json',
        body: JSON.stringify({
          success: false,
          error: { code: 'INTERNAL_ERROR', message: '第二页暂时失败' },
          meta: { requestId: 'overview-page-two-failure' },
        }),
      })
      return
    }
    const items = status === 'ACTIVE'
      ? pageNumber === 1
        ? goals.slice(0, 200)
        : [goals[199], goals[200]]
      : []
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        success: true,
        data: items,
        meta: {
          requestId: `overview-page-${status}-${pageNumber}`,
          pagination: { page: pageNumber, pageSize, total, totalPages: Math.max(1, Math.ceil(total / pageSize)) },
        },
      }),
    })
  })

  await page.goto('/overview')
  const activeGroup = page.locator('[data-goal-group="ACTIVE"]')
  await expect(activeGroup.locator('[data-goal-card]')).toHaveCount(200)
  await expect(activeGroup.locator('.group-count')).toContainText('200 / 201')
  await expect(page.locator('[data-summary-value="active-goals"]')).toHaveText('201')
  await expect(page.getByTestId('goal-group-load-more-ACTIVE')).toHaveText('显示更多（剩余 1 个）')
  expect(activePages).toEqual([1])
  expect(overviewRequests).toHaveLength(0)

  await page.getByTestId('goal-group-load-more-ACTIVE').click()
  await expect(activeGroup.locator('[data-goal-card]')).toHaveCount(200)
  await expect(activeGroup.locator('.group-more-error')).toContainText('第二页暂时失败')
  await expect(activeGroup.locator('.group-more-error')).toContainText('200 / 共 201')
  expect(activePages).toEqual([1, 2])
  expect(overviewRequests).toHaveLength(0)

  failSecondPage = false
  await page.getByTestId('goal-group-load-more-retry-ACTIVE').click()
  await expect(activeGroup.locator('[data-goal-card]')).toHaveCount(201)
  await expect(activeGroup).toContainText(`Overview 分页目标 ${stamp} · 201`)
  await expect(activeGroup.locator('.group-count')).toContainText('201 / 201')
  await expect(page.getByTestId('goal-group-more-ACTIVE')).toHaveCount(0)
  expect(activePages).toEqual([1, 2, 2])
  expect(overviewRequests).toHaveLength(0)
})

const mobileViewports = [
  { width: 320, height: 568 },
  { width: 360, height: 740 },
  { width: 390, height: 844 },
]

test('Overview 移动端响应式：320/360/390 无横向溢出，关键行动入口可点击', async ({ page, request }) => {
  const stamp = Date.now()
  const today = todayInHongKong()
  const title = `Overview 移动端目标 ${stamp}`
  const taskTitle = `Overview 移动端任务 ${stamp}`
  const seeded = await seedGoal(request, { title, tasks: [taskTitle] })
  const task = seeded.tasks.get(taskTitle)
  await data(await request.post(`/api/v1/phases/${seeded.phaseId}/actions`, { data: { action: 'START' } }))
  await data(await request.post(`/api/v1/tasks/${task.id}/actions`, { data: { action: 'START' } }))
  await scheduleTask(request, task.id, today, '00:04', 'overview-mobile')

  for (const viewport of mobileViewports) {
    await page.setViewportSize(viewport)
    await page.goto('/overview')
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('总览')
    await expect(page.getByTestId('today-digest-section')).toBeVisible()
    await expect(page.getByTestId('pending-phases-section')).toBeVisible()
    await expect(page.locator('[data-summary-value="active-goals"]')).not.toHaveText('…')
    await expect(page.getByTestId('accept-recommendation')).toBeVisible()

    const metrics = await page.evaluate(() => {
      const cards = Array.from(document.querySelectorAll('[data-summary-card]')) as HTMLElement[]
      const actions = ['accept-recommendation', 'ignore-recommendation', 'choose-other-task'].map((id) => {
        const el = document.querySelector(`[data-testid="${id}"]`) as HTMLElement | null
        if (!el) return null
        const rect = el.getBoundingClientRect()
        return { id, left: rect.left, right: rect.right, width: rect.width, height: rect.height }
      })
      return {
        docScrollWidth: document.documentElement.scrollWidth,
        innerWidth: window.innerWidth,
        cards: cards.map((card) => {
          const rect = card.getBoundingClientRect()
          return { left: rect.left, right: rect.right, width: rect.width }
        }),
        actions,
      }
    })

    expect(metrics.docScrollWidth, `${viewport.width}px should not overflow horizontally`).toBeLessThanOrEqual(
      metrics.innerWidth + 1,
    )
    expect(metrics.cards).toHaveLength(4)
    for (const card of metrics.cards) {
      expect(card.width).toBeGreaterThan(0)
      expect(card.left).toBeGreaterThanOrEqual(-1)
      expect(card.right).toBeLessThanOrEqual(viewport.width + 1)
    }
    for (const action of metrics.actions) {
      expect(action, `${viewport.width}px key action should exist`).toBeTruthy()
      expect(action!.left).toBeGreaterThanOrEqual(-1)
      expect(action!.right).toBeLessThanOrEqual(viewport.width + 1)
      expect(action!.height).toBeGreaterThanOrEqual(44)
    }
  }
})

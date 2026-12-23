import { expect, test, type APIRequestContext, type Page, type Route } from '@playwright/test'

async function data<T = any>(response: any): Promise<T> {
  const body = await response.json()
  expect(response.ok(), JSON.stringify(body)).toBeTruthy()
  expect(body.success).toBe(true)
  return body.data as T
}

interface SeedPhaseInput {
  name: string
  description?: string
  expectedResult?: string
  acceptanceCriteria?: string[]
  requiredEvidence?: string[]
}

interface SeedTaskInput {
  title: string
  phaseIndex?: number | null
  description?: string
}

interface SeedGoalInput {
  title: string
  description?: string
  expectedResult?: string
  phases?: SeedPhaseInput[]
  tasks?: SeedTaskInput[]
}

interface OfficialPhase {
  id: string
  name: string
  sequence: number
}

async function seedGoal(request: APIRequestContext, input: SeedGoalInput) {
  const created = await data<any>(
    await request.post('/api/v1/goals', {
      data: {
        title: input.title,
        description: input.description ?? '阶段详情端到端验证',
        expectedResult: input.expectedResult ?? '验证阶段详情真实数据与交互',
        completionCriteria: ['完成阶段详情验证'],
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
    description: phase.description ?? `${phase.name}描述`,
    expectedResult: phase.expectedResult ?? `${phase.name}预期成果`,
    acceptanceCriteria: phase.acceptanceCriteria ?? [`${phase.name}验收标准`],
    requiredEvidence: phase.requiredEvidence ?? [],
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
    completionCriteria: [`${task.title}完成标准`],
    execution30: `${task.title}完成最小行动`,
    execution60: `${task.title}达到正常标准`,
    execution100: `${task.title}完成拓展标准`,
  }))
  plan.phases = phases
  plan.tasks = taskDefinitions
  plan.taskDependencies = []
  plan.environmentRelations = []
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
        changeReason: '建立阶段详情测试计划',
        reopenPhaseIds: [],
      },
    }),
  )
  const officialPlan = committed.workingPlan.plan
  const officialPhases: OfficialPhase[] = officialPlan.phases.map((phase: any) => ({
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

async function acceptPhase(
  request: APIRequestContext,
  phaseId: string,
  result: 'PASS' | 'FAIL',
  reason = '',
  evidence: string[] = [],
) {
  return data(
    await request.post(`/api/v1/phases/${phaseId}/acceptance`, {
      data: { result, reason, evidence },
    }),
  )
}

async function softDeleteTask(request: APIRequestContext, taskId: string) {
  return data(await request.delete(`/api/v1/tasks/${taskId}`))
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
        'Idempotency-Key': `phase-detail-e2e-${Date.now()}-${Math.random().toString(36).slice(2)}`,
      },
    }),
  )
}

interface ConfirmOptions {
  actualContent?: string
  blocker?: string
}

async function scheduleAndConfirm(
  request: APIRequestContext,
  taskId: string,
  date: string,
  result: 0 | 30 | 60 | 100 | 'NOT_EXECUTED',
  options: ConfirmOptions = {},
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

async function commitPlan(
  request: APIRequestContext,
  goalId: string,
  mutate: (plan: any) => void,
  changeReason: string,
) {
  const workspace = await data<any>(await request.get(`/api/v1/goals/${goalId}/working-plan`))
  const plan = JSON.parse(JSON.stringify(workspace.plan))
  mutate(plan)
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
        changeReason,
        reopenPhaseIds: [],
      },
    }),
  )
}

async function moveTaskToPhase(
  request: APIRequestContext,
  goalId: string,
  taskId: string,
  phaseId: string,
) {
  return commitPlan(
    request,
    goalId,
    (plan) => {
      const task = plan.tasks.find((item: any) => item.id === taskId)
      expect(task, '待迁移任务应存在于 Working Plan').toBeTruthy()
      task.phaseId = phaseId
    },
    '将任务迁移到其他阶段',
  )
}

async function renameTask(
  request: APIRequestContext,
  goalId: string,
  taskId: string,
  title: string,
) {
  return commitPlan(
    request,
    goalId,
    (plan) => {
      const task = plan.tasks.find((item: any) => item.id === taskId)
      expect(task, '待重命名任务应存在于 Working Plan').toBeTruthy()
      task.title = title
    },
    '调整任务标题',
  )
}

async function removeTaskFromPlan(request: APIRequestContext, goalId: string, taskId: string) {
  return commitPlan(
    request,
    goalId,
    (plan) => {
      plan.tasks = plan.tasks.filter((task: any) => task.id !== taskId)
      plan.taskDependencies = (plan.taskDependencies ?? []).filter(
        (dependency: any) =>
          dependency.taskId !== taskId && dependency.dependsOnTaskId !== taskId,
      )
      plan.environmentRelations = (plan.environmentRelations ?? []).filter(
        (relation: any) => relation.taskId !== taskId,
      )
    },
    '从当前计划移出任务',
  )
}

async function removePhaseFromPlan(request: APIRequestContext, goalId: string, phaseId: string) {
  return commitPlan(
    request,
    goalId,
    (plan) => {
      const removedTaskIds = new Set(
        plan.tasks.filter((task: any) => task.phaseId === phaseId).map((task: any) => task.id),
      )
      plan.phases = plan.phases
        .filter((phase: any) => phase.id !== phaseId)
        .map((phase: any, index: number) => ({ ...phase, sequence: index + 1 }))
      plan.tasks = plan.tasks.filter((task: any) => !removedTaskIds.has(task.id))
      plan.taskDependencies = (plan.taskDependencies ?? []).filter(
        (dependency: any) =>
          !removedTaskIds.has(dependency.taskId) && !removedTaskIds.has(dependency.dependsOnTaskId),
      )
      plan.environmentRelations = (plan.environmentRelations ?? []).filter(
        (relation: any) => !removedTaskIds.has(relation.taskId),
      )
    },
    '从当前计划移出阶段',
  )
}

async function addTaskToPhase(
  request: APIRequestContext,
  goalId: string,
  phaseId: string,
  title: string,
) {
  const committed = await commitPlan(
    request,
    goalId,
    (plan) => {
      plan.tasks.push({
        id: crypto.randomUUID(),
        goalId,
        phaseId,
        title,
        description: `${title}的执行内容`,
        completionCriteria: [`${title}完成标准`],
        execution30: `${title}完成最小行动`,
        execution60: `${title}达到正常标准`,
        execution100: `${title}完成拓展标准`,
      })
    },
    `在阶段中补充任务 ${title}`,
  )
  const official = committed.workingPlan.plan.tasks.find((task: any) => task.title === title)
  expect(official, '提交后应返回新任务正式 ID').toBeTruthy()
  return official
}

async function gotoPhaseDetail(page: Page, goalId: string, phaseId: string, title: string) {
  await page.goto(`/goals/${goalId}/phases/${phaseId}`)
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(title)
  await expect(page.locator('.loading-block')).toHaveCount(0)
}

function trackApiRequests(page: Page) {
  const requests: string[] = []
  page.on('request', (req) => {
    const url = new URL(req.url())
    if (url.pathname.startsWith('/api/v1/')) requests.push(`${url.pathname}${url.search}`)
  })
  return requests
}

async function fulfillError(route: Route, status: number, message: string) {
  await route.fulfill({
    status,
    contentType: 'application/json',
    body: JSON.stringify({
      success: false,
      error: {
        code: status === 404 ? 'RESOURCE_NOT_FOUND' : 'INTERNAL_ERROR',
        message,
        details: [],
      },
      meta: { requestId: 'req-e2e-failure' },
    }),
  })
}

test('阶段详情场景一：阶段基本信息、验收标准、必需证据、任务与验收历史', async ({ page, request }) => {
  const stamp = Date.now()
  const phaseName = `基础阶段 ${stamp}`
  const taskTitle = `阶段任务 ${stamp}`
  const goal = await seedGoal(request, {
    title: `基本信息目标 ${stamp}`,
    phases: [
      {
        name: phaseName,
        description: `${phaseName}描述`,
        expectedResult: `${phaseName}预期成果`,
        acceptanceCriteria: ['验收标准一', '验收标准二'],
        requiredEvidence: ['必需证据一'],
      },
    ],
    tasks: [{ title: taskTitle, phaseIndex: 0 }],
  })
  const phase = goal.phases[0]!
  const task = goal.tasks.get(taskTitle)

  await gotoPhaseDetail(page, goal.goalId, phase.id, phaseName)

  await expect(page.getByRole('link', { name: '返回目标' })).toHaveAttribute(
    'href',
    `/goals/${goal.goalId}`,
  )
  const breadcrumb = page.getByRole('navigation', { name: '面包屑导航' })
  await expect(breadcrumb.getByRole('link', { name: '目标', exact: true })).toHaveAttribute('href', '/goals')
  await expect(breadcrumb.getByRole('link', { name: `基本信息目标 ${stamp}`, exact: true })).toHaveAttribute(
    'href',
    `/goals/${goal.goalId}`,
  )
  await expect(breadcrumb.locator('[aria-current="page"]')).toHaveText(phaseName)
  await expect(page.getByText('第 1 阶段')).toBeVisible()
  await expect(page.getByText(`${phaseName}预期成果`)).toBeVisible()
  await expect(page.getByText(`${phaseName}描述`)).toBeVisible()
  await expect(page.getByText('验收标准一')).toBeVisible()
  await expect(page.getByText('验收标准二')).toBeVisible()
  await expect(page.getByText('必需证据一')).toBeVisible()
  await expect(page.getByRole('heading', { name: '阶段内任务' })).toBeVisible()
  await expect(page.locator('[data-testid="phase-task-row"]')).toHaveCount(1)
  await expect(page.locator('[data-testid="phase-task-row"]')).toContainText(taskTitle)
  await expect(page.locator(`a[href="/tasks/${task.id}"]`).first()).toBeVisible()
  await expect(page.getByRole('link', { name: '在 Working Plan 中编辑' })).toHaveAttribute(
    'href',
    `/goals/${goal.goalId}/plan`,
  )
  await expect(page.getByRole('heading', { name: '阶段验收历史' })).toBeVisible()
  await expect(page.getByText('还没有阶段验收记录')).toBeVisible()
  await expect(page.getByRole('heading', { name: '阶段执行情况' })).toBeVisible()
})

test('阶段详情场景二：当前任务统计只计算当前有效任务，列表保留全部历史任务', async ({ page, request }) => {
  const stamp = Date.now()
  const titles = {
    validTodo: `有效待办 ${stamp}`,
    validDone: `有效完成 ${stamp}`,
    cancelled: `已取消 ${stamp}`,
    deleted: `已删除 ${stamp}`,
    removed: `已移出 ${stamp}`,
    doneDeleted: `完成但删除 ${stamp}`,
    doneRemoved: `完成但移出 ${stamp}`,
  }
  const phaseName = `统计阶段 ${stamp}`
  const goal = await seedGoal(request, {
    title: `统计目标 ${stamp}`,
    phases: [{ name: phaseName }],
    tasks: Object.values(titles).map((title) => ({ title, phaseIndex: 0 })),
  })
  const phaseId = goal.phases[0]!.id
  await startPhase(request, phaseId)

  const complete = async (title: string) => {
    const task = goal.tasks.get(title)
    await startTask(request, task.id)
    await completeTask(request, task.id)
  }

  await complete(titles.validDone)
  await complete(titles.doneDeleted)
  await softDeleteTask(request, goal.tasks.get(titles.doneDeleted).id)
  await complete(titles.doneRemoved)
  await removeTaskFromPlan(request, goal.goalId, goal.tasks.get(titles.doneRemoved).id)
  await cancelTask(request, goal.tasks.get(titles.cancelled).id)
  await removeTaskFromPlan(request, goal.goalId, goal.tasks.get(titles.removed).id)
  await softDeleteTask(request, goal.tasks.get(titles.deleted).id)

  await gotoPhaseDetail(page, goal.goalId, phaseId, phaseName)

  // 有效任务：有效待办（未完成）+ 有效完成（已完成）= 2；已完成 = 1。
  await expect(page.locator('[data-testid="task-stats"]')).toHaveText('当前有效任务完成 1 / 2')
  await expect(page.locator('[data-testid="task-stats-note"]')).toContainText(
    '不包含已移出、已软删除、已取消的任务。',
  )
  const rows = page.locator('[data-testid="phase-task-row"]')
  await expect(rows).toHaveCount(7)
  for (const title of Object.values(titles)) {
    await expect(rows.filter({ hasText: title })).toHaveCount(1)
  }
  await expect(rows.filter({ hasText: titles.deleted }).getByText('已删除', { exact: true })).toBeVisible()
  await expect(
    rows.filter({ hasText: titles.removed }).getByText('已移出当前计划', { exact: true }),
  ).toBeVisible()
  await expect(
    rows.filter({ hasText: titles.doneDeleted }).getByText('已删除', { exact: true }),
  ).toBeVisible()
  await expect(
    rows.filter({ hasText: titles.doneRemoved }).getByText('已移出当前计划', { exact: true }),
  ).toBeVisible()
})

test('阶段详情场景三：任务迁移后历史执行记录仍按快照阶段归属', async ({ page, request }) => {
  const stamp = Date.now()
  const taskTitle = `迁移任务 ${stamp}`
  const dummyTitle = `阶段A收尾任务 ${stamp}`
  const phaseAName = `阶段A ${stamp}`
  const phaseBName = `阶段B ${stamp}`
  const goal = await seedGoal(request, {
    title: `迁移目标 ${stamp}`,
    phases: [{ name: phaseAName }, { name: phaseBName }],
    tasks: [
      { title: taskTitle, phaseIndex: 0 },
      { title: dummyTitle, phaseIndex: 0 },
    ],
  })
  const phaseA = goal.phases[0]!
  const phaseB = goal.phases[1]!
  const task = goal.tasks.get(taskTitle)
  const dummy = goal.tasks.get(dummyTitle)
  await startPhase(request, phaseA.id)

  // R1 在阶段 A 进行中产生。
  const r1 = await scheduleAndConfirm(request, task.id, '2026-11-10', 60, {
    actualContent: `R1在A ${stamp}`,
  })

  // 通过正式 Working Plan 将 T 从 A 移到 B；A 只剩已完成收尾任务，
  // 经正式验收后开始 B，再为 T 创建迁移后的 R2。
  await moveTaskToPhase(request, goal.goalId, task.id, phaseB.id)
  await startTask(request, dummy.id)
  await completeTask(request, dummy.id)
  await acceptPhase(request, phaseA.id, 'PASS', '阶段A收尾完成')
  await startPhase(request, phaseB.id)
  const r2 = await scheduleAndConfirm(request, task.id, '2026-11-12', 100, {
    actualContent: `R2在B ${stamp}`,
  })

  // 阶段 A：只保留迁移前产生的 R1，当前任务列表不再包含 T。
  await gotoPhaseDetail(page, goal.goalId, phaseA.id, phaseAName)
  const recentA = page.locator('[data-testid="recent-execution-item"]')
  await expect(recentA).toHaveCount(1)
  await expect(recentA.first()).toContainText(`R1在A ${stamp}`)
  await expect(page.locator('[data-testid="phase-execution-overview"]')).not.toContainText(
    `R2在B ${stamp}`,
  )
  await expect(page.locator('[data-testid="phase-task-row"]')).toHaveCount(1)
  await expect(page.locator('[data-testid="phase-task-row"]')).toContainText(dummyTitle)
  await expect(page.locator('[data-testid="phase-task-row"]')).not.toContainText(taskTitle)

  // 阶段 B：显示迁移后产生的 R2，当前任务列表包含 T。
  await gotoPhaseDetail(page, goal.goalId, phaseB.id, phaseBName)
  const recentB = page.locator('[data-testid="recent-execution-item"]')
  await expect(recentB).toHaveCount(1)
  await expect(recentB.first()).toContainText(`R2在B ${stamp}`)
  await expect(page.locator('[data-testid="phase-execution-overview"]')).not.toContainText(
    `R1在A ${stamp}`,
  )
  await expect(page.locator('[data-testid="phase-task-row"]')).toHaveCount(1)
  await expect(page.locator('[data-testid="phase-task-row"]')).toContainText(taskTitle)
  await expect(page.locator('[data-testid="task-summary-latest"]')).toContainText(
    '2026年11月12日 · 100%',
  )

  // 两条历史记录均未被修改，且快照阶段归属保持不变。
  const recordsA = await data<any[]>(
    await request.get(`/api/v1/execution-records?snapshotPhaseId=${phaseA.id}&pageSize=50`),
  )
  expect(recordsA.map((record) => record.id)).toEqual([r1.id])
  expect(recordsA[0].result).toBe(60)
  expect(recordsA[0].taskSnapshot.phaseId).toBe(phaseA.id)
  const recordsB = await data<any[]>(
    await request.get(`/api/v1/execution-records?snapshotPhaseId=${phaseB.id}&pageSize=50`),
  )
  expect(recordsB.map((record) => record.id)).toEqual([r2.id])
  expect(recordsB[0].result).toBe(100)
  expect(recordsB[0].taskSnapshot.phaseId).toBe(phaseB.id)
})

test('阶段详情场景四：最近行动记录只显示最新 5 条并按 recordDate、createdAt 倒序', async ({ page, request }) => {
  const stamp = Date.now()
  const oldTitle = `历史标题 ${stamp}`
  const newTitle = `最新标题 ${stamp}`
  const phaseName = `最近行动阶段 ${stamp}`
  const goal = await seedGoal(request, {
    title: `最近行动目标 ${stamp}`,
    phases: [{ name: phaseName }],
    tasks: [{ title: oldTitle, phaseIndex: 0 }],
  })
  const phaseId = goal.phases[0]!.id
  const task = goal.tasks.get(oldTitle)
  await startPhase(request, phaseId)

  for (let day = 1; day <= 6; day += 1) {
    const date = `2026-12-0${day}`
    await scheduleAndConfirm(request, task.id, date, 60, {
      actualContent: `行动${date} ${stamp}`,
    })
  }
  await scheduleAndConfirm(request, task.id, '2026-12-07', 30, {
    actualContent: `同日较早 ${stamp}`,
  })
  await page.waitForTimeout(40)
  await scheduleAndConfirm(request, task.id, '2026-12-07', 100, {
    actualContent: `同日较晚 ${stamp}`,
  })

  // 修改任务当前标题，验证历史记录仍展示保存时的快照标题。
  await renameTask(request, goal.goalId, task.id, newTitle)

  await gotoPhaseDetail(page, goal.goalId, phaseId, phaseName)

  const items = page.locator('[data-testid="recent-execution-item"]')
  await expect(items).toHaveCount(5)
  await expect(items.nth(0)).toContainText(`同日较晚 ${stamp}`)
  await expect(items.nth(1)).toContainText(`同日较早 ${stamp}`)
  await expect(items.nth(2)).toContainText(`行动2026-12-06 ${stamp}`)
  await expect(items.nth(3)).toContainText(`行动2026-12-05 ${stamp}`)
  await expect(items.nth(4)).toContainText(`行动2026-12-04 ${stamp}`)
  await expect(items.first()).toContainText(oldTitle)
  await expect(items.first()).not.toContainText(newTitle)
  await expect(page.locator('[data-testid="recent-executions"]')).not.toContainText(
    `行动2026-12-03 ${stamp}`,
  )
  await expect(page.locator('[data-testid="recent-executions"]')).not.toContainText(
    `行动2026-12-01 ${stamp}`,
  )
  await expect(page.locator('[data-testid="phase-task-row"]')).toContainText(newTitle)
})

test('阶段详情场景五：受阻记录只包含 CONFIRMED 且 result=0 的记录', async ({ page, request }) => {
  const stamp = Date.now()
  const taskTitle = `受阻任务 ${stamp}`
  const phaseName = `受阻阶段 ${stamp}`
  const goal = await seedGoal(request, {
    title: `受阻目标 ${stamp}`,
    phases: [{ name: phaseName }],
    tasks: [{ title: taskTitle, phaseIndex: 0 }],
  })
  const phaseId = goal.phases[0]!.id
  const task = goal.tasks.get(taskTitle)
  await startPhase(request, phaseId)

  const zero = await scheduleAndConfirm(request, task.id, '2026-12-10', 0, {
    actualContent: `尝试但无成果 ${stamp}`,
    blocker: `卡在资料不足 ${stamp}`,
  })
  await scheduleAndConfirm(request, task.id, '2026-12-11', 'NOT_EXECUTED', {
    blocker: `临时未执行 ${stamp}`,
  })
  await scheduleRecord(request, task.id, '2026-12-12')
  await scheduleAndConfirm(request, task.id, '2026-12-13', 60, {
    actualContent: `正常执行60 ${stamp}`,
  })

  await gotoPhaseDetail(page, goal.goalId, phaseId, phaseName)

  const blockedItems = page.locator('[data-testid="blocked-execution-item"]')
  await expect(blockedItems).toHaveCount(1)
  await expect(blockedItems.first()).toContainText(`卡在资料不足 ${stamp}`)
  await expect(blockedItems.first()).toContainText('Blocker：')
  await expect(blockedItems.first()).toContainText('0% 受阻')
  const blockedRegion = page.locator('[data-testid="blocked-executions"]')
  await expect(blockedRegion).not.toContainText(`正常执行60 ${stamp}`)
  await expect(blockedRegion).not.toContainText(`临时未执行 ${stamp}`)

  await expect(page.locator('[data-testid="pending-execution-item"]')).toHaveCount(1)
  await expect(page.locator('[data-testid="pending-total"]')).toContainText(
    '当前阶段有 1 条待确认执行记录',
  )
  await expect(page.locator('[data-testid="recent-execution-item"]')).toHaveCount(4)

  const blockedApi = await data<any[]>(
    await request.get(
      `/api/v1/execution-records?snapshotPhaseId=${phaseId}&status=CONFIRMED&result=0&pageSize=50`,
    ),
  )
  expect(blockedApi.map((record) => record.id)).toEqual([zero.id])
})

test('阶段详情场景六：待确认总数来自分页元数据，列表最多显示 5 条并可进入记录详情', async ({ page, request }) => {
  const stamp = Date.now()
  const taskTitle = `待确认任务 ${stamp}`
  const phaseName = `待确认阶段 ${stamp}`
  const goal = await seedGoal(request, {
    title: `待确认目标 ${stamp}`,
    phases: [{ name: phaseName }],
    tasks: [{ title: taskTitle, phaseIndex: 0 }],
  })
  const phaseId = goal.phases[0]!.id
  const task = goal.tasks.get(taskTitle)
  await startPhase(request, phaseId)

  for (let day = 1; day <= 7; day += 1) {
    await scheduleRecord(request, task.id, `2026-12-0${day}`)
  }

  const pendingApi = await data<any[]>(
    await request.get(
      `/api/v1/execution-records?snapshotPhaseId=${phaseId}&status=PENDING&page=1&pageSize=5&sortBy=recordDate&sortOrder=desc`,
    ),
  )
  expect(pendingApi).toHaveLength(5)

  await gotoPhaseDetail(page, goal.goalId, phaseId, phaseName)

  await expect(page.locator('[data-testid="pending-total"]')).toContainText(
    '当前阶段有 7 条待确认执行记录',
  )
  const pendingItems = page.locator('[data-testid="pending-execution-item"]')
  await expect(pendingItems).toHaveCount(5)
  await expect(pendingItems.first()).toContainText('2026年12月7日')

  await pendingItems.first().getByRole('link', { name: '查看执行记录' }).click()
  await expect(page).toHaveURL(new RegExp(`/records/${pendingApi[0]!.id}$`))
  await expect(page.locator('h1.page-title')).toHaveText(taskTitle)
})

test('阶段详情场景七：P 与 T 失败隔离且可独立重试', async ({ page, request }) => {
  const stamp = Date.now()
  const phaseName = `失败隔离阶段 ${stamp}`
  const taskTitle = `失败隔离任务 ${stamp}`
  const goal = await seedGoal(request, {
    title: `失败隔离目标 ${stamp}`,
    phases: [{ name: phaseName }],
    tasks: [{ title: taskTitle, phaseIndex: 0 }],
  })
  const phaseId = goal.phases[0]!.id
  const task = goal.tasks.get(taskTitle)
  await startPhase(request, phaseId)
  await scheduleAndConfirm(request, task.id, '2026-12-15', 60, {
    actualContent: `隔离记录 ${stamp}`,
  })

  let failPhase = true
  let failTasks = true
  const phasePredicate = (url: URL) => url.pathname === `/api/v1/phases/${phaseId}`
  const tasksPredicate = (url: URL) =>
    url.pathname === '/api/v1/tasks' && url.searchParams.get('phaseId') === phaseId
  await page.route(phasePredicate, async (route) => {
    if (failPhase) await fulfillError(route, 500, '阶段主数据模拟失败')
    else await route.continue()
  })
  await page.route(tasksPredicate, async (route) => {
    if (failTasks) await fulfillError(route, 500, '任务摘要模拟失败')
    else await route.continue()
  })

  // P 失败：整页错误，不展示阶段主体。
  await page.goto(`/goals/${goal.goalId}/phases/${phaseId}`)
  await expect(page.locator('.error-block')).toContainText('阶段详情加载失败')
  await expect(page.locator('.error-block')).toContainText('阶段主数据模拟失败')
  await expect(page.locator('h1.page-title')).toHaveCount(0)
  await expect(page.getByText('请求编号：req-e2e-failure')).toBeVisible()
  await expect(page.getByRole('link', { name: '返回目标列表' }).last()).toBeVisible()

  // P 重试成功；T 仍失败，但阶段主体、任务列表与 R 正常显示。
  failPhase = false
  await page.locator('.error-block').getByRole('button', { name: '重试' }).click()
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(phaseName)
  await expect(page.locator('[data-testid="phase-task-row"]')).toHaveCount(1)
  await expect(page.locator('[data-testid="task-execution-summary"]')).toContainText(
    '任务摘要模拟失败',
  )
  await expect(page.locator('[data-testid="task-summary-latest"]')).toHaveText('暂不可用')
  await expect(page.locator('[data-testid="recent-execution-item"]')).toHaveCount(1)
  await expect(page.locator('[data-testid="recent-execution-item"]')).toContainText(
    `隔离记录 ${stamp}`,
  )

  // 仅 T 重试：只重新请求 T。
  const requests = trackApiRequests(page)
  failTasks = false
  await page
    .locator('[data-testid="task-execution-summary"]')
    .getByRole('button', { name: '重试' })
    .click()
  await expect(page.locator('[data-testid="task-execution-summary"] .error-block')).toHaveCount(0)
  await expect(page.locator('[data-testid="task-summary-latest"]')).toContainText(
    '2026年12月15日 · 60%',
  )
  await page.waitForTimeout(300)
  expect(requests.length).toBeGreaterThan(0)
  expect(requests.every((url) => url.startsWith('/api/v1/tasks?'))).toBe(true)
})

test('阶段详情场景七：三个执行记录区块失败隔离、待确认数量不误报 0 且可独立重试', async ({ page, request }) => {
  const stamp = Date.now()
  const phaseName = `区块隔离阶段 ${stamp}`
  const taskTitle = `区块隔离任务 ${stamp}`
  const goal = await seedGoal(request, {
    title: `区块隔离目标 ${stamp}`,
    phases: [{ name: phaseName }],
    tasks: [{ title: taskTitle, phaseIndex: 0 }],
  })
  const phaseId = goal.phases[0]!.id
  const task = goal.tasks.get(taskTitle)
  await startPhase(request, phaseId)
  await scheduleAndConfirm(request, task.id, '2026-12-01', 0, {
    blocker: `区块阻塞 ${stamp}`,
  })
  await scheduleAndConfirm(request, task.id, '2026-12-02', 60, {
    actualContent: `区块正常 ${stamp}`,
  })
  await scheduleRecord(request, task.id, '2026-12-03')

  const flags = { recent: true, blocked: true, pending: true }
  const messages = {
    recent: '最近行动模拟失败',
    blocked: '受阻记录模拟失败',
    pending: '待确认模拟失败',
  }
  await page.route(
    (url) => url.pathname === '/api/v1/execution-records',
    async (route) => {
      const url = new URL(route.request().url())
      const status = url.searchParams.get('status')
      const result = url.searchParams.get('result')
      const kind =
        status === 'PENDING' ? 'pending' : status === 'CONFIRMED' && result === '0' ? 'blocked' : 'recent'
      if (flags[kind]) await fulfillError(route, 500, messages[kind])
      else await route.continue()
    },
  )

  await page.goto(`/goals/${goal.goalId}/phases/${phaseId}`)
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(phaseName)
  await expect(page.locator('[data-testid="recent-executions"]')).toContainText('最近行动记录加载失败')
  await expect(page.locator('[data-testid="recent-executions"]')).toContainText(messages.recent)
  await expect(page.locator('[data-testid="blocked-executions"]')).toContainText('最近受阻记录加载失败')
  await expect(page.locator('[data-testid="blocked-executions"]')).toContainText(messages.blocked)
  await expect(page.locator('[data-testid="pending-executions"]')).toContainText('待确认执行记录加载失败')
  await expect(page.locator('[data-testid="pending-total"]')).toHaveText('待确认数量暂不可用')
  // 未失败的 T 摘要与任务列表保持正常。
  await expect(page.locator('[data-testid="task-execution-summary"] .error-block')).toHaveCount(0)
  await expect(page.locator('[data-testid="task-summary-latest"]')).toContainText('2026年12月3日')
  await expect(page.locator('[data-testid="phase-task-row"]')).toHaveCount(1)

  // 仅重试最近行动。
  const requests = trackApiRequests(page)
  flags.recent = false
  await page
    .locator('[data-testid="recent-executions"]')
    .getByRole('button', { name: '重试' })
    .click()
  await expect(page.locator('[data-testid="recent-execution-item"]')).toHaveCount(3)
  await expect(page.locator('[data-testid="blocked-executions"]')).toContainText('最近受阻记录加载失败')
  await expect(page.locator('[data-testid="pending-total"]')).toHaveText('待确认数量暂不可用')
  await page.waitForTimeout(300)
  expect(requests.length).toBeGreaterThan(0)
  expect(
    requests.every(
      (url) =>
        url.startsWith('/api/v1/execution-records?') &&
        url.includes(`snapshotPhaseId=${phaseId}`) &&
        !url.includes('status='),
    ),
  ).toBe(true)

  // 仅重试受阻记录。
  requests.length = 0
  flags.blocked = false
  await page
    .locator('[data-testid="blocked-executions"]')
    .getByRole('button', { name: '重试' })
    .click()
  await expect(page.locator('[data-testid="blocked-execution-item"]')).toHaveCount(1)
  await expect(page.locator('[data-testid="blocked-execution-item"]')).toContainText(
    `区块阻塞 ${stamp}`,
  )
  await expect(page.locator('[data-testid="pending-total"]')).toHaveText('待确认数量暂不可用')
  await page.waitForTimeout(300)
  expect(requests.length).toBeGreaterThan(0)
  expect(
    requests.every(
      (url) =>
        url.startsWith('/api/v1/execution-records?') &&
        url.includes('status=CONFIRMED') &&
        url.includes('result=0'),
    ),
  ).toBe(true)

  // 仅重试待确认记录。
  requests.length = 0
  flags.pending = false
  await page
    .locator('[data-testid="pending-executions"]')
    .getByRole('button', { name: '重试' })
    .click()
  await expect(page.locator('[data-testid="pending-total"]')).toContainText(
    '当前阶段有 1 条待确认执行记录',
  )
  await expect(page.locator('[data-testid="pending-execution-item"]')).toHaveCount(1)
  await page.waitForTimeout(300)
  expect(requests.length).toBeGreaterThan(0)
  expect(
    requests.every(
      (url) => url.startsWith('/api/v1/execution-records?') && url.includes('status=PENDING'),
    ),
  ).toBe(true)
})

test('阶段详情场景八：URL goalId 与阶段真实所属目标不一致时自动纠正', async ({ page, request }) => {
  const stamp = Date.now()
  const phaseName = `纠正阶段 ${stamp}`
  const taskTitle = `纠正任务 ${stamp}`
  const goal = await seedGoal(request, {
    title: `纠正目标 ${stamp}`,
    phases: [{ name: phaseName }],
    tasks: [{ title: taskTitle, phaseIndex: 0 }],
  })
  const phaseId = goal.phases[0]!.id
  const wrongGoalId = `wrong-goal-${stamp}`

  await page.goto(`/goals/${wrongGoalId}/phases/${phaseId}`)
  await expect(page).toHaveURL(new RegExp(`/goals/${goal.goalId}/phases/${phaseId}$`))
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(phaseName)
  await expect(page.locator('.loading-block')).toHaveCount(0)
  await expect(page.locator('.error-block')).toHaveCount(0)
  await expect(page.locator(`a[href="/goals/${goal.goalId}"]`).first()).toBeVisible()
  await expect(page.locator(`a[href*="${wrongGoalId}"]`)).toHaveCount(0)
  await expect(page.locator('[data-testid="phase-task-row"]')).toContainText(taskTitle)
})

test('阶段详情场景九：快速切换阶段时旧请求延迟返回不覆盖新阶段', async ({ page, request }) => {
  const stamp = Date.now()
  const goalTitle = `竞态目标 ${stamp}`
  const phaseAName = `竞态阶段A ${stamp}`
  const phaseBName = `竞态阶段B ${stamp}`
  const taskATitle = `竞态任务A ${stamp}`
  const taskBTitle = `竞态任务B ${stamp}`
  const goal = await seedGoal(request, {
    title: goalTitle,
    phases: [{ name: phaseAName }, { name: phaseBName }],
    tasks: [
      { title: taskATitle, phaseIndex: 0 },
      { title: taskBTitle, phaseIndex: 1 },
    ],
  })
  const phaseA = goal.phases[0]!
  const phaseB = goal.phases[1]!
  const taskA = goal.tasks.get(taskATitle)
  const taskB = goal.tasks.get(taskBTitle)
  await startPhase(request, phaseA.id)
  await scheduleAndConfirm(request, taskA.id, '2026-12-05', 60, {
    actualContent: `阶段A记录 ${stamp}`,
  })
  // 通过正式流程完成阶段 A 验收并开始阶段 B，使阶段 B 可以创建执行记录。
  await startTask(request, taskA.id)
  await completeTask(request, taskA.id)
  await acceptPhase(request, phaseA.id, 'PASS', '阶段A完成')
  await startPhase(request, phaseB.id)
  await scheduleAndConfirm(request, taskB.id, '2026-12-06', 100, {
    actualContent: `阶段B记录 ${stamp}`,
  })

  // 延迟阶段 A 的 P / T / R 请求，模拟旧响应晚于阶段 B 返回。
  await page.route(
    (url) => url.pathname === `/api/v1/phases/${phaseA.id}`,
    async (route) => {
      await new Promise((resolve) => setTimeout(resolve, 1500))
      await route.continue().catch(() => {})
    },
  )
  await page.route(
    (url) =>
      url.pathname === '/api/v1/tasks' && url.searchParams.get('phaseId') === phaseA.id,
    async (route) => {
      await new Promise((resolve) => setTimeout(resolve, 1500))
      await route.continue().catch(() => {})
    },
  )
  await page.route(
    (url) =>
      url.pathname === '/api/v1/execution-records' &&
      url.searchParams.get('snapshotPhaseId') === phaseA.id,
    async (route) => {
      await new Promise((resolve) => setTimeout(resolve, 1500))
      await route.continue().catch(() => {})
    },
  )

  await page.goto(`/goals/${goal.goalId}`)
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(goalTitle)

  await page.locator(`a[href="/goals/${goal.goalId}/phases/${phaseA.id}"]`).first().click()
  await expect(page).toHaveURL(new RegExp(`/goals/${goal.goalId}/phases/${phaseA.id}$`))
  await expect(page.locator('.loading-block').first()).toBeVisible()

  // 在阶段 A 请求尚未返回时返回目标页并打开阶段 B。
  await page.goBack()
  await expect(page).toHaveURL(new RegExp(`/goals/${goal.goalId}$`))
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(goalTitle)
  await page.locator(`a[href="/goals/${goal.goalId}/phases/${phaseB.id}"]`).first().click()
  await expect(page).toHaveURL(new RegExp(`/goals/${goal.goalId}/phases/${phaseB.id}$`))
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(phaseBName)
  await expect(page.locator('.loading-block')).toHaveCount(0)

  // 等待阶段 A 的延迟请求返回后，页面仍只展示阶段 B，且没有错误覆盖。
  await page.waitForTimeout(2200)
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(phaseBName)
  await expect(page.getByText(phaseAName)).toHaveCount(0)
  await expect(page.locator('.error-block')).toHaveCount(0)
  await expect(page.locator('[data-testid="phase-task-row"]')).toHaveCount(1)
  await expect(page.locator('[data-testid="phase-task-row"]')).toContainText(taskBTitle)
  await expect(page.locator('[data-testid="recent-execution-item"]')).toHaveCount(1)
  await expect(page.locator('[data-testid="recent-execution-item"]')).toContainText(
    `阶段B记录 ${stamp}`,
  )
  await expect(page.locator('[data-testid="phase-execution-overview"]')).not.toContainText(
    `阶段A记录 ${stamp}`,
  )
})

test('阶段详情场景十：已移出正式计划的阶段不能执行生命周期或验收操作', async ({ page, request }) => {
  const stamp = Date.now()
  const phaseAName = `移出阶段 ${stamp}`
  const phaseBName = `保留阶段 ${stamp}`
  const taskTitle = `移出任务 ${stamp}`
  const goal = await seedGoal(request, {
    title: `移出目标 ${stamp}`,
    phases: [{ name: phaseAName }, { name: phaseBName }],
    tasks: [{ title: taskTitle, phaseIndex: 0 }],
  })
  const phaseA = goal.phases[0]!
  const task = goal.tasks.get(taskTitle)
  await startPhase(request, phaseA.id)
  await scheduleAndConfirm(request, task.id, '2026-12-08', 60, {
    actualContent: `移出前记录 ${stamp}`,
  })
  await removePhaseFromPlan(request, goal.goalId, phaseA.id)

  await gotoPhaseDetail(page, goal.goalId, phaseA.id, phaseAName)

  await expect(
    page.locator('.phase-header .badge-row').getByText('已移出当前计划', { exact: true }),
  ).toBeVisible()
  await expect(page.locator('[data-testid="phase-removed-notice"]')).toContainText(
    '已经移出当前正式计划，不能继续执行生命周期或阶段验收操作',
  )
  await expect(page.getByRole('button', { name: '开始阶段' })).toHaveCount(0)
  await expect(page.getByRole('button', { name: '暂停阶段' })).toHaveCount(0)
  await expect(page.getByRole('button', { name: '恢复阶段' })).toHaveCount(0)
  await expect(page.getByRole('button', { name: '执行阶段验收' })).toHaveCount(0)
  await expect(page.getByRole('button', { name: '通过正式计划重新打开' })).toHaveCount(0)
  await expect(page.getByRole('button', { name: '软删除阶段' })).toBeVisible()

  // 任务列表与历史执行事实仍然可查看。
  await expect(page.locator('[data-testid="phase-task-row"]')).toHaveCount(1)
  await expect(page.locator('[data-testid="phase-task-row"]')).toContainText(taskTitle)
  await expect(
    page.locator('[data-testid="phase-task-row"]').getByText('已移出当前计划', { exact: true }),
  ).toBeVisible()
  await expect(page.locator('[data-testid="task-stats"]')).toHaveText('当前没有有效任务')
  await expect(page.locator('[data-testid="recent-execution-item"]')).toHaveCount(1)
  await expect(page.locator('[data-testid="recent-execution-item"]')).toContainText(
    `移出前记录 ${stamp}`,
  )
})

test('阶段详情场景十一：阶段验收 FAIL 原因必填、PASS 保留历史、重新打开进入 Working Plan', async ({ page, request }) => {
  const stamp = Date.now()
  const phaseName = `验收阶段 ${stamp}`
  const taskTitle = `验收任务 ${stamp}`
  const goal = await seedGoal(request, {
    title: `验收目标 ${stamp}`,
    phases: [{ name: phaseName }],
    tasks: [{ title: taskTitle, phaseIndex: 0 }],
  })
  const phaseId = goal.phases[0]!.id
  const task = goal.tasks.get(taskTitle)
  await startPhase(request, phaseId)
  await startTask(request, task.id)
  await completeTask(request, task.id)

  await gotoPhaseDetail(page, goal.goalId, phaseId, phaseName)
  await expect(page.locator('.phase-header .badge-row').getByText('待验收', { exact: true })).toBeVisible()
  await page.getByRole('button', { name: '执行阶段验收' }).click()

  const dialog = page.getByRole('dialog', { name: new RegExp(`阶段验收 · ${phaseName}`) })
  await expect(dialog).toBeVisible()

  // FAIL 必须填写原因。
  await dialog.getByText('FAIL · 未通过', { exact: true }).click()
  await dialog.getByRole('button', { name: '记录验收结论' }).click()
  await expect(dialog.getByText('未通过时必须说明原因或后续调整方向。')).toBeVisible()
  await dialog.getByLabel(/验收说明/).fill(`未达到验收标准 ${stamp}`)
  await dialog.getByRole('button', { name: '记录验收结论' }).click()
  await expect(dialog).toHaveCount(0)
  await expect(page.getByText('阶段验收已记录：未通过').first()).toBeVisible()

  const history = page.locator('.acceptance-history')
  await expect(history).toHaveCount(1)
  await expect(history.first()).toContainText('FAIL')
  await expect(history.first()).toContainText(`未通过原因：未达到验收标准 ${stamp}`)
  await expect(page.getByRole('button', { name: '暂停阶段' })).toBeVisible()

  // 补充新任务并完成，使阶段按既有规则再次进入待验收。
  const added = await addTaskToPhase(request, goal.goalId, phaseId, `补充任务 ${stamp}`)
  await startTask(request, added.id)
  await completeTask(request, added.id)
  await page.reload()
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(phaseName)
  await expect(page.locator('.loading-block')).toHaveCount(0)
  await page.getByRole('button', { name: '执行阶段验收' }).click()

  const passDialog = page.getByRole('dialog', { name: new RegExp(`阶段验收 · ${phaseName}`) })
  await expect(passDialog).toBeVisible()
  await passDialog.getByText('PASS · 通过', { exact: true }).click()
  await passDialog.getByLabel(/验收说明/).fill(`验收通过说明 ${stamp}`)
  await passDialog.getByLabel(/验收证据/).fill(`验收证据一 ${stamp}`)
  await passDialog.getByRole('button', { name: '记录验收结论' }).click()
  await expect(passDialog).toHaveCount(0)
  await expect(page.getByText('阶段验收已记录：通过').first()).toBeVisible()

  // 历史记录保留：最新 PASS 带验收说明，原 FAIL 记录未被覆盖。
  await expect(history).toHaveCount(2)
  await expect(history.nth(0)).toContainText('PASS')
  await expect(history.nth(0)).toContainText(`验收说明：验收通过说明 ${stamp}`)
  await expect(history.nth(1)).toContainText('FAIL')
  await expect(history.nth(1)).toContainText(`未通过原因：未达到验收标准 ${stamp}`)
  await expect(history.nth(1)).toContainText('验收版本')

  // ACCEPTED 不能通过普通按钮重新开始，只能进入 Working Plan 发起重新打开。
  await expect(page.locator('.phase-header .badge-row').getByText('已验收', { exact: true })).toBeVisible()
  await expect(page.getByRole('button', { name: '开始阶段' })).toHaveCount(0)
  await expect(page.getByRole('button', { name: '执行阶段验收' })).toHaveCount(0)
  const reopenButton = page.getByRole('button', { name: '通过正式计划重新打开' })
  await expect(reopenButton).toBeVisible()
  await reopenButton.click()
  await expect(page).toHaveURL(new RegExp(`/goals/${goal.goalId}/plan\\?reopen=${phaseId}$`))
})

test('阶段详情场景十二：软删除确认文案准确、跳转正确且历史事实保留', async ({ page, request }) => {
  const stamp = Date.now()
  const phaseName = `软删除阶段 ${stamp}`
  const taskTitle = `软删除任务 ${stamp}`
  const goal = await seedGoal(request, {
    title: `软删除目标 ${stamp}`,
    phases: [{ name: phaseName }],
    tasks: [{ title: taskTitle, phaseIndex: 0 }],
  })
  const phaseId = goal.phases[0]!.id
  const task = goal.tasks.get(taskTitle)
  await startPhase(request, phaseId)
  const record = await scheduleAndConfirm(request, task.id, '2026-12-09', 60, {
    actualContent: `删除前事实 ${stamp}`,
  })

  await gotoPhaseDetail(page, goal.goalId, phaseId, phaseName)
  await page.getByRole('button', { name: '软删除阶段' }).click()

  const dialog = page.getByRole('dialog', { name: '软删除这个阶段？' })
  await expect(dialog).toBeVisible()
  await expect(dialog).toContainText(`将软删除阶段「${phaseName}」。`)
  await expect(dialog).toContainText('只设置 deletedAt')
  await expect(dialog).toContainText('不会删除 Task、执行记录或验收历史')
  await expect(dialog).toContainText('当前界面尚未提供已删除阶段恢复入口。')
  await dialog.getByRole('button', { name: '软删除阶段' }).click()

  await expect(page).toHaveURL(new RegExp(`/goals/${goal.goalId}$`))
  await expect(
    page
      .getByText(
        '阶段已软删除。历史任务、执行事实和验收记录仍然保留。当前界面尚未提供已删除阶段恢复入口。',
      )
      .first(),
  ).toBeVisible()
  await expect(page.getByRole('button', { name: '恢复阶段' })).toHaveCount(0)

  // 历史事实没有被删除：执行记录仍可按快照查询，任务仍存在，阶段主数据按既有规则 404。
  const records = await data<any[]>(
    await request.get(`/api/v1/execution-records?snapshotPhaseId=${phaseId}&pageSize=50`),
  )
  expect(records.map((item) => item.id)).toEqual([record.id])
  expect(records[0].actualContent).toBe(`删除前事实 ${stamp}`)
  const taskResponse = await request.get(`/api/v1/tasks/${task.id}`)
  expect(taskResponse.ok()).toBeTruthy()
  const phaseResponse = await request.get(`/api/v1/phases/${phaseId}`)
  expect(phaseResponse.status()).toBe(404)
})

test('阶段详情五视口检查：无横向溢出、长文本换行、按钮可达、验收弹窗可滚动', async ({ page, request }) => {
  const stamp = Date.now()
  const longPhaseName = `阶段${'阶'.repeat(120)} ${stamp}`
  const longTaskTitle = `任务${'任'.repeat(160)} ${stamp}`
  const longBlocker = `阻塞原因${stamp}${'堵'.repeat(300)}`
  const longActual = `执行成果${stamp}${'果'.repeat(300)}`
  const longCriteria = Array.from({ length: 8 }, (_, index) => `验收标准 ${index + 1} ${'准'.repeat(80)}`)
  const goal = await seedGoal(request, {
    title: `视口目标 ${stamp}`,
    phases: [
      {
        name: longPhaseName,
        description: `阶段描述 ${'述'.repeat(260)}`,
        expectedResult: `阶段预期成果 ${'果'.repeat(260)}`,
        acceptanceCriteria: longCriteria,
        requiredEvidence: [`必需证据 ${'证'.repeat(120)}`],
      },
    ],
    tasks: [{ title: longTaskTitle, phaseIndex: 0 }],
  })
  const phaseId = goal.phases[0]!.id
  const task = goal.tasks.get(longTaskTitle)
  await startPhase(request, phaseId)
  await scheduleAndConfirm(request, task.id, '2026-12-01', 0, {
    actualContent: `尝试记录 ${stamp}`,
    blocker: longBlocker,
  })
  await scheduleAndConfirm(request, task.id, '2026-12-02', 60, {
    actualContent: longActual,
  })
  await scheduleRecord(request, task.id, '2026-12-03')
  await startTask(request, task.id)
  await completeTask(request, task.id)

  await gotoPhaseDetail(page, goal.goalId, phaseId, longPhaseName)
  await expect(page.locator('[data-testid="recent-execution-item"]')).toHaveCount(3)
  await expect(page.locator('[data-testid="blocked-execution-item"]')).toHaveCount(1)

  const viewports = [
    { width: 1440, height: 1000 },
    { width: 1024, height: 900 },
    { width: 768, height: 900 },
    { width: 390, height: 844 },
    { width: 375, height: 812 },
  ]

  for (const viewport of viewports) {
    await page.setViewportSize(viewport)
    await page.waitForTimeout(100)

    await expect
      .poll(async () =>
        page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1),
      )
      .toBe(true)

    // 长阶段标题、长任务标题与长 Blocker 均不产生横向溢出。
    await expect
      .poll(async () =>
        page.locator('h1.page-title').evaluate((el) => el.scrollWidth <= el.clientWidth + 1),
      )
      .toBe(true)
    await expect
      .poll(async () =>
        page
          .locator('[data-testid="phase-task-row"] .task-name')
          .evaluate((el) => el.scrollWidth <= el.clientWidth + 1),
      )
      .toBe(true)
    await expect
      .poll(async () =>
        page
          .locator('[data-testid="blocked-execution-item"] .item-text')
          .first()
          .evaluate((el) => el.scrollWidth <= el.clientWidth + 1),
      )
      .toBe(true)

    // 执行记录完整可读，操作按钮可见且达到最小可点击高度。
    await expect(page.locator('[data-testid="recent-execution-item"]')).toHaveCount(3)
    await expect(page.locator('[data-testid="recent-executions"]')).toContainText(
      `尝试记录 ${stamp}`,
    )
    const acceptButton = page.getByRole('button', { name: '执行阶段验收' })
    await acceptButton.scrollIntoViewIfNeeded()
    await expect(acceptButton).toBeVisible()
    const acceptBox = await acceptButton.boundingBox()
    expect(acceptBox?.height ?? 0).toBeGreaterThanOrEqual(44)

    // 验收弹窗在视口内展示且内容区可滚动，不产生横向溢出。
    await acceptButton.click()
    const dialog = page.getByRole('dialog', { name: new RegExp(`阶段验收 ·`) })
    await expect(dialog).toBeVisible()
    const panel = page.locator('.modal-panel')
    const panelBox = await panel.boundingBox()
    expect(panelBox).not.toBeNull()
    expect(panelBox!.x).toBeGreaterThanOrEqual(-1)
    expect(panelBox!.y).toBeGreaterThanOrEqual(-1)
    expect(panelBox!.x + panelBox!.width).toBeLessThanOrEqual(viewport.width + 1)
    expect(panelBox!.y + panelBox!.height).toBeLessThanOrEqual(viewport.height + 1)
    await expect
      .poll(async () =>
        panel.evaluate((el) => el.scrollWidth <= el.clientWidth + 1),
      )
      .toBe(true)
    const bodyMetrics = await page.locator('.modal-body').evaluate((el) => {
      const style = window.getComputedStyle(el)
      return {
        overflowY: style.overflowY,
        scrollHeight: el.scrollHeight,
        clientHeight: el.clientHeight,
      }
    })
    expect(['auto', 'scroll']).toContain(bodyMetrics.overflowY)
    if (viewport.width <= 390) {
      expect(bodyMetrics.scrollHeight).toBeGreaterThan(bodyMetrics.clientHeight)
      const scrolled = await page.locator('.modal-body').evaluate((el) => {
        el.scrollTop = el.scrollHeight
        return el.scrollTop
      })
      expect(scrolled).toBeGreaterThan(0)
    }
    await dialog.getByRole('button', { name: '取消' }).click()
    await expect(dialog).toHaveCount(0)
  }
})

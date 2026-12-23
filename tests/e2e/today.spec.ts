import { expect, test, type APIRequestContext, type Page } from '@playwright/test'

async function data<T = any>(response: any): Promise<T> {
  const body = await response.json()
  expect(response.ok(), JSON.stringify(body)).toBeTruthy()
  expect(body.success).toBe(true)
  return body.data as T
}

function isoDateInHongKong(offsetDays = 0): string {
  const base = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Hong_Kong' }).format(new Date())
  const date = new Date(`${base}T00:00:00.000Z`)
  date.setUTCDate(date.getUTCDate() + offsetDays)
  return date.toISOString().slice(0, 10)
}

interface SeedPhaseInput {
  name: string
}

interface SeedTaskInput {
  title: string
  phaseIndex?: number | null
  completionCriteria?: string[]
}

interface SeedGoalInput {
  title: string
  phases?: SeedPhaseInput[]
  tasks?: SeedTaskInput[]
}

async function seedGoal(request: APIRequestContext, input: SeedGoalInput) {
  const created = await data<any>(
    await request.post('/api/v1/goals', {
      data: {
        title: input.title,
        description: 'Today 端到端验证',
        expectedResult: '验证 Today 的分组、上下文、完成标准与跳转',
        completionCriteria: ['完成 Today 端到端验证'],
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
    completionCriteria: task.completionCriteria ?? [`${task.title}完成标准`],
    execution30: '完成最小行动',
    execution60: '达到正常标准',
    execution100: '完成拓展标准',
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
        changeReason: '建立 Today 端到端验证计划',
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
    tasks.set(
      definition.title,
      officialPlan.tasks.find((task: any) => task.title === definition.title),
    )
  }
  return { goalId, phases: officialPhases, tasks }
}

async function startPhase(request: APIRequestContext, phaseId: string) {
  return data(await request.post(`/api/v1/phases/${phaseId}/actions`, { data: { action: 'START' } }))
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

async function setTaskPriority(
  request: APIRequestContext,
  taskId: string,
  priority: 'HIGH' | 'MEDIUM' | 'LOW',
) {
  return data(
    await request.patch(`/api/v1/tasks/${taskId}/runtime`, { data: { priority } }),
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
        'Idempotency-Key': `today-e2e-${Date.now()}-${Math.random().toString(36).slice(2)}`,
      },
    }),
  )
}

interface ConfirmOptions {
  blocker?: string
  actualContent?: string
  actualDate?: string
}

async function confirmExistingRecord(
  request: APIRequestContext,
  record: { id: string; plannedDate: string },
  result: 0 | 30 | 60 | 100 | 'NOT_EXECUTED',
  options: ConfirmOptions = {},
) {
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
          actualDate: options.actualDate ?? record.plannedDate,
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

function todayRow(page: Page, recordId: string) {
  return page.locator(`[data-testid="today-record"][data-record-id="${recordId}"]`)
}

function goalRows(page: Page, goalId: string) {
  return page.locator(`[data-testid="today-record"][data-goal-id="${goalId}"]`)
}

function taskRows(page: Page, taskId: string) {
  return page.locator(`[data-testid="today-record"][data-task-id="${taskId}"]`)
}

test('Today 三组分组、五种结果、真实上下文与对象跳转、单条确认', async ({ page, request }) => {
  const stamp = Date.now()
  const today = isoDateInHongKong(0)
  const goalTitle = `Today 上下文目标 ${stamp}`
  const names = {
    pending: `待确认任务 ${stamp}`,
    blocked: `受阻任务 ${stamp}`,
    thirty: `三成任务 ${stamp}`,
    sixty: `六成任务 ${stamp}`,
    hundred: `全部任务 ${stamp}`,
    notExecuted: `未执行任务 ${stamp}`,
  }
  const phaseAName = `今日阶段甲 ${stamp}`
  const phaseBName = `今日阶段乙 ${stamp}`
  const oldPendingCriteria = `初始快照标准 ${stamp}`
  const newPendingCriteria = [`新的当前标准 ${stamp}`, '第二条当前标准']
  const blockedCriteria = `记录时受阻标准 ${stamp}`
  const blockedBlocker = `外部依赖未返回 ${stamp}`
  const thirtyCriteria = `记录时 30% 标准 ${stamp}`
  const sixtyCriteria = `记录时 60% 标准 ${stamp}`
  const changedSixtyCriteria = `后来被改写的当前标准 ${stamp}`
  const hundredCriteria = `记录时 100% 标准 ${stamp}`
  const notExecutedCriteria = `记录时未执行标准 ${stamp}`
  const hundredContent = `完成全部练习 ${stamp}`

  const goal = await seedGoal(request, {
    title: goalTitle,
    // 第二阶段尚未验收通过前不能 START；先把任务都安排在第一阶段，确认后再移入第二阶段。
    phases: [{ name: phaseAName }, { name: phaseBName }],
    tasks: [
      { title: names.pending, phaseIndex: 0, completionCriteria: [oldPendingCriteria] },
      { title: names.blocked, phaseIndex: 0, completionCriteria: [blockedCriteria] },
      { title: names.thirty, phaseIndex: null, completionCriteria: [thirtyCriteria] },
      { title: names.sixty, phaseIndex: 0, completionCriteria: [sixtyCriteria] },
      { title: names.hundred, phaseIndex: 0, completionCriteria: [hundredCriteria] },
      { title: names.notExecuted, phaseIndex: 0, completionCriteria: [notExecutedCriteria] },
    ],
  })
  const [phaseA, phaseB] = goal.phases
  expect(phaseA && phaseB, '应创建两个阶段').toBeTruthy()
  const taskFor = (title: string) => goal.tasks.get(title)
  for (const name of Object.values(names)) {
    expect(taskFor(name), `任务 ${name} 应存在`).toBeTruthy()
  }
  await startPhase(request, phaseA!.id)

  // 00:00 + HIGH：确保在共享 E2E 数据中也是今天最早的待确认焦点。
  const pendingRecord = await scheduleRecord(request, taskFor(names.pending).id, today, '00:00')
  await setTaskPriority(request, taskFor(names.pending).id, 'HIGH')
  const blockedRecord = await scheduleRecord(request, taskFor(names.blocked).id, today, '09:10')
  const thirtyRecord = await scheduleRecord(request, taskFor(names.thirty).id, today, '09:20')
  const sixtyRecord = await scheduleRecord(request, taskFor(names.sixty).id, today, '09:30')
  const hundredRecord = await scheduleRecord(request, taskFor(names.hundred).id, today, '09:40')
  const notExecutedRecord = await scheduleRecord(request, taskFor(names.notExecuted).id, today, '09:50')

  await confirmExistingRecord(request, blockedRecord, 0, { blocker: blockedBlocker })
  await confirmExistingRecord(request, thirtyRecord, 30)
  await confirmExistingRecord(request, sixtyRecord, 60)
  await confirmExistingRecord(request, hundredRecord, 100, { actualContent: hundredContent })
  await confirmExistingRecord(request, notExecutedRecord, 'NOT_EXECUTED')

  // 修改当前任务定义，并把两条已有记录的任务正式移入已存在的第二个阶段：
  // 待确认行显示新标准，已确认行继续显示记录时快照，记录仍按任务当前阶段展示上下文。
  const updatedPlan = await commitPlan(
    request,
    goal.goalId,
    (plan) => {
      plan.tasks.find((item: any) => item.id === taskFor(names.pending).id).completionCriteria =
        newPendingCriteria
      plan.tasks.find((item: any) => item.id === taskFor(names.sixty).id).completionCriteria = [
        changedSixtyCriteria,
      ]
      plan.tasks.find((item: any) => item.id === taskFor(names.blocked).id).phaseId =
        phaseB!.id
      plan.tasks.find((item: any) => item.id === taskFor(names.hundred).id).phaseId =
        phaseB!.id
    },
    '更新完成标准并把两个任务移入第二阶段',
  )
  const officialPhaseB = updatedPlan.workingPlan.plan.phases.find(
    (phase: any) => phase.name === phaseBName,
  )
  const phaseBId = (officialPhaseB?.id ?? phaseB!.id) as string

  await page.goto('/today')
  await expect(page.getByLabel('选择要查看的日期')).toHaveValue(today)
  await expect(goalRows(page, goal.goalId)).toHaveCount(6)

  // 六个记录唯一，DOM 中无重复。
  const idsInDom = await goalRows(page, goal.goalId).evaluateAll((elements) =>
    elements.map((element) => element.getAttribute('data-record-id')),
  )
  expect(new Set(idsInDom).size).toBe(6)

  // 待确认 → 0% 受阻 → 其他已确认；NOT_EXECUTED 在其他已确认，不在 0% 受阻。
  await expect(
    page.locator(`[data-testid="today-pending-group"] [data-record-id="${pendingRecord.id}"]`),
  ).toHaveCount(1)
  await expect(
    page.locator(`[data-testid="today-blocked-group"] [data-record-id="${blockedRecord.id}"]`),
  ).toHaveCount(1)
  for (const record of [thirtyRecord, sixtyRecord, hundredRecord, notExecutedRecord]) {
    await expect(
      page.locator(`[data-testid="today-confirmed-group"] [data-record-id="${record.id}"]`),
    ).toHaveCount(1)
    await expect(
      page.locator(`[data-testid="today-blocked-group"] [data-record-id="${record.id}"]`),
    ).toHaveCount(0)
  }
  await expect(
    page.locator(`[data-testid="today-pending-group"] [data-record-id="${blockedRecord.id}"]`),
  ).toHaveCount(0)

  const pendingRow = todayRow(page, pendingRecord.id)
  await expect(pendingRow.getByTestId('today-result-badge')).toHaveText('待确认')
  await expect(pendingRow).toContainText('高优先级')
  await expect(pendingRow.getByTestId('today-task-link')).toHaveAttribute(
    'href',
    `/tasks/${taskFor(names.pending).id}`,
  )
  await expect(pendingRow.getByTestId('today-goal-link')).toHaveAttribute(
    'href',
    `/goals/${goal.goalId}`,
  )
  await expect(pendingRow.getByTestId('today-phase-link')).toHaveAttribute(
    'href',
    `/goals/${goal.goalId}/phases/${phaseA!.id}`,
  )
  await expect(pendingRow.getByTestId('today-record-criteria')).toContainText('当前完成标准')
  await expect(pendingRow.getByTestId('today-record-criteria')).toContainText(newPendingCriteria[0]!)
  await expect(pendingRow.getByTestId('today-record-criteria')).not.toContainText(oldPendingCriteria)
  await expect(pendingRow.getByTestId('today-batch-link')).toHaveAttribute(
    'href',
    `/records?taskId=${taskFor(names.pending).id}&batch=1`,
  )

  const blockedRow = todayRow(page, blockedRecord.id)
  await expect(blockedRow.getByTestId('today-result-badge')).toHaveText('0%')
  await expect(blockedRow.getByTestId('today-blocker')).toContainText(blockedBlocker)
  await expect(blockedRow.getByTestId('today-record-criteria')).toContainText('记录时完成标准')
  await expect(blockedRow.getByTestId('today-record-criteria')).toContainText(blockedCriteria)
  await expect(blockedRow.getByTestId('today-goal-link')).toHaveAttribute('href', `/goals/${goal.goalId}`)
  await expect(blockedRow.getByTestId('today-phase-link')).toHaveAttribute(
    'href',
    `/goals/${goal.goalId}/phases/${phaseBId}`,
  )
  await expect(blockedRow.getByTestId('today-confirm-button')).toHaveCount(0)
  await expect(
    blockedRow.getByRole('link', { name: /查看记录与反馈/ }),
  ).toHaveAttribute('href', `/records/${blockedRecord.id}`)

  const thirtyRow = todayRow(page, thirtyRecord.id)
  await expect(thirtyRow.getByTestId('today-result-badge')).toHaveText('30%')
  await expect(thirtyRow.getByTestId('today-phase-text')).toHaveText('无阶段')
  await expect(thirtyRow.getByTestId('today-phase-link')).toHaveCount(0)
  await expect(thirtyRow.getByTestId('today-goal-link')).toHaveAttribute('href', `/goals/${goal.goalId}`)
  await expect(thirtyRow.getByTestId('today-record-criteria')).toContainText('记录时完成标准')
  await expect(thirtyRow.getByTestId('today-record-criteria')).toContainText(thirtyCriteria)

  const sixtyRow = todayRow(page, sixtyRecord.id)
  await expect(sixtyRow.getByTestId('today-result-badge')).toHaveText('60%')
  await expect(sixtyRow.getByTestId('today-record-criteria')).toContainText('记录时完成标准')
  await expect(sixtyRow.getByTestId('today-record-criteria')).toContainText(sixtyCriteria)
  await expect(sixtyRow.getByTestId('today-record-criteria')).not.toContainText(changedSixtyCriteria)

  const hundredRow = todayRow(page, hundredRecord.id)
  await expect(hundredRow.getByTestId('today-result-badge')).toHaveText('100%')
  await expect(hundredRow.getByTestId('today-actual-content')).toContainText(hundredContent)
  await expect(hundredRow.getByTestId('today-phase-link')).toHaveAttribute(
    'href',
    `/goals/${goal.goalId}/phases/${phaseBId}`,
  )
  await expect(hundredRow).toContainText('中优先级')

  const notExecutedRow = todayRow(page, notExecutedRecord.id)
  await expect(notExecutedRow.getByTestId('today-result-badge')).toHaveText('未执行')
  await expect(notExecutedRow).toContainText('按计划日')
  await expect(notExecutedRow.getByTestId('today-record-criteria')).toContainText('记录时完成标准')
  await expect(notExecutedRow.getByTestId('today-record-criteria')).toContainText(notExecutedCriteria)

  // 当前行动卡：使用服务端 focusRecordId 定位，显示任务/目标/阶段与当前完成标准。
  const focus = page.getByTestId('today-focus-card')
  await expect(focus.getByTestId('today-focus-task-link')).toHaveText(names.pending)
  await expect(focus.getByTestId('today-focus-goal-link')).toHaveAttribute('href', `/goals/${goal.goalId}`)
  await expect(focus.getByTestId('today-focus-phase-link')).toHaveAttribute(
    'href',
    `/goals/${goal.goalId}/phases/${phaseA!.id}`,
  )
  await expect(focus.getByTestId('today-focus-criteria')).toContainText('当前完成标准')
  await expect(focus.getByTestId('today-focus-criteria')).toContainText(newPendingCriteria[0]!)
  await expect(focus.getByTestId('today-focus-confirm')).toBeVisible()

  // 侧栏：目标聚合收集两个阶段与无阶段（去重后仍保留全部事实）。
  const goalSummary = page.locator('[data-testid="today-goal-summary"]').filter({ hasText: goalTitle })
  await expect(goalSummary).toHaveCount(1)
  await expect(goalSummary.getByTestId('today-summary-goal-link')).toHaveAttribute(
    'href',
    `/goals/${goal.goalId}`,
  )
  await expect(goalSummary.getByTestId('today-summary-phase-link')).toHaveCount(2)
  await expect(
    goalSummary.locator('[data-testid="today-summary-phase-link"]', { hasText: phaseAName }),
  ).toHaveAttribute('href', `/goals/${goal.goalId}/phases/${phaseA!.id}`)
  await expect(
    goalSummary.locator('[data-testid="today-summary-phase-link"]', { hasText: phaseBName }),
  ).toHaveAttribute('href', `/goals/${goal.goalId}/phases/${phaseBId}`)
  await expect(goalSummary.getByTestId('today-summary-unphased')).toHaveText('无阶段')
  await expect(goalSummary).toContainText('6 条行动记录')

  const blockedSidebarItem = page
    .locator('[data-testid="today-blocked-sidebar-item"]')
    .filter({ hasText: names.blocked })
  await expect(blockedSidebarItem).toHaveCount(1)
  await expect(blockedSidebarItem.getByTestId('today-blocked-task-link')).toHaveAttribute(
    'href',
    `/tasks/${taskFor(names.blocked).id}`,
  )
  await expect(blockedSidebarItem.getByTestId('today-blocked-record-link')).toHaveAttribute(
    'href',
    `/records/${blockedRecord.id}`,
  )
  await expect(blockedSidebarItem).toContainText(blockedBlocker)

  // 对象跳转：阶段 → 目标 → 任务，并返回 Today。
  await pendingRow.getByTestId('today-phase-link').click()
  await expect(page).toHaveURL(new RegExp(`/goals/${goal.goalId}/phases/${phaseA!.id}$`))
  await expect(page.getByRole('heading', { level: 1 })).toContainText(phaseAName)
  await page.goBack()
  await expect(goalRows(page, goal.goalId)).toHaveCount(6)

  await todayRow(page, pendingRecord.id).getByTestId('today-goal-link').click()
  await expect(page).toHaveURL(new RegExp(`/goals/${goal.goalId}$`))
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(goalTitle)
  await page.goBack()
  await expect(goalRows(page, goal.goalId)).toHaveCount(6)

  await todayRow(page, pendingRecord.id).getByTestId('today-task-link').click()
  await expect(page).toHaveURL(new RegExp(`/tasks/${taskFor(names.pending).id}$`))
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(names.pending)
  await page.goBack()
  await expect(todayRow(page, pendingRecord.id)).toBeVisible()

  // Today → 单条确认：弹窗提交后，Pending 行进入已确认组，标准切换为记录时快照。
  await todayRow(page, pendingRecord.id).getByTestId('today-confirm-button').click()
  const confirmDialog = page.getByRole('dialog', {
    name: new RegExp(`确认「${names.pending}」的执行结果`),
  })
  await expect(confirmDialog).toBeVisible()
  await confirmDialog.getByText('60% · 正常执行', { exact: true }).click()
  await confirmDialog.locator('#confirm-actual-date').fill(today)
  await confirmDialog.getByLabel(/实际成果描述/).fill(`页面确认的实际成果 ${stamp}`)
  await confirmDialog.getByRole('button', { name: '确认执行结果', exact: true }).click()
  await expect(page.getByText(/执行结果已确认并作为事实保存/).first()).toBeVisible()
  await expect(confirmDialog).toBeHidden()

  const confirmedPendingRow = todayRow(page, pendingRecord.id)
  await expect(confirmedPendingRow).toHaveAttribute('data-group', 'confirmed')
  await expect(confirmedPendingRow.getByTestId('today-result-badge')).toHaveText('60%')
  await expect(confirmedPendingRow.getByTestId('today-actual-content')).toContainText(
    `页面确认的实际成果 ${stamp}`,
  )
  await expect(confirmedPendingRow.getByTestId('today-record-criteria')).toContainText('记录时完成标准')
  await expect(confirmedPendingRow.getByTestId('today-record-criteria')).toContainText(oldPendingCriteria)
  await expect(
    page.locator(`[data-testid="today-pending-group"] [data-record-id="${pendingRecord.id}"]`),
  ).toHaveCount(0)
  await expect(
    page.locator(`[data-testid="today-confirmed-group"] [data-record-id="${pendingRecord.id}"]`),
  ).toHaveCount(1)
  await expect(goalRows(page, goal.goalId)).toHaveCount(6)

  await page.reload()
  await expect(goalRows(page, goal.goalId)).toHaveCount(6)
  await expect(todayRow(page, pendingRecord.id)).toHaveAttribute('data-group', 'confirmed')
  await expect(todayRow(page, pendingRecord.id).getByTestId('today-result-badge')).toHaveText('60%')
})

test('Today → Records 同任务跨日期批量确认，actualDate 跨日按 recordDate 归属', async ({ page, request }) => {
  const stamp = Date.now()
  const today = isoDateInHongKong(0)
  const yesterday = isoDateInHongKong(-1)
  const goalTitle = `Today 批量目标 ${stamp}`
  const taskTitle = `批量确认任务 ${stamp}`
  const criterion = `批量确认快照标准 ${stamp}`

  const goal = await seedGoal(request, {
    title: goalTitle,
    tasks: [{ title: taskTitle, phaseIndex: null, completionCriteria: [criterion] }],
  })
  const taskId = goal.tasks.get(taskTitle).id as string

  // 同一任务在昨天与今天各有一条 PENDING 记录。
  const recordToday = await scheduleRecord(request, taskId, today, '09:00')
  const recordYesterday = await scheduleRecord(request, taskId, yesterday, '09:00')
  expect(recordToday.id).not.toBe(recordYesterday.id)

  await page.goto('/today')
  await expect(page.getByLabel('选择要查看的日期')).toHaveValue(today)
  const startRows = taskRows(page, taskId)
  await expect(startRows).toHaveCount(1)
  await expect(startRows).toHaveAttribute('data-record-id', recordToday.id)
  await expect(startRows).toHaveAttribute('data-group', 'pending')

  // Today → Records 批量确认入口保留 taskId 与 batch=1。
  await startRows.getByTestId('today-batch-link').click()
  await expect(page).toHaveURL(new RegExp(`/records\\?taskId=${taskId}&batch=1$`))
  await expect(page.getByText('同任务跨日期批量确认：')).toBeVisible()

  // 选择本页全部待确认（只包含当前任务的两条 PENDING），打开批量确认对话框。
  await page.getByRole('button', { name: '选择本页全部待确认', exact: true }).click()
  const submitBatchEntry = page.getByRole('button', { name: '批量确认（2）', exact: true })
  await expect(submitBatchEntry).toBeEnabled()
  await submitBatchEntry.click()

  const batchDialog = page.getByRole('dialog', { name: '批量确认同一 Task 的执行记录' })
  await expect(batchDialog).toBeVisible()
  // 今天的记录改成 60% 且 actualDate=昨天；昨天的记录改成 30% 且 actualDate=今天。
  await batchDialog.locator(`#batch-result-${recordToday.id}`).selectOption('60')
  await batchDialog.locator(`#batch-date-${recordToday.id}`).fill(yesterday)
  await batchDialog.locator(`#batch-content-${recordToday.id}`).fill(`跨到昨天 ${stamp}`)
  await batchDialog.locator(`#batch-result-${recordYesterday.id}`).selectOption('30')
  await batchDialog.locator(`#batch-date-${recordYesterday.id}`).fill(today)
  await batchDialog.locator(`#batch-content-${recordYesterday.id}`).fill(`跨到今天 ${stamp}`)
  await batchDialog.getByRole('button', { name: '提交整批确认（2 条）' }).click()
  await expect(page.getByText(/已批量确认 2 条同任务记录/).first()).toBeVisible()
  await expect(batchDialog).toBeHidden()

  // 回到 Today：今天目录只剩原“昨天计划、今天实际”的 30% 记录。
  await page.goto('/today')
  await expect(page.getByLabel('选择要查看的日期')).toHaveValue(today)
  const todayRows = taskRows(page, taskId)
  await expect(todayRows).toHaveCount(1)
  await expect(todayRows).toHaveAttribute('data-record-id', recordYesterday.id)
  await expect(todayRows).toHaveAttribute('data-group', 'confirmed')
  await expect(todayRows.getByTestId('today-result-badge')).toHaveText('30%')
  await expect(todayRows.getByTestId('today-actual-content')).toContainText(`跨到今天 ${stamp}`)
  await expect(todayRows.getByTestId('today-record-criteria')).toContainText('记录时完成标准')
  await expect(todayRows.getByTestId('today-record-criteria')).toContainText(criterion)
  await expect(
    page.locator(`[data-testid="today-pending-group"] [data-record-id="${recordToday.id}"]`),
  ).toHaveCount(0)

  // 切到昨天：原“今天计划、昨天实际”的 60% 记录归在昨天。
  await page.getByLabel('选择要查看的日期').fill(yesterday)
  const yesterdayRows = taskRows(page, taskId)
  await expect(yesterdayRows).toHaveCount(1)
  await expect(yesterdayRows).toHaveAttribute('data-record-id', recordToday.id)
  await expect(yesterdayRows).toHaveAttribute('data-group', 'confirmed')
  await expect(yesterdayRows.getByTestId('today-result-badge')).toHaveText('60%')
  await expect(yesterdayRows.getByTestId('today-actual-content')).toContainText(`跨到昨天 ${stamp}`)
  await expect(yesterdayRows.getByTestId('today-record-criteria')).toContainText(criterion)

  // 回到今天后结果保持稳定，批量确认没有覆盖其他记录。
  await page.getByLabel('选择要查看的日期').fill(today)
  await expect(taskRows(page, taskId)).toHaveCount(1)
  await expect(taskRows(page, taskId)).toHaveAttribute('data-record-id', recordYesterday.id)
})

test('Today 快速切换日期、延迟响应、空日期与 focus-within', async ({ page, request }) => {
  const stamp = Date.now()
  const today = isoDateInHongKong(0)
  const tomorrow = isoDateInHongKong(1)
  const goalTitle = `Today 竞态目标 ${stamp}`
  const taskTitle = `快速切换任务 ${stamp}`

  const goal = await seedGoal(request, {
    title: goalTitle,
    tasks: [{ title: taskTitle, phaseIndex: null }],
  })
  const taskId = goal.tasks.get(taskTitle).id as string
  const recordToday = await scheduleRecord(request, taskId, today, '09:00')
  const recordTomorrow = await scheduleRecord(request, taskId, tomorrow, '09:00')

  const pageErrors: Error[] = []
  let scheduleRequests = 0
  page.on('pageerror', (error) => pageErrors.push(error))
  page.on('request', (request) => {
    if (new URL(request.url()).pathname === '/api/v1/schedule') scheduleRequests += 1
  })

  await page.goto('/today')
  await expect(page.getByLabel('选择要查看的日期')).toHaveValue(today)
  await expect(taskRows(page, taskId)).toHaveCount(1)
  await expect(taskRows(page, taskId)).toHaveAttribute('data-record-id', recordToday.id)

  // 让明天的响应延迟 700ms；随后在它返回前切回今天，确认旧响应不会覆盖新日期。
  await page.route('**/api/v1/schedule*', async (route) => {
    const url = new URL(route.request().url())
    if (url.searchParams.get('date') === tomorrow) {
      await new Promise((resolve) => setTimeout(resolve, 700))
    }
    try {
      await route.continue()
    } catch {
      // 页面切换日期后请求可能已被 abort；这是预期行为。
    }
  })

  const dateInput = page.getByLabel('选择要查看的日期')
  await dateInput.fill(tomorrow)
  await dateInput.fill(today)
  await expect(page.getByLabel('选择要查看的日期')).toHaveValue(today)
  await expect(page.getByRole('heading', { level: 1 })).toContainText('今天')
  // 时间超过明日延迟响应返回点后，页面仍属于今天，且没有出现明天的记录。
  await page.waitForTimeout(1300)
  await expect(page.getByLabel('选择要查看的日期')).toHaveValue(today)
  await expect(page.getByRole('heading', { level: 1 })).toContainText('今天')
  const todayAfterRace = taskRows(page, taskId)
  await expect(todayAfterRace).toHaveCount(1)
  await expect(todayAfterRace).toHaveAttribute('data-record-id', recordToday.id)
  await expect(todayRow(page, recordTomorrow.id)).toHaveCount(0)
  await expect(page.locator('.error-block')).toHaveCount(0)
  await page.unroute('**/api/v1/schedule*')

  // 空日期：不请求、不格式化、不显示旧数据；回到今天后恢复。
  const beforeClear = scheduleRequests
  await dateInput.fill('')
  await expect(page.getByTestId('today-invalid-date')).toBeVisible()
  await expect(page.getByTestId('today-invalid-date')).toContainText('请选择有效日期')
  await expect(page.locator('[data-testid="today-record"]')).toHaveCount(0)
  await expect(page.locator('.today-overview')).toHaveCount(0)
  await page.waitForTimeout(400)
  expect(scheduleRequests).toBe(beforeClear)

  await page.getByTestId('today-invalid-date').getByRole('button', { name: '回到今天' }).click()
  await expect(page.getByLabel('选择要查看的日期')).toHaveValue(today)
  await expect(taskRows(page, taskId)).toHaveCount(1)
  await expect(taskRows(page, taskId)).toHaveAttribute('data-record-id', recordToday.id)

  // focus-within：日期输入聚焦时外层边框/轮廓可见。
  await dateInput.focus()
  const outline = await dateInput.evaluate((element) => {
    const wrapper = element.parentElement!
    const style = getComputedStyle(wrapper)
    return { style: style.outlineStyle, width: Number.parseFloat(style.outlineWidth) || 0 }
  })
  expect(outline.style).not.toBe('none')
  expect(outline.width).toBeGreaterThanOrEqual(2)

  expect(pageErrors).toEqual([])
})

test('Today 移动端 320/390px：长标题、长完成标准与多阶段无横向溢出', async ({ page, request }) => {
  const stamp = Date.now()
  const today = isoDateInHongKong(0)
  const goalTitle = `超长标题目标 ${stamp} — 在很窄的手机屏幕上完整换行且不产生横向滚动`
  const phaseAName = `超长阶段甲 ${stamp} 用来验证多阶段聚合与移动端不溢出`
  const phaseBName = `超长阶段乙 ${stamp} 同样需要在窄屏上换行与保持可点击`
  const pendingTitle = `超长待确认任务标题 ${stamp} 在很窄屏幕上也要完整换行且不能被截断到不可见`
  const blockedTitle = `超长受阻任务标题 ${stamp} 主要验证长 blocker 与长标准换行`
  const confirmedTitle = `超长已确认任务标题 ${stamp} 主要验证长实际成果换行`
  const longPendingCriteria = [
    `完成标准一 ${stamp}：整理当天的全部线索并标注来源、结论与仍需验证的假设`,
    `完成标准二 ${stamp}：对每一条关键假设写下至少一个可检查的证据与下一步动作`,
    `完成标准三 ${stamp}：把结果同步给相关协作者并记录仍然存在的阻塞与依赖`,
  ]
  const longBlocker = `等待外部系统回复 ${stamp}，`.repeat(10)
  const longContent = `实际完成了全部练习并整理了错题 ${stamp}，`.repeat(8)

  const goal = await seedGoal(request, {
    title: goalTitle,
    // 只启动第一阶段；完成安排与确认后把一条任务正式移入第二阶段，用于多阶段聚合。
    phases: [{ name: phaseAName }, { name: phaseBName }],
    tasks: [
      { title: pendingTitle, phaseIndex: null, completionCriteria: longPendingCriteria },
      { title: blockedTitle, phaseIndex: 0, completionCriteria: [longPendingCriteria[0]!] },
      { title: confirmedTitle, phaseIndex: 0, completionCriteria: [longPendingCriteria[1]!] },
    ],
  })
  await startPhase(request, goal.phases[0]!.id)

  await scheduleRecord(request, goal.tasks.get(pendingTitle).id, today, '09:00')
  const blockedRecord = await scheduleRecord(request, goal.tasks.get(blockedTitle).id, today, '09:10')
  const confirmedRecord = await scheduleRecord(request, goal.tasks.get(confirmedTitle).id, today, '09:20')
  await confirmExistingRecord(request, blockedRecord, 0, { blocker: longBlocker })
  await confirmExistingRecord(request, confirmedRecord, 100, { actualContent: longContent })
  await commitPlan(
    request,
    goal.goalId,
    (plan) => {
      plan.tasks.find((item: any) => item.id === goal.tasks.get(confirmedTitle).id).phaseId =
        goal.phases[1]!.id
    },
    '为移动端多阶段聚合把任务移入第二个阶段',
  )

  await page.goto('/today')
  await expect(page.getByLabel('选择要查看的日期')).toHaveValue(today)
  await expect(goalRows(page, goal.goalId)).toHaveCount(3)

  for (const viewport of [
    { width: 320, height: 568 },
    { width: 390, height: 844 },
  ]) {
    await page.setViewportSize(viewport)
    await expect
      .poll(async () =>
        page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1),
      )
      .toBe(true)

    const rows = goalRows(page, goal.goalId)
    await expect(rows).toHaveCount(3)
    const geometry = await rows.evaluateAll((elements) =>
      elements.map((element) => {
        const rect = element.getBoundingClientRect()
        return {
          left: rect.left,
          right: rect.right,
          scrollWidth: element.scrollWidth,
          clientWidth: element.clientWidth,
        }
      }),
    )
    for (const box of geometry) {
      expect(box.left).toBeGreaterThanOrEqual(-1)
      expect(box.right).toBeLessThanOrEqual(viewport.width + 1)
      expect(box.scrollWidth).toBeLessThanOrEqual(box.clientWidth + 1)
    }

    const pendingRow = page
      .locator('[data-testid="today-record"]')
      .filter({ hasText: pendingTitle })
    await expect(pendingRow).toBeVisible()
    await expect(pendingRow.getByTestId('today-record-criteria')).toContainText(longPendingCriteria[0]!)
    await expect(pendingRow.getByTestId('today-confirm-button')).toBeVisible()

    const blockedRow = page.locator('[data-testid="today-record"]').filter({ hasText: blockedTitle })
    await expect(blockedRow).toBeVisible()
    await expect(blockedRow.getByTestId('today-blocker')).toContainText('等待外部系统回复')
    await expect(blockedRow.getByTestId('today-confirm-button')).toHaveCount(0)

    const confirmedRow = page
      .locator('[data-testid="today-record"]')
      .filter({ hasText: confirmedTitle })
    await expect(confirmedRow).toBeVisible()
    await expect(confirmedRow.getByTestId('today-actual-content')).toContainText('实际完成了全部练习')

    // 侧栏目标摘要显示全部阶段与无阶段，并且同样不溢出。
    const summary = page.locator('[data-testid="today-goal-summary"]').filter({ hasText: `超长标题目标 ${stamp}` })
    await expect(summary).toBeVisible()
    await expect(summary).toContainText(phaseAName)
    await expect(summary).toContainText(phaseBName)
    await expect(summary.getByTestId('today-summary-unphased')).toHaveText('无阶段')
    const summaryBox = await summary.evaluate((element) => {
      const rect = element.getBoundingClientRect()
      return { left: rect.left, right: rect.right, scrollWidth: element.scrollWidth, clientWidth: element.clientWidth }
    })
    expect(summaryBox.left).toBeGreaterThanOrEqual(-1)
    expect(summaryBox.right).toBeLessThanOrEqual(viewport.width + 1)
    expect(summaryBox.scrollWidth).toBeLessThanOrEqual(summaryBox.clientWidth + 1)
  }
})

test('Today 查询与链接边界：Task 移出/删除消失，Goal/Phase 删除后记录保留但降级', async ({
  page,
  request,
}) => {
  const stamp = Date.now()
  const today = isoDateInHongKong(0)

  // 可用目标，但两个任务分别被移出计划与软删除：不再进入 schedule。
  const removedGoal = await seedGoal(request, {
    title: `边界-移出删除目标 ${stamp}`,
    phases: [{ name: `边界-阶段 ${stamp}` }],
    tasks: [
      { title: `边界-移出任务 ${stamp}`, phaseIndex: 0 },
      { title: `边界-删除任务 ${stamp}`, phaseIndex: 0 },
    ],
  })
  await startPhase(request, removedGoal.phases[0]!.id)
  const removedTaskId = removedGoal.tasks.get(`边界-移出任务 ${stamp}`).id as string
  const deletedTaskId = removedGoal.tasks.get(`边界-删除任务 ${stamp}`).id as string
  const removedRecord = await scheduleRecord(request, removedTaskId, today, '09:00')
  const deletedRecord = await scheduleRecord(request, deletedTaskId, today, '09:01')
  await removeTaskFromPlan(request, removedGoal.goalId, removedTaskId)
  await softDeleteTask(request, deletedTaskId)

  // 阶段软删除：目标与任务仍可访问，阶段不可链接。
  const phaseDeletedName = `边界-已删阶段 ${stamp}`
  const phaseDeletedGoalTitle = `边界-阶段删除目标 ${stamp}`
  const phaseDeletedTaskTitle = `边界-阶段删除任务 ${stamp}`
  const phaseDeletedGoal = await seedGoal(request, {
    title: phaseDeletedGoalTitle,
    phases: [{ name: phaseDeletedName }],
    tasks: [{ title: phaseDeletedTaskTitle, phaseIndex: 0 }],
  })
  await startPhase(request, phaseDeletedGoal.phases[0]!.id)
  const phaseDeletedTask = phaseDeletedGoal.tasks.get(phaseDeletedTaskTitle)
  const phaseDeletedRecord = await scheduleRecord(request, phaseDeletedTask.id, today, '09:10')
  await softDeletePhase(request, phaseDeletedGoal.phases[0]!.id)

  // 目标软删除：记录仍保留，但目标与阶段都不能生成链接。
  const goalDeletedTitle = `边界-已删目标 ${stamp}`
  const goalDeletedPhaseName = `边界-已删目标阶段 ${stamp}`
  const goalDeletedTaskTitle = `边界-已删目标任务 ${stamp}`
  const goalDeleted = await seedGoal(request, {
    title: goalDeletedTitle,
    phases: [{ name: goalDeletedPhaseName }],
    tasks: [{ title: goalDeletedTaskTitle, phaseIndex: 0 }],
  })
  await startPhase(request, goalDeleted.phases[0]!.id)
  const goalDeletedTask = goalDeleted.tasks.get(goalDeletedTaskTitle)
  const goalDeletedRecord = await scheduleRecord(request, goalDeletedTask.id, today, '09:20')
  await softDeleteGoal(request, goalDeleted.goalId)

  // 服务端口径：schedule 排除移出/删除的任务，但仍包含目标/阶段已删除的记录。
  const schedule = await data<any>(await request.get(`/api/v1/schedule?date=${today}`))
  const scheduleIds = new Set((schedule.items as any[]).map((item) => item.id))
  expect(scheduleIds.has(removedRecord.id)).toBe(false)
  expect(scheduleIds.has(deletedRecord.id)).toBe(false)
  expect(scheduleIds.has(phaseDeletedRecord.id)).toBe(true)
  expect(scheduleIds.has(goalDeletedRecord.id)).toBe(true)
  const phaseDeletedApiItem = (schedule.items as any[]).find((item) => item.id === phaseDeletedRecord.id)
  expect(phaseDeletedApiItem.goalAvailable).toBe(true)
  expect(phaseDeletedApiItem.phaseAvailable).toBe(false)
  const goalDeletedApiItem = (schedule.items as any[]).find((item) => item.id === goalDeletedRecord.id)
  expect(goalDeletedApiItem.goalAvailable).toBe(false)
  expect(goalDeletedApiItem.phaseAvailable).toBe(false)

  await page.goto('/today')
  await expect(page.getByLabel('选择要查看的日期')).toHaveValue(today)
  await expect(todayRow(page, phaseDeletedRecord.id)).toBeVisible()
  await expect(todayRow(page, goalDeletedRecord.id)).toBeVisible()
  await expect(page.locator(`[data-testid="today-record"][data-record-id="${removedRecord.id}"]`)).toHaveCount(0)
  await expect(page.locator(`[data-testid="today-record"][data-record-id="${deletedRecord.id}"]`)).toHaveCount(0)
  await expect(page.locator(`[data-testid="today-record"][data-task-id="${removedTaskId}"]`)).toHaveCount(0)
  await expect(page.locator(`[data-testid="today-record"][data-task-id="${deletedTaskId}"]`)).toHaveCount(0)

  // 阶段删除：目标仍可链接，阶段降级为名称 + 原因，任务链接保留，记录本身可查看。
  const phaseDeletedRow = todayRow(page, phaseDeletedRecord.id)
  await expect(phaseDeletedRow.getByTestId('today-goal-link')).toHaveAttribute(
    'href',
    `/goals/${phaseDeletedGoal.goalId}`,
  )
  await expect(phaseDeletedRow.getByTestId('today-goal-unavailable')).toHaveCount(0)
  await expect(phaseDeletedRow.getByTestId('today-phase-link')).toHaveCount(0)
  await expect(phaseDeletedRow.getByTestId('today-phase-text')).toContainText(phaseDeletedName)
  await expect(phaseDeletedRow.getByTestId('today-phase-text')).toContainText('所属阶段不可访问')
  await expect(phaseDeletedRow.getByTestId('today-task-link')).toHaveAttribute(
    'href',
    `/tasks/${phaseDeletedTask.id}`,
  )
  // 这条记录仍是 PENDING：按契约行内是“查看记录”，已确认行才是“查看记录与反馈”。
  await expect(
    phaseDeletedRow.getByRole('link', { name: '查看记录', exact: true }),
  ).toHaveAttribute('href', `/records/${phaseDeletedRecord.id}`)

  // 目标删除：目标与阶段均不生成死链，名称与原因与任务链接保留。
  const goalDeletedRow = todayRow(page, goalDeletedRecord.id)
  await expect(goalDeletedRow.getByTestId('today-goal-link')).toHaveCount(0)
  await expect(goalDeletedRow.getByTestId('today-goal-unavailable')).toContainText(goalDeletedTitle)
  await expect(goalDeletedRow.getByTestId('today-goal-unavailable')).toContainText('目标不可用')
  await expect(goalDeletedRow.getByTestId('today-phase-link')).toHaveCount(0)
  await expect(goalDeletedRow.getByTestId('today-phase-text')).toContainText(goalDeletedPhaseName)
  await expect(goalDeletedRow.getByTestId('today-phase-text')).toContainText('所属阶段不可访问')
  await expect(goalDeletedRow.getByTestId('today-task-link')).toHaveAttribute(
    'href',
    `/tasks/${goalDeletedTask.id}`,
  )

  // 页面任何位置都不应出现已删除目标/阶段的链接。
  await expect(page.locator(`a[href="/goals/${goalDeleted.goalId}"]`)).toHaveCount(0)
  await expect(
    page.locator(`a[href="/goals/${goalDeleted.goalId}/phases/${goalDeleted.phases[0]!.id}"]`),
  ).toHaveCount(0)
  await expect(
    page.locator(
      `a[href="/goals/${phaseDeletedGoal.goalId}/phases/${phaseDeletedGoal.phases[0]!.id}"]`,
    ),
  ).toHaveCount(0)

  // 侧栏目标摘要：阶段删除的目标仍可进入，阶段摘要为纯文本；目标删除的摘要整体降级。
  const phaseDeletedSummary = page
    .locator('[data-testid="today-goal-summary"]')
    .filter({ hasText: phaseDeletedGoalTitle })
  await expect(phaseDeletedSummary.getByTestId('today-summary-goal-link')).toHaveAttribute(
    'href',
    `/goals/${phaseDeletedGoal.goalId}`,
  )
  await expect(phaseDeletedSummary.getByTestId('today-summary-phase-link')).toHaveCount(0)
  await expect(phaseDeletedSummary.getByTestId('today-summary-phase-unavailable')).toContainText(
    phaseDeletedName,
  )
  await expect(phaseDeletedSummary.getByTestId('today-summary-phase-unavailable')).toContainText(
    '阶段不可访问',
  )

  const goalDeletedSummary = page
    .locator('[data-testid="today-goal-summary"]')
    .filter({ hasText: goalDeletedTitle })
  await expect(goalDeletedSummary).toHaveCount(1)
  await expect(goalDeletedSummary.getByTestId('today-summary-goal-link')).toHaveCount(0)
  await expect(goalDeletedSummary.getByTestId('today-summary-goal-unavailable')).toHaveText(
    goalDeletedTitle,
  )
  await expect(goalDeletedSummary).toContainText('目标不可用')
  await expect(goalDeletedSummary.getByTestId('today-summary-phase-link')).toHaveCount(0)
  await expect(goalDeletedSummary.getByTestId('today-summary-phase-unavailable')).toContainText(
    goalDeletedPhaseName,
  )

  // 任务链接保留且仍指向任务详情（正常对象跳转已在第一个场景验证）。
  await expect(phaseDeletedRow.getByTestId('today-task-link')).toHaveAttribute(
    'href',
    `/tasks/${phaseDeletedTask.id}`,
  )
  await expect(goalDeletedRow.getByTestId('today-task-link')).toHaveAttribute(
    'href',
    `/tasks/${goalDeletedTask.id}`,
  )
})

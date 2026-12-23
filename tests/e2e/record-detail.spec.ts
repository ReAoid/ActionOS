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
        description: '记录详情端到端验证',
        expectedResult: '验证记录详情真实数据与交互',
        completionCriteria: ['完成记录详情验证'],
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
          changeReason: '建立记录详情测试计划',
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

async function softDeleteTask(request: APIRequestContext, taskId: string) {
  return data(await request.delete(`/api/v1/tasks/${taskId}`))
}

async function softDeletePhase(request: APIRequestContext, phaseId: string) {
  return data(await request.delete(`/api/v1/phases/${phaseId}`))
}

async function softDeleteGoal(request: APIRequestContext, goalId: string) {
  return data(await request.delete(`/api/v1/goals/${goalId}`))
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
        'Idempotency-Key': `record-detail-e2e-${Date.now()}-${Math.random().toString(36).slice(2)}`,
      },
    }),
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

async function gotoRecordDetail(page: Page, recordId: string, taskTitle: string) {
  await page.goto(`/records/${recordId}`)
  await expect(page.locator('h1.page-title')).toHaveText(taskTitle)
  await expect(page.getByTestId('record-breadcrumb')).toBeVisible()
}

test('记录详情面包屑：有阶段五段链接、无阶段省略阶段段，头部与当前上下文使用同一安全门禁', async ({
  page,
  request,
}) => {
  const stamp = Date.now()
  const goalTitle = `面包屑目标 ${stamp}`
  const phaseName = `面包屑阶段 ${stamp}`
  const taskTitle = `面包屑任务 ${stamp}`
  const goal = await seedGoal(request, {
    title: goalTitle,
    phases: [{ name: phaseName }],
    tasks: [{ title: taskTitle, phaseIndex: 0 }],
  })
  const phase = goal.phases[0]!
  const task = goal.tasks.get(taskTitle)
  await startPhase(request, phase.id)
  await startTask(request, task.id)
  const record = await scheduleRecord(request, task.id, '2026-12-20')

  await gotoRecordDetail(page, record.id, taskTitle)

  const breadcrumb = page.getByTestId('record-breadcrumb')
  await expect(breadcrumb).toHaveAttribute('aria-label', '面包屑导航')
  await expect(breadcrumb.locator('li')).toHaveText(['目标', goalTitle, phaseName, taskTitle, '行动记录'])
  await expect(breadcrumb.locator('a')).toHaveCount(4)
  await expect(breadcrumb.getByRole('link', { name: '目标', exact: true })).toHaveAttribute('href', '/goals')
  await expect(breadcrumb.getByRole('link', { name: goalTitle, exact: true })).toHaveAttribute(
    'href',
    `/goals/${goal.goalId}`,
  )
  await expect(breadcrumb.getByRole('link', { name: phaseName, exact: true })).toHaveAttribute(
    'href',
    `/goals/${goal.goalId}/phases/${phase.id}`,
  )
  await expect(breadcrumb.getByRole('link', { name: taskTitle, exact: true })).toHaveAttribute(
    'href',
    `/tasks/${task.id}`,
  )
  await expect(breadcrumb.locator('[aria-current="page"]')).toHaveText('行动记录')

  // 头部沿用原有关系行，不额外叠加 RelatedObjectLinks。
  await expect(page.locator('.record-links a')).toHaveCount(2)
  await expect(page.locator('.record-links [data-testid="record-goal-link"]')).toHaveAttribute(
    'href',
    `/goals/${goal.goalId}`,
  )
  await expect(page.locator('.record-links [data-testid="record-phase-link"]')).toHaveAttribute(
    'href',
    `/goals/${goal.goalId}/phases/${phase.id}`,
  )
  await expect(page.locator('[data-testid="record-context-phase-link"]')).toHaveAttribute(
    'href',
    `/goals/${goal.goalId}/phases/${phase.id}`,
  )
  await expect(page.locator('.back-link')).toHaveAttribute('href', '/records')

  // 无阶段任务不虚构阶段路径。
  const noPhaseGoalTitle = `无阶段面包屑目标 ${stamp}`
  const noPhaseTaskTitle = `无阶段面包屑任务 ${stamp}`
  const noPhaseGoal = await seedGoal(request, {
    title: noPhaseGoalTitle,
    tasks: [{ title: noPhaseTaskTitle, phaseIndex: null }],
  })
  const noPhaseTask = noPhaseGoal.tasks.get(noPhaseTaskTitle)
  await startTask(request, noPhaseTask.id)
  const noPhaseRecord = await scheduleRecord(request, noPhaseTask.id, '2026-12-20')

  await gotoRecordDetail(page, noPhaseRecord.id, noPhaseTaskTitle)
  await expect(breadcrumb.locator('li')).toHaveText(['目标', noPhaseGoalTitle, noPhaseTaskTitle, '行动记录'])
  await expect(breadcrumb.locator('a')).toHaveCount(3)
  await expect(breadcrumb.locator('a[href*="/phases/"]')).toHaveCount(0)
  await expect(page.locator('[data-testid="record-no-phase"]')).toHaveText('无阶段任务')
  const noPhaseContext = page.locator('.context-list > div').filter({ hasText: '当前所属阶段' })
  await expect(noPhaseContext).toContainText('无阶段')
  await expect(noPhaseContext.locator('a')).toHaveCount(0)
})

test('记录详情降级：Goal 软删除后 Goal 与 Phase 均为带原因文本，Phase 软删除仅 Phase 降级', async ({
  page,
  request,
}) => {
  const stamp = Date.now()

  // Goal 软删除：Goal 和 Phase 都不可打开，Task 仍保留链接。
  const goalTitle = `删除目标 ${stamp}`
  const phaseName = `删除目标下阶段 ${stamp}`
  const taskTitle = `删除目标下任务 ${stamp}`
  const goal = await seedGoal(request, {
    title: goalTitle,
    phases: [{ name: phaseName }],
    tasks: [{ title: taskTitle, phaseIndex: 0 }],
  })
  const phase = goal.phases[0]!
  const task = goal.tasks.get(taskTitle)
  await startPhase(request, phase.id)
  await startTask(request, task.id)
  const goalRecord = await scheduleRecord(request, task.id, '2026-12-20')
  await softDeleteGoal(request, goal.goalId)

  await gotoRecordDetail(page, goalRecord.id, taskTitle)
  const breadcrumb = page.getByTestId('record-breadcrumb')
  await expect(breadcrumb.locator('li')).toHaveCount(5)
  await expect(breadcrumb.locator('a')).toHaveCount(2)
  await expect(breadcrumb).toContainText(`${goalTitle}（目标已删除）`)
  await expect(breadcrumb).toContainText(`${phaseName}（所属目标已删除）`)
  await expect(breadcrumb.getByRole('link', { name: taskTitle, exact: true })).toHaveAttribute(
    'href',
    `/tasks/${task.id}`,
  )
  await expect(page.locator(`a[href="/goals/${goal.goalId}"]`)).toHaveCount(0)
  await expect(page.locator(`a[href="/goals/${goal.goalId}/phases/${phase.id}"]`)).toHaveCount(0)
  await expect(page.locator('[data-testid="record-goal-link"]')).toHaveCount(0)
  await expect(page.locator('[data-testid="record-goal-unavailable"]')).toContainText('目标已删除')
  await expect(page.locator('[data-testid="record-phase-link"]')).toHaveCount(0)
  await expect(page.locator('[data-testid="record-phase-unavailable"]')).toContainText('所属目标已删除')
  await expect(page.locator('[data-testid="record-context-phase-link"]')).toHaveCount(0)
  await expect(page.locator('[data-testid="record-context-phase-text"]')).toContainText('所属目标已删除')
  await expect(page.locator('.text-link')).toHaveAttribute('href', `/tasks/${task.id}`)

  // Phase 软删除：Goal 仍可打开，只有 Phase 降级。
  const phaseGoalTitle = `阶段删除目标 ${stamp}`
  const deletedPhaseName = `被删除阶段 ${stamp}`
  const phaseTaskTitle = `阶段删除下任务 ${stamp}`
  const phaseGoal = await seedGoal(request, {
    title: phaseGoalTitle,
    phases: [{ name: deletedPhaseName }],
    tasks: [{ title: phaseTaskTitle, phaseIndex: 0 }],
  })
  const deletedPhase = phaseGoal.phases[0]!
  const phaseTask = phaseGoal.tasks.get(phaseTaskTitle)
  await startPhase(request, deletedPhase.id)
  await startTask(request, phaseTask.id)
  const phaseRecord = await scheduleRecord(request, phaseTask.id, '2026-12-20')
  await softDeletePhase(request, deletedPhase.id)

  await gotoRecordDetail(page, phaseRecord.id, phaseTaskTitle)
  await expect(breadcrumb.locator('li')).toHaveCount(5)
  await expect(breadcrumb.locator('a')).toHaveCount(3)
  await expect(breadcrumb).toContainText(`${deletedPhaseName}（阶段已删除）`)
  await expect(breadcrumb.getByRole('link', { name: phaseGoalTitle, exact: true })).toHaveAttribute(
    'href',
    `/goals/${phaseGoal.goalId}`,
  )
  await expect(page.locator('[data-testid="record-goal-link"]')).toHaveAttribute(
    'href',
    `/goals/${phaseGoal.goalId}`,
  )
  await expect(page.locator('[data-testid="record-phase-link"]')).toHaveCount(0)
  await expect(page.locator('[data-testid="record-phase-unavailable"]')).toContainText('阶段已删除')
  await expect(page.locator('[data-testid="record-context-phase-link"]')).toHaveCount(0)
  await expect(page.locator('[data-testid="record-context-phase-text"]')).toContainText('阶段已删除')
  await expect(page.locator(`a[href="/goals/${phaseGoal.goalId}/phases/${deletedPhase.id}"]`)).toHaveCount(0)
  await expect(breadcrumb.getByRole('link', { name: phaseTaskTitle, exact: true })).toHaveAttribute(
    'href',
    `/tasks/${phaseTask.id}`,
  )
})

test('记录详情链接保留：Task 移出或删除、Phase 移出计划后阶段与任务链接仍在', async ({
  page,
  request,
}) => {
  const stamp = Date.now()

  // Task 移出当前计划后再软删除，Task 链接仍然保留；Phase 未被移出时也保持链接。
  const goalTitle = `任务移出目标 ${stamp}`
  const phaseName = `任务移出阶段 ${stamp}`
  const taskTitle = `移出并删除任务 ${stamp}`
  const goal = await seedGoal(request, {
    title: goalTitle,
    phases: [{ name: phaseName }],
    tasks: [{ title: taskTitle, phaseIndex: 0 }],
  })
  const phase = goal.phases[0]!
  const task = goal.tasks.get(taskTitle)
  await startPhase(request, phase.id)
  await startTask(request, task.id)
  const record = await scheduleRecord(request, task.id, '2026-12-20')

  await removeTaskFromPlan(request, goal.goalId, task.id)
  await softDeleteTask(request, task.id)

  await gotoRecordDetail(page, record.id, taskTitle)
  const breadcrumb = page.getByTestId('record-breadcrumb')
  await expect(breadcrumb.locator('li')).toHaveCount(5)
  await expect(breadcrumb.getByRole('link', { name: taskTitle, exact: true })).toHaveAttribute(
    'href',
    `/tasks/${task.id}`,
  )
  await expect(breadcrumb.getByRole('link', { name: phaseName, exact: true })).toHaveAttribute(
    'href',
    `/goals/${goal.goalId}/phases/${phase.id}`,
  )
  await expect(breadcrumb).not.toContainText('已删除）')
  await expect(page.locator('.text-link')).toHaveAttribute('href', `/tasks/${task.id}`)
  await expect(page.locator('[data-testid="record-context-phase-link"]')).toHaveAttribute(
    'href',
    `/goals/${goal.goalId}/phases/${phase.id}`,
  )

  // Phase 移出当前计划（未删除）：面包屑和头部、当前上下文仍提供阶段链接。
  const removedPhaseGoalTitle = `阶段移出目标 ${stamp}`
  const removedPhaseName = `移出计划的阶段 ${stamp}`
  const removedTaskTitle = `移出计划阶段的任务 ${stamp}`
  const removedGoal = await seedGoal(request, {
    title: removedPhaseGoalTitle,
    phases: [{ name: removedPhaseName }],
    tasks: [{ title: removedTaskTitle, phaseIndex: 0 }],
  })
  const removedPhase = removedGoal.phases[0]!
  const removedTask = removedGoal.tasks.get(removedTaskTitle)
  await startPhase(request, removedPhase.id)
  await startTask(request, removedTask.id)
  const removedRecord = await scheduleRecord(request, removedTask.id, '2026-12-20')
  await removePhaseFromPlan(request, removedGoal.goalId, removedPhase.id)

  await gotoRecordDetail(page, removedRecord.id, removedTaskTitle)
  const removedBreadcrumb = page.getByTestId('record-breadcrumb')
  await expect(removedBreadcrumb.locator('li')).toHaveCount(5)
  await expect(removedBreadcrumb.getByRole('link', { name: removedPhaseName, exact: true })).toHaveAttribute(
    'href',
    `/goals/${removedGoal.goalId}/phases/${removedPhase.id}`,
  )
  await expect(removedBreadcrumb.getByRole('link', { name: removedTaskTitle, exact: true })).toHaveAttribute(
    'href',
    `/tasks/${removedTask.id}`,
  )
  await expect(removedBreadcrumb).not.toContainText('阶段已删除')
  await expect(page.locator('[data-testid="record-phase-link"]')).toHaveAttribute(
    'href',
    `/goals/${removedGoal.goalId}/phases/${removedPhase.id}`,
  )
  await expect(page.locator('[data-testid="record-context-phase-link"]')).toHaveAttribute(
    'href',
    `/goals/${removedGoal.goalId}/phases/${removedPhase.id}`,
  )
})

test('记录详情操作回归：确认、软删除与恢复记录', async ({ page, request }) => {
  const stamp = Date.now()
  const title = `记录确认回归任务 ${stamp}`
  const goal = await seedGoal(request, {
    title: `记录确认回归目标 ${stamp}`,
    phases: [{ name: `记录确认回归阶段 ${stamp}` }],
    tasks: [{ title, phaseIndex: 0 }],
  })
  const task = goal.tasks.get(title)
  await startPhase(request, goal.phases[0]!.id)
  await startTask(request, task.id)
  const record = await scheduleRecord(request, task.id, '2026-12-20')
  await gotoRecordDetail(page, record.id, title)

  await page.getByRole('button', { name: '填写执行结果' }).click()
  const confirmDialog = page.getByRole('dialog')
  await expect(confirmDialog).toBeVisible()
  await confirmDialog.locator('label').filter({ hasText: '60% · 正常执行' }).click()
  await confirmDialog.getByRole('button', { name: '确认执行结果' }).click()
  await expect(confirmDialog).toHaveCount(0)
  await expect(page.locator('h1.page-title')).toHaveText(title)
  await expect(page.getByRole('button', { name: '填写执行结果' })).toHaveCount(0)
  await expect(page.locator('.record-detail-page')).toContainText('已确认')
  await expect(page.locator('.record-detail-page')).toContainText('正常执行')
  await expect(page.locator('[data-testid="record-breadcrumb"]')).toBeVisible()

  await page.getByRole('button', { name: '软删除记录' }).click()
  const deleteDialog = page.getByRole('dialog')
  await expect(deleteDialog).toContainText('软删除这条执行事实？')
  await deleteDialog.getByRole('button', { name: '软删除执行记录' }).click()
  await expect(deleteDialog).toHaveCount(0)
  await expect(page.locator('.record-detail-page')).toContainText('已软删除 · 可恢复')
  await expect(page.locator('.record-detail-page')).toContainText('这条记录已被软删除')
  await page.getByRole('button', { name: '恢复记录' }).click()
  await expect(page.getByRole('button', { name: '恢复记录' })).toHaveCount(0)
  await expect(page.locator('.record-detail-page')).not.toContainText('这条记录已被软删除')
  await expect(page.locator('.record-detail-page')).toContainText('已确认')
  await expect(page.locator('[data-testid="record-breadcrumb"]')).toBeVisible()
})

test('记录详情操作回归：反馈添加、编辑、软删除与恢复', async ({ page, request }) => {
  const stamp = Date.now()
  const title = `记录反馈回归任务 ${stamp}`
  const goal = await seedGoal(request, {
    title: `记录反馈回归目标 ${stamp}`,
    phases: [{ name: `记录反馈回归阶段 ${stamp}` }],
    tasks: [{ title, phaseIndex: 0 }],
  })
  const task = goal.tasks.get(title)
  await startPhase(request, goal.phases[0]!.id)
  await startTask(request, task.id)
  const record = await scheduleRecord(request, task.id, '2026-12-20')
  await gotoRecordDetail(page, record.id, title)

  await expect(page.locator('.record-detail-page')).toContainText('还没有关联反馈')
  await page.getByRole('button', { name: '添加反馈', exact: true }).click()
  const addDialog = page.getByRole('dialog')
  await expect(addDialog).toBeVisible()
  await addDialog.locator('#feedback-original').fill(`原计划 ${stamp}`)
  await addDialog.locator('#feedback-actual').fill(`实际结果 ${stamp}`)
  await addDialog.getByRole('button', { name: '保存反馈' }).click()
  await expect(addDialog).toHaveCount(0)
  const feedbackItem = page.locator('.feedback-item')
  await expect(feedbackItem).toHaveCount(1)
  await expect(feedbackItem).toContainText(`原计划 ${stamp}`)
  await expect(feedbackItem).toContainText(`实际结果 ${stamp}`)

  await feedbackItem.getByRole('button', { name: '编辑反馈' }).click()
  const editDialog = page.getByRole('dialog')
  await expect(editDialog).toBeVisible()
  await editDialog.locator('#feedback-actual').fill(`修改后的实际结果 ${stamp}`)
  await editDialog.getByRole('button', { name: '保存反馈修改' }).click()
  await expect(editDialog).toHaveCount(0)
  await expect(feedbackItem).toContainText(`修改后的实际结果 ${stamp}`)

  await feedbackItem.getByRole('button', { name: '软删除反馈' }).click()
  const deleteDialog = page.getByRole('dialog')
  await expect(deleteDialog).toContainText('软删除这条反馈？')
  await deleteDialog.getByRole('button', { name: '软删除反馈' }).click()
  await expect(deleteDialog).toHaveCount(0)
  await expect(feedbackItem).toContainText('已软删除')
  await expect(feedbackItem.getByRole('button', { name: '恢复反馈' })).toBeVisible()

  await feedbackItem.getByRole('button', { name: '恢复反馈' }).click()
  await expect(feedbackItem.getByRole('button', { name: '恢复反馈' })).toHaveCount(0)
  await expect(feedbackItem).not.toContainText('已软删除')
  await expect(feedbackItem.getByRole('button', { name: '编辑反馈' })).toBeVisible()
})

test('记录详情 recordId 切换：关闭旧确认弹窗并展示新记录，不残留旧数据', async ({ page, request }) => {
  const stamp = Date.now()
  const goal = await seedGoal(request, {
    title: `记录切换目标 ${stamp}`,
    phases: [{ name: `记录切换阶段 ${stamp}` }],
    tasks: [
      { title: `记录切换任务A ${stamp}`, phaseIndex: 0 },
      { title: `记录切换任务B ${stamp}`, phaseIndex: 0 },
    ],
  })
  const taskA = goal.tasks.get(`记录切换任务A ${stamp}`)
  const taskB = goal.tasks.get(`记录切换任务B ${stamp}`)
  await startPhase(request, goal.phases[0]!.id)
  await startTask(request, taskA.id)
  await startTask(request, taskB.id)
  const recordA = await scheduleRecord(request, taskA.id, '2026-12-20')
  const recordB = await scheduleRecord(request, taskB.id, '2026-12-20')

  await gotoRecordDetail(page, recordA.id, `记录切换任务A ${stamp}`)
  await page.getByRole('button', { name: '填写执行结果' }).click()
  await expect(page.getByRole('dialog')).toBeVisible()

  // 同一 RecordDetailView 实例内切换 recordId（模拟应用内路由跳转）。
  await page.evaluate(async (recordId) => {
    const app = (document.querySelector('#app') as any).__vue_app__
    await app.config.globalProperties.$router.push(`/records/${recordId}`)
  }, recordB.id)

  await expect(page.locator('h1.page-title')).toHaveText(`记录切换任务B ${stamp}`)
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await expect(page.locator('.record-detail-page')).toContainText(`记录切换任务B ${stamp}`)
  await expect(page.locator('.record-detail-page')).not.toContainText(`记录切换任务A ${stamp}`)
  await expect(page.locator('[data-testid="record-breadcrumb"]')).toContainText(`记录切换任务B ${stamp}`)
  await expect(page.locator('.record-detail-page')).toContainText('待确认')
})

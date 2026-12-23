import { expect, test } from '@playwright/test'

test('WorkPlan 全量审阅：纵向归属、真实依赖、折叠缩放与 AI 审查发现标记', async ({ page, request }) => {
  const stamp = Date.now()
  const goalTitle = `审阅可视化目标 ${stamp}`
  const createdResponse = await request.post('/api/v1/goals', {
    data: {
      title: goalTitle,
      description: '验证 WorkPlan 全量审阅可视化。',
      expectedResult: '通过全量审阅理解计划结构',
      completionCriteria: ['完成审阅并确认计划结构'],
      startDate: '2026-12-20',
      dueDate: '2027-06-30',
    },
  })
  expect(createdResponse.ok()).toBeTruthy()
  const created = (await createdResponse.json()).data
  const goalId = created.goal.id as string

  const wsResponse = await request.get(`/api/v1/goals/${goalId}/working-plan`)
  const workspace = (await wsResponse.json()).data
  const phaseOneId = crypto.randomUUID()
  const phaseTwoId = crypto.randomUUID()
  const taskOneId = crypto.randomUUID()
  const taskTwoId = crypto.randomUUID()
  const taskThreeId = crypto.randomUUID()
  const taskUnphasedId = crypto.randomUUID()

  const plan = {
    ...workspace.plan,
    phases: [
      {
        id: phaseOneId,
        goalId,
        name: '基础阶段',
        description: '打牢基础',
        expectedResult: '掌握基础概念',
        acceptanceCriteria: ['完成基础练习'],
        requiredEvidence: ['练习记录'],
        sequence: 1,
      },
      {
        id: phaseTwoId,
        goalId,
        name: '冲刺阶段',
        description: '冲刺验收',
        expectedResult: '通过最终自测',
        acceptanceCriteria: ['最终自测达到 80 分'],
        requiredEvidence: [],
        sequence: 2,
      },
    ],
    tasks: [
      {
        id: taskOneId,
        goalId,
        phaseId: phaseOneId,
        title: '整理知识清单',
        description: '整理考试范围',
        completionCriteria: ['形成完整知识清单'],
        execution30: '列出目录',
        execution60: '完成一半知识点',
        execution100: '完成全部知识点',
      },
      {
        id: taskTwoId,
        goalId,
        phaseId: phaseOneId,
        title: '完成基础练习',
        description: '完成基础题库',
        completionCriteria: ['完成全部基础练习'],
        execution30: '完成 1 套',
        execution60: '完成 3 套',
        execution100: '完成 5 套并复盘',
      },
      {
        id: taskThreeId,
        goalId,
        phaseId: phaseTwoId,
        title: '模拟考试',
        description: '进行模拟考试',
        completionCriteria: ['模拟考达到 80 分'],
        execution30: '完成 1 次',
        execution60: '完成 2 次',
        execution100: '完成 3 次并复盘',
      },
      {
        id: taskUnphasedId,
        goalId,
        phaseId: null,
        title: '整理错题本',
        description: '不属于任何阶段的任务',
        completionCriteria: ['形成错题本'],
        execution30: '整理 5 道错题',
        execution60: '整理 15 道错题',
        execution100: '整理全部错题',
      },
    ],
    taskDependencies: [{ taskId: taskTwoId, dependsOnTaskId: taskOneId }],
  }

  const saveResponse = await request.put(`/api/v1/goals/${goalId}/working-plan`, {
    headers: { 'If-Match': workspace.etag },
    data: { baseVersionId: workspace.baseVersionId, expectedRevision: workspace.revision, plan },
  })
  expect(saveResponse.ok()).toBeTruthy()
  const saved = (await saveResponse.json()).data
  const commitResponse = await request.post(`/api/v1/goals/${goalId}/working-plan/commit`, {
    data: { baseVersionId: saved.baseVersionId, expectedRevision: saved.revision, changeReason: '建立审阅可视化测试计划', reopenPhaseIds: [] },
  })
  expect(commitResponse.ok()).toBeTruthy()

  const committedWorkspace = (await (await request.get(`/api/v1/goals/${goalId}/working-plan`)).json()).data
  const committedPlan = committedWorkspace.plan
  const baseRevision = committedWorkspace.revision
  const targetTask = committedPlan.tasks.find((task: any) => task.title === '完成基础练习')
  const prereqTask = committedPlan.tasks.find((task: any) => task.title === '整理知识清单')
  expect(targetTask).toBeTruthy()
  expect(prereqTask).toBeTruthy()

  await page.goto(`/goals/${goalId}/review`)
  await expect(page.getByRole('heading', { level: 1 })).toContainText(`审查「${goalTitle}」的整个 WorkPlan`)
  await expect(page.locator('.goal-node')).toContainText('目标验收标准')
  await expect(page.locator('.goal-node')).toContainText('完成审阅并确认计划结构')
  await expect(page.locator('.phase-node:not(.unphased-node)')).toHaveCount(2)
  await expect(page.locator('.phase-node.unphased-node')).toContainText('未归入阶段的任务')
  await expect(page.locator('.task-node')).toHaveCount(4)

  // 只有 taskDependencies 中真实存在的一条依赖会生成箭头。
  await expect(page.locator('.dependency-arrow')).toHaveCount(1)

  // 阶段折叠 / 展开。
  const firstPhase = page.locator('.phase-node:not(.unphased-node)').first()
  await firstPhase.getByRole('button', { name: /折叠阶段/ }).click()
  await expect(page.locator('.task-node')).toHaveCount(2)
  await firstPhase.getByRole('button', { name: /展开阶段/ }).click()
  await expect(page.locator('.task-node')).toHaveCount(4)

  // 点击任务节点查看详情、展开任务详情。
  await page.getByRole('button', { name: '查看任务 完成基础练习 的详细内容' }).click()
  const detail = page.locator('.review-detail')
  await expect(detail).toBeVisible()
  await expect(detail).toContainText('完成基础练习')
  await expect(detail).toContainText('前置依赖')
  await expect(detail).toContainText('整理知识清单')

  const targetCard = page.locator('.task-node').filter({ hasText: '完成基础练习' })
  await targetCard.getByRole('button', { name: '展开任务 完成基础练习' }).click()
  await expect(targetCard).toContainText('完成全部基础练习')
  await expect(targetCard).toContainText('执行标准')

  // 缩放与适应宽度。
  const zoomValue = page.locator('.zoom-value')
  const beforeZoom = await zoomValue.textContent()
  await page.getByRole('button', { name: '放大画布' }).click()
  await expect(zoomValue).not.toHaveText(beforeZoom ?? '')
  await page.getByRole('button', { name: '适应宽度' }).click()
  await page.getByRole('button', { name: '100%' }).click()
  await expect(zoomValue).toHaveText('100%')

  // 生成 AI 审查提示词。
  await page.getByRole('button', { name: '生成 AI 审查提示词' }).click()
  const promptDialog = page.getByRole('dialog')
  await expect(promptDialog.locator('#review-prompt-text')).toHaveValue(/WORKPLAN_REVIEW/)
  await expect(promptDialog.locator('#review-prompt-text')).toHaveValue(/WORKPLAN-REVIEW/)
  await promptDialog.getByRole('button', { name: '关闭', exact: true }).click()

  // 使用审查提示词请求生成符合协议的发现，并通过 UI 导入。
  const promptResponse = await request.post(`/api/v1/goals/${goalId}/workplan-review/prompt`)
  const reviewPrompt = (await promptResponse.json()).data
  const reviewPayload = {
    schemaVersion: '1.0',
    requestId: reviewPrompt.requestId,
    operation: 'WORKPLAN_REVIEW',
    baseVersionId: reviewPrompt.baseVersionId,
    summary: '计划结构完整，但有一个任务的完成标准需要更明确。',
    findings: [
      {
        nodeType: 'TASK',
        nodeId: targetTask.id,
        severity: 'HIGH',
        title: '完成标准不够可验证',
        description: '“完成全部基础练习”缺少可检查的量化口径。',
        evidence: ['completionCriteria: 完成全部基础练习'],
        suggestion: '补充练习套数或正确率等可检查的量化标准。',
      },
    ],
  }

  await page.getByRole('button', { name: '导入审查结果' }).click()
  const importDialog = page.getByRole('dialog')
  await importDialog.locator('#review-import-text').fill(JSON.stringify(reviewPayload))
  await importDialog.getByRole('button', { name: '解析并导入' }).click()

  await expect(page.locator('.review-findings-strip')).toBeVisible()
  await expect(page.locator('.review-findings-strip')).toContainText('完成标准不够可验证')
  await expect(targetCard.locator('.finding-chip')).toBeVisible()

  await page.locator('.finding-pill').filter({ hasText: '完成标准不够可验证' }).click()
  await expect(detail).toContainText('审查依据')
  await expect(detail).toContainText('completionCriteria: 完成全部基础练习')
  await expect(detail).toContainText('修改建议')
  await expect(detail).toContainText('补充练习套数或正确率等可检查的量化标准。')

  // 列表视图复用同一审查数据；AI 发现仍可定位并选中对应任务。
  await page.getByRole('button', { name: '列表视图' }).click()
  const listTarget = page.locator(`[data-testid="review-list-view"] [data-node-id="${targetTask.id}"]`)
  await expect(listTarget).toBeVisible()
  await expect(listTarget.locator('.finding-chip')).toBeVisible()
  await expect(listTarget.locator('.finding-chip')).toHaveAttribute(
    'aria-label',
    '查看该任务的 1 项 AI 审查发现',
  )
  await page.locator('.finding-pill').filter({ hasText: '完成标准不够可验证' }).click()
  await expect(listTarget).toHaveClass(/selected/)
  await expect(detail).toContainText('完成标准不够可验证')

  // 只读：审查提示词与结果导入不改变 Working Plan 的 revision。
  const afterWorkspace = (await (await request.get(`/api/v1/goals/${goalId}/working-plan`)).json()).data
  expect(afterWorkspace.revision).toBe(baseRevision)
  expect(afterWorkspace.plan).toEqual(committedPlan)
})

test('WorkPlan 全量审阅：列表视图、移动端默认视图与草稿节点安全跳转', async ({ page, request }) => {
  const stamp = Date.now()
  const goalTitle = `审阅列表与安全跳转 ${stamp}`
  const phaseName = `基础阶段 ${stamp}`
  const runtimeTaskTitle = `整理知识清单 ${stamp}`
  const dependentTaskTitle = `完成基础练习 ${stamp}`
  const draftPhaseName = `草稿阶段 ${stamp}`
  const draftTaskTitle = `草稿任务 ${stamp}`

  const createdResponse = await request.post('/api/v1/goals', {
    data: {
      title: goalTitle,
      description: '验证 Review 列表视图、移动端默认浏览与详情跳转边界。',
      expectedResult: '通过列表与图形两种视图完成审阅',
      completionCriteria: ['能够定位真实运行时节点并识别草稿节点'],
      startDate: '2026-12-20',
      dueDate: '2027-06-30',
    },
  })
  expect(createdResponse.ok()).toBeTruthy()
  const goalId = (await createdResponse.json()).data.goal.id as string

  const workspace = (await (await request.get(`/api/v1/goals/${goalId}/working-plan`)).json()).data
  const seededPhaseId = crypto.randomUUID()
  const seededFirstTaskId = crypto.randomUUID()
  const seededSecondTaskId = crypto.randomUUID()
  const draftPhaseId = crypto.randomUUID()
  const draftTaskId = crypto.randomUUID()

  const plan = {
    ...workspace.plan,
    phases: [
      {
        id: seededPhaseId,
        goalId,
        name: phaseName,
        description: '验证 Review 列表视图的阶段。',
        expectedResult: '掌握全部基础内容',
        acceptanceCriteria: ['完成基础练习'],
        requiredEvidence: [],
        sequence: 1,
      },
    ],
    tasks: [
      {
        id: seededFirstTaskId,
        goalId,
        phaseId: seededPhaseId,
        title: runtimeTaskTitle,
        description: '先整理考试范围。',
        completionCriteria: ['形成完整知识清单'],
        execution30: '列出目录',
        execution60: '完成一半知识点',
        execution100: '完成全部知识点',
      },
      {
        id: seededSecondTaskId,
        goalId,
        phaseId: seededPhaseId,
        title: dependentTaskTitle,
        description: '在知识清单基础上练习。',
        completionCriteria: ['完成全部基础练习'],
        execution30: '完成 1 套',
        execution60: '完成 3 套',
        execution100: '完成 5 套并复盘',
      },
    ],
    taskDependencies: [{ taskId: seededSecondTaskId, dependsOnTaskId: seededFirstTaskId }],
  }

  const saveResponse = await request.put(`/api/v1/goals/${goalId}/working-plan`, {
    headers: { 'If-Match': workspace.etag },
    data: { baseVersionId: workspace.baseVersionId, expectedRevision: workspace.revision, plan },
  })
  expect(saveResponse.ok()).toBeTruthy()
  const saved = (await saveResponse.json()).data
  const commitResponse = await request.post(`/api/v1/goals/${goalId}/working-plan/commit`, {
    data: {
      baseVersionId: saved.baseVersionId,
      expectedRevision: saved.revision,
      changeReason: '建立 Review 列表视图与跳转边界测试计划',
      reopenPhaseIds: [],
    },
  })
  expect(commitResponse.ok()).toBeTruthy()

  // 只保存草稿：草稿阶段/任务进入 Review 的 Working Plan，但不在运行时 overview 中。
  const committed = (await (await request.get(`/api/v1/goals/${goalId}/working-plan`)).json()).data
  // 正式提交会为新增阶段/任务生成运行时 ID；详情跳转必须指向运行时中的真实 ID。
  const committedPhase = committed.plan.phases.find((item: any) => item.name === phaseName)
  const committedFirstTask = committed.plan.tasks.find((item: any) => item.title === runtimeTaskTitle)
  const committedSecondTask = committed.plan.tasks.find((item: any) => item.title === dependentTaskTitle)
  expect(committedPhase).toBeTruthy()
  expect(committedFirstTask).toBeTruthy()
  expect(committedSecondTask).toBeTruthy()
  const phaseId = committedPhase.id as string
  const firstTaskId = committedFirstTask.id as string
  const secondTaskId = committedSecondTask.id as string
  const draftPlan = {
    ...committed.plan,
    phases: [
      ...committed.plan.phases,
      {
        id: draftPhaseId,
        goalId,
        name: draftPhaseName,
        description: '尚未提交的草稿阶段。',
        expectedResult: '草稿阶段成果',
        acceptanceCriteria: ['草稿阶段验收标准'],
        requiredEvidence: [],
        sequence: 2,
      },
    ],
    tasks: [
      ...committed.plan.tasks,
      {
        id: draftTaskId,
        goalId,
        phaseId: draftPhaseId,
        title: draftTaskTitle,
        description: '尚未提交的草稿任务。',
        completionCriteria: ['草稿任务完成标准'],
        execution30: '草稿 30 标准',
        execution60: '草稿 60 标准',
        execution100: '草稿 100 标准',
      },
    ],
  }
  const draftSaveResponse = await request.put(`/api/v1/goals/${goalId}/working-plan`, {
    headers: { 'If-Match': committed.etag },
    data: { baseVersionId: committed.baseVersionId, expectedRevision: committed.revision, plan: draftPlan },
  })
  expect(draftSaveResponse.ok()).toBeTruthy()

  await page.goto(`/goals/${goalId}/review`)
  await expect(page.getByRole('heading', { level: 1 })).toContainText(`审查「${goalTitle}」的整个 WorkPlan`)
  await expect(page.locator('.review-viewport')).toBeVisible()
  await expect(page.getByRole('button', { name: '图形视图' })).toHaveAttribute('aria-pressed', 'true')
  await expect(page.locator('[data-testid="review-list-view"]')).toHaveCount(0)
  await expect(page.locator('.phase-node:not(.unphased-node)')).toHaveCount(2)
  await expect(page.locator('.task-node')).toHaveCount(3)
  await expect(page.locator('.phase-node').filter({ hasText: draftPhaseName })).toContainText('草稿 · 未进入运行时')
  await expect(page.locator('.task-node').filter({ hasText: draftTaskTitle })).toContainText('草稿')

  const detail = page.locator('.review-detail')

  // 运行时任务：详情面板给出真实任务详情链接。
  await page.getByRole('button', { name: `查看任务 ${runtimeTaskTitle} 的详细内容` }).click()
  await expect(detail).toContainText(runtimeTaskTitle)
  await expect(detail.getByRole('link', { name: '打开任务详情' })).toHaveAttribute('href', `/tasks/${firstTaskId}`)
  await detail.getByRole('link', { name: '打开任务详情' }).click()
  await expect(page).toHaveURL(new RegExp(`/tasks/${firstTaskId}$`))
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(runtimeTaskTitle)
  await page.goBack()
  await expect(page.getByRole('heading', { level: 1 })).toContainText(`审查「${goalTitle}」的整个 WorkPlan`)

  // 运行时阶段与 Goal：分别跳转到真实阶段/目标详情。
  await page.getByRole('button', { name: `查看阶段 ${phaseName} 的详细内容` }).click()
  await expect(detail).toContainText(phaseName)
  await expect(detail.getByRole('link', { name: '打开阶段详情' })).toHaveAttribute(
    'href',
    `/goals/${goalId}/phases/${phaseId}`,
  )
  await detail.getByRole('link', { name: '打开阶段详情' }).click()
  await expect(page).toHaveURL(new RegExp(`/goals/${goalId}/phases/${phaseId}$`))
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(phaseName)
  await page.goBack()
  await expect(page.getByRole('heading', { level: 1 })).toContainText(`审查「${goalTitle}」的整个 WorkPlan`)
  await page.locator('.goal-node').click()
  await expect(detail.getByRole('link', { name: '打开目标详情' })).toHaveAttribute('href', `/goals/${goalId}`)
  await detail.getByRole('link', { name: '打开目标详情' }).click()
  await expect(page).toHaveURL(new RegExp(`/goals/${goalId}$`))
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(goalTitle)
  await page.goBack()
  await expect(page.getByRole('heading', { level: 1 })).toContainText(`审查「${goalTitle}」的整个 WorkPlan`)

  // 草稿节点：不生成可能 404 的运行时详情链接，只显示禁用说明。
  await page.getByRole('button', { name: `查看阶段 ${draftPhaseName} 的详细内容` }).click()
  await expect(detail).toContainText(draftPhaseName)
  await expect(detail.getByRole('link', { name: '打开阶段详情' })).toHaveCount(0)
  await expect(detail).toContainText('草稿阶段尚未进入当前正式计划，暂无阶段详情页可打开。')

  await page.getByRole('button', { name: `查看任务 ${draftTaskTitle} 的详细内容` }).click()
  await expect(detail).toContainText(draftTaskTitle)
  await expect(detail.getByRole('link', { name: '打开任务详情' })).toHaveCount(0)
  await expect(detail).toContainText('草稿任务尚未进入当前正式计划，暂无任务详情页可打开。')

  // 切换到列表视图：同一批数据纵向展示，不绘制依赖箭头，依赖来自真实的 taskDependencies。
  await page.getByRole('button', { name: '列表视图' }).click()
  await expect(page.getByRole('button', { name: '列表视图' })).toHaveAttribute('aria-pressed', 'true')
  const list = page.locator('[data-testid="review-list-view"]')
  await expect(list).toBeVisible()
  await expect(page.locator('.review-viewport')).toHaveCount(0)
  await expect(page.locator('.dependency-arrow')).toHaveCount(0)
  await expect(list.locator('[data-node-kind="GOAL"]')).toContainText(goalTitle)
  await expect(list.locator('[data-node-kind="PHASE"]')).toHaveCount(2)
  await expect(list.locator('[data-node-kind="TASK"]')).toHaveCount(3)
  await expect(list).toContainText(draftPhaseName)
  await expect(list).toContainText(draftTaskTitle)
  await expect(page.locator('.review-legend')).toContainText('不绘制依赖箭头')

  const firstTask = list.locator(`[data-node-id="${firstTaskId}"]`)
  const secondTask = list.locator(`[data-node-id="${secondTaskId}"]`)
  await expect(firstTask).toContainText(runtimeTaskTitle)
  await expect(firstTask).toContainText('前置依赖：无')
  await expect(secondTask).toContainText(`前置依赖：${runtimeTaskTitle}`)

  // 列表节点可选中并在同一详情面板展示；运行时节点仍可跳转详情。
  await firstTask.getByRole('button', { name: runtimeTaskTitle, exact: true }).click()
  await expect(firstTask).toHaveClass(/selected/)
  await expect(detail).toContainText(runtimeTaskTitle)
  await expect(detail.getByRole('link', { name: '打开任务详情' })).toHaveAttribute('href', `/tasks/${firstTaskId}`)

  // 列表视图复用父级折叠/展开状态。
  await page.getByRole('button', { name: `折叠阶段 ${phaseName}`, exact: true }).click()
  await expect(firstTask).toHaveCount(0)
  await page.getByRole('button', { name: `展开阶段 ${phaseName}`, exact: true }).click()
  await expect(firstTask).toBeVisible()
  await page.getByRole('button', { name: `展开任务 ${runtimeTaskTitle}`, exact: true }).click()
  await expect(firstTask).toContainText('任务完成标准')
  await expect(firstTask).toContainText('形成完整知识清单')
  await expect(firstTask).toContainText('执行标准')

  // 小屏（≤640px）默认列表视图，显式切换后仍可使用图形视图的缩放/滚动。
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto(`/goals/${goalId}/review`)
  await expect(page.locator('[data-testid="review-list-view"]')).toBeVisible()
  await expect(page.locator('.review-viewport')).toHaveCount(0)
  await expect(page.getByRole('button', { name: '列表视图' })).toHaveAttribute('aria-pressed', 'true')
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true)

  await page.getByRole('button', { name: '图形视图' }).click()
  await expect(page.locator('.review-viewport')).toBeVisible()
  await expect(page.getByRole('button', { name: '放大画布' })).toBeVisible()
  expect(
    await page.locator('.review-viewport').evaluate((el) => ['auto', 'scroll'].includes(getComputedStyle(el).overflowX)),
  ).toBe(true)
  const zoomBefore = await page.locator('.zoom-value').textContent()
  await page.getByRole('button', { name: '放大画布' }).click()
  await expect(page.locator('.zoom-value')).not.toHaveText(zoomBefore ?? '')
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true)

  // 320px 下默认列表视图同样无文档级横向溢出。
  await page.getByRole('button', { name: '列表视图' }).click()
  await page.setViewportSize({ width: 320, height: 700 })
  await page.reload()
  await expect(page.locator('[data-testid="review-list-view"]')).toBeVisible()
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true)
})

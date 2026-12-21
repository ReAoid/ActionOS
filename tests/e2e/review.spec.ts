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

  // 只读：审查提示词与结果导入不改变 Working Plan 的 revision。
  const afterWorkspace = (await (await request.get(`/api/v1/goals/${goalId}/working-plan`)).json()).data
  expect(afterWorkspace.revision).toBe(baseRevision)
  expect(afterWorkspace.plan).toEqual(committedPlan)
})

import { expect, test } from '@playwright/test'

function todayInHongKong(): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Hong_Kong' }).format(new Date())
}

test('完整行动闭环：创建目标 → 正式计划 → 安排 → 确认 → 阶段验收 → 目标验收 → 反馈', async ({ page }) => {
  const stamp = Date.now()
  const title = `E2E 学习冲刺 ${stamp}`
  const taskTitle = `完成第一章练习 ${stamp}`
  const today = todayInHongKong()

  await page.goto('/today')
  await expect(page.getByRole('heading', { level: 1 })).toContainText('今天')

  await page.getByRole('navigation', { name: '一级导航' }).getByRole('link', { name: '目标', exact: true }).click()
  await expect(page).toHaveURL(/\/goals$/)
  await page.locator('.page-header').getByRole('button', { name: '新建目标' }).click()

  const createDialog = page.getByRole('dialog', { name: '创建一个新目标' })
  await createDialog.getByLabel(/目标名称/).fill(title)
  await createDialog.getByLabel(/背景描述/).fill('通过浏览器端到端流程验证目标到验收的完整闭环。')
  await createDialog.getByLabel(/预期结果/).fill('完成全部练习并通过最终自测')
  await createDialog.getByLabel(/目标验收标准/).fill('完成全部章节练习\n最终自测正确率达到 80%')
  await createDialog.getByRole('button', { name: /创建目标与 V1/ }).click()

  await expect(page).toHaveURL(/\/goals\/[^/]+$/)
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(title)
  await expect(page.locator('.goal-header').getByText('进行中').first()).toBeVisible()
  await expect(page.getByText('V1', { exact: true }).first()).toBeVisible()

  await page.getByRole('link', { name: /编辑 Working Plan/ }).click()
  await expect(page).toHaveURL(/\/goals\/[^/]+\/plan$/)
  await expect(page.getByRole('heading', { level: 1 })).toContainText('的正式计划')
  await page.getByLabel(/目标描述/).fill('这份说明通过 Working Plan 正式提交后进入 V2 快照。')

  await page.getByRole('button', { name: /添加阶段/ }).click()
  const phaseCard = page.locator('.phase-edit-card').first()
  await expect(phaseCard).toBeVisible()
  await phaseCard.getByLabel(/阶段名称/).fill('基础阶段')
  await phaseCard.getByLabel(/阶段描述/).fill('打牢基础，形成可检查的阶段成果。')
  await phaseCard.getByLabel(/预期成果/).fill('掌握基础概念并完成章节练习')
  await phaseCard.getByLabel(/验收标准/).fill('完成阶段练习并通过自测')

  await page.getByRole('button', { name: /添加任务/ }).click()
  const taskCard = page.locator('.task-edit-card').first()
  await expect(taskCard).toBeVisible()
  await taskCard.getByLabel(/任务名称/).fill(taskTitle)
  await taskCard.getByLabel(/任务内容/).fill('完成第一章的核心练习并整理错题。')
  await taskCard.getByLabel(/整体完成标准/).fill('完成全部章节练习且正确率达到 80%')
  await taskCard.getByLabel(/30% · 最小有效执行/).fill('完成 5 道代表性练习')
  await taskCard.getByLabel(/60% · 正常执行/).fill('完成 15 道练习且正确率达到 70%')
  await taskCard.getByLabel(/100% · 超额执行/).fill('完成 20 道练习并整理错题')

  await page.getByRole('button', { name: /^保存草稿$/ }).click()
  await expect(page.getByText(/草稿已保存/).first()).toBeVisible()
  await page.getByRole('button', { name: /校验计划/ }).click()
  await expect(page.getByText('校验通过').first()).toBeVisible()
  await page.getByRole('button', { name: /审阅并正式提交/ }).click()

  const commitDialog = page.getByRole('dialog', { name: /正式提交新的计划版本/ })
  await expect(commitDialog).toBeVisible()
  await commitDialog.getByLabel(/变更理由/).fill('建立基础阶段和第一章练习任务')
  await commitDialog.getByRole('button', { name: /正式提交 V2/ }).click()
  await expect(page).toHaveURL(/\/goals\/[^/]+$/)
  await expect(page.getByText(/正式计划已提交/).first()).toBeVisible()

  await page.getByRole('tab', { name: /阶段与任务/ }).click()
  const goalPhaseCard = page.locator('.phase-card').first()
  await expect(goalPhaseCard.getByText('基础阶段', { exact: true })).toBeVisible()
  await goalPhaseCard.getByRole('button', { name: '开始阶段' }).click()
  await expect(goalPhaseCard.getByText('进行中').first()).toBeVisible()

  await page.locator('.data-table').getByRole('link', { name: taskTitle, exact: true }).click()
  await expect(page).toHaveURL(/\/tasks\/[^/]+$/)
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(taskTitle)
  await page.getByRole('button', { name: '开始执行', exact: true }).click()
  await expect(page.locator('.lifecycle-current').getByText('进行中').first()).toBeVisible()

  await page.getByLabel(/计划日期/).fill(today)
  await page.getByLabel(/计划时间/).fill('09:30')
  await page.getByLabel('预计耗时（分钟）', { exact: true }).fill('45')
  await page.getByRole('button', { name: /创建新的日常安排/ }).click()
  await expect(page.getByText(/已创建一条新的 PENDING 执行记录/).first()).toBeVisible()
  await expect(page.locator('.execution-row').first().getByText('待确认').first()).toBeVisible()

  await page.locator('.execution-row').first().getByRole('button', { name: /填写结果/ }).click()
  const confirmDialog = page.getByRole('dialog', { name: new RegExp(`确认「${taskTitle}」的执行结果`) })
  await expect(confirmDialog).toBeVisible()
  await confirmDialog.getByText('100% · 达到本次执行标准', { exact: true }).click()
  await confirmDialog.locator('#confirm-actual-date').fill(today)
  await confirmDialog.getByLabel(/实际成果描述/).fill('完成全部 20 道练习，正确率达到 90%。')
  await confirmDialog.getByRole('button', { name: '确认执行结果', exact: true }).click()
  await expect(page.getByText(/执行结果已确认并作为事实保存/).first()).toBeVisible()
  await expect(page.locator('.lifecycle-current').getByText('进行中').first()).toBeVisible()
  await expect(page.locator('.execution-row').first().getByText('100%').first()).toBeVisible()

  await page.getByRole('button', { name: /确认整体完成/ }).click()
  await page.getByRole('dialog', { name: '确认任务整体完成标准已满足？' }).getByRole('button', { name: '确认任务完成' }).click()
  await expect(page.getByText(/任务已完成。阶段需要独立验收/).first()).toBeVisible()
  await expect(page.locator('.lifecycle-current').getByText('已完成').first()).toBeVisible()

  await page.locator('.task-header-links').getByRole('link', { name: title, exact: true }).click()
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(title)
  await page.getByRole('tab', { name: /阶段与任务/ }).click()
  const readyPhaseCard = page.locator('.phase-card').first()
  await expect(readyPhaseCard.getByText('待验收').first()).toBeVisible()
  await readyPhaseCard.getByRole('button', { name: /执行阶段验收/ }).click()

  const phaseAcceptDialog = page.getByRole('dialog', { name: /阶段验收 · 基础阶段/ })
  await expect(phaseAcceptDialog).toBeVisible()
  await phaseAcceptDialog.getByText('PASS · 通过', { exact: true }).click()
  await phaseAcceptDialog.getByLabel(/验收说明/).fill('基础阶段的练习成果符合验收标准。')
  await phaseAcceptDialog.getByLabel(/验收证据/).fill('阶段自测正确率达到 90%')
  await phaseAcceptDialog.getByRole('button', { name: '记录验收结论' }).click()
  await expect(page.getByText(/阶段验收已记录：通过/).first()).toBeVisible()

  await expect(page.locator('.goal-header').getByText('待验收').first()).toBeVisible()
  await page.getByRole('tab', { name: /目标验收/ }).click()
  await expect(page.getByText('目标当前处于').first()).toBeVisible()
  await page.getByRole('button', { name: '执行目标验收', exact: true }).first().click()

  const goalAcceptDialog = page.getByRole('dialog', { name: new RegExp(`目标验收 · ${title}`) })
  await expect(goalAcceptDialog).toBeVisible()
  await goalAcceptDialog.getByText('PASS · 通过', { exact: true }).click()
  await goalAcceptDialog.getByLabel(/验收说明/).fill('目标整体完成标准已经满足，自测结果达到要求。')
  await goalAcceptDialog.getByLabel(/验收证据/).fill('最终自测 90 分，错题已全部整理')
  await goalAcceptDialog.getByRole('button', { name: '记录验收结论' }).click()
  await expect(page.getByText(/目标验收已记录：通过/).first()).toBeVisible()
  await expect(page.locator('.goal-header').getByText('已完成').first()).toBeVisible()

  await page.getByRole('navigation', { name: '一级导航' }).getByRole('link', { name: '行动记录', exact: true }).click()
  await expect(page).toHaveURL(/\/records$/)
  const recordCard = page.locator('.record-card').filter({ hasText: taskTitle }).first()
  await expect(recordCard).toBeVisible()
  await expect(recordCard.getByText('已确认').first()).toBeVisible()
  await expect(recordCard.getByText('100%', { exact: true }).first()).toBeVisible()
  await recordCard.getByRole('link', { name: /查看记录与反馈/ }).click()
  await expect(page).toHaveURL(/\/records\/[^/]+$/)
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(taskTitle)
  await page.getByRole('button', { name: /添加反馈/ }).first().click()

  const feedbackDialog = page.getByRole('dialog', { name: '添加执行反馈' })
  await feedbackDialog.getByLabel(/实际结果/).fill('按计划完成了全部练习，错误集中在应用题。')
  await feedbackDialog.getByLabel(/问题/).fill('应用题审题时间偏长。')
  await feedbackDialog.getByLabel(/原因分析/).fill('假设：对题型分类还不够熟悉。')
  await feedbackDialog.getByLabel(/下一步建议/).fill('下一次专门练习应用题并复盘审题步骤。')
  await feedbackDialog.getByRole('button', { name: '保存反馈', exact: true }).click()
  await expect(page.getByText(/反馈已独立保存/).first()).toBeVisible()
  await expect(page.getByText('按计划完成了全部练习，错误集中在应用题。').first()).toBeVisible()
})

test('移动端信息架构：六项一级导航可用、页面不产生横向滚动', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto('/today')
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
  const mobileNav = page.getByRole('navigation', { name: '移动端主导航' })
  await expect(mobileNav).toBeVisible()
  await expect(mobileNav.getByRole('link')).toHaveCount(6)
  await expect(mobileNav.locator('.mobile-nav-label')).toHaveText(['总览', '今日', '目标', '任务', '记录', '设置'])
  await mobileNav.getByRole('link', { name: '目标' }).click()
  await expect(page).toHaveURL(/\/goals$/)
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('我的目标')
  const hasOverflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1)
  expect(hasOverflow).toBe(false)
  await mobileNav.getByRole('link', { name: '设置' }).click()
  await expect(page).toHaveURL(/\/settings$/)
  await expect(page.getByRole('heading', { level: 1 })).toContainText('只保存在这台设备')
  expect(await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1)).toBe(false)
})

test('总览入口与旧路由兼容：根路径进入真实总览页，一级导航与设置入口保持可用', async ({ page }) => {
  await page.goto('/')
  await expect(page).toHaveURL(/\/overview$/)
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('总览')
  await expect(page.getByText('了解当前进展，明确下一步行动。')).toBeVisible()
  await expect(page.getByRole('heading', { name: '下一步行动' })).toBeVisible()
  await expect(page.getByTestId('today-digest-section')).toBeVisible()

  const desktopNav = page.getByRole('navigation', { name: '一级导航' })
  await expect(desktopNav.getByRole('link')).toHaveCount(5)
  await expect(desktopNav.locator('.nav-label')).toHaveText(['总览', '今日', '目标', '任务', '行动记录'])
  const settingsNav = page.getByRole('navigation', { name: '设置导航' })
  await expect(settingsNav.getByRole('link', { name: '设置' })).toBeVisible()

  await page.goto('/today')
  await expect(page.getByRole('heading', { level: 1 })).toContainText('今天')
  await page.goto('/goals')
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('我的目标')
  await page.goto('/tasks')
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('下一步具体要做什么？')
  await page.goto('/records')
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('已经发生的行动，是事实。')
  await page.goto('/settings')
  await expect(page.getByRole('heading', { level: 1 })).toContainText('只保存在这台设备')
})

test('侧边栏折叠：收起后保留图标与设置入口，刷新后保持状态', async ({ page }) => {
  await page.goto('/overview')
  const shell = page.locator('.app-shell')
  const sidebar = page.locator('.sidebar')
  const toggle = page.getByRole('button', { name: '收起侧边栏' })
  await expect(toggle).toHaveAttribute('aria-expanded', 'true')

  const expandedWidth = await sidebar.evaluate((el) => el.getBoundingClientRect().width)
  expect(expandedWidth).toBeGreaterThan(150)

  await toggle.click()
  await expect(page.getByRole('button', { name: '展开侧边栏' })).toHaveAttribute('aria-expanded', 'false')
  await expect(shell).toHaveClass(/sidebar-collapsed/)
  await expect(sidebar).toHaveClass(/collapsed/)
  await expect.poll(async () => sidebar.evaluate((el) => el.getBoundingClientRect().width)).toBeLessThan(100)
  const collapsedWidth = await sidebar.evaluate((el) => el.getBoundingClientRect().width)
  expect(collapsedWidth).toBeGreaterThanOrEqual(44)
  await expect(page.getByRole('navigation', { name: '一级导航' }).getByRole('link')).toHaveCount(5)
  await expect(page.getByRole('navigation', { name: '设置导航' }).getByRole('link', { name: '设置' })).toBeVisible()

  await page.reload()
  await expect(page.getByRole('button', { name: '展开侧边栏' })).toBeVisible()
  await expect.poll(async () => sidebar.evaluate((el) => el.getBoundingClientRect().width)).toBeLessThan(100)

  await page.getByRole('button', { name: '展开侧边栏' }).click()
  await expect(page.getByRole('button', { name: '收起侧边栏' })).toBeVisible()
  await expect.poll(async () => sidebar.evaluate((el) => el.getBoundingClientRect().width)).toBeGreaterThan(150)
})

const responsiveViewports = [
  { width: 320, height: 568 },
  { width: 360, height: 740 },
  { width: 390, height: 844 },
]

for (const viewport of responsiveViewports) {
  test(`移动端响应式 ${viewport.width}×${viewport.height}：六项导航不溢出、标签不截断、点击区域达标`, async ({ page }) => {
    await page.setViewportSize(viewport)
    await page.goto('/today')
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible()

    const mobileNav = page.getByRole('navigation', { name: '移动端主导航' })
    await expect(mobileNav).toBeVisible()
    await expect(mobileNav.getByRole('link')).toHaveCount(6)

    const metrics = await page.evaluate(() => {
      const nav = document.querySelector('.mobile-nav') as HTMLElement
      const workspace = document.querySelector('.workspace') as HTMLElement
      const items = Array.from(nav.querySelectorAll('.mobile-nav-item')) as HTMLElement[]
      return {
        docScrollWidth: document.documentElement.scrollWidth,
        innerWidth: window.innerWidth,
        navScrollWidth: nav.scrollWidth,
        navClientWidth: nav.clientWidth,
        navHeight: nav.getBoundingClientRect().height,
        workspacePaddingBottom: Number.parseFloat(getComputedStyle(workspace).paddingBottom),
        items: items.map((item) => {
          const rect = item.getBoundingClientRect()
          const label = item.querySelector('.mobile-nav-label') as HTMLElement
          return {
            label: label.textContent?.trim() ?? '',
            width: rect.width,
            height: rect.height,
            left: rect.left,
            right: rect.right,
            labelTruncated: label.scrollWidth > label.clientWidth + 1,
          }
        }),
      }
    })

    expect(metrics.docScrollWidth).toBeLessThanOrEqual(metrics.innerWidth + 1)
    expect(metrics.navScrollWidth).toBeLessThanOrEqual(metrics.navClientWidth + 1)
    expect(metrics.workspacePaddingBottom).toBeGreaterThanOrEqual(metrics.navHeight)
    expect(metrics.items).toHaveLength(6)
    expect(metrics.items.map((item) => item.label)).toEqual(['总览', '今日', '目标', '任务', '记录', '设置'])
    for (const item of metrics.items) {
      expect(item.labelTruncated, `label ${item.label} should not be truncated`).toBe(false)
      expect(item.left).toBeGreaterThanOrEqual(-1)
      expect(item.right).toBeLessThanOrEqual(viewport.width + 1)
      expect(item.width).toBeGreaterThan(0)
      expect(item.height).toBeGreaterThanOrEqual(44)
    }

    await mobileNav.getByRole('link', { name: '目标' }).click()
    await expect(page).toHaveURL(/\/goals$/)
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true)
  })
}

test('设置页：业务时区校验、创建备份并校验备份文件', async ({ page }) => {
  await page.goto('/settings')
  await expect(page.getByRole('heading', { level: 1 })).toContainText('只保存在这台设备')
  const tzInput = page.getByLabel(/IANA 业务时区/)

  await tzInput.fill('Mars/Phobos')
  await page.getByRole('button', { name: '保存业务时区' }).click()
  await expect(page.locator('.timezone-card .error-text')).toContainText('有效的 IANA 时区')

  await tzInput.fill('Asia/Tokyo')
  await page.getByRole('button', { name: '保存业务时区' }).click()
  await expect(page.locator('.timezone-card .alert-success')).toContainText('只影响之后的日期解释与排程')
  await expect(page.locator('.timezone-card .help').first()).toContainText('当前生效：Asia/Tokyo')
  // Return the fixture to the test browser's business timezone.
  await tzInput.fill('Asia/Hong_Kong')
  await page.getByRole('button', { name: '保存业务时区' }).click()
  await expect(page.locator('.timezone-card .help').first()).toContainText('当前生效：Asia/Hong_Kong')

  await page.getByRole('button', { name: '创建新备份' }).click()
  await expect(page.getByText(/备份已创建并通过完整性校验/).first()).toBeVisible()
  const firstBackupRow = page.locator('.backups-table tbody tr').first()
  await expect(firstBackupRow).toBeVisible()
  await expect(firstBackupRow.getByText('有效 · 完整')).toBeVisible()
  await firstBackupRow.getByRole('button', { name: '校验' }).click()
  await expect(page.locator('.validation-result')).toContainText('最近校验通过')
  await expect(page.locator('.validation-result')).toContainText('SHA-256 匹配')
  await expect(page.locator('.validation-result')).toContainText('外键完整性 ok')
  await expect(firstBackupRow.getByRole('link', { name: '下载' })).toHaveAttribute('href', /\/api\/v1\/backups\/.+\/download/)
})

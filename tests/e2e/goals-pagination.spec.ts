import { expect, test, type Page, type Route } from '@playwright/test'

/**
 * B-07 Goals 列表分页。
 *
 * 这里只通过 page.route 拦截 GET /api/v1/goals，返回与真实接口相同的响应信封与
 * GoalListItem 结构，用于稳定触发 100 条分页边界；不写入任何生产数据，也不依赖后端改动。
 * 主流程（创建、详情等）仍由 app.spec.ts 的真实 API 测试覆盖。
 */

interface MockGoalListItem {
  id: string
  title: string
  description: string
  expectedResult: string
  completionCriteria: string[]
  startDate: string | null
  dueDate: string | null
  priority: 'HIGH' | 'MEDIUM' | 'LOW'
  status: string
  createdAt: string
  updatedAt: string
  deletedAt: string | null
  hasPhases: boolean
  phaseCount: number
  acceptedPhaseCount: number
  currentPhase: { id: string; name: string; sequence: number; status: string } | null
  taskCount: number
  completedTaskCount: number
}

function makeGoal(index: number, overrides: Partial<MockGoalListItem> = {}): MockGoalListItem {
  const suffix = String(index).padStart(3, '0')
  return {
    id: `goal-${suffix}`,
    title: `分页目标 ${suffix}`,
    description: `Goals 分页 E2E 夹具 ${suffix}`,
    expectedResult: `验收第 ${suffix} 个目标`,
    completionCriteria: ['完成分页验证'],
    startDate: null,
    dueDate: null,
    priority: 'MEDIUM',
    status: 'ACTIVE',
    createdAt: '2026-12-01T00:00:00.000Z',
    updatedAt: '2026-12-01T00:00:00.000Z',
    deletedAt: null,
    hasPhases: false,
    phaseCount: 0,
    acceptedPhaseCount: 0,
    currentPhase: null,
    taskCount: 0,
    completedTaskCount: 0,
    ...overrides,
  }
}

function makeGoals(start: number, count: number): MockGoalListItem[] {
  return Array.from({ length: count }, (_, index) => makeGoal(start + index))
}

function goalPage(data: MockGoalListItem[], page: number, total: number, pageSize = 100) {
  return {
    success: true,
    data,
    meta: {
      requestId: `e2e-goals-${page}`,
      pagination: { page, pageSize, total, totalPages: Math.max(1, Math.ceil(total / pageSize)) },
    },
  }
}

async function fulfillJson(route: Route, status: number, body: unknown) {
  await route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) })
}

function parseGoalParams(route: Route) {
  return new URL(route.request().url()).searchParams
}

const GOALS_LIST_PATTERN = /\/api\/v1\/goals(?:\?.*)?$/

async function cardTitles(page: Page) {
  return page.locator('.goal-card h3').allTextContents()
}

test('Goals 分页：第一页 → 加载更多 → 按 id 去重追加，total 使用 pagination.total', async ({ page }) => {
  const requests: URLSearchParams[] = []
  await page.route(GOALS_LIST_PATTERN, async (route) => {
    if (route.request().method() !== 'GET') return route.continue()
    const params = parseGoalParams(route)
    requests.push(params)
    if (params.get('page') === '2') {
      // 故意与第一页重叠 096~100，验证前端按 id 去重。
      return fulfillJson(route, 200, goalPage(makeGoals(96, 55), 2, 150))
    }
    return fulfillJson(route, 200, goalPage(makeGoals(1, 100), 1, 150))
  })

  await page.goto('/goals')
  await expect(page.locator('.goal-card')).toHaveCount(100)
  await expect(page.locator('.result-count')).toHaveText('共 150 个目标')
  await expect(page.locator('.load-more-progress')).toHaveText('已显示 100 / 共 150 个目标')

  expect(requests).toHaveLength(1)
  expect(Object.fromEntries(requests[0]!)).toMatchObject({ page: '1', pageSize: '100' })

  const button = page.getByTestId('goals-load-more')
  await expect(button).toBeVisible()
  await expect(button).toBeEnabled()
  await expect(button).toContainText('加载更多')
  await expect(button).toContainText('剩余 50 个')
  await expect(button).toHaveAttribute('aria-busy', 'false')
  await expect(page.locator('.loading-block')).toHaveCount(0)

  // 移动端：按钮高度 >= 44px，且不产生横向溢出。
  await page.setViewportSize({ width: 390, height: 844 })
  expect(await button.evaluate((element) => element.getBoundingClientRect().height)).toBeGreaterThanOrEqual(44)
  await expect.poll(async () => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true)

  await button.click()
  await expect(page.locator('.goal-card')).toHaveCount(150)
  await expect(button).toHaveCount(0)

  expect(requests).toHaveLength(2)
  expect(Object.fromEntries(requests[1]!)).toMatchObject({ page: '2', pageSize: '100' })
  const titles = await cardTitles(page)
  expect(titles).toHaveLength(150)
  expect(new Set(titles).size).toBe(150)
  expect(titles.filter((title) => title === '分页目标 100')).toHaveLength(1)
  expect(titles).toContain('分页目标 150')
  await expect(page.locator('.result-count')).toHaveText('共 150 个目标')
  await expect(page.locator('.load-more-progress')).toHaveText('已显示 150 / 共 150 个目标')
  await expect(page.locator('.error-block')).toHaveCount(0)
})

test('Goals 分页：筛选与关键词变化重新请求 page1 并整体替换', async ({ page }) => {
  const requests: URLSearchParams[] = []
  await page.route(GOALS_LIST_PATTERN, async (route) => {
    if (route.request().method() !== 'GET') return route.continue()
    const params = parseGoalParams(route)
    requests.push(params)
    if (params.get('keyword') === '报告') {
      return fulfillJson(route, 200, goalPage([makeGoal(900, { title: '报告目标', status: 'ACTIVE' })], 1, 1))
    }
    if (params.get('status') === 'ACTIVE') {
      return fulfillJson(route, 200, goalPage([
        makeGoal(201, { title: '进行中目标一', status: 'ACTIVE' }),
        makeGoal(202, { title: '进行中目标二', status: 'ACTIVE' }),
      ], 1, 2))
    }
    if (params.get('page') === '2') {
      return fulfillJson(route, 200, goalPage(makeGoals(101, 50), 2, 150))
    }
    return fulfillJson(route, 200, goalPage(makeGoals(1, 100), 1, 150))
  })

  await page.goto('/goals')
  await expect(page.locator('.goal-card')).toHaveCount(100)
  await page.getByTestId('goals-load-more').click()
  await expect(page.locator('.goal-card')).toHaveCount(150)

  requests.length = 0
  await page.getByLabel('目标状态').selectOption('ACTIVE')
  await expect(page.locator('.goal-card')).toHaveCount(2)
  await expect(page.locator('.result-count')).toHaveText('找到 2 个符合条件的目标')
  await expect(page.getByTestId('goals-load-more')).toHaveCount(0)

  expect(requests.length).toBeGreaterThan(0)
  for (const params of requests) {
    expect(params.get('page')).toBe('1')
    expect(params.get('pageSize')).toBe('100')
    expect(params.get('status')).toBe('ACTIVE')
  }
  expect(await cardTitles(page)).toEqual(['进行中目标一', '进行中目标二'])
  expect(await page.locator('.goal-card').filter({ hasText: '分页目标 001' }).count()).toBe(0)

  requests.length = 0
  await page.locator('#goal-search').fill('报告')
  await expect(page.locator('.goal-card')).toHaveCount(1)
  await expect(page.locator('.result-count')).toHaveText('找到 1 个符合条件的目标')
  expect(requests.length).toBeGreaterThan(0)
  expect(Object.fromEntries(requests.at(-1)!)).toMatchObject({
    page: '1', pageSize: '100', status: 'ACTIVE', keyword: '报告',
  })
  expect(await cardTitles(page)).toEqual(['报告目标'])
  await expect(page.getByTestId('goals-load-more')).toHaveCount(0)
})

test('Goals 分页：第二页加载态独立，失败保留已加载目标并可重试', async ({ page }) => {
  const requests: URLSearchParams[] = []
  let releaseSecondPage: (() => void) | undefined
  let secondPageAttempts = 0

  await page.route(GOALS_LIST_PATTERN, async (route) => {
    if (route.request().method() !== 'GET') return route.continue()
    const params = parseGoalParams(route)
    requests.push(params)
    if (params.get('page') === '2') {
      secondPageAttempts += 1
      if (secondPageAttempts === 1) {
        await new Promise<void>((resolve) => { releaseSecondPage = resolve })
        return fulfillJson(route, 500, {
          success: false,
          error: { code: 'INTERNAL_ERROR', message: '第 2 页暂时不可用，请稍后重试。', details: [] },
          meta: { requestId: 'e2e-goals-error' },
        })
      }
      return fulfillJson(route, 200, goalPage(makeGoals(101, 50), 2, 150))
    }
    return fulfillJson(route, 200, goalPage(makeGoals(1, 100), 1, 150))
  })

  await page.goto('/goals')
  await expect(page.locator('.goal-card')).toHaveCount(100)
  const button = page.getByTestId('goals-load-more')
  await button.click()

  // 后续页加载中：保留第一页内容，不显示首屏 loading/error，按钮进入禁用加载态。
  await expect.poll(() => Boolean(releaseSecondPage)).toBe(true)
  await expect(button).toBeDisabled()
  await expect(button).toContainText('正在加载更多')
  await expect(button).toHaveAttribute('aria-busy', 'true')
  await expect(page.locator('.goal-card')).toHaveCount(100)
  await expect(page.locator('.loading-block')).toHaveCount(0)
  await expect(page.locator('.error-block')).toHaveCount(0)

  releaseSecondPage!()
  const loadMoreError = page.locator('.load-more-error')
  await expect(loadMoreError).toBeVisible()
  await expect(loadMoreError).toHaveAttribute('role', 'alert')
  await expect(loadMoreError).toContainText('第 2 页暂时不可用')
  // 失败后：已加载目标与总数保留，首屏错误块不出现，重试按钮带剩余数量。
  await expect(page.locator('.goal-card')).toHaveCount(100)
  await expect(page.locator('.result-count')).toHaveText('共 150 个目标')
  await expect(page.locator('.load-more-progress')).toHaveText('已显示 100 / 共 150 个目标')
  await expect(page.locator('.error-block')).toHaveCount(0)
  await expect(page.locator('.loading-block')).toHaveCount(0)
  await expect(button).toBeEnabled()
  await expect(button).toContainText('重试加载更多')
  await expect(button).toContainText('剩余 50 个')
  await expect(button).toHaveAttribute('aria-busy', 'false')

  await button.click()
  await expect(page.locator('.goal-card')).toHaveCount(150)
  await expect(page.locator('.load-more-error')).toHaveCount(0)
  await expect(page.getByTestId('goals-load-more')).toHaveCount(0)
  await expect(page.locator('.load-more-progress')).toHaveText('已显示 150 / 共 150 个目标')
  expect(requests.map((params) => params.get('page'))).toEqual(['1', '2', '2'])
  expect(secondPageAttempts).toBe(2)
  const titles = await cardTitles(page)
  expect(new Set(titles).size).toBe(150)
  expect(titles).toContain('分页目标 150')
})

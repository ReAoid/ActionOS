import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type { FastifyInstance } from 'fastify'
import type { WorkingPlan } from '@actionos/schemas'
import { buildApp, type AppContext } from '../src/app.js'
import { loadConfig } from '../src/config.js'
import { newId } from '../src/lib/time.js'

export interface TestHarness {
  app: FastifyInstance
  ctx: AppContext
  dir: string
  close: () => Promise<void>
}

export async function createHarness(): Promise<TestHarness> {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'actionos-test-'))
  const config = loadConfig({
    ...process.env,
    ACTIONOS_DATA_DIR: dir,
    ACTIONOS_PORT: '3456',
    ACTIONOS_LOG_LEVEL: 'silent',
    NODE_ENV: 'test',
  })
  const { app, ctx } = await buildApp(config)
  return {
    app,
    ctx,
    dir,
    close: async () => {
      await app.close()
      fs.rmSync(dir, { recursive: true, force: true })
    },
  }
}

export async function api(
  app: FastifyInstance,
  method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE',
  url: string,
  payload?: unknown,
  headers: Record<string, string> = {},
) {
  return app.inject({
    method,
    url,
    headers: {
      ...(payload !== undefined ? { 'content-type': 'application/json' } : {}),
      ...headers,
    },
    ...(payload !== undefined ? { payload: JSON.stringify(payload) } : {}),
  })
}

export async function ok<T = any>(response: Promise<any> | any): Promise<T> {
  const res = await response
  if (res.statusCode < 200 || res.statusCode >= 300) {
    throw new Error(`Expected success but got ${res.statusCode}: ${res.body}`)
  }
  const body = res.json()
  if (!body.success) throw new Error(`Expected success: ${res.body}`)
  return body.data as T
}

export async function expectStatus(response: Promise<any> | any, status: number, code?: string) {
  const res = await response
  if (res.statusCode !== status) throw new Error(`Expected ${status} but got ${res.statusCode}: ${res.body}`)
  if (code) {
    const body = res.json()
    if (body.error?.code !== code) throw new Error(`Expected error ${code} but got ${res.body}`)
  }
  return res.json()
}

export async function createGoal(
  app: FastifyInstance,
  overrides: Record<string, unknown> = {},
): Promise<any> {
  return ok(
    api(app, 'POST', '/api/v1/goals', {
      title: '通过考试',
      description: '系统学习并通过考试',
      expectedResult: '达到录取标准',
      completionCriteria: ['完成所有考试科目'],
      startDate: '2026-12-20',
      dueDate: '2027-06-30',
      ...overrides,
    }),
  )
}

export function phaseInput(goalId: string, sequence: number, name: string, extra: Record<string, unknown> = {}) {
  return {
    id: newId(),
    goalId,
    name,
    description: `${name}描述`,
    expectedResult: `${name}预期成果`,
    acceptanceCriteria: [`${name}验收标准`],
    requiredEvidence: [],
    sequence,
    ...extra,
  }
}

export function taskInput(goalId: string, phaseId: string | null, title: string, extra: Record<string, unknown> = {}) {
  return {
    id: newId(),
    goalId,
    phaseId,
    title,
    description: `${title}的执行内容`,
    completionCriteria: [`${title}整体完成`],
    execution30: `${title}完成最小行动`,
    execution60: `${title}达到正常标准`,
    execution100: `${title}完成拓展标准`,
    ...extra,
  }
}

export async function getWorkspace(app: FastifyInstance, goalId: string): Promise<any> {
  return ok(api(app, 'GET', `/api/v1/goals/${goalId}/working-plan`))
}

export async function saveWorkspace(
  app: FastifyInstance,
  goalId: string,
  plan: WorkingPlan,
  token?: { revision: number; etag: string; baseVersionId: string },
): Promise<any> {
  const workspace = token ?? (await getWorkspace(app, goalId))
  return ok(
    api(
      app,
      'PUT',
      `/api/v1/goals/${goalId}/working-plan`,
      { baseVersionId: workspace.baseVersionId, expectedRevision: workspace.revision, plan },
      { 'If-Match': workspace.etag },
    ),
  )
}

export async function commitWorkspace(
  app: FastifyInstance,
  goalId: string,
  reason: string,
  options: { baseVersionId?: string; expectedRevision?: number; reopenPhaseIds?: string[] } = {},
): Promise<any> {
  const workspace = await getWorkspace(app, goalId)
  return ok(
    api(app, 'POST', `/api/v1/goals/${goalId}/working-plan/commit`, {
      baseVersionId: options.baseVersionId ?? workspace.baseVersionId,
      expectedRevision: options.expectedRevision ?? workspace.revision,
      changeReason: reason,
      reopenPhaseIds: options.reopenPhaseIds ?? [],
    }),
  )
}

export async function createPlanFixture(
  app: FastifyInstance,
  options: {
    phases?: Array<{ name: string; extra?: Record<string, unknown> }>
    tasks?: Array<{ title: string; phaseIndex?: number | null; extra?: Record<string, unknown> }>
    goalOverrides?: Record<string, unknown>
  },
) {
  const created = await createGoal(app, options.goalOverrides)
  const goalId = created.goal.id as string
  const workspace = await getWorkspace(app, goalId)
  const plan = workspace.plan as WorkingPlan
  const phases = (options.phases ?? []).map((phase, index) => phaseInput(goalId, index + 1, phase.name, phase.extra ?? {}))
  plan.phases = phases
  const tasks = (options.tasks ?? []).map((task) =>
    taskInput(
      goalId,
      task.phaseIndex === null || task.phaseIndex === undefined ? null : phases[task.phaseIndex]!.id,
      task.title,
      task.extra ?? {},
    ),
  )
  plan.tasks = tasks
  if (phases.length > 0 || tasks.length > 0) {
    const saved = await saveWorkspace(app, goalId, plan, workspace)
    const committed = await commitWorkspace(app, goalId, '建立正式计划', { baseVersionId: saved.baseVersionId })
    // New working-plan objects receive their official server-assigned IDs at commit.
    // Fixtures expose those stable IDs to tests, just as the UI reloads them after commit.
    const officialPlan = committed.workingPlan.plan as WorkingPlan
    phases.forEach((phase, index) => {
      phase.id = officialPlan.phases[index]!.id
    })
    tasks.forEach((task, index) => {
      const officialTask = officialPlan.tasks[index]!
      task.id = officialTask.id
      task.phaseId = officialTask.phaseId
    })
    return { ...created, goalId, phases, tasks, plan: officialPlan, commit: committed }
  }
  return { ...created, goalId, phases, tasks, plan, commit: null }
}

export async function scheduleTask(
  app: FastifyInstance,
  taskId: string,
  plannedDate: string,
  extra: Record<string, unknown> = {},
  key: string = newId(),
) {
  return ok(
    api(
      app,
      'PUT',
      `/api/v1/tasks/${taskId}/schedule`,
      { plannedDate, plannedTime: '09:00', estimatedDuration: 30, ...extra },
      { 'Idempotency-Key': key },
    ),
  )
}

export async function startTask(app: FastifyInstance, taskId: string) {
  return ok(api(app, 'POST', `/api/v1/tasks/${taskId}/actions`, { action: 'START' }))
}

export async function completeTask(app: FastifyInstance, taskId: string) {
  return ok(api(app, 'POST', `/api/v1/tasks/${taskId}/actions`, { action: 'COMPLETE' }))
}

export async function confirmRecord(
  app: FastifyInstance,
  recordId: string,
  result: number | 'NOT_EXECUTED',
  extra: Record<string, unknown> = {},
) {
  return ok(
    api(app, 'POST', `/api/v1/execution-records/${recordId}/confirm`, {
      result,
      ...(typeof result === 'number' ? { actualDate: '2026-12-20' } : {}),
      ...extra,
    }),
  )
}

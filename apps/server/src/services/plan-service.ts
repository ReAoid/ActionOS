import { createHash } from 'node:crypto'
import type { z } from 'zod'
import {
  goalCreateSchema,
  goalsQuerySchema,
  type GoalCreateInput,
  type WorkingPlan,
  type goalActionSchema,
  type goalRuntimePatchSchema,
  type workingPlanCommitSchema,
  type workingPlanRestoreSchema,
  type workingPlanUpdateSchema,
  type workingPlanValidateSchema,
} from '@actionos/schemas'
import { SCHEMA_VERSION } from '@actionos/shared'
import type { AppDatabase } from '../db/database.js'
import type { planWorkspaces } from '../db/schema.js'
import {
  acceptedPhaseChanged,
  diffPlans,
  diffSummary,
  goalFromCreate,
  initialWorkingPlan,
  parseSnapshotJson,
  parseWorkingPlanJson,
  validatePlanDocument,
  type PlanValidationResult,
} from '../domain/plan.js'
import {
  executionRecordDto,
  feedbackDto,
  goalAcceptanceDto,
  goalDto,
  phaseAcceptanceDto,
  phaseDto,
  planVersionDto,
  taskDto,
  workspaceDto,
} from '../dto.js'
import { appError, businessError, invalidState, notFound } from '../errors.js'
import { newId, nowIso } from '../lib/time.js'
import { createRepositories, type Repositories } from '../repositories/index.js'
import { evaluateGoalPrerequisites, getCurrentPlanTasks, getEffectivePhases, getHeadVersion } from './workflow.js'

type GoalActionInput = z.infer<typeof goalActionSchema>
type GoalRuntimeInput = z.infer<typeof goalRuntimePatchSchema>
type WorkspaceUpdateInput = z.infer<typeof workingPlanUpdateSchema>
type WorkspaceValidateInput = z.infer<typeof workingPlanValidateSchema>
type WorkspaceCommitInput = z.infer<typeof workingPlanCommitSchema>
type WorkspaceRestoreInput = z.infer<typeof workingPlanRestoreSchema>

export interface WorkspaceToken {
  expectedRevision?: number
  ifMatch?: string | null
}

export function etagForWorkspace(row: typeof planWorkspaces.$inferSelect): string {
  const hash = createHash('sha256')
    .update(`${row.id}|${row.goalId}|${row.baseVersionId}|${row.revision}|${row.updatedAt}|${row.workingPlanJson}`)
    .digest('hex')
    .slice(0, 32)
  return `"${hash}"`
}

function canonicalPlan(plan: WorkingPlan): WorkingPlan {
  return {
    goal: plan.goal,
    phases: [...plan.phases].sort((a, b) => a.sequence - b.sequence),
    tasks: plan.tasks,
    taskDependencies: [...plan.taskDependencies].sort((a, b) =>
      `${a.taskId}::${a.dependsOnTaskId}`.localeCompare(`${b.taskId}::${b.dependsOnTaskId}`),
    ),
    environmentRelations: [...plan.environmentRelations].sort((a, b) =>
      `${a.taskId}::${a.environmentId}`.localeCompare(`${b.taskId}::${b.environmentId}`),
    ),
  }
}

function workspaceResponse(row: typeof planWorkspaces.$inferSelect) {
  return { ...workspaceDto(row), etag: etagForWorkspace(row) }
}

function normalizeEtag(value: string | null | undefined): string | null {
  if (!value) return null
  return value.trim().replace(/^W\//, '').replace(/^"|"$/g, '')
}

export function assertWorkspaceToken(
  row: typeof planWorkspaces.$inferSelect,
  token: WorkspaceToken,
): void {
  if (token.expectedRevision === undefined && !token.ifMatch) {
    throw appError(
      'VALIDATION_ERROR',
      '更新工作区时必须携带并发校验令牌：expectedRevision 或 If-Match。',
      [{ path: 'expectedRevision', message: '请先读取 Working Plan，再使用返回的 revision / ETag 更新。' }],
    )
  }
  if (token.expectedRevision !== undefined && token.expectedRevision !== row.revision) {
    throw appError('VERSION_CONFLICT', 'Working Plan 已被其他操作修改，请重新读取并审阅最新内容。', [
      { path: 'expectedRevision', message: `当前 revision 为 ${row.revision}。` },
    ])
  }
  if (token.ifMatch) {
    const expected = etagForWorkspace(row).replace(/^"|"$/g, '')
    if (normalizeEtag(token.ifMatch) !== expected) {
      throw appError('VERSION_CONFLICT', 'Working Plan 已被其他操作修改，请重新读取并审阅最新内容。', [
        { path: 'If-Match', message: '工作区 ETag 已变化。' },
      ])
    }
  }
}

export class PlanService {
  constructor(private readonly database: AppDatabase) {}

  private repos(): Repositories {
    return createRepositories(this.database.db)
  }

  private getGoalRow(repos: Repositories, goalId: string, includeDeleted = false) {
    const row = repos.goals.findById(goalId)
    if (!row || (!includeDeleted && row.deletedAt)) throw notFound('目标')
    return row
  }

  private getWorkspaceRow(repos: Repositories, goalId: string) {
    const row = repos.plans.findWorkspaceByGoal(goalId)
    if (!row) throw appError('DATABASE_UNAVAILABLE', '目标缺少 Working Plan，数据状态不完整。')
    return row
  }

  private identityErrors(repos: Repositories, plan: WorkingPlan, goalId: string): PlanValidationResult['errors'] {
    const errors: PlanValidationResult['errors'] = []
    const phaseIds = plan.phases.map((item) => item.id)
    const taskIds = plan.tasks.map((item) => item.id)
    for (const collision of repos.phases.findGoalIdsByIds(phaseIds)) {
      if (collision.goalId !== goalId) {
        errors.push({ path: 'phases', message: `阶段 ID ${collision.id} 已属于其他目标。`, code: 'ID_COLLISION' })
      }
    }
    for (const collision of repos.tasks.findGoalIdsByIds(taskIds)) {
      if (collision.goalId !== goalId) {
        errors.push({ path: 'tasks', message: `任务 ID ${collision.id} 已属于其他目标。`, code: 'ID_COLLISION' })
      }
    }
    return errors
  }

  private validateCandidate(
    repos: Repositories,
    goalId: string,
    plan: WorkingPlan,
    basePlan?: WorkingPlan,
    acceptedPhaseIds?: Set<string>,
  ): PlanValidationResult {
    const result = validatePlanDocument(plan, {
      goalId,
      environmentIds: repos.plans.listActiveEnvironmentIds(),
      acceptedPhaseIds,
    })
    result.errors.push(...this.identityErrors(repos, plan, goalId))
    if (basePlan && acceptedPhaseIds) {
      for (const phase of plan.phases) {
        if (acceptedPhaseIds.has(phase.id) && acceptedPhaseChanged(basePlan, plan, phase.id)) {
          if (!result.requiredConfirmations.some((item) => item.phaseId === phase.id)) {
            result.requiredConfirmations.push({
              path: `phases.${phase.id}`,
              code: 'REOPEN_ACCEPTED_PHASE',
              phaseId: phase.id,
              message: `阶段“${phase.name}”已经验收通过；提交时请明确选择重新打开该阶段。`,
            })
          }
        }
      }
    }
    return result
  }

  private acceptedPhaseIds(repos: Repositories, goalId: string): Set<string> {
    return new Set(
      repos.phases
        .findByGoal(goalId)
        .filter((phase) => phase.status === 'ACCEPTED' && !phase.deletedAt && !phase.removedFromPlanAt)
        .map((phase) => phase.id),
    )
  }

  private buildSnapshot(repos: Repositories, plan: WorkingPlan) {
    const envIds = [...new Set(plan.environmentRelations.map((relation) => relation.environmentId))]
    const envMap = new Map(repos.plans.findEnvironmentsByIds(envIds).map((row) => [row.id, row]))
    return {
      goal: plan.goal,
      phases: plan.phases,
      tasks: plan.tasks,
      taskDependencies: plan.taskDependencies,
      environmentRelations: plan.environmentRelations.map((relation) => {
        const env = envMap.get(relation.environmentId)
        if (!env || env.deletedAt) {
          throw businessError('工作区引用了不存在或已删除的环境。', [
            { path: 'environmentRelations', message: relation.environmentId },
          ])
        }
        return {
          taskId: relation.taskId,
          environmentId: relation.environmentId,
          environmentName: env.name,
          environmentDescription: env.description,
        }
      }),
    }
  }

  private summarizePlan(repos: Repositories, goalId: string) {
    const phaseRows = getEffectivePhases(repos, goalId)
    const taskRows = getCurrentPlanTasks(repos, goalId)
    const allPhaseMap = new Map(repos.phases.findByGoal(goalId).map((phase) => [phase.id, phase]))
    const acceptanceRows = repos.acceptances.listPhaseAcceptancesByPhaseIds(phaseRows.map((phase) => phase.id))
    const latestByPhase = new Map<string, (typeof acceptanceRows)[number]>()
    for (const acceptance of acceptanceRows) {
      if (!latestByPhase.has(acceptance.phaseId)) latestByPhase.set(acceptance.phaseId, acceptance)
    }
    const taskIdsForGoal = new Set(taskRows.map((task) => task.id))
    const relationByTask = new Map<string, number>()
    for (const relation of repos.tasks.listTaskEnvironments()) {
      if (taskIdsForGoal.has(relation.taskId)) {
        relationByTask.set(relation.taskId, (relationByTask.get(relation.taskId) ?? 0) + 1)
      }
    }
    const phases = phaseRows.map((phase) => {
      const phaseTasks = taskRows.filter((task) => task.phaseId === phase.id)
      const latest = latestByPhase.get(phase.id)
      return {
        ...phaseDto(phase),
        progress: {
          completedTasks: phaseTasks.filter((task) => task.status === 'COMPLETED').length,
          totalTasks: phaseTasks.length,
        },
        latestAcceptance: latest ? phaseAcceptanceDto(latest) : null,
      }
    })
    const tasks = taskRows.map((task) => ({
      ...taskDto(task),
      phaseName: task.phaseId ? allPhaseMap.get(task.phaseId)?.name ?? null : null,
      dependencyCount: relationByTask.get(task.id) ?? 0,
    }))
    return { phaseRows, taskRows, allPhaseMap, phases, tasks }
  }

  createGoal(input: GoalCreateInput) {
    const parsed = goalCreateSchema.parse(input)
    const now = nowIso()
    const goalId = newId()
    const versionId = newId()
    const workspaceId = newId()
    const goalDefinition = goalFromCreate({
      id: goalId,
      title: parsed.title,
      description: parsed.description,
      expectedResult: parsed.expectedResult,
      completionCriteria: parsed.completionCriteria,
      startDate: parsed.startDate ?? null,
      dueDate: parsed.dueDate ?? null,
    })
    const plan = initialWorkingPlan(goalDefinition)
    const snapshot = { ...plan, environmentRelations: [] }
    const goal = {
      id: goalId,
      title: parsed.title,
      description: parsed.description,
      expectedResult: parsed.expectedResult,
      completionCriteriaJson: JSON.stringify(parsed.completionCriteria),
      startDate: parsed.startDate ?? null,
      dueDate: parsed.dueDate ?? null,
      priority: parsed.priority,
      status: 'ACTIVE' as const,
      createdAt: now,
      updatedAt: now,
      deletedAt: null,
    }
    const version = {
      id: versionId,
      goalId,
      versionNumber: 1,
      parentVersionId: null,
      snapshotJson: JSON.stringify(snapshot),
      changeReason: '创建目标并初始化正式计划',
      createdAt: now,
    }
    const workspace = {
      id: workspaceId,
      goalId,
      baseVersionId: versionId,
      workingPlanJson: JSON.stringify(plan),
      revision: 0,
      updatedAt: now,
    }
    this.database.db.transaction((tx) => {
      const repos = createRepositories(tx)
      repos.goals.insert(goal)
      repos.plans.insertVersion(version)
      repos.plans.insertWorkspace(workspace)
    })
    return {
      goal: goalDto(goal),
      planVersion: planVersionDto(version),
      workingPlan: workspaceResponse(workspace),
    }
  }

  listGoals(query: z.infer<typeof goalsQuerySchema>) {
    const repos = this.repos()
    const { rows, total } = repos.goals.list(query)
    const items = rows.map((row) => {
      const phaseRows = getEffectivePhases(repos, row.id)
      const taskRows = getCurrentPlanTasks(repos, row.id)
      const current =
        phaseRows.find((p) => p.status === 'ACTIVE') ??
        phaseRows.find((p) => p.status === 'PENDING_ACCEPTANCE') ??
        phaseRows.find((p) => p.status !== 'ACCEPTED') ??
        null
      return {
        ...goalDto(row),
        hasPhases: phaseRows.length > 0,
        phaseCount: phaseRows.length,
        acceptedPhaseCount: phaseRows.filter((p) => p.status === 'ACCEPTED').length,
        currentPhase: current ? { id: current.id, name: current.name, sequence: current.sequence, status: current.status } : null,
        taskCount: taskRows.length,
        completedTaskCount: taskRows.filter((t) => t.status === 'COMPLETED').length,
      }
    })
    return {
      items,
      pagination: {
        page: query.page,
        pageSize: query.pageSize,
        total,
        totalPages: Math.max(1, Math.ceil(total / query.pageSize)),
      },
    }
  }

  getGoal(goalId: string) {
    const repos = this.repos()
    const row = this.getGoalRow(repos, goalId)
    const head = getHeadVersion(repos, goalId)
    const { phases, tasks } = this.summarizePlan(repos, goalId)
    return {
      goal: goalDto(row),
      headVersion: head ? planVersionDto(head) : null,
      phases,
      tasks,
    }
  }

  private derivedCurrentPhase(phaseRows: ReturnType<typeof getEffectivePhases>) {
    return (
      phaseRows.find((p) => p.status === 'ACTIVE') ??
      phaseRows.find((p) => p.status === 'PENDING_ACCEPTANCE') ??
      phaseRows.find((p) => p.status !== 'ACCEPTED') ??
      null
    )
  }

  getGoalOverview(goalId: string) {
    const repos = this.repos()
    const goal = this.getGoalRow(repos, goalId)
    const head = getHeadVersion(repos, goalId)
    const workspace = this.getWorkspaceRow(repos, goalId)
    const { phaseRows, allPhaseMap, phases: phaseSummaries, tasks: taskSummaries } = this.summarizePlan(repos, goalId)
    const recentRecords = repos.executions.listRecentByGoal(goalId, 8).map(({ record, task }) => ({
      ...executionRecordDto(record),
      taskTitle: task.title,
      phaseName: task.phaseId ? allPhaseMap.get(task.phaseId)?.name ?? null : null,
    }))
    const recentFeedbacks = repos.feedbacks.listRecentByGoal(goalId, 5).map(feedbackDto)
    const goalAcceptanceRows = repos.acceptances.listGoalAcceptancesByGoalByAcceptedAt(goalId).map(goalAcceptanceDto)
    const basePlan = parseSnapshotJson(head!.snapshotJson)
    const workingPlan = parseWorkingPlanJson(workspace.workingPlanJson)
    const changes = diffPlans(basePlan, workingPlan, this.acceptedPhaseIds(repos, goalId))
    const current = this.derivedCurrentPhase(phaseRows)
    const acceptedCount = phaseRows.filter((p) => p.status === 'ACCEPTED').length
    return {
      goal: goalDto(goal),
      headVersion: head ? planVersionDto(head) : null,
      workspace: {
        baseVersionId: workspace.baseVersionId,
        revision: workspace.revision,
        updatedAt: workspace.updatedAt,
        hasUncommittedChanges: changes.length > 0 && workspace.baseVersionId === head?.id,
      },
      hasPhases: phaseRows.length > 0,
      currentPhase: current
        ? { id: current.id, name: current.name, sequence: current.sequence, status: current.status }
        : null,
      progress: phaseRows.length > 0 ? { acceptedPhases: acceptedCount, totalPhases: phaseRows.length } : null,
      phases: phaseSummaries,
      tasks: taskSummaries,
      recentRecords,
      recentFeedbacks,
      goalAcceptances: goalAcceptanceRows,
      prerequisites: (() => {
        const p = evaluateGoalPrerequisites(repos, goalId)
        return { met: p.met, reasons: p.reasons }
      })(),
      schemaVersion: SCHEMA_VERSION,
      generatedAt: nowIso(),
    }
  }

  updateGoalRuntime(goalId: string, input: GoalRuntimeInput) {
    const repos = this.repos()
    this.getGoalRow(repos, goalId)
    const now = nowIso()
    repos.goals.update(goalId, { priority: input.priority, updatedAt: now })
    return goalDto(this.getGoalRow(repos, goalId, true)!)
  }

  goalAction(goalId: string, input: GoalActionInput) {
    const repos = this.repos()
    const goal = this.getGoalRow(repos, goalId)
    const now = nowIso()
    let nextStatus: string
    if (input.action === 'PAUSE') {
      if (goal.status !== 'ACTIVE') throw invalidState('只有进行中的目标可以暂停。')
      nextStatus = 'ON_HOLD'
    } else if (input.action === 'RESUME') {
      if (goal.status !== 'ON_HOLD') throw invalidState('只有已暂停的目标可以恢复。')
      nextStatus = 'ACTIVE'
    } else if (input.action === 'TERMINATE') {
      if (!['ACTIVE', 'ON_HOLD', 'PENDING_ACCEPTANCE'].includes(goal.status)) {
        throw invalidState('当前目标状态不允许终止。')
      }
      nextStatus = 'TERMINATED'
    } else if (input.action === 'REQUEST_ACCEPTANCE') {
      if (goal.status !== 'ACTIVE') throw invalidState('只有进行中的目标可以申请进入待验收状态。')
      const prereq = evaluateGoalPrerequisites(repos, goalId)
      if (!prereq.met) {
        throw businessError('目标尚未满足验收前置条件。', prereq.reasons.map((message) => ({ message })))
      }
      nextStatus = 'PENDING_ACCEPTANCE'
    } else {
      throw invalidState('不支持的目标操作。')
    }
    repos.goals.update(goalId, { status: nextStatus, updatedAt: now })
    return goalDto(this.getGoalRow(repos, goalId, true)!)
  }

  softDeleteGoal(goalId: string) {
    const repos = this.repos()
    const goal = this.getGoalRow(repos, goalId, true)
    if (!goal.deletedAt) {
      const now = nowIso()
      repos.goals.update(goalId, { deletedAt: now, updatedAt: now })
    }
    return goalDto(this.getGoalRow(repos, goalId, true)!)
  }

  restoreGoal(goalId: string) {
    const repos = this.repos()
    const goal = this.getGoalRow(repos, goalId, true)
    if (goal.deletedAt) {
      const now = nowIso()
      repos.goals.update(goalId, { deletedAt: null, updatedAt: now })
    }
    return goalDto(this.getGoalRow(repos, goalId, true)!)
  }

  getWorkingPlan(goalId: string) {
    const repos = this.repos()
    this.getGoalRow(repos, goalId)
    return workspaceResponse(this.getWorkspaceRow(repos, goalId))
  }

  updateWorkingPlan(goalId: string, input: WorkspaceUpdateInput, token: WorkspaceToken) {
    return this.database.db.transaction((tx) => {
      const repos = createRepositories(tx)
      this.getGoalRow(repos, goalId)
      const workspace = this.getWorkspaceRow(repos, goalId)
      const head = getHeadVersion(repos, goalId)
      if (!head || workspace.baseVersionId !== head.id || input.baseVersionId !== head.id) {
        throw appError('VERSION_CONFLICT', '正式计划基准已变化，请重新读取 Working Plan 后审阅。', [
          { path: 'baseVersionId', message: 'baseVersionId 与当前正式 HEAD 不一致。' },
        ])
      }
      assertWorkspaceToken(workspace, {
        expectedRevision: input.expectedRevision ?? token.expectedRevision,
        ifMatch: token.ifMatch,
      })
      if (input.plan.goal.id !== goalId) {
        throw appError('BUSINESS_RULE_VIOLATION', 'Working Plan 的 Goal ID 与路径不一致。', [
          { path: 'plan.goal.id', message: '不允许在目标工作区中修改 Goal ID。' },
        ])
      }
      const validation = this.validateCandidate(repos, goalId, input.plan)
      if (validation.errors.length > 0) {
        throw appError('BUSINESS_RULE_VIOLATION', 'Working Plan 未通过领域校验，草稿未保存。', validation.errors)
      }
      const plan = canonicalPlan(input.plan)
      const now = nowIso()
      repos.plans.updateWorkspace(workspace.id, {
        workingPlanJson: JSON.stringify(plan),
        revision: workspace.revision + 1,
        updatedAt: now,
      })
      return workspaceResponse(this.getWorkspaceRow(repos, goalId))
    })
  }

  validateWorkingPlan(goalId: string, input: WorkspaceValidateInput) {
    const repos = this.repos()
    this.getGoalRow(repos, goalId)
    const workspace = this.getWorkspaceRow(repos, goalId)
    const head = getHeadVersion(repos, goalId)
    if (!head) throw appError('DATABASE_UNAVAILABLE', '目标缺少正式版本。')
    const storedPlan = parseWorkingPlanJson(workspace.workingPlanJson)
    const plan = input.plan ?? storedPlan
    const basePlan = parseSnapshotJson(head.snapshotJson)
    const accepted = this.acceptedPhaseIds(repos, goalId)
    const validation = this.validateCandidate(repos, goalId, plan, basePlan, accepted)
    const baseVersionId = input.baseVersionId ?? workspace.baseVersionId
    const baseMatchesHead = baseVersionId === head.id
    if (!baseMatchesHead) {
      validation.errors.push({
        path: 'baseVersionId',
        message: '工作区基准与当前正式 HEAD 不一致，请重新读取。',
        code: 'VERSION_CONFLICT',
      })
    }
    const changes = diffPlans(basePlan, plan, accepted)
    return {
      valid: validation.errors.length === 0,
      errors: validation.errors,
      warnings: validation.warnings,
      requiredConfirmations: validation.requiredConfirmations,
      baseVersionId,
      headVersionId: head.id,
      baseMatchesHead,
      diff: { summary: diffSummary(changes), changes },
    }
  }

  getWorkingPlanDiff(goalId: string) {
    const repos = this.repos()
    this.getGoalRow(repos, goalId)
    const workspace = this.getWorkspaceRow(repos, goalId)
    const head = getHeadVersion(repos, goalId)
    if (!head) throw appError('DATABASE_UNAVAILABLE', '目标缺少正式版本。')
    const basePlan = parseSnapshotJson(head.snapshotJson)
    const workingPlan = parseWorkingPlanJson(workspace.workingPlanJson)
    const accepted = this.acceptedPhaseIds(repos, goalId)
    const changes = diffPlans(basePlan, workingPlan, accepted)
    return {
      headVersionId: head.id,
      workspaceBaseVersionId: workspace.baseVersionId,
      baseMatchesHead: workspace.baseVersionId === head.id,
      summary: diffSummary(changes),
      changes,
      requiredReopenPhaseIds: [...accepted].filter((phaseId) => acceptedPhaseChanged(basePlan, workingPlan, phaseId)),
      changesAgainstCurrentHead: diffPlans(basePlan, parseSnapshotJson(head.snapshotJson), accepted),
    }
  }

  commitWorkingPlan(goalId: string, input: WorkspaceCommitInput) {
    return this.database.db.transaction((tx) => {
      const repos = createRepositories(tx)
      const goal = this.getGoalRow(repos, goalId)
      if (goal.status === 'TERMINATED') throw invalidState('已终止的目标不能提交正式计划变更。')
      const workspace = this.getWorkspaceRow(repos, goalId)
      const head = getHeadVersion(repos, goalId)
      if (!head || workspace.baseVersionId !== head.id || input.baseVersionId !== head.id) {
        throw appError('VERSION_CONFLICT', '正式计划已经发生变化，请重新读取 Working Plan 并审阅差异后再提交。', [
          { path: 'baseVersionId', message: 'baseVersionId 与当前正式 HEAD 不一致。' },
        ])
      }
      if (workspace.revision !== input.expectedRevision) {
        throw appError('VERSION_CONFLICT', 'Working Plan 草稿修订已变化，请重新读取、审阅后再提交。', [
          { path: 'expectedRevision', message: `当前 revision 为 ${workspace.revision}。` },
        ])
      }
      const draftPlan = canonicalPlan(parseWorkingPlanJson(workspace.workingPlanJson))
      if (draftPlan.goal.id !== goalId) throw businessError('Working Plan 的 Goal ID 与路径不一致。')
      const basePlan = parseSnapshotJson(head.snapshotJson)
      const accepted = this.acceptedPhaseIds(repos, goalId)
      const validation = this.validateCandidate(repos, goalId, draftPlan, basePlan, accepted)
      if (validation.errors.length > 0) {
        throw businessError('正式计划未通过校验，未创建新版本。', validation.errors)
      }
      const reopenPhaseIds = [...new Set(input.reopenPhaseIds)]
      if (reopenPhaseIds.length > 1) {
        throw businessError('一次正式计划提交最多重新打开一个阶段。', [
          { path: 'reopenPhaseIds', message: '请分轮处理多个已验收阶段的重开与恢复。' },
        ])
      }
      if (reopenPhaseIds.length > 0) {
        const activeReopen = repos.phases
          .findByGoal(goalId)
          .filter((phase) => !phase.removedFromPlanAt && !phase.deletedAt && phase.statusBeforeHold === 'ACCEPTED')
        if (activeReopen.length > 0) {
          throw invalidState('上一轮阶段重新打开的恢复流程尚未结束，不能再次启动新一轮阶段重开。')
        }
      }
      for (const phaseId of reopenPhaseIds) {
        const phase = repos.phases.findById(phaseId)
        const inPlan = draftPlan.phases.some((item) => item.id === phaseId)
        if (!phase || phase.goalId !== goalId || !inPlan || phase.removedFromPlanAt || phase.deletedAt) {
          throw businessError('reopenPhaseIds 包含不属于当前计划阶段的 ID。', [{ path: 'reopenPhaseIds', message: phaseId }])
        }
        if (phase.status !== 'ACCEPTED') {
          throw invalidState('只有当前状态为 ACCEPTED 的阶段可以通过正式计划重新打开。', [
            { path: 'reopenPhaseIds', message: `${phase.name} 当前状态为 ${phase.status}` },
          ])
        }
      }
      const changingAccepted = [...accepted].filter((phaseId) => acceptedPhaseChanged(basePlan, draftPlan, phaseId))
      const missingReopen = changingAccepted.filter((id) => !reopenPhaseIds.includes(id))
      if (missingReopen.length > 0) {
        throw businessError('本次变更修改了已验收阶段的正式定义，必须明确选择重新打开受影响阶段。', missingReopen.map((id) => ({
          path: 'reopenPhaseIds',
          message: `请选择重新打开阶段 ${draftPlan.phases.find((p) => p.id === id)?.name ?? id}`,
        })))
      }
      // Draft IDs are opaque local editing handles. The server assigns the formal
      // persistent identities for newly created objects inside the commit transaction.
      const plan = this.assignOfficialIds(repos, goalId, draftPlan)
      const changes = diffPlans(basePlan, plan, accepted)
      const hasChanges = changes.some((change) => change.category !== 'REOPEN_ACCEPTED_PHASE')
      if (!hasChanges && reopenPhaseIds.length === 0) {
        throw businessError('Working Plan 与当前正式版本一致，没有可提交的正式计划变更。')
      }
      const snapshot = this.buildSnapshot(repos, plan)
      const versionId = newId()
      const versionNumber = head.versionNumber + 1
      const now = nowIso()
      this.syncFormalTables(repos, goalId, plan, now)
      const originalGoalStatus = goal.status
      for (const phaseId of reopenPhaseIds) {
        this.markReopenFlow(repos, goalId, phaseId, now)
      }
      repos.goals.update(goalId, {
        title: plan.goal.title,
        description: plan.goal.description,
        expectedResult: plan.goal.expectedResult,
        completionCriteriaJson: JSON.stringify(plan.goal.completionCriteria),
        startDate: plan.goal.startDate ?? null,
        dueDate: plan.goal.dueDate ?? null,
        status:
          originalGoalStatus === 'COMPLETED' || originalGoalStatus === 'PENDING_ACCEPTANCE'
            ? 'ACTIVE'
            : originalGoalStatus,
        updatedAt: now,
      })
      this.reconcilePhaseStates(repos, goalId, now)
      repos.plans.insertVersion({
        id: versionId,
        goalId,
        versionNumber,
        parentVersionId: head.id,
        snapshotJson: JSON.stringify(snapshot),
        changeReason: input.changeReason,
        createdAt: now,
      })
      repos.plans.updateWorkspace(workspace.id, {
        baseVersionId: versionId,
        workingPlanJson: JSON.stringify(plan),
        revision: workspace.revision + 1,
        updatedAt: now,
      })
      const versionRow = repos.plans.findVersionById(versionId)!
      const workspaceRow = this.getWorkspaceRow(repos, goalId)
      return {
        planVersion: planVersionDto(versionRow),
        workingPlan: workspaceResponse(workspaceRow),
        goal: goalDto(this.getGoalRow(repos, goalId)),
        diff: { summary: diffSummary(changes), changes },
        reopenedPhaseIds: reopenPhaseIds,
      }
    })
  }

  private assignOfficialIds(repos: Repositories, goalId: string, plan: WorkingPlan): WorkingPlan {
    const existingPhaseIds = new Set(repos.phases.findIdsByGoal(goalId))
    const existingTaskIds = new Set(repos.tasks.findIdsByGoal(goalId))
    const phaseIdMap = new Map<string, string>()
    const taskIdMap = new Map<string, string>()
    for (const phase of plan.phases) {
      if (!existingPhaseIds.has(phase.id)) phaseIdMap.set(phase.id, newId())
    }
    for (const task of plan.tasks) {
      if (!existingTaskIds.has(task.id)) taskIdMap.set(task.id, newId())
    }
    if (phaseIdMap.size === 0 && taskIdMap.size === 0) return plan
    return {
      goal: plan.goal,
      phases: plan.phases.map((phase) => ({ ...phase, id: phaseIdMap.get(phase.id) ?? phase.id })),
      tasks: plan.tasks.map((task) => ({
        ...task,
        id: taskIdMap.get(task.id) ?? task.id,
        phaseId: task.phaseId ? phaseIdMap.get(task.phaseId) ?? task.phaseId : null,
      })),
      taskDependencies: plan.taskDependencies.map((dependency) => ({
        taskId: taskIdMap.get(dependency.taskId) ?? dependency.taskId,
        dependsOnTaskId: taskIdMap.get(dependency.dependsOnTaskId) ?? dependency.dependsOnTaskId,
      })),
      environmentRelations: plan.environmentRelations.map((relation) => ({
        ...relation,
        taskId: taskIdMap.get(relation.taskId) ?? relation.taskId,
      })),
    }
  }

  private syncFormalTables(repos: Repositories, goalId: string, plan: WorkingPlan, now: string) {
    // Move all phase sequences in this Goal out of the positive range first.
    // This makes arbitrary reorders and reuse of an old sequence number safe under UNIQUE(goal_id, sequence).
    const existingPhases = repos.phases.findByGoal(goalId)
    if (existingPhases.length > 0) {
      const lowest = Math.min(0, ...existingPhases.map((row) => row.sequence))
      for (const [index, row] of existingPhases.entries()) {
        repos.phases.update(row.id, { sequence: lowest - 1 - index })
      }
    }
    const existingPhaseMap = new Map(existingPhases.map((row) => [row.id, row]))
    const workingPhaseIds = new Set(plan.phases.map((phase) => phase.id))
    for (const phase of plan.phases) {
      const existing = existingPhaseMap.get(phase.id)
      const formal = {
        goalId,
        name: phase.name,
        description: phase.description,
        expectedResult: phase.expectedResult,
        acceptanceCriteriaJson: JSON.stringify(phase.acceptanceCriteria),
        requiredEvidenceJson: JSON.stringify(phase.requiredEvidence),
        sequence: phase.sequence,
        removedFromPlanAt: null,
        updatedAt: now,
      }
      if (existing) {
        repos.phases.update(phase.id, formal)
      } else {
        repos.phases.insert({
          id: phase.id,
          ...formal,
          startDate: null,
          dueDate: null,
          status: 'NOT_STARTED',
          statusBeforeHold: null,
          createdAt: now,
          deletedAt: null,
        })
      }
    }
    for (const row of existingPhases) {
      if (!workingPhaseIds.has(row.id) && !row.removedFromPlanAt) {
        repos.phases.update(row.id, { removedFromPlanAt: now, updatedAt: now })
      }
    }

    const existingTasks = repos.tasks.findByGoal(goalId)
    const existingTaskMap = new Map(existingTasks.map((row) => [row.id, row]))
    const workingTaskIds = new Set(plan.tasks.map((task) => task.id))
    const formalTask = (task: WorkingPlan['tasks'][number]) => ({
      goalId,
      phaseId: task.phaseId ?? null,
      title: task.title,
      description: task.description,
      completionCriteriaJson: JSON.stringify(task.completionCriteria),
      execution30: task.execution30,
      execution60: task.execution60,
      execution100: task.execution100,
      removedFromPlanAt: null,
      updatedAt: now,
    })
    for (const task of plan.tasks) {
      const existing = existingTaskMap.get(task.id)
      if (existing) {
        repos.tasks.update(task.id, formalTask(task))
      } else {
        repos.tasks.insert({
          id: task.id,
          ...formalTask(task),
          plannedDate: null,
          plannedTime: null,
          estimatedDuration: null,
          priority: 'MEDIUM',
          status: 'TODO',
          createdAt: now,
          deletedAt: null,
        })
      }
    }
    for (const row of existingTasks) {
      if (!workingTaskIds.has(row.id) && !row.removedFromPlanAt) {
        repos.tasks.update(row.id, { removedFromPlanAt: now, updatedAt: now })
      }
    }
    const allTaskIds = [...new Set([...existingTasks.map((row) => row.id), ...plan.tasks.map((task) => task.id)])]
    repos.tasks.deleteDependenciesByTaskIds(allTaskIds)
    repos.tasks.deleteTaskEnvironmentsByTaskIds(allTaskIds)
    for (const dependency of plan.taskDependencies) {
      repos.tasks.insertDependency({ ...dependency, createdAt: now })
    }
    for (const relation of plan.environmentRelations) {
      repos.tasks.insertTaskEnvironment(relation)
    }
  }

  private markReopenFlow(repos: Repositories, goalId: string, reopenPhaseId: string, now: string) {
    const target = repos.phases.findById(reopenPhaseId)
    if (!target) return
    repos.plans.deleteReopenScopesByTarget(reopenPhaseId)
    const affected = repos.phases
      .findEffectiveByGoal(goalId)
      .filter((phase) => phase.sequence >= target.sequence)
    for (const phase of affected) {
      if (phase.id === reopenPhaseId) {
        repos.phases.update(phase.id, { statusBeforeHold: 'ACCEPTED', status: 'ON_HOLD', updatedAt: now })
        continue
      }
      repos.plans.insertReopenScope({
        id: newId(),
        goalId,
        targetPhaseId: reopenPhaseId,
        phaseId: phase.id,
        priorStatus: phase.status,
        priorBeforeHold: phase.statusBeforeHold,
        createdAt: now,
      })
      if (phase.status !== 'ON_HOLD') {
        repos.phases.update(phase.id, { statusBeforeHold: phase.status, status: 'ON_HOLD', updatedAt: now })
      }
    }
  }

  private phaseTaskRows(repos: Repositories, phaseId: string) {
    return repos.tasks
      .findByPhaseId(phaseId)
      .filter((task) => !task.removedFromPlanAt && !task.deletedAt && task.status !== 'CANCELLED')
  }

  private reconcilePhaseStates(repos: Repositories, goalId: string, now: string) {
    for (const phase of getEffectivePhases(repos, goalId)) {
      if (phase.status === 'PENDING_ACCEPTANCE') {
        const phaseTasks = this.phaseTaskRows(repos, phase.id)
        const ready = phaseTasks.length > 0 && phaseTasks.every((task) => task.status === 'COMPLETED')
        if (!ready) repos.phases.update(phase.id, { status: 'ACTIVE', updatedAt: now })
      }
    }
    for (const phase of getEffectivePhases(repos, goalId)) {
      if (phase.status === 'ACTIVE') {
        const phaseTasks = this.phaseTaskRows(repos, phase.id)
        if (phaseTasks.length > 0 && phaseTasks.every((task) => task.status === 'COMPLETED')) {
          repos.phases.update(phase.id, { status: 'PENDING_ACCEPTANCE', updatedAt: now })
        }
      }
    }
  }

  restoreWorkingPlan(goalId: string, input: WorkspaceRestoreInput) {
    return this.database.db.transaction((tx) => {
      const repos = createRepositories(tx)
      this.getGoalRow(repos, goalId)
      const workspace = this.getWorkspaceRow(repos, goalId)
      const head = getHeadVersion(repos, goalId)
      if (!head || input.baseVersionId !== head.id || workspace.baseVersionId !== head.id) {
        throw appError('VERSION_CONFLICT', '正式计划已经发生变化，请重新读取后再恢复历史版本到工作区。', [
          { path: 'baseVersionId', message: 'baseVersionId 与当前正式 HEAD 不一致。' },
        ])
      }
      const source = repos.plans.findVersionById(input.sourceVersionId)
      if (!source || source.goalId !== goalId) throw notFound('历史正式版本')
      const restored = canonicalPlan(parseSnapshotJson(source.snapshotJson))
      if (restored.goal.id !== goalId) throw businessError('历史版本快照与当前目标不一致。')
      const now = nowIso()
      repos.plans.updateWorkspace(workspace.id, {
        // HEAD and base stay where they are: restoration only fills the editable workspace.
        workingPlanJson: JSON.stringify(restored),
        revision: workspace.revision + 1,
        updatedAt: now,
      })
      return {
        workingPlan: workspaceResponse(this.getWorkspaceRow(repos, goalId)),
        headVersionId: head.id,
        sourceVersionId: source.id,
        message: '历史版本已复制到 Working Plan；正式 HEAD 未改变，请重新审阅并正式提交。',
      }
    })
  }

  listVersions(goalId: string) {
    const repos = this.repos()
    this.getGoalRow(repos, goalId)
    return repos.plans.listVersionsByGoal(goalId).map(planVersionDto)
  }

  getVersion(versionId: string) {
    const row = this.repos().plans.findVersionById(versionId)
    if (!row) throw notFound('正式计划版本')
    return planVersionDto(row)
  }

  getSnapshot(versionId: string) {
    const row = this.repos().plans.findVersionById(versionId)
    if (!row) throw notFound('正式计划版本')
    return {
      version: planVersionDto(row),
      snapshot: JSON.parse(row.snapshotJson) as unknown,
    }
  }
}

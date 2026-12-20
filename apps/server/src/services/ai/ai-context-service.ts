import { storedResultToApi } from '@actionos/shared'
import { parseWorkingPlanJson } from '../../domain/plan.js'
import {
  feedbackDto,
  goalAcceptanceDto,
  goalDto,
  phaseAcceptanceDto,
  phaseDto,
  taskDto,
} from '../../dto.js'
import { appError, notFound } from '../../errors.js'
import type { Repositories } from '../../repositories/index.js'
import { getHeadVersion } from '../workflow.js'
import {
  sceneTemplatePlaceholders,
  type AiPromptSceneDefinition,
} from './ai-prompt-library.js'
import { FAIL_REASON_OPTIONS_TEXT, formatNowInTimeZone } from './ai-prompt-service.js'

export interface BuildSceneContextInput {
  repos: Repositories
  goalId: string
  scene: AiPromptSceneDefinition
  userInput: Record<string, unknown>
  now: Date
  timeZone: string
}

export interface BuiltSceneContext {
  placeholders: Record<string, string>
  dataScope: string[]
}

const SCOPE_LABELS: Record<string, string> = {
  USER_INPUT_JSON: '用户本次填写的结构化输入',
  GOAL_CONTEXT_JSON: '目标正式定义（名称、描述、预期结果、完成标准、正式日期）、状态 / 优先级与可用环境列表',
  WORKING_PLAN_JSON: '当前 Working Plan 的阶段、任务正式定义、任务依赖与环境关联',
  PLAN_VERSION_CONTEXT_JSON: '当前正式版本 HEAD 与 Working Plan 工作区基准信息',
  PHASE_CONTEXT_JSON: '阶段定义、验收标准、必需证据与运行时状态',
  TASK_CONTEXT_JSON: '任务正式定义、完成标准、30/60/100 执行标准、运行时状态与日程字段',
  EXECUTION_RECORDS_JSON: '相关执行记录与反馈（最多 100 条记录、50 条反馈）',
  ACCEPTANCE_CONTEXT_JSON: '阶段 / 目标验收标准与历史验收记录',
  AVAILABLE_TIME_JSON: '用户本次填写的可用时间',
  SCHEDULE_CONTEXT_JSON: '指定日期的已有安排与已排期任务',
}

/**
 * Builds scene-specific placeholder values for docs/17 prompt templates.
 * Only placeholders referenced by the selected scene template are assembled,
 * following docs/17 §1.3 and docs/08 §12 data-minimization rules.
 */
export class AiContextService {
  build(input: BuildSceneContextInput): BuiltSceneContext {
    const { repos, goalId, scene, userInput, now, timeZone } = input
    const goalRow = repos.goals.findById(goalId)
    if (!goalRow || goalRow.deletedAt) throw notFound('目标')
    const workspace = repos.plans.findWorkspaceByGoal(goalId)
    if (!workspace) throw appError('DATABASE_UNAVAILABLE', '目标缺少 Working Plan，数据状态不完整。')
    const head = getHeadVersion(repos, goalId)
    if (!head) throw appError('DATABASE_UNAVAILABLE', '目标缺少正式版本。')
    const plan = parseWorkingPlanJson(workspace.workingPlanJson)
    const goalPayload = goalDto(goalRow)

    const effectivePhases = repos.phases.findEffectiveByGoal(goalId)
    const phaseById = new Map(effectivePhases.map((phase) => [phase.id, phase]))
    const currentTasks = repos.tasks
      .findByGoal(goalId)
      .filter((task) => !task.deletedAt && !task.removedFromPlanAt)
    const taskById = new Map(currentTasks.map((task) => [task.id, task]))

    let targetPhaseId: string | null = null
    let targetTaskId: string | null = null
    if (scene.code === 'PLAN-002') {
      const entityType = String(userInput.target_entity_type ?? '')
      const entityId = String(userInput.target_entity_id ?? '')
      if (entityType === 'PHASE') {
        if (!phaseById.has(entityId)) {
          throw appError('VALIDATION_ERROR', '所选阶段不在当前计划的有效阶段中。', [
            { path: 'inputs.target_entity_id', message: '请选择当前计划中的有效阶段。' },
          ])
        }
        targetPhaseId = entityId
      } else if (entityType === 'TASK') {
        const task = taskById.get(entityId)
        if (!task) {
          throw appError('VALIDATION_ERROR', '所选任务不在当前计划的任务中。', [
            { path: 'inputs.target_entity_id', message: '请选择当前计划中的有效任务。' },
          ])
        }
        targetTaskId = entityId
        targetPhaseId = task.phaseId
      }
    } else if (scene.code === 'EXEC-002') {
      const taskId = String(userInput.task_id ?? '')
      const task = taskById.get(taskId)
      if (!task) {
        throw appError('VALIDATION_ERROR', '所选任务不在当前计划的任务中。', [
          { path: 'inputs.task_id', message: '请选择当前计划中的有效任务。' },
        ])
      }
      targetTaskId = taskId
      targetPhaseId = task.phaseId
    } else if (scene.code === 'ACCEPT-001') {
      const phaseId = String(userInput.phase_id ?? '')
      if (!phaseById.has(phaseId)) {
        throw appError('VALIDATION_ERROR', '所选阶段不在当前计划的有效阶段中。', [
          { path: 'inputs.phase_id', message: '请选择当前计划中的有效阶段。' },
        ])
      }
      targetPhaseId = phaseId
    } else if (scene.code === 'ACCEPT-002') {
      const id = String(userInput.goal_id ?? '')
      if (id !== goalId) {
        throw appError('VALIDATION_ERROR', '目标 ID 与当前目标不一致。', [
          { path: 'inputs.goal_id', message: '只能对当前目标进行验收分析。' },
        ])
      }
    }

    const selectPhases = () => {
      if (scene.code === 'ACCEPT-001' && targetPhaseId) {
        return effectivePhases.filter((phase) => phase.id === targetPhaseId)
      }
      if (scene.code === 'PLAN-002') {
        return targetPhaseId ? effectivePhases.filter((phase) => phase.id === targetPhaseId) : []
      }
      if (targetPhaseId) return effectivePhases.filter((phase) => phase.id === targetPhaseId)
      return effectivePhases
    }

    const selectTasks = () => {
      if (targetTaskId) return currentTasks.filter((task) => task.id === targetTaskId)
      if (targetPhaseId) return currentTasks.filter((task) => task.phaseId === targetPhaseId)
      return currentTasks
    }

    const phaseContext = () =>
      selectPhases().map((phase) => {
        const dto = phaseDto(phase)
        const tasks = currentTasks.filter((task) => task.phaseId === phase.id)
        return {
          id: dto.id,
          name: dto.name,
          description: dto.description,
          expectedResult: dto.expectedResult,
          acceptanceCriteria: dto.acceptanceCriteria,
          requiredEvidence: dto.requiredEvidence,
          sequence: dto.sequence,
          status: dto.status,
          statusBeforeHold: dto.statusBeforeHold,
          startDate: dto.startDate,
          dueDate: dto.dueDate,
          progress: {
            completedTasks: tasks.filter((task) => task.status === 'COMPLETED').length,
            totalTasks: tasks.length,
          },
        }
      })

    const taskContext = () =>
      selectTasks().map((task) => {
        const dto = taskDto(task)
        return {
          id: dto.id,
          phaseId: dto.phaseId,
          title: dto.title,
          description: dto.description,
          completionCriteria: dto.completionCriteria,
          execution30: dto.execution30,
          execution60: dto.execution60,
          execution100: dto.execution100,
          status: dto.status,
          priority: dto.priority,
          plannedDate: dto.plannedDate,
          plannedTime: dto.plannedTime,
          estimatedDuration: dto.estimatedDuration,
        }
      })

    const executionContext = () => {
      let startDate: string | undefined
      let endDate: string | undefined
      if (scene.code === 'EXEC-001' && userInput.review_period && typeof userInput.review_period === 'object') {
        const period = userInput.review_period as { start?: string; end?: string }
        startDate = period.start
        endDate = period.end
      }
      const { rows } = repos.executions.listJoined({
        page: 1,
        pageSize: 100,
        goalId,
        ...(targetTaskId ? { taskId: targetTaskId } : {}),
        ...(scene.code === 'ACCEPT-001' && targetPhaseId ? { phaseId: targetPhaseId } : {}),
        ...(startDate ? { startDate } : {}),
        ...(endDate ? { endDate } : {}),
        sortBy: 'recordDate',
        sortOrder: 'desc',
      })
      const records = rows.map(({ record, task, phase }) => ({
        id: record.id,
        taskId: record.taskId,
        taskTitle: task.title,
        phaseId: task.phaseId,
        phaseName: phase?.name ?? null,
        plannedDate: record.plannedDate,
        actualDate: record.actualDate,
        recordDate: record.actualDate ?? record.plannedDate,
        result: storedResultToApi(record.result),
        status: record.status,
        actualContent: record.actualContent,
        blocker: record.blocker,
        note: record.note,
        source: record.plannedDate === null && record.planVersionId === null ? 'MANUAL' : 'PLANNED',
        createdAt: record.createdAt,
      }))
      const feedbackRows = targetTaskId
        ? repos.feedbacks.listByTask(targetTaskId)
        : repos.feedbacks.listRecentByGoal(goalId, 50)
      const feedbacks = feedbackRows
        .filter((row) => !row.deletedAt)
        .map((row) => {
          const dto = feedbackDto(row)
          return {
            id: dto.id,
            taskId: dto.taskId,
            executionRecordId: dto.executionRecordId,
            observedAt: dto.observedAt,
            originalPlan: dto.originalPlan,
            actualResult: dto.actualResult,
            deviation: dto.deviation,
            problem: dto.problem,
            causeAnalysis: dto.causeAnalysis,
            nextAction: dto.nextAction,
          }
        })
      return { records, feedbacks }
    }

    const acceptanceContext = () => {
      const phaseIds = selectPhases().map((phase) => phase.id)
      const phaseAcceptances = repos.acceptances.listPhaseAcceptancesByPhaseIds(phaseIds).map((row) => {
        const dto = phaseAcceptanceDto(row)
        return {
          id: dto.id,
          phaseId: dto.phaseId,
          planVersionId: dto.planVersionId,
          result: dto.result,
          evidence: dto.evidence,
          reason: dto.reason,
          acceptedAt: dto.acceptedAt,
        }
      })
      const goalAcceptances = repos.acceptances.listGoalAcceptancesByGoalByAcceptedAt(goalId).map((row) => {
        const dto = goalAcceptanceDto(row)
        return {
          id: dto.id,
          goalId: dto.goalId,
          planVersionId: dto.planVersionId,
          result: dto.result,
          evidence: dto.evidence,
          reason: dto.reason,
          acceptedAt: dto.acceptedAt,
        }
      })
      return {
        goal: {
          id: goalRow.id,
          expectedResult: goalRow.expectedResult,
          completionCriteria: goalPayload.completionCriteria,
          status: goalRow.status,
        },
        phases: selectPhases().map((phase) => {
          const dto = phaseDto(phase)
          return {
            id: dto.id,
            name: dto.name,
            status: dto.status,
            expectedResult: dto.expectedResult,
            acceptanceCriteria: dto.acceptanceCriteria,
            requiredEvidence: dto.requiredEvidence,
          }
        }),
        phaseAcceptances,
        goalAcceptances,
      }
    }

    const availableTimeContext = () => ({
      plan_date: userInput.plan_date ?? null,
      available_minutes: userInput.available_minutes ?? null,
      available_time_slots: userInput.available_time_slots ?? [],
      preferred_task_count: userInput.preferred_task_count ?? null,
      temporary_constraints: userInput.temporary_constraints ?? null,
      special_focus: userInput.special_focus ?? null,
    })

    const scheduleContext = () => {
      const date = String(userInput.plan_date ?? '')
      const scheduledRecords = repos.executions
        .listSchedule(date)
        .filter(({ task }) => task.goalId === goalId)
        .map(({ record, task, phase }) => ({
          recordId: record.id,
          taskId: task.id,
          taskTitle: task.title,
          phaseId: task.phaseId,
          phaseName: phase?.name ?? null,
          plannedDate: record.plannedDate,
          plannedTime: task.plannedTime,
          estimatedDuration: task.estimatedDuration,
          status: record.status,
          result: storedResultToApi(record.result),
        }))
      const plannedTasks = currentTasks
        .filter((task) => task.plannedDate !== null)
        .map((task) => {
          const dto = taskDto(task)
          return {
            id: dto.id,
            title: dto.title,
            phaseId: dto.phaseId,
            status: dto.status,
            priority: dto.priority,
            plannedDate: dto.plannedDate,
            plannedTime: dto.plannedTime,
            estimatedDuration: dto.estimatedDuration,
          }
        })
      return { date, scheduledRecords, plannedTasks }
    }

    const used = new Set(sceneTemplatePlaceholders(scene.code))
    const placeholders: Record<string, string> = {}
    const json = (value: unknown) => JSON.stringify(value, null, 2)

    if (used.has('CURRENT_DATETIME')) placeholders.CURRENT_DATETIME = formatNowInTimeZone(now, timeZone)
    if (used.has('TIMEZONE')) placeholders.TIMEZONE = timeZone
    if (used.has('USER_INPUT_JSON')) placeholders.USER_INPUT_JSON = json(userInput)
    if (used.has('GOAL_CONTEXT_JSON')) {
      placeholders.GOAL_CONTEXT_JSON = json({
        goal: {
          id: goalPayload.id,
          title: goalPayload.title,
          description: goalPayload.description,
          expectedResult: goalPayload.expectedResult,
          completionCriteria: goalPayload.completionCriteria,
          startDate: goalPayload.startDate,
          dueDate: goalPayload.dueDate,
          status: goalPayload.status,
          priority: goalPayload.priority,
        },
        availableEnvironments: repos.plans
          .listAllEnvironments()
          .filter((env) => !env.deletedAt)
          .map((env) => ({ id: env.id, name: env.name, description: env.description ?? null })),
      })
    }
    if (used.has('WORKING_PLAN_JSON')) {
      placeholders.WORKING_PLAN_JSON = json({
        goalId,
        baseVersionId: workspace.baseVersionId,
        phases: plan.phases,
        tasks: plan.tasks,
        taskDependencies: plan.taskDependencies,
        environmentRelations: plan.environmentRelations,
      })
    }
    if (used.has('PLAN_VERSION_CONTEXT_JSON')) {
      placeholders.PLAN_VERSION_CONTEXT_JSON = json({
        headVersion: {
          id: head.id,
          versionNumber: head.versionNumber,
          changeReason: head.changeReason,
          createdAt: head.createdAt,
        },
        workspace: {
          baseVersionId: workspace.baseVersionId,
          revision: workspace.revision,
          updatedAt: workspace.updatedAt,
        },
        baseMatchesHead: workspace.baseVersionId === head.id,
      })
    }
    if (used.has('PHASE_CONTEXT_JSON')) placeholders.PHASE_CONTEXT_JSON = json(phaseContext())
    if (used.has('TASK_CONTEXT_JSON')) placeholders.TASK_CONTEXT_JSON = json(taskContext())
    if (used.has('EXECUTION_RECORDS_JSON')) placeholders.EXECUTION_RECORDS_JSON = json(executionContext())
    if (used.has('ACCEPTANCE_CONTEXT_JSON')) placeholders.ACCEPTANCE_CONTEXT_JSON = json(acceptanceContext())
    if (used.has('AVAILABLE_TIME_JSON')) placeholders.AVAILABLE_TIME_JSON = json(availableTimeContext())
    if (used.has('SCHEDULE_CONTEXT_JSON')) placeholders.SCHEDULE_CONTEXT_JSON = json(scheduleContext())
    if (used.has('FAIL_REASON_OPTIONS')) placeholders.FAIL_REASON_OPTIONS = FAIL_REASON_OPTIONS_TEXT

    const dataScope = [
      '用户本次填写的结构化输入',
      ...[...used]
        .filter((key) => SCOPE_LABELS[key])
        .map((key) => SCOPE_LABELS[key]!),
      '不包含：数据库路径、其他目标的数据、内部错误堆栈、与本次场景无关的历史数据',
    ]

    return { placeholders, dataScope }
  }
}

import { createHash } from 'node:crypto'
import type { z } from 'zod'
import type {
  batchConfirmSchema,
  confirmRecordSchema,
  executionQuerySchema,
  manualRecordSchema,
  scheduleBodySchema,
  scheduleQuerySchema,
} from '@actionos/schemas'
import { apiResultToStored } from '@actionos/shared'
import type { AppDatabase } from '../db/database.js'
import type { executionRecords, goals, phases, tasks } from '../db/schema.js'
import { executionRecordDto, feedbackDto, goalDto, phaseDto, taskDto, taskSnapshotDto } from '../dto.js'
import { appError, businessError, invalidState, notFound } from '../errors.js'
import { stableStringify } from '../lib/json.js'
import { newId, nowIso, todayInTimeZone } from '../lib/time.js'
import { createRepositories, type Repositories } from '../repositories/index.js'
import { getHeadVersion } from './workflow.js'
import type { SettingsService } from './settings-service.js'

type ScheduleInput = z.infer<typeof scheduleBodySchema>
type ScheduleQuery = z.infer<typeof scheduleQuerySchema>
type ConfirmInput = z.infer<typeof confirmRecordSchema>
type ManualInput = z.infer<typeof manualRecordSchema>
type BatchInput = z.infer<typeof batchConfirmSchema>
type ExecutionQuery = z.infer<typeof executionQuerySchema>

interface NormalizedDecision {
  result: '30' | '60' | '100' | '0' | 'NOT_EXECUTED'
  actualDate: string | null
  actualContent: string | null
  blocker: string | null
  note: string | null
}

function normalizeDecision(input: Omit<ConfirmInput, 'recordId'>): NormalizedDecision {
  const actualContent = input.actualContent ?? null
  const blocker = input.blocker ?? null
  const note = input.note ?? null
  if (input.result === 'NOT_EXECUTED') {
    if (input.actualDate) {
      throw businessError('确认未执行时不能填写实际执行日期。', [
        { path: 'actualDate', message: 'NOT_EXECUTED 不需要也不允许 actualDate。' },
      ])
    }
    return { result: 'NOT_EXECUTED', actualDate: null, actualContent: null, blocker, note }
  }
  if (!input.actualDate) {
    throw businessError('确认实际执行结果时必须填写实际执行日期。', [
      { path: 'actualDate', message: '请填写实际执行日期。' },
    ])
  }
  if (input.result === 0 && !blocker) {
    throw businessError('0% 表示已经尝试但没有有效成果，必须填写 blocker。', [
      { path: 'blocker', message: '0% 的 blocker 必填，请记录受阻情况。' },
    ])
  }
  return {
    result: apiResultToStored(input.result),
    actualDate: input.actualDate,
    actualContent,
    blocker,
    note,
  }
}

interface JoinedExecutionRow {
  record: typeof executionRecords.$inferSelect
  task: typeof tasks.$inferSelect
  goal: typeof goals.$inferSelect
  phase: typeof phases.$inferSelect | null
}

export class ExecutionService {
  constructor(
    private readonly database: AppDatabase,
    private readonly settings: SettingsService,
  ) {}

  private repos(): Repositories {
    return createRepositories(this.database.db)
  }

  private mapJoined(row: JoinedExecutionRow) {
    return {
      ...executionRecordDto(row.record),
      taskTitle: row.task.title,
      taskStatus: row.task.status,
      taskPriority: row.task.priority,
      taskExecution30: row.task.execution30,
      taskExecution60: row.task.execution60,
      taskExecution100: row.task.execution100,
      taskCompletionCriteria: JSON.parse(row.task.completionCriteriaJson) as unknown,
      taskPlannedDate: row.task.plannedDate,
      taskPlannedTime: row.task.plannedTime,
      taskEstimatedDuration: row.task.estimatedDuration,
      taskRemovedFromPlanAt: row.task.removedFromPlanAt,
      taskDeletedAt: row.task.deletedAt,
      goalId: row.goal.id,
      goalTitle: row.goal.title,
      goalStatus: row.goal.status,
      goalAvailable: !row.goal.deletedAt,
      phaseId: row.phase?.id ?? null,
      phaseName: row.phase?.name ?? null,
      phaseStatus: row.phase?.status ?? null,
      phaseSequence: row.phase?.sequence ?? null,
      phaseAvailable:
        row.task.phaseId == null
          ? null
          : Boolean(row.phase && !row.phase.deletedAt && !row.goal.deletedAt),
    }
  }

  private recordWithContext(repos: Repositories, recordId: string) {
    const joined = repos.executions.findJoinedById(recordId)
    if (!joined) throw notFound('执行记录')
    return this.mapJoined(joined)
  }

  private assertSchedulable(repos: Repositories, task: typeof tasks.$inferSelect): void {
    if (task.deletedAt) throw notFound('任务')
    if (task.removedFromPlanAt) throw invalidState('任务已从当前计划移出，不能创建新的日常安排。')
    if (['COMPLETED', 'CANCELLED'].includes(task.status)) {
      throw invalidState('当前任务生命周期状态不允许创建新的日常安排。')
    }
    const goal = repos.goals.findById(task.goalId)
    if (!goal || goal.deletedAt) throw notFound('目标')
    if (goal.status !== 'ACTIVE') throw invalidState('目标当前不是进行中状态，不能创建新的日常安排。')
    if (task.phaseId) {
      const phase = repos.phases.findById(task.phaseId)
      if (!phase || phase.deletedAt || phase.removedFromPlanAt) throw invalidState('任务所属阶段不在当前有效计划中。')
      if (phase.status !== 'ACTIVE') throw invalidState('所属阶段当前不是进行中状态，不能创建新的日常安排。')
    }
    const deps = repos.tasks.listDependenciesByTask(task.id)
    for (const dependency of deps) {
      const predecessor = repos.tasks.findById(dependency.dependsOnTaskId)
      if (!predecessor || predecessor.status !== 'COMPLETED') {
        throw appError('DEPENDENCY_VIOLATION', `前置任务“${predecessor?.title ?? dependency.dependsOnTaskId}”尚未完成。`)
      }
    }
  }

  schedule(taskId: string, input: ScheduleInput, rawKey: string | undefined) {
    const idempotencyKey = rawKey?.trim()
    if (!idempotencyKey || idempotencyKey.length > 200) {
      throw appError('REQUIRED_FIELD', '创建或调整日常安排时必须提供有效的 Idempotency-Key 请求头。', [
        { path: 'Idempotency-Key', message: '长度应为 1–200 个字符。' },
      ])
    }
    const requestHash = createHash('sha256')
      .update(
        stableStringify({
          taskId,
          plannedDate: input.plannedDate,
          plannedTime: input.plannedTime ?? null,
          estimatedDuration: input.estimatedDuration ?? null,
        }),
      )
      .digest('hex')
    return this.database.db.transaction((tx) => {
      const repos = createRepositories(tx)
      const existingRequest = repos.executions.findScheduleRequestByKey(idempotencyKey)
      if (existingRequest) {
        if (existingRequest.taskId !== taskId || existingRequest.requestHash !== requestHash) {
          throw appError('IDEMPOTENCY_KEY_CONFLICT', '同一幂等标识已用于不同的日程安排请求。', [
            { path: 'Idempotency-Key', message: '请为新的安排生成新的幂等标识。' },
          ])
        }
        return { ...this.recordWithContext(repos, existingRequest.executionRecordId), replayed: true }
      }
      const task = repos.tasks.findById(taskId)
      if (!task) throw notFound('任务')
      this.assertSchedulable(repos, task)
      const head = getHeadVersion(repos, task.goalId)
      if (!head) throw businessError('目标缺少当前正式计划版本，无法安排任务。')
      const now = nowIso()
      const recordId = newId()
      // Scheduling only changes daily arrangement fields. In particular it must
      // never turn a PAUSED task into TODO or otherwise change lifecycle status.
      repos.tasks.update(taskId, {
        plannedDate: input.plannedDate,
        plannedTime: input.plannedTime ?? null,
        estimatedDuration: input.estimatedDuration ?? null,
        updatedAt: now,
      })
      repos.executions.insert({
        id: recordId,
        taskId,
        planVersionId: head.id,
        plannedDate: input.plannedDate,
        actualDate: null,
        result: null,
        actualContent: null,
        blocker: null,
        note: null,
        status: 'PENDING',
        taskSnapshotJson: JSON.stringify(taskSnapshotDto(task)),
        recurrenceInstanceKey: null,
        createdAt: now,
        updatedAt: now,
        deletedAt: null,
      })
      repos.executions.insertScheduleRequest({
        idempotencyKey,
        taskId,
        requestHash,
        executionRecordId: recordId,
        createdAt: now,
      })
      return { ...this.recordWithContext(repos, recordId), replayed: false }
    })
  }

  listRecords(query: ExecutionQuery) {
    const repos = this.repos()
    const { rows, total } = repos.executions.listJoined(query)
    return {
      items: rows.map((row) => this.mapJoined(row)),
      pagination: {
        page: query.page,
        pageSize: query.pageSize,
        total,
        totalPages: Math.max(1, Math.ceil(total / query.pageSize)),
      },
    }
  }

  getRecord(recordId: string) {
    const repos = this.repos()
    const joined = repos.executions.findJoinedById(recordId)
    if (!joined) throw notFound('执行记录')
    const feedbackRows = repos.feedbacks.listByRecord(recordId)
    return {
      ...this.mapJoined(joined),
      task: taskDto(joined.task),
      goal: goalDto(joined.goal),
      phase: joined.phase ? phaseDto(joined.phase) : null,
      feedbacks: feedbackRows.map(feedbackDto),
    }
  }

  confirmRecord(recordId: string, input: ConfirmInput) {
    const decision = normalizeDecision(input)
    return this.database.db.transaction((tx) => {
      const repos = createRepositories(tx)
      const row = repos.executions.findById(recordId)
      if (!row || row.deletedAt) throw notFound('执行记录')
      if (row.status === 'CONFIRMED') {
        throw appError('RECORD_ALREADY_CONFIRMED', '该执行记录已经确认，不能通过普通确认接口重复修改执行事实。')
      }
      if (row.status !== 'PENDING') throw invalidState('只有待确认的执行记录可以确认。')
      const now = nowIso()
      repos.executions.update(recordId, {
        status: 'CONFIRMED',
        result: decision.result,
        actualDate: decision.actualDate,
        actualContent: decision.actualContent,
        blocker: decision.blocker,
        note: decision.note,
        updatedAt: now,
      })
      return this.recordWithContext(repos, recordId)
    })
  }

  batchConfirm(input: BatchInput) {
    return this.database.db.transaction((tx) => {
      const repos = createRepositories(tx)
      const task = repos.tasks.findById(input.taskId)
      if (!task) throw notFound('任务')
      const recordIds = input.items.map((item) => item.recordId)
      const rows = repos.executions.findByIds(recordIds)
      const rowMap = new Map(rows.map((row) => [row.id, row]))
      const now = nowIso()
      for (const item of input.items) {
        const row = rowMap.get(item.recordId)
        if (!row) {
          throw appError('INVALID_BATCH_OPERATION', '批量确认包含不存在的执行记录。', [
            { path: `items.${item.recordId}`, message: '记录不存在。' },
          ])
        }
        if (row.taskId !== input.taskId) {
          throw appError('INVALID_BATCH_OPERATION', '批量确认只能处理同一个 Task 的执行记录。', [
            { path: `items.${item.recordId}`, message: '记录属于其他 Task。' },
          ])
        }
        if (row.deletedAt) {
          throw appError('INVALID_BATCH_OPERATION', '批量确认不能包含已软删除的执行记录。', [
            { path: `items.${item.recordId}`, message: '记录已删除。' },
          ])
        }
        if (row.status !== 'PENDING') {
          throw appError('INVALID_BATCH_OPERATION', '批量确认只能包含 PENDING 执行记录；已确认记录不会被覆盖。', [
            { path: `items.${item.recordId}`, message: '记录已不是 PENDING。' },
          ])
        }
      }
      for (const item of input.items) {
        const decision = normalizeDecision(item)
        repos.executions.update(item.recordId, {
          status: 'CONFIRMED',
          result: decision.result,
          actualDate: decision.actualDate,
          actualContent: decision.actualContent,
          blocker: decision.blocker,
          note: decision.note,
          updatedAt: now,
        })
      }
      return {
        taskId: input.taskId,
        updated: input.items.map((item) => this.recordWithContext(repos, item.recordId)),
      }
    })
  }

  manualRecord(taskId: string, input: ManualInput) {
    const decision = normalizeDecision(input)
    return this.database.db.transaction((tx) => {
      const repos = createRepositories(tx)
      const task = repos.tasks.findById(taskId)
      if (!task || task.deletedAt) throw notFound('任务')
      const today = todayInTimeZone(this.settings.getTimeZone(repos))
      if (input.actualDate > today) {
        throw businessError('手动补录用于记录过去真实发生的执行行为，实际日期不能晚于当前业务日期。', [
          { path: 'actualDate', message: `实际日期不能晚于 ${today}。` },
        ])
      }
      const now = nowIso()
      const recordId = newId()
      repos.executions.insert({
        id: recordId,
        taskId,
        planVersionId: null,
        plannedDate: null,
        actualDate: decision.actualDate,
        result: decision.result,
        actualContent: decision.actualContent,
        blocker: decision.blocker,
        note: decision.note,
        status: 'CONFIRMED',
        taskSnapshotJson: JSON.stringify(taskSnapshotDto(task)),
        recurrenceInstanceKey: null,
        createdAt: now,
        updatedAt: now,
        deletedAt: null,
      })
      return this.recordWithContext(repos, recordId)
    })
  }

  softDelete(recordId: string) {
    const repos = this.repos()
    const row = repos.executions.findById(recordId)
    if (!row) throw notFound('执行记录')
    if (!row.deletedAt) {
      const now = nowIso()
      repos.executions.update(recordId, { deletedAt: now, updatedAt: now })
    }
    return this.recordWithContext(repos, recordId)
  }

  restore(recordId: string) {
    const repos = this.repos()
    const row = repos.executions.findById(recordId)
    if (!row) throw notFound('执行记录')
    if (row.deletedAt) {
      repos.executions.update(recordId, { deletedAt: null, updatedAt: nowIso() })
    }
    return this.recordWithContext(repos, recordId)
  }

  getSchedule(query: ScheduleQuery) {
    const repos = this.repos()
    const timeZone = this.settings.getTimeZone(repos)
    const date = query.date ?? todayInTimeZone(timeZone)
    const rows = repos.executions.listSchedule(date)
    const items = rows
      .map((row) => this.mapJoined(row))
      .sort((a, b) => {
        if (a.status !== b.status) return a.status === 'PENDING' ? -1 : 1
        return 0
      })
    const pending = items.filter((item) => item.status === 'PENDING')
    const priorityRank: Record<string, number> = { HIGH: 0, MEDIUM: 1, LOW: 2 }
    const focus = [...pending].sort(
      (a, b) =>
        (priorityRank[a.taskPriority] ?? 9) - (priorityRank[b.taskPriority] ?? 9) ||
        (a.taskPlannedTime ?? '99:99').localeCompare(b.taskPlannedTime ?? '99:99'),
    )[0] ?? null
    return {
      date,
      timeZone,
      items,
      pendingCount: pending.length,
      confirmedCount: items.length - pending.length,
      pendingRecordIds: pending.map((item) => item.id),
      focusRecordId: focus?.id ?? null,
      counts: {
        total: items.length,
        pending: pending.length,
        confirmed: items.length - pending.length,
        blockedZero: items.filter((item) => item.result === 0).length,
        notExecuted: items.filter((item) => item.result === 'NOT_EXECUTED').length,
        achieved: items.filter((item) => typeof item.result === 'number' && item.result > 0).length,
      },
    }
  }

  getTaskRecords(taskId: string, query: ExecutionQuery) {
    return this.listRecords({ ...query, taskId })
  }
}

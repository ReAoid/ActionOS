import type { z } from 'zod'
import type { feedbackCreateSchema, feedbackPatchSchema, feedbackQuerySchema } from '@actionos/schemas'
import type { AppDatabase } from '../db/database.js'
import { feedbackDto } from '../dto.js'
import { businessError, notFound } from '../errors.js'
import { addDays, dateStartInTimeZoneIso, newId, nowIso } from '../lib/time.js'
import { createRepositories } from '../repositories/index.js'
import type { SettingsService } from './settings-service.js'

type FeedbackCreate = z.infer<typeof feedbackCreateSchema>
type FeedbackPatch = z.infer<typeof feedbackPatchSchema>
type FeedbackQuery = z.infer<typeof feedbackQuerySchema>

function normalizeObservedAt(value: string | undefined, fallback: string): string {
  if (!value) return fallback
  return new Date(value).toISOString()
}

export class FeedbackService {
  constructor(
    private readonly database: AppDatabase,
    private readonly settings: SettingsService,
  ) {}

  create(input: FeedbackCreate) {
    return this.database.db.transaction((tx) => {
      const repos = createRepositories(tx)
      let goalId = input.goalId ?? null
      let taskId = input.taskId ?? null
      const recordId = input.executionRecordId ?? null
      if (recordId) {
        const record = repos.executions.findById(recordId)
        if (!record) throw notFound('执行记录')
        if (taskId && taskId !== record.taskId) {
          throw businessError('Feedback 关联的执行记录不属于所选任务。')
        }
        taskId = record.taskId
      }
      let derivedGoalId: string | null = null
      if (taskId) {
        const task = repos.tasks.findById(taskId)
        if (!task) throw notFound('任务')
        derivedGoalId = task.goalId
        if (goalId && goalId !== derivedGoalId) {
          throw businessError('Feedback 关联的任务不属于所选目标。')
        }
        goalId = derivedGoalId
      } else if (goalId) {
        const goal = repos.goals.findById(goalId)
        if (!goal) throw notFound('目标')
      } else {
        throw businessError('Feedback 至少需要关联 Goal 或 Task 之一。')
      }
      if (!goalId) throw businessError('Feedback 至少需要关联 Goal 或 Task 之一。')
      const now = nowIso()
      const row = {
        id: newId(),
        goalId,
        taskId,
        executionRecordId: recordId,
        observedAt: normalizeObservedAt(input.observedAt, now),
        originalPlan: input.originalPlan ?? '',
        actualResult: input.actualResult ?? '',
        deviation: input.deviation ?? '',
        problem: input.problem ?? '',
        causeAnalysis: input.causeAnalysis ?? '',
        nextAction: input.nextAction ?? '',
        createdAt: now,
        updatedAt: now,
        deletedAt: null,
      }
      repos.feedbacks.insert(row)
      return feedbackDto(row)
    })
  }

  list(query: FeedbackQuery) {
    const repos = createRepositories(this.database.db)
    const timeZone = this.settings.getTimeZone(repos)
    const range = {
      ...(query.startDate ? { from: dateStartInTimeZoneIso(query.startDate, timeZone) } : {}),
      ...(query.endDate ? { to: dateStartInTimeZoneIso(addDays(query.endDate, 1), timeZone) } : {}),
    }
    const { rows, total } = repos.feedbacks.list(query, range)
    return {
      items: rows.map(feedbackDto),
      pagination: {
        page: query.page,
        pageSize: query.pageSize,
        total,
        totalPages: Math.max(1, Math.ceil(total / query.pageSize)),
      },
    }
  }

  get(feedbackId: string) {
    const row = createRepositories(this.database.db).feedbacks.findById(feedbackId)
    if (!row) throw notFound('反馈')
    return feedbackDto(row)
  }

  update(feedbackId: string, input: FeedbackPatch) {
    const repos = createRepositories(this.database.db)
    const row = repos.feedbacks.findById(feedbackId)
    if (!row || row.deletedAt) throw notFound('反馈')
    repos.feedbacks.update(feedbackId, {
      ...(input.observedAt !== undefined ? { observedAt: normalizeObservedAt(input.observedAt, row.observedAt) } : {}),
      ...(input.originalPlan !== undefined ? { originalPlan: input.originalPlan } : {}),
      ...(input.actualResult !== undefined ? { actualResult: input.actualResult } : {}),
      ...(input.deviation !== undefined ? { deviation: input.deviation } : {}),
      ...(input.problem !== undefined ? { problem: input.problem } : {}),
      ...(input.causeAnalysis !== undefined ? { causeAnalysis: input.causeAnalysis } : {}),
      ...(input.nextAction !== undefined ? { nextAction: input.nextAction } : {}),
      updatedAt: nowIso(),
    })
    return this.get(feedbackId)
  }

  softDelete(feedbackId: string) {
    const repos = createRepositories(this.database.db)
    const row = repos.feedbacks.findById(feedbackId)
    if (!row) throw notFound('反馈')
    if (!row.deletedAt) {
      const now = nowIso()
      repos.feedbacks.update(feedbackId, { deletedAt: now, updatedAt: now })
    }
    return feedbackDto(repos.feedbacks.findById(feedbackId)!)
  }

  restore(feedbackId: string) {
    const repos = createRepositories(this.database.db)
    const row = repos.feedbacks.findById(feedbackId)
    if (!row) throw notFound('反馈')
    if (row.deletedAt) {
      repos.feedbacks.update(feedbackId, { deletedAt: null, updatedAt: nowIso() })
    }
    return feedbackDto(repos.feedbacks.findById(feedbackId)!)
  }
}

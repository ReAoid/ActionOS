import { and, count, desc, eq, gte, isNull, lt, type SQL } from 'drizzle-orm'
import type { z } from 'zod'
import type { feedbackQuerySchema } from '@actionos/schemas'
import type { DbExecutor } from '../db/database.js'
import { feedbacks } from '../db/schema.js'

type FeedbackQuery = z.infer<typeof feedbackQuerySchema>

export interface ObservedAtRange {
  from?: string
  to?: string
}

export class FeedbackRepository {
  constructor(private readonly db: DbExecutor) {}

  findById(feedbackId: string) {
    return this.db.select().from(feedbacks).where(eq(feedbacks.id, feedbackId)).get()
  }

  insert(row: typeof feedbacks.$inferInsert): void {
    this.db.insert(feedbacks).values(row).run()
  }

  update(feedbackId: string, patch: Partial<typeof feedbacks.$inferInsert>): void {
    this.db.update(feedbacks).set(patch).where(eq(feedbacks.id, feedbackId)).run()
  }

  list(query: FeedbackQuery, range: ObservedAtRange = {}) {
    const conditions: SQL[] = []
    if (!query.includeDeleted) conditions.push(isNull(feedbacks.deletedAt))
    if (query.goalId) conditions.push(eq(feedbacks.goalId, query.goalId))
    if (query.taskId) conditions.push(eq(feedbacks.taskId, query.taskId))
    if (query.executionRecordId) conditions.push(eq(feedbacks.executionRecordId, query.executionRecordId))
    if (range.from) conditions.push(gte(feedbacks.observedAt, range.from))
    if (range.to) conditions.push(lt(feedbacks.observedAt, range.to))
    const where = conditions.length ? and(...conditions) : undefined
    const total = this.db.select({ value: count() }).from(feedbacks).where(where).get()?.value ?? 0
    const rows = this.db
      .select()
      .from(feedbacks)
      .where(where)
      .orderBy(desc(feedbacks.createdAt))
      .limit(query.pageSize)
      .offset((query.page - 1) * query.pageSize)
      .all()
    return { rows, total }
  }

  listByTask(taskId: string) {
    return this.db
      .select()
      .from(feedbacks)
      .where(and(eq(feedbacks.taskId, taskId), isNull(feedbacks.deletedAt)))
      .orderBy(desc(feedbacks.createdAt))
      .all()
  }

  listByRecord(recordId: string) {
    return this.db
      .select()
      .from(feedbacks)
      .where(and(eq(feedbacks.executionRecordId, recordId), isNull(feedbacks.deletedAt)))
      .orderBy(desc(feedbacks.createdAt))
      .all()
  }

  listRecentByGoal(goalId: string, limit: number) {
    return this.db
      .select()
      .from(feedbacks)
      .where(and(eq(feedbacks.goalId, goalId), isNull(feedbacks.deletedAt)))
      .orderBy(desc(feedbacks.createdAt))
      .limit(limit)
      .all()
  }
}

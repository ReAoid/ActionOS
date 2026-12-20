import { and, count, desc, eq, isNull, like, or, type SQL } from 'drizzle-orm'
import type { z } from 'zod'
import type { goalsQuerySchema } from '@actionos/schemas'
import type { DbExecutor } from '../db/database.js'
import { goals } from '../db/schema.js'

type GoalsQuery = z.infer<typeof goalsQuerySchema>

export class GoalRepository {
  constructor(private readonly db: DbExecutor) {}

  findById(goalId: string) {
    return this.db.select().from(goals).where(eq(goals.id, goalId)).get()
  }

  listAll() {
    return this.db.select().from(goals).all()
  }

  insert(row: typeof goals.$inferInsert): void {
    this.db.insert(goals).values(row).run()
  }

  update(goalId: string, patch: Partial<typeof goals.$inferInsert>): void {
    this.db.update(goals).set(patch).where(eq(goals.id, goalId)).run()
  }

  updateIfStatus(goalId: string, status: string, patch: Partial<typeof goals.$inferInsert>): boolean {
    const result = this.db
      .update(goals)
      .set(patch)
      .where(and(eq(goals.id, goalId), eq(goals.status, status)))
      .run()
    return result.changes > 0
  }

  list(query: GoalsQuery) {
    const conditions: SQL[] = []
    if (!query.includeDeleted) conditions.push(isNull(goals.deletedAt))
    if (query.status) conditions.push(eq(goals.status, query.status))
    if (query.priority) conditions.push(eq(goals.priority, query.priority))
    if (query.keyword) {
      conditions.push(or(like(goals.title, `%${query.keyword}%`), like(goals.description, `%${query.keyword}%`))!)
    }
    const where = conditions.length ? and(...conditions) : undefined
    const total = this.db.select({ value: count() }).from(goals).where(where).get()?.value ?? 0
    const rows = this.db
      .select()
      .from(goals)
      .where(where)
      .orderBy(desc(goals.updatedAt))
      .limit(query.pageSize)
      .offset((query.page - 1) * query.pageSize)
      .all()
    return { rows, total }
  }
}

import { and, asc, count, desc, eq, inArray, isNotNull, isNull, like, or, sql, type SQL } from 'drizzle-orm'
import type { z } from 'zod'
import type { executionQuerySchema } from '@actionos/schemas'
import type { DbExecutor } from '../db/database.js'
import { executionRecords, goals, phases, scheduleRequests, tasks } from '../db/schema.js'

export type ExecutionQuery = z.infer<typeof executionQuerySchema>

export interface ExecutionJoinedRow {
  record: typeof executionRecords.$inferSelect
  task: typeof tasks.$inferSelect
  goal: typeof goals.$inferSelect
  phase: typeof phases.$inferSelect | null
}

export class ExecutionRecordRepository {
  constructor(private readonly db: DbExecutor) {}

  private joinedSelection() {
    return {
      record: executionRecords,
      task: tasks,
      goal: goals,
      phase: phases,
    }
  }

  findById(recordId: string) {
    return this.db.select().from(executionRecords).where(eq(executionRecords.id, recordId)).get()
  }

  findByIds(recordIds: string[]) {
    if (recordIds.length === 0) return []
    return this.db.select().from(executionRecords).where(inArray(executionRecords.id, recordIds)).all()
  }

  findJoinedById(recordId: string): ExecutionJoinedRow | undefined {
    return this.db
      .select(this.joinedSelection())
      .from(executionRecords)
      .innerJoin(tasks, eq(executionRecords.taskId, tasks.id))
      .innerJoin(goals, eq(tasks.goalId, goals.id))
      .leftJoin(phases, eq(tasks.phaseId, phases.id))
      .where(eq(executionRecords.id, recordId))
      .get()
  }

  insert(row: typeof executionRecords.$inferInsert): void {
    this.db.insert(executionRecords).values(row).run()
  }

  update(recordId: string, patch: Partial<typeof executionRecords.$inferInsert>): void {
    this.db.update(executionRecords).set(patch).where(eq(executionRecords.id, recordId)).run()
  }

  listJoined(query: ExecutionQuery) {
    const conditions: SQL[] = []
    if (!query.includeDeleted) conditions.push(isNull(executionRecords.deletedAt))
    if (query.taskId) conditions.push(eq(executionRecords.taskId, query.taskId))
    if (query.goalId) conditions.push(eq(tasks.goalId, query.goalId))
    if (query.phaseId) conditions.push(eq(tasks.phaseId, query.phaseId))
    if (query.snapshotPhaseId) {
      // Historical phase ownership comes from the immutable snapshot saved on the
      // record, not from the task's current phase_id. Use exact JSON extraction.
      conditions.push(
        sql`json_extract(${executionRecords.taskSnapshotJson}, '$.phaseId') = ${query.snapshotPhaseId}`,
      )
    }
    if (query.status) conditions.push(eq(executionRecords.status, query.status))
    if (query.result) conditions.push(eq(executionRecords.result, query.result))
    if (query.plannedDate) conditions.push(eq(executionRecords.plannedDate, query.plannedDate))
    if (query.actualDate) conditions.push(eq(executionRecords.actualDate, query.actualDate))
    if (query.recordDate) {
      conditions.push(sql`coalesce(${executionRecords.actualDate}, ${executionRecords.plannedDate}) = ${query.recordDate}`)
    }
    if (query.startDate) {
      conditions.push(sql`coalesce(${executionRecords.actualDate}, ${executionRecords.plannedDate}) >= ${query.startDate}`)
    }
    if (query.endDate) {
      conditions.push(sql`coalesce(${executionRecords.actualDate}, ${executionRecords.plannedDate}) <= ${query.endDate}`)
    }
    if (query.source === 'MANUAL') {
      conditions.push(and(isNull(executionRecords.plannedDate), isNull(executionRecords.planVersionId))!)
    } else if (query.source === 'PLANNED') {
      conditions.push(or(isNotNull(executionRecords.plannedDate), isNotNull(executionRecords.planVersionId))!)
    }
    if (query.keyword) {
      const pattern = `%${query.keyword}%`
      conditions.push(
        or(
          like(tasks.title, pattern),
          like(executionRecords.actualContent, pattern),
          like(executionRecords.note, pattern),
          like(executionRecords.blocker, pattern),
        )!,
      )
    }
    const where = conditions.length ? and(...conditions) : undefined
    const total =
      this.db
        .select({ value: count() })
        .from(executionRecords)
        .innerJoin(tasks, eq(executionRecords.taskId, tasks.id))
        .where(where)
        .get()?.value ?? 0
    const orderExpression =
      query.sortBy === 'recordDate'
        ? sql`coalesce(${executionRecords.actualDate}, ${executionRecords.plannedDate})`
        : query.sortBy === 'plannedDate'
          ? executionRecords.plannedDate
          : query.sortBy === 'actualDate'
            ? executionRecords.actualDate
            : query.sortBy === 'updatedAt'
              ? executionRecords.updatedAt
              : executionRecords.createdAt
    const direction = query.sortOrder === 'asc' ? asc : desc
    const rows = this.db
      .select(this.joinedSelection())
      .from(executionRecords)
      .innerJoin(tasks, eq(executionRecords.taskId, tasks.id))
      .innerJoin(goals, eq(tasks.goalId, goals.id))
      .leftJoin(phases, eq(tasks.phaseId, phases.id))
      .where(where)
      .orderBy(direction(orderExpression), desc(executionRecords.createdAt))
      .limit(query.pageSize)
      .offset((query.page - 1) * query.pageSize)
      .all()
    return { rows, total }
  }

  findLatestByTask(taskId: string) {
    return this.db
      .select()
      .from(executionRecords)
      .where(and(eq(executionRecords.taskId, taskId), isNull(executionRecords.deletedAt)))
      .orderBy(desc(executionRecords.createdAt))
      .limit(1)
      .get()
  }

  listByTask(taskId: string) {
    return this.db
      .select()
      .from(executionRecords)
      .where(and(eq(executionRecords.taskId, taskId), isNull(executionRecords.deletedAt)))
      .orderBy(desc(executionRecords.createdAt))
      .all()
  }

  listRecentByGoal(goalId: string, limit: number) {
    return this.db
      .select({ record: executionRecords, task: tasks })
      .from(executionRecords)
      .innerJoin(tasks, eq(executionRecords.taskId, tasks.id))
      .where(and(eq(tasks.goalId, goalId), isNull(executionRecords.deletedAt)))
      .orderBy(desc(executionRecords.createdAt))
      .limit(limit)
      .all()
  }

  listSchedule(date: string) {
    return this.db
      .select(this.joinedSelection())
      .from(executionRecords)
      .innerJoin(tasks, eq(executionRecords.taskId, tasks.id))
      .innerJoin(goals, eq(tasks.goalId, goals.id))
      .leftJoin(phases, eq(tasks.phaseId, phases.id))
      .where(
        and(
          isNull(executionRecords.deletedAt),
          isNull(tasks.deletedAt),
          isNull(tasks.removedFromPlanAt),
          sql`coalesce(${executionRecords.actualDate}, ${executionRecords.plannedDate}) = ${date}`,
        ),
      )
      .orderBy(asc(tasks.plannedTime), asc(executionRecords.createdAt))
      .all()
  }

  findScheduleRequestByKey(idempotencyKey: string) {
    return this.db.select().from(scheduleRequests).where(eq(scheduleRequests.idempotencyKey, idempotencyKey)).get()
  }

  insertScheduleRequest(row: typeof scheduleRequests.$inferInsert): void {
    this.db.insert(scheduleRequests).values(row).run()
  }
}

import { and, asc, count, desc, eq, inArray, isNull, like, or, type SQL } from 'drizzle-orm'
import type { z } from 'zod'
import type { tasksQuerySchema } from '@actionos/schemas'
import type { DbExecutor } from '../db/database.js'
import { taskDependencies, taskEnvironments, tasks } from '../db/schema.js'

type TasksQuery = z.infer<typeof tasksQuerySchema>

export class TaskRepository {
  constructor(private readonly db: DbExecutor) {}

  findById(taskId: string) {
    return this.db.select().from(tasks).where(eq(tasks.id, taskId)).get()
  }

  findAll() {
    return this.db.select().from(tasks).all()
  }

  findByGoal(goalId: string) {
    return this.db
      .select()
      .from(tasks)
      .where(eq(tasks.goalId, goalId))
      .orderBy(asc(tasks.createdAt), asc(tasks.id))
      .all()
  }

  findByPhaseId(phaseId: string) {
    return this.db.select().from(tasks).where(eq(tasks.phaseId, phaseId)).orderBy(asc(tasks.createdAt)).all()
  }

  findIdsByGoal(goalId: string): string[] {
    return this.db
      .select({ id: tasks.id })
      .from(tasks)
      .where(eq(tasks.goalId, goalId))
      .all()
      .map((row) => row.id)
  }

  findGoalIdsByIds(taskIds: string[]) {
    if (taskIds.length === 0) return []
    return this.db.select({ id: tasks.id, goalId: tasks.goalId }).from(tasks).where(inArray(tasks.id, taskIds)).all()
  }

  list(query: TasksQuery) {
    const conditions: SQL[] = []
    if (!query.includeDeleted) conditions.push(isNull(tasks.deletedAt))
    if (!query.includeRemoved) conditions.push(isNull(tasks.removedFromPlanAt))
    if (query.goalId) conditions.push(eq(tasks.goalId, query.goalId))
    if (query.phaseId) conditions.push(eq(tasks.phaseId, query.phaseId))
    if (query.status) conditions.push(eq(tasks.status, query.status))
    if (query.priority) conditions.push(eq(tasks.priority, query.priority))
    if (query.plannedDate) conditions.push(eq(tasks.plannedDate, query.plannedDate))
    if (query.keyword) {
      conditions.push(or(like(tasks.title, `%${query.keyword}%`), like(tasks.description, `%${query.keyword}%`))!)
    }
    const where = conditions.length ? and(...conditions) : undefined
    const total = this.db.select({ value: count() }).from(tasks).where(where).get()?.value ?? 0
    const rows = this.db
      .select()
      .from(tasks)
      .where(where)
      .orderBy(desc(tasks.updatedAt))
      .limit(query.pageSize)
      .offset((query.page - 1) * query.pageSize)
      .all()
    return { rows, total }
  }

  insert(row: typeof tasks.$inferInsert): void {
    this.db.insert(tasks).values(row).run()
  }

  update(taskId: string, patch: Partial<typeof tasks.$inferInsert>): void {
    this.db.update(tasks).set(patch).where(eq(tasks.id, taskId)).run()
  }

  listDependenciesByTask(taskId: string) {
    return this.db.select().from(taskDependencies).where(eq(taskDependencies.taskId, taskId)).all()
  }

  listDependentsByTask(taskId: string) {
    return this.db.select().from(taskDependencies).where(eq(taskDependencies.dependsOnTaskId, taskId)).all()
  }

  deleteDependenciesByTaskIds(taskIds: string[]): void {
    if (taskIds.length === 0) return
    this.db.delete(taskDependencies).where(inArray(taskDependencies.taskId, taskIds)).run()
  }

  insertDependency(row: typeof taskDependencies.$inferInsert): void {
    this.db.insert(taskDependencies).values(row).run()
  }

  listTaskEnvironments() {
    return this.db.select().from(taskEnvironments).all()
  }

  deleteTaskEnvironmentsByTaskIds(taskIds: string[]): void {
    if (taskIds.length === 0) return
    this.db.delete(taskEnvironments).where(inArray(taskEnvironments.taskId, taskIds)).run()
  }

  insertTaskEnvironment(row: typeof taskEnvironments.$inferInsert): void {
    this.db.insert(taskEnvironments).values(row).run()
  }
}

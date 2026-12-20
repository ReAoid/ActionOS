import { and, asc, eq, inArray, isNull, ne } from 'drizzle-orm'
import type { DbExecutor } from '../db/database.js'
import { phases } from '../db/schema.js'

export class PhaseRepository {
  constructor(private readonly db: DbExecutor) {}

  findById(phaseId: string) {
    return this.db.select().from(phases).where(eq(phases.id, phaseId)).get()
  }

  findByGoal(goalId: string) {
    return this.db.select().from(phases).where(eq(phases.goalId, goalId)).orderBy(asc(phases.sequence)).all()
  }

  listAll() {
    return this.db.select().from(phases).all()
  }

  findEffectiveByGoal(goalId: string) {
    return this.db
      .select()
      .from(phases)
      .where(
        and(
          eq(phases.goalId, goalId),
          isNull(phases.removedFromPlanAt),
          isNull(phases.deletedAt),
          ne(phases.status, 'CANCELLED'),
        ),
      )
      .orderBy(asc(phases.sequence))
      .all()
  }

  findIdsByGoal(goalId: string): string[] {
    return this.db
      .select({ id: phases.id })
      .from(phases)
      .where(eq(phases.goalId, goalId))
      .all()
      .map((row) => row.id)
  }

  findGoalIdsByIds(phaseIds: string[]) {
    if (phaseIds.length === 0) return []
    return this.db.select({ id: phases.id, goalId: phases.goalId }).from(phases).where(inArray(phases.id, phaseIds)).all()
  }

  insert(row: typeof phases.$inferInsert): void {
    this.db.insert(phases).values(row).run()
  }

  update(phaseId: string, patch: Partial<typeof phases.$inferInsert>): void {
    this.db.update(phases).set(patch).where(eq(phases.id, phaseId)).run()
  }
}

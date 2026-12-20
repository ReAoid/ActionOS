import { desc, eq, inArray } from 'drizzle-orm'
import type { DbExecutor } from '../db/database.js'
import { goalAcceptances, phaseAcceptances } from '../db/schema.js'

export class AcceptanceRepository {
  constructor(private readonly db: DbExecutor) {}

  insertPhaseAcceptance(row: typeof phaseAcceptances.$inferInsert): void {
    this.db.insert(phaseAcceptances).values(row).run()
  }

  listPhaseAcceptancesByPhase(phaseId: string) {
    return this.db
      .select()
      .from(phaseAcceptances)
      .where(eq(phaseAcceptances.phaseId, phaseId))
      .orderBy(desc(phaseAcceptances.acceptedAt), desc(phaseAcceptances.createdAt))
      .all()
  }

  listPhaseAcceptancesByPhaseIds(phaseIds: string[]) {
    if (phaseIds.length === 0) return []
    return this.db
      .select()
      .from(phaseAcceptances)
      .where(inArray(phaseAcceptances.phaseId, phaseIds))
      .orderBy(desc(phaseAcceptances.acceptedAt))
      .all()
  }

  insertGoalAcceptance(row: typeof goalAcceptances.$inferInsert): void {
    this.db.insert(goalAcceptances).values(row).run()
  }

  listGoalAcceptancesByGoal(goalId: string) {
    return this.db
      .select()
      .from(goalAcceptances)
      .where(eq(goalAcceptances.goalId, goalId))
      .orderBy(desc(goalAcceptances.acceptedAt), desc(goalAcceptances.createdAt))
      .all()
  }

  listGoalAcceptancesByGoalByAcceptedAt(goalId: string) {
    return this.db
      .select()
      .from(goalAcceptances)
      .where(eq(goalAcceptances.goalId, goalId))
      .orderBy(desc(goalAcceptances.acceptedAt))
      .all()
  }
}

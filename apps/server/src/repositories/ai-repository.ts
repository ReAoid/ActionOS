import { desc, eq } from 'drizzle-orm'
import type { DbExecutor } from '../db/database.js'
import { aiDrafts, aiExchanges } from '../db/schema.js'

export class AiRepository {
  constructor(private readonly db: DbExecutor) {}

  insertExchange(row: typeof aiExchanges.$inferInsert): void {
    this.db.insert(aiExchanges).values(row).run()
  }

  findExchangeById(exchangeId: string) {
    return this.db.select().from(aiExchanges).where(eq(aiExchanges.id, exchangeId)).get()
  }

  insertDraft(row: typeof aiDrafts.$inferInsert): void {
    this.db.insert(aiDrafts).values(row).run()
  }

  findDraftById(draftId: string) {
    return this.db.select().from(aiDrafts).where(eq(aiDrafts.id, draftId)).get()
  }

  listDraftsByGoal(goalId: string) {
    return this.db
      .select()
      .from(aiDrafts)
      .where(eq(aiDrafts.goalId, goalId))
      .orderBy(desc(aiDrafts.createdAt))
      .all()
  }

  updateDraft(draftId: string, patch: Partial<typeof aiDrafts.$inferInsert>): void {
    this.db.update(aiDrafts).set(patch).where(eq(aiDrafts.id, draftId)).run()
  }
}

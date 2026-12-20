import { eq } from 'drizzle-orm'
import type { DbExecutor } from '../db/database.js'
import { appSettings } from '../db/schema.js'

export class SettingsRepository {
  constructor(private readonly db: DbExecutor) {}

  findByKey(key: string) {
    return this.db.select().from(appSettings).where(eq(appSettings.key, key)).get()
  }

  insertIfAbsent(row: typeof appSettings.$inferInsert): void {
    this.db.insert(appSettings).values(row).onConflictDoNothing().run()
  }

  upsert(row: typeof appSettings.$inferInsert): void {
    this.db
      .insert(appSettings)
      .values(row)
      .onConflictDoUpdate({
        target: appSettings.key,
        set: { valueJson: row.valueJson, updatedAt: row.updatedAt },
      })
      .run()
  }
}

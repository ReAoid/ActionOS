import { appError } from '../errors.js'
import { detectSystemTimeZone, isValidTimeZone, nowIso } from '../lib/time.js'
import { createRepositories, type Repositories } from '../repositories/index.js'
import type { AppDatabase } from '../db/database.js'

export const TIME_ZONE_KEY = 'business_timezone'

export class SettingsService {
  constructor(private readonly database: AppDatabase) {}

  private repos(): Repositories {
    return createRepositories(this.database.db)
  }

  ensureDefaults(): void {
    const repos = this.repos()
    const existing = repos.settings.findByKey(TIME_ZONE_KEY)
    if (!existing) {
      repos.settings.insertIfAbsent({
        key: TIME_ZONE_KEY,
        valueJson: JSON.stringify(detectSystemTimeZone()),
        updatedAt: nowIso(),
      })
    }
  }

  getTimeZone(repos: Repositories = this.repos()): string {
    const row = repos.settings.findByKey(TIME_ZONE_KEY)
    if (row) {
      try {
        const value: unknown = JSON.parse(row.valueJson)
        if (typeof value === 'string' && isValidTimeZone(value)) return value
      } catch {
        // A damaged preference falls back to the system zone, without touching business facts.
      }
    }
    return detectSystemTimeZone()
  }

  setTimeZone(timeZone: string): { timeZone: string; updatedAt: string } {
    if (!isValidTimeZone(timeZone)) {
      throw appError('VALIDATION_ERROR', '业务时区必须是有效的 IANA 时区标识。', [
        { path: 'timeZone', message: '无效的 IANA 时区' },
      ])
    }
    const updatedAt = nowIso()
    this.repos().settings.upsert({
      key: TIME_ZONE_KEY,
      valueJson: JSON.stringify(timeZone),
      updatedAt,
    })
    return { timeZone, updatedAt }
  }

  getTimeZoneSetting() {
    const repos = this.repos()
    const row = repos.settings.findByKey(TIME_ZONE_KEY)
    return { timeZone: this.getTimeZone(repos), updatedAt: row?.updatedAt ?? nowIso() }
  }
}

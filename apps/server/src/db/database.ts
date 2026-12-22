import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import Database from 'better-sqlite3'
import { drizzle, type BetterSQLite3Database } from 'drizzle-orm/better-sqlite3'
import { migrate } from 'drizzle-orm/better-sqlite3/migrator'
import { SCHEMA_VERSION } from '@actionos/shared'
import { schema } from './schema.js'

export type AppDb = BetterSQLite3Database<typeof schema>
export type AppTransaction = Parameters<Parameters<AppDb['transaction']>[0]>[0]
export type DbExecutor = AppDb | AppTransaction

const REQUIRED_TABLES = [
  'goals',
  'phases',
  'tasks',
  'task_dependencies',
  'task_environments',
  'environments',
  'plan_workspaces',
  'plan_versions',
  'execution_records',
  'phase_acceptances',
  'phase_reopen_scopes',
  'goal_acceptances',
  'feedbacks',
  'app_settings',
  'schedule_requests',
]

function findMigrationsFolder(): string {
  const dir = path.dirname(fileURLToPath(import.meta.url))
  const candidates = [
    path.join(dir, 'drizzle'),
    path.resolve(dir, '..', 'drizzle'),
    path.resolve(dir, '..', '..', 'drizzle'),
    path.resolve(process.cwd(), 'apps', 'server', 'drizzle'),
    path.resolve(process.cwd(), 'drizzle'),
  ]
  const found = candidates.find((candidate) => fs.existsSync(path.join(candidate, 'meta', '_journal.json')))
  if (!found) throw new Error('找不到数据库迁移文件，无法安全启动。')
  return found
}

export class AppDatabase {
  raw!: Database.Database
  db!: AppDb
  private opened = false

  constructor(public databasePath: string) {}

  open(): void {
    if (this.opened) return
    fs.mkdirSync(path.dirname(this.databasePath), { recursive: true })
    this.raw = new Database(this.databasePath)
    try {
      this.raw.pragma('foreign_keys = ON')
      this.raw.pragma('busy_timeout = 5000')
      this.raw.pragma('journal_mode = WAL')
      this.db = drizzle(this.raw, { schema })
      this.migrate()
      this.verify()
      this.opened = true
    } catch (error) {
      try {
        this.raw.close()
      } catch {
        // The original error is more useful than a close failure.
      }
      throw error
    }
  }

  private migrate(): void {
    migrate(this.db, { migrationsFolder: findMigrationsFolder() })
  }

  verify(): void {
    const integrity = this.raw.pragma('integrity_check') as Array<{ integrity_check: string }>
    if (integrity[0]?.integrity_check !== 'ok') throw new Error('数据库完整性检查未通过。')
    const foreignKeys = this.raw.pragma('foreign_keys', { simple: true }) as number
    if (foreignKeys !== 1) throw new Error('数据库外键约束未启用。')
    const fkProblems = this.raw.pragma('foreign_key_check') as unknown[]
    if (fkProblems.length > 0) throw new Error('数据库外键完整性检查未通过。')
    const version = this.raw.pragma('user_version', { simple: true }) as number
    if (version !== SCHEMA_VERSION) {
      throw new Error(`数据库 Schema 版本不匹配：期望 ${SCHEMA_VERSION}，实际 ${version}。`)
    }
    const rows = this.raw
      .prepare("SELECT name FROM sqlite_master WHERE type = 'table'")
      .all() as Array<{ name: string }>
    const names = new Set(rows.map((row) => row.name))
    const missing = REQUIRED_TABLES.filter((table) => !names.has(table))
    if (missing.length > 0) throw new Error(`数据库缺少必要表：${missing.join(', ')}`)
  }

  checkpoint(): void {
    if (!this.opened) return
    this.raw.pragma('wal_checkpoint(TRUNCATE)')
  }

  close(): void {
    if (!this.opened) return
    try {
      this.raw.pragma('wal_checkpoint(TRUNCATE)')
    } catch {
      // A closing database may already be unable to checkpoint.
    }
    this.raw.close()
    this.opened = false
  }

  reopen(): void {
    this.opened = false
    this.open()
  }

  openAt(databasePath: string): void {
    this.close()
    this.databasePath = databasePath
    this.open()
  }

  get isOpen(): boolean {
    return this.opened
  }
}

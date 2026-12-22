import { createHash } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import Database from 'better-sqlite3'
import { APP_VERSION, SCHEMA_VERSION } from '@actionos/shared'
import type { AppConfig } from '../config.js'
import type { AppDatabase } from '../db/database.js'
import { AppError, appError, notFound } from '../errors.js'
import { newId, nowIso } from '../lib/time.js'

export interface BackupManifest {
  id: string
  fileName: string
  size: number
  createdAt: string
  schemaVersion: number
  sha256: string
  integrityCheck: 'ok'
  appVersion: string
  reason: string
  source: 'manual' | 'safety' | 'uploaded'
}

interface VerificationResult {
  valid: boolean
  schemaVersion: number
  integrityCheck: string
  foreignKeyCheck: string
  size: number
}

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

function backupFileName(createdAt: string): string {
  const date = new Date(createdAt)
  const pad = (value: number) => String(value).padStart(2, '0')
  return `action-os-backup-${date.getUTCFullYear()}${pad(date.getUTCMonth() + 1)}${pad(date.getUTCDate())}-${pad(date.getUTCHours())}${pad(date.getUTCMinutes())}${pad(date.getUTCSeconds())}.sqlite`
}

function sha256File(filePath: string): string {
  return createHash('sha256').update(fs.readFileSync(filePath)).digest('hex')
}

function safeBackupId(backupId: string): string {
  if (!/^[a-zA-Z0-9_-]{1,100}$/.test(backupId)) {
    throw appError('VALIDATION_ERROR', '备份标识格式不合法。')
  }
  return backupId
}

export class BackupService {
  private active = false
  private restoring = false

  constructor(
    private readonly database: AppDatabase,
    private readonly config: AppConfig,
  ) {}

  get isRestoring(): boolean {
    return this.restoring
  }

  get isBusy(): boolean {
    return this.active || this.restoring
  }

  private async exclusive<T>(fn: () => Promise<T>): Promise<T> {
    if (this.active) {
      throw appError('BUSINESS_RULE_VIOLATION', '已有备份或恢复操作正在进行，请稍后重试。')
    }
    this.active = true
    try {
      return await fn()
    } finally {
      this.active = false
    }
  }

  private manifestPath(id: string): string {
    return path.join(this.config.backupDir, `${id}.json`)
  }

  private backupPath(id: string): string {
    return path.join(this.config.backupDir, `${id}.sqlite`)
  }

  private toDto(manifest: BackupManifest) {
    return {
      id: manifest.id,
      fileName: manifest.fileName,
      size: manifest.size,
      createdAt: manifest.createdAt,
      schemaVersion: manifest.schemaVersion,
      sha256: manifest.sha256,
      integrityCheck: manifest.integrityCheck,
      appVersion: manifest.appVersion,
      reason: manifest.reason,
      source: manifest.source,
    }
  }

  verifyDatabaseFile(filePath: string): VerificationResult {
    if (!fs.existsSync(filePath)) throw appError('BACKUP_INVALID', '备份文件不存在。')
    const size = fs.statSync(filePath).size
    if (size < 100) throw appError('BACKUP_INVALID', '备份文件为空或不是有效的 SQLite 数据库。')
    const header = Buffer.alloc(16)
    const fd = fs.openSync(filePath, 'r')
    try {
      fs.readSync(fd, header, 0, 16, 0)
    } finally {
      fs.closeSync(fd)
    }
    if (header.toString('utf8') !== 'SQLite format 3\u0000') {
      throw appError('BACKUP_INVALID', '备份文件不是有效的 SQLite 数据库格式。')
    }
    let raw: Database.Database | undefined
    try {
      raw = new Database(filePath, { readonly: true, fileMustExist: true })
      const integrity = raw.pragma('integrity_check') as Array<{ integrity_check: string }>
      if (integrity.length !== 1 || integrity[0]?.integrity_check !== 'ok') {
        throw appError('BACKUP_INVALID', '备份文件未通过 SQLite 完整性检查。')
      }
      const fkProblems = raw.pragma('foreign_key_check') as unknown[]
      if (fkProblems.length > 0) throw appError('BACKUP_INVALID', '备份文件未通过外键完整性检查。')
      const schemaVersion = raw.pragma('user_version', { simple: true }) as number
      if (schemaVersion !== SCHEMA_VERSION) {
        throw appError('BACKUP_INVALID', `备份 Schema 版本不兼容：期望 ${SCHEMA_VERSION}，实际 ${schemaVersion}。`)
      }
      const tableRows = raw
        .prepare("SELECT name FROM sqlite_master WHERE type = 'table'")
        .all() as Array<{ name: string }>
      const names = new Set(tableRows.map((row) => row.name))
      const missing = REQUIRED_TABLES.filter((table) => !names.has(table))
      if (missing.length > 0) throw appError('BACKUP_INVALID', '备份文件缺少必要的数据表。')
      const migrationTable = raw
        .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = '__drizzle_migrations'")
        .get()
      if (!migrationTable) throw appError('BACKUP_INVALID', '备份文件缺少数据库迁移记录。')
      for (const table of ['goals', 'phases', 'tasks', 'plan_versions', 'execution_records']) {
        raw.prepare(`SELECT COUNT(*) AS value FROM "${table}"`).get()
      }
      return {
        valid: true,
        schemaVersion,
        integrityCheck: 'ok',
        foreignKeyCheck: 'ok',
        size,
      }
    } catch (error) {
      if (error instanceof AppError) throw error
      throw appError('BACKUP_INVALID', '备份文件不是可读取的 SQLite 数据库，或已损坏。')
    } finally {
      raw?.close()
    }
  }

  private readManifest(backupId: string): BackupManifest {
    const id = safeBackupId(backupId)
    const filePath = this.manifestPath(id)
    if (!fs.existsSync(filePath)) throw notFound('备份')
    try {
      const raw: unknown = JSON.parse(fs.readFileSync(filePath, 'utf8'))
      const value = raw as Partial<BackupManifest>
      if (
        !value ||
        value.id !== id ||
        typeof value.fileName !== 'string' ||
        typeof value.size !== 'number' ||
        typeof value.createdAt !== 'string' ||
        typeof value.schemaVersion !== 'number' ||
        typeof value.sha256 !== 'string' ||
        value.integrityCheck !== 'ok'
      ) {
        throw new Error('invalid manifest')
      }
      return value as BackupManifest
    } catch {
      throw appError('BACKUP_INVALID', '备份清单损坏，无法识别该备份。')
    }
  }

  private validateExisting(backupId: string): { manifest: BackupManifest; checks: VerificationResult & { hashMatches: boolean } } {
    const manifest = this.readManifest(backupId)
    const filePath = this.backupPath(manifest.id)
    if (!fs.existsSync(filePath)) throw appError('BACKUP_INVALID', '备份文件不存在或已被移动。')
    const checks = this.verifyDatabaseFile(filePath)
    const actualHash = sha256File(filePath)
    if (actualHash !== manifest.sha256) {
      throw appError('BACKUP_INVALID', '备份文件校验值与清单不一致，文件可能已被修改。')
    }
    return { manifest, checks: { ...checks, hashMatches: true } }
  }

  private async createBackupInternal(source: BackupManifest['source'], reason: string): Promise<BackupManifest> {
    fs.mkdirSync(this.config.backupDir, { recursive: true })
    const id = newId()
    const filePath = this.backupPath(id)
    const tempPath = `${filePath}.tmp`
    try {
      await this.database.raw.backup(tempPath)
      const checks = this.verifyDatabaseFile(tempPath)
      fs.renameSync(tempPath, filePath)
      const createdAt = nowIso()
      const manifest: BackupManifest = {
        id,
        fileName: backupFileName(createdAt),
        size: fs.statSync(filePath).size,
        createdAt,
        schemaVersion: checks.schemaVersion,
        sha256: sha256File(filePath),
        integrityCheck: 'ok',
        appVersion: APP_VERSION,
        reason,
        source,
      }
      fs.writeFileSync(this.manifestPath(id), JSON.stringify(manifest, null, 2), 'utf8')
      return manifest
    } catch (error) {
      fs.rmSync(tempPath, { force: true })
      fs.rmSync(filePath, { force: true })
      if (error instanceof AppError) throw error
      throw appError('INTERNAL_ERROR', '创建数据库备份失败，未生成有效备份。')
    }
  }

  async createBackup(reason = '用户手动创建备份') {
    return this.exclusive(async () => {
      const manifest = await this.createBackupInternal('manual', reason)
      return { ...this.toDto(manifest), valid: true }
    })
  }

  listBackups() {
    fs.mkdirSync(this.config.backupDir, { recursive: true })
    const entries = fs.readdirSync(this.config.backupDir).filter((name) => name.endsWith('.json'))
    const backups = []
    for (const entry of entries) {
      const id = entry.slice(0, -5)
      if (!/^[a-zA-Z0-9_-]{1,100}$/.test(id)) continue
      try {
        const { manifest } = this.validateExisting(id)
        backups.push({ ...this.toDto(manifest), valid: true })
      } catch {
        try {
          const manifest = this.readManifest(id)
          backups.push({ ...this.toDto(manifest), valid: false })
        } catch {
          // Unrecognised files are not exposed as backups.
        }
      }
    }
    backups.sort((a, b) => b.createdAt.localeCompare(a.createdAt))
    return backups
  }

  getForDownload(backupId: string) {
    const { manifest } = this.validateExisting(backupId)
    return {
      filePath: this.backupPath(manifest.id),
      fileName: manifest.fileName,
      size: manifest.size,
    }
  }

  validateExistingBackup(backupId: string) {
    const { manifest, checks } = this.validateExisting(backupId)
    return { backup: this.toDto(manifest), valid: true, checks }
  }

  async importUploadedBackup(tempFilePath: string, originalName: string) {
    return this.exclusive(async () => {
      try {
        const checks = this.verifyDatabaseFile(tempFilePath)
        fs.mkdirSync(this.config.backupDir, { recursive: true })
        const id = newId()
        const destination = this.backupPath(id)
        fs.copyFileSync(tempFilePath, destination)
        const baseName = path.basename(originalName || 'uploaded-backup.sqlite').replace(/[^\w.\- ]/g, '_').slice(0, 150)
        const manifest: BackupManifest = {
          id,
          fileName: baseName || `${id}.sqlite`,
          size: fs.statSync(destination).size,
          createdAt: nowIso(),
          schemaVersion: checks.schemaVersion,
          sha256: sha256File(destination),
          integrityCheck: 'ok',
          appVersion: APP_VERSION,
          reason: '上传的备份文件',
          source: 'uploaded',
        }
        fs.writeFileSync(this.manifestPath(id), JSON.stringify(manifest, null, 2), 'utf8')
        return { backup: this.toDto(manifest), valid: true, checks }
      } finally {
        fs.rmSync(tempFilePath, { force: true })
      }
    })
  }

  async restoreBackup(backupId: string) {
    return this.exclusive(async () => {
      this.restoring = true
      try {
        const { manifest: source } = this.validateExisting(backupId)
        const safety = await this.createBackupInternal('safety', '恢复备份前的自动安全备份')
      const safetyDto = { ...this.toDto(safety), valid: true }
      const mainPath = this.config.databasePath
      const stagingPath = `${mainPath}.restore-staging-${source.id}`
      const previousPath = `${mainPath}.restore-previous`
      let closed = false
      let swapped = false
      try {
        // The safety backup is taken before closing so it includes WAL contents.
        this.database.close()
        closed = true
        fs.copyFileSync(this.backupPath(source.id), stagingPath)
        const stagingHash = sha256File(stagingPath)
        if (stagingHash !== source.sha256) throw appError('BACKUP_INVALID', '恢复前校验失败：待恢复文件与清单不一致。')
        this.verifyDatabaseFile(stagingPath)
        fs.rmSync(`${mainPath}-wal`, { force: true })
        fs.rmSync(`${mainPath}-shm`, { force: true })
        if (fs.existsSync(previousPath)) fs.rmSync(previousPath, { force: true })
        if (fs.existsSync(mainPath)) fs.renameSync(mainPath, previousPath)
        fs.renameSync(stagingPath, mainPath)
        swapped = true
        this.database.open()
        this.database.verify()
        closed = false
        fs.rmSync(previousPath, { force: true })
        return {
          restored: true,
          backup: this.toDto(source),
          safetyBackup: safetyDto,
          message: '备份已整体恢复并通过完整性检查。恢复前的数据已保存为自动安全备份。',
        }
      } catch (error) {
        // Roll back to the exact pre-restore file if the new database cannot be opened or verified.
        try {
          if (!closed) this.database.close()
          fs.rmSync(`${mainPath}-wal`, { force: true })
          fs.rmSync(`${mainPath}-shm`, { force: true })
          if (swapped) fs.rmSync(mainPath, { force: true })
          if (fs.existsSync(previousPath)) fs.renameSync(previousPath, mainPath)
          fs.rmSync(stagingPath, { force: true })
          if (!this.database.isOpen) this.database.open()
        } catch {
          // If even rollback cannot reopen, the safety backup remains available for manual recovery.
        }
        if (error instanceof AppError) {
          throw appError('RESTORE_FAILED', `数据恢复失败，已尝试保留原有数据。${error.message}`, [
            { message: `恢复前安全备份：${safety.id}` },
          ])
        }
        throw appError('RESTORE_FAILED', '数据恢复失败，已尝试保留原有数据。', [
          { message: `恢复前安全备份：${safety.id}` },
        ])
      }
      } finally {
        this.restoring = false
      }
    })
  }
}

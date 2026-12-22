import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { applyDataDir, resolveDataPaths, writeSavedDataDir, type AppConfig, type DataDirPaths } from '../config.js'
import { AppError, appError } from '../errors.js'
import { detectSystemTimeZone, isValidTimeZone, nowIso } from '../lib/time.js'
import { createRepositories, type Repositories } from '../repositories/index.js'
import type { AppDatabase } from '../db/database.js'
import type { BackupService } from './backup-service.js'

export const TIME_ZONE_KEY = 'business_timezone'

function normalizeForCompare(value: string): string {
  const resolved = path.resolve(value)
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved
}

function samePath(a: string, b: string): boolean {
  return normalizeForCompare(a) === normalizeForCompare(b)
}

function isSubPath(child: string, parent: string): boolean {
  const relative = path.relative(normalizeForCompare(parent), normalizeForCompare(child))
  return relative !== '' && !relative.startsWith('..') && !path.isAbsolute(relative)
}

function realPathFor(target: string): string {
  let existing = path.resolve(target)
  const suffix: string[] = []
  while (!fs.existsSync(existing)) {
    const parent = path.dirname(existing)
    if (parent === existing) break
    suffix.unshift(path.basename(existing))
    existing = parent
  }
  try {
    return path.join(fs.realpathSync(existing), ...suffix)
  } catch {
    return path.resolve(target)
  }
}

function isForbiddenDataDir(resolved: string): boolean {
  const root = path.parse(resolved).root
  if (samePath(resolved, root)) return true
  if (samePath(resolved, os.homedir())) return true
  if (process.platform === 'win32') {
    const candidates = [
      process.env.WINDIR,
      process.env.SystemRoot,
      process.env.ProgramFiles,
      process.env['ProgramFiles(x86)'],
      process.env.ProgramData,
    ]
    for (const candidate of candidates) {
      if (!candidate) continue
      const forbidden = path.resolve(candidate)
      if (samePath(resolved, forbidden) || isSubPath(resolved, forbidden)) return true
    }
    return false
  }
  const unixForbidden = ['/bin', '/boot', '/dev', '/etc', '/lib', '/lib64', '/proc', '/root', '/sbin', '/sys', '/usr', '/var']
  if (process.platform === 'darwin') unixForbidden.push('/System', '/private/etc', '/private/var')
  return unixForbidden.some((forbidden) => samePath(resolved, forbidden) || isSubPath(resolved, forbidden))
}

function copyDirectoryContents(sourceDir: string, destinationDir: string): void {
  fs.mkdirSync(destinationDir, { recursive: true })
  if (!fs.existsSync(sourceDir)) return
  for (const entry of fs.readdirSync(sourceDir, { withFileTypes: true })) {
    fs.cpSync(path.join(sourceDir, entry.name), path.join(destinationDir, entry.name), {
      recursive: true,
      force: false,
      errorOnExist: true,
    })
  }
}

function cleanupTargetDirectory(targetPaths: DataDirPaths, dirExisted: boolean, stagingPath: string): void {
  if (!dirExisted) {
    fs.rmSync(targetPaths.dataDir, { recursive: true, force: true })
    return
  }
  for (const filePath of [
    targetPaths.databasePath,
    `${targetPaths.databasePath}-wal`,
    `${targetPaths.databasePath}-shm`,
    `${targetPaths.databasePath}-journal`,
    stagingPath,
  ]) {
    fs.rmSync(filePath, { force: true })
  }
  for (const directory of [targetPaths.backupDir, targetPaths.exportDir, targetPaths.importDir, targetPaths.logDir]) {
    fs.rmSync(directory, { recursive: true, force: true })
  }
}

export class SettingsService {
  private switchingDataDir = false

  constructor(
    private readonly database: AppDatabase,
    private readonly config: AppConfig,
    private readonly backup: BackupService,
  ) {}

  get isSwitchingDataDirectory(): boolean {
    return this.switchingDataDir
  }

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

  private validateTargetDataDir(input: string, currentDataDir: string): string {
    const trimmed = input.trim()
    const invalid = (message: string) =>
      appError('VALIDATION_ERROR', message, [{ path: 'dataDirectory', message }])
    if (!trimmed) throw invalid('请填写新的本地数据目录。')
    if (trimmed.includes('\0')) throw invalid('数据目录包含非法字符。')
    if (!path.isAbsolute(trimmed)) {
      throw invalid('数据目录必须是本机绝对路径，例如 D:\\ActionOS\\data 或 /Users/you/ActionOS/data。')
    }
    const target = realPathFor(trimmed)
    const current = realPathFor(currentDataDir)
    if (samePath(target, current)) {
      throw invalid('新数据目录与当前数据目录相同，无需修改。')
    }
    if (isSubPath(target, current) || isSubPath(current, target)) {
      throw invalid('新数据目录不能位于当前数据目录内部，也不能包含当前数据目录。')
    }
    if (isForbiddenDataDir(target)) {
      throw invalid('不能将数据目录设置为磁盘根目录、系统目录或用户主目录，请选择专用文件夹。')
    }
    let stat: fs.Stats | null = null
    try {
      stat = fs.statSync(target)
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
        throw invalid('无法访问目标数据目录，请检查路径与访问权限。')
      }
    }
    if (stat) {
      if (!stat.isDirectory()) throw invalid('目标路径已存在且不是文件夹，请选择文件夹路径。')
      let entries: string[]
      try {
        entries = fs.readdirSync(target)
      } catch {
        throw invalid('无法读取目标数据目录，请检查访问权限。')
      }
      if (entries.length > 0) {
        throw invalid('目标目录必须为空文件夹或尚不存在，以免覆盖已有文件。')
      }
    }
    return target
  }

  async changeDataDirectory(input: string): Promise<{ dataDirectory: string; previousDataDirectory: string }> {
    if (this.switchingDataDir) {
      throw appError('BUSINESS_RULE_VIOLATION', '正在迁移本地数据目录，请稍后重试。')
    }
    if (this.config.dataDirSource === 'env') {
      throw appError(
        'BUSINESS_RULE_VIOLATION',
        '当前数据目录由环境变量 ACTIONOS_DATA_DIR 指定，请在启动环境中修改，设置页不能覆盖。',
      )
    }
    if (this.backup.isBusy) {
      throw appError('BUSINESS_RULE_VIOLATION', '已有备份或恢复操作正在进行，请稍后重试。')
    }

    const previousPaths = resolveDataPaths(this.config.dataDir)
    const target = this.validateTargetDataDir(input, previousPaths.dataDir)
    const targetPaths = resolveDataPaths(target)
    this.switchingDataDir = true
    const dirExisted = fs.existsSync(targetPaths.dataDir)
    const stagingPath = `${targetPaths.databasePath}.migrating`
    try {
      fs.mkdirSync(targetPaths.dataDir, { recursive: true })
      const probe = path.join(targetPaths.dataDir, `.actionos-write-probe-${process.pid}-${Date.now()}`)
      try {
        fs.writeFileSync(probe, 'ok', 'utf8')
      } catch {
        throw appError('VALIDATION_ERROR', '目标数据目录不可写，请检查访问权限。', [
          { path: 'dataDirectory', message: '目录不可写' },
        ])
      } finally {
        fs.rmSync(probe, { force: true })
      }

      // Use SQLite's online backup API so uncommitted WAL contents are included consistently.
      await this.database.raw.backup(stagingPath)
      this.backup.verifyDatabaseFile(stagingPath)
      for (const key of ['backupDir', 'exportDir', 'importDir', 'logDir'] as const) {
        copyDirectoryContents(previousPaths[key], targetPaths[key])
      }

      this.database.close()
      fs.renameSync(stagingPath, targetPaths.databasePath)
      applyDataDir(this.config, targetPaths.dataDir)
      this.database.openAt(targetPaths.databasePath)
      writeSavedDataDir(this.config.configFilePath, targetPaths.dataDir)
      this.config.dataDirSource = 'saved'
      return { dataDirectory: targetPaths.dataDir, previousDataDirectory: previousPaths.dataDir }
    } catch (error) {
      try {
        applyDataDir(this.config, previousPaths.dataDir)
        this.database.openAt(previousPaths.databasePath)
      } catch {
        // Best effort rollback; the previous directory is never modified by this operation.
      }
      try {
        cleanupTargetDirectory(targetPaths, dirExisted, stagingPath)
      } catch {
        // Leftover files in the empty target directory can be removed manually.
      }
      if (error instanceof AppError) throw error
      throw appError('INTERNAL_ERROR', '修改本地数据目录失败，已保留原数据目录。请检查目标路径权限或磁盘空间后重试。')
    } finally {
      this.switchingDataDir = false
    }
  }
}

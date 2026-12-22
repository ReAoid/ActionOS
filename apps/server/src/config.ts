import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

export type DataDirSource = 'env' | 'saved' | 'default'

export interface DataDirPaths {
  dataDir: string
  databasePath: string
  backupDir: string
  exportDir: string
  importDir: string
  logDir: string
}

export interface AppConfig extends DataDirPaths {
  host: string
  port: number
  allowedOrigins: string[]
  webDistDir: string
  logger: boolean
  configFilePath: string
  dataDirSource: DataDirSource
}

export function resolveDataPaths(dataDir: string): DataDirPaths {
  const resolved = path.resolve(dataDir)
  return {
    dataDir: resolved,
    databasePath: path.join(resolved, 'action-os.sqlite'),
    backupDir: path.join(resolved, 'backups'),
    exportDir: path.join(resolved, 'exports'),
    importDir: path.join(resolved, 'imports'),
    logDir: path.join(resolved, 'logs'),
  }
}

export function applyDataDir(config: AppConfig, dataDir: string): void {
  Object.assign(config, resolveDataPaths(dataDir))
}

function defaultDataDir(): string {
  if (process.platform === 'win32') {
    return path.join(process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local'), 'ActionOS')
  }
  if (process.platform === 'darwin') {
    return path.join(os.homedir(), 'Library', 'Application Support', 'ActionOS')
  }
  return path.join(process.env.XDG_DATA_HOME || path.join(os.homedir(), '.local', 'share'), 'action-os')
}

export function defaultConfigFilePath(env: NodeJS.ProcessEnv = process.env): string {
  if (process.platform === 'win32') {
    return path.join(env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming'), 'ActionOS', 'config.json')
  }
  if (process.platform === 'darwin') {
    return path.join(os.homedir(), 'Library', 'Preferences', 'ActionOS', 'config.json')
  }
  return path.join(env.XDG_CONFIG_HOME || path.join(os.homedir(), '.config'), 'action-os', 'config.json')
}

export function readSavedDataDir(configFilePath: string): string | null {
  try {
    if (!fs.existsSync(configFilePath)) return null
    const raw: unknown = JSON.parse(fs.readFileSync(configFilePath, 'utf8'))
    const value = (raw as { dataDir?: unknown } | null)?.dataDir
    if (typeof value !== 'string' || !value.trim() || !path.isAbsolute(value)) return null
    return path.resolve(value)
  } catch {
    return null
  }
}

export function writeSavedDataDir(configFilePath: string, dataDir: string): void {
  fs.mkdirSync(path.dirname(configFilePath), { recursive: true })
  const tempPath = `${configFilePath}.tmp-${process.pid}-${Date.now()}`
  try {
    fs.writeFileSync(tempPath, `${JSON.stringify({ dataDir: path.resolve(dataDir) }, null, 2)}\n`, 'utf8')
    fs.renameSync(tempPath, configFilePath)
  } catch (error) {
    fs.rmSync(tempPath, { force: true })
    throw error
  }
}

function isLoopbackHost(host: string): boolean {
  return host === '127.0.0.1' || host === '::1' || host === 'localhost'
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  const configFilePath = path.resolve(env.ACTIONOS_CONFIG_FILE || defaultConfigFilePath(env))
  let dataDir: string
  let dataDirSource: DataDirSource
  const envDataDir = env.ACTIONOS_DATA_DIR?.trim()
  if (envDataDir) {
    dataDir = path.resolve(envDataDir)
    dataDirSource = 'env'
  } else {
    const savedDataDir = readSavedDataDir(configFilePath)
    if (savedDataDir) {
      dataDir = savedDataDir
      dataDirSource = 'saved'
    } else {
      dataDir = defaultDataDir()
      dataDirSource = 'default'
    }
  }
  const host = env.ACTIONOS_HOST || '127.0.0.1'
  if (!isLoopbackHost(host)) {
    throw new Error('ActionOS 仅允许绑定回环地址（127.0.0.1、::1 或 localhost）。')
  }
  const port = Number(env.ACTIONOS_PORT || 3000)
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error('ACTIONOS_PORT 必须是 1–65535 的整数。')
  }
  const defaultOrigins = [
    `http://127.0.0.1:${port}`,
    `http://localhost:${port}`,
    'http://127.0.0.1:5173',
    'http://localhost:5173',
    'http://127.0.0.1:4173',
    'http://localhost:4173',
  ]
  const allowedOrigins = env.ACTIONOS_ALLOWED_ORIGINS
    ? env.ACTIONOS_ALLOWED_ORIGINS.split(',').map((s) => s.trim()).filter(Boolean)
    : defaultOrigins
  const serverRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
  return {
    ...resolveDataPaths(dataDir),
    host,
    port,
    allowedOrigins,
    webDistDir: path.resolve(serverRoot, '..', 'web', 'dist'),
    logger: env.ACTIONOS_LOG_LEVEL !== 'silent' && env.NODE_ENV !== 'test',
    configFilePath,
    dataDirSource,
  }
}

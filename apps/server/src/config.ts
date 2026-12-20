import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

export interface AppConfig {
  dataDir: string
  databasePath: string
  backupDir: string
  exportDir: string
  importDir: string
  logDir: string
  host: string
  port: number
  allowedOrigins: string[]
  webDistDir: string
  logger: boolean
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

function isLoopbackHost(host: string): boolean {
  return host === '127.0.0.1' || host === '::1' || host === 'localhost'
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  const dataDir = path.resolve(env.ACTIONOS_DATA_DIR || defaultDataDir())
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
    dataDir,
    databasePath: path.join(dataDir, 'action-os.sqlite'),
    backupDir: path.join(dataDir, 'backups'),
    exportDir: path.join(dataDir, 'exports'),
    importDir: path.join(dataDir, 'imports'),
    logDir: path.join(dataDir, 'logs'),
    host,
    port,
    allowedOrigins,
    webDistDir: path.resolve(serverRoot, '..', 'web', 'dist'),
    logger: env.ACTIONOS_LOG_LEVEL !== 'silent' && env.NODE_ENV !== 'test',
  }
}

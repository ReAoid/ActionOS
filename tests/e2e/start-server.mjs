import { spawn } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'actionos-e2e-'))
const port = '3210'
const child = spawn(process.execPath, ['apps/server/dist/index.js'], {
  cwd: root,
  stdio: 'inherit',
  env: {
    ...process.env,
    NODE_ENV: 'test',
    ACTIONOS_LOG_LEVEL: 'silent',
    ACTIONOS_HOST: '127.0.0.1',
    ACTIONOS_PORT: port,
    ACTIONOS_DATA_DIR: dataDir,
  },
})

function cleanup() {
  try {
    fs.rmSync(dataDir, { recursive: true, force: true })
  } catch {
    // The OS temp cleaner may remove it later.
  }
}

child.on('exit', (code) => {
  cleanup()
  process.exit(code ?? 0)
})

for (const signal of ['SIGTERM', 'SIGINT']) {
  process.on(signal, () => {
    child.kill()
  })
}

process.on('exit', cleanup)

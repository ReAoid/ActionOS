import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type { FastifyInstance } from 'fastify'
import { afterEach, describe, expect, it } from 'vitest'
import { buildApp, type AppContext } from '../src/app.js'
import { loadConfig, readSavedDataDir } from '../src/config.js'
import { api, createGoal, expectStatus, ok } from './helpers.js'

interface DataDirHarness {
  app: FastifyInstance
  ctx: AppContext
  root: string
  configFile: string
  dataDir: string
  env: Record<string, string | undefined>
  close: () => Promise<void>
}

const cleanups: Array<() => Promise<void> | void> = []

afterEach(async () => {
  while (cleanups.length > 0) {
    await cleanups.pop()!()
  }
})

async function createDataDirHarness(): Promise<DataDirHarness> {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'actionos-datadir-test-'))
  const configFile = path.join(root, 'config', 'config.json')
  const dataDir = path.join(root, 'data-a')
  fs.mkdirSync(path.dirname(configFile), { recursive: true })
  fs.writeFileSync(configFile, JSON.stringify({ dataDir }), 'utf8')
  const env: Record<string, string | undefined> = {
    ...process.env,
    ACTIONOS_CONFIG_FILE: configFile,
    ACTIONOS_PORT: '3457',
    ACTIONOS_LOG_LEVEL: 'silent',
    NODE_ENV: 'test',
  }
  delete env.ACTIONOS_DATA_DIR
  const config = loadConfig(env)
  const { app, ctx } = await buildApp(config)
  const harness: DataDirHarness = {
    app,
    ctx,
    root,
    configFile,
    dataDir,
    env,
    close: async () => {
      await app.close()
      fs.rmSync(root, { recursive: true, force: true })
    },
  }
  cleanups.push(harness.close)
  return harness
}

describe('Settings 本地数据目录修改', () => {
  it('迁移数据到新目录、校验并写入配置，重启后继续使用新目录', async () => {
    const h = await createDataDirHarness()
    const initial = await ok(api(h.app, 'GET', '/api/v1/settings'))
    expect(initial.dataDirectory).toBe(h.dataDir)
    expect(initial.dataDirectorySource).toBe('saved')

    const goal = await createGoal(h.app, { title: '迁移前的目标' })
    const backup = await ok(api(h.app, 'POST', '/api/v1/backups', { reason: '迁移前备份' }))
    expect(backup.valid).toBe(true)

    const newDir = path.join(h.root, 'data-b')
    const result = await ok(api(h.app, 'PUT', '/api/v1/settings/data-directory', { dataDirectory: newDir }))
    expect(result.dataDirectory).toBe(newDir)
    expect(result.previousDataDirectory).toBe(h.dataDir)
    expect(result.dataDirectorySource).toBe('saved')
    expect(result.schemaVersion).toBe(initial.schemaVersion)
    expect(fs.existsSync(path.join(newDir, 'action-os.sqlite'))).toBe(true)
    expect(fs.existsSync(path.join(newDir, 'backups', `${backup.id}.sqlite`))).toBe(true)
    expect(fs.existsSync(path.join(newDir, 'backups', `${backup.id}.json`))).toBe(true)
    // 原目录保留作为回退副本，不被删除或改写。
    expect(fs.existsSync(path.join(h.dataDir, 'action-os.sqlite'))).toBe(true)
    expect(readSavedDataDir(h.configFile)).toBe(newDir)

    // 迁移后业务读写正常，备份列表仍可用。
    const loadedGoal = await ok(api(h.app, 'GET', `/api/v1/goals/${goal.goal.id}`))
    expect(loadedGoal.goal.title).toBe('迁移前的目标')
    const backups = await ok(api(h.app, 'GET', '/api/v1/backups'))
    expect(backups.map((item: any) => item.id)).toContain(backup.id)
    const createdAfter = await createGoal(h.app, { title: '迁移后的目标' })
    expect(createdAfter.goal.title).toBe('迁移后的目标')

    // 模拟重启：重新加载配置应读取已保存的新目录并保留数据。
    await h.app.close()
    const restartedConfig = loadConfig(h.env)
    expect(restartedConfig.dataDir).toBe(newDir)
    expect(restartedConfig.dataDirSource).toBe('saved')
    const restarted = await buildApp(restartedConfig)
    try {
      const settingsAfter = await ok(api(restarted.app, 'GET', '/api/v1/settings'))
      expect(settingsAfter.dataDirectory).toBe(newDir)
      const goalsAfter = await ok(api(restarted.app, 'GET', '/api/v1/goals'))
      const titles = goalsAfter.map((item: any) => item.title)
      expect(titles).toContain('迁移前的目标')
      expect(titles).toContain('迁移后的目标')
    } finally {
      await restarted.app.close()
    }
    // 已手动关闭，避免 afterEach 重复关闭。
    cleanups.pop()
    fs.rmSync(h.root, { recursive: true, force: true })
  })

  it('拒绝相对路径、当前目录、嵌套目录、非空目录与文件路径，且不影响现有数据', async () => {
    const h = await createDataDirHarness()
    const goal = await createGoal(h.app, { title: '原有目标' })
    const nested = path.join(h.dataDir, 'nested')
    const sibling = path.join(h.root, 'data-b')
    const nonEmpty = path.join(h.root, 'not-empty')
    fs.mkdirSync(nonEmpty, { recursive: true })
    fs.writeFileSync(path.join(nonEmpty, 'keep.txt'), 'keep', 'utf8')
    const filePath = path.join(h.root, 'a-file.txt')
    fs.writeFileSync(filePath, 'file', 'utf8')

    const invalidInputs = [
      'relative/data',
      h.dataDir,
      nested,
      h.root,
      nonEmpty,
      filePath,
    ]
    for (const dataDirectory of invalidInputs) {
      const body = await expectStatus(
        api(h.app, 'PUT', '/api/v1/settings/data-directory', { dataDirectory }),
        400,
        'VALIDATION_ERROR',
      )
      expect(body.error.details[0].path).toBe('dataDirectory')
    }
    // 被拒绝后仍在原目录，数据与配置保持不变。
    const settings = await ok(api(h.app, 'GET', '/api/v1/settings'))
    expect(settings.dataDirectory).toBe(h.dataDir)
    expect(readSavedDataDir(h.configFile)).toBe(h.dataDir)
    expect(fs.existsSync(path.join(nonEmpty, 'keep.txt'))).toBe(true)
    expect(fs.existsSync(path.join(sibling, 'action-os.sqlite'))).toBe(false)
    const stillThere = await ok(api(h.app, 'GET', `/api/v1/goals/${goal.goal.id}`))
    expect(stillThere.goal.title).toBe('原有目标')
  })

  it('环境变量 ACTIONOS_DATA_DIR 指定目录时页面不可修改', async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'actionos-datadir-env-'))
    const dataDir = path.join(root, 'data')
    const configFile = path.join(root, 'config.json')
    const config = loadConfig({
      ...process.env,
      ACTIONOS_DATA_DIR: dataDir,
      ACTIONOS_CONFIG_FILE: configFile,
      ACTIONOS_PORT: '3458',
      ACTIONOS_LOG_LEVEL: 'silent',
      NODE_ENV: 'test',
    })
    const { app } = await buildApp(config)
    cleanups.push(async () => {
      await app.close()
      fs.rmSync(root, { recursive: true, force: true })
    })
    const settings = await ok(api(app, 'GET', '/api/v1/settings'))
    expect(settings.dataDirectorySource).toBe('env')
    await expectStatus(
      api(app, 'PUT', '/api/v1/settings/data-directory', { dataDirectory: path.join(root, 'other') }),
      422,
      'BUSINESS_RULE_VIOLATION',
    )
    expect(fs.existsSync(configFile)).toBe(false)
  })
})

import { buildApp } from './app.js'
import { loadConfig } from './config.js'

async function main() {
  const config = loadConfig()
  const { app } = await buildApp(config)
  const close = async () => {
    try {
      await app.close()
    } finally {
      process.exit(0)
    }
  }
  process.on('SIGINT', () => void close())
  process.on('SIGTERM', () => void close())
  try {
    await app.listen({ host: config.host, port: config.port })
    app.log.info(`Action OS 已启动：http://${config.host === '::1' ? '[::1]' : config.host}:${config.port}`)
    app.log.info(`本地数据目录：${config.dataDir}`)
  } catch (error) {
    app.log.error(error instanceof Error ? error.message : '启动失败')
    process.exitCode = 1
    await app.close().catch(() => undefined)
  }
}

void main()

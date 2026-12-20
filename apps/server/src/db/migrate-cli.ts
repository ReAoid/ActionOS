import { loadConfig } from '../config.js'
import { AppDatabase } from './database.js'

const config = loadConfig()
const database = new AppDatabase(config.databasePath)
database.open()
database.verify()
database.close()
console.log(`Action OS 数据库已迁移并验证：${config.databasePath}`)

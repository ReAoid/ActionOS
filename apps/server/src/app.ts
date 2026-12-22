import fs from 'node:fs'
import path from 'node:path'
import Fastify, { LogController, type FastifyError, type FastifyInstance, type FastifyReply, type FastifyRequest } from 'fastify'
import cors from '@fastify/cors'
import multipart from '@fastify/multipart'
import fastifyStatic from '@fastify/static'
import { ZodError } from 'zod'
import { loadConfig, type AppConfig } from './config.js'
import { AppDatabase } from './db/database.js'
import { AppError, appError, validationError } from './errors.js'
import { newId } from './lib/time.js'
import { registerRoutes } from './routes.js'
import { AcceptanceService } from './services/acceptance-service.js'
import { AiService } from './services/ai/ai-service.js'
import { BackupService } from './services/backup-service.js'
import { ExecutionService } from './services/execution-service.js'
import { FeedbackService } from './services/feedback-service.js'
import { PhaseService } from './services/phase-service.js'
import { PlanService } from './services/plan-service.js'
import { SettingsService } from './services/settings-service.js'
import { TaskService } from './services/task-service.js'
import { WorkPlanReviewService } from './services/workplan-review-service.js'

export interface AppServices {
  settings: SettingsService
  plans: PlanService
  phases: PhaseService
  tasks: TaskService
  acceptance: AcceptanceService
  executions: ExecutionService
  feedback: FeedbackService
  backup: BackupService
  ai: AiService
  workplanReview: WorkPlanReviewService
}

export interface AppContext {
  config: AppConfig
  database: AppDatabase
  services: AppServices
}

function hostnameFromHostHeader(hostHeader: string | undefined): string | null {
  if (!hostHeader) return null
  try {
    return new URL(`http://${hostHeader}`).hostname.toLowerCase()
  } catch {
    return null
  }
}

export async function buildApp(config: AppConfig = loadConfig()): Promise<{ app: FastifyInstance; ctx: AppContext }> {
  for (const directory of [config.dataDir, config.backupDir, config.exportDir, config.importDir, config.logDir]) {
    fs.mkdirSync(directory, { recursive: true })
  }
  const database = new AppDatabase(config.databasePath)
  database.open()
  const backup = new BackupService(database, config)
  const settings = new SettingsService(database, config, backup)
  settings.ensureDefaults()
  const services: AppServices = {
    settings,
    plans: new PlanService(database),
    phases: new PhaseService(database),
    tasks: new TaskService(database),
    acceptance: new AcceptanceService(database),
    executions: new ExecutionService(database, settings),
    feedback: new FeedbackService(database, settings),
    backup,
    ai: new AiService(database, settings),
    workplanReview: new WorkPlanReviewService(database, settings),
  }
  const ctx: AppContext = { config, database, services }
  const app = Fastify({
    logger: config.logger ? { level: process.env.ACTIONOS_LOG_LEVEL || 'info' } : false,
    logController: new LogController({ disableRequestLogging: true }),
    genReqId: () => newId(),
    bodyLimit: 1024 * 1024,
    trustProxy: false,
    requestIdHeader: false,
  })

  await app.register(cors, {
    origin(origin, callback) {
      callback(null, !origin || config.allowedOrigins.includes(origin))
    },
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Idempotency-Key', 'If-Match', 'X-ActionOS-Local'],
    exposedHeaders: ['ETag', 'X-Workspace-Revision', 'Content-Disposition'],
    credentials: false,
    maxAge: 600,
  })
  await app.register(multipart, {
    limits: {
      fileSize: 100 * 1024 * 1024,
      files: 1,
      fields: 20,
      fieldSize: 1024 * 1024,
    },
  })

  app.addHook('onRequest', async (request: FastifyRequest) => {
    const hostname = hostnameFromHostHeader(request.headers.host)
    if (!hostname || !['127.0.0.1', 'localhost', '::1', '[::1]'].includes(hostname)) {
      throw appError('FORBIDDEN', '只允许通过本机回环地址访问 Action OS。')
    }
    const origin = request.headers.origin
    if (origin && !config.allowedOrigins.includes(origin)) {
      throw appError('FORBIDDEN', '请求来源不在允许的本地来源列表中。')
    }
    if (request.headers['sec-fetch-site'] === 'cross-site') {
      throw appError('FORBIDDEN', '不允许跨站请求访问本地业务接口。')
    }
    const method = request.method.toUpperCase()
    const hasBody =
      Boolean(request.headers['transfer-encoding']) ||
      (request.headers['content-length'] !== undefined && Number(request.headers['content-length']) > 0)
    if (hasBody && ['POST', 'PUT', 'PATCH'].includes(method)) {
      const contentType = (request.headers['content-type'] ?? '').toLowerCase()
      const isUploadPath = /^\/api\/v1\/backups\/(validate|restore)$/.test(request.url.split('?')[0] ?? '')
      const allowed =
        contentType.startsWith('application/json') ||
        (isUploadPath && contentType.startsWith('multipart/form-data'))
      if (!allowed) {
        throw appError('UNSUPPORTED_MEDIA_TYPE', '写操作仅接受 application/json（备份上传接受 multipart/form-data）。')
      }
    }
    if (services.backup.isRestoring && !request.url.startsWith('/api/v1/backups')) {
      throw appError('DATABASE_UNAVAILABLE', '正在恢复本地数据库，请稍后重试。')
    }
    if (services.settings.isSwitchingDataDirectory && !request.url.startsWith('/api/v1/settings')) {
      throw appError('DATABASE_UNAVAILABLE', '正在迁移本地数据目录，请稍后重试。')
    }
  })

  app.setErrorHandler((error: FastifyError | AppError | ZodError, request, reply: FastifyReply) => {
    let normalized: AppError
    if (error instanceof AppError) {
      normalized = error
    } else if (error instanceof ZodError) {
      normalized = validationError(error)
    } else {
      const raw = error as FastifyError & { code?: string; statusCode?: number; message: string }
      const code = raw.code ?? ''
      if (code === 'FST_ERR_CTP_INVALID_MEDIA_TYPE') {
        normalized = appError('UNSUPPORTED_MEDIA_TYPE', '不支持的请求内容类型。')
      } else if (code === 'FST_ERR_CTP_BODY_TOO_LARGE' || code === 'FST_REQ_FILE_TOO_LARGE') {
        normalized = appError('PAYLOAD_TOO_LARGE', '请求内容超过允许的大小。')
      } else if (code === 'FST_ERR_CTP_INVALID_JSON_BODY' || code === 'FST_ERR_CTP_EMPTY_JSON_BODY') {
        normalized = appError('VALIDATION_ERROR', '请求体不是有效的 JSON。')
      } else if (code === 'FST_ERR_VALIDATION') {
        normalized = appError('VALIDATION_ERROR', '请求未通过校验。')
      } else if (code === 'SQLITE_BUSY' || code === 'SQLITE_LOCKED' || code === 'SQLITE_CANTOPEN' || code === 'SQLITE_READONLY' || code === 'SQLITE_NOTADB') {
        normalized = appError('DATABASE_UNAVAILABLE', '本地数据库暂时不可用，请稍后重试。')
      } else if (code.startsWith('SQLITE_CONSTRAINT_TRIGGER')) {
        normalized = appError('INVALID_STATE_TRANSITION', '当前状态或历史事实保护规则不允许该操作。')
      } else if (code.startsWith('SQLITE_CONSTRAINT')) {
        normalized = appError('BUSINESS_RULE_VIOLATION', '数据库约束拒绝了该操作，请检查数据关系后重试。')
      } else {
        normalized = appError('INTERNAL_ERROR', '本地服务处理请求时发生内部错误。')
        request.log.error({ err: error }, 'Unhandled request error')
      }
    }
    if (normalized.statusCode >= 500) {
      request.log.error({ err: normalized }, 'Request failed with server error')
    }
    return reply.code(normalized.statusCode).send({
      success: false,
      error: {
        code: normalized.code,
        message: normalized.message,
        details: normalized.details,
      },
      meta: { requestId: request.id },
    })
  })

  registerRoutes(app, ctx)

  const indexHtml = path.join(config.webDistDir, 'index.html')
  const hasWebBuild = fs.existsSync(indexHtml)
  if (hasWebBuild) {
    await app.register(fastifyStatic, {
      root: config.webDistDir,
      prefix: '/',
      decorateReply: true,
      index: ['index.html'],
    })
  }
  app.setNotFoundHandler((request, reply) => {
    if (request.url.startsWith('/api/')) {
      return reply.code(404).send({
        success: false,
        error: { code: 'RESOURCE_NOT_FOUND', message: '请求的接口不存在。', details: [] },
        meta: { requestId: request.id },
      })
    }
    const isRead = request.method === 'GET' || request.method === 'HEAD'
    if (isRead && hasWebBuild && !request.url.startsWith('/assets/') && !path.extname(request.url.split('?')[0] ?? '')) {
      return reply.type('text/html; charset=utf-8').sendFile('index.html')
    }
    return reply.code(404).send({
      success: false,
      error: { code: 'RESOURCE_NOT_FOUND', message: '请求的资源不存在。', details: [] },
      meta: { requestId: request.id },
    })
  })

  app.addHook('onClose', async () => {
    if (database.isOpen) database.close()
  })

  return { app, ctx }
}

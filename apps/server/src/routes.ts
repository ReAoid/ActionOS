import fs from 'node:fs'
import { createWriteStream } from 'node:fs'
import path from 'node:path'
import { pipeline } from 'node:stream/promises'
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import {
  acceptanceSchema,
  aiDraftApplySchema,
  aiDraftPatchSchema,
  aiExchangeCreateSchema,
  aiImportSchema,
  backupRestoreBodySchema,
  backupValidateBodySchema,
  batchConfirmSchema,
  confirmRecordSchema,
  dataDirectoryUpdateSchema,
  executionQuerySchema,
  feedbackCreateSchema,
  feedbackPatchSchema,
  feedbackQuerySchema,
  goalActionSchema,
  goalCreateSchema,
  goalRuntimePatchSchema,
  goalsQuerySchema,
  manualRecordSchema,
  phaseActionSchema,
  phaseRuntimePatchSchema,
  phasesQuerySchema,
  scheduleBodySchema,
  scheduleQuerySchema,
  settingsPatchSchema,
  taskActionSchema,
  taskDetailQuerySchema,
  taskRuntimePatchSchema,
  tasksQuerySchema,
  timeZoneUpdateSchema,
  workingPlanCommitSchema,
  workingPlanRestoreSchema,
  workingPlanUpdateSchema,
  workingPlanValidateSchema,
  workplanReviewImportSchema,
} from '@actionos/schemas'
import { API_PREFIX, APP_VERSION, SCHEMA_VERSION } from '@actionos/shared'
import type { AppContext } from './app.js'
import { appError } from './errors.js'
import { parseWith, sendSuccess } from './lib/http.js'
import { newId } from './lib/time.js'

function param(request: FastifyRequest, name: string): string {
  const value = (request.params as Record<string, string | undefined>)[name]
  if (!value) throw appError('VALIDATION_ERROR', `缺少路径参数 ${name}。`)
  return value
}

function ifMatch(request: FastifyRequest): string | undefined {
  const raw = request.headers['if-match']
  if (typeof raw === 'string') return raw
  if (Array.isArray(raw)) return raw[0]
  return undefined
}

function idempotencyKey(request: FastifyRequest): string | undefined {
  const raw = request.headers['idempotency-key']
  if (typeof raw === 'string') return raw
  if (Array.isArray(raw)) return raw[0]
  return undefined
}

function workspaceHeaders(reply: FastifyReply, workspace: { etag: string; revision: number }) {
  reply.header('ETag', workspace.etag)
  reply.header('X-Workspace-Revision', String(workspace.revision))
}

export function registerRoutes(app: FastifyInstance, ctx: AppContext): void {
  const { services } = ctx
  const p = API_PREFIX

  const settingsPayload = () => {
    const tz = services.settings.getTimeZoneSetting()
    return {
      timeZone: tz.timeZone,
      businessTimezone: tz.timeZone,
      updatedAt: tz.updatedAt,
      schemaVersion: SCHEMA_VERSION,
      appVersion: APP_VERSION,
      dataDirectory: ctx.config.dataDir,
      dataDirectorySource: ctx.config.dataDirSource,
    }
  }

  app.get(`${p}/health`, async (_request, reply) => {
    ctx.database.raw.prepare('SELECT 1').get()
    return sendSuccess(reply, {
      status: 'ok',
      service: 'ActionOS',
      version: APP_VERSION,
      schemaVersion: SCHEMA_VERSION,
      database: 'ok',
      timeZone: services.settings.getTimeZone(),
      timestamp: new Date().toISOString(),
    })
  })

  // Goals
  app.post(`${p}/goals`, async (request, reply) => {
    const input = parseWith(goalCreateSchema, request.body)
    return sendSuccess(reply, services.plans.createGoal(input), { status: 201 })
  })
  app.get(`${p}/goals`, async (request, reply) => {
    const query = parseWith(goalsQuerySchema, request.query)
    const result = services.plans.listGoals(query)
    return sendSuccess(reply, result.items, { meta: { pagination: result.pagination } })
  })
  app.get(`${p}/goals/:goalId`, async (request, reply) => {
    return sendSuccess(reply, services.plans.getGoal(param(request, 'goalId')))
  })
  app.get(`${p}/goals/:goalId/overview`, async (request, reply) => {
    return sendSuccess(reply, services.plans.getGoalOverview(param(request, 'goalId')))
  })
  app.patch(`${p}/goals/:goalId/runtime`, async (request, reply) => {
    const input = parseWith(goalRuntimePatchSchema, request.body)
    return sendSuccess(reply, services.plans.updateGoalRuntime(param(request, 'goalId'), input))
  })
  app.post(`${p}/goals/:goalId/actions`, async (request, reply) => {
    const input = parseWith(goalActionSchema, request.body)
    return sendSuccess(reply, services.plans.goalAction(param(request, 'goalId'), input))
  })
  app.delete(`${p}/goals/:goalId`, async (request, reply) => {
    return sendSuccess(reply, services.plans.softDeleteGoal(param(request, 'goalId')))
  })
  app.post(`${p}/goals/:goalId/restore`, async (request, reply) => {
    return sendSuccess(reply, services.plans.restoreGoal(param(request, 'goalId')))
  })

  // Working Plan and PlanVersion
  app.get(`${p}/goals/:goalId/working-plan`, async (request, reply) => {
    const workspace = services.plans.getWorkingPlan(param(request, 'goalId'))
    workspaceHeaders(reply, workspace)
    return sendSuccess(reply, workspace, {
      headers: { ETag: workspace.etag, 'X-Workspace-Revision': String(workspace.revision) },
    })
  })
  app.put(`${p}/goals/:goalId/working-plan`, async (request, reply) => {
    const body = parseWith(workingPlanUpdateSchema, request.body)
    const workspace = services.plans.updateWorkingPlan(param(request, 'goalId'), body, {
      expectedRevision: body.expectedRevision,
      ifMatch: ifMatch(request),
    })
    workspaceHeaders(reply, workspace)
    return sendSuccess(reply, workspace, {
      headers: { ETag: workspace.etag, 'X-Workspace-Revision': String(workspace.revision) },
    })
  })
  app.post(`${p}/goals/:goalId/working-plan/validate`, async (request, reply) => {
    const body = parseWith(workingPlanValidateSchema, request.body ?? {})
    return sendSuccess(reply, services.plans.validateWorkingPlan(param(request, 'goalId'), body))
  })
  app.post(`${p}/goals/:goalId/working-plan/commit`, async (request, reply) => {
    const body = parseWith(workingPlanCommitSchema, request.body)
    const result = services.plans.commitWorkingPlan(param(request, 'goalId'), body)
    workspaceHeaders(reply, result.workingPlan)
    return sendSuccess(reply, result, {
      status: 201,
      headers: { ETag: result.workingPlan.etag, 'X-Workspace-Revision': String(result.workingPlan.revision) },
    })
  })
  app.post(`${p}/goals/:goalId/working-plan/restore`, async (request, reply) => {
    const body = parseWith(workingPlanRestoreSchema, request.body)
    const result = services.plans.restoreWorkingPlan(param(request, 'goalId'), body)
    workspaceHeaders(reply, result.workingPlan)
    return sendSuccess(reply, result, {
      headers: { ETag: result.workingPlan.etag, 'X-Workspace-Revision': String(result.workingPlan.revision) },
    })
  })
  app.get(`${p}/goals/:goalId/working-plan/diff`, async (request, reply) => {
    return sendSuccess(reply, services.plans.getWorkingPlanDiff(param(request, 'goalId')))
  })
  app.get(`${p}/goals/:goalId/plan-versions`, async (request, reply) => {
    return sendSuccess(reply, services.plans.listVersions(param(request, 'goalId')))
  })
  app.get(`${p}/plan-versions/:versionId`, async (request, reply) => {
    return sendSuccess(reply, services.plans.getVersion(param(request, 'versionId')))
  })
  app.get(`${p}/plan-versions/:versionId/snapshot`, async (request, reply) => {
    return sendSuccess(reply, services.plans.getSnapshot(param(request, 'versionId')))
  })

  // AI manual exchange (phase 1: external LLM, prompt export + JSON import)
  app.get(`${p}/ai/scenes`, async (_request, reply) => {
    return sendSuccess(reply, { scenes: services.ai.listScenes() })
  })
  app.post(`${p}/goals/:goalId/ai/exchanges`, async (request, reply) => {
    const input = parseWith(aiExchangeCreateSchema, request.body)
    return sendSuccess(reply, services.ai.createExchange(param(request, 'goalId'), input), { status: 201 })
  })
  app.post(`${p}/goals/:goalId/ai/import`, async (request, reply) => {
    const input = parseWith(aiImportSchema, request.body)
    return sendSuccess(reply, services.ai.importResponse(param(request, 'goalId'), input))
  })
  app.get(`${p}/goals/:goalId/ai/drafts`, async (request, reply) => {
    return sendSuccess(reply, services.ai.listDrafts(param(request, 'goalId')))
  })
  app.get(`${p}/goals/:goalId/ai/drafts/:draftId`, async (request, reply) => {
    return sendSuccess(reply, services.ai.getDraft(param(request, 'goalId'), param(request, 'draftId')))
  })
  app.patch(`${p}/goals/:goalId/ai/drafts/:draftId`, async (request, reply) => {
    const input = parseWith(aiDraftPatchSchema, request.body)
    return sendSuccess(reply, services.ai.updateDraft(param(request, 'goalId'), param(request, 'draftId'), input))
  })
  app.post(`${p}/goals/:goalId/ai/drafts/:draftId/discard`, async (request, reply) => {
    return sendSuccess(reply, services.ai.discardDraft(param(request, 'goalId'), param(request, 'draftId')))
  })
  app.post(`${p}/goals/:goalId/ai/drafts/:draftId/apply`, async (request, reply) => {
    const input = parseWith(aiDraftApplySchema, request.body ?? {})
    const result = services.ai.applyDraft(param(request, 'goalId'), param(request, 'draftId'), input, {
      expectedRevision: input.expectedRevision,
      ifMatch: ifMatch(request),
    })
    workspaceHeaders(reply, result.workingPlan)
    return sendSuccess(reply, result, {
      headers: { ETag: result.workingPlan.etag, 'X-Workspace-Revision': String(result.workingPlan.revision) },
    })
  })

  // WorkPlan full review (read-only visualization + AI findings, docs/09 §9.6)
  app.get(`${p}/goals/:goalId/workplan-review`, async (request, reply) => {
    return sendSuccess(reply, services.workplanReview.getReview(param(request, 'goalId')))
  })
  app.post(`${p}/goals/:goalId/workplan-review/prompt`, async (request, reply) => {
    return sendSuccess(reply, services.workplanReview.createPrompt(param(request, 'goalId')), { status: 201 })
  })
  app.post(`${p}/goals/:goalId/workplan-review/import`, async (request, reply) => {
    const input = parseWith(workplanReviewImportSchema, request.body)
    return sendSuccess(reply, services.workplanReview.importReview(param(request, 'goalId'), input.rawJson))
  })

  // Phases and PhaseAcceptance
  app.get(`${p}/goals/:goalId/phases`, async (request, reply) => {
    const query = parseWith(phasesQuerySchema, request.query)
    return sendSuccess(reply, services.phases.listPhases(param(request, 'goalId'), query))
  })
  app.get(`${p}/phases/:phaseId`, async (request, reply) => {
    return sendSuccess(reply, services.phases.getPhase(param(request, 'phaseId')))
  })
  app.patch(`${p}/phases/:phaseId/runtime`, async (request, reply) => {
    const input = parseWith(phaseRuntimePatchSchema, request.body)
    return sendSuccess(reply, services.phases.updateRuntime(param(request, 'phaseId'), input))
  })
  app.post(`${p}/phases/:phaseId/actions`, async (request, reply) => {
    const input = parseWith(phaseActionSchema, request.body)
    return sendSuccess(reply, services.phases.action(param(request, 'phaseId'), input))
  })
  app.post(`${p}/phases/:phaseId/acceptance`, async (request, reply) => {
    const input = parseWith(acceptanceSchema, request.body)
    return sendSuccess(reply, services.acceptance.acceptPhase(param(request, 'phaseId'), input), { status: 201 })
  })
  app.get(`${p}/phases/:phaseId/acceptances`, async (request, reply) => {
    return sendSuccess(reply, services.acceptance.getPhaseAcceptances(param(request, 'phaseId')))
  })
  app.delete(`${p}/phases/:phaseId`, async (request, reply) => {
    return sendSuccess(reply, services.phases.softDelete(param(request, 'phaseId')))
  })
  app.post(`${p}/phases/:phaseId/restore`, async (request, reply) => {
    return sendSuccess(reply, services.phases.restore(param(request, 'phaseId')))
  })

  // GoalAcceptance
  app.post(`${p}/goals/:goalId/acceptance`, async (request, reply) => {
    const input = parseWith(acceptanceSchema, request.body)
    return sendSuccess(reply, services.acceptance.acceptGoal(param(request, 'goalId'), input), { status: 201 })
  })
  app.get(`${p}/goals/:goalId/acceptances`, async (request, reply) => {
    return sendSuccess(reply, services.acceptance.getGoalAcceptances(param(request, 'goalId')))
  })

  // Tasks
  app.get(`${p}/tasks`, async (request, reply) => {
    const query = parseWith(tasksQuerySchema, request.query)
    const result = services.tasks.listTasks(query)
    return sendSuccess(reply, result.items, { meta: { pagination: result.pagination } })
  })
  app.get(`${p}/goals/:goalId/tasks`, async (request, reply) => {
    const query = parseWith(tasksQuerySchema, { ...(request.query as object), goalId: param(request, 'goalId') })
    const result = services.tasks.listTasks(query)
    return sendSuccess(reply, result.items, { meta: { pagination: result.pagination } })
  })
  app.get(`${p}/tasks/:taskId`, async (request, reply) => {
    const query = parseWith(taskDetailQuerySchema, request.query ?? {})
    return sendSuccess(
      reply,
      services.tasks.getTask(param(request, 'taskId'), { includeHistory: query.includeHistory }),
    )
  })
  app.patch(`${p}/tasks/:taskId/runtime`, async (request, reply) => {
    const input = parseWith(taskRuntimePatchSchema, request.body)
    return sendSuccess(reply, services.tasks.updateRuntime(param(request, 'taskId'), input))
  })
  app.post(`${p}/tasks/:taskId/actions`, async (request, reply) => {
    const input = parseWith(taskActionSchema, request.body)
    return sendSuccess(reply, services.tasks.action(param(request, 'taskId'), input))
  })
  app.put(`${p}/tasks/:taskId/schedule`, async (request, reply) => {
    const input = parseWith(scheduleBodySchema, request.body)
    return sendSuccess(reply, services.executions.schedule(param(request, 'taskId'), input, idempotencyKey(request)))
  })
  app.delete(`${p}/tasks/:taskId`, async (request, reply) => {
    return sendSuccess(reply, services.tasks.softDelete(param(request, 'taskId')))
  })
  app.post(`${p}/tasks/:taskId/restore`, async (request, reply) => {
    return sendSuccess(reply, services.tasks.restore(param(request, 'taskId')))
  })

  // Schedule and ExecutionRecord
  app.get(`${p}/schedule`, async (request, reply) => {
    const query = parseWith(scheduleQuerySchema, request.query)
    return sendSuccess(reply, services.executions.getSchedule(query))
  })
  app.get(`${p}/execution-records`, async (request, reply) => {
    const query = parseWith(executionQuerySchema, request.query)
    const result = services.executions.listRecords(query)
    return sendSuccess(reply, result.items, { meta: { pagination: result.pagination } })
  })
  app.get(`${p}/tasks/:taskId/execution-records`, async (request, reply) => {
    const query = parseWith(executionQuerySchema, { ...(request.query as object), taskId: param(request, 'taskId') })
    const result = services.executions.getTaskRecords(param(request, 'taskId'), query)
    return sendSuccess(reply, result.items, { meta: { pagination: result.pagination } })
  })
  app.post(`${p}/execution-records/batch-confirm`, async (request, reply) => {
    const input = parseWith(batchConfirmSchema, request.body)
    return sendSuccess(reply, services.executions.batchConfirm(input))
  })
  app.post(`${p}/execution-records/:recordId/confirm`, async (request, reply) => {
    const input = parseWith(confirmRecordSchema, request.body)
    return sendSuccess(reply, services.executions.confirmRecord(param(request, 'recordId'), input))
  })
  app.get(`${p}/execution-records/:recordId`, async (request, reply) => {
    return sendSuccess(reply, services.executions.getRecord(param(request, 'recordId')))
  })
  app.post(`${p}/tasks/:taskId/execution-records/manual`, async (request, reply) => {
    const input = parseWith(manualRecordSchema, request.body)
    return sendSuccess(reply, services.executions.manualRecord(param(request, 'taskId'), input), { status: 201 })
  })
  app.delete(`${p}/execution-records/:recordId`, async (request, reply) => {
    return sendSuccess(reply, services.executions.softDelete(param(request, 'recordId')))
  })
  app.post(`${p}/execution-records/:recordId/restore`, async (request, reply) => {
    return sendSuccess(reply, services.executions.restore(param(request, 'recordId')))
  })

  // Feedback
  app.post(`${p}/feedback`, async (request, reply) => {
    const input = parseWith(feedbackCreateSchema, request.body)
    return sendSuccess(reply, services.feedback.create(input), { status: 201 })
  })
  app.get(`${p}/feedback`, async (request, reply) => {
    const query = parseWith(feedbackQuerySchema, request.query)
    const result = services.feedback.list(query)
    return sendSuccess(reply, result.items, { meta: { pagination: result.pagination } })
  })
  app.get(`${p}/feedback/:feedbackId`, async (request, reply) => {
    return sendSuccess(reply, services.feedback.get(param(request, 'feedbackId')))
  })
  app.patch(`${p}/feedback/:feedbackId`, async (request, reply) => {
    return sendSuccess(reply, services.feedback.update(param(request, 'feedbackId'), parseWith(feedbackPatchSchema, request.body)))
  })
  app.delete(`${p}/feedback/:feedbackId`, async (request, reply) => {
    return sendSuccess(reply, services.feedback.softDelete(param(request, 'feedbackId')))
  })
  app.post(`${p}/feedback/:feedbackId/restore`, async (request, reply) => {
    return sendSuccess(reply, services.feedback.restore(param(request, 'feedbackId')))
  })

  // Settings
  app.get(`${p}/settings/time-zone`, async (_request, reply) => {
    return sendSuccess(reply, services.settings.getTimeZoneSetting())
  })
  app.put(`${p}/settings/time-zone`, async (request, reply) => {
    const input = parseWith(timeZoneUpdateSchema, request.body)
    return sendSuccess(reply, services.settings.setTimeZone(input.timeZone))
  })
  app.get(`${p}/settings`, async (_request, reply) => {
    return sendSuccess(reply, settingsPayload())
  })
  app.put(`${p}/settings/data-directory`, async (request, reply) => {
    const input = parseWith(dataDirectoryUpdateSchema, request.body)
    const result = await services.settings.changeDataDirectory(input.dataDirectory)
    return sendSuccess(reply, { ...settingsPayload(), previousDataDirectory: result.previousDataDirectory })
  })
  app.patch(`${p}/settings`, async (request, reply) => {
    const input = parseWith(settingsPatchSchema, request.body)
    if (input.timeZone !== undefined) services.settings.setTimeZone(input.timeZone)
    const tz = services.settings.getTimeZoneSetting()
    return sendSuccess(reply, { timeZone: tz.timeZone, businessTimezone: tz.timeZone, updatedAt: tz.updatedAt })
  })

  // Backups
  app.post(`${p}/backups`, async (request, reply) => {
    const body = (request.body ?? {}) as { reason?: unknown }
    const reason = typeof body.reason === 'string' && body.reason.trim() ? body.reason.trim().slice(0, 300) : '用户手动创建备份'
    return sendSuccess(reply, await services.backup.createBackup(reason), { status: 201 })
  })
  app.get(`${p}/backups`, async (_request, reply) => {
    return sendSuccess(reply, services.backup.listBackups())
  })
  app.get(`${p}/backups/:backupId/download`, async (request, reply) => {
    const file = services.backup.getForDownload(param(request, 'backupId'))
    const stream = fs.createReadStream(file.filePath)
    const safeName = file.fileName.replace(/["\r\n]/g, '_')
    reply.header('Content-Disposition', `attachment; filename="${safeName}"; filename*=UTF-8''${encodeURIComponent(file.fileName)}`)
    reply.header('Content-Length', String(file.size))
    return reply.type('application/vnd.sqlite3').send(stream)
  })
  app.post(`${p}/backups/validate`, async (request, reply) => {
    if (request.isMultipart()) {
      const part = await request.file()
      if (!part) {
        throw appError('VALIDATION_ERROR', '请选择要校验的备份文件。')
      }
      const tempPath = path.join(ctx.config.backupDir, `.upload-${newId()}.tmp`)
      try {
        await pipeline(part.file, createWriteStream(tempPath))
        if (part.file.truncated) throw appError('PAYLOAD_TOO_LARGE', '备份文件超过允许的大小。')
        const result = await services.backup.importUploadedBackup(tempPath, part.filename)
        return sendSuccess(reply, result)
      } catch (error) {
        fs.rmSync(tempPath, { force: true })
        throw error
      }
    }
    const input = parseWith(backupValidateBodySchema, request.body)
    return sendSuccess(reply, services.backup.validateExistingBackup(input.backupId))
  })
  app.post(`${p}/backups/restore`, async (request, reply) => {
    const input = parseWith(backupRestoreBodySchema, request.body)
    return sendSuccess(reply, await services.backup.restoreBackup(input.backupId))
  })
}

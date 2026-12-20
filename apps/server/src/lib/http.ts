import type { FastifyReply } from 'fastify'
import type { ZodTypeAny, z } from 'zod'
import { validationError } from '../errors.js'

export function parseWith<S extends ZodTypeAny>(schema: S, value: unknown): z.infer<S> {
  const result = schema.safeParse(value)
  if (!result.success) throw validationError(result.error)
  return result.data
}

export function sendSuccess(
  reply: FastifyReply,
  data: unknown,
  options: { status?: number; meta?: Record<string, unknown>; headers?: Record<string, string> } = {},
) {
  if (options.headers) {
    for (const [key, value] of Object.entries(options.headers)) reply.header(key, value)
  }
  return reply.code(options.status ?? 200).send({
    success: true,
    data,
    meta: { requestId: reply.request.id, ...(options.meta ?? {}) },
  })
}

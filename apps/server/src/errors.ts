import type { ErrorCode } from '@actionos/shared'
import { ERROR_HTTP_STATUS } from '@actionos/shared'
import type { ZodError } from 'zod'

export interface ErrorDetail {
  path?: string
  message: string
}

export class AppError extends Error {
  readonly code: ErrorCode
  readonly statusCode: number
  readonly details: ErrorDetail[]

  constructor(code: ErrorCode, message: string, details: ErrorDetail[] = [], statusCode?: number) {
    super(message)
    this.name = 'AppError'
    this.code = code
    this.statusCode = statusCode ?? ERROR_HTTP_STATUS[code]
    this.details = details
  }
}

export function appError(code: ErrorCode, message: string, details: ErrorDetail[] = []): AppError {
  return new AppError(code, message, details)
}

export function notFound(entity: string): AppError {
  return appError('RESOURCE_NOT_FOUND', `${entity}不存在，或已被删除。`)
}

export function validationError(error: ZodError): AppError {
  return appError(
    'VALIDATION_ERROR',
    '请求数据未通过校验，请检查标记的字段。',
    error.issues.map((issue) => ({
      path: issue.path.join('.') || 'body',
      message: issue.message,
    })),
  )
}

export function invalidState(message: string, details: ErrorDetail[] = []): AppError {
  return appError('INVALID_STATE_TRANSITION', message, details)
}

export function businessError(message: string, details: ErrorDetail[] = []): AppError {
  return appError('BUSINESS_RULE_VIOLATION', message, details)
}

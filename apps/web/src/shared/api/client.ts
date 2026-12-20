import type { Pagination } from './types'

export interface ApiMeta {
  requestId: string
  pagination?: Pagination
  [key: string]: unknown
}

export interface ApiResult<T> {
  data: T
  meta: ApiMeta
  status: number
  headers: Headers
}

export interface ApiErrorDetail {
  path?: string
  message: string
}

export class ApiError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly status: number,
    readonly details: ApiErrorDetail[] = [],
    readonly requestId?: string,
  ) {
    super(message)
    this.name = 'ApiError'
  }
}

interface RequestOptions {
  body?: unknown
  headers?: Record<string, string>
  signal?: AbortSignal
  formData?: FormData
}

async function request<T>(
  method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE',
  path: string,
  options: RequestOptions = {},
): Promise<ApiResult<T>> {
  const headers: Record<string, string> = {
    Accept: 'application/json',
    ...options.headers,
  }
  let body: BodyInit | undefined
  if (options.formData) {
    body = options.formData
  } else if (options.body !== undefined) {
    headers['Content-Type'] = 'application/json'
    body = JSON.stringify(options.body)
  }
  let response: Response
  try {
    response = await fetch(`/api/v1${path}`, { method, headers, body, signal: options.signal })
  } catch {
    throw new ApiError('NETWORK_ERROR', '无法连接本地 Action OS 服务。请确认服务仍在运行，然后重试。', 0)
  }
  let payload: any = null
  try {
    payload = await response.json()
  } catch {
    payload = null
  }
  if (!response.ok || !payload?.success) {
    const error = payload?.error
    throw new ApiError(
      error?.code ?? (response.status >= 500 ? 'INTERNAL_ERROR' : 'VALIDATION_ERROR'),
      error?.message ?? `请求失败（HTTP ${response.status}）。`,
      response.status,
      Array.isArray(error?.details) ? error.details : [],
      payload?.meta?.requestId,
    )
  }
  return {
    data: payload.data as T,
    meta: (payload.meta ?? { requestId: '' }) as ApiMeta,
    status: response.status,
    headers: response.headers,
  }
}

export const api = {
  get: <T>(path: string, options?: RequestOptions) => request<T>('GET', path, options),
  post: <T>(path: string, body?: unknown, options?: RequestOptions) =>
    request<T>('POST', path, { ...options, body: body ?? {} }),
  put: <T>(path: string, body?: unknown, options?: RequestOptions) =>
    request<T>('PUT', path, { ...options, body }),
  patch: <T>(path: string, body?: unknown, options?: RequestOptions) =>
    request<T>('PATCH', path, { ...options, body }),
  delete: <T>(path: string, options?: RequestOptions) => request<T>('DELETE', path, options),
  uploadBackup: <T>(file: File) => {
    const form = new FormData()
    form.append('file', file)
    return request<T>('POST', '/backups/validate', { formData: form })
  },
}

export function errorMessage(error: unknown): string {
  if (error instanceof ApiError) return error.message
  if (error instanceof Error) return error.message
  return '发生未知错误，请稍后重试。'
}

export function newRequestKey(prefix = 'req'): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `${prefix}-${crypto.randomUUID()}`
  }
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2)}`
}

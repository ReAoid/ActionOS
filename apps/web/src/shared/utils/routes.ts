/**
 * Centralised front-end route paths.
 * Keep path shapes aligned with apps/web/src/app/router.ts.
 */
function encodeId(value: string): string {
  return encodeURIComponent(value)
}

export const routes = {
  overview: (): string => '/overview',
  today: (): string => '/today',
  goals: (): string => '/goals',
  goalDetail: (goalId: string): string => `/goals/${encodeId(goalId)}`,
  goalPlan: (goalId: string): string => `/goals/${encodeId(goalId)}/plan`,
  goalReview: (goalId: string): string => `/goals/${encodeId(goalId)}/review`,
  goalAi: (goalId: string): string => `/goals/${encodeId(goalId)}/ai`,
  goalVersions: (goalId: string): string => `/goals/${encodeId(goalId)}/versions`,
  phaseDetail: (goalId: string, phaseId: string): string =>
    `/goals/${encodeId(goalId)}/phases/${encodeId(phaseId)}`,
  tasks: (): string => '/tasks',
  taskDetail: (taskId: string): string => `/tasks/${encodeId(taskId)}`,
  records: (): string => '/records',
  recordDetail: (recordId: string): string => `/records/${encodeId(recordId)}`,
  settings: (): string => '/settings',
} as const

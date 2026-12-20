import type {
  AiPlanOperation,
  AiPlanProposal,
  GoalDefinition,
  PhaseDefinition,
  TaskDefinition,
  WorkingPlan,
} from '@actionos/schemas'
import { AI_FORBIDDEN_PROPOSAL_KEYS, workingPlanSchema } from '@actionos/schemas'

export interface AiIssue {
  path: string
  code: string
  message: string
}

const FORBIDDEN_KEYS: ReadonlySet<string> = new Set(AI_FORBIDDEN_PROPOSAL_KEYS)

/** Recursively finds business fields AI must never generate or modify. */
export function findForbiddenFields(value: unknown, basePath: string, issues: AiIssue[]): void {
  if (Array.isArray(value)) {
    value.forEach((item, index) => findForbiddenFields(item, `${basePath}[${index}]`, issues))
    return
  }
  if (!value || typeof value !== 'object') return
  for (const [key, child] of Object.entries(value as Record<string, unknown>)) {
    const path = basePath ? `${basePath}.${key}` : key
    if (FORBIDDEN_KEYS.has(key)) {
      issues.push({
        path,
        code: 'FORBIDDEN_FIELD',
        message: `字段 ${key} 不允许由 AI 生成或修改。`,
      })
    }
    findForbiddenFields(child, path, issues)
  }
}

function canonicalize(plan: WorkingPlan): WorkingPlan {
  return {
    goal: plan.goal,
    phases: [...plan.phases].sort((a, b) => a.sequence - b.sequence),
    tasks: plan.tasks,
    taskDependencies: [...plan.taskDependencies].sort((a, b) =>
      `${a.taskId}::${a.dependsOnTaskId}`.localeCompare(`${b.taskId}::${b.dependsOnTaskId}`),
    ),
    environmentRelations: [...plan.environmentRelations].sort((a, b) =>
      `${a.taskId}::${a.environmentId}`.localeCompare(`${b.taskId}::${b.environmentId}`),
    ),
  }
}

export interface ResolveProposalInput {
  operation: AiPlanOperation
  basePlan: WorkingPlan
  proposal: AiPlanProposal
  newId: () => string
}

export type ResolveProposalResult =
  | { ok: true; plan: WorkingPlan; warnings: string[] }
  | { ok: false; errors: AiIssue[] }

/**
 * Merges a validated AI proposal onto the current Working Plan. Existing
 * entities keep their stable IDs; new entities receive temporary draft IDs
 * which are mapped to official IDs only when the user formally commits the
 * Working Plan. Runtime state and historical facts are never touched here.
 */
export function resolveProposalToPlan(input: ResolveProposalInput): ResolveProposalResult {
  const { operation, proposal, newId } = input
  const base = JSON.parse(JSON.stringify(input.basePlan)) as WorkingPlan
  const errors: AiIssue[] = []
  const warnings: string[] = []
  const err = (path: string, code: string, message: string) => errors.push({ path, code, message })

  if (operation === 'PLAN_GENERATION') {
    if (proposal.removePhaseIds?.length) {
      err('proposal.removePhaseIds', 'BUSINESS_RULE_VIOLATION', 'PLAN_GENERATION 只能新增内容，不能移除已有阶段。')
    }
    if (proposal.removeTaskIds?.length) {
      err('proposal.removeTaskIds', 'BUSINESS_RULE_VIOLATION', 'PLAN_GENERATION 只能新增内容，不能移除已有任务。')
    }
    if (base.phases.length > 0 || base.tasks.length > 0) {
      warnings.push(
        `当前 Working Plan 已有 ${base.phases.length} 个阶段、${base.tasks.length} 个任务；PLAN_GENERATION 只会追加新内容，不会修改或删除已有正式定义。`,
      )
    }
  }

  // Goal formal definition (id is never taken from AI output).
  const goal: GoalDefinition = { ...base.goal }
  if (proposal.goal) {
    const patch = proposal.goal
    if (patch.title !== undefined) goal.title = patch.title
    if (patch.description !== undefined) goal.description = patch.description
    if (patch.expectedResult !== undefined) goal.expectedResult = patch.expectedResult
    if (patch.completionCriteria !== undefined) goal.completionCriteria = patch.completionCriteria
    if (patch.startDate !== undefined) goal.startDate = patch.startDate
    if (patch.dueDate !== undefined) goal.dueDate = patch.dueDate
  }

  const existingPhaseMap = new Map(base.phases.map((phase) => [phase.id, phase]))
  const removedPhaseIds = new Set<string>()
  for (const [index, phaseId] of (proposal.removePhaseIds ?? []).entries()) {
    if (!existingPhaseMap.has(phaseId)) {
      err(`proposal.removePhaseIds[${index}]`, 'INVALID_REFERENCE', `阶段 ${phaseId} 不在当前 Working Plan 中。`)
      continue
    }
    removedPhaseIds.add(phaseId)
  }

  const newPhaseIdByRef = new Map<string, string>()
  const newPhases: PhaseDefinition[] = []
  const updatedPhaseIds = new Set<string>()
  for (const [index, item] of (proposal.phases ?? []).entries()) {
    const path = `proposal.phases[${index}]`
    if (item.clientRef !== undefined) {
      if (existingPhaseMap.has(item.clientRef)) {
        err(`${path}.clientRef`, 'ENTITY_IDENTITY_CONFLICT', `clientRef “${item.clientRef}” 与已有阶段 ID 冲突，请使用新的临时引用。`)
        continue
      }
      if (newPhaseIdByRef.has(item.clientRef)) {
        err(`${path}.clientRef`, 'ENTITY_IDENTITY_CONFLICT', `clientRef “${item.clientRef}” 在 phases 中重复出现。`)
        continue
      }
      const id = newId()
      newPhaseIdByRef.set(item.clientRef, id)
      newPhases.push({
        id,
        goalId: goal.id,
        name: item.name,
        description: item.description ?? '',
        expectedResult: item.expectedResult,
        acceptanceCriteria: item.acceptanceCriteria,
        requiredEvidence: item.requiredEvidence ?? [],
        sequence: 0,
      })
      continue
    }
    if (operation === 'PLAN_GENERATION') {
      err(`${path}.phaseId`, 'BUSINESS_RULE_VIOLATION', 'PLAN_GENERATION 只能新增阶段（使用 clientRef），不能引用已有 phaseId。')
      continue
    }
    const phaseId = item.phaseId!
    const existing = existingPhaseMap.get(phaseId)
    if (!existing) {
      err(`${path}.phaseId`, 'INVALID_REFERENCE', `阶段 ${phaseId} 不在当前 Working Plan 中。`)
      continue
    }
    if (removedPhaseIds.has(phaseId)) {
      err(`${path}.phaseId`, 'INVALID_REFERENCE', `阶段 ${phaseId} 同时出现在 removePhaseIds 中。`)
      continue
    }
    if (updatedPhaseIds.has(phaseId)) {
      err(`${path}.phaseId`, 'ENTITY_IDENTITY_CONFLICT', `阶段 ${phaseId} 在 phases 中重复出现。`)
      continue
    }
    updatedPhaseIds.add(phaseId)
    existing.name = item.name
    existing.description = item.description ?? ''
    existing.expectedResult = item.expectedResult
    existing.acceptanceCriteria = item.acceptanceCriteria
    existing.requiredEvidence = item.requiredEvidence ?? []
  }

  const finalPhases: PhaseDefinition[] = [
    ...base.phases.filter((phase) => !removedPhaseIds.has(phase.id)).sort((a, b) => a.sequence - b.sequence),
    ...newPhases,
  ]
  finalPhases.forEach((phase, index) => {
    phase.sequence = index + 1
  })
  const finalPhaseIds = new Set(finalPhases.map((phase) => phase.id))

  const existingTaskMap = new Map(base.tasks.map((task) => [task.id, task]))
  const removedTaskIds = new Set<string>()
  for (const [index, taskId] of (proposal.removeTaskIds ?? []).entries()) {
    if (!existingTaskMap.has(taskId)) {
      err(`proposal.removeTaskIds[${index}]`, 'INVALID_REFERENCE', `任务 ${taskId} 不在当前 Working Plan 中。`)
      continue
    }
    removedTaskIds.add(taskId)
  }

  const newTaskIdByRef = new Map<string, string>()
  const newTasks: TaskDefinition[] = []
  const updatedTaskIds = new Set<string>()
  for (const [index, item] of (proposal.tasks ?? []).entries()) {
    const path = `proposal.tasks[${index}]`
    if (item.clientRef !== undefined) {
      if (existingTaskMap.has(item.clientRef)) {
        err(`${path}.clientRef`, 'ENTITY_IDENTITY_CONFLICT', `clientRef “${item.clientRef}” 与已有任务 ID 冲突，请使用新的临时引用。`)
        continue
      }
      if (newTaskIdByRef.has(item.clientRef)) {
        err(`${path}.clientRef`, 'ENTITY_IDENTITY_CONFLICT', `clientRef “${item.clientRef}” 在 tasks 中重复出现。`)
        continue
      }
      let phaseId: string | null = null
      if (item.phaseId !== undefined && item.phaseId !== null) {
        if (operation === 'PLAN_GENERATION') {
          err(`${path}.phaseId`, 'BUSINESS_RULE_VIOLATION', 'PLAN_GENERATION 新增任务只能通过 phaseRef 关联本次新增阶段，或设为 null。')
          continue
        }
        if (!existingPhaseMap.has(item.phaseId) || removedPhaseIds.has(item.phaseId)) {
          err(`${path}.phaseId`, 'INVALID_REFERENCE', `阶段 ${item.phaseId} 不在当前 Working Plan 的有效阶段中。`)
          continue
        }
        phaseId = item.phaseId
      } else if (item.phaseRef !== undefined && item.phaseRef !== null) {
        const mapped = newPhaseIdByRef.get(item.phaseRef)
        if (!mapped) {
          err(`${path}.phaseRef`, 'INVALID_REFERENCE', `phaseRef “${item.phaseRef}” 未对应本次新增阶段的 clientRef。`)
          continue
        }
        phaseId = mapped
      }
      const id = newId()
      newTaskIdByRef.set(item.clientRef, id)
      newTasks.push({
        id,
        goalId: goal.id,
        phaseId,
        title: item.title,
        description: item.description ?? '',
        completionCriteria: item.completionCriteria,
        execution30: item.execution30,
        execution60: item.execution60,
        execution100: item.execution100,
      })
      continue
    }

    if (operation === 'PLAN_GENERATION') {
      err(`${path}.taskId`, 'BUSINESS_RULE_VIOLATION', 'PLAN_GENERATION 只能新增任务（使用 clientRef），不能引用已有 taskId。')
      continue
    }
    const taskId = item.taskId!
    const existing = existingTaskMap.get(taskId)
    if (!existing) {
      err(`${path}.taskId`, 'INVALID_REFERENCE', `任务 ${taskId} 不在当前 Working Plan 中。`)
      continue
    }
    if (removedTaskIds.has(taskId)) {
      err(`${path}.taskId`, 'INVALID_REFERENCE', `任务 ${taskId} 同时出现在 removeTaskIds 中。`)
      continue
    }
    if (updatedTaskIds.has(taskId)) {
      err(`${path}.taskId`, 'ENTITY_IDENTITY_CONFLICT', `任务 ${taskId} 在 tasks 中重复出现。`)
      continue
    }
    let nextPhaseId: string | null | undefined = undefined
    if (item.phaseId !== undefined) {
      if (item.phaseId === null) {
        nextPhaseId = null
      } else if (!existingPhaseMap.has(item.phaseId) || removedPhaseIds.has(item.phaseId)) {
        err(`${path}.phaseId`, 'INVALID_REFERENCE', `阶段 ${item.phaseId} 不在当前 Working Plan 的有效阶段中。`)
        continue
      } else {
        nextPhaseId = item.phaseId
      }
    } else if (item.phaseRef !== undefined) {
      if (item.phaseRef === null) {
        nextPhaseId = null
      } else {
        const mapped = newPhaseIdByRef.get(item.phaseRef)
        if (!mapped) {
          err(`${path}.phaseRef`, 'INVALID_REFERENCE', `phaseRef “${item.phaseRef}” 未对应本次新增阶段的 clientRef。`)
          continue
        }
        nextPhaseId = mapped
      }
    }
    updatedTaskIds.add(taskId)
    if (nextPhaseId !== undefined) existing.phaseId = nextPhaseId
    existing.title = item.title
    existing.description = item.description ?? ''
    existing.completionCriteria = item.completionCriteria
    existing.execution30 = item.execution30
    existing.execution60 = item.execution60
    existing.execution100 = item.execution100
  }

  const finalTasks: TaskDefinition[] = [
    ...base.tasks.filter((task) => !removedTaskIds.has(task.id)),
    ...newTasks,
  ]
  for (const [index, task] of finalTasks.entries()) {
    if (task.phaseId && !finalPhaseIds.has(task.phaseId)) {
      err(
        `plan.tasks[${index}].phaseId`,
        'INVALID_REFERENCE',
        `阶段已从计划中移除，但任务“${task.title}”仍归属于它。请同时移除该任务或调整其所属阶段。`,
      )
    }
  }

  const finalTaskIds = new Set(finalTasks.map((task) => task.id))
  const resolveTaskRef = (ref: string, path: string): string | null => {
    const mapped = newTaskIdByRef.get(ref)
    if (mapped) return mapped
    if (finalTaskIds.has(ref)) return ref
    err(path, 'INVALID_REFERENCE', `任务引用 “${ref}” 不存在：请使用当前计划中的 taskId，或本次新增任务的 clientRef。`)
    return null
  }

  let taskDependencies: WorkingPlan['taskDependencies']
  if (proposal.taskDependencies !== undefined) {
    taskDependencies = []
    for (const [index, dependency] of proposal.taskDependencies.entries()) {
      const taskId = resolveTaskRef(dependency.task, `proposal.taskDependencies[${index}].task`)
      const dependsOnTaskId = resolveTaskRef(
        dependency.dependsOn,
        `proposal.taskDependencies[${index}].dependsOn`,
      )
      if (taskId && dependsOnTaskId) taskDependencies.push({ taskId, dependsOnTaskId })
    }
  } else {
    taskDependencies = base.taskDependencies.filter(
      (dependency) => finalTaskIds.has(dependency.taskId) && finalTaskIds.has(dependency.dependsOnTaskId),
    )
  }

  let environmentRelations: WorkingPlan['environmentRelations']
  if (proposal.environmentRelations !== undefined) {
    environmentRelations = []
    for (const [index, relation] of proposal.environmentRelations.entries()) {
      const taskId = resolveTaskRef(relation.task, `proposal.environmentRelations[${index}].task`)
      if (taskId) environmentRelations.push({ taskId, environmentId: relation.environmentId })
    }
  } else {
    environmentRelations = base.environmentRelations.filter((relation) => finalTaskIds.has(relation.taskId))
  }

  if (errors.length > 0) return { ok: false, errors }

  const parsed = workingPlanSchema.safeParse({
    goal,
    phases: finalPhases,
    tasks: finalTasks,
    taskDependencies,
    environmentRelations,
  })
  if (!parsed.success) {
    return {
      ok: false,
      errors: parsed.error.issues.map((issue) => ({
        path: `plan.${issue.path.join('.')}`,
        code: 'BUSINESS_RULE_VIOLATION',
        message: issue.message,
      })),
    }
  }
  return { ok: true, plan: canonicalize(parsed.data), warnings }
}

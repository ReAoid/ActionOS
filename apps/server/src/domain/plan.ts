import type { WorkingPlan, GoalDefinition, PhaseDefinition, TaskDefinition } from '@actionos/schemas'
import { formalSnapshotSchema, workingPlanSchema } from '@actionos/schemas'
import { stableStringify } from '../lib/json.js'

export interface PlanValidationContext {
  goalId: string
  environmentIds?: Set<string>
  acceptedPhaseIds?: Set<string>
}

export interface PlanValidationResult {
  errors: Array<{ path: string; message: string; code?: string }>
  warnings: Array<{ path: string; message: string; code?: string }>
  requiredConfirmations: Array<{ path: string; message: string; code: string; phaseId?: string }>
}

export function parseWorkingPlanJson(raw: string): WorkingPlan {
  try {
    return workingPlanSchema.parse(JSON.parse(raw))
  } catch {
    throw new Error('存储的 Working Plan 不符合 Schema。')
  }
}

export function parseSnapshotJson(raw: string): WorkingPlan {
  const snapshot = formalSnapshotSchema.parse(JSON.parse(raw))
  return {
    goal: snapshot.goal,
    phases: snapshot.phases,
    tasks: snapshot.tasks,
    taskDependencies: snapshot.taskDependencies,
    environmentRelations: snapshot.environmentRelations.map((item) => ({
      taskId: item.taskId,
      environmentId: item.environmentId,
    })),
  }
}

export function goalFromCreate(input: {
  id: string
  title: string
  description: string
  expectedResult: string
  completionCriteria: string[]
  startDate: string | null
  dueDate: string | null
}): GoalDefinition {
  return {
    id: input.id,
    title: input.title,
    description: input.description,
    expectedResult: input.expectedResult,
    completionCriteria: input.completionCriteria,
    startDate: input.startDate ?? null,
    dueDate: input.dueDate ?? null,
  }
}

export function initialWorkingPlan(goal: GoalDefinition): WorkingPlan {
  return { goal, phases: [], tasks: [], taskDependencies: [], environmentRelations: [] }
}

export function isPlanEmpty(plan: WorkingPlan): boolean {
  return plan.phases.length === 0 && plan.tasks.length === 0
}

export function validatePlanDocument(
  plan: WorkingPlan,
  context: PlanValidationContext,
): PlanValidationResult {
  const errors: PlanValidationResult['errors'] = []
  const warnings: PlanValidationResult['warnings'] = []
  const requiredConfirmations: PlanValidationResult['requiredConfirmations'] = []
  const err = (path: string, message: string, code = 'PLAN_RULE') => errors.push({ path, message, code })
  const warn = (path: string, message: string, code = 'PLAN_WARNING') => warnings.push({ path, message, code })

  if (plan.goal.id !== context.goalId) err('goal.id', 'Working Plan 中的 Goal ID 与所属目标不一致。')

  const phaseIds = new Set<string>()
  for (const [index, phase] of plan.phases.entries()) {
    if (phaseIds.has(phase.id)) err(`phases.${index}.id`, `阶段 ID 重复：${phase.id}`, 'DUPLICATE_ID')
    phaseIds.add(phase.id)
    if (phase.goalId !== context.goalId) err(`phases.${index}.goalId`, '阶段必须属于当前目标。')
  }

  const sequences = plan.phases.map((phase) => phase.sequence).sort((a, b) => a - b)
  const expected = Array.from({ length: plan.phases.length }, (_, index) => index + 1)
  if (stableStringify(sequences) !== stableStringify(expected)) {
    err('phases', '阶段顺序必须唯一、从 1 开始且连续；请调整顺序后再保存或提交。', 'PHASE_SEQUENCE')
  }

  const taskIds = new Set<string>()
  for (const [index, task] of plan.tasks.entries()) {
    if (taskIds.has(task.id)) err(`tasks.${index}.id`, `任务 ID 重复：${task.id}`, 'DUPLICATE_ID')
    taskIds.add(task.id)
    if (task.goalId !== context.goalId) err(`tasks.${index}.goalId`, '任务必须属于当前目标。')
    if (task.phaseId !== null && task.phaseId !== undefined && !phaseIds.has(task.phaseId)) {
      err(`tasks.${index}.phaseId`, '任务关联的阶段不在当前 Working Plan 中。', 'UNKNOWN_PHASE')
    }
  }

  const taskById = new Map(plan.tasks.map((task) => [task.id, task]))
  const dependencySet = new Set<string>()
  const graph = new Map<string, string[]>()
  for (const task of plan.tasks) graph.set(task.id, [])
  for (const [index, dependency] of plan.taskDependencies.entries()) {
    const key = `${dependency.taskId}::${dependency.dependsOnTaskId}`
    if (dependency.taskId === dependency.dependsOnTaskId) {
      err(`taskDependencies.${index}`, '任务不能依赖自身。', 'SELF_DEPENDENCY')
      continue
    }
    if (dependencySet.has(key)) {
      err(`taskDependencies.${index}`, '同一任务依赖关系不能重复。', 'DUPLICATE_DEPENDENCY')
      continue
    }
    dependencySet.add(key)
    if (!taskById.has(dependency.taskId) || !taskById.has(dependency.dependsOnTaskId)) {
      err(`taskDependencies.${index}`, '任务依赖必须引用当前 Working Plan 中存在的任务。', 'UNKNOWN_TASK')
      continue
    }
    graph.get(dependency.taskId)?.push(dependency.dependsOnTaskId)
    const task = taskById.get(dependency.taskId)!
    const required = taskById.get(dependency.dependsOnTaskId)!
    if (task.phaseId && task.phaseId === required.phaseId) {
      warn(
        `taskDependencies.${index}`,
        `任务“${task.title}”与前置任务“${required.title}”位于同一阶段，请确认是否需要拆分阶段。`,
        'SAME_PHASE_DEPENDENCY',
      )
    }
  }

  const visiting = new Set<string>()
  const visited = new Set<string>()
  let cycleFound = false
  const visit = (id: string): void => {
    if (cycleFound) return
    if (visiting.has(id)) {
      cycleFound = true
      return
    }
    if (visited.has(id)) return
    visiting.add(id)
    for (const next of graph.get(id) ?? []) visit(next)
    visiting.delete(id)
    visited.add(id)
  }
  for (const task of plan.tasks) visit(task.id)
  if (cycleFound) err('taskDependencies', '任务前置依赖不能形成有向环。', 'DEPENDENCY_CYCLE')

  const environmentKeys = new Set<string>()
  for (const [index, relation] of plan.environmentRelations.entries()) {
    const key = `${relation.taskId}::${relation.environmentId}`
    if (environmentKeys.has(key)) {
      err(`environmentRelations.${index}`, '同一任务与环境关系不能重复。', 'DUPLICATE_ENVIRONMENT_RELATION')
    }
    environmentKeys.add(key)
    if (!taskById.has(relation.taskId)) {
      err(`environmentRelations.${index}.taskId`, '环境关联必须引用当前 Working Plan 中的任务。', 'UNKNOWN_TASK')
    }
    if (context.environmentIds && !context.environmentIds.has(relation.environmentId)) {
      err(`environmentRelations.${index}.environmentId`, '关联的环境不存在或已删除。', 'UNKNOWN_ENVIRONMENT')
    }
  }

  return { errors, warnings, requiredConfirmations }
}

export interface PlanChange {
  category:
    | 'GOAL'
    | 'PHASE_ADDED'
    | 'PHASE_MODIFIED'
    | 'PHASE_REMOVED'
    | 'PHASE_ORDER'
    | 'TASK_ADDED'
    | 'TASK_MODIFIED'
    | 'TASK_REMOVED'
    | 'TASK_OWNERSHIP'
    | 'DEPENDENCY_ADDED'
    | 'DEPENDENCY_REMOVED'
    | 'ENVIRONMENT_ADDED'
    | 'ENVIRONMENT_REMOVED'
    | 'REOPEN_ACCEPTED_PHASE'
  entityType: 'goal' | 'phase' | 'task' | 'dependency' | 'environment'
  entityId: string
  title: string
  description: string
  details?: Record<string, unknown>
}

const goalFormalKeys: Array<keyof GoalDefinition> = [
  'id',
  'title',
  'description',
  'expectedResult',
  'completionCriteria',
  'startDate',
  'dueDate',
]
const phaseFormalKeys: Array<keyof PhaseDefinition> = [
  'id',
  'goalId',
  'name',
  'description',
  'expectedResult',
  'acceptanceCriteria',
  'requiredEvidence',
  'sequence',
]
const taskFormalKeys: Array<keyof TaskDefinition> = [
  'id',
  'goalId',
  'phaseId',
  'title',
  'description',
  'completionCriteria',
  'execution30',
  'execution60',
  'execution100',
]

function sameFields<T extends object>(a: T, b: T, keys: Array<keyof T>): boolean {
  return stableStringify(keys.map((key) => a[key])) === stableStringify(keys.map((key) => b[key]))
}

function dependencyKey(value: { taskId: string; dependsOnTaskId: string }): string {
  return `${value.taskId}::${value.dependsOnTaskId}`
}

function environmentKey(value: { taskId: string; environmentId: string }): string {
  return `${value.taskId}::${value.environmentId}`
}

export function diffPlans(
  base: WorkingPlan,
  working: WorkingPlan,
  acceptedPhaseIds: Set<string> = new Set(),
): PlanChange[] {
  const changes: PlanChange[] = []
  if (!sameFields(base.goal, working.goal, goalFormalKeys)) {
    changes.push({
      category: 'GOAL',
      entityType: 'goal',
      entityId: working.goal.id,
      title: '目标正式定义发生变化',
      description: '目标名称、描述、预期结果、完成标准或正式日期承诺将发生变化。',
    })
  }

  const basePhases = new Map(base.phases.map((item) => [item.id, item]))
  const nextPhases = new Map(working.phases.map((item) => [item.id, item]))
  for (const phase of working.phases) {
    const previous = basePhases.get(phase.id)
    if (!previous) {
      changes.push({
        category: 'PHASE_ADDED',
        entityType: 'phase',
        entityId: phase.id,
        title: `新增阶段“${phase.name}”`,
        description: `阶段顺序 #${phase.sequence}`,
      })
    } else {
      const modified = !sameFields(previous, phase, phaseFormalKeys.filter((key) => key !== 'sequence'))
      if (modified) {
        changes.push({
          category: 'PHASE_MODIFIED',
          entityType: 'phase',
          entityId: phase.id,
          title: `修改阶段“${phase.name}”`,
          description: '阶段正式定义或验收标准发生变化。',
        })
      }
      if (previous.sequence !== phase.sequence) {
        changes.push({
          category: 'PHASE_ORDER',
          entityType: 'phase',
          entityId: phase.id,
          title: `调整阶段顺序“${phase.name}”`,
          description: `#${previous.sequence} → #${phase.sequence}`,
          details: { from: previous.sequence, to: phase.sequence },
        })
      }
    }
  }
  for (const phase of base.phases) {
    if (!nextPhases.has(phase.id)) {
      changes.push({
        category: 'PHASE_REMOVED',
        entityType: 'phase',
        entityId: phase.id,
        title: `从当前计划移出阶段“${phase.name}”`,
        description: '阶段实体与历史记录保留，并记录 removedFromPlanAt。',
      })
    }
  }

  const baseTasks = new Map(base.tasks.map((item) => [item.id, item]))
  const nextTasks = new Map(working.tasks.map((item) => [item.id, item]))
  for (const task of working.tasks) {
    const previous = baseTasks.get(task.id)
    if (!previous) {
      changes.push({
        category: 'TASK_ADDED',
        entityType: 'task',
        entityId: task.id,
        title: `新增任务“${task.title}”`,
        description: `所属阶段：${task.phaseId ?? '无阶段'}`,
      })
      continue
    }
    const ownershipChanged = previous.phaseId !== task.phaseId || previous.goalId !== task.goalId
    if (ownershipChanged) {
      changes.push({
        category: 'TASK_OWNERSHIP',
        entityType: 'task',
        entityId: task.id,
        title: `调整任务“${task.title}”的归属`,
        description: `${previous.phaseId ?? '无阶段'} → ${task.phaseId ?? '无阶段'}`,
      })
    }
    const modified = !sameFields(previous, task, taskFormalKeys.filter((key) => key !== 'phaseId' && key !== 'goalId'))
    if (modified) {
      changes.push({
        category: 'TASK_MODIFIED',
        entityType: 'task',
        entityId: task.id,
        title: `修改任务“${task.title}”`,
        description: '任务正式定义、完成标准或执行标准发生变化。',
      })
    }
  }
  for (const task of base.tasks) {
    if (!nextTasks.has(task.id)) {
      changes.push({
        category: 'TASK_REMOVED',
        entityType: 'task',
        entityId: task.id,
        title: `从当前计划移出任务“${task.title}”`,
        description: '任务实体与历史记录保留，并记录 removedFromPlanAt。',
      })
    }
  }

  const baseDeps = new Map(base.taskDependencies.map((item) => [dependencyKey(item), item]))
  const nextDeps = new Map(working.taskDependencies.map((item) => [dependencyKey(item), item]))
  for (const [key, dependency] of nextDeps) {
    if (!baseDeps.has(key)) {
      changes.push({
        category: 'DEPENDENCY_ADDED',
        entityType: 'dependency',
        entityId: key,
        title: '新增任务前置依赖',
        description: `${baseTasks.get(dependency.taskId)?.title ?? dependency.taskId} 依赖 ${baseTasks.get(dependency.dependsOnTaskId)?.title ?? dependency.dependsOnTaskId}`,
        details: dependency,
      })
    }
  }
  for (const [key, dependency] of baseDeps) {
    if (!nextDeps.has(key)) {
      changes.push({
        category: 'DEPENDENCY_REMOVED',
        entityType: 'dependency',
        entityId: key,
        title: '移除任务前置依赖',
        description: `${baseTasks.get(dependency.taskId)?.title ?? dependency.taskId} 不再依赖 ${baseTasks.get(dependency.dependsOnTaskId)?.title ?? dependency.dependsOnTaskId}`,
        details: dependency,
      })
    }
  }

  const baseEnv = new Map(base.environmentRelations.map((item) => [environmentKey(item), item]))
  const nextEnv = new Map(working.environmentRelations.map((item) => [environmentKey(item), item]))
  for (const [key, relation] of nextEnv) {
    if (!baseEnv.has(key)) {
      changes.push({
        category: 'ENVIRONMENT_ADDED',
        entityType: 'environment',
        entityId: key,
        title: '新增任务环境关联',
        description: `任务 ${relation.taskId} ↔ 环境 ${relation.environmentId}`,
        details: relation,
      })
    }
  }
  for (const [key, relation] of baseEnv) {
    if (!nextEnv.has(key)) {
      changes.push({
        category: 'ENVIRONMENT_REMOVED',
        entityType: 'environment',
        entityId: key,
        title: '移除任务环境关联',
        description: `任务 ${relation.taskId} ↔ 环境 ${relation.environmentId}`,
        details: relation,
      })
    }
  }

  for (const phaseId of acceptedPhaseIds) {
    if (acceptedPhaseChanged(base, working, phaseId)) {
      const phase = working.phases.find((item) => item.id === phaseId)
      changes.push({
        category: 'REOPEN_ACCEPTED_PHASE',
        entityType: 'phase',
        entityId: phaseId,
        title: `需要重新打开阶段“${phase?.name ?? phaseId}”`,
        description: '该阶段已验收通过但正式定义发生变化；提交时请明确选择重新打开。',
      })
    }
  }
  return changes
}

export function acceptedPhaseChanged(base: WorkingPlan, working: WorkingPlan, phaseId: string): boolean {
  const previousPhase = base.phases.find((item) => item.id === phaseId)
  const nextPhase = working.phases.find((item) => item.id === phaseId)
  if (!previousPhase || !nextPhase) return false
  if (!sameFields(previousPhase, nextPhase, phaseFormalKeys)) return true

  const baseSubset = projectPhaseScope(base, phaseId)
  const nextSubset = projectPhaseScope(working, phaseId)
  return stableStringify(baseSubset) !== stableStringify(nextSubset)
}

function projectPhaseScope(plan: WorkingPlan, phaseId: string) {
  const taskIds = new Set(plan.tasks.filter((task) => task.phaseId === phaseId).map((task) => task.id))
  return {
    tasks: plan.tasks
      .filter((task) => taskIds.has(task.id))
      .map((task) => taskFormalKeys.map((key) => task[key])),
    dependencies: plan.taskDependencies
      .filter((item) => taskIds.has(item.taskId) || taskIds.has(item.dependsOnTaskId))
      .map(dependencyKey)
      .sort(),
    environments: plan.environmentRelations
      .filter((item) => taskIds.has(item.taskId))
      .map(environmentKey)
      .sort(),
  }
}

export function diffSummary(changes: PlanChange[]) {
  const count = (categories: PlanChange['category'][]) =>
    changes.filter((change) => categories.includes(change.category)).length
  return {
    added: count(['PHASE_ADDED', 'TASK_ADDED', 'DEPENDENCY_ADDED', 'ENVIRONMENT_ADDED']),
    modified: count(['GOAL', 'PHASE_MODIFIED', 'TASK_MODIFIED', 'TASK_OWNERSHIP', 'PHASE_ORDER']),
    removed: count(['PHASE_REMOVED', 'TASK_REMOVED', 'DEPENDENCY_REMOVED', 'ENVIRONMENT_REMOVED']),
    hasChanges: changes.length > 0,
  }
}

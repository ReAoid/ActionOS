import type { GoalStatus, PhaseStatus, Priority, TaskStatus } from '@actionos/shared'
import type {
  ExecutionRecordItem,
  GoalListItem,
  ScheduleResponse,
} from '../../shared/api/types'
import { formatShortDate } from '../../shared/utils/format'

export const GOAL_PAGE_SIZE = 200
export const PENDING_RECORD_PAGE_SIZE = 5
export const MAX_CONCURRENT_PHASE_LOADS = 4

export type GoalGroupKey = 'ACTIVE' | 'PENDING_ACCEPTANCE' | 'ON_HOLD'

export const GOAL_GROUP_KEYS: readonly GoalGroupKey[] = ['ACTIVE', 'PENDING_ACCEPTANCE', 'ON_HOLD']

export const GOAL_GROUP_META: Record<GoalGroupKey, { title: string; emptyText: string }> = {
  ACTIVE: { title: '进行中目标', emptyText: '当前没有进行中的目标。' },
  PENDING_ACCEPTANCE: { title: '待验收目标', emptyText: '当前没有待验收的目标。' },
  ON_HOLD: { title: '已暂停目标', emptyText: '当前没有已暂停的目标。' },
}

export interface GoalGroupSummaryInput {
  items: GoalListItem[]
  total: number | null
  loading: boolean
  error: string
}

export interface OverviewSummaryInput {
  goalGroups: Record<GoalGroupKey, GoalGroupSummaryInput>
  pendingRecordsTotal: number | null
  pendingRecordsLoading: boolean
  pendingRecordsError: string
  schedule: ScheduleResponse | null
  scheduleLoading: boolean
  scheduleError: string
  today: string
}

export interface OverviewSummary {
  activeGoalCount: number | null
  inProgressPhaseCount: number | null
  pendingRecordCount: number | null
  pendingAcceptanceGoalCount: number | null
  pendingItemCount: number | null
  pendingAcceptancePhaseCount: number | null
  todayBlockedCount: number | null
  loadedGoalCount: number
  goalTotalCount: number | null
  goalScopePartial: boolean
  phaseScopeReady: boolean
}

export interface PendingAcceptancePhaseEntry {
  goal: GoalListItem
  phase: NonNullable<GoalListItem['currentPhase']>
}

export interface SummaryCard {
  key: string
  label: string
  value: number | null
  hint: string
  to?: string
  loading: boolean
  unavailable: boolean
  icon: 'target' | 'layers' | 'records' | 'phases' | 'blocked'
}

export function getTodayBlockedRecords(schedule: ScheduleResponse | null, today: string): ExecutionRecordItem[] {
  if (!schedule) return []
  return schedule.items.filter(
    (item) => item.status === 'CONFIRMED' && item.result === 0 && item.recordDate === today,
  )
}

export function getPendingAcceptancePhaseEntries(goals: GoalListItem[]): PendingAcceptancePhaseEntry[] {
  const entries: PendingAcceptancePhaseEntry[] = []
  for (const goal of goals) {
    if (goal.currentPhase?.status === 'PENDING_ACCEPTANCE') {
      entries.push({ goal, phase: goal.currentPhase })
    }
  }
  return entries
}

export function deriveOverviewSummary(input: OverviewSummaryInput): OverviewSummary {
  const groups = GOAL_GROUP_KEYS.map((key) => input.goalGroups[key])
  const loadedGoals = groups.flatMap((group) => group.items)
  const phaseScopeReady = groups.every((group) => !group.loading && !group.error)
  const goalTotalCount = phaseScopeReady && groups.every((group) => group.total !== null)
    ? groups.reduce((sum, group) => sum + (group.total ?? 0), 0)
    : null
  const activeGroup = input.goalGroups.ACTIVE
  const pendingAcceptanceGroup = input.goalGroups.PENDING_ACCEPTANCE
  const pendingRecordCount =
    input.pendingRecordsLoading || input.pendingRecordsError
      ? null
      : input.pendingRecordsTotal
  const pendingAcceptanceGoalCount =
    pendingAcceptanceGroup.loading || pendingAcceptanceGroup.error
      ? null
      : pendingAcceptanceGroup.total
  const pendingItemCount =
    pendingRecordCount !== null && pendingAcceptanceGoalCount !== null
      ? pendingRecordCount + pendingAcceptanceGoalCount
      : null

  return {
    activeGoalCount:
      activeGroup.loading || activeGroup.error || activeGroup.total === null
        ? null
        : activeGroup.total,
    inProgressPhaseCount: phaseScopeReady
      ? loadedGoals.filter((goal) => goal.currentPhase?.status === 'ACTIVE').length
      : null,
    pendingRecordCount,
    pendingAcceptanceGoalCount,
    pendingItemCount,
    pendingAcceptancePhaseCount: phaseScopeReady
      ? loadedGoals.filter((goal) => goal.currentPhase?.status === 'PENDING_ACCEPTANCE').length
      : null,
    todayBlockedCount:
      input.scheduleLoading || input.scheduleError || !input.schedule
        ? null
        : getTodayBlockedRecords(input.schedule, input.today).length,
    loadedGoalCount: loadedGoals.length,
    goalTotalCount,
    goalScopePartial: goalTotalCount !== null && loadedGoals.length < goalTotalCount,
    phaseScopeReady,
  }
}

export type RecommendationSource = 'TODAY_SCHEDULE' | 'PENDING_RECORD' | 'BOTH'

export interface NextActionRecommendation {
  taskId: string
  taskTitle: string
  goalId: string
  goalTitle: string
  goalStatus: GoalStatus
  goalPriority: Priority
  goalDueDate: string | null
  phaseId: string | null
  phaseName: string | null
  phaseStatus: PhaseStatus | null
  taskStatus: TaskStatus
  taskPriority: Priority
  taskPlannedDate: string | null
  taskPlannedTime: string | null
  reasons: string[]
  score: number
  source: RecommendationSource
}

export interface NextActionInput {
  goals: GoalListItem[]
  pendingRecords: ExecutionRecordItem[]
  schedule: ScheduleResponse | null
  today: string
}

interface CandidateDraft {
  taskId: string
  taskTitle: string
  goalId: string
  goalTitle: string
  goalStatus: GoalStatus
  goalPriority: Priority
  goalDueDate: string | null
  phaseId: string | null
  phaseName: string | null
  phaseStatus: PhaseStatus | null
  taskStatus: TaskStatus
  taskPriority: Priority
  taskPlannedDate: string | null
  taskPlannedTime: string | null
  todaySchedule: boolean
  todayPending: boolean
  pendingRecord: boolean
}

const PRIORITY_POINTS: Record<Priority, number> = { HIGH: 30, MEDIUM: 20, LOW: 10 }

function dayNumber(date: string): number | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date)
  if (!match) return null
  return Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])) / 86_400_000
}

function daysUntil(today: string, date: string): number | null {
  const start = dayNumber(today)
  const end = dayNumber(date)
  if (start === null || end === null) return null
  return end - start
}

function isExecutableTaskContext(context: {
  taskStatus: TaskStatus
  goalStatus: GoalStatus
  taskRemovedFromPlanAt: string | null
  taskDeletedAt: string | null
  phaseId: string | null
  phaseStatus: PhaseStatus | null
}): boolean {
  if (context.taskDeletedAt || context.taskRemovedFromPlanAt) return false
  if (context.taskStatus !== 'TODO' && context.taskStatus !== 'IN_PROGRESS') return false
  if (context.goalStatus !== 'ACTIVE') return false
  if (context.phaseId && context.phaseStatus !== 'ACTIVE') return false
  return true
}

function buildReasons(draft: CandidateDraft, today: string): string[] {
  const reasons: string[] = []
  if (draft.todayPending) reasons.push('今天有等待确认的执行安排')
  else if (draft.todaySchedule) reasons.push('今天已有执行安排')
  if (draft.goalPriority === 'HIGH') reasons.push('所属目标优先级较高')
  if (draft.taskPriority === 'HIGH') reasons.push('任务优先级较高')
  if (draft.taskStatus === 'IN_PROGRESS') reasons.push('任务正在进行中')
  if (draft.phaseId && draft.phaseStatus === 'ACTIVE') reasons.push('所属阶段正在进行中')
  if (draft.pendingRecord && !draft.todayPending) reasons.push('存在待确认的执行记录')
  if (draft.taskPlannedDate) {
    if (draft.taskPlannedDate < today) reasons.push(`任务计划日期已过（${formatShortDate(draft.taskPlannedDate)}）`)
    else if (draft.taskPlannedDate === today && !draft.todaySchedule) reasons.push('任务计划日期是今天')
  }
  if (draft.goalDueDate) {
    const diff = daysUntil(today, draft.goalDueDate)
    if (diff !== null) {
      if (diff < 0) reasons.push('所属目标已超过截止日期')
      else if (diff === 0) reasons.push('所属目标今天截止')
      else if (diff <= 7) reasons.push(`所属目标截止日期较近（${formatShortDate(draft.goalDueDate)}）`)
    }
  }
  return reasons
}

function scoreDraft(draft: CandidateDraft, today: string): number {
  let score = PRIORITY_POINTS[draft.goalPriority] + PRIORITY_POINTS[draft.taskPriority]
  score += draft.taskStatus === 'IN_PROGRESS' ? 12 : 4
  if (draft.phaseId && draft.phaseStatus === 'ACTIVE') score += 8
  if (draft.todayPending) score += 25
  else if (draft.todaySchedule) score += 12
  if (draft.pendingRecord) score += 6
  if (draft.taskPlannedDate) {
    if (draft.taskPlannedDate < today) score += 14
    else if (draft.taskPlannedDate === today) score += 8
  }
  if (draft.goalDueDate) {
    const diff = daysUntil(today, draft.goalDueDate)
    if (diff !== null) {
      if (diff < 0) score += 15
      else if (diff <= 7) score += 8
    }
  }
  return score
}

/**
 * Builds an explainable recommendation list from first-screen data only:
 * loaded GoalListItem rows, today's schedule, and all loaded PENDING records.
 * It never writes back to goals, tasks, plans, or priorities.
 */
export function buildNextActionCandidates(input: NextActionInput): NextActionRecommendation[] {
  const goalMap = new Map(input.goals.map((goal) => [goal.id, goal]))
  const drafts = new Map<string, CandidateDraft>()

  function addDraft(
    source: 'TODAY_SCHEDULE' | 'PENDING_RECORD',
    context: {
      taskId: string
      taskTitle: string
      goalId: string
      phaseId: string | null
      phaseName: string | null
      phaseStatus: PhaseStatus | null
      taskStatus: TaskStatus
      taskPriority: Priority
      taskPlannedDate: string | null
      taskPlannedTime: string | null
      taskRemovedFromPlanAt: string | null
      taskDeletedAt: string | null
      goalStatus: GoalStatus
    },
    todayPending: boolean,
  ) {
    const goal = goalMap.get(context.goalId)
    if (!goal) return
    if (!isExecutableTaskContext({ ...context, goalStatus: goal.status })) return

    const existing = drafts.get(context.taskId)
    if (existing) {
      if (source === 'TODAY_SCHEDULE') {
        existing.todaySchedule = true
        existing.todayPending = existing.todayPending || todayPending
      } else {
        existing.pendingRecord = true
        existing.todayPending = existing.todayPending || todayPending
      }
      return
    }

    drafts.set(context.taskId, {
      taskId: context.taskId,
      taskTitle: context.taskTitle,
      goalId: context.goalId,
      goalTitle: goal.title,
      goalStatus: goal.status,
      goalPriority: goal.priority,
      goalDueDate: goal.dueDate,
      phaseId: context.phaseId,
      phaseName: context.phaseName,
      phaseStatus: context.phaseStatus,
      taskStatus: context.taskStatus,
      taskPriority: context.taskPriority,
      taskPlannedDate: context.taskPlannedDate,
      taskPlannedTime: context.taskPlannedTime,
      todaySchedule: source === 'TODAY_SCHEDULE',
      todayPending: source === 'TODAY_SCHEDULE' && todayPending,
      pendingRecord: source === 'PENDING_RECORD',
    })
  }

  for (const item of input.schedule?.items ?? []) {
    addDraft(
      'TODAY_SCHEDULE',
      {
        taskId: item.taskId,
        taskTitle: item.taskTitle,
        goalId: item.goalId,
        phaseId: item.phaseId,
        phaseName: item.phaseName,
        phaseStatus: item.phaseStatus,
        taskStatus: item.taskStatus,
        taskPriority: item.taskPriority,
        taskPlannedDate: item.taskPlannedDate,
        taskPlannedTime: item.taskPlannedTime,
        taskRemovedFromPlanAt: item.taskRemovedFromPlanAt,
        taskDeletedAt: item.taskDeletedAt,
        goalStatus: item.goalStatus,
      },
      item.status === 'PENDING',
    )
  }

  for (const item of input.pendingRecords) {
    if (item.status !== 'PENDING') continue
    addDraft(
      'PENDING_RECORD',
      {
        taskId: item.taskId,
        taskTitle: item.taskTitle,
        goalId: item.goalId,
        phaseId: item.phaseId,
        phaseName: item.phaseName,
        phaseStatus: item.phaseStatus,
        taskStatus: item.taskStatus,
        taskPriority: item.taskPriority,
        taskPlannedDate: item.taskPlannedDate,
        taskPlannedTime: item.taskPlannedTime,
        taskRemovedFromPlanAt: item.taskRemovedFromPlanAt,
        taskDeletedAt: item.taskDeletedAt,
        goalStatus: item.goalStatus,
      },
      item.recordDate === input.today,
    )
  }

  return [...drafts.values()]
    .map<NextActionRecommendation>((draft) => ({
      taskId: draft.taskId,
      taskTitle: draft.taskTitle,
      goalId: draft.goalId,
      goalTitle: draft.goalTitle,
      goalStatus: draft.goalStatus,
      goalPriority: draft.goalPriority,
      goalDueDate: draft.goalDueDate,
      phaseId: draft.phaseId,
      phaseName: draft.phaseName,
      phaseStatus: draft.phaseStatus,
      taskStatus: draft.taskStatus,
      taskPriority: draft.taskPriority,
      taskPlannedDate: draft.taskPlannedDate,
      taskPlannedTime: draft.taskPlannedTime,
      reasons: buildReasons(draft, input.today),
      score: scoreDraft(draft, input.today),
      source:
        draft.todaySchedule && draft.pendingRecord
          ? 'BOTH'
          : draft.todaySchedule
            ? 'TODAY_SCHEDULE'
            : 'PENDING_RECORD',
    }))
    .sort(
      (a, b) =>
        b.score - a.score ||
        (a.taskPlannedTime ?? '99:99').localeCompare(b.taskPlannedTime ?? '99:99') ||
        a.taskTitle.localeCompare(b.taskTitle, 'zh-CN'),
    )
}

export function pickNextAction(
  candidates: NextActionRecommendation[],
  ignoredTaskIds: ReadonlySet<string>,
): NextActionRecommendation | null {
  return candidates.find((candidate) => !ignoredTaskIds.has(candidate.taskId)) ?? null
}

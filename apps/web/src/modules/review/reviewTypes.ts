import type { PhaseDefinition, TaskDefinition } from '@actionos/schemas'
import type { GoalOverview, WorkPlanReviewNodeType } from '../../shared/api/types'

export interface ReviewTaskNode {
  task: TaskDefinition
  runtime: GoalOverview['tasks'][number] | null
}

export interface ReviewGroup {
  id: string
  pseudo: boolean
  phase: PhaseDefinition | null
  runtime: GoalOverview['phases'][number] | null
  tasks: ReviewTaskNode[]
}

export interface ReviewDependencyEdge {
  id: string
  from: string
  to: string
}

export interface ReviewTaskLink {
  id: string
  title: string
  status: GoalOverview['tasks'][number]['status'] | null
}

export interface ReviewSelectedNode {
  kind: WorkPlanReviewNodeType
  id: string
}

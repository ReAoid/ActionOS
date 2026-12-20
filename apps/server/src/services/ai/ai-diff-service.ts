import type { WorkingPlan } from '@actionos/schemas'
import { acceptedPhaseChanged, diffPlans, diffSummary, type PlanChange } from '../../domain/plan.js'

export interface AiPlanDiff {
  summary: ReturnType<typeof diffSummary>
  changes: PlanChange[]
  requiredReopenPhaseIds: string[]
}

/** Difference between the current Working Plan and an AI candidate draft. */
export class AiDiffService {
  diff(currentPlan: WorkingPlan, draftPlan: WorkingPlan, acceptedPhaseIds: Set<string>): AiPlanDiff {
    const changes = diffPlans(currentPlan, draftPlan, acceptedPhaseIds)
    return {
      summary: diffSummary(changes),
      changes,
      requiredReopenPhaseIds: [...acceptedPhaseIds].filter((phaseId) =>
        acceptedPhaseChanged(currentPlan, draftPlan, phaseId),
      ),
    }
  }
}

import type { DbExecutor } from '../db/database.js'
import { AcceptanceRepository } from './acceptance-repository.js'
import { AiRepository } from './ai-repository.js'
import { ExecutionRecordRepository } from './execution-repository.js'
import { FeedbackRepository } from './feedback-repository.js'
import { GoalRepository } from './goal-repository.js'
import { PhaseRepository } from './phase-repository.js'
import { PlanRepository } from './plan-repository.js'
import { SettingsRepository } from './settings-repository.js'
import { TaskRepository } from './task-repository.js'

export interface Repositories {
  goals: GoalRepository
  phases: PhaseRepository
  tasks: TaskRepository
  plans: PlanRepository
  executions: ExecutionRecordRepository
  feedbacks: FeedbackRepository
  acceptances: AcceptanceRepository
  settings: SettingsRepository
  ai: AiRepository
}

export function createRepositories(executor: DbExecutor): Repositories {
  return {
    goals: new GoalRepository(executor),
    phases: new PhaseRepository(executor),
    tasks: new TaskRepository(executor),
    plans: new PlanRepository(executor),
    executions: new ExecutionRecordRepository(executor),
    feedbacks: new FeedbackRepository(executor),
    acceptances: new AcceptanceRepository(executor),
    settings: new SettingsRepository(executor),
    ai: new AiRepository(executor),
  }
}

export type { AcceptanceRepository, AiRepository, ExecutionRecordRepository, FeedbackRepository, GoalRepository, PhaseRepository, PlanRepository, SettingsRepository, TaskRepository }

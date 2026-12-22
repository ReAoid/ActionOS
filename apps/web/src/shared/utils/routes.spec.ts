import { describe, expect, it } from 'vitest'
import { routes } from './routes'

describe('routes helper', () => {
  it('returns the stable top-level paths', () => {
    expect(routes.overview()).toBe('/overview')
    expect(routes.today()).toBe('/today')
    expect(routes.goals()).toBe('/goals')
    expect(routes.tasks()).toBe('/tasks')
    expect(routes.records()).toBe('/records')
    expect(routes.settings()).toBe('/settings')
  })

  it('builds nested goal paths from the real identifiers', () => {
    expect(routes.goalDetail('goal-1')).toBe('/goals/goal-1')
    expect(routes.goalPlan('goal-1')).toBe('/goals/goal-1/plan')
    expect(routes.goalReview('goal-1')).toBe('/goals/goal-1/review')
    expect(routes.goalAi('goal-1')).toBe('/goals/goal-1/ai')
    expect(routes.goalVersions('goal-1')).toBe('/goals/goal-1/versions')
    expect(routes.phaseDetail('goal-1', 'phase-2')).toBe('/goals/goal-1/phases/phase-2')
  })

  it('builds task and record detail paths and encodes path segments', () => {
    expect(routes.taskDetail('task-1')).toBe('/tasks/task-1')
    expect(routes.recordDetail('record-1')).toBe('/records/record-1')
    expect(routes.goalDetail('goal/a')).toBe('/goals/goal%2Fa')
    expect(routes.recordDetail('record a')).toBe('/records/record%20a')
  })
})

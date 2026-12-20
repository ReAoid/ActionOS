import { asc, desc, eq, inArray, isNull } from 'drizzle-orm'
import type { DbExecutor } from '../db/database.js'
import { environments, phaseReopenScopes, planVersions, planWorkspaces } from '../db/schema.js'

export class PlanRepository {
  constructor(private readonly db: DbExecutor) {}

  findWorkspaceByGoal(goalId: string) {
    return this.db.select().from(planWorkspaces).where(eq(planWorkspaces.goalId, goalId)).get()
  }

  insertWorkspace(row: typeof planWorkspaces.$inferInsert): void {
    this.db.insert(planWorkspaces).values(row).run()
  }

  updateWorkspace(workspaceId: string, patch: Partial<typeof planWorkspaces.$inferInsert>): void {
    this.db.update(planWorkspaces).set(patch).where(eq(planWorkspaces.id, workspaceId)).run()
  }

  findHeadVersion(goalId: string) {
    return this.db
      .select()
      .from(planVersions)
      .where(eq(planVersions.goalId, goalId))
      .orderBy(desc(planVersions.versionNumber))
      .limit(1)
      .get()
  }

  findVersionById(versionId: string) {
    return this.db.select().from(planVersions).where(eq(planVersions.id, versionId)).get()
  }

  listVersionsByGoal(goalId: string) {
    return this.db
      .select()
      .from(planVersions)
      .where(eq(planVersions.goalId, goalId))
      .orderBy(desc(planVersions.versionNumber))
      .all()
  }

  insertVersion(row: typeof planVersions.$inferInsert): void {
    this.db.insert(planVersions).values(row).run()
  }

  listReopenScopesByTarget(targetPhaseId: string) {
    return this.db.select().from(phaseReopenScopes).where(eq(phaseReopenScopes.targetPhaseId, targetPhaseId)).all()
  }

  insertReopenScope(row: typeof phaseReopenScopes.$inferInsert): void {
    this.db.insert(phaseReopenScopes).values(row).run()
  }

  deleteReopenScopesByTarget(targetPhaseId: string): void {
    this.db.delete(phaseReopenScopes).where(eq(phaseReopenScopes.targetPhaseId, targetPhaseId)).run()
  }

  listActiveEnvironmentIds(): Set<string> {
    return new Set(
      this.db
        .select({ id: environments.id })
        .from(environments)
        .where(isNull(environments.deletedAt))
        .all()
        .map((row) => row.id),
    )
  }

  findEnvironmentsByIds(environmentIds: string[]) {
    if (environmentIds.length === 0) return []
    return this.db.select().from(environments).where(inArray(environments.id, environmentIds)).all()
  }

  listAllEnvironments() {
    return this.db.select().from(environments).orderBy(asc(environments.name)).all()
  }
}

CREATE TABLE `app_settings` (
	`key` text PRIMARY KEY NOT NULL,
	`value_json` text NOT NULL,
	`updated_at` text NOT NULL
);
--> statement-breakpoint
CREATE TABLE `environments` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`category` text NOT NULL,
	`description` text,
	`readiness_status` text NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	`deleted_at` text
);
--> statement-breakpoint
CREATE TABLE `execution_records` (
	`id` text PRIMARY KEY NOT NULL,
	`task_id` text NOT NULL,
	`plan_version_id` text,
	`planned_date` text,
	`actual_date` text,
	`result` text,
	`actual_content` text,
	`blocker` text,
	`note` text,
	`status` text NOT NULL,
	`task_snapshot_json` text NOT NULL,
	`recurrence_instance_key` text,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	`deleted_at` text,
	FOREIGN KEY (`task_id`) REFERENCES `tasks`(`id`) ON UPDATE restrict ON DELETE restrict,
	FOREIGN KEY (`plan_version_id`) REFERENCES `plan_versions`(`id`) ON UPDATE restrict ON DELETE restrict,
	CONSTRAINT "execution_records_shape_check" CHECK((
        (
          "execution_records"."status" = 'PENDING'
          AND "execution_records"."result" IS NULL
          AND "execution_records"."planned_date" IS NOT NULL
          AND "execution_records"."actual_date" IS NULL
          AND "execution_records"."plan_version_id" IS NOT NULL
        )
        OR
        (
          "execution_records"."status" = 'CONFIRMED'
          AND "execution_records"."result" IN ('30', '60', '100', '0')
          AND "execution_records"."actual_date" IS NOT NULL
          AND (
            ("execution_records"."planned_date" IS NOT NULL AND "execution_records"."plan_version_id" IS NOT NULL)
            OR ("execution_records"."planned_date" IS NULL AND "execution_records"."plan_version_id" IS NULL)
          )
        )
        OR
        (
          "execution_records"."status" = 'CONFIRMED'
          AND "execution_records"."result" = 'NOT_EXECUTED'
          AND "execution_records"."planned_date" IS NOT NULL
          AND "execution_records"."actual_date" IS NULL
          AND "execution_records"."plan_version_id" IS NOT NULL
        )
      )),
	CONSTRAINT "execution_records_result_check" CHECK("execution_records"."result" IS NULL OR "execution_records"."result" IN ('30', '60', '100', '0', 'NOT_EXECUTED'))
);
--> statement-breakpoint
CREATE INDEX `idx_execution_task_planned_date` ON `execution_records` (`task_id`,`planned_date`);--> statement-breakpoint
CREATE INDEX `idx_execution_actual_date` ON `execution_records` (`actual_date`);--> statement-breakpoint
CREATE INDEX `idx_execution_status` ON `execution_records` (`status`);--> statement-breakpoint
CREATE INDEX `idx_execution_deleted_at` ON `execution_records` (`deleted_at`);--> statement-breakpoint
CREATE TABLE `feedbacks` (
	`id` text PRIMARY KEY NOT NULL,
	`goal_id` text,
	`task_id` text,
	`execution_record_id` text,
	`observed_at` text NOT NULL,
	`original_plan` text,
	`actual_result` text,
	`deviation` text,
	`problem` text,
	`cause_analysis` text,
	`next_action` text,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	`deleted_at` text,
	FOREIGN KEY (`goal_id`) REFERENCES `goals`(`id`) ON UPDATE restrict ON DELETE restrict,
	FOREIGN KEY (`task_id`) REFERENCES `tasks`(`id`) ON UPDATE restrict ON DELETE restrict,
	FOREIGN KEY (`execution_record_id`) REFERENCES `execution_records`(`id`) ON UPDATE restrict ON DELETE restrict,
	CONSTRAINT "feedbacks_association_check" CHECK("feedbacks"."goal_id" IS NOT NULL OR "feedbacks"."task_id" IS NOT NULL)
);
--> statement-breakpoint
CREATE INDEX `idx_feedback_goal_created` ON `feedbacks` (`goal_id`,`created_at`);--> statement-breakpoint
CREATE INDEX `idx_feedback_task_created` ON `feedbacks` (`task_id`,`created_at`);--> statement-breakpoint
CREATE TABLE `goal_acceptances` (
	`id` text PRIMARY KEY NOT NULL,
	`goal_id` text NOT NULL,
	`plan_version_id` text NOT NULL,
	`result` text NOT NULL,
	`evidence_json` text NOT NULL,
	`reason` text,
	`accepted_at` text NOT NULL,
	`created_at` text NOT NULL,
	FOREIGN KEY (`goal_id`) REFERENCES `goals`(`id`) ON UPDATE restrict ON DELETE restrict,
	FOREIGN KEY (`plan_version_id`) REFERENCES `plan_versions`(`id`) ON UPDATE restrict ON DELETE restrict,
	CONSTRAINT "goal_acceptances_result_check" CHECK("goal_acceptances"."result" IN ('PASS','FAIL'))
);
--> statement-breakpoint
CREATE TABLE `goals` (
	`id` text PRIMARY KEY NOT NULL,
	`title` text NOT NULL,
	`description` text DEFAULT '' NOT NULL,
	`expected_result` text NOT NULL,
	`completion_criteria_json` text NOT NULL,
	`start_date` text,
	`due_date` text,
	`priority` text NOT NULL,
	`status` text NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	`deleted_at` text,
	CONSTRAINT "goals_status_check" CHECK("goals"."status" IN ('ACTIVE','ON_HOLD','PENDING_ACCEPTANCE','COMPLETED','TERMINATED')),
	CONSTRAINT "goals_priority_check" CHECK("goals"."priority" IN ('HIGH','MEDIUM','LOW')),
	CONSTRAINT "goals_title_check" CHECK(length(trim("goals"."title")) > 0),
	CONSTRAINT "goals_expected_result_check" CHECK(length(trim("goals"."expected_result")) > 0)
);
--> statement-breakpoint
CREATE TABLE `phase_acceptances` (
	`id` text PRIMARY KEY NOT NULL,
	`phase_id` text NOT NULL,
	`plan_version_id` text NOT NULL,
	`result` text NOT NULL,
	`evidence_json` text NOT NULL,
	`reason` text,
	`accepted_at` text NOT NULL,
	`created_at` text NOT NULL,
	FOREIGN KEY (`phase_id`) REFERENCES `phases`(`id`) ON UPDATE restrict ON DELETE restrict,
	FOREIGN KEY (`plan_version_id`) REFERENCES `plan_versions`(`id`) ON UPDATE restrict ON DELETE restrict,
	CONSTRAINT "phase_acceptances_result_check" CHECK("phase_acceptances"."result" IN ('PASS','FAIL'))
);
--> statement-breakpoint
CREATE TABLE `phase_reopen_scopes` (
	`id` text PRIMARY KEY NOT NULL,
	`goal_id` text NOT NULL,
	`target_phase_id` text NOT NULL,
	`phase_id` text NOT NULL,
	`prior_status` text NOT NULL,
	`prior_before_hold` text,
	`created_at` text NOT NULL,
	FOREIGN KEY (`goal_id`) REFERENCES `goals`(`id`) ON UPDATE restrict ON DELETE restrict,
	FOREIGN KEY (`target_phase_id`) REFERENCES `phases`(`id`) ON UPDATE restrict ON DELETE restrict,
	FOREIGN KEY (`phase_id`) REFERENCES `phases`(`id`) ON UPDATE restrict ON DELETE restrict
);
--> statement-breakpoint
CREATE UNIQUE INDEX `uq_phase_reopen_scope_target_phase` ON `phase_reopen_scopes` (`target_phase_id`,`phase_id`);--> statement-breakpoint
CREATE TABLE `phases` (
	`id` text PRIMARY KEY NOT NULL,
	`goal_id` text NOT NULL,
	`name` text NOT NULL,
	`description` text DEFAULT '' NOT NULL,
	`expected_result` text NOT NULL,
	`acceptance_criteria_json` text NOT NULL,
	`required_evidence_json` text NOT NULL,
	`sequence` integer NOT NULL,
	`start_date` text,
	`due_date` text,
	`status` text NOT NULL,
	`status_before_hold` text,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	`removed_from_plan_at` text,
	`deleted_at` text,
	FOREIGN KEY (`goal_id`) REFERENCES `goals`(`id`) ON UPDATE restrict ON DELETE restrict,
	CONSTRAINT "phases_status_check" CHECK("phases"."status" IN ('NOT_STARTED','ACTIVE','PENDING_ACCEPTANCE','ACCEPTED','ON_HOLD','CANCELLED')),
	CONSTRAINT "phases_before_hold_check" CHECK("phases"."status_before_hold" IS NULL OR "phases"."status_before_hold" IN ('NOT_STARTED','ACTIVE','PENDING_ACCEPTANCE','ACCEPTED','ON_HOLD'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `uq_phases_goal_sequence` ON `phases` (`goal_id`,`sequence`);--> statement-breakpoint
CREATE INDEX `idx_phases_goal_sequence` ON `phases` (`goal_id`,`sequence`);--> statement-breakpoint
CREATE TABLE `plan_versions` (
	`id` text PRIMARY KEY NOT NULL,
	`goal_id` text NOT NULL,
	`version_number` integer NOT NULL,
	`parent_version_id` text,
	`snapshot_json` text NOT NULL,
	`change_reason` text NOT NULL,
	`created_at` text NOT NULL,
	FOREIGN KEY (`goal_id`) REFERENCES `goals`(`id`) ON UPDATE restrict ON DELETE restrict,
	FOREIGN KEY (`parent_version_id`) REFERENCES `plan_versions`(`id`) ON UPDATE restrict ON DELETE restrict,
	CONSTRAINT "plan_versions_version_number_check" CHECK("plan_versions"."version_number" >= 1)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `uq_plan_version_number` ON `plan_versions` (`goal_id`,`version_number`);--> statement-breakpoint
CREATE INDEX `idx_plan_versions_goal_version` ON `plan_versions` (`goal_id`,`version_number`);--> statement-breakpoint
CREATE TABLE `plan_workspaces` (
	`id` text PRIMARY KEY NOT NULL,
	`goal_id` text NOT NULL,
	`base_version_id` text NOT NULL,
	`working_plan_json` text NOT NULL,
	`revision` integer DEFAULT 0 NOT NULL,
	`updated_at` text NOT NULL,
	FOREIGN KEY (`goal_id`) REFERENCES `goals`(`id`) ON UPDATE restrict ON DELETE restrict,
	FOREIGN KEY (`base_version_id`) REFERENCES `plan_versions`(`id`) ON UPDATE restrict ON DELETE restrict
);
--> statement-breakpoint
CREATE UNIQUE INDEX `uq_plan_workspace_goal` ON `plan_workspaces` (`goal_id`);--> statement-breakpoint
CREATE TABLE `schedule_requests` (
	`idempotency_key` text PRIMARY KEY NOT NULL,
	`task_id` text NOT NULL,
	`request_hash` text NOT NULL,
	`execution_record_id` text NOT NULL,
	`created_at` text NOT NULL,
	FOREIGN KEY (`task_id`) REFERENCES `tasks`(`id`) ON UPDATE restrict ON DELETE restrict,
	FOREIGN KEY (`execution_record_id`) REFERENCES `execution_records`(`id`) ON UPDATE restrict ON DELETE restrict
);
--> statement-breakpoint
CREATE INDEX `idx_schedule_requests_record` ON `schedule_requests` (`execution_record_id`);--> statement-breakpoint
CREATE TABLE `task_dependencies` (
	`task_id` text NOT NULL,
	`depends_on_task_id` text NOT NULL,
	`created_at` text NOT NULL,
	PRIMARY KEY(`task_id`, `depends_on_task_id`),
	FOREIGN KEY (`task_id`) REFERENCES `tasks`(`id`) ON UPDATE restrict ON DELETE restrict,
	FOREIGN KEY (`depends_on_task_id`) REFERENCES `tasks`(`id`) ON UPDATE restrict ON DELETE restrict,
	CONSTRAINT "task_dependencies_no_self_check" CHECK("task_dependencies"."task_id" <> "task_dependencies"."depends_on_task_id")
);
--> statement-breakpoint
CREATE TABLE `task_environments` (
	`task_id` text NOT NULL,
	`environment_id` text NOT NULL,
	PRIMARY KEY(`task_id`, `environment_id`),
	FOREIGN KEY (`task_id`) REFERENCES `tasks`(`id`) ON UPDATE restrict ON DELETE restrict,
	FOREIGN KEY (`environment_id`) REFERENCES `environments`(`id`) ON UPDATE restrict ON DELETE restrict
);
--> statement-breakpoint
CREATE TABLE `tasks` (
	`id` text PRIMARY KEY NOT NULL,
	`goal_id` text NOT NULL,
	`phase_id` text,
	`title` text NOT NULL,
	`description` text DEFAULT '' NOT NULL,
	`completion_criteria_json` text NOT NULL,
	`execution_30` text NOT NULL,
	`execution_60` text NOT NULL,
	`execution_100` text NOT NULL,
	`planned_date` text,
	`planned_time` text,
	`estimated_duration` integer,
	`priority` text NOT NULL,
	`status` text NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	`removed_from_plan_at` text,
	`deleted_at` text,
	FOREIGN KEY (`goal_id`) REFERENCES `goals`(`id`) ON UPDATE restrict ON DELETE restrict,
	FOREIGN KEY (`phase_id`) REFERENCES `phases`(`id`) ON UPDATE restrict ON DELETE restrict,
	CONSTRAINT "tasks_status_check" CHECK("tasks"."status" IN ('TODO','IN_PROGRESS','PAUSED','COMPLETED','CANCELLED')),
	CONSTRAINT "tasks_priority_check" CHECK("tasks"."priority" IN ('HIGH','MEDIUM','LOW')),
	CONSTRAINT "tasks_estimated_duration_check" CHECK("tasks"."estimated_duration" IS NULL OR "tasks"."estimated_duration" > 0)
);
--> statement-breakpoint
CREATE INDEX `idx_tasks_goal_status` ON `tasks` (`goal_id`,`status`);--> statement-breakpoint
CREATE INDEX `idx_tasks_phase` ON `tasks` (`phase_id`);--> statement-breakpoint
CREATE INDEX `idx_tasks_removed` ON `tasks` (`removed_from_plan_at`);
--> statement-breakpoint
CREATE TRIGGER `trg_plan_versions_no_update`
BEFORE UPDATE ON `plan_versions`
BEGIN
  SELECT RAISE(ABORT, 'plan_versions are immutable');
END;
--> statement-breakpoint
CREATE TRIGGER `trg_plan_versions_no_delete`
BEFORE DELETE ON `plan_versions`
BEGIN
  SELECT RAISE(ABORT, 'plan_versions cannot be deleted');
END;
--> statement-breakpoint
CREATE TRIGGER `trg_execution_records_no_delete`
BEFORE DELETE ON `execution_records`
BEGIN
  SELECT RAISE(ABORT, 'execution_records require soft deletion');
END;
--> statement-breakpoint
CREATE TRIGGER `trg_execution_records_confirmed_immutable`
BEFORE UPDATE ON `execution_records`
WHEN OLD.`status` = 'CONFIRMED' AND (
  OLD.`task_id` IS NOT NEW.`task_id` OR
  OLD.`plan_version_id` IS NOT NEW.`plan_version_id` OR
  OLD.`planned_date` IS NOT NEW.`planned_date` OR
  OLD.`actual_date` IS NOT NEW.`actual_date` OR
  OLD.`result` IS NOT NEW.`result` OR
  OLD.`actual_content` IS NOT NEW.`actual_content` OR
  OLD.`blocker` IS NOT NEW.`blocker` OR
  OLD.`note` IS NOT NEW.`note` OR
  OLD.`status` IS NOT NEW.`status` OR
  OLD.`task_snapshot_json` IS NOT NEW.`task_snapshot_json` OR
  OLD.`recurrence_instance_key` IS NOT NEW.`recurrence_instance_key`
)
BEGIN
  SELECT RAISE(ABORT, 'confirmed execution facts are immutable');
END;
--> statement-breakpoint
CREATE TRIGGER `trg_execution_records_pending_shape`
BEFORE UPDATE ON `execution_records`
WHEN OLD.`status` = 'PENDING' AND NEW.`status` = 'PENDING' AND (
  OLD.`task_id` IS NOT NEW.`task_id` OR
  OLD.`plan_version_id` IS NOT NEW.`plan_version_id` OR
  OLD.`planned_date` IS NOT NEW.`planned_date` OR
  OLD.`actual_date` IS NOT NEW.`actual_date` OR
  OLD.`result` IS NOT NEW.`result` OR
  OLD.`actual_content` IS NOT NEW.`actual_content` OR
  OLD.`blocker` IS NOT NEW.`blocker` OR
  OLD.`note` IS NOT NEW.`note` OR
  OLD.`task_snapshot_json` IS NOT NEW.`task_snapshot_json` OR
  OLD.`recurrence_instance_key` IS NOT NEW.`recurrence_instance_key`
)
BEGIN
  SELECT RAISE(ABORT, 'pending execution records cannot be silently rescheduled or overwritten');
END;
--> statement-breakpoint
CREATE TRIGGER `trg_phase_acceptances_no_update`
BEFORE UPDATE ON `phase_acceptances`
BEGIN
  SELECT RAISE(ABORT, 'phase_acceptances are immutable');
END;
--> statement-breakpoint
CREATE TRIGGER `trg_phase_acceptances_no_delete`
BEFORE DELETE ON `phase_acceptances`
BEGIN
  SELECT RAISE(ABORT, 'phase_acceptances cannot be deleted');
END;
--> statement-breakpoint
CREATE TRIGGER `trg_goal_acceptances_no_update`
BEFORE UPDATE ON `goal_acceptances`
BEGIN
  SELECT RAISE(ABORT, 'goal_acceptances are immutable');
END;
--> statement-breakpoint
CREATE TRIGGER `trg_goal_acceptances_no_delete`
BEFORE DELETE ON `goal_acceptances`
BEGIN
  SELECT RAISE(ABORT, 'goal_acceptances cannot be deleted');
END;
--> statement-breakpoint
CREATE TRIGGER `trg_feedbacks_no_hard_delete`
BEFORE DELETE ON `feedbacks`
BEGIN
  SELECT RAISE(ABORT, 'feedbacks require soft deletion');
END;
--> statement-breakpoint
PRAGMA user_version = 1;

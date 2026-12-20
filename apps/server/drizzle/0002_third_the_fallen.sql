CREATE TABLE `__new_ai_drafts` (
	`id` text PRIMARY KEY NOT NULL,
	`goal_id` text NOT NULL,
	`operation` text NOT NULL,
	`request_id` text NOT NULL,
	`schema_version` text NOT NULL,
	`base_version_id` text NOT NULL,
	`workspace_revision` integer NOT NULL,
	`summary` text NOT NULL,
	`assumptions_json` text NOT NULL,
	`warnings_json` text NOT NULL,
	`raw_response_json` text NOT NULL,
	`draft_plan_json` text NOT NULL,
	`status` text NOT NULL,
	`retained` integer DEFAULT 0 NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	`applied_at` text,
	FOREIGN KEY (`goal_id`) REFERENCES `goals`(`id`) ON UPDATE restrict ON DELETE restrict,
	FOREIGN KEY (`base_version_id`) REFERENCES `plan_versions`(`id`) ON UPDATE restrict ON DELETE restrict,
	CONSTRAINT "ai_drafts_operation_check" CHECK("__new_ai_drafts"."operation" IN ('PLAN_GENERATION','TASK_DECOMPOSITION','PLAN_REVISION')),
	CONSTRAINT "ai_drafts_status_check" CHECK("__new_ai_drafts"."status" IN ('OPEN','APPLIED','DISCARDED')),
	CONSTRAINT "ai_drafts_retained_check" CHECK("__new_ai_drafts"."retained" IN (0, 1))
);
--> statement-breakpoint
INSERT INTO `__new_ai_drafts`("id", "goal_id", "operation", "request_id", "schema_version", "base_version_id", "workspace_revision", "summary", "assumptions_json", "warnings_json", "raw_response_json", "draft_plan_json", "status", "retained", "created_at", "updated_at", "applied_at") SELECT "id", "goal_id", "operation", "request_id", "schema_version", "base_version_id", "workspace_revision", "summary", "assumptions_json", "warnings_json", "raw_response_json", "draft_plan_json", "status", "retained", "created_at", "updated_at", "applied_at" FROM `ai_drafts`;--> statement-breakpoint
DROP TABLE `ai_drafts`;--> statement-breakpoint
ALTER TABLE `__new_ai_drafts` RENAME TO `ai_drafts`;--> statement-breakpoint
CREATE INDEX `idx_ai_drafts_goal_created` ON `ai_drafts` (`goal_id`,`created_at`);--> statement-breakpoint
CREATE TABLE `__new_ai_exchanges` (
	`id` text PRIMARY KEY NOT NULL,
	`goal_id` text NOT NULL,
	`scene_code` text NOT NULL,
	`operation` text,
	`base_version_id` text NOT NULL,
	`workspace_revision` integer NOT NULL,
	`user_instructions` text DEFAULT '' NOT NULL,
	`user_input_json` text DEFAULT '{}' NOT NULL,
	`created_at` text NOT NULL,
	FOREIGN KEY (`goal_id`) REFERENCES `goals`(`id`) ON UPDATE restrict ON DELETE restrict,
	FOREIGN KEY (`base_version_id`) REFERENCES `plan_versions`(`id`) ON UPDATE restrict ON DELETE restrict,
	CONSTRAINT "ai_exchanges_operation_check" CHECK("__new_ai_exchanges"."operation" IS NULL OR "__new_ai_exchanges"."operation" IN ('PLAN_GENERATION','TASK_DECOMPOSITION','PLAN_REVISION'))
);
--> statement-breakpoint
INSERT INTO `__new_ai_exchanges`("id", "goal_id", "scene_code", "operation", "base_version_id", "workspace_revision", "user_instructions", "user_input_json", "created_at") SELECT "id", "goal_id", CASE "operation" WHEN 'PLAN_GENERATION' THEN 'PLAN-001' WHEN 'PLAN_REVISION' THEN 'PLAN-003' ELSE 'PLAN-001' END, "operation", "base_version_id", "workspace_revision", "user_instructions", '{}', "created_at" FROM `ai_exchanges`;--> statement-breakpoint
DROP TABLE `ai_exchanges`;--> statement-breakpoint
ALTER TABLE `__new_ai_exchanges` RENAME TO `ai_exchanges`;--> statement-breakpoint
CREATE INDEX `idx_ai_exchanges_goal_created` ON `ai_exchanges` (`goal_id`,`created_at`);
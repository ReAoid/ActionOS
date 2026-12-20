CREATE TABLE `ai_drafts` (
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
	CONSTRAINT "ai_drafts_operation_check" CHECK("ai_drafts"."operation" IN ('PLAN_GENERATION','PLAN_REVISION')),
	CONSTRAINT "ai_drafts_status_check" CHECK("ai_drafts"."status" IN ('OPEN','APPLIED','DISCARDED')),
	CONSTRAINT "ai_drafts_retained_check" CHECK("ai_drafts"."retained" IN (0, 1))
);
--> statement-breakpoint
CREATE INDEX `idx_ai_drafts_goal_created` ON `ai_drafts` (`goal_id`,`created_at`);--> statement-breakpoint
CREATE TABLE `ai_exchanges` (
	`id` text PRIMARY KEY NOT NULL,
	`goal_id` text NOT NULL,
	`operation` text NOT NULL,
	`base_version_id` text NOT NULL,
	`workspace_revision` integer NOT NULL,
	`user_instructions` text DEFAULT '' NOT NULL,
	`created_at` text NOT NULL,
	FOREIGN KEY (`goal_id`) REFERENCES `goals`(`id`) ON UPDATE restrict ON DELETE restrict,
	FOREIGN KEY (`base_version_id`) REFERENCES `plan_versions`(`id`) ON UPDATE restrict ON DELETE restrict,
	CONSTRAINT "ai_exchanges_operation_check" CHECK("ai_exchanges"."operation" IN ('PLAN_GENERATION','PLAN_REVISION'))
);
--> statement-breakpoint
CREATE INDEX `idx_ai_exchanges_goal_created` ON `ai_exchanges` (`goal_id`,`created_at`);
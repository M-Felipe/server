CREATE TABLE `calendar_members` (
	`id` bigint unsigned AUTO_INCREMENT NOT NULL,
	`calendarId` bigint unsigned NOT NULL,
	`userId` bigint unsigned,
	`groupId` bigint unsigned,
	`role` tinyint unsigned NOT NULL DEFAULT 1,
	`addedByUserId` bigint unsigned,
	`createdAt` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP,
	`modifiedAt` datetime DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
	CONSTRAINT `calendar_members_id` PRIMARY KEY(`id`),
	CONSTRAINT `calendar_user_uniq` UNIQUE(`calendarId`,`userId`),
	CONSTRAINT `calendar_group_uniq` UNIQUE(`calendarId`,`groupId`),
	CONSTRAINT `calendar_members_target_check` CHECK((`calendar_members`.`userId` IS NULL) <> (`calendar_members`.`groupId` IS NULL)),
	CONSTRAINT `calendar_members_role_check` CHECK(`calendar_members`.`role` BETWEEN 0 AND 3),
	CONSTRAINT `calendar_members_group_role_check` CHECK(`calendar_members`.`groupId` IS NULL OR `calendar_members`.`role` < 3)
);--> statement-breakpoint
CREATE TABLE `calendar_user_preferences` (
	`id` bigint unsigned AUTO_INCREMENT NOT NULL,
	`userId` bigint unsigned NOT NULL,
	`calendarId` bigint unsigned,
	`isPersonal` boolean NOT NULL DEFAULT false,
	`sourceKey` varchar(32) NOT NULL,
	`visibleInOverlay` boolean NOT NULL DEFAULT true,
	`colorOverride` varchar(7),
	`notifyOnEvents` boolean NOT NULL DEFAULT false,
	`includeInConflictCheck` boolean NOT NULL DEFAULT true,
	`modifiedAt` datetime DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
	CONSTRAINT `calendar_user_preferences_id` PRIMARY KEY(`id`),
	CONSTRAINT `user_source_uniq` UNIQUE(`userId`,`sourceKey`),
	CONSTRAINT `calendar_user_preferences_source_check` CHECK((`calendar_user_preferences`.`isPersonal` = true AND `calendar_user_preferences`.`calendarId` IS NULL) OR (`calendar_user_preferences`.`isPersonal` = false AND `calendar_user_preferences`.`calendarId` IS NOT NULL))
);--> statement-breakpoint
CREATE TABLE `calendars` (
	`id` bigint unsigned AUTO_INCREMENT NOT NULL,
	`name` varchar(255) CHARACTER SET utf8mb4 COLLATE utf8mb4_uca1400_as_ci NOT NULL,
	`description` varchar(500) CHARACTER SET utf8mb4 COLLATE utf8mb4_uca1400_as_ci,
	`color` varchar(7) NOT NULL DEFAULT '#1c68b0',
	`timezone` varchar(64) NOT NULL DEFAULT 'UTC',
	`spaceId` bigint unsigned,
	`conflictPolicy` varchar(16) NOT NULL DEFAULT 'warn',
	`enabled` boolean NOT NULL DEFAULT true,
	`disabledAt` datetime,
	`createdByUserId` bigint unsigned,
	`updatedByUserId` bigint unsigned,
	`createdAt` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP,
	`modifiedAt` datetime DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
	CONSTRAINT `calendars_id` PRIMARY KEY(`id`),
	CONSTRAINT `calendar_space_uniq` UNIQUE(`spaceId`)
);--> statement-breakpoint
ALTER TABLE `calendar_members` ADD CONSTRAINT `calendar_members_calendarId_calendars_id_fk` FOREIGN KEY (`calendarId`) REFERENCES `calendars`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `calendar_members` ADD CONSTRAINT `calendar_members_userId_users_id_fk` FOREIGN KEY (`userId`) REFERENCES `users`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `calendar_members` ADD CONSTRAINT `calendar_members_groupId_groups_id_fk` FOREIGN KEY (`groupId`) REFERENCES `groups`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `calendar_members` ADD CONSTRAINT `calendar_members_addedByUserId_users_id_fk` FOREIGN KEY (`addedByUserId`) REFERENCES `users`(`id`) ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `calendar_user_preferences` ADD CONSTRAINT `calendar_user_preferences_userId_users_id_fk` FOREIGN KEY (`userId`) REFERENCES `users`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `calendar_user_preferences` ADD CONSTRAINT `calendar_user_preferences_calendarId_calendars_id_fk` FOREIGN KEY (`calendarId`) REFERENCES `calendars`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `calendars` ADD CONSTRAINT `calendars_spaceId_spaces_id_fk` FOREIGN KEY (`spaceId`) REFERENCES `spaces`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `calendars` ADD CONSTRAINT `calendars_createdByUserId_users_id_fk` FOREIGN KEY (`createdByUserId`) REFERENCES `users`(`id`) ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `calendars` ADD CONSTRAINT `calendars_updatedByUserId_users_id_fk` FOREIGN KEY (`updatedByUserId`) REFERENCES `users`(`id`) ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX `calendar_idx` ON `calendar_members` (`calendarId`);--> statement-breakpoint
CREATE INDEX `user_idx` ON `calendar_members` (`userId`);--> statement-breakpoint
CREATE INDEX `group_idx` ON `calendar_members` (`groupId`);--> statement-breakpoint
CREATE INDEX `role_idx` ON `calendar_members` (`role`);--> statement-breakpoint
CREATE INDEX `added_by` ON `calendar_members` (`addedByUserId`);--> statement-breakpoint
CREATE INDEX `calendar_idx` ON `calendar_user_preferences` (`calendarId`);--> statement-breakpoint
CREATE INDEX `enabled_disabled` ON `calendars` (`enabled`,`disabledAt`);--> statement-breakpoint
CREATE INDEX `created_by` ON `calendars` (`createdByUserId`);--> statement-breakpoint
CREATE INDEX `updated_by` ON `calendars` (`updatedByUserId`);--> statement-breakpoint
ALTER TABLE `calendar_events` DROP CONSTRAINT `calendar_events_scope_check`;--> statement-breakpoint
ALTER TABLE `calendar_events` DROP FOREIGN KEY `calendar_events_spaceId_spaces_id_fk`;--> statement-breakpoint
DROP INDEX `space_range` ON `calendar_events`;--> statement-breakpoint
ALTER TABLE `calendar_events` DROP COLUMN `spaceId`;--> statement-breakpoint
ALTER TABLE `calendar_events` ADD `calendarId` bigint unsigned;--> statement-breakpoint
ALTER TABLE `calendar_events` ADD CONSTRAINT `calendar_events_scope_check` CHECK ((`calendar_events`.`ownerId` IS NOT NULL AND `calendar_events`.`calendarId` IS NULL) OR (`calendar_events`.`ownerId` IS NULL AND `calendar_events`.`calendarId` IS NOT NULL));--> statement-breakpoint
ALTER TABLE `calendar_events` ADD CONSTRAINT `calendar_events_calendarId_calendars_id_fk` FOREIGN KEY (`calendarId`) REFERENCES `calendars`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX `calendar_range` ON `calendar_events` (`calendarId`,`startAt`,`endAt`);
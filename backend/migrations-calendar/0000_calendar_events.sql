CREATE TABLE `calendar_events` (
	`id` bigint unsigned AUTO_INCREMENT NOT NULL,
	`ownerId` bigint unsigned,
	`spaceId` bigint unsigned,
	`createdByUserId` bigint unsigned,
	`updatedByUserId` bigint unsigned,
	`title` varchar(255) CHARACTER SET utf8mb4 COLLATE utf8mb4_uca1400_as_ci NOT NULL,
	`description` text,
	`startAt` datetime NOT NULL,
	`endAt` datetime NOT NULL,
	`allDay` boolean NOT NULL DEFAULT false,
	`location` varchar(255) CHARACTER SET utf8mb4 COLLATE utf8mb4_uca1400_as_ci,
	`meetingUrl` varchar(2084),
	`createdAt` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP,
	`modifiedAt` datetime DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
	CONSTRAINT `calendar_events_id` PRIMARY KEY(`id`),
	CONSTRAINT `calendar_events_scope_check` CHECK((`calendar_events`.`ownerId` IS NOT NULL AND `calendar_events`.`spaceId` IS NULL) OR (`calendar_events`.`ownerId` IS NULL AND `calendar_events`.`spaceId` IS NOT NULL)),
	CONSTRAINT `calendar_events_range_check` CHECK(`calendar_events`.`endAt` > `calendar_events`.`startAt`)
);
--> statement-breakpoint
ALTER TABLE `calendar_events` ADD CONSTRAINT `calendar_events_ownerId_users_id_fk` FOREIGN KEY (`ownerId`) REFERENCES `users`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `calendar_events` ADD CONSTRAINT `calendar_events_spaceId_spaces_id_fk` FOREIGN KEY (`spaceId`) REFERENCES `spaces`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `calendar_events` ADD CONSTRAINT `calendar_events_createdByUserId_users_id_fk` FOREIGN KEY (`createdByUserId`) REFERENCES `users`(`id`) ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `calendar_events` ADD CONSTRAINT `calendar_events_updatedByUserId_users_id_fk` FOREIGN KEY (`updatedByUserId`) REFERENCES `users`(`id`) ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX `owner_range` ON `calendar_events` (`ownerId`,`startAt`,`endAt`);--> statement-breakpoint
CREATE INDEX `space_range` ON `calendar_events` (`spaceId`,`startAt`,`endAt`);--> statement-breakpoint
CREATE INDEX `created_by` ON `calendar_events` (`createdByUserId`);--> statement-breakpoint
CREATE INDEX `updated_by` ON `calendar_events` (`updatedByUserId`);

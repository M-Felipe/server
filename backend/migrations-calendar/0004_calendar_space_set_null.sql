-- Deleting a space must keep its calendar and events. Rollback: drop this foreign key, add it back with
-- ON DELETE cascade, then delete the row of this migration from __drizzle_migrations_calendar.
ALTER TABLE `calendars` DROP FOREIGN KEY `calendars_spaceId_spaces_id_fk`;
--> statement-breakpoint
ALTER TABLE `calendars` ADD CONSTRAINT `calendars_spaceId_spaces_id_fk` FOREIGN KEY (`spaceId`) REFERENCES `spaces`(`id`) ON DELETE set null ON UPDATE no action;
-- Edit work orders' Pre Visit Notification: Crewdesk's "New day" message is now called "Reschedule".
UPDATE "templates" SET "name" = 'Reschedule (Crewdesk)', "updated_at" = now() WHERE "system_key" = 'day_scheduled_email' AND "name" = 'New day (Crewdesk)';--> statement-breakpoint
UPDATE "templates" SET "name" = 'Reschedule text (Crewdesk)', "updated_at" = now() WHERE "system_key" = 'day_scheduled_text' AND "name" = 'New day text (Crewdesk)';

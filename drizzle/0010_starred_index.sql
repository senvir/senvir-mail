CREATE INDEX `messages_starred_idx` ON `messages` (`received_at`,`id`) WHERE "messages"."is_starred" = 1 AND "messages"."deleted_at" IS NULL;

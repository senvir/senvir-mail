-- 原来用途是「临时邮箱」或「两者都用」的域名，变成临时邮箱设置里勾上的域名
INSERT INTO `settings` (`key`, `value`, `updated_at`)
SELECT 'anon.domainIds', json_group_array(`id`), unixepoch()
FROM (SELECT `id` FROM `domains` WHERE `purpose` IN ('anon', 'both') ORDER BY `id`)
WHERE EXISTS (SELECT 1 FROM `domains` WHERE `purpose` IN ('anon', 'both'))
ON CONFLICT(`key`) DO UPDATE SET `value` = excluded.`value`, `updated_at` = excluded.`updated_at`;--> statement-breakpoint
-- 默认域名如果已经不在勾选里（域名删了，或后来改成不能建临时地址），清掉。值是 JSON，所以写成 null，不能写成空字符串
UPDATE `settings` AS `s`
SET `value` = 'null', `updated_at` = unixepoch()
WHERE `s`.`key` = 'anon.defaultDomainId'
  AND `s`.`value` != 'null'
  AND NOT EXISTS (
    SELECT 1
    FROM json_each(COALESCE((SELECT `value` FROM `settings` WHERE `key` = 'anon.domainIds'), '[]')) AS `j`
    WHERE CAST(`j`.`value` AS TEXT) = `s`.`value`
  );--> statement-breakpoint
-- 只给临时邮箱用的域名，以前不管这项怎么设都拒收没建过的地址。用途去掉之后靠这项本身保住这个行为
UPDATE `domains` SET `unknown_policy` = 'reject' WHERE `purpose` = 'anon';--> statement-breakpoint
-- 首次引导去掉了「设口令」那一步（原来的第 5 步）。已经走到它后面的，步数减一；走完的站点 step 会从 8 变成 7
UPDATE `settings`
SET `value` = json_set(`value`, '$.step', json_extract(`value`, '$.step') - 1)
WHERE `key` = 'setup' AND json_extract(`value`, '$.step') >= 6;--> statement-breakpoint
DELETE FROM `settings` WHERE `key` IN (
  'anon.passphrase',
  'anon.cookieSecret',
  'anon.hourlyLimit',
  'anon.turnstile.enabled',
  'anon.turnstile.siteKey',
  'anon.turnstile.secret'
);--> statement-breakpoint
DROP TABLE `anon_rate`;--> statement-breakpoint
DROP INDEX `addresses_owner_key_idx`;--> statement-breakpoint
ALTER TABLE `addresses` DROP COLUMN `owner_admin`;--> statement-breakpoint
ALTER TABLE `addresses` DROP COLUMN `owner_key_hash`;--> statement-breakpoint
ALTER TABLE `domains` DROP COLUMN `purpose`;

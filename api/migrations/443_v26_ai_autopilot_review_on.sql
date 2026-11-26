-- 25 Nov 2026, the owner: the AI autopilot's content is reviewed before it is published (F6). The default is now on (lib/aiAutopilot.js); a tenant that already saved the
-- settings screen once stored «false» beside it, which would keep publishing straight away — switched on here. A tenant with no stored row takes the default.
-- Rollback: UPDATE tenant_settings SET config_json = JSON_SET(config_json, '$.reviewBeforePublish', false) WHERE section = 'ai_autopilot';

UPDATE tenant_settings
   SET config_json = JSON_SET(config_json, '$.reviewBeforePublish', true)
 WHERE section = 'ai_autopilot'
   AND JSON_VALID(config_json)
   AND COALESCE(JSON_EXTRACT(config_json, '$.reviewBeforePublish'), 'false') <> 'true';

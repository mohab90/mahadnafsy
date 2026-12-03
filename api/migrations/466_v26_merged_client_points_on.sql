-- 3 Dec 2026, the owner: «في عملاء بتعمل تسجيل دخول بيظهر لها اكونت وحسابها عندها بيكون غيره … محتاجين نخليهم مترتبيطن ببعض ونحل المشكلة دي نهائيا».
-- A client file merged into another is closed, but a site login stayed tied to it (56 on 3 Dec): signing in found no live file and showed an empty account.
-- The closed file now names the file it was merged into, and the sign-in follows it (lib/subscriberIdentity.js); tools/link-merged-logins.cjs fills it for
-- the merges made before this column.
--
-- Rollback:
--   ALTER TABLE subscribers DROP COLUMN merged_into_id;

ALTER TABLE subscribers ADD COLUMN IF NOT EXISTS merged_into_id VARCHAR(36) NULL DEFAULT NULL;

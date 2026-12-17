-- The public certificate check reads a replaced code to say it is withdrawn (lib/certificateVerification.js), so the old code is looked up
-- by itself, like the new one.
ALTER TABLE `certificate_lifecycle_events`
  ADD INDEX IF NOT EXISTS `idx_certificate_events_old_code` (`old_code`);

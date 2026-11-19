-- 19 Nov 2026, «خدمة العملاء ← اللايفات»: a live can be cancelled (its clients are told, its reminders are dropped), and it is kept
-- with when and why, instead of being deleted (lib/liveStreams.js cancelLiveStream).
ALTER TABLE live_streams
  MODIFY COLUMN status ENUM('UPCOMING','LIVE','ENDED','CANCELLED') NOT NULL DEFAULT 'UPCOMING',
  ADD COLUMN IF NOT EXISTS cancelled_at DATETIME DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS cancel_reason VARCHAR(500) DEFAULT NULL;

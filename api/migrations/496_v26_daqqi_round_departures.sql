-- A client who leaves a Dokki round after sitting lectures (taken off it, moved to another round, refunded) keeps their seat on record here: who, how many
-- lectures, why, who did it, when. Their attendance marks stay on the round untouched. Taking them off was refused outright (18 Dec 2026: «الفت ربيع»).
CREATE TABLE IF NOT EXISTS `daqqi_round_departures` (
  `id` varchar(36) NOT NULL,
  `tenant_id` varchar(64) NOT NULL,
  `round_id` varchar(36) NOT NULL,
  `subscriber_id` varchar(36) NOT NULL,
  `name` varchar(255) NOT NULL,
  `phone` varchar(50) NOT NULL DEFAULT '',
  `booked_at` datetime DEFAULT NULL,
  `amount_paid` decimal(12,2) NOT NULL DEFAULT 0.00,
  `attended_lectures` int(11) NOT NULL DEFAULT 0,
  `kind` enum('REMOVED','MOVED','REFUNDED') NOT NULL DEFAULT 'REMOVED',
  `to_round_id` varchar(36) DEFAULT NULL,
  `reason` varchar(500) DEFAULT NULL,
  `left_by` varchar(255) DEFAULT NULL,
  `left_at` datetime NOT NULL DEFAULT current_timestamp(),
  PRIMARY KEY (`id`),
  KEY `idx_daqqi_departures_round` (`tenant_id`,`round_id`),
  KEY `idx_daqqi_departures_subscriber` (`tenant_id`,`subscriber_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

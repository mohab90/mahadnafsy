-- Interactive quizzes in the community (18 Dec 2026, the owner: «في المجتمع محتاج اقدر اعمل اختبار تفاعلي … مجموعه من الاسئله واجابات … ويكون كل اختبار له لينك
-- مختلف ايضا وبتصميم مميز»). A quiz is its questions (questions_json: text, choices, the right one, why); each has its own address (slug). A visitor's answers
-- and score are kept in community_quiz_attempts, graded on the server, so the right answers never reach the page before the quiz is sent.
CREATE TABLE IF NOT EXISTS `community_quizzes` (
  `id` varchar(36) NOT NULL,
  `tenant_id` varchar(64) NOT NULL,
  `slug` varchar(160) NOT NULL,
  `title` varchar(300) NOT NULL,
  `description` text DEFAULT NULL,
  `theme` varchar(20) NOT NULL DEFAULT 'violet',
  `questions_json` mediumtext NOT NULL,
  `ask_contact` tinyint(1) NOT NULL DEFAULT 0,
  `status` enum('DRAFT','PUBLISHED','ARCHIVED') NOT NULL DEFAULT 'DRAFT',
  `created_by` varchar(255) DEFAULT NULL,
  `created_at` datetime NOT NULL DEFAULT current_timestamp(),
  `updated_at` datetime NOT NULL DEFAULT current_timestamp() ON UPDATE current_timestamp(),
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_community_quizzes_slug` (`tenant_id`,`slug`),
  KEY `idx_community_quizzes_status` (`tenant_id`,`status`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `community_quiz_attempts` (
  `id` varchar(36) NOT NULL,
  `tenant_id` varchar(64) NOT NULL,
  `quiz_id` varchar(36) NOT NULL,
  `subscriber_id` varchar(36) DEFAULT NULL,
  `name` varchar(200) DEFAULT NULL,
  `phone` varchar(40) DEFAULT NULL,
  `answers_json` text NOT NULL,
  `score` int(11) NOT NULL DEFAULT 0,
  `total` int(11) NOT NULL DEFAULT 0,
  `created_at` datetime NOT NULL DEFAULT current_timestamp(),
  PRIMARY KEY (`id`),
  KEY `idx_community_quiz_attempts_quiz` (`tenant_id`,`quiz_id`,`created_at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

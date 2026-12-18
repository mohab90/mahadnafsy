-- =============================================================================
-- Mahad Nafsy — Reference schema (structure only, no data)
--
-- Regenerated from the LIVE production database via mysqldump --no-data, which
-- is what this file has always been: a snapshot of what is actually running,
-- kept so a schema question can be answered without opening a database.
--
-- The runtime source of truth remains api/migrations/*.sql. Where the two ever
-- disagree, read both before deciding which is wrong — the drift guard reports
-- differences as "schema.sql is missing X" whichever side is actually stale, and
-- it has been the migrations at least once: automation_workflows carried the
-- renamed conditions_json/action_config_json here and in production for months
-- while migration 007 still created the old names, so a database built from
-- migrations alone came up unable to serve the automation routes (fixed by 206).
--
-- Regenerate with:
--   mysqldump --no-data --skip-add-drop-table --single-transaction \
--     --routines=FALSE --triggers=FALSE -h HOST -u USER -p DB \
--     | sed 's/ AUTO_INCREMENT=[0-9]*//g'
--
-- AUTO_INCREMENT counters are stripped and the dump timestamp is dropped on
-- purpose: both change on every run without the schema changing, and a file that
-- always shows a diff is one nobody reads.
-- =============================================================================

/*M!999999\- enable the sandbox mode */ 
-- MariaDB dump 10.19  Distrib 10.11.14-MariaDB, for debian-linux-gnu (x86_64)
--
-- ------------------------------------------------------

/*!40101 SET @OLD_CHARACTER_SET_CLIENT=@@CHARACTER_SET_CLIENT */;
/*!40101 SET @OLD_CHARACTER_SET_RESULTS=@@CHARACTER_SET_RESULTS */;
/*!40101 SET @OLD_COLLATION_CONNECTION=@@COLLATION_CONNECTION */;
/*!40101 SET NAMES utf8mb4 */;
/*!40103 SET @OLD_TIME_ZONE=@@TIME_ZONE */;
/*!40103 SET TIME_ZONE='+00:00' */;
/*!40014 SET @OLD_UNIQUE_CHECKS=@@UNIQUE_CHECKS, UNIQUE_CHECKS=0 */;
/*!40014 SET @OLD_FOREIGN_KEY_CHECKS=@@FOREIGN_KEY_CHECKS, FOREIGN_KEY_CHECKS=0 */;
/*!40101 SET @OLD_SQL_MODE=@@SQL_MODE, SQL_MODE='NO_AUTO_VALUE_ON_ZERO' */;
/*!40111 SET @OLD_SQL_NOTES=@@SQL_NOTES, SQL_NOTES=0 */;

--
-- Table structure for table `accounting_close_requests`
--

/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8mb4 */;
CREATE TABLE `accounting_close_requests` (
  `id` varchar(36) NOT NULL,
  `tenant_id` varchar(64) NOT NULL,
  `period_id` varchar(36) NOT NULL,
  `status` enum('pending','approved','rejected','consumed') NOT NULL DEFAULT 'pending',
  `checklist_snapshot` longtext CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL CHECK (json_valid(`checklist_snapshot`)),
  `checklist_sha256` char(64) NOT NULL,
  `requested_by` varchar(100) NOT NULL,
  `request_note` varchar(1000) DEFAULT NULL,
  `reviewed_by` varchar(100) DEFAULT NULL,
  `review_note` varchar(1000) DEFAULT NULL,
  `reviewed_at` datetime DEFAULT NULL,
  `consumed_at` datetime DEFAULT NULL,
  `created_at` datetime NOT NULL DEFAULT current_timestamp(),
  `active_guard` tinyint(4) GENERATED ALWAYS AS (case when `status` in ('pending','approved') then 1 else NULL end) STORED,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_accounting_close_request_active` (`tenant_id`,`period_id`,`active_guard`),
  KEY `idx_close_request_period` (`tenant_id`,`period_id`,`status`,`created_at`),
  KEY `fk_close_request_period` (`period_id`),
  CONSTRAINT `fk_close_request_period` FOREIGN KEY (`period_id`) REFERENCES `accounting_periods` (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `accounting_periods`
--

/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8mb4 */;
CREATE TABLE `accounting_periods` (
  `id` varchar(36) NOT NULL,
  `period_label` varchar(20) NOT NULL,
  `opened_at` datetime DEFAULT current_timestamp(),
  `closed_at` datetime DEFAULT NULL,
  `closed_by` varchar(100) DEFAULT NULL,
  `summary_json` text DEFAULT NULL,
  `status` enum('open','closed') DEFAULT 'open',
  `tenant_id` varchar(64) NOT NULL DEFAULT 'tenant-default',
  `open_guard` tinyint(4) GENERATED ALWAYS AS (case when `status` = 'open' then 1 else NULL end) STORED,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_period_tenant_label` (`tenant_id`,`period_label`),
  UNIQUE KEY `uq_period_single_open` (`tenant_id`,`open_guard`),
  KEY `idx_period_tenant_status` (`tenant_id`,`status`,`opened_at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `accounts_payable_invoices`
--

/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8mb4 */;
CREATE TABLE `accounts_payable_invoices` (
  `id` varchar(36) NOT NULL,
  `tenant_id` varchar(64) NOT NULL,
  `vendor_id` varchar(36) NOT NULL,
  `branch_id` varchar(36) NOT NULL,
  `invoice_number` varchar(120) NOT NULL,
  `invoice_date` date NOT NULL,
  `due_date` date NOT NULL,
  `currency` enum('EGP','SAR','USD') NOT NULL,
  `subtotal` decimal(18,2) NOT NULL,
  `tax_amount` decimal(18,2) NOT NULL DEFAULT 0.00,
  `total_amount` decimal(18,2) NOT NULL,
  `amount_egp` decimal(18,2) DEFAULT NULL,
  `fx_rate_to_egp` decimal(18,8) DEFAULT NULL,
  `expense_account_code` varchar(20) NOT NULL DEFAULT '5900',
  `liability_account_code` varchar(20) NOT NULL DEFAULT '2200',
  `description` varchar(1000) DEFAULT NULL,
  `status` enum('draft','approved','partially_paid','paid','void') NOT NULL DEFAULT 'draft',
  `created_by` varchar(100) NOT NULL,
  `approved_by` varchar(100) DEFAULT NULL,
  `approved_at` datetime DEFAULT NULL,
  `approval_journal_id` varchar(36) DEFAULT NULL,
  `created_at` datetime NOT NULL DEFAULT current_timestamp(),
  `updated_at` datetime NOT NULL DEFAULT current_timestamp() ON UPDATE current_timestamp(),
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_ap_vendor_invoice` (`tenant_id`,`vendor_id`,`invoice_number`),
  KEY `idx_ap_due` (`tenant_id`,`status`,`due_date`),
  KEY `idx_ap_branch_date` (`tenant_id`,`branch_id`,`invoice_date`),
  KEY `fk_ap_vendor` (`vendor_id`),
  CONSTRAINT `fk_ap_vendor` FOREIGN KEY (`vendor_id`) REFERENCES `finance_vendors` (`id`),
  CONSTRAINT `chk_ap_amounts` CHECK (`subtotal` >= 0 and `tax_amount` >= 0 and `total_amount` > 0 and abs(`total_amount` - `subtotal` - `tax_amount`) < 0.01),
  CONSTRAINT `chk_ap_dates` CHECK (`due_date` >= `invoice_date`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `accounts_payable_payments`
--

/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8mb4 */;
CREATE TABLE `accounts_payable_payments` (
  `id` varchar(36) NOT NULL,
  `tenant_id` varchar(64) NOT NULL,
  `payable_id` varchar(36) NOT NULL,
  `payment_date` date NOT NULL,
  `amount` decimal(18,2) NOT NULL,
  `currency` enum('EGP','SAR','USD') NOT NULL,
  `amount_egp` decimal(18,2) NOT NULL,
  `bank_account_code` varchar(20) NOT NULL DEFAULT '1100',
  `reference` varchar(191) NOT NULL,
  `journal_entry_id` varchar(36) NOT NULL,
  `paid_by` varchar(100) NOT NULL,
  `created_at` datetime NOT NULL DEFAULT current_timestamp(),
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_ap_payment_reference` (`tenant_id`,`reference`),
  KEY `idx_ap_payments_payable` (`tenant_id`,`payable_id`,`payment_date`),
  KEY `fk_ap_payment_invoice` (`payable_id`),
  CONSTRAINT `fk_ap_payment_invoice` FOREIGN KEY (`payable_id`) REFERENCES `accounts_payable_invoices` (`id`),
  CONSTRAINT `chk_ap_payment_amount` CHECK (`amount` > 0 and `amount_egp` > 0)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `activity_logs`
--

/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8mb4 */;
CREATE TABLE `activity_logs` (
  `id` varchar(36) NOT NULL DEFAULT (uuid()),
  `tenant_id` varchar(64) NOT NULL DEFAULT 'tenant-default',
  `action` varchar(50) NOT NULL,
  `entity` varchar(100) NOT NULL,
  `entity_id` varchar(36) DEFAULT NULL,
  `label` text NOT NULL,
  `actor` varchar(255) DEFAULT NULL,
  `at` datetime NOT NULL DEFAULT current_timestamp(),
  `actor_name` varchar(255) DEFAULT NULL,
  `department` varchar(80) DEFAULT NULL,
  `details` text DEFAULT NULL,
  PRIMARY KEY (`id`),
  KEY `idx_logs_at` (`at`),
  KEY `idx_logs_entity` (`entity`,`entity_id`),
  KEY `idx_activity_logs_tenant_at` (`tenant_id`,`at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `activity_logs_archive`
--

/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8mb4 */;
CREATE TABLE `activity_logs_archive` (
  `id` varchar(36) NOT NULL DEFAULT (uuid()),
  `tenant_id` varchar(64) NOT NULL DEFAULT 'tenant-default',
  `action` varchar(50) NOT NULL,
  `entity` varchar(100) NOT NULL,
  `entity_id` varchar(36) DEFAULT NULL,
  `label` text NOT NULL,
  `actor` varchar(255) DEFAULT NULL,
  `at` datetime NOT NULL DEFAULT current_timestamp(),
  `actor_name` varchar(255) DEFAULT NULL,
  `department` varchar(80) DEFAULT NULL,
  `details` text DEFAULT NULL,
  PRIMARY KEY (`id`),
  KEY `idx_logs_at` (`at`),
  KEY `idx_logs_entity` (`entity`,`entity_id`),
  KEY `idx_activity_logs_archive_tenant_at` (`tenant_id`,`at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `ai_content_drafts`
--

/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8mb4 */;
CREATE TABLE `ai_content_drafts` (
  `id` varchar(36) NOT NULL,
  `tenant_id` varchar(36) NOT NULL DEFAULT 'tenant-default',
  `kind` varchar(20) NOT NULL,
  `course_id` varchar(36) NOT NULL,
  `payload_json` longtext NOT NULL,
  `status` varchar(20) NOT NULL DEFAULT 'pending',
  `created_at` datetime NOT NULL DEFAULT current_timestamp(),
  `reviewed_by` varchar(191) DEFAULT NULL,
  `reviewed_at` datetime DEFAULT NULL,
  PRIMARY KEY (`id`),
  KEY `idx_ai_drafts_queue` (`tenant_id`,`status`,`kind`,`course_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `admin_notifications`
--

/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8mb4 */;
CREATE TABLE `admin_notifications` (
  `id` int(11) NOT NULL AUTO_INCREMENT,
  `type` varchar(50) NOT NULL COMMENT 'alert|info|warning|success',
  `title` varchar(255) NOT NULL,
  `message` text DEFAULT NULL,
  `link` varchar(512) DEFAULT NULL,
  `is_read` tinyint(4) DEFAULT 0,
  `created_at` timestamp NULL DEFAULT current_timestamp(),
  `tenant_id` varchar(36) NOT NULL DEFAULT 'tenant-default',
  PRIMARY KEY (`id`),
  KEY `idx_read` (`is_read`),
  KEY `idx_created` (`created_at`),
  KEY `idx_admin_notifications_tenant_created` (`tenant_id`,`created_at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `ad_funnel_events`
--

/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8mb4 */;
CREATE TABLE `ad_funnel_events` (
  `id` bigint(20) unsigned NOT NULL AUTO_INCREMENT,
  `tenant_id` varchar(64) NOT NULL,
  `visit_id` char(32) NOT NULL,
  `step` varchar(24) NOT NULL,
  `page_path` varchar(300) NOT NULL DEFAULT '',
  `utm_source` varchar(100) NOT NULL DEFAULT '',
  `utm_medium` varchar(100) NOT NULL DEFAULT '',
  `utm_campaign` varchar(100) NOT NULL DEFAULT '',
  `has_fbclid` tinyint(1) NOT NULL DEFAULT 0,
  `in_app` varchar(8) NOT NULL DEFAULT 'none',
  `user_id` varchar(36) DEFAULT NULL,
  `created_at` datetime NOT NULL DEFAULT current_timestamp(),
  PRIMARY KEY (`id`),
  KEY `idx_ad_funnel_range` (`tenant_id`,`created_at`,`step`),
  KEY `idx_ad_funnel_visit` (`tenant_id`,`visit_id`),
  KEY `idx_ad_funnel_age` (`created_at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `attendance_import_batches`
--

/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8mb4 */;
CREATE TABLE `attendance_import_batches` (
  `id` varchar(36) NOT NULL DEFAULT (uuid()),
  `filename` varchar(255) NOT NULL,
  `month` tinyint(3) unsigned NOT NULL,
  `year` smallint(5) unsigned NOT NULL,
  `branch` enum('DAQQI','TAGAMOA','ONLINE_EGYPT','ONLINE_SAUDI','ONLINE_ABROAD','OTHER') DEFAULT NULL,
  `rows_total` int(11) NOT NULL DEFAULT 0,
  `rows_ok` int(11) NOT NULL DEFAULT 0,
  `rows_error` int(11) NOT NULL DEFAULT 0,
  `errors_json` longtext DEFAULT NULL CHECK (json_valid(`errors_json`)),
  `imported_by` varchar(36) DEFAULT NULL,
  `imported_at` datetime NOT NULL DEFAULT current_timestamp(),
  `tenant_id` varchar(64) NOT NULL DEFAULT 'tenant-default',
  PRIMARY KEY (`id`),
  KEY `idx_attendance_batches_tenant` (`tenant_id`,`year`,`month`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `attendance_logs`
--

/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8mb4 */;
CREATE TABLE `attendance_logs` (
  `id` varchar(36) NOT NULL DEFAULT (uuid()),
  `staff_id` varchar(36) NOT NULL,
  `branch` enum('DAQQI','TAGAMOA','ONLINE_EGYPT','ONLINE_SAUDI','ONLINE_ABROAD','OTHER') DEFAULT NULL,
  `date` date NOT NULL,
  `check_in` time DEFAULT NULL,
  `check_out` time DEFAULT NULL,
  `total_hours` decimal(5,2) DEFAULT NULL,
  `late_minutes` int(11) NOT NULL DEFAULT 0,
  `status` enum('PRESENT','ABSENT','LATE','HALF_DAY','LEAVE','HOLIDAY','REMOTE') NOT NULL DEFAULT 'PRESENT',
  `notes` text DEFAULT NULL,
  `source` enum('FINGERPRINT_IMPORT','MANUAL_ENTRY','APP','AUTO_ABSENCE') NOT NULL DEFAULT 'FINGERPRINT_IMPORT',
  `import_batch_id` varchar(36) DEFAULT NULL,
  `leave_id` varchar(36) DEFAULT NULL,
  `created_at` datetime NOT NULL DEFAULT current_timestamp(),
  `updated_at` datetime NOT NULL DEFAULT current_timestamp() ON UPDATE current_timestamp(),
  `tenant_id` varchar(64) NOT NULL DEFAULT 'tenant-default',
  `early_leave_minutes` int(11) NOT NULL DEFAULT 0,
  `deduction_days` decimal(4,2) DEFAULT NULL,
  `permit_used` varchar(16) DEFAULT NULL,
  `overtime_days` decimal(3,2) DEFAULT NULL COMMENT 'Migration 382: a weekly day off worked, in days of pay (1, 1.5, 2 …).',
  `punches_json` varchar(1000) DEFAULT NULL,
  `review_flag` varchar(32) DEFAULT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uniq_attendance` (`staff_id`,`date`),
  KEY `idx_att_staff` (`staff_id`),
  KEY `idx_att_date` (`date`),
  KEY `idx_att_staff_date` (`staff_id`,`date`),
  KEY `idx_attendance_logs_tenant` (`tenant_id`,`staff_id`,`date`),
  KEY `idx_attendance_leave` (`tenant_id`,`leave_id`),
  KEY `idx_attendance_tenant_staff_date` (`tenant_id`,`staff_id`,`date`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `audit_chain_heads`
--

/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8mb4 */;
CREATE TABLE `audit_chain_heads` (
  `tenant_id` varchar(64) NOT NULL,
  `last_hash` char(64) NOT NULL,
  `event_count` bigint(20) unsigned NOT NULL DEFAULT 0,
  `updated_at` timestamp NOT NULL DEFAULT current_timestamp() ON UPDATE current_timestamp(),
  PRIMARY KEY (`tenant_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `audit_logs`
--

/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8mb4 */;
CREATE TABLE `audit_logs` (
  `id` varchar(36) NOT NULL,
  `tenant_id` varchar(64) NOT NULL DEFAULT 'tenant-default',
  `actor_id` varchar(100) DEFAULT NULL,
  `actor_role` varchar(80) DEFAULT NULL,
  `action` varchar(160) NOT NULL,
  `entity_type` varchar(120) DEFAULT NULL,
  `entity_id` varchar(120) DEFAULT NULL,
  `severity` enum('info','warning','critical') NOT NULL DEFAULT 'info',
  `metadata_json` longtext CHARACTER SET utf8mb4 COLLATE utf8mb4_bin DEFAULT NULL CHECK (json_valid(`metadata_json`)),
  `ip_address` varchar(80) DEFAULT NULL,
  `user_agent` varchar(255) DEFAULT NULL,
  `previous_hash` char(64) DEFAULT NULL,
  `event_hash` char(64) DEFAULT NULL,
  `hash_version` tinyint(3) unsigned NOT NULL DEFAULT 0,
  `created_at` timestamp NOT NULL DEFAULT current_timestamp(),
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_audit_logs_tenant_hash` (`tenant_id`,`event_hash`),
  KEY `idx_audit_logs_tenant_created` (`tenant_id`,`created_at`),
  KEY `idx_audit_logs_entity` (`entity_type`,`entity_id`),
  KEY `idx_audit_logs_action` (`action`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `audit_logs_archive`
--

/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8mb4 */;
CREATE TABLE `audit_logs_archive` (
  `id` varchar(36) NOT NULL,
  `tenant_id` varchar(64) NOT NULL DEFAULT 'tenant-default',
  `actor_id` varchar(100) DEFAULT NULL,
  `actor_role` varchar(80) DEFAULT NULL,
  `action` varchar(160) NOT NULL,
  `entity_type` varchar(120) DEFAULT NULL,
  `entity_id` varchar(120) DEFAULT NULL,
  `severity` enum('info','warning','critical') NOT NULL DEFAULT 'info',
  `metadata_json` longtext CHARACTER SET utf8mb4 COLLATE utf8mb4_bin DEFAULT NULL CHECK (json_valid(`metadata_json`)),
  `ip_address` varchar(80) DEFAULT NULL,
  `user_agent` varchar(255) DEFAULT NULL,
  `previous_hash` char(64) DEFAULT NULL,
  `event_hash` char(64) DEFAULT NULL,
  `hash_version` tinyint(3) unsigned NOT NULL DEFAULT 0,
  `created_at` timestamp NOT NULL DEFAULT current_timestamp(),
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_audit_logs_tenant_hash` (`tenant_id`,`event_hash`),
  KEY `idx_audit_logs_tenant_created` (`tenant_id`,`created_at`),
  KEY `idx_audit_logs_entity` (`entity_type`,`entity_id`),
  KEY `idx_audit_logs_action` (`action`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `automation_log`
--

/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8mb4 */;
CREATE TABLE `automation_log` (
  `id` varchar(100) NOT NULL,
  `tenant_id` varchar(36) NOT NULL DEFAULT 'tenant-default',
  `workflow_id` varchar(100) DEFAULT NULL,
  `lead_id` varchar(100) DEFAULT NULL,
  `subscriber_id` varchar(100) DEFAULT NULL,
  `action` varchar(100) DEFAULT NULL,
  `triggered_at` datetime DEFAULT current_timestamp(),
  PRIMARY KEY (`id`),
  KEY `idx_al_wf` (`workflow_id`),
  KEY `idx_al_lead` (`lead_id`),
  KEY `idx_automation_log_tenant_triggered` (`tenant_id`,`triggered_at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `automation_workflows`
--

/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8mb4 */;
CREATE TABLE `automation_workflows` (
  `id` varchar(36) NOT NULL DEFAULT (uuid()),
  `tenant_id` varchar(36) NOT NULL DEFAULT 'tenant-default',
  `name` varchar(500) NOT NULL,
  `description` text DEFAULT NULL,
  `trigger` varchar(100) NOT NULL,
  `conditions_json` text DEFAULT NULL,
  `action` varchar(100) NOT NULL,
  `action_config_json` text DEFAULT NULL,
  `enabled` tinyint(1) NOT NULL DEFAULT 1,
  `trigger_count` int(11) NOT NULL DEFAULT 0,
  `last_triggered_at` datetime DEFAULT NULL,
  `created_at` datetime NOT NULL DEFAULT current_timestamp(),
  PRIMARY KEY (`id`),
  KEY `idx_automation_workflows_tenant_enabled` (`tenant_id`,`enabled`,`created_at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `backup_logs`
--

/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8mb4 */;
CREATE TABLE `backup_logs` (
  `id` varchar(36) NOT NULL DEFAULT (uuid()),
  `filename` varchar(255) NOT NULL,
  `size_bytes` bigint(20) DEFAULT NULL,
  `status` enum('SUCCESS','FAILED') NOT NULL DEFAULT 'SUCCESS',
  `error` text DEFAULT NULL,
  `created_at` datetime NOT NULL DEFAULT current_timestamp(),
  PRIMARY KEY (`id`),
  KEY `idx_backup_created` (`created_at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `bank_reconciliation_items`
--

/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8mb4 */;
CREATE TABLE `bank_reconciliation_items` (
  `id` varchar(36) NOT NULL,
  `tenant_id` varchar(64) NOT NULL,
  `reconciliation_id` varchar(36) NOT NULL,
  `item_date` date NOT NULL,
  `description` varchar(500) NOT NULL,
  `amount` decimal(18,2) NOT NULL,
  `item_type` enum('deposit_in_transit','outstanding_payment','bank_fee','interest','other') NOT NULL,
  `ledger_entry_id` varchar(36) DEFAULT NULL,
  `created_by` varchar(100) NOT NULL,
  `created_at` datetime NOT NULL DEFAULT current_timestamp(),
  PRIMARY KEY (`id`),
  KEY `idx_bank_reconciliation_items` (`tenant_id`,`reconciliation_id`,`item_date`),
  KEY `fk_bank_reconciliation_item` (`reconciliation_id`),
  CONSTRAINT `fk_bank_reconciliation_item` FOREIGN KEY (`reconciliation_id`) REFERENCES `bank_reconciliations` (`id`),
  CONSTRAINT `chk_bank_reconciliation_item_amount` CHECK (`amount` <> 0)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `bank_reconciliations`
--

/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8mb4 */;
CREATE TABLE `bank_reconciliations` (
  `id` varchar(36) NOT NULL,
  `tenant_id` varchar(64) NOT NULL,
  `branch_id` varchar(36) DEFAULT NULL,
  `account_code` varchar(20) NOT NULL,
  `period_start` date NOT NULL,
  `period_end` date NOT NULL,
  `opening_balance` decimal(18,2) NOT NULL,
  `ledger_movement` decimal(18,2) NOT NULL,
  `ledger_closing_balance` decimal(18,2) NOT NULL,
  `statement_closing_balance` decimal(18,2) NOT NULL,
  `difference_amount` decimal(18,2) NOT NULL,
  `status` enum('draft','ready','approved','rejected') NOT NULL DEFAULT 'draft',
  `note` varchar(1000) DEFAULT NULL,
  `created_by` varchar(100) NOT NULL,
  `approved_by` varchar(100) DEFAULT NULL,
  `approved_at` datetime DEFAULT NULL,
  `created_at` datetime NOT NULL DEFAULT current_timestamp(),
  `updated_at` datetime NOT NULL DEFAULT current_timestamp() ON UPDATE current_timestamp(),
  `branch_scope` varchar(36) GENERATED ALWAYS AS (coalesce(`branch_id`,'__CENTRAL__')) STORED,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_bank_reconciliation_period` (`tenant_id`,`account_code`,`branch_scope`,`period_start`,`period_end`),
  KEY `idx_bank_reconciliation_status` (`tenant_id`,`status`,`period_end`),
  CONSTRAINT `chk_bank_reconciliation_dates` CHECK (`period_end` >= `period_start`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `branches`
--

/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8mb4 */;
CREATE TABLE `branches` (
  `id` varchar(36) NOT NULL,
  `tenant_id` varchar(36) NOT NULL,
  `branch_key` varchar(120) NOT NULL,
  `slug` varchar(120) NOT NULL,
  `label` varchar(255) NOT NULL,
  `branch_type` enum('online','physical','hybrid','other') NOT NULL DEFAULT 'other',
  `timezone` varchar(80) NOT NULL DEFAULT 'Africa/Cairo',
  `currency` varchar(10) NOT NULL DEFAULT 'EGP',
  `modules_json` longtext CHARACTER SET utf8mb4 COLLATE utf8mb4_bin DEFAULT NULL CHECK (json_valid(`modules_json`)),
  `tabs_json` longtext CHARACTER SET utf8mb4 COLLATE utf8mb4_bin DEFAULT NULL CHECK (json_valid(`tabs_json`)),
  `is_active` tinyint(1) NOT NULL DEFAULT 1,
  `internal_only` tinyint(1) NOT NULL DEFAULT 0,
  `created_at` timestamp NOT NULL DEFAULT current_timestamp(),
  `updated_at` timestamp NOT NULL DEFAULT current_timestamp() ON UPDATE current_timestamp(),
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_branches_tenant_slug` (`tenant_id`,`slug`),
  UNIQUE KEY `uq_branches_tenant_key` (`tenant_id`,`branch_key`),
  KEY `idx_branches_tenant_active` (`tenant_id`,`is_active`),
  CONSTRAINT `fk_branches_tenant` FOREIGN KEY (`tenant_id`) REFERENCES `tenants` (`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `budgets`
--

/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8mb4 */;
CREATE TABLE `budgets` (
  `id` varchar(36) NOT NULL DEFAULT (uuid()),
  `tenant_id` varchar(36) NOT NULL DEFAULT 'tenant-default',
  `branch` varchar(30) DEFAULT NULL,
  `branch_id` varchar(36) NOT NULL DEFAULT 'branch-all',
  `month` char(7) NOT NULL COMMENT 'YYYY-MM',
  `category` varchar(255) NOT NULL,
  `budgeted_amount` decimal(12,2) NOT NULL DEFAULT 0.00,
  `currency` char(3) NOT NULL DEFAULT 'EGP',
  `notes` varchar(500) DEFAULT NULL,
  `created_at` datetime NOT NULL DEFAULT current_timestamp(),
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_budget_tenant_branch` (`tenant_id`,`branch_id`,`month`,`category`),
  KEY `idx_budgets_tenant_month` (`tenant_id`,`month`),
  KEY `idx_budgets_tenant_branch_month` (`tenant_id`,`branch_id`,`month`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `bundle_courses`
--

/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8mb4 */;
CREATE TABLE `bundle_courses` (
  `bundle_id` varchar(36) NOT NULL,
  `course_id` varchar(36) NOT NULL,
  `tenant_id` varchar(64) NOT NULL DEFAULT 'tenant-default',
  `sort_order` int(11) NOT NULL DEFAULT 0,
  PRIMARY KEY (`bundle_id`,`course_id`),
  KEY `fk_bc_course` (`course_id`),
  KEY `idx_bundle_courses_tenant` (`tenant_id`,`bundle_id`,`sort_order`),
  CONSTRAINT `fk_bc_bundle` FOREIGN KEY (`bundle_id`) REFERENCES `bundles` (`id`) ON DELETE CASCADE,
  CONSTRAINT `fk_bc_course` FOREIGN KEY (`course_id`) REFERENCES `courses` (`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `bundles`
--

/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8mb4 */;
CREATE TABLE `bundles` (
  `id` varchar(36) NOT NULL DEFAULT (uuid()),
  `title` varchar(500) NOT NULL,
  `title_en` varchar(500) DEFAULT NULL,
  `slug` varchar(255) DEFAULT NULL,
  `video_url` text DEFAULT NULL,
  `short_description` text DEFAULT NULL,
  `description` text NOT NULL,
  `price_egp` decimal(12,2) NOT NULL DEFAULT 0.00,
  `price_sar` decimal(12,2) NOT NULL DEFAULT 0.00,
  `price_usd` decimal(12,2) NOT NULL DEFAULT 0.00,
  `orig_price_egp` decimal(12,2) NOT NULL DEFAULT 0.00,
  `orig_price_sar` decimal(12,2) NOT NULL DEFAULT 0.00,
  `orig_price_usd` decimal(12,2) NOT NULL DEFAULT 0.00,
  `is_published` tinyint(1) NOT NULL DEFAULT 0,
  `sort_order` int(11) NOT NULL DEFAULT 0,
  `seo_title` varchar(255) DEFAULT NULL,
  `seo_description` varchar(500) DEFAULT NULL,
  `seo_keywords` varchar(500) DEFAULT NULL,
  `created_at` datetime NOT NULL DEFAULT current_timestamp(),
  `tenant_id` varchar(64) NOT NULL DEFAULT 'tenant-default',
  `deleted_at` timestamp NULL DEFAULT NULL,
  `thumbnail` text DEFAULT NULL COMMENT 'Card and og:image URL, as courses.thumbnail.',
  `details_content_json` longtext DEFAULT NULL COMMENT 'Page-builder content for the bundle detail page.',
  `updated_at` datetime NOT NULL DEFAULT current_timestamp() ON UPDATE current_timestamp() COMMENT 'Touched by the ON DUPLICATE KEY UPDATE branch of a bundle save.',
  `booking_bonuses_json` longtext DEFAULT NULL,
  `hours` double DEFAULT NULL,
  `access_months` int(11) DEFAULT NULL COMMENT 'Months of access a subscription to this track gets. NULL = each course''s own (default a year).',
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_bundles_tenant_slug` (`tenant_id`,`slug`),
  KEY `idx_bundles_tenant` (`tenant_id`),
  KEY `idx_bundles_deleted` (`deleted_at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `canned_responses`
--

/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8mb4 */;
CREATE TABLE `canned_responses` (
  `id` int(11) NOT NULL AUTO_INCREMENT,
  `title` varchar(200) NOT NULL,
  `body` text NOT NULL,
  `category` varchar(100) DEFAULT NULL,
  `created_at` datetime DEFAULT current_timestamp(),
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `cash_flow_forecast_assumptions`
--

/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8mb4 */;
CREATE TABLE `cash_flow_forecast_assumptions` (
  `id` varchar(36) NOT NULL,
  `tenant_id` varchar(64) NOT NULL,
  `branch_id` varchar(36) DEFAULT NULL,
  `direction` enum('inflow','outflow') NOT NULL,
  `category` varchar(80) NOT NULL,
  `label` varchar(255) NOT NULL,
  `amount` decimal(18,2) NOT NULL,
  `currency` enum('EGP','SAR','USD') NOT NULL,
  `amount_egp` decimal(18,2) NOT NULL,
  `fx_rate_to_egp` decimal(18,8) NOT NULL,
  `cadence` enum('one_time','weekly','monthly') NOT NULL DEFAULT 'one_time',
  `start_date` date NOT NULL,
  `end_date` date DEFAULT NULL,
  `confidence_pct` decimal(5,2) NOT NULL DEFAULT 100.00,
  `notes` varchar(1000) DEFAULT NULL,
  `is_active` tinyint(1) NOT NULL DEFAULT 1,
  `created_by` varchar(100) NOT NULL,
  `created_at` datetime NOT NULL DEFAULT current_timestamp(),
  `updated_at` datetime NOT NULL DEFAULT current_timestamp() ON UPDATE current_timestamp(),
  PRIMARY KEY (`id`),
  KEY `idx_cash_forecast_window` (`tenant_id`,`is_active`,`start_date`,`end_date`),
  KEY `idx_cash_forecast_branch` (`tenant_id`,`branch_id`,`start_date`),
  CONSTRAINT `chk_cash_forecast_amount` CHECK (`amount` > 0 and `amount_egp` > 0 and `fx_rate_to_egp` > 0),
  CONSTRAINT `chk_cash_forecast_confidence` CHECK (`confidence_pct` >= 0 and `confidence_pct` <= 100),
  CONSTRAINT `chk_cash_forecast_dates` CHECK (`end_date` is null or `end_date` >= `start_date`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `catalog_prices`
--

/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8mb4 */;
CREATE TABLE `catalog_prices` (
  `id` bigint(20) unsigned NOT NULL AUTO_INCREMENT,
  `tenant_id` varchar(64) NOT NULL DEFAULT 'tenant-default',
  `item_type` enum('course','bundle') NOT NULL,
  `item_id` varchar(36) NOT NULL,
  `tier` varchar(32) NOT NULL,
  `price` decimal(12,2) DEFAULT NULL,
  `discount_price` decimal(12,2) DEFAULT NULL,
  `updated_by` varchar(36) DEFAULT NULL,
  `updated_at` datetime NOT NULL DEFAULT current_timestamp() ON UPDATE current_timestamp(),
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_catalog_prices_item_tier` (`tenant_id`,`item_type`,`item_id`,`tier`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `certificate_lifecycle_events`
--

/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8mb4 */;
CREATE TABLE `certificate_lifecycle_events` (
  `id` varchar(36) NOT NULL,
  `tenant_id` varchar(64) NOT NULL,
  `completion_id` varchar(36) NOT NULL,
  `event_type` varchar(24) NOT NULL,
  `old_code` varchar(50) DEFAULT NULL,
  `new_code` varchar(50) DEFAULT NULL,
  `actor` varchar(255) DEFAULT NULL,
  `reason` varchar(500) DEFAULT NULL,
  `meta_json` longtext CHARACTER SET utf8mb4 COLLATE utf8mb4_bin DEFAULT NULL CHECK (json_valid(`meta_json`)),
  `created_at` datetime NOT NULL DEFAULT current_timestamp(),
  PRIMARY KEY (`id`),
  KEY `idx_certificate_events_completion` (`tenant_id`,`completion_id`,`created_at`),
  KEY `idx_certificate_events_code` (`tenant_id`,`new_code`),
  KEY `idx_certificate_events_old_code` (`old_code`),
  KEY `fk_certificate_event_completion` (`completion_id`),
  CONSTRAINT `fk_certificate_event_completion` FOREIGN KEY (`completion_id`) REFERENCES `course_completions` (`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `certificate_requests`
--

/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8mb4 */;
CREATE TABLE `certificate_requests` (
  `id` varchar(36) NOT NULL DEFAULT (uuid()),
  `certificate_code` varchar(40) NOT NULL DEFAULT concat('MAHAD',ucase(substr(replace(uuid(),'-',''),1,6))),
  `subscriber_id` varchar(36) DEFAULT NULL,
  `course_id` varchar(36) DEFAULT NULL,
  `type` enum('SOCIAL_SOLIDARITY','AIN_SHAMS','EXPERIENCE_EXTERNAL','PRACTICE_EXTERNAL','NATIONAL_COUNCIL','AMERICAN_BOARD','INSTITUTE','OTHER') NOT NULL,
  `custom_name` varchar(255) DEFAULT NULL,
  `name_ar` varchar(255) DEFAULT NULL,
  `name_en` varchar(255) DEFAULT NULL,
  `nationality` enum('EGYPTIAN','NON_EGYPTIAN_EGYPT','SAUDI_RESIDENT','INTERNATIONAL') DEFAULT NULL,
  `id_number` varchar(50) DEFAULT NULL,
  `status` enum('PENDING','PRICED','PAID','IN_PROGRESS','NOT_SENT','ISSUED','SHIPPED','AT_BRANCH','DELIVERED','RETURNED') NOT NULL DEFAULT 'PENDING',
  `price` decimal(12,2) DEFAULT NULL,
  `paid_amount` decimal(12,2) DEFAULT NULL,
  `currency` enum('EGP','SAR','USD') DEFAULT NULL,
  `note` text DEFAULT NULL,
  `admin_note` text DEFAULT NULL,
  `collection_party` varchar(160) DEFAULT NULL,
  `requested_at` datetime NOT NULL DEFAULT current_timestamp(),
  `issued_at` datetime DEFAULT NULL,
  `course_start_date` date DEFAULT NULL,
  `course_end_date` date DEFAULT NULL,
  `tenant_id` varchar(64) NOT NULL DEFAULT 'tenant-default',
  `active_request_marker` tinyint(4) GENERATED ALWAYS AS (case when `status` <> 'DELIVERED' then 1 else NULL end) STORED,
  `item_title` varchar(500) DEFAULT NULL COMMENT 'the deleted course or track title, kept when the admin chose to keep the name',
  `item_title_en` varchar(500) DEFAULT NULL,
  `item_is_track` tinyint(1) DEFAULT NULL,
  `wanted_at` datetime DEFAULT NULL,
  `wanted_by` varchar(160) DEFAULT NULL,
  `prior_paid` decimal(12,2) NOT NULL DEFAULT 0.00,
  `bundle_id` varchar(36) DEFAULT NULL COMMENT 'the track (bundle) the certificate is for, when it was paid on one; course_id is then empty',
  `warehouse_at` datetime DEFAULT NULL,
  `shipping_address` text DEFAULT NULL,
  `shipping_governorate` varchar(40) DEFAULT NULL,
  `shipped_at` date DEFAULT NULL,
  `delivered_at` datetime DEFAULT NULL,
  `name_en_source` varchar(10) DEFAULT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_certificate_active_request` (`tenant_id`,`subscriber_id`,`course_id`,`type`,`active_request_marker`),
  UNIQUE KEY `uq_certificate_requests_code` (`certificate_code`),
  KEY `idx_cert_subscriber` (`subscriber_id`),
  KEY `fk_cert_course` (`course_id`),
  KEY `idx_cert_req_tenant` (`tenant_id`),
  KEY `idx_certificate_tenant_status_requested` (`tenant_id`,`status`,`requested_at`),
  CONSTRAINT `fk_cert_course` FOREIGN KEY (`course_id`) REFERENCES `courses` (`id`) ON DELETE SET NULL,
  CONSTRAINT `fk_cert_subscriber` FOREIGN KEY (`subscriber_id`) REFERENCES `subscribers` (`id`) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `chart_of_accounts`
--

/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8mb4 */;
CREATE TABLE `chart_of_accounts` (
  `code` varchar(32) NOT NULL,
  `name` varchar(255) NOT NULL,
  `type` enum('asset','liability','equity','revenue','expense') NOT NULL,
  `is_active` tinyint(1) NOT NULL DEFAULT 1,
  `created_at` timestamp NULL DEFAULT current_timestamp(),
  `updated_at` timestamp NULL DEFAULT current_timestamp() ON UPDATE current_timestamp(),
  PRIMARY KEY (`code`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `checkout_reminders`
--

/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8mb4 */;
CREATE TABLE `checkout_reminders` (
  `id` varchar(36) NOT NULL,
  `tenant_id` varchar(36) DEFAULT NULL,
  `order_id` varchar(100) NOT NULL,
  `customer_phone` varchar(50) DEFAULT NULL,
  `customer_email` varchar(255) DEFAULT NULL,
  `channel` varchar(30) NOT NULL DEFAULT 'whatsapp',
  `status` enum('sent','skipped','failed') NOT NULL,
  `reason` varchar(255) DEFAULT NULL,
  `sent_at` datetime NOT NULL DEFAULT current_timestamp(),
  PRIMARY KEY (`id`),
  UNIQUE KEY `uniq_checkout_reminder_order_channel` (`order_id`,`channel`),
  KEY `idx_checkout_reminders_status` (`status`),
  KEY `idx_checkout_reminders_tenant` (`tenant_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `classroom_bookings`
--

/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8mb4 */;
CREATE TABLE `classroom_bookings` (
  `id` varchar(36) NOT NULL,
  `tenant_id` varchar(36) DEFAULT NULL,
  `classroom_id` varchar(36) NOT NULL,
  `course_id` varchar(36) DEFAULT NULL,
  `staff_id` varchar(36) DEFAULT NULL,
  `start_time` datetime NOT NULL,
  `end_time` datetime NOT NULL,
  `purpose` varchar(255) DEFAULT NULL,
  `created_by` varchar(255) DEFAULT NULL,
  `created_at` datetime NOT NULL DEFAULT current_timestamp(),
  PRIMARY KEY (`id`),
  KEY `idx_classroom_bookings_room_time` (`classroom_id`,`start_time`,`end_time`),
  KEY `idx_classroom_bookings_tenant` (`tenant_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `client_item_money`
--

/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8mb4 */;
CREATE TABLE `client_list_facts` (
  `tenant_id` varchar(64) NOT NULL,
  `subscriber_id` varchar(36) NOT NULL,
  `signature` char(32) NOT NULL,
  `sort_at` datetime DEFAULT NULL,
  `created_at` datetime DEFAULT NULL,
  `facts` longtext NOT NULL,
  `refreshed_at` datetime NOT NULL DEFAULT current_timestamp() ON UPDATE current_timestamp(),
  PRIMARY KEY (`tenant_id`,`subscriber_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE `client_item_money` (
  `tenant_id` varchar(64) NOT NULL,
  `subscriber_id` varchar(36) NOT NULL,
  `item_key` varchar(190) NOT NULL COMMENT 'A course id, or bundle:<id> for a track.',
  `agreed_price` decimal(14,2) DEFAULT NULL COMMENT 'The price this client agreed for the item (was crm_json.customPrices).',
  `prior_paid` decimal(14,2) DEFAULT NULL COMMENT 'Paid for the item before the system recorded payments (was crm_json.priorPaid); not revenue.',
  `updated_at` datetime NOT NULL DEFAULT current_timestamp() ON UPDATE current_timestamp(),
  PRIMARY KEY (`tenant_id`,`subscriber_id`,`item_key`),
  KEY `idx_item_money_item` (`tenant_id`,`item_key`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `client_merge_audit`
--

/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8mb4 */;
CREATE TABLE `client_merge_audit` (
  `id` varchar(36) NOT NULL,
  `tenant_id` varchar(64) NOT NULL,
  `keep_id` varchar(36) NOT NULL,
  `merged_id` varchar(36) NOT NULL,
  `actor` varchar(255) DEFAULT NULL,
  `reason` varchar(300) DEFAULT NULL,
  `snapshot_json` longtext NOT NULL,
  `created_at` datetime NOT NULL DEFAULT current_timestamp(),
  `reverted_at` datetime DEFAULT NULL,
  `reverted_by` varchar(255) DEFAULT NULL,
  PRIMARY KEY (`id`),
  KEY `idx_client_merge_keep` (`tenant_id`,`keep_id`,`created_at`),
  KEY `idx_client_merge_merged` (`tenant_id`,`merged_id`,`created_at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `official_holidays`
--

/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8mb4 */;
CREATE TABLE `official_holidays` (
  `id` varchar(36) NOT NULL,
  `tenant_id` varchar(64) NOT NULL,
  `kind` varchar(20) NOT NULL,
  `first_day` date NOT NULL,
  `created_by` varchar(255) DEFAULT NULL,
  `created_at` datetime NOT NULL DEFAULT current_timestamp(),
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_official_holiday` (`tenant_id`,`kind`,`first_day`),
  KEY `idx_official_holidays_day` (`tenant_id`,`first_day`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `staff_leave_days_entered`
--

/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8mb4 */;
CREATE TABLE `staff_leave_days_entered` (
  `id` varchar(36) NOT NULL,
  `tenant_id` varchar(64) NOT NULL,
  `staff_id` varchar(36) NOT NULL,
  `year` smallint(5) unsigned NOT NULL,
  `days` decimal(5,1) NOT NULL DEFAULT 0.0,
  `note` varchar(255) DEFAULT NULL,
  `updated_by` varchar(255) DEFAULT NULL,
  `updated_at` datetime NOT NULL DEFAULT current_timestamp() ON UPDATE current_timestamp(),
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_leave_days_entered` (`tenant_id`,`staff_id`,`year`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `client_code_counter`
--

/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8mb4 */;
CREATE TABLE `client_code_counter` (
  `id` int(11) NOT NULL AUTO_INCREMENT,
  `tenant_id` varchar(64) DEFAULT NULL,
  `next_value` int(11) DEFAULT 10001,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_client_code_counter_tenant` (`tenant_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `cohort_members`
--

/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8mb4 */;
CREATE TABLE `cohort_members` (
  `id` varchar(36) NOT NULL,
  `tenant_id` varchar(64) NOT NULL,
  `cohort_id` varchar(36) NOT NULL,
  `subscriber_id` varchar(36) NOT NULL,
  `status` varchar(24) NOT NULL DEFAULT 'active',
  `enrolled_at` datetime NOT NULL DEFAULT current_timestamp(),
  `removed_at` datetime DEFAULT NULL,
  `created_by` varchar(255) DEFAULT NULL,
  `created_at` datetime NOT NULL DEFAULT current_timestamp(),
  `updated_at` datetime NOT NULL DEFAULT current_timestamp() ON UPDATE current_timestamp(),
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_cohort_member` (`tenant_id`,`cohort_id`,`subscriber_id`),
  KEY `idx_cohort_members_subscriber` (`tenant_id`,`subscriber_id`,`status`),
  KEY `fk_cohort_member_cohort` (`cohort_id`),
  KEY `fk_cohort_member_subscriber` (`subscriber_id`),
  CONSTRAINT `fk_cohort_member_cohort` FOREIGN KEY (`cohort_id`) REFERENCES `course_cohorts` (`id`) ON DELETE CASCADE,
  CONSTRAINT `fk_cohort_member_subscriber` FOREIGN KEY (`subscriber_id`) REFERENCES `subscribers` (`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `commission_rules`
--

/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8mb4 */;
CREATE TABLE `commission_rules` (
  `id` varchar(36) NOT NULL DEFAULT (uuid()),
  `name` varchar(255) NOT NULL,
  `staff_id` varchar(36) DEFAULT NULL,
  `apply_to_roles` longtext DEFAULT NULL CHECK (json_valid(`apply_to_roles`)),
  `calc_type` enum('PERCENTAGE','FIXED_PER_SALE','TIERED','TARGET_BONUS') NOT NULL DEFAULT 'PERCENTAGE',
  `percentage_value` decimal(5,2) DEFAULT NULL,
  `tiers_json` longtext DEFAULT NULL CHECK (json_valid(`tiers_json`)),
  `target_amount` decimal(10,2) DEFAULT NULL,
  `bonus_value` decimal(10,2) DEFAULT NULL,
  `bonus_type` enum('FIXED','PERCENTAGE') DEFAULT NULL,
  `applies_to` enum('PAYMENT','COURSE_ONLY','CONSULTATION_ONLY','ENROLLMENT') NOT NULL DEFAULT 'PAYMENT',
  `min_payment` decimal(10,2) DEFAULT NULL,
  `currency` enum('EGP','SAR','USD') NOT NULL DEFAULT 'EGP',
  `priority` int(11) NOT NULL DEFAULT 1,
  `stackable` tinyint(1) NOT NULL DEFAULT 0,
  `effective_from` date NOT NULL DEFAULT (curdate()),
  `effective_to` date DEFAULT NULL,
  `is_active` tinyint(1) NOT NULL DEFAULT 1,
  `created_by` varchar(36) DEFAULT NULL,
  `created_at` datetime NOT NULL DEFAULT current_timestamp(),
  `tenant_id` varchar(64) NOT NULL DEFAULT 'tenant-default',
  PRIMARY KEY (`id`),
  KEY `idx_crules_staff` (`staff_id`),
  KEY `idx_crules_active` (`is_active`),
  KEY `idx_commission_rules_tenant` (`tenant_id`,`is_active`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `communications`
--

/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8mb4 */;
CREATE TABLE `communications` (
  `id` varchar(36) NOT NULL DEFAULT (uuid()),
  `tenant_id` varchar(64) NOT NULL DEFAULT 'tenant-default',
  `lead_id` varchar(36) DEFAULT NULL,
  `subscriber_id` varchar(36) DEFAULT NULL,
  `type` enum('CALL','WHATSAPP','EMAIL','MEETING','NOTE','PAYMENT_FOLLOWUP','NEW_COURSE_SALE','CERTIFICATE','MESSENGER','INSTAGRAM') NOT NULL,
  `date` datetime NOT NULL,
  `notes` text NOT NULL,
  `outcome` text DEFAULT NULL,
  `next_follow_up` datetime DEFAULT NULL,
  `staff_id` varchar(36) DEFAULT NULL,
  `created_at` datetime NOT NULL DEFAULT current_timestamp(),
  `direction` enum('OUT','IN') NOT NULL DEFAULT 'OUT' COMMENT 'IN = received from the customer via the WhatsApp webhook',
  `provider_message_id` varchar(128) DEFAULT NULL COMMENT 'Provider id of the inbound message — the idempotency key',
  `channel_id` varchar(36) DEFAULT NULL COMMENT 'messaging_channels.id the message arrived on or was sent from',
  `thread_id` varchar(36) DEFAULT NULL,
  `delivery_status` varchar(16) DEFAULT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_comm_tenant_provider_msg` (`tenant_id`,`provider_message_id`),
  KEY `idx_comm_thread_date` (`thread_id`,`date`),
  KEY `idx_comm_lead` (`lead_id`),
  KEY `idx_comm_subscriber` (`subscriber_id`),
  KEY `idx_comm_tenant_lead_date` (`tenant_id`,`lead_id`,`date`),
  KEY `idx_comm_tenant_subscriber_date` (`tenant_id`,`subscriber_id`,`date`),
  KEY `idx_comm_tenant_direction_date` (`tenant_id`,`direction`,`date`),
  KEY `idx_comm_tenant_staff_date` (`tenant_id`,`staff_id`,`date`),
  CONSTRAINT `fk_comm_lead` FOREIGN KEY (`lead_id`) REFERENCES `leads` (`id`) ON DELETE SET NULL,
  CONSTRAINT `fk_comm_subscriber` FOREIGN KEY (`subscriber_id`) REFERENCES `subscribers` (`id`) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `community_quiz_attempts`
--

/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8mb4 */;
CREATE TABLE `community_quiz_attempts` (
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
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `community_quizzes`
--

/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8mb4 */;
CREATE TABLE `community_quizzes` (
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
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `community_events`
--

/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8mb4 */;
CREATE TABLE `community_events` (
  `id` varchar(100) NOT NULL,
  `title` varchar(500) DEFAULT NULL,
  `category` varchar(100) DEFAULT NULL,
  `description` text DEFAULT NULL,
  `image_url` text DEFAULT NULL,
  `event_date` varchar(100) DEFAULT NULL,
  `date_label` varchar(200) DEFAULT NULL,
  `location_name` varchar(300) DEFAULT NULL,
  `registration_url` text DEFAULT NULL,
  `is_online` tinyint(1) DEFAULT 0,
  `tags` text DEFAULT NULL,
  `created_at` varchar(50) DEFAULT NULL,
  `tenant_id` varchar(64) NOT NULL DEFAULT 'tenant-default',
  `speaker` varchar(200) DEFAULT NULL,
  `event_type` varchar(100) DEFAULT NULL,
  `platform` varchar(100) DEFAULT NULL,
  `slug` varchar(160) DEFAULT NULL,
  `content` mediumtext DEFAULT NULL,
  `speaker_ids` text DEFAULT NULL,
  `event_time` varchar(5) DEFAULT NULL,
  `previous_slug` varchar(160) DEFAULT NULL,
  PRIMARY KEY (`id`),
  KEY `idx_community_events_tenant_created` (`tenant_id`,`created_at`),
  UNIQUE KEY `uq_community_events_slug` (`tenant_id`,`slug`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `community_library`
--

/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8mb4 */;
CREATE TABLE `community_library` (
  `id` varchar(100) NOT NULL,
  `title` varchar(500) DEFAULT NULL,
  `category` varchar(100) DEFAULT NULL,
  `description` text DEFAULT NULL,
  `file_url` text DEFAULT NULL,
  `thumbnail` text DEFAULT NULL,
  `file_type` varchar(50) DEFAULT NULL,
  `tags` text DEFAULT NULL,
  `created_at` varchar(50) DEFAULT NULL,
  `tenant_id` varchar(64) NOT NULL DEFAULT 'tenant-default',
  `file_size` varchar(50) DEFAULT NULL,
  PRIMARY KEY (`id`),
  KEY `idx_community_library_tenant_created` (`tenant_id`,`created_at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `community_post_comments`
--

/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8mb4 */;
CREATE TABLE `community_post_comments` (
  `id` varchar(100) NOT NULL,
  `tenant_id` varchar(64) NOT NULL,
  `post_id` varchar(100) NOT NULL,
  `subscriber_id` varchar(100) NOT NULL,
  `author` varchar(200) NOT NULL,
  `body` varchar(2000) NOT NULL,
  `created_at` datetime NOT NULL DEFAULT current_timestamp(),
  PRIMARY KEY (`id`),
  KEY `idx_community_comments_post` (`tenant_id`,`post_id`,`created_at`),
  KEY `idx_community_comments_subscriber` (`tenant_id`,`subscriber_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `community_post_likes`
--

/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8mb4 */;
CREATE TABLE `community_post_likes` (
  `tenant_id` varchar(64) NOT NULL,
  `post_id` varchar(100) NOT NULL,
  `subscriber_id` varchar(100) NOT NULL,
  `created_at` datetime NOT NULL DEFAULT current_timestamp(),
  PRIMARY KEY (`tenant_id`,`post_id`,`subscriber_id`),
  KEY `idx_community_likes_post` (`tenant_id`,`post_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `community_posts`
--

/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8mb4 */;
CREATE TABLE `community_posts` (
  `id` varchar(100) NOT NULL,
  `title` varchar(500) DEFAULT NULL,
  `category` varchar(100) DEFAULT NULL,
  `body` longtext DEFAULT NULL,
  `author` varchar(200) DEFAULT NULL,
  `image_url` text DEFAULT NULL,
  `tags` text DEFAULT NULL,
  `featured` tinyint(1) DEFAULT 0,
  `pinned` tinyint(1) DEFAULT 0,
  `likes` int(11) DEFAULT 0,
  `created_at` varchar(50) DEFAULT NULL,
  `status` varchar(20) NOT NULL DEFAULT 'approved',
  `author_role` varchar(80) DEFAULT NULL,
  `subscriber_id` varchar(64) DEFAULT NULL,
  `tenant_id` varchar(64) NOT NULL DEFAULT 'tenant-default',
  `staff_id` varchar(36) DEFAULT NULL,
  PRIMARY KEY (`id`),
  KEY `idx_community_posts_tenant_status_created` (`tenant_id`,`status`,`created_at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `community_videos`
--

/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8mb4 */;
CREATE TABLE `community_videos` (
  `id` varchar(100) NOT NULL,
  `title` varchar(500) DEFAULT NULL,
  `category` varchar(100) DEFAULT NULL,
  `description` text DEFAULT NULL,
  `video_url` text DEFAULT NULL,
  `thumbnail` text DEFAULT NULL,
  `duration` varchar(50) DEFAULT NULL,
  `tags` text DEFAULT NULL,
  `created_at` varchar(50) DEFAULT NULL,
  `tenant_id` varchar(64) NOT NULL DEFAULT 'tenant-default',
  `views_label` varchar(50) DEFAULT NULL,
  PRIMARY KEY (`id`),
  KEY `idx_community_videos_tenant_created` (`tenant_id`,`created_at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `connector_events`
--

/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8mb4 */;
CREATE TABLE `connector_events` (
  `id` varchar(36) NOT NULL,
  `tenant_id` varchar(64) NOT NULL,
  `provider` varchar(40) NOT NULL,
  `external_event_id` varchar(191) NOT NULL,
  `payload_json` longtext CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL CHECK (json_valid(`payload_json`)),
  `status` enum('pending','processing','processed','failed','dead') NOT NULL DEFAULT 'pending',
  `attempts` int(11) NOT NULL DEFAULT 0,
  `next_attempt_at` datetime NOT NULL DEFAULT current_timestamp(),
  `locked_at` datetime DEFAULT NULL,
  `locked_by` varchar(100) DEFAULT NULL,
  `last_error` varchar(2000) DEFAULT NULL,
  `received_at` datetime NOT NULL DEFAULT current_timestamp(),
  `processed_at` datetime DEFAULT NULL,
  `updated_at` datetime NOT NULL DEFAULT current_timestamp() ON UPDATE current_timestamp(),
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_connector_external_event` (`tenant_id`,`provider`,`external_event_id`),
  KEY `idx_connector_event_due` (`status`,`next_attempt_at`),
  KEY `idx_connector_event_health` (`tenant_id`,`provider`,`status`,`received_at`),
  KEY `idx_connector_event_prune` (`status`,`received_at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `consultations`
--

/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8mb4 */;
CREATE TABLE `consultations` (
  `id` varchar(36) NOT NULL DEFAULT (uuid()),
  `client_name` varchar(255) NOT NULL,
  `client_email` varchar(255) DEFAULT NULL,
  `client_phone` varchar(50) DEFAULT NULL,
  `therapist_id` varchar(36) DEFAULT NULL,
  `session_type` enum('INDIVIDUAL','COUPLE','FAMILY') NOT NULL DEFAULT 'INDIVIDUAL',
  `session_date` datetime NOT NULL,
  `slot_id` varchar(36) DEFAULT NULL,
  `timezone` varchar(100) DEFAULT NULL,
  `status` enum('PENDING','CONFIRMED','COMPLETED','CANCELLED') NOT NULL DEFAULT 'PENDING',
  `notes` text NOT NULL DEFAULT (''),
  `amount` decimal(12,2) DEFAULT NULL,
  `currency` enum('EGP','SAR','USD') DEFAULT NULL,
  `session_duration_minutes` int(11) DEFAULT NULL,
  `meeting_link` text DEFAULT NULL,
  `subscriber_id` varchar(36) DEFAULT NULL,
  `assigned_staff_id` varchar(36) DEFAULT NULL,
  `created_at` datetime NOT NULL DEFAULT current_timestamp(),
  `updated_at` datetime NOT NULL DEFAULT current_timestamp() ON UPDATE current_timestamp(),
  `tenant_id` varchar(64) NOT NULL DEFAULT 'tenant-default',
  `branch_id` varchar(36) NOT NULL DEFAULT 'branch-other',
  `deleted_at` timestamp NULL DEFAULT NULL,
  `order_id` varchar(64) DEFAULT NULL,
  `paid_at` datetime DEFAULT NULL,
  `source` varchar(30) DEFAULT NULL,
  `host_link` text DEFAULT NULL,
  `meeting_id` varchar(191) DEFAULT NULL,
  `meeting_provider` varchar(20) DEFAULT NULL,
  PRIMARY KEY (`id`),
  KEY `idx_consultations_order` (`tenant_id`,`order_id`),
  KEY `idx_consult_therapist` (`therapist_id`),
  KEY `idx_consult_email` (`client_email`),
  KEY `idx_consult_session_date` (`session_date`),
  KEY `fk_consult_subscriber` (`subscriber_id`),
  KEY `idx_consult_assigned_staff` (`assigned_staff_id`),
  KEY `idx_consultations_tenant` (`tenant_id`),
  KEY `idx_consultations_deleted` (`deleted_at`),
  KEY `idx_consultations_status` (`status`),
  KEY `idx_consultations_tenant_branch` (`tenant_id`,`branch_id`),
  CONSTRAINT `fk_consult_subscriber` FOREIGN KEY (`subscriber_id`) REFERENCES `subscribers` (`id`) ON DELETE SET NULL,
  CONSTRAINT `fk_consult_therapist` FOREIGN KEY (`therapist_id`) REFERENCES `therapists` (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `contact_messages`
--

/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8mb4 */;
CREATE TABLE `contact_messages` (
  `id` varchar(36) NOT NULL DEFAULT (uuid()),
  `name` varchar(255) NOT NULL,
  `email` varchar(255) DEFAULT NULL,
  `phone` varchar(50) NOT NULL,
  `subject` varchar(500) DEFAULT NULL,
  `message` text NOT NULL,
  `status` enum('NEW','READ','REPLIED') NOT NULL DEFAULT 'NEW',
  `admin_note` text DEFAULT NULL,
  `created_at` datetime NOT NULL DEFAULT current_timestamp(),
  `tenant_id` varchar(36) DEFAULT 'tenant-default',
  `branch_id` varchar(36) DEFAULT NULL,
  `converted_ticket_id` varchar(36) DEFAULT NULL,
  `priority` varchar(50) DEFAULT 'medium',
  PRIMARY KEY (`id`),
  KEY `idx_contact_messages_tenant_created` (`tenant_id`,`created_at`),
  KEY `idx_contact_messages_tenant_status` (`tenant_id`,`status`,`created_at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `course_chapters`
--

/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8mb4 */;
CREATE TABLE `course_chapters` (
  `id` varchar(36) NOT NULL DEFAULT (uuid()),
  `course_id` varchar(36) NOT NULL,
  `title` varchar(500) NOT NULL,
  `sort_order` int(11) NOT NULL DEFAULT 0,
  PRIMARY KEY (`id`),
  KEY `idx_chapters_course` (`course_id`),
  CONSTRAINT `fk_chapters_course` FOREIGN KEY (`course_id`) REFERENCES `courses` (`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `course_cohorts`
--

/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8mb4 */;
CREATE TABLE `course_cohorts` (
  `id` varchar(36) NOT NULL,
  `tenant_id` varchar(64) NOT NULL,
  `course_id` varchar(36) NOT NULL,
  `title` varchar(255) NOT NULL,
  `starts_at` datetime DEFAULT NULL,
  `ends_at` datetime DEFAULT NULL,
  `max_students` int(10) unsigned DEFAULT NULL,
  `status` varchar(24) NOT NULL DEFAULT 'draft',
  `created_by` varchar(255) DEFAULT NULL,
  `created_at` datetime NOT NULL DEFAULT current_timestamp(),
  `updated_at` datetime NOT NULL DEFAULT current_timestamp() ON UPDATE current_timestamp(),
  PRIMARY KEY (`id`),
  KEY `idx_course_cohorts_course` (`tenant_id`,`course_id`,`status`,`starts_at`),
  KEY `fk_course_cohort_course` (`course_id`),
  CONSTRAINT `fk_course_cohort_course` FOREIGN KEY (`course_id`) REFERENCES `courses` (`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `course_completions`
--

/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8mb4 */;
CREATE TABLE `course_completions` (
  `id` varchar(36) NOT NULL DEFAULT (uuid()),
  `subscriber_id` varchar(36) NOT NULL,
  `course_id` varchar(36) NOT NULL,
  `certificate_code` varchar(50) NOT NULL,
  `completed_at` datetime NOT NULL DEFAULT current_timestamp(),
  `delivery_status` varchar(20) NOT NULL DEFAULT 'READY',
  `delivery_updated_at` datetime DEFAULT NULL,
  `delivery_updated_by` varchar(255) DEFAULT NULL,
  `downloaded_at` datetime DEFAULT NULL,
  `download_count` int(11) NOT NULL DEFAULT 0,
  `cert_name_en` varchar(160) DEFAULT NULL,
  `cert_course_en` varchar(255) DEFAULT NULL,
  `cert_duration` varchar(80) DEFAULT NULL,
  `cert_start_date` date DEFAULT NULL,
  `cert_end_date` date DEFAULT NULL,
  `cert_trainer` varchar(160) DEFAULT NULL,
  `status` varchar(24) NOT NULL DEFAULT 'active',
  `version` int(11) NOT NULL DEFAULT 1,
  `revoked_at` datetime DEFAULT NULL,
  `revoked_by` varchar(255) DEFAULT NULL,
  `revoke_reason` varchar(500) DEFAULT NULL,
  `reissued_at` datetime DEFAULT NULL,
  `reissued_by` varchar(255) DEFAULT NULL,
  `tenant_id` varchar(36) NOT NULL DEFAULT 'tenant-default',
  `item_title` varchar(500) DEFAULT NULL COMMENT 'the deleted course or track title, kept when the admin chose to keep the name',
  `item_title_en` varchar(500) DEFAULT NULL,
  `item_hours` double DEFAULT NULL,
  `item_is_track` tinyint(1) DEFAULT NULL,
  `printed_at` datetime DEFAULT NULL,
  `printed_by` varchar(255) DEFAULT NULL,
  `print_count` int(11) NOT NULL DEFAULT 0,
  `deleted_at` datetime DEFAULT NULL,
  `deleted_by` varchar(255) DEFAULT NULL,
  `shipping_address` text DEFAULT NULL,
  `shipping_governorate` varchar(40) DEFAULT NULL,
  `shipped_at` date DEFAULT NULL,
  `delivered_at` datetime DEFAULT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_course_comp` (`subscriber_id`,`course_id`),
  UNIQUE KEY `uq_cert_code` (`certificate_code`),
  KEY `idx_coursecomp_sub` (`subscriber_id`),
  KEY `fk_coursecomp_crs` (`course_id`),
  KEY `idx_completions_subscriber` (`subscriber_id`),
  KEY `idx_course_completions_tenant` (`tenant_id`,`subscriber_id`),
  KEY `idx_course_completions_tenant_status` (`tenant_id`,`status`,`completed_at`),
  CONSTRAINT `fk_coursecomp_sub` FOREIGN KEY (`subscriber_id`) REFERENCES `subscribers` (`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `course_lectures`
--

/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8mb4 */;
CREATE TABLE `course_lectures` (
  `id` varchar(36) NOT NULL DEFAULT (uuid()),
  `course_id` varchar(36) NOT NULL,
  `chapter_id` varchar(36) DEFAULT NULL,
  `title` varchar(500) NOT NULL,
  `lecture_type` enum('RECORDED','LIVE') NOT NULL,
  `video_url` text NOT NULL,
  `hls_url` text DEFAULT NULL,
  `duration` varchar(50) NOT NULL DEFAULT '',
  `duration_seconds` int(11) DEFAULT NULL,
  `is_preview` tinyint(1) NOT NULL DEFAULT 0,
  `thumbnail` text DEFAULT NULL,
  `sort_order` int(11) NOT NULL DEFAULT 0,
  `view_count` int(11) NOT NULL DEFAULT 0,
  `description` text DEFAULT NULL,
  `is_published` tinyint(1) NOT NULL DEFAULT 1,
  `drip_unlock_days` int(11) NOT NULL DEFAULT 0,
  PRIMARY KEY (`id`),
  KEY `idx_lectures_course` (`course_id`),
  KEY `idx_lectures_chapter` (`chapter_id`),
  CONSTRAINT `fk_lectures_chapter` FOREIGN KEY (`chapter_id`) REFERENCES `course_chapters` (`id`) ON DELETE SET NULL,
  CONSTRAINT `fk_lectures_course` FOREIGN KEY (`course_id`) REFERENCES `courses` (`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `course_documents`
--

/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8mb4 */;
CREATE TABLE `course_documents` (
  `id` varchar(36) NOT NULL,
  `tenant_id` varchar(64) NOT NULL DEFAULT 'tenant-default',
  `course_id` varchar(36) NOT NULL,
  `tier` enum('FREE','FIRST_PAYMENT','EIGHTY_PERCENT') NOT NULL,
  `title` varchar(300) NOT NULL,
  `original_name` varchar(300) NOT NULL,
  `stored_name` varchar(120) NOT NULL,
  `drive_file_id` varchar(128) DEFAULT NULL,
  `size_bytes` bigint(20) NOT NULL,
  `original_bytes` bigint(20) DEFAULT NULL,
  `sha256` char(64) NOT NULL,
  `uploaded_by` varchar(64) DEFAULT NULL,
  `created_at` datetime NOT NULL DEFAULT current_timestamp(),
  `updated_at` datetime NOT NULL DEFAULT current_timestamp() ON UPDATE current_timestamp(),
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_course_documents_tier` (`tenant_id`,`course_id`,`tier`),
  KEY `idx_course_documents_course` (`course_id`),
  CONSTRAINT `fk_course_documents_course` FOREIGN KEY (`course_id`) REFERENCES `courses` (`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `course_materials`
--

/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8mb4 */;
CREATE TABLE `course_materials` (
  `id` varchar(36) NOT NULL DEFAULT (uuid()),
  `course_id` varchar(36) NOT NULL,
  `title` varchar(500) NOT NULL,
  `url` text NOT NULL,
  `access_level` enum('PARTIAL','FULL') NOT NULL,
  `sort_order` int(11) NOT NULL DEFAULT 0,
  PRIMARY KEY (`id`),
  KEY `idx_materials_course` (`course_id`),
  CONSTRAINT `fk_materials_course` FOREIGN KEY (`course_id`) REFERENCES `courses` (`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `course_quizzes`
--

/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8mb4 */;
CREATE TABLE `course_quizzes` (
  `id` varchar(36) NOT NULL DEFAULT (uuid()),
  `course_id` varchar(36) NOT NULL,
  `title` varchar(500) NOT NULL,
  `questions_json` longtext NOT NULL,
  `passing_score` double NOT NULL DEFAULT 70,
  `required_for_completion` tinyint(1) NOT NULL DEFAULT 1,
  `generated_by_ai` tinyint(1) NOT NULL DEFAULT 0,
  `source_material` text DEFAULT NULL,
  `created_at` datetime NOT NULL DEFAULT current_timestamp(),
  `updated_at` datetime NOT NULL DEFAULT current_timestamp() ON UPDATE current_timestamp(),
  `tenant_id` varchar(36) NOT NULL DEFAULT 'tenant-default',
  PRIMARY KEY (`id`),
  KEY `idx_quizzes_course` (`course_id`),
  KEY `idx_course_quizzes_tenant` (`tenant_id`,`course_id`),
  CONSTRAINT `fk_quizzes_course` FOREIGN KEY (`course_id`) REFERENCES `courses` (`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `course_ratings`
--

/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8mb4 */;
CREATE TABLE `course_ratings` (
  `id` varchar(36) NOT NULL,
  `course_id` varchar(36) NOT NULL,
  `subscriber_id` varchar(36) NOT NULL,
  `rating` tinyint(4) NOT NULL CHECK (`rating` between 1 and 5),
  `comment` text DEFAULT NULL,
  `created_at` datetime NOT NULL DEFAULT current_timestamp(),
  `tenant_id` varchar(36) NOT NULL DEFAULT 'tenant-default',
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_rating` (`course_id`,`subscriber_id`),
  KEY `idx_cr_course` (`course_id`),
  KEY `idx_cr_subscriber` (`subscriber_id`),
  KEY `idx_course_ratings_tenant` (`tenant_id`,`course_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `course_waitlist`
--

/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8mb4 */;
CREATE TABLE `course_waitlist` (
  `id` varchar(36) NOT NULL DEFAULT (uuid()),
  `tenant_id` varchar(64) NOT NULL DEFAULT 'tenant-default',
  `course_id` varchar(36) NOT NULL,
  `subscriber_id` varchar(36) DEFAULT NULL,
  `name` varchar(200) DEFAULT NULL,
  `email` varchar(200) DEFAULT NULL,
  `phone` varchar(50) DEFAULT NULL,
  `position` int(10) unsigned NOT NULL DEFAULT 0,
  `status` enum('waiting','notified','enrolled','cancelled') NOT NULL DEFAULT 'waiting',
  `notified_at` datetime DEFAULT NULL,
  `created_at` datetime NOT NULL DEFAULT current_timestamp(),
  PRIMARY KEY (`id`),
  KEY `idx_wl_course` (`course_id`,`status`),
  KEY `idx_wl_sub` (`subscriber_id`),
  KEY `idx_course_waitlist_tenant` (`tenant_id`,`course_id`,`status`,`position`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `courses`
--

/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8mb4 */;
CREATE TABLE `courses` (
  `id` varchar(36) NOT NULL DEFAULT (uuid()),
  `course_code` varchar(50) DEFAULT NULL,
  `slug` varchar(255) DEFAULT NULL,
  `title` varchar(500) NOT NULL,
  `title_en` varchar(500) DEFAULT NULL,
  `title_ar` varchar(500) DEFAULT NULL,
  `description` text NOT NULL,
  `short_description` text NOT NULL,
  `instructor` varchar(255) NOT NULL,
  `instructor_id` varchar(36) DEFAULT NULL,
  `thumbnail` text NOT NULL,
  `category` enum('THERAPY','DIAGNOSIS','CHILD','GENERAL') NOT NULL,
  `type` enum('RECORDED','LIVE','MIX') NOT NULL,
  `price_egp` decimal(12,2) NOT NULL DEFAULT 0.00,
  `price_sar` decimal(12,2) NOT NULL DEFAULT 0.00,
  `price_usd` decimal(12,2) NOT NULL DEFAULT 0.00,
  `orig_price_egp` decimal(12,2) NOT NULL DEFAULT 0.00,
  `orig_price_sar` decimal(12,2) NOT NULL DEFAULT 0.00,
  `orig_price_usd` decimal(12,2) NOT NULL DEFAULT 0.00,
  `rating` double NOT NULL DEFAULT 0,
  `students` int(11) NOT NULL DEFAULT 0,
  `duration` varchar(100) NOT NULL DEFAULT '',
  `level` varchar(100) NOT NULL DEFAULT '',
  `hours` double DEFAULT NULL,
  `promo_video_url` text DEFAULT NULL,
  `live_session_url` text DEFAULT NULL,
  `certificate_template_url` text DEFAULT NULL,
  `certificate_template_name` varchar(255) DEFAULT NULL,
  `is_published` tinyint(1) NOT NULL DEFAULT 0,
  `sort_order` int(11) NOT NULL DEFAULT 0,
  `seo_title` varchar(255) DEFAULT NULL,
  `seo_description` varchar(500) DEFAULT NULL,
  `seo_keywords` varchar(500) DEFAULT NULL,
  `preview_video_url` text DEFAULT NULL,
  `drip_days` int(11) DEFAULT NULL,
  `modules_json` longtext DEFAULT NULL,
  `gallery_images_json` longtext DEFAULT NULL,
  `details_content_json` longtext DEFAULT NULL,
  `course_modules_json` longtext DEFAULT NULL,
  `created_at` datetime NOT NULL DEFAULT current_timestamp(),
  `updated_at` datetime NOT NULL DEFAULT current_timestamp() ON UPDATE current_timestamp(),
  `tenant_id` varchar(64) NOT NULL DEFAULT 'tenant-default',
  `deleted_at` timestamp NULL DEFAULT NULL,
  `max_students` int(10) unsigned DEFAULT NULL COMMENT 'NULL = unlimited',
  `access_months` int(11) DEFAULT NULL COMMENT 'How many months of access a new enrolment gets. NULL = unlimited.',
  `booking_bonuses_json` longtext DEFAULT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_courses_tenant_slug` (`tenant_id`,`slug`),
  KEY `idx_courses_published` (`is_published`,`sort_order`),
  KEY `idx_courses_tenant` (`tenant_id`),
  KEY `idx_courses_deleted` (`deleted_at`),
  KEY `idx_courses_instructor` (`tenant_id`,`instructor_id`,`deleted_at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `crm_assignment_members`
--

/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8mb4 */;
CREATE TABLE `crm_assignment_members` (
  `id` varchar(36) NOT NULL,
  `tenant_id` varchar(64) NOT NULL,
  `staff_id` varchar(36) NOT NULL,
  `branch_key` varchar(64) NOT NULL DEFAULT '*',
  `team_key` varchar(64) NOT NULL DEFAULT 'sales',
  `weight` decimal(8,2) NOT NULL DEFAULT 1.00,
  `max_open_leads` int(11) DEFAULT NULL,
  `is_available` tinyint(1) NOT NULL DEFAULT 1,
  `last_assigned_at` datetime(3) DEFAULT NULL,
  `created_at` datetime NOT NULL DEFAULT current_timestamp(),
  `updated_at` datetime NOT NULL DEFAULT current_timestamp() ON UPDATE current_timestamp(),
  `intake_limit` int(11) DEFAULT NULL COMMENT 'Max leads assigned per intake_period. NULL = no rate cap.',
  `intake_period` enum('day','fortnight','month') NOT NULL DEFAULT 'day' COMMENT 'Window intake_limit is counted over.',
  `course_ids_json` text DEFAULT NULL COMMENT 'Courses/tracks this rep receives. NULL = all.',
  `sources_json` text DEFAULT NULL COMMENT 'Lead sources this rep receives. NULL = all.',
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_crm_assignment_scope` (`tenant_id`,`staff_id`,`branch_key`,`team_key`),
  KEY `idx_crm_assignment_pick` (`tenant_id`,`team_key`,`branch_key`,`is_available`,`last_assigned_at`),
  KEY `fk_crm_assignment_staff` (`staff_id`),
  CONSTRAINT `fk_crm_assignment_staff` FOREIGN KEY (`staff_id`) REFERENCES `staff` (`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `crm_coaching_reviews`
--

/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8mb4 */;
CREATE TABLE `crm_coaching_reviews` (
  `id` varchar(36) NOT NULL,
  `tenant_id` varchar(64) NOT NULL,
  `communication_id` varchar(36) NOT NULL,
  `evidence_id` varchar(36) NOT NULL,
  `staff_id` varchar(36) NOT NULL,
  `reviewer_id` varchar(200) NOT NULL,
  `discovery_score` tinyint(3) unsigned NOT NULL,
  `empathy_score` tinyint(3) unsigned NOT NULL,
  `accuracy_score` tinyint(3) unsigned NOT NULL,
  `next_step_score` tinyint(3) unsigned NOT NULL,
  `total_score` decimal(5,2) NOT NULL,
  `comments` varchar(2000) DEFAULT NULL,
  `created_at` datetime NOT NULL DEFAULT current_timestamp(),
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_crm_coaching_review` (`tenant_id`,`communication_id`,`reviewer_id`),
  KEY `idx_crm_coaching_staff` (`tenant_id`,`staff_id`,`created_at`),
  KEY `fk_crm_coaching_communication` (`communication_id`),
  KEY `fk_crm_coaching_evidence` (`evidence_id`),
  CONSTRAINT `fk_crm_coaching_communication` FOREIGN KEY (`communication_id`) REFERENCES `communications` (`id`),
  CONSTRAINT `fk_crm_coaching_evidence` FOREIGN KEY (`evidence_id`) REFERENCES `crm_communication_evidence` (`id`),
  CONSTRAINT `chk_crm_coaching_scores` CHECK (`discovery_score` between 0 and 5 and `empathy_score` between 0 and 5 and `accuracy_score` between 0 and 5 and `next_step_score` between 0 and 5 and `total_score` between 0 and 100)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `crm_commissions`
--

/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8mb4 */;
CREATE TABLE `crm_commissions` (
  `id` varchar(36) NOT NULL DEFAULT (uuid()),
  `staff_id` varchar(36) NOT NULL,
  `payment_id` varchar(100) DEFAULT NULL,
  `rule_id` varchar(36) DEFAULT NULL,
  `client_id` varchar(36) DEFAULT NULL,
  `client_type` enum('SUBSCRIBER','LEAD') DEFAULT 'SUBSCRIBER',
  `payment_amount` decimal(12,2) NOT NULL,
  `commission_amount` decimal(12,2) NOT NULL,
  `calc_details` longtext DEFAULT NULL CHECK (json_valid(`calc_details`)),
  `month` tinyint(3) unsigned NOT NULL,
  `year` smallint(5) unsigned NOT NULL,
  `status` enum('PENDING','INCLUDED_IN_PAYROLL','PAID','CANCELLED') NOT NULL DEFAULT 'PENDING',
  `payroll_run_id` varchar(36) DEFAULT NULL,
  `note` text DEFAULT NULL,
  `created_at` datetime NOT NULL DEFAULT current_timestamp(),
  `tenant_id` varchar(36) DEFAULT 'tenant-default',
  `branch_id` varchar(36) NOT NULL DEFAULT 'branch-other',
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_commission_payment_staff` (`tenant_id`,`payment_id`,`staff_id`),
  KEY `idx_comm_staff` (`staff_id`),
  KEY `idx_comm_month` (`staff_id`,`year`,`month`),
  KEY `idx_comm_payment` (`payment_id`),
  KEY `idx_comm_status` (`status`),
  KEY `idx_comm_year_month_status` (`year`,`month`,`status`),
  KEY `idx_comm_client` (`client_id`),
  KEY `idx_comm_tenant_branch` (`tenant_id`,`branch_id`),
  CONSTRAINT `fk_comm_client` FOREIGN KEY (`client_id`) REFERENCES `subscribers` (`id`) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `crm_communication_evidence`
--

/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8mb4 */;
CREATE TABLE `crm_communication_evidence` (
  `id` varchar(36) NOT NULL,
  `tenant_id` varchar(64) NOT NULL,
  `communication_id` varchar(36) NOT NULL,
  `evidence_type` enum('recording','transcript','email','whatsapp','note') NOT NULL,
  `evidence_url` varchar(2000) DEFAULT NULL,
  `content_text` mediumtext DEFAULT NULL,
  `content_sha256` char(64) NOT NULL,
  `captured_by` varchar(200) NOT NULL,
  `captured_at` datetime NOT NULL DEFAULT current_timestamp(),
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_crm_communication_evidence_hash` (`tenant_id`,`communication_id`,`content_sha256`),
  KEY `idx_crm_communication_evidence` (`tenant_id`,`communication_id`,`captured_at`),
  KEY `fk_crm_evidence_communication` (`communication_id`),
  CONSTRAINT `fk_crm_evidence_communication` FOREIGN KEY (`communication_id`) REFERENCES `communications` (`id`),
  CONSTRAINT `chk_crm_evidence_content` CHECK (`evidence_url` is not null or `content_text` is not null)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `crm_forecast_submissions`
--

/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8mb4 */;
CREATE TABLE `crm_forecast_submissions` (
  `id` varchar(36) NOT NULL,
  `tenant_id` varchar(64) NOT NULL,
  `period` char(7) NOT NULL,
  `staff_id` varchar(64) NOT NULL,
  `pipeline_egp` decimal(18,2) NOT NULL DEFAULT 0.00,
  `best_case_egp` decimal(18,2) NOT NULL DEFAULT 0.00,
  `commit_egp` decimal(18,2) NOT NULL DEFAULT 0.00,
  `note` varchar(1000) DEFAULT NULL,
  `submitted_by` varchar(64) DEFAULT NULL,
  `submitted_at` datetime NOT NULL DEFAULT current_timestamp(),
  PRIMARY KEY (`id`),
  KEY `idx_crm_forecast_submission_latest` (`tenant_id`,`period`,`staff_id`,`submitted_at`),
  CONSTRAINT `chk_crm_forecast_submission_amounts` CHECK (`pipeline_egp` >= 0 and `best_case_egp` >= 0 and `commit_egp` >= 0 and `commit_egp` <= `best_case_egp` and `best_case_egp` <= `pipeline_egp`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `crm_pipeline_stages`
--

/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8mb4 */;
CREATE TABLE `crm_pipeline_stages` (
  `tenant_id` varchar(64) NOT NULL,
  `status_key` varchar(64) NOT NULL,
  `label` varchar(120) NOT NULL,
  `position` int(11) NOT NULL DEFAULT 0,
  `show_in_pipeline` tinyint(1) NOT NULL DEFAULT 1,
  `is_terminal` tinyint(1) NOT NULL DEFAULT 0,
  `allowed_next_json` longtext CHARACTER SET utf8mb4 COLLATE utf8mb4_bin DEFAULT NULL CHECK (json_valid(`allowed_next_json`)),
  `created_at` datetime NOT NULL DEFAULT current_timestamp(),
  `updated_at` datetime NOT NULL DEFAULT current_timestamp() ON UPDATE current_timestamp(),
  PRIMARY KEY (`tenant_id`,`status_key`),
  KEY `idx_crm_pipeline_order` (`tenant_id`,`show_in_pipeline`,`position`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `crm_quote_approvals`
--

/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8mb4 */;
CREATE TABLE `crm_quote_approvals` (
  `id` varchar(36) NOT NULL,
  `tenant_id` varchar(64) NOT NULL,
  `quote_id` varchar(36) NOT NULL,
  `decision` enum('requested','approved','rejected') NOT NULL,
  `actor_id` varchar(200) NOT NULL,
  `note` varchar(1000) DEFAULT NULL,
  `created_at` datetime NOT NULL DEFAULT current_timestamp(),
  PRIMARY KEY (`id`),
  KEY `idx_crm_quote_approvals` (`tenant_id`,`quote_id`,`created_at`),
  KEY `fk_crm_quote_approval_quote` (`quote_id`),
  CONSTRAINT `fk_crm_quote_approval_quote` FOREIGN KEY (`quote_id`) REFERENCES `crm_quotes` (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `crm_quote_items`
--

/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8mb4 */;
CREATE TABLE `crm_quote_items` (
  `id` varchar(36) NOT NULL,
  `tenant_id` varchar(64) NOT NULL,
  `quote_id` varchar(36) NOT NULL,
  `item_type` enum('course','bundle') NOT NULL,
  `item_id` varchar(36) NOT NULL,
  `description` varchar(500) NOT NULL,
  `quantity` decimal(10,2) NOT NULL DEFAULT 1.00,
  `unit_price` decimal(14,2) NOT NULL,
  `line_subtotal` decimal(14,2) NOT NULL,
  `catalog_snapshot` longtext CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL CHECK (json_valid(`catalog_snapshot`)),
  `sort_order` int(11) NOT NULL DEFAULT 0,
  `created_at` datetime NOT NULL DEFAULT current_timestamp(),
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_crm_quote_item` (`tenant_id`,`quote_id`,`item_type`,`item_id`),
  KEY `idx_crm_quote_items_quote` (`tenant_id`,`quote_id`,`sort_order`),
  KEY `fk_crm_quote_item_quote` (`quote_id`),
  CONSTRAINT `fk_crm_quote_item_quote` FOREIGN KEY (`quote_id`) REFERENCES `crm_quotes` (`id`),
  CONSTRAINT `chk_crm_quote_item_amounts` CHECK (`quantity` > 0 and `unit_price` >= 0 and `line_subtotal` >= 0)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `crm_quote_orders`
--

/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8mb4 */;
CREATE TABLE `crm_quote_orders` (
  `tenant_id` varchar(64) NOT NULL,
  `quote_id` varchar(36) NOT NULL,
  `quote_item_id` varchar(36) NOT NULL,
  `order_id` varchar(36) NOT NULL,
  `created_at` datetime NOT NULL DEFAULT current_timestamp(),
  PRIMARY KEY (`tenant_id`,`quote_id`,`quote_item_id`),
  UNIQUE KEY `uq_crm_quote_order` (`tenant_id`,`order_id`),
  KEY `fk_crm_quote_order_quote` (`quote_id`),
  KEY `fk_crm_quote_order_item` (`quote_item_id`),
  KEY `fk_crm_quote_order_order` (`order_id`),
  CONSTRAINT `fk_crm_quote_order_item` FOREIGN KEY (`quote_item_id`) REFERENCES `crm_quote_items` (`id`),
  CONSTRAINT `fk_crm_quote_order_order` FOREIGN KEY (`order_id`) REFERENCES `orders` (`id`),
  CONSTRAINT `fk_crm_quote_order_quote` FOREIGN KEY (`quote_id`) REFERENCES `crm_quotes` (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `crm_quotes`
--

/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8mb4 */;
CREATE TABLE `crm_quotes` (
  `id` varchar(36) NOT NULL,
  `tenant_id` varchar(64) NOT NULL,
  `quote_number` varchar(40) NOT NULL,
  `lead_id` varchar(36) NOT NULL,
  `subscriber_id` varchar(36) DEFAULT NULL,
  `currency` enum('EGP','SAR','USD') NOT NULL DEFAULT 'EGP',
  `status` enum('draft','pending_approval','approved','sent','accepted','rejected','expired','converted','cancelled') NOT NULL DEFAULT 'draft',
  `valid_until` date NOT NULL,
  `subtotal` decimal(14,2) NOT NULL DEFAULT 0.00,
  `discount_percent` decimal(5,2) NOT NULL DEFAULT 0.00,
  `discount_amount` decimal(14,2) NOT NULL DEFAULT 0.00,
  `tax_percent` decimal(5,2) NOT NULL DEFAULT 0.00,
  `tax_amount` decimal(14,2) NOT NULL DEFAULT 0.00,
  `total` decimal(14,2) NOT NULL DEFAULT 0.00,
  `approval_required` tinyint(1) NOT NULL DEFAULT 0,
  `approval_level` enum('none','manager','executive') NOT NULL DEFAULT 'none',
  `approval_policy_snapshot` longtext CHARACTER SET utf8mb4 COLLATE utf8mb4_bin DEFAULT NULL CHECK (json_valid(`approval_policy_snapshot`)),
  `notes` text DEFAULT NULL,
  `terms` text DEFAULT NULL,
  `created_by` varchar(200) NOT NULL,
  `updated_by` varchar(200) DEFAULT NULL,
  `approved_by` varchar(200) DEFAULT NULL,
  `approved_at` datetime DEFAULT NULL,
  `sent_at` datetime DEFAULT NULL,
  `accepted_at` datetime DEFAULT NULL,
  `rejected_at` datetime DEFAULT NULL,
  `converted_at` datetime DEFAULT NULL,
  `created_at` datetime NOT NULL DEFAULT current_timestamp(),
  `updated_at` datetime NOT NULL DEFAULT current_timestamp() ON UPDATE current_timestamp(),
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_crm_quote_number` (`tenant_id`,`quote_number`),
  KEY `idx_crm_quotes_lead` (`tenant_id`,`lead_id`,`created_at`),
  KEY `idx_crm_quotes_status_validity` (`tenant_id`,`status`,`valid_until`),
  KEY `idx_crm_quotes_approval_queue` (`tenant_id`,`status`,`approval_level`,`created_at`),
  CONSTRAINT `chk_crm_quote_totals` CHECK (`subtotal` >= 0 and `discount_percent` between 0 and 100 and `discount_amount` >= 0 and `tax_percent` between 0 and 100 and `tax_amount` >= 0 and `total` >= 0)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `crm_sequence_step_executions`
--

/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8mb4 */;
CREATE TABLE `crm_sequence_step_executions` (
  `id` varchar(36) NOT NULL,
  `tenant_id` varchar(36) NOT NULL,
  `enrollment_id` varchar(36) NOT NULL,
  `sequence_id` varchar(36) NOT NULL,
  `sequence_version` int(11) NOT NULL,
  `step_index` int(11) NOT NULL,
  `channel` enum('email','whatsapp','task') NOT NULL DEFAULT 'email',
  `status` enum('queued','sent','delivered','failed','skipped') NOT NULL DEFAULT 'queued',
  `due_at` datetime DEFAULT NULL,
  `dedupe_key` varchar(191) NOT NULL,
  `provider_message_id` varchar(191) DEFAULT NULL,
  `last_error` varchar(1000) DEFAULT NULL,
  `queued_at` datetime DEFAULT current_timestamp(),
  `sent_at` datetime DEFAULT NULL,
  `delivered_at` datetime DEFAULT NULL,
  `updated_at` datetime NOT NULL DEFAULT current_timestamp() ON UPDATE current_timestamp(),
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_crm_sequence_step` (`tenant_id`,`enrollment_id`,`step_index`),
  UNIQUE KEY `uq_crm_sequence_dedupe` (`dedupe_key`),
  KEY `idx_crm_sequence_execution_status` (`tenant_id`,`status`,`due_at`),
  KEY `fk_crm_sequence_execution_enrollment` (`enrollment_id`),
  CONSTRAINT `fk_crm_sequence_execution_enrollment` FOREIGN KEY (`enrollment_id`) REFERENCES `drip_enrollments` (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `daqqi_attendance_events`
--

/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8mb4 */;
CREATE TABLE `daqqi_attendance_events` (
  `id` varchar(36) NOT NULL,
  `tenant_id` varchar(64) NOT NULL,
  `round_id` varchar(36) NOT NULL,
  `subscriber_id` varchar(36) NOT NULL,
  `session_number` int(11) NOT NULL,
  `status` enum('PRESENT','ABSENT','EXCUSED') NOT NULL DEFAULT 'PRESENT',
  `source` enum('MANUAL','QR','IMPORT') NOT NULL DEFAULT 'MANUAL',
  `marked_by` varchar(36) DEFAULT NULL,
  `reason` varchar(500) DEFAULT NULL,
  `marked_at` datetime NOT NULL DEFAULT current_timestamp(),
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_daqqi_attendance_event` (`tenant_id`,`round_id`,`subscriber_id`,`session_number`),
  KEY `idx_daqqi_attendance_round_session` (`tenant_id`,`round_id`,`session_number`,`status`),
  KEY `idx_daqqi_attendance_subscriber` (`tenant_id`,`subscriber_id`,`marked_at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `daqqi_attendees`
--

/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8mb4 */;
CREATE TABLE `daqqi_attendees` (
  `round_id` varchar(36) NOT NULL,
  `subscriber_id` varchar(36) NOT NULL,
  `tenant_id` varchar(64) NOT NULL DEFAULT 'tenant-default',
  `name` varchar(255) NOT NULL,
  `phone` varchar(50) NOT NULL,
  `booked_at` datetime NOT NULL,
  `amount_paid` decimal(12,2) NOT NULL DEFAULT 0.00,
  `attended_lectures` int(11) NOT NULL DEFAULT 0,
  PRIMARY KEY (`round_id`,`subscriber_id`),
  KEY `idx_daqqi_attendees_round` (`round_id`),
  KEY `idx_daqqi_attendees_subscriber` (`subscriber_id`),
  KEY `idx_daqqi_attendees_tenant_round` (`tenant_id`,`round_id`),
  CONSTRAINT `fk_att_round` FOREIGN KEY (`round_id`) REFERENCES `daqqi_rounds` (`id`) ON DELETE CASCADE,
  CONSTRAINT `fk_att_subscriber` FOREIGN KEY (`subscriber_id`) REFERENCES `subscribers` (`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `daqqi_round_departures`
--

/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8mb4 */;
CREATE TABLE `daqqi_round_departures` (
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
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `daqqi_rounds`
--

/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8mb4 */;
CREATE TABLE `daqqi_rounds` (
  `id` varchar(36) NOT NULL DEFAULT (uuid()),
  `code` varchar(50) NOT NULL,
  `course_id` varchar(36) NOT NULL,
  `instructor_id` varchar(36) DEFAULT NULL,
  `instructor_name` varchar(255) NOT NULL,
  `reception_id` varchar(36) DEFAULT NULL,
  `reception_name` varchar(255) NOT NULL,
  `day_of_week` varchar(20) NOT NULL,
  `start_date` datetime NOT NULL,
  `time_slot` enum('MORNING','NOON','EVENING') NOT NULL,
  `status` enum('NEW','ACTIVE','FINISHED') NOT NULL DEFAULT 'NEW',
  `current_lecture` int(11) NOT NULL DEFAULT 0,
  `postponed_weeks_json` text DEFAULT NULL,
  `held_weeks_json` text DEFAULT NULL,
  `created_at` datetime NOT NULL DEFAULT current_timestamp(),
  `tenant_id` varchar(64) NOT NULL DEFAULT 'tenant-default',
  `room` varchar(60) DEFAULT NULL,
  `branch` varchar(16) NOT NULL DEFAULT 'DAQQI',
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_daqqi_rounds_tenant_code` (`tenant_id`,`code`),
  KEY `fk_daqqi_course` (`course_id`),
  KEY `fk_daqqi_reception` (`reception_id`),
  KEY `idx_daqqi_rounds_tenant` (`tenant_id`),
  KEY `idx_daqqi_rounds_created` (`created_at`,`id`),
  KEY `idx_daqqi_round_room_slot` (`tenant_id`,`room`,`day_of_week`,`time_slot`,`status`),
  KEY `idx_daqqi_rounds_branch` (`tenant_id`,`branch`,`status`),
  CONSTRAINT `fk_daqqi_course` FOREIGN KEY (`course_id`) REFERENCES `courses` (`id`),
  CONSTRAINT `fk_daqqi_reception` FOREIGN KEY (`reception_id`) REFERENCES `staff` (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `daqqi_waitlist`
--

/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8mb4 */;
CREATE TABLE `daqqi_waitlist` (
  `id` varchar(36) NOT NULL,
  `name` varchar(255) NOT NULL,
  `phone` varchar(50) NOT NULL,
  `email` varchar(255) DEFAULT NULL,
  `course_id` varchar(36) DEFAULT NULL,
  `course_name` varchar(255) DEFAULT NULL,
  `notes` text DEFAULT NULL,
  `status` enum('waiting','contacted','enrolled','converted','cancelled') DEFAULT 'waiting',
  `branch` enum('DAQQI','TAGAMOA','ONLINE_EGYPT','ONLINE_SAUDI','ONLINE_ABROAD','OTHER') DEFAULT 'DAQQI',
  `created_at` datetime DEFAULT current_timestamp(),
  `updated_at` datetime DEFAULT current_timestamp() ON UPDATE current_timestamp(),
  `tenant_id` varchar(64) NOT NULL DEFAULT 'tenant-default',
  PRIMARY KEY (`id`),
  KEY `idx_daqqi_waitlist_tenant` (`tenant_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `disciplinary_records`
--

/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8mb4 */;
CREATE TABLE `disciplinary_records` (
  `id` varchar(36) NOT NULL DEFAULT (uuid()),
  `staff_id` varchar(36) NOT NULL,
  `type` enum('warning','verbal_warning','written_warning','suspension','termination','other') DEFAULT 'warning',
  `severity` enum('low','medium','high') DEFAULT 'medium',
  `title` varchar(300) NOT NULL,
  `description` text DEFAULT NULL,
  `incident_date` date DEFAULT NULL,
  `action_taken` text DEFAULT NULL,
  `appeal_note` text DEFAULT NULL,
  `issued_by` varchar(36) DEFAULT NULL,
  `acknowledged_at` datetime DEFAULT NULL,
  `acknowledged_by` varchar(36) DEFAULT NULL,
  `status` enum('open','acknowledged','resolved','appealed') DEFAULT 'open',
  `created_at` timestamp NULL DEFAULT current_timestamp(),
  `updated_at` datetime DEFAULT NULL,
  `tenant_id` varchar(64) NOT NULL DEFAULT 'tenant-default',
  PRIMARY KEY (`id`),
  KEY `idx_disciplinary_tenant` (`tenant_id`,`staff_id`,`status`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `discount_rules`
--

/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8mb4 */;
CREATE TABLE `discount_rules` (
  `id` varchar(36) NOT NULL DEFAULT (uuid()),
  `type` enum('COURSE','BUNDLE','ALL_COURSES','THERAPIST_CONSULTATION','ALL_CONSULTATIONS') NOT NULL,
  `target_id` varchar(36) DEFAULT NULL,
  `discount_percent` decimal(5,2) NOT NULL,
  `label` varchar(255) DEFAULT NULL,
  `promo_code` varchar(100) DEFAULT NULL,
  `is_active` tinyint(1) NOT NULL DEFAULT 1,
  `expires_at` datetime DEFAULT NULL,
  `created_at` datetime NOT NULL DEFAULT current_timestamp(),
  PRIMARY KEY (`id`),
  UNIQUE KEY `idx_discounts_promo_code` (`promo_code`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `drip_campaigns`
--

/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8mb4 */;
CREATE TABLE `drip_campaigns` (
  `id` varchar(36) NOT NULL DEFAULT (uuid()),
  `name` varchar(500) NOT NULL,
  `trigger_event` varchar(255) NOT NULL DEFAULT 'subscription_created' COMMENT 'subscription_created|lead_status:interested|consultation_completed|payment_received',
  `audience` enum('subscribers','leads','all') NOT NULL DEFAULT 'subscribers',
  `status` enum('active','paused','draft') NOT NULL DEFAULT 'draft',
  `enrolled_count` int(11) NOT NULL DEFAULT 0,
  `completed_count` int(11) NOT NULL DEFAULT 0,
  `steps` longtext NOT NULL DEFAULT ('[]') CHECK (json_valid(`steps`)),
  `created_by` varchar(36) DEFAULT NULL,
  `created_at` datetime NOT NULL DEFAULT current_timestamp(),
  `updated_at` datetime NOT NULL DEFAULT current_timestamp() ON UPDATE current_timestamp(),
  `tenant_id` varchar(64) NOT NULL DEFAULT 'tenant-default',
  PRIMARY KEY (`id`),
  KEY `idx_drip_campaigns_tenant` (`tenant_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `drip_enrollments`
--

/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8mb4 */;
CREATE TABLE `drip_enrollments` (
  `id` varchar(36) NOT NULL DEFAULT (uuid()),
  `tenant_id` varchar(36) NOT NULL DEFAULT 'tenant-default',
  `sequence_id` varchar(36) NOT NULL,
  `lead_id` varchar(36) DEFAULT NULL,
  `subscriber_id` varchar(100) DEFAULT NULL,
  `email` varchar(200) NOT NULL,
  `status` enum('active','paused','completed','unenrolled','failed','unsubscribed') NOT NULL DEFAULT 'active',
  `sequence_version` int(11) NOT NULL DEFAULT 1,
  `steps_snapshot` longtext CHARACTER SET utf8mb4 COLLATE utf8mb4_bin DEFAULT NULL CHECK (json_valid(`steps_snapshot`)),
  `enrolled_by` varchar(200) DEFAULT NULL,
  `current_step` int(11) DEFAULT 0,
  `started_at` timestamp NULL DEFAULT current_timestamp(),
  `next_send_at` timestamp NULL DEFAULT NULL,
  `paused_at` datetime DEFAULT NULL,
  `pause_reason` varchar(500) DEFAULT NULL,
  `completed_at` timestamp NULL DEFAULT NULL,
  `unsubscribed_at` timestamp NULL DEFAULT NULL,
  `unenrolled_at` datetime DEFAULT NULL,
  `exit_reason` varchar(100) DEFAULT NULL,
  `last_activity_at` datetime DEFAULT NULL,
  `retry_count` int(11) NOT NULL DEFAULT 0,
  `last_error` varchar(500) DEFAULT NULL,
  `failed_at` datetime DEFAULT NULL,
  PRIMARY KEY (`id`),
  KEY `idx_drip_next` (`next_send_at`),
  KEY `idx_drip_seq` (`sequence_id`),
  KEY `idx_drip_enrollments_tenant_due` (`tenant_id`,`next_send_at`,`failed_at`),
  KEY `idx_drip_enrollments_tenant_status_due` (`tenant_id`,`status`,`next_send_at`),
  KEY `idx_drip_enrollments_tenant_lead_status` (`tenant_id`,`lead_id`,`status`),
  KEY `idx_drip_enrollments_tenant_subscriber_status` (`tenant_id`,`subscriber_id`,`status`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `drip_sequences`
--

/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8mb4 */;
CREATE TABLE `drip_sequences` (
  `id` varchar(36) NOT NULL DEFAULT (uuid()),
  `tenant_id` varchar(36) NOT NULL DEFAULT 'tenant-default',
  `name` varchar(200) NOT NULL,
  `description` text DEFAULT NULL,
  `trigger_status` varchar(100) DEFAULT NULL,
  `is_active` tinyint(1) DEFAULT 1,
  `steps` longtext CHARACTER SET utf8mb4 COLLATE utf8mb4_bin DEFAULT NULL COMMENT 'Array of {delay_days, subject, body_html}' CHECK (json_valid(`steps`)),
  `version` int(11) NOT NULL DEFAULT 1,
  `timezone` varchar(64) NOT NULL DEFAULT 'Africa/Cairo',
  `exit_on_reply` tinyint(1) NOT NULL DEFAULT 1,
  `created_at` timestamp NULL DEFAULT current_timestamp(),
  `updated_at` datetime NOT NULL DEFAULT current_timestamp() ON UPDATE current_timestamp(),
  `created_by` varchar(200) DEFAULT NULL,
  `updated_by` varchar(200) DEFAULT NULL,
  `archived_at` datetime DEFAULT NULL,
  PRIMARY KEY (`id`),
  KEY `idx_drip_sequences_tenant` (`tenant_id`,`created_at`),
  KEY `idx_drip_sequences_tenant_active` (`tenant_id`,`archived_at`,`is_active`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `drive_media`
--

/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8mb4 */;
CREATE TABLE `drive_media` (
  `tenant_id` varchar(64) NOT NULL DEFAULT 'tenant-default',
  `name` varchar(40) NOT NULL,
  `file_id` varchar(128) NOT NULL,
  `mime` varchar(60) NOT NULL DEFAULT 'image/webp',
  `size_bytes` int(11) NOT NULL DEFAULT 0,
  `original_bytes` int(11) DEFAULT NULL,
  `created_by` varchar(160) DEFAULT NULL,
  `created_at` datetime NOT NULL DEFAULT current_timestamp(),
  PRIMARY KEY (`tenant_id`,`name`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `email_campaigns`
--

/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8mb4 */;
CREATE TABLE `email_campaigns` (
  `id` varchar(36) NOT NULL DEFAULT (uuid()),
  `title` varchar(500) NOT NULL,
  `subject` varchar(500) NOT NULL,
  `body_html` text NOT NULL,
  `audience` enum('all','subscribers','leads','manual') NOT NULL DEFAULT 'all',
  `audience_filter` longtext DEFAULT NULL CHECK (json_valid(`audience_filter`)),
  `status` enum('draft','sending','sent','failed') NOT NULL DEFAULT 'draft',
  `sent_count` int(11) NOT NULL DEFAULT 0,
  `fail_count` int(11) NOT NULL DEFAULT 0,
  `scheduled_at` datetime DEFAULT NULL,
  `sent_at` datetime DEFAULT NULL,
  `created_at` datetime NOT NULL DEFAULT current_timestamp(),
  `created_by` varchar(36) DEFAULT NULL,
  `tenant_id` varchar(36) DEFAULT 'tenant-default',
  PRIMARY KEY (`id`),
  KEY `idx_email_campaigns_tenant_created` (`tenant_id`,`created_at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `email_sequence_queue`
--

/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8mb4 */;
CREATE TABLE `email_sequence_queue` (
  `id` varchar(36) NOT NULL DEFAULT (uuid()),
  `tenant_id` varchar(64) NOT NULL DEFAULT 'tenant-default',
  `step_id` varchar(36) NOT NULL,
  `recipient_email` varchar(320) NOT NULL,
  `recipient_name` varchar(255) DEFAULT NULL,
  `scheduled_at` datetime NOT NULL,
  `sent_at` datetime DEFAULT NULL,
  `failed_at` datetime DEFAULT NULL,
  `error_msg` text DEFAULT NULL,
  PRIMARY KEY (`id`),
  KEY `idx_esq_step` (`step_id`),
  KEY `idx_esq_scheduled` (`scheduled_at`),
  KEY `idx_esq_email` (`recipient_email`),
  KEY `idx_email_sequence_queue_tenant` (`tenant_id`,`scheduled_at`,`sent_at`,`failed_at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `email_sequence_steps`
--

/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8mb4 */;
CREATE TABLE `email_sequence_steps` (
  `id` varchar(36) NOT NULL DEFAULT (uuid()),
  `tenant_id` varchar(64) NOT NULL DEFAULT 'tenant-default',
  `sequence_id` varchar(36) NOT NULL,
  `step_order` tinyint(3) unsigned NOT NULL DEFAULT 1,
  `delay_hours` int(10) unsigned NOT NULL DEFAULT 0 COMMENT 'hours after trigger to send',
  `subject` varchar(500) NOT NULL DEFAULT '',
  `body_html` longtext NOT NULL,
  PRIMARY KEY (`id`),
  KEY `idx_ess_seq` (`sequence_id`),
  KEY `idx_email_sequence_steps_tenant` (`tenant_id`,`sequence_id`,`step_order`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `email_sequences`
--

/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8mb4 */;
CREATE TABLE `email_sequences` (
  `id` varchar(36) NOT NULL DEFAULT (uuid()),
  `tenant_id` varchar(64) NOT NULL DEFAULT 'tenant-default',
  `name` varchar(200) NOT NULL,
  `trigger_event` enum('registration','enrollment','payment','lead_created') NOT NULL DEFAULT 'registration',
  `is_active` tinyint(1) NOT NULL DEFAULT 1,
  `created_at` datetime NOT NULL DEFAULT current_timestamp(),
  PRIMARY KEY (`id`),
  KEY `idx_email_sequences_tenant` (`tenant_id`,`trigger_event`,`is_active`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `email_verifications`
--

/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8mb4 */;
CREATE TABLE `email_verifications` (
  `id` varchar(36) NOT NULL,
  `tenant_id` varchar(64) NOT NULL,
  `user_id` varchar(100) NOT NULL,
  `email` varchar(255) NOT NULL,
  `token_hash` char(64) NOT NULL,
  `code_hash` char(64) NOT NULL,
  `attempts` int(11) NOT NULL DEFAULT 0,
  `expires_at` datetime NOT NULL,
  `used_at` datetime DEFAULT NULL,
  `created_at` datetime NOT NULL DEFAULT current_timestamp(),
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_email_verifications_token` (`token_hash`),
  KEY `idx_email_verifications_user` (`tenant_id`,`user_id`,`used_at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `employee_bonuses`
--

/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8mb4 */;
CREATE TABLE `employee_bonuses` (
  `id` varchar(36) NOT NULL DEFAULT (uuid()),
  `staff_id` varchar(36) NOT NULL,
  `type` enum('bonus','deduction') DEFAULT 'bonus',
  `amount` decimal(12,2) NOT NULL,
  `status` enum('PENDING','APPROVED','REJECTED') NOT NULL DEFAULT 'PENDING',
  `currency` enum('EGP','SAR','USD') DEFAULT 'EGP',
  `reason` text DEFAULT NULL,
  `for_month` tinyint(3) unsigned DEFAULT NULL,
  `for_year` smallint(5) unsigned DEFAULT NULL,
  `created_by` varchar(36) DEFAULT NULL,
  `approved_by` varchar(100) DEFAULT NULL,
  `approved_at` datetime DEFAULT NULL,
  `created_at` timestamp NULL DEFAULT current_timestamp(),
  `tenant_id` varchar(64) NOT NULL DEFAULT 'tenant-default',
  `target_value` decimal(12,2) DEFAULT NULL COMMENT 'What was required of the employee that month, in target_unit.',
  `achieved_value` decimal(12,2) DEFAULT NULL COMMENT 'What the employee reached that month, in target_unit.',
  `target_unit` varchar(10) DEFAULT NULL COMMENT 'clients, bookings or egp (staff.monthly_target_type).',
  `source` varchar(20) DEFAULT NULL COMMENT 'MONTH_SHEET for the row the month sheet writes; BONUS_PLAN for the month bonus the system works out (migration 381).',
  `calc_json` longtext DEFAULT NULL COMMENT 'Migration 381: how a BONUS_PLAN bonus was worked out.',
  PRIMARY KEY (`id`),
  KEY `idx_bonuses_staff` (`staff_id`),
  KEY `idx_bonuses_period` (`for_year`,`for_month`),
  KEY `idx_employee_bonuses_tenant` (`tenant_id`,`staff_id`,`for_year`,`for_month`),
  KEY `idx_bonuses_status` (`tenant_id`,`status`,`for_year`,`for_month`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `employee_documents`
--

/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8mb4 */;
CREATE TABLE `employee_documents` (
  `id` varchar(36) NOT NULL DEFAULT (uuid()),
  `staff_id` varchar(36) NOT NULL,
  `title` varchar(300) NOT NULL,
  `category` enum('contract','id','certificate','medical','other') DEFAULT 'other',
  `file_url` text DEFAULT NULL,
  `file_name` varchar(300) DEFAULT NULL,
  `expiry_date` date DEFAULT NULL,
  `uploaded_by` varchar(36) DEFAULT NULL,
  `created_at` timestamp NULL DEFAULT current_timestamp(),
  `deleted_at` datetime DEFAULT NULL,
  `deleted_by` varchar(36) DEFAULT NULL,
  `tenant_id` varchar(64) NOT NULL DEFAULT 'tenant-default',
  PRIMARY KEY (`id`),
  KEY `idx_employee_documents_tenant` (`tenant_id`,`staff_id`),
  KEY `idx_employee_documents_active` (`tenant_id`,`staff_id`,`deleted_at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `employee_onboarding`
--

/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8mb4 */;
CREATE TABLE `employee_onboarding` (
  `id` varchar(36) NOT NULL DEFAULT (uuid()),
  `staff_id` varchar(36) NOT NULL,
  `template_id` varchar(36) DEFAULT NULL,
  `started_at` timestamp NULL DEFAULT current_timestamp(),
  `completed_at` timestamp NULL DEFAULT NULL,
  `status` enum('in_progress','completed','cancelled') DEFAULT 'in_progress',
  `tenant_id` varchar(64) NOT NULL DEFAULT 'tenant-default',
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_employee_onboarding_tenant_id` (`tenant_id`,`id`),
  KEY `idx_employee_onboarding_tenant` (`tenant_id`,`staff_id`,`status`),
  KEY `fk_employee_onboarding_template_tenant` (`tenant_id`,`template_id`),
  CONSTRAINT `fk_employee_onboarding_staff_tenant` FOREIGN KEY (`tenant_id`, `staff_id`) REFERENCES `staff` (`tenant_id`, `id`) ON UPDATE CASCADE,
  CONSTRAINT `fk_employee_onboarding_template_tenant` FOREIGN KEY (`tenant_id`, `template_id`) REFERENCES `onboarding_templates` (`tenant_id`, `id`) ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `employee_onboarding_items`
--

/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8mb4 */;
CREATE TABLE `employee_onboarding_items` (
  `id` varchar(36) NOT NULL DEFAULT (uuid()),
  `onboarding_id` varchar(36) NOT NULL,
  `task_title` varchar(300) NOT NULL,
  `category` varchar(50) DEFAULT 'other',
  `due_date` date DEFAULT NULL,
  `completed_at` timestamp NULL DEFAULT NULL,
  `completed_by` varchar(36) DEFAULT NULL,
  `notes` text DEFAULT NULL,
  `sort_order` int(11) DEFAULT 0,
  `tenant_id` varchar(64) NOT NULL DEFAULT 'tenant-default',
  PRIMARY KEY (`id`),
  KEY `idx_onboarding_items_tenant` (`tenant_id`,`onboarding_id`),
  CONSTRAINT `fk_onboarding_items_parent_tenant` FOREIGN KEY (`tenant_id`, `onboarding_id`) REFERENCES `employee_onboarding` (`tenant_id`, `id`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `enps_responses`
--

/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8mb4 */;
CREATE TABLE `enps_responses` (
  `id` varchar(36) NOT NULL DEFAULT (uuid()),
  `tenant_id` varchar(64) NOT NULL DEFAULT 'tenant-default',
  `staff_id` varchar(36) NOT NULL,
  `score` tinyint(3) unsigned NOT NULL COMMENT '0-10',
  `comment` text DEFAULT NULL,
  `period` varchar(7) NOT NULL COMMENT 'YYYY-MM',
  `created_at` datetime NOT NULL DEFAULT current_timestamp(),
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_enps_tenant_staff_period` (`tenant_id`,`staff_id`,`period`),
  KEY `idx_enps_tenant_period` (`tenant_id`,`period`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `enrollments`
--

/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8mb4 */;
CREATE TABLE `enrollments` (
  `id` varchar(36) NOT NULL DEFAULT (uuid()),
  `subscriber_id` varchar(36) NOT NULL,
  `course_id` varchar(36) DEFAULT NULL,
  `bundle_id` varchar(36) DEFAULT NULL,
  `enrolled_at` datetime NOT NULL,
  `expiry_date` datetime DEFAULT NULL COMMENT 'When this customer loses access. NULL = never.',
  `access_type` varchar(20) NOT NULL DEFAULT 'full',
  `status` varchar(24) NOT NULL DEFAULT 'active',
  `entitlement_source` varchar(64) DEFAULT NULL,
  `granted_by` varchar(255) DEFAULT NULL,
  `revoked_at` datetime DEFAULT NULL,
  `revoked_by` varchar(255) DEFAULT NULL,
  `updated_at` datetime NOT NULL DEFAULT current_timestamp() ON UPDATE current_timestamp(),
  `progress_percent` int(11) NOT NULL DEFAULT 0,
  `completed_at` datetime DEFAULT NULL,
  `certificate_issued` tinyint(1) NOT NULL DEFAULT 0,
  `certificate_issued_at` datetime DEFAULT NULL,
  `lecture_limit` int(11) DEFAULT NULL,
  `attended_lectures` int(11) NOT NULL DEFAULT 0,
  `tenant_id` varchar(64) NOT NULL DEFAULT 'tenant-default',
  `branch_id` varchar(36) NOT NULL DEFAULT 'branch-other',
  `course_start_date` date DEFAULT NULL,
  `course_end_date` date DEFAULT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uniq_enroll_sub_course` (`subscriber_id`,`course_id`),
  KEY `idx_enroll_subscriber` (`subscriber_id`),
  KEY `idx_enroll_course` (`course_id`),
  KEY `fk_enroll_bundle` (`bundle_id`),
  KEY `idx_enrollments_subscriber` (`subscriber_id`),
  KEY `idx_enrollments_course` (`course_id`),
  KEY `idx_enroll_sub_course` (`subscriber_id`,`course_id`),
  KEY `idx_enrollments_tenant_branch` (`tenant_id`,`branch_id`),
  KEY `idx_enrollments_tenant_status` (`tenant_id`,`status`,`subscriber_id`,`course_id`),
  KEY `idx_enrollments_expiry` (`tenant_id`,`expiry_date`),
  CONSTRAINT `fk_enroll_bundle` FOREIGN KEY (`bundle_id`) REFERENCES `bundles` (`id`) ON DELETE SET NULL,
  CONSTRAINT `fk_enroll_course` FOREIGN KEY (`course_id`) REFERENCES `courses` (`id`) ON DELETE SET NULL,
  CONSTRAINT `fk_enroll_subscriber` FOREIGN KEY (`subscriber_id`) REFERENCES `subscribers` (`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `entitlement_events`
--

/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8mb4 */;
CREATE TABLE `entitlement_events` (
  `id` varchar(36) NOT NULL,
  `tenant_id` varchar(64) NOT NULL,
  `enrollment_id` varchar(36) NOT NULL,
  `subscriber_id` varchar(36) NOT NULL,
  `course_id` varchar(36) NOT NULL,
  `event_type` varchar(32) NOT NULL,
  `source` varchar(64) DEFAULT NULL,
  `actor` varchar(255) DEFAULT NULL,
  `meta_json` longtext CHARACTER SET utf8mb4 COLLATE utf8mb4_bin DEFAULT NULL CHECK (json_valid(`meta_json`)),
  `created_at` datetime NOT NULL DEFAULT current_timestamp(),
  PRIMARY KEY (`id`),
  KEY `idx_entitlement_events_subject` (`tenant_id`,`subscriber_id`,`course_id`,`created_at`),
  KEY `idx_entitlement_events_enrollment` (`tenant_id`,`enrollment_id`,`created_at`),
  KEY `fk_entitlement_event_enrollment` (`enrollment_id`),
  CONSTRAINT `fk_entitlement_event_enrollment` FOREIGN KEY (`enrollment_id`) REFERENCES `enrollments` (`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `expenses`
--

/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8mb4 */;
CREATE TABLE `expenses` (
  `id` varchar(36) NOT NULL DEFAULT (uuid()),
  `description` text NOT NULL,
  `amount` decimal(12,2) NOT NULL,
  `currency` enum('EGP','SAR','USD') NOT NULL DEFAULT 'EGP',
  `fx_rate_to_egp` decimal(18,8) DEFAULT NULL,
  `amount_egp` decimal(18,2) DEFAULT NULL,
  `fx_source` varchar(50) DEFAULT NULL,
  `fx_applied_at` datetime DEFAULT NULL,
  `category` enum('SALARIES','RENT','UTILITIES','SOFTWARE','MARKETING','EQUIPMENT','MAINTENANCE','TRAVEL','OTHER') NOT NULL DEFAULT 'OTHER',
  `date` datetime NOT NULL,
  `receipt_url` text DEFAULT NULL,
  `note` text DEFAULT NULL,
  `staff_id` varchar(36) DEFAULT NULL,
  `created_at` datetime NOT NULL DEFAULT current_timestamp(),
  `tenant_id` varchar(64) NOT NULL DEFAULT 'tenant-default',
  `branch_id` varchar(36) DEFAULT NULL,
  `deleted_at` timestamp NULL DEFAULT NULL,
  `vat_rate` decimal(5,2) DEFAULT 0.00,
  `vat_amount` decimal(12,2) DEFAULT 0.00,
  `amount_before_vat` decimal(12,2) DEFAULT NULL,
  `idempotency_key` varchar(64) DEFAULT NULL,
  `created_by_name` varchar(150) DEFAULT NULL,
  `expense_no` int(11) DEFAULT NULL,
  `box_method` varchar(191) DEFAULT NULL,
  `box_effective_at` datetime DEFAULT NULL,
  `disbursement_no` int(11) DEFAULT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_expenses_idempotency` (`tenant_id`,`idempotency_key`),
  KEY `idx_expenses_date` (`date`),
  KEY `idx_expenses_tenant` (`tenant_id`),
  KEY `idx_expenses_deleted` (`deleted_at`),
  KEY `idx_expenses_tenant_date` (`tenant_id`,`date`),
  KEY `idx_expenses_tenant_category_date` (`tenant_id`,`category`,`date`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `faq_entries`
--

/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8mb4 */;
CREATE TABLE `faq_entries` (
  `id` varchar(36) NOT NULL DEFAULT (uuid()),
  `tenant_id` varchar(64) NOT NULL DEFAULT 'tenant-default',
  `question` varchar(500) NOT NULL,
  `answer` text NOT NULL,
  `category` varchar(100) NOT NULL DEFAULT 'عام',
  `sort_order` int(11) NOT NULL DEFAULT 0,
  `is_published` tinyint(1) NOT NULL DEFAULT 1,
  `created_by` varchar(36) DEFAULT NULL,
  `created_at` datetime NOT NULL DEFAULT current_timestamp(),
  `updated_at` datetime NOT NULL DEFAULT current_timestamp() ON UPDATE current_timestamp(),
  PRIMARY KEY (`id`),
  KEY `idx_faq_tenant_pub` (`tenant_id`,`is_published`,`sort_order`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `feature_flags`
--

/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8mb4 */;
CREATE TABLE `feature_flags` (
  `id` varchar(36) NOT NULL,
  `tenant_id` varchar(36) DEFAULT NULL,
  `flag_key` varchar(160) NOT NULL,
  `is_enabled` tinyint(1) NOT NULL DEFAULT 0,
  `config_json` longtext CHARACTER SET utf8mb4 COLLATE utf8mb4_bin DEFAULT NULL CHECK (json_valid(`config_json`)),
  `created_at` timestamp NOT NULL DEFAULT current_timestamp(),
  `updated_at` timestamp NOT NULL DEFAULT current_timestamp() ON UPDATE current_timestamp(),
  `scope_tenant_key` varchar(36) NOT NULL DEFAULT '__global__',
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_feature_flags_scope_key` (`scope_tenant_key`,`flag_key`),
  UNIQUE KEY `uq_feature_flags_tenant_key` (`tenant_id`,`flag_key`),
  KEY `idx_feature_flags_key` (`flag_key`),
  CONSTRAINT `fk_feature_flags_tenant` FOREIGN KEY (`tenant_id`) REFERENCES `tenants` (`id`) ON DELETE CASCADE,
  CONSTRAINT `chk_feature_flags_scope` CHECK (`tenant_id` is null and `scope_tenant_key` = '__global__' or `tenant_id` is not null and `scope_tenant_key` = `tenant_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `finance_document_sequences`
--

/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8mb4 */;
CREATE TABLE `finance_document_sequences` (
  `tenant_id` varchar(64) NOT NULL,
  `branch_scope` varchar(36) NOT NULL,
  `document_type` enum('invoice','credit_note') NOT NULL,
  `document_year` smallint(5) unsigned NOT NULL,
  `next_number` int(10) unsigned NOT NULL DEFAULT 1,
  `updated_at` datetime NOT NULL DEFAULT current_timestamp() ON UPDATE current_timestamp(),
  PRIMARY KEY (`tenant_id`,`branch_scope`,`document_type`,`document_year`),
  CONSTRAINT `chk_finance_document_next_number` CHECK (`next_number` > 0)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `finance_outbox`
--

/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8mb4 */;
CREATE TABLE `finance_outbox` (
  `id` varchar(36) NOT NULL,
  `tenant_id` varchar(64) NOT NULL DEFAULT 'tenant-default',
  `event_type` varchar(120) NOT NULL,
  `ref_type` varchar(120) DEFAULT NULL,
  `ref_id` varchar(120) DEFAULT NULL,
  `dedupe_key` varchar(255) DEFAULT NULL,
  `payload_json` longtext CHARACTER SET utf8mb4 COLLATE utf8mb4_bin DEFAULT NULL CHECK (json_valid(`payload_json`)),
  `error_message` text DEFAULT NULL,
  `status` enum('pending','processing','processed','failed','dead') NOT NULL DEFAULT 'pending',
  `attempts` int(11) NOT NULL DEFAULT 0,
  `next_attempt_at` datetime DEFAULT NULL,
  `locked_at` datetime DEFAULT NULL,
  `locked_by` varchar(100) DEFAULT NULL,
  `created_at` timestamp NOT NULL DEFAULT current_timestamp(),
  `updated_at` timestamp NOT NULL DEFAULT current_timestamp() ON UPDATE current_timestamp(),
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_finance_outbox_tenant_dedupe` (`tenant_id`,`dedupe_key`),
  KEY `idx_finance_outbox_status_next` (`status`,`next_attempt_at`),
  KEY `idx_finance_outbox_ref` (`ref_type`,`ref_id`),
  KEY `idx_finance_outbox_tenant_status_next` (`tenant_id`,`status`,`next_attempt_at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `finance_vendors`
--

/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8mb4 */;
CREATE TABLE `finance_vendors` (
  `id` varchar(36) NOT NULL,
  `tenant_id` varchar(64) NOT NULL,
  `name` varchar(255) NOT NULL,
  `tax_id` varchar(80) DEFAULT NULL,
  `email` varchar(255) DEFAULT NULL,
  `phone` varchar(50) DEFAULT NULL,
  `currency` enum('EGP','SAR','USD') NOT NULL DEFAULT 'EGP',
  `payment_terms_days` smallint(5) unsigned NOT NULL DEFAULT 30,
  `is_active` tinyint(1) NOT NULL DEFAULT 1,
  `created_by` varchar(100) NOT NULL,
  `created_at` datetime NOT NULL DEFAULT current_timestamp(),
  `updated_at` datetime NOT NULL DEFAULT current_timestamp() ON UPDATE current_timestamp(),
  PRIMARY KEY (`id`),
  KEY `idx_finance_vendors_tenant_active` (`tenant_id`,`is_active`,`name`),
  CONSTRAINT `chk_finance_vendor_terms` CHECK (`payment_terms_days` <= 365)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `financial_audit_log`
--

/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8mb4 */;
CREATE TABLE `financial_audit_log` (
  `id` varchar(64) NOT NULL,
  `tenant_id` varchar(64) NOT NULL DEFAULT 'mahad',
  `entity_type` varchar(40) NOT NULL,
  `entity_id` varchar(64) DEFAULT NULL,
  `action` varchar(40) NOT NULL,
  `old_json` longtext CHARACTER SET utf8mb4 COLLATE utf8mb4_bin DEFAULT NULL CHECK (json_valid(`old_json`)),
  `new_json` longtext CHARACTER SET utf8mb4 COLLATE utf8mb4_bin DEFAULT NULL CHECK (json_valid(`new_json`)),
  `amount` decimal(12,2) DEFAULT NULL,
  `actor` varchar(120) NOT NULL DEFAULT 'system',
  `created_at` timestamp NOT NULL DEFAULT current_timestamp(),
  PRIMARY KEY (`id`),
  KEY `idx_faudit_entity` (`tenant_id`,`entity_type`,`entity_id`),
  KEY `idx_faudit_created` (`created_at`),
  KEY `idx_fin_audit_entity_created` (`entity_type`,`entity_id`,`created_at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `financial_documents`
--

/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8mb4 */;
CREATE TABLE `financial_documents` (
  `id` varchar(36) NOT NULL,
  `tenant_id` varchar(64) NOT NULL,
  `branch_id` varchar(36) DEFAULT NULL,
  `branch_scope` varchar(36) GENERATED ALWAYS AS (coalesce(`branch_id`,'__CENTRAL__')) STORED,
  `document_type` enum('invoice','credit_note') NOT NULL,
  `document_number` varchar(80) NOT NULL,
  `source_type` varchar(40) NOT NULL,
  `source_id` varchar(100) NOT NULL,
  `related_document_id` varchar(36) DEFAULT NULL,
  `amount` decimal(12,2) NOT NULL,
  `currency` enum('EGP','SAR','USD') NOT NULL,
  `issued_at` datetime NOT NULL,
  `issued_by` varchar(100) NOT NULL,
  `created_at` datetime NOT NULL DEFAULT current_timestamp(),
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_financial_document_source` (`tenant_id`,`document_type`,`source_type`,`source_id`),
  UNIQUE KEY `uq_financial_document_number` (`tenant_id`,`branch_scope`,`document_type`,`document_number`),
  KEY `idx_financial_document_issued` (`tenant_id`,`document_type`,`issued_at`),
  KEY `idx_financial_document_related` (`tenant_id`,`related_document_id`),
  KEY `fk_financial_document_related` (`related_document_id`),
  CONSTRAINT `fk_financial_document_related` FOREIGN KEY (`related_document_id`) REFERENCES `financial_documents` (`id`),
  CONSTRAINT `chk_financial_document_amount` CHECK (`amount` > 0)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `forum_posts`
--

/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8mb4 */;
CREATE TABLE `forum_posts` (
  `id` varchar(36) NOT NULL DEFAULT (uuid()),
  `author_id` varchar(36) NOT NULL COMMENT 'subscriber.id',
  `author_name` varchar(200) DEFAULT NULL,
  `course_id` varchar(36) DEFAULT NULL COMMENT 'NULL = general community, set = course-specific',
  `parent_id` varchar(36) DEFAULT NULL COMMENT 'NULL = top-level post, set = reply',
  `title` varchar(300) DEFAULT NULL COMMENT 'only for top-level posts',
  `body` text NOT NULL,
  `upvotes` int(10) unsigned NOT NULL DEFAULT 0,
  `is_pinned` tinyint(1) NOT NULL DEFAULT 0,
  `is_hidden` tinyint(1) NOT NULL DEFAULT 0,
  `created_at` datetime NOT NULL DEFAULT current_timestamp(),
  `updated_at` datetime NOT NULL DEFAULT current_timestamp() ON UPDATE current_timestamp(),
  `tenant_id` varchar(64) NOT NULL DEFAULT 'tenant-default',
  PRIMARY KEY (`id`),
  KEY `idx_fp_course` (`course_id`),
  KEY `idx_fp_parent` (`parent_id`),
  KEY `idx_fp_author` (`author_id`),
  KEY `idx_fp_pinned` (`is_pinned`,`created_at`),
  KEY `idx_forum_posts_tenant_parent_created` (`tenant_id`,`parent_id`,`created_at`),
  KEY `idx_forum_posts_tenant_course_created` (`tenant_id`,`course_id`,`created_at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `forum_upvotes`
--

/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8mb4 */;
CREATE TABLE `forum_upvotes` (
  `post_id` varchar(36) NOT NULL,
  `subscriber_id` varchar(36) NOT NULL,
  `created_at` datetime NOT NULL DEFAULT current_timestamp(),
  `tenant_id` varchar(64) NOT NULL DEFAULT 'tenant-default',
  PRIMARY KEY (`post_id`,`subscriber_id`),
  KEY `idx_forum_upvotes_tenant_post` (`tenant_id`,`post_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `hr_audit_logs`
--

/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8mb4 */;
CREATE TABLE `hr_audit_logs` (
  `id` varchar(36) NOT NULL DEFAULT (uuid()),
  `action` varchar(100) NOT NULL,
  `entity_type` varchar(50) NOT NULL,
  `entity_id` varchar(36) DEFAULT NULL,
  `old_value` longtext DEFAULT NULL CHECK (json_valid(`old_value`)),
  `new_value` longtext DEFAULT NULL CHECK (json_valid(`new_value`)),
  `performed_by` varchar(36) DEFAULT NULL,
  `performed_at` datetime NOT NULL DEFAULT current_timestamp(),
  `ip_address` varchar(45) DEFAULT NULL,
  `note` text DEFAULT NULL,
  `tenant_id` varchar(64) NOT NULL DEFAULT 'tenant-default',
  PRIMARY KEY (`id`),
  KEY `idx_hral_entity` (`entity_type`,`entity_id`),
  KEY `idx_hral_date` (`performed_at`),
  KEY `idx_hr_audit_tenant` (`tenant_id`,`performed_at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `hr_departments`
--

/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8mb4 */;
CREATE TABLE `hr_departments` (
  `id` varchar(36) NOT NULL DEFAULT (uuid()),
  `name` varchar(255) NOT NULL,
  `branch` enum('DAQQI','TAGAMOA','ONLINE_EGYPT','ONLINE_SAUDI','ONLINE_ABROAD','ALL') NOT NULL DEFAULT 'ALL',
  `manager_id` varchar(36) DEFAULT NULL,
  `description` text DEFAULT NULL,
  `is_active` tinyint(1) NOT NULL DEFAULT 1,
  `created_at` datetime NOT NULL DEFAULT current_timestamp(),
  `tenant_id` varchar(64) NOT NULL DEFAULT 'tenant-default',
  PRIMARY KEY (`id`),
  KEY `idx_dept_branch` (`branch`),
  KEY `idx_hr_departments_tenant` (`tenant_id`,`is_active`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `hr_policy_versions`
--

/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8mb4 */;
CREATE TABLE `hr_policy_versions` (
  `id` varchar(36) NOT NULL,
  `tenant_id` varchar(64) NOT NULL,
  `version` int(10) unsigned NOT NULL,
  `annual_leave_days` decimal(5,1) NOT NULL DEFAULT 21.0,
  `sick_leave_days` decimal(5,1) NOT NULL DEFAULT 14.0,
  `work_days_per_month` decimal(5,2) NOT NULL DEFAULT 26.00,
  `workday_minutes` smallint(5) unsigned NOT NULL DEFAULT 480,
  `grace_minutes` smallint(5) unsigned NOT NULL DEFAULT 15,
  `overtime_multiplier` decimal(4,2) NOT NULL DEFAULT 1.50,
  `audit_retention_days` int(10) unsigned NOT NULL DEFAULT 2555,
  `weekend_days_json` longtext CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL CHECK (json_valid(`weekend_days_json`)),
  `effective_from` date NOT NULL,
  `effective_to` date DEFAULT NULL,
  `created_by` varchar(100) DEFAULT NULL,
  `created_at` datetime NOT NULL DEFAULT current_timestamp(),
  `work_start_time` time NOT NULL DEFAULT '11:00:00',
  `work_end_time` time NOT NULL DEFAULT '18:30:00',
  `morning_permit_minutes` smallint(5) unsigned NOT NULL DEFAULT 120,
  `evening_permit_minutes` smallint(5) unsigned NOT NULL DEFAULT 90,
  `morning_permits_per_month` tinyint(3) unsigned NOT NULL DEFAULT 1,
  `evening_permits_per_month` tinyint(3) unsigned NOT NULL DEFAULT 1,
  `late_tiers_json` varchar(500) NOT NULL DEFAULT '[{"over":5,"days":0.25},{"over":30,"days":0.5},{"over":130,"days":1}]',
  `early_leave_tiered` tinyint(1) NOT NULL DEFAULT 1,
  `free_day_per_month` tinyint(3) unsigned NOT NULL DEFAULT 1,
  `free_day_after_months` tinyint(3) unsigned NOT NULL DEFAULT 6,
  `weekend_overtime_days` decimal(3,2) NOT NULL DEFAULT 1.00 COMMENT 'Migration 382: what a worked weekly day off is worth, in days of pay.',
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_hr_policy_version` (`tenant_id`,`version`),
  KEY `idx_hr_policy_effective` (`tenant_id`,`effective_from`,`effective_to`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `inbox_notes`
--

/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8mb4 */;
CREATE TABLE `inbox_notes` (
  `id` varchar(36) NOT NULL,
  `tenant_id` varchar(64) NOT NULL,
  `thread_id` varchar(36) NOT NULL,
  `staff_id` varchar(36) DEFAULT NULL,
  `body` text NOT NULL,
  `created_at` datetime NOT NULL DEFAULT current_timestamp(),
  PRIMARY KEY (`id`),
  KEY `idx_inbox_notes_thread` (`tenant_id`,`thread_id`,`created_at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `inbox_quick_replies`
--

/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8mb4 */;
CREATE TABLE `inbox_quick_replies` (
  `id` varchar(36) NOT NULL,
  `tenant_id` varchar(64) NOT NULL,
  `title` varchar(120) NOT NULL,
  `shortcut` varchar(40) DEFAULT NULL,
  `body` text NOT NULL,
  `created_by` varchar(36) DEFAULT NULL,
  `created_at` datetime NOT NULL DEFAULT current_timestamp(),
  `updated_at` datetime NOT NULL DEFAULT current_timestamp() ON UPDATE current_timestamp(),
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_inbox_quick_reply_shortcut` (`tenant_id`,`shortcut`),
  KEY `idx_inbox_quick_replies` (`tenant_id`,`title`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `inbox_threads`
--

/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8mb4 */;
CREATE TABLE `inbox_threads` (
  `id` varchar(36) NOT NULL,
  `tenant_id` varchar(64) NOT NULL,
  `platform` enum('whatsapp','messenger','instagram') NOT NULL,
  `contact_key` varchar(64) NOT NULL COMMENT 'dialable number, Messenger PSID or Instagram id',
  `channel_id` varchar(36) DEFAULT NULL,
  `lead_id` varchar(36) DEFAULT NULL,
  `subscriber_id` varchar(36) DEFAULT NULL,
  `contact_name` varchar(255) DEFAULT NULL,
  `assigned_staff_id` varchar(36) DEFAULT NULL,
  `assigned_at` datetime DEFAULT NULL,
  `department` varchar(40) DEFAULT NULL,
  `status` enum('open','closed') NOT NULL DEFAULT 'open',
  `unread_count` int(11) NOT NULL DEFAULT 0,
  `last_direction` enum('IN','OUT') DEFAULT NULL,
  `last_preview` varchar(200) DEFAULT NULL,
  `last_message_at` datetime DEFAULT NULL,
  `last_inbound_at` datetime DEFAULT NULL,
  `created_at` datetime NOT NULL DEFAULT current_timestamp(),
  `updated_at` datetime NOT NULL DEFAULT current_timestamp() ON UPDATE current_timestamp(),
  `labels` varchar(500) DEFAULT NULL,
  `bot_paused` tinyint(1) NOT NULL DEFAULT 0,
  `bot_replies` int(11) NOT NULL DEFAULT 0,
  `bot_last_at` datetime DEFAULT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_inbox_thread_contact` (`tenant_id`,`platform`,`contact_key`),
  KEY `idx_inbox_thread_recent` (`tenant_id`,`status`,`last_message_at`),
  KEY `idx_inbox_thread_department` (`tenant_id`,`status`,`department`),
  KEY `idx_inbox_thread_staff` (`tenant_id`,`assigned_staff_id`,`last_message_at`),
  KEY `idx_inbox_thread_lead` (`tenant_id`,`lead_id`),
  KEY `idx_inbox_thread_subscriber` (`tenant_id`,`subscriber_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `inbox_conversations`
--

/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8mb4 */;
CREATE TABLE `inbox_conversations` (
  `id` varchar(100) NOT NULL,
  `tenant_id` varchar(64) NOT NULL DEFAULT 'tenant-default',
  `channel` varchar(50) DEFAULT NULL,
  `contact_name` varchar(200) DEFAULT NULL,
  `contact_id` varchar(200) DEFAULT NULL,
  `contact_avatar` text DEFAULT NULL,
  `last_message` text DEFAULT NULL,
  `last_message_at` varchar(50) DEFAULT NULL,
  `unread_count` int(11) DEFAULT 0,
  `status` varchar(50) DEFAULT 'open',
  `assigned_to_staff_id` varchar(100) DEFAULT NULL,
  `assigned_to_staff_name` varchar(200) DEFAULT NULL,
  `tags` text DEFAULT NULL,
  `messages` longtext DEFAULT NULL,
  `linked_lead_id` varchar(100) DEFAULT NULL,
  `linked_subscriber_id` varchar(100) DEFAULT NULL,
  `created_at` varchar(50) DEFAULT NULL,
  `updated_at` datetime DEFAULT current_timestamp() ON UPDATE current_timestamp(),
  PRIMARY KEY (`id`),
  KEY `idx_inbox_tenant_updated` (`tenant_id`,`updated_at`),
  KEY `idx_inbox_tenant_lead` (`tenant_id`,`linked_lead_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `installment_entries`
--

/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8mb4 */;
CREATE TABLE `installment_entries` (
  `id` varchar(64) NOT NULL,
  `plan_id` varchar(64) NOT NULL,
  `tenant_id` varchar(64) NOT NULL DEFAULT 'mahad',
  `seq` int(11) NOT NULL DEFAULT 0,
  `due_date` date DEFAULT NULL,
  `amount` decimal(12,2) NOT NULL DEFAULT 0.00,
  `paid` tinyint(1) NOT NULL DEFAULT 0,
  `paid_at` date DEFAULT NULL,
  `payment_id` varchar(100) DEFAULT NULL,
  `subscriber_id` varchar(100) DEFAULT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uniq_entry_plan_seq` (`plan_id`,`seq`),
  KEY `idx_entry_plan` (`plan_id`),
  KEY `idx_entry_due_cover` (`tenant_id`,`due_date`,`paid`,`subscriber_id`,`amount`,`plan_id`),
  KEY `idx_entry_plan_cover` (`tenant_id`,`plan_id`,`seq`,`paid`,`paid_at`,`amount`,`due_date`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `installment_plans`
--

/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8mb4 */;
CREATE TABLE `installment_plans` (
  `id` varchar(36) NOT NULL DEFAULT (uuid()),
  `subscriber_id` varchar(100) NOT NULL,
  `payment_id` varchar(100) DEFAULT NULL,
  `title` varchar(200) DEFAULT NULL,
  `total_amount` decimal(12,2) NOT NULL,
  `currency` varchar(10) DEFAULT 'EGP',
  `installments_count` int(11) NOT NULL DEFAULT 3,
  `paid_count` int(11) DEFAULT 0,
  `installment_amounts` longtext CHARACTER SET utf8mb4 COLLATE utf8mb4_bin DEFAULT NULL CHECK (json_valid(`installment_amounts`)),
  `due_dates` longtext CHARACTER SET utf8mb4 COLLATE utf8mb4_bin DEFAULT NULL CHECK (json_valid(`due_dates`)),
  `paid_dates` longtext CHARACTER SET utf8mb4 COLLATE utf8mb4_bin DEFAULT NULL CHECK (json_valid(`paid_dates`)),
  `status` enum('active','completed','overdue','cancelled') DEFAULT 'active',
  `notes` text DEFAULT NULL,
  `created_at` timestamp NULL DEFAULT current_timestamp(),
  `created_by` varchar(200) DEFAULT NULL,
  `tenant_id` varchar(64) NOT NULL DEFAULT 'tenant-default',
  `payment_ids` longtext CHARACTER SET utf8mb4 COLLATE utf8mb4_bin DEFAULT NULL COMMENT 'parallel array to installment_amounts — payments.id created for each paid entry, null if unpaid' CHECK (json_valid(`payment_ids`)),
  `paid_amounts` longtext CHARACTER SET utf8mb4 COLLATE utf8mb4_bin DEFAULT NULL COMMENT 'parallel array to installment_amounts — actual amount collected per entry, may differ from scheduled amount' CHECK (json_valid(`paid_amounts`)),
  `course_id` varchar(100) DEFAULT NULL COMMENT 'the course this plan pays for, mutually exclusive with bundle_id',
  `bundle_id` varchar(100) DEFAULT NULL COMMENT 'the bundle this plan pays for, mutually exclusive with course_id',
  PRIMARY KEY (`id`),
  KEY `idx_inst_sub` (`subscriber_id`),
  KEY `idx_inst_status` (`status`),
  KEY `idx_inst_tenant` (`tenant_id`),
  KEY `idx_inst_course` (`course_id`),
  KEY `idx_inst_bundle` (`bundle_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `instructor_fees`
--

/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8mb4 */;
CREATE TABLE `instructor_fees` (
  `id` varchar(36) NOT NULL DEFAULT (uuid()),
  `staff_id` varchar(36) NOT NULL,
  `course_id` varchar(36) DEFAULT NULL,
  `source_payment_id` varchar(100) DEFAULT NULL,
  `daqqi_round_id` varchar(36) DEFAULT NULL,
  `fee_type` enum('lecture','training','consultation','fixed') NOT NULL DEFAULT 'lecture',
  `hours` decimal(5,2) DEFAULT NULL,
  `rate_per_hour` decimal(10,2) DEFAULT NULL,
  `fixed_amount` decimal(10,2) DEFAULT NULL,
  `total_amount` decimal(10,2) NOT NULL DEFAULT 0.00,
  `currency` enum('EGP','SAR','USD') NOT NULL DEFAULT 'EGP',
  `period_month` tinyint(3) unsigned DEFAULT NULL,
  `period_year` smallint(5) unsigned DEFAULT NULL,
  `status` enum('pending','approved','rejected','included_in_payroll','paid') NOT NULL DEFAULT 'pending',
  `note` text DEFAULT NULL,
  `created_by` varchar(36) DEFAULT NULL,
  `approved_by` varchar(100) DEFAULT NULL,
  `approved_at` datetime DEFAULT NULL,
  `paid_by` varchar(100) DEFAULT NULL,
  `paid_at` datetime DEFAULT NULL,
  `payroll_run_id` varchar(36) DEFAULT NULL,
  `payout_id` varchar(36) DEFAULT NULL,
  `created_at` datetime NOT NULL DEFAULT current_timestamp(),
  `tenant_id` varchar(64) NOT NULL DEFAULT 'tenant-default',
  `source_key` varchar(191) DEFAULT NULL,
  `lecture_date` date DEFAULT NULL,
  `subscriber_id` varchar(36) DEFAULT NULL,
  `trigger_payment_id` varchar(100) DEFAULT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_instructor_fee_payment` (`tenant_id`,`source_payment_id`),
  KEY `idx_if_staff` (`staff_id`),
  KEY `idx_if_course` (`course_id`),
  KEY `idx_if_period` (`period_year`,`period_month`),
  KEY `idx_if_status` (`status`),
  KEY `idx_instructor_fees_tenant` (`tenant_id`,`staff_id`,`status`),
  KEY `idx_instructor_fee_payroll` (`tenant_id`,`payroll_run_id`,`status`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `instructor_rate_change_requests`
--

/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8mb4 */;
CREATE TABLE `instructor_rate_change_requests` (
  `id` varchar(36) NOT NULL,
  `tenant_id` varchar(64) NOT NULL,
  `staff_id` varchar(36) NOT NULL,
  `consultation_rate_type` enum('per_session','percentage','per_hour') NOT NULL DEFAULT 'per_session',
  `consultation_rate_value` decimal(12,2) NOT NULL DEFAULT 0.00,
  `lecture_rate_per_hour` decimal(12,2) NOT NULL DEFAULT 0.00,
  `training_rate_per_hour` decimal(12,2) NOT NULL DEFAULT 0.00,
  `currency` enum('EGP','SAR','USD') NOT NULL DEFAULT 'EGP',
  `notes` text DEFAULT NULL,
  `status` enum('PENDING','APPROVED','REJECTED') NOT NULL DEFAULT 'PENDING',
  `requested_by` varchar(36) DEFAULT NULL,
  `reviewed_by` varchar(36) DEFAULT NULL,
  `reviewed_at` datetime DEFAULT NULL,
  `created_at` datetime NOT NULL DEFAULT current_timestamp(),
  `pay_basis` enum('revenue_share','per_lecture','per_hour') DEFAULT NULL,
  `lecture_rate` decimal(12,2) DEFAULT NULL,
  `lecture_hours` decimal(5,2) DEFAULT NULL,
  `revenue_share_pct` decimal(5,2) DEFAULT NULL,
  `retention_bonus_type` enum('fixed','percentage') DEFAULT NULL,
  `retention_bonus_value` decimal(12,2) DEFAULT NULL,
  PRIMARY KEY (`id`),
  KEY `idx_rate_request_pending` (`tenant_id`,`status`,`created_at`),
  KEY `idx_rate_request_staff` (`tenant_id`,`staff_id`,`created_at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `instructor_rates`
--

/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8mb4 */;
CREATE TABLE `instructor_rates` (
  `id` varchar(36) NOT NULL DEFAULT (uuid()),
  `staff_id` varchar(36) NOT NULL,
  `consultation_rate_type` enum('per_session','percentage','per_hour') DEFAULT 'per_session',
  `consultation_rate_value` decimal(12,2) DEFAULT 0.00,
  `lecture_rate_per_hour` decimal(12,2) DEFAULT 0.00,
  `training_rate_per_hour` decimal(12,2) DEFAULT 0.00,
  `currency` enum('EGP','SAR','USD') DEFAULT 'EGP',
  `notes` text DEFAULT NULL,
  `updated_at` timestamp NULL DEFAULT current_timestamp() ON UPDATE current_timestamp(),
  `revenue_share_pct` decimal(5,2) DEFAULT 0.00,
  `tenant_id` varchar(64) NOT NULL DEFAULT 'tenant-default',
  `pay_basis` enum('revenue_share','per_lecture','per_hour') NOT NULL DEFAULT 'revenue_share',
  `lecture_rate` decimal(12,2) DEFAULT NULL,
  `lecture_hours` decimal(5,2) DEFAULT NULL,
  `retention_bonus_type` enum('fixed','percentage') DEFAULT NULL,
  `retention_bonus_value` decimal(12,2) DEFAULT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `staff_id` (`staff_id`),
  KEY `idx_instructor_rates_tenant` (`tenant_id`,`staff_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `inventory_items`
--

/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8mb4 */;
CREATE TABLE `inventory_items` (
  `id` varchar(36) NOT NULL,
  `tenant_id` varchar(36) DEFAULT NULL,
  `name` varchar(255) NOT NULL,
  `sku` varchar(100) DEFAULT NULL,
  `stock_quantity` int(11) NOT NULL DEFAULT 0,
  `unit` varchar(40) DEFAULT NULL,
  `branch_id` varchar(100) DEFAULT NULL,
  `is_active` tinyint(1) NOT NULL DEFAULT 1,
  `created_at` datetime NOT NULL DEFAULT current_timestamp(),
  `updated_at` datetime NOT NULL DEFAULT current_timestamp() ON UPDATE current_timestamp(),
  PRIMARY KEY (`id`),
  KEY `idx_inventory_items_sku` (`sku`),
  KEY `idx_inventory_items_branch` (`branch_id`),
  KEY `idx_inventory_items_tenant` (`tenant_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `inventory_transactions`
--

/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8mb4 */;
CREATE TABLE `inventory_transactions` (
  `id` varchar(36) NOT NULL,
  `tenant_id` varchar(36) DEFAULT NULL,
  `item_id` varchar(36) NOT NULL,
  `type` enum('IN','OUT','ADJUST') NOT NULL,
  `quantity` int(11) NOT NULL,
  `reason` varchar(255) DEFAULT NULL,
  `performed_by` varchar(255) DEFAULT NULL,
  `created_at` datetime NOT NULL DEFAULT current_timestamp(),
  PRIMARY KEY (`id`),
  KEY `idx_inventory_transactions_item` (`item_id`,`created_at`),
  KEY `idx_inventory_transactions_tenant` (`tenant_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `ip_whitelist`
--

/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8mb4 */;
CREATE TABLE `ip_whitelist` (
  `id` int(10) unsigned NOT NULL AUTO_INCREMENT,
  `ip` varchar(64) NOT NULL,
  `label` varchar(255) DEFAULT NULL,
  `added_by` varchar(36) DEFAULT NULL,
  `created_at` datetime NOT NULL DEFAULT current_timestamp(),
  `tenant_id` varchar(64) NOT NULL DEFAULT 'tenant-default',
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_tenant_ip` (`tenant_id`,`ip`),
  KEY `idx_ip_whitelist_tenant` (`tenant_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `issued_certificates`
--

/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8mb4 */;
CREATE TABLE `issued_certificates` (
  `id` varchar(36) NOT NULL DEFAULT (uuid()),
  `subscriber_id` varchar(36) NOT NULL,
  `course_id` varchar(36) NOT NULL,
  `certificate_number` varchar(100) NOT NULL,
  `issued_at` datetime NOT NULL DEFAULT current_timestamp(),
  `note` text DEFAULT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `idx_issued_cert_number` (`certificate_number`),
  KEY `idx_issued_cert_subscriber` (`subscriber_id`),
  KEY `idx_issued_cert_course` (`course_id`),
  CONSTRAINT `fk_issued_cert_course` FOREIGN KEY (`course_id`) REFERENCES `courses` (`id`) ON DELETE CASCADE,
  CONSTRAINT `fk_issued_cert_subscriber` FOREIGN KEY (`subscriber_id`) REFERENCES `subscribers` (`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `job_applicants`
--

/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8mb4 */;
CREATE TABLE `job_applicants` (
  `id` varchar(36) NOT NULL DEFAULT (uuid()),
  `job_id` varchar(36) NOT NULL,
  `name` varchar(200) NOT NULL,
  `email` varchar(200) DEFAULT NULL,
  `phone` varchar(50) DEFAULT NULL,
  `cv_url` text DEFAULT NULL,
  `notes` text DEFAULT NULL,
  `stage` enum('applied','screening','interview','offer','hired','rejected') DEFAULT 'applied',
  `no_show_at` datetime DEFAULT NULL,
  `rejected_from_interview` tinyint(1) NOT NULL DEFAULT 0,
  `stage_notes` text DEFAULT NULL,
  `updated_by` varchar(36) DEFAULT NULL,
  `created_at` timestamp NULL DEFAULT current_timestamp(),
  `updated_at` timestamp NULL DEFAULT current_timestamp() ON UPDATE current_timestamp(),
  `tenant_id` varchar(64) NOT NULL DEFAULT 'tenant-default',
  `source` varchar(30) NOT NULL DEFAULT 'manual' COMMENT 'manual|website',
  `source_id` varchar(36) DEFAULT NULL COMMENT 'join_us_applications.id when source=website',
  `specialty` varchar(255) DEFAULT NULL,
  `applicant_type` varchar(30) DEFAULT NULL COMMENT 'INSTRUCTOR|CONSULTANT|EMPLOYEE',
  `linkedin` varchar(300) DEFAULT NULL,
  `hired_staff_id` varchar(36) DEFAULT NULL COMMENT 'staff.id created when applicant is hired',
  `interview_rating` tinyint(4) DEFAULT NULL COMMENT '1-5, set at or after the interview stage',
  `branch` varchar(60) DEFAULT NULL COMMENT 'Branch the applicant is applying to (branch_key).',
  `education` varchar(255) DEFAULT NULL COMMENT 'Highest qualification, as the applicant states it.',
  `experience_places` text DEFAULT NULL COMMENT 'Where they have worked before, free text.',
  `experience_years` varchar(20) DEFAULT NULL COMMENT 'none | under_1 | 1-3 | 3-5 | 5-10 | 10plus.',
  `phone_interview_at` datetime DEFAULT NULL COMMENT 'When the phone screen happened.',
  `phone_interview_result` enum('passed','failed','no_answer') DEFAULT NULL COMMENT 'Outcome of the phone screen.',
  `interview_at` datetime DEFAULT NULL COMMENT 'Scheduled in-person/video interview. Set = it belongs to the interviews screen.',
  `decided_at` datetime DEFAULT NULL COMMENT 'When accepted or rejected.',
  `decided_by` varchar(36) DEFAULT NULL COMMENT 'Staff member who accepted or rejected.',
  `interview_grade` enum('A+','A','B+','B','C+','C','R','W') DEFAULT NULL,
  `interviewed_by` varchar(36) DEFAULT NULL,
  `interviewed_at` datetime DEFAULT NULL,
  `second_interview_grade` enum('A+','A','B+','B','C+','C','R','W') DEFAULT NULL,
  `second_interviewed_by` varchar(36) DEFAULT NULL,
  `second_interviewed_at` datetime DEFAULT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_job_applicants_tenant_id` (`tenant_id`,`id`),
  KEY `idx_applicants_source` (`source`,`source_id`),
  KEY `idx_applicants_stage` (`stage`),
  KEY `idx_job_applicants_tenant_stage` (`tenant_id`,`stage`),
  KEY `fk_job_applicants_job_tenant` (`tenant_id`,`job_id`),
  KEY `idx_applicants_interview` (`tenant_id`,`interview_at`),
  KEY `idx_applicants_tenant_stage_interview` (`tenant_id`,`stage`,`interview_at`),
  KEY `idx_applicants_branch` (`tenant_id`,`branch`),
  KEY `idx_applicants_grade` (`tenant_id`,`interview_grade`),
  CONSTRAINT `fk_job_applicants_job_tenant` FOREIGN KEY (`tenant_id`, `job_id`) REFERENCES `job_postings` (`tenant_id`, `id`) ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `job_postings`
--

/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8mb4 */;
CREATE TABLE `job_postings` (
  `id` varchar(36) NOT NULL DEFAULT (uuid()),
  `title` varchar(200) NOT NULL,
  `department_id` varchar(36) DEFAULT NULL,
  `branch` varchar(30) DEFAULT NULL,
  `employment_type` enum('full_time','part_time','contract','intern') DEFAULT 'full_time',
  `description` text DEFAULT NULL,
  `requirements` text DEFAULT NULL,
  `salary_min` decimal(10,2) DEFAULT NULL,
  `salary_max` decimal(10,2) DEFAULT NULL,
  `status` enum('draft','open','closed','filled') DEFAULT 'open',
  `posted_by` varchar(36) DEFAULT NULL,
  `created_at` timestamp NULL DEFAULT current_timestamp(),
  `tenant_id` varchar(64) NOT NULL DEFAULT 'tenant-default',
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_job_postings_tenant_id` (`tenant_id`,`id`),
  KEY `idx_job_postings_tenant` (`tenant_id`,`status`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `job_queue`
--

/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8mb4 */;
CREATE TABLE `job_queue` (
  `id` varchar(64) NOT NULL,
  `tenant_id` varchar(64) NOT NULL DEFAULT 'mahad',
  `job_type` varchar(80) NOT NULL,
  `dedupe_key` varchar(160) DEFAULT NULL,
  `payload_json` longtext CHARACTER SET utf8mb4 COLLATE utf8mb4_bin DEFAULT NULL CHECK (json_valid(`payload_json`)),
  `status` enum('pending','running','done','failed','dead') NOT NULL DEFAULT 'pending',
  `attempts` int(11) NOT NULL DEFAULT 0,
  `max_attempts` int(11) NOT NULL DEFAULT 5,
  `run_at` timestamp NOT NULL DEFAULT current_timestamp(),
  `locked_at` timestamp NULL DEFAULT NULL,
  `locked_by` varchar(80) DEFAULT NULL,
  `last_error` text DEFAULT NULL,
  `created_at` timestamp NOT NULL DEFAULT current_timestamp(),
  `done_at` timestamp NULL DEFAULT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_job_queue_dedupe` (`tenant_id`,`job_type`,`dedupe_key`),
  KEY `idx_job_claim` (`status`,`run_at`),
  KEY `idx_job_stale` (`status`,`locked_at`),
  KEY `idx_job_queue_prune` (`status`,`done_at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `join_us_applications`
--

/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8mb4 */;
CREATE TABLE `join_us_applications` (
  `id` varchar(36) NOT NULL DEFAULT (uuid()),
  `name` varchar(255) NOT NULL,
  `email` varchar(255) NOT NULL,
  `phone` varchar(50) NOT NULL,
  `specialty` varchar(255) NOT NULL,
  `experience` text NOT NULL,
  `type` enum('INSTRUCTOR','CONSULTANT','EMPLOYEE') NOT NULL,
  `linkedin` text DEFAULT NULL,
  `message` text DEFAULT NULL,
  `status` enum('NEW','REVIEWED','ACCEPTED','REJECTED','CONTACTED') NOT NULL DEFAULT 'NEW',
  `admin_note` text DEFAULT NULL,
  `created_at` datetime NOT NULL DEFAULT current_timestamp(),
  `tenant_id` varchar(64) NOT NULL DEFAULT 'tenant-default',
  `branch_id` varchar(36) DEFAULT NULL,
  `converted_applicant_id` varchar(36) DEFAULT NULL,
  `assigned_to` varchar(36) DEFAULT NULL,
  `reviewed_at` datetime DEFAULT NULL,
  `contacted_at` datetime DEFAULT NULL,
  `contacted_by` varchar(36) DEFAULT NULL,
  `interview_at` datetime DEFAULT NULL,
  `source_form` enum('teaching','staff') DEFAULT NULL,
  `branch` varchar(60) DEFAULT NULL,
  `lectured_before` tinyint(1) DEFAULT NULL,
  `sessions_before` tinyint(1) DEFAULT NULL,
  `programs_json` text DEFAULT NULL,
  `programs_other` text DEFAULT NULL,
  `first_call_rating` tinyint(4) DEFAULT NULL,
  `first_call_tags` text DEFAULT NULL,
  `first_call_notes` text DEFAULT NULL,
  `first_call_at` datetime DEFAULT NULL,
  `first_call_by` varchar(36) DEFAULT NULL,
  `first_call_by_name` varchar(200) DEFAULT NULL,
  PRIMARY KEY (`id`),
  KEY `idx_joinus_status` (`status`),
  KEY `idx_joinus_converted` (`converted_applicant_id`),
  KEY `idx_join_us_tenant_created` (`tenant_id`,`created_at`),
  KEY `idx_join_us_tenant_type_status` (`tenant_id`,`type`,`status`,`created_at`),
  KEY `fk_join_us_applicant_tenant` (`tenant_id`,`converted_applicant_id`),
  KEY `idx_join_us_tenant_form_branch` (`tenant_id`,`source_form`,`branch`),
  CONSTRAINT `fk_join_us_applicant_tenant` FOREIGN KEY (`tenant_id`, `converted_applicant_id`) REFERENCES `job_applicants` (`tenant_id`, `id`) ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `journal_entries`
--

/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8mb4 */;
CREATE TABLE `journal_entries` (
  `id` varchar(36) NOT NULL DEFAULT (uuid()),
  `ref_type` varchar(50) NOT NULL COMMENT 'payment | refund | payroll | adjustment',
  `ref_id` varchar(191) DEFAULT NULL,
  `entry_date` date NOT NULL,
  `description` text DEFAULT NULL,
  `total_debit` decimal(12,2) NOT NULL DEFAULT 0.00,
  `total_credit` decimal(12,2) NOT NULL DEFAULT 0.00,
  `posted_by` varchar(200) DEFAULT NULL,
  `created_at` datetime NOT NULL DEFAULT current_timestamp(),
  `tenant_id` varchar(64) NOT NULL DEFAULT 'tenant-default',
  `branch` varchar(30) DEFAULT NULL,
  `branch_id` varchar(36) DEFAULT NULL,
  `idempotency_key` varchar(64) DEFAULT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_journal_entries_idempotency` (`tenant_id`,`idempotency_key`),
  KEY `idx_je_ref` (`ref_type`,`ref_id`),
  KEY `idx_je_date` (`entry_date`),
  KEY `idx_journal_ref` (`ref_type`,`ref_id`),
  KEY `idx_journal_tenant_date` (`tenant_id`,`entry_date`),
  KEY `idx_journal_tenant_ref` (`tenant_id`,`ref_type`,`ref_id`),
  KEY `idx_journal_tenant_branch_date` (`tenant_id`,`branch_id`,`entry_date`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `journal_entry_lines`
--

/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8mb4 */;
CREATE TABLE `journal_entry_lines` (
  `id` varchar(36) NOT NULL DEFAULT (uuid()),
  `entry_id` varchar(36) NOT NULL,
  `account_code` varchar(20) NOT NULL,
  `account_name` varchar(200) NOT NULL,
  `debit` decimal(12,2) NOT NULL DEFAULT 0.00,
  `credit` decimal(12,2) NOT NULL DEFAULT 0.00,
  PRIMARY KEY (`id`),
  KEY `idx_jel_entry` (`entry_id`),
  CONSTRAINT `fk_jel_entry` FOREIGN KEY (`entry_id`) REFERENCES `journal_entries` (`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `kpi_actuals`
--

/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8mb4 */;
CREATE TABLE `kpi_actuals` (
  `id` varchar(36) NOT NULL DEFAULT (uuid()),
  `staff_id` varchar(36) NOT NULL,
  `metric` varchar(100) NOT NULL,
  `actual_value` decimal(12,2) NOT NULL DEFAULT 0.00,
  `period` enum('MONTHLY','QUARTERLY','YEARLY') NOT NULL DEFAULT 'MONTHLY',
  `period_start` date NOT NULL,
  `period_end` date NOT NULL,
  `source` enum('CRM_AUTO','ATTENDANCE_AUTO','MANUAL') NOT NULL DEFAULT 'CRM_AUTO',
  `breakdown_json` longtext DEFAULT NULL CHECK (json_valid(`breakdown_json`)),
  `calculated_at` datetime NOT NULL DEFAULT current_timestamp(),
  `updated_at` datetime NOT NULL DEFAULT current_timestamp() ON UPDATE current_timestamp(),
  PRIMARY KEY (`id`),
  UNIQUE KEY `uniq_kpi_actual` (`staff_id`,`metric`,`period`,`period_start`),
  KEY `idx_kpia_staff` (`staff_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `kpi_targets`
--

/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8mb4 */;
CREATE TABLE `kpi_targets` (
  `id` varchar(36) NOT NULL DEFAULT (uuid()),
  `staff_id` varchar(36) NOT NULL,
  `metric` varchar(100) NOT NULL,
  `target_value` decimal(12,2) NOT NULL,
  `period` enum('MONTHLY','QUARTERLY','YEARLY') NOT NULL DEFAULT 'MONTHLY',
  `from_date` date NOT NULL,
  `to_date` date NOT NULL,
  `notes` text DEFAULT NULL,
  `set_by` varchar(36) DEFAULT NULL,
  `created_at` datetime NOT NULL DEFAULT current_timestamp(),
  `tenant_id` varchar(64) NOT NULL DEFAULT 'tenant-default',
  PRIMARY KEY (`id`),
  KEY `idx_kpit_staff` (`staff_id`),
  KEY `idx_kpit_period` (`staff_id`,`metric`,`from_date`),
  KEY `idx_kpi_targets_tenant` (`tenant_id`,`staff_id`,`from_date`,`to_date`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `lead_merge_audit`
--

/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8mb4 */;
CREATE TABLE `lead_merge_audit` (
  `id` varchar(36) NOT NULL,
  `tenant_id` varchar(64) NOT NULL,
  `target_lead_id` varchar(100) NOT NULL,
  `source_lead_id` varchar(100) NOT NULL,
  `actor` varchar(255) DEFAULT NULL,
  `snapshot_json` longtext DEFAULT NULL,
  `created_at` datetime NOT NULL DEFAULT current_timestamp(),
  `reverted_at` datetime DEFAULT NULL,
  `reverted_by` varchar(255) DEFAULT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_lead_merge_source` (`tenant_id`,`source_lead_id`),
  KEY `idx_lead_merge_target` (`tenant_id`,`target_lead_id`,`created_at`),
  KEY `idx_lead_merge_active` (`tenant_id`,`source_lead_id`,`reverted_at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `lead_timeline`
--

/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8mb4 */;
CREATE TABLE `lead_timeline` (
  `id` varchar(100) NOT NULL,
  `lead_id` varchar(100) NOT NULL,
  `event_type` varchar(80) NOT NULL,
  `description` text DEFAULT NULL,
  `meta_json` text DEFAULT NULL,
  `at` datetime NOT NULL DEFAULT current_timestamp(),
  `tenant_id` varchar(64) NOT NULL DEFAULT 'tenant-default',
  PRIMARY KEY (`id`),
  KEY `idx_lt_lead` (`lead_id`),
  KEY `idx_lt_at` (`at`),
  KEY `idx_lead_timeline_tenant_lead_at` (`tenant_id`,`lead_id`,`at`),
  KEY `idx_lead_timeline_tenant_event_at` (`tenant_id`,`event_type`,`at`,`lead_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `leads`
--

/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8mb4 */;
CREATE TABLE `leads` (
  `id` varchar(36) NOT NULL DEFAULT (uuid()),
  `client_code` varchar(50) DEFAULT NULL,
  `name` varchar(255) NOT NULL,
  `email` varchar(255) DEFAULT NULL,
  `phone` varchar(50) DEFAULT NULL,
  `source` varchar(255) NOT NULL,
  `status` varchar(50) NOT NULL DEFAULT 'new',
  `lead_type` enum('COURSE','CONSULTATION','GENERAL') NOT NULL DEFAULT 'GENERAL',
  `branch` enum('DAQQI','TAGAMOA','ONLINE_EGYPT','ONLINE_SAUDI','ONLINE_ABROAD','OTHER') DEFAULT NULL,
  `interest_level` enum('LOW','MEDIUM','HIGH') DEFAULT NULL,
  `lead_score` smallint(6) DEFAULT 0,
  `enrolled_course_id` varchar(36) DEFAULT NULL,
  `interested_course_ids_json` text DEFAULT NULL,
  `assigned_sales_id` varchar(36) DEFAULT NULL,
  `assigned_sales_name` varchar(255) DEFAULT NULL,
  `assigned_cs_id` varchar(36) DEFAULT NULL,
  `assigned_cs_name` varchar(255) DEFAULT NULL,
  `client_cs_id` varchar(36) DEFAULT NULL,
  `notes` text DEFAULT NULL,
  `last_follow_up` datetime DEFAULT NULL,
  `last_contact_note` text DEFAULT NULL,
  `next_follow_up_date` datetime DEFAULT NULL,
  `retargeting_sent_at` datetime DEFAULT NULL,
  `promo_code` varchar(100) DEFAULT NULL,
  `login_email` varchar(255) DEFAULT NULL,
  `fb_lead_id` varchar(255) DEFAULT NULL,
  `fb_form_id` varchar(255) DEFAULT NULL,
  `fb_form_name` varchar(255) DEFAULT NULL,
  `hidden` tinyint(1) NOT NULL DEFAULT 0,
  `created_at` datetime NOT NULL DEFAULT current_timestamp(),
  `updated_at` datetime NOT NULL DEFAULT current_timestamp() ON UPDATE current_timestamp(),
  `tenant_id` varchar(64) NOT NULL DEFAULT 'tenant-default',
  `branch_id` varchar(36) DEFAULT NULL,
  `deleted_at` timestamp NULL DEFAULT NULL,
  `utm_source` varchar(200) DEFAULT NULL,
  `utm_medium` varchar(200) DEFAULT NULL,
  `score` int(11) NOT NULL DEFAULT 0,
  `crm_json` longtext DEFAULT NULL,
  `utm_campaign` varchar(200) DEFAULT NULL,
  `deal_value` decimal(10,2) DEFAULT NULL,
  `forecast_category` enum('pipeline','best_case','commit') DEFAULT NULL,
  `expected_close_date` date DEFAULT NULL,
  `forecast_probability` decimal(5,2) DEFAULT NULL,
  `forecast_updated_by` varchar(64) DEFAULT NULL,
  `forecast_updated_at` datetime DEFAULT NULL,
  `utm_content` varchar(200) DEFAULT NULL,
  `utm_term` varchar(200) DEFAULT NULL,
  `fbclid` varchar(255) DEFAULT NULL,
  `gclid` varchar(255) DEFAULT NULL,
  `referral_url` text DEFAULT NULL,
  `client_type` varchar(50) DEFAULT NULL,
  `is_unsubscribed` tinyint(1) NOT NULL DEFAULT 0,
  `unsubscribed_at` timestamp NULL DEFAULT NULL,
  `merged_into_lead_id` varchar(100) DEFAULT NULL,
  `messenger_psid` varchar(64) DEFAULT NULL COMMENT 'Page-scoped id — the only identifier Messenger gives us',
  `messenger_last_inbound_at` datetime DEFAULT NULL COMMENT 'Drives the 24h reply window: outside it Meta rejects plain text',
  `instagram_id` varchar(64) DEFAULT NULL,
  `instagram_last_inbound_at` datetime DEFAULT NULL,
  `assigned_at` datetime DEFAULT NULL,
  `score_refreshed_at` datetime DEFAULT NULL,
  `phone_digits` varchar(64) GENERATED ALWAYS AS (regexp_replace(`phone`,'[^0-9]','')) VIRTUAL,
  `followup_pool_at` datetime DEFAULT NULL,
  `followup_pool_from` varchar(36) DEFAULT NULL,
  `search_text` varchar(400) GENERATED ALWAYS AS (left(concat(replace(replace(replace(replace(replace(replace(replace(replace(lcase(coalesce(`name`,'')),'أ','ا'),'إ','ا'),'آ','ا'),'ٱ','ا'),'ى','ي'),'ة','ه'),'ؤ','و'),'ئ','ي'),convert(char(1) using utf8mb4),lcase(coalesce(`email`,'')),convert(char(1) using utf8mb4),lcase(coalesce(`client_code`,''))),400)) VIRTUAL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `idx_leads_fb_lead_id` (`fb_lead_id`),
  UNIQUE KEY `uq_leads_tenant_client_code` (`tenant_id`,`client_code`),
  UNIQUE KEY `uq_leads_tenant_psid` (`tenant_id`,`messenger_psid`),
  UNIQUE KEY `uq_leads_tenant_instagram` (`tenant_id`,`instagram_id`),
  UNIQUE KEY `uq_leads_tenant_phone` (`tenant_id`,`phone`),
  KEY `idx_leads_email` (`email`),
  KEY `idx_leads_created_at` (`created_at`),
  KEY `idx_leads_retargeting_sent_at` (`retargeting_sent_at`),
  KEY `idx_leads_deleted` (`deleted_at`),
  KEY `idx_leads_hidden_created` (`hidden`,`created_at`),
  KEY `idx_leads_assigned_sales` (`assigned_sales_id`),
  KEY `idx_leads_next_followup` (`next_follow_up_date`),
  KEY `idx_leads_score` (`score`),
  KEY `idx_leads_assigned_cs` (`assigned_cs_id`),
  KEY `idx_leads_client_cs` (`client_cs_id`),
  KEY `idx_leads_phone` (`phone`(20)),
  KEY `idx_source` (`source`),
  KEY `idx_status_created` (`status`,`created_at`),
  KEY `idx_leads_tenant_created` (`tenant_id`,`created_at`),
  KEY `idx_leads_tenant_status_created` (`tenant_id`,`status`,`created_at`),
  KEY `idx_leads_unsubscribed` (`is_unsubscribed`),
  KEY `idx_leads_tenant_hidden_created_id` (`tenant_id`,`hidden`,`created_at`,`id`),
  KEY `idx_leads_tenant_merged` (`tenant_id`,`merged_into_lead_id`),
  KEY `idx_leads_tenant_branch_created` (`tenant_id`,`branch_id`,`created_at`),
  KEY `idx_leads_tenant_branchkey_created` (`tenant_id`,`branch`,`created_at`),
  KEY `idx_leads_tenant_sales_created` (`tenant_id`,`assigned_sales_id`,`created_at`),
  KEY `idx_leads_tenant_sales_branch_status` (`tenant_id`,`assigned_sales_id`,`branch`,`status`),
  KEY `idx_leads_tenant_sales_updated` (`tenant_id`,`assigned_sales_id`,`updated_at`),
  KEY `idx_leads_tenant_forecast_close` (`tenant_id`,`expected_close_date`,`forecast_category`,`assigned_sales_id`,`hidden`),
  KEY `idx_leads_assigned_today` (`tenant_id`,`assigned_sales_id`,`assigned_at`),
  KEY `idx_leads_score_refreshed` (`tenant_id`,`score_refreshed_at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `learning_prerequisites`
--

/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8mb4 */;
CREATE TABLE `learning_prerequisites` (
  `id` varchar(36) NOT NULL,
  `tenant_id` varchar(64) NOT NULL,
  `subject_type` varchar(24) NOT NULL,
  `subject_id` varchar(100) NOT NULL,
  `prerequisite_course_id` varchar(36) NOT NULL,
  `requirement_type` varchar(24) NOT NULL DEFAULT 'completion',
  `created_by` varchar(255) DEFAULT NULL,
  `created_at` datetime NOT NULL DEFAULT current_timestamp(),
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_learning_prerequisite` (`tenant_id`,`subject_type`,`subject_id`,`prerequisite_course_id`),
  KEY `idx_learning_prerequisite_subject` (`tenant_id`,`subject_type`,`subject_id`),
  KEY `fk_learning_prerequisite_course` (`prerequisite_course_id`),
  CONSTRAINT `fk_learning_prerequisite_course` FOREIGN KEY (`prerequisite_course_id`) REFERENCES `courses` (`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `leave_requests`
--

/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8mb4 */;
CREATE TABLE `leave_requests` (
  `id` varchar(36) NOT NULL DEFAULT (uuid()),
  `tenant_id` varchar(64) NOT NULL DEFAULT 'tenant-default',
  `staff_id` varchar(36) NOT NULL,
  `type` enum('ANNUAL','SICK','EMERGENCY','UNPAID','OTHER') NOT NULL DEFAULT 'ANNUAL',
  `start_date` date NOT NULL,
  `end_date` date NOT NULL,
  `days` smallint(6) NOT NULL DEFAULT 1,
  `reason` text DEFAULT NULL,
  `status` enum('PENDING','APPROVED','REJECTED') NOT NULL DEFAULT 'PENDING',
  `approved_by` varchar(36) DEFAULT NULL,
  `admin_note` text DEFAULT NULL,
  `created_at` datetime NOT NULL DEFAULT current_timestamp(),
  `updated_at` datetime NOT NULL DEFAULT current_timestamp() ON UPDATE current_timestamp(),
  PRIMARY KEY (`id`),
  KEY `idx_leave_staff` (`staff_id`),
  KEY `idx_leave_dates` (`start_date`,`end_date`),
  KEY `idx_leave_status` (`status`),
  KEY `idx_leave_requests_tenant` (`tenant_id`,`staff_id`,`status`,`created_at`),
  CONSTRAINT `fk_leave_staff` FOREIGN KEY (`staff_id`) REFERENCES `staff` (`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `leaves`
--

/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8mb4 */;
CREATE TABLE `leaves` (
  `id` varchar(36) NOT NULL DEFAULT (uuid()),
  `staff_id` varchar(36) NOT NULL,
  `type` enum('ANNUAL','SICK','UNPAID','MATERNITY','EMERGENCY','PERMISSION','OTHER','LATE_PERMIT','EARLY_LEAVE') NOT NULL DEFAULT 'ANNUAL',
  `start_date` date NOT NULL,
  `end_date` date NOT NULL,
  `total_days` decimal(4,1) NOT NULL DEFAULT 1.0,
  `reason` text DEFAULT NULL,
  `status` enum('PENDING','APPROVED','REJECTED','CANCELLED') NOT NULL DEFAULT 'PENDING',
  `approved_by` varchar(36) DEFAULT NULL,
  `approved_at` datetime DEFAULT NULL,
  `admin_note` text DEFAULT NULL,
  `created_at` datetime NOT NULL DEFAULT current_timestamp(),
  `tenant_id` varchar(64) NOT NULL DEFAULT 'tenant-default',
  `policy_id` varchar(36) DEFAULT NULL,
  `start_time` varchar(5) DEFAULT NULL,
  `end_time` varchar(5) DEFAULT NULL,
  PRIMARY KEY (`id`),
  KEY `idx_leaves_staff` (`staff_id`),
  KEY `idx_leaves_dates` (`start_date`,`end_date`),
  KEY `idx_leaves_status` (`status`),
  KEY `idx_leaves_tenant` (`tenant_id`,`staff_id`,`status`),
  KEY `idx_leaves_policy` (`tenant_id`,`policy_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `lecture_completions`
--

/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8mb4 */;
CREATE TABLE `lecture_completions` (
  `id` varchar(36) NOT NULL DEFAULT (uuid()),
  `subscriber_id` varchar(36) NOT NULL,
  `lecture_id` varchar(36) NOT NULL,
  `course_id` varchar(36) DEFAULT NULL,
  `progress_pct` double NOT NULL DEFAULT 0,
  `watch_seconds` int(11) NOT NULL DEFAULT 0,
  `note_text` text DEFAULT NULL,
  `completed_at` datetime DEFAULT NULL,
  `tenant_id` varchar(36) NOT NULL DEFAULT 'tenant-default',
  `progress_saved_at` datetime DEFAULT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_completion` (`subscriber_id`,`lecture_id`),
  KEY `idx_comp_sub` (`subscriber_id`),
  KEY `idx_comp_course` (`subscriber_id`,`course_id`),
  KEY `idx_lecture_completions_tenant` (`tenant_id`,`subscriber_id`),
  CONSTRAINT `fk_comp_sub` FOREIGN KEY (`subscriber_id`) REFERENCES `subscribers` (`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `lecture_progress`
--

/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8mb4 */;
CREATE TABLE `lecture_progress` (
  `id` varchar(36) NOT NULL DEFAULT (uuid()),
  `subscriber_id` varchar(36) NOT NULL,
  `lecture_id` varchar(36) NOT NULL,
  `course_id` varchar(36) DEFAULT NULL,
  `progress_pct` tinyint(3) unsigned NOT NULL DEFAULT 0,
  `completed_at` datetime DEFAULT NULL,
  `updated_at` datetime NOT NULL DEFAULT current_timestamp() ON UPDATE current_timestamp(),
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_lp` (`subscriber_id`,`lecture_id`),
  KEY `idx_lp_sub` (`subscriber_id`),
  KEY `idx_lp_course` (`course_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `live_sessions`
--

/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8mb4 */;
CREATE TABLE `live_sessions` (
  `id` varchar(36) NOT NULL DEFAULT (uuid()),
  `tenant_id` varchar(64) NOT NULL DEFAULT 'tenant-default',
  `course_id` varchar(36) DEFAULT NULL,
  `title` varchar(255) NOT NULL DEFAULT '',
  `platform` enum('zoom','google_meet','youtube','other') NOT NULL DEFAULT 'zoom',
  `meeting_url` text NOT NULL,
  `meeting_id` varchar(200) DEFAULT NULL,
  `meeting_pass` varchar(100) DEFAULT NULL,
  `starts_at` datetime NOT NULL,
  `duration_min` smallint(5) unsigned NOT NULL DEFAULT 60,
  `status` enum('scheduled','live','ended','cancelled') NOT NULL DEFAULT 'scheduled',
  `recording_url` text DEFAULT NULL,
  `notes` text DEFAULT NULL,
  `created_by` varchar(200) DEFAULT NULL,
  `created_at` datetime NOT NULL DEFAULT current_timestamp(),
  PRIMARY KEY (`id`),
  KEY `idx_ls_course` (`course_id`),
  KEY `idx_ls_starts` (`starts_at`),
  KEY `idx_live_sessions_tenant` (`tenant_id`,`course_id`,`starts_at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `live_streams`
--

/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8mb4 */;
CREATE TABLE `live_streams` (
  `id` varchar(36) NOT NULL DEFAULT (uuid()),
  `title` varchar(500) NOT NULL,
  `instructor_id` varchar(36) DEFAULT NULL,
  `instructor_name` varchar(255) NOT NULL,
  `scheduled_at` datetime NOT NULL,
  `duration_minutes` int(11) DEFAULT NULL,
  `stream_url` text NOT NULL,
  `platform` enum('ZOOM','YOUTUBE','MEET','OTHER') DEFAULT NULL,
  `visibility` enum('ALL_SUBSCRIBERS','COURSE_SUBSCRIBERS','COMMUNITY_ALL','COMMUNITY_AND_SUBSCRIBERS') NOT NULL DEFAULT 'ALL_SUBSCRIBERS',
  `target_course_ids_json` text DEFAULT NULL,
  `status` enum('UPCOMING','LIVE','ENDED','CANCELLED') NOT NULL DEFAULT 'UPCOMING',
  `recording_url` text DEFAULT NULL,
  `description` text DEFAULT NULL,
  `created_at` datetime NOT NULL DEFAULT current_timestamp(),
  `announced_at` datetime DEFAULT NULL,
  `announced_channels` varchar(16) DEFAULT NULL,
  `started_at` datetime DEFAULT NULL,
  `ended_at` datetime DEFAULT NULL,
  `cancelled_at` datetime DEFAULT NULL,
  `cancel_reason` varchar(500) DEFAULT NULL,
  `tenant_id` varchar(36) NOT NULL DEFAULT 'tenant-default',
  `host_url` text DEFAULT NULL,
  `meeting_id` varchar(191) DEFAULT NULL,
  `meeting_provider` varchar(20) DEFAULT NULL,
  PRIMARY KEY (`id`),
  KEY `idx_streams_scheduled` (`scheduled_at`),
  KEY `idx_live_streams_tenant` (`tenant_id`,`scheduled_at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `login_history`
--

/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8mb4 */;
CREATE TABLE `login_history` (
  `id` int(11) NOT NULL AUTO_INCREMENT,
  `tenant_id` varchar(64) NOT NULL DEFAULT 'tenant-default',
  `user_id` varchar(100) DEFAULT NULL,
  `email` varchar(255) DEFAULT NULL,
  `phone` varchar(32) DEFAULT NULL,
  `ip` varchar(64) DEFAULT NULL,
  `user_agent` varchar(512) DEFAULT NULL,
  `status` enum('success','failed','2fa_pending','2fa_success') DEFAULT 'success',
  `failure_reason` varchar(255) DEFAULT NULL,
  `created_at` timestamp NULL DEFAULT current_timestamp(),
  `device_hash` char(64) DEFAULT NULL,
  PRIMARY KEY (`id`),
  KEY `idx_email` (`email`),
  KEY `idx_created` (`created_at`),
  KEY `idx_status` (`status`),
  KEY `idx_login_history_tenant_created` (`tenant_id`,`created_at`),
  KEY `idx_login_history_tenant_status` (`tenant_id`,`status`,`created_at`),
  KEY `idx_login_history_email_created_ip` (`email`,`created_at`,`ip`),
  KEY `idx_login_history_user` (`tenant_id`,`user_id`,`created_at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `loyalty_ledger`
--

/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8mb4 */;
CREATE TABLE `loyalty_ledger` (
  `id` varchar(36) NOT NULL,
  `tenant_id` varchar(36) DEFAULT NULL,
  `subscriber_id` varchar(36) NOT NULL,
  `points` int(11) NOT NULL,
  `balance_after` int(11) NOT NULL,
  `reason` varchar(120) NOT NULL DEFAULT 'manual',
  `reference_type` varchar(80) DEFAULT NULL,
  `reference_id` varchar(100) DEFAULT NULL,
  `created_by` varchar(255) DEFAULT NULL,
  `created_at` datetime NOT NULL DEFAULT current_timestamp(),
  PRIMARY KEY (`id`),
  UNIQUE KEY `uniq_loyalty_subscriber_reference` (`subscriber_id`,`reference_type`,`reference_id`),
  KEY `idx_loyalty_subscriber` (`subscriber_id`,`created_at`),
  KEY `idx_loyalty_reference` (`reference_type`,`reference_id`),
  KEY `idx_loyalty_tenant` (`tenant_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `marketing_consent_audit`
--

/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8mb4 */;
CREATE TABLE `marketing_consent_audit` (
  `id` varchar(36) NOT NULL,
  `tenant_id` varchar(64) NOT NULL,
  `subject_type` varchar(20) NOT NULL,
  `subject_id` varchar(100) NOT NULL,
  `channel` varchar(20) NOT NULL,
  `action` varchar(30) NOT NULL,
  `source` varchar(80) NOT NULL,
  `actor` varchar(255) DEFAULT NULL,
  `created_at` datetime NOT NULL DEFAULT current_timestamp(),
  PRIMARY KEY (`id`),
  KEY `idx_marketing_consent_subject` (`tenant_id`,`subject_type`,`subject_id`,`created_at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `marketing_suppressions`
--

/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8mb4 */;
CREATE TABLE `marketing_suppressions` (
  `tenant_id` varchar(64) NOT NULL,
  `channel` varchar(20) NOT NULL,
  `destination_hash` char(64) NOT NULL,
  `subject_type` varchar(20) NOT NULL,
  `subject_id` varchar(100) NOT NULL,
  `suppressed_at` datetime NOT NULL DEFAULT current_timestamp(),
  PRIMARY KEY (`tenant_id`,`channel`,`destination_hash`),
  KEY `idx_marketing_suppression_subject` (`tenant_id`,`subject_type`,`subject_id`,`channel`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `message_outbox`
--

/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8mb4 */;
CREATE TABLE `message_outbox` (
  `id` varchar(64) NOT NULL,
  `tenant_id` varchar(64) NOT NULL DEFAULT 'tenant-default',
  `channel` enum('email','whatsapp','messenger') NOT NULL,
  `provider` varchar(24) DEFAULT NULL,
  `provider_message_id` varchar(191) DEFAULT NULL,
  `delivery_status` varchar(24) DEFAULT NULL,
  `provider_status_at` datetime DEFAULT NULL,
  `delivered_at` datetime DEFAULT NULL,
  `read_at` datetime DEFAULT NULL,
  `delivery_failed_at` datetime DEFAULT NULL,
  `provider_error` varchar(1000) DEFAULT NULL,
  `recipient` varchar(255) NOT NULL,
  `subject` varchar(500) DEFAULT NULL,
  `payload_json` longtext CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL CHECK (json_valid(`payload_json`)),
  `status` enum('pending','processing','sent','failed','dead') NOT NULL DEFAULT 'pending',
  `attempts` int(11) NOT NULL DEFAULT 0,
  `last_error` text DEFAULT NULL,
  `next_attempt_at` timestamp NOT NULL DEFAULT current_timestamp(),
  `locked_at` datetime DEFAULT NULL,
  `locked_by` varchar(100) DEFAULT NULL,
  `created_at` timestamp NOT NULL DEFAULT current_timestamp(),
  `sent_at` timestamp NULL DEFAULT NULL,
  `dedupe_key` varchar(150) DEFAULT NULL,
  `ref_type` varchar(80) DEFAULT NULL,
  `ref_id` varchar(100) DEFAULT NULL,
  `channel_id` varchar(36) DEFAULT NULL COMMENT 'messaging_channels.id this was sent from — NULL means the tenant default',
  `payload_pruned_at` datetime DEFAULT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_message_outbox_tenant_dedupe` (`tenant_id`,`dedupe_key`),
  UNIQUE KEY `uq_outbox_provider_message` (`provider`,`provider_message_id`),
  KEY `idx_outbox_due` (`status`,`next_attempt_at`),
  KEY `idx_message_outbox_tenant_due` (`tenant_id`,`status`,`next_attempt_at`),
  KEY `idx_message_outbox_ref` (`tenant_id`,`ref_type`,`ref_id`),
  KEY `idx_outbox_delivery_status` (`tenant_id`,`channel`,`delivery_status`,`provider_status_at`),
  KEY `idx_outbox_channel_id` (`tenant_id`,`channel_id`,`status`),
  KEY `idx_outbox_prune` (`status`,`payload_pruned_at`,`created_at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `messaging_channels`
--

/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8mb4 */;
CREATE TABLE `messaging_channels` (
  `id` varchar(36) NOT NULL,
  `tenant_id` varchar(64) NOT NULL DEFAULT 'tenant-default',
  `kind` enum('whatsapp','messenger') NOT NULL,
  `provider` enum('meta','green-api','wapilot','messenger') NOT NULL,
  `owner_staff_id` varchar(36) DEFAULT NULL,
  `label` varchar(120) NOT NULL,
  `display_number` varchar(32) DEFAULT NULL,
  `credentials_sealed` text DEFAULT NULL COMMENT 'AES-256-GCM envelope from lib/secretBox.js — never readable in a dump',
  `status` enum('pending','connected','disconnected','error') NOT NULL DEFAULT 'pending',
  `last_verified_at` datetime DEFAULT NULL,
  `last_error` varchar(500) DEFAULT NULL,
  `is_default` tinyint(1) NOT NULL DEFAULT 0,
  `is_active` tinyint(1) NOT NULL DEFAULT 1,
  `daily_send_limit` int(11) NOT NULL DEFAULT 1000,
  `sent_today` int(11) NOT NULL DEFAULT 0,
  `sent_today_date` date DEFAULT NULL,
  `created_by` varchar(190) DEFAULT NULL,
  `created_at` datetime NOT NULL DEFAULT current_timestamp(),
  `updated_at` datetime NOT NULL DEFAULT current_timestamp() ON UPDATE current_timestamp(),
  `external_id` varchar(64) DEFAULT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_channel_owner_kind` (`tenant_id`,`owner_staff_id`,`kind`),
  KEY `idx_channel_external` (`external_id`),
  KEY `idx_channel_tenant_kind` (`tenant_id`,`kind`,`is_active`),
  KEY `idx_channel_owner` (`tenant_id`,`owner_staff_id`),
  KEY `fk_channel_staff` (`owner_staff_id`),
  CONSTRAINT `fk_channel_staff` FOREIGN KEY (`owner_staff_id`) REFERENCES `staff` (`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `notification_broadcasts`
--

/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8mb4 */;
CREATE TABLE `notification_broadcasts` (
  `id` varchar(36) NOT NULL DEFAULT (uuid()),
  `title` varchar(500) NOT NULL,
  `body` text NOT NULL,
  `type` varchar(20) NOT NULL DEFAULT 'info',
  `is_active` tinyint(1) NOT NULL DEFAULT 1,
  `created_at` datetime NOT NULL DEFAULT current_timestamp(),
  PRIMARY KEY (`id`),
  KEY `idx_notifications_active` (`is_active`,`created_at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `notification_reads`
--

/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8mb4 */;
CREATE TABLE `notification_reads` (
  `notification_id` varchar(36) NOT NULL,
  `tenant_id` varchar(36) NOT NULL,
  `viewer_key` varchar(160) NOT NULL,
  `read_at` datetime NOT NULL DEFAULT current_timestamp(),
  PRIMARY KEY (`notification_id`,`tenant_id`,`viewer_key`),
  KEY `idx_notification_reads_viewer` (`tenant_id`,`viewer_key`,`read_at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `notifications`
--

/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8mb4 */;
CREATE TABLE `notifications` (
  `id` varchar(36) NOT NULL,
  `tenant_id` varchar(36) NOT NULL DEFAULT 'tenant-default',
  `subscriber_id` varchar(100) DEFAULT NULL,
  `recipient_staff_id` varchar(36) DEFAULT NULL,
  `type` varchar(50) NOT NULL DEFAULT 'info',
  `title` varchar(255) DEFAULT NULL,
  `message` text DEFAULT NULL,
  `data_json` text DEFAULT NULL,
  `read_at` datetime DEFAULT NULL,
  `created_at` datetime NOT NULL DEFAULT current_timestamp(),
  PRIMARY KEY (`id`),
  KEY `idx_notifications_created` (`created_at`),
  KEY `idx_notifications_read` (`read_at`),
  KEY `idx_notifications_subscriber` (`subscriber_id`),
  KEY `idx_notifications_tenant_created` (`tenant_id`,`created_at`),
  KEY `idx_notifications_tenant_read` (`tenant_id`,`read_at`),
  KEY `idx_notifications_recipient` (`tenant_id`,`recipient_staff_id`,`created_at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `nps_responses`
--

/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8mb4 */;
CREATE TABLE `nps_responses` (
  `id` varchar(36) NOT NULL DEFAULT (uuid()),
  `subscriber_id` varchar(36) DEFAULT NULL,
  `subscriber_email` varchar(255) DEFAULT NULL,
  `score` tinyint(3) unsigned NOT NULL COMMENT '0-10',
  `comment` text DEFAULT NULL,
  `payment_id` varchar(100) DEFAULT NULL,
  `sent_at` datetime DEFAULT NULL,
  `responded_at` datetime DEFAULT NULL,
  `created_at` datetime NOT NULL DEFAULT current_timestamp(),
  `tenant_id` varchar(36) DEFAULT 'tenant-default',
  `branch_id` varchar(36) DEFAULT NULL,
  PRIMARY KEY (`id`),
  KEY `idx_nps_sub` (`subscriber_id`),
  KEY `idx_nps_tenant_created` (`tenant_id`,`created_at`),
  KEY `idx_nps_tenant_responded` (`tenant_id`,`responded_at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `onboarding_tasks`
--

/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8mb4 */;
CREATE TABLE `onboarding_tasks` (
  `id` varchar(36) NOT NULL DEFAULT (uuid()),
  `template_id` varchar(36) NOT NULL,
  `title` varchar(300) NOT NULL,
  `description` text DEFAULT NULL,
  `due_days` int(11) DEFAULT 7,
  `category` enum('documents','training','setup','meeting','other') DEFAULT 'other',
  `sort_order` int(11) DEFAULT 0,
  `tenant_id` varchar(64) NOT NULL DEFAULT 'tenant-default',
  PRIMARY KEY (`id`),
  KEY `idx_onboarding_tasks_tenant` (`tenant_id`,`template_id`),
  CONSTRAINT `fk_onboarding_tasks_template_tenant` FOREIGN KEY (`tenant_id`, `template_id`) REFERENCES `onboarding_templates` (`tenant_id`, `id`) ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `onboarding_templates`
--

/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8mb4 */;
CREATE TABLE `onboarding_templates` (
  `id` varchar(36) NOT NULL DEFAULT (uuid()),
  `name` varchar(200) NOT NULL,
  `role` varchar(100) DEFAULT NULL,
  `description` text DEFAULT NULL,
  `created_at` timestamp NULL DEFAULT current_timestamp(),
  `tenant_id` varchar(64) NOT NULL DEFAULT 'tenant-default',
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_onboarding_templates_tenant_id` (`tenant_id`,`id`),
  KEY `idx_onboarding_templates_tenant` (`tenant_id`,`role`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `orders`
--

/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8mb4 */;
CREATE TABLE `orders` (
  `id` varchar(36) NOT NULL DEFAULT (uuid()),
  `type` enum('COURSE','BUNDLE','CONSULTATION','CERTIFICATE','OTHER') NOT NULL,
  `item_id` varchar(36) NOT NULL,
  `item_title` varchar(500) NOT NULL,
  `amount` decimal(12,2) NOT NULL,
  `currency` enum('EGP','SAR','USD') NOT NULL DEFAULT 'EGP',
  `payment_method` varchar(50) NOT NULL DEFAULT 'CARD',
  `customer_name` varchar(255) NOT NULL,
  `customer_email` varchar(255) DEFAULT NULL,
  `customer_phone` varchar(50) DEFAULT NULL,
  `status` enum('PAID','FAILED','REFUNDED','PENDING') NOT NULL DEFAULT 'PENDING',
  `transaction_id` varchar(255) DEFAULT NULL,
  `coupon_code` varchar(100) DEFAULT NULL,
  `subscriber_id` varchar(36) DEFAULT NULL,
  `course_id` varchar(36) DEFAULT NULL,
  `bundle_id` varchar(36) DEFAULT NULL,
  `created_at` datetime NOT NULL DEFAULT current_timestamp(),
  `paid_at` datetime DEFAULT NULL,
  `tenant_id` varchar(64) NOT NULL DEFAULT 'tenant-default',
  `branch_id` varchar(36) NOT NULL DEFAULT 'branch-other',
  `deleted_at` timestamp NULL DEFAULT NULL,
  `linked_transfer_id` varchar(36) DEFAULT NULL,
  `notes` text DEFAULT NULL,
  `updated_at` datetime DEFAULT NULL,
  `staff_id` varchar(36) DEFAULT NULL,
  `staff_name` varchar(255) DEFAULT NULL,
  `utm_source` varchar(200) DEFAULT NULL,
  `utm_medium` varchar(200) DEFAULT NULL,
  `utm_campaign` varchar(200) DEFAULT NULL,
  `utm_content` varchar(200) DEFAULT NULL,
  `utm_term` varchar(200) DEFAULT NULL,
  `fbclid` varchar(255) DEFAULT NULL,
  `gclid` varchar(255) DEFAULT NULL,
  `price_tier` varchar(30) DEFAULT NULL COMMENT 'Migration 388: the price tier the site priced the order at (ONLINE_EGYPT / ONLINE_EGYPT_FOREIGN), when the two Egypt prices were on.',
  `list_price` decimal(12,2) DEFAULT NULL COMMENT 'Migration 388: the price the site showed (the non-Egyptian tier) when the two Egypt prices were on.',
  `egyptian_discount` decimal(12,2) DEFAULT NULL COMMENT 'Migration 388: what «خصم المصريين» took off list_price.',
  `first_approver_id` varchar(64) DEFAULT NULL COMMENT 'Migration 389: who gave the first of the two approvals an order of 50,000 EGP or more needs when no receipt was uploaded.',
  `first_approved_at` datetime DEFAULT NULL COMMENT 'Migration 389: when.',
  `discount_basis` varchar(20) DEFAULT NULL COMMENT 'Migration 388: national_id, or record when the client was already recorded as Egyptian.',
  `charge_amount` decimal(12,2) DEFAULT NULL,
  `charge_currency` char(3) DEFAULT NULL,
  `charge_fx_rate` decimal(12,6) DEFAULT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uniq_orders_linked_transfer` (`linked_transfer_id`),
  KEY `idx_orders_created_at` (`created_at`),
  KEY `idx_orders_deleted` (`deleted_at`),
  KEY `idx_orders_status_created` (`status`,`created_at`),
  KEY `idx_orders_tenant_branch` (`tenant_id`,`branch_id`),
  KEY `idx_orders_paid_lookup_phone` (`tenant_id`,`status`,`item_id`,`customer_phone`),
  KEY `idx_orders_paid_lookup_email` (`tenant_id`,`status`,`item_id`,`customer_email`(100)),
  KEY `idx_orders_tenant_subscriber` (`tenant_id`,`subscriber_id`,`created_at`),
  KEY `idx_orders_tenant_email` (`tenant_id`,`customer_email`(100),`created_at`),
  KEY `idx_orders_tenant_status_created` (`tenant_id`,`status`,`created_at`),
  KEY `idx_orders_tenant_coupon` (`tenant_id`,`coupon_code`,`status`,`deleted_at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `otp_codes`
--

/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8mb4 */;
CREATE TABLE `otp_codes` (
  `id` varchar(36) NOT NULL,
  `tenant_id` varchar(64) NOT NULL DEFAULT 'tenant-default',
  `user_id` varchar(36) DEFAULT NULL,
  `email` varchar(255) DEFAULT NULL,
  `code` char(64) NOT NULL,
  `type` enum('password_reset','2fa','login') NOT NULL DEFAULT 'password_reset',
  `expires_at` datetime NOT NULL,
  `used` tinyint(1) NOT NULL DEFAULT 0,
  `delivery_status` enum('pending','accepted','failed') NOT NULL DEFAULT 'pending',
  `provider_message_id` varchar(255) DEFAULT NULL,
  `delivery_error_code` varchar(80) DEFAULT NULL,
  `sent_at` datetime DEFAULT NULL,
  `created_at` datetime NOT NULL DEFAULT current_timestamp(),
  `phone` varchar(32) DEFAULT NULL,
  `attempts` int(11) NOT NULL DEFAULT 0,
  PRIMARY KEY (`id`),
  KEY `idx_otp_user` (`user_id`),
  KEY `idx_otp_email` (`email`),
  KEY `idx_otp_expires` (`expires_at`),
  KEY `idx_otp_tenant_email_type` (`tenant_id`,`email`(191),`type`,`used`,`expires_at`),
  KEY `idx_otp_tenant_delivery` (`tenant_id`,`type`,`delivery_status`,`created_at`),
  KEY `idx_otp_phone_type` (`tenant_id`,`phone`,`type`,`used`,`expires_at`),
  KEY `idx_otp_phone_recent` (`tenant_id`,`phone`,`created_at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `payment_attempts`
--

/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8mb4 */;
CREATE TABLE `payment_attempts` (
  `id` varchar(36) NOT NULL,
  `tenant_id` varchar(64) NOT NULL,
  `intent_id` varchar(36) NOT NULL,
  `attempt_no` smallint(5) unsigned NOT NULL,
  `provider` enum('manual','paymob') NOT NULL DEFAULT 'manual',
  `status` enum('initialized','proof_submitted','succeeded','failed','cancelled','expired') NOT NULL,
  `proof_id` varchar(100) DEFAULT NULL,
  `payment_id` varchar(100) DEFAULT NULL,
  `safe_reference` varchar(191) DEFAULT NULL,
  `error_code` varchar(80) DEFAULT NULL,
  `metadata_json` longtext CHARACTER SET utf8mb4 COLLATE utf8mb4_bin DEFAULT NULL CHECK (json_valid(`metadata_json`)),
  `created_at` datetime NOT NULL DEFAULT current_timestamp(),
  `updated_at` datetime NOT NULL DEFAULT current_timestamp() ON UPDATE current_timestamp(),
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_payment_attempt_number` (`tenant_id`,`intent_id`,`attempt_no`),
  UNIQUE KEY `uq_payment_attempt_proof` (`tenant_id`,`proof_id`),
  KEY `idx_payment_attempt_status` (`tenant_id`,`status`,`created_at`),
  KEY `fk_payment_attempt_intent` (`intent_id`),
  CONSTRAINT `fk_payment_attempt_intent` FOREIGN KEY (`intent_id`) REFERENCES `payment_intents` (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `payment_audit_log`
--

/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8mb4 */;
CREATE TABLE `payment_audit_log` (
  `id` varchar(36) NOT NULL,
  `tenant_id` varchar(64) NOT NULL DEFAULT 'tenant-default',
  `payment_id` varchar(100) NOT NULL,
  `action` varchar(80) NOT NULL,
  `old_status` varchar(50) DEFAULT NULL,
  `new_status` varchar(50) DEFAULT NULL,
  `amount` decimal(12,2) DEFAULT NULL,
  `subscriber_id` varchar(64) DEFAULT NULL,
  `actor` varchar(255) DEFAULT NULL,
  `created_at` datetime NOT NULL DEFAULT current_timestamp(),
  PRIMARY KEY (`id`),
  KEY `idx_audit_payment` (`payment_id`),
  KEY `idx_audit_subscriber` (`subscriber_id`),
  KEY `idx_audit_created` (`created_at`),
  KEY `idx_payment_audit_payment_action` (`payment_id`,`action`),
  KEY `idx_payment_audit_tenant_created` (`tenant_id`,`created_at`),
  KEY `idx_payment_audit_tenant_payment` (`tenant_id`,`payment_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `payment_intents`
--

/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8mb4 */;
CREATE TABLE `payment_intents` (
  `id` varchar(36) NOT NULL,
  `tenant_id` varchar(64) NOT NULL,
  `order_id` varchar(36) NOT NULL,
  `subscriber_id` varchar(36) NOT NULL,
  `provider` enum('manual','paymob') NOT NULL DEFAULT 'manual',
  `amount` decimal(12,2) NOT NULL,
  `currency` enum('EGP','SAR','USD') NOT NULL,
  `status` enum('created','under_review','paid','failed','cancelled','expired') NOT NULL DEFAULT 'created',
  `idempotency_hash` char(64) NOT NULL,
  `active_order_guard` varchar(36) GENERATED ALWAYS AS (case when `status` in ('created','under_review') then `order_id` else NULL end) STORED,
  `payment_id` varchar(100) DEFAULT NULL,
  `failure_code` varchar(80) DEFAULT NULL,
  `expires_at` datetime NOT NULL,
  `created_by` varchar(100) NOT NULL,
  `created_at` datetime NOT NULL DEFAULT current_timestamp(),
  `updated_at` datetime NOT NULL DEFAULT current_timestamp() ON UPDATE current_timestamp(),
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_payment_intent_idempotency` (`tenant_id`,`idempotency_hash`),
  UNIQUE KEY `uq_payment_intent_active_order` (`tenant_id`,`active_order_guard`),
  KEY `idx_payment_intent_subscriber` (`tenant_id`,`subscriber_id`,`created_at`),
  KEY `idx_payment_intent_status` (`tenant_id`,`status`,`expires_at`),
  KEY `fk_payment_intent_order` (`order_id`),
  CONSTRAINT `fk_payment_intent_order` FOREIGN KEY (`order_id`) REFERENCES `orders` (`id`),
  CONSTRAINT `chk_payment_intent_amount` CHECK (`amount` > 0)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `payment_links`
--

/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8mb4 */;
CREATE TABLE `payment_links` (
  `id` varchar(36) NOT NULL,
  `token` varchar(128) NOT NULL,
  `item_type` enum('course','bundle','consultation') NOT NULL,
  `item_id` varchar(36) NOT NULL,
  `amount` decimal(10,2) NOT NULL,
  `currency` varchar(10) DEFAULT 'EGP',
  `subscriber_id` varchar(36) DEFAULT NULL,
  `description` varchar(500) DEFAULT NULL,
  `expires_at` datetime NOT NULL,
  `used_at` datetime DEFAULT NULL,
  `used_by_order_id` varchar(36) DEFAULT NULL,
  `created_by` varchar(100) DEFAULT NULL,
  `created_at` datetime DEFAULT current_timestamp(),
  `tenant_id` varchar(64) NOT NULL DEFAULT 'tenant-default',
  `branch` varchar(30) DEFAULT NULL,
  `branch_id` varchar(36) DEFAULT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `token` (`token`),
  KEY `idx_expires` (`expires_at`),
  KEY `idx_payment_links_tenant` (`tenant_id`),
  KEY `idx_payment_links_tenant_branch_created` (`tenant_id`,`branch_id`,`created_at`),
  KEY `idx_payment_link_redemption` (`tenant_id`,`used_by_order_id`),
  KEY `fk_payment_link_order` (`used_by_order_id`),
  CONSTRAINT `fk_payment_link_order` FOREIGN KEY (`used_by_order_id`) REFERENCES `orders` (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `payment_proofs`
--

/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8mb4 */;
CREATE TABLE `payment_proofs` (
  `id` varchar(100) NOT NULL,
  `order_id` varchar(36) DEFAULT NULL,
  `payment_intent_id` varchar(36) DEFAULT NULL,
  `payment_attempt_id` varchar(36) DEFAULT NULL,
  `subscriber_id` varchar(100) NOT NULL,
  `course_id` varchar(100) DEFAULT NULL,
  `bundle_id` varchar(100) DEFAULT NULL,
  `item_type` enum('course','bundle','consultation','certificate','other') NOT NULL DEFAULT 'course',
  `amount` decimal(12,2) NOT NULL,
  `currency` enum('EGP','SAR','USD') NOT NULL DEFAULT 'EGP',
  `payment_method` varchar(50) NOT NULL DEFAULT 'instapay',
  `proof_image` mediumtext DEFAULT NULL,
  `note` text DEFAULT NULL,
  `status` enum('PENDING','APPROVED','REJECTED') NOT NULL DEFAULT 'PENDING',
  `reviewer_id` varchar(100) DEFAULT NULL,
  `reviewer_note` text DEFAULT NULL,
  `submitted_at` datetime NOT NULL DEFAULT current_timestamp(),
  `review_due_at` datetime DEFAULT NULL,
  `risk_level` enum('standard','high') NOT NULL DEFAULT 'standard',
  `second_review_required` tinyint(1) NOT NULL DEFAULT 0,
  `first_reviewer_id` varchar(100) DEFAULT NULL,
  `first_review_note` text DEFAULT NULL,
  `first_reviewed_at` datetime DEFAULT NULL,
  `reviewed_at` datetime DEFAULT NULL,
  `tenant_id` varchar(36) DEFAULT 'tenant-default',
  `branch_id` varchar(36) NOT NULL DEFAULT 'branch-other',
  `proof_url` varchar(500) DEFAULT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_payment_proof_attempt` (`tenant_id`,`payment_attempt_id`),
  KEY `idx_pp_subscriber` (`subscriber_id`),
  KEY `idx_pp_status` (`status`),
  KEY `idx_proofs_tenant_branch` (`tenant_id`,`branch_id`),
  KEY `idx_pp_order` (`order_id`),
  KEY `idx_pp_tenant_status` (`tenant_id`,`status`,`submitted_at`),
  KEY `idx_payment_proof_intent` (`tenant_id`,`payment_intent_id`),
  KEY `fk_payment_proof_intent` (`payment_intent_id`),
  KEY `idx_payment_proof_sla` (`tenant_id`,`status`,`review_due_at`),
  KEY `idx_payment_proof_second_review` (`tenant_id`,`second_review_required`,`first_reviewed_at`,`status`),
  CONSTRAINT `fk_payment_proof_intent` FOREIGN KEY (`payment_intent_id`) REFERENCES `payment_intents` (`id`),
  CONSTRAINT `fk_pp_subscriber` FOREIGN KEY (`subscriber_id`) REFERENCES `subscribers` (`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `payments`
--

/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8mb4 */;
CREATE TABLE `payments` (
  `id` varchar(100) NOT NULL,
  `subscriber_id` varchar(36) NOT NULL,
  `branch` enum('DAQQI','TAGAMOA','ONLINE_EGYPT','ONLINE_SAUDI','ONLINE_ABROAD','OTHER') DEFAULT NULL,
  `course_id` varchar(36) DEFAULT NULL,
  `bundle_id` varchar(36) DEFAULT NULL,
  `amount` decimal(12,2) NOT NULL,
  `currency` enum('EGP','SAR','USD') NOT NULL DEFAULT 'EGP',
  `fx_rate_to_egp` decimal(18,8) DEFAULT NULL,
  `amount_egp` decimal(18,2) DEFAULT NULL,
  `fx_source` varchar(50) DEFAULT NULL,
  `fx_applied_at` datetime DEFAULT NULL,
  `payment_type` enum('COURSE','BUNDLE','CERTIFICATE','CONSULTATION','BOOK','CARNEH','OTHER') DEFAULT NULL,
  `payment_method` varchar(50) DEFAULT NULL,
  `transaction_id` varchar(255) DEFAULT NULL,
  `is_installment` tinyint(1) NOT NULL DEFAULT 0,
  `course_expected` decimal(12,2) DEFAULT NULL,
  `discount` decimal(12,2) DEFAULT NULL,
  `date` datetime NOT NULL,
  `note` text DEFAULT NULL,
  `staff_id` varchar(36) DEFAULT NULL,
  `status` enum('pending','paid','failed','refunded') NOT NULL DEFAULT 'paid',
  `created_at` datetime NOT NULL DEFAULT current_timestamp(),
  `tenant_id` varchar(64) NOT NULL DEFAULT 'tenant-default',
  `branch_id` varchar(36) DEFAULT NULL,
  `deleted_at` timestamp NULL DEFAULT NULL,
  `staff_name` varchar(255) DEFAULT NULL,
  `from_account` varchar(255) DEFAULT NULL,
  `sender_name` varchar(255) DEFAULT NULL,
  `source` varchar(50) DEFAULT NULL,
  `item_title` varchar(255) DEFAULT NULL,
  `cert_type` varchar(100) DEFAULT NULL,
  `certificate_request_id` varchar(36) DEFAULT NULL,
  `review_overdue_notified_at` datetime DEFAULT NULL COMMENT 'When the >24h pending-review alert was raised for this payment.',
  `linked_transfer_id` varchar(36) DEFAULT NULL,
  `proof_url` varchar(500) DEFAULT NULL,
  `payment_no` bigint(20) NOT NULL AUTO_INCREMENT,
  `receipt_no` int(11) DEFAULT NULL,
  `transaction_key` varchar(191) GENERATED ALWAYS AS (nullif(lcase(replace(replace(replace(replace(replace(trim(`transaction_id`) collate utf8mb4_unicode_ci,' ',''),'-',''),convert(char(9) using utf8mb4),''),convert(char(10) using utf8mb4),''),convert(char(13) using utf8mb4),'')),'')) STORED,
  `income_no` int(11) DEFAULT NULL,
  `disbursement_no` int(11) DEFAULT NULL,
  `refund_of_payment_id` varchar(100) DEFAULT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_payments_no` (`payment_no`),
  UNIQUE KEY `idx_payments_txn` (`transaction_id`),
  KEY `idx_payments_date` (`date`),
  KEY `fk_payments_bundle` (`bundle_id`),
  KEY `idx_payments_deleted` (`deleted_at`),
  KEY `idx_payments_status_date` (`status`,`date`),
  KEY `idx_payments_course_id` (`course_id`),
  KEY `idx_payments_branch` (`branch`),
  KEY `idx_pay_staff_date` (`staff_id`,`date`,`status`),
  KEY `idx_status_branch` (`status`,`branch`),
  KEY `idx_payments_tenant_date` (`tenant_id`,`date`),
  KEY `idx_payments_tenant_amount_egp` (`tenant_id`,`status`,`date`,`amount_egp`),
  KEY `idx_payments_subscriber_status_created` (`subscriber_id`,`status`,`created_at`),
  KEY `idx_payments_certificate_request` (`tenant_id`,`certificate_request_id`),
  KEY `fk_payments_certificate_request` (`certificate_request_id`),
  KEY `idx_payments_tenant_branch_date_status` (`tenant_id`,`branch_id`,`date`,`status`,`deleted_at`),
  KEY `idx_payments_tenant_staff_status_date` (`tenant_id`,`staff_id`,`status`,`date`),
  KEY `idx_payments_pending_review` (`tenant_id`,`status`,`review_overdue_notified_at`),
  KEY `idx_payments_linked_transfer` (`tenant_id`,`linked_transfer_id`),
  CONSTRAINT `fk_payments_bundle` FOREIGN KEY (`bundle_id`) REFERENCES `bundles` (`id`) ON DELETE SET NULL,
  CONSTRAINT `fk_payments_certificate_request` FOREIGN KEY (`certificate_request_id`) REFERENCES `certificate_requests` (`id`) ON DELETE SET NULL,
  CONSTRAINT `fk_payments_course` FOREIGN KEY (`course_id`) REFERENCES `courses` (`id`) ON DELETE SET NULL,
  CONSTRAINT `fk_payments_subscriber` FOREIGN KEY (`subscriber_id`) REFERENCES `subscribers` (`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `paymob_order_links`
--

/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8mb4 */;
CREATE TABLE `paymob_order_links` (
  `tenant_id` varchar(64) NOT NULL,
  `paymob_order_id` varchar(64) NOT NULL,
  `order_id` varchar(36) NOT NULL,
  `created_at` datetime NOT NULL DEFAULT current_timestamp(),
  PRIMARY KEY (`tenant_id`,`paymob_order_id`),
  KEY `idx_paymob_order_links_order` (`tenant_id`,`order_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `payroll_items`
--

/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8mb4 */;
CREATE TABLE `payroll_items` (
  `id` varchar(36) NOT NULL DEFAULT (uuid()),
  `payroll_run_id` varchar(36) NOT NULL,
  `staff_id` varchar(36) NOT NULL,
  `base_salary` decimal(10,2) NOT NULL DEFAULT 0.00,
  `allowances_json` longtext DEFAULT NULL CHECK (json_valid(`allowances_json`)),
  `total_allowances` decimal(10,2) NOT NULL DEFAULT 0.00,
  `commission` decimal(10,2) NOT NULL DEFAULT 0.00,
  `bonus` decimal(10,2) NOT NULL DEFAULT 0.00,
  `bonus_note` text DEFAULT NULL,
  `late_deductions` decimal(10,2) NOT NULL DEFAULT 0.00,
  `absence_deductions` decimal(10,2) NOT NULL DEFAULT 0.00,
  `advance_deductions` decimal(10,2) NOT NULL DEFAULT 0.00,
  `other_deductions` decimal(10,2) NOT NULL DEFAULT 0.00,
  `deductions_note` text DEFAULT NULL,
  `net_salary` decimal(10,2) NOT NULL DEFAULT 0.00,
  `attendance_days` int(11) DEFAULT NULL,
  `absent_days` int(11) DEFAULT NULL,
  `late_minutes` int(11) DEFAULT NULL,
  `commission_count` int(11) DEFAULT NULL,
  `calculation_details` longtext DEFAULT NULL CHECK (json_valid(`calculation_details`)),
  `is_manual_override` tinyint(1) NOT NULL DEFAULT 0,
  `override_by` varchar(36) DEFAULT NULL,
  `created_at` datetime NOT NULL DEFAULT current_timestamp(),
  `tenant_id` varchar(36) DEFAULT 'tenant-default',
  `branch_id` varchar(36) NOT NULL DEFAULT 'branch-other',
  PRIMARY KEY (`id`),
  UNIQUE KEY `uniq_payroll_item` (`payroll_run_id`,`staff_id`),
  KEY `idx_pi_staff` (`staff_id`),
  KEY `idx_payroll_items_tenant_branch` (`tenant_id`,`branch_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `payroll_period_locks`
--

/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8mb4 */;
CREATE TABLE `payroll_period_locks` (
  `tenant_id` varchar(64) NOT NULL,
  `year` smallint(5) unsigned NOT NULL,
  `month` tinyint(3) unsigned NOT NULL,
  `updated_at` datetime NOT NULL DEFAULT current_timestamp() ON UPDATE current_timestamp(),
  PRIMARY KEY (`tenant_id`,`year`,`month`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `payroll_runs`
--

/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8mb4 */;
CREATE TABLE `payroll_runs` (
  `id` varchar(36) NOT NULL DEFAULT (uuid()),
  `month` tinyint(3) unsigned NOT NULL,
  `year` smallint(5) unsigned NOT NULL,
  `status` enum('DRAFT','CALCULATED','APPROVED','PAID','CANCELLED') NOT NULL DEFAULT 'DRAFT',
  `total_amount` decimal(12,2) NOT NULL DEFAULT 0.00,
  `employee_count` int(11) NOT NULL DEFAULT 0,
  `currency` enum('EGP','SAR','USD') NOT NULL DEFAULT 'EGP',
  `notes` text DEFAULT NULL,
  `calculated_by` varchar(36) DEFAULT NULL,
  `approved_by` varchar(36) DEFAULT NULL,
  `paid_by` varchar(36) DEFAULT NULL,
  `calculated_at` datetime DEFAULT NULL,
  `approved_at` datetime DEFAULT NULL,
  `paid_at` datetime DEFAULT NULL,
  `created_at` datetime NOT NULL DEFAULT current_timestamp(),
  `tenant_id` varchar(36) DEFAULT 'tenant-default',
  `branch_id` varchar(36) NOT NULL DEFAULT 'branch-other',
  PRIMARY KEY (`id`),
  UNIQUE KEY `uniq_payroll_run_scope` (`tenant_id`,`branch_id`,`month`,`year`),
  KEY `idx_pr_status` (`status`),
  KEY `idx_payroll_runs_tenant_branch` (`tenant_id`,`branch_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `performance_appraisals`
--

/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8mb4 */;
CREATE TABLE `performance_appraisals` (
  `id` varchar(36) NOT NULL DEFAULT (uuid()),
  `staff_id` varchar(36) NOT NULL,
  `reviewer_email` varchar(200) DEFAULT NULL,
  `reviewer_id` varchar(100) DEFAULT NULL,
  `period_month` tinyint(4) NOT NULL COMMENT '1-12',
  `period_year` smallint(6) NOT NULL,
  `kpi_scores` longtext DEFAULT NULL COMMENT 'array of {kpi,target,achieved,score}' CHECK (json_valid(`kpi_scores`)),
  `evidence_json` longtext CHARACTER SET utf8mb4 COLLATE utf8mb4_bin DEFAULT NULL CHECK (json_valid(`evidence_json`)),
  `overall_score` decimal(5,2) DEFAULT NULL COMMENT '0-100',
  `grade` varchar(10) DEFAULT NULL COMMENT 'A/B/C/D',
  `notes` text DEFAULT NULL,
  `status` enum('draft','submitted','approved') NOT NULL DEFAULT 'draft',
  `submitted_at` datetime DEFAULT NULL,
  `approved_by` varchar(100) DEFAULT NULL,
  `approved_at` datetime DEFAULT NULL,
  `created_at` datetime NOT NULL DEFAULT current_timestamp(),
  `updated_at` datetime NOT NULL DEFAULT current_timestamp() ON UPDATE current_timestamp(),
  `tenant_id` varchar(64) NOT NULL DEFAULT 'tenant-default',
  PRIMARY KEY (`id`),
  KEY `idx_pa_staff` (`staff_id`),
  KEY `idx_pa_period` (`period_year`,`period_month`),
  KEY `idx_appraisals_tenant` (`tenant_id`,`staff_id`,`period_year`,`period_month`),
  KEY `idx_appraisal_workflow` (`tenant_id`,`status`,`period_year`,`period_month`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `physical_checkins`
--

/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8mb4 */;
CREATE TABLE `physical_checkins` (
  `id` varchar(36) NOT NULL,
  `tenant_id` varchar(36) DEFAULT NULL,
  `subscriber_id` varchar(36) NOT NULL,
  `branch_id` varchar(100) DEFAULT NULL,
  `source` varchar(60) NOT NULL DEFAULT 'manual',
  `checked_in_at` datetime NOT NULL DEFAULT current_timestamp(),
  `checked_in_by` varchar(255) DEFAULT NULL,
  `notes` text DEFAULT NULL,
  PRIMARY KEY (`id`),
  KEY `idx_physical_checkins_subscriber` (`subscriber_id`,`checked_in_at`),
  KEY `idx_physical_checkins_tenant` (`tenant_id`),
  KEY `idx_checkins_dedupe` (`tenant_id`,`subscriber_id`,`branch_id`,`checked_in_at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `physical_classrooms`
--

/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8mb4 */;
CREATE TABLE `physical_classrooms` (
  `id` varchar(36) NOT NULL,
  `tenant_id` varchar(36) DEFAULT NULL,
  `branch_id` varchar(100) DEFAULT NULL,
  `name` varchar(200) NOT NULL,
  `capacity` int(11) NOT NULL DEFAULT 0,
  `is_active` tinyint(1) NOT NULL DEFAULT 1,
  `created_at` datetime NOT NULL DEFAULT current_timestamp(),
  PRIMARY KEY (`id`),
  KEY `idx_physical_classrooms_branch` (`branch_id`),
  KEY `idx_physical_classrooms_tenant` (`tenant_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `privacy_requests`
--

/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8mb4 */;
CREATE TABLE `privacy_requests` (
  `id` varchar(36) NOT NULL,
  `tenant_id` varchar(64) NOT NULL,
  `subscriber_id` varchar(64) NOT NULL,
  `requester_user_id` varchar(100) DEFAULT NULL,
  `requester_type` enum('client','admin') NOT NULL DEFAULT 'client',
  `request_type` enum('export','erasure') NOT NULL,
  `status` enum('pending','processing','completed','rejected','blocked','failed') NOT NULL DEFAULT 'pending',
  `reason` varchar(1000) DEFAULT NULL,
  `decision_note` varchar(1000) DEFAULT NULL,
  `legal_hold_reason` varchar(1000) DEFAULT NULL,
  `due_at` datetime NOT NULL,
  `handled_by` varchar(100) DEFAULT NULL,
  `completed_at` datetime DEFAULT NULL,
  `evidence_json` longtext CHARACTER SET utf8mb4 COLLATE utf8mb4_bin DEFAULT NULL CHECK (json_valid(`evidence_json`)),
  `evidence_hash` char(64) DEFAULT NULL,
  `created_at` timestamp NOT NULL DEFAULT current_timestamp(),
  `updated_at` timestamp NOT NULL DEFAULT current_timestamp() ON UPDATE current_timestamp(),
  PRIMARY KEY (`id`),
  KEY `idx_privacy_requests_tenant_status_due` (`tenant_id`,`status`,`due_at`),
  KEY `idx_privacy_requests_subject` (`tenant_id`,`subscriber_id`,`created_at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `promo_codes`
--

/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8mb4 */;
CREATE TABLE `promo_codes` (
  `id` varchar(36) NOT NULL,
  `tenant_id` varchar(64) NOT NULL DEFAULT 'tenant-default',
  `code` varchar(50) NOT NULL,
  `description` varchar(255) DEFAULT NULL,
  `discount_type` enum('percent','fixed') NOT NULL DEFAULT 'percent',
  `discount_value` decimal(10,2) NOT NULL DEFAULT 0.00,
  `min_order_amount` decimal(10,2) DEFAULT 0.00,
  `max_uses` int(11) DEFAULT NULL,
  `used_count` int(11) NOT NULL DEFAULT 0,
  `expires_at` datetime DEFAULT NULL,
  `active` tinyint(1) NOT NULL DEFAULT 1,
  `created_by` varchar(255) DEFAULT NULL,
  `created_at` datetime NOT NULL DEFAULT current_timestamp(),
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_promo_tenant_code` (`tenant_id`,`code`),
  KEY `idx_promo_active` (`active`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `push_subscriptions`
--

/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8mb4 */;
CREATE TABLE `push_subscriptions` (
  `id` varchar(36) NOT NULL,
  `tenant_id` varchar(36) DEFAULT NULL,
  `user_uid` varchar(100) DEFAULT NULL,
  `subscriber_id` varchar(36) DEFAULT NULL,
  `staff_id` varchar(36) DEFAULT NULL,
  `is_admin` tinyint(1) NOT NULL DEFAULT 0,
  `endpoint_hash` char(64) NOT NULL,
  `subscription_json` longtext CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL CHECK (json_valid(`subscription_json`)),
  `user_agent` varchar(500) DEFAULT NULL,
  `is_active` tinyint(1) NOT NULL DEFAULT 1,
  `last_sent_at` datetime DEFAULT NULL,
  `last_error` text DEFAULT NULL,
  `created_at` datetime NOT NULL DEFAULT current_timestamp(),
  `updated_at` datetime NOT NULL DEFAULT current_timestamp() ON UPDATE current_timestamp(),
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_push_tenant_endpoint` (`tenant_id`,`endpoint_hash`),
  KEY `idx_push_subscriber` (`subscriber_id`),
  KEY `idx_push_uid` (`user_uid`),
  KEY `idx_push_active` (`is_active`),
  KEY `idx_push_tenant` (`tenant_id`),
  KEY `idx_push_tenant_staff` (`tenant_id`,`staff_id`,`is_active`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `queue_jobs`
--

/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8mb4 */;
CREATE TABLE `queue_jobs` (
  `id` varchar(36) NOT NULL,
  `tenant_id` varchar(64) NOT NULL DEFAULT 'tenant-default',
  `queue_name` varchar(120) NOT NULL,
  `job_name` varchar(160) NOT NULL,
  `status` enum('pending','processing','completed','failed','cancelled') NOT NULL DEFAULT 'pending',
  `priority` int(11) NOT NULL DEFAULT 0,
  `attempts` int(11) NOT NULL DEFAULT 0,
  `max_attempts` int(11) NOT NULL DEFAULT 3,
  `payload_json` longtext CHARACTER SET utf8mb4 COLLATE utf8mb4_bin DEFAULT NULL CHECK (json_valid(`payload_json`)),
  `error_message` text DEFAULT NULL,
  `run_after` datetime DEFAULT NULL,
  `locked_at` datetime DEFAULT NULL,
  `completed_at` datetime DEFAULT NULL,
  `created_at` timestamp NOT NULL DEFAULT current_timestamp(),
  `updated_at` timestamp NOT NULL DEFAULT current_timestamp() ON UPDATE current_timestamp(),
  PRIMARY KEY (`id`),
  KEY `idx_queue_jobs_pickup` (`queue_name`,`status`,`priority`,`run_after`,`created_at`),
  KEY `idx_queue_jobs_tenant_status` (`tenant_id`,`status`,`created_at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `quiz_attempts`
--

/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8mb4 */;
CREATE TABLE `quiz_attempts` (
  `id` varchar(36) NOT NULL DEFAULT (uuid()),
  `subscriber_id` varchar(36) NOT NULL,
  `course_id` varchar(36) NOT NULL,
  `quiz_id` varchar(36) NOT NULL,
  `answers_json` text NOT NULL,
  `score` double NOT NULL,
  `passed` tinyint(1) NOT NULL,
  `taken_at` datetime NOT NULL DEFAULT current_timestamp(),
  `tenant_id` varchar(36) NOT NULL DEFAULT 'tenant-default',
  PRIMARY KEY (`id`),
  KEY `idx_qa_subscriber` (`subscriber_id`),
  KEY `idx_qa_quiz` (`quiz_id`),
  KEY `fk_qa_course` (`course_id`),
  KEY `idx_quiz_attempts_tenant` (`tenant_id`,`subscriber_id`),
  KEY `idx_quiz_attempts_daily_limit` (`tenant_id`,`subscriber_id`,`quiz_id`,`taken_at`),
  CONSTRAINT `fk_qa_course` FOREIGN KEY (`course_id`) REFERENCES `courses` (`id`) ON DELETE CASCADE,
  CONSTRAINT `fk_qa_quiz` FOREIGN KEY (`quiz_id`) REFERENCES `course_quizzes` (`id`) ON DELETE CASCADE,
  CONSTRAINT `fk_qa_subscriber` FOREIGN KEY (`subscriber_id`) REFERENCES `subscribers` (`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `recruitment_notes`
--

/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8mb4 */;
CREATE TABLE `recruitment_notes` (
  `id` varchar(36) NOT NULL DEFAULT (uuid()),
  `tenant_id` varchar(64) NOT NULL DEFAULT 'tenant-default',
  `ref_type` enum('join_us','applicant') NOT NULL,
  `ref_id` varchar(36) NOT NULL,
  `kind` enum('note','contact','evaluation','first_call') NOT NULL DEFAULT 'note',
  `body` text NOT NULL,
  `author_id` varchar(36) DEFAULT NULL,
  `author_name` varchar(200) DEFAULT NULL,
  `created_at` datetime NOT NULL DEFAULT current_timestamp(),
  PRIMARY KEY (`id`),
  KEY `idx_recruitment_notes_ref` (`tenant_id`,`ref_type`,`ref_id`,`created_at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `recurring_expenses`
--

/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8mb4 */;
CREATE TABLE `recurring_expenses` (
  `id` varchar(36) NOT NULL DEFAULT (uuid()),
  `title` varchar(200) NOT NULL,
  `amount_egp` decimal(12,2) NOT NULL,
  `category` varchar(100) DEFAULT NULL,
  `notes` text DEFAULT NULL,
  `frequency` enum('monthly','weekly','quarterly','yearly') NOT NULL DEFAULT 'monthly',
  `day_of_month` tinyint(4) DEFAULT 1,
  `is_active` tinyint(1) DEFAULT 1,
  `last_run` date DEFAULT NULL,
  `created_at` timestamp NULL DEFAULT current_timestamp(),
  `created_by` varchar(200) DEFAULT NULL,
  `tenant_id` varchar(64) NOT NULL DEFAULT 'tenant-default',
  `branch` varchar(50) DEFAULT NULL,
  `branch_id` varchar(36) DEFAULT NULL,
  `box_method` varchar(100) DEFAULT NULL,
  `deleted_at` timestamp NULL DEFAULT NULL,
  PRIMARY KEY (`id`),
  KEY `idx_recurring_expenses_tenant` (`tenant_id`),
  KEY `idx_recurring_expenses_tenant_branch_active` (`tenant_id`,`branch_id`,`deleted_at`,`is_active`),
  KEY `idx_recurring_schedule` (`is_active`,`frequency`,`day_of_month`,`deleted_at`,`last_run`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `referral_codes`
--

/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8mb4 */;
CREATE TABLE IF NOT EXISTS `recruitment_notes` (
  `id` varchar(36) NOT NULL DEFAULT (uuid()),
  `tenant_id` varchar(64) NOT NULL DEFAULT 'tenant-default',
  `ref_type` enum('join_us','applicant') NOT NULL,
  `ref_id` varchar(36) NOT NULL,
  `kind` enum('note','contact','evaluation') NOT NULL DEFAULT 'note',
  `body` text NOT NULL,
  `author_id` varchar(36) DEFAULT NULL,
  `author_name` varchar(200) DEFAULT NULL,
  `created_at` datetime NOT NULL DEFAULT current_timestamp(),
  PRIMARY KEY (`id`),
  KEY `idx_recruitment_notes_ref` (`tenant_id`,`ref_type`,`ref_id`,`created_at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE `staff_documents` (
  `id` varchar(36) NOT NULL DEFAULT (uuid()),
  `tenant_id` varchar(64) NOT NULL DEFAULT 'tenant-default',
  `staff_id` varchar(36) NOT NULL,
  `doc_type` enum('NATIONAL_ID','PHOTOS','QUALIFICATION','BIRTH_CERT','WORK_STUB','INSURANCE_PRINT','MILITARY') NOT NULL,
  `received` tinyint(1) NOT NULL DEFAULT 0,
  `note` varchar(500) DEFAULT NULL,
  `updated_by` varchar(36) DEFAULT NULL,
  `updated_at` datetime NOT NULL DEFAULT current_timestamp() ON UPDATE current_timestamp(),
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_staff_doc` (`tenant_id`,`staff_id`,`doc_type`),
  KEY `idx_staff_documents_staff` (`tenant_id`,`staff_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE `referral_codes` (
  `id` varchar(36) NOT NULL,
  `subscriber_id` varchar(36) NOT NULL,
  `code` varchar(20) NOT NULL,
  `uses` int(11) NOT NULL DEFAULT 0,
  `earnings` decimal(10,2) NOT NULL DEFAULT 0.00,
  `created_at` datetime NOT NULL DEFAULT current_timestamp(),
  `tenant_id` varchar(36) NOT NULL DEFAULT 'tenant-default',
  PRIMARY KEY (`id`),
  UNIQUE KEY `subscriber_id` (`subscriber_id`),
  UNIQUE KEY `code` (`code`),
  KEY `idx_referral_codes_tenant` (`tenant_id`,`subscriber_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `refund_requests`
--

/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8mb4 */;
CREATE TABLE `refund_requests` (
  `id` varchar(36) NOT NULL,
  `tenant_id` varchar(36) NOT NULL DEFAULT 'tenant-default',
  `branch_id` varchar(36) DEFAULT NULL,
  `subscriber_id` varchar(36) NOT NULL,
  `payment_id` varchar(100) DEFAULT NULL,
  `amount` decimal(10,2) NOT NULL DEFAULT 0.00,
  `currency` varchar(10) DEFAULT 'EGP',
  `reason` text DEFAULT NULL,
  `status` enum('PENDING','APPROVED','REJECTED','HANDLING','REFUNDED') DEFAULT 'PENDING',
  `admin_note` text DEFAULT NULL,
  `refund_method` varchar(100) DEFAULT NULL,
  `created_at` datetime DEFAULT current_timestamp(),
  `resolved_at` datetime DEFAULT NULL,
  `resolved_by` varchar(100) DEFAULT NULL,
  `refunded_amount` decimal(12,2) DEFAULT NULL,
  `decision_note` text DEFAULT NULL,
  `escalated_at` datetime DEFAULT NULL,
  `escalated_by` varchar(36) DEFAULT NULL,
  `blamed_staff_id` varchar(36) DEFAULT NULL,
  `blame_note` text DEFAULT NULL,
  `deleted_at` datetime DEFAULT NULL,
  `refunded_at` datetime DEFAULT NULL,
  `course_item` varchar(80) DEFAULT NULL,
  `ticket_id` varchar(36) DEFAULT NULL,
  `ticket_code` varchar(20) DEFAULT NULL,
  `ticket_history` mediumtext DEFAULT NULL,
  `created_by` varchar(100) DEFAULT NULL,
  `refund_type` varchar(20) DEFAULT NULL,
  PRIMARY KEY (`id`),
  KEY `idx_subscriber` (`subscriber_id`),
  KEY `idx_status` (`status`),
  KEY `idx_refund_tenant_ticket` (`tenant_id`,`ticket_id`),
  KEY `idx_refunds_tenant_created` (`tenant_id`,`created_at`),
  KEY `idx_refund_status_created` (`status`,`created_at`),
  KEY `idx_refund_payment` (`payment_id`),
  KEY `idx_refund_tenant` (`tenant_id`),
  KEY `idx_refund_tenant_subscriber_status` (`tenant_id`,`subscriber_id`,`status`),
  KEY `idx_refund_tenant_payment` (`tenant_id`,`payment_id`),
  KEY `idx_refund_requests_status` (`tenant_id`,`status`,`created_at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `refunds`
--

/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8mb4 */;
CREATE TABLE `refunds` (
  `id` varchar(64) NOT NULL,
  `tenant_id` varchar(64) NOT NULL DEFAULT 'mahad',
  `payment_id` varchar(100) DEFAULT NULL,
  `subscriber_id` varchar(64) DEFAULT NULL,
  `amount` decimal(12,2) NOT NULL,
  `currency` varchar(8) NOT NULL DEFAULT 'EGP',
  `reason` varchar(500) DEFAULT NULL,
  `status` enum('requested','approved','rejected','done') NOT NULL DEFAULT 'requested',
  `requested_by` varchar(120) DEFAULT NULL,
  `approved_by` varchar(120) DEFAULT NULL,
  `journal_posted` tinyint(1) NOT NULL DEFAULT 0,
  `created_at` timestamp NOT NULL DEFAULT current_timestamp(),
  `resolved_at` timestamp NULL DEFAULT NULL,
  PRIMARY KEY (`id`),
  KEY `idx_refund_payment` (`payment_id`),
  KEY `idx_refund_status` (`tenant_id`,`status`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `receipt_counters`
--

/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `receipt_counters` (
  `tenant_id` varchar(64) NOT NULL,
  `branch` varchar(32) NOT NULL,
  `last_no` int(11) NOT NULL DEFAULT 0,
  PRIMARY KEY (`tenant_id`,`branch`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `reminder_log`
--

/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8mb4 */;
CREATE TABLE `reminder_log` (
  `id` int(11) NOT NULL AUTO_INCREMENT,
  `type` enum('followup','payment_due') NOT NULL,
  `ref_id` varchar(64) NOT NULL,
  `sent_at` timestamp NULL DEFAULT current_timestamp(),
  `tenant_id` varchar(36) NOT NULL DEFAULT 'tenant-default',
  PRIMARY KEY (`id`),
  UNIQUE KEY `uniq_type_ref_day` (`type`,`ref_id`,`sent_at`),
  KEY `idx_reminder_log_tenant_sent` (`tenant_id`,`sent_at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `retargeting_log`
--

/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8mb4 */;
CREATE TABLE `retargeting_log` (
  `id` varchar(36) NOT NULL DEFAULT (uuid()),
  `tenant_id` varchar(64) NOT NULL DEFAULT 'tenant-default',
  `lead_id` varchar(36) NOT NULL,
  `channel` enum('WHATSAPP','EMAIL') NOT NULL,
  `template` varchar(100) NOT NULL,
  `status` enum('SENT','FAILED') NOT NULL DEFAULT 'SENT',
  `error` text DEFAULT NULL,
  `sent_at` datetime NOT NULL DEFAULT current_timestamp(),
  PRIMARY KEY (`id`),
  KEY `idx_retarget_lead` (`lead_id`),
  KEY `idx_retargeting_tenant_lead` (`tenant_id`,`lead_id`,`sent_at`),
  CONSTRAINT `fk_retarget_lead` FOREIGN KEY (`lead_id`) REFERENCES `leads` (`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `payment_branch_reviews`
--

/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8mb4 */;
CREATE TABLE `payment_branch_reviews` (
  `tenant_id` varchar(64) NOT NULL,
  `payment_id` varchar(64) NOT NULL,
  `reviewed_at` datetime DEFAULT NULL,
  `reviewed_by` varchar(191) DEFAULT NULL,
  `note` varchar(1000) DEFAULT NULL,
  `noted_by` varchar(191) DEFAULT NULL,
  `noted_at` datetime DEFAULT NULL,
  PRIMARY KEY (`tenant_id`,`payment_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `page_views`
--

/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8mb4 */;
CREATE TABLE `page_views` (
  `day` date NOT NULL,
  `tenant_id` varchar(64) NOT NULL,
  `page` varchar(64) NOT NULL,
  `staff_key` varchar(100) NOT NULL,
  `role` varchar(40) NOT NULL DEFAULT '',
  `opens` int(10) unsigned NOT NULL DEFAULT 0,
  `last_seen` datetime DEFAULT NULL,
  PRIMARY KEY (`day`,`tenant_id`,`page`,`staff_key`),
  KEY `idx_page_views_page` (`tenant_id`,`page`,`day`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `route_usage`
--

/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8mb4 */;
CREATE TABLE `route_usage` (
  `day` date NOT NULL,
  `method` varchar(8) NOT NULL,
  `route` varchar(190) NOT NULL,
  `hits` int(10) unsigned NOT NULL DEFAULT 0,
  `errors` int(10) unsigned NOT NULL DEFAULT 0,
  `last_seen` datetime DEFAULT NULL,
  PRIMARY KEY (`day`,`method`,`route`),
  KEY `idx_route_usage_route` (`route`,`method`,`day`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `leads_created_daily`
--

/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8mb4 */;
CREATE TABLE `leads_created_daily` (
  `tenant_id` varchar(64) NOT NULL,
  `day` date NOT NULL,
  `branch` varchar(20) NOT NULL DEFAULT '',
  `owner_id` varchar(36) NOT NULL DEFAULT '',
  `converted` tinyint(4) NOT NULL DEFAULT 0,
  `n` int(11) NOT NULL DEFAULT 0,
  PRIMARY KEY (`tenant_id`,`day`,`branch`,`owner_id`,`converted`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `leads_score_agg`
--

/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8mb4 */;
CREATE TABLE `leads_score_agg` (
  `tenant_id` varchar(64) NOT NULL,
  `status` varchar(50) NOT NULL,
  `owner_id` varchar(36) NOT NULL DEFAULT '',
  `branch` varchar(20) NOT NULL DEFAULT '',
  `scored_n` int(11) NOT NULL DEFAULT 0,
  `score_sum` bigint(20) NOT NULL DEFAULT 0,
  `band_high` int(11) NOT NULL DEFAULT 0,
  `band_mid` int(11) NOT NULL DEFAULT 0,
  `band_low` int(11) NOT NULL DEFAULT 0,
  PRIMARY KEY (`tenant_id`,`status`,`owner_id`,`branch`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `leads_stats_agg`
--

/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8mb4 */;
CREATE TABLE `leads_stats_agg` (
  `tenant_id` varchar(64) NOT NULL,
  `status` varchar(50) NOT NULL,
  `owner_id` varchar(36) NOT NULL DEFAULT '',
  `cs_id` varchar(36) NOT NULL DEFAULT '',
  `source` varchar(255) NOT NULL DEFAULT '',
  `branch` varchar(20) NOT NULL DEFAULT '',
  `n` int(11) NOT NULL DEFAULT 0,
  `deal_sum` decimal(18,2) NOT NULL DEFAULT 0.00,
  PRIMARY KEY (`tenant_id`,`status`,`owner_id`,`cs_id`,`source`,`branch`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `saas_plans`
--

/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8mb4 */;
CREATE TABLE `saas_plans` (
  `id` varchar(36) NOT NULL,
  `plan_key` varchar(120) NOT NULL,
  `name` varchar(255) NOT NULL,
  `billing_cycle` enum('monthly','quarterly','yearly','custom') NOT NULL DEFAULT 'monthly',
  `base_price` decimal(12,2) NOT NULL DEFAULT 0.00,
  `currency` varchar(10) NOT NULL DEFAULT 'EGP',
  `feature_limits_json` longtext CHARACTER SET utf8mb4 COLLATE utf8mb4_bin DEFAULT NULL CHECK (json_valid(`feature_limits_json`)),
  `is_active` tinyint(1) NOT NULL DEFAULT 1,
  `created_at` timestamp NOT NULL DEFAULT current_timestamp(),
  `updated_at` timestamp NOT NULL DEFAULT current_timestamp() ON UPDATE current_timestamp(),
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_saas_plans_key` (`plan_key`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `salary_advances`
--

/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8mb4 */;
CREATE TABLE `salary_advances` (
  `id` varchar(36) NOT NULL DEFAULT (uuid()),
  `tenant_id` varchar(64) NOT NULL DEFAULT 'tenant-default',
  `staff_id` varchar(36) NOT NULL,
  `amount` decimal(10,2) NOT NULL,
  `recovered_amount` decimal(10,2) NOT NULL DEFAULT 0.00 COMMENT 'Migration 385: how much of the advance paid payroll runs have taken back so far.',
  `currency` enum('EGP','SAR','USD') NOT NULL DEFAULT 'EGP',
  `reason` text DEFAULT NULL,
  `requested_by` varchar(36) DEFAULT NULL,
  `status` enum('PENDING','APPROVED','DISBURSED','DEDUCTED','REJECTED','CANCELLED') NOT NULL DEFAULT 'PENDING',
  `deduct_month` tinyint(3) unsigned DEFAULT NULL,
  `deduct_year` smallint(5) unsigned DEFAULT NULL,
  `approved_by` varchar(36) DEFAULT NULL,
  `disbursed_by` varchar(36) DEFAULT NULL,
  `approved_at` datetime DEFAULT NULL,
  `deducted_payroll_run_id` varchar(36) DEFAULT NULL,
  `disbursed_at` datetime DEFAULT NULL,
  `journal_entry_id` varchar(36) DEFAULT NULL,
  `created_at` datetime NOT NULL DEFAULT current_timestamp(),
  `installments` tinyint(3) unsigned NOT NULL DEFAULT 1,
  `disbursement_no` int(11) DEFAULT NULL,
  PRIMARY KEY (`id`),
  KEY `idx_advances_staff` (`staff_id`),
  KEY `idx_adv_staff_month` (`staff_id`,`deduct_month`,`deduct_year`),
  KEY `idx_salary_advances_tenant` (`tenant_id`,`staff_id`,`status`),
  KEY `idx_advances_requester` (`tenant_id`,`requested_by`,`status`),
  KEY `idx_advances_payroll_run` (`tenant_id`,`deducted_payroll_run_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `salary_payouts` (migration 390: a salary paid out of a cash box, for one person and one month)
--

CREATE TABLE `salary_payouts` (
  `id` varchar(36) NOT NULL,
  `tenant_id` varchar(64) NOT NULL,
  `payee_type` enum('employee','lecturer') NOT NULL,
  `staff_id` varchar(36) NOT NULL,
  `payroll_run_id` varchar(36) DEFAULT NULL,
  `payroll_item_id` varchar(36) DEFAULT NULL,
  `period_month` tinyint(3) unsigned NOT NULL,
  `period_year` smallint(5) unsigned NOT NULL,
  `amount` decimal(14,2) NOT NULL,
  `currency` varchar(3) NOT NULL DEFAULT 'EGP',
  `box_method` varchar(191) NOT NULL,
  `withdrawal_id` varchar(36) DEFAULT NULL,
  `journal_entry_id` varchar(36) DEFAULT NULL,
  `idempotency_key` varchar(64) DEFAULT NULL,
  `note` varchar(500) DEFAULT NULL,
  `paid_by` varchar(255) DEFAULT NULL,
  `paid_at` datetime NOT NULL DEFAULT current_timestamp(),
  `voided_at` datetime DEFAULT NULL,
  `voided_by` varchar(255) DEFAULT NULL,
  `disbursement_no` int(11) DEFAULT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_salary_payouts_idempotency` (`tenant_id`,`idempotency_key`),
  KEY `idx_salary_payouts_person` (`tenant_id`,`staff_id`,`period_year`,`period_month`),
  KEY `idx_salary_payouts_item` (`tenant_id`,`payroll_item_id`),
  KEY `idx_salary_payouts_run` (`tenant_id`,`payroll_run_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

--
-- Table structure for tables `dokki_certificate_requests` and `dokki_certificate_request_items` (migration 393: the Dokki branch's requests for institute certificates)
--

CREATE TABLE dokki_certificate_requests (
  id varchar(36) NOT NULL,
  tenant_id varchar(64) NOT NULL,
  branch_id varchar(36) NOT NULL DEFAULT 'branch-daqqi',
  round_id varchar(36) NOT NULL,
  round_code varchar(50) NULL DEFAULT NULL,
  course_id varchar(36) NOT NULL,
  status ENUM('RECEIVED','PRINTED','SHIPPED','DELIVERED') NOT NULL DEFAULT 'RECEIVED',
  note varchar(500) NULL DEFAULT NULL,
  requested_by varchar(36) NULL DEFAULT NULL,
  requested_by_name varchar(255) NULL DEFAULT NULL,
  requested_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  printed_at DATETIME NULL DEFAULT NULL,
  printed_by varchar(255) NULL DEFAULT NULL,
  shipped_at DATETIME NULL DEFAULT NULL,
  shipped_by varchar(255) NULL DEFAULT NULL,
  delivered_at DATETIME NULL DEFAULT NULL,
  delivered_by varchar(255) NULL DEFAULT NULL,
  PRIMARY KEY (id),
  KEY idx_dokki_cert_req_tenant (tenant_id, status, requested_at),
  KEY idx_dokki_cert_req_round (tenant_id, round_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE dokki_certificate_request_items (
  id varchar(36) NOT NULL,
  tenant_id varchar(64) NOT NULL,
  request_id varchar(36) NOT NULL,
  subscriber_id varchar(36) NOT NULL,
  course_id varchar(36) NOT NULL,
  paid_amount DECIMAL(14,2) NOT NULL DEFAULT 0,
  price DECIMAL(14,2) NOT NULL DEFAULT 0,
  completion_id varchar(36) NULL DEFAULT NULL,
  PRIMARY KEY (id),
  UNIQUE KEY uq_dokki_cert_item (tenant_id, request_id, subscriber_id),
  KEY idx_dokki_cert_item_client (tenant_id, subscriber_id, course_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

--
-- Table structure for table `salary_structures`
--

/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8mb4 */;
CREATE TABLE `salary_structures` (
  `id` varchar(36) NOT NULL DEFAULT (uuid()),
  `staff_id` varchar(36) NOT NULL,
  `base_salary` decimal(10,2) NOT NULL DEFAULT 0.00,
  `housing_allowance` decimal(10,2) NOT NULL DEFAULT 0.00,
  `transport_allowance` decimal(10,2) NOT NULL DEFAULT 0.00,
  `other_allowances_json` longtext DEFAULT NULL CHECK (json_valid(`other_allowances_json`)),
  `currency` enum('EGP','SAR','USD') NOT NULL DEFAULT 'EGP',
  `effective_from` date NOT NULL,
  `effective_to` date DEFAULT NULL,
  `status` enum('PENDING','APPROVED','REJECTED') NOT NULL DEFAULT 'PENDING',
  `created_by` varchar(36) DEFAULT NULL,
  `approved_by` varchar(100) DEFAULT NULL,
  `approved_at` datetime DEFAULT NULL,
  `created_at` datetime NOT NULL DEFAULT current_timestamp(),
  `food_allowance` decimal(10,2) NOT NULL DEFAULT 0.00,
  `other_fixed` decimal(10,2) NOT NULL DEFAULT 0.00,
  `deduction_social_insurance` decimal(10,2) NOT NULL DEFAULT 0.00,
  `deduction_tax` decimal(10,2) NOT NULL DEFAULT 0.00,
  `is_insured` tinyint(1) DEFAULT NULL,
  `tenant_id` varchar(64) NOT NULL DEFAULT 'tenant-default',
  PRIMARY KEY (`id`),
  KEY `idx_salary_staff` (`staff_id`),
  KEY `idx_salary_effective` (`staff_id`,`effective_from`),
  KEY `idx_salary_structures_tenant` (`tenant_id`,`staff_id`,`effective_from`),
  KEY `idx_salary_status` (`tenant_id`,`staff_id`,`status`,`effective_from`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `sales_goals`
--

/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8mb4 */;
CREATE TABLE `sales_goals` (
  `id` int(11) NOT NULL AUTO_INCREMENT,
  `tenant_id` varchar(64) NOT NULL DEFAULT 'tenant-default',
  `period` varchar(7) NOT NULL COMMENT 'YYYY-MM',
  `revenue_target` decimal(12,2) DEFAULT 0.00,
  `leads_target` int(11) DEFAULT 0,
  `conversions_target` int(11) DEFAULT 0,
  `new_clients_target` int(11) DEFAULT 0,
  `created_at` timestamp NULL DEFAULT current_timestamp(),
  `updated_at` timestamp NULL DEFAULT current_timestamp() ON UPDATE current_timestamp(),
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_sales_goals_tenant_period` (`tenant_id`,`period`),
  KEY `idx_sales_goals_tenant_updated` (`tenant_id`,`updated_at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `sales_offers`
--

/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8mb4 */;
CREATE TABLE `sales_offers` (
  `id` varchar(36) NOT NULL,
  `tenant_id` varchar(64) NOT NULL DEFAULT 'tenant-default',
  `title` varchar(255) NOT NULL,
  `description` text DEFAULT NULL,
  `kind` enum('discount','bonus') NOT NULL DEFAULT 'discount',
  `value_type` enum('percent','amount') NOT NULL DEFAULT 'percent',
  `value` decimal(12,2) NOT NULL DEFAULT 0.00,
  `scope_type` enum('course','all_courses','bundle','all_bundles','branch') NOT NULL DEFAULT 'all_courses',
  `scope_id` varchar(64) DEFAULT NULL,
  `starts_on` date DEFAULT NULL,
  `ends_on` date DEFAULT NULL,
  `is_active` tinyint(1) NOT NULL DEFAULT 1,
  `created_by` varchar(36) DEFAULT NULL,
  `created_at` datetime NOT NULL DEFAULT current_timestamp(),
  `updated_at` datetime NOT NULL DEFAULT current_timestamp() ON UPDATE current_timestamp(),
  PRIMARY KEY (`id`),
  KEY `idx_offers_tenant_active` (`tenant_id`,`is_active`,`ends_on`),
  KEY `idx_offers_tenant_scope` (`tenant_id`,`scope_type`,`scope_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `sales_targets`
--

/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8mb4 */;
CREATE TABLE `sales_targets` (
  `tenant_id` varchar(64) NOT NULL DEFAULT 'tenant-default',
  `staff_id` varchar(64) NOT NULL,
  `period` varchar(7) NOT NULL COMMENT 'YYYY-MM',
  `revenue_target` decimal(12,2) DEFAULT 0.00,
  `leads_target` int(11) DEFAULT 0,
  `updated_by` varchar(64) DEFAULT NULL,
  `updated_at` timestamp NULL DEFAULT current_timestamp() ON UPDATE current_timestamp(),
  PRIMARY KEY (`tenant_id`,`staff_id`,`period`),
  KEY `idx_sales_targets_tenant_period` (`tenant_id`,`period`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `schema_migrations`
--

/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8mb4 */;
CREATE TABLE `schema_migrations` (
  `version` varchar(255) NOT NULL,
  `checksum` varchar(32) DEFAULT NULL,
  `status` varchar(16) DEFAULT 'applied',
  `applied_at` datetime DEFAULT current_timestamp(),
  PRIMARY KEY (`version`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `site_config`
--

/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8mb4 */;
CREATE TABLE `site_activation_links` (
  `id` varchar(36) NOT NULL,
  `tenant_id` varchar(64) NOT NULL,
  `subscriber_id` varchar(36) NOT NULL,
  `payment_id` varchar(100) NOT NULL,
  `token_hash` char(64) NOT NULL,
  `code_hash` char(64) DEFAULT NULL,
  `code_attempts` tinyint(3) unsigned NOT NULL DEFAULT 0,
  `code_sent_at` datetime DEFAULT NULL,
  `code_resends` tinyint(3) unsigned NOT NULL DEFAULT 0,
  `expires_at` datetime NOT NULL,
  `used_at` datetime DEFAULT NULL,
  `user_id` varchar(36) DEFAULT NULL,
  `created_at` datetime NOT NULL DEFAULT current_timestamp(),
  `pending_email` varchar(255) DEFAULT NULL,
  `email_verified_at` datetime DEFAULT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_site_activation_token` (`token_hash`),
  UNIQUE KEY `uq_site_activation_payment` (`tenant_id`,`payment_id`),
  KEY `idx_site_activation_subscriber` (`tenant_id`,`subscriber_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE `site_config` (
  `key` varchar(100) NOT NULL,
  `value` longtext DEFAULT NULL,
  `updated_at` datetime DEFAULT current_timestamp() ON UPDATE current_timestamp(),
  PRIMARY KEY (`key`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `sla_rules`
--

/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8mb4 */;
CREATE TABLE `sla_rules` (
  `id` varchar(36) NOT NULL DEFAULT (uuid()),
  `priority` enum('LOW','MEDIUM','HIGH','URGENT') NOT NULL,
  `first_response_hours` smallint(6) NOT NULL DEFAULT 24,
  `resolution_hours` smallint(6) NOT NULL DEFAULT 72,
  `is_active` tinyint(1) NOT NULL DEFAULT 1,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_sla_priority` (`priority`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `sms_campaigns`
--

/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8mb4 */;
CREATE TABLE `sms_campaigns` (
  `id` varchar(36) NOT NULL DEFAULT (uuid()),
  `title` varchar(500) NOT NULL,
  `message` text NOT NULL,
  `audience` enum('all','subscribers','leads','manual') NOT NULL DEFAULT 'all',
  `audience_filter` longtext DEFAULT NULL CHECK (json_valid(`audience_filter`)),
  `status` enum('draft','sending','sent','failed') NOT NULL DEFAULT 'draft',
  `sent_count` int(11) NOT NULL DEFAULT 0,
  `fail_count` int(11) NOT NULL DEFAULT 0,
  `sent_at` datetime DEFAULT NULL,
  `created_at` datetime NOT NULL DEFAULT current_timestamp(),
  `created_by` varchar(36) DEFAULT NULL,
  `tenant_id` varchar(36) DEFAULT 'tenant-default',
  PRIMARY KEY (`id`),
  KEY `idx_sms_campaigns_tenant_created` (`tenant_id`,`created_at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `sms_settings`
--

/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8mb4 */;
CREATE TABLE `sms_settings` (
  `id` int(11) NOT NULL AUTO_INCREMENT,
  `provider` varchar(50) DEFAULT 'vonage' COMMENT 'vonage|infobip|custom',
  `api_key` varchar(255) DEFAULT '',
  `api_secret` varchar(255) DEFAULT '',
  `sender_id` varchar(50) DEFAULT 'MAHAD',
  `is_active` tinyint(4) DEFAULT 0,
  `updated_at` timestamp NULL DEFAULT current_timestamp() ON UPDATE current_timestamp(),
  `tenant_id` varchar(64) NOT NULL DEFAULT 'tenant-default',
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_sms_settings_tenant` (`tenant_id`),
  KEY `idx_sms_settings_tenant` (`tenant_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `staff`
--

/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8mb4 */;
CREATE TABLE `staff` (
  `id` varchar(36) NOT NULL DEFAULT (uuid()),
  `firebase_uid` varchar(128) DEFAULT NULL,
  `name` varchar(255) NOT NULL,
  `email` varchar(255) NOT NULL,
  `phone` varchar(50) NOT NULL,
  `role` enum('INSTRUCTOR','TRAINER','EXPERT','SALES','MANAGER','ADMIN','SUPPORT','RECEPTION_DAQQI','COLLECTION','ACCOUNTANT','CONSULTANT','OTHER','ONLINE_MANAGER','DAQQI_MANAGER','SALES_COLLECTION_MANAGER','HR','TAGAMOA_MANAGER','RECEPTION_TAGAMOA','MARKETING_MANAGER','SALES_COLLECTION') NOT NULL,
  `image` text DEFAULT NULL,
  `specialization` varchar(255) DEFAULT NULL,
  `joined_at` datetime NOT NULL,
  `is_active` tinyint(1) NOT NULL DEFAULT 1,
  `is_test` tinyint(1) NOT NULL DEFAULT 0,
  `notes` text DEFAULT NULL,
  `commission_rate` decimal(5,2) DEFAULT NULL,
  `base_salary` decimal(12,2) DEFAULT NULL,
  `commission_type` enum('NONE','PERCENT','TARGET') NOT NULL DEFAULT 'NONE',
  `bonus_scheme` enum('NONE','SALES_BOOKINGS','COLLECTION','COLLECTION_BOOKINGS') NOT NULL DEFAULT 'NONE' COMMENT 'Migration 381: what the month bonus is worked out on (lib/bonusPlan.js).',
  `booking_first_target` decimal(5,1) DEFAULT NULL COMMENT 'Migration 381: where the booking ladder starts for this rep.',
  `collection_levels_json` longtext DEFAULT NULL COMMENT 'Migration 381: [{from, kind percent|fixed, value}].',
  `permissions_json` text DEFAULT NULL,
  `totp_secret` varchar(255) DEFAULT NULL,
  `totp_enabled` tinyint(1) NOT NULL DEFAULT 0,
  `created_at` datetime NOT NULL DEFAULT current_timestamp(),
  `tenant_id` varchar(64) NOT NULL DEFAULT 'tenant-default',
  `branch_id` varchar(36) NOT NULL DEFAULT 'branch-other',
  `deleted_at` timestamp NULL DEFAULT NULL,
  `monthly_target` decimal(12,2) DEFAULT NULL,
  `monthly_target_type` varchar(10) DEFAULT NULL,
  `monthly_leads_target` int(11) DEFAULT NULL,
  `monthly_bonus` decimal(12,2) DEFAULT NULL,
  `free_days_per_month` tinyint(3) unsigned DEFAULT NULL COMMENT 'Free days a month for this employee. NULL = the HR policy; 0 = none.',
  `preferences_json` text DEFAULT NULL,
  `department_id` varchar(36) DEFAULT NULL,
  `manager_id` varchar(36) DEFAULT NULL,
  `employment_type` enum('FULL_TIME','PART_TIME','CONTRACT','FREELANCE') NOT NULL DEFAULT 'FULL_TIME',
  `hire_date` date DEFAULT NULL,
  `birth_date` date DEFAULT NULL,
  `bank_name` varchar(255) DEFAULT NULL,
  `national_id` varchar(50) DEFAULT NULL,
  `address` varchar(500) DEFAULT NULL,
  `hr_notes` text DEFAULT NULL,
  `termination_date` date DEFAULT NULL,
  `data_scope` varchar(64) DEFAULT NULL,
  `biometric_user_no` varchar(32) DEFAULT NULL,
  `attendance_exempt` tinyint(1) NOT NULL DEFAULT 0,
  `user_id` varchar(100) DEFAULT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_staff_tenant_id` (`tenant_id`,`id`),
  UNIQUE KEY `uq_staff_tenant_email` (`tenant_id`,`email`(191)),
  UNIQUE KEY `uq_staff_tenant_firebase` (`tenant_id`,`firebase_uid`),
  UNIQUE KEY `uq_staff_tenant_biometric` (`tenant_id`,`biometric_user_no`),
  UNIQUE KEY `uq_staff_tenant_user` (`tenant_id`,`user_id`),
  KEY `idx_staff_tenant` (`tenant_id`),
  KEY `idx_staff_deleted` (`deleted_at`),
  KEY `idx_staff_tenant_branch_active` (`tenant_id`,`branch_id`,`is_active`,`deleted_at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `staff_absences`
--

/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8mb4 */;
CREATE TABLE `staff_absences` (
  `id` varchar(36) NOT NULL,
  `tenant_id` varchar(64) NOT NULL DEFAULT 'tenant-default',
  `staff_id` varchar(100) NOT NULL,
  `type` varchar(30) NOT NULL DEFAULT 'absence',
  `date` date NOT NULL,
  `reason` text DEFAULT NULL,
  `is_excused` tinyint(1) NOT NULL DEFAULT 0,
  `created_at` datetime NOT NULL DEFAULT current_timestamp(),
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_staff_absence_tenant` (`tenant_id`,`staff_id`,`date`,`type`),
  KEY `idx_staff_absences_tenant` (`tenant_id`,`date`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `staff_announcement_seen`
--

/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8mb4 */;
CREATE TABLE `staff_announcement_seen` (
  `tenant_id` varchar(64) NOT NULL,
  `announcement_id` varchar(36) NOT NULL,
  `staff_id` varchar(64) NOT NULL,
  `seen_at` datetime NOT NULL DEFAULT current_timestamp(),
  PRIMARY KEY (`tenant_id`,`announcement_id`,`staff_id`),
  KEY `idx_staff_ann_seen_staff` (`tenant_id`,`staff_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `staff_announcements`
--

/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8mb4 */;
CREATE TABLE `staff_announcements` (
  `id` varchar(36) NOT NULL,
  `tenant_id` varchar(64) NOT NULL,
  `title` varchar(200) NOT NULL,
  `body` text DEFAULT NULL,
  `image_urls` text DEFAULT NULL,
  `video_url` varchar(500) DEFAULT NULL,
  `style` enum('info','urgent','celebrate') NOT NULL DEFAULT 'info',
  `audience_roles` varchar(1000) DEFAULT NULL,
  `expires_at` datetime DEFAULT NULL,
  `is_active` tinyint(1) NOT NULL DEFAULT 1,
  `created_by` varchar(64) DEFAULT NULL,
  `created_by_name` varchar(255) DEFAULT NULL,
  `created_at` datetime NOT NULL DEFAULT current_timestamp(),
  PRIMARY KEY (`id`),
  KEY `idx_staff_ann_live` (`tenant_id`,`is_active`,`created_at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `staff_documents`
--

/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8mb4 */;
CREATE TABLE IF NOT EXISTS `staff_documents` (
  `id` varchar(36) NOT NULL DEFAULT (uuid()),
  `tenant_id` varchar(64) NOT NULL DEFAULT 'tenant-default',
  `staff_id` varchar(36) NOT NULL,
  `doc_type` enum('NATIONAL_ID','PHOTOS','QUALIFICATION','BIRTH_CERT','WORK_STUB','INSURANCE_PRINT','MILITARY') NOT NULL,
  `received` tinyint(1) NOT NULL DEFAULT 0,
  `note` varchar(500) DEFAULT NULL,
  `updated_by` varchar(36) DEFAULT NULL,
  `updated_at` datetime NOT NULL DEFAULT current_timestamp() ON UPDATE current_timestamp(),
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_staff_doc` (`tenant_id`,`staff_id`,`doc_type`),
  KEY `idx_staff_documents_staff` (`tenant_id`,`staff_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `staff_kpis`
--

/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8mb4 */;
CREATE TABLE `staff_kpis` (
  `id` varchar(36) NOT NULL DEFAULT (uuid()),
  `staff_id` varchar(36) NOT NULL,
  `period` varchar(7) NOT NULL COMMENT 'YYYY-MM',
  `metric` varchar(100) NOT NULL COMMENT 'e.g. leads_converted, calls_made, nps_score',
  `value` double NOT NULL DEFAULT 0,
  `target` double DEFAULT NULL,
  `note` text DEFAULT NULL,
  `created_at` datetime NOT NULL DEFAULT current_timestamp(),
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_kpi` (`staff_id`,`period`,`metric`),
  KEY `idx_kpi_staff` (`staff_id`),
  KEY `idx_kpi_period` (`period`),
  CONSTRAINT `fk_kpi_staff` FOREIGN KEY (`staff_id`) REFERENCES `staff` (`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `staff_messages`
--

/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8mb4 */;
CREATE TABLE `staff_messages` (
  `id` varchar(36) NOT NULL,
  `tenant_id` varchar(64) NOT NULL DEFAULT 'tenant-default',
  `staff_id` varchar(36) NOT NULL,
  `author_staff_id` varchar(36) DEFAULT NULL,
  `author_name` varchar(255) NOT NULL DEFAULT '',
  `direction` enum('to_staff','from_staff','peer_broadcast') NOT NULL DEFAULT 'to_staff',
  `broadcast_id` varchar(36) DEFAULT NULL,
  `broadcast_label` varchar(160) DEFAULT NULL,
  `body` text NOT NULL,
  `read_at` datetime DEFAULT NULL,
  `created_at` datetime NOT NULL DEFAULT current_timestamp(),
  `payment_id` varchar(64) DEFAULT NULL,
  `inquiry_kind` varchar(16) DEFAULT NULL,
  `reply_to_id` varchar(36) DEFAULT NULL,
  `author_user` varchar(191) DEFAULT NULL,
  PRIMARY KEY (`id`),
  KEY `idx_staff_messages_thread` (`tenant_id`,`staff_id`,`created_at`),
  KEY `idx_staff_messages_unread` (`tenant_id`,`staff_id`,`direction`,`read_at`),
  KEY `idx_staff_messages_broadcast` (`tenant_id`,`broadcast_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `staff_offboarding`
--

/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8mb4 */;
CREATE TABLE `staff_offboarding` (
  `id` varchar(36) NOT NULL DEFAULT (uuid()),
  `tenant_id` varchar(64) NOT NULL DEFAULT 'tenant-default',
  `staff_id` varchar(36) NOT NULL,
  `staff_name` varchar(255) DEFAULT NULL,
  `reason` enum('resignation','termination','end_contract','other') NOT NULL DEFAULT 'resignation',
  `last_working_day` date DEFAULT NULL,
  `status` enum('in_progress','completed','cancelled') NOT NULL DEFAULT 'in_progress',
  `checklist` longtext CHARACTER SET utf8mb4 COLLATE utf8mb4_bin DEFAULT NULL CHECK (json_valid(`checklist`)),
  `notes` text DEFAULT NULL,
  `created_by` varchar(36) DEFAULT NULL,
  `created_at` datetime NOT NULL DEFAULT current_timestamp(),
  `completed_at` datetime DEFAULT NULL,
  PRIMARY KEY (`id`),
  KEY `idx_offboarding_tenant_staff` (`tenant_id`,`staff_id`),
  KEY `idx_offboarding_tenant_status` (`tenant_id`,`status`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `staff_resignations`
--

/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8mb4 */;
CREATE TABLE `staff_resignations` (
  `id` varchar(36) NOT NULL,
  `tenant_id` varchar(64) NOT NULL DEFAULT 'tenant-default',
  `staff_id` varchar(36) NOT NULL,
  `staff_name` varchar(255) DEFAULT NULL,
  `last_working_day` date NOT NULL,
  `reason_note` text DEFAULT NULL,
  `status` enum('pending','accepted','declined','withdrawn') NOT NULL DEFAULT 'pending',
  `hr_note` text DEFAULT NULL,
  `decided_by` varchar(36) DEFAULT NULL,
  `decided_at` datetime DEFAULT NULL,
  `created_at` datetime NOT NULL DEFAULT current_timestamp(),
  PRIMARY KEY (`id`),
  KEY `idx_resign_tenant_staff` (`tenant_id`,`staff_id`,`created_at`),
  KEY `idx_resign_tenant_status` (`tenant_id`,`status`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `storage_objects`
--

/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8mb4 */;
CREATE TABLE `storage_objects` (
  `object_key` varchar(255) NOT NULL,
  `tenant_id` varchar(64) NOT NULL,
  `kind` enum('video','image','proof') NOT NULL,
  `location` enum('local','both','remote') NOT NULL DEFAULT 'local',
  `size_bytes` bigint(20) unsigned DEFAULT NULL,
  `sha256` char(64) DEFAULT NULL,
  `content_type` varchar(100) DEFAULT NULL,
  `pending_offload` tinyint(1) NOT NULL DEFAULT 0,
  `claimed_until` datetime DEFAULT NULL,
  `copied_at` datetime DEFAULT NULL,
  `local_deleted_at` datetime DEFAULT NULL,
  `last_error` varchar(500) DEFAULT NULL,
  `created_at` datetime NOT NULL DEFAULT current_timestamp(),
  `updated_at` datetime NOT NULL DEFAULT current_timestamp() ON UPDATE current_timestamp(),
  PRIMARY KEY (`object_key`),
  KEY `idx_storage_objects_pending` (`pending_offload`,`location`),
  KEY `idx_storage_objects_tenant` (`tenant_id`,`kind`,`location`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `subscriber_subscriptions`
--

/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8mb4 */;
CREATE TABLE `subscriber_subscriptions` (
  `id` int(11) NOT NULL AUTO_INCREMENT,
  `tenant_id` varchar(64) NOT NULL DEFAULT 'tenant-default',
  `subscriber_id` varchar(36) NOT NULL,
  `plan_id` int(11) NOT NULL,
  `status` enum('active','paused','cancelled','expired') DEFAULT 'active',
  `start_date` date NOT NULL,
  `next_billing_date` date NOT NULL,
  `end_date` date DEFAULT NULL,
  `auto_renew` tinyint(4) DEFAULT 1,
  `created_at` timestamp NULL DEFAULT current_timestamp(),
  PRIMARY KEY (`id`),
  KEY `idx_next_billing` (`next_billing_date`),
  KEY `idx_subscriber` (`subscriber_id`),
  KEY `idx_subscriber_subscriptions_tenant_due` (`tenant_id`,`status`,`auto_renew`,`next_billing_date`),
  KEY `idx_subscriber_subscriptions_tenant_subscriber` (`tenant_id`,`subscriber_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `ticket_chat_presence`
--

/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8mb4 */;
CREATE TABLE `ticket_chat_presence` (
  `tenant_id` varchar(64) NOT NULL,
  `ticket_id` varchar(36) NOT NULL,
  `seen_at` datetime NOT NULL DEFAULT current_timestamp(),
  PRIMARY KEY (`tenant_id`,`ticket_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `subscriber_course_branches`
--

/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8mb4 */;
CREATE TABLE `subscriber_course_branches` (
  `tenant_id` varchar(64) NOT NULL,
  `subscriber_id` varchar(36) NOT NULL,
  `item_key` varchar(80) NOT NULL COMMENT 'a course id, or bundle:<id> for a track',
  `branch` varchar(32) NOT NULL,
  `placed_by` varchar(120) DEFAULT NULL,
  `placed_at` datetime NOT NULL DEFAULT current_timestamp(),
  PRIMARY KEY (`tenant_id`,`subscriber_id`,`item_key`),
  KEY `idx_scb_branch` (`tenant_id`,`branch`,`subscriber_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `subscribers`
--

/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8mb4 */;
CREATE TABLE `subscribers` (
  `id` varchar(36) NOT NULL DEFAULT (uuid()),
  `firebase_uid` varchar(128) DEFAULT NULL,
  `client_code` varchar(50) DEFAULT NULL,
  `lead_id` varchar(100) DEFAULT NULL,
  `name` varchar(255) NOT NULL,
  `name_en` varchar(255) DEFAULT NULL,
  `name_ar` varchar(255) DEFAULT NULL,
  `email` varchar(255) DEFAULT NULL,
  `phone` varchar(50) DEFAULT NULL,
  `phone2` varchar(50) DEFAULT NULL,
  `phone_slot` tinyint(3) unsigned NOT NULL DEFAULT 0,
  `phone_shared_with` varchar(36) DEFAULT NULL,
  `national_id` varchar(50) DEFAULT NULL,
  `whatsapp` varchar(50) DEFAULT NULL,
  `nationality` enum('EGYPTIAN','NON_EGYPTIAN_EGYPT','SAUDI_RESIDENT','INTERNATIONAL') DEFAULT NULL,
  `branch` enum('DAQQI','TAGAMOA','ONLINE_EGYPT','ONLINE_SAUDI','ONLINE_ABROAD','OTHER') DEFAULT 'ONLINE_EGYPT',
  `assigned_sales_id` varchar(36) DEFAULT NULL,
  `assigned_sales_name` varchar(255) DEFAULT NULL,
  `assigned_cs_id` varchar(36) DEFAULT NULL,
  `assigned_cs_name` varchar(255) DEFAULT NULL,
  `discount` decimal(12,2) DEFAULT NULL,
  `loyalty_points` int(11) NOT NULL DEFAULT 0,
  `is_active` tinyint(1) NOT NULL DEFAULT 1,
  `notes` text DEFAULT NULL,
  `course_access_json` longtext DEFAULT NULL,
  `lecture_progress_json` longtext DEFAULT NULL,
  `expected_totals_json` text DEFAULT NULL,
  `created_at` datetime NOT NULL DEFAULT current_timestamp(),
  `updated_at` datetime NOT NULL DEFAULT current_timestamp() ON UPDATE current_timestamp(),
  `tenant_id` varchar(64) NOT NULL DEFAULT 'tenant-default',
  `branch_id` varchar(36) DEFAULT 'branch-online-egypt',
  `deleted_at` timestamp NULL DEFAULT NULL,
  `purged_at` datetime DEFAULT NULL,
  `purged_by` varchar(255) DEFAULT NULL,
  `crm_json` longtext DEFAULT NULL,
  `referred_by` varchar(20) DEFAULT NULL,
  `client_type` varchar(50) DEFAULT NULL,
  `client_status` varchar(40) DEFAULT NULL,
  `market` varchar(10) DEFAULT NULL,
  `client_status_shown` varchar(100) GENERATED ALWAYS AS (left(case when json_valid(`crm_json`) and json_contains_path(`crm_json`,'one','$.clientStatus') then coalesce(json_unquote(json_extract(`crm_json`,'$.clientStatus')),'') else coalesce(`client_status`,'') end,100)) STORED,
  `is_unsubscribed` tinyint(1) NOT NULL DEFAULT 0,
  `unsubscribed_at` timestamp NULL DEFAULT NULL,
  `source` varchar(120) DEFAULT NULL,
  `assigned_cs_at` datetime DEFAULT NULL,
  `personal_photo_url` varchar(500) DEFAULT NULL,
  `id_photo_url` varchar(500) DEFAULT NULL,
  `phone_digits` varchar(64) GENERATED ALWAYS AS (regexp_replace(`phone`,'[^0-9]','')) VIRTUAL,
  `followup_pool_at` datetime DEFAULT NULL,
  `followup_pool_from` varchar(36) DEFAULT NULL,
  `name_en_source` varchar(10) DEFAULT NULL,
  `name_en_auto` varchar(300) DEFAULT NULL,
  `qualification_photo_url` varchar(500) DEFAULT NULL,
  `merged_into_id` varchar(36) DEFAULT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_subs_tenant_phone_slot` (`tenant_id`,`phone`,`phone_slot`),
  UNIQUE KEY `uq_subs_tenant_code` (`tenant_id`,`client_code`),
  UNIQUE KEY `uq_subscribers_tenant_firebase` (`tenant_id`,`firebase_uid`),
  UNIQUE KEY `uq_subs_tenant_email` (`tenant_id`,`email`(191)),
  KEY `idx_subscribers_created_at` (`created_at`),
  KEY `idx_subscribers_deleted` (`deleted_at`),
  KEY `idx_subscribers_assigned_sales` (`assigned_sales_id`),
  KEY `idx_subscribers_assigned_cs` (`assigned_cs_id`),
  KEY `idx_branch` (`branch`),
  KEY `idx_subscribers_unsubscribed` (`is_unsubscribed`),
  KEY `idx_subs_active` (`is_active`),
  KEY `idx_subs_sales` (`assigned_sales_id`),
  KEY `idx_subs_phone` (`phone`(20)),
  KEY `idx_subs_cs_id` (`assigned_cs_id`),
  KEY `idx_subscribers_source` (`source`),
  KEY `idx_subscribers_tenant_created_id` (`tenant_id`,`created_at`,`id`),
  KEY `idx_subscribers_tenant_national_id` (`tenant_id`,`national_id`),
  KEY `idx_subscribers_tenant_branch_created` (`tenant_id`,`branch_id`,`created_at`),
  KEY `idx_subscribers_tenant_branch_listing` (`tenant_id`,`branch`,`is_active`,`deleted_at`,`created_at`),
  KEY `idx_subscribers_tenant_active_deleted` (`tenant_id`,`is_active`,`deleted_at`),
  KEY `idx_subscribers_tenant_phone` (`tenant_id`,`phone`),
  KEY `idx_subscribers_tenant_status` (`tenant_id`,`client_status`),
  KEY `idx_subscribers_tenant_lead` (`tenant_id`,`lead_id`),
  KEY `idx_subscribers_cs_at` (`tenant_id`,`assigned_cs_id`,`assigned_cs_at`),
  KEY `idx_subscribers_scope_cover` (`tenant_id`,`deleted_at`,`is_active`,`email`,`branch`),
  KEY `idx_subscribers_status_cover` (`tenant_id`,`deleted_at`,`is_active`,`client_status_shown`,`email`,`branch`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `subscription_plans`
--

/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8mb4 */;
CREATE TABLE `subscription_plans` (
  `id` int(11) NOT NULL AUTO_INCREMENT,
  `tenant_id` varchar(64) NOT NULL DEFAULT 'tenant-default',
  `name` varchar(255) NOT NULL,
  `price` decimal(10,2) NOT NULL,
  `billing_cycle` enum('monthly','quarterly','yearly') DEFAULT 'monthly',
  `description` text DEFAULT NULL,
  `is_active` tinyint(4) DEFAULT 1,
  `created_at` timestamp NULL DEFAULT current_timestamp(),
  PRIMARY KEY (`id`),
  KEY `idx_subscription_plans_tenant_active` (`tenant_id`,`is_active`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `subscriptions`
--

/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8mb4 */;
CREATE TABLE `subscriptions` (
  `id` varchar(64) NOT NULL,
  `tenant_id` varchar(64) NOT NULL DEFAULT 'mahad',
  `subscriber_id` varchar(64) NOT NULL,
  `course_id` varchar(64) DEFAULT NULL,
  `bundle_id` varchar(64) DEFAULT NULL,
  `status` enum('active','suspended','completed','cancelled') NOT NULL DEFAULT 'active',
  `total_amount` decimal(12,2) NOT NULL DEFAULT 0.00,
  `currency` varchar(8) NOT NULL DEFAULT 'EGP',
  `started_at` date DEFAULT NULL,
  `created_at` timestamp NOT NULL DEFAULT current_timestamp(),
  `updated_at` timestamp NOT NULL DEFAULT current_timestamp() ON UPDATE current_timestamp(),
  PRIMARY KEY (`id`),
  KEY `idx_sub_tenant` (`tenant_id`),
  KEY `idx_sub_subscriber` (`subscriber_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `support_canned_responses`
--

/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8mb4 */;
CREATE TABLE `support_canned_responses` (
  `id` varchar(36) NOT NULL DEFAULT (uuid()),
  `tenant_id` varchar(64) NOT NULL DEFAULT 'tenant-default',
  `title` varchar(200) NOT NULL,
  `body` text NOT NULL,
  `category` varchar(100) NOT NULL DEFAULT 'عام',
  `created_by` varchar(36) DEFAULT NULL,
  `created_at` datetime NOT NULL DEFAULT current_timestamp(),
  `updated_at` datetime NOT NULL DEFAULT current_timestamp() ON UPDATE current_timestamp(),
  PRIMARY KEY (`id`),
  KEY `idx_canned_tenant` (`tenant_id`,`category`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `support_messages`
--

/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8mb4 */;
CREATE TABLE `support_messages` (
  `id` varchar(36) NOT NULL DEFAULT (uuid()),
  `ticket_id` varchar(36) NOT NULL,
  `author_type` enum('subscriber','staff','system') NOT NULL DEFAULT 'staff',
  `author_name` varchar(255) DEFAULT NULL,
  `body` text NOT NULL,
  `created_at` datetime NOT NULL DEFAULT current_timestamp(),
  PRIMARY KEY (`id`),
  KEY `idx_sm_ticket` (`ticket_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `support_tickets`
--

/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8mb4 */;
CREATE TABLE `support_tickets` (
  `id` varchar(36) NOT NULL DEFAULT (uuid()),
  `ticket_code` varchar(20) DEFAULT NULL,
  `subscriber_id` varchar(36) DEFAULT NULL,
  `suggested_subscriber_id` varchar(36) DEFAULT NULL,
  `subscriber_email` varchar(255) DEFAULT NULL,
  `subscriber_name` varchar(255) DEFAULT NULL,
  `lead_id` varchar(36) DEFAULT NULL,
  `subject` varchar(500) NOT NULL,
  `body` text DEFAULT NULL,
  `description` text DEFAULT NULL,
  `channel` varchar(50) DEFAULT 'system',
  `priority` varchar(50) NOT NULL DEFAULT 'medium',
  `status` varchar(50) NOT NULL DEFAULT 'open',
  `assigned_to_id` varchar(36) DEFAULT NULL,
  `assigned_to_name` varchar(255) DEFAULT NULL,
  `assigned_to` varchar(36) DEFAULT NULL,
  `sla_due_at` datetime DEFAULT NULL,
  `first_response_at` datetime DEFAULT NULL,
  `resolved_at` datetime DEFAULT NULL,
  `resolution_note` text DEFAULT NULL,
  `root_cause` text DEFAULT NULL,
  `next_contact_at` date DEFAULT NULL,
  `tags_json` text DEFAULT NULL,
  `created_at` datetime NOT NULL DEFAULT current_timestamp(),
  `updated_at` datetime NOT NULL DEFAULT current_timestamp() ON UPDATE current_timestamp(),
  `deleted_at` datetime DEFAULT NULL,
  `deleted_by` varchar(36) DEFAULT NULL,
  `tenant_id` varchar(36) DEFAULT 'tenant-default',
  `branch_id` varchar(36) DEFAULT NULL,
  `category` varchar(40) NOT NULL DEFAULT 'general' COMMENT 'billing|technical|complaint|refund|course_access|sales_inquiry|consultation|certificate|general',
  `department` varchar(40) DEFAULT NULL COMMENT 'resolved routing dept: support|collection|accounting|sales|instruction|management|daqqi',
  `source_type` varchar(30) DEFAULT NULL COMMENT 'origin entity: contact_message|payment|enrollment|lead|subscriber',
  `source_id` varchar(100) DEFAULT NULL,
  `first_response_by` varchar(36) DEFAULT NULL,
  `escalated_at` datetime DEFAULT NULL,
  `escalation_kind` varchar(20) DEFAULT NULL,
  `closed_reason` varchar(255) DEFAULT NULL,
  `responded_at` datetime DEFAULT NULL,
  `sla_breached` tinyint(1) DEFAULT 0,
  `escalated_to` varchar(36) DEFAULT NULL,
  `csat_score` tinyint(3) unsigned DEFAULT NULL COMMENT '1-5',
  `csat_comment` text DEFAULT NULL,
  `csat_requested_at` datetime DEFAULT NULL,
  `csat_responded_at` datetime DEFAULT NULL,
  `csat_token_hash` char(64) DEFAULT NULL,
  `csat_token_expires_at` datetime DEFAULT NULL,
  `sla_breach_notified_at` datetime DEFAULT NULL,
  `refund_request_id` varchar(36) DEFAULT NULL,
  `raised_by_staff` tinyint(1) NOT NULL DEFAULT 0 COMMENT '1 = an employee raised it about the client; the client never sees it',
  `created_by_id` varchar(36) DEFAULT NULL,
  `created_by_name` varchar(255) DEFAULT NULL,
  `branch` varchar(16) DEFAULT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_ticket_code` (`ticket_code`),
  UNIQUE KEY `uq_support_csat_token_hash` (`csat_token_hash`),
  KEY `idx_ticket_status` (`status`),
  KEY `idx_ticket_sla` (`sla_due_at`),
  KEY `idx_ticket_assignee` (`assigned_to_id`),
  KEY `fk_ticket_sub` (`subscriber_id`),
  KEY `fk_ticket_lead` (`lead_id`),
  KEY `idx_support_tickets_tenant_created` (`tenant_id`,`created_at`),
  KEY `idx_support_tickets_tenant_status` (`tenant_id`,`status`,`created_at`),
  KEY `idx_support_email_created` (`subscriber_email`,`created_at`),
  KEY `idx_support_tickets_tenant_active` (`tenant_id`,`deleted_at`,`status`,`created_at`),
  KEY `idx_support_tenant_assignee_created` (`tenant_id`,`assigned_to`,`created_at`),
  KEY `idx_tickets_sla_sweep` (`tenant_id`,`status`,`first_response_at`,`sla_due_at`),
  CONSTRAINT `fk_ticket_lead` FOREIGN KEY (`lead_id`) REFERENCES `leads` (`id`) ON DELETE SET NULL,
  CONSTRAINT `fk_ticket_sub` FOREIGN KEY (`subscriber_id`) REFERENCES `subscribers` (`id`) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `tasks`
--

/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8mb4 */;
CREATE TABLE `tasks` (
  `id` varchar(36) NOT NULL DEFAULT (uuid()),
  `tenant_id` varchar(36) NOT NULL DEFAULT 'tenant-default',
  `title` varchar(500) NOT NULL,
  `description` text DEFAULT NULL,
  `assigned_to` varchar(36) DEFAULT NULL,
  `assigned_name` varchar(255) DEFAULT NULL,
  `related_sub_id` varchar(36) DEFAULT NULL,
  `related_lead_id` varchar(36) DEFAULT NULL,
  `priority` enum('low','medium','high','urgent') NOT NULL DEFAULT 'medium',
  `status` enum('todo','in_progress','done','cancelled') NOT NULL DEFAULT 'todo',
  `due_date` date DEFAULT NULL,
  `completed_at` datetime DEFAULT NULL,
  `created_by` varchar(36) DEFAULT NULL,
  `created_at` datetime NOT NULL DEFAULT current_timestamp(),
  `updated_at` datetime NOT NULL DEFAULT current_timestamp() ON UPDATE current_timestamp(),
  PRIMARY KEY (`id`),
  KEY `idx_tasks_assigned` (`assigned_to`),
  KEY `idx_tasks_status` (`status`),
  KEY `idx_tasks_tenant_status` (`tenant_id`,`status`,`due_date`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `tenant_chart_of_accounts`
--

/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8mb4 */;
CREATE TABLE `tenant_chart_of_accounts` (
  `tenant_id` varchar(64) NOT NULL,
  `code` varchar(32) NOT NULL,
  `name` varchar(255) NOT NULL,
  `type` enum('asset','liability','equity','revenue','expense') NOT NULL,
  `is_active` tinyint(1) NOT NULL DEFAULT 1,
  `created_at` timestamp NULL DEFAULT current_timestamp(),
  `updated_at` timestamp NULL DEFAULT current_timestamp() ON UPDATE current_timestamp(),
  PRIMARY KEY (`tenant_id`,`code`),
  KEY `idx_tenant_chart_active` (`tenant_id`,`is_active`,`code`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `tenant_domains`
--

/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8mb4 */;
CREATE TABLE `tenant_domains` (
  `id` varchar(36) NOT NULL,
  `tenant_id` varchar(36) NOT NULL,
  `domain` varchar(253) NOT NULL,
  `status` enum('pending','verified') NOT NULL DEFAULT 'pending',
  `verification_token_hash` char(64) NOT NULL,
  `verified_at` datetime DEFAULT NULL,
  `created_at` timestamp NOT NULL DEFAULT current_timestamp(),
  `updated_at` timestamp NOT NULL DEFAULT current_timestamp() ON UPDATE current_timestamp(),
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_tenant_domains_tenant` (`tenant_id`),
  UNIQUE KEY `uq_tenant_domains_domain` (`domain`),
  KEY `idx_tenant_domains_verified` (`status`,`domain`),
  CONSTRAINT `fk_tenant_domains_tenant` FOREIGN KEY (`tenant_id`) REFERENCES `tenants` (`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `tenant_feature_flags`
--

/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8mb4 */;
CREATE TABLE `tenant_feature_flags` (
  `tenant_id` varchar(64) NOT NULL,
  `flag_key` varchar(100) NOT NULL,
  `enabled` tinyint(1) NOT NULL DEFAULT 0,
  `updated_at` timestamp NOT NULL DEFAULT current_timestamp() ON UPDATE current_timestamp(),
  PRIMARY KEY (`tenant_id`,`flag_key`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `tenant_plans`
--

/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8mb4 */;
CREATE TABLE `tenant_plans` (
  `tenant_id` varchar(64) NOT NULL,
  `plan_name` varchar(64) NOT NULL DEFAULT 'standard',
  `max_staff` int(11) NOT NULL DEFAULT 1000,
  `max_students` int(11) NOT NULL DEFAULT 1000000,
  `max_courses` int(11) NOT NULL DEFAULT 100000,
  `max_storage_mb` int(11) NOT NULL DEFAULT 1000000,
  `created_at` timestamp NOT NULL DEFAULT current_timestamp(),
  `updated_at` timestamp NOT NULL DEFAULT current_timestamp() ON UPDATE current_timestamp(),
  PRIMARY KEY (`tenant_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `tenant_privacy_policies`
--

/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8mb4 */;
CREATE TABLE `tenant_privacy_policies` (
  `tenant_id` varchar(64) NOT NULL,
  `residency_region` varchar(40) NOT NULL DEFAULT 'not_configured',
  `export_sla_days` smallint(5) unsigned NOT NULL DEFAULT 7,
  `erasure_sla_days` smallint(5) unsigned NOT NULL DEFAULT 30,
  `financial_retention_days` smallint(5) unsigned NOT NULL DEFAULT 2555,
  `allow_self_service` tinyint(1) NOT NULL DEFAULT 1,
  `updated_by` varchar(100) DEFAULT NULL,
  `updated_at` timestamp NOT NULL DEFAULT current_timestamp() ON UPDATE current_timestamp(),
  PRIMARY KEY (`tenant_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `tenant_settings`
--

/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8mb4 */;
CREATE TABLE `tenant_settings` (
  `id` varchar(36) NOT NULL,
  `tenant_id` varchar(36) NOT NULL,
  `section` varchar(120) NOT NULL,
  `config_json` longtext CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL CHECK (json_valid(`config_json`)),
  `is_secret` tinyint(1) NOT NULL DEFAULT 0,
  `created_at` timestamp NOT NULL DEFAULT current_timestamp(),
  `updated_at` timestamp NOT NULL DEFAULT current_timestamp() ON UPDATE current_timestamp(),
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_tenant_settings_section` (`tenant_id`,`section`),
  CONSTRAINT `fk_tenant_settings_tenant` FOREIGN KEY (`tenant_id`) REFERENCES `tenants` (`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `tenant_subscriptions`
--

/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8mb4 */;
CREATE TABLE `tenant_subscriptions` (
  `id` varchar(36) NOT NULL,
  `tenant_id` varchar(36) NOT NULL,
  `plan_id` varchar(36) DEFAULT NULL,
  `status` enum('trialing','active','past_due','cancelled','expired') NOT NULL DEFAULT 'trialing',
  `starts_at` datetime DEFAULT NULL,
  `ends_at` datetime DEFAULT NULL,
  `trial_ends_at` datetime DEFAULT NULL,
  `metadata_json` longtext CHARACTER SET utf8mb4 COLLATE utf8mb4_bin DEFAULT NULL CHECK (json_valid(`metadata_json`)),
  `created_at` timestamp NOT NULL DEFAULT current_timestamp(),
  `updated_at` timestamp NOT NULL DEFAULT current_timestamp() ON UPDATE current_timestamp(),
  `active_tenant_id` varchar(36) DEFAULT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_tenant_subscription_active` (`active_tenant_id`),
  KEY `idx_tenant_subscriptions_tenant` (`tenant_id`),
  KEY `idx_tenant_subscriptions_plan` (`plan_id`),
  CONSTRAINT `fk_tenant_subscriptions_plan` FOREIGN KEY (`plan_id`) REFERENCES `saas_plans` (`id`) ON DELETE SET NULL,
  CONSTRAINT `fk_tenant_subscriptions_tenant` FOREIGN KEY (`tenant_id`) REFERENCES `tenants` (`id`) ON DELETE CASCADE,
  CONSTRAINT `chk_tenant_subscription_active_scope` CHECK (`status` in ('active','trialing','past_due') and `active_tenant_id` = `tenant_id` or `status` not in ('active','trialing','past_due') and `active_tenant_id` is null)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `tenant_usage`
--

/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8mb4 */;
CREATE TABLE `tenant_usage` (
  `id` bigint(20) NOT NULL AUTO_INCREMENT,
  `tenant_id` varchar(64) NOT NULL,
  `metric` varchar(100) NOT NULL,
  `amount` bigint(20) NOT NULL DEFAULT 1,
  `occurred_at` timestamp NOT NULL DEFAULT current_timestamp(),
  PRIMARY KEY (`id`),
  KEY `idx_usage_tenant_metric` (`tenant_id`,`metric`,`occurred_at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `tenants`
--

/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8mb4 */;
CREATE TABLE `tenants` (
  `id` varchar(36) NOT NULL,
  `slug` varchar(120) NOT NULL,
  `name` varchar(255) NOT NULL,
  `status` enum('active','suspended','archived') NOT NULL DEFAULT 'active',
  `plan_key` varchar(120) DEFAULT NULL,
  `default_locale` varchar(20) NOT NULL DEFAULT 'ar-EG',
  `default_timezone` varchar(80) NOT NULL DEFAULT 'Africa/Cairo',
  `created_at` timestamp NOT NULL DEFAULT current_timestamp(),
  `updated_at` timestamp NOT NULL DEFAULT current_timestamp() ON UPDATE current_timestamp(),
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_tenants_slug` (`slug`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `testimonials`
--

/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8mb4 */;
CREATE TABLE `testimonials` (
  `id` varchar(36) NOT NULL DEFAULT (uuid()),
  `name` varchar(255) NOT NULL,
  `role` varchar(255) NOT NULL,
  `text` text NOT NULL,
  `image` text NOT NULL,
  `sort_order` int(11) NOT NULL DEFAULT 0,
  `is_active` tinyint(1) NOT NULL DEFAULT 1,
  `created_at` datetime NOT NULL DEFAULT current_timestamp(),
  `tenant_id` varchar(36) NOT NULL DEFAULT 'tenant-default',
  PRIMARY KEY (`id`),
  KEY `idx_testimonials_tenant` (`tenant_id`,`is_active`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `therapist_slots`
--

/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8mb4 */;
CREATE TABLE `therapist_slots` (
  `id` varchar(36) NOT NULL DEFAULT (uuid()),
  `therapist_id` varchar(36) NOT NULL,
  `day` varchar(20) NOT NULL,
  `start_time` varchar(10) NOT NULL,
  `end_time` varchar(10) NOT NULL,
  `timezone` varchar(100) NOT NULL,
  `label` varchar(255) DEFAULT NULL,
  `meeting_link` text DEFAULT NULL,
  `is_active` tinyint(1) NOT NULL DEFAULT 1,
  PRIMARY KEY (`id`),
  KEY `idx_slots_therapist` (`therapist_id`),
  CONSTRAINT `fk_slots_therapist` FOREIGN KEY (`therapist_id`) REFERENCES `therapists` (`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `therapist_blocked_dates` (migration 303: days a lecturer is away from their weekly hours)
--

CREATE TABLE `therapist_blocked_dates` (
  `id` varchar(36) NOT NULL,
  `tenant_id` varchar(64) NOT NULL,
  `therapist_id` varchar(36) NOT NULL,
  `blocked_date` date NOT NULL,
  `reason` varchar(255) DEFAULT NULL,
  `created_by` varchar(36) DEFAULT NULL,
  `created_at` datetime NOT NULL DEFAULT current_timestamp(),
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_therapist_blocked_day` (`tenant_id`,`therapist_id`,`blocked_date`),
  KEY `idx_therapist_blocked_date` (`tenant_id`,`blocked_date`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

--
-- Table structure for table `consultation_ratings` (migration 304: the client's stars for a completed consultation)
--

CREATE TABLE `consultation_ratings` (
  `id` varchar(36) NOT NULL,
  `tenant_id` varchar(64) NOT NULL,
  `consultation_id` varchar(36) NOT NULL,
  `therapist_id` varchar(36) DEFAULT NULL,
  `rating` tinyint(3) unsigned NOT NULL,
  `comment` text DEFAULT NULL,
  `created_at` datetime NOT NULL DEFAULT current_timestamp(),
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_consultation_rating` (`tenant_id`,`consultation_id`),
  KEY `idx_consultation_rating_therapist` (`tenant_id`,`therapist_id`,`created_at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

--
-- Table structure for table `consultation_reschedules` (migration 306: a proposal to move a consultation)
--

CREATE TABLE `consultation_reschedules` (
  `id` varchar(36) NOT NULL,
  `tenant_id` varchar(64) NOT NULL,
  `consultation_id` varchar(36) NOT NULL,
  `proposed_by` enum('lecturer','client') NOT NULL,
  `old_session_at` datetime NOT NULL,
  `new_session_at` datetime NOT NULL,
  `new_slot_id` varchar(36) DEFAULT NULL,
  `reason` varchar(500) DEFAULT NULL,
  `status` enum('pending','accepted','declined','cancelled') NOT NULL DEFAULT 'pending',
  `decision_note` varchar(500) DEFAULT NULL,
  `created_at` datetime NOT NULL DEFAULT current_timestamp(),
  `decided_at` datetime DEFAULT NULL,
  PRIMARY KEY (`id`),
  KEY `idx_consultation_reschedules` (`tenant_id`,`consultation_id`,`status`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

--
-- Table structure for table `box_balances` and `box_balance_events` (migration 305: the cash boxes' current balances)
--

CREATE TABLE `box_balances` (
  `tenant_id` varchar(64) NOT NULL,
  `method` varchar(191) NOT NULL,
  `currency` varchar(3) NOT NULL DEFAULT 'EGP',
  `opening_amount` decimal(14,2) NOT NULL DEFAULT 0.00,
  `baseline_at` datetime DEFAULT NULL,
  `updated_by` varchar(255) DEFAULT NULL,
  `updated_at` datetime NOT NULL DEFAULT current_timestamp() ON UPDATE current_timestamp(),
  PRIMARY KEY (`tenant_id`,`method`,`currency`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE `box_balance_events` (
  `id` varchar(36) NOT NULL,
  `tenant_id` varchar(64) NOT NULL,
  `method` varchar(191) NOT NULL,
  `currency` varchar(3) NOT NULL DEFAULT 'EGP',
  `kind` enum('reset','set_balance','set_total','reset_all','withdraw','transfer','merge','void_withdrawal','box_deleted','box_archived') NOT NULL,
  `balance_before` decimal(14,2) NOT NULL DEFAULT 0.00,
  `balance_after` decimal(14,2) NOT NULL DEFAULT 0.00,
  `note` varchar(500) DEFAULT NULL,
  `actor` varchar(255) DEFAULT NULL,
  `created_at` datetime NOT NULL DEFAULT current_timestamp(),
  PRIMARY KEY (`id`),
  KEY `idx_box_balance_events` (`tenant_id`,`created_at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

--
-- Table structure for table `box_withdrawals` and `box_aliases` (migration 309: withdrawals from a cash box, and boxes merged into one)
--

CREATE TABLE `box_withdrawals` (
  `id` varchar(36) NOT NULL,
  `tenant_id` varchar(64) NOT NULL,
  `method` varchar(191) NOT NULL,
  `currency` varchar(3) NOT NULL DEFAULT 'EGP',
  `amount` decimal(14,2) NOT NULL,
  `kind` enum('partner','expense','transfer','other') NOT NULL,
  `partner` varchar(32) DEFAULT NULL,
  `to_method` varchar(191) DEFAULT NULL,
  `account_code` varchar(32) DEFAULT NULL,
  `account_name` varchar(255) DEFAULT NULL,
  `journal_entry_id` varchar(36) DEFAULT NULL,
  `note` varchar(500) DEFAULT NULL,
  `withdrawn_on` date NOT NULL,
  `actor` varchar(255) DEFAULT NULL,
  `voided_at` datetime DEFAULT NULL,
  `voided_by` varchar(255) DEFAULT NULL,
  `created_at` datetime NOT NULL DEFAULT current_timestamp(),
  `idempotency_key` varchar(64) DEFAULT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_box_withdrawals_idempotency` (`tenant_id`,`idempotency_key`),
  KEY `idx_box_withdrawals` (`tenant_id`,`created_at`),
  KEY `idx_box_withdrawals_partner` (`tenant_id`,`partner`,`withdrawn_on`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE `box_aliases` (
  `tenant_id` varchar(64) NOT NULL,
  `alias` varchar(191) NOT NULL,
  `target` varchar(191) NOT NULL,
  `created_by` varchar(255) DEFAULT NULL,
  `created_at` datetime NOT NULL DEFAULT current_timestamp(),
  PRIMARY KEY (`tenant_id`,`alias`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- migration 394: a box with history that was "deleted" is archived here, hidden while it holds nothing
CREATE TABLE `box_archive` (
  `tenant_id` varchar(64) NOT NULL,
  `method` varchar(191) NOT NULL,
  `currency` varchar(8) NOT NULL DEFAULT 'EGP',
  `archived_at` datetime NOT NULL DEFAULT current_timestamp(),
  `archived_by` varchar(255) DEFAULT NULL,
  PRIMARY KEY (`tenant_id`,`method`,`currency`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- migration 395: numbers the receipts/expenses sequence check does not warn about (a moved expense, a deletion by the owner/admin)
CREATE TABLE `sequence_exemptions` (
  `tenant_id` varchar(64) NOT NULL,
  `kind` enum('receipt','expense') NOT NULL,
  `branch` varchar(32) NOT NULL,
  `number` int(11) NOT NULL,
  `reason` varchar(32) NOT NULL,
  `created_by` varchar(255) DEFAULT NULL,
  `created_at` datetime NOT NULL DEFAULT current_timestamp(),
  PRIMARY KEY (`tenant_id`,`kind`,`branch`,`number`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

--
-- Table structure for table `therapists`
--

/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8mb4 */;
CREATE TABLE `therapists` (
  `id` varchar(36) NOT NULL DEFAULT (uuid()),
  `name` varchar(255) NOT NULL,
  `specialty` varchar(255) NOT NULL,
  `image` text NOT NULL,
  `experience` int(11) NOT NULL DEFAULT 0,
  `rating` double NOT NULL DEFAULT 5,
  `title` varchar(255) DEFAULT NULL,
  `bio` text DEFAULT NULL,
  `price_egp` decimal(12,2) NOT NULL DEFAULT 0.00,
  `price_sar` decimal(12,2) NOT NULL DEFAULT 0.00,
  `price_usd` decimal(12,2) NOT NULL DEFAULT 0.00,
  `is_consultation_enabled` tinyint(1) NOT NULL DEFAULT 0,
  `session_duration_minutes` int(11) DEFAULT 60,
  `meeting_provider` enum('ZOOM','GOOGLE_MEET','CUSTOM') DEFAULT NULL,
  `provider_base_url` text DEFAULT NULL,
  `featured` tinyint(1) NOT NULL DEFAULT 0,
  `sort_order` int(11) NOT NULL DEFAULT 0,
  `show_on_home` tinyint(1) NOT NULL DEFAULT 0,
  `show_on_about` tinyint(1) NOT NULL DEFAULT 0,
  `is_active` tinyint(1) NOT NULL DEFAULT 1,
  `languages_json` text DEFAULT NULL,
  `focus_areas_json` text DEFAULT NULL,
  `qualifications_json` text DEFAULT NULL,
  `created_at` datetime NOT NULL DEFAULT current_timestamp(),
  `tenant_id` varchar(36) NOT NULL DEFAULT 'tenant-default',
  `staff_id` varchar(36) DEFAULT NULL,
  `seo_title` varchar(120) DEFAULT NULL,
  `seo_description` varchar(300) DEFAULT NULL,
  PRIMARY KEY (`id`),
  KEY `idx_therapists_tenant` (`tenant_id`,`is_active`),
  KEY `idx_therapists_staff` (`tenant_id`,`staff_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `ticket_attachments`
--

/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8mb4 */;
CREATE TABLE `ticket_attachments` (
  `id` varchar(36) NOT NULL,
  `tenant_id` varchar(64) NOT NULL,
  `ticket_id` varchar(36) NOT NULL,
  `content` mediumtext NOT NULL,
  `created_at` datetime NOT NULL DEFAULT current_timestamp(),
  PRIMARY KEY (`id`),
  KEY `idx_ticket_attachments_ticket` (`tenant_id`,`ticket_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `ticket_events`
--

/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8mb4 */;
CREATE TABLE `ticket_events` (
  `id` varchar(36) NOT NULL DEFAULT (uuid()),
  `tenant_id` varchar(36) NOT NULL DEFAULT 'tenant-default',
  `ticket_id` varchar(36) NOT NULL,
  `event_type` varchar(50) NOT NULL,
  `actor_id` varchar(36) DEFAULT NULL,
  `actor_name` varchar(255) DEFAULT NULL,
  `from_value` varchar(255) DEFAULT NULL,
  `to_value` varchar(255) DEFAULT NULL,
  `detail` text DEFAULT NULL,
  `created_at` datetime NOT NULL DEFAULT current_timestamp(),
  PRIMARY KEY (`id`),
  KEY `idx_te_ticket` (`ticket_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `ticket_replies`
--

/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8mb4 */;
CREATE TABLE `ticket_replies` (
  `id` varchar(36) NOT NULL DEFAULT (uuid()),
  `tenant_id` varchar(64) NOT NULL DEFAULT 'tenant-default',
  `ticket_id` varchar(36) NOT NULL,
  `author_id` varchar(36) DEFAULT NULL,
  `author_name` varchar(255) NOT NULL,
  `author_type` enum('STAFF','CLIENT') NOT NULL DEFAULT 'STAFF',
  `body` text NOT NULL,
  `is_internal` tinyint(1) NOT NULL DEFAULT 0,
  `created_at` datetime NOT NULL DEFAULT current_timestamp(),
  PRIMARY KEY (`id`),
  KEY `idx_replies_ticket` (`ticket_id`),
  KEY `idx_ticket_replies_tenant` (`tenant_id`,`ticket_id`,`created_at`),
  CONSTRAINT `fk_reply_ticket` FOREIGN KEY (`ticket_id`) REFERENCES `support_tickets` (`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `token_blacklist`
--

/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8mb4 */;
CREATE TABLE `token_blacklist` (
  `jti` varchar(36) NOT NULL,
  `expires_at` datetime NOT NULL,
  `revoked_at` datetime NOT NULL DEFAULT current_timestamp(),
  PRIMARY KEY (`jti`),
  KEY `idx_tbl_expires` (`expires_at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `user_mfa_recovery_codes`
--

/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8mb4 */;
CREATE TABLE `user_mfa_recovery_codes` (
  `id` bigint(20) unsigned NOT NULL AUTO_INCREMENT,
  `tenant_id` varchar(64) NOT NULL DEFAULT 'tenant-default',
  `user_id` varchar(100) NOT NULL,
  `code_hash` char(64) NOT NULL,
  `used_at` datetime DEFAULT NULL,
  `created_at` datetime NOT NULL DEFAULT current_timestamp(),
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_mfa_recovery_code` (`tenant_id`,`user_id`,`code_hash`),
  KEY `idx_mfa_recovery_unused` (`tenant_id`,`user_id`,`used_at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `user_sessions`
--

/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8mb4 */;
CREATE TABLE `user_sessions` (
  `tenant_id` varchar(64) NOT NULL,
  `session_id` varchar(36) NOT NULL,
  `user_id` varchar(100) NOT NULL,
  `session_version` int(10) unsigned NOT NULL,
  `ip_hint` varchar(64) DEFAULT NULL,
  `user_agent` varchar(255) DEFAULT NULL,
  `created_at` datetime NOT NULL DEFAULT current_timestamp(),
  `last_seen_at` datetime NOT NULL DEFAULT current_timestamp(),
  `revoked_at` datetime DEFAULT NULL,
  PRIMARY KEY (`tenant_id`,`session_id`),
  KEY `idx_user_sessions_user` (`tenant_id`,`user_id`,`created_at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `users`
--

/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8mb4 */;
CREATE TABLE `users` (
  `id` varchar(100) NOT NULL,
  `tenant_id` varchar(64) NOT NULL DEFAULT 'tenant-default',
  `firebase_uid` varchar(128) DEFAULT NULL,
  `email` varchar(255) DEFAULT NULL,
  `password_hash` varchar(255) NOT NULL,
  `name` varchar(255) DEFAULT NULL,
  `role` varchar(50) DEFAULT 'user',
  `is_active` tinyint(4) DEFAULT 1,
  `session_version` int(10) unsigned NOT NULL DEFAULT 1,
  `active_session_id` varchar(36) DEFAULT NULL,
  `active_session_ip_hash` char(64) DEFAULT NULL,
  `active_session_started_at` datetime DEFAULT NULL,
  `active_session_last_seen_at` datetime DEFAULT NULL,
  `last_country_code` char(2) DEFAULT NULL,
  `preferred_currency` char(3) DEFAULT NULL,
  `last_geo_at` datetime DEFAULT NULL,
  `totp_secret` varchar(255) DEFAULT NULL,
  `totp_enabled` tinyint(1) NOT NULL DEFAULT 0,
  `created_at` datetime DEFAULT current_timestamp(),
  `login_count` int(11) DEFAULT 0,
  `last_login` datetime DEFAULT NULL,
  `sharing_locked_until` datetime DEFAULT NULL COMMENT 'Temporary suspension after logins from too many distinct IPs',
  `sharing_lock_reason` varchar(160) DEFAULT NULL,
  `sharing_lock_count` int(11) NOT NULL DEFAULT 0 COMMENT 'How many times this account has been auto-locked for sharing',
  `sharing_reset_at` datetime DEFAULT NULL COMMENT 'When the sharing lock was last lifted by hand; sign-ins before it are not counted by the device guard.',
  `phone` varchar(32) DEFAULT NULL COMMENT 'Normalised WhatsApp number (digits only, no leading zeros)',
  `phone_verified_at` datetime DEFAULT NULL,
  `mfa_grace_started_at` datetime DEFAULT NULL,
  `email_unverified` tinyint(1) NOT NULL DEFAULT 0,
  `email_verified_at` datetime DEFAULT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_users_tenant_email` (`tenant_id`,`email`(191)),
  UNIQUE KEY `uq_users_tenant_active_session` (`tenant_id`,`active_session_id`),
  UNIQUE KEY `uq_users_tenant_phone` (`tenant_id`,`phone`),
  KEY `idx_users_firebase` (`firebase_uid`),
  KEY `idx_users_last_login` (`last_login`),
  KEY `idx_users_tenant_active` (`tenant_id`,`is_active`),
  KEY `idx_users_tenant_firebase` (`tenant_id`,`firebase_uid`),
  KEY `idx_users_tenant_session` (`tenant_id`,`id`,`is_active`,`session_version`),
  KEY `idx_users_sharing_lock` (`tenant_id`,`sharing_locked_until`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `wa_web_chats`
--

/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8mb4 */;
CREATE TABLE `wa_web_chats` (
  `tenant_id` varchar(64) NOT NULL,
  `staff_id` varchar(64) NOT NULL,
  `jid` varchar(128) NOT NULL,
  `phone` varchar(32) DEFAULT NULL,
  `name` varchar(255) DEFAULT NULL,
  `lead_id` varchar(64) DEFAULT NULL,
  `subscriber_id` varchar(64) DEFAULT NULL,
  `matched_at` datetime DEFAULT NULL,
  `last_message` varchar(500) DEFAULT NULL,
  `last_at` datetime DEFAULT NULL,
  `unread` int(11) NOT NULL DEFAULT 0,
  `interest_score` smallint(6) DEFAULT NULL,
  `interest_level` varchar(8) DEFAULT NULL,
  PRIMARY KEY (`tenant_id`,`staff_id`,`jid`),
  KEY `idx_wa_chats_recent` (`tenant_id`,`staff_id`,`last_at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `wa_web_messages`
--

/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8mb4 */;
CREATE TABLE `wa_web_messages` (
  `id` bigint(20) NOT NULL AUTO_INCREMENT,
  `tenant_id` varchar(64) NOT NULL,
  `staff_id` varchar(64) NOT NULL,
  `jid` varchar(128) NOT NULL,
  `wa_id` varchar(128) NOT NULL,
  `from_me` tinyint(1) NOT NULL DEFAULT 0,
  `sent_by_system` tinyint(1) NOT NULL DEFAULT 0,
  `body` text DEFAULT NULL,
  `kind` varchar(32) NOT NULL DEFAULT 'text',
  `status` varchar(16) DEFAULT NULL,
  `sent_at` datetime NOT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_wa_msg` (`tenant_id`,`staff_id`,`wa_id`),
  KEY `idx_wa_msg_chat` (`tenant_id`,`staff_id`,`jid`,`sent_at`),
  KEY `idx_wa_msg_counts` (`tenant_id`,`sent_by_system`,`sent_at`,`staff_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `wa_web_scheduled`
--

/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8mb4 */;
CREATE TABLE `wa_web_scheduled` (
  `id` varchar(36) NOT NULL,
  `tenant_id` varchar(64) NOT NULL,
  `staff_id` varchar(64) NOT NULL,
  `jid` varchar(128) DEFAULT NULL,
  `phone` varchar(32) DEFAULT NULL,
  `name` varchar(255) DEFAULT NULL,
  `body` text NOT NULL,
  `send_at` datetime NOT NULL,
  `status` enum('pending','sending','sent','failed','canceled') NOT NULL DEFAULT 'pending',
  `attempts` tinyint(4) NOT NULL DEFAULT 0,
  `error` varchar(255) DEFAULT NULL,
  `batch_id` varchar(36) DEFAULT NULL,
  `batch_label` varchar(160) DEFAULT NULL,
  `created_at` datetime NOT NULL DEFAULT current_timestamp(),
  `sent_at` datetime DEFAULT NULL,
  PRIMARY KEY (`id`),
  KEY `idx_wa_sched_due` (`status`,`send_at`),
  KEY `idx_wa_sched_staff` (`tenant_id`,`staff_id`,`status`,`send_at`),
  KEY `idx_wa_sched_batch` (`tenant_id`,`batch_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `wa_web_sessions`
--

/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8mb4 */;
CREATE TABLE `wa_web_sessions` (
  `tenant_id` varchar(64) NOT NULL,
  `staff_id` varchar(64) NOT NULL,
  `status` enum('disconnected','linking','connected','logged_out') NOT NULL DEFAULT 'disconnected',
  `phone` varchar(32) DEFAULT NULL,
  `wa_name` varchar(255) DEFAULT NULL,
  `linked_at` datetime DEFAULT NULL,
  `last_seen_at` datetime DEFAULT NULL,
  `last_error` varchar(255) DEFAULT NULL,
  `updated_at` timestamp NOT NULL DEFAULT current_timestamp() ON UPDATE current_timestamp(),
  PRIMARY KEY (`tenant_id`,`staff_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `webhooks`
--

/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8mb4 */;
CREATE TABLE `webhooks` (
  `id` varchar(36) NOT NULL DEFAULT (uuid()),
  `name` varchar(255) NOT NULL,
  `url` varchar(1000) NOT NULL,
  `secret` varchar(255) DEFAULT NULL,
  `events` longtext NOT NULL DEFAULT ('[]') CHECK (json_valid(`events`)),
  `is_active` tinyint(1) NOT NULL DEFAULT 1,
  `last_triggered_at` datetime DEFAULT NULL,
  `last_status` int(11) DEFAULT NULL,
  `created_at` datetime NOT NULL DEFAULT current_timestamp(),
  `tenant_id` varchar(64) NOT NULL DEFAULT 'tenant-default',
  PRIMARY KEY (`id`),
  KEY `idx_webhooks_tenant_active` (`tenant_id`,`is_active`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `whatsapp_campaign_recipients`
--

/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8mb4 */;
CREATE TABLE `whatsapp_campaign_recipients` (
  `id` varchar(36) NOT NULL,
  `tenant_id` varchar(64) NOT NULL DEFAULT 'tenant-default',
  `campaign_id` varchar(36) NOT NULL,
  `subject_type` enum('lead','subscriber','manual') NOT NULL,
  `subject_id` varchar(36) DEFAULT NULL,
  `phone` varchar(32) NOT NULL COMMENT 'Dialable form, as actually addressed',
  `name` varchar(255) DEFAULT NULL,
  `status` enum('queued','sent','failed','skipped') NOT NULL DEFAULT 'queued',
  `skip_reason` varchar(120) DEFAULT NULL,
  `outbox_id` varchar(64) DEFAULT NULL,
  `created_at` datetime NOT NULL DEFAULT current_timestamp(),
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_wacamp_recipient` (`campaign_id`,`phone`),
  KEY `idx_wacamp_recipients` (`tenant_id`,`campaign_id`,`status`),
  CONSTRAINT `fk_wacamp_recipient_campaign` FOREIGN KEY (`campaign_id`) REFERENCES `whatsapp_campaigns` (`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `whatsapp_campaigns`
--

/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8mb4 */;
CREATE TABLE `whatsapp_campaigns` (
  `id` varchar(36) NOT NULL,
  `tenant_id` varchar(64) NOT NULL DEFAULT 'tenant-default',
  `name` varchar(200) NOT NULL,
  `message_template` text NOT NULL,
  `channel_id` varchar(36) DEFAULT NULL,
  `audience` enum('leads','subscribers','all','manual','segment') NOT NULL DEFAULT 'leads',
  `audience_filter` longtext DEFAULT NULL CHECK (`audience_filter` is null or json_valid(`audience_filter`)),
  `throttle_per_minute` int(11) NOT NULL DEFAULT 60,
  `status` enum('draft','scheduled','sending','sent','failed','cancelled') NOT NULL DEFAULT 'draft',
  `scheduled_at` datetime DEFAULT NULL,
  `sent_at` datetime DEFAULT NULL,
  `recipient_count` int(11) NOT NULL DEFAULT 0,
  `sent_count` int(11) NOT NULL DEFAULT 0,
  `fail_count` int(11) NOT NULL DEFAULT 0,
  `skipped_count` int(11) NOT NULL DEFAULT 0 COMMENT 'Unsubscribed, undialable, or duplicate within the same campaign',
  `created_by` varchar(190) DEFAULT NULL,
  `created_at` datetime NOT NULL DEFAULT current_timestamp(),
  `updated_at` datetime NOT NULL DEFAULT current_timestamp() ON UPDATE current_timestamp(),
  `template_name` varchar(512) DEFAULT NULL,
  `template_language` varchar(16) DEFAULT NULL,
  `template_params_json` varchar(2000) DEFAULT NULL,
  `audience_cursor` varchar(255) DEFAULT NULL,
  `audience_done` tinyint(1) NOT NULL DEFAULT 1,
  PRIMARY KEY (`id`),
  KEY `idx_wacamp_tenant_status` (`tenant_id`,`status`,`created_at`),
  KEY `idx_wacamp_channel` (`tenant_id`,`channel_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `work_schedules`
--

/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8mb4 */;
CREATE TABLE `work_schedules` (
  `id` varchar(36) NOT NULL DEFAULT (uuid()),
  `staff_id` varchar(36) NOT NULL,
  `day_of_week` tinyint(4) NOT NULL COMMENT '0=Sun 6=Sat',
  `start_time` time NOT NULL DEFAULT '09:00:00',
  `end_time` time NOT NULL DEFAULT '17:00:00',
  `grace_minutes` int(11) NOT NULL DEFAULT 15,
  `is_off_day` tinyint(1) NOT NULL DEFAULT 0,
  `tenant_id` varchar(64) NOT NULL DEFAULT 'tenant-default',
  PRIMARY KEY (`id`),
  UNIQUE KEY `uniq_schedule` (`staff_id`,`day_of_week`),
  KEY `idx_work_schedules_tenant` (`tenant_id`,`staff_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;
/*!40103 SET TIME_ZONE=@OLD_TIME_ZONE */;

/*!40101 SET SQL_MODE=@OLD_SQL_MODE */;
/*!40014 SET FOREIGN_KEY_CHECKS=@OLD_FOREIGN_KEY_CHECKS */;
/*!40014 SET UNIQUE_CHECKS=@OLD_UNIQUE_CHECKS */;
/*!40101 SET CHARACTER_SET_CLIENT=@OLD_CHARACTER_SET_CLIENT */;
/*!40101 SET CHARACTER_SET_RESULTS=@OLD_CHARACTER_SET_RESULTS */;
/*!40101 SET COLLATION_CONNECTION=@OLD_COLLATION_CONNECTION */;
/*!40111 SET SQL_NOTES=@OLD_SQL_NOTES */;

-- Tables production has that this file lacked (synced 1 Oct 2026).
CREATE TABLE `community_event_registrations` (
  `id` varchar(36) NOT NULL DEFAULT (uuid()),
  `tenant_id` varchar(64) NOT NULL,
  `event_id` varchar(100) NOT NULL,
  `name` varchar(200) NOT NULL,
  `phone` varchar(40) NOT NULL,
  `phone_identity` varchar(40) NOT NULL,
  `created_at` datetime NOT NULL DEFAULT current_timestamp(),
  `studied_before` tinyint(1) DEFAULT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_event_registration` (`tenant_id`,`event_id`,`phone_identity`),
  KEY `idx_event_registrations_event` (`tenant_id`,`event_id`,`created_at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE `customer_devices` (
  `id` varchar(36) NOT NULL DEFAULT (uuid()),
  `tenant_id` varchar(64) NOT NULL,
  `user_id` varchar(100) NOT NULL,
  `device_hash` char(64) NOT NULL,
  `last_ip` varchar(45) DEFAULT NULL,
  `user_agent` varchar(255) DEFAULT NULL,
  `first_seen_at` datetime NOT NULL DEFAULT current_timestamp(),
  `last_seen_at` datetime NOT NULL DEFAULT current_timestamp(),
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_customer_device` (`tenant_id`,`user_id`,`device_hash`),
  KEY `idx_customer_devices_user` (`tenant_id`,`user_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE `incoming_transfers` (
  `id` varchar(36) NOT NULL,
  `tenant_id` varchar(64) NOT NULL,
  `amount` decimal(12,2) NOT NULL,
  `currency` varchar(3) NOT NULL DEFAULT 'EGP',
  `method` varchar(100) NOT NULL,
  `reference` varchar(191) DEFAULT NULL,
  `sender_name` varchar(255) DEFAULT NULL,
  `sender_phone` varchar(40) DEFAULT NULL,
  `received_on` date NOT NULL,
  `note` text DEFAULT NULL,
  `recorded_by` varchar(36) DEFAULT NULL,
  `recorded_by_name` varchar(255) DEFAULT NULL,
  `payment_id` varchar(100) DEFAULT NULL,
  `linked_at` datetime DEFAULT NULL,
  `linked_by_name` varchar(191) DEFAULT NULL,
  `created_at` timestamp NOT NULL DEFAULT current_timestamp(),
  `reference_zero_key` varchar(191) GENERATED ALWAYS AS (case when char_length(regexp_replace(regexp_replace(lcase(`reference`),'[[:space:]-]+',''),'^0+|0+$','')) >= 6 then regexp_replace(regexp_replace(lcase(`reference`),'[[:space:]-]+',''),'^0+|0+$','') else NULL end) STORED,
  `parent_transfer_id` varchar(36) DEFAULT NULL,
  `original_amount` decimal(12,2) DEFAULT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_incoming_transfer_ref` (`tenant_id`,`method`,`reference`),
  KEY `idx_incoming_transfers_zero_key` (`tenant_id`,`reference_zero_key`),
  KEY `idx_incoming_transfers_payment` (`tenant_id`,`payment_id`),
  KEY `idx_incoming_transfers_tenant` (`tenant_id`,`created_at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE `subscriber_requests` (
  `id` varchar(36) NOT NULL,
  `tenant_id` varchar(64) NOT NULL,
  `requested_by` varchar(36) NOT NULL,
  `requested_by_name` varchar(255) DEFAULT NULL,
  `lead_id` varchar(64) DEFAULT NULL,
  `name` varchar(300) NOT NULL,
  `phone` varchar(40) DEFAULT NULL,
  `email` varchar(255) DEFAULT NULL,
  `amount` decimal(12,2) NOT NULL,
  `currency` varchar(3) NOT NULL DEFAULT 'EGP',
  `body_json` longtext NOT NULL,
  `status` varchar(16) NOT NULL DEFAULT 'pending',
  `review_note` text DEFAULT NULL,
  `reviewed_by` varchar(36) DEFAULT NULL,
  `reviewed_by_name` varchar(255) DEFAULT NULL,
  `reviewed_at` datetime DEFAULT NULL,
  `subscriber_id` varchar(36) DEFAULT NULL,
  `payment_id` varchar(100) DEFAULT NULL,
  `created_at` timestamp NOT NULL DEFAULT current_timestamp(),
  PRIMARY KEY (`id`),
  KEY `idx_subscriber_requests_status` (`tenant_id`,`status`,`created_at`),
  KEY `idx_subscriber_requests_by` (`tenant_id`,`requested_by`,`created_at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- client_ratings: migration 258 — a housed client's rating of their round.
CREATE TABLE `client_ratings` (
  `id` varchar(36) NOT NULL,
  `tenant_id` varchar(64) NOT NULL,
  `subscriber_id` varchar(36) NOT NULL,
  `round_id` varchar(36) DEFAULT NULL,
  `branch` varchar(32) DEFAULT NULL,
  `course_id` varchar(36) DEFAULT NULL,
  `instructor_name` varchar(255) DEFAULT NULL,
  `instructor_score` tinyint(3) unsigned NOT NULL,
  `material_score` tinyint(3) unsigned NOT NULL,
  `delivery_score` tinyint(3) unsigned NOT NULL,
  `branch_staff_score` tinyint(3) unsigned NOT NULL,
  `note` text DEFAULT NULL,
  `created_by_id` varchar(36) DEFAULT NULL,
  `created_by_name` varchar(255) DEFAULT NULL,
  `created_at` datetime NOT NULL DEFAULT current_timestamp(),
  `deleted_at` datetime DEFAULT NULL,
  PRIMARY KEY (`id`),
  KEY `idx_client_ratings_subscriber` (`tenant_id`,`subscriber_id`,`created_at`),
  KEY `idx_client_ratings_round` (`tenant_id`,`round_id`),
  KEY `idx_client_ratings_created` (`tenant_id`,`created_at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- live_stream_attendance: migration 261 — a client who joined a live.
CREATE TABLE `live_stream_attendance` (
  `id` varchar(36) NOT NULL,
  `tenant_id` varchar(64) NOT NULL,
  `stream_id` varchar(64) NOT NULL,
  `subscriber_id` varchar(36) NOT NULL,
  `joined_at` datetime NOT NULL DEFAULT current_timestamp(),
  `via` varchar(20) NOT NULL DEFAULT 'link',
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_live_attendance` (`tenant_id`,`stream_id`,`subscriber_id`),
  KEY `idx_live_attendance_subscriber` (`tenant_id`,`subscriber_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- warehouse_sheet_certificates: migration 454 (and 456).
CREATE TABLE `warehouse_sheet_certificates` (
  `id` varchar(36) NOT NULL DEFAULT uuid(),
  `tenant_id` varchar(64) NOT NULL DEFAULT 'tenant-default',
  `sheet` enum('INTERNATIONAL','LOCAL') NOT NULL,
  `sheet_row` int(11) NOT NULL COMMENT 'the line in the sheet, the header being line 1',
  `entry_date` date DEFAULT NULL,
  `client_name` varchar(255) NOT NULL,
  `course` varchar(500) DEFAULT NULL,
  `certificate_type` varchar(255) DEFAULT NULL,
  `phone` varchar(64) DEFAULT NULL,
  `address` text DEFAULT NULL,
  `notes` text DEFAULT NULL,
  `match_status` enum('MATCHED','AMBIGUOUS','LEAD_ONLY','UNMATCHED') NOT NULL DEFAULT 'UNMATCHED',
  `match_by` enum('PHONE','NAME','PHONE_AND_NAME') DEFAULT NULL,
  `subscriber_id` varchar(36) DEFAULT NULL,
  `lead_id` varchar(100) DEFAULT NULL,
  `candidate_ids` text DEFAULT NULL COMMENT 'JSON: the client ids that fit an AMBIGUOUS row',
  `imported_at` datetime NOT NULL DEFAULT current_timestamp(),
  `status` enum('IN_PROGRESS','IN_WAREHOUSE','SHIPPED','DELIVERED','RETURNED') NOT NULL DEFAULT 'IN_WAREHOUSE',
  `shipping_address` text DEFAULT NULL,
  `shipping_governorate` varchar(40) DEFAULT NULL,
  `shipped_at` date DEFAULT NULL,
  `delivered_at` datetime DEFAULT NULL,
  `linked_by` varchar(160) DEFAULT NULL,
  `wanted_at` datetime DEFAULT NULL,
  `wanted_by` varchar(160) DEFAULT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_warehouse_sheet_row` (`tenant_id`,`sheet`,`sheet_row`),
  KEY `idx_warehouse_sheet_match` (`tenant_id`,`sheet`,`match_status`),
  KEY `idx_warehouse_sheet_subscriber` (`subscriber_id`),
  KEY `idx_warehouse_sheet_status` (`tenant_id`,`status`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- certificate_status_changes: migration 456.
CREATE TABLE `certificate_status_changes` (
  `id` bigint(20) NOT NULL AUTO_INCREMENT,
  `tenant_id` varchar(64) NOT NULL DEFAULT 'tenant-default',
  `item_kind` enum('request','sheet','extra') NOT NULL,
  `item_id` varchar(100) NOT NULL,
  `from_status` varchar(20) DEFAULT NULL,
  `to_status` varchar(20) NOT NULL,
  `actor_id` varchar(64) DEFAULT NULL,
  `actor_name` varchar(160) DEFAULT NULL,
  `changed_at` datetime NOT NULL DEFAULT current_timestamp(),
  PRIMARY KEY (`id`),
  KEY `idx_certificate_status_changes_item` (`tenant_id`,`item_kind`,`item_id`,`changed_at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- client_course_dates: migration 459.
CREATE TABLE `client_course_dates` (
  `tenant_id` varchar(64) NOT NULL DEFAULT 'tenant-default',
  `subscriber_id` varchar(36) NOT NULL DEFAULT '',
  `item_id` varchar(80) NOT NULL,
  `start_date` date DEFAULT NULL,
  `end_date` date DEFAULT NULL,
  `updated_by` varchar(160) DEFAULT NULL,
  `updated_at` datetime NOT NULL DEFAULT current_timestamp() ON UPDATE current_timestamp(),
  PRIMARY KEY (`tenant_id`,`subscriber_id`,`item_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE extra_request_tracking (
  tenant_id VARCHAR(64) NOT NULL DEFAULT 'tenant-default',
  payment_id VARCHAR(100) NOT NULL,
  stage ENUM('PRINTING','OFFICE','AT_BRANCH','SHIPPED','DELIVERED','RETURNED') NOT NULL,
  item_label VARCHAR(255) NULL DEFAULT NULL,
  shipping_address TEXT NULL,
  shipping_governorate VARCHAR(40) NULL DEFAULT NULL,
  shipped_at DATE NULL DEFAULT NULL,
  delivered_at DATETIME NULL DEFAULT NULL,
  updated_by VARCHAR(160) NULL DEFAULT NULL,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (tenant_id, payment_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE dokki_book_stock (
  tenant_id VARCHAR(64) NOT NULL DEFAULT 'tenant-default',
  item_id VARCHAR(80) NOT NULL,
  counted INT NOT NULL,
  counted_at DATETIME NOT NULL,
  counted_by VARCHAR(160) NULL DEFAULT NULL,
  PRIMARY KEY (tenant_id, item_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- social_posts: migration 457 — the Facebook and Instagram posts.
CREATE TABLE social_posts (
  id VARCHAR(36) NOT NULL,
  tenant_id VARCHAR(64) NOT NULL DEFAULT 'tenant-default',
  message TEXT NOT NULL,
  image_url VARCHAR(255) NULL DEFAULT NULL,
  targets VARCHAR(60) NOT NULL,
  scheduled_at DATETIME NOT NULL,
  status ENUM('SCHEDULED','PUBLISHING','PUBLISHED','PARTIAL','FAILED','CANCELLED') NOT NULL DEFAULT 'SCHEDULED',
  results TEXT NULL,
  published_at DATETIME NULL DEFAULT NULL,
  created_by VARCHAR(64) NULL DEFAULT NULL,
  created_by_name VARCHAR(160) NULL DEFAULT NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  KEY idx_social_posts_due (status, scheduled_at),
  KEY idx_social_posts_list (tenant_id, scheduled_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- backfill_263_dokki_owners: migration 263 — the Dokki clients given their round's reception, for the rollback.
CREATE TABLE `backfill_263_dokki_owners` (
  `tenant_id` varchar(64) NOT NULL,
  `subscriber_id` varchar(36) NOT NULL,
  `reception_id` varchar(36) NOT NULL,
  `reception_name` varchar(255) DEFAULT NULL,
  PRIMARY KEY (`tenant_id`,`subscriber_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- backfill_305_lead_phones: migration 312 — lead numbers moved to the identity form, as they were typed, for the rollback.
CREATE TABLE `backfill_305_lead_phones` (
  `tenant_id` varchar(64) NOT NULL,
  `lead_id` varchar(100) NOT NULL,
  `old_phone` varchar(64) NOT NULL,
  `new_phone` varchar(32) NOT NULL,
  `applied` tinyint(1) NOT NULL DEFAULT 0,
  PRIMARY KEY (`tenant_id`,`lead_id`),
  KEY `idx_backfill_305_target` (`tenant_id`,`new_phone`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- rate_limit_counters: migration 330 — rate-limit counters shared by every API process (lib/mysqlRateLimitStore.js).
CREATE TABLE `rate_limit_counters` (
  `bucket` char(64) NOT NULL,
  `hits` int(10) unsigned NOT NULL DEFAULT 0,
  `expires_at` datetime NOT NULL,
  PRIMARY KEY (`bucket`),
  KEY `idx_rate_limit_expiry` (`expires_at`)
) ENGINE=InnoDB DEFAULT CHARSET=ascii COLLATE=ascii_bin;

-- cache_invalidations: migration 331 — a cache dropped in one API process, dropped in the others (lib/cacheBus.js).
CREATE TABLE `cache_invalidations` (
  `id` bigint(20) unsigned NOT NULL AUTO_INCREMENT,
  `channel` varchar(64) NOT NULL,
  `arg` varchar(255) DEFAULT NULL,
  `origin` varchar(80) NOT NULL,
  `created_at` datetime(3) NOT NULL DEFAULT current_timestamp(3),
  PRIMARY KEY (`id`),
  KEY `idx_cache_invalidations_created` (`created_at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- online_presence: migration 332 — who is online, across API processes (lib/onlineUsers.js).
CREATE TABLE `online_presence` (
  `tenant_id` varchar(64) NOT NULL,
  `uid` varchar(100) NOT NULL,
  `name` varchar(100) DEFAULT NULL,
  `email` varchar(320) DEFAULT NULL,
  `last_seen` datetime(3) NOT NULL,
  `page` varchar(200) DEFAULT NULL,
  `course_id` varchar(64) DEFAULT NULL,
  PRIMARY KEY (`tenant_id`,`uid`),
  KEY `idx_online_presence_seen` (`tenant_id`,`last_seen`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- staff_presence: migration 380 — «مين فاتح السيستم دلوقتي», one row per member of staff (lib/staffPresence.js).
CREATE TABLE `staff_presence` (
  `tenant_id` varchar(64) NOT NULL,
  `staff_key` varchar(100) NOT NULL,
  `name` varchar(255) DEFAULT NULL,
  `role` varchar(40) DEFAULT NULL,
  `screen` varchar(64) DEFAULT NULL,
  `last_seen_at` datetime(3) NOT NULL,
  `last_action_at` datetime(3) DEFAULT NULL,
  `last_action_kind` varchar(8) DEFAULT NULL,
  `last_action_label` varchar(255) DEFAULT NULL,
  `seen_day` date NOT NULL,
  `first_seen_at` datetime(3) NOT NULL,
  PRIMARY KEY (`tenant_id`,`staff_key`),
  KEY `idx_staff_presence_seen` (`tenant_id`,`last_seen_at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- login_email_codes: migration 347 — the code mailed to an account the security policy names, hash only (lib/loginEmailCode.js).
CREATE TABLE `login_email_codes` (
  `id` varchar(36) NOT NULL,
  `tenant_id` varchar(64) NOT NULL,
  `user_id` varchar(100) NOT NULL,
  `email` varchar(255) NOT NULL,
  `code_hash` char(64) NOT NULL,
  `attempts` int(11) NOT NULL DEFAULT 0,
  `expires_at` datetime NOT NULL,
  `used_at` datetime DEFAULT NULL,
  `created_at` datetime NOT NULL DEFAULT current_timestamp(),
  PRIMARY KEY (`id`),
  KEY `idx_login_email_codes_user` (`tenant_id`,`user_id`,`used_at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- email_delivery_events: migration 353 — what the mail relay (Brevo) reports about each message (routes/email-webhook.js, lib/emailDelivery.js).
CREATE TABLE `email_delivery_events` (
  `id` bigint(20) NOT NULL AUTO_INCREMENT,
  `tenant_id` varchar(64) NOT NULL,
  `message_id` varchar(255) NOT NULL DEFAULT '',
  `email` varchar(320) NOT NULL,
  `event` varchar(40) NOT NULL,
  `reason` varchar(500) DEFAULT NULL,
  `subject` varchar(255) DEFAULT NULL,
  `occurred_at` datetime NOT NULL,
  `created_at` datetime NOT NULL DEFAULT current_timestamp(),
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_email_event` (`tenant_id`,`message_id`(120),`event`,`email`(120),`occurred_at`),
  KEY `idx_email_events_when` (`tenant_id`,`event`,`occurred_at`),
  KEY `idx_email_events_email` (`tenant_id`,`email`(120),`occurred_at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- bonus_adjustments: migration 383 (round_no: 384) — the owner's changes to a month's bonuses, each with who, when and why (lib/bonusAdjustments.js).
CREATE TABLE `bonus_adjustments` (
  `id` varchar(36) NOT NULL,
  `tenant_id` varchar(64) NOT NULL,
  `for_year` smallint(6) NOT NULL,
  `for_month` tinyint(4) NOT NULL,
  `kind` varchar(24) NOT NULL,
  `staff_id` varchar(36) DEFAULT NULL,
  `payment_id` varchar(100) DEFAULT NULL,
  `to_staff_id` varchar(36) DEFAULT NULL,
  `weight` decimal(5,2) DEFAULT NULL,
  `amount` decimal(12,2) DEFAULT NULL,
  `split_day` tinyint(4) DEFAULT NULL,
  `round_no` tinyint(4) DEFAULT NULL,
  `reason` varchar(500) NOT NULL,
  `created_by` varchar(36) DEFAULT NULL,
  `created_by_name` varchar(255) DEFAULT NULL,
  `created_at` datetime(3) NOT NULL DEFAULT current_timestamp(3),
  `revoked_at` datetime(3) DEFAULT NULL,
  `revoked_by` varchar(36) DEFAULT NULL,
  `revoked_by_name` varchar(255) DEFAULT NULL,
  `revoked_reason` varchar(500) DEFAULT NULL,
  PRIMARY KEY (`id`),
  KEY `idx_bonus_adj_month` (`tenant_id`,`for_year`,`for_month`,`revoked_at`),
  KEY `idx_bonus_adj_payment` (`tenant_id`,`payment_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 25 Nov 2026 (migration 450): a deleted pre-2026 institute certificate's (client, course), skipped by the hourly sweep.
CREATE TABLE purged_institute_certificates (
  tenant_id varchar(64) NOT NULL,
  subscriber_id varchar(36) NOT NULL,
  course_id varchar(36) NOT NULL,
  certificate_code varchar(50) NULL DEFAULT NULL,
  completed_at datetime NULL DEFAULT NULL,
  purged_at datetime NOT NULL DEFAULT CURRENT_TIMESTAMP,
  purged_by varchar(120) NULL DEFAULT NULL,
  PRIMARY KEY (tenant_id, subscriber_id, course_id),
  KEY idx_purged_institute_code (certificate_code)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 25 Nov 2026 (migration 451): what the AI answered for an Arabic name, asked once.
CREATE TABLE english_name_translations (
  name_ar_key varchar(191) NOT NULL,
  name_en varchar(300) NOT NULL,
  method varchar(10) NOT NULL DEFAULT 'ai',
  created_at datetime NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (name_ar_key)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 28 Nov 2026 (migration 452): which social contacts (Messenger / WhatsApp / Instagram) a rep added as a lead, so none is added twice.
CREATE TABLE social_contact_adds (
  tenant_id varchar(64) NOT NULL,
  lead_id varchar(36) NOT NULL,
  added_by varchar(36) NULL DEFAULT NULL,
  added_at datetime NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (tenant_id, lead_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 467: shipping runs and the old shipping sheet's rows («الشحن», 3 Dec 2026).
CREATE TABLE shipment_batches (
  id VARCHAR(36) NOT NULL,
  tenant_id VARCHAR(64) NOT NULL DEFAULT 'tenant-default',
  shipped_on DATE NOT NULL,
  company VARCHAR(120) NULL DEFAULT NULL,
  name VARCHAR(120) NULL DEFAULT NULL,
  batch_no INT NULL DEFAULT NULL,
  note VARCHAR(255) NULL DEFAULT NULL,
  created_by VARCHAR(160) NULL DEFAULT NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uq_shipment_batches_no (tenant_id, batch_no),
  KEY idx_shipment_batches_day (tenant_id, shipped_on)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE shipment_batch_items (
  tenant_id VARCHAR(64) NOT NULL DEFAULT 'tenant-default',
  kind VARCHAR(16) NOT NULL,
  item_id VARCHAR(100) NOT NULL,
  batch_id VARCHAR(36) NOT NULL,
  waybill VARCHAR(60) NULL DEFAULT NULL,
  PRIMARY KEY (tenant_id, kind, item_id),
  KEY idx_shipment_batch_items_batch (tenant_id, batch_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE imported_shipments (
  id VARCHAR(36) NOT NULL,
  tenant_id VARCHAR(64) NOT NULL DEFAULT 'tenant-default',
  source VARCHAR(24) NOT NULL,
  source_row INT NOT NULL,
  subscriber_id VARCHAR(36) NULL DEFAULT NULL,
  client_name VARCHAR(190) NULL DEFAULT NULL,
  phone VARCHAR(64) NULL DEFAULT NULL,
  item VARCHAR(255) NULL DEFAULT NULL,
  address TEXT NULL,
  governorate VARCHAR(40) NULL DEFAULT NULL,
  country VARCHAR(40) NULL DEFAULT NULL,
  status ENUM('SHIPPED','DELIVERED','RETURNED') NOT NULL DEFAULT 'SHIPPED',
  shipped_at DATE NULL DEFAULT NULL,
  delivered_at DATETIME NULL DEFAULT NULL,
  note VARCHAR(255) NULL DEFAULT NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uq_imported_shipments_row (tenant_id, source, source_row),
  KEY idx_imported_shipments_client (tenant_id, subscriber_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

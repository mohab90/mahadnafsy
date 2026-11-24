-- 23 Nov 2026, the owner's decision on the transfers rule (lib/boxBalances.js movementsByBox): a free ledger transfer counts in its box on arrival ONLY if it was added on or after the moment the
-- rule went live. The older ones (on production 435 transfers, 530,545 EGP, many of them with a payment already counted and never linked) stay out of the box until they are linked, and then the
-- payment counts. The moment is recorded per tenant when this migration runs (the deploy), in tenant_settings, section 'box_rules': {"transfersCountFrom": "<UTC instant>"}.
-- Safe to run twice and never moves a value already there. A tenant with no row (made later) counts none of its free transfers.
--
-- Rollback: DELETE FROM tenant_settings WHERE section = 'box_rules' AND JSON_LENGTH(config_json) = 1 AND JSON_EXTRACT(config_json, '$.transfersCountFrom') IS NOT NULL;

INSERT INTO tenant_settings (id, tenant_id, section, config_json, is_secret)
  SELECT UUID(), t.id, 'box_rules', JSON_OBJECT('transfersCountFrom', DATE_FORMAT(UTC_TIMESTAMP(), '%Y-%m-%dT%H:%i:%sZ')), 0
    FROM tenants t
   WHERE NOT EXISTS (SELECT 1 FROM tenant_settings s WHERE s.tenant_id = t.id AND s.section = 'box_rules');

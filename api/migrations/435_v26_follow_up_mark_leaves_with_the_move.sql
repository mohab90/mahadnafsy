-- 23 Nov 2026, the owner: «داتا متابعة» is a tab of «العملاء المحتملين», and a lead is in it or in «محلي جديد», never in both. The pool is the leads that carry the mark and that
-- nobody holds (lib/leadPoolFilter.js FOLLOW_UP); a lead a rep or an officer took used to keep the mark, so an unassigned lead that came back later looked like a leaver's.
-- The mark now goes with the move; this clears it on every lead somebody holds already. Nothing else changes: the leads that are in the pool stay in it.
UPDATE leads SET followup_pool_at = NULL
 WHERE followup_pool_at IS NOT NULL
   AND (COALESCE(assigned_sales_id, '') <> '' OR COALESCE(assigned_cs_id, '') <> '');

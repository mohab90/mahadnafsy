'use strict';

// 25 Nov 2026, the owner: «خدمة العملاء مايشوفوش إجمالي الإيراد». Customer service sees every client (they handle every client's file and the payment queue),
// and their routes carried the institute's money totals with the rows. These are the totals, taken off for a support account on the server: a route that is
// only a total refuses it, a route that also carries what they work on answers with the total's fields at 0 and `revenueHidden: true`. An account that holds
// view_financial (granted by the owner) and the owner/admin keep every figure. The rows themselves — a client's own payments — are not totals and stay.

const { hasPermission } = require('../constants/permissions');

const isSupportWithoutRevenue = req => !req.isSuperAdmin
  && String(req.staffRecord?.role || '').toLowerCase() === 'support'
  && !hasPermission(req.staffRecord, 'view_financial');

/** `path` is dotted; `*` stands for every element of an array or every key of an object. Only numbers are zeroed. */
function zeroAt(node, segments) {
  if (!node || typeof node !== 'object' || !segments.length) return;
  const [head, ...rest] = segments;
  const keys = head === '*' ? Object.keys(node) : [head];
  for (const key of keys) {
    if (!(key in node)) continue;
    if (!rest.length) { if (typeof node[key] === 'number') node[key] = 0; } else zeroAt(node[key], rest);
  }
}

function withoutRevenue(body, paths) {
  const copy = JSON.parse(JSON.stringify(body)); // the original may be a cached figure shared with other callers
  for (const path of paths) zeroAt(copy, path.split('.'));
  if (copy && typeof copy === 'object' && !Array.isArray(copy)) copy.revenueHidden = true;
  return copy;
}

/** requireNoRevenue() refuses a support account; requireNoRevenue(paths) lets it through with those totals at 0. */
function hideRevenueFromSupport(paths = null) {
  return (req, res, next) => {
    if (!isSupportWithoutRevenue(req)) return next();
    if (!paths) return res.status(403).json({ error: 'إجمالي الإيراد مش متاح لخدمة العملاء', code: 'REVENUE_NOT_FOR_SUPPORT' });
    const send = res.json.bind(res);
    res.json = body => send(body && typeof body === 'object' && !Array.isArray(body) ? withoutRevenue(body, paths) : body);
    return next();
  };
}

module.exports = { hideRevenueFromSupport, isSupportWithoutRevenue, withoutRevenue };

'use strict';

/**
 * Google Analytics in the system (30 Nov 2026, the owner: «ياسلام لو نعرض شغله علي السيستيم»): the numbers of the property the site has always reported to
 * (client/index.html, G-EB4YE5YB9C), read through Google's Data API with the owner's own consent — a refresh token of scope analytics.readonly that
 * `tools/google-drive-connect.cjs --analytics` obtains (GOOGLE_ANALYTICS_REFRESH_TOKEN; the app's id and secret are Drive's). Not set up, it says so.
 *
 * And the purchase the browser never sees: a transfer's receipt is approved hours later, so the sale is sent from here (Measurement Protocol, GA4_API_SECRET),
 * under the order's id, with the visitor's own id kept on the order.
 */
const { cached } = require('./db');
const logger = require('./logger').child({ module: 'google-analytics' });

const MEASUREMENT_ID = 'G-EB4YE5YB9C';
const TOKEN_URL = 'https://oauth2.googleapis.com/token';
const propertyId = () => String(process.env.GA4_PROPERTY_ID || '533369494').replace(/\D/g, '');
const config = () => ({
  clientId: String(process.env.GOOGLE_OAUTH_CLIENT_ID || '').trim(),
  clientSecret: String(process.env.GOOGLE_OAUTH_CLIENT_SECRET || '').trim(),
  refreshToken: String(process.env.GOOGLE_ANALYTICS_REFRESH_TOKEN || '').trim(),
});
const isConfigured = () => { const c = config(); return Boolean(c.clientId && c.clientSecret && c.refreshToken); };

let token = { value: '', until: 0 };
async function accessToken(fetchImpl) {
  if (token.value && token.until > Date.now() + 60_000) return token.value;
  const c = config();
  const response = await fetchImpl(TOKEN_URL, {
    method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, signal: AbortSignal.timeout(15_000),
    body: new URLSearchParams({ grant_type: 'refresh_token', client_id: c.clientId, client_secret: c.clientSecret, refresh_token: c.refreshToken }).toString(),
  });
  const body = await response.json().catch(() => ({}));
  if (!response.ok || !body.access_token) throw Object.assign(new Error(`Google refused (${response.status} ${body.error || ''})`), { code: 'GA_AUTH' });
  token = { value: body.access_token, until: Date.now() + Number(body.expires_in || 3600) * 1000 };
  return token.value;
}

const metrics = (...names) => names.map(name => ({ name }));
const top = (dimension, names, limit = 10) => ({
  dimensions: [{ name: dimension }], metrics: metrics(...names), limit, orderBys: [{ metric: { metricName: names[0] }, desc: true }],
});
const rowsOf = report => (report?.rows || []).map(row => ({ name: row.dimensionValues?.[0]?.value || '', values: (row.metricValues || []).map(item => Number(item.value) || 0) }));

/** The five reports of a period, one call; kept five minutes. */
async function readReport({ from, to }, fetchImpl = fetch) {
  return cached(`ga4:${propertyId()}:${from}:${to}`, 300_000, async () => {
    const dateRanges = [{ startDate: from, endDate: to }];
    const requests = [
      { metrics: metrics('activeUsers', 'newUsers', 'sessions', 'screenPageViews', 'ecommercePurchases', 'purchaseRevenue') },
      { dimensions: [{ name: 'date' }], metrics: metrics('activeUsers', 'sessions'), orderBys: [{ dimension: { dimensionName: 'date' } }], limit: 400 },
      top('sessionDefaultChannelGroup', ['sessions', 'activeUsers']),
      top('pagePath', ['screenPageViews', 'activeUsers'], 15),
      top('eventName', ['eventCount', 'totalUsers'], 25),
    ].map(request => ({ ...request, dateRanges }));
    const response = await fetchImpl(`https://analyticsdata.googleapis.com/v1beta/properties/${propertyId()}:batchRunReports`, {
      method: 'POST', headers: { Authorization: `Bearer ${await accessToken(fetchImpl)}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ requests }), signal: AbortSignal.timeout(20_000),
    });
    const body = await response.json().catch(() => ({}));
    if (!response.ok) throw Object.assign(new Error(`Google Analytics ${response.status}: ${String(body.error?.message || '').slice(0, 200)}`), { code: 'GA_REPORT' });
    const [totals, days, channels, pages, events] = body.reports || [];
    const sums = rowsOf(totals)[0]?.values || [];
    const named = (report, a, b) => rowsOf(report).map(row => ({ name: row.name, [a]: row.values[0] || 0, [b]: row.values[1] || 0 }));
    return {
      totals: { users: sums[0] || 0, newUsers: sums[1] || 0, sessions: sums[2] || 0, views: sums[3] || 0, purchases: sums[4] || 0, revenue: sums[5] || 0 },
      days: named(days, 'users', 'sessions').map(row => ({ ...row, name: row.name.replace(/^(\d{4})(\d{2})(\d{2})$/, '$1-$2-$3') })),
      channels: named(channels, 'sessions', 'users'), pages: named(pages, 'views', 'users'), events: named(events, 'count', 'users'),
    };
  });
}

/** A transfer's purchase, once the accounts approved it. Never throws and costs the request nothing. */
async function sendPurchase({ order, clientId }, fetchImpl = fetch) {
  const secret = String(process.env.GA4_API_SECRET || '').trim();
  const value = Number(order?.amount);
  if (!secret || !clientId || !order?.id || !(value > 0)) return false;
  try {
    const response = await fetchImpl(`https://www.google-analytics.com/mp/collect?measurement_id=${MEASUREMENT_ID}&api_secret=${encodeURIComponent(secret)}`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, signal: AbortSignal.timeout(4000),
      body: JSON.stringify({ client_id: clientId, events: [{ name: 'purchase', params: {
        transaction_id: String(order.id), value, currency: String(order.currency || 'EGP').toUpperCase(),
        items: [{ item_id: String(order.item_id || ''), item_name: String(order.item_title || '').slice(0, 100), price: value, quantity: 1 }],
      } }] }),
    });
    return response.ok;
  } catch (error) { logger.warn('[ga4] purchase not sent', { error: error.name === 'TimeoutError' ? 'timeout' : 'network' }); return false; }
}

module.exports = { isConfigured, readReport, sendPurchase };

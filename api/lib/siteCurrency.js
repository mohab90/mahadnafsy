'use strict';

// The one place that says which currency a visitor sees and is charged in, by the country their connection comes from:
// Egypt in pounds, Saudi Arabia in riyals, everywhere else — and a country that could not be told — in dollars
// (docs/SITE_CURRENCY_RULE_AR.md). The site never maps a country itself: it shows what GET /api/public/client-context answers.
const COUNTRY_CURRENCY = Object.freeze({ EG: 'EGP', SA: 'SAR' });
const WORLD_CURRENCY = 'USD';

function currencyForCountry(countryCode) {
  return COUNTRY_CURRENCY[String(countryCode || '').toUpperCase()] || WORLD_CURRENCY;
}

module.exports = { COUNTRY_CURRENCY, WORLD_CURRENCY, currencyForCountry };

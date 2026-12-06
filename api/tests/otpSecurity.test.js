'use strict';

const { authRouteSource } = require('./_authRouteSource');
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const read = file => fs.readFileSync(path.join(__dirname, '..', file), 'utf8');



// Rotated a month ago: the policy refuses secrets older than 370 days, so a fixed date would age out.
const ROTATED = new Date(Date.now() - 30 * 86400000).toISOString().slice(0, 10);
test('production refuses a missing or reused OTP HMAC secret', () => {
  const { criticalProductionPolicy } = require('../lib/productionConfig');
  const base = {
    NODE_ENV: 'production',
    JWT_SECRET: 'j'.repeat(48),
    SESSION_BINDING_SECRET: 's'.repeat(48),
    OTP_HMAC_SECRET: 'o'.repeat(48),
    AUDIT_HMAC_SECRET: 'a'.repeat(48),
    AUTH_SECRET_SOURCE: 'secret-manager',
    AUTH_SECRET_PROVIDER: 'provider-secret-service',
    JWT_SECRET_REFERENCE: 'projects/prod/secrets/jwt/versions/7',
    SESSION_BINDING_SECRET_REFERENCE: 'projects/prod/secrets/session-binding/versions/7',
    OTP_HMAC_SECRET_REFERENCE: 'projects/prod/secrets/otp-hmac/versions/7',
    AUTH_SECRET_ROTATED_AT: ROTATED,
    AUDIT_SECRET_SOURCE: 'secret-manager',
    AUDIT_SECRET_PROVIDER: 'provider-secret-service',
    AUDIT_SECRET_REFERENCE: 'projects/prod/secrets/audit/versions/7',
    AUDIT_SECRET_ROTATED_AT: ROTATED,
  };
  assert.equal(criticalProductionPolicy(base).ok, true);
  assert.equal(criticalProductionPolicy({ ...base, OTP_HMAC_SECRET: '' }).ok, false);
  assert.equal(criticalProductionPolicy({ ...base, OTP_HMAC_SECRET: base.JWT_SECRET }).ok, false);
});



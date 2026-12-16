'use strict';

/** A comma-separated environment variable as a clean list (empty entries dropped). */
const listEnv = (name, normalize = value => value) => (process.env[name] || '')
  .split(',')
  .map(value => normalize(value.trim()))
  .filter(Boolean);

module.exports = { listEnv };

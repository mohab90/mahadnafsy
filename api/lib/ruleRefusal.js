'use strict';
// A rule of the system that refuses a write, thrown from the one module that writes the data. Thrown and not returned, so a route cannot forget to look at it:
// the transaction rolls back, and lib/writeErrors.js turns it into the same answer ({ error, code, … }) on every route.

class RuleRefusal extends Error {
  /** @param {{ error: string, code?: string }} body what the screen gets */
  constructor(body, statusCode = 409) {
    super(body.error);
    this.name = 'RuleRefusal';
    this.refusalBody = body;
    this.code = body.code;
    this.statusCode = statusCode;
    this.status = statusCode;
  }
}

module.exports = { RuleRefusal };

'use strict';
// admin.mahadnafsy.com/auth is the staff login (17 Dec 2026 live test): its «أنشئ حساباً» opened the CUSTOMER sign-up form on the admin
// domain. A client signs up on the site; a staff account is made by the institute. The admin login page has no sign-up at all.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const page = fs.readFileSync(path.join(__dirname, '..', '..', 'admin', 'pages', 'Auth.tsx'), 'utf8');
const code = page.replace(/\{\/\*[\s\S]*?\*\/\}/g, '').replace(/\/\/.*$/gm, '');

test('the staff login has no sign-up: no link to one, no form for one, no call that makes an account', () => {
  assert.doesNotMatch(code, /أنشئ حساب/);
  assert.doesNotMatch(code, /إنشاء حساب جديد|تسجيل حساب جديد/);
  assert.doesNotMatch(code, /mysqlAuth\.register\(/);
  assert.doesNotMatch(code, /setIsLogin|isLogin/);
  // It still signs in and still resets a forgotten password.
  assert.match(code, /mysqlAuth\.login\(/);
  assert.match(code, /نسيت كلمة المرور؟/);
});

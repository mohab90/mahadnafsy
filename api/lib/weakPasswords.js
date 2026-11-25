'use strict';

// 25 Nov 2026 (S13 of the review): 12345678 passed the 8-character minimum at sign-up. The minimum stays 8; passwords that are on every attacker's first list are
// refused at sign-up, password reset, activation and change.

const COMMON = new Set([
  '12345678', '123456789', '1234567890', '12345678910', '87654321', '987654321', '0987654321', '11111111', '111111111', '1111111111', '00000000', '000000000',
  '0000000000', '22222222', '33333333', '44444444', '55555555', '66666666', '77777777', '88888888', '99999999', '12341234', '11223344', '12121212', '123123123',
  '1q2w3e4r', '1q2w3e4r5t', '1qaz2wsx', 'qwertyui', 'qwertyuiop', 'qwerty123', 'qwerty12', 'asdfghjk', 'asdfghjkl', 'zxcvbnm1', 'abcd1234', 'abc12345', 'abcdefgh',
  'password', 'password1', 'password12', 'password123', 'passw0rd', 'p@ssw0rd', 'p@ssword', 'iloveyou', 'welcome1', 'welcome123', 'admin123', 'admin1234', 'letmein1',
  'mahadnafsy', 'mahad1234', 'mahad12345', '01234567', '0123456789', '147258369', '123456aa', 'aa123456', 'a1234567', 'a12345678', 'asd12345',
]);

const SAME_CHAR = /^(.)\1+$/;

function isWeakPassword(value) {
  const password = String(value || '');
  if (!password) return false;
  const lower = password.toLowerCase();
  if (COMMON.has(lower) || SAME_CHAR.test(password)) return true;
  // 12345678, 23456789, 87654321 … any run of digits that only goes up or only goes down by one.
  if (/^\d+$/.test(password)) {
    const step = Number(password[1]) - Number(password[0]);
    if (Math.abs(step) === 1 && [...password].every((digit, index) => index === 0 || Number(digit) - Number(password[index - 1]) === step)) return true;
  }
  return false;
}

const WEAK_PASSWORD_MESSAGE = 'كلمة السر دي سهلة التخمين (زي 12345678 أو password) — اختار واحدة أصعب شوية';

module.exports = { isWeakPassword, WEAK_PASSWORD_MESSAGE };

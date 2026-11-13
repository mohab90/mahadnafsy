'use strict';
/**
 * A visitor who is not signed in and has not pressed play asks the server for nothing about himself (14 Nov 2026 live audit):
 *   - /api/auth/me answered 401 on every page of every anonymous visitor, a red line in the console and a request for nothing;
 *   - opening a course page posted a view for the lecture the page picked for him, on every course page anyone merely loaded.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { read, codeOnly } = require('./support/repo');

test('the sign-in check is made only when a session may exist: the readable expiry cookie, the legacy token, or an API on another origin', () => {
  const context = codeOnly(read('client/context/AuthContext.tsx'));
  const check = context.slice(context.indexOf('const mayHaveSession'));
  assert.match(check, /import\.meta\.env\.VITE_API_URL\) return true/);
  assert.match(check, /authExpiresAt=/);
  assert.match(check, /localStorage\.getItem\('mahad-token'\)/);
  assert.match(check, /const tryMe = \(\) => \{\s*if \(!mayHaveSession\(\)\) \{ setAuthUser\(null\); return; \}/);
  // The cookie the page looks for is the one the API sets beside the session cookie, with the same lifetime.
  assert.match(read('api/lib/token.js'), /`authExpiresAt=\$\{expiresAt\}; Path=\/;/);
});

test('a lecture view is counted on play, not on the page picking a lecture', () => {
  const page = codeOnly(read('client/pages/CourseDetails.tsx'));
  const calls = page.match(/trackLectureView\(/g) || [];
  assert.equal(calls.length, 1, 'one place counts a view');
  assert.match(page, /const recordLectureView = useCallback\(/);
  // It is not inside an effect keyed on the selected lecture any more.
  assert.doesNotMatch(page, /useEffect\(\(\) => \{[^}]*trackLectureView/);
  assert.match(page, /onLectureViewed=\{recordLectureView\}/);

  const section = codeOnly(read('client/pages/course-details-sections/LecturePlayerSection.tsx'));
  assert.match(section, /onPlay=\{\(\) => onLectureViewed\(selectedLecture\.id\)\}/, 'a YouTube lecture reports its play');
  assert.match(section, /pickedByVisitor\.current === selectedLecture\.id/, 'a hosted player counts only after the visitor opened it');
  assert.match(codeOnly(read('client/components/VideoSurface.tsx')), /if \(playerState === PLAYING\) \{ setStarted\(true\); onPlay\?\.\(\); \}/);
});

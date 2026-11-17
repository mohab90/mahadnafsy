'use strict';
/**
 * 17 Nov 2026 (accounts): an expense's receipt was a link typed into a field. It is a picture now, sent to Google Drive like the client's photos (lib/clientPhotos.js); where Drive is
 * not set up the form is told so in Arabic (503) and the expense is still recorded without it. A receipt is never kept on a client's row.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { uploadClientPhoto, storeClientPhoto, KINDS } = require('../lib/clientPhotos');

const PIXEL = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

test('a receipt goes to Drive and its link comes back for the expense to keep', async () => {
  const sent = [];
  const url = await uploadClientPhoto({ kind: 'receipt', dataUrl: PIXEL, who: 'فاتورة كهرباء' }, {
    isConfigured: () => true,
    uploadImage: async file => { sent.push(file); return { id: 'f1', url: 'https://drive.google.com/file/d/1AbCdEfGhIjKl/view' }; },
  });
  assert.equal(url, 'https://drive.google.com/file/d/1AbCdEfGhIjKl/view');
  assert.match(sent[0].name, /^إيصال-مصروف-/);
  assert.equal(sent[0].mimeType, 'image/png');
});

test('with no Drive set up the answer is a 503 in Arabic, so the form can say so and still save', async () => {
  await assert.rejects(() => uploadClientPhoto({ kind: 'receipt', dataUrl: PIXEL }, { isConfigured: () => false }), error => {
    assert.equal(error.status, 503);
    assert.match(error.arabic, /[؀-ۿ]/);
    return true;
  });
});

test('a receipt is not a client photo: no client row takes it', async () => {
  assert.equal(KINDS.receipt.column, null);
  await assert.rejects(() => storeClientPhoto({ tenantId: 't', subscriberId: 's', kind: 'receipt', dataUrl: PIXEL }, { isConfigured: () => true, db: { query: async () => { throw new Error('the database was touched'); } } }), error => {
    assert.equal(error.code, 'PHOTO_KIND_INVALID');
    return true;
  });
});

test('something that is not a picture is refused', async () => {
  await assert.rejects(() => uploadClientPhoto({ kind: 'receipt', dataUrl: 'data:text/html;base64,PGI+eDwvYj4=' }, { isConfigured: () => true, uploadImage: async () => ({ url: 'x' }) }), error => error.code === 'PHOTO_INVALID');
});

const test = require('node:test');
const assert = require('node:assert/strict');
const { validate } = require('./render-start');

const check = ADMIN_PASSWORD => validate({
  ADMIN_PASSWORD, NODE_ENV: 'production', HTTPS: 'true',
  SESSION_SECRET: 'test-session', BIMS_SITE_SECRET: 'test-site',
  DATABASE_URL: 'postgresql://user:test@localhost/db'
});

for (const password of [undefined, '', 'x'.repeat(7), ' 1234567 ', 'é'.repeat(37), 'x'.repeat(73)]) {
  test('Reject invalid admin password with length ' + password?.length, () => {
    assert.throws(() => check(password), /at least 8 characters and at most 72 bytes/);
  });
}
for (const length of [8, 16, 72]) {
  test('Accept ' + length + ' ASCII characters', () => {
    assert.doesNotThrow(() => check('x'.repeat(length)));
  });
}

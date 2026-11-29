'use strict';
// Input widget validation (browser side; the runtime has the same rules).
const { test } = require('node:test');
const assert = require('node:assert/strict');

const load = () => import('../ui/src/lib/validate.js');

test('number: decimal comma, range, required, empty', async () => {
  const { validate } = await load();
  const p = { mode: 'number', min: 10, max: 90, required: true };
  assert.deepEqual(validate('21,5', p), { ok: true, value: 21.5 });
  assert.deepEqual(validate(' 42 ', p), { ok: true, value: 42 });
  assert.deepEqual(validate('9', p), { ok: false, error: 'Min 10' });
  assert.deepEqual(validate('90.1', p), { ok: false, error: 'Max 90' });
  assert.deepEqual(validate('1e', p), { ok: false, error: 'Not a number' });
  assert.deepEqual(validate('', p), { ok: false, error: 'Required' });
  assert.deepEqual(validate('', { mode: 'number' }), { ok: true, value: null });
  assert.deepEqual(validate('-5', { mode: 'number', min: '', max: '' }), { ok: true, value: -5 });
});

test('text: required and full-match pattern with custom message', async () => {
  const { validate, patternRe } = await load();
  const p = { mode: 'text', required: true, pattern: '[A-Z]{2}-\\d{4}', patternMessage: 'Use AB-1234' };
  assert.deepEqual(validate('AB-1234', p), { ok: true, value: 'AB-1234' });
  assert.deepEqual(validate('AB-12345', p), { ok: false, error: 'Use AB-1234' });
  assert.deepEqual(validate('  ', p), { ok: false, error: 'Required' });
  assert.deepEqual(validate('', { mode: 'text', pattern: '\\d+' }), { ok: true, value: '' }, 'empty skips pattern');
  assert.equal(patternRe('(unclosed'), null, 'invalid regex is ignored');
  assert.deepEqual(validate('anything', { pattern: '(unclosed' }), { ok: true, value: 'anything' });
});

test('stepDecimals', async () => {
  const { stepDecimals } = await load();
  assert.equal(stepDecimals(1), 0);
  assert.equal(stepDecimals(0.25), 2);
  assert.equal(stepDecimals('0.5'), 1);
});

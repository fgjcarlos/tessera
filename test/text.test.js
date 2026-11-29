'use strict';
// Text widget helpers: templates and the safe Markdown subset.
const { test } = require('node:test');
const assert = require('node:assert/strict');

const load = () => import('../ui/src/lib/text.js');

test('fill: no template shows the payload, objects as JSON', async () => {
  const { fill } = await load();
  assert.equal(fill('', 'RUNNING'), 'RUNNING');
  assert.equal(fill('', 21.5), '21.5');
  assert.equal(fill('', { a: 1 }), '{"a":1}');
  assert.equal(fill('', null), '');
  assert.equal(fill(undefined, false), 'false');
});

test('fill: templates read the payload and nested paths', async () => {
  const { fill } = await load();
  assert.equal(fill('{{payload}} °C', 21.5), '21.5 °C');
  assert.equal(fill('Batch {{ payload.id }}', { id: 'B-7' }), 'Batch B-7');
  assert.equal(fill('{{payload.items.1}}', { items: ['a', 'b'] }), 'b');
  assert.equal(fill('{{payload.missing.deep}}!', {}), '!');
  assert.equal(fill('{{payload}}', null), '');
});

test('markdown: bold, italic, code, links and lists', async () => {
  const { markdown } = await load();
  assert.equal(markdown('**Hi** *there* `x`'), '<p><strong>Hi</strong> <em>there</em> <code>x</code></p>');
  assert.equal(markdown('- a\n- b'), '<ul><li>a</li><li>b</li></ul>');
  assert.equal(markdown('1. a\n2. b'), '<ol><li>a</li><li>b</li></ol>');
  assert.equal(markdown('one\ntwo\n\nthree'), '<p>one<br>two</p><p>three</p>');
  assert.equal(
    markdown('[docs](https://example.com/a?b=1&c=2)'),
    '<p><a href="https://example.com/a?b=1&amp;c=2" target="_blank" rel="noreferrer">docs</a></p>',
  );
  assert.equal(markdown('snake_case_name and 2*3*4'), '<p>snake_case_name and 2*3*4</p>');
});

test('markdown never lets HTML or script links through', async () => {
  const { markdown } = await load();
  const out = markdown('<img src=x onerror=alert(1)> [x](javascript:alert(1)) [y](" onmouseover="alert(1))');
  assert.ok(!out.includes('<img'), out);
  assert.ok(!out.includes('href="javascript'), out);
  assert.ok(!/href="[^"]*"[^>]*onmouseover/.test(out), out);
  assert.ok(out.includes('&lt;img'), out);
});

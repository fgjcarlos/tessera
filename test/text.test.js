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

test('markdown: #, ## and ### render as h1-h3; deeper levels fold into h3', async () => {
  const { markdown } = await load();
  assert.equal(markdown('# One'), '<h1>One</h1>');
  assert.equal(markdown('## Two'), '<h2>Two</h2>');
  assert.equal(markdown('### Three'), '<h3>Three</h3>');
  assert.equal(markdown('#### Four\n###### Six'), '<h3>Four</h3><h3>Six</h3>');
  assert.equal(markdown('## **Bold** `x`'), '<h2><strong>Bold</strong> <code>x</code></h2>');
});

test('markdown: a heading closes the paragraph or list around it', async () => {
  const { markdown } = await load();
  assert.equal(markdown('# Title\nbody text\n- a\n- b'), '<h1>Title</h1><p>body text</p><ul><li>a</li><li>b</li></ul>');
  assert.equal(markdown('intro\n## Next\n- a\n### Last'), '<p>intro</p><h2>Next</h2><ul><li>a</li></ul><h3>Last</h3>');
});

test('markdown: # mid-line, without a space or with no text stays literal', async () => {
  const { markdown } = await load();
  assert.equal(markdown('issue # 4 and #5'), '<p>issue # 4 and #5</p>');
  assert.equal(markdown('#tag'), '<p>#tag</p>');
  assert.equal(markdown('#'), '<p>#</p>');
});

test('markdown headings keep the escaping (no raw HTML)', async () => {
  const { markdown } = await load();
  assert.equal(markdown('# <b>x</b> & "y"'), '<h1>&lt;b&gt;x&lt;/b&gt; &amp; &quot;y&quot;</h1>');
});

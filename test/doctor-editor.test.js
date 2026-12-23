'use strict';
// Panel doctor (#305, odd/tasks/panel-doctor.md S2, S3, D3): the checks only the editor can make, over a fake RED,
// and the grouping of the merged list. The function sources come from nodes/tessera.html, like bridge.test.js does.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const html = fs.readFileSync(path.join(__dirname, '..', 'nodes', 'tessera.html'), 'utf8');
function editorFunction(name) {
  const start = html.indexOf(`function ${name}(`);
  assert.ok(start >= 0, `${name} is declared`);
  let depth = 0;
  for (let i = html.indexOf('{', start); i < html.length; i++) {
    if (html[i] === '{') depth++;
    if (html[i] === '}' && --depth === 0) return html.slice(start, i + 1);
  }
  assert.fail(`${name} is not closed`);
}

const DEFS = {
  'tessera-gauge': { defaults: { tag: {} }, outputs: 0 },
  'tessera-switch': { defaults: { tag: {} }, outputs: 1 },
  'tessera-chart': { defaults: { tag: {}, tags: {} }, outputs: 1 },
  'tessera-button': { defaults: {}, outputs: 1 }, // no `tag` default: binds no value
};
/** configs + nodes + links in; the findings of the editor checks out. */
function run(nodes, links = []) {
  const configs = [
    { id: 'b1', type: 'tessera-base', path: '/plant/' },
    { id: 'p1', type: 'tessera-page', base: 'b1' },
  ];
  const RED = {
    nodes: {
      eachConfig: (f) => configs.forEach(f),
      eachNode: (f) => nodes.forEach((n) => f({ ...n, _def: DEFS[n.type] })),
      workspace: (z) => (z === 'off' ? { disabled: true } : {}),
      filterLinks: ({ source, target }) =>
        links
          .filter((l) => (source ? l.source === source.id : l.target === target.id))
          .map((l) => ({ source: { id: l.source }, target: { id: l.target } })),
    },
    utils: { getNodeLabel: (n, d) => n.label || d },
  };
  const src = `${editorFunction('doctorEditorFindings')}\nreturn doctorEditorFindings;`;
  const basePath = (p) => String(p).replace(/^\/+|\/+$/g, '');
  const fn = new Function('RED', 'isWidget', 'widgetType', 'window', src)(
    RED,
    (t) => t in DEFS,
    (t) => t.replace(/^tessera-/, ''),
    { TesseraEditor: { basePath } },
  );
  return fn();
}
const widget = (o) => ({ page: 'p1', z: 't', ...o });

test('a widget with no tag and no input wire shows nothing: one finding with its fix, linked to the widget and page', () => {
  const [f, ...rest] = run([widget({ id: 'g', type: 'tessera-gauge', label: 'Temp', tag: ' ' })]);
  assert.equal(rest.length, 0);
  assert.deepEqual(
    { check: f.check, dashboard: f.dashboard, widget: f.widget, page: f.page },
    { check: 'no-input', dashboard: 'plant', widget: 'g', page: 'p1' },
  );
  assert.equal(
    f.message,
    '"Temp" (gauge) shows nothing until a message or a tag arrives: it has no tag and nothing is wired to it.',
  );
  assert.match(f.fix, /Set its Tag.*wire a node to its input/);
});

test('a tag, a chart tag list or an input wire is enough; widgets without a tag field are not asked for one', () => {
  const found = run(
    [
      widget({ id: 'a', type: 'tessera-gauge', tag: 'PLC1/T' }),
      widget({ id: 'b', type: 'tessera-gauge' }),
      widget({ id: 'c', type: 'tessera-chart', tags: ['PLC1/T'] }),
      widget({ id: 'd', type: 'tessera-button' }),
    ],
    [
      { source: 'fn', target: 'b' },
      { source: 'c', target: 'x' },
      { source: 'd', target: 'x' },
    ],
  );
  assert.deepEqual(found, []);
});

test('a widget with outputs and nothing wired to them sends its events nowhere', () => {
  const found = run([
    widget({ id: 's', type: 'tessera-switch', label: 'Pump', tag: 'PLC1/P' }),
    widget({ id: 'g', type: 'tessera-gauge', tag: 'PLC1/T' }),
  ]);
  assert.equal(found.length, 1);
  assert.deepEqual([found[0].check, found[0].widget], ['no-output', 's']);
  assert.match(found[0].message, /^"Pump" \(switch\) sends its events nowhere/);
  assert.equal(
    run([widget({ id: 's', type: 'tessera-switch', tag: 'PLC1/P' })], [{ source: 's', target: 'x' }]).length,
    0,
  );
});

test('disabled widgets, disabled flows and widgets on no dashboard are skipped', () => {
  assert.deepEqual(
    run([
      widget({ id: 'a', type: 'tessera-gauge', d: true }),
      widget({ id: 'b', type: 'tessera-gauge', z: 'off' }),
      widget({ id: 'c', type: 'tessera-gauge', page: 'gone' }),
      { id: 'f', type: 'function' },
    ]),
    [],
  );
});

test('doctorGroup groups by dashboard, sorted by path, keeping the order inside each', () => {
  const group = new Function(`${editorFunction('doctorGroup')}\nreturn doctorGroup;`)();
  const f = (dashboard, message) => ({ dashboard, message });
  assert.deepEqual(group([f('b', '1'), f('a', '2'), f('b', '3')]), [
    { dashboard: 'a', findings: [f('a', '2')] },
    { dashboard: 'b', findings: [f('b', '1'), f('b', '3')] },
  ]);
  assert.deepEqual(group([]), []);
});

test('the sidebar has the button, opens a tray, links to the widget and the page and says when nothing is wrong', () => {
  assert.match(html, /Panel doctor…<\/button>'\)\)\.on\('click', openDoctor\)/);
  assert.match(html, /RED\.view\.reveal\(f\.widget\)/);
  assert.match(html, /RED\.editor\.editConfig\('', 'tessera-page', f\.page\)/);
  assert.match(html, /'Nothing wrong found\.'/);
  assert.match(html, /RED\.nodes\.dirty\(\)\) \$\('<p class="tessera-hint">/);
});

'use strict';
// CSV export (#250, design note on #90): one dialect for every export surface. Comma-only RFC 4180,
// matching the tags import parser (nodes/lib/hub.js), so a file a dashboard exports can be read back
// by the repo's only CSV reader. `serialize()` has no BOM; only `download()` adds one.
const { test } = require('node:test');
const assert = require('node:assert/strict');

const load = () => import('../ui/src/lib/csv-export.js');

test('serialize: comma, CRLF between rows, no trailing break, no BOM', async () => {
  const { serialize } = await load();
  const out = serialize(['name', 'qty'], [['Olive oil', '1200']]);
  assert.equal(out, 'name,qty\r\nOlive oil,1200');
  assert.equal(out.startsWith('\uFEFF'), false, 'serialize() carries no BOM: it must round-trip through parseCsv');
  assert.equal(serialize(['a'], []), 'a', 'no rows: the header only');
  assert.equal(serialize([], []), '', 'nothing at all');
});

test('serialize: a field is quoted only when it holds a comma, a quote or a line break; inner quotes double', async () => {
  const { serialize } = await load();
  assert.equal(
    serialize(['a', 'b', 'c', 'd'], [['x,y', 'say "hi"', 'one\ntwo', 'plain']]),
    'a,b,c,d\r\n"x,y","say ""hi""","one\ntwo",plain',
  );
  assert.equal(serialize(['a'], [['crlf\r\nx']]), 'a\r\n"crlf\r\nx"', 'a CRLF is quoted whole');
  assert.equal(serialize(['a', 'b'], [[null, undefined]]), 'a,b\r\n,', 'null and undefined are empty cells');
  assert.equal(serialize(['a'], [['semi;colon']]), 'a\r\nsemi;colon', 'a semicolon needs no quoting');
});

test('the exported CSV is read back by the tags import parser, and a semicolon header is still rejected', async () => {
  const { serialize } = await load();
  const { parseTagList } = require('../nodes/lib/hub.js');
  const text = serialize(
    ['name', 'source', 'unit'],
    [
      ['P101_Run', 'PLC1/Pump1_Run', ''],
      ['Tank, level', 'PLC1/Tank1_Level', '%'],
      ['Valve "A"', 'PLC1/Valve_A', ''],
    ],
  );
  const r = parseTagList(text);
  assert.equal(r.error, null);
  assert.deepEqual(r.rejected, []);
  assert.deepEqual(
    r.tags.map((t) => [t.name, t.source, t.unit]),
    [
      ['P101_Run', 'PLC1/Pump1_Run', ''],
      ['Tank, level', 'PLC1/Tank1_Level', '%'],
      ['Valve "A"', 'PLC1/Valve_A', ''],
    ],
    'quoted commas and doubled quotes come back exactly',
  );
  // the dialect is comma-only: the import parser refuses a semicolon-separated header
  assert.match(parseTagList('name;source\nA;B').error, /commas, not semicolons or tabs/);
});

test('filename: tessera-<type>-<YYYYMMDD-HHmmss>.csv from the local clock, zero-padded', async () => {
  const { filename } = await load();
  assert.equal(
    filename({ type: 'table' }, new Date(2026, 0, 2, 3, 4, 5)),
    'tessera-table-20260102-030405.csv',
    'local wall clock, two digits everywhere',
  );
  assert.equal(filename({ type: 'chart' }, new Date(2026, 11, 31, 23, 59, 59)), 'tessera-chart-20261231-235959.csv');
  assert.match(filename({ type: 'table' }), /^tessera-table-\d{8}-\d{6}\.csv$/);
});

// #254 (CWE-1236): only the saved file neutralises formula cells; serialize() keeps the dialect byte for byte
test('fileCsv: formula cells get a leading quote, plain numbers stay as they are', async () => {
  const { fileCsv, serialize } = await load();
  const columns = ['=title', 'a'];
  const rows = [
    ['=HYPERLINK("http://x","y")', '+1+2'],
    ['-cmd|x', '@SUM(A1)'],
    ['\tlead tab', '\rlead cr'],
    ['-12', '-1.234,5'],
    ['+5', '-1,234.5'],
    ['plain', 'a=b'],
    ['', null],
  ];
  assert.equal(
    fileCsv(columns, rows),
    [
      "'=title,a",
      '"\'=HYPERLINK(""http://x"",""y"")",\'+1+2',
      "'-cmd|x,'@SUM(A1)",
      '\'\tlead tab,"\'\rlead cr"',
      '-12,"-1.234,5"',
      '+5,"-1,234.5"',
      'plain,a=b',
      ',',
    ].join('\r\n'),
  );
  assert.equal(
    serialize(columns, rows).split('\r\n')[1],
    '"=HYPERLINK(""http://x"",""y"")",+1+2',
    'serialize() output is unchanged',
  );
});

test('fileCsv: edge cells — a lone sign and exponents are quoted, NBSP-grouped numbers are not; long cells stay linear', async () => {
  const { fileCsv } = await load();
  assert.equal(fileCsv(['a', 'b', 'c'], [['-', '-1e-7', '-1\u00a0234,5']]), 'a,b,c\r\n\'-,\'-1e-7,"-1\u00a0234,5"');
  const long = '-' + '1'.repeat(50000) + 'x';
  const t0 = Date.now();
  assert.equal(fileCsv(['a'], [[long]]), "a\r\n'" + long);
  assert.ok(Date.now() - t0 < 1000, 'no quadratic backtracking on a long formula-like cell');
});

test('download: UTF-8 BOM first (EF BB BF), text after, blob URL revoked later (not synchronously)', async () => {
  const { download } = await load();
  const saved = {
    Blob: globalThis.Blob,
    document: globalThis.document,
    create: URL.createObjectURL,
    revoke: URL.revokeObjectURL,
  };
  let blob;
  let clicked = 0;
  let revoked;
  try {
    globalThis.Blob = class FakeBlob {
      constructor(parts, options) {
        this.parts = parts;
        this.options = options;
      }
    };
    globalThis.document = {
      createElement: () => ({
        set href(v) {
          this._href = v;
        },
        click() {
          clicked++;
        },
      }),
    };
    URL.createObjectURL = (b) => ((blob = b), 'blob:test');
    URL.revokeObjectURL = (u) => (revoked = u);
    download('tessera-table-20260102-030405.csv', ['name'], [['=A']]);
    assert.equal(clicked, 1, 'the link is clicked once');
    assert.equal(revoked, undefined, 'the object URL is not revoked synchronously (Safari cancels the download)');
    await new Promise((r) => setTimeout(r, 1100));
    assert.equal(revoked, 'blob:test', 'the object URL is revoked after the delay');
    assert.equal(Buffer.from(blob.parts[0], 'utf8').toString('hex'), 'efbbbf', 'the BOM is EF BB BF');
    assert.deepEqual(blob.parts.slice(1), ["name\r\n'=A"], 'the neutralised CSV text follows the BOM');
    assert.match(blob.options.type, /^text\/csv/);
  } finally {
    globalThis.Blob = saved.Blob;
    globalThis.document = saved.document;
    URL.createObjectURL = saved.create;
    URL.revokeObjectURL = saved.revoke;
  }
});

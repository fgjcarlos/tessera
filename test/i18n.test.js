// The languages of the interface (#98): every text of the dashboard has its translation, and `t` falls back to English.
const { test } = require('node:test');
const assert = require('node:assert/strict');

const LANGS = ['es', 'pt'];
const dictOf = async (l) => (await import(`../ui/src/i18n/${l}.js`)).default;
const vars = (s) => (s.match(/\{\w+\}/g) ?? []).sort();

test('every text of the dashboard is in Spanish and Portuguese, and no translation is left over', async () => {
  const { texts } = (await import('../ui/scripts/i18n-texts.mjs')).interfaceTexts();
  assert.ok(texts.size > 300, `the scan finds the texts (${texts.size})`);
  for (const l of LANGS) {
    const dict = await dictOf(l);
    assert.deepEqual(
      [...texts].filter((x) => !dict[x]),
      [],
      `missing in ui/src/i18n/${l}.js`,
    );
    assert.deepEqual(
      Object.keys(dict).filter((k) => !texts.has(k)),
      [],
      `no longer used in ui/src/i18n/${l}.js`,
    );
  }
});

test('every text of the builder too, in the dictionaries of its own', async () => {
  const { texts, bare, unimported } = await (await import('../ui/scripts/i18n-texts.mjs')).builderTexts();
  assert.ok(texts.size > 800, `the scan finds the texts (${texts.size})`);
  assert.deepEqual(bare, []);
  assert.deepEqual(unimported, []);
  for (const l of LANGS) {
    const dict = await dictOf(`builder/${l}`);
    assert.deepEqual(
      [...texts].filter((x) => !dict[x]),
      [],
      `missing in ui/src/i18n/builder/${l}.js`,
    );
    assert.deepEqual(
      Object.keys(dict).filter((k) => !texts.has(k)),
      [],
      `no longer used in ui/src/i18n/builder/${l}.js, or already in ${l}.js`,
    );
  }
});

test('and every text of the Node-RED dialogs, in the message catalog of the core set', async () => {
  const texts = (await import('../ui/scripts/i18n-texts.mjs')).editorTexts();
  assert.ok(texts.size > 600, `the scan finds the texts (${texts.size})`);
  for (const l of LANGS) {
    const dict = require(`../nodes/locales/${l}/tessera.json`);
    assert.deepEqual(
      [...texts].filter((x) => !dict[x]),
      [],
      `missing in nodes/locales/${l}/tessera.json`,
    );
    assert.deepEqual(
      Object.keys(dict).filter((k) => !texts.has(k)),
      [],
      `no longer used in nodes/locales/${l}/tessera.json`,
    );
  }
  // the editor asks for the catalog by the module and the set
  const html = require('node:fs').readFileSync(require.resolve('../nodes/tessera.html'), 'utf8');
  assert.ok(html.includes(`'${require('../package.json').name}/tessera'`));
});

test('a translation keeps the values and the marked words of its text', async () => {
  const kept = (s) => [vars(s), (s.match(/<\/?\w+[^>]*>/g) ?? []).sort()];
  for (const l of LANGS)
    for (const [en, tr] of Object.entries(require(`../nodes/locales/${l}/tessera.json`)))
      if (!/<(node id|style|script)>/.test(en)) assert.deepEqual(kept(tr), kept(en), `nodes ${l}: ${en}`);
  for (const l of [...LANGS, ...LANGS.map((x) => `builder/${x}`)])
    for (const [en, tr] of Object.entries(await dictOf(l))) assert.deepEqual(kept(tr), kept(en), `${l}: ${en}`);
});

test("the builder adds its texts to the page's language, and searches in both", async (ctx) => {
  globalThis.document = { documentElement: {} };
  const { t, setLang } = await import('../ui/src/lib/i18n.js');
  ctx.after(async () => {
    await setLang('en');
    delete globalThis.document;
  });
  await setLang('es');
  const { ready, msg } = await import('../ui/src/builder/i18n.js');
  await ready();
  assert.deepEqual([t('Apply & deploy'), t('Cancel')], ['Aplicar y desplegar', 'Cancelar']);
  assert.equal(msg('slot "Late" overlaps "Early"'), 'el tramo «Late» se solapa con «Early»');
  assert.equal(
    msg('text too long in item a text: 300 characters, limit 200'),
    'texto demasiado largo en item a text: 300 caracteres, límite 200',
  );
  assert.equal(
    msg('canvas.grid must be a whole number from 1 to 100'),
    'canvas.grid debe ser un número entero de 1 a 100',
  );
  const { grouped } = await import('../ui/src/lib/catalog.js');
  const types = (q) => grouped(q).flatMap((g) => g.items.map((x) => x.type));
  assert.ok(types('grafica circular').includes('pie'), 'without the accents');
  assert.ok(types('pie').includes('pie'), 'the English name still finds it');
  const symbols = await import('../ui/src/builder/synoptic/palette.js');
  const valve = [{ id: 'core/valve-manual', label: 'Manual valve', tags: [] }];
  assert.deepEqual(
    ['valvula', 'valve', 'bomba'].map((q) => symbols.search(valve, q).length),
    [1, 1, 0],
  );
  await setLang('pt');
  assert.equal(t('Apply & deploy'), 'Aplicar e implantar');
});

test('no component of the dashboard writes a text without t()', async () => {
  const { interfaceTexts, scan } = await import('../ui/scripts/i18n-texts.mjs');
  assert.deepEqual(interfaceTexts().bare, []);
  // the scan sees each way of writing one
  const bare = (s) => scan(s).bare.length;
  assert.equal(bare('<p>Not here</p>'), 1);
  assert.equal(bare('<p title="Not here">{a}</p>'), 1);
  assert.equal(bare("<p>{a ? 'Not here' : b}</p>"), 1);
  assert.equal(bare('<p>{`by ${a}`}</p>'), 1);
  assert.equal(
    bare("<p class=\"flex\" title={t('Here')} style:width=\"{w}px\" class:on={a === 'Enter'}>{t('Here')}</p>"),
    0,
  );
});

test('every component that calls t() imports it (the build does not notice, the text breaks it when it shows)', async () => {
  const { interfaceTexts, scan } = await import('../ui/scripts/i18n-texts.mjs');
  assert.deepEqual(interfaceTexts().unimported, []);
  assert.equal(scan("<p>{t('Here')}</p>").unimported, true);
  assert.equal(scan("<script>import { t } from './i18n.js';</script><p>{t('Here')}</p>").unimported, false);
});

test('t: the text in the language, its values, and English for what is missing', async (ctx) => {
  const { t, locale, setLang } = await import('../ui/src/lib/i18n.js');
  const { msg } = await import('../ui/src/lib/i18n-msg.js');
  const html = {};
  const nav = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  const browser = (language) =>
    Object.defineProperty(globalThis, 'navigator', { value: { language }, configurable: true });
  globalThis.document = { documentElement: html };
  ctx.after(async () => {
    await setLang('en');
    if (nav) Object.defineProperty(globalThis, 'navigator', nav);
    delete globalThis.document;
  });

  browser('es-MX');
  assert.equal(await setLang(), 'es');
  assert.equal(html.lang, 'es');
  assert.equal(locale(), undefined, "the browser's own formats");
  assert.equal(t('Cancel'), 'Cancelar');
  assert.equal(t('level {n}', { n: 2 }), 'nivel 2');
  assert.equal(t('not a text of ours'), 'not a text of ours');
  assert.equal(msg('Min 5'), 'Mínimo 5');
  assert.equal(
    msg('The upload folder is full (20 MB at most)'),
    'La carpeta de subidas está llena (20 MB como máximo)',
  );
  assert.equal(msg('Only .csv, .txt files'), 'Solo archivos .csv, .txt');
  assert.equal(msg("the author's own message"), "the author's own message");

  assert.equal(await setLang('pt'), 'pt', "the dashboard's wins");
  assert.equal(locale(), 'pt-BR');
  assert.equal(t('File'), 'File');
  await setLang('en');
  assert.deepEqual([t('Cancel'), html.lang, locale()], ['Cancel', 'en', 'en']);

  browser('fr-FR');
  await setLang('');
  assert.deepEqual(
    [t('Cancel'), html.lang, locale()],
    ['Cancel', 'en', undefined],
    'no French: English, French formats',
  );

  // two at once: the last one asked for stays, whatever loads first
  const first = setLang('es');
  await setLang('en');
  assert.equal(await first, undefined);
  assert.equal(t('Cancel'), 'Cancel');
});

test('the numbers and the dates follow the language', async (ctx) => {
  const { setLang } = await import('../ui/src/lib/i18n.js');
  const { fmt } = await import('../ui/src/lib/format.js');
  const { alarmTime } = await import('../ui/src/lib/alarms.js');
  globalThis.document = { documentElement: {} };
  ctx.after(async () => {
    await setLang('en');
    delete globalThis.document;
  });
  const at = new Date(2026, 0, 5, 14, 3).getTime();
  await setLang('pt');
  assert.equal(fmt(21.5), '21,5');
  assert.match(alarmTime(at, at + 864e5 * 3), /^5 jan\.? 14:03$/);
  await setLang('en');
  assert.equal(fmt(21.5), '21.5', 'the format is not kept from the other language');
  assert.equal(alarmTime(at, at + 864e5 * 3), '5 Jan 14:03');
});

test('the help of every node is translated, with the same marks and code as in English', () => {
  const fs = require('node:fs');
  const dir = require('node:path').join(__dirname, '../nodes');
  const helpOf = (file) =>
    Object.fromEntries(
      [...fs.readFileSync(file, 'utf8').matchAll(/data-help-name="([\w-]+)">([^]*?)<\/script>/g)].map((m) => [
        m[1],
        m[2],
      ]),
    );
  // the paragraphs in order; inside one, the order of the words may change
  const shape = (html) =>
    html.split(/(<\/?(?:p|dl|dt|dd|ul|li|h3)\b[^>]*>)/).map((part) =>
      part.startsWith('<') && /^<\/?(p|dl|dt|dd|ul|li|h3)\b/.test(part)
        ? part
        : [
            ...(part.match(/<\/?\w+/g) ?? []),
            // code with a <placeholder>, or the sums of the deadband, is translated
            ...[...part.matchAll(/<code>([^]*?)<\/code>/g)]
              .map((m) => m[1])
              .filter((c) => !/&lt;\w|limit |l[ií]mite /.test(c)),
          ].sort(),
    );
  const files = fs.readdirSync(dir).filter((f) => f.endsWith('.html'));
  assert.ok(files.length >= 9);
  for (const l of LANGS)
    for (const f of files) {
      const en = helpOf(`${dir}/${f}`);
      const own = helpOf(`${dir}/locales/${l}/${f}`);
      // Node-RED takes the whole file: a node missing in it has no help at all
      assert.deepEqual(Object.keys(own), Object.keys(en), `nodes/locales/${l}/${f}`);
      for (const type of Object.keys(en)) {
        assert.deepEqual(shape(own[type]), shape(en[type]), `${type} in ${l}`);
        assert.notEqual(own[type], en[type], `${type} in ${l} is in English`);
      }
    }
});

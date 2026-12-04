'use strict';
// Synoptic symbols (#112, DESIGN.md "HMI: sinópticos" §1 and §6): a symbol is `<name>.svg` + `<name>.json`.
// The core ones are built into dist/symbols/core; extension packs register a folder with `defineSymbolPack`.
// Everything here is a trust boundary: a manifest is validated, an SVG goes through the sanitiser and is served
// from memory, and whatever fails is skipped with a warning, never served as is.

const fs = require('fs');
const path = require('path');
const { sanitizeSvg } = require('./svg-sanitize');

const NAME = /^[a-z][a-z0-9-]*$/; // pack ids and symbol names (a diagram cites `<pack>/<name>`)
const MAX_BYTES = 4096;
const CATEGORIES = ['shapes', 'lines', 'equipment', 'instruments', 'states', 'values', 'commands'];
const PROP_TYPES = ['number', 'text', 'boolean'];
const DIRS = ['n', 'e', 's', 'w'];
const MAX_LIST = 32;

const isObj = (v) => v && typeof v === 'object' && !Array.isArray(v);
const text = (v, max) => typeof v === 'string' && v.trim() !== '' && v.length <= max;
const unit = (v) => typeof v === 'number' && v >= 0 && v <= 1;

/** The clean manifest (known keys only), or throws why `m` is not one. `name` is the file's base name: the id must match. */
function validateManifest(m, name) {
  if (!isObj(m)) throw new Error('manifest is not an object');
  if (m.id !== name || !NAME.test(m.id)) throw new Error(`id must be "${name}" (lowercase letters, digits, dashes)`);
  if (!text(m.label, 100)) throw new Error('label must be a text of 1 to 100 characters');
  if (!CATEGORIES.includes(m.category)) throw new Error(`category must be one of ${CATEGORIES.join(', ')}`);
  if (!Array.isArray(m.tags) || m.tags.length > MAX_LIST || !m.tags.every((t) => text(t, 50)))
    throw new Error('tags must be a list of texts');
  if (!Array.isArray(m.size) || m.size.length !== 2 || !m.size.every((n) => Number.isFinite(n) && n > 0 && n <= 10000))
    throw new Error('size must be [width, height], positive numbers');
  if (!Array.isArray(m.ports) || m.ports.length > MAX_LIST) throw new Error('ports must be a list');
  const ports = m.ports.map((p) => {
    if (!isObj(p) || !NAME.test(p.id) || !unit(p.x) || !unit(p.y) || !DIRS.includes(p.dir))
      throw new Error('port needs id, x and y between 0 and 1, and dir n, e, s or w');
    return { id: p.id, x: p.x, y: p.y, dir: p.dir };
  });
  if (new Set(ports.map((p) => p.id)).size !== ports.length) throw new Error('duplicate port id');
  if (!Array.isArray(m.props) || m.props.length > MAX_LIST) throw new Error('props must be a list');
  const props = m.props.map((p) => {
    if (!isObj(p) || !NAME.test(p.name) || !PROP_TYPES.includes(p.type))
      throw new Error(`prop needs a name and a type (${PROP_TYPES.join(', ')})`);
    return { name: p.name, type: p.type };
  });
  if (new Set(props.map((p) => p.name)).size !== props.length) throw new Error('duplicate prop name');
  return { id: m.id, label: m.label, category: m.category, tags: m.tags, size: m.size, ports, props };
}

/** The sanitised SVG of a symbol, or throws why it is refused. */
function cleanSvg(raw) {
  const svg = sanitizeSvg(raw);
  if (Buffer.byteLength(svg) > MAX_BYTES) throw new Error(`SVG is ${Buffer.byteLength(svg)} bytes, limit ${MAX_BYTES}`);
  if (!/^<svg [^>]*viewBox="/.test(svg)) throw new Error('SVG has no viewBox');
  return svg;
}

/**
 * Reads the `<name>.svg` + `<name>.json` pairs of a folder: Map name -> { manifest, svg, json } with everything
 * validated. `warn(message)` is called for each pair that is skipped. Throws if the folder can't be read.
 */
function loadDir(dir, pack, warn) {
  const out = new Map();
  const names = new Set(
    fs
      .readdirSync(dir)
      .map((f) => /^(.+)\.(?:svg|json)$/.exec(f)?.[1])
      .filter(Boolean),
  );
  for (const name of [...names].sort()) {
    try {
      if (!NAME.test(name)) throw new Error('name must be lowercase letters, digits and dashes');
      const manifest = validateManifest(JSON.parse(fs.readFileSync(path.join(dir, `${name}.json`), 'utf8')), name);
      const svg = cleanSvg(fs.readFileSync(path.join(dir, `${name}.svg`)));
      out.set(name, { manifest, svg, json: JSON.stringify(manifest) });
    } catch (e) {
      warn(
        `[tessera] symbol ${pack}/${name} skipped: ${e.code === 'ENOENT' ? 'missing file ' + path.basename(e.path) : e.message}`,
      );
    }
  }
  return out;
}

/** The manifests of the index: `<pack>/<name>` ids. */
const entries = (pack, symbols) => [...symbols].map(([name, s]) => ({ ...s.manifest, id: `${pack}/${name}` }));

module.exports = { NAME, validateManifest, loadDir, entries };

'use strict';
// Template packs (#312): page templates and blocks shipped by a Node-RED module, for the builder's palette. A pack is a
// folder; a template in it is two files and, if it has a picture, three:
//
//   <name>.json            the manifest: { name, description?, screenshot?, requires? }
//   <name>.template.json   the document the builder's "Export JSON" gives, as it is
//   <screenshot>           .webp, .png or .jpg, in the same folder
//
// A pack is third-party content, so this is a trust boundary: only known manifest keys go out, the picture is a raster
// image served from memory, and what fails is skipped with a warning. The document's envelope is checked here; its
// widgets and props are checked by the builder, which has the catalog (ui/src/lib/user-templates.js validateTemplate).

const fs = require('fs');
const path = require('path');
const { NAME } = require('./symbols');

const MAX_DOC = 1_000_000; // as the builder's own limit for a template
const MAX_IMAGE = 512 * 1024;
const MIME = { webp: 'image/webp', png: 'image/png', jpg: 'image/jpeg' };
const WIDGET_TYPE = /^[a-z][a-z0-9-]*$/;
const MODULE = /^(@[a-z0-9~-][a-z0-9._~-]*\/)?[a-z0-9~-][a-z0-9._~-]*$/; // an npm package name

const isObj = (v) => v && typeof v === 'object' && !Array.isArray(v);
const text = (v, max) => typeof v === 'string' && v.trim() !== '' && v.length <= max;

/** The clean manifest (known keys only), or throws why `m` is not one. */
function validateManifest(m) {
  if (!isObj(m)) throw new Error('manifest is not an object');
  if (!text(m.name, 80)) throw new Error('name must be a text of 1 to 80 characters');
  if (m.description !== undefined && !(typeof m.description === 'string' && m.description.length <= 200))
    throw new Error('description must be a text of at most 200 characters');
  if (m.screenshot !== undefined && !/^[A-Za-z0-9][A-Za-z0-9._-]*\.(webp|png|jpg)$/.test(m.screenshot))
    throw new Error('screenshot must be a .webp, .png or .jpg file of the same folder');
  if (m.requires !== undefined) {
    if (!isObj(m.requires) || Object.keys(m.requires).length > 50) throw new Error('requires must be an object');
    for (const [type, module] of Object.entries(m.requires))
      if (!WIDGET_TYPE.test(type) || typeof module !== 'string' || module.length > 214 || !MODULE.test(module))
        throw new Error(
          'requires must give the npm package of each widget type: { "acme-dial": "node-red-acme-dial" }',
        );
  }
  return {
    name: m.name.trim(),
    description: (m.description ?? '').trim(),
    screenshot: m.screenshot ?? '',
    requires: { ...m.requires },
  };
}

/** Throws unless `d` has the envelope of a template the builder exports. */
function checkDocument(d) {
  if (!isObj(d) || d.schema !== 'tessera-user-template') throw new Error('not a template exported by the builder');
  if (d.version !== 1) throw new Error(`template version ${d.version} is not supported`);
  if (!['page', 'block'].includes(d.kind)) throw new Error('unknown template kind');
  if (!Array.isArray(d.items) || !d.items.length || !d.items.every((i) => isObj(i) && typeof i.type === 'string'))
    throw new Error('the template has no widgets');
  return d;
}

function readImage(file) {
  const { size } = fs.statSync(file);
  if (size > MAX_IMAGE) throw new Error(`screenshot is ${size} bytes, limit ${MAX_IMAGE}`);
  return { type: MIME[path.extname(file).slice(1)], data: fs.readFileSync(file) };
}

function readDocument(file) {
  if (fs.statSync(file).size > MAX_DOC) throw new Error(`template is larger than ${MAX_DOC} bytes`);
  return checkDocument(JSON.parse(fs.readFileSync(file, 'utf8')));
}

/**
 * Reads the templates of a folder: Map name -> { manifest, template, image }. `warn(message)` is called for each one
 * that is skipped. Throws if the folder can't be read.
 */
function loadDir(dir, pack, warn) {
  const out = new Map();
  const names = fs
    .readdirSync(dir)
    .map((f) => /^(.+)\.template\.json$/.exec(f)?.[1])
    .filter(Boolean)
    .sort();
  for (const name of names) {
    try {
      if (!NAME.test(name)) throw new Error('file name must be lowercase letters, digits and dashes');
      const manifest = validateManifest(JSON.parse(fs.readFileSync(path.join(dir, `${name}.json`), 'utf8')));
      const template = readDocument(path.join(dir, `${name}.template.json`));
      const image = manifest.screenshot ? readImage(path.join(dir, manifest.screenshot)) : null;
      out.set(name, { manifest, template, image });
    } catch (e) {
      const why = e.code === 'ENOENT' ? `missing file ${path.basename(e.path)}` : e.message;
      warn(`[tessera] template ${pack}/${name} skipped: ${why}`);
    }
  }
  return out;
}

/** What the builder reads: `id` is `<pack>/<name>`, `screenshot` a URL relative to the dashboard ('' without one). */
const entries = (pack, templates) =>
  [...templates].map(([name, t]) => ({
    id: `${pack}/${name}`,
    name: t.manifest.name,
    description: t.manifest.description,
    screenshot: t.image ? `templates/${pack}/${name}/screenshot` : '',
    requires: t.manifest.requires,
    template: t.template,
  }));

module.exports = { validateManifest, loadDir, entries };

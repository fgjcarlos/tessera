// Persistence envelope for portable templates. Template payload validation remains in user-templates.js.
import { validateTemplate } from './user-templates.js';

const MAX_LIBRARY_LENGTH = 1_000_000;
const own = (value, key) => Object.prototype.hasOwnProperty.call(value, key);
const fail = (message) => {
  throw new TypeError(`Invalid Tessera template library: ${message}`);
};

/** Validate and copy one base node's named library; legacy configs without one are empty. */
export function validateLibrary(value) {
  if (value === undefined || value === null || value === '') return [];
  if (typeof value === 'string') return parseLibrary(value);
  if (!Array.isArray(value) || value.length > 200) fail('invalid entries');
  const ids = new Set();
  const out = value.map((entry) => {
    if (
      !entry ||
      typeof entry !== 'object' ||
      Array.isArray(entry) ||
      Object.getPrototypeOf(entry) !== Object.prototype
    )
      fail('entry must be a plain object');
    if (
      Object.keys(entry).some((key) => !['id', 'name', 'template'].includes(key)) ||
      !['id', 'name', 'template'].every((key) => own(entry, key))
    )
      fail('invalid entry shape');
    if (typeof entry.id !== 'string' || !/^[\w-]{1,80}$/.test(entry.id) || ids.has(entry.id))
      fail('invalid or duplicate id');
    ids.add(entry.id);
    if (typeof entry.name !== 'string' || !entry.name.trim() || entry.name.length > 80) fail('invalid name');
    let template;
    try {
      template = validateTemplate(entry.template);
    } catch {
      // Not usable in this editor (unknown type, stale props, extension changed) but structurally sound: keep it
      // sanitized so it can be renamed, exported and deleted. Anything structurally broken still fails.
      try {
        template = validateTemplate(entry.template, true);
      } catch {
        fail(`invalid template for ${entry.id}`);
      }
    }
    return { id: entry.id, name: entry.name, template };
  });
  const json = JSON.stringify(out);
  if (json.length > MAX_LIBRARY_LENGTH) fail('library is too large');
  return out;
}

/** Serialize only a fully validated library. */
export function serializeLibrary(value) {
  const json = JSON.stringify(validateLibrary(value));
  if (json.length > MAX_LIBRARY_LENGTH) fail('library is too large');
  return json;
}

/** Parse and validate stored JSON; empty legacy config is an empty library. */
export function parseLibrary(json) {
  if (typeof json !== 'string' || json.length > MAX_LIBRARY_LENGTH) fail('invalid or oversized JSON');
  let value;
  try {
    value = JSON.parse(json);
  } catch {
    fail('malformed JSON');
  }
  return validateLibrary(value);
}

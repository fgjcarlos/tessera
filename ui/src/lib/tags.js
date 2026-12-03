// Tags in the builder (#158): what a tag becomes on the page and how the Tags panel shows it. Pure; builder chunk only.

/** The widget a tag of this type (as GET tessera/tags reports it) is dropped as: a Status LED for a boolean, a Stat
 * (the "Value" widget) for a number, Text for the rest. Not Gauge: it needs a min and a max a tag does not carry. */
export const widgetFor = (type) => (type === 'boolean' ? 'status' : type === 'number' ? 'stat' : 'text');

/** The key of a tag, for a label: the name without its `<node name>/` prefix (an MQTT topic key may hold slashes). */
export function tagLabel(name) {
  const slash = name.indexOf('/');
  if (slash === -1) return name; // no prefix: the name is the key
  return name.slice(slash + 1) || name; // a trailing slash leaves nothing: keep the whole name
}

/** Props of a widget made from a tag: bound to it and labelled with its key. */
export const tagProps = (name) => ({ label: tagLabel(name), tag: name });

/** A live value in one short line. */
export function showValue(v) {
  if (v === undefined) return '—'; // known (listed, imported) but no value yet
  const s = typeof v === 'object' && v !== null ? JSON.stringify(v) : String(v);
  return s.length > 40 ? `${s.slice(0, 40)}…` : s;
}

/** What the Tag picker shows: the tags loaded so far, the offset of the next page and the server's total. */
export const noTags = { tags: [], next: 0, total: 0 };

/** The list after the answer for `offset`: offset 0 starts again (a new filter), the next page is appended, any other is
 * ignored (out of order). A tag already listed is skipped: one added meanwhile shifts the pages. */
export function addPage(cur, offset, r) {
  if (offset !== 0 && offset !== cur.next) return cur;
  const base = offset === 0 ? [] : cur.tags;
  const seen = new Set(base.map((t) => t.name));
  return {
    tags: [...base, ...r.tags.filter((t) => !seen.has(t.name))],
    next: offset + r.tags.length, // by what the server sent, so a skipped duplicate does not repeat the page
    total: r.total,
  };
}

export const hasMore = (cur) => cur.next < cur.total;

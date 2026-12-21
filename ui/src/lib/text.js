// Text widget helpers: value templates and a tiny, safe Markdown subset.
// Pure functions (no DOM): shared by the widget, the docs and the tests.

/** Text for a value: strings as-is, objects as JSON, null/undefined as empty. */
export function show(v) {
  if (v === null || v === undefined) return '';
  if (typeof v === 'object') {
    try {
      return JSON.stringify(v);
    } catch {
      return String(v);
    }
  }
  return String(v);
}

/**
 * Fill a template with the payload: `{{payload}}`, `{{payload.id}}`,
 * `{{payload.items.0}}`. No template → the payload itself.
 */
export function fill(template, payload) {
  if (!template) return show(payload);
  return String(template).replace(/\{\{\s*payload((?:\.[\w$-]+)*)\s*\}\}/g, (_, path) => {
    let v = payload;
    for (const key of path.split('.').slice(1)) v = v === null || v === undefined ? undefined : v[key];
    return show(v);
  });
}

const ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
export const escape = (s) => String(s).replace(/[&<>"']/g, (c) => ESC[c]);

// Only plain web, mail and relative links: never javascript:, data: and the like.
const safeHref = (href) => /^(https?:\/\/|mailto:|\/|#|\.{0,2}\/)/i.test(href);

function inline(s) {
  // `s` is already escaped: the patterns only add markup around it.
  return s
    .replace(/`([^`]+)`/g, '<code>$1</code>')
    .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
    .replace(/(^|[^*\w])\*([^*\s][^*]*)\*(?!\w)/g, '$1<em>$2</em>')
    .replace(/(^|[^_\w])_([^_\s][^_]*)_(?!\w)/g, '$1<em>$2</em>')
    .replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (m, text, href) =>
      safeHref(href.replace(/&amp;/g, '&')) ? `<a href="${href}" target="_blank" rel="noreferrer">${text}</a>` : m,
    );
}

/**
 * Minimal Markdown → HTML: `#`-`###` headings (deeper fold into h3), **bold**,
 * *italic*, `code`, [links](https://…), `-`/`*` and `1.` lists, paragraphs and line breaks. Input is escaped first,
 * so the output never contains HTML from the message.
 */
export function markdown(src) {
  const blocks = [];
  let list = null;
  let para = [];
  const flushPara = () => {
    if (para.length) blocks.push(`<p>${para.map(inline).join('<br>')}</p>`);
    para = [];
  };
  const flushList = () => {
    if (list) blocks.push(`<${list.tag}>${list.items.map((i) => `<li>${inline(i)}</li>`).join('')}</${list.tag}>`);
    list = null;
  };
  for (const raw of escape(src).split(/\r?\n/)) {
    const line = raw.trim();
    const bullet = /^[-*]\s+(.*)$/.exec(line);
    const ordered = /^\d+[.)]\s+(.*)$/.exec(line);
    const item = bullet ?? ordered;
    const heading = /^(#{1,6})\s+(.+)$/.exec(line);
    if (heading) {
      flushPara();
      flushList();
      const level = Math.min(heading[1].length, 3);
      blocks.push(`<h${level}>${inline(heading[2])}</h${level}>`);
    } else if (item) {
      const tag = bullet ? 'ul' : 'ol';
      flushPara();
      if (list?.tag !== tag) flushList();
      list ??= { tag, items: [] };
      list.items.push(item[1]);
    } else if (!line) {
      flushPara();
      flushList();
    } else {
      flushList();
      para.push(line);
    }
  }
  flushPara();
  flushList();
  return blocks.join('');
}

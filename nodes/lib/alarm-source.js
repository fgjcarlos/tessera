'use strict';
// What the widgets bound to a `tessera-alarm-rules` node (their Source) share: whose alarms they take (config `prefix`,
// #461) and what their node says when that cannot be. An alarm belongs to the tag of its rule.

/** The tag prefix of a config, without slashes around it; '' takes every alarm. */
const prefixOf = (config) =>
  String(config.prefix ?? '')
    .trim()
    .replace(/^\/+|\/+$/g, '');

/** `RAS1/T101/Level` is under `RAS1/T101`; `RAS1/T1010/Level` is not. */
const isUnder = (tag, prefix) => !prefix || tag === prefix || tag.startsWith(`${prefix}/`);

/** The status of the node: on a page with instances its widgets share it, so one that is fine does not hide another. */
function showSource(w, entry, prefix) {
  w.sourceNote = !entry
    ? 'source is not an alarm rules node'
    : entry.covers(prefix)
      ? ''
      : `no alarm rule has a tag under "${prefix}"`;
  const text = w.siblings.find((x) => x.sourceNote)?.sourceNote;
  w.node.status(text ? { fill: 'yellow', shape: 'ring', text } : {});
}

module.exports = { prefixOf, isUnder, showSource };

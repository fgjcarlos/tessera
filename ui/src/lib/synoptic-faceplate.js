// The faceplate of a synoptic symbol (S4): what the lazy dialog shows, built from the item and the tag state. Pure: the
// item's bindings are the data (rows, state, trend) and its command is the only command (Start/Stop, or one button).
import { evalItem, nameOf } from './synoptic.js';
import { t } from './i18n.js';

const label = (prop) => t(prop.replaceAll('-', ' '));
const isNum = (r) => r.n !== undefined;

// The state in words, from the evaluation: bad and stale first (no limit is judged on them), then an alarm priority, a fault,
// a stopped or running `running`, an `open`, else normal.
function stateOf(r) {
  const { running, open, fault } = r.props;
  const [text, pri] = r.bad
    ? ['No data']
    : r.stale
      ? ['Stale']
      : r.pri
        ? [t('Alarm P{n}', { n: r.pri }), r.pri]
        : fault?.on
          ? ['Fault']
          : running && !running.bad
            ? [running.on ? 'Running' : 'Stopped']
            : open && !open.bad
              ? [open.on ? 'Open' : 'Closed']
              : ['Normal'];
  return { text: t(text), pri, kind: r.bad ? 'bad' : r.stale ? 'stale' : pri ? 'alarm' : 'normal' };
}

/** The buttons for an item's command: a toggle is Start and Stop (the one that would change nothing is disabled), a set of
 * true or false is that one, a number is asked for, any other value is sent as it is; `goto` is navigation, not a command. */
export function commandsOf(cmd, running) {
  const one = (l, extra) => [{ label: l, disabled: false, ...extra }];
  if (!cmd || cmd.action === 'goto') return [];
  if (cmd.action === 'toggle')
    return [
      { label: t('Start'), disabled: running === true },
      { label: t('Stop'), disabled: running === false },
    ];
  if (cmd.action === 'pulse') return one(t('Pulse'));
  if (cmd.ask) return one(t('Send…'), { ask: { min: cmd.min, max: cmd.max } });
  return one(
    cmd.value === true ? t('Start') : cmd.value === false ? t('Stop') : t('Send {value}', { value: cmd.value }),
  );
}

/**
 * `{ title, sub, state: { text, pri, kind }, rows, trend, commands }` for a symbol with its bindings against `tags`.
 * `rows`: one per binding `{ label, tag, text, kind }`; `trend`: the main value (`value`, else the first number) with
 * its `tag` and `samples` from `hist` (`{ tag: [[t, raw]] }`, `scaled` as the binding scales; a gap stays `null`), or
 * null without a number.
 */
export function faceplateOf(it, tags, hist) {
  const r = evalItem(it, tags);
  const binds = Object.entries(it.bind ?? {});
  const rows = binds.map(([prop, b]) => {
    const p = r.props[prop];
    const bool = !p.bad && typeof p.x === 'boolean' && !p.ruleText;
    return {
      label: label(prop),
      tag: b.tag,
      text: bool ? t(p.x ? 'On' : 'Off') : p.text,
      kind: p.bad ? 'bad' : p.stale ? 'stale' : undefined,
    };
  });
  const main = binds.find(([p]) => p === 'value' && isNum(r.props[p])) ?? binds.find(([p]) => isNum(r.props[p]));
  let trend = null;
  if (main) {
    const [prop, b] = main;
    const scaled = (list) => list.map(([t, v]) => [t, v === null ? null : v * (b.k ?? 1) + (b.off ?? 0)]);
    trend = {
      prop,
      tag: b.tag,
      scaled,
      label: label(prop),
      def: { min: b.span?.[0] ?? 0, max: b.span?.[1] ?? 100, dec: b.fmt?.dec, unit: b.fmt?.unit },
      samples: scaled(hist?.[b.tag] ?? []),
    };
  }
  const own = tags?.[it.cmd?.tag];
  const running = r.props.running && !r.props.running.bad ? r.props.running.x : own?.q === 'bad' ? undefined : own?.v;
  return {
    title: nameOf(it),
    sub: it.sym,
    state: stateOf(r),
    rows,
    trend,
    commands: commandsOf(it.cmd, typeof running === 'boolean' ? running : undefined),
  };
}

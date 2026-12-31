<script>
  // The synoptic editor's binding inspector (#114 U6, design/synoptic-editor/01-workbench "Bindings" + the range bar of
  // 05-comparison B). Self-contained right-pane section: the editor mounts it for the selected item.
  //   item      the selected diagram item (reactive; never mutated here)
  //   manifest  its symbol manifest `{ props: [{ name, type }] }` (undefined for pipe/value/text/command)
  //   tags      the known tags `[{ name, type, meta?: { unit } }]` (choosing one copies its `meta.unit` into `fmt.unit`)
  //   pages     the dashboard's other pages `[{ id, title }]`, for a click that goes to one (S5)
  //   value     optional `{ prop: raw tag value }`, before scale: drives "matches now" and the live marker of the bar
  //   onchange  `onchange(fn)`: `fn(diagram)` mutates the draft in place, ONE undo step (the Canvas `onedit` contract)
  // Every edit is tried on a copy against the shared schema first (bind.js `check`): what cleanDiagram would reject is
  // refused here, with its message under the field, so Apply never meets it. Logic lives in bind.js.
  import { t } from '../../lib/i18n.js';
  import Icon from '../../lib/Icon.svelte';
  import TagPicker from '../../shell/TagPicker.svelte';
  import { msg } from '../i18n.js';
  import { fetchTags } from '../tags-request.js';
  import { LIMITS } from '../../lib/synoptic-schema.js';
  import { colorVar } from '../../lib/synoptic.js';
  import {
    ACTIONS,
    ACTION_NAMES,
    clicksOf,
    clickKind,
    COLORS,
    OPS,
    acceptsCmd,
    addElse,
    addRule,
    bindable,
    check,
    clickHint,
    cmdAction,
    cmdAsk,
    cmdSet,
    defaultCmd,
    fitCmd,
    guessTag,
    matchNow,
    moveRule,
    parseRoles,
    parseScalar,
    rangeSegments,
    ruleType,
    removeBinding,
    removeRule,
    rolesText,
    ruleValue,
    sendsNumber,
    setClick,
    setEffect,
    setFmt,
    setScale,
    setSpan,
    setTag,
    unitOf,
  } from './bind.js';

  let { item, manifest, tags = [], pages = [], value, onchange } = $props();

  const props = $derived(bindable(item, manifest));
  const count = $derived(Object.keys(item.bind ?? {}).length);
  const full = $derived(count >= LIMITS.bindings);
  const GLYPH = { number: '#', text: 'Aa', boolean: '0/1', any: '◐' };
  const clone = (v) => JSON.parse(JSON.stringify(v));

  let errs = $state({}); // why the last edit of a section was refused: the schema's own message
  let rev = $state(0); // bumped on a refusal: the fields are drawn again from the stored values
  let typing = $state({}); // tag fields being typed in: committed when it names a known tag, or on blur

  /** Try `fn` on `target`; if the schema takes it, hand it to the editor as one undo step. `key` is the section. */
  function edit(key, fn, target = item) {
    const err = check(target, fn);
    errs = { ...errs, [key]: err };
    if (err) return void rev++;
    const id = target.id;
    onchange((d) => {
      const it = d.items.find((i) => i.id === id);
      if (it) fn(it);
    });
  }

  // ---- tag fields (bindings and the command's)
  async function bindTag(p, raw) {
    const name = raw.trim();
    const target = item;
    if (!name || name === target.bind?.[p.name]?.tag) return;
    let unit = unitOf(tags, name);
    // not in the list we were given (it holds a first page): ask the editor for that one tag
    if (!unit && !tags.some((x) => x.name === name))
      unit = await fetchTags(name).then(
        (r) => r.tags.find((x) => x.name === name || x.full === name)?.meta?.unit || '',
        () => '',
      );
    edit(p.name, (it) => setTag(it, p.name, p.type, name, unit), target);
  }
  const tagField = (key, commit) => ({
    oninput: (text) => {
      typing[key] = text;
      if (!tags.some((x) => x.name === text)) return;
      delete typing[key]; // a pick (or a whole name typed): no need to wait for the blur
      commit(text);
    },
    onfocus: () => {},
    onblur: () => {
      const text = typing[key];
      delete typing[key];
      if (text !== undefined) commit(text);
    },
  });

  // ---- numbers from a field: empty means "back to the default" where there is one
  const num = (raw, empty) => (raw.trim() === '' ? empty : Number(raw));

  // ---- the live preview
  const match = (p) => {
    const b = item.bind?.[p.name];
    return b && value && p.name in value ? matchNow(b, value[p.name]) : null;
  };
  const opsFor = (type, op) => OPS.filter(([id]) => type === 'number' || id === 'eq' || id === 'ne' || id === op);

  // ---- command: a local copy, because a command being built (a goto with no page yet) is not valid until it is complete
  let cmd = $state(null);
  let sent = ''; // what the draft last matched, so an undo (or another selection) is told from our own change
  $effect(() => {
    const s = item.id + JSON.stringify(item.cmd ?? null);
    if (s === sent) return;
    sent = s;
    cmd = item.cmd ? clone(item.cmd) : null;
    errs.cmd = '';
  });
  function setCmd(draft) {
    const next = fitCmd(draft);
    cmd = next;
    const target = item;
    const fn = (it) => {
      it.cmd = clone(next);
    };
    const err = check(target, fn);
    errs = { ...errs, cmd: err };
    if (err) return; // kept in the form, not in the diagram
    sent = item.id + JSON.stringify(next);
    edit('cmd', fn, target);
  }
  const noCmd = () => {
    cmd = null;
    sent = item.id + 'null';
    edit('cmd', (it) => delete it.cmd);
  };
  const cmdTag = tagField('cmd', (name) => {
    name = name.trim();
    if (name && name !== cmd?.tag) setCmd(cmdSet(cmd, 'tag', name));
    else if (!name && cmd?.tag && cmd.action !== 'toggle') setCmd(cmdSet(cmd, 'tag', ''));
  });
  const stateTag = tagField('state', (name) => {
    name = name.trim();
    if (cmd && name !== (cmd.stateTag ?? '')) setCmd(cmdSet(cmd, 'stateTag', name));
  });
</script>

{#snippet fail(key)}
  {#if errs[key]}<p class="err" role="alert">{msg(errs[key])}</p>{/if}
{/snippet}

<div class="bp">
  <div class="sec">
    {t('Bindings')}<span class="cnt" class:over={full}>
      {t('{n} of {total} · limit {max}', { n: count, total: props.length, max: LIMITS.bindings })}
    </span>
  </div>
  {#if !props.length}
    <p class="note">
      {t(item.type === 'image' ? 'An image has no bindings of its own.' : 'This item has no bindable properties.')}
    </p>
  {/if}

  {#key rev}
    {#each props as p (p.name)}
      {@const b = item.bind?.[p.name]}
      {#if b}
        {@const m = match(p)}
        {@const field = tagField(p.name, (name) => bindTag(p, name))}
        {@const kind = ruleType(p.type, tags, b)}
        {@const bar = kind === 'number' && p.type === 'number'}
        {@const segs = bar ? rangeSegments(b) : []}
        <div class="card" data-prop={p.name}>
          <div class="bh">
            <span class="ty">{GLYPH[p.type] ?? '·'}</span>
            <span class="pn">{p.name}</span>
            {#if m}<span class="live" class:bad={m.bad} title={t('Live value')}>{m.text}</span>{/if}
            <button
              class="ib"
              title={t('Remove binding')}
              aria-label={t('Remove binding {name}', { name: p.name })}
              onclick={() => edit(p.name, (it) => removeBinding(it, p.name))}
            >
              <Icon name="x" size={14} />
            </button>
          </div>
          <div class="bb">
            <div class="f">
              <span class="lb">{t('Tag')}</span>
              <span class="grow">
                <TagPicker
                  value={typing[p.name] ?? b.tag}
                  placeholder={t('Tag')}
                  label={t('Tag of {name}', { name: p.name })}
                  scope="{item.id}:{p.name}"
                  oninput={field.oninput}
                  onfocus={field.onfocus}
                  onblur={field.onblur}
                />
              </span>
            </div>

            {#if p.type !== 'boolean'}
              <div class="f">
                <label for="k-{p.name}">{t('Scale')}</label>
                <span class="k">×</span>
                <input
                  id="k-{p.name}"
                  class="sm"
                  type="number"
                  step="any"
                  value={b.k ?? 1}
                  aria-label={t('Scale factor of {name}', { name: p.name })}
                  onchange={(e) => edit(p.name, (it) => setScale(it.bind[p.name], 'k', num(e.currentTarget.value, 1)))}
                />
                <span class="k">+</span>
                <input
                  class="sm"
                  type="number"
                  step="any"
                  value={b.off ?? 0}
                  aria-label={t('Scale offset of {name}', { name: p.name })}
                  onchange={(e) =>
                    edit(p.name, (it) => setScale(it.bind[p.name], 'off', num(e.currentTarget.value, 0)))}
                />
              </div>
            {/if}
            {#if p.type === 'number'}
              <div class="f">
                <label for="span-{p.name}">{t('Span')}</label>
                {#each [0, 1] as i (i)}
                  {#if i}<span class="k">–</span>{/if}
                  <input
                    id={i ? undefined : `span-${p.name}`}
                    class="sm"
                    type="number"
                    step="any"
                    value={(b.span ?? [0, 1])[i]}
                    aria-label={t(i ? 'Span maximum of {name}' : 'Span minimum of {name}', { name: p.name })}
                    onchange={(e) => edit(p.name, (it) => setSpan(it.bind[p.name], i, num(e.currentTarget.value, NaN)))}
                  />
                {/each}
                {#if b.fmt?.unit}<span class="k">{b.fmt.unit}</span>{/if}
              </div>
            {/if}

            <div class="rh">
              <span>{t('Rules · first match wins')}</span>
              <span class="rn" class:over={(b.rules?.length ?? 0) >= LIMITS.rules}>
                {b.rules?.length ?? 0}/{LIMITS.rules}
              </span>
              <button
                class="ib"
                title={t('Add rule')}
                aria-label={t('Add rule to {name}', { name: p.name })}
                disabled={(b.rules?.length ?? 0) >= LIMITS.rules}
                onclick={() => edit(p.name, (it) => addRule(it.bind[p.name], kind, match(p)?.x))}
              >
                <Icon name="plus" size={14} />
              </button>
              {#if !b.rules?.some((r) => !r.op)}
                <button
                  class="ib txt"
                  title={t('Add the closing else')}
                  disabled={(b.rules?.length ?? 0) >= LIMITS.rules}
                  onclick={() => edit(p.name, (it) => addElse(it.bind[p.name]))}
                >
                  {t('else')}
                </button>
              {/if}
            </div>

            {#each b.rules ?? [] as r, i (i)}
              {@const rk = ruleType(p.type, tags, b, r)}
              <div class="rule" class:hit={m?.index === i} data-rule={i}>
                <div class="rl">
                  {#if r.op}
                    <select
                      class="op"
                      value={r.op}
                      aria-label={t('Operator of rule {n}', { n: i + 1 })}
                      onchange={(e) => edit(p.name, (it) => (it.bind[p.name].rules[i].op = e.currentTarget.value))}
                    >
                      {#each opsFor(rk, r.op) as [id, label] (id)}<option value={id}>{label}</option>{/each}
                    </select>
                    {#if rk === 'boolean'}
                      <select
                        class="vv"
                        value={String(r.v)}
                        aria-label={t('Value of rule {n}', { n: i + 1 })}
                        onchange={(e) =>
                          edit(
                            p.name,
                            (it) => (it.bind[p.name].rules[i].v = ruleValue('boolean', e.currentTarget.value)),
                          )}
                      >
                        <option value="true">true</option>
                        <option value="false">false</option>
                      </select>
                    {:else}
                      <input
                        class="vv"
                        type={rk === 'number' ? 'number' : 'text'}
                        step="any"
                        value={r.v}
                        aria-label={t('Value of rule {n}', { n: i + 1 })}
                        onchange={(e) =>
                          edit(p.name, (it) => (it.bind[p.name].rules[i].v = ruleValue(rk, e.currentTarget.value)))}
                      />
                    {/if}
                  {:else}
                    <span class="else">{t('else')}</span>
                  {/if}
                  <span class="sw">
                    <i style:background={r.set?.color ? colorVar(r.set.color) : 'transparent'}></i>
                    <select
                      value={r.set?.color ?? ''}
                      aria-label={t('Colour of rule {n}', { n: i + 1 })}
                      onchange={(e) =>
                        edit(p.name, (it) => setEffect(it.bind[p.name].rules[i], 'color', e.currentTarget.value))}
                    >
                      <option value="">{t('no colour')}</option>
                      {#each COLORS as c (c)}<option value={c}>{t(c)}</option>{/each}
                    </select>
                  </span>
                  {#if m}
                    <span
                      class="dot"
                      class:on={m.index === i}
                      title={m.index === i ? t('Matches now') : ''}
                      role="img"
                      aria-label={t(m.index === i ? 'Matches now' : 'Does not match now')}
                    ></span>
                  {/if}
                </div>
                <div class="rl">
                  <span class="mv">
                    <button
                      class="ib"
                      title={t('Move up')}
                      aria-label={t('Move rule {n} up', { n: i + 1 })}
                      disabled={!r.op || i === 0}
                      onclick={() => edit(p.name, (it) => moveRule(it.bind[p.name], i, -1))}
                    >
                      <Icon name="chevron-up" size={12} />
                    </button>
                    <button
                      class="ib"
                      title={t('Move down')}
                      aria-label={t('Move rule {n} down', { n: i + 1 })}
                      disabled={!r.op || !b.rules[i + 1]?.op}
                      onclick={() => edit(p.name, (it) => moveRule(it.bind[p.name], i, 1))}
                    >
                      <Icon name="chevron-down" size={12} />
                    </button>
                  </span>
                  <button
                    class="tg"
                    class:on={r.set?.blink}
                    title={t('Blink')}
                    aria-label={t('Blink, rule {n}', { n: i + 1 })}
                    aria-pressed={!!r.set?.blink}
                    onclick={() => edit(p.name, (it) => setEffect(it.bind[p.name].rules[i], 'blink', !r.set?.blink))}
                  >
                    <Icon name="zap" size={13} />
                  </button>
                  <button
                    class="tg"
                    class:on={r.set?.hide}
                    title={t('Hide the item')}
                    aria-label={t('Hide, rule {n}', { n: i + 1 })}
                    aria-pressed={!!r.set?.hide}
                    onclick={() => edit(p.name, (it) => setEffect(it.bind[p.name].rules[i], 'hide', !r.set?.hide))}
                  >
                    <Icon name="eye-off" size={13} />
                  </button>
                  <input
                    class="grow"
                    type="text"
                    maxlength={LIMITS.text}
                    value={r.set?.text ?? ''}
                    placeholder="{t('Text')} · {'{v}'}"
                    aria-label={t('Text of rule {n}', { n: i + 1 })}
                    onchange={(e) =>
                      edit(p.name, (it) => setEffect(it.bind[p.name].rules[i], 'text', e.currentTarget.value))}
                  />
                  <button
                    class="ib"
                    title={t('Remove rule')}
                    aria-label={t('Remove rule {n}', { n: i + 1 })}
                    onclick={() => edit(p.name, (it) => removeRule(it.bind[p.name], i))}
                  >
                    <Icon name="x" size={13} />
                  </button>
                </div>
              </div>
            {/each}

            {#if bar}
              <div class="range" aria-label={t('Rules over the span of {name}', { name: p.name })} role="group">
                <div class="bar">
                  <div class="segs">
                    {#each segs as s (s.from)}
                      <span
                        class="seg"
                        class:hit={m?.index === s.rule && s.rule >= 0}
                        style:left="{s.a * 100}%"
                        style:width="{(s.b - s.a) * 100}%"
                        style:--c={s.color ? colorVar(s.color) : 'var(--surface-3)'}
                        title="{s.from} – {s.to}{s.rule >= 0 ? ` · ${t('rule {n}', { n: s.rule + 1 })}` : ''}"
                      ></span>
                    {/each}
                  </div>
                  {#if m && !m.bad && m.n !== undefined}
                    <span class="mark" style:left="{m.n * 100}%" title={t('Live value {value}', { value: m.text })}
                    ></span>
                  {/if}
                </div>
                <div class="ticks">
                  {#each segs as s, i (s.from)}
                    {#if i === 0 || (s.a >= 0.1 && s.a <= 0.85)}
                      <span class="tick" style:left="{s.a * 100}%" class:first={i === 0}>{s.from}</span>
                    {/if}
                  {/each}
                  {#if segs.length}
                    <span class="tick last" style:left="100%">{segs.at(-1).to}</span>
                  {/if}
                </div>
              </div>
            {/if}

            {#if p.type !== 'boolean'}
              <div class="f">
                <label for="dec-{p.name}">{t('Format')}</label>
                <input
                  id="dec-{p.name}"
                  class="sm"
                  type="number"
                  min="0"
                  max="10"
                  step="1"
                  value={b.fmt?.dec ?? ''}
                  placeholder="1"
                  aria-label={t('Decimals of {name}', { name: p.name })}
                  onchange={(e) => edit(p.name, (it) => setFmt(it.bind[p.name], 'dec', num(e.currentTarget.value, '')))}
                />
                <span class="k">{t('dec')}</span>
                <input
                  class="sm unit"
                  type="text"
                  maxlength={LIMITS.text}
                  value={b.fmt?.unit ?? ''}
                  placeholder={t('unit')}
                  aria-label={t('Unit of {name}', { name: p.name })}
                  onchange={(e) => edit(p.name, (it) => setFmt(it.bind[p.name], 'unit', e.currentTarget.value))}
                />
              </div>
            {/if}
            {@render fail(p.name)}
          </div>
        </div>
      {:else}
        {@const field = tagField(p.name, (name) => bindTag(p, name))}
        <div class="card empty" data-prop={p.name}>
          <div class="bh">
            <span class="ty">{GLYPH[p.type] ?? '·'}</span>
            <span class="pn">{p.name}</span>
            <span class="none">{full ? t('Limit of {n} reached', { n: LIMITS.bindings }) : t('not bound')}</span>
          </div>
          {#if !full}
            <div class="bb">
              <span class="grow">
                <TagPicker
                  value={typing[p.name] ?? ''}
                  placeholder={t('Bind a tag…')}
                  label={t('Tag of {name}', { name: p.name })}
                  scope="{item.id}:{p.name}"
                  oninput={field.oninput}
                  onfocus={field.onfocus}
                  onblur={field.onblur}
                />
              </span>
              {@render fail(p.name)}
            </div>
          {/if}
        </div>
      {/if}
    {/each}
  {/key}

  {#if acceptsCmd(item)}
    <div class="sec">
      {t('Command')}<span class="cnt">{t(cmd ? ACTION_NAMES[cmd.action] : 'none')}</span>
    </div>
    {#key rev}
      {#if !cmd}
        <div class="card empty">
          <div class="bb solo">
            <span class="none">{t('No command · the item is not clickable')}</span>
            <button class="btn" onclick={() => setCmd(defaultCmd(guessTag(item, props)))}>{t('Add command')}</button>
          </div>
        </div>
      {:else}
        <div class="card" data-cmd>
          <div class="bb solo-top">
            <div class="f">
              <label for="cmd-action">{t('Action')}</label>
              <select
                id="cmd-action"
                class="grow"
                value={cmd.action}
                onchange={(e) => setCmd(cmdAction(cmd, e.currentTarget.value, guessTag(item, props)))}
              >
                {#each ACTIONS as a (a)}<option value={a}>{t(ACTION_NAMES[a])}</option>{/each}
              </select>
              <button class="ib" title={t('Remove command')} aria-label={t('Remove command')} onclick={noCmd}>
                <Icon name="x" size={14} />
              </button>
            </div>

            {#if cmd.action !== 'goto'}
              <div class="f">
                <span class="lb">{t('Tag')}</span>
                <span class="grow">
                  <TagPicker
                    value={typing.cmd ?? cmd.tag ?? ''}
                    placeholder={t(cmd.action === 'toggle' ? 'Tag to toggle' : 'Tag (optional)')}
                    label={t('Tag of the command')}
                    scope="{item.id}:cmd"
                    oninput={cmdTag.oninput}
                    onfocus={cmdTag.onfocus}
                    onblur={cmdTag.onblur}
                  />
                </span>
              </div>
            {:else}
              <div class="f">
                <label for="cmd-page">{t('Page')}</label>
                <input
                  id="cmd-page"
                  class="grow"
                  type="text"
                  maxlength={LIMITS.text}
                  value={cmd.page ?? ''}
                  placeholder={t('Page to open')}
                  onchange={(e) => setCmd({ ...cmd, page: e.currentTarget.value.trim() })}
                />
              </div>
            {/if}

            {#if cmd.action === 'set'}
              <div class="f">
                <label for="cmd-mode">{t('Value')}</label>
                <select
                  id="cmd-mode"
                  class="grow"
                  value={cmd.ask ? 'ask' : 'fixed'}
                  onchange={(e) => setCmd(cmdAsk(cmd, e.currentTarget.value === 'ask'))}
                >
                  <option value="fixed">{t('Fixed value')}</option>
                  <option value="ask">{t('Ask for a number')}</option>
                </select>
              </div>
              {#if cmd.ask}
                <div class="f">
                  <label for="cmd-min">{t('Range')}</label>
                  <input
                    id="cmd-min"
                    class="sm"
                    type="number"
                    step="any"
                    value={cmd.min}
                    aria-label={t('Minimum')}
                    onchange={(e) => setCmd({ ...cmd, min: num(e.currentTarget.value, NaN) })}
                  />
                  <span class="k">–</span>
                  <input
                    class="sm"
                    type="number"
                    step="any"
                    value={cmd.max}
                    aria-label={t('Maximum')}
                    onchange={(e) => setCmd({ ...cmd, max: num(e.currentTarget.value, NaN) })}
                  />
                </div>
              {:else}
                <div class="f">
                  <label for="cmd-value">{t('Send')}</label>
                  <input
                    id="cmd-value"
                    class="grow"
                    type="text"
                    maxlength={LIMITS.text}
                    value={String(cmd.value ?? '')}
                    placeholder={t('true, 42 or text')}
                    onchange={(e) => setCmd({ ...cmd, value: parseScalar(e.currentTarget.value) })}
                  />
                </div>
              {/if}
            {:else if cmd.action === 'pulse'}
              <div class="f">
                <label for="cmd-value">{t('Send')}</label>
                <input
                  id="cmd-value"
                  class="grow"
                  type="text"
                  maxlength={LIMITS.text}
                  value={String(cmd.value ?? true)}
                  onchange={(e) => setCmd({ ...cmd, value: parseScalar(e.currentTarget.value) })}
                />
                <span class="k">{t('for')}</span>
                <input
                  class="sm"
                  type="number"
                  step="1"
                  value={cmd.ms ?? 500}
                  aria-label={t('Pulse length in milliseconds')}
                  onchange={(e) => setCmd({ ...cmd, ms: num(e.currentTarget.value, NaN) })}
                />
                <span class="k">ms</span>
              </div>
            {/if}

            {#if cmd.action === 'set' || cmd.action === 'toggle'}
              <div class="f">
                <span class="lb">{t('State tag')}</span>
                <span class="grow">
                  <TagPicker
                    value={typing.state ?? cmd.stateTag ?? ''}
                    placeholder={t(cmd.action === 'toggle' ? 'the tag of the command' : 'empty: do not wait')}
                    label={t('State tag')}
                    scope="{item.id}:state"
                    oninput={stateTag.oninput}
                    onfocus={stateTag.onfocus}
                    onblur={stateTag.onblur}
                  />
                </span>
              </div>
            {/if}
            {#if sendsNumber(cmd)}
              <div class="f">
                <label for="cmd-tolerance">{t('Tolerance')}</label>
                <input
                  id="cmd-tolerance"
                  class="grow"
                  type="number"
                  min="0"
                  step="any"
                  value={cmd.tolerance ?? ''}
                  placeholder={t('empty: exact')}
                  onchange={(e) => setCmd(cmdSet(cmd, 'tolerance', num(e.currentTarget.value, undefined)))}
                />
              </div>
            {/if}

            <div class="f">
              <label for="cmd-confirm">{t('Confirm')}</label>
              <input
                id="cmd-confirm"
                class="grow"
                type="text"
                maxlength={LIMITS.text}
                value={cmd.confirm ?? ''}
                placeholder={t('Ask before sending (optional)')}
                onchange={(e) => setCmd(cmdSet(cmd, 'confirm', e.currentTarget.value))}
              />
            </div>
            {#if cmd.action !== 'goto'}
              <div class="f">
                <label for="cmd-roles">{t('Roles')}</label>
                <input
                  id="cmd-roles"
                  class="grow"
                  type="text"
                  value={rolesText(cmd.roles)}
                  placeholder={t('anyone')}
                  onchange={(e) => setCmd(cmdSet(cmd, 'roles', parseRoles(e.currentTarget.value)))}
                />
              </div>
            {/if}
            {@render fail('cmd')}
          </div>
        </div>
      {/if}
    {/key}
  {/if}

  {#if item.type !== 'pipe' && item.type !== 'part'}
    <div class="sec">
      {t('Click')}<span class="cnt">
        {t(clicksOf(item).find(([id]) => id === clickKind(item))?.[1] ?? clickKind(item))}
      </span>
    </div>
    <div class="card" data-click>
      <div class="bb solo-top">
        <div class="f">
          <label for="click-action">{t('Action')}</label>
          <select
            id="click-action"
            class="grow"
            value={clickKind(item)}
            onchange={(e) => edit('click', (it) => setClick(it, e.currentTarget.value, pages[0]?.id ?? ''))}
          >
            {#each clicksOf(item) as [id, name] (id)}<option value={id}>{t(name)}</option>{/each}
          </select>
        </div>
        {#if clickKind(item) === 'page'}
          <div class="f">
            <label for="click-page">{t('Page')}</label>
            <select
              id="click-page"
              class="grow"
              value={item.click.page}
              onchange={(e) => edit('click', (it) => setClick(it, 'page', e.currentTarget.value))}
            >
              {#if !pages.some((p) => p.id === item.click.page)}<option value={item.click.page}>
                  {t('(missing page)')}
                </option>{/if}
              {#each pages as pg (pg.id)}<option value={pg.id}>{pg.title}</option>{/each}
            </select>
          </div>
        {/if}
        <p class="note" data-click-hint>{clickHint(item, pages)}</p>
        {@render fail('click')}
      </div>
    </div>
  {/if}
</div>

<style>
  .bp {
    padding: 0 14px 14px;
    font-size: 12.5px;
    color: var(--fg);
  }
  .sec {
    display: flex;
    align-items: center;
    justify-content: space-between;
    margin: 14px 0 8px;
    font-size: 11px;
    font-weight: 600;
    letter-spacing: 0.05em;
    text-transform: uppercase;
    color: var(--faint);
  }
  .cnt {
    font-weight: 500;
    letter-spacing: 0;
    text-transform: none;
    color: var(--muted);
  }
  .cnt.over,
  .rn.over {
    color: var(--alarm);
    font-weight: 600;
  }
  .note,
  .none {
    margin: 0;
    font-size: 12px;
    color: var(--faint);
  }
  .err {
    margin: 6px 0 0;
    padding: 6px 8px;
    border-radius: 7px;
    background: color-mix(in srgb, var(--alarm) 14%, var(--surface));
    font-size: 12px;
    line-height: 1.4;
    overflow-wrap: anywhere;
  }
  .card {
    margin-bottom: 8px;
    border: 1px solid var(--line-strong);
    border-radius: 10px;
    background: var(--surface-2);
  }
  .card.empty {
    background: none;
    border-style: dashed;
  }
  .bh {
    display: flex;
    align-items: center;
    gap: 7px;
    min-height: 34px;
    padding: 0 6px 0 10px;
    font-weight: 600;
  }
  .card.empty .bh {
    color: var(--muted);
  }
  .ty {
    display: grid;
    place-items: center;
    flex: none;
    width: 24px;
    height: 16px;
    border-radius: 4px;
    background: var(--surface-3);
    color: var(--muted);
    font-size: 9.5px;
    font-weight: 700;
  }
  .pn {
    flex: 1;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .live {
    color: var(--accent);
    font-variant-numeric: tabular-nums;
  }
  .live.bad {
    color: var(--faint);
  }
  .none {
    margin-left: auto;
    padding-right: 4px;
    font-weight: 500;
  }
  .bb {
    padding: 2px 10px 10px;
    border-top: 1px solid var(--line);
  }
  .card.empty .bb {
    padding-top: 8px;
  }
  .solo {
    display: flex;
    align-items: center;
    gap: 8px;
    padding-top: 10px;
    border-top: 0;
  }
  .solo .none {
    flex: 1;
    margin: 0;
  }
  .solo-top {
    padding-top: 8px;
  }
  .f {
    display: flex;
    align-items: center;
    gap: 6px;
    min-height: 32px;
  }
  .f label,
  .lb {
    flex: none;
    width: 56px; /* “Confirmar” */
    font-size: 11.5px;
    color: var(--muted);
  }
  .grow {
    flex: 1;
    min-width: 0;
  }
  .k {
    font-size: 11.5px;
    color: var(--faint);
  }
  input,
  select {
    height: 28px;
    min-width: 0;
    padding: 0 8px;
    border-radius: 7px;
    border: 1px solid var(--line-strong);
    background: var(--surface);
    color: var(--fg);
    font: inherit;
    font-size: 12.5px;
  }
  select {
    padding: 0 4px;
  }
  input:focus,
  select:focus {
    outline: none;
    border-color: var(--accent);
  }
  input::placeholder {
    color: var(--faint);
  }
  input.sm {
    width: 62px;
  }
  input.unit {
    flex: 1;
    width: auto;
  }
  .grow input,
  input.grow,
  select.grow {
    width: 100%;
  }
  .ib {
    display: grid;
    place-items: center;
    flex: none;
    width: 24px;
    height: 24px;
    border-radius: 6px;
    color: var(--muted);
  }
  .ib:hover:not(:disabled) {
    background: var(--surface-3);
    color: var(--fg);
  }
  .ib:disabled {
    opacity: 0.35;
    cursor: default;
  }
  .ib.txt {
    width: auto;
    padding: 0 7px;
    font-size: 11.5px;
  }

  .btn {
    height: 28px;
    padding: 0 10px;
    border-radius: 7px;
    border: 1px solid var(--line-strong);
    background: var(--surface-3);
    font-size: 12px;
    font-weight: 600;
  }
  .btn:hover {
    border-color: var(--accent);
  }
  .rh {
    display: flex;
    align-items: center;
    gap: 6px;
    margin: 8px 0 2px;
    font-size: 11.5px;
    color: var(--faint);
  }
  .rh > span:first-child {
    flex: 1;
  }
  .rule {
    margin: 4px 0;
    padding: 4px 6px;
    border: 1px solid var(--line);
    border-radius: 8px;
    background: var(--surface);
  }
  .rule.hit {
    border-color: var(--accent);
  }
  .rl {
    display: flex;
    align-items: center;
    gap: 5px;
    min-height: 28px;
  }
  .mv {
    display: flex;
    flex: none;
  }
  select.op {
    flex: none;
    width: 40px;
    text-align: center;
  }
  .vv {
    flex: none;
    width: 54px;
  }
  .else {
    flex: none;
    width: 99px;
    padding-left: 25px;
    color: var(--faint);
    text-align: center;
  }
  .sw {
    display: flex;
    flex: 1;
    align-items: center;
    gap: 5px;
    min-width: 0;
  }
  .sw select {
    flex: 1;
    min-width: 0;
  }
  .sw i {
    flex: none;
    width: 11px;
    height: 11px;
    border-radius: 3px;
    box-shadow: inset 0 0 0 1px var(--line-strong);
  }
  .dot {
    flex: none;
    margin: 0 6px 0 2px;
    width: 7px;
    height: 7px;
    border-radius: 50%;
    box-shadow: inset 0 0 0 1px var(--line-strong);
  }
  .dot.on {
    background: var(--accent);
    box-shadow: 0 0 0 3px var(--accent-soft);
  }
  .tg {
    display: grid;
    place-items: center;
    flex: none;
    width: 26px;
    height: 26px;
    border-radius: 7px;
    color: var(--faint);
  }
  .tg:hover {
    background: var(--surface-3);
  }
  .tg.on {
    background: var(--accent-soft);
    color: var(--accent);
  }
  .range {
    margin: 8px 0 14px;
  }
  .bar {
    position: relative;
    height: 12px;
  }
  .segs {
    position: absolute;
    inset: 0;
    overflow: hidden;
    border-radius: 6px;
    background: var(--surface-3);
  }
  .seg {
    position: absolute;
    top: 0;
    bottom: 0;
    background: var(--c);
    opacity: 0.55;
  }
  .seg.hit {
    opacity: 1;
  }
  .mark {
    position: absolute;
    top: -3px;
    bottom: -3px;
    width: 2px;
    margin-left: -1px;
    border-radius: 1px;
    background: var(--fg);
    box-shadow: 0 0 0 2px var(--surface-2);
  }
  .ticks {
    position: relative;
    height: 14px;
    margin-top: 3px;
  }
  .tick {
    position: absolute;
    transform: translateX(-50%);
    font-size: 10px;
    color: var(--faint);
    font-variant-numeric: tabular-nums;
  }
  .tick.first {
    transform: none;
  }
  .tick.last {
    transform: translateX(-100%);
  }
</style>

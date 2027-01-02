<script>
  // Equipment card (HMI spike #118, ISA-101): one piece of equipment from a tag prefix. Theme `classic` (the default)
  // colours the state, the water and one ink per quantity; `isa101` is grey when normal. Either way what is abnormal
  // (a limit, a fault) keeps its alarm colours and no data or stale is grey and dashed, so it stands out from a normal
  // card. Clicking it opens the faceplate, its own chunk (EquipmentFaceplate).
  // The trends come from a short history kept here, in the browser; the faceplate adds the tag history (#481).
  import '../equipment.css';
  import { untrack } from 'svelte';
  import {
    HISTORY_SPAN,
    viewOf,
    summarize,
    fmtVal,
    fraction,
    pushSample,
    pushTag,
    priVar,
    priFg,
    themeOf,
    stateTone,
    tagFor,
    engineState,
  } from '../lib/equipment.js';
  import Icon from '../lib/Icon.svelte';
  import EquipmentGlyph from '../lib/EquipmentGlyph.svelte';
  import EquipmentBar from '../lib/EquipmentBar.svelte';
  import EquipmentTrend from '../lib/EquipmentTrend.svelte';
  import { t } from '../lib/i18n.js';

  let { w } = $props();
  const p = $derived(w.props);
  const table = $derived(viewOf(p)); // the template or the node's own signals: defs, primary, row, command, label, symbol
  const sigs = $derived(table.defs);
  const prefix = $derived(p.prefix || '');
  const title = $derived(p.label || prefix.split('/').pop() || table.label);
  // the tags by signal name
  const tags = $derived(Object.fromEntries(Object.keys(sigs).map((k) => [k, w.state?.tags?.[tagFor(p, k)]])));
  // #332: the alarm engine's view (only with a Source): shelved signals stop counting, first-out and level marks
  const eng = $derived(engineState(w.state?.alarms, p, sigs));
  const sum = $derived(summarize(p.kind, sigs, tags, table.primary, eng?.shelved));
  const shelvedNames = $derived(Object.keys(eng?.shelved ?? {}).map((k) => sigs[k].label));
  const prim = $derived(sigs[table.primary]);
  const pev = $derived(sum.evals[table.primary]);
  const alarm = $derived(sum.kind === 'alarm');
  const noData = $derived(sum.kind === 'bad');
  // the colour style only in a normal or alarm state: no data and stale are grey in both themes
  const th = $derived(themeOf(p.theme) === 'classic' && (sum.kind === 'normal' || alarm) ? 'classic' : undefined);
  const color = $derived(stateTone(th, p.kind, sum));
  const lk = $derived(sigs.Level ? 'Level' : sigs.Position ? 'Position' : undefined); // what fills the symbol
  const level = $derived(lk && sum.evals[lk].v !== undefined ? fraction(sigs[lk], sum.evals[lk].v) : undefined);

  // History in the browser: a sample per change, 5 minutes on screen (equipment.js). `since` is when each limit was
  // crossed, for the faceplate. Neither is reactive state: `now` tells the drawings to look again.
  let now = $state(Date.now());
  let open = $state(false); // the faceplate
  const hist = {};
  const gapped = {}; // the faceplate's: the same with a gap while a tag is bad or stale (#481)
  const since = {};
  // #306: in a replay the moment and the samples are the recorded ones (the faceplate's too, only while it is open)
  const at = $derived(w.replay?.now ?? now);
  const shown = $derived(
    w.replay?.hist(Object.fromEntries((open ? Object.keys(sigs) : [table.primary]).map((k) => [k, tagFor(p, k)]))) ??
      hist,
  );
  const series = $derived.by(() => (at, shown[table.primary] ?? []));
  $effect(() => {
    const e = sum.evals;
    if (w.replay) return void [hist, gapped, since].forEach((o) => Object.keys(o).forEach((k) => delete o[k]));
    const t = Date.now();
    untrack(() => {
      for (const [k, d] of Object.entries(sigs)) {
        const good = e[k].status === 'good' || e[k].status === 'stale';
        if (!d.bool && good) pushSample((hist[k] ??= []), t, e[k].v);
        if (!d.bool) pushTag((gapped[k] ??= []), t, tags[k]);
        const lim = e[k].limit;
        since[k] = lim ? (since[k]?.limit === lim ? since[k] : { limit: lim, t }) : undefined;
      }
      now = t;
    });
  });

  // The trends move with the clock, not only with new values: a steady signal is a line that grows to the right
  $effect(() => {
    const id = setInterval(() => (now = Date.now()), 2000);
    return () => clearInterval(id);
  });

  // The faceplate is loaded on the first click (and on hover or focus, so it is there by then)
  let Faceplate = $state(null);
  let card;
  let loading;
  const load = () => (loading ??= import('./EquipmentFaceplate.svelte').then((m) => (Faceplate = m.default)));
  function show() {
    open = true;
    load();
  }
  function close() {
    open = false;
    card?.focus();
  }
  const key = (e) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      show();
    }
  };

  // #479: the Start or Stop on its way, or not answered; the tile's mark is Widget's
  const order = $derived(w.state?.orders?.command);
  const note = $derived.by(() => {
    if (!order) return '';
    const name = t(order.value ? 'Start' : 'Stop');
    return order.state === 'waiting'
      ? t('Waiting for the equipment: {order}', { order: name })
      : t('The equipment did not answer to {value}', { value: name });
  });

  const spoken = $derived(
    `${title}, ${t(table.label).toLowerCase()}. ${sum.text}. ${prim.label} ${fmtVal(prim, pev.v)} ${prim.unit ?? ''}. ${note && `${note}. `}${t('Open faceplate')}`,
  );
</script>

<div
  bind:this={card}
  class="tile eq"
  class:alarm
  class:nodata={noData}
  class:stale={sum.kind === 'stale'}
  data-eq={th}
  style:--c={color}
  style:--ink={th && prim.ink}
  role="button"
  tabindex="0"
  aria-haspopup="dialog"
  aria-label={spoken}
  onclick={show}
  onkeydown={key}
  onpointerenter={load}
  onfocus={load}
>
  <header>
    <b class="name" data-inline="label">{title}</b>
    <span class="state">{sum.text}{sum.count > 1 ? ` +${sum.count - 1}` : ''}</span>
    {#if alarm}
      <span class="pri" aria-label={t('Priority {n}', { n: sum.pri })} style:color={priFg(sum.pri)}>P{sum.pri}</span>
    {/if}
    {#if eng?.level}
      <span
        class="lvl"
        title={t('Escalated to level {n}', { n: eng.level })}
        aria-label={t('Level {n}', { n: eng.level })}
      >
        L{eng.level}
      </span>
    {/if}
    {#if eng?.firstOut}
      <span class="mk first" title={t('First-out')}><Icon name="flag" size={12} />{t('First-out')}</span>
    {/if}
    {#if shelvedNames.length}
      <span
        class="mk"
        title="{t('Shelved')}: {shelvedNames.join(', ')}"
        aria-label="{t('Shelved')}: {shelvedNames.join(', ')}"
      >
        <Icon name="bell-off" size={12} />
      </span>
    {/if}
  </header>
  <div class="body">
    <EquipmentGlyph
      symbol={table.symbol}
      {level}
      running={!!(sum.evals.Run?.v ?? sum.evals.Open?.v)}
      pri={sum.pri}
      tone={color}
      quiet={noData}
    />
    <div class="main">
      <div class="lab">{prim.label}</div>
      <div class="big num" class:dim={pev.status !== 'good'} style:color={pev.pri ? priVar(pev.pri) : undefined}>
        {#if pev.dir}<i class="dir" class:up={pev.dir === 'high'}></i>{/if}{fmtVal(prim, pev.v)}<span>
          {prim.unit ?? ''}
        </span>
      </div>
      <EquipmentBar def={prim} ev={pev} />
    </div>
  </div>
  <div class="row">
    {#each table.row as k (k)}
      {@const e = sum.evals[k]}
      <span style:--ink={th && sigs[k].ink}>
        <i class="rl">{sigs[k].label}</i>
        <b class="num" class:dim={e.status !== 'good'} style:color={e.pri ? priVar(e.pri) : undefined}>
          {fmtVal(sigs[k], e.v)}{#if !sigs[k].bool && e.v !== undefined}<small>{sigs[k].unit}</small>{/if}
        </b>
      </span>
    {/each}
  </div>
  <div class="trend" class:dim={noData}>
    <EquipmentTrend
      samples={series}
      def={prim}
      now={at}
      span={HISTORY_SPAN}
      color={alarm ? color : 'var(--ink, var(--muted))'}
    />
  </div>
</div>

{#if open && Faceplate}
  <Faceplate
    {w}
    view={table}
    {title}
    {sigs}
    {sum}
    hist={w.replay ? shown : gapped}
    {since}
    now={at}
    {th}
    tone={color}
    {order}
    {note}
    onclose={close}
  />
{/if}

<style>
  .eq {
    container-type: size;
    display: grid;
    grid-template-rows: auto auto auto minmax(0, 1fr);
    gap: 8px;
    height: 100%;
    padding: 11px 14px 10px;
    overflow: hidden;
    cursor: pointer;
    text-align: left;
    transition: border-color 0.2s;
  }
  .eq:hover {
    border-color: var(--line-strong);
  }
  .eq:focus-visible {
    outline: 2px solid var(--accent);
    outline-offset: 2px;
  }
  .eq.alarm {
    border-color: color-mix(in srgb, var(--c) 60%, var(--line));
  }
  .eq.alarm:not([data-eq]) {
    background: color-mix(in srgb, var(--c) 6%, var(--surface)); /* isa101 tints; classic keeps the plain surface */
  }
  .eq.nodata,
  .eq.stale {
    border-style: dashed;
    border-color: var(--line-strong);
  }
  header {
    display: flex;
    align-items: center;
    gap: 8px;
    min-width: 0;
    height: 22px;
  }
  .name {
    flex: none;
    max-width: 55%;
    overflow: hidden;
    font-size: 13.5px;
    font-weight: 650;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .state {
    flex: 1;
    min-width: 0;
    overflow: hidden;
    font-size: 11.5px;
    color: var(--muted);
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .alarm .state {
    color: var(--c);
    font-weight: 600;
  }
  .pri {
    display: inline-flex;
    align-items: center;
    height: 20px;
    padding: 0 8px;
    border-radius: var(--r-6);
    background: var(--c);
    font-size: 10.5px;
    font-weight: 700;
  }
  .lvl,
  .mk {
    display: inline-flex;
    flex: none;
    align-items: center;
    gap: 3px;
    height: 20px;
    padding: 0 6px;
    border: 1px solid var(--line-strong);
    border-radius: 999px;
    font-size: 10.5px;
    font-weight: 650;
    color: var(--muted);
  }
  .lvl {
    border-color: color-mix(in srgb, var(--alarm) 45%, transparent);
    color: var(--alarm);
  }
  .mk.first {
    border-color: color-mix(in srgb, var(--accent) 55%, transparent);
    background: color-mix(in srgb, var(--accent) 12%, transparent);
    color: var(--accent);
  }
  .mk:not(.first) {
    padding: 0 4px;
    border-color: transparent;
    color: var(--faint);
  }
  .body {
    display: flex;
    gap: 14px;
    align-items: center;
    min-width: 0;
  }
  .main {
    flex: 1;
    min-width: 0;
  }
  .lab {
    overflow: hidden;
    font-size: 10px;
    font-weight: 650;
    letter-spacing: 0.06em;
    text-overflow: ellipsis;
    text-transform: uppercase;
    white-space: nowrap;
    color: var(--muted);
  }
  .big {
    display: flex;
    align-items: baseline;
    gap: 3px;
    margin: 2px 0 0;
    font-size: 28px;
    font-weight: 650;
    letter-spacing: -0.02em;
    line-height: 1.1;
    white-space: nowrap;
  }
  .big span {
    margin-left: 2px;
    font-size: 12px;
    font-weight: 550;
    letter-spacing: 0;
    color: var(--muted);
  }
  .dir {
    align-self: center;
    width: 11px;
    height: 10px;
    margin-right: 4px;
    background: currentColor;
    clip-path: polygon(0 0, 100% 0, 50% 100%);
  }
  .dir.up {
    clip-path: polygon(50% 0, 100% 100%, 0 100%);
  }
  .dim {
    opacity: 0.55;
  }
  .row {
    display: flex;
    justify-content: space-between;
    gap: 8px;
    padding-top: 8px;
    border-top: 1px solid var(--line);
  }
  .row span {
    display: flex;
    flex-direction: column;
    min-width: 0;
  }
  .rl {
    font-size: 10px;
    font-style: normal;
    letter-spacing: 0.05em;
    text-transform: uppercase;
    color: var(--muted);
  }
  .row b {
    font-size: 13px;
    font-weight: 600;
    white-space: nowrap;
  }
  .row small {
    margin-left: 3px;
    font-size: 11px;
    font-weight: 500;
    color: var(--muted);
  }
  .trend {
    align-self: end;
    min-height: 0;
  }
  @container (max-height: 196px) {
    .trend {
      display: none;
    }
  }
  @container (max-height: 132px) {
    .row {
      display: none;
    }
  }
  @container (max-width: 230px) {
    .big {
      font-size: 22px;
    }
    .body {
      gap: 10px;
    }
  }
</style>

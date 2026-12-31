<script>
  // The faceplate of an equipment card (HMI spike #118): a modal dialog with the values, limits and larger trends of
  // every signal and, with a command signal (a pump's Run), Start and Stop (each confirmed). The rest has no commands. Loaded on the first click.
  import '../equipment.css';
  import { tick } from 'svelte';
  import { alarmTime } from '../lib/alarms.js';
  import { emit, ui } from '../lib/store.svelte.js';
  import { needs } from '../lib/lock.js';
  import Icon from '../lib/Icon.svelte';
  import { fmtVal, fraction, limitText, priVar, priFg, tagFor, headerTag } from '../lib/equipment.js';
  import Faceplate from '../lib/Faceplate.svelte';
  import EquipmentGlyph from '../lib/EquipmentGlyph.svelte';
  import EquipmentBar from '../lib/EquipmentBar.svelte';
  import EquipmentTrend from '../lib/EquipmentTrend.svelte';
  import HistoryTrend from '../lib/HistoryTrend.svelte';
  import { trendHistory } from '../lib/trend-history.svelte.js';
  import { t, locale } from '../lib/i18n.js';

  /** The card passes what it already worked out; `hist` and `since` are its plain objects, `now` says they changed; `order` and `note` are the command on its way or not answered (#479). */
  let { w, view: table, title, sigs, sum, hist, since, now, th, tone, order, note, onclose } = $props();
  const prim = $derived(sigs[table.primary]);
  const pev = $derived(sum.evals[table.primary]);
  const others = $derived(Object.keys(sigs).filter((k) => k !== table.primary));
  const alarms = $derived(
    Object.entries(sum.evals)
      .filter(([, e]) => e.pri)
      .sort((a, b) => a[1].pri - b[1].pri)
      .map(([k, e]) => ({ k, e, d: sigs[k] })),
  );
  // #332: signals the alarm engine has shelved: out of the urgency, listed with who, until when and why
  const shelved = $derived(
    Object.entries(sum.evals)
      .filter(([, e]) => e.shelved)
      .map(([k, e]) => ({ k, d: sigs[k], s: e.shelved })),
  );
  const running = $derived(sum.evals[table.command]?.v);
  const lk = $derived(sigs.Level ? 'Level' : sigs.Position ? 'Position' : undefined);
  const level = $derived(lk && sum.evals[lk].v !== undefined ? fraction(sigs[lk], sum.evals[lk].v) : undefined);
  const series = (k) => {
    void now; // the arrays are plain: a new `now` says they changed
    return hist[k] ?? [];
  };
  const clock = (ms) => new Date(ms).toLocaleTimeString(locale(), { hour12: false });
  // #481: the trends from the tag history, for the signals a history node records
  const tagOf = (k) => tagFor(w.props, k);
  const history = trendHistory(
    () =>
      Object.keys(sigs)
        .filter((k) => !sigs[k].bool)
        .map(tagOf),
    () => !!w.replay,
  );
  const main = $derived(history.of(tagOf(table.primary), series(table.primary), now));
  const unit = (d) => (d.unit ? ` ${d.unit}` : '');

  const LIM = [
    ['lolo', 'LL'],
    ['lo', 'L'],
    ['hi', 'H'],
    ['hihi', 'HH'],
  ];
  // the limits that fall on the bar's scale, under it
  const scaleLimits = (d) =>
    LIM.filter(([k]) => Number.isFinite(d[k]) && d[k] >= d.min && d[k] <= d.max)
      .map(([k, n]) => `${n} ${fmtVal(d, d[k])}`)
      .join(' · ');
  const limits = (d) =>
    [
      ...LIM.filter(([k]) => Number.isFinite(d[k])).map(([k, n]) => `${n} ${fmtVal(d, d[k])}`),
      d.band ? `${t('normal')} ${fmtVal(d, d.band[0])}–${fmtVal(d, d.band[1])}` : '',
    ]
      .filter(Boolean)
      .join(' · ') || t('no limits');
  const detail = (a) => {
    const at = since[a.k]?.t;
    const from = at ? t('Since {time}', { time: clock(at) }) : '';
    if (a.e.limit === 'fault') return from;
    const how = `${t(a.e.dir === 'low' ? 'below' : 'above')} ${fmtVal(a.d, a.d[a.e.limit])}${unit(a.d)}`;
    return [from, `${fmtVal(a.d, a.e.v)}${unit(a.d)}, ${how}`].filter(Boolean).join(' · ');
  };

  // Commands: the operator confirms in the dialog; the runtime takes the item and the value from its own config.
  const lock = $derived(ui.locks[w.id]?.command); // #478: the roles this user lacks to send them
  let confirming = $state(null); // 'start' | 'stop'
  let confirmBtn = $state();
  async function ask(action) {
    confirming = action;
    await tick();
    confirmBtn?.focus();
  }
  function send() {
    emit(w.id, 'command', { action: confirming });
    confirming = null;
  }

  /** Escape cancels a command being confirmed first. */
  function onescape() {
    if (!confirming) return false;
    confirming = null;
    return true;
  }
</script>

<Faceplate id="fp-t-{w.id}" {title} {tone} theme={th} stripe={!!th} width={440} animated {onescape} {onclose}>
  {#snippet lead()}
    <EquipmentGlyph
      symbol={table.symbol}
      width={table.command ? 40 : 30}
      {level}
      running={!!running}
      pri={sum.pri}
      {tone}
      quiet={sum.kind === 'bad'}
    />
  {/snippet}
  {#snippet sub()}
    <p class="truncate">{table.label} · <span class="mono">{headerTag(w.props)}</span></p>
  {/snippet}

  {#if alarms.length}
    <section class="al" class:tint={!th} role="status">
      {#each alarms as a (a.k)}
        <div class="a" style:--c={priVar(a.e.pri)}>
          <span class="pri" style:color={priFg(a.e.pri)}>P{a.e.pri}</span>
          <div>
            <b>{a.e.limit === 'fault' ? a.d.label : `${a.d.label} ${limitText(a.e.limit)}`}</b>
            <small class="num">{detail(a)}</small>
          </div>
        </div>
      {/each}
    </section>
  {/if}
  {#if shelved.length}
    <section class="al nq" class:tint={!th} role="status">
      {#each shelved as a (a.k)}
        <div>
          <b class="sh"><Icon name="bell-off" size={13} />{t('{name} shelved', { name: a.d.label })}</b>
          <small>
            {t('by {user}', { user: a.s.user || t('nobody') })} · {t('until {time}', {
              time: alarmTime(a.s.until),
            })}{a.s.reason ? ` · ${a.s.reason}` : ''}
          </small>
        </div>
      {/each}
    </section>
  {/if}
  {#if !alarms.length && (sum.kind === 'bad' || sum.kind === 'stale')}
    <section class="al nq" class:tint={!th} role="status">
      <b>{t(sum.kind === 'bad' ? 'No data' : 'Stale')}</b>
      <small>
        {t(
          sum.kind === 'bad'
            ? 'The main reading has no good value: it is not shown and no limit is judged.'
            : 'The main reading has not updated in time: the last value is shown.',
        )}
      </small>
    </section>
  {/if}

  <section class="pv" style:--ink={th && prim.ink}>
    <div class="lab">{prim.label}</div>
    <div class="bigv num" class:dim={pev.status !== 'good'} style:color={pev.pri ? priVar(pev.pri) : undefined}>
      {#if pev.dir}<i class="dir" class:up={pev.dir === 'high'}></i>{/if}{fmtVal(prim, pev.v)}<small>
        {prim.unit ?? ''}
      </small>
    </div>
    <EquipmentBar def={prim} ev={pev} />
    <div class="scale num">
      <span>{fmtVal(prim, prim.min)}</span><span>{scaleLimits(prim)}</span><span>{fmtVal(prim, prim.max)}</span>
    </div>
    <HistoryTrend
      {history}
      tag={tagOf(table.primary)}
      view={main}
      def={prim}
      {now}
      height={92}
      color={pev.pri ? priVar(pev.pri) : 'var(--ink, var(--muted))'}
      replay={!!w.replay}
      live={(time) => t('Last {time} · kept in this browser, a reload starts them again', { time })}
    />
  </section>

  <section class="sg" aria-label={t('Signals')}>
    {#each others as k (k)}
      {@const d = sigs[k]}
      {@const e = sum.evals[k]}
      <div class="s" class:flat={d.bool} style:--ink={th && d.ink}>
        <div class="sn">
          <b>{d.label}</b>
          <small class="num">{d.bool ? tagFor(w.props, k) || t('not bound') : limits(d)}</small>
        </div>
        {#if !d.bool}
          {@const v = history.of(tagOf(k), series(k), now)}
          <div class="st">
            <EquipmentTrend
              samples={v.samples}
              def={d}
              {now}
              span={v.span}
              fixed={v.fixed}
              height={30}
              color={e.pri ? priVar(e.pri) : 'var(--ink, var(--muted))'}
            />
            {#if history.missing(tagOf(k))}<small class="nr">{t('Not recorded')}</small>{/if}
          </div>
        {/if}
        <b class="sv num" class:dim={e.status !== 'good'} style:color={e.pri ? priVar(e.pri) : undefined}>
          {fmtVal(d, e.v)}{#if !d.bool && e.v !== undefined}<small>{d.unit}</small>{/if}
        </b>
      </div>
    {/each}
  </section>

  {#snippet footer()}
    <!-- always there: a live region that arrives filled is not announced -->
    <div role="status">
      {#if order}
        <p class="ro ord" class:no={order.state !== 'waiting'}>
          <Icon name={order.state === 'waiting' ? 'loader-circle' : 'triangle-alert'} size={14} />{note}
        </p>
      {/if}
    </div>
    {#if !table.command}
      <p class="ro">{t('Read-only: no commands for this equipment.')}</p>
    {:else if w.replay}
      <p class="ro">{t('Replaying: commands are off.')}</p>
    {:else if lock}
      <p class="ro"><Icon name="lock" size={13} />{needs(lock)}</p>
    {:else if confirming}
      <div class="cf" role="group" aria-label={t(confirming === 'start' ? 'Confirm start' : 'Confirm stop')}>
        <p>{t(confirming === 'start' ? 'Start' : 'Stop')} {title}?</p>
        <button type="button" class="ghost" onclick={() => (confirming = null)}>{t('Cancel')}</button>
        <button type="button" class="go" bind:this={confirmBtn} onclick={send}>
          {t(confirming === 'start' ? 'Start' : 'Stop')}
        </button>
      </div>
    {:else}
      <div class="cmd" role="group" aria-label={t('Commands')}>
        <!-- with an order not confirmed, either one may be needed -->
        <button type="button" class="go" disabled={running === true && !order} onclick={() => ask('start')}>
          {t('Start…')}
        </button>
        <button type="button" class="ghost" disabled={running === false && !order} onclick={() => ask('stop')}>
          {t('Stop…')}
        </button>
      </div>
    {/if}
  {/snippet}
</Faceplate>

<style>
  .mono {
    font-family: ui-monospace, 'SF Mono', Menlo, Consolas, monospace;
    font-size: 0.95em;
  }
  .al {
    display: grid;
    gap: 8px;
    padding: 10px 12px;
    border: 1px solid color-mix(in srgb, var(--c) 55%, var(--line));
    border-radius: var(--r-10);
    background: var(--surface-2);
  }
  .a {
    display: flex;
    gap: 10px;
    align-items: center;
  }
  .al b {
    display: block;
    font-size: 13.5px;
  }
  .al small {
    display: block;
    margin-top: 1px;
    font-size: 11.5px;
    color: var(--muted);
  }
  .al.nq {
    --c: var(--hmi-normal);
    border-style: dashed;
    border-color: var(--line-strong);
    background: var(--surface-2);
  }
  .al.tint {
    background: color-mix(
      in srgb,
      var(--c) 7%,
      var(--surface-2)
    ); /* after .nq, which it tints too: isa101 tints; classic keeps the plain surface */
  }
  .al .sh {
    display: flex;
    align-items: center;
    gap: 5px;
  }
  .pri {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    flex: none;
    min-width: 34px;
    height: 22px;
    border-radius: var(--r-6);
    background: var(--c);
    font-size: 11px;
    font-weight: 700;
  }
  .bigv {
    display: flex;
    align-items: baseline;
    gap: 4px;
    margin-top: 2px;
    font-size: 40px;
    font-weight: 650;
    letter-spacing: -0.025em;
    line-height: 1.1;
  }
  .bigv small {
    margin-left: 3px;
    font-size: 14px;
    font-weight: 550;
    letter-spacing: 0;
    color: var(--muted);
  }
  .dir {
    align-self: center;
    width: 16px;
    height: 14px;
    margin-right: 6px;
    background: currentColor;
    clip-path: polygon(0 0, 100% 0, 50% 100%);
  }
  .dir.up {
    clip-path: polygon(50% 0, 100% 100%, 0 100%);
  }
  .pv :global(.eb) {
    margin-top: 6px;
  }
  .pv :global(.tr) {
    margin-top: 12px;
  }
  .scale {
    display: flex;
    justify-content: space-between;
    gap: 8px;
    font-size: 10.5px;
    color: var(--muted);
  }
  .s {
    display: grid;
    grid-template-columns: minmax(0, 1fr) 96px auto;
    gap: 12px;
    align-items: center;
    min-height: 44px;
    border-bottom: 1px solid var(--line);
  }
  .s.flat {
    grid-template-columns: minmax(0, 1fr) auto;
  }
  .nr {
    display: block;
    font-size: 10.5px;
    color: var(--muted);
    text-align: right;
  }
  .s:last-child {
    border-bottom: 0;
  }
  .sv {
    min-width: 54px;
    font-size: 14px;
    font-weight: 650;
    text-align: right;
    white-space: nowrap;
  }
  .sv small {
    margin-left: 3px;
    font-size: 11px;
    font-weight: 500;
    color: var(--muted);
  }
</style>

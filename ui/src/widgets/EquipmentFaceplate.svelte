<script>
  // The faceplate of an equipment card (HMI spike #118): a modal dialog with the values, limits and larger trends of
  // every signal and, with a command signal (a pump's Run), Start and Stop (each confirmed). The rest has no commands. Loaded on the first click.
  import '../equipment.css';
  import { onMount, tick } from 'svelte';
  import { alarmTime } from '../lib/alarms.js';
  import { emit } from '../lib/store.svelte.js';
  import { portal } from '../lib/portal.js';
  import Icon from '../lib/Icon.svelte';
  import { HISTORY_SPAN, fmtVal, fraction, limitText, priVar, priFg, tagFor, headerTag } from '../lib/equipment.js';
  import EquipmentGlyph from '../lib/EquipmentGlyph.svelte';
  import EquipmentBar from '../lib/EquipmentBar.svelte';
  import EquipmentTrend from '../lib/EquipmentTrend.svelte';
  import { t, locale } from '../lib/i18n.js';

  /** The card passes what it already worked out; `hist` and `since` are its plain objects, `now` says they changed. */
  let { w, view: table, title, sigs, sum, hist, since, now, th, tone, onclose } = $props();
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
  // how much history the trends hold (up to the window): the caption says it, not a promise of 5 minutes
  const held = $derived.by(() => {
    void now;
    const ms = Math.min(HISTORY_SPAN, now - (hist[table.primary]?.[0]?.[0] ?? now));
    return ms < 90000 ? `${Math.max(1, Math.round(ms / 1000))} s` : `${Math.round(ms / 60000)} min`;
  });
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
  let confirming = $state(null); // 'start' | 'stop'
  let box;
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

  const focusables = () => [
    ...box.querySelectorAll('button:not([disabled]), [href], input, select, textarea, [tabindex]:not([tabindex="-1"])'),
  ];
  function onkey(ev) {
    if (ev.key === 'Escape') {
      ev.preventDefault();
      ev.stopPropagation();
      if (confirming) confirming = null;
      else onclose();
    } else if (ev.key === 'Tab') {
      // a focus trap: Tab and Shift+Tab stay inside the dialog
      const list = focusables();
      const at = list.indexOf(document.activeElement);
      if (!list.length) return ev.preventDefault();
      if (at === -1 || (ev.shiftKey && at === 0) || (!ev.shiftKey && at === list.length - 1)) {
        ev.preventDefault();
        list[at === -1 || !ev.shiftKey ? 0 : list.length - 1].focus();
      }
    }
  }
  onMount(() => box.querySelector('.x').focus());
</script>

<svelte:window onkeydown={onkey} />

<div class="scrim" use:portal onpointerdown={(ev) => ev.target === ev.currentTarget && onclose()}>
  <div
    class="tile fp"
    bind:this={box}
    role="dialog"
    aria-modal="true"
    aria-labelledby="fp-t-{w.id}"
    data-eq={th}
    style:--c={tone}
  >
    <header>
      <EquipmentGlyph
        symbol={table.symbol}
        width={table.command ? 40 : 30}
        {level}
        running={!!running}
        pri={sum.pri}
        {tone}
        quiet={sum.kind === 'bad'}
      />
      <div class="ti">
        <h2 id="fp-t-{w.id}">{title}</h2>
        <p>{table.label} · <span class="mono">{headerTag(w.props)}</span></p>
      </div>
      <button class="x" type="button" aria-label={t('Close faceplate')} onclick={onclose}>
        <Icon name="x" size={16} />
      </button>
    </header>

    {#if alarms.length}
      <section class="al" role="status">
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
      <section class="al nq" role="status">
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
      <section class="al nq" role="status">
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
      <EquipmentTrend
        samples={series(table.primary)}
        def={prim}
        {now}
        span={HISTORY_SPAN}
        height={92}
        color={pev.pri ? priVar(pev.pri) : 'var(--ink, var(--muted))'}
      />
      <p class="cap">{t('Last {time} · kept in this browser, a reload starts them again', { time: held })}</p>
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
            <div class="st">
              <EquipmentTrend
                samples={series(k)}
                def={d}
                {now}
                span={HISTORY_SPAN}
                height={30}
                color={e.pri ? priVar(e.pri) : 'var(--ink, var(--muted))'}
              />
            </div>
          {/if}
          <b class="sv num" class:dim={e.status !== 'good'} style:color={e.pri ? priVar(e.pri) : undefined}>
            {fmtVal(d, e.v)}{#if !d.bool && e.v !== undefined}<small>{d.unit}</small>{/if}
          </b>
        </div>
      {/each}
    </section>

    <footer>
      {#if !table.command}
        <p class="ro">{t('Read-only: no commands for this equipment.')}</p>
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
          <button type="button" class="go" disabled={running === true} onclick={() => ask('start')}>
            {t('Start…')}
          </button>
          <button type="button" class="ghost" disabled={running === false} onclick={() => ask('stop')}>
            {t('Stop…')}
          </button>
        </div>
      {/if}
    </footer>
  </div>
</div>

<style>
  .scrim {
    position: fixed;
    inset: 0;
    z-index: 70;
    display: grid;
    place-items: center;
    padding: 12px;
    background: color-mix(in srgb, var(--bg) 72%, transparent);
    animation: fp-fade 0.18s ease-out;
  }
  .fp {
    display: flex;
    flex-direction: column;
    gap: 14px;
    width: min(440px, 100%);
    max-height: 100%;
    padding: 16px 18px 16px;
    overflow: auto;
    background: var(--surface);
    border-color: var(--line-strong);
    box-shadow: 0 24px 60px -16px rgb(0 0 0 / 0.55);
    animation: fp-in 0.28s cubic-bezier(0.16, 1, 0.3, 1);
  }
  .fp[data-eq] {
    box-shadow:
      inset 3px 0 0 var(--c),
      0 24px 60px -16px rgb(0 0 0 / 0.55);
  }
  header {
    display: flex;
    align-items: center;
    gap: 14px;
  }
  .ti {
    flex: 1;
    min-width: 0;
  }
  h2 {
    margin: 0;
    font-size: 17px;
    font-weight: 650;
    letter-spacing: -0.01em;
  }
  .ti p {
    margin: 2px 0 0;
    overflow: hidden;
    font-size: 12px;
    color: var(--muted);
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .mono {
    font-family: ui-monospace, 'SF Mono', Menlo, Consolas, monospace;
    font-size: 0.95em;
  }
  .x {
    display: grid;
    place-items: center;
    align-self: flex-start;
    width: 32px;
    height: 32px;
    margin: -4px -6px 0 0;
    border-radius: var(--r-8);
    color: var(--muted);
  }
  .x:hover {
    background: var(--surface-2);
    color: var(--fg);
  }
  button:focus-visible {
    outline: 2px solid var(--accent);
    outline-offset: 2px;
  }
  .al {
    display: grid;
    gap: 8px;
    padding: 10px 12px;
    border: 1px solid color-mix(in srgb, var(--c) 55%, var(--line));
    border-radius: var(--r-10);
    background: var(--surface-2);
  }
  .fp:not([data-eq]) .al {
    background: color-mix(in srgb, var(--c) 7%, var(--surface-2)); /* isa101 tints; classic keeps the plain surface */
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
  .lab {
    font-size: 10.5px;
    font-weight: 650;
    letter-spacing: 0.06em;
    text-transform: uppercase;
    color: var(--muted);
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
  .dim {
    opacity: 0.55;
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
  .cap {
    margin: 6px 0 0;
    font-size: 11px;
    color: var(--faint);
  }
  .sg {
    border-top: 1px solid var(--line);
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
  .s:last-child {
    border-bottom: 0;
  }
  .sn b {
    display: block;
    font-size: 13px;
    font-weight: 600;
  }
  .sn small {
    display: block;
    overflow: hidden;
    font-size: 11px;
    color: var(--muted);
    text-overflow: ellipsis;
    white-space: nowrap;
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
  footer {
    margin-top: 2px;
  }
  .ro {
    margin: 0;
    font-size: 12px;
    color: var(--muted);
  }
  .cmd,
  .cf {
    display: flex;
    align-items: center;
    gap: 8px;
  }
  .cmd button {
    flex: 1;
  }
  .cf p {
    flex: 1;
    margin: 0;
    font-size: 13.5px;
    font-weight: 600;
  }
  .cmd button,
  .cf button {
    height: 36px;
    padding: 0 16px;
    border: 1px solid var(--line-strong);
    border-radius: var(--r-8);
    font-size: 13px;
    font-weight: 600;
  }
  .go {
    border-color: transparent;
    background: var(--accent);
    color: var(--accent-fg);
  }
  .ghost:hover:not(:disabled) {
    background: var(--surface-2);
  }
  button:disabled {
    opacity: 0.4;
    cursor: not-allowed;
  }
  @keyframes fp-fade {
    from {
      opacity: 0;
    }
  }
  @keyframes fp-in {
    from {
      opacity: 0;
      transform: translateY(10px) scale(0.985);
    }
  }
  @media (prefers-reduced-motion: reduce) {
    .scrim,
    .fp {
      animation: none;
    }
  }
</style>

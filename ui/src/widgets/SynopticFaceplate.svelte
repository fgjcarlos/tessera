<script>
  // The faceplate of a synoptic symbol (S4): a modal dialog with its state, the values of its bindings, a trend of the main
  // one and, when the item has a command, its buttons (Start/Stop for a toggle), each confirmed. Its own chunk, loaded
  // on the first click. The trend is the values received since the page opened (kept by Synoptic, in the browser).
  import { onMount, tick } from 'svelte';
  import { emit } from '../lib/store.svelte.js';
  import { portal } from '../lib/portal.js';
  import Icon from '../lib/Icon.svelte';
  import { faceplateOf } from '../lib/synoptic-faceplate.js';
  import { engineOf } from '../lib/synoptic.js';
  import { alarmTime } from '../lib/alarms.js';
  import { HISTORY_SPAN } from '../lib/samples.js';
  import EquipmentTrend from '../lib/EquipmentTrend.svelte';
  import { t } from '../lib/i18n.js';

  /** `it` is the diagram item; `hist` the plain `{ tag: [[t, v]] }` Synoptic keeps, `now` (below) says it changed. */
  let { w, it, hist, onclose } = $props();
  let now = $state(Date.now());
  const m = $derived.by(() => {
    void now;
    return faceplateOf(it, w.state?.tags ?? {}, hist);
  });
  $effect(() => {
    const id = setInterval(() => (now = Date.now()), 2000);
    return () => clearInterval(id);
  });
  // #332: the alarm-engine state of the item's tags (only with a Source); a shelved alarm does not count in the urgency
  const e = $derived(engineOf(w.state?.alarms, it));
  const tone = $derived(m.state.pri && !e?.shelved ? `var(--hmi-alarm-${m.state.pri})` : 'var(--muted)');

  // Commands: the operator confirms in the dialog; the runtime takes the action, tag and value from the stored diagram.
  let ask = $state(null); // { b, v }: the button being confirmed, and the number typed for it
  let box;
  let field = $state();
  const okAsk = $derived(
    !ask?.b.ask ||
      (Number.isFinite(ask.v) &&
        (ask.b.ask.min === undefined || ask.v >= ask.b.ask.min) &&
        (ask.b.ask.max === undefined || ask.v <= ask.b.ask.max)),
  );
  async function pick(b) {
    ask = { b, v: null };
    await tick();
    (field ?? box.querySelector('.go')).focus();
  }
  function send(e) {
    e.preventDefault();
    if (!okAsk) return;
    const { b, v } = ask;
    ask = null;
    emit(w.id, 'command', b.ask ? { item: it.id, value: v } : { item: it.id });
  }

  const focusables = () => [...box.querySelectorAll('button:not([disabled]), input, [tabindex]:not([tabindex="-1"])')];
  function onkey(ev) {
    if (ev.key === 'Escape') {
      ev.preventDefault();
      ev.stopPropagation();
      if (ask) ask = null;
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
    aria-labelledby="sfp-t-{w.id}-{it.id}"
    style:--c={tone}
  >
    <header>
      <div class="ti">
        <h2 id="sfp-t-{w.id}-{it.id}">{m.title}</h2>
        <p>
          <span class="st" data-kind={m.state.kind}>{m.state.text}</span>
          {#if e?.level}<span class="bd" title={t('Escalation level')}>L{e.level}</span>{/if}
          {#if e?.firstOut}<span class="bd" title={t("First alarm of its group's burst")}>{t('First-out')}</span>{/if}
          · {m.sub}
        </p>
      </div>
      <button class="x" type="button" aria-label={t('Close faceplate')} onclick={onclose}>
        <Icon name="x" size={16} />
      </button>
    </header>

    {#if m.trend}
      <section class="pv" aria-label={t('Trend of {name}', { name: m.trend.label })}>
        <div class="lab">{m.trend.label}</div>
        <EquipmentTrend
          samples={m.trend.samples}
          def={m.trend.def}
          {now}
          span={HISTORY_SPAN}
          height={84}
          color="var(--accent)"
        />
        <p class="cap">{t('Since this page opened · kept in this browser, a reload starts it again')}</p>
      </section>
    {/if}

    {#if e?.shelved}
      <section class="shv" aria-label={t('Shelved')}>
        {#each [...new Map(e.list.map((a) => [a.id, a])).values()].filter((a) => a.shelved) as a (a.id)}
          <p>
            <b>{t('Shelved')}</b>
            {t('by {user}', { user: a.shelved.user ?? t('nobody') })}
            {a.shelved.until ? t('until {time}', { time: alarmTime(a.shelved.until) }) : t('with no end time')}{a
              .shelved.reason
              ? ` · ${a.shelved.reason}`
              : ''}
            <small>{a.id}</small>
          </p>
        {/each}
      </section>
    {/if}

    <section class="sg" aria-label={t('Values')}>
      {#each m.rows as r (r.label)}
        <div class="s">
          <div class="sn">
            <b>{r.label}</b>
            <small>{r.tag}</small>
          </div>
          <b class="sv" class:dim={r.kind}>{r.text}{r.kind === 'stale' ? ` (${t('stale')})` : ''}</b>
        </div>
      {:else}
        <p class="ro">{t('No tags bound to this symbol.')}</p>
      {/each}
    </section>

    <footer>
      {#if !m.commands.length}
        <p class="ro">{t('Read-only: no command for this symbol.')}</p>
      {:else if ask}
        <form class="cf" aria-label="{t('Confirm')}: {ask.b.label}" onsubmit={send}>
          <p>{it.cmd.confirm || `${ask.b.label} ${m.title}?`}</p>
          {#if ask.b.ask}
            <input
              type="number"
              step="any"
              min={ask.b.ask.min}
              max={ask.b.ask.max}
              aria-label={t('Value')}
              aria-invalid={!okAsk}
              bind:value={ask.v}
              bind:this={field}
            />
          {/if}
          <button type="button" class="ghost" onclick={() => (ask = null)}>{t('Cancel')}</button>
          <button class="go" disabled={!okAsk}>{ask.b.ask ? t('Send') : ask.b.label}</button>
        </form>
      {:else}
        <div class="cmd" role="group" aria-label={t('Commands')}>
          {#each m.commands as b, i (b.label)}
            <button type="button" class={i ? 'ghost' : 'go'} disabled={b.disabled} onclick={() => pick(b)}>
              {b.label}…
            </button>
          {/each}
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
  }
  .fp {
    display: flex;
    flex-direction: column;
    gap: 14px;
    width: min(420px, 100%);
    max-height: 100%;
    padding: 16px 18px;
    overflow: auto;
    background: var(--surface);
    border-color: var(--line-strong);
    box-shadow:
      inset 3px 0 0 var(--c),
      0 24px 60px -16px rgb(0 0 0 / 0.55);
  }
  header {
    display: flex;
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
  }
  .ti p,
  .cap,
  .ro {
    margin: 2px 0 0;
    font-size: 12px;
    color: var(--muted);
  }
  .cap {
    margin-top: 6px;
    font-size: 11px;
    color: var(--faint);
  }
  .st {
    font-weight: 650;
    color: var(--c);
  }
  .bd {
    margin: 0 2px;
    padding: 1px 6px;
    border: 1px solid var(--line-strong);
    border-radius: var(--r-6);
    font-size: 10.5px;
    font-weight: 650;
    color: var(--fg);
  }
  .shv {
    padding: 8px 10px;
    border: 1px dashed var(--line-strong);
    border-radius: var(--r-8);
    background: var(--surface-2);
  }
  .shv p {
    margin: 0;
    font-size: 12.5px;
    color: var(--muted);
  }
  .shv b {
    color: var(--fg);
  }
  .shv small {
    display: block;
    font-size: 11px;
    color: var(--faint);
  }
  .x {
    display: grid;
    place-items: center;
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
  button:focus-visible,
  input:focus-visible {
    outline: 2px solid var(--accent);
    outline-offset: 2px;
  }
  .lab {
    font-size: 10.5px;
    font-weight: 650;
    letter-spacing: 0.06em;
    text-transform: uppercase;
    color: var(--muted);
  }
  .pv :global(.tr) {
    margin-top: 8px;
  }
  .sg {
    border-top: 1px solid var(--line);
  }
  .s {
    display: flex;
    gap: 12px;
    align-items: center;
    justify-content: space-between;
    min-height: 44px;
    border-bottom: 1px solid var(--line);
  }
  .sn {
    min-width: 0;
  }
  .sn b {
    display: block;
    font-size: 13px;
    font-weight: 600;
    text-transform: capitalize;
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
    font-size: 14px;
    font-variant-numeric: tabular-nums;
    white-space: nowrap;
  }
  .dim {
    opacity: 0.55;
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
  .cf input {
    width: 90px;
    height: 36px;
    padding: 0 10px;
    border: 1px solid var(--line-strong);
    border-radius: var(--r-8);
    background: var(--surface-2);
    color: var(--fg);
  }
  .cf input[aria-invalid='true'] {
    border-color: var(--alarm);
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
</style>

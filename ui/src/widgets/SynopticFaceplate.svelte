<script>
  // The faceplate of a synoptic symbol (S4): a modal dialog with its state, the values of its bindings, a trend of the main
  // one and, when the item has a command, its buttons (Start/Stop for a toggle), each confirmed. Its own chunk, loaded
  // on the first click. The trend is the values received since the page opened (kept by Synoptic, in the browser) and,
  // when a history node records its tag, the history too (#481).
  import { tick } from 'svelte';
  import { emit } from '../lib/store.svelte.js';
  import { needs } from '../lib/lock.js';
  import Icon from '../lib/Icon.svelte';
  import Faceplate from '../lib/Faceplate.svelte';
  import { faceplateOf } from '../lib/synoptic-faceplate.js';
  import { engineOf } from '../lib/synoptic.js';
  import { alarmTime } from '../lib/alarms.js';
  import HistoryTrend from '../lib/HistoryTrend.svelte';
  import { trendHistory } from '../lib/trend-history.svelte.js';
  import { t } from '../lib/i18n.js';

  /** `it` is the diagram item; `lock` the roles this user lacks to send its command (#478); `note` what its command on its way or not answered adds to its name (#479); `hist` the plain `{ tag: [[t, v]] }` Synoptic keeps, `now` (below) says it changed. */
  let { w, it, hist, lock, note, onclose } = $props();
  const waiting = $derived(Object.hasOwn(w.state?.orders ?? {}, it.id) && w.state.orders[it.id].state === 'waiting');
  let now = $state(Date.now());
  const at = $derived(w.replay?.now ?? now); // #306: a replay shows a recorded moment
  const m = $derived.by(() => {
    void now;
    return faceplateOf(it, w.state?.tags ?? {}, hist);
  });
  const history = trendHistory(
    () => (m.trend ? [m.trend.tag] : []),
    () => !!w.replay,
  );
  const view = $derived.by(() => {
    if (!m.trend) return null;
    const v = history.of(m.trend.tag, hist[m.trend.tag] ?? [], at);
    return { ...v, samples: m.trend.scaled(v.samples) };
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
  let form = $state();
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
    (field ?? form.querySelector('.go')).focus();
  }
  function send(e) {
    e.preventDefault();
    if (!okAsk) return;
    const { b, v } = ask;
    ask = null;
    emit(w.id, 'command', b.ask ? { item: it.id, value: v } : { item: it.id });
  }

  /** Escape cancels a command being confirmed first. */
  function onescape() {
    if (!ask) return false;
    ask = null;
    return true;
  }
</script>

<Faceplate id="sfp-t-{w.id}-{it.id}" title={m.title} {tone} stripe width={420} {onescape} {onclose}>
  {#snippet sub()}
    <p>
      <span class="st" data-kind={m.state.kind}>{m.state.text}</span>
      {#if e?.level}<span class="bd" title={t('Escalation level')}>L{e.level}</span>{/if}
      {#if e?.firstOut}<span class="bd" title={t("First alarm of its group's burst")}>{t('First-out')}</span>{/if}
      · {m.sub}
    </p>
  {/snippet}

  {#if m.trend}
    <section class="pv" aria-label={t('Trend of {name}', { name: m.trend.label })}>
      <div class="lab">{m.trend.label}</div>
      <HistoryTrend
        {history}
        tag={m.trend.tag}
        {view}
        def={m.trend.def}
        now={at}
        height={84}
        color="var(--accent)"
        replay={!!w.replay}
        live={() => t('Since this page opened · kept in this browser, a reload starts it again')}
      />
    </section>
  {/if}

  {#if e?.shelved}
    <section class="shv" aria-label={t('Shelved')}>
      {#each [...new Map(e.list.map((a) => [a.id, a])).values()].filter((a) => a.shelved) as a (a.id)}
        <p>
          <b>{t('Shelved')}</b>
          {t('by {user}', { user: a.shelved.user ?? t('nobody') })}
          {a.shelved.until ? t('until {time}', { time: alarmTime(a.shelved.until) }) : t('with no end time')}{a.shelved
            .reason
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

  {#snippet footer()}
    <!-- always there: a live region that arrives filled is not announced -->
    <div role="status">
      {#if note}
        <p class="ro ord" class:no={!waiting}>
          <Icon name={waiting ? 'loader-circle' : 'triangle-alert'} size={14} />{note.slice(2)}
        </p>
      {/if}
    </div>
    {#if !m.commands.length}
      <p class="ro">{t('Read-only: no command for this symbol.')}</p>
    {:else if w.replay}
      <p class="ro">{t('Replaying: commands are off.')}</p>
    {:else if lock}
      <p class="ro"><Icon name="lock" size={13} />{needs(lock)}</p>
    {:else if ask}
      <form class="cf" data-unsent bind:this={form} aria-label="{t('Confirm')}: {ask.b.label}" onsubmit={send}>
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
  {/snippet}
</Faceplate>

<style>
  .ro {
    margin: 2px 0 0;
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
  .pv :global(.tr) {
    margin-top: 8px;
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
    text-transform: capitalize;
  }
  .sv {
    font-size: 14px;
    font-variant-numeric: tabular-nums;
    white-space: nowrap;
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
</style>

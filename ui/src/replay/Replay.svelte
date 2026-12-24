<script>
  // The bar of a replay (#306): first what to play (one of the last shifts, a recent stretch or two dates), then the moment
  // shown, play and pause, the timeline, the speed and the way back to live. App.svelte loads it with the button of a page
  // that has the option on; closing it, or leaving the page, is back to live.
  import { onMount } from 'svelte';
  import Icon from '../lib/Icon.svelte';
  import { t, locale } from '../lib/i18n.js';
  import { customRange } from '../lib/chart-history.js';
  import { REPLAYED, SPEEDS } from './engine.js';
  import { Player, base } from './player.svelte.js';

  let { page, widgets, onclose } = $props();

  const HOUR = 36e5;
  const player = new Player(() => onclose());
  const mine = $derived(widgets.filter((w) => REPLAYED.includes(w.type)));

  let shifts = $state.raw([]);
  let skew = 0; // the server's clock minus this one's
  let from = $state('');
  let to = $state('');
  let bar = $state();
  let height = $state(0);
  const custom = $derived(from && to ? customRange(from, to) : {});

  onMount(() => {
    const back = document.activeElement;
    const root = document.documentElement;
    root.classList.add('replaying');
    bar.focus({ preventScroll: true });
    fetch(`${base()}shifts`)
      .then((r) => (r.ok ? r.json() : Promise.reject()))
      .then(({ now, schedules }) => {
        skew = now - Date.now();
        const several = schedules.length > 1;
        shifts = schedules
          .flatMap((s) => s.shifts.map((x) => ({ ...x, name: several ? `${x.slot} · ${s.name}` : x.slot })))
          .filter((x) => x.from < now)
          .sort((a, b) => b.from - a.from)
          .slice(0, 12);
      })
      .catch(() => {}); // no shifts to offer: the ranges are there
    return () => {
      onclose(); // also when the page lost the option: coming back to it does not open the bar again
      player.stop();
      root.classList.remove('replaying');
      root.style.removeProperty('--rp-h');
      back?.focus?.({ preventScroll: true });
    };
  });
  $effect(() => document.documentElement.style.setProperty('--rp-h', `${height}px`));

  // Another page: back to live
  let shown;
  $effect(() => {
    shown ??= page.id;
    if (page.id !== shown) onclose();
  });

  // A deploy that changed what the widgets draw: the same moment again, with their new tags
  const drawn = $derived(
    JSON.stringify(
      mine.map(({ id, props: p }) => [id, p.diagram, p.kind, p.prefix, p.tags, p.signals?.map((s) => s.key)]),
    ),
  );
  let playing; // what `drawn` was when the replay started
  $effect(() => {
    if (player.range && playing !== drawn) play(player.range);
  });

  function play(range) {
    playing = drawn;
    player.start($state.snapshot(mine), range);
  }
  const now = () => Date.now() + skew;
  const last = (ms, name) => play({ from: now() - ms, to: now(), name });
  const shift = (s) => play({ from: s.from, to: Math.min(s.to, now()), name: s.name });
  function dates(e) {
    e.preventDefault();
    if (custom.range) play({ from: custom.range.from, to: Math.min(custom.range.to, now()), name: '' });
  }

  const fmt = (options) => new Intl.DateTimeFormat(locale(), { hourCycle: 'h23', ...options });
  const hm = fmt({ hour: '2-digit', minute: '2-digit' });
  const day = fmt({ weekday: 'short', day: 'numeric', month: 'short' });
  const clock = fmt({ hour: '2-digit', minute: '2-digit', second: '2-digit' });
  const span = $derived(player.range && player.range.to - player.range.from);
  const long = $derived(span > 20 * HOUR); // the ends of the timeline need their day

  function key(e) {
    const step = { ArrowLeft: -10e3, ArrowDown: -10e3, ArrowRight: 10e3, ArrowUp: 10e3, PageDown: -60e3, PageUp: 60e3 }[
      e.key
    ];
    if (!step) return;
    e.preventDefault();
    player.seek(player.target + step);
  }
  const free = () => (player.held = false);
</script>

<svelte:window onpointerup={free} onpointercancel={free} />

{#if player.on}<div class="frame" data-replay="frame" aria-hidden="true"></div>{/if}

<section class="bar" aria-label={t('Replay')} tabindex="-1" bind:this={bar} bind:clientHeight={height}>
  {#if player.range}
    <div class="row on">
      <span class="badge" class:wait={!player.on}><Icon name="history" size={13} />{t('Replay')}</span>
      <p class="when">
        {#if player.on}<b data-replay="time">{clock.format(player.t)}</b>{/if}
        <span>
          {day.format(player.t)}{player.range.name ? ` · ${player.range.name}` : ''}
        </span>
      </p>
      <p class="note" role="status">
        {#if player.error}
          {t('The history could not be loaded')}
          <button type="button" class="link" onclick={() => player.retry()}>{t('Retry')}</button>
        {:else if player.loading}
          {t('Loading {time}…', { time: clock.format(player.target) })}
        {:else if player.missing.length}
          <span title={player.missing.join(', ')}>{t('Tags with no history: {n}', { n: player.missing.length })}</span>
        {/if}
      </p>
      <button type="button" class="btn other" onclick={() => player.stop()}>{t('Another time')}</button>
      <button type="button" class="btn go" onclick={onclose}>{t('Back to live')}</button>
    </div>
    <div class="row">
      <div class="keys">
        <button
          type="button"
          class="ico"
          disabled={!player.on}
          aria-label={t('Back one minute')}
          title={t('Back one minute')}
          onclick={() => player.seek(player.target - 60e3)}
        >
          <Icon name="rotate-ccw" size={17} />
        </button>
        <button
          type="button"
          class="ico main"
          disabled={!player.on}
          aria-label={t(player.playing ? 'Pause' : 'Play')}
          onclick={() => player.toggle()}
        >
          <Icon name={player.playing ? 'pause' : 'play'} size={19} />
        </button>
        <button
          type="button"
          class="ico"
          disabled={!player.on}
          aria-label={t('Forward one minute')}
          title={t('Forward one minute')}
          onclick={() => player.seek(player.target + 60e3)}
        >
          <Icon name="rotate-cw" size={17} />
        </button>
      </div>
      <div class="line">
        <input
          type="range"
          disabled={!player.on}
          min={player.range.from}
          max={player.range.to}
          step="1000"
          value={player.target}
          style:--p="{((player.target - player.range.from) / (span || 1)) * 100}%"
          aria-label={t('Time shown')}
          aria-valuetext="{day.format(player.target)} {clock.format(player.target)}"
          onpointerdown={() => (player.held = true)}
          oninput={(e) => player.seek(Number(e.currentTarget.value))}
          onkeydown={key}
        />
        <span>{long ? `${day.format(player.range.from)} ` : ''}{hm.format(player.range.from)}</span>
        <span>{long ? `${day.format(player.range.to)} ` : ''}{hm.format(player.range.to)}</span>
      </div>
      <div class="speeds" role="group" aria-label={t('Speed')}>
        {#each SPEEDS as n (n)}
          <button type="button" aria-pressed={player.speed === n} onclick={() => player.setSpeed(n)}>{n}×</button>
        {/each}
      </div>
    </div>
  {:else}
    <div class="row">
      <h2><Icon name="history" size={16} />{t('Replay')}</h2>
      <p class="note" role="status">
        {#if !mine.length}
          {t('This page has no synoptic or equipment to replay.')}
        {:else if player.empty}
          {t('None of the tags of this page has a recorded history.')}
        {:else}
          {t('Choose what to play. The page is live until it starts.')}
        {/if}
      </p>
      <button type="button" class="ico" aria-label={t('Close')} onclick={onclose}><Icon name="x" size={18} /></button>
    </div>
    <div class="row pick">
      {#if shifts.length}
        <div class="shifts" role="group" aria-label={t('Last shifts')}>
          {#each shifts as s (`${s.name} ${s.from}`)}
            <button type="button" class="shift" disabled={!mine.length} onclick={() => shift(s)}>
              <b>{s.name}</b>
              <span>{day.format(s.from)} · {hm.format(s.from)}–{s.to > now() ? t('now') : hm.format(s.to)}</span>
            </button>
          {/each}
        </div>
      {/if}
      <div class="keys">
        <button type="button" class="btn" disabled={!mine.length} onclick={() => last(HOUR, t('Last hour'))}>
          {t('Last hour')}
        </button>
        <button type="button" class="btn" disabled={!mine.length} onclick={() => last(8 * HOUR, t('Last 8 hours'))}>
          {t('Last 8 hours')}
        </button>
      </div>
      <form onsubmit={dates}>
        <label>{t('From')} <input type="datetime-local" bind:value={from} /></label>
        <label>{t('To')} <input type="datetime-local" bind:value={to} /></label>
        <button class="btn" disabled={!custom.range || custom.range.from >= now() || !mine.length}>{t('Play')}</button>
        {#if custom.hint}<small>{custom.hint}</small>{/if}
      </form>
    </div>
  {/if}
</section>

<style>
  .frame {
    position: fixed;
    inset: 0;
    z-index: 45;
    border: 3px solid var(--warn);
    pointer-events: none;
  }
  .bar {
    position: fixed;
    inset: auto 0 0;
    z-index: 40;
    display: grid;
    gap: 10px;
    padding: 12px 20px calc(14px + env(safe-area-inset-bottom));
    border-top: 1px solid var(--line-strong);
    background: var(--surface);
    font-size: 13px;
    outline: none;
  }
  .row {
    display: flex;
    align-items: center;
    gap: 10px 14px;
    min-width: 0;
  }
  .badge,
  h2 {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    white-space: nowrap;
    font-weight: 650;
  }
  .badge {
    padding: 4px 9px;
    border-radius: var(--r-6);
    background: var(--warn);
    color: var(--warn-fg);
    font-size: 12px;
  }
  .badge.wait {
    background: var(--surface-3);
    color: var(--muted);
  }
  h2 {
    font-size: 14px;
  }
  .when {
    display: flex;
    align-items: baseline;
    gap: 10px;
    min-width: 0;
    white-space: nowrap;
  }
  .when b {
    font-size: 20px;
    font-weight: 600;
    font-variant-numeric: tabular-nums;
  }
  .when span,
  .note {
    overflow: hidden;
    text-overflow: ellipsis;
    color: var(--muted);
  }
  .note {
    flex: 1;
    min-width: 0;
  }
  .keys {
    display: flex;
    align-items: center;
    gap: 6px;
  }
  .btn,
  .ico,
  .speeds button,
  .shift {
    min-height: 36px;
    border: 1px solid var(--line-strong);
    border-radius: var(--r-8);
    background: var(--surface-2);
    color: var(--fg);
    cursor: pointer;
  }
  .btn {
    padding: 0 13px;
    white-space: nowrap;
    font-weight: 550;
  }
  .ico {
    display: grid;
    place-items: center;
    width: 36px;
    flex: none;
  }
  .ico.main,
  .btn.go {
    border-color: transparent;
    background: var(--accent);
    color: var(--accent-fg);
  }
  .ico.main {
    width: 44px;
    height: 40px;
  }
  button:hover:not(:disabled) {
    border-color: var(--accent);
  }
  button:disabled {
    opacity: 0.5;
    cursor: default;
  }
  button:focus-visible,
  input:focus-visible {
    outline: 2px solid var(--accent);
    outline-offset: 2px;
  }
  .link {
    margin-left: 6px;
    color: var(--accent);
    font-weight: 600;
    cursor: pointer;
  }
  .line {
    flex: 1;
    display: grid;
    grid-template-columns: 1fr 1fr;
    min-width: 0;
    font-size: 11.5px;
    font-variant-numeric: tabular-nums;
    color: var(--muted);
  }
  .line span:last-child {
    text-align: right;
  }
  .line input {
    grid-column: 1 / -1;
    width: 100%;
    height: 28px;
    margin: 0;
    appearance: none;
    background: none;
    cursor: pointer;
    touch-action: none;
  }
  .line input::-webkit-slider-runnable-track {
    height: 6px;
    border-radius: 999px;
    background: linear-gradient(to right, var(--accent) var(--p), var(--surface-3) var(--p));
  }
  .line input::-moz-range-track {
    height: 6px;
    border-radius: 999px;
    background: linear-gradient(to right, var(--accent) var(--p), var(--surface-3) var(--p));
  }
  .line input::-webkit-slider-thumb {
    appearance: none;
    width: 20px;
    height: 20px;
    margin-top: -7px;
    border: 3px solid var(--surface);
    border-radius: 50%;
    background: var(--accent);
    box-shadow: 0 0 0 1px var(--accent);
  }
  .line input::-moz-range-thumb {
    width: 14px;
    height: 14px;
    border: 3px solid var(--surface);
    border-radius: 50%;
    background: var(--accent);
    box-shadow: 0 0 0 1px var(--accent);
  }
  .speeds {
    display: flex;
  }
  .speeds button {
    min-width: 44px;
    border-radius: 0;
    font-variant-numeric: tabular-nums;
  }
  .speeds button + button {
    border-left: 0;
  }
  .speeds button:first-child {
    border-radius: var(--r-8) 0 0 var(--r-8);
  }
  .speeds button:last-child {
    border-radius: 0 var(--r-8) var(--r-8) 0;
  }
  .speeds button[aria-pressed='true'] {
    background: var(--accent-soft);
    color: var(--accent);
    font-weight: 650;
  }
  .pick {
    align-items: stretch;
  }
  .shifts {
    display: flex;
    gap: 8px;
    flex: 1;
    min-width: 0;
    padding: 3px;
    margin: -3px;
    overflow-x: auto;
  }
  .shift {
    flex: none;
    padding: 6px 12px;
    text-align: left;
    white-space: nowrap;
  }
  .shift b {
    display: block;
    font-weight: 600;
  }
  .shift span {
    font-size: 11.5px;
    color: var(--muted);
  }
  form {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 6px 10px;
    color: var(--muted);
  }
  form input {
    min-height: 36px;
    padding: 0 8px;
    border: 1px solid var(--line-strong);
    border-radius: var(--r-8);
    background: var(--surface-2);
    color: var(--fg);
  }
  @media (max-width: 1100px) {
    .pick {
      flex-wrap: wrap;
    }
    .shifts {
      flex-basis: 100%;
    }
  }
  @media (max-width: 767px) {
    .bar {
      padding-inline: 14px;
    }
    .row {
      flex-wrap: wrap;
    }
    /* the time and the way back on the first line, the day and the other times on the second */
    .when {
      display: contents;
    }
    .when b {
      flex: 1;
    }
    .when span {
      order: 2;
      flex: 1 0 40%;
    }
    .btn.go {
      order: 1;
    }
    .btn.other {
      order: 3;
    }
    .on .note {
      order: 4;
      flex-basis: 100%;
    }
    .note:empty {
      display: none;
    }
    .speeds {
      margin-left: auto;
    }
    .line {
      order: 1;
      flex-basis: 100%;
    }
  }

  /* the page keeps its last rows, the side navigation its buttons and the notices their corner above the bar */
  :global(html.replaying main) {
    padding-bottom: calc(var(--rp-h, 0px) + 16px);
  }
  :global(html.replaying .side-nav) {
    bottom: var(--rp-h, 0px);
  }
  :global(html.replaying .page-grid.screen) {
    --screen-h: calc(100dvh - var(--chrome, 56px) - 24px - var(--rp-h, 0px));
  }
  :global(html.replaying .bottom-right),
  :global(html.replaying .bottom-left),
  :global(html.replaying .bottom-center) {
    bottom: calc(var(--rp-h, 0px) + 16px);
  }
</style>

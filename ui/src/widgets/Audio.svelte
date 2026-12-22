<script module>
  // cues already played: a tile that mounts again (page switch) finds the last one still in the store and must not replay it
  const played = new WeakSet();
</script>

<script>
  import { onMount, untrack } from 'svelte';
  import Icon from '../lib/Icon.svelte';
  import {
    play,
    unlock,
    onState,
    isTone,
    clampRepeat,
    clampVolume,
    silence,
    unsilence,
    silencedUntil,
    SILENCE_EVENT,
    clock,
  } from '../lib/audio.js';
  import { t } from '../lib/i18n.js';

  let { w } = $props();
  const p = $derived(w.props);
  const alarm = $derived(isTone(w.state?.alarm) ? w.state.alarm : null);

  let unlocked = $state(false);
  let until = $state(silencedUntil());
  let now = $state(Date.now());
  const left = $derived(until - now);
  const silenced = $derived(left > 0);
  const quiet = $derived(silenced || p.muted === true);
  const vol = $derived(clampVolume(p.volume));
  const sounding = $derived(!!alarm && unlocked && !quiet);

  const enable = () => unlock().then((ok) => (unlocked = ok));
  onMount(() => {
    enable(); // the browser may allow it already (it did before, on this page)
    // the first click or key press anywhere unlocks audio
    const first = () => {
      enable().then((ok) => {
        if (ok) for (const e of ['click', 'keydown']) removeEventListener(e, first, true);
      });
    };
    for (const e of ['click', 'keydown']) addEventListener(e, first, true);
    const off = onState((ok) => (unlocked = ok)); // suspended later: the hint comes back
    const sync = () => ((until = silencedUntil()), (now = Date.now()));
    addEventListener(SILENCE_EVENT, sync);
    addEventListener('storage', sync);
    return () => {
      off();
      for (const e of ['click', 'keydown']) removeEventListener(e, first, true);
      removeEventListener(SILENCE_EVENT, sync);
      removeEventListener('storage', sync);
      stopOne?.();
    };
  });

  // the countdown ticks only while the browser is silenced
  $effect(() => {
    if (!silenced) return;
    const t = setInterval(() => {
      now = Date.now();
      if (now >= until) until = 0;
    }, 1000);
    return () => clearInterval(t);
  });

  // the alarm-bound loop: runs while the runtime says an unacknowledged alarm is active
  $effect(() => {
    if (!sounding) return;
    return play(alarm, { repeat: Infinity, volume: vol });
  });

  // a one-off sound from a message (never stored by the runtime: it arrives once, as `cue` in a state message)
  let stopOne;
  $effect(() => {
    const c = w.state?.cue;
    if (!c || played.has(c)) return;
    played.add(c);
    untrack(() => {
      stopOne?.();
      stopOne = null;
      if (c.stop || !unlocked || quiet || typeof c.sound !== 'string') return;
      stopOne = play(c.sound, { repeat: clampRepeat(c.repeat), volume: vol });
    });
  });
  // silence or mute cuts what is playing now, not only what starts later (the alarm loop stops through `sounding`)
  $effect(() => {
    if (!quiet && unlocked) return;
    stopOne?.();
    stopOne = null;
  });

  const text = $derived(
    !unlocked
      ? t('Sound is off')
      : p.muted === true
        ? t('Muted')
        : silenced
          ? `${t('Silenced')} · ${clock(left)}`
          : alarm
            ? t('{severity} alarm sounding', { severity: t(alarm) })
            : t('Ready'),
  );
</script>

<div class="tile flex h-full items-center gap-3 overflow-hidden px-(--pad-lg)" class:on={sounding}>
  <span class="a-badge" aria-hidden="true">
    <Icon name={!unlocked || quiet ? 'volume-x' : sounding ? 'bell-ring' : p.icon || 'volume-2'} size={20} />
  </span>
  <div class="min-w-0 flex-1">
    <div class="truncate text-[12.5px] font-medium text-muted" data-inline="label">{p.label}</div>
    <div class="a-text line-clamp-2" role="status" aria-live="polite">{text}</div>
  </div>
  {#if !unlocked}
    <button type="button" class="a-btn" data-fs onclick={enable}>{t('Enable sound')}</button>
  {:else if silenced}
    <button type="button" class="a-btn" data-fs onclick={() => (until = unsilence())}>{t('End silence')}</button>
  {:else}
    <button
      type="button"
      class="a-btn"
      data-fs
      onclick={() => {
        until = silence(5 * 60000);
        now = Date.now();
      }}
    >
      {t('Silence 5 min')}
    </button>
  {/if}
</div>

<style>
  .a-badge {
    display: grid;
    flex-shrink: 0;
    place-items: center;
    width: 42px;
    height: 42px;
    border-radius: var(--r-12);
    background: var(--surface-3);
    color: var(--muted);
  }
  .on {
    background: color-mix(in srgb, var(--alarm) 13%, var(--surface));
    border-color: color-mix(in srgb, var(--alarm) 40%, transparent);
  }
  .on .a-badge {
    background: color-mix(in srgb, var(--alarm) 18%, transparent);
    color: var(--alarm);
  }
  @media (prefers-reduced-motion: no-preference) {
    .on .a-badge {
      animation: a-pulse 1.1s ease-in-out infinite;
    }
  }
  @keyframes a-pulse {
    50% {
      opacity: 0.35;
    }
  }
  .a-text {
    font-size: 15px;
    font-weight: 600;
    line-height: 1.25;
    color: var(--fg);
  }
  .a-text::first-letter {
    text-transform: uppercase;
  }
  .a-btn {
    flex-shrink: 0;
    height: calc(2rem * var(--ctl-k));
    padding: 0 0.75rem;
    border: 1px solid var(--line-strong);
    border-radius: var(--r-8);
    background: var(--surface-2);
    color: var(--fg);
    font-size: 13px;
    font-weight: 550;
    white-space: nowrap;
    cursor: pointer;
    transition: background-color 0.15s;
  }
  .a-btn:hover {
    background: var(--surface-3);
  }
</style>

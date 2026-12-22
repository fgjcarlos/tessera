<script>
  import { resolve } from '../lib/status.js';
  import { t } from '../lib/i18n.js';
  import Icon from '../lib/Icon.svelte';

  let { w } = $props();
  const p = $derived(w.props);
  const s = $derived(resolve(w.state?.value, p.states));
  const kind = $derived(['led', 'pill', 'tile'].includes(p.style) ? p.style : 'led');

  const palette = {
    neutral: 'var(--faint)',
    accent: 'var(--accent)',
    success: 'var(--ok)',
    warning: 'var(--warn)',
    danger: 'var(--alarm)',
  };
  const c = $derived(s.unknown ? 'var(--faint)' : (palette[s.color] ?? palette.neutral));
  const label = $derived(s.empty ? t('No data') : s.label); // the author's label, else ours
  const lit = $derived(!s.unknown && s.color !== 'neutral');
  const stateIcon = $derived(s.icon || (kind === 'tile' ? p.icon : ''));
</script>

<div
  class="tile st k-{kind} flex h-full items-center gap-3 overflow-hidden px-(--pad-lg)"
  class:lit
  class:unknown={s.unknown}
  class:blink={s.blink}
  style:--c={c}
  role="status"
  aria-live="polite"
  aria-label="{p.label}: {label}{s.unknown && !s.empty ? ` (${t('unknown state')})` : ''}"
>
  {#if kind === 'led'}
    <span class="led" aria-hidden="true"></span>
    <div class="min-w-0 flex-1">
      <div class="flex items-center gap-1.5">
        {#if p.icon}<Icon name={p.icon} size={14} class="shrink-0 text-muted" />{/if}
        <span class="truncate text-[13px] font-medium text-muted" data-inline="label">{p.label}</span>
      </div>
      <div class="value mt-0.5 flex items-center gap-1.5">
        {#if s.icon}<Icon name={s.icon} size={16} class="shrink-0" />{/if}
        <span class="truncate">{label}</span>
      </div>
    </div>
  {:else if kind === 'pill'}
    <div class="flex min-w-0 flex-1 items-center gap-2">
      {#if p.icon}<Icon name={p.icon} size={15} class="shrink-0 text-muted" />{/if}
      <span class="truncate text-[14px] font-medium" data-inline="label">{p.label}</span>
    </div>
    <span class="pill">
      {#if s.icon}<Icon name={s.icon} size={14} class="shrink-0" />{:else}<span class="dot" aria-hidden="true"
        ></span>{/if}
      <span class="truncate">{label}</span>
    </span>
  {:else}
    {#if stateIcon}
      <span class="badge" aria-hidden="true"><Icon name={stateIcon} size={20} /></span>
    {:else}
      <span class="led" aria-hidden="true"></span>
    {/if}
    <div class="min-w-0 flex-1">
      <div class="truncate text-[12.5px] font-medium text-muted" data-inline="label">{p.label}</div>
      <div class="value big truncate">{label}</div>
    </div>
  {/if}
</div>

<style>
  .st {
    transition:
      background-color 0.25s,
      border-color 0.25s;
  }
  .value {
    font-size: 17px;
    font-weight: 600;
    letter-spacing: -0.01em;
    color: var(--fg);
  }
  .lit .value {
    color: var(--c);
  }
  .unknown .value {
    color: var(--muted);
    font-style: italic;
    font-weight: 500;
  }

  /* LED: a lit lamp glows, an off/neutral one is a dim disc, unknown is a ring */
  .led {
    flex-shrink: 0;
    width: 14px;
    height: 14px;
    border-radius: 999px;
    background: var(--c);
    box-shadow: inset 0 -2px 3px rgb(0 0 0 / 0.25);
  }
  .lit .led {
    box-shadow:
      0 0 0 4px color-mix(in srgb, var(--c) 18%, transparent),
      0 0 14px 2px color-mix(in srgb, var(--c) 55%, transparent),
      inset 0 -2px 3px rgb(0 0 0 / 0.2);
  }
  .unknown .led {
    background: transparent;
    box-shadow: none;
    border: 2px dashed var(--faint);
  }

  /* Pill */
  .pill {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    flex-shrink: 1;
    min-width: 0;
    max-width: 60%;
    height: 28px;
    padding: 0 11px;
    border-radius: 999px;
    border: 1px solid color-mix(in srgb, var(--c) 35%, transparent);
    background: color-mix(in srgb, var(--c) 14%, transparent);
    color: var(--c);
    font-size: 13px;
    font-weight: 600;
  }
  .k-pill:not(.lit) .pill {
    color: var(--muted);
    border-color: var(--line-strong);
    background: var(--surface-2);
  }
  .unknown .pill {
    border-style: dashed;
    font-style: italic;
  }
  .dot {
    width: 7px;
    height: 7px;
    border-radius: 999px;
    background: currentColor;
  }

  /* Tile: the whole card takes the state colour */
  .k-tile.lit {
    background: color-mix(in srgb, var(--c) 13%, var(--surface));
    border-color: color-mix(in srgb, var(--c) 40%, transparent);
  }
  .k-tile.unknown {
    border-style: dashed;
  }
  .badge {
    display: grid;
    flex-shrink: 0;
    place-items: center;
    width: 42px;
    height: 42px;
    border-radius: var(--r-12);
    background: color-mix(in srgb, var(--c) 18%, transparent);
    color: var(--c);
  }
  .k-tile:not(.lit) .badge {
    background: var(--surface-3);
    color: var(--muted);
  }
  .big {
    font-size: 22px;
    line-height: 1.15;
  }

  /* Blink: alarms catch the eye; reduced motion keeps a steady glow */
  @media (prefers-reduced-motion: no-preference) {
    .blink .led,
    .blink .dot,
    .blink .badge {
      animation: blink 1.1s ease-in-out infinite;
    }
    .k-tile.blink {
      animation: tile-blink 1.1s ease-in-out infinite;
    }
  }
  @keyframes blink {
    50% {
      opacity: 0.25;
    }
  }
  @keyframes tile-blink {
    50% {
      background: var(--surface);
    }
  }
</style>

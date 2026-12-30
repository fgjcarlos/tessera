<script>
  import { emit } from '../lib/store.svelte.js';
  import Icon from '../lib/Icon.svelte';
  import { t } from '../lib/i18n.js';

  let { w } = $props();
  const p = $derived(w.props);

  // Pre-0.1 values (primary/secondary/danger) map onto variant + color.
  const legacy = { primary: ['solid', 'accent'], secondary: ['outline', 'neutral'], danger: ['soft', 'danger'] };
  const variant = $derived(legacy[p.variant]?.[0] ?? p.variant ?? 'solid');
  const color = $derived(legacy[p.variant]?.[1] ?? p.color ?? 'accent');
  const size = $derived(p.size ?? 'md');
  const iconOnly = $derived(!p.label && (p.icon || p.iconRight));

  const palette = {
    accent: ['var(--accent)', 'var(--accent-fg)'],
    neutral: ['var(--fg)', 'var(--bg)'],
    success: ['var(--ok)', 'var(--ok-fg)'],
    warning: ['var(--warn)', 'var(--warn-fg)'],
    danger: ['var(--alarm)', 'var(--alarm-fg)'],
  };
  const iconSize = { sm: 15, md: 16, lg: 18, xl: 20 };

  let confirming = $state(false);
  let sent = $state(false);
  let timer;

  function fire() {
    emit(w.id, 'click');
    sent = true;
    setTimeout(() => (sent = false), 600);
  }
  function click() {
    if (p.confirm) {
      confirming = true;
      clearTimeout(timer);
      timer = setTimeout(() => (confirming = false), 5000);
    } else fire();
  }
</script>

<div class="flex h-full items-center {p.fullWidth === false ? 'justify-center' : ''}">
  {#if confirming && !p.disabled}
    <div class="flex w-full flex-col gap-(--gap)">
      <p class="truncate text-center text-[13px] text-muted">{p.confirm}</p>
      <div class="grid grid-cols-2 gap-(--gap)">
        <button class="btn v-outline s-sm" style:--c="var(--fg)" onclick={() => (confirming = false)}>
          {t('Cancel')}
        </button>
        <button
          class="btn v-solid s-sm"
          style:--c={palette[color]?.[0]}
          style:--c-fg={palette[color]?.[1]}
          onclick={() => {
            confirming = false;
            fire();
          }}
        >
          {t('Confirm')}
        </button>
      </div>
    </div>
  {:else}
    <button
      onclick={click}
      disabled={p.disabled || p.loading}
      aria-busy={p.loading || undefined}
      aria-label={iconOnly ? p.icon || p.iconRight : undefined}
      title={iconOnly ? p.icon || p.iconRight : undefined}
      class="btn v-{variant} s-{size}"
      class:w-full={p.fullWidth !== false && !iconOnly}
      class:icon-only={iconOnly}
      class:sent
      style:--c={palette[color]?.[0] ?? palette.accent[0]}
      style:--c-fg={palette[color]?.[1] ?? palette.accent[1]}
    >
      {#if p.loading}
        <svg
          class="spin shrink-0"
          width={iconSize[size]}
          height={iconSize[size]}
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          stroke-width="2.5"
          stroke-linecap="round"
          aria-hidden="true"
        >
          <path d="M21 12a9 9 0 1 1-6.2-8.56" />
        </svg>
      {:else if p.icon}
        <Icon name={p.icon} size={iconSize[size]} />
      {/if}
      {#if p.label}<span class="truncate" data-inline="label">{p.label}</span>{/if}
      {#if p.iconRight && !p.loading}<Icon name={p.iconRight} size={iconSize[size]} />{/if}
    </button>
  {/if}
</div>

<style>
  .btn {
    position: relative;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 0.5rem;
    min-width: 0;
    font-weight: 550;
    letter-spacing: -0.01em;
    white-space: nowrap;
    border: 1px solid transparent;
    cursor: pointer;
    user-select: none;
    transition:
      background-color 0.15s,
      border-color 0.15s,
      color 0.15s,
      box-shadow 0.15s,
      transform 0.1s,
      filter 0.15s;
  }
  .btn:active:not(:disabled) {
    transform: scale(0.97);
  }
  .btn:disabled {
    opacity: 0.45;
    cursor: not-allowed;
  }
  .btn[aria-busy='true'] {
    opacity: 0.8;
    cursor: progress;
  }

  /* sizes */
  .s-sm {
    height: calc(2rem * var(--ctl-k));
    padding: 0 0.75rem;
    font-size: 13px;
    border-radius: var(--r-8);
    gap: 0.375rem;
  }
  .s-md {
    height: calc(2.5rem * var(--ctl-k));
    padding: 0 1rem;
    font-size: 14px;
    border-radius: var(--r-10);
  }
  .s-lg {
    height: calc(3rem * var(--ctl-k));
    padding: 0 1.25rem;
    font-size: 15px;
    border-radius: var(--r-12);
  }
  .s-xl {
    height: calc(3.5rem * var(--ctl-k));
    padding: 0 1.5rem;
    font-size: 16px;
    border-radius: var(--r-14);
    gap: 0.625rem;
  }
  .icon-only {
    padding: 0;
    aspect-ratio: 1;
  }

  /* variants: every style derives from --c (base color) and --c-fg */
  .v-solid {
    background: var(--c);
    color: var(--c-fg);
    box-shadow:
      inset 0 1px 0 rgb(255 255 255 / 0.18),
      0 1px 2px rgb(0 0 0 / 0.25);
  }
  .v-solid:hover:not(:disabled) {
    filter: brightness(1.08);
  }
  .v-soft {
    background: color-mix(in srgb, var(--c) 13%, transparent);
    color: var(--c);
  }
  .v-soft:hover:not(:disabled) {
    background: color-mix(in srgb, var(--c) 20%, transparent);
  }
  .v-outline {
    border-color: color-mix(in srgb, var(--c) 35%, transparent);
    color: var(--c);
  }
  .v-outline:hover:not(:disabled) {
    background: color-mix(in srgb, var(--c) 8%, transparent);
    border-color: color-mix(in srgb, var(--c) 55%, transparent);
  }
  .v-ghost {
    color: var(--c);
  }
  .v-ghost:hover:not(:disabled) {
    background: color-mix(in srgb, var(--c) 10%, transparent);
  }

  /* feedback ring after an event is sent */
  .btn::after {
    content: '';
    position: absolute;
    inset: -1px;
    border-radius: inherit;
    box-shadow: 0 0 0 0 color-mix(in srgb, var(--c) 45%, transparent);
    pointer-events: none;
  }
  .sent::after {
    animation: ring 0.6s ease-out;
  }
  @keyframes ring {
    to {
      box-shadow: 0 0 0 7px transparent;
    }
  }

  .spin {
    animation: spin 0.8s linear infinite;
  }
  @keyframes spin {
    to {
      transform: rotate(360deg);
    }
  }
</style>

<script>
  import { emit } from '../lib/store.svelte.js';
  import { normalizeOptions, sameValue } from '../lib/options.js';
  import Icon from '../lib/Icon.svelte';
  import { echoGuard } from './echo.svelte.js';
  import { t } from '../lib/i18n.js';

  let { w } = $props();
  const p = $derived(w.props);
  const options = $derived(normalizeOptions(p.options));
  const vertical = $derived(p.orientation === 'vertical');
  const echo = echoGuard(() => w.state?.value, sameValue);
  const value = $derived(echo.show(w.state?.value ?? null));
  const selected = $derived(options.findIndex((o) => sameValue(o.value, value)));
  const uid = `sg-${w.id}`;
  let group = $state();

  function choose(o) {
    if (p.disabled || sameValue(o.value, value)) return;
    echo.sent(o.value);
    emit(w.id, 'change', o.value);
  }

  // Radio group keys: arrows move the selection (and send it), like native radios.
  function onKey(ev) {
    const n = options.length;
    const k = ev.key;
    if (!n) return;
    const back = k === 'ArrowLeft' || k === 'ArrowUp';
    const next = k === 'ArrowRight' || k === 'ArrowDown';
    let i;
    if (back || next) i = ((selected < 0 ? 0 : selected) + (next ? 1 : -1) + n) % n;
    else if (k === 'Home') i = 0;
    else if (k === 'End') i = n - 1;
    else return;
    ev.preventDefault();
    choose(options[i]);
    group?.querySelectorAll('button')[i]?.focus();
  }
</script>

<div
  class="tile flex h-full flex-col justify-center gap-(--gap) px-(--pad-lg)"
  style:padding-block={vertical ? 'var(--pad-lg)' : null}
  class:opacity-50={p.disabled}
>
  {#if p.label || p.icon}
    <div class="flex items-center gap-2">
      {#if p.icon}<Icon name={p.icon} size={15} class="-mr-0.5 shrink-0 text-muted" />{/if}
      <span class="truncate text-[13px] font-medium text-muted" id="{uid}-label" data-inline="label">{p.label}</span>
    </div>
  {/if}
  <div
    bind:this={group}
    class="seg"
    class:vertical
    role="radiogroup"
    aria-labelledby={p.label ? `${uid}-label` : undefined}
    aria-label={p.label ? undefined : t('Options')}
    aria-orientation={vertical ? 'vertical' : 'horizontal'}
    tabindex="-1"
    onkeydown={onKey}
  >
    {#each options as o, i (i)}
      {@const on = i === selected}
      <button
        role="radio"
        aria-checked={on}
        tabindex={on || (selected < 0 && i === 0) ? 0 : -1}
        disabled={p.disabled}
        class:on
        onclick={() => choose(o)}
      >
        <span class="lbl">{o.label}</span>
      </button>
    {:else}
      <span class="none">{t('No options')}</span>
    {/each}
  </div>
</div>

<style>
  .seg {
    display: flex;
    gap: 3px;
    padding: 3px;
    border-radius: var(--r-9);
    border: 1px solid var(--line-strong);
    background: var(--surface-2);
    outline: none;
  }
  .seg.vertical {
    flex-direction: column;
    flex: 1;
    min-height: 0;
  }
  button {
    flex: 1 1 0;
    min-width: 0;
    min-height: calc(var(--ctl-h) - 8px);
    padding: 0 8px;
    border-radius: var(--r-7);
    color: var(--muted);
    font-size: 14px;
    font-weight: 550;
    transition:
      background-color 0.15s,
      color 0.15s;
  }
  button:hover:not(:disabled):not(.on) {
    background: var(--surface-3);
    color: var(--fg);
  }
  button.on {
    background: var(--accent);
    color: var(--accent-fg);
  }
  button:focus-visible {
    outline: none;
    box-shadow: 0 0 0 3px var(--accent-soft);
  }
  button:disabled {
    cursor: not-allowed;
  }
  .lbl {
    display: block;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .none {
    padding: 6px 8px;
    color: var(--faint);
    font-size: 13.5px;
  }
</style>

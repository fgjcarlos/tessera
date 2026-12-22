<script>
  import { tick } from 'svelte';
  import { emit } from '../lib/store.svelte.js';
  import { normalizeOptions, sameValue, filterOptions } from '../lib/options.js';
  import Icon from '../lib/Icon.svelte';
  import { portal } from '../lib/portal.js';
  import { echoGuard } from './echo.svelte.js';
  import { t } from '../lib/i18n.js';

  let { w } = $props();
  const p = $derived(w.props);
  const options = $derived(normalizeOptions(p.options));
  const echo = echoGuard(() => w.state?.value);
  const value = $derived(echo.show(w.state?.value ?? null));
  const current = $derived(options.find((o) => sameValue(o.value, value)));
  const searchable = $derived(options.length > 8);
  const uid = `dd-${w.id}`;

  let open = $state(false);
  let query = $state('');
  let active = $state(0);
  let trigger = $state();
  let list = $state();
  let search = $state();
  let pos = $state({ top: 0, left: 0, width: 0, up: false, max: 280 });

  const shown = $derived(filterOptions(options, query));

  // The list renders on <body>: tiles clip overflow, and transformed ancestors
  // (builder drag, docs frames) would offset a fixed popover.

  function place() {
    const r = trigger.getBoundingClientRect();
    const below = innerHeight - r.bottom - 12;
    const above = r.top - 12;
    const up = below < 220 && above > below;
    pos = {
      left: Math.max(8, Math.min(r.left, innerWidth - Math.max(r.width, 200) - 8)),
      width: Math.max(r.width, 200),
      top: up ? r.top - 6 : r.bottom + 6,
      up,
      max: Math.min(320, up ? above : below),
    };
  }

  async function show() {
    if (p.disabled || !options.length) return;
    place();
    query = '';
    active = Math.max(
      0,
      options.findIndex((o) => sameValue(o.value, value)),
    );
    open = true;
    await tick();
    (search ?? list)?.focus();
    scrollActive();
  }

  function close(refocus = true) {
    open = false;
    if (refocus) trigger?.focus();
  }

  function choose(o) {
    close();
    if (sameValue(o.value, value)) return;
    echo.sent(o.value);
    emit(w.id, 'change', o.value);
  }

  async function scrollActive() {
    await tick();
    list?.querySelector(`#${uid}-${active}`)?.scrollIntoView({ block: 'nearest' });
  }

  function onKey(e) {
    const n = shown.length;
    if (e.key === 'ArrowDown') active = n ? (active + 1) % n : 0;
    else if (e.key === 'ArrowUp') active = n ? (active - 1 + n) % n : 0;
    else if (e.key === 'Home') active = 0;
    else if (e.key === 'End') active = Math.max(0, n - 1);
    else if (e.key === 'Enter' || (e.key === ' ' && e.currentTarget !== search)) {
      if (shown[active]) choose(shown[active]);
    } else if (e.key === 'Escape') close();
    else if (e.key === 'Tab') close(false);
    else return;
    e.preventDefault();
    e.stopPropagation();
    scrollActive();
  }

  function onTriggerKey(e) {
    if (['ArrowDown', 'ArrowUp', 'Enter', ' '].includes(e.key)) {
      e.preventDefault();
      show();
    }
  }

  function outside(e) {
    if (!open || trigger?.contains(e.target) || list?.parentElement?.contains(e.target)) return;
    close(false);
  }
</script>

<svelte:window
  onpointerdown={outside}
  onresize={() => open && place()}
  onscrollcapture={(e) => open && !list?.parentElement?.contains(e.target) && close(false)}
/>

<div class="tile flex h-full flex-col justify-center gap-(--gap) px-(--pad-lg)" class:opacity-50={p.disabled}>
  <div class="flex items-center gap-2">
    {#if p.icon}<Icon name={p.icon} size={15} class="-mr-0.5 shrink-0 text-muted" />{/if}
    <span class="truncate text-[13px] font-medium text-muted" id="{uid}-label" data-inline="label">{p.label}</span>
  </div>
  <button
    bind:this={trigger}
    class="trigger"
    class:open
    disabled={p.disabled || !options.length}
    aria-haspopup="listbox"
    aria-expanded={open}
    aria-controls={open ? `${uid}-list` : undefined}
    aria-labelledby="{uid}-label {uid}-value"
    onclick={() => (open ? close() : show())}
    onkeydown={onTriggerKey}
  >
    <span id="{uid}-value" class="val" class:empty={!current && value === null}>
      {#if current}{current.label}{:else if value !== null}{String(value)}{:else}{p.placeholder ||
          t(options.length ? 'Select…' : 'No options')}{/if}
    </span>
    <Icon name="chevron-down" size={16} class="chev shrink-0" />
  </button>
</div>

{#if open}
  <div
    use:portal
    class="dd-pop"
    class:up={pos.up}
    style:left="{pos.left}px"
    style:top="{pos.top}px"
    style:width="{pos.width}px"
  >
    {#if searchable}
      <div class="dd-search">
        <Icon name="search" size={14} />
        <input
          bind:this={search}
          bind:value={query}
          oninput={() => (active = 0)}
          onkeydown={onKey}
          placeholder={t('Search {n} options…', { n: options.length })}
          aria-label={t('Search options')}
          aria-controls="{uid}-list"
          aria-activedescendant={shown[active] ? `${uid}-${active}` : undefined}
        />
      </div>
    {/if}
    <ul
      bind:this={list}
      id="{uid}-list"
      role="listbox"
      tabindex="-1"
      aria-labelledby="{uid}-label"
      aria-activedescendant={shown[active] ? `${uid}-${active}` : undefined}
      onkeydown={onKey}
      style:max-height="{pos.max - (searchable ? 44 : 0)}px"
    >
      {#each shown as o, i (i)}
        {@const sel = sameValue(o.value, value)}
        <!-- keyboard handled on the listbox (aria-activedescendant) -->
        <!-- svelte-ignore a11y_click_events_have_key_events -->
        <li
          id="{uid}-{i}"
          role="option"
          aria-selected={sel}
          class:active={i === active}
          class:sel
          onpointermove={() => (active = i)}
          onclick={() => choose(o)}
        >
          <span class="lbl">{o.label}</span>
          {#if sel}<Icon name="check" size={15} class="shrink-0" />{/if}
        </li>
      {:else}
        <li class="none" role="presentation">{t('No options match “{query}”', { query })}</li>
      {/each}
    </ul>
  </div>
{/if}

<style>
  .trigger {
    display: flex;
    align-items: center;
    gap: 8px;
    width: 100%;
    height: var(--ctl-h);
    padding: 0 10px 0 12px;
    border-radius: var(--r-9);
    border: 1px solid var(--line-strong);
    background: var(--surface-2);
    color: var(--fg);
    font-size: 14.5px;
    font-weight: 550;
    text-align: left;
    transition:
      border-color 0.15s,
      box-shadow 0.15s;
  }
  .trigger:hover:not(:disabled) {
    border-color: color-mix(in srgb, var(--accent) 45%, var(--line-strong));
  }
  .trigger:focus-visible,
  .trigger.open {
    outline: none;
    border-color: var(--accent);
    box-shadow: 0 0 0 3px var(--accent-soft);
  }
  .trigger:disabled {
    cursor: not-allowed;
  }
  .trigger :global(.chev) {
    color: var(--muted);
    transition: transform 0.15s;
  }
  .trigger.open :global(.chev) {
    transform: rotate(180deg);
  }
  .val {
    flex: 1;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .val.empty {
    color: var(--faint);
    font-weight: 450;
  }

  .dd-pop {
    position: fixed;
    z-index: 100;
    overflow: hidden;
    border-radius: var(--r-11);
    border: 1px solid var(--line-strong);
    background: var(--surface);
    color: var(--fg);
    font-family: var(--font-sans, inherit);
    box-shadow: 0 18px 40px -12px rgb(0 0 0 / 0.45);
    animation: dd-in 0.12s ease-out;
  }
  .dd-pop.up {
    transform: translateY(-100%);
    animation-name: dd-in-up;
  }
  @keyframes dd-in {
    from {
      opacity: 0;
      transform: translateY(-4px);
    }
  }
  @keyframes dd-in-up {
    from {
      opacity: 0;
      transform: translateY(calc(-100% + 4px));
    }
  }
  .dd-search {
    display: flex;
    align-items: center;
    gap: 8px;
    height: calc(44px * var(--ctl-k));
    padding: 0 12px;
    border-bottom: 1px solid var(--line);
    color: var(--faint);
  }
  .dd-search input {
    flex: 1;
    min-width: 0;
    height: 100%;
    border: 0;
    background: transparent;
    color: var(--fg);
    font: inherit;
    font-size: 13.5px;
  }
  .dd-search input:focus {
    outline: none;
  }
  ul {
    margin: 0;
    padding: 4px;
    overflow-y: auto;
    list-style: none;
    outline: none;
  }
  li {
    display: flex;
    align-items: center;
    gap: 8px;
    min-height: calc(36px * var(--ctl-k));
    padding: 6px 10px;
    border-radius: var(--r-7);
    font-size: 14px;
    cursor: pointer;
  }
  li.active {
    background: var(--surface-3);
  }
  li.sel {
    color: var(--accent);
    font-weight: 600;
  }
  .lbl {
    flex: 1;
    min-width: 0;
    overflow-wrap: anywhere;
  }
  li.none {
    color: var(--faint);
    cursor: default;
  }
</style>

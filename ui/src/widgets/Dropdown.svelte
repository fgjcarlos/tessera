<script>
  import { tick, untrack } from 'svelte';
  import { emit } from '../lib/store.svelte.js';
  import { asList, normalizeOptions, pickMany, sameValue, filterOptions } from '../lib/options.js';
  import Icon from '../lib/Icon.svelte';
  import { portal } from '../lib/portal.js';
  import { echoGuard } from './echo.svelte.js';
  import { t } from '../lib/i18n.js';

  let { w } = $props();
  const p = $derived(w.props);
  const options = $derived(normalizeOptions(p.options));
  // #457: several options at once. What is ticked is a draft until the list closes, and goes as one array.
  const multi = $derived(p.multiple === true);
  const echo = echoGuard(
    () => w.state?.value,
    (a, b) => a === b || JSON.stringify(a) === JSON.stringify(b),
  );
  const value = $derived(echo.show(w.state?.value ?? null));
  const current = $derived(options.find((o) => sameValue(o.value, value)));
  const searchable = $derived(options.length > 8);
  const uid = `dd-${w.id}`;

  let before = []; // the selection when the list opened
  let draft = $state.raw([]);
  let open = $state(false);
  let query = $state('');
  let active = $state(0);
  let trigger = $state();
  let list = $state();
  let search = $state();
  let pos = $state({ top: 0, left: 0, width: 0, up: false, max: 280 });

  const picked = $derived(!multi ? [] : open ? draft : asList(value));
  const isPicked = (v, list = picked) => list.some((x) => sameValue(x, v));
  const changed = $derived(
    open && multi && (draft.length !== before.length || draft.some((v) => !isPicked(v, before))),
  );
  // in the order of the list; a value of the flow that is not in it goes last, as it is
  const labels = $derived(
    !multi
      ? current
        ? [current.label]
        : []
      : [
          ...options.filter((o) => isPicked(o.value)).map((o) => o.label),
          ...picked.filter((v) => !options.some((o) => sameValue(o.value, v))).map(String),
        ],
  );
  const shown = $derived(filterOptions(options, query));

  // The list renders on <body>: tiles clip overflow, and transformed ancestors
  // (builder drag, docs frames) would offset a fixed popover.

  function place() {
    const r = trigger.getBoundingClientRect();
    const below = innerHeight - r.bottom - 12;
    const above = r.top - 12;
    const wide = Math.max(r.width, multi ? 250 : 200);
    const up = below < 220 && above > below;
    pos = {
      left: Math.max(8, Math.min(r.left, innerWidth - wide - 8)),
      width: wide,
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
      options.findIndex((o) => (multi ? isPicked(o.value) : sameValue(o.value, value))),
    );
    before = draft = [...asList(value)];
    open = true;
    await tick();
    (search ?? list)?.focus();
    scrollActive();
  }

  $effect(() => {
    if (multi && p.disabled) untrack(() => close(false, false)); // the flow locked it: what was ticked is not sent
  });

  function close(refocus = true, send = true) {
    if (!open) return;
    const values = send && changed ? pickMany(options, draft).values : null;
    open = false;
    if (values) {
      echo.sent(values);
      emit(w.id, 'change', values);
    }
    if (refocus) trigger?.focus();
  }

  function choose(o) {
    if (multi) {
      draft = isPicked(o.value) ? draft.filter((v) => !sameValue(v, o.value)) : [...draft, o.value];
      return;
    }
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
    } else if (e.key === 'Escape') close(true, false);
    else if (e.key === 'Tab') close(multi);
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

  const keepFocus = (e) => e.preventDefault(); // the keys stay with the list

  function outside(e) {
    if (!open || trigger?.contains(e.target) || list?.parentElement?.contains(e.target)) return;
    close(false);
  }
</script>

<svelte:window
  onpointerdown={outside}
  onresize={() => open && place()}
  onscrollcapture={(e) => {
    if (!open || list?.parentElement?.contains(e.target)) return;
    // half a selection must not go because the page moved
    if (multi) place();
    else close(false);
  }}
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
    data-unsent={changed || undefined}
    onclick={() => (open ? close() : show())}
    onkeydown={onTriggerKey}
  >
    <span
      id="{uid}-value"
      class="val"
      class:empty={multi ? !labels.length : !current && value === null}
      title={labels.length > 1 ? labels.join(', ') : undefined}
    >
      {#if labels.length}{labels.join(', ')}{:else if multi}{p.placeholder ||
          t(options.length ? 'Select…' : 'No options')}{:else if value !== null}{String(value)}{:else}{p.placeholder ||
          t(options.length ? 'Select…' : 'No options')}{/if}
    </span>
    {#if labels.length > 1}<span class="count" data-n={labels.length}></span>{/if}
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
      aria-multiselectable={multi || undefined}
      aria-labelledby="{uid}-label"
      aria-activedescendant={shown[active] ? `${uid}-${active}` : undefined}
      onkeydown={onKey}
      style:max-height="{pos.max - (searchable ? 44 : 0) - (multi ? 48 : 0)}px"
    >
      {#each shown as o, i (i)}
        {@const sel = multi ? isPicked(o.value) : sameValue(o.value, value)}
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
          {#if multi}<span class="tick" class:on={sel}>
              {#if sel}<Icon name="check" size={12} />{/if}
            </span>{/if}
          <span class="lbl">{o.label}</span>
          {#if sel && !multi}<Icon name="check" size={15} class="shrink-0" />{/if}
        </li>
      {:else}
        <li class="none" role="presentation">{t('No options match “{query}”', { query })}</li>
      {/each}
    </ul>
    {#if multi}
      <!-- by keyboard: Tab is Done, Escape leaves the selection as it was -->
      <div class="dd-foot">
        <span aria-live="polite">{t('{n} selected', { n: draft.length })}</span>
        <button tabindex="-1" onmousedown={keepFocus} onclick={() => (draft = [])} disabled={!draft.length}>
          {t('Clear')}
        </button>
        <button class="done" tabindex="-1" onmousedown={keepFocus} onclick={() => close()}>{t('Done')}</button>
      </div>
    {/if}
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

  .count::before {
    content: attr(data-n); /* not text: the name of the button already says which ones */
  }
  .count {
    flex-shrink: 0;
    min-width: 20px;
    padding: 0 6px;
    border-radius: 999px;
    background: var(--accent-soft);
    color: var(--accent);
    font-size: 12px;
    font-weight: 600;
    line-height: 20px;
    text-align: center;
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
  .tick {
    display: grid;
    flex-shrink: 0;
    place-items: center;
    width: 18px;
    height: 18px;
    border: 1.5px solid var(--faint);
    border-radius: var(--r-5);
    color: var(--accent-fg);
  }
  .tick.on {
    border-color: var(--accent);
    background: var(--accent);
  }
  .dd-foot {
    display: flex;
    align-items: center;
    gap: 4px;
    height: 48px;
    padding: 0 6px 0 12px;
    border-top: 1px solid var(--line);
    font-size: 13px;
  }
  .dd-foot span {
    flex: 1;
    white-space: nowrap;
    color: var(--muted);
  }
  .dd-foot button {
    height: 36px;
    padding: 0 12px;
    border-radius: var(--r-7);
    color: var(--fg);
    font-weight: 550;
  }
  .dd-foot button:hover:not(:disabled) {
    background: var(--surface-3);
  }
  .dd-foot button:disabled {
    opacity: 0.45;
  }
  .dd-foot .done {
    color: var(--accent);
  }
  li.none {
    color: var(--faint);
    cursor: default;
  }
</style>

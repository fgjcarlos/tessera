<script>
  // #196: the builder toolbar's "More" menu. It holds the residents (Revert, pages, help) and whatever
  // the bar's rung demoted, with the same shortcuts. role=menu / menuitemradio follows the builder's
  // context menu (ContextMenu.svelte): a window-capture keydown shields the toolbar's shortcuts while
  // it is open, Esc and Tab close it, and the focus goes back to the More button.
  //
  // Every entry carries an id the toolbar maps to an action; this component owns nothing but the menu.
  import '../builder/menu.css';
  import { EDGE, focusAt, menuKey, placeSub, shown } from '../builder/menu.js';
  import { tick } from 'svelte';
  import { t } from '../lib/i18n.js';

  let { sections = [], anchor, keyboard = false, onpick, onclose } = $props();

  let sub = $state(null); // key of the entry whose submenu is open

  const key = (s, i) => `${s}-${i}`;
  // Submenu entries come from data (pages, devices, Live/Sample): two pages may share a title, so the
  // identity is the entry's own id, never its label.
  const subKey = (c) => `${c.id}:${c.pageId ?? c.device ?? String(c.on ?? '')}`;

  /** Opens upward from the More button, right-aligned to the bar, clamped inside the viewport. */
  function place(node) {
    const { clientWidth: w, clientHeight: h } = document.documentElement;
    const a = anchor?.getBoundingClientRect?.() ?? { top: h, bottom: h, right: w };
    const r = node.getBoundingClientRect();
    node.style.left = `${Math.max(EDGE, Math.min(a.right - r.width, w - r.width - EDGE))}px`;
    const above = a.top - r.height - EDGE; // the bar floats 20px from the bottom: open over the page
    const top = above >= EDGE ? above : Math.min(a.bottom + EDGE, h - r.height - EDGE);
    node.style.top = `${Math.max(EDGE, top)}px`;
    if (keyboard) focusAt(node, 0);
    else node.focus({ preventScroll: true });
  }

  async function openSub(el, focus) {
    sub = el.dataset.key;
    if (!focus) return;
    await tick();
    focusAt(el.nextElementSibling, 0);
  }

  function choose(item, el) {
    if (item.disabled) return;
    if (item.sub) return openSub(el, false); // a submenu is a disclosure, not an action
    sub = null;
    onpick?.(item);
  }

  function onKey(e) {
    // Open: the menu takes every key, so the toolbar's shortcuts cannot fire behind it.
    e.stopPropagation();
    if (e.key === 'Tab') return (e.preventDefault(), onclose?.(true));
    menuKey(e, {
      root: document.querySelector('.more-menu:not(.more-sub)'),
      openSub: (el) => openSub(el, true),
      closeSub: () => (sub = null),
      close: () => onclose?.(true),
    });
  }

  const onDown = (e) => !e.target?.closest?.('.more-menu') && onclose?.(false);
  const onScroll = (e) => !e.target?.closest?.('.more-menu') && onclose?.(false);

  // Only a moving pointer follows: one resting where the menu appears must not steal the focus.
  const hover = (e) => {
    if (document.activeElement !== e.currentTarget) e.currentTarget.focus({ preventScroll: true });
  };

  $effect(() => {
    const on = [
      ['keydown', onKey, true],
      ['pointerdown', onDown, true],
      ['scroll', onScroll, true],
      ['resize', () => onclose?.(false), false],
    ];
    for (const [ev, fn, cap] of on) window.addEventListener(ev, fn, cap);
    return () => {
      for (const [ev, fn, cap] of on) window.removeEventListener(ev, fn, cap);
    };
  });
</script>

{#snippet entry(item, si, ii)}
  {#if item.type === 'info'}
    <div class="info" aria-hidden="true">{item.text}</div>
  {:else}
    <button
      type="button"
      role={item.radio ? 'menuitemradio' : 'menuitem'}
      tabindex="-1"
      class="bmenu-item"
      class:danger={item.danger}
      data-key={key(si, ii)}
      aria-checked={item.radio ? String(!!item.checked) : undefined}
      aria-disabled={item.disabled ? 'true' : undefined}
      aria-haspopup={item.sub ? 'menu' : undefined}
      aria-expanded={item.sub ? String(sub === key(si, ii)) : undefined}
      aria-keyshortcuts={item.keys}
      onclick={(e) => choose(item, e.currentTarget)}
      onpointermove={hover}
    >
      <span>{item.label}</span>
      {#if item.sub}
        <span class="bmenu-hint" aria-hidden="true">›</span>
      {:else if item.keys}
        <kbd class="bmenu-hint" aria-hidden="true">{shown(item.keys)}</kbd>
      {/if}
    </button>
    {#if item.sub && sub === key(si, ii)}
      <div class="bmenu more-menu more-sub bui" role="menu" aria-label={item.label} tabindex="-1" use:placeSub>
        {#each item.sub as child (subKey(child))}
          <button
            type="button"
            role={child.checked === undefined ? 'menuitem' : 'menuitemradio'}
            tabindex="-1"
            class="bmenu-item"
            aria-checked={child.checked === undefined ? undefined : String(!!child.checked)}
            onclick={() => {
              sub = null;
              onpick?.(child);
            }}
            onpointermove={hover}
          >
            <span>{child.label}</span>
          </button>
        {/each}
      </div>
    {/if}
  {/if}
{/snippet}

<div class="bmenu more-menu bui" role="menu" aria-label={t('More actions')} tabindex="-1" use:place>
  {#each sections as section, si (section.id)}
    {#if si}<div class="bmenu-sep" role="separator"></div>{/if}
    <div class="label" aria-hidden="true">{section.label}</div>
    {#each section.items as item, ii (ii)}
      {@render entry(item, si, ii)}
    {/each}
  {/each}
</div>

<style>
  .more-menu {
    min-width: 220px;
  }
  .label {
    padding: 6px 10px 2px;
    font-size: 11px;
    font-weight: 600;
    letter-spacing: 0.05em;
    text-transform: uppercase;
    color: var(--faint);
  }
  .label:first-child {
    padding-top: 2px;
  }
  .info {
    padding: 2px 10px 6px;
    font-size: 12px;
    color: var(--faint);
    font-variant-numeric: tabular-nums;
    white-space: nowrap;
  }
  .bmenu-item[aria-checked='true'] span::before {
    content: '✓';
    display: inline-block;
    width: 14px;
    margin-left: -14px;
    color: var(--accent);
  }
</style>

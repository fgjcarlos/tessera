<script>
  // #196: the builder toolbar's "More" menu. It holds the residents (Revert, pages, help) and whatever
  // the bar's rung demoted, with the same shortcuts. role=menu / menuitemradio follows the builder's
  // context menu (ContextMenu.svelte): a window-capture keydown shields the toolbar's shortcuts while
  // it is open, Esc and Tab close it, and the focus goes back to the More button.
  //
  // Every entry carries an id the toolbar maps to an action; this component owns nothing but the menu.
  import { tick } from 'svelte';

  let { sections = [], anchor, keyboard = false, onpick, onclose } = $props();

  const EDGE = 8; // px kept free around the menu
  let sub = $state(null); // key of the entry whose submenu is open

  const ITEM = ':scope > [role="menuitem"], :scope > [role="menuitemradio"]';
  const itemsOf = (list) => [...list.querySelectorAll(ITEM)];
  const focusAt = (list, i) => itemsOf(list).at(i)?.focus({ preventScroll: true });
  const key = (s, i) => `${s}-${i}`;
  // Submenu entries come from data (pages, devices, Live/Sample): two pages may share a title, so the
  // identity is the entry's own id, never its label.
  const subKey = (c) => `${c.id}:${c.pageId ?? c.device ?? String(c.on ?? '')}`;

  const shown = (k) => k.replace('Control', 'Ctrl').replace('Delete', 'Del');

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

  /** A submenu opens beside its entry, on the other side when there is no room, inside the viewport. */
  function placeSub(node) {
    const { clientWidth: w, clientHeight: h } = document.documentElement;
    const a = node.previousElementSibling.getBoundingClientRect();
    const r = node.getBoundingClientRect();
    const left = a.right + r.width + EDGE > w ? a.left - r.width + 4 : a.right - 4;
    node.style.left = `${Math.max(EDGE, left)}px`;
    node.style.top = `${Math.max(EDGE, Math.min(a.top - 6, h - r.height - EDGE))}px`;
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
    const k = e.key;
    const root = document.querySelector('.more-menu:not(.more-sub)');
    const el = document.activeElement?.closest?.('[role="menuitem"], [role="menuitemradio"]');
    const list = (el ?? document.activeElement)?.closest?.('[role="menu"]') ?? root;
    if (!list) return;
    const inSub = list.classList.contains('more-sub');
    const n = itemsOf(list).length;
    const at = el ? itemsOf(list).indexOf(el) : -1;
    const back = () => {
      const parent = list.previousElementSibling; // the entry that opened this submenu
      sub = null;
      parent?.focus?.({ preventScroll: true });
    };
    if (k === 'ArrowDown') focusAt(list, at < 0 ? 0 : (at + 1) % n);
    else if (k === 'ArrowUp') focusAt(list, at < 0 ? -1 : (at - 1 + n) % n);
    else if (k === 'Home') focusAt(list, 0);
    else if (k === 'End') focusAt(list, -1);
    else if (k === 'ArrowRight' && el?.hasAttribute('aria-haspopup') && el.getAttribute('aria-disabled') !== 'true')
      openSub(el, true);
    else if (k === 'ArrowLeft' && inSub) back();
    else if ((k === 'Enter' || k === ' ') && el) {
      if (el.hasAttribute('aria-haspopup') && el.getAttribute('aria-disabled') !== 'true') openSub(el, true);
      else el.click();
    } else if (k === 'Escape' && inSub) back();
    else if (k === 'Escape') onclose?.(true);
    else return;
    e.preventDefault();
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
      class="item"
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
        <span class="hint" aria-hidden="true">›</span>
      {:else if item.keys}
        <kbd class="hint" aria-hidden="true">{shown(item.keys)}</kbd>
      {/if}
    </button>
    {#if item.sub && sub === key(si, ii)}
      <div class="more-menu more-sub bui" role="menu" aria-label={item.label} tabindex="-1" use:placeSub>
        {#each item.sub as child (subKey(child))}
          <button
            type="button"
            role={child.checked === undefined ? 'menuitem' : 'menuitemradio'}
            tabindex="-1"
            class="item"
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

<div class="more-menu bui" role="menu" aria-label="More actions" tabindex="-1" use:place>
  {#each sections as section, si (section.id)}
    {#if si}<div class="sep" role="separator"></div>{/if}
    <div class="label" aria-hidden="true">{section.label}</div>
    {#each section.items as item, ii (ii)}
      {@render entry(item, si, ii)}
    {/each}
  {/each}
</div>

<style>
  .more-menu {
    position: fixed;
    left: 0;
    top: 0;
    z-index: 60;
    min-width: 220px;
    max-height: calc(100dvh - 16px);
    overflow-y: auto;
    padding: 4px;
    border-radius: 12px;
    background: var(--surface);
    border: 1px solid var(--line-strong);
    box-shadow: 0 18px 44px -10px rgb(0 0 0 / 0.5);
    outline: none;
  }
  .more-sub {
    z-index: 61;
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
  .item {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 24px;
    width: 100%;
    padding: 6px 10px;
    border-radius: 8px;
    font-size: 13px;
    text-align: left;
    white-space: nowrap;
    color: var(--fg);
    cursor: pointer;
  }
  .item:focus {
    outline: none;
    background: var(--surface-3);
  }
  .item:focus-visible {
    outline: 2px solid var(--accent);
    outline-offset: -2px;
  }
  .item.danger {
    color: var(--alarm);
  }
  .item[aria-disabled='true'] {
    color: var(--muted);
    opacity: 0.55;
    cursor: default;
  }
  .item[aria-checked='true'] span::before {
    content: '✓';
    display: inline-block;
    width: 14px;
    margin-left: -14px;
    color: var(--accent);
  }
  .hint {
    font: inherit;
    font-size: 11px;
    color: var(--muted);
  }
  .sep {
    height: 1px;
    margin: 4px 6px;
    background: var(--line);
  }
</style>

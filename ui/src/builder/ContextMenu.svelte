<script>
  // Builder only (#101): the context menu. Right-click on a widget or the empty page, Shift+F10 / the Menu key on the
  // selection. Every entry runs the action the toolbar and the shortcuts already have (same undo steps); the menu
  // adds nothing but opening the Components palette. Entries that don't apply are disabled, not hidden.
  // It lives outside the page frame: the frame contains fixed positioning (container-type).
  import './menu.css';
  import { EDGE, focusAt, menuKey, placeSub, shown } from './menu.js';
  import { tick } from 'svelte';
  import {
    layout,
    geom,
    select,
    duplicate,
    copy,
    paste,
    copyStyle,
    pasteStyle,
    canPaste,
    canPasteStyle,
    requestDelete,
    moveToPage,
    setHidden,
    arrangeRegion,
    lockable,
    ownLocked,
    setLocked,
  } from '../lib/layout.svelte.js';
  import { styleKeys } from '../lib/style.js';
  import { shown as layoutShown } from './preview.svelte.js';
  import { ARRANGE } from './arrange.js';
  import { requestPalette } from './palette-request.svelte.js';
  import { openSynoptic } from './synoptic/request.svelte.js';
  import { t } from '../lib/i18n.js';

  let { page, pages = [], widgets = [] } = $props();

  const byId = $derived(Object.fromEntries(widgets.map((w) => [w.id, w])));

  let menu = $state.raw(null); // { label, items, x, y, first } while open
  let sub = $state(-1); // index of the entry whose submenu is open
  let opener = null; // what had the focus when it opened: Esc gives it back

  // ------------------------------------------------------------ entries
  // { label, keys (aria-keyshortcuts), run, disabled, title, danger, sub: [entries] } or { sep: true }
  function widgetEntries(ids) {
    const desktop = layoutShown() === 'desktop'; // the layouts of a tablet and a phone don't move cells (a landscape tablet shows the desktop one)
    const arrange = !!arrangeRegion(ids) && desktop;
    const hide = (device) => {
      const all = ids.every((id) => geom(byId[id]).hideOn.includes(device));
      const label =
        device === 'phone' ? t(all ? 'Show on phone' : 'Hide on phone') : t(all ? 'Show on tablet' : 'Hide on tablet');
      return { label, run: () => setHidden(ids, device, !all) };
    };
    const others = pages.filter((p) => p.id !== page?.id);
    const locked = ids.every(ownLocked); // locked by its section alone, a widget offers Lock
    const synoptic = ids.length === 1 && byId[ids[0]].type === 'synoptic';
    return [
      ...(synoptic
        ? [
            {
              label: t('Edit synoptic'),
              disabled: !!byId[ids[0]].pending,
              title: byId[ids[0]].pending ? t('Apply the new widget first') : undefined,
              run: () => openSynoptic(ids[0]),
            },
            { sep: true },
          ]
        : []),
      { label: t('Duplicate'), keys: 'Control+D', run: () => duplicate(ids, byId) },
      { label: t('Copy'), keys: 'Control+C', run: () => copy(ids, byId) },
      { label: t('Paste'), keys: 'Control+V', disabled: !canPaste() || !page, run: () => paste(page.id) },
      { sep: true },
      {
        label: t('Copy style'),
        keys: 'Control+Alt+C',
        disabled: !styleKeys(byId[ids[0]].type).length,
        run: () => copyStyle(byId[ids[0]]),
      },
      {
        label: t('Paste style'),
        keys: 'Control+Alt+V',
        disabled: !canPasteStyle(ids, byId),
        run: () => pasteStyle(ids, byId),
      },
      { sep: true },
      {
        label: t('Move to page'),
        disabled: !others.length,
        sub: others.map((p) => ({ label: p.title, run: () => moveToPage(ids, p.id) })),
      },
      {
        label: t('Arrange'),
        disabled: !arrange,
        title: !desktop
          ? t('Switch to Desktop to arrange widgets')
          : ids.length < 2
            ? t('Select two or more widgets')
            : undefined,
        sub: ARRANGE.flatMap((group, i) => [
          ...(i ? [{ sep: true }] : []),
          ...group.map(([, label, run, three]) => ({
            label: t(label),
            disabled: three && ids.length < 3,
            run: () => run(ids),
          })),
        ]),
      },
      { sep: true },
      hide('phone'),
      hide('tablet'),
      { sep: true },
      {
        label: t(locked ? 'Unlock' : 'Lock'),
        disabled: !ids.some(lockable),
        title: !ids.some(lockable) ? t('This widget type has no lock') : undefined,
        run: () => setLocked(ids, !locked),
      },
      {
        label: t('Delete'),
        keys: 'Delete',
        danger: true,
        run: () =>
          requestDelete(
            ids,
            ids.map((id) => byId[id].props?.label || byId[id].type),
          ),
      },
    ];
  }

  const canvasEntries = () => [
    { label: t('Paste'), keys: 'Control+V', disabled: !canPaste() || !page, run: () => paste(page.id) },
    {
      label: t('Add widget…'),
      disabled: layoutShown() !== 'desktop',
      title: layoutShown() !== 'desktop' ? t('Switch to Desktop to add widgets') : undefined,
      run: requestPalette,
    },
    {
      label: t('Select all'),
      keys: 'Control+A',
      disabled: !widgets.length,
      run: () => widgets.forEach((w, i) => select(w.id, i > 0)),
    },
  ];

  // ------------------------------------------------------------ open / close
  function show(x, y, ids, keyboard) {
    opener = document.activeElement;
    sub = -1;
    menu = ids.length
      ? { label: t('Widget menu'), items: widgetEntries(ids), x, y, keyboard }
      : { label: t('Page menu'), items: canvasEntries(), x, y, keyboard };
  }

  function close(restoreFocus = false) {
    menu = null;
    sub = -1;
    if (restoreFocus) opener?.focus?.({ preventScroll: true });
  }

  /** Clamp the menu inside the viewport and give it the focus (the first entry when opened by keyboard). */
  function place(node, m) {
    const { clientWidth: w, clientHeight: h } = document.documentElement;
    const r = node.getBoundingClientRect();
    node.style.left = `${Math.max(EDGE, Math.min(m.x, w - r.width - EDGE))}px`;
    node.style.top = `${Math.max(EDGE, Math.min(m.y, h - r.height - EDGE))}px`;
    if (m.keyboard) focusAt(node, 0);
    else node.focus({ preventScroll: true });
  }

  async function openSub(el, focus) {
    sub = Number(el.dataset.i);
    if (!focus) return;
    await tick();
    focusAt(el.nextElementSibling, 0);
  }

  function activate(it, i, el) {
    if (it.disabled) return;
    if (it.sub) return openSub(el, false);
    close();
    it.run();
  }

  // Only a moving pointer follows: one resting where a keyboard-opened menu appears must not steal the focus.
  function hover(e, it, i, top) {
    if (document.activeElement !== e.currentTarget) e.currentTarget.focus({ preventScroll: true });
    if (top && sub !== i) sub = it.sub && !it.disabled ? i : -1;
  }

  // ------------------------------------------------------------ events
  const EDITING = 'input, textarea, select, [contenteditable="true"]'; // the browser's own menu there

  function onContext(e) {
    const el = e.target;
    if (!(el instanceof Element) || layout.dragging) return;
    if (el.closest('.ctx-menu')) return e.preventDefault();
    if (el.closest(EDITING)) return;
    const cell = el.closest('[data-cell]');
    if (!cell && !el.closest('main')) return; // palette, toolbar, inspector: the browser's
    e.preventDefault();
    if (e.button !== 2 && !e.ctrlKey) return; // opened by the keyboard: onKey does that
    if (cell) {
      const id = cell.dataset.cell;
      if (!byId[id]) return;
      if (!layout.selected.includes(id)) select(id); // inside a multi-selection it stays
    }
    show(e.clientX, e.clientY, cell ? layout.selected.filter((id) => byId[id]) : [], false);
  }

  function onKey(e) {
    if (!menu) {
      if (e.key !== 'ContextMenu' && !(e.key === 'F10' && e.shiftKey)) return;
      if (layout.confirm || layout.inline || layout.dragging || e.target?.closest?.(`${EDITING}, button, a`)) return;
      e.preventDefault();
      const ids = layout.selected.filter((id) => byId[id]);
      const at =
        (ids.length && document.querySelector(`[data-cell="${CSS.escape(ids[0])}"]`)) || document.querySelector('main');
      const r = at?.getBoundingClientRect();
      show((r?.left ?? 0) + 16, (r?.top ?? 0) + 16, ids, true);
      return;
    }
    // open: the menu takes every key (the shortcuts behind it must not fire)
    e.stopPropagation();
    if (e.key === 'Tab') return close();
    if (e.key === 'ContextMenu' || (e.key === 'F10' && e.shiftKey)) return (e.preventDefault(), close(true));
    menuKey(e, {
      root: document.querySelector('.ctx-menu:not(.ctx-sub)'),
      openSub: (el) => openSub(el, true),
      closeSub: () => (sub = -1),
      close: () => close(true),
    });
  }

  const onDown = (e) => menu && !e.target?.closest?.('.ctx-menu') && close();
  const onScroll = (e) => menu && !e.target?.closest?.('.ctx-menu') && close();

  $effect(() => {
    const on = [
      ['contextmenu', onContext, true],
      ['keydown', onKey, true],
      ['pointerdown', onDown, true],
      ['scroll', onScroll, true],
      ['resize', () => close(), false],
      ['blur', () => close(), false],
    ];
    for (const [ev, fn, cap] of on) window.addEventListener(ev, fn, cap);
    return () => {
      for (const [ev, fn, cap] of on) window.removeEventListener(ev, fn, cap);
    };
  });
</script>

{#snippet entries(list, top)}
  {#each list as it, i (i)}
    {#if it.sep}
      <div class="bmenu-sep" role="separator"></div>
    {:else}
      <button
        type="button"
        role="menuitem"
        tabindex="-1"
        class="bmenu-item"
        class:danger={it.danger}
        data-i={i}
        aria-disabled={it.disabled ? 'true' : undefined}
        aria-haspopup={it.sub ? 'menu' : undefined}
        aria-expanded={it.sub ? String(sub === i) : undefined}
        aria-keyshortcuts={it.keys}
        title={it.title}
        onclick={(e) => activate(it, i, e.currentTarget)}
        onpointermove={(e) => hover(e, it, i, top)}
      >
        <span>{it.label}</span>
        {#if it.sub}
          <span class="bmenu-hint" aria-hidden="true">›</span>
        {:else if it.keys}
          <kbd class="bmenu-hint" aria-hidden="true">{shown(it.keys)}</kbd>
        {/if}
      </button>
      {#if it.sub && sub === i}
        <div class="bmenu ctx-menu ctx-sub" role="menu" aria-label={it.label} tabindex="-1" use:placeSub>
          {@render entries(it.sub, false)}
        </div>
      {/if}
    {/if}
  {/each}
{/snippet}

{#key menu}
  {#if menu}
    <div class="bmenu ctx-menu bui" role="menu" aria-label={menu.label} tabindex="-1" use:place={menu}>
      {@render entries(menu.items, true)}
    </div>
  {/if}
{/key}

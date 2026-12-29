<script>
  import { tick } from 'svelte';
  import Icon from '../lib/Icon.svelte';
  import { shown, preview, setDevice, rotate, landscape, DEVICES } from '../builder/preview.svelte.js';
  import { sample, setSample } from '../builder/sample.svelte.js';
  import { instanceOf, pickInstance } from '../builder/instance.svelte.js';
  import DeviceControls from './DeviceControls.svelte';
  import {
    layout,
    changeCount,
    changeSummary,
    undo,
    redo,
    revert,
    apply,
    pageGeom,
    changePage,
    select,
    clearSelection,
    duplicate,
    copy,
    paste,
    copyStyle,
    pasteStyle,
    requestDelete,
    moveToPage,
    nudge,
    startInline,
    arrangeRegion,
    relink,
    noticeAlert,
  } from '../lib/layout.svelte.js';
  import PagesPanel from './PagesPanel.svelte';
  import SettingsDialog from './SettingsDialog.svelte';
  import VersionsDialog from './VersionsDialog.svelte';
  import ScheduleDialog from './ScheduleDialog.svelte';
  import { settings } from '../builder/settings-request.svelte.js';
  import { schedules, openSchedules, closeSchedules } from '../builder/schedule-request.svelte.js';
  import { media } from '../lib/media-request.svelte.js';
  import { versions, openVersions, closeVersions } from '../lib/versions-request.svelte.js';
  import { previewBrand } from '../builder/brand-preview.svelte.js';
  import ContextMenu from '../builder/ContextMenu.svelte';
  import OverflowMenu from './OverflowMenu.svelte';
  import { ARRANGE } from '../builder/arrange.js';
  import { pickProfile, overflowSections, rungIndex } from './toolbar-tiers.js';
  import { t } from '../lib/i18n.js';
  import Rich from './Rich.svelte';

  let { page, pages = [], widgets = [] } = $props();
  previewBrand();
  let panel = $state(null); // 'pages' | 'help' | null (the dashboard settings dialog uses `settings.open`)
  let settingsBtn = $state();
  let pagesBtn = $state();
  let helpBtn = $state();
  let restoreTo = null; // the control a surface opened from the More menu gives the focus back to
  const SURFACES = new Set(['open-pages', 'open-settings', 'open-versions', 'open-schedules', 'help']);
  const selected = $derived(layout.selected.filter((id) => widgets.some((w) => w.id === id)));
  const byId = $derived(Object.fromEntries(widgets.map((w) => [w.id, w])));
  const names = (ids) => ids.map((id) => byId[id]?.props?.label || byId[id]?.type || id);

  const SHORTCUTS = [
    ['Click', 'Select a widget'],
    ['Shift + click', 'Add to / remove from selection'],
    ['Ctrl + A', 'Select every widget on the page'],
    [
      'Enter / double-click',
      'Edit the title in place (a Text: its text; a Button: its caption). Enter saves, Esc cancels',
    ],
    ['Drag', 'Move to any cell; drop on a page link to move it there'],
    ['Arrow keys', 'Move the selected widget by one cell'],
    [
      '2+ widgets selected',
      'Align, distribute and match size (to the first selected) from the bar above the toolbar — or the More menu at narrow widths',
    ],
    ['Corner handle', 'Resize'],
    ['Enter on a component', 'Add it to the page'],
    ['Arrows on a region edge', 'Change its size'],
    [
      'Right-click / Shift + F10',
      'Context menu: the actions above for the widget, or Paste / Add widget / Select all on the page',
    ],
    ['Delete / Backspace', 'Delete selection'],
    ['Ctrl + D', 'Duplicate selection'],
    ['Ctrl + C / Ctrl + V', 'Copy the selection, paste it on this or another page'],
    ['Ctrl + Alt + C / Ctrl + Alt + V', 'Copy the style of the first selected widget, paste it on the selection'],
    ['Ctrl + Z', 'Undo'],
    ['Ctrl + Shift + Z / Ctrl + Y', 'Redo'],
    ['Esc', 'Clear selection / close panels and menus'],
  ];

  // ---------------------------------------------------------------- responsive ladder (#196)
  // The bar's rung keys off the room it has (the panels shift it at ≥1024), measured on a hidden sizer row.
  let rowsEl = $state();
  let sizerEl = $state();
  let moreBtn = $state();
  let overflow = $state(false);
  let moreKeyboard = $state(false); // the More menu was opened by Enter/Space: focus its first entry
  let measured = $state.raw({});
  let avail = $state(0);
  let viewport = $state(0);
  let panels = $state(0); // bumped when the palette/inspector set --edit-left/--edit-right
  let fonts = $state(0);

  const rung = $derived(pickProfile(avail, measured, { selection: selected.length, pages: pages.length }));
  const r = $derived(rungIndex(rung));
  const arrange = $derived(!!arrangeRegion(selected));
  // The align row above the bar (2+ selected): shown only while it fits, else its items go to the menu.
  const alignInBar = $derived(arrange && (measured.align ?? 0) > 0 && measured.align <= avail);
  // The menu's copy of the row enforces the two conditions the row itself does (see alignRow below):
  // an align action needs a selection (two, or three for the distribute/match-size ones) and the
  // desktop preview — on a phone or tablet preview it would edit desktop cells nobody can see.
  const alignMenu = $derived(
    !arrange || alignInBar
      ? []
      : ARRANGE.flatMap((group, group_) =>
          group.map(([, label, , three], index) => ({
            group: group_,
            index,
            label,
            disabled: (!!three && selected.length < 3) || shown() !== 'desktop',
          })),
        ),
  );

  function readAvail() {
    const de = document.documentElement;
    const w = de.clientWidth;
    if (w < 1024) return w - 24; // below 1024 the side panels don't render
    const cs = getComputedStyle(de);
    const px = (v) => parseFloat(v) || 0;
    return Math.max(0, w - 24 - px(cs.getPropertyValue('--edit-left')) - px(cs.getPropertyValue('--edit-right')));
  }

  // The sizer lives in a detached stash: a copy of the bar's chunks in the page would duplicate its
  // text and labels (a second "Apply", a second page list, a second "Dashboard settings"), and which
  // element a test or a screen reader means would stop being obvious. It is attached, measured and
  // detached again in one synchronous step, so nothing can observe it.
  let stash = null;

  function readSizer() {
    const m = {};
    if (!sizerEl) return m;
    stash ??= document.createElement('div');
    document.body.appendChild(sizerEl);
    try {
      for (const el of sizerEl.querySelectorAll('[data-chunk]')) m[el.dataset.chunk] = el.offsetWidth;
    } finally {
      stash.appendChild(sizerEl);
    }
    return m;
  }

  $effect(() => {
    if (!sizerEl) return;
    stash ??= document.createElement('div');
    if (sizerEl.parentNode !== stash) stash.appendChild(sizerEl);
  });

  // Re-measure after anything that changes the bar's content or its room (a tick later: the DOM first).
  $effect(() => {
    void selected.length;
    void pages.length;
    void pages.map((p) => p.title).join('\u0000'); // a rename narrows or widens the page select
    void page?.id;
    void page?.instances;
    void count;
    void preview.device;
    void preview.width;
    void preview.height;
    void sample.on;
    void arrange;
    void viewport;
    void panels;
    void fonts;
    tick().then(() => {
      avail = readAvail();
      measured = readSizer();
    });
  });

  $effect(() => {
    const de = document.documentElement;
    viewport = de.clientWidth;
    const onResize = () => (viewport = de.clientWidth);
    // The palette and the inspector write --edit-left/--edit-right on <html>: no need to touch them.
    const obs = new MutationObserver(() => panels++);
    obs.observe(de, { attributes: true, attributeFilter: ['style'] });
    window.addEventListener('resize', onResize);
    document.fonts?.ready.then(() => fonts++);
    return () => {
      obs.disconnect();
      window.removeEventListener('resize', onResize);
    };
  });

  // ---------------------------------------------------------------- roving tabindex (#196)
  // One Tab stop for the whole toolbar; arrows walk its controls in DOM order, across both rows.
  let active = 0;
  const rowItems = () =>
    rowsEl
      ? [...rowsEl.querySelectorAll('a[href], button, select, input')].filter((el) => !el.disabled && el.offsetParent)
      : [];

  function syncRoving() {
    const items = rowItems();
    if (!items.length) return;
    const focused = items.indexOf(document.activeElement);
    if (focused >= 0) active = focused;
    active = Math.max(0, Math.min(active, items.length - 1));
    items.forEach((el, i) => (el.tabIndex = i === active ? 0 : -1));
  }

  // The rung adds and removes controls: whenever the rows change, one of them owns the Tab stop.
  $effect(() => {
    if (!rowsEl) return;
    let queued = false;
    const obs = new MutationObserver(() => {
      if (queued) return;
      queued = true;
      queueMicrotask(() => {
        queued = false;
        syncRoving();
      });
    });
    obs.observe(rowsEl, { childList: true, subtree: true });
    syncRoving();
    return () => obs.disconnect();
  });

  $effect(() => {
    void rung;
    void selected.length;
    void pages.length;
    void alignInBar;
    void settings.open;
    tick().then(syncRoving);
  });

  function rowsKeys(e) {
    if (!['ArrowRight', 'ArrowLeft', 'Home', 'End'].includes(e.key)) return;
    // A native select or number input keeps its own arrow keys (documented deviation: Tab or click leaves it).
    if (document.activeElement?.matches?.('select, input, textarea')) return;
    const items = rowItems();
    const at = items.indexOf(document.activeElement);
    if (at < 0) return;
    e.preventDefault();
    const next =
      e.key === 'Home'
        ? 0
        : e.key === 'End'
          ? items.length - 1
          : (at + (e.key === 'ArrowRight' ? 1 : -1) + items.length) % items.length;
    active = next;
    items.forEach((el, i) => (el.tabIndex = i === next ? 0 : -1));
    items[next].focus();
  }

  function rowFocus(e) {
    const items = rowItems();
    const at = items.indexOf(e.target);
    if (at < 0) return;
    active = at;
    // A click focuses a control too: move the single Tab stop with it, or Tab would leave from a stale one.
    items.forEach((el, i) => (el.tabIndex = i === at ? 0 : -1));
  }

  const inst = $derived(instanceOf(page)); // #461: whose values the canvas shows

  // ---------------------------------------------------------------- the More menu (#196)
  // Schedules (#296) is a rare action: it has no bar button (it would widen the bar and shift the rungs), only this
  // entry in the Panels section, which it opens when the bar still shows every panel.
  const sections = $derived(
    withSchedules(
      overflowSections(rung, {
        count,
        summary: count ? changeSummary() : t('No changes'),
        canApply: layout.linked && !layout.stale,
        selection: selected.length,
        pages,
        page,
        instance: inst?.id,
        device: preview.device,
        devices: DEVICES,
        landscape: landscape(),
        sample: sample.on,
        canSettings: !!pg,
        align: alignMenu,
      }),
    ),
  );

  function withSchedules(secs) {
    const item = { id: 'open-schedules', label: t('Schedules…') };
    const at = secs.findIndex((sec) => sec.id === 'panels');
    if (at >= 0) return secs.map((sec, i) => (i === at ? { ...sec, items: [...sec.items, item] } : sec));
    const after = secs.findIndex((sec) => sec.id === 'preview') + 1; // Panels sits right after Preview
    return [...secs.slice(0, after), { id: 'panels', label: t('Panels'), items: [item] }, ...secs.slice(after)];
  }

  function closeOverflow(restore = false) {
    overflow = false;
    if (restore) moreBtn?.focus({ preventScroll: true });
  }

  const RUN = {
    revert: () => revert(),
    apply: () => apply(false),
    duplicate: () => duplicate(selected, byId),
    delete: () => requestDelete(selected, names(selected)),
    'goto-page': (it) => (location.hash = `#/${it.path}`),
    'pick-instance': (it) => pickInstance(page, it.instance),
    'move-page': (it) => moveToPage(selected, it.pageId),
    'set-device': (it) => setDevice(it.device),
    'set-sample': (it) => setSample(it.on),
    rotate: () => rotate(),
    'open-pages': () => showPanel('pages'),
    'open-settings': () => showSettings(),
    'open-versions': () => showVersions(),
    'open-schedules': () => showSchedules(),
    view: () => window.open(liveHref, 'tessera-live'),
    help: () => showPanel('help'),
    arrange: (it) => ARRANGE[it.group]?.[it.index]?.[2]?.(selected),
  };

  function pick(item) {
    // The menu entry disappears with the menu in the same update, so hand the focus to the More
    // button (which outlives both) before opening a surface: it is what the surface gives it back to.
    if (SURFACES.has(item.id)) {
      restoreTo = moreBtn;
      moreBtn?.focus({ preventScroll: true });
    }
    overflow = false; // one surface owns the focus: a panel or a dialog opened here closes the menu
    RUN[item.id]?.(item);
  }

  function open(name) {
    panel = panel === name ? null : name;
    settings.open = false;
    closeVersions();
    closeSchedules();
    overflow = false;
  }
  // From the More menu: a surface is opened (never toggled away), and the menu yields to it. The menu
  // itself does not close the settings dialog when it opens: it takes the focus, the dialog stays.
  function showPanel(name) {
    panel = name;
    settings.open = false;
    closeVersions();
    closeSchedules();
    overflow = false;
  }
  function closePanel(name) {
    panel = null;
    const back = restoreTo ?? (name === 'pages' ? pagesBtn : helpBtn);
    restoreTo = null;
    back?.focus({ preventScroll: true });
  }
  function showSettings() {
    settings.open = true;
    panel = null;
    closeVersions();
    closeSchedules();
    overflow = false;
  }
  function showVersions() {
    openVersions();
    settings.open = false;
    panel = null;
    closeSchedules();
    overflow = false;
  }
  function showSchedules() {
    openSchedules();
    settings.open = false;
    panel = null;
    closeVersions();
    overflow = false;
  }
  function toggleSettings() {
    settings.open = !settings.open;
    panel = null;
    closeVersions();
    closeSchedules();
    overflow = false;
  }
  function closeSettings() {
    const inside = document.activeElement?.closest?.('[role="dialog"]');
    settings.open = false;
    if (!inside) return; // focus was elsewhere (a shortcut): leave it there
    // Back to the bar's button — or, when the dialog was opened at a rung that no longer has one
    // (R8+), to the More button that opened it.
    const back = settingsBtn?.isConnected ? settingsBtn : restoreTo;
    restoreTo = null;
    back?.focus({ preventScroll: true });
  }

  function onKey(e) {
    if (media.open || versions.open) return; // these dialogs own the keyboard while they are open
    if (schedules.open) return;
    const el = e.target;
    const typing = el?.closest?.('input, textarea, select, [contenteditable="true"]');
    const mod = e.ctrlKey || e.metaKey;
    if (e.key === 'Escape') {
      if (settings.open || panel) {
        if (settings.open) closeSettings();
        else closePanel(panel);
      } else if (overflow) {
        closeOverflow(true);
      } else clearSelection();
      return;
    }
    if (typing || layout.confirm) return;
    const k = e.key.toLowerCase();
    if (mod && k === 'z' && !e.shiftKey) {
      e.preventDefault();
      undo();
    } else if (mod && ((k === 'z' && e.shiftKey) || k === 'y')) {
      e.preventDefault();
      redo();
    } else if (mod && e.altKey && (e.code === 'KeyC' || e.code === 'KeyV')) {
      // copy / paste style (#103); `e.code` because Alt changes `e.key` on some layouts
      e.preventDefault();
      if (!selected.length) return;
      if (e.code === 'KeyC') copyStyle(byId[selected[0]]);
      else pasteStyle(selected, byId);
    } else if (mod && k === 'd') {
      e.preventDefault();
      if (selected.length) duplicate(selected, byId);
    } else if (mod && k === 'c' && selected.length) {
      e.preventDefault();
      copy(selected, byId);
    } else if (mod && k === 'v') {
      e.preventDefault();
      if (page) paste(page.id);
    } else if (mod && k === 'a') {
      e.preventDefault();
      widgets.forEach((w, i) => select(w.id, i > 0));
    } else if (
      e.key.startsWith('Arrow') &&
      !mod &&
      selected.length === 1 &&
      shown() === 'desktop' &&
      !el?.closest?.('[role="toolbar"]') // the toolbar's arrows navigate it, they don't move a widget
    ) {
      // move the selected widget by one cell (free placement, #73); the tablet and phone previews don't move cells
      e.preventDefault();
      const [dc, dr] = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
      nudge(selected[0], dc, dr);
    } else if (e.key === 'Enter' && !mod && !e.repeat && !el?.closest?.('button, a') && selected.length === 1) {
      // edit the title in place (#100); the double-click does the same, on the text under the pointer
      e.preventDefault();
      if (byId[selected[0]]) startInline(byId[selected[0]]);
    } else if ((e.key === 'Delete' || e.key === 'Backspace') && selected.length) {
      e.preventDefault();
      requestDelete(selected, names(selected));
    }
  }
  const count = $derived(changeCount());
  // The live dashboard (no ?edit) on this page, in its own reused tab.
  const liveHref = $derived(`${location.pathname}#/${page?.path ?? ''}${inst ? `/${inst.id}` : ''}`);
  const liveNote = $derived(
    count
      ? t('Open the live dashboard. Your changes here are not applied yet: Apply & deploy to see them there.')
      : layout.undeployed
        ? t('Open the live dashboard. Applied changes show there once deployed.')
        : t('Open the live dashboard, as viewers see it'),
  );
  const pg = $derived(page ? pageGeom(page) : null);
</script>

<svelte:window onkeydown={onKey} />

<ContextMenu {page} {pages} {widgets} />

<!-- outside the toolbar: its transform would make this dialog's `fixed` relative to the toolbar -->
{#if versions.open}<VersionsDialog />{/if}
{#if schedules.open}<ScheduleDialog />{/if}

<div
  class="toolbar-wrap bui"
  role="region"
  aria-label={t('Builder tools')}
  style:max-width={avail ? `${avail}px` : null}
>
  {#if panel === 'pages'}
    <PagesPanel {pages} {page} onclose={() => closePanel('pages')} />
  {:else if panel === 'help'}
    <div class="help" role="dialog" aria-label={t('Keyboard shortcuts')}>
      <p class="section">{t('Shortcuts')}</p>
      <dl>
        {#each SHORTCUTS as [k, v] (k)}
          <dt><kbd>{t(k)}</kbd></dt>
          <dd>{t(v)}</dd>
        {/each}
      </dl>
    </div>
  {/if}

  {#if settings.open && page}
    <SettingsDialog {page} onclose={closeSettings} />
  {/if}

  {#if layout.stale}
    <div class="notice stale" role="alert">
      <Icon name="refresh-cw" size={15} />
      <span>
        <Rich
          text={t(
            'The Node-RED editor is running an older version of Tessera. <b>Reload the editor tab (F5)</b>, then press <b>Reconnect</b>: your changes here are kept.',
          )}
        />
      </span>
      <button class="reconnect" onclick={relink}>{t('Reconnect')}</button>
    </div>
  {:else if layout.notice && layout.notice === noticeAlert.text}
    <div class="notice stale" role="alert"><Icon name="triangle-alert" size={15} /> <span>{layout.notice}</span></div>
  {:else if layout.notice}
    <div class="notice"><Icon name="check" size={15} /> {layout.notice}</div>
  {:else if !layout.linked}
    <div class="notice warn">
      <Icon name="unlink" size={15} />
      <span>
        <Rich text={t('Preview only. Open it from the <b>Tessera</b> tab in the Node-RED editor to save changes.')} />
      </span>
    </div>
  {/if}

  <!-- The sizer: every chunk at every variant, hidden and out of the flow, so the rung is chosen from
       measured widths instead of the viewport (the side panels change the bar's room). -->
  <div class="sizer" aria-hidden="true" inert bind:this={sizerEl}>
    <span class="sz" data-chunk="page">{@render pageTitle(false)}</span>
    <span class="sz" data-chunk="page-narrow">{@render pageTitle(true)}</span>
    <span class="sz" data-chunk="pages">
      <button class="tb" type="button" title={t('Pages')} aria-label={t('Pages')}>
        <Icon name="files" size={16} />
      </button>
    </span>
    <span class="sz" data-chunk="settings">
      <button class="tb text" type="button" title={t('Dashboard settings')} aria-label={t('Dashboard settings')}>
        <Icon name="settings" size={15} /><span>{t('Settings')}</span><Icon name="chevron-up" size={14} class="chev" />
      </button>
    </span>
    <span class="sz" data-chunk="settings-icon">
      <button class="tb text" type="button" title={t('Dashboard settings')} aria-label={t('Dashboard settings')}>
        <Icon name="settings" size={15} /><Icon name="chevron-up" size={14} class="chev" />
      </button>
    </span>
    <span class="sz" data-chunk="versions">
      <button class="tb text" type="button" title={t('Version history')} aria-label={t('Version history')}>
        <Icon name="history" size={16} /><span>{t('Version history')}</span>
      </button>
    </span>
    <span class="sz" data-chunk="versions-icon">
      <button class="tb text icon" type="button" title={t('Version history')} aria-label={t('Version history')}>
        <Icon name="history" size={16} />
      </button>
    </span>
    <span class="sz" data-chunk="device"><DeviceControls /></span>
    <span class="sz" data-chunk="device-compact"><DeviceControls compact /></span>
    <span class="sz" data-chunk="data">{@render dataToggle()}</span>
    <span class="sz" data-chunk="sep"><span class="sep"></span></span>
    <span class="sz" data-chunk="sel-info">
      <span class="selection">{t('{n} selected', { n: selected.length })}</span>
    </span>
    <span class="sz" data-chunk="sel-dup">
      <button class="tb" type="button" title={t('Duplicate (Ctrl+D)')}><Icon name="copy" size={16} /></button>
    </span>
    <span class="sz" data-chunk="sel-move">
      <select class="move-select" aria-label={t('Move selection to page')}>
        <option value="">{t('Move to…')}</option>
        {#each pages.filter((p) => p.id !== page?.id) as p (p.id)}
          <option value={p.id}>{p.title}</option>
        {/each}
      </select>
    </span>
    <span class="sz" data-chunk="sel-del">
      <button class="tb danger" type="button" title={t('Delete (Del)')}><Icon name="trash-2" size={16} /></button>
    </span>
    <span class="sz" data-chunk="undo">
      <button class="tb" type="button" title={t('Undo (Ctrl+Z)')}><Icon name="undo-2" size={16} /></button>
    </span>
    <span class="sz" data-chunk="redo">
      <button class="tb" type="button" title={t('Redo (Ctrl+Shift+Z)')}><Icon name="redo-2" size={16} /></button>
    </span>
    <span class="sz" data-chunk="count">
      <span class="count" class:has={count}>{count ? changeSummary() : t('No changes')}</span>
    </span>
    <span class="sz" data-chunk="apply"><button class="tb text" type="button">{t('Apply')}</button></span>
    <span class="sz" data-chunk="andeploy">
      <button class="tb text primary" type="button"><Icon name="rocket" size={15} /> {t('Apply & deploy')}</button>
    </span>
    <span class="sz" data-chunk="view">
      <a class="tb text live" href={liveHref}><Icon name="external-link" size={15} /> <span>{t('View')}</span></a>
    </span>
    <span class="sz" data-chunk="view-icon">
      <a class="tb text live icon" href={liveHref}><Icon name="external-link" size={15} /></a>
    </span>
    <span class="sz" data-chunk="help">
      <button class="tb" type="button" title={t('Keyboard shortcuts')}><Icon name="circle-help" size={16} /></button>
    </span>
    <span class="sz" data-chunk="more">
      <button class="tb" type="button" title={t('More actions')} aria-label={t('More')}>
        <Icon name="ellipsis" size={16} />
      </button>
    </span>
    {#if arrange}
      <span class="sz" data-chunk="align">{@render alignRow(true)}</span>
    {/if}
  </div>

  <div
    class="rows"
    role="toolbar"
    aria-label={t('Layout editor')}
    data-rung={rung}
    onkeydown={rowsKeys}
    onfocusin={rowFocus}
    bind:this={rowsEl}
  >
    {#if alignInBar}
      {@render alignRow(false)}
    {/if}

    <div class="toolbar">
      {#if r < 10}
        {@render pageTitle(r >= 6)}
      {/if}

      {#if r < 8}
        <button
          class="tb"
          class:open={panel === 'pages'}
          bind:this={pagesBtn}
          onclick={() => open('pages')}
          title={t('Pages')}
        >
          <Icon name="files" size={16} />
        </button>
      {/if}

      {#if r < 8}
        <button
          class="tb text"
          class:open={settings.open}
          bind:this={settingsBtn}
          onclick={toggleSettings}
          title={t('Dashboard settings')}
          aria-label={t('Dashboard settings')}
          aria-expanded={settings.open}
          disabled={!pg}
        >
          <Icon name="settings" size={15} />
          {#if r < 1}<span>{t('Settings')}</span>{/if}
          <Icon name="chevron-up" size={14} class="chev" />
        </button>
      {/if}

      {#if r < 10}
        <button
          class="tb text"
          class:icon={r >= 1}
          class:open={versions.open}
          onclick={() => (versions.open ? closeVersions() : showVersions())}
          title={t('Version history')}
          aria-label={t('Version history')}
          aria-haspopup="dialog"
          aria-expanded={versions.open}
        >
          <Icon name="history" size={16} />
          {#if r < 1}<span>{t('Version history')}</span>{/if}
        </button>
      {/if}

      {#if r < 4}
        <DeviceControls />
      {:else if r < 7}
        <DeviceControls compact />
      {/if}

      {#if r < 5}
        {@render dataToggle()}
      {/if}

      {#if selected.length && r < 9}
        <span class="sep"></span>
        <span class="selection">{t('{n} selected', { n: selected.length })}</span>
        <button
          class="tb"
          onclick={() => duplicate(selected, byId)}
          title={t('Duplicate (Ctrl+D)')}
          aria-keyshortcuts="Control+D"
        >
          <Icon name="copy" size={16} />
        </button>
        {#if pages.length > 1 && r < 3}
          <select
            class="move-select"
            value=""
            onchange={(e) => {
              if (e.currentTarget.value) moveToPage(selected, e.currentTarget.value);
              e.currentTarget.value = '';
            }}
            title={t('Move to another page')}
            aria-label={t('Move selection to page')}
          >
            <option value="">{t('Move to…')}</option>
            {#each pages.filter((p) => p.id !== page?.id) as p (p.id)}
              <option value={p.id}>{p.title}</option>
            {/each}
          </select>
        {/if}
        <button
          class="tb danger"
          onclick={() => requestDelete(selected, names(selected))}
          title={t('Delete (Del)')}
          aria-keyshortcuts="Delete"
        >
          <Icon name="trash-2" size={16} />
        </button>
      {/if}

      {#if r < 10}
        <span class="sep"></span>
      {/if}

      <button
        class="tb"
        onclick={undo}
        disabled={!layout.history.length}
        title={t('Undo (Ctrl+Z)')}
        aria-keyshortcuts="Control+Z"
      >
        <Icon name="undo-2" size={16} />
      </button>
      <button
        class="tb"
        onclick={redo}
        disabled={!layout.future.length}
        title={t('Redo (Ctrl+Shift+Z)')}
        aria-keyshortcuts="Control+Shift+Z"
      >
        <Icon name="redo-2" size={16} />
      </button>

      {#if r < 2}
        <span class="count" class:has={count}>
          {count ? changeSummary() : t('No changes')}
        </span>
      {:else}
        <!-- Off the bar from R2 (the More button wears a dot), but still announced: the count is state, not chrome. -->
        <span class="count sr" class:has={count}>
          {count ? changeSummary() : t('No changes')}
        </span>
      {/if}

      {#if r < 10}
        <button class="tb text" onclick={() => apply(false)} disabled={!count || !layout.linked || layout.stale}>
          {t('Apply')}
        </button>
      {/if}
      <button class="tb text primary" onclick={() => apply(true)} disabled={!count || !layout.linked || layout.stale}>
        <Icon name="rocket" size={15} />
        {t('Apply & deploy')}
      </button>
      {#if r < 2}
        <a
          class="tb text live"
          class:icon={r >= 1}
          href={liveHref}
          target="tessera-live"
          title={liveNote}
          aria-label={liveNote}
        >
          <Icon name="external-link" size={15} />
          {#if r < 1}<span>{t('View')}</span>{/if}
          {#if count || layout.undeployed}<span class="pending-dot" aria-hidden="true"></span>{/if}
        </a>
        <button
          class="tb"
          class:open={panel === 'help'}
          bind:this={helpBtn}
          onclick={() => open('help')}
          title={t('Keyboard shortcuts')}
        >
          <Icon name="circle-help" size={16} />
        </button>
      {/if}

      <button
        class="tb more"
        bind:this={moreBtn}
        aria-haspopup="menu"
        aria-expanded={overflow}
        aria-label={t('More')}
        title={t('More actions')}
        class:open={overflow}
        onclick={(e) => {
          if (overflow) closeOverflow();
          else {
            moreKeyboard = e.detail === 0; // keyboard activation (Enter/Space) focuses the first entry
            overflow = true;
          }
        }}
      >
        <Icon name="ellipsis" size={16} />
        {#if r >= 2 && count}<span class="pending-dot" aria-hidden="true"></span>{/if}
      </button>
    </div>
  </div>
</div>

<!-- The menu is outside the wrap: its fixed positioning must not be relative to the wrap's transform. -->
{#if overflow}
  <OverflowMenu {sections} anchor={moreBtn} keyboard={moreKeyboard} onpick={pick} onclose={closeOverflow} />
{/if}

{#snippet pageTitle(narrow)}
  <span class="title">
    <span class="dot"></span>
    <select
      class="page-select"
      class:narrow
      value={page?.path}
      onchange={(e) => (location.hash = `#/${e.currentTarget.value}`)}
      aria-label={t('Page')}
    >
      {#each pages as p (p.id)}
        <option value={p.path}>{p.title}</option>
      {/each}
    </select>
    {#if inst}
      <select
        class="page-select"
        class:narrow
        value={inst.id}
        onchange={(e) => pickInstance(page, e.currentTarget.value)}
        aria-label={t('Instance shown')}
        title={t('Whose values the page shows here. What you change is for every instance.')}
      >
        {#each page.instances as i (i.id)}
          <option value={i.id}>{i.name}</option>
        {/each}
      </select>
    {/if}
  </span>
{/snippet}

{#snippet dataToggle()}
  <div
    class="data-toggle"
    role="group"
    aria-label={t('Preview data')}
    title={t('Show every widget with its sample data (builder only)')}
  >
    {#each [[t('Live'), false], [t('Sample'), true]] as [label, on] (label)}
      <button class="seg" class:open={sample.on === on} aria-pressed={sample.on === on} onclick={() => setSample(on)}>
        {label}
      </button>
    {/each}
  </div>
{/snippet}

{#snippet alignRow(inertRow)}
  <div class="toolbar" role="group" aria-label={t('Align and distribute')}>
    {#each ARRANGE as group, i (i)}
      {#if i}<span class="sep"></span>{/if}
      {#each group as [icon, title, run, three] (title)}
        <button
          class="tb"
          onclick={() => run(selected)}
          disabled={!inertRow && ((three && selected.length < 3) || shown() !== 'desktop')}
          title={t(title)}
          aria-label={t(title)}
        >
          <Icon name={icon} size={16} />
        </button>
      {/each}
    {/each}
  </div>
{/snippet}

<style>
  /* The builder keeps its own font when the dashboard's is changed (brand.css sets --font-sans on :root, #165):
     every panel root of the builder carries `bui`. The stack is STYLE.base (lib/brand-edit.js). */
  :global(.bui) {
    font-family: 'Inter Variable', ui-sans-serif, system-ui, sans-serif;
  }
  .toolbar-wrap {
    position: fixed;
    left: 50%;
    bottom: 20px;
    z-index: 40;
    transform: translateX(-50%);
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 8px;
    width: max-content;
    max-width: calc(100vw - 24px);
  }
  .rows {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 8px;
  }
  /* A hidden copy of every chunk at every variant: the rung is chosen from these widths, never from
     squeezing the real bar. Zero-size with overflow hidden, so it cannot create scroll. */
  .sizer {
    position: absolute;
    left: 0;
    bottom: 0;
    display: flex;
    align-items: center;
    gap: 4px;
    width: 0;
    height: 0;
    overflow: hidden;
    visibility: hidden;
    pointer-events: none;
    /* Measured while attached to <body>, outside the builder's `bui`: it must carry the stack itself. */
    font-family: 'Inter Variable', ui-sans-serif, system-ui, sans-serif;
  }
  .sz {
    display: inline-flex;
    flex: none;
    align-items: center;
  }
  .toolbar {
    border-radius: 14px;
    background: color-mix(in srgb, var(--surface) 92%, transparent);
    border: 1px solid var(--line-strong);
    box-shadow:
      0 20px 50px -12px rgb(0 0 0 / 0.5),
      0 0 0 1px rgb(0 0 0 / 0.05);
    backdrop-filter: blur(16px);
  }
  .toolbar {
    display: flex;
    align-items: center;
    gap: 4px;
    padding: 6px;
  }
  /* Never squeeze to "fit": a squeezed label is a clipped action (today's bug). */
  .toolbar > * {
    flex: none;
  }
  .section {
    margin: 2px 4px 8px;
    font-size: 11px;
    font-weight: 600;
    letter-spacing: 0.05em;
    text-transform: uppercase;
    color: var(--faint);
  }
  .section:not(:first-child) {
    margin-top: 14px;
  }
  .page-select {
    max-width: 160px;
    height: 30px;
    padding: 0 26px 0 8px;
    border-radius: 8px;
    border: 1px solid transparent;
    background: transparent;
    color: var(--fg);
    font: inherit;
    font-weight: 600;
    cursor: pointer;
    appearance: none;
    background-image:
      linear-gradient(45deg, transparent 50%, var(--muted) 50%),
      linear-gradient(135deg, var(--muted) 50%, transparent 50%);
    background-position:
      calc(100% - 13px) 13px,
      calc(100% - 9px) 13px;
    background-size: 4px 4px;
    background-repeat: no-repeat;
  }
  .page-select.narrow {
    max-width: 100px;
  }
  .page-select:hover {
    background-color: var(--surface-3);
  }
  .page-select option {
    background: var(--surface);
    color: var(--fg);
  }
  .title {
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 0 6px;
    font-size: 13px;
    font-weight: 600;
    white-space: nowrap;
  }
  .dot {
    width: 8px;
    height: 8px;
    border-radius: 50%;
    background: var(--accent);
    box-shadow: 0 0 0 3px var(--accent-soft);
  }
  .sep {
    width: 1px;
    height: 20px;
    margin: 0 4px;
    background: var(--line-strong);
  }
  .tb {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 6px;
    height: 34px;
    min-width: 34px;
    padding: 0 8px;
    border-radius: 9px;
    font-size: 13px;
    font-weight: 550;
    color: var(--muted);
    white-space: nowrap;
    transition:
      background-color 0.15s,
      color 0.15s;
  }
  .live {
    position: relative;
    text-decoration: none;
  }
  .pending-dot {
    position: absolute;
    top: 6px;
    right: 5px;
    width: 7px;
    height: 7px;
    border-radius: 50%;
    background: var(--warn);
    box-shadow: 0 0 0 2px var(--surface);
  }
  .more {
    position: relative;
  }
  .data-toggle {
    display: inline-flex;
    gap: 2px;
    padding: 2px;
    border-radius: 9px;
    background: var(--surface-2);
  }
  .seg {
    height: 30px;
    padding: 0 10px;
    border-radius: 7px;
    font-size: 12.5px;
    font-weight: 550;
    color: var(--muted);
  }
  .seg:hover,
  .seg.open {
    background: var(--surface-3);
    color: var(--fg);
  }
  .seg.open {
    box-shadow: inset 0 0 0 1px var(--accent);
  }
  .tb:hover:not(:disabled),
  .tb.open {
    background: var(--surface-3);
    color: var(--fg);
  }
  .tb:disabled {
    opacity: 0.4;
    cursor: not-allowed;
  }
  .tb.text {
    padding: 0 12px;
    color: var(--fg);
  }
  .tb.text.icon {
    padding: 0 8px;
    gap: 0;
  }
  .tb :global(.chev) {
    color: var(--faint);
    transition: transform 0.15s;
  }
  .tb.open :global(.chev) {
    transform: rotate(180deg);
  }
  .tb.primary {
    background: var(--accent);
    color: var(--accent-fg);
  }
  .tb.primary:hover:not(:disabled) {
    background: var(--accent);
    color: var(--accent-fg);
    filter: brightness(1.08);
  }
  .selection {
    padding: 0 6px;
    font-size: 12px;
    font-weight: 600;
    color: var(--accent);
    white-space: nowrap;
  }
  .tb.danger:hover:not(:disabled) {
    color: var(--alarm);
  }
  .move-select {
    height: 30px;
    padding: 0 8px;
    border-radius: 8px;
    border: 1px solid var(--line-strong);
    background: var(--surface-2);
    color: var(--fg);
    font: inherit;
    font-size: 12.5px;
  }
  .help {
    width: min(560px, calc(100vw - 24px));
    max-height: calc(100vh - 110px); /* the bar is below it */
    overflow-y: auto;
    padding: 12px 14px;
    border-radius: 14px;
    border: 1px solid var(--line-strong);
    background: color-mix(in srgb, var(--surface) 96%, transparent);
    box-shadow: 0 20px 50px -12px rgb(0 0 0 / 0.5);
    backdrop-filter: blur(16px);
  }
  dl {
    display: grid;
    grid-template-columns: auto 1fr;
    gap: 7px 12px;
    margin: 0;
    font-size: 12.5px;
  }
  dt {
    white-space: nowrap;
  }
  dd {
    margin: 0;
    color: var(--muted);
  }
  kbd {
    padding: 1px 6px;
    border-radius: 5px;
    border: 1px solid var(--line-strong);
    background: var(--surface-2);
    font: inherit;
    font-size: 11.5px;
    font-weight: 600;
  }
  .count {
    padding: 0 10px;
    font-size: 12px;
    color: var(--faint);
    white-space: nowrap;
    font-variant-numeric: tabular-nums;
  }
  .count.has {
    color: var(--accent);
    font-weight: 600;
  }
  /* The count off the bar (#196): a dot on the More button shows it, this keeps it readable to a
     screen reader and to a test that reads the state instead of the chrome. */
  .count.sr {
    position: absolute;
    width: 1px;
    height: 1px;
    margin: -1px;
    padding: 0;
    overflow: hidden;
    clip-path: inset(50%);
  }
  .notice {
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 7px 12px;
    border-radius: 10px;
    background: var(--surface-2);
    border: 1px solid var(--line-strong);
    font-size: 12.5px;
    color: var(--fg);
    box-shadow: 0 10px 30px -10px rgb(0 0 0 / 0.4);
  }
  .notice.stale {
    max-width: 560px;
    align-items: flex-start;
    border-color: color-mix(in srgb, var(--warn) 55%, transparent);
    background: color-mix(in srgb, var(--warn) 12%, var(--surface-2));
  }
  .reconnect {
    flex-shrink: 0;
    align-self: center;
    height: 28px;
    padding: 0 12px;
    border-radius: 8px;
    background: var(--warn);
    color: var(--warn-fg);
    font-size: 12px;
    font-weight: 600;
  }
  .notice.stale :global(svg) {
    margin-top: 2px;
    color: var(--warn);
  }
  .notice.warn {
    color: var(--muted);
  }
  @media (min-width: 1024px) {
    .toolbar-wrap {
      left: calc(50% + (var(--edit-left, 0px) - var(--edit-right, 0px)) / 2);
    }
  }
</style>

<script>
  import Icon from '../lib/Icon.svelte';
  import { ui } from '../lib/store.svelte.js';
  import { DEVICES, preview, shown, setDevice, setSize, rotate, landscape } from '../builder/preview.svelte.js';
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
    appGeom,
    changeApp,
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
    changeGrid,
    relink,
  } from '../lib/layout.svelte.js';
  import {
    GRIDS,
    COLS_MIN,
    COLS_MAX,
    ROW_MIN,
    ROW_MAX,
    TABLET_MIN,
    TABLET_MAX,
    PHONE_MIN,
    PHONE_MAX,
  } from '../lib/grid.js';
  import { presetOf } from '../lib/grid-convert.js';
  import { TEMPLATES, NAV_STYLES, thumbRects as thumb } from '../lib/regions.js';
  import PagesPanel from './PagesPanel.svelte';
  import ContextMenu from '../builder/ContextMenu.svelte';
  import { ARRANGE } from '../builder/arrange.js';

  let { page, pages = [], widgets = [] } = $props();
  let panel = $state(null); // 'pages' | 'help' | null (the layout picker uses `picker`)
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
    ['2+ widgets selected', 'Align, distribute and match size (to the first selected) from the bar above the toolbar'],
    ['Corner handle', 'Resize'],
    [
      'Right-click / Shift + F10',
      'Context menu: the actions above for the widget, or Paste / Add widget / Select all on the page',
    ],
    ['Delete', 'Delete selection'],
    ['Ctrl + D', 'Duplicate selection'],
    ['Ctrl + C / Ctrl + V', 'Copy the selection, paste it on this or another page'],
    ['Ctrl + Alt + C / Ctrl + Alt + V', 'Copy the style of the first selected widget, paste it on the selection'],
    ['Ctrl + Z', 'Undo'],
    ['Ctrl + Shift + Z / Ctrl + Y', 'Redo'],
    ['Esc', 'Clear selection / close panels'],
  ];

  function open(name) {
    panel = panel === name ? null : name;
    picker = false;
  }

  function onKey(e) {
    const t = e.target;
    const typing = t?.closest?.('input, textarea, select, [contenteditable="true"]');
    const mod = e.ctrlKey || e.metaKey;
    if (e.key === 'Escape') {
      if (picker || panel) {
        picker = false;
        panel = null;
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
    } else if (e.key.startsWith('Arrow') && !mod && selected.length === 1 && shown() === 'desktop') {
      // move the selected widget by one cell (free placement, #73); the tablet and phone previews don't move cells
      e.preventDefault();
      const [dc, dr] = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
      nudge(selected[0], dc, dr);
    } else if (e.key === 'Enter' && !mod && !e.repeat && !t?.closest?.('button, a') && selected.length === 1) {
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
  const liveHref = $derived(`${location.pathname}#/${page?.path ?? ''}`);
  const liveNote = $derived(
    count
      ? 'Open the live dashboard. Your changes here are not applied yet: Apply & deploy to see them there.'
      : layout.undeployed
        ? 'Open the live dashboard. Applied changes show there once deployed.'
        : 'Open the live dashboard, as viewers see it',
  );
  const pg = $derived(page ? pageGeom(page) : null);
  const app = $derived(appGeom(ui.app));
  const preset = $derived(presetOf({ cols: app.gridCols, rowHeight: app.rowHeight }));

  const NAVS = NAV_STYLES;
  /** Schematic of a navigation style: chrome (nav) rects + the page area. */
  function navThumb(id) {
    const page = { x: 0, y: 0, w: 48, h: 32, main: true };
    if (id === 'topbar')
      return [
        { x: 0, y: 0, w: 48, h: 6 },
        { ...page, y: 9, h: 23 },
      ];
    if (id === 'sidebar')
      return [
        { x: 0, y: 0, w: 12, h: 32 },
        { ...page, x: 15, w: 33 },
      ];
    if (id === 'sidebar-topbar')
      return [
        { x: 0, y: 0, w: 12, h: 32 },
        { x: 15, y: 0, w: 33, h: 6 },
        { ...page, x: 15, y: 9, w: 33, h: 23 },
      ];
    return [page];
  }
  const setNav = (nav) => ui.app.id && app.nav !== nav && changeApp(ui.app.id, { nav });
  let picker = $state(false);

  function choose(id) {
    if (page && pg.layout !== id) changePage(page.id, { layout: id });
    picker = false;
  }
</script>

<svelte:window onkeydown={onKey} />

<ContextMenu {page} {pages} {widgets} />

<div class="toolbar-wrap" role="toolbar" aria-label="Layout editor">
  {#if panel === 'pages'}
    <PagesPanel {pages} {page} onclose={() => (panel = null)} />
  {:else if panel === 'help'}
    <div class="help" role="dialog" aria-label="Keyboard shortcuts">
      <p class="section">Shortcuts</p>
      <dl>
        {#each SHORTCUTS as [k, v] (k)}
          <dt><kbd>{k}</kbd></dt>
          <dd>{v}</dd>
        {/each}
      </dl>
    </div>
  {/if}

  {#if picker && pg}
    <div class="picker" role="dialog" aria-label="Page layout and navigation">
      <p class="section">Page layout</p>
      <div class="grid">
        {#each Object.entries(TEMPLATES) as [id, t] (id)}
          <button class="tpl" class:current={pg.layout === id} onclick={() => choose(id)}>
            <svg viewBox="0 0 48 32" width="64" height="43" aria-hidden="true">
              {#each thumb(id) as r, i (i)}
                <rect x={r.x} y={r.y} width={r.w} height={r.h} rx="2.5" class:main={r.main} />
              {/each}
            </svg>
            <span>{t.label}</span>
          </button>
        {/each}
      </div>
      <p class="section">Navigation</p>
      <div class="grid nav-grid">
        {#each NAVS as n (n.id)}
          <button class="tpl" class:current={app.nav === n.id} onclick={() => setNav(n.id)} disabled={!ui.app.id}>
            <svg viewBox="0 0 48 32" width="64" height="43" aria-hidden="true">
              {#each navThumb(n.id) as r, i (i)}
                <rect x={r.x} y={r.y} width={r.w} height={r.h} rx="2.5" class:main={r.main} />
              {/each}
            </svg>
            <span>{n.label}</span>
          </button>
        {/each}
      </div>
      {#if app.nav === 'kiosk'}
        <label class="toggle">
          <span><b>Rotate pages</b> every</span>
          <input
            class="num-input"
            type="number"
            min="0"
            max="3600"
            value={app.kioskRotate}
            onchange={(e) =>
              changeApp(ui.app.id, {
                kioskRotate: Math.max(0, Math.min(3600, Math.round(Number(e.currentTarget.value) || 0))),
              })}
          />
          <span>seconds (0 = off)</span>
        </label>
      {/if}
      <p class="section">Grid</p>
      <div class="grid nav-grid">
        {#each Object.entries(GRIDS) as [id, g] (id)}
          <button
            class="tpl"
            class:current={preset === id}
            onclick={() => changeGrid(ui.app.id, { gridCols: g.cols, rowHeight: g.rowHeight })}
            disabled={!ui.app.id}
            title="{g.cols} columns, rows of {g.rowHeight} px"
          >
            <svg viewBox="0 0 48 32" width="64" height="43" aria-hidden="true">
              {#each Array.from({ length: g.cols / 3 }) as _, c (c)}
                {#each Array.from({ length: g.cols / 6 + 1 }) as __, r (r)}
                  {@const n = g.cols / 3}
                  {@const m = g.cols / 6 + 1}
                  <rect
                    x={c * (48 / n) + 0.6}
                    y={r * (32 / m) + 0.6}
                    width={48 / n - 1.2}
                    height={32 / m - 1.2}
                    rx="1.2"
                  />
                {/each}
              {/each}
            </svg>
            <span>{g.label} · {g.cols} × {g.rowHeight} px</span>
          </button>
        {/each}
      </div>
      <label class="toggle">
        <span>Columns</span>
        <input
          class="num-input"
          type="number"
          aria-label="Columns"
          min={COLS_MIN}
          max={COLS_MAX}
          value={app.gridCols}
          onchange={(e) => {
            // an empty or non-numeric field changes nothing (Number('') is 0: it would convert to the default)
            if (e.currentTarget.value.trim() !== '' && !isNaN(Number(e.currentTarget.value)))
              changeGrid(ui.app.id, { gridCols: Number(e.currentTarget.value) });
            e.currentTarget.value = app.gridCols; // out of range or empty: shows what was kept
          }}
          disabled={!ui.app.id}
        />
        <span>rows of</span>
        <input
          class="num-input"
          type="number"
          aria-label="Row height"
          min={ROW_MIN}
          max={ROW_MAX}
          value={app.rowHeight}
          onchange={(e) => {
            if (e.currentTarget.value.trim() !== '' && !isNaN(Number(e.currentTarget.value)))
              changeGrid(ui.app.id, { rowHeight: Number(e.currentTarget.value) });
            e.currentTarget.value = app.rowHeight;
          }}
          disabled={!ui.app.id}
        />
        <span>px</span>
      </label>
      <label class="toggle">
        <span>Tablet</span>
        <select
          class="num-input"
          aria-label="Tablet columns"
          value={app.tabletCols}
          onchange={(e) => changeApp(ui.app.id, { tabletCols: Number(e.currentTarget.value) })}
          disabled={!ui.app.id}
        >
          <option value={0}>Desktop grid</option>
          {#each Array.from({ length: TABLET_MAX - TABLET_MIN + 1 }, (_, i) => TABLET_MIN + i) as c (c)}
            <option value={c}>{c} columns</option>
          {/each}
        </select>
      </label>
      <label class="toggle">
        <span>Phone</span>
        <select
          class="num-input"
          aria-label="Phone columns"
          value={app.phoneCols}
          onchange={(e) => changeApp(ui.app.id, { phoneCols: Number(e.currentTarget.value) })}
          disabled={!ui.app.id}
        >
          {#each Array.from({ length: PHONE_MAX - PHONE_MIN + 1 }, (_, i) => PHONE_MIN + i) as c (c)}
            <option value={c}>{c} columns</option>
          {/each}
        </select>
      </label>
      <p class="hint">
        Changing the desktop grid converts every widget so pages keep their look. A tablet or phone with its own columns
        lays widgets out in reading order. Above 24 columns the gap is 8 px.
      </p>
      <p class="section">Page</p>
      <div class="toggles">
        <label class="toggle">
          <input
            type="checkbox"
            checked={pg.fit}
            onchange={(e) => changePage(page.id, { fit: e.currentTarget.checked })}
          />
          <span><b>Fit to screen</b> · no scrolling, rows share the height</span>
        </label>
        <label class="toggle">
          <input
            type="checkbox"
            checked={pg.fullWidth}
            onchange={(e) => changePage(page.id, { fullWidth: e.currentTarget.checked })}
          />
          <span><b>Full width</b> · use the whole screen</span>
        </label>
      </div>
    </div>
  {/if}

  {#if layout.stale}
    <div class="notice stale" role="alert">
      <Icon name="refresh-cw" size={15} />
      <span>
        The Node-RED editor is running an older version of Tessera. <b>Reload the editor tab (F5)</b>, then press
        <b>Reconnect</b>: your changes here are kept.
      </span>
      <button class="reconnect" onclick={relink}>Reconnect</button>
    </div>
  {:else if layout.notice}
    <div class="notice"><Icon name="check" size={15} /> {layout.notice}</div>
  {:else if !layout.linked}
    <div class="notice warn">
      <Icon name="unlink" size={15} /> Preview only. Open it from the <b>Tessera</b> tab in the Node-RED editor to save changes.
    </div>
  {/if}

  {#if arrangeRegion(selected)}
    <div class="toolbar" role="group" aria-label="Align and distribute">
      {#each ARRANGE as group, i (i)}
        {#if i}<span class="sep"></span>{/if}
        {#each group as [icon, title, run, three] (title)}
          <button
            class="tb"
            onclick={() => run(selected)}
            disabled={(three && selected.length < 3) || shown() !== 'desktop'}
            {title}
            aria-label={title}
          >
            <Icon name={icon} size={16} />
          </button>
        {/each}
      {/each}
    </div>
  {/if}

  <div class="toolbar">
    <span class="title">
      <span class="dot"></span>
      <select
        class="page-select"
        value={page?.path}
        onchange={(e) => (location.hash = `#/${e.currentTarget.value}`)}
        aria-label="Page"
      >
        {#each pages as p (p.id)}
          <option value={p.path}>{p.title}</option>
        {/each}
      </select>
    </span>

    <button class="tb" class:open={panel === 'pages'} onclick={() => open('pages')} title="Pages">
      <Icon name="files" size={16} />
    </button>

    <button
      class="tb text"
      class:open={picker}
      onclick={() => {
        picker = !picker;
        panel = null;
      }}
      title="Page layout"
      disabled={!pg}
    >
      {#if pg}
        <svg viewBox="0 0 48 32" width="27" height="18" aria-hidden="true" class="mini">
          {#each thumb(pg.layout) as r, i (i)}
            <rect x={r.x} y={r.y} width={r.w} height={r.h} rx="3" class:main={r.main} />
          {/each}
        </svg>
        <span class="hidden md:inline">{TEMPLATES[pg.layout]?.label ?? 'Layout'}</span>
      {/if}
      <Icon name="chevron-up" size={14} class="chev" />
    </button>

    <div class="devices" role="group" aria-label="Device preview">
      {#each DEVICES.filter((d) => d.quick) as d (d.id)}
        <button
          class="tb"
          class:open={preview.device === d.id}
          onclick={() => setDevice(d.id)}
          aria-pressed={preview.device === d.id}
          aria-label={d.title}
          title={d.title}
        >
          <Icon name={d.icon} size={16} />
        </button>
      {/each}
      <select
        class="dev-select"
        aria-label="Device"
        title="Device"
        value={DEVICES.some((d) => !d.quick && d.id === preview.device) || preview.device === 'custom'
          ? preview.device
          : ''}
        onchange={(e) => e.currentTarget.value && setDevice(e.currentTarget.value)}
      >
        <option value="">Devices</option>
        <optgroup label="Phones">
          {#each DEVICES.filter((d) => d.kind === 'phone') as d (d.id)}<option value={d.id}>{d.label}</option>{/each}
        </optgroup>
        <optgroup label="Tablets">
          {#each DEVICES.filter((d) => d.kind === 'tablet') as d (d.id)}<option value={d.id}>{d.label}</option>{/each}
        </optgroup>
        <option value="custom" hidden disabled>Custom</option>
      </select>
      {#if preview.device !== 'desktop'}
        <input
          class="dev-num"
          type="number"
          min="240"
          max="3840"
          aria-label="Frame width"
          title="Width (px)"
          value={preview.width}
          oninput={(e) => e.currentTarget.value >= 240 && setSize(+e.currentTarget.value)}
          onchange={(e) => {
            setSize(+e.currentTarget.value || preview.width);
            e.currentTarget.value = preview.width;
          }}
        />
        <span class="times" aria-hidden="true">×</span>
        <input
          class="dev-num"
          type="number"
          min="240"
          max="3840"
          aria-label="Frame height"
          title="Height (px)"
          value={preview.height}
          oninput={(e) => e.currentTarget.value >= 240 && setSize(undefined, +e.currentTarget.value)}
          onchange={(e) => {
            setSize(undefined, +e.currentTarget.value || preview.height);
            e.currentTarget.value = preview.height;
          }}
        />
        <button
          class="tb"
          class:open={landscape()}
          onclick={rotate}
          aria-pressed={landscape()}
          aria-label={landscape() ? 'Rotate to portrait' : 'Rotate to landscape'}
          title={landscape() ? 'Rotate to portrait' : 'Rotate to landscape'}
        >
          <Icon name="rotate-cw" size={16} />
        </button>
      {/if}
    </div>

    {#if selected.length}
      <span class="sep"></span>
      <span class="selection">{selected.length} selected</span>
      <button class="tb" onclick={() => duplicate(selected, byId)} title="Duplicate (Ctrl+D)">
        <Icon name="copy" size={16} />
      </button>
      {#if pages.length > 1}
        <select
          class="move-select"
          value=""
          onchange={(e) => {
            if (e.currentTarget.value) moveToPage(selected, e.currentTarget.value);
            e.currentTarget.value = '';
          }}
          title="Move to another page"
          aria-label="Move selection to page"
        >
          <option value="">Move to…</option>
          {#each pages.filter((p) => p.id !== page?.id) as p (p.id)}
            <option value={p.id}>{p.title}</option>
          {/each}
        </select>
      {/if}
      <button class="tb danger" onclick={() => requestDelete(selected, names(selected))} title="Delete (Del)">
        <Icon name="trash-2" size={16} />
      </button>
    {/if}

    <span class="sep"></span>

    <button class="tb" onclick={undo} disabled={!layout.history.length} title="Undo (Ctrl+Z)">
      <Icon name="undo-2" size={16} />
    </button>
    <button class="tb" onclick={redo} disabled={!layout.future.length} title="Redo (Ctrl+Shift+Z)">
      <Icon name="redo-2" size={16} />
    </button>
    <button class="tb" onclick={revert} disabled={!count} title="Revert unapplied changes">
      <Icon name="rotate-ccw" size={16} />
    </button>

    <span class="count" class:has={count}>
      {count ? changeSummary() : 'No changes'}
    </span>

    <button class="tb text" onclick={() => apply(false)} disabled={!count || !layout.linked || layout.stale}>
      Apply
    </button>
    <button class="tb text primary" onclick={() => apply(true)} disabled={!count || !layout.linked || layout.stale}>
      <Icon name="rocket" size={15} /> Apply & deploy
    </button>
    <a class="tb text live" href={liveHref} target="tessera-live" title={liveNote} aria-label={liveNote}>
      <Icon name="external-link" size={15} /> <span class="hidden md:inline">View</span>
      {#if count || layout.undeployed}<span class="pending-dot" aria-hidden="true"></span>{/if}
    </a>
    <button class="tb" class:open={panel === 'help'} onclick={() => open('help')} title="Keyboard shortcuts">
      <Icon name="circle-help" size={16} />
    </button>
  </div>
</div>

<style>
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
  .toolbar,
  .picker {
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
  .picker {
    padding: 12px;
    width: min(560px, calc(100vw - 24px));
    max-height: calc(100dvh - 120px);
    overflow-y: auto;
  }
  .grid {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(104px, 1fr));
    gap: 6px;
  }
  .tpl {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 6px;
    padding: 10px 6px 8px;
    border-radius: 10px;
    border: 1px solid transparent;
    font-size: 12px;
    color: var(--muted);
    transition:
      background-color 0.15s,
      border-color 0.15s;
  }
  .tpl:hover {
    background: var(--surface-2);
    color: var(--fg);
  }
  .tpl.current {
    border-color: var(--accent);
    background: var(--accent-soft);
    color: var(--fg);
  }
  svg rect {
    fill: var(--surface-3);
    stroke: var(--line-strong);
    stroke-width: 1;
  }
  svg rect.main {
    fill: color-mix(in srgb, var(--accent) 22%, var(--surface-3));
    stroke: color-mix(in srgb, var(--accent) 55%, transparent);
  }
  .tpl.current svg rect.main {
    fill: color-mix(in srgb, var(--accent) 40%, var(--surface-3));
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
  .nav-grid {
    grid-template-columns: repeat(4, minmax(0, 1fr));
  }
  .hint {
    margin: 4px 4px 0;
    font-size: 12px;
    color: var(--faint);
  }
  .num-input {
    width: 64px;
    height: 28px;
    padding: 0 8px;
    border-radius: 7px;
    border: 1px solid var(--line-strong);
    background: var(--surface-2);
    color: var(--fg);
    font-variant-numeric: tabular-nums;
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
  .page-select:hover {
    background-color: var(--surface-3);
  }
  .page-select option {
    background: var(--surface);
    color: var(--fg);
  }
  .toggles {
    display: grid;
    gap: 6px;
    margin-top: 10px;
    padding-top: 10px;
    border-top: 1px solid var(--line);
  }
  .toggle {
    display: flex;
    align-items: center;
    gap: 10px;
    padding: 6px 8px;
    border-radius: 8px;
    font-size: 12.5px;
    color: var(--muted);
    cursor: pointer;
  }
  .toggle:hover {
    background: var(--surface-2);
  }
  .toggle b {
    color: var(--fg);
    font-weight: 600;
  }
  .toggle input[type='checkbox'] {
    width: 16px;
    height: 16px;
    accent-color: var(--accent);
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
  .devices {
    display: inline-flex;
    gap: 2px;
    padding: 2px;
    border-radius: 11px;
    background: var(--surface-2);
  }
  .dev-select {
    width: 128px; /* the longest name in the list (Galaxy Tab S9) plus the arrow */
    height: 30px;
    padding: 0 4px;
    border-radius: 9px;
    border: 0;
    background: transparent;
    color: var(--muted);
    font: inherit;
    font-size: 13px;
    font-weight: 550;
    cursor: pointer;
  }
  .dev-select:hover {
    background: var(--surface-3);
    color: var(--fg);
  }
  .dev-select option {
    background: var(--surface);
    color: var(--fg);
  }
  .dev-num {
    width: 56px;
    height: 30px;
    padding: 0 4px;
    border-radius: 7px;
    border: 1px solid var(--line-strong);
    background: var(--surface);
    color: var(--fg);
    font-size: 12.5px;
    font-variant-numeric: tabular-nums;
    align-self: center;
  }
  .times {
    align-self: center;
    color: var(--faint);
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
    width: min(360px, calc(100vw - 24px));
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
  @media (max-width: 640px) {
    .count {
      display: none;
    }
  }
</style>

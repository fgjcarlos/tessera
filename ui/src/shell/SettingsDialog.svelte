<script>
  // "Dashboard settings" (#166): the page layout, grid, navigation, theme and branding in four WAI-ARIA tabs. Every
  // field keeps its draft/undo/Apply flow (changePage / changeApp / changeGrid); the dialog only groups them. A tab's
  // count and a field's dot come from the draft against the baseline (settings-tabs.js), like the toolbar's "N changes".
  import { onMount } from 'svelte';
  import Icon from '../lib/Icon.svelte';
  import { ui } from '../lib/store.svelte.js';
  import { layout, changes, pageGeom, appGeom, changePage, changeApp, changeGrid } from '../lib/layout.svelte.js';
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
  import { TEMPLATES, NAV_STYLES } from '../lib/regions.js';
  import { thumbRects as thumb } from '../lib/regions-edit.js';
  import { LANGS } from '../lib/rules.js';
  import { TABS, settingsChanges, tabCounts, describedBy, changedId } from '../lib/settings-tabs.js';
  import { settings } from '../builder/settings-request.svelte.js';
  import ChangedDot from '../builder/ChangedDot.svelte';
  import Choice from './Choice.svelte';
  import SettingRow from './SettingRow.svelte';
  import BrandingPanel from './BrandingPanel.svelte';
  import StylePanel from './StylePanel.svelte';
  import StyleSample from './StyleSample.svelte';
  import { t } from '../lib/i18n.js';
  import Rich from './Rich.svelte';

  let { page, onclose } = $props();
  const THEMES = [
    ['dark', t('Dark')],
    ['light', t('Light')],
    ['system', t('System')],
  ];

  const pg = $derived(pageGeom(page));
  const app = $derived(appGeom(ui.app));
  const preset = $derived(presetOf({ cols: app.gridCols, rowHeight: app.rowHeight }));
  const changed = $derived(settingsChanges(changes(), ui.app.id, page.id));
  const counts = $derived(tabCounts(changed));
  const noApp = $derived(!ui.app.id);

  /** Schematic of a navigation style: chrome (nav) rects + the page area. */
  function navThumb(id) {
    const main = { x: 0, y: 0, w: 48, h: 32, main: true };
    if (id === 'topbar')
      return [
        { x: 0, y: 0, w: 48, h: 6 },
        { ...main, y: 9, h: 23 },
      ];
    if (id === 'sidebar')
      return [
        { x: 0, y: 0, w: 12, h: 32 },
        { ...main, x: 15, w: 33 },
      ];
    return [
      { x: 0, y: 0, w: 12, h: 32 },
      { x: 15, y: 0, w: 33, h: 6 },
      { ...main, x: 15, y: 9, w: 33, h: 23 },
    ];
  }

  // An empty or non-numeric field changes nothing (Number('') is 0: it would convert to the default); out of range
  // is clamped by changeGrid, and the field shows what was kept.
  function gridNumber(e, key, kept) {
    const v = e.currentTarget.value;
    if (v.trim() !== '' && !isNaN(Number(v))) changeGrid(ui.app.id, { [key]: Number(v) });
    e.currentTarget.value = kept;
  }

  // Tabs: roving tabindex (one Tab stop), ←/→ wrap, Home/End; a tab is shown as soon as it is focused.
  let tabEls = $state([]);
  function onTabKey(e, i) {
    const n = TABS.length;
    const to = { ArrowLeft: (i + n - 1) % n, ArrowRight: (i + 1) % n, Home: 0, End: n - 1 }[e.key];
    if (to === undefined || e.ctrlKey || e.metaKey || e.altKey) return;
    e.preventDefault();
    e.stopPropagation(); // the toolbar's arrow keys move the selected widget
    settings.tab = TABS[to].id;
    tabEls[to]?.focus();
  }
  onMount(() => tabEls[TABS.findIndex((t) => t.id === settings.tab)]?.focus());
</script>

{#snippet sec(title, scope, field)}
  <h3 class="sec">
    {title}<ChangedDot on={field && changed.has(field)} {field} />
    <span class="scope">{scope}</span>
  </h3>
{/snippet}

{#snippet tile(label, thumbs, current, onclick, disabled = false)}
  <button class="tpl" class:current aria-pressed={current} {onclick} {disabled}>
    <svg viewBox="0 0 48 32" width="64" height="43" aria-hidden="true">
      {#each thumbs as r, i (i)}
        <rect x={r.x} y={r.y} width={r.w} height={r.h} rx="2.5" class:main={r.main} />
      {/each}
    </svg>
    <span>{label}</span>
  </button>
{/snippet}

<div class="dlg" role="dialog" aria-labelledby="settings-title">
  <!-- what a changed control's aria-describedby points to (the dot is visual only); first in the dialog, so that its text never follows a tab's count -->
  <div hidden>
    {#each [...changed] as f (f)}<span id={changedId(f)}>{t('Changed since the last apply')}</span>{/each}
  </div>

  <div class="head">
    <Icon name="settings" size={16} />
    <h2 id="settings-title">{t('Dashboard settings')}</h2>
    <span class="sub">{t('Drafts: nothing is saved until Apply')}</span>
    <button class="x" onclick={onclose} aria-label={t('Close settings (Esc)')} title={t('Close (Esc)')}>
      <Icon name="x" size={16} />
    </button>
  </div>

  <div class="tabs" role="tablist" aria-label={t('Settings sections')}>
    {#each TABS as tab, i (tab.id)}
      {@const sel = settings.tab === tab.id}
      <button
        class="tab"
        role="tab"
        id="settings-tab-{tab.id}"
        aria-controls="settings-panel-{tab.id}"
        aria-selected={sel}
        tabindex={sel ? 0 : -1}
        bind:this={tabEls[i]}
        onclick={() => (settings.tab = tab.id)}
        onkeydown={(e) => onTabKey(e, i)}
      >
        <Icon name={tab.icon} size={15} />
        <span>{t(tab.label)}</span>
        {#if counts[tab.id]}
          <span class="badge" aria-label={t(counts[tab.id] > 1 ? '{n} changes' : '{n} change', { n: counts[tab.id] })}>
            {counts[tab.id]}
          </span>
        {/if}
      </button>
    {/each}
  </div>

  <!-- every panel stays mounted (a field keeps its typed text and its error across tabs); one is shown -->
  <div
    class="body"
    role="tabpanel"
    id="settings-panel-layout"
    aria-labelledby="settings-tab-layout"
    tabindex="-1"
    hidden={settings.tab !== 'layout'}
  >
    {@render sec(t('Page layout'), t('This page'), 'pageLayout')}
    <div class="grid" role="group" aria-label={t('Page layout')} aria-describedby={describedBy(changed, 'pageLayout')}>
      {#each Object.entries(TEMPLATES) as [id, tpl] (id)}
        {@render tile(t(tpl.label), thumb(id), pg.layout === id, () => changePage(page.id, { layout: id }))}
      {/each}
    </div>
    <label class="check">
      <input
        type="checkbox"
        aria-describedby={describedBy(changed, 'fit')}
        checked={pg.fit}
        disabled={pg.layout === 'screen'}
        onchange={(e) => changePage(page.id, { fit: e.currentTarget.checked })}
      />
      <span>
        <Rich
          text={t(
            pg.layout === 'screen'
              ? '<b>Fit to screen</b> · not used by a process screen'
              : '<b>Fit to screen</b> · no scrolling, rows share the height',
          )}
        />
      </span>
      <ChangedDot on={changed.has('fit')} field="fit" />
    </label>
    <label class="check">
      <input
        type="checkbox"
        aria-describedby={describedBy(changed, 'fullWidth')}
        checked={pg.fullWidth}
        onchange={(e) => changePage(page.id, { fullWidth: e.currentTarget.checked })}
      />
      <span><Rich text={t('<b>Full width</b> · use the whole screen')} /></span>
      <ChangedDot on={changed.has('fullWidth')} field="fullWidth" />
    </label>
    <label class="check">
      <input
        type="checkbox"
        aria-describedby={describedBy(changed, 'replay')}
        checked={pg.replay}
        onchange={(e) => changePage(page.id, { replay: e.currentTarget.checked })}
      />
      <span><Rich text={t('<b>Shift replay</b> · plays back what the history node recorded')} /></span>
      <ChangedDot on={changed.has('replay')} field="replay" />
    </label>
    <label class="check">
      <input
        type="checkbox"
        aria-describedby={describedBy(changed, 'startHidden')}
        checked={pg.startHidden}
        onchange={(e) => changePage(page.id, { startHidden: e.currentTarget.checked })}
      />
      <span><Rich text={t('<b>Start hidden</b> · out of the navigation until a message shows the page')} /></span>
      <ChangedDot on={changed.has('startHidden')} field="startHidden" />
    </label>

    {@render sec(t('Grid'), t('All pages'), 'grid')}
    <div class="grid three" role="group" aria-label={t('Grid preset')} aria-describedby={describedBy(changed, 'grid')}>
      {#each Object.entries(GRIDS) as [id, g] (id)}
        <button
          class="tpl"
          class:current={preset === id}
          aria-pressed={preset === id}
          onclick={() => changeGrid(ui.app.id, { gridCols: g.cols, rowHeight: g.rowHeight })}
          disabled={noApp}
          title={t('{n} columns, rows of {px} px', { n: g.cols, px: g.rowHeight })}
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
          <span>{t(g.label)} · {g.cols} × {g.rowHeight} px</span>
        </button>
      {/each}
    </div>
    <SettingRow label={t('Columns')} field="" group={t('Grid size')} describedby={describedBy(changed, 'grid')}>
      <input
        class="num-input"
        type="number"
        aria-label={t('Columns')}
        min={COLS_MIN}
        max={COLS_MAX}
        value={app.gridCols}
        onchange={(e) => gridNumber(e, 'gridCols', app.gridCols)}
        disabled={noApp}
      />
      <span>{t('rows of')}</span>
      <input
        class="num-input"
        type="number"
        aria-label={t('Row height')}
        min={ROW_MIN}
        max={ROW_MAX}
        value={app.rowHeight}
        onchange={(e) => gridNumber(e, 'rowHeight', app.rowHeight)}
        disabled={noApp}
      />
      <span>{t('px')}</span>
    </SettingRow>
    <SettingRow label={t('Tablet')} field="tabletCols" {changed} wrap>
      <select
        class="num-input dev-select"
        aria-label={t('Tablet columns')}
        aria-describedby={describedBy(changed, 'tabletCols')}
        value={app.tabletCols}
        onchange={(e) => changeApp(ui.app.id, { tabletCols: Number(e.currentTarget.value) })}
        disabled={noApp}
      >
        <option value={0}>{t('Desktop grid')}</option>
        {#each Array.from({ length: TABLET_MAX - TABLET_MIN + 1 }, (_, i) => TABLET_MIN + i) as c (c)}
          <option value={c}>{t('{n} columns', { n: c })}</option>
        {/each}
      </select>
    </SettingRow>
    <SettingRow label={t('Phone')} field="phoneCols" {changed} wrap>
      <select
        class="num-input dev-select"
        aria-label={t('Phone columns')}
        aria-describedby={describedBy(changed, 'phoneCols')}
        value={app.phoneCols}
        onchange={(e) => changeApp(ui.app.id, { phoneCols: Number(e.currentTarget.value) })}
        disabled={noApp}
      >
        {#each Array.from({ length: PHONE_MAX - PHONE_MIN + 1 }, (_, i) => PHONE_MIN + i) as c (c)}
          <option value={c}>{t('{n} columns', { n: c })}</option>
        {/each}
      </select>
    </SettingRow>
    <p class="hint">
      {t(
        'Changing the desktop grid converts every widget so pages keep their look. A tablet or phone with its own columns lays widgets out in reading order. Above 24 columns the Normal gap is 8 px.',
      )}
    </p>
  </div>

  <div
    class="body"
    role="tabpanel"
    id="settings-panel-navigation"
    aria-labelledby="settings-tab-navigation"
    tabindex="-1"
    hidden={settings.tab !== 'navigation'}
  >
    {@render sec(t('Navigation style'), t('All pages'), 'nav')}
    <div
      class="grid three"
      role="group"
      aria-label={t('Navigation style')}
      aria-describedby={describedBy(changed, 'nav')}
    >
      {#each NAV_STYLES as n (n.id)}
        {@render tile(
          t(n.label),
          navThumb(n.id),
          app.nav === n.id,
          () => app.nav !== n.id && changeApp(ui.app.id, { nav: n.id }),
          noApp,
        )}
      {/each}
    </div>
    {@render sec(t('Behaviour'), t('All pages'))}
    <label class="check">
      <input
        type="checkbox"
        aria-describedby={describedBy(changed, 'kioskDefault')}
        checked={app.kioskDefault}
        onchange={(e) => changeApp(ui.app.id, { kioskDefault: e.currentTarget.checked })}
        disabled={noApp}
      />
      <span>
        <Rich
          text={t(
            '<b>Kiosk by default</b> · full screen on the first click; <code>?kiosk</code> / <code>?kiosk=0</code> per screen',
          )}
        />
      </span>
      <ChangedDot on={changed.has('kioskDefault')} field="kioskDefault" />
    </label>
  </div>

  <div
    class="body"
    role="tabpanel"
    id="settings-panel-appearance"
    aria-labelledby="settings-tab-appearance"
    tabindex="-1"
    hidden={settings.tab !== 'appearance'}
  >
    {@render sec(t('Colour'), t('Dashboard'))}
    <SettingRow label={t('Theme')} field="theme" {changed}>
      <Choice
        label={t('Theme')}
        options={THEMES}
        value={app.theme}
        describedby={describedBy(changed, 'theme')}
        disabled={noApp}
        onpick={(theme) => changeApp(ui.app.id, { theme })}
      />
    </SettingRow>
    <BrandingPanel part="accent" {changed} />
    <SettingRow label={t('Language')} field="lang" {changed} wrap>
      <select
        class="num-input dev-select"
        aria-label={t('Language')}
        aria-describedby={describedBy(changed, 'lang')}
        value={layout.appDraft[ui.app.id]?.lang ?? ui.app.lang ?? ''}
        disabled={noApp}
        onchange={(e) => changeApp(ui.app.id, { lang: e.currentTarget.value })}
      >
        {#each LANGS as l (l.id)}<option value={l.id}>{t(l.label)}</option>{/each}
      </select>
    </SettingRow>
    {@render sec(t('Branding'), t('Dashboard'))}
    <BrandingPanel part="branding" {changed} />
    {@render sec(t('Style'), t('Dashboard'))}
    <StylePanel {changed} />
    <StyleSample />
  </div>

  <div
    class="body"
    role="tabpanel"
    id="settings-panel-advanced"
    aria-labelledby="settings-tab-advanced"
    tabindex="-1"
    hidden={settings.tab !== 'advanced'}
  >
    {@render sec(t('Custom CSS'), t('Dashboard'))}
    <BrandingPanel part="css" {changed} />
  </div>

  <p class="foot">
    <span class="grow">{t('Edits are drafts (one undo step each). Apply is in the toolbar.')}</span>
    <Rich text={t('<kbd>←</kbd><kbd>→</kbd> sections <kbd>Esc</kbd> close')} />
  </p>
</div>

<style>
  .dlg {
    display: flex;
    flex-direction: column;
    overflow: hidden;
    width: min(560px, calc(100vw - 24px));
    /* fixed: switching tabs never resizes it (the panel scrolls) */
    height: min(640px, calc(100dvh - 120px));
    border-radius: 14px;
    background: color-mix(in srgb, var(--surface) 92%, transparent);
    border: 1px solid var(--line-strong);
    box-shadow:
      0 20px 50px -12px rgb(0 0 0 / 0.5),
      0 0 0 1px rgb(0 0 0 / 0.05);
    backdrop-filter: blur(16px);
  }
  .head {
    display: flex;
    align-items: center;
    gap: 10px;
    padding: 12px 12px 10px 16px;
  }
  h2 {
    margin: 0;
    font-size: 14px;
    font-weight: 650;
  }
  .sub {
    flex: 1;
    min-width: 0;
    overflow: hidden;
    font-size: 12px;
    color: var(--faint);
    white-space: nowrap;
    text-overflow: ellipsis;
  }
  .x {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 34px;
    height: 34px;
    border-radius: 9px;
    color: var(--muted);
  }
  .x:hover {
    background: var(--surface-3);
    color: var(--fg);
  }
  .tabs {
    display: flex;
    gap: 2px;
    padding: 0 12px;
    border-bottom: 1px solid var(--line);
  }
  .tab {
    display: inline-flex;
    align-items: center;
    gap: 7px;
    height: 36px;
    padding: 0 12px;
    margin-bottom: -1px;
    border-radius: 8px 8px 0 0;
    border-bottom: 2px solid transparent;
    font-size: 12.5px;
    font-weight: 550;
    color: var(--muted);
  }
  .tab:hover {
    background: var(--surface-2);
    color: var(--fg);
  }
  .tab[aria-selected='true'] {
    border-bottom-color: var(--accent);
    color: var(--fg);
  }
  .tab[aria-selected='true'] :global(svg) {
    color: var(--accent);
  }
  .badge {
    min-width: 16px;
    height: 16px;
    padding: 0 5px;
    border-radius: 999px;
    background: var(--accent);
    color: var(--accent-fg);
    font-size: 10.5px;
    font-weight: 700;
    line-height: 16px;
    text-align: center;
    font-variant-numeric: tabular-nums;
  }
  :focus-visible {
    outline: 2px solid var(--accent);
    outline-offset: 2px;
  }
  .body {
    flex: 1;
    min-height: 0;
    overflow-y: auto;
    padding: 4px 16px 16px;
    outline: none;
  }
  .sec {
    display: flex;
    align-items: center;
    gap: 8px;
    margin: 14px 4px 8px;
    font-size: 11px;
    font-weight: 600;
    letter-spacing: 0.05em;
    text-transform: uppercase;
    color: var(--faint);
  }
  .sec:first-child {
    margin-top: 6px;
  }
  .scope {
    padding: 0 6px;
    border-radius: 999px;
    border: 1px solid var(--line-strong);
    font-size: 10.5px;
    font-weight: 550;
    letter-spacing: 0.02em;
    text-transform: none;
    color: var(--muted);
  }
  .grid {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(104px, 1fr));
    gap: 6px;
  }
  .grid.three {
    grid-template-columns: repeat(3, minmax(0, 1fr));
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
  .tpl:hover:not(:disabled) {
    background: var(--surface-2);
    color: var(--fg);
  }
  .tpl:disabled {
    opacity: 0.4;
    cursor: not-allowed;
  }
  .tpl.current {
    border-color: var(--accent);
    background: var(--accent-soft);
    color: var(--fg);
  }
  .tpl svg rect {
    fill: var(--surface-3);
    stroke: var(--line-strong);
    stroke-width: 1;
  }
  .tpl svg rect.main {
    fill: color-mix(in srgb, var(--accent) 22%, var(--surface-3));
    stroke: color-mix(in srgb, var(--accent) 55%, transparent);
  }
  .tpl.current svg rect.main {
    fill: color-mix(in srgb, var(--accent) 40%, var(--surface-3));
  }
  .hint {
    margin: 2px 4px 4px;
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
  /* Tablet and Phone: text options ("Desktop grid", "16 columns") plus the arrow need more than a number */
  .dev-select {
    width: auto; /* as wide as its longest option, in any language */
    min-width: 132px;
    max-width: 100%;
  }
  .check {
    display: flex;
    align-items: center;
    gap: 10px;
    margin-top: 2px;
    padding: 6px 8px;
    border-radius: 8px;
    font-size: 12.5px;
    color: var(--muted);
    cursor: pointer;
  }
  .check:hover {
    background: var(--surface-2);
  }
  .check :global(b) {
    color: var(--fg);
    font-weight: 600;
  }
  .check input {
    flex: none;
    width: 16px;
    height: 16px;
    accent-color: var(--accent);
  }
  .check span {
    flex: 1;
  }
  .grid + .check {
    margin-top: 8px;
  }
  .check :global(code) {
    font-family: ui-monospace, monospace;
    font-size: 0.92em;
    color: var(--fg);
  }
  .foot {
    display: flex;
    align-items: center;
    gap: 6px;
    margin: 0;
    padding: 8px 16px;
    border-top: 1px solid var(--line);
    font-size: 11.5px;
    color: var(--faint);
  }
  .grow {
    flex: 1;
  }
  .foot :global(kbd) {
    padding: 0 5px;
    border-radius: 5px;
    border: 1px solid var(--line-strong);
    background: var(--surface-2);
    font: inherit;
    font-size: 11px;
    font-weight: 600;
    color: var(--muted);
  }
</style>

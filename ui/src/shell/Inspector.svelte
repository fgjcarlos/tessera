<script>
  import Icon from '../lib/Icon.svelte';
  import IconPicker from './IconPicker.svelte';
  import StatesField from './StatesField.svelte';
  import LimitsField from './LimitsField.svelte';
  import OptionsField from './OptionsField.svelte';
  import ColumnsField from './ColumnsField.svelte';
  import FormFieldsField from './FormFieldsField.svelte';
  import MediaDialog from './MediaDialog.svelte';
  import { onDestroy } from 'svelte';
  import { ui } from '../lib/store.svelte.js';
  import { CATALOG, sharedFields, PAYLOAD_TYPES } from '../lib/catalog.js';
  import { signalsFor } from '../lib/equipment.js';
  import { REGIONS, TEMPLATES, regionsOf, regionFor, isScreen } from '../lib/regions.js';
  import { DEVICES } from '../lib/device.js';
  import { shown as layoutShown } from '../builder/preview.svelte.js';
  import { media, openMedia } from '../lib/media-request.svelte.js';
  import TagPicker from './TagPicker.svelte';
  import TagHint from './TagHint.svelte';
  import { openSettings } from '../builder/settings-request.svelte.js';
  import { openSynoptic } from '../builder/synoptic/request.svelte.js';
  import {
    layout,
    begin,
    end,
    set,
    setField,
    fieldValue,
    geom,
    pageGeom,
    resizeTo,
    append,
    setPage,
    changePage,
    appGeom,
    setHidden,
    isLocked,
    frozen,
    lockable,
    ownLocked,
    setLocked,
  } from '../lib/layout.svelte.js';
  import { t } from '../lib/i18n.js';

  let { page, widgets = [] } = $props();
  let open = $state(true);

  const WIDTH = 300;
  const MIXED = Symbol('mixed');
  const GROUPS = ['Content', 'Appearance', 'Behaviour'];

  const sel = $derived(widgets.filter((w) => layout.selected.includes(w.id)));
  const ids = $derived(sel.map((w) => w.id));
  const types = $derived(sel.map((w) => w.type));
  const fields = $derived(sharedFields(types));
  // Notifications and other page-less widgets have no size or region.
  const pageless = $derived(sel.some((w) => CATALOG[w.type]?.placement === 'none'));
  // The size and position fields are the desktop geometry: read-only while the preview shows another layout (#137).
  const onDesktop = $derived(layoutShown() === 'desktop');
  const pg = $derived(page ? pageGeom(page) : null);
  const app = $derived(appGeom(ui.app));
  const regions = $derived(pg ? regionsOf(pg.layout) : ['main']);
  const screen = $derived(!!pg && isScreen(pg.layout)); // process screen: one column, the first widget fills the page
  // a section is a frame on the grid: no stack regions (the drag says the same)
  const hasSection = $derived(sel.some((w) => w.type === 'section'));

  const SWATCH = {
    accent: 'var(--accent)',
    neutral: 'var(--fg)',
    success: 'var(--ok)',
    warning: 'var(--warn)',
    danger: 'var(--alarm)',
    teal: '#2dd4bf',
    blue: '#60a5fa',
    violet: '#a78bfa',
    amber: '#fbbf24',
  };

  $effect(() => {
    const root = document.documentElement;
    root.style.setProperty('--edit-right', open ? `${WIDTH}px` : '0px');
    return () => root.style.removeProperty('--edit-right');
  });

  /** Shared value across the selection, or MIXED. */
  function valueOf(key) {
    const vals = sel.map((w) => fieldValue(w, key));
    return vals.every((v) => JSON.stringify(v) === JSON.stringify(vals[0])) ? vals[0] : MIXED;
  }
  function geomOf(key) {
    const vals = sel.map((w) => geom(w)[key]);
    return vals.every((v) => v === vals[0]) ? vals[0] : MIXED;
  }
  const shown = (v) => (v === MIXED || v === undefined || v === null ? '' : v);

  // Per-device layout (#105): hide on phone / tablet, phone order and rows (empty = automatic).
  function hiddenOn(device) {
    const vals = sel.map((w) => geom(w).hideOn.includes(device));
    return vals.every((v) => v === vals[0]) ? vals[0] : MIXED;
  }
  const hide = (device, on) => setHidden(ids, device, on);

  // Lock (#107): the toggle is the widget's own lock; geometry fields are off while anything selected is locked
  // by it or by its section (or is a section holding a locked widget).
  const lockState = $derived.by(() => {
    const v = sel.map((w) => ownLocked(w.id));
    return v.every((x) => x === v[0]) ? v[0] : MIXED;
  });
  const anyFrozen = $derived(sel.some((w) => frozen(w.id)));
  const byFrame = $derived(sel.some((w) => isLocked(w.id) && !ownLocked(w.id)));
  function phoneKey(key, raw, min, max) {
    const n = raw === '' ? null : Math.min(max, Math.max(min, Math.round(Number(raw))));
    if (n !== null && !Number.isFinite(n)) return;
    oneStep(() => ids.forEach((id) => set(id, { [key]: n })));
  }

  // Text-like fields: one undo step per focus, live preview while typing.
  const startEdit = () => begin('inspector');
  const stopEdit = () => end();
  function oneStep(fn) {
    begin('inspector');
    fn();
    end();
  }
  function num(raw, f) {
    if (raw === '') return f.optional ? '' : undefined;
    const n = Number(raw);
    return Number.isFinite(n) ? n : undefined;
  }

  /** Fields with `when: { key: [values] }` show only while every selected widget matches. */
  function visible(f) {
    if (!f.when) return true;
    return Object.entries(f.when).every(([k, vals]) => sel.every((w) => vals.includes(fieldValue(w, k))));
  }

  /** Option-specific default sizes: resize widgets that still have one of the defaults. */
  function resizeFor(sizes, option) {
    const to = sizes[option];
    if (!to) return;
    const defaults = Object.values(sizes);
    for (const w of sel) {
      if (frozen(w.id)) continue;
      const g = geom(w);
      if (defaults.some(([a, b]) => g.width === a && g.height === b)) set(w.id, { width: to[0], height: to[1] });
    }
  }

  /** Option-specific defaults (e.g. a template's starter code): replaced only while untouched. */
  function presetFor(presets, option) {
    const to = presets[option];
    if (!to) return;
    for (const [key, value] of Object.entries(to)) {
      const defaults = Object.values(presets).map((p) => p[key]);
      const untouched = sel.filter((w) => defaults.includes(fieldValue(w, key))).map((w) => w.id);
      if (untouched.length) setField(untouched, key, value);
    }
  }
</script>

{#snippet field(f)}
  {@const v = valueOf(f.key)}
  <div class="field" class:wide={f.type === 'toggle'}>
    {#if f.type !== 'toggle'}<span class="lbl">{t(f.label)}</span>{/if}
    {#if f.type === 'text'}
      <input
        type="text"
        value={shown(v)}
        aria-label={t(f.label)}
        placeholder={v === MIXED ? t('Mixed') : t(f.placeholder ?? '')}
        onfocus={startEdit}
        onblur={stopEdit}
        oninput={(e) => setField(ids, f.key, e.currentTarget.value)}
        onkeydown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
      />
      {#if f.key === 'prefix' || f.key === 'topic'}
        <TagHint value={shown(v)} onpick={(name) => oneStep(() => setField(ids, f.key, name))} />
      {/if}
    {:else if f.type === 'tag' && f.list}
      <!-- a chart's tags (#268): one picker per tag and an empty one to add the next -->
      {@const list = Array.isArray(v) ? v : []}
      {#if v === MIXED}
        <p class="note">{t('Select one widget to edit its tags.')}</p>
      {:else}
        {#each [...list, ''] as tag, i (i)}
          <div class="sig">
            <TagPicker
              value={tag}
              placeholder={i < list.length ? '' : list.length ? t('add a tag') : t(f.placeholder ?? '')}
              label="{t(f.label)} {i + 1}"
              scope="{ids.join()}:{i}"
              onfocus={startEdit}
              onblur={stopEdit}
              oninput={(value) => {
                const next = list.slice();
                next[i] = value;
                while (next.at(-1) === '') next.pop(); // an emptied middle one stays blank: the runtime ignores it
                setField(ids, f.key, next);
              }}
            />
          </div>
        {/each}
      {/if}
    {:else if f.type === 'tag'}
      <TagPicker
        value={shown(v)}
        placeholder={v === MIXED ? t('Mixed') : t(f.placeholder ?? '')}
        label={t(f.label)}
        scope={ids.join()}
        onfocus={startEdit}
        onblur={stopEdit}
        oninput={(value) => setField(ids, f.key, value)}
      />
    {:else if f.type === 'signal-tags'}
      <!-- an equipment widget: one tag per signal (its template's or its own); an empty one follows <prefix>/<Signal> -->
      {@const kind = valueOf('kind')}
      {@const prefix = valueOf('prefix')}
      {#if kind === MIXED}
        <p class="note">{t('Select widgets of one kind to bind their signals.')}</p>
      {:else}
        {#each Object.entries(signalsFor(kind, undefined, valueOf('signals'))) as [sig, d] (sig)}
          <div class="sig">
            <span class="lbl">{t(d.label)}</span>
            <TagPicker
              value={shown(v)?.[sig] ?? ''}
              placeholder={prefix === MIXED ? t('Mixed') : prefix ? `${prefix}/${sig}` : t('not bound')}
              label="{t(f.label)}: {t(d.label)}"
              scope="{ids.join()}:{sig}"
              onfocus={startEdit}
              onblur={stopEdit}
              oninput={(value) =>
                setField(
                  ids,
                  f.key,
                  Object.fromEntries(Object.entries({ ...shown(v), [sig]: value }).filter(([, tag]) => tag)),
                )}
            />
          </div>
        {/each}
      {/if}
    {:else if f.type === 'image'}
      <div class="row">
        <input
          type="text"
          value={shown(v)}
          placeholder={v === MIXED ? t('Mixed') : t(f.placeholder ?? '')}
          aria-label={t(f.label)}
          onfocus={startEdit}
          onblur={stopEdit}
          oninput={(e) => setField(ids, f.key, e.currentTarget.value)}
          onkeydown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
        />
        <button
          class="library"
          aria-label={t('Choose from the media library: {name}', { name: t(f.label) })}
          title={t('Choose from the media library')}
          onclick={() => openMedia({ onpick: (url) => oneStep(() => setField(ids, f.key, url)) })}
        >
          <Icon name="image" size={15} />
        </button>
      </div>
    {:else if f.type === 'code'}
      <textarea
        class="code-input"
        rows="14"
        spellcheck="false"
        autocapitalize="off"
        autocomplete="off"
        value={shown(v)}
        placeholder={v === MIXED ? t('Mixed') : ''}
        aria-label={t(f.label)}
        onfocus={startEdit}
        onblur={stopEdit}
        oninput={(e) => setField(ids, f.key, e.currentTarget.value)}></textarea>
    {:else if f.type === 'number'}
      <input
        type="number"
        aria-label={t(f.label)}
        value={shown(v)}
        min={f.min}
        max={f.max}
        step={f.step ?? 'any'}
        placeholder={v === MIXED ? t('Mixed') : t(f.placeholder ?? '')}
        onfocus={startEdit}
        onblur={stopEdit}
        oninput={(e) => {
          const n = num(e.currentTarget.value, f);
          if (n !== undefined) setField(ids, f.key, n);
        }}
        onkeydown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
      />
    {:else if f.type === 'select'}
      <select
        value={v === MIXED ? '' : (v ?? '')}
        aria-label={t(f.label)}
        onchange={(e) => oneStep(() => setField(ids, f.key, e.currentTarget.value))}
      >
        {#if v === MIXED}<option value="" disabled>{t('Mixed')}</option>{/if}
        {#if f.options.some((o) => o.group)}
          {#each [...new Set(f.options.map((o) => o.group))] as g (g)}
            <optgroup label={t(g)}>
              {#each f.options.filter((o) => o.group === g) as o (o.value)}<option value={o.value}>
                  {t(o.label)}
                </option>{/each}
            </optgroup>
          {/each}
        {:else}
          {#each f.options as o (o.value)}<option value={o.value}>{t(o.label)}</option>{/each}
        {/if}
      </select>
    {:else if f.type === 'segmented'}
      <div class="seg" role="radiogroup" aria-label={t(f.label)}>
        {#each f.options as o (o.value)}
          <button
            role="radio"
            aria-checked={v === o.value}
            class:on={v === o.value}
            onclick={() =>
              oneStep(() => {
                setField(ids, f.key, o.value);
                if (f.sizes) resizeFor(f.sizes, o.value);
                if (f.presets) presetFor(f.presets, o.value);
              })}
          >
            {t(o.label)}
          </button>
        {/each}
      </div>
    {:else if f.type === 'swatch'}
      <div class="swatches" role="radiogroup" aria-label={t(f.label)}>
        {#each f.options as o (o)}
          <button
            role="radio"
            aria-checked={v === o}
            aria-label={t(o)}
            title={t(o)}
            class="sw"
            class:on={v === o}
            style:--c={SWATCH[o]}
            onclick={() => oneStep(() => setField(ids, f.key, o))}
          ></button>
        {/each}
      </div>
    {:else if f.type === 'toggle'}
      <label class="toggle">
        <input
          type="checkbox"
          checked={v === true || v === 'true'}
          indeterminate={v === MIXED}
          onchange={(e) => oneStep(() => setField(ids, f.key, e.currentTarget.checked))}
        />
        <span>{t(f.label)}</span>
      </label>
    {:else if f.type === 'icon'}
      <IconPicker
        value={v === MIXED ? '' : (v ?? '')}
        placeholder={v === MIXED ? t('Mixed') : t('none')}
        onchange={(name) => oneStep(() => setField(ids, f.key, name))}
      />
    {:else if f.type === 'states'}
      <StatesField
        value={v === MIXED ? null : v}
        colors={f.options}
        swatch={SWATCH}
        onedit={(list) => setField(ids, f.key, list)}
        onstep={(list) => oneStep(() => setField(ids, f.key, list))}
        onfocus={startEdit}
        onblur={stopEdit}
      />
    {:else if f.type === 'limits'}
      <LimitsField
        value={v === MIXED ? null : v}
        colors={f.options}
        sides={!!valueOf('rightSeries')}
        onedit={(list) => setField(ids, f.key, list)}
        onstep={(list) => oneStep(() => setField(ids, f.key, list))}
        onfocus={startEdit}
        onblur={stopEdit}
      />
    {:else if f.type === 'options'}
      <OptionsField
        value={v === MIXED ? null : v}
        onedit={(list) => setField(ids, f.key, list)}
        onstep={(list) => oneStep(() => setField(ids, f.key, list))}
        onfocus={startEdit}
        onblur={stopEdit}
      />
    {:else if f.type === 'columns'}
      <ColumnsField
        value={v === MIXED ? null : v}
        rows={sel[0]?.state?.rows ?? []}
        onedit={(list) => setField(ids, f.key, list)}
        onstep={(list) => oneStep(() => setField(ids, f.key, list))}
        onfocus={startEdit}
        onblur={stopEdit}
      />
    {:else if f.type === 'formfields'}
      <FormFieldsField
        value={v === MIXED ? null : v}
        onedit={(list) => setField(ids, f.key, list)}
        onstep={(list) => oneStep(() => setField(ids, f.key, list))}
        onfocus={startEdit}
        onblur={stopEdit}
      />
    {:else if f.type === 'payload'}
      {@const kind = valueOf('payloadType')}
      <div class="row">
        <select
          class="type"
          value={kind === MIXED ? '' : (kind ?? 'str')}
          onchange={(e) => oneStep(() => setField(ids, 'payloadType', e.currentTarget.value))}
          aria-label={t('Payload type')}
        >
          {#each PAYLOAD_TYPES as o (o.value)}<option value={o.value}>{t(o.label)}</option>{/each}
        </select>
        <input
          type="text"
          value={shown(v)}
          aria-label={t(f.label)}
          placeholder={v === MIXED ? t('Mixed') : t('value sent on press')}
          onfocus={startEdit}
          onblur={stopEdit}
          oninput={(e) => setField(ids, f.key, e.currentTarget.value)}
        />
      </div>
    {/if}
  </div>
{/snippet}

{#if open}
  <aside class="inspector bui" style:width="{WIDTH}px" aria-label={t('Properties')}>
    <header>
      {#if sel.length === 1}
        {@const c = CATALOG[sel[0].type]}
        <span class="kind"><Icon name={c?.icon ?? 'square'} size={15} /></span>
        <span class="title">
          <b>{t(c?.label ?? sel[0].type)}</b>
          <small>{sel[0].props?.label || sel[0].props?.title || t('untitled')}</small>
        </span>
      {:else if sel.length > 1}
        <span class="kind"><Icon name="layers" size={15} /></span>
        <span class="title">
          <b>{t('{n} widgets', { n: sel.length })}</b><small>
            {new Set(types).size === 1 ? t('same type') : t('mixed types')}
          </small>
        </span>
      {:else}
        <span class="kind"><Icon name="file" size={15} /></span>
        <span class="title"><b>{t('Page & app')}</b><small>{t('select a widget to edit it')}</small></span>
      {/if}
      <button class="icon-btn" onclick={() => (open = false)} aria-label={t('Hide properties')}>
        <Icon name="panel-right-close" size={16} />
      </button>
    </header>

    <div class="body">
      {#if sel.length}
        {#if sel.length === 1 && sel[0].type === 'synoptic'}
          <section>
            <!-- a widget the builder just made is not a node yet: apply it first -->
            <button
              class="link"
              disabled={sel[0].pending}
              title={sel[0].pending ? t('Apply the new widget first') : undefined}
              onclick={() => openSynoptic(sel[0].id)}
            >
              <Icon name="pencil-ruler" size={14} />
              {t('Edit synoptic')}
            </button>
            <p class="note">{t('Draw the diagram: symbols, pipes and their tag bindings.')}</p>
          </section>
        {/if}
        {#each GROUPS as g (g)}
          {@const fs = fields.filter((f) => f.group === g && visible(f))}
          {#if fs.length}
            <section>
              <h2>{t(g)}</h2>
              {#each fs as f (f.key)}{@render field(f)}{/each}
            </section>
          {/if}
        {/each}
        {#if new Set(types).size > 1}
          <p class="note">
            {t(
              fields.length
                ? 'These widgets are of different types: only their card and layout can be edited together.'
                : 'These widgets are of different types: only their layout can be edited together.',
            )}
          </p>
        {/if}

        {#if !pageless}
          <section>
            <h2>{t('Layout')}</h2>
            <label class="toggle">
              <input
                type="checkbox"
                checked={lockState === true}
                indeterminate={lockState === MIXED}
                disabled={!sel.some((w) => lockable(w.id))}
                onchange={(e) => setLocked(ids, e.currentTarget.checked)}
              />
              <span>{t('Lock position and size')}</span>
            </label>
            {#if anyFrozen}
              <p class="note">
                {t(
                  byFrame
                    ? 'Locked by its section. Unlock to change size, position or region.'
                    : 'Locked. Unlock to change size, position or region.',
                )}
              </p>
            {/if}
            {#if !onDesktop}
              <p class="note">
                {t(
                  'Edit on Desktop: width, height and position are the desktop layout. Phone order and rows are below.',
                )}
              </p>
            {/if}
            {#if screen}
              <p class="note">
                {t(
                  'Process screen: the first widget of the page fills the screen, whatever its size here. The others stack below it.',
                )}
              </p>
            {/if}
            <div class="grid2">
              <div class="field">
                <span class="lbl">{t('Width')}</span>
                {#if screen || sel.some((w) => REGIONS[geom(w).region]?.kind === 'stack' && regions.includes(geom(w).region))}
                  <input type="text" aria-label={t('Width')} value={t('column')} disabled />
                {:else}
                  {@const wv = geomOf('width')}
                  <input
                    type="number"
                    min="1"
                    max={app.gridCols}
                    aria-label={t('Width')}
                    disabled={!onDesktop || anyFrozen}
                    value={shown(wv)}
                    placeholder={t('Mixed')}
                    onchange={(e) =>
                      resizeTo(ids, { width: Math.min(app.gridCols, Math.max(1, Number(e.currentTarget.value) || 1)) })}
                  />
                {/if}
              </div>
              <div class="field">
                <span class="lbl">{t('Height')}</span>
                {#if true}
                  {@const hv = geomOf('height')}
                  <input
                    type="number"
                    min="1"
                    max="99"
                    aria-label={t('Height')}
                    disabled={!onDesktop || anyFrozen}
                    value={shown(hv)}
                    placeholder={t('Mixed')}
                    onchange={(e) =>
                      resizeTo(ids, { height: Math.min(99, Math.max(1, Number(e.currentTarget.value) || 1)) })}
                  />
                {/if}
              </div>
            </div>
            {#if sel.length === 1 && !screen && REGIONS[regionFor(geom(sel[0]).region, pg?.layout)]?.kind !== 'stack'}
              {@const g = geom(sel[0])}
              <!-- free placement (#73): the cell of the top-left corner, counted from 1 -->
              <div class="grid2">
                <div class="field">
                  <span class="lbl">{t('Column')}</span>
                  <input
                    type="number"
                    min="1"
                    max={app.gridCols + 1 - g.width}
                    aria-label={t('Column')}
                    disabled={!onDesktop || anyFrozen}
                    value={g.col != null ? g.col + 1 : ''}
                    placeholder={t('auto')}
                    onchange={(e) => resizeTo(ids, { col: Math.max(0, (Number(e.currentTarget.value) || 1) - 1) })}
                  />
                </div>
                <div class="field">
                  <span class="lbl">{t('Row')}</span>
                  <input
                    type="number"
                    min="1"
                    aria-label={t('Row')}
                    disabled={!onDesktop || anyFrozen}
                    value={g.row != null ? g.row + 1 : ''}
                    placeholder={t('auto')}
                    onchange={(e) => resizeTo(ids, { row: Math.max(0, (Number(e.currentTarget.value) || 1) - 1) })}
                  />
                </div>
              </div>
            {/if}
            {#if regions.length > 1}
              {@const rv = geomOf('region')}
              <div class="field">
                <span class="lbl">{t('Region')}</span>
                <select
                  aria-label={t('Region')}
                  value={rv === MIXED ? '' : rv}
                  disabled={anyFrozen}
                  onchange={(e) => {
                    const region = e.currentTarget.value;
                    if (hasSection && REGIONS[region].kind === 'stack') return;
                    oneStep(() => {
                      ids.forEach((id) => set(id, { region, phoneOrder: null })); // the phone position was in the old region
                      if (page) append(page.id, ids); // below everything in the new region
                    });
                  }}
                >
                  {#if rv === MIXED}<option value="">{t('Mixed')}</option>{/if}
                  {#each regions as r (r)}
                    <option value={r} disabled={hasSection && REGIONS[r].kind === 'stack'}>
                      {t(REGIONS[r].label)}
                    </option>
                  {/each}
                </select>
                {#if hasSection}<p class="note">{t('Sections go in grid regions')}</p>{/if}
              </div>
            {/if}
          </section>
          <section>
            <h2>{t('Phone and tablet')}</h2>
            {#each DEVICES as d (d)}
              {@const hv = hiddenOn(d)}
              <label class="toggle">
                <input
                  type="checkbox"
                  checked={hv === true}
                  indeterminate={hv === MIXED}
                  onchange={(e) => hide(d, e.currentTarget.checked)}
                />
                <span>{t(d === 'phone' ? 'Hide on phone' : 'Hide on tablet')}</span>
              </label>
            {/each}
            <div class="grid2">
              <div class="field">
                <span class="lbl">{t('Phone order')}</span>
                <input
                  type="number"
                  min="0"
                  max="999"
                  aria-label={t('Phone order')}
                  disabled={anyFrozen}
                  title={t('Position on phones, from 0 (empty: reading order)')}
                  value={shown(geomOf('phoneOrder'))}
                  placeholder={geomOf('phoneOrder') === MIXED ? t('Mixed') : t('auto')}
                  onchange={(e) => phoneKey('phoneOrder', e.currentTarget.value, 0, 999)}
                />
              </div>
              <div class="field">
                <span class="lbl">{t('Phone rows')}</span>
                <input
                  type="number"
                  min="1"
                  max="99"
                  aria-label={t('Phone rows')}
                  disabled={anyFrozen}
                  title={t('Height on phones in rows (empty: same as desktop)')}
                  value={shown(geomOf('phoneHeight'))}
                  placeholder={geomOf('phoneHeight') === MIXED ? t('Mixed') : t('auto')}
                  onchange={(e) => phoneKey('phoneHeight', e.currentTarget.value, 1, 99)}
                />
              </div>
            </div>
          </section>
        {/if}
      {:else if page && pg}
        <section>
          <h2>{t('Page')}</h2>
          <div class="field">
            <span class="lbl">{t('Title')}</span>
            <input
              type="text"
              aria-label={t('Title')}
              value={pg.title}
              onfocus={startEdit}
              onblur={stopEdit}
              oninput={(e) => e.currentTarget.value.trim() && setPage(page.id, { title: e.currentTarget.value })}
              onkeydown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
            />
          </div>
          <div class="field">
            <span class="lbl">{t('Icon')}</span>
            <IconPicker value={pg.icon} onchange={(name) => changePage(page.id, { icon: name })} />
          </div>
          <div class="field">
            <span class="lbl">{t('Layout')}</span>
            <select
              aria-label={t('Layout')}
              value={pg.layout}
              onchange={(e) => changePage(page.id, { layout: e.currentTarget.value })}
            >
              {#each Object.entries(TEMPLATES) as [id, tpl] (id)}<option value={id}>{t(tpl.label)}</option>{/each}
            </select>
          </div>
          <label class="toggle">
            <input
              type="checkbox"
              checked={pg.fit}
              disabled={screen}
              onchange={(e) => changePage(page.id, { fit: e.currentTarget.checked })}
            />
            <span>{t(screen ? 'Fit to screen (not used by a process screen)' : 'Fit to screen')}</span>
          </label>
          <label class="toggle">
            <input
              type="checkbox"
              checked={pg.fullWidth}
              onchange={(e) => changePage(page.id, { fullWidth: e.currentTarget.checked })}
            />
            <span>{t('Full width')}</span>
          </label>
          <label class="toggle">
            <input
              type="checkbox"
              checked={pg.replay}
              onchange={(e) => changePage(page.id, { replay: e.currentTarget.checked })}
            />
            <span>{t('Shift replay')}</span>
          </label>
          <label class="toggle">
            <input
              type="checkbox"
              checked={pg.startHidden}
              onchange={(e) => changePage(page.id, { startHidden: e.currentTarget.checked })}
            />
            <span>{t('Start hidden')}</span>
          </label>
        </section>

        {#if ui.app.id}
          <section>
            <h2>{t('Dashboard')}</h2>
            <button class="link" onclick={() => openSettings()}>
              <Icon name="settings" size={14} />
              {t('Dashboard settings…')}
            </button>
            <p class="note">
              {t('Grid, navigation, theme, accent, title, logos, font, density, corner radius and custom CSS.')}
            </p>
          </section>
        {/if}
      {/if}
    </div>
  </aside>
{:else}
  <button class="reopen" onclick={() => (open = true)} title={t('Show properties')} aria-label={t('Show properties')}>
    <Icon name="sliders-vertical" size={18} />
  </button>
{/if}
<!-- outside the `aside`: the library dialog is opened from a widget field and from the settings dialog, and it is
     modal at any width (the aside is hidden below 1024 px) -->
{#if media.open}<MediaDialog />{/if}

<style>
  .inspector {
    position: fixed;
    top: 0;
    right: 0;
    bottom: 0;
    z-index: 35;
    display: none;
    flex-direction: column;
    border-left: 1px solid var(--line-strong);
    background: color-mix(in srgb, var(--surface) 96%, transparent);
    backdrop-filter: blur(16px);
  }
  @media (min-width: 1024px) {
    .inspector {
      display: flex;
    }
  }
  header {
    display: flex;
    align-items: center;
    gap: 10px;
    padding: 14px 12px 12px 14px;
    border-bottom: 1px solid var(--line);
  }
  .kind {
    display: grid;
    place-items: center;
    flex-shrink: 0;
    width: 30px;
    height: 30px;
    border-radius: 8px;
    background: var(--accent-soft);
    color: var(--accent);
  }
  .title {
    display: flex;
    flex: 1;
    min-width: 0;
    flex-direction: column;
  }
  .title b {
    font-size: 13px;
  }
  .title small {
    overflow: hidden;
    font-size: 11.5px;
    color: var(--muted);
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .body {
    flex: 1;
    overflow-y: auto;
    padding: 4px 14px 120px;
  }
  section {
    padding: 12px 0 6px;
    border-bottom: 1px solid var(--line);
  }
  section:last-child {
    border-bottom: 0;
  }
  h2 {
    margin: 0 0 10px;
    font-size: 11px;
    font-weight: 600;
    letter-spacing: 0.05em;
    text-transform: uppercase;
    color: var(--faint);
  }
  .field {
    display: flex;
    flex-direction: column;
    gap: 5px;
    margin-bottom: 11px;
  }
  .lbl {
    font-size: 12px;
    color: var(--muted);
  }
  .sig {
    display: flex;
    flex-direction: column;
    gap: 3px;
  }
  .note {
    margin: 0;
    font-size: 12px;
    color: var(--muted);
  }
  input[type='text'],
  input[type='number'],
  select {
    width: 100%;
    height: 32px;
    padding: 0 9px;
    border-radius: 8px;
    border: 1px solid var(--line-strong);
    background: var(--surface-2);
    color: var(--fg);
    font: inherit;
    font-size: 12.5px;
  }
  .code-input {
    width: 100%;
    min-height: 120px;
    padding: 8px 9px;
    border-radius: 8px;
    border: 1px solid var(--line-strong);
    background: var(--surface-2);
    color: var(--fg);
    font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
    font-size: 11.5px;
    line-height: 1.45;
    tab-size: 2;
    white-space: pre;
    resize: vertical;
  }
  input:focus,
  select:focus,
  .code-input:focus {
    outline: none;
    border-color: var(--accent);
  }
  input:disabled {
    color: var(--faint);
  }
  input::placeholder {
    color: var(--faint);
  }
  .grid2 {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 8px;
  }
  .row {
    display: flex;
    gap: 6px;
  }
  .row .type {
    width: 96px;
    flex-shrink: 0;
  }
  .library {
    display: grid;
    place-items: center;
    width: 32px;
    flex-shrink: 0;
    border-radius: 8px;
    border: 1px solid var(--line-strong);
    background: var(--surface-2);
    color: var(--muted);
  }
  .library:hover {
    border-color: color-mix(in srgb, var(--accent) 50%, var(--line-strong));
    color: var(--accent);
  }
  .seg {
    display: flex;
    padding: 3px;
    border-radius: 9px;
    background: var(--surface-3);
  }
  .seg button {
    flex: 1;
    height: 26px;
    border-radius: 6px;
    font-size: 12px;
    color: var(--muted);
  }
  .seg button:hover {
    color: var(--fg);
  }
  .seg button.on {
    background: var(--surface);
    color: var(--fg);
    font-weight: 600;
    box-shadow: 0 1px 2px rgb(0 0 0 / 0.25);
  }
  .swatches {
    display: flex;
    gap: 8px;
  }
  .sw {
    width: 26px;
    height: 26px;
    border-radius: 999px;
    background: var(--c);
    box-shadow:
      0 0 0 2px var(--surface),
      0 0 0 3px transparent;
    transition: box-shadow 0.15s;
  }
  .sw.on {
    box-shadow:
      0 0 0 2px var(--surface),
      0 0 0 4px var(--c);
  }
  .toggle {
    display: flex;
    align-items: center;
    gap: 9px;
    margin-bottom: 10px;
    font-size: 12.5px;
    cursor: pointer;
  }
  .toggle input {
    width: 16px;
    height: 16px;
    accent-color: var(--accent);
  }
  .note {
    margin: 12px 0 0;
    font-size: 12px;
    line-height: 1.5;
    color: var(--faint);
  }
  .link {
    display: inline-flex;
    align-items: center;
    gap: 7px;
    height: 32px;
    padding: 0 10px;
    border-radius: 8px;
    border: 1px solid var(--line-strong);
    background: var(--surface-2);
    color: var(--fg);
    font-size: 12.5px;
    font-weight: 550;
  }
  .link:hover:not(:disabled) {
    background: var(--surface-3);
  }
  .link:disabled {
    opacity: 0.5;
  }
  .icon-btn {
    display: grid;
    place-items: center;
    width: 28px;
    height: 28px;
    border-radius: 7px;
    color: var(--muted);
  }
  .icon-btn:hover {
    background: var(--surface-3);
    color: var(--fg);
  }
  .reopen {
    position: fixed;
    top: 72px;
    right: 12px;
    z-index: 35;
    display: none;
    place-items: center;
    width: 40px;
    height: 40px;
    border-radius: 12px;
    background: var(--surface-3);
    color: var(--fg);
    border: 1px solid var(--line-strong);
    box-shadow: 0 10px 30px -8px rgb(0 0 0 / 0.5);
  }
  @media (min-width: 1024px) {
    .reopen {
      display: grid;
    }
  }
</style>

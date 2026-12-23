<script>
  import { tick } from 'svelte';
  import Icon from '../lib/Icon.svelte';
  import SearchBox from './SearchBox.svelte';
  import Layers from './Layers.svelte';
  import Tags from './Tags.svelte';
  import { paletteRequest } from '../builder/palette-request.svelte.js';
  import { found, grouped, PAGE_TEMPLATES } from '../lib/catalog.js';
  import { thumbRects } from '../lib/regions-edit.js';
  import {
    layout,
    createWidget,
    addWidget,
    createFeedback,
    feedbackWidgets,
    discardCreated,
    requestDelete,
    applyTemplate,
    newPageFromTemplate,
    userTemplateLibrary,
    newPageFromUserTemplate,
    insertUserTemplate,
    userTemplateIssue,
  } from '../lib/layout.svelte.js';
  import { CATALOG } from '../lib/catalog.js';
  import { packs, loadTemplatePacks } from '../lib/template-packs.svelte.js';
  import { dispatch, ui } from '../lib/store.svelte.js';
  import { t } from '../lib/i18n.js';
  import Rich from './Rich.svelte';

  let { page } = $props();
  let open = $state(true);
  let query = $state('');
  let search = $state(); // the search input
  const TABS = [
    ['widgets', t('Widgets')],
    ['layers', t('Layers')],
    ['tags', t('Tags')],
  ];
  let tab = $state('widgets'); // 'widgets' | 'layers' (#107) | 'tags' (#158): builder-local, not remembered

  // "Add widget…" in the context menu: show the palette and focus its search
  $effect(() => {
    if (!paletteRequest.n) return;
    open = true;
    tab = 'widgets';
    tick().then(() => search?.focus());
  });

  // Left / Right switch tabs (ARIA tabs); the tab in use is the one in the tab order
  function tabKey(e) {
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
    e.preventDefault();
    const i = TABS.findIndex(([id]) => id === tab) + (e.key === 'ArrowRight' ? 1 : -1);
    tab = TABS[(i + TABS.length) % TABS.length][0];
    tick().then(() => e.currentTarget.querySelector('[aria-selected="true"]')?.focus());
  }

  const WIDTH = 280;
  // Widgets whose node set is disabled in Node-RED's Manage palette can't be created.
  const sections = $derived((ui.ext, grouped(query, layout.types))); // ui.ext: extension packages (#69)
  const hidden = $derived(
    layout.types ? Object.keys(CATALOG).filter((type) => !layout.types.includes(type)).length : 0,
  );
  const usable = (tpl) => !layout.types || tpl.widgets.every((w) => layout.types.includes(w.type));
  const templates = $derived(
    PAGE_TEMPLATES.filter(usable).filter((tpl) =>
      found(query, tpl.label, tpl.description, t(tpl.label), t(tpl.description), 'template page', t('Page templates')),
    ),
  );
  const savedTemplates = $derived(
    userTemplateLibrary().filter((entry) => found(query, entry.name, 'template page block', t('Page templates'))),
  );
  loadTemplatePacks();
  const installed = $derived(
    packs.list.filter((entry) =>
      found(query, entry.name, entry.description, entry.id, 'template page block', t('Page templates')),
    ),
  );
  const templateCount = $derived(templates.length + savedTemplates.length + installed.length);
  const total = $derived(sections.reduce((n, s) => n + s.items.length, 0) + templateCount);

  // Collapsed sections are a per-viewer preference.
  const KEY = 'tessera.palette.collapsed';
  let collapsed = $state(load());
  function load() {
    try {
      return JSON.parse(localStorage.getItem(KEY) || '{}');
    } catch {
      return {};
    }
  }
  function toggle(id) {
    collapsed = { ...collapsed, [id]: !collapsed[id] };
    try {
      localStorage.setItem(KEY, JSON.stringify(collapsed));
    } catch {}
  }

  // Shift the dashboard so the palette never covers widgets (desktop only).
  $effect(() => {
    const root = document.documentElement;
    root.style.setProperty('--edit-left', open ? `${WIDTH}px` : '0px');
    return () => root.style.removeProperty('--edit-left');
  });

  // Template drag: drop anywhere on the page to add its widgets there.
  let tdrag = $state(null); // { tpl, x, y, over }
  function startTemplate(e, tpl) {
    if (e.button !== 0 || !page) return;
    e.preventDefault();
    const x0 = e.clientX;
    const y0 = e.clientY;
    let moved = false;
    const move = (ev) => {
      if (!moved && Math.hypot(ev.clientX - x0, ev.clientY - y0) < 5) return;
      moved = true;
      const el = document.elementFromPoint(ev.clientX, ev.clientY);
      const over = !!el?.closest('main') && !el?.closest('.palette');
      tdrag = { tpl, x: ev.clientX, y: ev.clientY, over };
    };
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      const drop = moved && tdrag?.over;
      tdrag = null;
      if (drop) applyTemplate(tpl, page.id);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  }

  let savedError = $state(''); // why the last saved-template action failed, cleared on the next one
  function saved(fn) {
    savedError = '';
    try {
      fn();
    } catch (error) {
      savedError = error.message;
    }
  }

  function newPage(tpl) {
    const p = newPageFromTemplate(tpl);
    location.hash = `#/${p.path}`;
  }

  // Page-less widgets (notifications) are added with a click and listed under Feedback.
  const feedback = $derived(feedbackWidgets());
  function preview(f) {
    const p = f.props;
    dispatch({
      t: 'notify',
      id: f.id,
      key: `preview-${Date.now()}`,
      kind: p.kind,
      type: p.level,
      position: p.position,
      title: p.title || (p.kind === 'dialog' ? t('Confirm') : t('Notification')),
      text: t('Preview from the builder. Send msg.payload to set the text.'),
      timeout: p.timeout,
      ok: p.okLabel || 'OK',
      cancel: p.cancelLabel,
    });
  }

  // `detail` is 0 when the click comes from the keyboard or a screen reader; a mouse click adds nothing, it drags
  function press(e, c) {
    if (c.placement === 'none') createFeedback(c.type);
    else if (e.detail === 0 && page) addWidget(c.type, page.id);
  }

  function start(e, type) {
    if (CATALOG[type]?.placement === 'none') return; // click adds it
    if (e.button !== 0 || !page) return;
    e.preventDefault();
    const id = createWidget(type, page.id);
    layout.pendingDrag = { id, x: e.clientX, y: e.clientY };
  }
</script>

{#if tdrag}
  <div class="tghost bui" class:over={tdrag.over} style:left="{tdrag.x + 14}px" style:top="{tdrag.y + 14}px">
    <Icon name={tdrag.over ? 'plus' : 'layout-template'} size={14} />
    {tdrag.over
      ? t('Add “{name}” to {page}', { name: t(tdrag.tpl.label), page: page?.title ?? '' })
      : t(tdrag.tpl.label)}
  </div>
{/if}

{#if open}
  <aside class="palette bui" style:width="{WIDTH}px" aria-label={t('Components')}>
    <header>
      <span>{t('Components')}</span>
      <button
        class="icon-btn"
        onclick={() => (open = false)}
        title={t('Hide components')}
        aria-label={t('Hide components')}
      >
        <Icon name="panel-left-close" size={16} />
      </button>
    </header>

    <div class="tabs" role="tablist" aria-label={t('Palette')} tabindex="-1" onkeydown={tabKey}>
      {#each TABS as [id, text] (id)}
        <button
          role="tab"
          id="palette-tab-{id}"
          aria-selected={tab === id}
          aria-controls="palette-pane-{id}"
          tabindex={tab === id ? 0 : -1}
          onclick={() => (tab = id)}
        >
          {text}
        </button>
      {/each}
    </div>

    <div
      class="pane"
      id="palette-pane-layers"
      role="tabpanel"
      aria-labelledby="palette-tab-layers"
      hidden={tab !== 'layers'}
    >
      <Layers {page} visible={tab === 'layers'} />
    </div>

    <div class="pane" id="palette-pane-tags" role="tabpanel" aria-labelledby="palette-tab-tags" hidden={tab !== 'tags'}>
      <Tags {page} visible={tab === 'tags'} />
    </div>

    {#if tab === 'widgets'}
      <SearchBox
        bind:this={search}
        bind:value={query}
        label={t('Search components')}
        placeholder={t('Search components…')}
      />

      <div class="sections" id="palette-pane-widgets" role="tabpanel" aria-labelledby="palette-tab-widgets">
        {#each sections as s (s.id)}
          {@const shut = collapsed[s.id] && !query}
          <section>
            <button class="section-head" onclick={() => toggle(s.id)} aria-expanded={!shut}>
              <Icon name="chevron-right" size={14} class="chev {shut ? '' : 'open'}" />
              <span class="section-label">{t(s.label)}</span>
              <span class="section-count">{s.items.length}</span>
            </button>
            {#if !shut}
              <ul>
                {#each s.items as c (c.type)}
                  <li>
                    <button
                      class="item"
                      onpointerdown={(e) => start(e, c.type)}
                      onclick={(e) => press(e, c)}
                      disabled={!page && c.placement !== 'none'}
                      aria-label={t('Add {name}', { name: t(c.label) })}
                      title={c.placement === 'none'
                        ? t('Click to add a {name} (shows on every page)', { name: t(c.label).toLowerCase() })
                        : t('Drag {name} onto the page, or press Enter to add it', { name: t(c.label) })}
                    >
                      <span class="ico"><Icon name={c.icon} size={18} /></span>
                      <span class="text">
                        <span class="name">
                          {t(c.label)}<span class="size">
                            {c.placement === 'none' ? t('every page') : `${c.size[0]}×${c.size[1]}`}
                          </span>
                        </span>
                        <span class="desc">{t(c.description)}</span>
                      </span>
                    </button>
                  </li>
                {/each}
              </ul>
            {/if}
          </section>
        {/each}
        {#if feedback.length}
          {@const shut = collapsed.inUse && !query}
          <section>
            <button class="section-head" onclick={() => toggle('inUse')} aria-expanded={!shut}>
              <Icon name="chevron-right" size={14} class="chev {shut ? '' : 'open'}" />
              <span class="section-label">{t('Feedback on this dashboard')}</span>
              <span class="section-count">{feedback.length}</span>
            </button>
            {#if !shut}
              <ul>
                {#each feedback as f (f.id)}
                  {@const sel = layout.selected.includes(f.id)}
                  <li class="fb" class:sel>
                    <button
                      class="item fb-item"
                      onclick={() => (layout.selected = [f.id])}
                      aria-pressed={sel}
                      title={t('Select to edit in the inspector')}
                    >
                      <span class="ico"><Icon name={CATALOG[f.type].icon} size={16} /></span>
                      <span class="text">
                        <span class="name">
                          {f.props.title || (f.props.kind === 'dialog' ? t('Dialog') : t('Toast'))}
                          {#if f.pending}<span class="new">{t('new')}</span>{/if}
                        </span>
                        <span class="desc">{t(f.props.kind)} · {t(f.props.level)}</span>
                      </span>
                    </button>
                    <button class="mini" onclick={() => preview(f)} title={t('Preview')} aria-label={t('Preview')}>
                      <Icon name="eye" size={14} />
                    </button>
                    <button
                      class="mini danger"
                      onclick={() =>
                        f.pending ? discardCreated(f.id) : requestDelete([f.id], [f.props.title || t('notification')])}
                      title={t('Delete')}
                      aria-label={t('Delete')}
                    >
                      <Icon name="trash-2" size={14} />
                    </button>
                  </li>
                {/each}
              </ul>
            {/if}
          </section>
        {/if}
        {#if templateCount}
          {@const shut = collapsed.templates && !query}
          <section>
            <button class="section-head" onclick={() => toggle('templates')} aria-expanded={!shut}>
              <Icon name="chevron-right" size={14} class="chev {shut ? '' : 'open'}" />
              <span class="section-label">{t('Page templates')}</span>
              <span class="section-count">{templateCount}</span>
            </button>
            {#if !shut}
              <ul>
                {#each templates as tpl (tpl.id)}
                  <li class="tpl">
                    <button
                      class="item tpl-item"
                      onpointerdown={(e) => startTemplate(e, tpl)}
                      onclick={(e) => e.detail === 0 && applyTemplate(tpl, page.id)}
                      disabled={!page}
                      aria-label={t('Add template {name}', { name: t(tpl.label) })}
                      title={t('Drag onto the page to add its {n} widgets, or press Enter', { n: tpl.widgets.length })}
                    >
                      <svg viewBox="0 0 48 32" width="44" height="30" aria-hidden="true">
                        {#each thumbRects(tpl.layout) as r, i (i)}
                          <rect x={r.x} y={r.y} width={r.w} height={r.h} rx="2.5" class:main={r.main} />
                        {/each}
                      </svg>
                      <span class="text">
                        <span class="name">{t(tpl.label)}</span>
                        <span class="desc">{t(tpl.description)}</span>
                        <span class="meta">{t('{n} widgets', { n: tpl.widgets.length })}</span>
                      </span>
                    </button>
                    <button class="new-page" onclick={() => newPage(tpl)} title={t('New page from this template')}>
                      <Icon name="file-plus" size={14} />
                      {t('page')}
                    </button>
                  </li>
                {/each}
                {#each [...savedTemplates, ...installed] as entry (entry.id)}
                  {@const issue = (ui.ext, userTemplateIssue(entry))}
                  {@const pack = entry.id.includes('/') && entry.id.split('/')[0]}
                  {@const why = issue ? `pal-issue-${entry.id}` : undefined}
                  {@const desc =
                    issue ||
                    entry.description ||
                    (pack
                      ? t(entry.template.kind === 'page' ? 'Page template' : 'Block template')
                      : t(entry.template.kind === 'page' ? 'Saved page template' : 'Saved block template'))}
                  <li class="tpl" class:pack>
                    <button
                      class="item tpl-item"
                      onclick={() => saved(() => insertUserTemplate(entry, page?.id))}
                      disabled={!page || !!issue}
                      aria-label="{t(pack ? 'Insert template {name}' : 'Insert saved template {name}', {
                        name: entry.name,
                      })}. {desc}"
                      aria-describedby={why}
                      title={issue ||
                        (pack && desc) ||
                        (entry.template.kind === 'page'
                          ? t('Insert this saved page. On an empty page it also replaces the page layout')
                          : t('Insert this saved block'))}
                    >
                      {#if entry.screenshot}
                        <img class="shot" src={entry.screenshot} alt="" loading="lazy" draggable="false" />
                      {:else}
                        <span class="ico">
                          <Icon name={entry.template.kind === 'page' ? 'layout-template' : 'copy'} size={18} />
                        </span>
                      {/if}
                      <span class="text">
                        <span class="name">{entry.name}</span><span class="desc" id={why}>
                          {desc}
                        </span>
                        {#if pack}<span class="meta">{t('From {name}', { name: pack })}</span>{/if}
                      </span>
                    </button>
                    {#if entry.template.kind === 'page'}
                      <button
                        class="new-page"
                        onclick={() => saved(() => (location.hash = `#/${newPageFromUserTemplate(entry).path}`))}
                        title={issue || t('New page from this template')}
                        aria-label={t(pack ? 'New page from template {name}' : 'New page from saved template {name}', {
                          name: entry.name,
                        })}
                        aria-describedby={why}
                        disabled={!!issue}
                      >
                        <Icon name="file-plus" size={14} />
                        {t('page')}
                      </button>
                    {/if}
                  </li>
                {/each}
              </ul>
            {/if}
            {#if savedError}<p class="saved-error" role="alert">{savedError}</p>{/if}
          </section>
        {/if}
        {#if !total}
          <p class="empty">{t('No components match “{query}”.', { query })}</p>
        {/if}
        {#if hidden}
          <p class="empty">
            <Rich
              text={t(
                hidden > 1
                  ? '{n} components are hidden: their node set is disabled in Node-RED (<b>Manage palette</b>).'
                  : '{n} component is hidden: its node set is disabled in Node-RED (<b>Manage palette</b>).',
                { n: hidden },
              )}
            />
          </p>
        {/if}
      </div>

      <p class="foot">
        <Rich text={t('Drag onto the page. New widgets go to the <b>Tessera UI</b> flow, one group per page.')} />
      </p>
    {/if}
  </aside>
{:else}
  <button class="reopen" onclick={() => (open = true)} title={t('Show components')} aria-label={t('Show components')}>
    <Icon name="plus" size={18} />
  </button>
{/if}

<style>
  .palette {
    position: fixed;
    top: 0;
    bottom: 0;
    left: 0;
    z-index: 35;
    display: none;
    flex-direction: column;
    padding: 14px 12px 12px;
    border-right: 1px solid var(--line-strong);
    background: color-mix(in srgb, var(--surface) 96%, transparent);
    backdrop-filter: blur(16px);
  }
  @media (min-width: 1024px) {
    .palette {
      display: flex;
    }
  }
  header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 0 4px;
    font-size: 13px;
    font-weight: 600;
  }
  .tabs {
    display: grid;
    grid-template-columns: repeat(3, 1fr);
    gap: 2px;
    margin-top: 10px;
    padding: 2px;
    border-radius: 9px;
    background: var(--surface-2);
  }
  .tabs button {
    height: 28px;
    border-radius: 7px;
    font-size: 12.5px;
    font-weight: 600;
    color: var(--muted);
  }
  .tabs button:hover {
    color: var(--fg);
  }
  .tabs button[aria-selected='true'] {
    background: var(--surface-3);
    color: var(--fg);
  }
  .pane {
    display: flex;
    flex: 1;
    min-height: 0;
    flex-direction: column;
  }
  .pane[hidden] {
    display: none;
  }
  .sections {
    flex: 1;
    min-height: 0;
    overflow-y: auto;
    margin: 0 -4px;
    padding: 0 4px;
  }
  .section-head {
    display: flex;
    align-items: center;
    gap: 6px;
    width: 100%;
    padding: 10px 4px 6px;
    font-size: 11px;
    font-weight: 600;
    letter-spacing: 0.05em;
    text-transform: uppercase;
    color: var(--faint);
  }
  .section-head:hover {
    color: var(--muted);
  }
  .section-head :global(.chev) {
    transition: transform 0.15s;
  }
  .section-head :global(.chev.open) {
    transform: rotate(90deg);
  }
  .section-label {
    flex: 1;
    text-align: left;
  }
  .section-count {
    min-width: 18px;
    padding: 0 5px;
    border-radius: 6px;
    background: var(--surface-3);
    font-size: 10.5px;
    letter-spacing: 0;
    text-align: center;
    font-variant-numeric: tabular-nums;
  }
  ul {
    display: grid;
    gap: 6px;
    list-style: none;
    margin: 0;
    padding: 0;
  }
  .item {
    display: flex;
    align-items: flex-start;
    gap: 10px;
    width: 100%;
    padding: 9px 10px 9px 9px;
    border-radius: 11px;
    border: 1px solid var(--line);
    background: var(--surface-2);
    text-align: left;
    cursor: grab;
    touch-action: none;
    transition:
      border-color 0.15s,
      background-color 0.15s,
      transform 0.1s;
  }
  .item:hover {
    border-color: color-mix(in srgb, var(--accent) 55%, transparent);
    background: color-mix(in srgb, var(--accent) 6%, var(--surface-2));
  }
  .item:active {
    cursor: grabbing;
    transform: scale(0.98);
  }
  .ico {
    display: grid;
    place-items: center;
    flex-shrink: 0;
    width: 34px;
    height: 34px;
    border-radius: 9px;
    background: var(--accent-soft);
    color: var(--accent);
  }
  .text {
    display: flex;
    flex: 1;
    min-width: 0;
    flex-direction: column;
    gap: 2px;
  }
  .name {
    display: flex;
    align-items: baseline;
    justify-content: space-between;
    gap: 8px;
    font-size: 13px;
    font-weight: 600;
    color: var(--fg);
  }
  .fb {
    display: flex;
    align-items: center;
    gap: 2px;
    border-radius: 10px;
  }
  .fb.sel {
    background: var(--accent-soft);
  }
  .fb-item {
    flex: 1;
    min-width: 0;
  }
  .new {
    margin-left: 6px;
    padding: 0 5px;
    border-radius: 999px;
    background: var(--accent);
    color: var(--accent-fg);
    font-size: 9.5px;
    font-weight: 700;
    text-transform: uppercase;
    vertical-align: 1px;
  }
  .mini {
    display: grid;
    flex-shrink: 0;
    place-items: center;
    width: 28px;
    height: 28px;
    border-radius: 7px;
    color: var(--muted);
  }
  .mini:hover {
    background: var(--surface-3);
    color: var(--fg);
  }
  .mini.danger:hover {
    color: var(--alarm);
  }
  .size {
    flex-shrink: 0;
    font-size: 10.5px;
    font-weight: 500;
    color: var(--faint);
    font-variant-numeric: tabular-nums;
  }
  /* descriptions wrap (two lines max) instead of being cut */
  .desc {
    display: -webkit-box;
    overflow: hidden;
    -webkit-line-clamp: 2;
    -webkit-box-orient: vertical;
    font-size: 11.5px;
    line-height: 1.4;
    color: var(--muted);
  }
  .tpl {
    position: relative;
  }
  /* an installed template with a picture (#312): the picture on top, as wide as the palette */
  .tpl-item:has(.shot) {
    flex-direction: column;
  }
  .shot {
    width: 100%;
    aspect-ratio: 16 / 10;
    object-fit: cover;
    object-position: top;
    border: 1px solid var(--line-strong);
    border-radius: 8px;
  }
  .pack:has(.new-page) .meta {
    padding-right: 64px; /* the "+ page" button */
  }
  .tpl-item svg {
    flex-shrink: 0;
    margin-top: 2px;
  }
  .tpl-item rect {
    fill: var(--surface-3);
    stroke: var(--line-strong);
    stroke-width: 1;
  }
  .tpl-item rect.main {
    fill: color-mix(in srgb, var(--accent) 22%, var(--surface-3));
    stroke: color-mix(in srgb, var(--accent) 55%, transparent);
  }
  .meta {
    margin-top: 2px;
    font-size: 10.5px;
    color: var(--faint);
    font-variant-numeric: tabular-nums;
  }
  .new-page {
    position: absolute;
    right: 8px;
    bottom: 8px;
    display: inline-flex;
    align-items: center;
    gap: 4px;
    height: 24px;
    padding: 0 8px;
    border-radius: 7px;
    border: 1px solid var(--line-strong);
    background: var(--surface);
    font-size: 11px;
    font-weight: 600;
    color: var(--muted);
  }
  .new-page:hover {
    border-color: var(--accent);
    color: var(--accent);
  }
  .tghost {
    position: fixed;
    z-index: 60;
    display: flex;
    align-items: center;
    gap: 6px;
    padding: 5px 10px;
    border-radius: 8px;
    background: var(--surface-3);
    border: 1px solid var(--line-strong);
    color: var(--fg);
    font-size: 12px;
    font-weight: 600;
    pointer-events: none;
    box-shadow: 0 8px 24px -6px rgb(0 0 0 / 0.4);
  }
  .tghost.over {
    background: var(--accent);
    border-color: transparent;
    color: var(--accent-fg);
  }
  .saved-error {
    margin: 6px 4px 0;
    font-size: 11.5px;
    color: var(--warn);
  }
  .empty {
    padding: 16px 4px;
    font-size: 12.5px;
    color: var(--faint);
  }
  .foot {
    margin: 0 4px;
    padding-top: 12px;
    border-top: 1px solid var(--line);
    font-size: 11.5px;
    line-height: 1.5;
    color: var(--faint);
  }
  .foot :global(b) {
    color: var(--muted);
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
    left: 12px;
    z-index: 35;
    display: none;
    place-items: center;
    width: 40px;
    height: 40px;
    border-radius: 12px;
    background: var(--accent);
    color: var(--accent-fg);
    box-shadow: 0 10px 30px -8px rgb(0 0 0 / 0.5);
  }
  @media (min-width: 1024px) {
    .reopen {
      display: grid;
    }
  }
</style>

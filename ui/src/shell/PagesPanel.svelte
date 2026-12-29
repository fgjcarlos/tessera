<script>
  import { tick } from 'svelte';
  import Icon from '../lib/Icon.svelte';
  import { ui } from '../lib/store.svelte.js';
  import {
    layout,
    pageWidgets,
    pageGeom,
    changePage,
    createPage,
    duplicatePage,
    movePage,
    deletePage,
    captureUserTemplate,
    userTemplateLibrary,
    addUserTemplate,
    renameUserTemplate,
    deleteUserTemplate,
    importUserTemplate,
    exportUserTemplate,
    newPageFromUserTemplate,
    insertUserTemplate,
    userTemplateIssue,
  } from '../lib/layout.svelte.js';
  import { t } from '../lib/i18n.js';

  let { pages, page, onclose } = $props();
  let newTitle = $state('');
  let warn = $state('');
  let templateName = $state('');
  let importName = $state('');
  let importJson = $state('');
  let exported = $state('');
  let exportedId = ''; // whose JSON is shown
  let saveKind = $state('');
  let tplError = $state(''); // the templates section's own error line, cleared on each action
  let nameInput = $state();
  const library = $derived(userTemplateLibrary());

  const go = (p) => (location.hash = `#/${p.path}`);
  const count = (p) => pageWidgets(p.id).length;

  function add(e) {
    e.preventDefault();
    const title = newTitle.trim();
    if (!title) return;
    const p = createPage(title);
    newTitle = '';
    go(p);
  }

  function copy(p) {
    const c = duplicatePage(p.id);
    if (c) go(c);
  }

  function rename(p, value) {
    const title = value.trim();
    if (title && title !== p.title) changePage(p.id, { title });
  }

  /** Run one templates action: clear the error line first, show the reason when it throws. Returns whether it worked. */
  function tpl(fn) {
    tplError = '';
    try {
      fn();
      return true;
    } catch (error) {
      tplError = error.message;
      return false;
    }
  }

  function openSave(kind) {
    saveKind = kind;
    tick().then(() => nameInput?.focus());
  }

  function saveTemplate(kind) {
    const name = templateName.trim();
    if (!name) return;
    if (tpl(() => addUserTemplate(name, captureUserTemplate(page?.id, kind === 'block' ? layout.selected : null))))
      templateName = '';
  }

  function importTemplate(e) {
    e.preventDefault();
    if (!tpl(() => importUserTemplate(importJson, importName))) return; // the typed JSON and name stay
    importJson = '';
    importName = '';
  }

  function renameSaved(entry, input) {
    input.value = input.value.trim();
    if (input.value === entry.name) return;
    if (!tpl(() => renameUserTemplate(entry.id, input.value))) input.value = entry.name;
  }

  function exportSaved(entry) {
    if (!tpl(() => (exported = exportUserTemplate(entry)))) return;
    exportedId = entry.id;
  }

  function deleteSaved(entry) {
    if (tpl(() => deleteUserTemplate(entry.id)) && exportedId === entry.id) exported = '';
  }

  function remove(p) {
    if (!deletePage(p.id)) {
      warn = t('“{name}” still has widgets. Move or delete them first.', { name: p.title });
      setTimeout(() => (warn = ''), 3500);
      return;
    }
    if (p.id === page?.id) {
      const next = pages.find((x) => x.id !== p.id);
      if (next) go(next);
    }
  }
</script>

<div class="panel" role="dialog" aria-label={t('Pages')}>
  <header role="presentation">
    <span>{t('Pages')}</span>
    <button class="icon-btn" onclick={onclose} aria-label={t('Close pages')}>
      <Icon name="x" size={15} />
    </button>
  </header>

  <ul>
    {#each pages as p, i (p.id)}
      {@const n = count(p)}
      <li class:current={p.id === page?.id}>
        <button
          class="go"
          onclick={() => go(p)}
          title={t('Open {name}', { name: p.title })}
          aria-label={t('Open {name}', { name: p.title })}
        >
          <Icon name={p.icon || 'layout-grid'} size={15} />
        </button>
        <input
          class="title"
          value={p.title}
          aria-label={t('Page title')}
          onchange={(e) => rename(p, e.currentTarget.value)}
          onkeydown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
        />
        <span class="meta" title={t(n === 1 ? '{n} widget' : '{n} widgets', { n })}>
          {n}{#if layout.createdPages[p.id] && !layout.createdPages[p.id].applied}<span class="new">
              {t('new')}
            </span>{/if}
          {#if p.hidden || pageGeom(p).startHidden}
            {@const mark = t(p.hidden ? 'Hidden now' : 'Starts hidden')}
            <span role="img" aria-label={mark} title={mark}><Icon name="eye-off" size={13} /></span>
          {/if}
        </span>
        <button class="icon-btn" onclick={() => movePage(p.id, -1)} disabled={i === 0} aria-label={t('Move up')}>
          <Icon name="arrow-up" size={14} />
        </button>
        <button
          class="icon-btn"
          onclick={() => movePage(p.id, 1)}
          disabled={i === pages.length - 1}
          aria-label={t('Move down')}
        >
          <Icon name="arrow-down" size={14} />
        </button>
        <button
          class="icon-btn"
          onclick={() => copy(p)}
          title={t('Duplicate page')}
          aria-label={t('Duplicate {name}', { name: p.title })}
        >
          <Icon name="copy" size={14} />
        </button>
        <button
          class="icon-btn danger"
          onclick={() => remove(p)}
          disabled={pages.length < 2}
          title={n ? t('Only empty pages can be deleted') : t('Delete page')}
          aria-label={t('Delete {name}', { name: p.title })}
        >
          <Icon name="trash-2" size={14} />
        </button>
      </li>
    {/each}
  </ul>

  {#if warn}<p class="warn" role="alert">{warn}</p>{/if}

  <section class="templates" aria-label={t('User templates')}>
    <h2>{t('Reusable templates')}</h2>
    {#if tplError}<p class="warn tpl-error" role="alert">{tplError}</p>{/if}
    <div class="actions">
      <button onclick={() => openSave('page')} aria-label={t('Save page as template')}>{t('Save page')}</button>
      <button
        onclick={() => openSave('block')}
        disabled={!layout.selected.length}
        aria-label={t('Save selection as block')}
      >
        {t('Save selection')}
      </button>
    </div>
    {#if saveKind}
      <form
        class="save"
        onsubmit={(e) => {
          e.preventDefault();
          saveTemplate(saveKind);
        }}
      >
        <label>
          <span>{t('Template name')}</span>
          <input
            bind:this={nameInput}
            bind:value={templateName}
            placeholder={saveKind === 'page' ? t('Name for this page template') : t('Name for this reusable block')}
            maxlength="80"
            required
          />
        </label>
        <button class="add" type="submit" disabled={!templateName.trim()}>{t('Save template')}</button>
        <button type="button" onclick={() => (saveKind = '')}>{t('Cancel')}</button>
      </form>
    {/if}
    {#if library.length}
      <ul class="saved">
        {#each library as entry (entry.id)}
          {@const issue = (ui.ext, userTemplateIssue(entry))}
          {@const why = issue ? `issue-${entry.id}` : undefined}
          <li>
            <input
              aria-label={t('Rename {name}', { name: entry.name })}
              value={entry.name}
              maxlength="80"
              onchange={(e) => renameSaved(entry, e.currentTarget)}
            />
            {#if entry.template.kind === 'page'}
              <button
                aria-label={t('Add page from saved template {name}', { name: entry.name })}
                aria-describedby={why}
                title={issue || t('New page from this template')}
                onclick={() => tpl(() => go(newPageFromUserTemplate(entry)))}
                disabled={!!issue}
              >
                {t('Add page')}
              </button>
            {/if}
            <button
              aria-label={t('Insert saved template {name}', { name: entry.name })}
              aria-describedby={why}
              title={issue ||
                (entry.template.kind === 'page'
                  ? t('Insert this saved page. On an empty page it also replaces the page layout')
                  : t('Insert this saved block'))}
              onclick={() => tpl(() => insertUserTemplate(entry, page?.id))}
              disabled={!page || !!issue}
            >
              {t('Insert')}
            </button>
            {#if issue}<span class="unavailable" id={why} role="note">{issue}</span>{/if}
            <button
              aria-label={t('Export JSON for {name}', { name: entry.name })}
              title={t('Show this template as JSON to copy')}
              onclick={() => exportSaved(entry)}
            >
              {t('Export JSON')}
            </button>
            <button
              class="icon-only"
              aria-label={t('Delete template {name}', { name: entry.name })}
              title={t('Delete template')}
              onclick={() => deleteSaved(entry)}
            >
              <Icon name="trash-2" size={14} />
            </button>
          </li>
        {/each}
      </ul>
    {/if}
    {#if exported}
      <label class="json">
        <span>{t('Exported template JSON')}</span><textarea readonly value={exported}></textarea>
      </label>
    {/if}
    <form class="import" onsubmit={importTemplate}>
      <label>
        <span>{t('Import name (optional)')}</span><input bind:value={importName} maxlength="80" />
      </label>
      <label>
        <span>{t('Import template JSON')}</span><textarea bind:value={importJson}></textarea>
      </label>
      <button class="add" type="submit" disabled={!importJson.trim()}>{t('Import template')}</button>
    </form>
  </section>

  <form onsubmit={add}>
    <input placeholder={t('New page title…')} bind:value={newTitle} aria-label={t('New page title')} />
    <button class="add" disabled={!newTitle.trim()}><Icon name="plus" size={15} /> {t('Add')}</button>
  </form>
  <p class="hint">
    {t(
      'Drag a widget onto a page link in the navigation to move it there. Duplicate copies a page with its widgets, without wires.',
    )}
  </p>
</div>

<style>
  .panel {
    width: min(420px, calc(100vw - 24px));
    max-height: calc(100dvh - 60px);
    overflow-y: auto;
    padding: 12px;
    border-radius: 14px;
    border: 1px solid var(--line-strong);
    background: color-mix(in srgb, var(--surface) 96%, transparent);
    box-shadow: 0 20px 50px -12px rgb(0 0 0 / 0.5);
    backdrop-filter: blur(16px);
  }
  header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 0 2px 8px;
    font-size: 11px;
    font-weight: 600;
    letter-spacing: 0.05em;
    text-transform: uppercase;
    color: var(--faint);
  }
  ul {
    display: grid;
    grid-template-columns: minmax(
      0,
      1fr
    ); /* rows shrink to the panel (the title gives way) instead of growing past it */
    gap: 4px;
    max-height: 300px;
    overflow-y: auto;
    list-style: none;
    margin: 0;
    padding: 0;
  }
  li {
    display: flex;
    align-items: center;
    gap: 4px;
    padding: 4px;
    border-radius: 10px;
    border: 1px solid transparent;
  }
  li:hover {
    background: var(--surface-2);
  }
  li.current {
    border-color: color-mix(in srgb, var(--accent) 45%, transparent);
    background: var(--accent-soft);
  }
  .go {
    display: grid;
    place-items: center;
    flex-shrink: 0;
    width: 28px;
    height: 28px;
    border-radius: 7px;
    color: var(--accent);
  }
  .title {
    flex: 1;
    min-width: 0;
    height: 30px;
    padding: 0 8px;
    border-radius: 7px;
    border: 1px solid transparent;
    background: transparent;
    color: var(--fg);
    font: inherit;
    font-size: 13.5px;
    text-overflow: ellipsis;
  }
  .title:hover {
    border-color: var(--line);
  }
  .title:focus {
    outline: none;
    border-color: var(--accent);
    background: var(--surface);
  }
  .meta {
    display: flex;
    align-items: center;
    flex-shrink: 0;
    gap: 4px;
    min-width: 22px;
    padding: 0 4px;
    font-size: 11.5px;
    color: var(--faint);
    font-variant-numeric: tabular-nums;
  }
  .new {
    padding: 0 5px;
    border-radius: 999px;
    background: var(--accent);
    color: var(--accent-fg);
    font-size: 9.5px;
    font-weight: 700;
    text-transform: uppercase;
  }
  .icon-btn {
    display: grid;
    place-items: center;
    flex-shrink: 0;
    width: 28px;
    height: 28px;
    border-radius: 7px;
    color: var(--muted);
  }
  .icon-btn:hover:not(:disabled) {
    background: var(--surface-3);
    color: var(--fg);
  }
  .icon-btn.danger:hover:not(:disabled) {
    color: var(--alarm);
  }
  .icon-btn:disabled {
    opacity: 0.35;
    cursor: not-allowed;
  }
  .warn {
    margin: 8px 4px 0;
    font-size: 12px;
    color: var(--warn);
  }
  .tpl-error {
    position: sticky; /* stays in view while the panel scrolls through the section */
    top: 0;
    z-index: 1;
    margin: 0 0 6px;
    padding: 4px;
    border-radius: 7px;
    background: var(--surface);
  }
  .unavailable {
    flex-basis: 100%;
    font-size: 10px;
    color: var(--warn);
  }
  .templates {
    margin-top: 12px;
    padding-top: 10px;
    border-top: 1px solid var(--line);
  }
  .templates h2 {
    margin: 0 4px 6px;
    font-size: 12px;
    color: var(--muted);
  }
  .actions,
  .saved li {
    display: flex;
    align-items: center;
    gap: 5px;
  }
  .actions button,
  .saved button,
  .save button,
  .import button {
    min-height: 30px;
    padding: 4px 8px;
    border-radius: 7px;
    background: var(--surface-2);
    color: var(--fg);
    font: inherit;
    font-size: 12px;
  }
  .actions button:disabled,
  button:disabled {
    opacity: 0.4;
  }
  .save,
  .import {
    display: grid;
    grid-template-columns: minmax(0, 1fr) auto;
    gap: 6px;
    margin: 8px 0;
  }
  .save label,
  .import label,
  .json {
    display: grid;
    gap: 4px;
    min-width: 0;
    font-size: 11px;
    color: var(--muted);
  }
  .save input,
  .import input,
  .saved input,
  textarea {
    box-sizing: border-box;
    min-width: 0;
    width: 100%;
    padding: 6px;
    border: 1px solid var(--line-strong);
    border-radius: 7px;
    background: var(--surface-2);
    color: var(--fg);
    font: inherit;
  }
  .saved {
    display: grid;
    gap: 5px;
    max-height: 180px;
    overflow: auto;
    margin: 8px 0;
    padding: 0;
    list-style: none;
  }
  .saved li {
    min-width: 0;
  }
  .saved input {
    flex: 1;
  }
  .json,
  .import {
    grid-column: 1 / -1;
  }
  textarea {
    min-height: 76px;
    resize: vertical;
    font-family: ui-monospace, monospace;
    font-size: 10px;
  }
  form {
    display: flex;
    gap: 6px;
    margin-top: 10px;
    padding-top: 10px;
    border-top: 1px solid var(--line);
  }
  form input {
    flex: 1;
    min-width: 0;
    height: 34px;
    padding: 0 10px;
    border-radius: 9px;
    border: 1px solid var(--line-strong);
    background: var(--surface-2);
    color: var(--fg);
    font: inherit;
    font-size: 13px;
  }
  form input:focus {
    outline: none;
    border-color: var(--accent);
  }
  .add {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    height: 34px;
    padding: 0 12px;
    border-radius: 9px;
    background: var(--accent);
    color: var(--accent-fg);
    font-size: 13px;
    font-weight: 600;
  }
  .add:disabled {
    opacity: 0.4;
  }
  .hint {
    margin: 8px 4px 0;
    font-size: 11.5px;
    color: var(--faint);
  }
</style>

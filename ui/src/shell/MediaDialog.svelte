<script>
  // The media library dialog (#108, T3): a grid of thumbnails, upload by drop or file picker, rename, delete and pick.
  // Builder chunk only: the Inspector renders it, opened from a widget's image field and from the dashboard settings'
  // logos. Thumbnails come from the dashboard's own /<path>/media/<name>: the
  // entry `url` is relative to the document, which is the dashboard page the builder runs in, so nothing leaves the
  // install (S5).
  import Icon from '../lib/Icon.svelte';
  import ModalDialog from './ModalDialog.svelte';
  import { mediaName, uniqueName } from '../lib/media-name.js';
  import { media, closeMedia, loadMedia, uploadMedia, renameMedia, removeMedia } from '../lib/media-request.svelte.js';
  import { t } from '../lib/i18n.js';

  const ACCEPT = 'image/png,image/jpeg,image/webp,image/gif,image/svg+xml';
  const MANY = t('Only PNG, JPEG, WebP, GIF or SVG images can be uploaded.');

  let dialog = $state();
  let fileInput = $state();
  let busy = $state(false); // an upload, rename or delete in flight
  let dragging = $state(false);
  let confirming = $state(''); // the name whose Delete was armed
  let confirmBtn = $state();
  let renaming = $state('');
  let renameValue = $state('');
  let conflict = $state(null); // { file, name, next } after a 409

  const ext = (name) => name.slice(name.lastIndexOf('.'));
  const base = (name) => name.slice(0, name.lastIndexOf('.'));

  $effect(() => {
    // Keep the keyboard inside the dialog: it renders after the list, and a rename or a delete removes the button
    // that had the focus.
    if (!media.open || media.loading || !dialog) return;
    if (dialog.contains(document.activeElement)) return;
    (dialog.querySelector('[data-first]') ?? dialog).focus();
  });
  $effect(() => confirmBtn?.focus());

  function pick(entry) {
    media.onpick?.(entry.url); // relative to the dashboard: the widget resolves it on any page
    closeMedia();
  }

  async function send(file, name, retried) {
    busy = true;
    media.error = '';
    conflict = null;
    try {
      await uploadMedia(name, await file.arrayBuffer()); // a fresh read: the transferred one is gone
      return true;
    } catch (err) {
      if (err.status === 409 && !retried) {
        const next = uniqueName(
          name,
          media.entries.map((e) => e.name),
        );
        if (next !== name) conflict = { file, name, next };
        else media.error = err.message;
      } else media.error = err.message;
      return false;
    } finally {
      busy = false;
    }
  }

  async function addFiles(files) {
    for (const file of files) {
      const name = mediaName(file.name, file.type);
      if (!name) {
        media.error = `“${file.name}”: ${MANY}`;
        continue;
      }
      if (!(await send(file, name, false))) break; // the error is shown; refetch whatever did land
    }
    await loadMedia();
  }

  async function doRename(name) {
    const to = mediaName(renameValue + ext(name)); // same extension: the store keeps the type
    if (!String(renameValue).trim() || !to) {
      media.error = t('A name is letters, digits, - and _ (the extension stays).');
      return;
    }
    if (to === name) {
      renaming = '';
      return;
    }
    busy = true;
    media.error = '';
    try {
      await renameMedia(name, to);
      renaming = '';
      await loadMedia();
    } catch (err) {
      media.error = err.message;
    } finally {
      busy = false;
    }
  }

  async function doDelete(name) {
    busy = true;
    media.error = '';
    try {
      await removeMedia(name);
      confirming = '';
      await loadMedia();
    } catch (err) {
      media.error = err.message;
    } finally {
      busy = false;
    }
  }

  function cardKey(e, name) {
    // Delete arms the confirmation, so a key on a focused tile matches the Delete button
    if (e.key !== 'Delete' && e.key !== 'Backspace') return;
    e.preventDefault();
    e.stopPropagation();
    confirming = name;
    renaming = '';
  }

  /** Escape leaves the rename or the delete being confirmed first. */
  function onescape() {
    if (!renaming && !confirming) return false;
    renaming = confirming = '';
    return true;
  }
</script>

<ModalDialog
  id="media-title"
  title={t('Media library')}
  width={720}
  height={620}
  gap={0}
  {onescape}
  onclose={closeMedia}
  bind:el={dialog}
>
  <div class="bar">
    <button class="btn" data-first onclick={() => fileInput?.click()} disabled={busy}>
      <Icon name="upload" size={15} />
      {t('Upload images')}
    </button>
    <span class="hint">{t('PNG, JPEG, WebP, GIF or SVG · or drop them below')}</span>
    <input
      class="sr"
      type="file"
      bind:this={fileInput}
      accept={ACCEPT}
      multiple
      aria-label={t('Upload images')}
      onchange={(e) => {
        const files = [...e.currentTarget.files];
        e.currentTarget.value = ''; // the same file again still fires change
        if (files.length) addFiles(files);
      }}
    />
  </div>

  {#if media.error}
    <p class="error" role="alert">{media.error}</p>
  {/if}
  {#if conflict}
    <p class="error" role="alert">
      {t('“{name}” already exists.', { name: conflict.name })}
      <button
        class="link"
        onclick={() => {
          const c = conflict;
          conflict = null;
          send(c.file, c.next, true).then(loadMedia);
        }}
      >
        {t('Upload as “{name}”', { name: conflict.next })}
      </button>
      <button class="link" onclick={() => (conflict = null)}>{t('Cancel')}</button>
    </p>
  {/if}

  <div
    class="drop"
    role="group"
    aria-label={t('Drop images here')}
    class:dragging
    ondragover={(e) => {
      if (!e.dataTransfer?.types?.includes('Files')) return;
      e.preventDefault();
      dragging = true;
    }}
    ondragleave={() => (dragging = false)}
    ondrop={(e) => {
      e.preventDefault();
      dragging = false;
      const files = [...(e.dataTransfer?.files ?? [])];
      if (files.length) addFiles(files);
    }}
  >
    {#if media.loading}
      <p class="note">{t('Loading…')}</p>
    {:else if !media.entries.length}
      <p class="note">{t('No images yet. Drop a picture here or upload one.')}</p>
    {:else}
      <ul class="tiles">
        {#each media.entries as e (e.name)}
          <li class="tile">
            <button
              class="card"
              onclick={() => pick(e)}
              onkeydown={(ev) => cardKey(ev, e.name)}
              title={t('Use {name}', { name: e.name })}
              aria-label={t('Use {name}', { name: e.name })}
              disabled={busy}
            >
              <img src={e.url} alt={e.name} loading="lazy" />
              <span class="name">{e.name}</span>
            </button>
            {#if confirming === e.name}
              <div class="confirm">
                <span>{t('Delete?')}</span>
                <button class="link danger" bind:this={confirmBtn} onclick={() => doDelete(e.name)} disabled={busy}>
                  {t('Delete')}
                </button>
                <button class="link" onclick={() => (confirming = '')}>{t('Cancel')}</button>
              </div>
            {:else if renaming === e.name}
              <form
                class="rename"
                onsubmit={(ev) => {
                  ev.preventDefault();
                  doRename(e.name);
                }}
              >
                <input
                  type="text"
                  bind:value={renameValue}
                  aria-label={t('New name of {name}', { name: e.name })}
                  disabled={busy}
                />
                <span class="ext">{ext(e.name)}</span>
                <button class="link" type="submit" disabled={busy}>{t('Rename')}</button>
                <button class="link" type="button" onclick={() => (renaming = '')}>{t('Cancel')}</button>
              </form>
            {:else}
              <div class="actions">
                <button
                  class="link"
                  aria-label={t('Rename {name}', { name: e.name })}
                  disabled={busy}
                  onclick={() => {
                    renaming = e.name;
                    renameValue = base(e.name);
                  }}
                >
                  <Icon name="pencil" size={14} />
                </button>
                <button
                  class="link danger"
                  aria-label={t('Delete {name}', { name: e.name })}
                  disabled={busy}
                  onclick={() => (confirming = e.name)}
                >
                  <Icon name="trash-2" size={14} />
                </button>
              </div>
            {/if}
          </li>
        {/each}
      </ul>
    {/if}
  </div>
</ModalDialog>

<style>
  .bar {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 10px;
    margin: 14px 0 10px;
  }
  .btn {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    height: 32px;
    padding: 0 12px;
    border-radius: 8px;
    border: 1px solid var(--line-strong);
    background: var(--surface-2);
    color: var(--fg);
    font-size: 13px;
    font-weight: 550;
  }
  .btn:hover {
    border-color: color-mix(in srgb, var(--accent) 50%, var(--line-strong));
  }
  .hint {
    font-size: 12px;
    color: var(--faint);
  }
  .sr {
    position: absolute;
    width: 1px;
    height: 1px;
    overflow: hidden;
    clip-path: inset(50%);
    white-space: nowrap;
  }
  .error {
    margin: 0 0 10px;
    padding: 8px 10px;
    border-radius: 8px;
    border: 1px solid color-mix(in srgb, var(--alarm) 40%, var(--line-strong));
    background: color-mix(in srgb, var(--alarm) 12%, transparent);
    color: var(--fg);
    font-size: 12.5px;
    line-height: 1.5;
  }
  .drop {
    flex: 1;
    min-height: 160px;
    padding: 10px;
    overflow-y: auto;
    border-radius: 12px;
    border: 1px dashed var(--line-strong);
    background: var(--surface-2);
  }
  .drop.dragging {
    border-color: var(--accent);
    background: color-mix(in srgb, var(--accent) 10%, var(--surface-2));
  }
  .note {
    margin: 8px 4px;
    color: var(--faint);
    font-size: 12.5px;
  }
  .tiles {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(140px, 1fr));
    gap: 10px;
    margin: 0;
    padding: 0;
    list-style: none;
  }
  .tile {
    display: flex;
    flex-direction: column;
    gap: 4px;
    /* builder panel: the dashboard's card look (previewed on :root) is not for it */
    --tile-bg: var(--surface);
    --tile-border: 1px solid var(--line);
    --tile-shadow: var(--shadow);
  }
  .card {
    display: flex;
    flex-direction: column;
    gap: 6px;
    padding: 6px;
    border-radius: 10px;
    border: 1px solid var(--line-strong);
    background: var(--surface);
    color: var(--fg);
    text-align: left;
  }
  .card:hover:not([disabled]),
  .card:focus-visible {
    border-color: var(--accent);
    outline: none;
  }
  .card img {
    width: 100%;
    height: 84px;
    border-radius: 6px;
    background: var(--surface-3);
    object-fit: contain;
  }
  .name {
    overflow: hidden;
    font-size: 11.5px;
    color: var(--muted);
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .actions,
  .confirm,
  .rename {
    display: flex;
    align-items: center;
    gap: 6px;
    font-size: 11.5px;
    color: var(--faint);
  }
  .confirm {
    color: var(--muted);
  }
  .rename input {
    min-width: 0;
    flex: 1;
    height: 26px;
    padding: 0 6px;
    border-radius: 6px;
    border: 1px solid var(--line-strong);
    background: var(--surface-2);
    color: var(--fg);
    font: inherit;
    font-size: 12px;
  }
  .ext {
    color: var(--faint);
  }
  .link {
    padding: 2px 4px;
    border-radius: 6px;
    color: var(--muted);
    font-size: 11.5px;
    font-weight: 550;
  }
  .link:hover {
    background: var(--surface-3);
    color: var(--fg);
  }
  .link.danger {
    color: var(--alarm);
  }
</style>

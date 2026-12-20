<script>
  // The media library dialog (#108, T3): a grid of thumbnails, upload by drop or file picker, rename, delete and pick.
  // Builder chunk only: the Inspector renders it, opened from a widget's image field and from the dashboard settings'
  // logos. Thumbnails come from the dashboard's own /<path>/media/<name>: the
  // entry `url` is relative to the document, which is the dashboard page the builder runs in, so nothing leaves the
  // install (S5).
  import Icon from '../lib/Icon.svelte';
  import { mediaName, uniqueName } from '../lib/media-name.js';
  import { media, closeMedia, loadMedia, uploadMedia, renameMedia, removeMedia } from '../lib/media-request.svelte.js';

  const ACCEPT = 'image/png,image/jpeg,image/webp,image/gif,image/svg+xml';
  const MANY = 'Only PNG, JPEG, WebP, GIF or SVG images can be uploaded.';

  let dialog = $state();
  let fileInput = $state();
  let busy = $state(false); // an upload, rename or delete in flight
  let dragging = $state(false);
  let confirming = $state(''); // the name whose Delete was armed
  let confirmBtn = $state();
  let renaming = $state('');
  let renameValue = $state('');
  let conflict = $state(null); // { file, name, next } after a 409
  let previous = null; // where the focus was: back there when the dialog closes

  const ext = (name) => name.slice(name.lastIndexOf('.'));
  const base = (name) => name.slice(0, name.lastIndexOf('.'));

  $effect(() => {
    if (!media.open) return;
    previous = document.activeElement;
    return () => previous?.focus?.(); // back to the field's button
  });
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
      media.error = 'A name is letters, digits, - and _ (the extension stays).';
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

  function onkeydown(e) {
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation(); // the builder's shortcuts must not see it (it would clear the selection)
      if (renaming || confirming) renaming = confirming = '';
      else closeMedia();
      return;
    }
    if (e.key !== 'Tab' || !dialog) return;
    // focus trap: Tab cycles inside the dialog and never reaches the builder behind it
    const list = [...dialog.querySelectorAll('button:not([disabled]), input:not([disabled]), [href]')].filter(
      (el) => el.offsetParent,
    );
    if (!list.length) return;
    const i = list.indexOf(document.activeElement);
    if (e.shiftKey && i <= 0) {
      e.preventDefault();
      list.at(-1).focus();
    } else if (!e.shiftKey && i === list.length - 1) {
      e.preventDefault();
      list[0].focus();
    }
  }
</script>

<div class="backdrop" role="presentation" onclick={closeMedia}></div>
<div class="dialog bui" bind:this={dialog} role="dialog" aria-modal="true" aria-labelledby="media-title" {onkeydown}>
  <header>
    <h2 id="media-title">Media library</h2>
    <button class="icon-btn" onclick={closeMedia} aria-label="Close">
      <Icon name="x" size={16} />
    </button>
  </header>

  <div class="bar">
    <button class="btn" data-first onclick={() => fileInput?.click()} disabled={busy}>
      <Icon name="upload" size={15} /> Upload images
    </button>
    <span class="hint">PNG, JPEG, WebP, GIF or SVG · or drop them below</span>
    <input
      class="sr"
      type="file"
      bind:this={fileInput}
      accept={ACCEPT}
      multiple
      aria-label="Upload images"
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
      “{conflict.name}” already exists.
      <button
        class="link"
        onclick={() => {
          const c = conflict;
          conflict = null;
          send(c.file, c.next, true).then(loadMedia);
        }}
      >
        Upload as “{conflict.next}”
      </button>
      <button class="link" onclick={() => (conflict = null)}>Cancel</button>
    </p>
  {/if}

  <div
    class="drop"
    role="group"
    aria-label="Drop images here"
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
      <p class="note">Loading…</p>
    {:else if !media.entries.length}
      <p class="note">No images yet. Drop a picture here or upload one.</p>
    {:else}
      <ul class="tiles">
        {#each media.entries as e (e.name)}
          <li class="tile">
            <button
              class="card"
              onclick={() => pick(e)}
              onkeydown={(ev) => cardKey(ev, e.name)}
              title="Use {e.name}"
              aria-label="Use {e.name}"
              disabled={busy}
            >
              <img src={e.url} alt={e.name} loading="lazy" />
              <span class="name">{e.name}</span>
            </button>
            {#if confirming === e.name}
              <div class="confirm">
                <span>Delete?</span>
                <button class="link danger" bind:this={confirmBtn} onclick={() => doDelete(e.name)} disabled={busy}>
                  Delete
                </button>
                <button class="link" onclick={() => (confirming = '')}>Cancel</button>
              </div>
            {:else if renaming === e.name}
              <form
                class="rename"
                onsubmit={(ev) => {
                  ev.preventDefault();
                  doRename(e.name);
                }}
              >
                <input type="text" bind:value={renameValue} aria-label="New name of {e.name}" disabled={busy} />
                <span class="ext">{ext(e.name)}</span>
                <button class="link" type="submit" disabled={busy}>Rename</button>
                <button class="link" type="button" onclick={() => (renaming = '')}>Cancel</button>
              </form>
            {:else}
              <div class="actions">
                <button
                  class="link"
                  aria-label="Rename {e.name}"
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
                  aria-label="Delete {e.name}"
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
</div>

<style>
  .backdrop {
    position: fixed;
    inset: 0;
    z-index: 70;
    background: rgb(0 0 0 / 0.45);
  }
  .dialog {
    position: fixed;
    top: 50%;
    left: 50%;
    z-index: 71;
    display: flex;
    flex-direction: column;
    width: min(720px, calc(100vw - 32px));
    max-height: min(620px, calc(100vh - 32px));
    padding: 18px;
    border-radius: 16px;
    border: 1px solid var(--line-strong);
    background: var(--surface);
    box-shadow: 0 30px 80px -20px rgb(0 0 0 / 0.6);
    transform: translate(-50%, -50%);
    animation: pop 0.15s ease-out;
  }
  @keyframes pop {
    from {
      opacity: 0;
      transform: translate(-50%, -48%) scale(0.98);
    }
  }
  header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
  }
  h2 {
    margin: 0;
    font-size: 16px;
    font-weight: 600;
    color: var(--fg);
  }
  .icon-btn {
    display: grid;
    place-items: center;
    width: 30px;
    height: 30px;
    border-radius: 8px;
    color: var(--muted);
  }
  .icon-btn:hover {
    background: var(--surface-2);
    color: var(--fg);
  }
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

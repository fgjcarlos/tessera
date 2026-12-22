<script>
  // The Versions panel (#109, T3): the dashboard's saved versions, newest first. Name one, preview it read-only with
  // the live renderer, or restore it. Builder chunk only: the toolbar renders it. Every call goes through the Node-RED
  // editor (versions-request.svelte.js); the restore itself runs there as one undoable edit and deploys.
  import Icon from '../lib/Icon.svelte';
  import PageView from './PageView.svelte';
  import { untrack } from 'svelte';
  import { layout, changeCount, blockedText } from '../lib/layout.svelte.js';
  import {
    versions,
    closeVersions,
    listVersions,
    getVersion,
    nameVersion,
    restoreVersion,
    reloadState,
    previewModel,
    formatTime,
  } from '../lib/versions-request.svelte.js';

  let dialog = $state();
  let list = $state([]); // [{ id, time, name, counts }], newest first
  let loading = $state(true);
  let busy = $state(false); // a get, name or restore in flight
  let error = $state('');
  let result = $state(''); // what the last restore did
  let naming = $state(''); // id of the version being named
  let nameValue = $state('');
  let confirming = $state(''); // id whose Restore was armed
  let pageId = $state(''); // the page shown by the preview
  let previous = null; // where the focus was: back there when the dialog closes
  let timer;
  let nameInput = $state(); // the field and the confirmation take the focus when they appear
  let confirmBtn = $state();

  const preview = $derived(versions.preview);
  const unapplied = $derived(changeCount());
  const canRestore = $derived(layout.linked && !layout.stale && !unapplied && !busy);
  const model = $derived(preview?.model);
  const page = $derived(model?.pages.find((p) => p.id === pageId) ?? model?.pages[0]);
  const pageWidgets = $derived(model && page ? model.widgets.filter((w) => w.page === page.id) : []);
  const label = (v) => `${formatTime(v.time)}${v.name ? ` · ${v.name}` : ''}`;
  const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

  async function refresh() {
    try {
      list = await listVersions();
    } catch (err) {
      error = err.message;
    } finally {
      loading = false;
    }
  }

  $effect(() => {
    previous = document.activeElement;
    // The first list only: this effect has no reactive reads (refresh() would read the live state and re-run it on every
    // state reload, which made its cleanup pull the focus back to the toolbar under an open dialog), and on destroy it
    // clears the post-restore timer and gives the focus back.
    untrack(refresh);
    return () => {
      clearTimeout(timer);
      previous?.focus?.(); // back to the toolbar's button
    };
  });
  $effect(() => {
    // Keep the keyboard inside the dialog: a view change or a finished request removes the button that had the focus,
    // and a refresh (`list`) replaces the rows under it.
    void [loading, preview, naming, confirming, list];
    const active = document.activeElement;
    if (!dialog || (dialog.contains(active) && active !== dialog)) return; // the container itself is not a control: move on once the list has one
    (dialog.querySelector('[data-first]') ?? dialog).focus();
  });

  $effect(() => nameInput?.focus());
  $effect(() => confirmBtn?.focus());

  async function run(task) {
    busy = true;
    error = result = '';
    try {
      return await task();
    } catch (err) {
      error = err.message;
    } finally {
      busy = false;
    }
  }

  async function show(v) {
    const got = await run(() => getVersion(v.id));
    if (!got) return;
    const model = previewModel(got.nodes);
    pageId = model.pages[0]?.id ?? ''; // the select needs an option that matches what the stage shows
    Object.assign(versions, { preview: { id: v.id, time: v.time, name: v.name, model } });
  }

  async function saveName(v) {
    const done = await run(() => nameVersion(v.id, nameValue));
    if (!done) return;
    naming = '';
    list = list.map((x) => (x.id === v.id ? { ...x, name: done.name ?? '' } : x));
    if (preview?.id === v.id) preview.name = done.name ?? '';
  }

  async function restore(v) {
    const done = await run(() => restoreVersion(v.id));
    confirming = '';
    if (!done) return;
    versions.preview = null;
    const restored = done.deploying || done.blocked;
    result = restored
      ? `Restored the version of ${formatTime(v.time)}: ${done.changed} changed, ${done.recreated} recreated, ${done.removed} removed.` +
        (done.moved ? ` ${plural(done.moved, 'widget')} went to the first flow because their own flow is gone.` : '') +
        (done.blocked?.length ? ` ${blockedText(done)}` : ' Deploying…')
      : 'The dashboard already matches that version: nothing to restore.';
    if (restored) {
      reloadState(); // the editor's answer resets the drafts, as after Apply
      timer = setTimeout(refresh, 2500); // the deploy saves a version of its own
    }
  }

  function onkeydown(e) {
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation(); // the builder's shortcuts must not see it (it would clear the selection)
      if (naming || confirming) naming = confirming = '';
      else if (preview) versions.preview = null;
      else closeVersions();
      return;
    }
    if (e.key !== 'Tab' || !dialog) return;
    // focus trap: Tab cycles inside the dialog and never reaches the builder behind it
    const items = [
      ...dialog.querySelectorAll('button:not([disabled]), input:not([disabled]), select:not([disabled])'),
    ].filter((el) => el.offsetParent && !el.closest('[inert]'));
    if (!items.length) return;
    const i = items.indexOf(document.activeElement);
    if (e.shiftKey && i <= 0) {
      e.preventDefault();
      items.at(-1).focus();
    } else if (!e.shiftKey && i === items.length - 1) {
      e.preventDefault();
      items[0].focus();
    }
  }
</script>

{#snippet confirmBox(v)}
  <div class="confirm" role="alertdialog" aria-label="Confirm restore">
    <p>
      Restore the version of <b>{formatTime(v.time)}</b>? The dashboard goes back to exactly that version: widgets and
      pages added since are removed, ones deleted since are recreated without wires to other nodes, and the rest get
      their settings back (their wires stay). It deploys right away. In the Node-RED editor, one <kbd>Ctrl+Z</kbd> undoes
      all of it.
    </p>
    <div class="row-actions">
      <button class="btn primary" bind:this={confirmBtn} onclick={() => restore(v)} disabled={busy}>
        Restore and deploy
      </button>
      <button class="btn" onclick={() => (confirming = '')}>Cancel</button>
    </div>
  </div>
{/snippet}

<div class="backdrop" role="presentation" onclick={closeVersions}></div>
<div
  class="dialog bui"
  class:wide={preview}
  bind:this={dialog}
  role="dialog"
  aria-modal="true"
  aria-labelledby="versions-title"
  tabindex="-1"
  {onkeydown}
>
  <header role="presentation">
    <h2 id="versions-title">Version history</h2>
    <button class="icon-btn" onclick={closeVersions} aria-label="Close">
      <Icon name="x" size={16} />
    </button>
  </header>

  {#if error}
    <p class="error" role="alert">{error}</p>
  {/if}
  {#if result}
    <p class="ok" role="status"><Icon name="check" size={15} /> {result}</p>
  {/if}
  {#if unapplied}
    <p class="note warn" role="status">
      You have {plural(unapplied, 'unapplied change')} in the builder. Apply or revert them before restoring a version.
    </p>
  {/if}

  {#if preview && model}
    <div class="banner" role="status">
      <Icon name="eye" size={15} />
      <span>
        <b>Read-only preview</b> of the version of {label(preview)}. Widgets show sample data and nothing can be edited
        here: your draft is untouched.
      </span>
    </div>
    <div class="bar">
      <button class="btn" data-first onclick={() => (versions.preview = null)}>
        <Icon name="arrow-left" size={15} /> Back to the versions
      </button>
      {#if model.pages.length > 1}
        <select bind:value={pageId} aria-label="Page of the version">
          {#each model.pages as p (p.id)}
            <option value={p.id}>{p.title}</option>
          {/each}
        </select>
      {/if}
      <span class="spacer"></span>
      <button
        class="btn primary"
        onclick={() => (confirming = preview.id)}
        disabled={!canRestore}
        title={unapplied ? 'Apply or revert your changes first' : undefined}
      >
        <Icon name="history" size={15} /> Restore this version
      </button>
    </div>
    {#if confirming === preview.id}{@render confirmBox(preview)}{/if}
    {#if model.skipped}
      <p class="note">
        {plural(model.skipped, 'widget')} of a type this builder does not have (an extension that is not loaded) can't be
        shown.
      </p>
    {/if}
    <div class="stage">
      <!-- inert: nothing in the preview takes the pointer or the keyboard, and no widget can send an event -->
      <div inert>
        {#if page}
          <h3>{page.title}</h3>
          <PageView {page} widgets={pageWidgets} appCfg={model.app} />
        {:else}
          <p class="note">This version has no pages.</p>
        {/if}
      </div>
    </div>
  {:else}
    <div class="list">
      {#if loading}
        <p class="note">Loading…</p>
      {:else if !list.length}
        <p class="note">
          No versions yet. A version is saved each time you deploy a change to this dashboard, from the builder or from
          the editor.
        </p>
      {:else}
        <ul class="rows">
          {#each list as v, i (v.id)}
            <li class="item">
              <div class="row">
                <div class="meta">
                  <span class="time">{formatTime(v.time)}</span>
                  {#if i === 0}<span class="tag">Latest</span>{/if}
                  {#if naming === v.id}
                    <form
                      class="name-form"
                      onsubmit={(e) => {
                        e.preventDefault();
                        saveName(v);
                      }}
                    >
                      <input
                        type="text"
                        bind:this={nameInput}
                        bind:value={nameValue}
                        maxlength="80"
                        placeholder="Name (empty clears it)"
                        aria-label="Name of the version of {formatTime(v.time)}"
                        disabled={busy}
                      />
                      <button class="link" type="submit" disabled={busy}>Save</button>
                      <button class="link" type="button" onclick={() => (naming = '')}>Cancel</button>
                    </form>
                  {:else if v.name}
                    <span class="name">{v.name}</span>
                  {/if}
                  <span class="counts">
                    {plural(v.counts?.pages ?? 0, 'page')} · {plural(v.counts?.widgets ?? 0, 'widget')}
                  </span>
                </div>
                <div class="row-actions">
                  <button class="link" data-first={i === 0 || undefined} onclick={() => show(v)} disabled={busy}>
                    Preview
                  </button>
                  <button
                    class="link"
                    onclick={() => {
                      naming = v.id;
                      nameValue = v.name;
                      confirming = '';
                    }}
                    disabled={busy}
                  >
                    {v.name ? 'Rename' : 'Name'}
                  </button>
                  <button
                    class="link"
                    onclick={() => {
                      confirming = v.id;
                      naming = '';
                    }}
                    disabled={!canRestore}
                    title={unapplied ? 'Apply or revert your changes first' : undefined}
                  >
                    Restore
                  </button>
                </div>
              </div>
              {#if confirming === v.id}{@render confirmBox(v)}{/if}
            </li>
          {/each}
        </ul>
      {/if}
    </div>
  {/if}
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
    gap: 10px;
    width: min(640px, calc(100vw - 32px));
    max-height: min(640px, calc(100vh - 32px));
    padding: 18px;
    border-radius: 16px;
    border: 1px solid var(--line-strong);
    background: var(--surface);
    color: var(--fg);
    box-shadow: 0 30px 80px -20px rgb(0 0 0 / 0.6);
    transform: translate(-50%, -50%);
    animation: pop 0.15s ease-out;
  }
  .dialog:focus {
    outline: none;
  }
  .dialog.wide {
    width: min(1180px, calc(100vw - 32px));
    height: min(820px, calc(100vh - 32px));
    max-height: none;
  }
  @keyframes pop {
    from {
      opacity: 0;
      transform: translate(-50%, -48%) scale(0.98);
    }
  }
  header,
  .bar,
  .row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
  }
  .bar {
    justify-content: flex-start;
    flex-wrap: wrap;
  }
  .spacer {
    flex: 1;
  }
  h2 {
    margin: 0;
    font-size: 16px;
    font-weight: 600;
  }
  h3 {
    margin: 0 0 12px;
    font-size: 18px;
    font-weight: 600;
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
  .btn,
  select {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    height: 32px;
    padding: 0 12px;
    border-radius: 8px;
    border: 1px solid var(--line-strong);
    background: var(--surface-2);
    color: var(--fg);
    font: inherit;
    font-size: 13px;
    font-weight: 550;
  }
  .btn:hover:not(:disabled) {
    border-color: color-mix(in srgb, var(--accent) 50%, var(--line-strong));
  }
  .btn.primary {
    border-color: var(--accent);
    background: var(--accent);
    color: var(--accent-fg);
  }
  .btn:disabled {
    opacity: 0.4;
    cursor: not-allowed;
  }
  .btn:focus-visible,
  .link:focus-visible,
  select:focus-visible,
  input:focus-visible,
  .icon-btn:focus-visible {
    outline: 2px solid var(--accent);
    outline-offset: 1px;
  }
  .error,
  .ok,
  .note,
  .banner,
  .confirm {
    margin: 0;
    padding: 8px 10px;
    border-radius: 8px;
    border: 1px solid var(--line-strong);
    background: var(--surface-2);
    font-size: 12.5px;
    line-height: 1.5;
  }
  .error {
    border-color: color-mix(in srgb, var(--alarm) 40%, var(--line-strong));
    background: color-mix(in srgb, var(--alarm) 12%, transparent);
  }
  .ok {
    display: flex;
    gap: 8px;
    border-color: color-mix(in srgb, var(--accent) 40%, var(--line-strong));
    background: var(--accent-soft);
  }
  .note {
    border-style: dashed;
    color: var(--muted);
  }
  .note.warn,
  .banner {
    border-color: color-mix(in srgb, var(--warn) 55%, transparent);
    background: color-mix(in srgb, var(--warn) 12%, var(--surface-2));
    color: var(--fg);
  }
  .banner {
    display: flex;
    align-items: flex-start;
    gap: 8px;
  }
  .banner :global(svg) {
    margin-top: 2px;
    flex-shrink: 0;
    color: var(--warn);
  }
  .confirm p {
    margin: 0 0 8px;
  }
  kbd {
    padding: 1px 6px;
    border-radius: 5px;
    border: 1px solid var(--line-strong);
    background: var(--surface);
    font: inherit;
    font-size: 11.5px;
    font-weight: 600;
  }
  .list {
    flex: 1;
    min-height: 120px;
    overflow-y: auto;
    border-radius: 12px;
    border: 1px solid var(--line-strong);
    background: var(--surface-2);
  }
  .rows {
    margin: 0;
    padding: 0;
    list-style: none;
  }
  .item {
    display: flex;
    flex-direction: column;
    gap: 8px;
    padding: 10px 12px;
  }
  .item + .item {
    border-top: 1px solid var(--line);
  }
  .meta {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 4px 10px;
    min-width: 0;
  }
  .time {
    font-size: 13px;
    font-weight: 600;
    font-variant-numeric: tabular-nums;
  }
  .name {
    font-size: 13px;
    color: var(--accent);
    font-weight: 600;
    overflow-wrap: anywhere;
  }
  .tag {
    padding: 1px 7px;
    border-radius: 999px;
    background: var(--accent-soft);
    color: var(--accent);
    font-size: 11px;
    font-weight: 600;
  }
  .counts {
    font-size: 12px;
    color: var(--faint);
  }
  .row-actions {
    display: flex;
    flex-shrink: 0;
    align-items: center;
    gap: 6px;
  }
  .link {
    padding: 3px 7px;
    border-radius: 6px;
    color: var(--muted);
    font-size: 12px;
    font-weight: 550;
  }
  .link:hover:not(:disabled) {
    background: var(--surface-3);
    color: var(--fg);
  }
  .link:disabled {
    opacity: 0.4;
    cursor: not-allowed;
  }
  .name-form {
    display: flex;
    align-items: center;
    gap: 6px;
  }
  .name-form input {
    width: 230px;
    max-width: 100%;
    height: 28px;
    padding: 0 8px;
    border-radius: 6px;
    border: 1px solid var(--line-strong);
    background: var(--surface);
    color: var(--fg);
    font: inherit;
    font-size: 12.5px;
  }
  .stage {
    flex: 1;
    min-height: 0;
    padding: 16px;
    overflow: auto;
    border-radius: 12px;
    border: 1px dashed var(--line-strong);
    background: var(--bg);
  }
</style>

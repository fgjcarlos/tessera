<script>
  // Builder only (#158 S16): the inspector's Tag field. Free text (a tag may be bound before it exists) with a dropdown over
  // the known tags: it opens on focus or click with the first 50, loads the next 50 when scrolled to the bottom, and typing
  // (debounced) filters and starts again. Up/down move, Enter picks, Escape closes. The tags come through the editor window
  // (tags-request.js); the paging rules are in lib/tags.js. The editor's Tag field (nodes/tessera.html) behaves the same.
  import { onDestroy } from 'svelte';
  import { portal } from '../lib/portal.js';
  import { fetchTags } from '../builder/tags-request.js';
  import { addPage, hasMore, noTags } from '../lib/tags.js';
  import { t } from '../lib/i18n.js';
  import TagHint from './TagHint.svelte';

  // `scope`: what the field edits (the selection); another one closes the list
  let { value, placeholder, label, scope, onfocus, onblur, oninput } = $props();

  let input;
  let box = $state();
  let open = $state(false);
  let at = $state({});
  let list = $state(noTags);
  let hot = $state(-1);
  let busy = $state(false);
  let error = $state('');
  let query = '';
  let seq = 0; // the newest request wins: an answer to an older one is dropped
  let timer;
  onDestroy(hide); // the list itself leaves with its block (portal action)

  function load(q, offset) {
    const mine = ++seq;
    query = q;
    busy = true;
    error = '';
    fetchTags(q, offset).then(
      (r) => {
        if (mine !== seq) return;
        busy = false;
        list = addPage(list, offset, r);
        if (offset === 0) ((hot = -1), box && (box.scrollTop = 0));
      },
      (err) => {
        if (mine !== seq) return;
        busy = false;
        error = err.message;
      },
    );
  }
  const more = () => open && !busy && hasMore(list) && load(query, list.next);

  function show() {
    if (open) return;
    const r = input.getBoundingClientRect();
    const up = r.bottom + 230 > innerHeight && r.top > 230; // no room below: open above
    at = {
      width: r.width,
      left: r.left,
      top: up ? 'auto' : `${r.bottom + 2}px`,
      bottom: up ? `${innerHeight - r.top + 2}px` : 'auto',
    };
    list = noTags;
    open = true;
    load('', 0);
  }
  function hide() {
    clearTimeout(timer);
    seq++; // an answer still on its way has nothing to fill
    open = false;
  }
  // Anchored where the field was: anything that scrolls (but the list) or the window changing size closes it. Also on a new selection.
  $effect(() => {
    if (!open) return;
    const away = (ev) => box?.contains(ev.target) || hide();
    addEventListener('scroll', away, true);
    return () => removeEventListener('scroll', away, true);
  });
  $effect(() => (scope, hide()));
  function pick(name) {
    oninput(name);
    hide();
  }
  function typed(ev) {
    const text = ev.currentTarget.value;
    oninput(text);
    show();
    clearTimeout(timer);
    timer = setTimeout(() => load(text.trim(), 0), 200);
  }
  function keys(ev) {
    const k = ev.key;
    if (k === 'ArrowDown' || k === 'ArrowUp') {
      ev.preventDefault();
      if (!open) return show();
      const last = list.tags.length - 1;
      hot = k === 'ArrowDown' ? Math.min(hot + 1, last) : Math.max(hot - 1, 0);
      box?.children[hot]?.scrollIntoView({ block: 'nearest' });
      if (hot === last) more();
    } else if (k === 'Enter') {
      if (open && hot >= 0) (ev.preventDefault(), ev.stopPropagation(), pick(list.tags[hot].name));
      else ev.currentTarget.blur();
    } else if (k === 'Escape' && open) (ev.preventDefault(), ev.stopPropagation(), hide());
    else if (k === 'Tab') hide();
  }
</script>

<!-- the attribute form on purpose: the bare event name, even in a string or comment, makes Tailwind add a utility to the core CSS -->
<svelte:window onresize={hide} />
<input
  bind:this={input}
  type="text"
  role="combobox"
  aria-expanded={open}
  aria-autocomplete="list"
  autocomplete="off"
  {value}
  {placeholder}
  aria-label={label}
  onfocus={() => (onfocus(), show())}
  onclick={show}
  onblur={() => (hide(), onblur())}
  oninput={typed}
  onkeydown={keys}
/>
<!-- focus and blur around it, as typing it: one undo step -->
<TagHint {value} onpick={(name) => (onfocus(), oninput(name), hide(), onblur())} />
{#if open}
  <!-- In the body: the inspector's backdrop-filter would make `fixed` relative to the panel. mousedown is held so the field keeps the focus (and the inspector's undo step stays open) while an item is clicked -->
  <div
    use:portal
    class="menu"
    role="listbox"
    aria-label={t('{name}: suggestions', { name: label })}
    bind:this={box}
    style:left="{at.left}px"
    style:width="{at.width}px"
    style:top={at.top}
    style:bottom={at.bottom}
    onmousedown={(ev) => ev.preventDefault()}
    onscroll={(ev) => {
      const el = ev.currentTarget;
      if (el.scrollTop + el.clientHeight >= el.scrollHeight - 8) more();
    }}
  >
    {#each list.tags as tag, i (tag.name)}
      <button
        type="button"
        role="option"
        tabindex="-1"
        aria-selected={i === hot}
        class="opt"
        class:hot={i === hot}
        title={tag.full}
        onmousemove={() => (hot = i)}
        onclick={() => pick(tag.name)}
      >
        <span class="n">{tag.name}</span>
        <span class="i">{tag.type ? `${tag.type} · ` : ''}{t(tag.quality)}</span>
      </button>
    {/each}
    {#if busy}
      <p class="note">{t('Loading…')}</p>
    {:else if error}
      <p class="note">{error}</p>
    {:else if !list.tags.length}
      <p class="note">{t('No tags')}</p>
    {/if}
  </div>
{/if}

<style>
  /* as the inspector's text inputs (its styles are scoped to it) */
  input {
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
  input:focus {
    outline: none;
    border-color: var(--accent);
  }
  input::placeholder {
    color: var(--faint);
  }
  .menu {
    position: fixed;
    z-index: 50;
    max-height: 220px;
    overflow-y: auto;
    padding: 4px;
    border-radius: 9px;
    border: 1px solid var(--line-strong);
    background: var(--surface);
    box-shadow: 0 12px 30px -8px rgb(0 0 0 / 0.5);
  }
  .opt {
    display: flex;
    justify-content: space-between;
    gap: 12px;
    width: 100%;
    padding: 5px 8px;
    border-radius: 6px;
    text-align: left;
    font-size: 12.5px;
    color: var(--fg);
  }
  .opt.hot {
    background: color-mix(in srgb, var(--accent) 14%, var(--surface));
  }
  .n {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .i {
    flex: none;
    color: var(--muted);
  }
  .note {
    margin: 0;
    padding: 5px 8px;
    font-size: 12px;
    color: var(--muted);
  }
</style>

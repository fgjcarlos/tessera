<script>
  // The Tags section of the editor's left pane (#114 U8, S9): the known tags the editor already polls, with their live
  // value, type, unit and how many items of the draft use each (Bound / Unbound). A row is dragged onto the canvas (the
  // editor binds it or makes a value item, tag-drop.js); Enter on a focused row binds it to the selected item; a click on
  // a bound one asks the editor to highlight the items that use it. Builder chunk only.
  import { t } from '../../lib/i18n.js';
  import { onDestroy } from 'svelte';
  import SearchBox from '../../shell/SearchBox.svelte';
  import { fmt } from '../../lib/format.js';
  import { fetchTags } from '../tags-request.js';
  import { hasData } from './live.js';
  import { MIME } from './tag-drop.js';

  // rows    the known tags (first page): `{ name, type, quality, value, meta? }`
  // real    what the plant says now, `{ name: { v, q? } }` (fresher than the rows)
  // used    `{ name: [item ids] }` of the draft (tag-drop.js `usage`)
  // onbind  (row, element): Enter on a row;  onmark (row): click on a row
  let { rows = [], real = {}, used = {}, onbind, onmark } = $props();

  let query = $state('');
  let filter = $state('all'); // 'all' | 'unbound' | 'bound'
  let found = $state([]); // what the editor answers to the query (the list is a first page only)
  let timer;
  onDestroy(() => clearTimeout(timer));
  function search(text) {
    query = text;
    clearTimeout(timer);
    if (!text.trim()) return (found = []);
    timer = setTimeout(
      () =>
        fetchTags(text.trim()).then(
          (r) => query === text && (found = r.tags),
          () => (found = []), // no editor to ask: the first page is filtered here
        ),
      250,
    );
  }

  const kinds = { boolean: '0/1', number: '#', string: 'Aa' };
  const unitOf = (tag) => tag.meta?.unit ?? '';
  const count = (tag) => used[tag.name]?.length ?? 0;
  const itemsText = (n) => (n === 1 ? t('1 item') : t('{n} items', { n }));
  const matches = (tag, q) =>
    [tag.name, unitOf(tag), tag.type].some((s) =>
      String(s ?? '')
        .toLowerCase()
        .includes(q),
    );
  const all = $derived.by(() => {
    const q = query.trim().toLowerCase();
    if (!q) return rows;
    const local = rows.filter((tag) => matches(tag, q));
    return [...local, ...found.filter((tag) => !local.some((l) => l.name === tag.name))];
  });
  const bound = $derived(all.filter((tag) => count(tag)).length);
  const shown = $derived(all.filter((tag) => filter === 'all' || (filter === 'bound') === !!count(tag)));
  // a live value (the plant's, else the list's), and how good it is
  const live = (tag) => (real[tag.name] ? real[tag.name].v : tag.value);
  const quality = (tag) => real[tag.name]?.q ?? (hasData(real[tag.name]) || tag.value !== undefined ? 'good' : 'none');
  const text = (tag) => {
    const v = live(tag);
    return v === undefined || v === null
      ? '—'
      : typeof v === 'number'
        ? fmt(v, Number.isInteger(v) ? 0 : 2)
        : String(v);
  };

  function dragstart(ev, tag) {
    ev.dataTransfer.setData(MIME, JSON.stringify({ name: tag.name, type: tag.type, meta: { unit: unitOf(tag) } }));
    ev.dataTransfer.effectAllowed = 'copy';
  }
  function keydown(ev, tag) {
    if (ev.key !== 'Enter') return;
    ev.preventDefault(); // not the click a button makes of it: Enter binds, a click highlights
    onbind?.(tag, ev.currentTarget);
  }
  function searchKey(ev) {
    if (ev.key === 'Escape' && query) {
      ev.stopPropagation(); // clears the search; the editor does not close
      search('');
    }
  }
</script>

<div class="tags">
  <SearchBox
    small
    bind:value={() => query, search}
    label={t('Search tags')}
    placeholder={t('Search by name, unit or type')}
    onkeydown={searchKey}
  />
  <div class="chips" role="group" aria-label={t('Tag filter')}>
    <button class="chip" class:on={filter === 'all'} aria-pressed={filter === 'all'} onclick={() => (filter = 'all')}>
      {t('All')} <em>{all.length}</em>
    </button>
    <button
      class="chip"
      class:on={filter === 'unbound'}
      aria-pressed={filter === 'unbound'}
      onclick={() => (filter = 'unbound')}
    >
      {t('Unbound')} <em>{all.length - bound}</em>
    </button>
    <button
      class="chip"
      class:on={filter === 'bound'}
      aria-pressed={filter === 'bound'}
      onclick={() => (filter = 'bound')}
    >
      {t('Bound')} <em>{bound}</em>
    </button>
  </div>
  <ul class="list" aria-label={t('Tags')}>
    {#each shown as tag (tag.name)}
      <li>
        <button
          class="tg"
          class:used={count(tag)}
          draggable="true"
          data-tag={tag.name}
          title={count(tag)
            ? t('{name} · used by {items}', { name: tag.full ?? tag.name, items: used[tag.name].join(', ') })
            : t('{name} · not used in the diagram', { name: tag.full ?? tag.name })}
          ondragstart={(ev) => dragstart(ev, tag)}
          onkeydown={(ev) => keydown(ev, tag)}
          onclick={() => count(tag) && onmark?.(tag)}
        >
          <span class="ty">{kinds[tag.type] ?? '·'}</span>
          <span class="tn">{tag.name}</span>
          <span class="tv">
            {text(tag)}{#if unitOf(tag) && text(tag) !== '—'}<u>{unitOf(tag)}</u>{/if}
          </span>
          <span class="tq {quality(tag)}" title={t(quality(tag) === 'none' ? 'no data' : quality(tag))}></span>
          <span class="us" class:none={!count(tag)} aria-label={itemsText(count(tag))}>
            {count(tag) || '·'}
          </span>
        </button>
      </li>
    {:else}
      <li class="note">{query ? t('No tag matches “{query}”.', { query }) : t('No tags known yet.')}</li>
    {/each}
  </ul>
  <p class="foot">{t('Drop on a symbol to bind · on the canvas to add a value · Enter binds to the selection')}</p>
</div>

<style>
  .tags {
    padding: 8px 10px 12px;
  }
  .chips {
    display: flex;
    flex-wrap: wrap;
    gap: 4px;
    margin-bottom: 6px;
  }
  .chip {
    height: 24px;
    padding: 0 9px;
    border-radius: 999px;
    border: 1px solid var(--line-strong);
    font-size: 11.5px;
    font-weight: 550;
    color: var(--muted);
  }
  .chip em {
    font-style: normal;
    font-weight: 500;
    color: var(--faint);
  }
  .chip:hover {
    color: var(--fg);
  }
  .chip.on {
    background: var(--accent-soft);
    border-color: var(--accent);
    color: var(--fg);
  }
  .list {
    max-height: 320px;
    margin: 0 -4px;
    padding: 0 4px;
    overflow-y: auto;
    list-style: none;
  }
  .tg {
    display: flex;
    align-items: center;
    gap: 7px;
    width: 100%;
    height: 30px;
    padding: 0 6px 0 4px;
    border-radius: 8px;
    font-size: 12.5px;
    color: var(--fg);
    text-align: left;
    white-space: nowrap;
    cursor: grab;
  }
  .tg:hover {
    background: var(--surface-2);
  }
  .tg:active {
    background: var(--accent-soft);
    box-shadow: inset 0 0 0 1px var(--accent);
  }
  .tg .ty {
    flex: none;
    display: grid;
    place-items: center;
    width: 24px;
    height: 16px;
    border-radius: 4px;
    background: var(--surface-3);
    color: var(--muted);
    font-size: 9.5px;
    font-weight: 700;
    letter-spacing: 0.02em;
  }
  .tn {
    flex: 1;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .tv {
    flex: none;
    font-size: 12px;
    font-weight: 550;
    font-variant-numeric: tabular-nums;
  }
  .tv u {
    margin-left: 2px;
    text-decoration: none;
    font-weight: 500;
    color: var(--muted);
  }
  .tq {
    flex: none;
    width: 7px;
    height: 7px;
    border-radius: 50%;
    background: var(--ok);
  }
  .tq.stale {
    background: none;
    box-shadow: inset 0 0 0 1.5px var(--warn);
  }
  .tq.bad {
    background: var(--alarm);
  }
  .tq.none {
    background: none;
    box-shadow: inset 0 0 0 1.5px var(--faint);
  }
  .us {
    flex: none;
    display: grid;
    place-items: center;
    min-width: 20px;
    height: 16px;
    padding: 0 5px;
    border-radius: 999px;
    background: var(--accent-soft);
    color: var(--accent);
    font-size: 10.5px;
    font-weight: 600;
  }
  .us.none {
    background: none;
    color: var(--faint);
    box-shadow: inset 0 0 0 1px var(--line-strong);
  }
  .note,
  .foot {
    margin: 0;
    padding: 8px 4px;
    font-size: 12px;
    line-height: 1.5;
    color: var(--faint);
  }
  .foot {
    margin-top: 6px;
    border-top: 1px solid var(--line);
    font-size: 11.5px;
  }
  .chip:focus-visible,
  .tg:focus-visible {
    outline: 2px solid var(--accent);
    outline-offset: -2px;
  }
</style>

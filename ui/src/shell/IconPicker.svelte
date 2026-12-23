<script module>
  import { iconConfig } from '../lib/Icon.svelte';

  // The icon name list ships next to the SVGs (dist/icons/index.json); load once.
  let names = null;
  function loadNames() {
    names ??= fetch(`${iconConfig.base}index.json`)
      .then((r) => (r.ok ? r.json() : []))
      .catch(() => []);
    return names;
  }
</script>

<script>
  import Icon from '../lib/Icon.svelte';
  import { t } from '../lib/i18n.js';

  let { value = '', onchange, placeholder = 'none' } = $props();
  let open = $state(false);
  let query = $state('');
  let all = $state([]);

  const MAX = 60;
  const matches = $derived.by(() => {
    const q = query.trim().toLowerCase();
    const list = q ? all.filter((n) => n.includes(q)) : all;
    return list.slice(0, MAX);
  });

  async function toggle() {
    open = !open;
    if (open && !all.length) all = await loadNames();
  }

  function choose(name) {
    onchange?.(name);
    open = false;
    query = '';
  }
</script>

<div class="picker">
  <button class="current" onclick={toggle} aria-expanded={open} aria-label={t('Choose icon')}>
    <span class="preview">
      {#if value}<Icon name={value} size={16} />{/if}
    </span>
    <span class="name" class:empty={!value}>{value || placeholder}</span>
    <Icon name="chevron-down" size={14} class="chev" />
  </button>
  {#if value}
    <button class="clear" onclick={() => choose('')} title={t('Remove icon')} aria-label={t('Remove icon')}>×</button>
  {/if}
</div>

{#if open}
  <div class="drop">
    <!-- svelte-ignore a11y_autofocus -->
    <input
      class="search"
      placeholder={all.length ? t('Search {n} icons…', { n: all.length }) : t('Search icons…')}
      bind:value={query}
      autofocus
      onkeydown={(e) => {
        if (e.key === 'Escape') {
          e.stopPropagation();
          open = false;
        }
        if (e.key === 'Enter' && matches[0]) choose(matches[0]);
      }}
    />
    <div class="grid">
      {#each matches as n (n)}
        <button class="ico" class:on={n === value} onclick={() => choose(n)} title={n} aria-label={n}>
          <Icon name={n} size={18} />
        </button>
      {/each}
    </div>
    {#if !matches.length && all.length}<p class="none">{t('No icons match “{query}”.', { query })}</p>{/if}
    <a class="more" href="https://lucide.dev/icons" target="_blank" rel="noreferrer">
      {t('Browse all on lucide.dev')} ↗
    </a>
  </div>
{/if}

<style>
  .picker {
    display: flex;
    gap: 4px;
  }
  .current {
    display: flex;
    flex: 1;
    align-items: center;
    gap: 8px;
    min-width: 0;
    height: 32px;
    padding: 0 8px;
    border-radius: 8px;
    border: 1px solid var(--line-strong);
    background: var(--surface-2);
    color: var(--fg);
    font-size: 12.5px;
    text-align: left;
  }
  .current:hover {
    border-color: color-mix(in srgb, var(--accent) 50%, var(--line-strong));
  }
  .preview {
    display: grid;
    place-items: center;
    width: 20px;
    height: 20px;
    border-radius: 5px;
    background: var(--surface-3);
    color: var(--accent);
  }
  .name {
    flex: 1;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .name.empty {
    color: var(--faint);
  }
  .current :global(.chev) {
    color: var(--faint);
  }
  .clear {
    width: 32px;
    border-radius: 8px;
    border: 1px solid var(--line-strong);
    color: var(--muted);
    font-size: 16px;
  }
  .clear:hover {
    color: var(--alarm);
  }
  .drop {
    margin-top: 6px;
    padding: 8px;
    border-radius: 10px;
    border: 1px solid var(--line-strong);
    background: var(--surface-2);
  }
  .search {
    width: 100%;
    height: 30px;
    padding: 0 8px;
    border-radius: 7px;
    border: 1px solid var(--line-strong);
    background: var(--surface);
    color: var(--fg);
    font: inherit;
    font-size: 12.5px;
  }
  .search:focus {
    outline: none;
    border-color: var(--accent);
  }
  .grid {
    display: grid;
    grid-template-columns: repeat(6, 1fr);
    gap: 4px;
    max-height: 200px;
    margin-top: 8px;
    overflow-y: auto;
  }
  .ico {
    display: grid;
    place-items: center;
    aspect-ratio: 1;
    border-radius: 7px;
    color: var(--muted);
  }
  .ico:hover {
    background: var(--surface-3);
    color: var(--fg);
  }
  .ico.on {
    background: var(--accent-soft);
    color: var(--accent);
    outline: 1px solid var(--accent);
  }
  .none {
    margin: 8px 2px;
    font-size: 12px;
    color: var(--faint);
  }
  .more {
    display: block;
    margin-top: 8px;
    font-size: 11.5px;
    color: var(--muted);
  }
  .more:hover {
    color: var(--accent);
  }
</style>

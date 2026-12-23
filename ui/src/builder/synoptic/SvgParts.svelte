<script>
  // The elements of an imported SVG (#115, S7): a tree of the ones that have an `id`; clicking one chooses it (the canvas
  // highlights it and the binding panel below edits it). Reads the sanitised file the dashboard serves, again each time the
  // image is selected (it may have been uploaded again). Builder chunk only.
  //   item  the selected image `{ id, src, parts? }`      part  the chosen element's id ('' = none)      onpart(id)
  import Rich from '../../shell/Rich.svelte';
  import { t } from '../../lib/i18n.js';
  import { iconConfig } from '../../lib/Icon.svelte';
  import { loadSvgText, svgParts } from '../../lib/synoptic-svg.js';
  import { PART_ID } from '../../lib/synoptic-schema.js';

  let { item, part = '', onpart } = $props();

  // Definitions the drawing uses but does not show: gradients, clips, filters… are not things to bind
  const HIDDEN =
    /^(?:defs|symbol|title|desc|stop|clipPath|mask|pattern|marker|filter|(?:linear|radial)Gradient|fe[A-Z]\w*)$/;
  let rows = $state(null); // null: loading
  let error = $state('');
  $effect(() => {
    const url = `${iconConfig.base.replace(/icons\/$/, '')}${item.src}`;
    let live = true;
    rows = null;
    error = '';
    loadSvgText(url, true).then(
      (svg) => live && (rows = svgParts(svg).filter((r) => !HIDDEN.test(r.tag))),
      (e) => live && (error = t('Couldn’t read the file ({why}).', { why: e.message })),
    );
    return () => (live = false);
  });
  const bound = (id) => item.parts?.[id] !== undefined;
</script>

<section class="parts" aria-label={t('Elements of the SVG')}>
  <h3>{t('Elements')} <small>{item.src.slice(6)}</small></h3>
  {#if error}
    <p class="note" role="alert">{error}</p>
  {:else if !rows}
    <p class="note" role="status">{t('Reading the file…')}</p>
  {:else if !rows.length}
    <p class="note">
      <Rich
        text={t(
          'No element has an <code>id</code>. Give an id to what should change (a tank, a valve, a label) in your drawing program and upload the file again.',
        )}
      />
    </p>
  {:else}
    <ul role="listbox" aria-label={t('Elements with an id')}>
      {#each rows as r (r.id)}
        {@const ok = PART_ID.test(r.id)}
        <li role="option" aria-selected={part === r.id}>
          <button
            class:on={part === r.id}
            data-el={r.id}
            style:padding-left="{8 + r.depth * 12}px"
            disabled={!ok}
            title={ok
              ? t('Bind {name}', { name: `#${r.id}` })
              : t('{name}: ids must start with a letter or _ and use letters, digits, _ - and .', { name: `#${r.id}` })}
            onclick={() => onpart(part === r.id ? '' : r.id)}
          >
            <span class="tag">{r.tag}</span>
            <span class="id">{r.id}</span>
            {#if bound(r.id)}<i class="dot" title={t('Has bindings')}></i>{/if}
          </button>
        </li>
      {/each}
    </ul>
    <p class="note">{t('Click an element to highlight it and bind it. Elements without an id are not listed.')}</p>
  {/if}
</section>

<style>
  .parts {
    padding: 0 14px 6px;
    font-size: 12.5px;
    color: var(--fg);
  }
  h3 {
    margin: 14px 0 8px;
    font-size: 11px;
    font-weight: 600;
    letter-spacing: 0.05em;
    text-transform: uppercase;
    color: var(--faint);
  }
  h3 small {
    margin-left: 6px;
    font-weight: 500;
    letter-spacing: 0;
    text-transform: none;
    color: var(--muted);
  }
  ul {
    margin: 0;
    padding: 2px;
    max-height: 220px;
    overflow: auto;
    list-style: none;
    border: 1px solid var(--line-strong);
    border-radius: 10px;
    background: var(--surface-2);
  }
  button {
    display: flex;
    align-items: center;
    gap: 7px;
    width: 100%;
    height: 28px;
    padding-right: 8px;
    border-radius: 7px;
    text-align: left;
    color: var(--fg);
  }
  button:hover:not(:disabled) {
    background: var(--surface-3);
  }
  button.on {
    background: var(--accent-soft);
    color: var(--accent);
  }
  button:disabled {
    opacity: 0.45;
    cursor: default;
  }
  .tag {
    flex: none;
    font-size: 10.5px;
    color: var(--faint);
  }
  .id {
    flex: 1;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    font-weight: 600;
  }
  .dot {
    flex: none;
    width: 7px;
    height: 7px;
    border-radius: 50%;
    background: var(--accent);
  }
  .note {
    margin: 6px 0 0;
    font-size: 12px;
    color: var(--faint);
  }
</style>

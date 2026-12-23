<script>
  // Export as CSV (#250, #251, #252), last in the header of the widgets that have rows. The helpers are imported on click:
  // chunks of their own, never the core or the widget's budget. Then the node is told how many rows were written (muted in
  // a preview like every emit).
  import { emit, devtools } from './store.svelte.js';
  import { layout } from './edit-state.svelte.js';
  import Icon from './Icon.svelte';
  import { t } from './i18n.js';

  /** `load`: imports what `rows` needs; `rows(module)`: { columns, rows }, what the widget shows at click time (or a promise). */
  let { w, load = () => null, rows } = $props();

  // 'load': the chunk could not be fetched and the browser caches that failure, so the way back is a reload.
  // 'build': the export itself failed; a reload would not help, so it is logged and offers a retry.
  let failed = $state(null);
  let busy = false; // a double-click exports once

  async function run() {
    if (busy) return;
    busy = true;
    failed = null;
    const mods = await Promise.all([import('./csv-export.js'), load()]).catch(() => null);
    if (!mods) failed = 'load';
    else
      try {
        const [csv, mod] = mods;
        const { columns, rows: body } = await rows(mod);
        csv.download(csv.filename(w), columns, body);
        emit(w.id, 'export', { count: body.length });
      } catch (e) {
        console.error('[tessera] CSV export failed', e);
        failed = 'build';
      }
    busy = false;
  }
</script>

<!-- data-fs: a kiosk click does not consume the fullscreen gesture (App.svelte) -->
{#if failed}
  <button
    type="button"
    class="csv-export-btn failed"
    aria-label={t(failed === 'load' ? 'Export failed — reload the page' : 'Export failed — try again')}
    title={t(
      failed === 'load'
        ? 'The export helper did not load. Reload the page to try again.'
        : 'The export failed. Click to try again.',
    )}
    data-fs
    onclick={failed === 'load' ? () => location.reload() : run}
  >
    <Icon name={failed === 'load' ? 'rotate-cw' : 'triangle-alert'} size={16} />
  </button>
{:else if w.props.exportable !== false && !layout.active && !devtools.mute}
  <button
    type="button"
    class="csv-export-btn"
    aria-label={t('Export as CSV')}
    title={t('Export as CSV')}
    data-fs
    onclick={run}
  >
    <Icon name="download" size={16} />
  </button>
{/if}

<style>
  /* a 44 × 44 px hit area with a ~30 × 30 visual (WCAG 2.5.8), for gloved fingers on a plant tablet */
  .csv-export-btn {
    position: relative;
    display: grid;
    flex-shrink: 0;
    align-self: center;
    place-items: center;
    width: 44px;
    height: 44px;
    margin: -7px 0;
    color: var(--muted);
  }
  .csv-export-btn::before {
    position: absolute;
    inset: 7px;
    border-radius: var(--r-8);
    content: '';
  }
  .csv-export-btn:hover {
    color: var(--fg);
  }
  .csv-export-btn:hover::before {
    background: var(--surface-3);
  }
  .csv-export-btn.failed {
    color: var(--alarm);
  }
  .csv-export-btn:focus-visible {
    outline: 2px solid var(--accent);
    outline-offset: -6px;
  }
</style>

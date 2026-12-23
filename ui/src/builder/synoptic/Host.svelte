<script>
  // Builder only (#114): the lazy part of "Edit synoptic". The editor is its own chunk (synoptic-editor-*), requested by
  // the first open and never before, so the builder and the dashboard do not carry it.
  import { t } from '../../lib/i18n.js';
  import { synoptic, closeSynoptic } from './request.svelte.js';
  import { hint } from '../../lib/layout.svelte.js';

  let mod = $state.raw(null);
  $effect(() => {
    if (synoptic.id && !mod)
      import('../synoptic-editor.js').then(
        (m) => (mod = m),
        () => (hint(t('Couldn’t load the synoptic editor. Reload the builder.')), closeSynoptic()),
      );
  });
</script>

{#if synoptic.id && mod}<mod.Editor id={synoptic.id} />{/if}

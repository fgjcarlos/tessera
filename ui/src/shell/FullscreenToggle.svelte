<script>
  import { fs, toggleFullscreen, canFullscreen } from '../lib/fullscreen.svelte.js';
  import Icon from '../lib/Icon.svelte';
  import { t } from '../lib/i18n.js';
</script>

{#if canFullscreen}
  <button
    data-fs
    onclick={toggleFullscreen}
    class="grid size-8 place-items-center rounded-(--r-8) text-muted transition-colors hover:bg-surface-2 hover:text-fg"
    aria-label={t(fs.on ? 'Exit full screen' : 'Full screen')}
    aria-pressed={fs.on}
    title={t(fs.on ? 'Exit full screen' : 'Full screen')}
  >
    <Icon name={fs.on ? 'minimize' : 'maximize'} size={18} stroke={1.8} />
  </button>
{/if}

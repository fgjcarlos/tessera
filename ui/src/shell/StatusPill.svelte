<script>
  import { ui } from '../lib/store.svelte.js';
  import { t } from '../lib/i18n.js';

  let { compact = false } = $props();
  const text = { live: 'Live', connecting: 'Connecting', offline: 'Reconnecting', replay: 'Replay' };
  // #306: connected, but what the page shows is not live
  const status = $derived(ui.replay && ui.status === 'live' ? 'replay' : ui.status);
</script>

<span
  class="flex items-center gap-2 rounded-full border border-line px-2.5 py-1 text-xs whitespace-nowrap text-muted"
  title={ui.clientId ?? ''}
>
  <span class="relative flex size-2">
    {#if status === 'live'}
      <span class="absolute inline-flex size-full animate-ping rounded-full bg-ok opacity-40"></span>
    {/if}
    <span class="relative inline-flex size-2 rounded-full {status === 'live' ? 'bg-ok' : 'bg-warn'}"></span>
  </span>
  <span class={compact ? 'hidden' : 'hidden sm:inline'}>{t(text[status])}</span>
</span>

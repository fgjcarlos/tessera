<script>
  import MediaFrame from '../lib/MediaFrame.svelte';
  import Icon from '../lib/Icon.svelte';
  import { sandbox } from '../lib/media.js';

  let { w } = $props();
  const p = $derived(w.props);
  const src = $derived(w.state?.src ?? '');
</script>

<MediaFrame label={p.label} icon={p.icon}>
  {#if src}
    <iframe
      {src}
      title={p.label || 'Embedded page'}
      sandbox={sandbox(p)}
      loading="lazy"
      referrerpolicy="no-referrer"
      allow="fullscreen"
    ></iframe>
  {:else}
    <div class="none">
      <Icon name="app-window" size={22} />
      <span>No page to show</span>
    </div>
  {/if}
</MediaFrame>

<style>
  iframe {
    display: block;
    width: 100%;
    height: 100%;
    border: 0;
  }
  .none {
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 8px;
    height: 100%;
    font-size: 13px;
    color: var(--faint);
  }
</style>

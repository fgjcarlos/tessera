<script>
  import MediaFrame from '../lib/MediaFrame.svelte';
  import Icon from '../lib/Icon.svelte';
  import { bust } from '../lib/media.js';
  import { t } from '../lib/i18n.js';

  let { w } = $props();
  const p = $derived(w.props);
  const src = $derived(w.state?.src ?? '');

  // Shown URL: reloaded every `refresh` seconds (URLs only). The next image is
  // loaded off-screen first, so the old one stays until the new one is ready.
  let shown = $state('');
  let failed = $state(false);
  $effect(() => {
    const s = src;
    const every = Number(p.refresh) || 0;
    failed = false;
    shown = s;
    if (!s || s.startsWith('data:') || every <= 0) return;
    const t = setInterval(() => {
      const next = bust(s, Date.now());
      const img = new window.Image();
      img.onload = () => {
        shown = next;
        failed = false;
      };
      img.onerror = () => (failed = true);
      img.src = next;
    }, every * 1000);
    return () => clearInterval(t);
  });
</script>

<MediaFrame label={p.label} icon={p.icon}>
  {#if shown && !failed}
    <img
      src={shown}
      alt={p.alt || p.label || ''}
      style:object-fit={p.fit || 'contain'}
      onerror={() => (failed = true)}
    />
  {:else}
    <div class="none">
      <Icon name={shown ? 'image-off' : 'image'} size={22} />
      <span>{t(shown ? 'Image unavailable' : 'No image yet')}</span>
    </div>
  {/if}
</MediaFrame>

<style>
  img {
    display: block;
    width: 100%;
    height: 100%;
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

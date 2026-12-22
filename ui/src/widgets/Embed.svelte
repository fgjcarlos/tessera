<script>
  import MediaFrame from '../lib/MediaFrame.svelte';
  import Icon from '../lib/Icon.svelte';
  import { sandbox } from '../lib/media.js';
  import { resolved } from '../lib/theme.svelte.js';
  import { t } from '../lib/i18n.js';

  let { w } = $props();
  const p = $derived(w.props);
  const src = $derived(w.state?.src ?? '');

  // #139: hand the dashboard theme to the page (on load and when it changes). A message, not a URL
  // parameter, so the frame does not reload; the page may ignore it. '*' because a sandboxed frame
  // has an opaque origin; the theme is not sensitive.
  let frame = $state();
  const tell = () => frame?.contentWindow?.postMessage({ tessera: 'theme', theme: resolved() }, '*');
  $effect(tell);
</script>

<MediaFrame label={p.label} icon={p.icon}>
  {#if src}
    <iframe
      bind:this={frame}
      onload={tell}
      {src}
      title={p.label || t('Embedded page')}
      sandbox={sandbox(p)}
      loading="lazy"
      referrerpolicy="no-referrer"
      allow="fullscreen"
    ></iframe>
  {:else}
    <div class="none">
      <Icon name="app-window" size={22} />
      <span>{t('No page to show')}</span>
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

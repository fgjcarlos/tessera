<script module>
  // hls.js is only needed for HLS streams in browsers without native HLS
  // (Safari and phones play .m3u8 themselves): loaded on demand, once.
  let hlsLoader;
  const loadHls = () => (hlsLoader ??= import('hls.js/dist/hls.light.mjs').then((m) => m.default));
</script>

<script>
  import MediaFrame from '../lib/MediaFrame.svelte';
  import Icon from '../lib/Icon.svelte';
  import { bust, cameraKind, backoff } from '../lib/media.js';

  let { w } = $props();
  const p = $derived(w.props);
  const src = $derived(w.state?.src ?? '');
  const kind = $derived(cameraKind(src, p.kind));

  let live = $state(false);
  let attempt = $state(0); // failures in a row
  let retryIn = $state(0); // seconds until the next attempt
  let stamp = $state(Date.now()); // MJPEG reconnects with a fresh URL
  let hidden = $state(typeof document !== 'undefined' && document.hidden);
  // This browser's on/off choice (null: follow the flow's `msg.ui.live`); a new value from the flow wins.
  let local = $state(null);
  const off = $derived(local ?? p.live === false);
  const paused = $derived(hidden || off);
  $effect(() => {
    void p.live;
    local = null;
  });
  $effect(() => {
    if (!off) return;
    clearTimeout(timer);
    clearInterval(tick);
    live = false;
    attempt = 0;
    retryIn = 0;
  });
  let video = $state();
  let timer;
  let tick;

  // Stop streaming while the tab is hidden: plant networks are often slow.
  $effect(() => {
    const on = () => (hidden = document.hidden);
    document.addEventListener('visibilitychange', on);
    return () => document.removeEventListener('visibilitychange', on);
  });

  function toggle() {
    local = !off;
    if (!off) stamp = Date.now(); // a fresh URL: the browser must not reuse the last frame it kept
  }
  function fail() {
    live = false;
    clearTimeout(timer);
    clearInterval(tick);
    const wait = backoff(attempt);
    attempt++;
    retryIn = Math.round(wait / 1000);
    tick = setInterval(() => (retryIn = Math.max(0, retryIn - 1)), 1000);
    timer = setTimeout(() => {
      clearInterval(tick);
      retryIn = 0;
      stamp = Date.now();
    }, wait);
  }
  function ok() {
    live = true;
    attempt = 0;
    retryIn = 0;
  }

  // A new source starts over.
  $effect(() => {
    void src;
    attempt = 0;
    live = false;
    return () => {
      clearTimeout(timer);
      clearInterval(tick);
    };
  });

  // MJPEG: the browser doesn't report a stream that stops (the last frame just
  // stays). While it looks live, check every 10 s that the camera still answers:
  // a HEAD request (no second stream), no-cors (cameras rarely send CORS headers:
  // only a network failure is visible, which is what we need).
  $effect(() => {
    if (kind !== 'mjpeg' || !src || paused || !live) return;
    const t = setInterval(() => {
      const ctrl = new AbortController();
      const limit = setTimeout(() => ctrl.abort(), 5000);
      fetch(src, { method: 'HEAD', mode: 'no-cors', cache: 'no-store', signal: ctrl.signal })
        .catch(() => live && fail())
        .finally(() => clearTimeout(limit));
    }, 10000);
    return () => clearInterval(t);
  });

  // Video and HLS: attach the stream (re-run on reconnect via `stamp`).
  $effect(() => {
    if (!video || !src || paused || kind === 'mjpeg') return;
    void stamp;
    let hls;
    let stalled;
    const el = video;
    const onPlaying = () => ok();
    const onError = () => fail();
    const onWaiting = () => {
      clearTimeout(stalled);
      stalled = setTimeout(fail, 15000); // no data for 15 s: reconnect
    };
    const onProgress = () => clearTimeout(stalled);
    el.addEventListener('playing', onPlaying);
    el.addEventListener('error', onError);
    el.addEventListener('waiting', onWaiting);
    el.addEventListener('timeupdate', onProgress);
    if (kind === 'hls' && !el.canPlayType('application/vnd.apple.mpegurl')) {
      loadHls().then(
        (Hls) => {
          if (!Hls.isSupported()) return fail();
          hls = new Hls({ lowLatencyMode: true, liveDurationInfinity: true });
          hls.on(Hls.Events.ERROR, (_e, d) => d.fatal && fail());
          hls.loadSource(src);
          hls.attachMedia(el);
        },
        () => fail(),
      );
    } else {
      el.src = kind === 'hls' ? src : bust(src, stamp);
    }
    el.play?.().catch(() => {});
    return () => {
      clearTimeout(stalled);
      el.removeEventListener('playing', onPlaying);
      el.removeEventListener('error', onError);
      el.removeEventListener('waiting', onWaiting);
      el.removeEventListener('timeupdate', onProgress);
      hls?.destroy();
      el.removeAttribute('src');
      el.load();
    };
  });
</script>

<MediaFrame label={p.label} icon={p.icon} live={src ? live && !off : null}>
  {#if !src}
    <div class="none"><Icon name="video-off" size={22} /><span>No camera URL</span></div>
  {:else if off}
    <div class="none"><Icon name="video-off" size={22} /><span>Camera off</span></div>
  {:else if hidden}
    <div class="none"><Icon name="pause" size={22} /><span>Paused</span></div>
  {:else if kind === 'mjpeg'}
    {#key stamp}
      <img
        src={bust(src, stamp)}
        alt={p.label || 'Camera'}
        style:object-fit={p.fit || 'contain'}
        style:visibility={!live && attempt > 0 ? 'hidden' : null}
        onload={ok}
        onerror={fail}
      />
    {/key}
  {:else}
    <!-- svelte-ignore a11y_media_has_caption -->
    <video bind:this={video} muted autoplay playsinline style:object-fit={p.fit || 'contain'}></video>
  {/if}
  {#if src && !paused && !live && attempt > 0}
    <div class="none over" aria-hidden="true"><Icon name="video-off" size={22} /></div>
    <div class="status" role="status">
      <Icon name="refresh-cw" size={14} class={retryIn ? '' : 'spin'} />
      {retryIn ? `No signal · retrying in ${retryIn} s` : 'Reconnecting…'}
    </div>
  {/if}
  {#if src && p.showPower !== false}
    <button
      type="button"
      class="power"
      aria-pressed={!off}
      aria-label={off ? 'Turn camera on' : 'Turn camera off'}
      title={off ? 'Turn camera on' : 'Turn camera off'}
      onclick={toggle}
    >
      <Icon name="power" size={15} />
    </button>
  {/if}
</MediaFrame>

<style>
  img,
  video {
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
  .none.over {
    position: absolute;
    inset: 0;
    height: auto;
  }
  .power {
    position: absolute;
    top: 8px;
    right: 8px;
    display: grid;
    place-items: center;
    width: 30px;
    height: 30px;
    border: 1px solid var(--line);
    border-radius: 999px;
    background: color-mix(in srgb, var(--bg) 80%, transparent);
    color: var(--fg);
    cursor: pointer;
  }
  .power[aria-pressed='false'] {
    color: var(--faint);
  }
  .power:hover {
    background: var(--surface-2);
  }
  .status {
    position: absolute;
    left: 50%;
    bottom: 12px;
    display: flex;
    align-items: center;
    gap: 6px;
    padding: 6px 12px;
    border-radius: 999px;
    background: color-mix(in srgb, var(--bg) 80%, transparent);
    color: var(--fg);
    font-size: 12.5px;
    white-space: nowrap;
    transform: translateX(-50%);
  }
  .status :global(.spin) {
    animation: spin 1s linear infinite;
  }
  @keyframes spin {
    to {
      transform: rotate(360deg);
    }
  }
  @media (prefers-reduced-motion: reduce) {
    .status :global(.spin) {
      animation: none;
    }
  }
</style>

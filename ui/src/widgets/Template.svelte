<script>
  // Custom component: the author's HTML, CSS and script (or a Svelte component,
  // compiled here on demand) in a Shadow DOM, so styles don't leak either way
  // while the theme tokens are still inherited.
  import { untrack } from 'svelte';
  import { emit } from '../lib/store.svelte.js';
  import { parseTemplate, errorLine } from '../lib/template.js';
  import Icon from '../lib/Icon.svelte';
  import { t } from '../lib/i18n.js';

  let { w } = $props();
  const p = $derived(w.props);
  const header = $derived(!!(p.label || p.icon));
  // frame: false → no background, border or padding: the template is the tile
  const framed = $derived(p.frame !== false);

  let host = $state();
  let error = $state(null); // { message, line }
  let ready = $state(false);
  let loading = $state(false); // fetching the Svelte compiler and runtime
  let app = null; // a mounted Svelte template
  let handlers = { message: [], props: [], destroy: [] };
  let run = 0; // mount generation: a remount ignores the previous script's late calls

  const BASE =
    ':host{display:block;overflow:auto;color:var(--fg);font:inherit;font-size:14px;line-height:1.4}' +
    '*,*::before,*::after{box-sizing:border-box}';
  const AsyncFunction = (async () => {}).constructor;
  const ARGS = ['root', 'w', 'on', 'send'];
  const OFFSET = 2; // lines the Function constructor adds before the body

  // plain copies (the data came as JSON); $state.snapshot would grow the core bundle
  const snap = (v) => (v === undefined ? v : JSON.parse(JSON.stringify(v)));
  const file = () => `tessera-template-${w.id}.js`;

  function fail(e, parsed) {
    const line = parsed ? errorLine(e, file(), parsed.scriptLine, OFFSET) : null;
    error = { message: String(e?.message ?? e), line };
  }

  function call(kind, arg, parsed) {
    for (const fn of handlers[kind]) {
      try {
        fn(arg);
      } catch (e) {
        fail(e, parsed);
      }
    }
  }

  function unmount() {
    try {
      app?.destroy();
    } catch {
      /* going away anyway */
    }
    app = null;
    const old = handlers;
    handlers = { message: [], props: [], destroy: [] };
    for (const fn of old.destroy) {
      try {
        fn();
      } catch {
        /* the old template is going away anyway */
      }
    }
  }

  const send = (gen) => (payload) => {
    if (gen === run) emit(w.id, 'send', snap(payload));
  };
  const current = () => {
    const { template: _t, ...props } = snap(w.props);
    return { props, state: snap(w.state) ?? null };
  };

  let parsed = null;
  async function mount(src, format) {
    unmount();
    const gen = ++run;
    ready = false;
    error = null;
    parsed = null;
    const root = host.shadowRoot ?? host.attachShadow({ mode: 'open' });
    root.innerHTML = '';
    const base = document.createElement('style');
    base.textContent = BASE;
    if (format === 'svelte') {
      root.append(base);
      loading = true;
      try {
        const { component, loadRuntime } = await import('../lib/svelte-load.js');
        const [C, rt] = await Promise.all([component(src), loadRuntime()]);
        if (gen !== run) return;
        app = rt.start(C, root, current(), send(gen), (e) => gen === run && fail(e));
      } catch (e) {
        if (gen === run) error = { message: String(e?.message ?? e), line: e?.line ?? null };
      } finally {
        if (gen === run) loading = false;
      }
      if (gen === run) ready = true;
      return;
    }
    parsed = parseTemplate(src);
    const own = document.createElement('style');
    own.textContent = parsed.css;
    const body = document.createElement('template');
    body.innerHTML = parsed.html;
    root.append(base, own, body.content);
    if (parsed.script.trim()) {
      const api = {
        root,
        w: {
          get props() {
            return snap(w.props);
          },
          get state() {
            return snap(w.state);
          },
        },
        on(kind, fn) {
          if (gen === run && handlers[kind] && typeof fn === 'function') handlers[kind].push(fn);
        },
        send: send(gen),
      };
      try {
        const fn = new AsyncFunction(...ARGS, `${parsed.script}\n//# sourceURL=${file()}`);
        await fn(...ARGS.map((k) => api[k]));
      } catch (e) {
        if (gen === run) fail(e, parsed);
      }
    }
    if (gen === run) ready = true;
  }

  // (Re)mount when the template changes; typing in the builder waits a moment.
  let timer;
  let mounted = false;
  $effect(() => {
    const src = p.template ?? '';
    const format = p.format === 'svelte' ? 'svelte' : 'html';
    if (!host) return;
    clearTimeout(timer);
    untrack(() => {
      if (!mounted) {
        mounted = true;
        mount(src, format);
      } else timer = setTimeout(() => mount(src, format), 350);
    });
  });
  $effect(() => () => {
    clearTimeout(timer);
    run++;
    unmount();
  });

  // A Svelte template gets { props, state } as its `w` prop.
  $effect(() => {
    const next = current();
    if (ready && app) untrack(() => app.set(next));
  });

  // The stored message, now and on every new one.
  $effect(() => {
    const st = w.state;
    if (!ready || app || st === null || st === undefined) return;
    untrack(() => call('message', snap(st), parsed));
  });

  // msg.ui: the other props changed.
  let lastProps;
  $effect(() => {
    const { template: _t, ...rest } = snap(w.props);
    const key = JSON.stringify(rest);
    if (!ready) return;
    untrack(() => {
      if (lastProps !== undefined && key !== lastProps) call('props', rest, parsed);
      lastProps = key;
    });
  });
</script>

<div class="frame" class:tile={framed} class:opacity-50={p.disabled}>
  {#if header}
    <header>
      {#if p.icon}<Icon name={p.icon} size={15} class="shrink-0 text-muted" />{/if}
      <span class="title" data-inline="label">{p.label}</span>
    </header>
  {/if}
  <div class="body" class:under={header} class:bare={!framed} bind:this={host}></div>
  {#if loading}
    <div class="loading" aria-live="polite">{t('Loading Svelte…')}</div>
  {/if}
  {#if error}
    <div class="err" role="alert">
      <Icon name="circle-alert" size={14} class="shrink-0" />
      <span>
        <b>{error.line ? t('Template error (line {n})', { n: error.line }) : t('Template error')}:</b>
        {error.message}
      </span>
    </div>
  {/if}
</div>

<style>
  .frame {
    position: relative;
    display: flex;
    flex-direction: column;
    height: 100%;
    overflow: hidden;
  }
  .frame:not(.tile) header {
    padding-inline: 2px;
  }
  header {
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 12px 16px 4px;
  }
  .title {
    flex: 1;
    min-width: 0;
    overflow: hidden;
    font-size: 13px;
    font-weight: 500;
    color: var(--muted);
    white-space: nowrap;
    text-overflow: ellipsis;
  }
  /* the page's reset wins over :host, so the padding lives here; a template
     sets :host { --tile-pad: 0 } to go edge to edge */
  .body {
    flex: 1;
    min-height: 0;
    padding: var(--tile-pad, calc(14px * var(--pad-k)) calc(16px * var(--pad-k)));
  }
  .body.under {
    padding: var(--tile-pad, calc(2px * var(--pad-k)) calc(16px * var(--pad-k)) calc(14px * var(--pad-k)));
  }
  .body.bare {
    padding: var(--tile-pad, 0);
  }
  .loading {
    position: absolute;
    inset: 0;
    display: grid;
    place-items: center;
    font-size: 12.5px;
    color: var(--faint);
    pointer-events: none;
  }
  .err {
    position: absolute;
    inset: auto 8px 8px;
    display: flex;
    align-items: flex-start;
    gap: 6px;
    max-height: calc(100% - 16px);
    overflow: auto;
    padding: 8px 10px;
    border-radius: var(--r-8);
    border: 1px solid color-mix(in srgb, var(--alarm) 45%, transparent);
    background: color-mix(in srgb, var(--alarm) 12%, var(--surface));
    color: var(--fg);
    font-size: 12.5px;
    line-height: 1.35;
    overflow-wrap: anywhere;
  }
  .err :global(svg) {
    margin-top: 1px;
    color: var(--alarm);
  }
</style>

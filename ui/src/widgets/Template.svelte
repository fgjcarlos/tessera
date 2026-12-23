<script>
  // Custom component: the author's HTML, CSS and script (or a Svelte component,
  // compiled here on demand) in a Shadow DOM, so styles don't leak either way
  // while the theme tokens are still inherited.
  import { untrack } from 'svelte';
  import { emit } from '../lib/store.svelte.js';
  import { parseTemplate, errorLine } from '../lib/template.js';
  import ShadowFrame, { BASE } from '../lib/ShadowFrame.svelte';
  import { t } from '../lib/i18n.js';

  let { w } = $props();
  const p = $derived(w.props);

  let host = $state();
  let error = $state(null); // { message, line }
  let ready = $state(false);
  let loading = $state(false); // fetching the Svelte compiler and runtime
  let app = null; // a mounted Svelte template
  let handlers = { message: [], props: [], destroy: [] };
  let run = 0; // mount generation: a remount ignores the previous script's late calls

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

<ShadowFrame
  {p}
  bind:host
  loading={loading ? t('Loading Svelte…') : ''}
  error={error && {
    title: error.line ? t('Template error (line {n})', { n: error.line }) : t('Template error'),
    text: error.message,
  }}
/>

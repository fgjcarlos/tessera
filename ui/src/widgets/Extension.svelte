<script>
  // A widget from an extension package (#69): the package's browser module,
  // loaded from the hub, mounted in a Shadow DOM like a template. Contract:
  //   export default function mount(el, ctx) → { message?(state), props?(props), destroy?() }
  // ctx: { root, props, state, send(payload), emit(event, value) }. See the
  // "Write a widget package" guide.
  import { untrack } from 'svelte';
  import { ui, emit } from '../lib/store.svelte.js';
  import ShadowFrame, { BASE } from '../lib/ShadowFrame.svelte';
  import { t } from '../lib/i18n.js';

  let { w } = $props();
  const p = $derived(w.props ?? {});
  const url = $derived(ui.ext[w.type]?.url);

  let host = $state();
  let error = $state(null);
  let ready = $state(false);
  let api = null; // what mount() returned
  let run = 0;

  // plain copies (the data came as JSON); $state.snapshot would grow the core bundle
  const snap = (v) => (v === undefined || v === null ? null : JSON.parse(JSON.stringify(v)));
  // the module URL is relative to the dashboard (/<path>/), not to this chunk
  const resolve = (u) => new URL(u, new URL(import.meta.env.DEV ? '/tessera/' : '.', location.href)).href;

  function call(kind, arg) {
    try {
      api?.[kind]?.(arg);
    } catch (e) {
      error = String(e?.message ?? e);
    }
  }

  function unmount() {
    const old = api;
    api = null;
    try {
      old?.destroy?.();
    } catch {
      /* going away anyway */
    }
  }

  async function mount(src) {
    unmount();
    const gen = ++run;
    ready = false;
    error = null;
    const root = host.shadowRoot ?? host.attachShadow({ mode: 'open' });
    root.innerHTML = '';
    const base = document.createElement('style');
    base.textContent = `${BASE}.ext-root{height:100%}`;
    const el = document.createElement('div');
    el.className = 'ext-root';
    root.append(base, el);
    const live = () => gen === run;
    const ctx = {
      root,
      get props() {
        return snap(w.props) ?? {};
      },
      get state() {
        return snap(w.state);
      },
      send: (payload) => live() && emit(w.id, 'send', snap(payload)),
      emit: (event, value) => live() && emit(w.id, String(event), snap(value)),
    };
    try {
      const mod = await import(/* @vite-ignore */ resolve(src));
      const fn = typeof mod.default === 'function' ? mod.default : mod.mount;
      if (typeof fn !== 'function') throw new Error('the module has no default export mount(el, ctx)');
      if (!live()) return;
      const out = await fn(el, ctx);
      if (!live()) return out?.destroy?.();
      api = out && typeof out === 'object' ? out : {};
      ready = true;
    } catch (e) {
      if (live()) error = String(e?.message ?? e);
    }
  }

  $effect(() => {
    const src = url;
    if (!host || !src) return;
    untrack(() => mount(src));
  });
  $effect(() => () => {
    run++;
    unmount();
  });

  // The stored state, now and on every new one.
  $effect(() => {
    const st = w.state;
    if (!ready || st === null || st === undefined) return;
    untrack(() => call('message', snap(st)));
  });

  // msg.ui (or the builder's inspector) changed the props.
  let lastProps;
  $effect(() => {
    const next = snap(w.props) ?? {};
    const key = JSON.stringify(next);
    if (!ready) return;
    untrack(() => {
      if (lastProps !== undefined && key !== lastProps) call('props', next);
      lastProps = key;
    });
  });
</script>

<ShadowFrame
  {p}
  bind:host
  error={!url
    ? { text: t('Unknown widget type “{type}”: is its package installed and enabled?', { type: w.type }) }
    : error && { title: ui.ext[w.type]?.catalog?.label ?? w.type, text: error }}
/>

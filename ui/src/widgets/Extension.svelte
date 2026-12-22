<script>
  // A widget from an extension package (#69): the package's browser module,
  // loaded from the hub, mounted in a Shadow DOM like a template. Contract:
  //   export default function mount(el, ctx) → { message?(state), props?(props), destroy?() }
  // ctx: { root, props, state, send(payload), emit(event, value) }. See the
  // "Write a widget package" guide.
  import { untrack } from 'svelte';
  import { ui, emit } from '../lib/store.svelte.js';
  import Icon from '../lib/Icon.svelte';

  let { w } = $props();
  const p = $derived(w.props ?? {});
  const header = $derived(!!(p.label || p.icon));
  const framed = $derived(p.frame !== false);
  const url = $derived(ui.ext[w.type]?.url);

  let host = $state();
  let error = $state(null);
  let ready = $state(false);
  let api = null; // what mount() returned
  let run = 0;

  const BASE =
    ':host{display:block;overflow:auto;color:var(--fg);font:inherit;font-size:14px;line-height:1.4}' +
    '*,*::before,*::after{box-sizing:border-box}.ext-root{height:100%}';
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
    base.textContent = BASE;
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

<div class="frame" class:tile={framed} class:opacity-50={p.disabled}>
  {#if header}
    <header>
      {#if p.icon}<Icon name={p.icon} size={15} class="shrink-0 text-muted" />{/if}
      <span class="title" data-inline="label">{p.label}</span>
    </header>
  {/if}
  <div class="body" class:under={header} class:bare={!framed} bind:this={host}></div>
  {#if !url}
    <div class="err" role="alert">
      <Icon name="circle-alert" size={14} class="shrink-0" /><span>
        {t('Unknown widget type “{type}”: is its package installed and enabled?', { type: w.type })}
      </span>
    </div>
  {:else if error}
    <div class="err" role="alert">
      <Icon name="circle-alert" size={14} class="shrink-0" />
      <span><b>{ui.ext[w.type]?.catalog?.label ?? w.type}:</b> {error}</span>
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
  /* the page's reset wins over :host, so the padding lives here; a widget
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

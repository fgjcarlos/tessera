<script module>
  // Synoptic (#112, DESIGN.md "HMI: sinópticos"): an SVG diagram bound to the tag table. Diagrams are cached by URL (it
  // carries the content hash) and symbols by id, shared by every synoptic on the page.
  import { iconConfig } from '../lib/Icon.svelte';

  // Everything is relative to the dashboard, which is also where the icons are (the docs site sets their base).
  const base = () => iconConfig.base.replace(/icons\/$/, '');
  const diagrams = new Map();
  const symbols = new Map();

  function loadDiagram(url) {
    if (!diagrams.has(url))
      diagrams.set(
        url,
        fetch(base() + url).then((r) => {
          if (!r.ok) throw new Error(`HTTP ${r.status}`);
          return r.json();
        }),
      );
    // a failure is not cached: the next render retries
    return diagrams.get(url).catch((e) => (diagrams.delete(url), Promise.reject(e)));
  }

  // `<pack>/<name>` → { vb, inner } of its SVG, or null when it does not exist (a pack was uninstalled): a box with its id
  function loadSymbol(sym) {
    if (!symbols.has(sym))
      symbols.set(
        sym,
        fetch(`${base()}symbols/${sym}.svg`)
          .then((r) => (r.ok ? r.text() : ''))
          .then((svg) => {
            const m = svg.match(/<svg[^>]*viewBox="([^"]+)"[^>]*>([\s\S]*)<\/svg>/);
            // the root's paint (fill, stroke, width) is the symbol's: it moves to the nested svg
            const at = (n) => svg.match(new RegExp(`<svg[^>]*\\s${n}="([^"]*)"`))?.[1];
            return m ? { vb: m[1], inner: m[2], fill: at('fill'), stroke: at('stroke'), sw: at('stroke-width') } : null;
          })
          .catch(() => null),
      );
    return symbols.get(sym);
  }

  const mediaUrl = (src) => `${base()}media/${encodeURIComponent(src.slice(6))}`;
</script>

<script>
  import { untrack } from 'svelte';
  import { emit, ui } from '../lib/store.svelte.js';
  import { evalItem, colorVar } from '../lib/synoptic.js';
  import MediaFrame from '../lib/MediaFrame.svelte';
  import Icon from '../lib/Icon.svelte';

  let { w } = $props();
  const p = $derived(w.props);

  // The diagram: the clean one fetched from the URL in `diagram`, or an object (builder previews, docs demos).
  let fetched = $state(null);
  let failed = $state('');
  const d = $derived(p.diagram && typeof p.diagram === 'object' ? p.diagram : fetched);
  $effect(() => {
    const url = p.diagram;
    if (!url || typeof url !== 'string') return;
    let live = true;
    loadDiagram(url).then(
      (x) => live && ((fetched = x), (failed = '')),
      (e) => live && (failed = `Couldn't load the diagram (${e.message}).`),
    );
    return () => (live = false);
  });

  const cv = $derived(d?.canvas ?? {});
  const cw = $derived(cv.w || 1200);
  const ch = $derived(cv.h || 700);
  const items = $derived(d?.items ?? []);
  const tags = $derived(w.state?.tags ?? {});
  const ev = $derived(Object.fromEntries(items.map((it) => [it.id, evalItem(it, tags)])));

  // Symbols load on use; `undefined` = loading, `null` = unknown
  let syms = $state({});
  $effect(() => {
    for (const it of items) {
      const s = it.sym;
      if (it.type !== 'symbol' || untrack(() => s in syms)) continue;
      syms[s] = undefined;
      loadSymbol(s).then((v) => (syms[s] = v));
    }
  });
  let broken = $state({});

  // Per item root: --sym-state (resolved color), --sym-<prop> (0–1) and is-<prop>, is-blink, is-bad (DESIGN.md §1)
  function style(r) {
    let s = r.color && !r.bad ? `--sym-state:${colorVar(r.color)};` : '';
    for (const [k, v] of Object.entries(r.props)) {
      const n = v.n ?? (typeof v.x === 'boolean' ? +v.x : undefined); // a boolean tag lights a numeric lamp (stack-light)
      if (n !== undefined && k !== 'value') s += `--sym-${k}:${n};`;
    }
    return s;
  }
  function cls(it, r) {
    let c = it.cmd ? 'sy-item sy-cmd' : 'sy-item';
    for (const [k, v] of Object.entries(r.props)) if (v.on && k !== 'value') c += ` is-${k}`; // `value` is text
    if (r.blink && !r.bad) c += ' is-blink';
    if (r.bad) c += ' is-bad';
    if (r.hide) c += ' is-hide';
    return c;
  }
  // the symbol's value part shows the item's text; the symbol was inlined after the first render, hence `inner` too
  function partText(node, [text]) {
    const set = ([t]) =>
      t !== undefined && node.querySelectorAll('[data-part="value"]').forEach((n) => (n.textContent = t));
    set([text]);
    return { update: set };
  }

  // --------------------------------------------------------- zoom and pan
  let svg = $state();
  let view = $state({ k: 1, x: 0, y: 0 }); // the stage is translate(x y) scale(k) in canvas units
  const fit = () => (view = { k: 1, x: 0, y: 0 });
  function zoomAt(cx, cy, f) {
    const k = Math.min(12, Math.max(0.5, view.k * f));
    const q = new DOMPoint(cx, cy).matrixTransform(svg.getScreenCTM().inverse());
    const r = k / view.k;
    view = { k, x: q.x - (q.x - view.x) * r, y: q.y - (q.y - view.y) * r };
  }
  function zoomBy(f) {
    const r = svg.getBoundingClientRect();
    zoomAt(r.left + r.width / 2, r.top + r.height / 2, f);
  }
  function wheel(node) {
    // not `onwheel`: Svelte makes it passive and the page would scroll
    const h = (e) => {
      e.preventDefault();
      zoomAt(e.clientX, e.clientY, Math.exp(-e.deltaY * (e.deltaMode ? 0.05 : 0.0015)));
    };
    node.addEventListener('wheel', h, { passive: false });
    return { destroy: () => node.removeEventListener('wheel', h) };
  }
  const ptrs = new Map();
  let start = [0, 0];
  let moved = false; // a drag or a pinch: the click that follows is not a command
  function down(e) {
    if (e.button) return;
    ptrs.set(e.pointerId, [e.clientX, e.clientY]);
    if (ptrs.size === 1) {
      start = [e.clientX, e.clientY];
      moved = false;
    } else {
      moved = true;
      svg.setPointerCapture(e.pointerId);
    }
  }
  function move(e) {
    const old = ptrs.get(e.pointerId);
    if (!old) return;
    const before = [...ptrs.values()];
    ptrs.set(e.pointerId, [e.clientX, e.clientY]);
    const now = [...ptrs.values()];
    const s = svg.getScreenCTM().a;
    if (now.length === 1) {
      if (!moved) {
        if (Math.hypot(e.clientX - start[0], e.clientY - start[1]) < 5) return;
        moved = true;
        svg.setPointerCapture(e.pointerId); // from here the click goes to the svg, not to a command under the finger
      }
      view = { ...view, x: view.x + (e.clientX - old[0]) / s, y: view.y + (e.clientY - old[1]) / s };
    } else if (now.length === 2) {
      const dist = ([a, b]) => Math.hypot(a[0] - b[0], a[1] - b[1]);
      const mid = ([a, b]) => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
      const [m0, m1] = [mid(before), mid(now)];
      zoomAt(m1[0], m1[1], dist(now) / (dist(before) || 1));
      view = { ...view, x: view.x + (m1[0] - m0[0]) / s, y: view.y + (m1[1] - m0[1]) / s };
    }
  }
  const up = (e) => ptrs.delete(e.pointerId);

  // --------------------------------------------------------- commands (§4): the runtime looks the item up and decides
  let ask = $state(null); // { it, v }: the confirmation, and the number to ask for
  const okAsk = $derived(
    !ask?.it.cmd.ask ||
      (Number.isFinite(ask.v) &&
        (ask.it.cmd.min === undefined || ask.v >= ask.it.cmd.min) &&
        (ask.it.cmd.max === undefined || ask.v <= ask.it.cmd.max)),
  );
  function run(it) {
    const c = it.cmd;
    if (moved || !c) return;
    if (c.action === 'goto') {
      const pg = ui.pages.find((x) => x.path === c.page || x.id === c.page);
      location.hash = `#/${pg?.path ?? c.page}`;
    } else if (c.confirm || c.ask) ask = { it, v: null };
    else emit(w.id, 'command', { item: it.id });
  }
  function submit(e) {
    e.preventDefault();
    if (!okAsk) return;
    const { it, v } = ask;
    ask = null;
    emit(w.id, 'command', it.cmd.ask ? { item: it.id, value: v } : { item: it.id });
  }
  const key = (e, it) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      run(it);
    }
  };
  const focus = (n, on = true) => on && n.focus();
  const name = (it) => it.label || `${it.sym?.split('/')[1] ?? it.type} ${it.id}`;
  const btnW = (it) => Math.max(60, (it.label?.length ?? 0) * 8 + 24);
</script>

<MediaFrame label={p.label} icon={p.icon}>
  <div
    class="sy"
    data-hmi={cv.theme === 'classic' ? 'classic' : 'isa101'}
    role="group"
    aria-label={p.label || 'Synoptic'}
  >
    {#if p.error || failed}
      <p class="sy-msg" role="alert">{p.error || failed}</p>
    {:else if d}
      <!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
      <svg
        bind:this={svg}
        viewBox="0 0 {cw} {ch}"
        role="presentation"
        use:wheel
        onpointerdown={down}
        onpointermove={move}
        onpointerup={up}
        onpointercancel={up}
        ondblclick={(e) => e.target.closest('[role=button]') || fit()}
      >
        <g transform="translate({view.x} {view.y}) scale({view.k})">
          {#if cv.bg}<image href={mediaUrl(cv.bg)} x="0" y="0" width={cw} height={ch} />{/if}
          {#each items as it (it.id)}
            {@const r = ev[it.id]}
            {@const c = it.cmd}
            <!-- svelte-ignore a11y_no_static_element_interactions, a11y_no_noninteractive_tabindex -->
            <g
              class={cls(it, r)}
              style={style(r)}
              transform={it.rot ? `rotate(${it.rot} ${it.x + it.w / 2} ${it.y + it.h / 2})` : undefined}
              role={c ? 'button' : undefined}
              tabindex={c ? 0 : undefined}
              aria-label={c ? name(it) : undefined}
              onclick={c ? () => run(it) : undefined}
              onkeydown={c ? (e) => key(e, it) : undefined}
            >
              {#if it.type === 'symbol'}
                {@const s = syms[it.sym]}
                {#if c}<rect class="sy-hit" x={it.x} y={it.y} width={it.w} height={it.h} />{/if}
                {#if s}
                  <svg
                    x={it.x}
                    y={it.y}
                    width={it.w}
                    height={it.h}
                    viewBox={s.vb}
                    fill={s.fill}
                    stroke={s.stroke}
                    stroke-width={s.sw}
                    use:partText={[r.text, s.inner]}
                  >
                    {@html s.inner}
                  </svg>
                {:else if s === null}
                  <rect class="sy-box" x={it.x} y={it.y} width={it.w} height={it.h} />
                  <text class="sy-t sy-id" x={it.x + it.w / 2} y={it.y + it.h / 2} text-anchor="middle">{it.sym}</text>
                {/if}
              {:else if it.type === 'pipe'}
                {@const pts = it.pts.map((q) => q.join(',')).join(' ')}
                <polyline class="sy-pipe {it.kind ?? 'pipe'}" class:flow={r.props.flow?.on} points={pts} />
                {#if (it.kind ?? 'pipe') === 'pipe' && r.props.flow?.on}<polyline
                    class="sy-pipe sy-flow"
                    points={pts}
                  />{/if}
              {:else if it.type === 'text' || it.type === 'value'}
                <text class="sy-t" class:sy-val={it.type === 'value'} x={it.x} y={it.y} dominant-baseline="hanging">
                  {r.text ?? it.text ?? ''}
                </text>
              {:else if it.type === 'command'}
                <rect class="sy-btn" x={it.x} y={it.y} width={btnW(it)} height="28" rx="6" />
                <text
                  class="sy-t"
                  x={it.x + btnW(it) / 2}
                  y={it.y + 14}
                  text-anchor="middle"
                  dominant-baseline="central"
                >
                  {it.label ?? ''}
                </text>
              {:else if it.type === 'image'}
                {#if broken[it.id]}
                  <rect class="sy-box" x={it.x} y={it.y} width={it.w} height={it.h} />
                  <text class="sy-t sy-id" x={it.x + it.w / 2} y={it.y + it.h / 2} text-anchor="middle">{it.src}</text>
                {:else}
                  <image
                    href={mediaUrl(it.src)}
                    x={it.x}
                    y={it.y}
                    width={it.w}
                    height={it.h}
                    onerror={() => (broken[it.id] = true)}
                  />
                {/if}
              {/if}
            </g>
          {/each}
        </g>
      </svg>
      <div class="sy-zoom">
        <button type="button" aria-label="Zoom in" onclick={() => zoomBy(1.4)}><Icon name="plus" size={14} /></button>
        <button type="button" aria-label="Zoom out" onclick={() => zoomBy(1 / 1.4)}>
          <Icon name="minus" size={14} />
        </button>
        <button type="button" aria-label="Fit to tile" onclick={fit}><Icon name="maximize" size={14} /></button>
      </div>
    {/if}
    {#if ask}
      <!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
      <form class="sy-ask" onsubmit={submit} onkeydown={(e) => e.key === 'Escape' && (ask = null)}>
        <div class="tile sy-dlg" role="alertdialog" aria-label={ask.it.cmd.confirm || name(ask.it)}>
          <p>{ask.it.cmd.confirm || name(ask.it)}</p>
          {#if ask.it.cmd.ask}
            <input
              type="number"
              step="any"
              min={ask.it.cmd.min}
              max={ask.it.cmd.max}
              aria-label="Value"
              aria-invalid={!okAsk}
              bind:value={ask.v}
              use:focus
            />
          {/if}
          <div>
            <button type="button" onclick={() => (ask = null)}>Cancel</button>
            <button class="go" disabled={!okAsk} use:focus={!ask.it.cmd.ask}>Confirm</button>
          </div>
        </div>
      </form>
    {/if}
  </div>
</MediaFrame>

<style>
  .sy {
    position: absolute;
    inset: 0;
  }
  svg {
    display: block;
    width: 100%;
    height: 100%;
    touch-action: none; /* pan and pinch are ours */
  }
  .sy-msg {
    padding: 14px;
    font-size: 13px;
    color: var(--alarm);
  }

  .sy-item {
    color: var(--fg);
  }
  .sy-item.is-hide {
    display: none;
  }
  .sy-item.is-bad {
    --sym-state: var(--faint);
    opacity: 0.55;
  }
  .sy-cmd {
    cursor: pointer;
  }
  .sy-cmd:focus-visible {
    outline: 2px solid var(--accent);
    outline-offset: 2px;
  }
  .sy-hit {
    fill: transparent;
  }
  .sy-box {
    fill: none;
    stroke: var(--faint);
    stroke-dasharray: 4 4;
  }
  .sy-t {
    fill: var(--sym-state, var(--fg));
    font-size: 14px;
    font-weight: 500;
  }
  .sy-val {
    font-variant-numeric: tabular-nums;
    font-size: 18px;
  }
  .sy-id {
    fill: var(--faint);
    font-size: 11px;
  }
  .sy-btn {
    fill: var(--surface-3);
    stroke: var(--line-strong);
  }
  .sy-cmd:hover .sy-btn {
    stroke: var(--accent);
  }

  .sy-pipe {
    fill: none;
    stroke: var(--sym-state, var(--hmi-normal));
    stroke-width: 4;
    stroke-linejoin: round;
  }
  .sy-pipe.belt {
    stroke-width: 8;
    stroke-dasharray: 12 4; /* every dash pattern repeats every 16 (or half): one flow keyframe fits all */
  }
  .sy-pipe.signal {
    stroke-width: 1.5;
    stroke-dasharray: 8 8;
  }
  .sy-flow {
    stroke: var(--surface-2);
    stroke-width: 1.5;
    stroke-dasharray: 4 12;
  }

  /* symbol parts (DESIGN.md §1): the symbol's SVG is inlined, so its parts are global to this component */
  .sy-item :global([data-part='level']) {
    transform: scaleY(var(--sym-level, 0));
    transform-box: fill-box;
    transform-origin: 50% 100%;
    transition: transform 0.4s;
  }
  .sy-item :global([data-part='rotor']) {
    transform-box: fill-box;
    transform-origin: 50% 50%;
  }

  /* animations only when the user has not asked for less motion (blink then stays the steady color) */
  @media (prefers-reduced-motion: no-preference) {
    .is-running :global([data-part='rotor']) {
      animation: sy-spin 1.2s linear infinite;
    }
    .is-running :global([data-part='flow']),
    .is-open :global([data-part='flow']),
    .flow,
    .sy-flow {
      animation: sy-dash 0.8s linear infinite;
    }
    .is-blink {
      animation: sy-blink 1s steps(1) infinite;
    }
    @keyframes sy-spin {
      to {
        transform: rotate(360deg);
      }
    }
    @keyframes sy-dash {
      to {
        stroke-dashoffset: -16;
      }
    }
    @keyframes sy-blink {
      50% {
        opacity: 0.25;
      }
    }
  }

  .sy-zoom {
    position: absolute;
    right: 8px;
    bottom: 8px;
    display: flex;
    gap: 2px;
    padding: 2px;
    border: 1px solid var(--line);
    border-radius: var(--r-8);
    background: var(--surface);
  }
  .sy-zoom button {
    display: grid;
    place-items: center;
    width: 26px;
    height: 26px;
    border-radius: var(--r-6);
    color: var(--muted);
  }
  .sy-zoom button:hover {
    background: var(--surface-3);
    color: var(--fg);
  }

  .sy-ask {
    position: absolute;
    inset: 0;
    display: grid;
    place-items: center;
    background: color-mix(in srgb, var(--bg) 70%, transparent);
  }
  .sy-dlg {
    display: flex;
    flex-direction: column;
    gap: var(--gap);
    min-width: 200px;
    max-width: 90%;
    padding: var(--pad);
    font-size: 13px;
  }
  .sy-dlg input {
    height: var(--ctl-h);
    padding: 0 10px;
    border: 1px solid var(--line-strong);
    border-radius: var(--r-8);
    background: var(--surface-2);
    color: var(--fg);
  }
  .sy-dlg input[aria-invalid='true'] {
    border-color: var(--alarm);
  }
  .sy-dlg div {
    display: flex;
    justify-content: flex-end;
    gap: var(--gap);
  }
  .sy-dlg button {
    height: calc(2rem * var(--ctl-k));
    padding: 0 12px;
    border: 1px solid var(--line-strong);
    border-radius: var(--r-8);
    font-weight: 550;
  }
  .sy-dlg .go {
    border-color: transparent;
    background: var(--accent);
    color: var(--accent-fg);
  }
  .sy-dlg .go:disabled {
    opacity: 0.45;
  }
</style>

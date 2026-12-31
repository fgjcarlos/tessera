<script module>
  // Synoptic (#112, DESIGN.md "HMI: sinópticos"): an SVG diagram bound to the tag table. Diagrams are cached by URL (it
  // carries the content hash) and symbols by id (lib/symbol-load.js), shared by every synoptic on the page.
  import '../synoptic.css';
  import { iconConfig } from '../lib/Icon.svelte';
  import { loadSymbol } from '../lib/symbol-load.js';

  // Everything is relative to the dashboard, which is also where the icons are (the docs site sets their base).
  const base = () => iconConfig.base.replace(/icons\/$/, '');
  const diagrams = new Map();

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

  // Chunks of their own, each requested by the first thing that needs it: the state signature B · Rail (#113, S10: an item
  // with an alarm, locked…), the faceplate of a symbol (S4: the first click, hover or focus, so it is there by then), the
  // confirmation of a command and an imported SVG with bound elements (#115)
  const lazy = (load) => {
    let chunk;
    return () => (chunk ??= load().then((m) => m.default));
  };
  const loadSig = lazy(() => import('./SynopticSignature.svelte'));
  const loadFp = lazy(() => import('./SynopticFaceplate.svelte'));
  const loadAsk = lazy(() => import('./SynopticAsk.svelte'));
  const loadSvg = lazy(() => import('./SynopticSvg.svelte'));

  const mediaUrl = (src) => `${base()}media/${encodeURIComponent(src.slice(6))}`;

  // Motion (#113, S9): one rAF loop for every rotor (rotate) and flow part (dash offset). Each follows its target speed
  // like a flywheel (critically damped: soft start, long coast) and integrates its own phase; the loop sleeps when
  // nothing moves. With prefers-reduced-motion nothing runs: the parts just show their end state.
  const live = new Set();
  let raf = 0;
  let last = 0;
  const show = (p) => {
    if (p.spin) p.el.style.rotate = (p.ph % 360) + 'deg';
    else {
      p.el.style.strokeDashoffset = -p.ph;
      if (p.fade) p.el.style.opacity = Math.min(1, p.v * 4);
    }
  };
  function tick(now) {
    const dt = Math.min(0.05, (now - last) / 1000);
    last = now;
    for (const p of live) {
      const k = p.to > p.v ? 3.2 : 2;
      p.a += (k * k * (p.to - p.v) - 2 * k * p.a) * dt;
      p.v += p.a * dt;
      if (Math.abs(p.to - p.v) < 0.002 && Math.abs(p.a) < 0.01) ((p.v = p.to), (p.a = 0));
      p.ph += p.v * (p.spin ? 300 : 30) * dt;
      show(p);
      if (!p.v && !p.to) live.delete(p);
    }
    raf = live.size ? requestAnimationFrame(tick) : 0;
  }
  // `use:motion={speed 0–1}` on a part with data-part (flow dots, belts) or on a symbol (its rotors and flows)
  function motion(node, to) {
    const parts = node.dataset.part ? [node] : node.querySelectorAll('[data-part=rotor],[data-part=flow]');
    const ps = [...parts].map((el) => {
      const part = el.dataset.part;
      return {
        el,
        spin: part === 'rotor',
        fade: part === 'flow',
        to: 0,
        v: 0,
        a: 0,
        ph: 0,
      };
    });
    const set = (to = 0) => {
      for (const p of ps) {
        p.to = to;
        if (matchMedia('(prefers-reduced-motion: reduce)').matches) ((p.v = to), show(p));
        else if (!live.has(p)) (live.add(p), raf || (raf = requestAnimationFrame((t) => ((last = t), tick(t)))));
      }
    };
    set(to);
    return { update: set, destroy: () => ps.forEach((p) => live.delete(p)) };
  }
</script>

<script>
  import { untrack } from 'svelte';
  import { emit, ui } from '../lib/store.svelte.js';
  import {
    evalItem,
    colorVar,
    signature,
    kindOf,
    clickOf,
    linkOf,
    pageFor,
    nameOf as name,
    pipePath,
  } from '../lib/synoptic.js';
  import { pushSample } from '../lib/samples.js';
  import { frame } from '../lib/synoptic-bounds.js';
  import MediaFrame from '../lib/MediaFrame.svelte';
  import Icon from '../lib/Icon.svelte';
  import { needs } from '../lib/lock.js';
  import { t } from '../lib/i18n.js';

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
      (e) => live && (failed = t("Couldn't load the diagram ({error}).", { error: e.message })),
    );
    return () => (live = false);
  });

  const cv = $derived(d?.canvas ?? {});
  const cw = $derived(cv.w || 1200);
  const ch = $derived(cv.h || 700);
  const items = $derived(d?.items ?? []);
  // S2: the viewer shows what is drawn plus a margin (the canvas size does not matter); stored geometry only, so values do not move it
  const vb = $derived(frame(d));
  const tags = $derived(w.state?.tags ?? {});
  const ev = $derived(Object.fromEntries(items.map((it) => [it.id, evalItem(it, tags, w.state?.alarms)])));
  // Pipes are drawn in their own layers under everything else: all the walls, then all the bores (tees and crossings join
  // without a wall line through the bore), then the flow dots. Belts and signal lines go below.
  const pipes = $derived(items.filter((it) => it.type === 'pipe' && (it.kind ?? 'pipe') === 'pipe'));
  const lines = $derived(items.filter((it) => it.type === 'pipe' && (it.kind ?? 'pipe') !== 'pipe'));
  const dotted = $derived(pipes.filter((it) => it.bind?.flow));
  const rest = $derived(items.filter((it) => it.type !== 'pipe'));
  const paths = $derived(Object.fromEntries([...pipes, ...lines].map((it) => [it.id, pipePath(it.pts)])));

  // Values received since the page opened, per tag, for the trend of a faceplate (plain: the faceplate redraws on its clock)
  const hist = {};
  $effect(() => {
    if (w.replay) return void Object.keys(hist).forEach((k) => delete hist[k]); // #306: recorded values; the live trend starts again after them
    const t = Date.now();
    for (const it of items)
      if (clickOf(it) === 'faceplate')
        for (const { tag } of Object.values(it.bind ?? {})) pushSample((hist[tag] ??= []), t, tags[tag]?.v);
  });

  // The signature a symbol needs (alarm, locked, manual, stale, bad), and its chunk, loaded on the first one
  const sg = $derived(
    Object.fromEntries(items.filter((it) => it.type === 'symbol').map((it) => [it.id, signature(ev[it.id])])),
  );
  let Sig = $state();
  $effect(() => {
    if (!Sig && Object.values(sg).some(Boolean)) loadSig().then((c) => (Sig = c));
  });
  let Svg = $state();
  $effect(() => {
    if (!Svg && items.some((it) => it.type === 'image')) loadSvg().then((c) => (Svg = c));
  });
  // the box of a symbol as drawn: rotated about its center, the rail goes under what the eye sees
  function box(it) {
    const a = ((it.rot || 0) * Math.PI) / 180;
    const [c, s] = [Math.abs(Math.cos(a)), Math.abs(Math.sin(a))];
    const [bw, bh] = [it.w * c + it.h * s, it.w * s + it.h * c];
    return { x: it.x + (it.w - bw) / 2, y: it.y + (it.h - bh) / 2, w: bw, h: bh };
  }

  // a symbol turns about its center after it is mirrored (`flip`: h, v or hv, #114); the editor draws the same string
  function xf(it) {
    const f = it.flip ?? '';
    const [cx, cy] = [it.x + it.w / 2, it.y + it.h / 2];
    if (it.rot || f)
      return `translate(${cx} ${cy}) rotate(${it.rot || 0}) scale(${f.includes('h') ? -1 : 1} ${f.includes('v') ? -1 : 1}) translate(${-cx} ${-cy})`;
  }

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
    let c = clicks(it) === 'none' ? 'sy-item' : 'sy-item sy-cmd'; // clickable: a pointer and a focus ring
    for (const [k, v] of Object.entries(r.props)) if (v.on && k !== 'value') c += ` is-${k}`; // `value` is text
    if (r.blink && !r.bad && !r.stale) c += ' is-blink'; // a stale value does not blink: it is not live
    if (r.off) c += ' is-off';
    if (r.bad) c += ' is-bad';
    if (r.stale) c += ' is-stale';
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
  let bw = $state(0);
  let bh = $state(0);
  let view = $state({ k: 1, x: 0, y: 0 }); // the stage is translate(x y) scale(k) in canvas units
  // screen pixels per canvas unit: a stretched shape (non-scaling stroke) keeps its contour at 2 units by it
  const px = $derived(Math.min(bw / vb.w, bh / vb.h) * view.k || 1);
  const fit = () => (view = { k: 1, x: 0, y: 0 });
  // S4 (HMI alignment): the controls, wheel, pinch, drag and double-click are the node's `zoom` option, off by default (a
  // fixed operator screen: the viewBox keeps the diagram fitted to the tile, also when it resizes)
  $effect(() => {
    if (!p.zoom) fit();
  });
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
      if (!p.zoom) return; // the page scrolls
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
    if (e.button || !p.zoom) return;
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
      // the middle of the two fingers and how far apart they are
      const pinch = ([a, b]) => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, Math.hypot(a[0] - b[0], a[1] - b[1])];
      const [x0, y0, d0] = pinch(before);
      const [x1, y1, d1] = pinch(now);
      zoomAt(x1, y1, d1 / (d0 || 1));
      view = { ...view, x: view.x + (x1 - x0) / s, y: view.y + (y1 - y0) / s };
    }
  }
  const up = (e) => ptrs.delete(e.pointerId);

  // --------------------------------------------------------- commands (§4): the runtime looks the item up and decides
  let Ask = $state();
  let ask = $state(null); // the item whose command waits for the confirmation, or for its number
  const asks = (c) => c?.confirm || c?.ask;
  const locks = $derived({ __proto__: null, ...ui.locks[w.id] }); // an item may be called `constructor`; #478: the roles this user lacks, per item or <image>/<part>
  // ready before the first click: a command must not wait for a chunk
  $effect(() => {
    if (!Ask && (ui.locks[w.id] || items.some((it) => asks(it.cmd)))) loadAsk().then((c) => (Ask = c));
  });
  // #306: a replay sends no command (its buttons are out of use); a `goto` is navigation, it leaves the page and the replay
  const off = (c) => w.replay && c && c.action !== 'goto';
  const clicks = (it) => {
    const k = clickOf(it, ui.pages);
    return k === 'command' && off(it.cmd) ? 'none' : k;
  };
  function run(it) {
    const c = it.cmd;
    if (moved || !c || off(c)) return;
    if (c.action === 'goto') {
      const pg = pageFor(c.page, ui.pages, instance());
      location.hash = `#/${pg?.path ?? c.page}`;
    } else if (locks[it.id] || asks(c)) ask = it;
    else emit(w.id, 'command', { item: it.id });
  }
  function send(v) {
    const { id, cmd } = ask;
    ask = null;
    emit(w.id, 'command', cmd.ask ? { item: id, value: v } : { item: id });
  }
  const key = (e, it) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      act(it, e);
    }
  };

  // --------------------------------------------------------- faceplate (S4)
  let Fp = $state();
  let fp = $state(null); // the item open in the faceplate
  let from; // the symbol to give the focus back to
  const instance = () => ui.pages.find((p) => p.id === w.page)?.instance; // #461: of the page the diagram is in
  function act(it, e) {
    const k = clickOf(it, ui.pages);
    if (k === 'page') return moved || (location.hash = `#/${linkOf(it, ui.pages, instance()).path}`); // S5: the page's path, from its id
    if (k !== 'faceplate') return run(it);
    if (moved) return;
    from = e.currentTarget;
    fp = it;
    loadFp().then((c) => (Fp = c));
  }
  function shut() {
    fp = null;
    from?.focus();
  }
  const tagsOf = (it) => Object.fromEntries(Object.values(it.bind ?? {}).map(({ tag }) => [tag, tag]));
  const btnW = (it) => Math.max(60, (it.label?.length ?? 0) * 8 + 24);
</script>

<MediaFrame label={p.label} icon={p.icon}>
  <div
    class="sy"
    data-hmi={cv.theme === 'isa101' ? 'isa101' : 'classic'}
    style="--hatch: url(#sy-h-{w.id})"
    role="group"
    aria-label={p.label || t('Synoptic')}
  >
    {#if p.error || failed}
      <p class="sy-msg" role="alert">{p.error || failed}</p>
    {:else if d}
      <!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
      <svg
        bind:this={svg}
        bind:clientWidth={bw}
        bind:clientHeight={bh}
        viewBox="{vb.x} {vb.y} {vb.w} {vb.h}"
        role="presentation"
        use:wheel
        onpointerdown={down}
        onpointermove={move}
        onpointerup={up}
        onpointercancel={up}
        ondblclick={(e) => p.zoom && (e.target.closest('[role=button]') || fit())}
      >
        <defs>
          <pattern id="sy-h-{w.id}" width="7" height="7" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
            <path d="M0 0V7" stroke-width="1" style="stroke: var(--faint)" />
          </pattern>
        </defs>
        <g transform="translate({view.x} {view.y}) scale({view.k})" style="--px:{px}">
          {#if cv.bg}<image href={mediaUrl(cv.bg)} x="0" y="0" width={cw} height={ch} />{/if}
          {#snippet lay(list, cl, part)}
            {#each list as it (it.id)}
              {@const r = ev[it.id]}
              <path
                class="{cls(it, r)} {cl}"
                style={style(r)}
                d={paths[it.id]}
                data-k="process"
                data-part={part}
                use:motion={part && r.speed}
              />
            {/each}
          {/snippet}
          {@render lay(lines, 'sy-line', 'belt')}
          {@render lay(pipes, 'sy-wall')}
          {@render lay(pipes, 'sy-bore')}
          {@render lay(dotted, 'sy-dots', 'flow')}
          {#each rest as it (it.id)}
            {@const r = ev[it.id]}
            {@const k = clicks(it)}
            {@const lock = k === 'command' && locks[it.id]}
            {@const g = sg[it.id]}
            {@const b = g && box(it)}
            <!-- svelte-ignore a11y_no_static_element_interactions, a11y_no_noninteractive_tabindex -->
            <g
              class={cls(it, r)}
              class:sy-dis={it.type === 'command' && (off(it.cmd) || lock)}
              style={style(r)}
              data-k={kindOf(it.sym)}
              data-pri={g === 'alarm' ? r.pri : undefined}
              transform={xf(it)}
              role={k === 'none' ? undefined : 'button'}
              tabindex={k === 'none' ? undefined : 0}
              aria-label={k === 'none'
                ? undefined
                : k === 'page'
                  ? t('Go to {page}', { page: linkOf(it, ui.pages, instance()).title })
                  : name(it) + (lock ? `. ${needs(lock)}` : '')}
              aria-disabled={lock ? true : undefined}
              aria-haspopup={k === 'faceplate' ? 'dialog' : undefined}
              onclick={k === 'none' ? undefined : (e) => act(it, e)}
              onkeydown={k === 'none' ? undefined : (e) => key(e, it)}
              onpointerenter={k === 'faceplate' ? loadFp : undefined}
              onfocus={k === 'faceplate' ? loadFp : undefined}
            >
              {#if it.type === 'symbol'}
                {@const s = syms[it.sym]}
                {#if k !== 'none'}<rect class="sy-hit" x={it.x} y={it.y} width={it.w} height={it.h} />{/if}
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
                    preserveAspectRatio={s.par}
                    class:sy-shape={s.par === 'none'}
                    use:partText={[r.text, s.inner]}
                    use:motion={r.speed}
                  >
                    {@html s.inner}
                  </svg>
                {:else if s === null}
                  <rect class="sy-box" x={it.x} y={it.y} width={it.w} height={it.h} />
                  <text class="sy-t sy-id" x={it.x + it.w / 2} y={it.y + it.h / 2} text-anchor="middle">{it.sym}</text>
                {/if}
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
              {:else if it.type === 'image' && Svg}
                <Svg {it} url={mediaUrl(it.src)} {tags} {locks} onrun={run} />
              {/if}
              {#if lock}
                <g transform="translate({it.x + (it.w ?? btnW(it)) - 9} {it.y - 6})"><Icon name="lock" size={13} /></g>
              {/if}
            </g>
            {#if Sig && g && !r.hide}
              <Sig
                kind={g}
                engine={r.engine}
                pri={r.pri}
                unack={!!r.blink}
                stale={r.stale}
                x={b.x}
                y={b.y}
                w={b.w}
                h={b.h}
                style={style(r)}
              />
            {/if}
          {/each}
        </g>
      </svg>
      {#if p.zoom}
        <div class="sy-zoom">
          <button type="button" aria-label={t('Zoom in')} onclick={() => zoomBy(1.4)}>
            <Icon name="plus" size={14} />
          </button>
          <button type="button" aria-label={t('Zoom out')} onclick={() => zoomBy(1 / 1.4)}>
            <Icon name="minus" size={14} />
          </button>
          <button type="button" aria-label={t('Fit to tile')} onclick={fit}><Icon name="maximize" size={14} /></button>
        </div>
      {/if}
    {/if}
    {#if fp && Fp}<Fp {w} it={fp} lock={locks[fp.id]} hist={w.replay?.hist(tagsOf(fp)) ?? hist} onclose={shut} />{/if}
    {#if ask && Ask}<Ask
        it={ask}
        label={name(ask)}
        lock={locks[ask.id]}
        onsend={send}
        onclose={() => (ask = null)}
      />{/if}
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
  .sy-item.is-stale {
    opacity: 0.6;
  }
  /* stale: the last value, dimmed and hatched (tints and fills show the hatch, the line work stays) */
  .sy-item.is-stale :global([data-part='fill']),
  .sy-item.is-stale :global([data-part='level']) {
    fill: var(--hatch) !important;
    fill-opacity: 1 !important;
  }
  /* state language (#113): running tints the body, stopped is hollow and recedes (an alarm keeps its strength) */
  .is-running :global([data-part='fill']),
  .is-open :global([data-part='fill']) {
    fill-opacity: 0.2 !important;
  }
  .is-off :global([data-part='fill']) {
    fill-opacity: 0 !important;
  }
  .is-off:not([data-pri], .is-fault) :global([data-part='body']),
  .is-off:not([data-pri], .is-fault) :global([data-part='rotor']) {
    opacity: 0.55;
  }
  .sy-cmd {
    cursor: pointer;
  }
  .sy-dis {
    opacity: 0.45;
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

  /* pipes: a hollow tube, wall then bore (the bore keeps full opacity so a dimmed wall does not show through it) */
  .sy-wall,
  .sy-bore,
  .sy-dots,
  .sy-line {
    fill: none;
    stroke-linejoin: round;
  }
  .sy-wall,
  .sy-line {
    stroke: var(--sym-state, var(--hmi-normal));
    stroke-width: 8;
  }
  .sy-bore {
    stroke: color-mix(in srgb, var(--sym-state, var(--hmi-normal)) 12%, var(--surface));
    stroke-width: 4;
  }
  .sy-bore.is-bad,
  .sy-bore.is-stale {
    opacity: 1;
  }
  .sy-dots {
    stroke: var(--sym-state, var(--hmi-normal));
    stroke-width: 2.2;
    stroke-linecap: round;
    stroke-dasharray: 0 12;
  }
  .sy-line {
    stroke-dasharray: 12 4;
  }
  .signal {
    stroke-width: 1.5;
    stroke-dasharray: 8 8;
  }

  /* symbol parts (DESIGN.md §1): the symbol's SVG is inlined, so its parts are global to this component. Motion: the level
     eases to --sym-level with a little overshoot (registered number --lv; the surface tilts with the spring's remaining
     error), parts cross-fade colors, a lamp glows with its own alpha. Rotors, flow lines and dots are the JS loop. */
  @property --lv {
    syntax: '<number>';
    inherits: true;
    initial-value: 0;
  }
  .sy-item {
    transition: opacity 0.45s;
  }
  /* --lv eases on the part that uses it, not on the symbol: it is inherited, so there each frame would style the whole
     symbol again (25 tanks moving on a slow tablet: 19 frames a second instead of 48) */
  .sy-item :global([data-part='level']) {
    --lv: var(--sym-level, 0);
    scale: 1 var(--lv);
    rotate: clamp(-2.5deg, calc((var(--sym-level, 0) - var(--lv)) * 6deg), 2.5deg);
    transform-box: fill-box;
    transform-origin: 50% 100%;
    transition:
      --lv 1.1s
        linear(
          0,
          0.026 3%,
          0.092 6%,
          0.217 10%,
          0.361 14%,
          0.54 19%,
          0.726 25%,
          0.884 32%,
          0.991 40%,
          1.042 50%,
          1.04 62%,
          1.015 78%,
          1
        ),
      stroke 0.45s,
      fill 0.45s,
      fill-opacity 0.45s,
      stroke-opacity 0.45s,
      opacity 0.45s;
  }
  .sy-item :global([data-part='rotor']) {
    transform-box: fill-box;
    transform-origin: 50% 50%;
  }
  .sy-item
    :global([data-part]:not([data-part='level'], [data-part='flow'], [data-part='needle'], [data-part='slide'])) {
    transition:
      stroke 0.45s,
      fill 0.45s,
      fill-opacity 0.45s,
      stroke-opacity 0.45s,
      opacity 0.45s;
  }
  /* needle and slide (#113): the SVG sets `rotate` / `translate` from the bound number; the viewer eases it with a slight overshoot */
  .sy-item :global([data-part='needle']),
  .sy-item :global([data-part='slide']) {
    transition:
      rotate 0.7s cubic-bezier(0.3, 1.3, 0.5, 1),
      translate 0.7s cubic-bezier(0.3, 1.3, 0.5, 1),
      stroke 0.45s;
  }
  /* shapes stretch to their box (a non-uniform scale): the strokes do not scale, so the contour stays 2 units (details 1) */
  .sy-shape {
    stroke-width: calc(2px * var(--px, 1));
  }
  .sy-shape :global(*) {
    vector-effect: non-scaling-stroke;
  }
  .sy-shape :global([stroke-width='1']) {
    stroke-width: calc(1px * var(--px, 1));
  }
  .sy-item :global([data-part='lamp']) {
    filter: drop-shadow(0 0 1px currentColor) drop-shadow(0 0 4px currentColor);
  }
  .sy-dots,
  .sy-item :global([data-part='flow']) {
    opacity: 0; /* the loop fades it in with the speed */
  }
  @media (prefers-reduced-motion: reduce) {
    .sy-item,
    .sy-item :global([data-part]) {
      transition: none;
    }
  }

  /* blinking only when the user has not asked for less motion (blink then stays the steady color). A prioritised alarm does
     not flash the drawing: its rail chases (SynopticSignature) */
  @media (prefers-reduced-motion: no-preference) {
    .is-blink:not([data-pri]) {
      animation: sy-blink 1s steps(1) infinite;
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
</style>

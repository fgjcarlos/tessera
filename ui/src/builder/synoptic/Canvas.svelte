<script module>
  // The synoptic editor's canvas (#114 U2). Own rendering of the draft (symbols, pipes, text, value, command, image) in an
  // SVG with rulers, grid, selection, handles and guides; pan and zoom are copied from the viewer (Synoptic.svelte), not
  // imported, so the widget chunk does not know the editor. The maths is geometry.js (tested without a DOM).
  import { t } from '../../lib/i18n.js';
  import '../../synoptic.css';
  import { iconConfig } from '../../lib/Icon.svelte';
  import { loadSymbol } from '../../lib/symbol-load.js';

  const base = () => iconConfig.base.replace(/icons\/$/, '');
  const mediaUrl = (src) => `${base()}media/${encodeURIComponent(src.slice(6))}`;

  // Pipe points → a path with smoothed elbows (as the viewer draws them)
  function round(pts, r = 16) {
    let d = 'M' + pts[0];
    for (let i = 1; i < pts.length - 1; i++) {
      const [p, c, n] = [pts[i - 1], pts[i], pts[i + 1]];
      const a = Math.hypot(c[0] - p[0], c[1] - p[1]) || 1;
      const b = Math.hypot(n[0] - c[0], n[1] - c[1]) || 1;
      const s = Math.min(r, a / 2, b / 2);
      d += `L${c[0] + ((p[0] - c[0]) * s) / a},${c[1] + ((p[1] - c[1]) * s) / a}Q${c} ${c[0] + ((n[0] - c[0]) * s) / b},${c[1] + ((n[1] - c[1]) * s) / b}`;
    }
    return d + 'L' + pts.at(-1);
  }

  const RULER = 22;
  const STEPS = [1, 2, 5, 10, 20, 50, 100, 200, 500, 1000, 2000, 5000];
</script>

<script>
  // Props — the boundary U1 set, plus the hooks later units use:
  //   diagram    the draft's diagram (reactive); id  the widget's
  //   onedit(fn) every gesture ends in ONE call: `fn(diagram)` mutates the draft in place (Editor wires it to draft.edit, so
  //              it is one undo step). While a gesture runs the canvas only previews; nothing reaches the draft.
  //   selected   $bindable list of the selected item ids (the inspector reads it with `bind:selected`)
  //   ondrop     `({ x, y, over, data })` for an HTML5 drop on the canvas: the point in canvas units (snapped to the grid when
  //              snap is on), `cx`/`cy` the pointer in screen pixels, `over` the id of the item under it (or null) and `data`
  //              the DataTransfer. Without it nothing drops.
  //   overlay    a snippet drawn in canvas units over the items (pipe tool, live values…): `{ k, toCanvas, items, selected }`
  //              (k = screen pixels per canvas unit). What it draws gets its own pointer events: the canvas ignores them.
  //   tags       the tag state the canvas shows, `Svg` the component that draws an SVG image with bound elements (#115: the editor
  //              loads the viewer's chunk and hands it over, the canvas does not import it), hl `{ id, part }`: the element of an
  //              SVG image to highlight (the editor's list of elements)
  //   live       `{ id: evalItem result }` (live.js `evalLive`) for the items with data: drawn like the viewer does (state
  //              colour, level, text, stale and bad). The others, and all of them when it is empty, keep the design-time look.
  //              Read-only: a command item is only selected here, it never fires.
  import { untrack } from 'svelte';
  import Icon from '../../lib/Icon.svelte';
  import { itemClass, itemStyle, liveParts } from './live.js';
  import { kindOf } from '../../lib/synoptic.js';
  import {
    angleTo,
    bounds,
    handleNames,
    hit,
    inRect,
    itemBox,
    itemTransform,
    moveItem,
    resize,
    snapMove,
    toggleFlip,
    turn,
    union,
  } from './geometry.js';

  let { diagram, id, onedit, ondrop, overlay, live = {}, tags = {}, Svg, hl = {}, selected = $bindable([]) } = $props();

  const cv = $derived(diagram.canvas ?? {});
  const cw = $derived(cv.w || 1200);
  const ch = $derived(cv.h || 700);
  const grid = $derived(cv.grid || 10);
  const items = $derived(Array.isArray(diagram.items) ? diagram.items : []);

  let snap = $state(true); // snap to the grid
  let guides = $state(true); // smart guides
  let patch = $state(null); // { id: item }: what the running gesture shows instead of the draft
  let lines = $state([]); // the guides to draw
  let marquee = $state(null);
  let badge = $state(null); // { x, y, t }: a number next to the gesture
  const shown = $derived(patch ? items.map((it) => patch[it.id] ?? it) : items);
  const pipes = $derived(shown.filter((it) => it.type === 'pipe' && (it.kind ?? 'pipe') === 'pipe'));
  const belts = $derived(shown.filter((it) => it.type === 'pipe' && (it.kind ?? 'pipe') !== 'pipe'));
  const rest = $derived(shown.filter((it) => it.type !== 'pipe'));
  const paths = $derived(Object.fromEntries([...pipes, ...belts].map((it) => [it.id, round(it.pts)])));

  // what is selected: the ids that still exist (undo can remove them)
  $effect(() => {
    const have = new Set(items.map((it) => it.id));
    const now = untrack(() => selected);
    const keep = now.filter((x) => have.has(x));
    if (keep.length !== now.length) selected = keep;
  });
  const chosen = $derived(shown.filter((it) => selected.includes(it.id)));
  const one = $derived(chosen.length === 1 ? chosen[0] : null);
  const sized = $derived(one && (one.type === 'symbol' || one.type === 'image') ? one : null);
  const turnable = $derived(chosen.filter((it) => it.type === 'symbol'));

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
  // the symbol's value part shows the item's live text, else — (the symbol was inlined after the first render, hence `inner`)
  function partText(node, [text]) {
    const set = ([text]) => node.querySelectorAll('[data-part="value"]').forEach((n) => (n.textContent = text ?? '—'));
    set([text]);
    return { update: set };
  }
  // the state classes and variables of an item that has live data (none: the design-time look)
  const stateOf = (it) => {
    const r = live[it.id];
    return r ? { cls: `ed-live ${itemClass(r)}`, style: itemStyle(r), text: r.text } : { cls: '', style: undefined };
  };
  const btnW = (it) => Math.max(60, (it.label?.length ?? 0) * 8 + 24);

  // --------------------------------------------------------- zoom and pan (screen pixels of the pane; stage = translate scale)
  let svg = $state();
  let host = $state();
  let bw = $state(0);
  let bh = $state(0);
  let view = $state({ k: 1, x: RULER, y: RULER });
  let space = $state(false); // Space held: dragging pans
  function fit() {
    const pad = 36;
    const k = Math.min((bw - RULER - 2 * pad) / cw, (bh - RULER - 2 * pad) / ch, 2);
    const kk = Math.max(0.1, k || 1);
    view = { k: kk, x: RULER + (bw - RULER - cw * kk) / 2, y: RULER + (bh - RULER - ch * kk) / 2 };
  }
  let fitted = false;
  $effect(() => {
    if (bw > 0 && bh > 0 && !fitted) ((fitted = true), untrack(fit));
  });
  function zoomAt(mx, my, f) {
    const k = Math.min(8, Math.max(0.1, view.k * f));
    const r = k / view.k;
    view = { k, x: mx - (mx - view.x) * r, y: my - (my - view.y) * r };
  }
  const zoomBy = (f) => zoomAt(bw / 2, bh / 2, f);
  function wheel(node) {
    // not `onwheel`: Svelte makes it passive and the page would scroll
    const h = (e) => {
      e.preventDefault();
      const r = node.getBoundingClientRect();
      zoomAt(e.clientX - r.left, e.clientY - r.top, Math.exp(-e.deltaY * (e.deltaMode ? 0.05 : 0.0015)));
    };
    node.addEventListener('wheel', h, { passive: false });
    return { destroy: () => node.removeEventListener('wheel', h) };
  }
  function toCanvas(cx, cy) {
    const r = svg.getBoundingClientRect();
    return [(cx - r.left - view.x) / view.k, (cy - r.top - view.y) / view.k];
  }

  // --------------------------------------------------------- gestures
  let drag = null; // the running one: { kind: 'move' | 'size' | 'rot' | 'marquee' | 'pan', … }
  const stop = () => ((drag = null), (patch = null), (lines = []), (marquee = null), (badge = null));
  const gridNow = (e) => (snap && !e.altKey ? grid : 0); // Alt drags free

  function down(e) {
    if (e.target.closest('.ov')) return; // the overlay's own elements
    host.focus({ preventScroll: true });
    if (e.button === 1 || (e.button === 0 && space)) {
      e.preventDefault();
      drag = { kind: 'pan', last: [e.clientX, e.clientY] };
      return svg.setPointerCapture(e.pointerId);
    }
    if (e.button) return;
    const [x, y] = toCanvas(e.clientX, e.clientY);
    const h = e.target.closest('[data-h]')?.dataset.h;
    if (h && one) {
      drag = { kind: h === 'rot' ? 'rot' : 'size', h, it: one, from: [x, y] };
      return svg.setPointerCapture(e.pointerId);
    }
    const over = hit(shown, x, y, 6 / view.k);
    if (e.shiftKey && over) {
      selected = selected.includes(over) ? selected.filter((s) => s !== over) : [...selected, over];
      return;
    }
    svg.setPointerCapture(e.pointerId);
    if (over) {
      if (!selected.includes(over)) selected = [over];
      const ids = [...selected];
      const orig = Object.fromEntries(shown.filter((it) => ids.includes(it.id)).map((it) => [it.id, it]));
      drag = {
        kind: 'move',
        from: [x, y],
        ids,
        orig,
        box: union(Object.values(orig).map(bounds)),
        others: shown.filter((it) => !ids.includes(it.id)).map(bounds),
        moved: false,
      };
    } else {
      drag = { kind: 'marquee', from: [x, y], keep: e.shiftKey ? [...selected] : [] };
      if (!e.shiftKey) selected = [];
    }
  }

  function move(e) {
    if (!drag) return;
    if (drag.kind === 'pan') {
      view = { ...view, x: view.x + e.clientX - drag.last[0], y: view.y + e.clientY - drag.last[1] };
      return (drag.last = [e.clientX, e.clientY]);
    }
    const [x, y] = toCanvas(e.clientX, e.clientY);
    const [dx, dy] = [x - drag.from[0], y - drag.from[1]];
    if (drag.kind === 'marquee') {
      marquee = { x: Math.min(x, drag.from[0]), y: Math.min(y, drag.from[1]), w: Math.abs(dx), h: Math.abs(dy) };
      selected = [...new Set([...drag.keep, ...inRect(items, marquee)])];
    } else if (drag.kind === 'move') {
      if (!drag.moved && Math.hypot(dx, dy) * view.k < 3) return; // a click, not a drag
      drag.moved = true;
      const r = snapMove(drag.box, Math.round(dx), Math.round(dy), drag.others, {
        grid: gridNow(e),
        guides: guides && !e.altKey,
        tol: 6 / view.k,
      });
      lines = r.lines;
      patch = Object.fromEntries(drag.ids.map((i) => [i, moveItem(drag.orig[i], r.dx, r.dy)]));
    } else if (drag.kind === 'size') {
      const it = resize(drag.it, drag.h, dx, dy, { keep: e.shiftKey, grid: gridNow(e) });
      patch = { [it.id]: it };
      badge = { x: it.x + it.w, y: it.y + it.h, t: `${it.w} × ${it.h}` };
    } else if (drag.kind === 'rot') {
      const rot = angleTo(drag.it, x, y, e.shiftKey);
      patch = { [drag.it.id]: withRot(drag.it, rot) };
      badge = { x: drag.it.x + drag.it.w, y: drag.it.y, t: `${rot}°` };
    }
  }

  function up() {
    if (!drag) return;
    const done = patch;
    if (done)
      onedit((d) => {
        d.items = d.items.map((it) => done[it.id] ?? it);
      });
    stop();
  }

  const withRot = (it, rot) => {
    const o = { ...it, rot };
    if (!rot) delete o.rot; // an unturned item stores no `rot`
    return o;
  };

  // --------------------------------------------------------- commands (toolbar and keys): each is one undo step
  function change(fn) {
    if (!selected.length) return;
    const ids = new Set(selected);
    onedit((d) => {
      d.items = d.items.map((it) => (ids.has(it.id) ? fn(it) : it));
    });
  }
  const nudge = (dx, dy) => change((it) => moveItem(it, dx, dy));
  const spin = (dir) => change((it) => (it.type === 'symbol' ? withRot(it, turn(it, dir)) : it));
  function mirror(axis) {
    change((it) => {
      if (it.type !== 'symbol') return it;
      const o = { ...it, flip: toggleFlip(it.flip, axis) };
      if (!o.flip) delete o.flip;
      return o;
    });
  }
  function remove() {
    if (!selected.length) return;
    const gone = new Set(selected);
    onedit((d) => {
      d.items = d.items.filter((it) => !gone.has(it.id));
      for (const it of d.items) for (const k of ['from', 'to']) if (gone.has(it[k]?.[0])) delete it[k]; // a pipe keeps its drawn points
    });
    selected = [];
  }

  function key(e) {
    const k = e.key;
    if (k === ' ') return ((space = true), e.preventDefault());
    if (k === 'Escape' && (drag || selected.length)) {
      e.stopPropagation(); // the editor behind it neither closes nor asks
      return drag ? stop() : (selected = []);
    }
    if ((e.ctrlKey || e.metaKey) && k.toLowerCase() === 'a') {
      e.preventDefault();
      return (selected = items.map((it) => it.id));
    }
    if (e.ctrlKey || e.metaKey || e.altKey) return; // Ctrl+Z and the like are the editor's
    const step = (snap ? grid : 1) * (e.shiftKey ? 10 : 1);
    const arrow = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] }[k];
    const lower = k.toLowerCase();
    if (arrow) nudge(...arrow);
    else if (k === 'Delete' || k === 'Backspace') remove();
    else if (lower === 'r') spin(e.shiftKey ? -1 : 1);
    else if (lower === 'h' || lower === 'v') mirror(lower);
    else if (k === '0') fit();
    else if (k === '+' || k === '=') zoomBy(1.25);
    else if (k === '-') zoomBy(1 / 1.25);
    else return;
    e.preventDefault();
  }

  function drop(e) {
    if (!ondrop) return;
    e.preventDefault();
    const [x, y] = toCanvas(e.clientX, e.clientY);
    const g = snap ? grid : 0;
    const s = (v) => (g ? Math.round(v / g) * g : Math.round(v));
    ondrop({
      x: s(x),
      y: s(y),
      cx: e.clientX,
      cy: e.clientY,
      over: hit(items, x, y, 6 / view.k),
      data: e.dataTransfer,
    });
  }

  // --------------------------------------------------------- chrome
  const u = $derived(1 / view.k); // one screen pixel in canvas units
  const frame = $derived(chosen.length > 1 ? union(chosen.map(bounds)) : null);
  const handleAt = (h, b) => ({
    x: b.x + (h.includes('w') ? 0 : h.includes('e') ? b.w : b.w / 2),
    y: b.y + (h.includes('n') ? 0 : h.includes('s') ? b.h : b.h / 2),
  });
  const turned = (it) => (it.rot ? `rotate(${it.rot} ${it.x + it.w / 2} ${it.y + it.h / 2})` : undefined);

  // rulers: a major tick where it is at least 60 px from the last, minor ones by five
  const major = $derived(STEPS.find((s) => s * view.k >= 60) ?? 5000);
  function ruler(axis) {
    const [off, len, m] = [axis === 'x' ? view.x : view.y, axis === 'x' ? bw : bh, major / 5];
    const out = { d: '', labels: [] };
    for (let i = Math.ceil((RULER - off) / view.k / m); i * m * view.k + off <= len; i++) {
      const p = off + i * m * view.k;
      const big = i % 5 === 0;
      out.d += axis === 'x' ? `M${p} ${RULER}v${big ? -RULER : -6}` : `M${RULER} ${p}h${big ? -RULER : -6}`;
      if (big) out.labels.push({ p, t: i * m });
    }
    return out;
  }
  const rx = $derived(ruler('x'));
  const ry = $derived(ruler('y'));
</script>

<div class="cv" data-hmi={cv.theme === 'isa101' ? 'isa101' : 'classic'}>
  <div class="bar" role="toolbar" aria-label={t('Canvas tools')}>
    <button
      class="tb"
      class:on={snap}
      aria-pressed={snap}
      title={t('Snap to grid · {n}', { n: grid })}
      aria-label={t('Snap to grid')}
      onclick={() => (snap = !snap)}
    >
      <Icon name="grid-3x3" size={16} />
    </button>
    <button
      class="tb"
      class:on={guides}
      aria-pressed={guides}
      title={t('Smart guides')}
      aria-label={t('Smart guides')}
      onclick={() => (guides = !guides)}
    >
      <Icon name="magnet" size={16} />
    </button>
    <span class="sep"></span>
    <button
      class="tb"
      title={t('Rotate left (Shift+R)')}
      aria-label={t('Rotate left')}
      disabled={!turnable.length}
      onclick={() => spin(-1)}
    >
      <Icon name="rotate-ccw" size={16} />
    </button>
    <button
      class="tb"
      title={t('Rotate right (R)')}
      aria-label={t('Rotate right')}
      disabled={!turnable.length}
      onclick={() => spin(1)}
    >
      <Icon name="rotate-cw" size={16} />
    </button>
    <button
      class="tb"
      title={t('Flip horizontal (H)')}
      aria-label={t('Flip horizontal')}
      disabled={!turnable.length}
      onclick={() => mirror('h')}
    >
      <Icon name="flip-horizontal-2" size={16} />
    </button>
    <button
      class="tb"
      title={t('Flip vertical (V)')}
      aria-label={t('Flip vertical')}
      disabled={!turnable.length}
      onclick={() => mirror('v')}
    >
      <Icon name="flip-vertical-2" size={16} />
    </button>
    <button class="tb" title={t('Delete (Del)')} aria-label={t('Delete')} disabled={!selected.length} onclick={remove}>
      <Icon name="trash-2" size={16} />
    </button>
    <span class="grow"></span>
    <button class="tb" title={t('Zoom out (−)')} aria-label={t('Zoom out')} onclick={() => zoomBy(1 / 1.25)}>
      <Icon name="minus" size={15} />
    </button>
    <button class="tb zoom" title={t('Fit (0)')} aria-label={t('Fit to window')} onclick={fit}>
      {Math.round(view.k * 100)}%
    </button>
    <button class="tb" title={t('Zoom in (+)')} aria-label={t('Zoom in')} onclick={() => zoomBy(1.25)}>
      <Icon name="plus" size={15} />
    </button>
  </div>

  <!-- the keyboard works only while the canvas has the focus -->
  <div
    class="area"
    class:pan={space}
    bind:this={host}
    bind:clientWidth={bw}
    bind:clientHeight={bh}
    tabindex="0"
    role="application"
    aria-label={t('Diagram canvas')}
    onkeydown={key}
    onkeyup={(e) => e.key === ' ' && (space = false)}
    onblur={() => (space = false)}
    ondragover={(e) => ondrop && e.preventDefault()}
    ondrop={drop}
  >
    <!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
    <svg
      bind:this={svg}
      role="presentation"
      use:wheel
      onpointerdown={down}
      onpointermove={move}
      onpointerup={up}
      onpointercancel={stop}
    >
      <defs>
        <pattern id="ed-grid-{id}" width={grid} height={grid} patternUnits="userSpaceOnUse">
          <rect width={1.2 * u} height={1.2 * u} class="dot" />
        </pattern>
        <pattern id="ed-h-{id}" width="7" height="7" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
          <path d="M0 0V7" stroke-width="1" style="stroke: var(--faint)" />
        </pattern>
      </defs>
      <g transform="translate({view.x} {view.y}) scale({view.k})" style="--px:{view.k}">
        <rect class="page" x="0" y="0" width={cw} height={ch} />
        {#if grid * view.k >= 6}<rect
            class="gridfill"
            x="0"
            y="0"
            width={cw}
            height={ch}
            fill="url(#ed-grid-{id})"
          />{/if}
        {#if cv.bg}<image href={mediaUrl(cv.bg)} x="0" y="0" width={cw} height={ch} />{/if}

        <g class="items" style="--hatch: url(#ed-h-{id})">
          {#snippet lay(list, cl)}
            {#each list as it (it.id)}
              {@const st = stateOf(it)}
              <path class="{cl} sy-item {st.cls}" style={st.style} d={paths[it.id]} data-k="process" />
            {/each}
          {/snippet}
          {@render lay(belts, 'ed-line')}
          {@render lay(pipes, 'ed-wall')}
          {@render lay(pipes, 'ed-bore sy-bore')}
          {#each rest as it (it.id)}
            {@const st = stateOf(it)}
            <g
              data-item={it.id}
              class="ed-item sy-item {st.cls}"
              style={st.style}
              data-k={kindOf(it.sym)}
              transform={it.type === 'symbol' ? itemTransform(it) : undefined}
            >
              {#if it.type === 'symbol'}
                {@const s = syms[it.sym]}
                {#if s}
                  <svg
                    class="ed-sym"
                    class:ed-shape={s.par === 'none'}
                    x={it.x}
                    y={it.y}
                    width={it.w}
                    height={it.h}
                    viewBox={s.vb}
                    fill={s.fill}
                    stroke={s.stroke}
                    stroke-width={s.sw}
                    preserveAspectRatio={s.par}
                    use:partText={[st.text, s.inner]}
                  >
                    {@html s.inner}
                  </svg>
                {:else if s === null}
                  <rect class="ed-box" x={it.x} y={it.y} width={it.w} height={it.h} />
                  <text class="ed-t ed-id" x={it.x + it.w / 2} y={it.y + it.h / 2} text-anchor="middle">{it.sym}</text>
                {/if}
              {:else if it.type === 'text' || it.type === 'value'}
                <text class="ed-t" class:ed-val={it.type === 'value'} x={it.x} y={it.y} dominant-baseline="hanging">
                  {st.text ?? (it.type === 'value' ? '—' : (it.text ?? ''))}
                </text>
              {:else if it.type === 'command'}
                <rect class="ed-btn" x={it.x} y={it.y} width={btnW(it)} height="28" rx="6" />
                <text
                  class="ed-t"
                  x={it.x + btnW(it) / 2}
                  y={it.y + 14}
                  text-anchor="middle"
                  dominant-baseline="central"
                >
                  {it.label ?? ''}
                </text>
              {:else if it.type === 'image'}
                {#if broken[it.id]}
                  <rect class="ed-box" x={it.x} y={it.y} width={it.w} height={it.h} />
                  <text class="ed-t ed-id" x={it.x + it.w / 2} y={it.y + it.h / 2} text-anchor="middle">{it.src}</text>
                {:else if Svg && (it.parts || hl.id === it.id)}
                  <Svg
                    it={{ ...it, parts: liveParts(it, tags) }}
                    url={mediaUrl(it.src)}
                    {tags}
                    hl={hl.id === it.id ? hl.part : ''}
                  />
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

        <g class="chrome">
          {#each chosen as it (it.id)}
            {#if it.type === 'pipe'}
              <path class="selpipe" data-sel={it.id} d={paths[it.id]} />
            {:else}
              {@const b = itemBox(it)}
              <rect
                class="selb"
                class:thin={chosen.length > 1}
                data-sel={it.id}
                x={b.x}
                y={b.y}
                width={b.w}
                height={b.h}
                transform={turned(it)}
              />
            {/if}
          {/each}
          {#if frame}
            <rect class="selb group" x={frame.x} y={frame.y} width={frame.w} height={frame.h} />
          {/if}
          {#if sized}
            <g transform={turned(sized)}>
              {#each handleNames as h (h)}
                {@const p = handleAt(h, sized)}
                <rect
                  class="hdl"
                  data-h={h}
                  style="cursor: {h}-resize"
                  x={p.x - 4 * u}
                  y={p.y - 4 * u}
                  width={8 * u}
                  height={8 * u}
                  rx={2 * u}
                />
              {/each}
              {#if sized.type === 'symbol'}
                <line
                  class="rstem"
                  x1={sized.x + sized.w / 2}
                  y1={sized.y}
                  x2={sized.x + sized.w / 2}
                  y2={sized.y - 24 * u}
                />
                <circle class="rhdl" data-h="rot" cx={sized.x + sized.w / 2} cy={sized.y - 24 * u} r={5 * u} />
              {/if}
            </g>
          {/if}
          {#if marquee}<rect class="marq" x={marquee.x} y={marquee.y} width={marquee.w} height={marquee.h} />{/if}
          {#each lines as l, i (i)}<line class="guide" x1={l.x1} y1={l.y1} x2={l.x2} y2={l.y2} />{/each}
          {#if badge}
            <g transform="translate({badge.x + 8 * u} {badge.y + 8 * u}) scale({u})">
              <rect class="chip" x="0" y="0" width={badge.t.length * 6.5 + 12} height="20" rx="5" />
              <text class="chipt" x="6" y="10" dominant-baseline="central">{badge.t}</text>
            </g>
          {/if}
        </g>

        <g class="ov">{@render overlay?.({ k: view.k, toCanvas, items: shown, selected })}</g>
      </g>

      <!-- rulers: screen space, over the stage -->
      <g class="rulers" pointer-events="none">
        <rect class="rbg" x="0" y="0" width={bw} height={RULER} />
        <rect class="rbg" x="0" y="0" width={RULER} height={bh} />
        <path class="rt" d={rx.d} />
        <path class="rt" d={ry.d} />
        {#each rx.labels as l (l.p)}<text class="rl" x={l.p + 3} y="10">{l.t}</text>{/each}
        {#each ry.labels as l (l.p)}
          <text class="rl" transform="translate(10 {l.p - 3}) rotate(-90)">{l.t}</text>
        {/each}
        <rect class="rbg corner" x="0" y="0" width={RULER} height={RULER} />
      </g>
    </svg>
  </div>
</div>

<style>
  .cv {
    display: flex;
    flex-direction: column;
    height: 100%;
    min-height: 0;
  }
  .bar {
    display: flex;
    align-items: center;
    gap: 2px;
    height: 40px;
    padding: 0 10px;
    border-bottom: 1px solid var(--line);
    background: var(--surface);
  }
  .tb {
    display: grid;
    place-items: center;
    min-width: 30px;
    height: 30px;
    padding: 0 6px;
    border-radius: 8px;
    color: var(--muted);
    font-size: 12px;
    font-weight: 600;
  }
  .tb:hover:not(:disabled) {
    background: var(--surface-3);
    color: var(--fg);
  }
  .tb.on {
    background: var(--accent-soft);
    color: var(--accent);
  }
  .tb:disabled {
    opacity: 0.4;
    cursor: default;
  }
  .tb.zoom {
    min-width: 52px;
    font-variant-numeric: tabular-nums;
  }
  .tb:focus-visible {
    outline: 2px solid var(--accent);
    outline-offset: -2px;
  }
  .sep {
    width: 1px;
    height: 20px;
    margin: 0 6px;
    background: var(--line-strong);
  }
  .grow {
    flex: 1;
  }
  .area {
    position: relative;
    flex: 1;
    min-height: 0;
    background: var(--bg);
  }
  .area:focus {
    outline: none;
  }
  .area:focus-visible {
    outline: 2px solid var(--accent);
    outline-offset: -2px;
  }
  .area.pan {
    cursor: grab;
  }
  svg {
    position: absolute;
    inset: 0;
    display: block;
    width: 100%;
    height: 100%;
    touch-action: none; /* pan and zoom are ours */
    user-select: none;
  }
  .page {
    fill: var(--surface);
    stroke: var(--line-strong);
    stroke-width: 1;
    vector-effect: non-scaling-stroke;
  }
  .dot {
    fill: var(--faint);
    opacity: 0.55;
  }
  .gridfill,
  .items {
    pointer-events: none; /* hit testing is geometry.js on the whole svg */
  }

  /* items: the viewer's look without data (colors from tokens) */
  .ed-t {
    fill: var(--sym-state, var(--fg));
    font-size: 14px;
    font-weight: 500;
  }
  .ed-val {
    font-variant-numeric: tabular-nums;
    font-size: 18px;
  }
  .ed-id {
    fill: var(--faint);
    font-size: 11px;
  }
  .ed-box {
    fill: none;
    stroke: var(--faint);
    stroke-dasharray: 4 4;
  }
  .ed-btn {
    fill: var(--surface-3);
    stroke: var(--line-strong);
  }
  .ed-wall,
  .ed-bore,
  .ed-line {
    fill: none;
    stroke-linejoin: round;
  }
  .ed-wall,
  .ed-line {
    stroke: var(--sym-state, var(--hmi-normal));
    stroke-width: 8;
  }
  .ed-bore {
    stroke: color-mix(in srgb, var(--sym-state, var(--hmi-normal)) 12%, var(--surface));
    stroke-width: 4;
  }
  .ed-line {
    stroke-dasharray: 12 4;
  }
  /* the symbol's SVG is inlined: its parts are global. A tank shows a part-full level so the orientation reads */
  .ed-sym {
    color: var(--fg);
  }
  .ed-sym :global([data-part='level']) {
    scale: 1 var(--sym-level, 0.6);
    transform-box: fill-box;
    transform-origin: 50% 100%;
  }
  .ed-sym :global([data-part='rotor']) {
    transform-box: fill-box;
    transform-origin: 50% 50%;
  }
  .ed-item {
    color: var(--fg);
  }

  /* live data (live.js): the viewer's state language, without its motion. An unbound level is empty, not the part-full placeholder */
  .ed-live {
    --sym-level: 0;
  }
  /* a hidden item (a rule's `hide`) is only dimmed here: it must stay findable to be selected */
  .ed-live.is-hide {
    opacity: 0.2;
  }
  .ed-live.is-bad {
    --sym-state: var(--faint);
    opacity: 0.55;
  }
  .ed-live.is-stale {
    opacity: 0.6;
  }
  .ed-live.is-stale :global([data-part='fill']),
  .ed-live.is-stale :global([data-part='level']) {
    fill: var(--hatch) !important;
    fill-opacity: 1 !important;
  }
  .ed-bore.is-bad,
  .ed-bore.is-stale {
    opacity: 1;
  }
  .ed-live.is-running :global([data-part='fill']),
  .ed-live.is-open :global([data-part='fill']) {
    fill-opacity: 0.2 !important;
  }
  .ed-live.is-off :global([data-part='fill']) {
    fill-opacity: 0 !important;
  }
  .ed-live.is-off:not(.is-fault) :global([data-part='body']),
  .ed-live.is-off:not(.is-fault) :global([data-part='rotor']) {
    opacity: 0.55;
  }
  .ed-live :global([data-part='lamp']) {
    filter: drop-shadow(0 0 1px currentColor) drop-shadow(0 0 4px currentColor);
  }
  @media (prefers-reduced-motion: no-preference) {
    .ed-live.is-blink {
      animation: ed-blink 1s steps(1) infinite;
    }
    @keyframes ed-blink {
      50% {
        opacity: 0.25;
      }
    }
  }
  .ed-shape {
    stroke-width: calc(2px * var(--px, 1));
  }
  .ed-shape :global(*) {
    vector-effect: non-scaling-stroke;
  }
  .ed-shape :global([stroke-width='1']) {
    stroke-width: calc(1px * var(--px, 1));
  }

  /* edit chrome (design/synoptic-editor/01-workbench): selection, handles, guides, marquee */
  .selb,
  .selpipe,
  .marq,
  .hdl,
  .rstem,
  .rhdl,
  .guide {
    vector-effect: non-scaling-stroke;
  }
  .selb {
    fill: none;
    stroke: var(--accent);
    stroke-width: 1.5;
    pointer-events: none;
  }
  .selb.thin {
    stroke-width: 1;
  }
  .selb.group {
    stroke-dasharray: 5 4;
  }
  .selpipe {
    fill: none;
    stroke: var(--accent);
    stroke-width: 11;
    stroke-opacity: 0.35;
    stroke-linejoin: round;
    pointer-events: none;
  }
  .hdl,
  .rhdl {
    fill: var(--surface);
    stroke: var(--accent);
    stroke-width: 1.5;
  }
  .rhdl {
    cursor: grab;
  }
  .rstem {
    stroke: var(--accent);
    stroke-width: 1.5;
    pointer-events: none;
  }
  .marq {
    fill: var(--accent-soft);
    stroke: var(--accent);
    stroke-width: 1;
    pointer-events: none;
  }
  .guide {
    stroke: var(--series-4);
    stroke-width: 1;
    stroke-dasharray: 4 3;
    pointer-events: none;
  }
  .chip {
    fill: var(--surface);
    stroke: var(--line-strong);
  }
  .chipt {
    fill: var(--fg);
    font-size: 11px;
    font-weight: 600;
    pointer-events: none;
  }
  .chrome {
    pointer-events: none;
  }
  .chrome .hdl,
  .chrome .rhdl {
    pointer-events: all;
  }

  .rbg {
    fill: var(--surface);
  }
  .rbg.corner {
    stroke: var(--line);
  }
  .rt {
    stroke: var(--faint);
    stroke-width: 1;
    fill: none;
  }
  .rl {
    fill: var(--muted);
    font-size: 9.5px;
    font-variant-numeric: tabular-nums;
  }
</style>

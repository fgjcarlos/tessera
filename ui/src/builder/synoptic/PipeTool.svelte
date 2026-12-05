<svelte:options namespace="svg" />

<script>
  // What the synoptic editor draws over the canvas for pipes (#114 U5b), in canvas units, through Canvas's `overlay` snippet
  // (its elements get their own pointer events; the canvas ignores them). Three things:
  //   - with the pipe tool on, the ports of every symbol: drag from one to another port, the route is previewed live and
  //     avoids the other items; released on a port it calls `oncreate(from, to)`, anywhere else it cancels (no dangling
  //     pipes). Esc cancels the drag, a second Esc leaves the tool.
  //   - the interior segments of every pipe, which can be dragged by hand across their direction: `onpin(id, pts)` once, on
  //     release (the pipe is pinned then). Alt drags free of the grid. The end segments keep their port stubs.
  //   - a pin marker on pinned pipes.
  // The logic is pipe-tool.js; the diagram changes in Editor.svelte, as one undo step each.
  import { portsOf, nearestPort, usedPorts, previewTo, routeBetween, segments, dragSegment } from './pipe-tool.js';

  // k, toCanvas, items, selected  the overlay's arguments (items as the canvas shows them, with the running gesture)
  // manifests  `{ '<pack>/<name>': manifest }`; active  the pipe tool is on; grid  the diagram's grid
  // oncreate(from, to) refs `[item id, port]`; onpin(id, pts); onselect(ids); onexit()  the tool is left (Esc)
  let { k, toCanvas, items, selected, manifests, active, grid, oncreate, onpin, onselect, onexit } = $props();

  const u = $derived(1 / k); // one screen pixel in canvas units
  const diagram = $derived({ items, canvas: { grid } });
  const ports = $derived(active ? portsOf(items, manifests) : []);
  const used = $derived(usedPorts(items));
  const pipes = $derived(items.filter((it) => it.type === 'pipe'));
  const pinned = $derived(pipes.filter((it) => it.pin));
  const grips = $derived(selected.length === 1 ? pipes.find((it) => it.id === selected[0]) : null);

  let link = $state(null); // the pipe being drawn: { from: port, to: port | null, pts }
  let seg = $state(null); // the segment being dragged: { id, j, from: [x, y], pts, preview }

  const line = (pts) => 'M' + pts.map((p) => p.join(' ')).join('L');
  const focusCanvas = (e) => e.currentTarget.closest('.area')?.focus({ preventScroll: true });

  // Esc is ours while the tool is on or a drag runs: before the canvas (it clears the selection) and the editor (it closes)
  $effect(() => {
    if (!active && !link) return;
    const esc = (e) => {
      if (e.key !== 'Escape' || e.target.closest?.('input, textarea, select')) return;
      e.preventDefault();
      e.stopPropagation();
      if (link) link = null;
      else onexit();
    };
    document.addEventListener('keydown', esc, true);
    return () => document.removeEventListener('keydown', esc, true);
  });

  // ------------------------------------------------------------------------------------------- drawing
  function start(e, port) {
    if (e.button) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    focusCanvas(e);
    link = { from: port, to: null, pts: [[port.x, port.y]] };
  }
  function drag(e) {
    if (!link) return;
    const [x, y] = toCanvas(e.clientX, e.clientY);
    const to = nearestPort(ports, x, y, 14 * u, link.from.ref[0]);
    const pts = to
      ? routeBetween(diagram, manifests, link.from.ref, to.ref)
      : previewTo(diagram, manifests, link.from.ref, x, y);
    link = { ...link, to, pts: pts ?? link.pts };
  }
  function drop() {
    const l = link;
    link = null;
    if (l?.to) oncreate(l.from.ref, l.to.ref);
  }

  // ------------------------------------------------------------------------------------------- segments
  function grab(e, pipe, s) {
    if (e.button) return;
    if (e.shiftKey)
      return onselect(selected.includes(pipe.id) ? selected.filter((i) => i !== pipe.id) : [...selected, pipe.id]);
    if (selected.length !== 1 || selected[0] !== pipe.id) onselect([pipe.id]);
    e.currentTarget.setPointerCapture(e.pointerId);
    focusCanvas(e);
    seg = { id: pipe.id, j: s.j, from: toCanvas(e.clientX, e.clientY), pts: pipe.pts, preview: null };
  }
  function pull(e) {
    if (!seg) return;
    const [x, y] = toCanvas(e.clientX, e.clientY);
    const [dx, dy] = [x - seg.from[0], y - seg.from[1]];
    if (!seg.preview && Math.hypot(dx, dy) * k < 3) return; // a click, not a drag
    seg = { ...seg, preview: dragSegment(seg.pts, seg.j, dx, dy, e.altKey ? 0 : grid) };
  }
  function release() {
    const s = seg;
    seg = null;
    if (s?.preview && JSON.stringify(s.preview) !== JSON.stringify(s.pts)) onpin(s.id, s.preview);
  }

  // the middle of the longest segment: where a pinned pipe wears its marker
  function middle(pts) {
    let best = [pts[0], pts[1]];
    for (let i = 2; i < pts.length; i++)
      if (
        Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]) >
        Math.hypot(best[1][0] - best[0][0], best[1][1] - best[0][1])
      )
        best = [pts[i - 1], pts[i]];
    return [(best[0][0] + best[1][0]) / 2, (best[0][1] + best[1][1]) / 2];
  }
</script>

{#each pipes as p (p.id)}
  {#each segments(p.pts) as s (s.j)}
    <!-- svelte-ignore a11y_no_static_element_interactions -->
    <path
      class="pt-seg"
      class:across-y={s.horizontal}
      data-seg="{p.id}:{s.j}"
      d={line([p.pts[s.j], p.pts[s.j + 1]])}
      onpointerdown={(e) => grab(e, p, s)}
      onpointermove={pull}
      onpointerup={release}
      onpointercancel={() => (seg = null)}
    />
  {/each}
{/each}

{#if grips}
  {#each segments(grips.pts) as s (s.j)}
    {@const [a, b] = [grips.pts[s.j], grips.pts[s.j + 1]]}
    {@const [w, h] = s.horizontal ? [14, 6] : [6, 14]}
    <rect
      class="pt-grip"
      x={(a[0] + b[0]) / 2 - (w / 2) * u}
      y={(a[1] + b[1]) / 2 - (h / 2) * u}
      width={w * u}
      height={h * u}
      rx={2 * u}
    />
  {/each}
{/if}

{#each pinned as p (p.id)}
  {@const [x, y] = middle(p.pts)}
  <g class="pt-pin" data-pin={p.id} transform="translate({x} {y}) scale({u})">
    <circle r="9" />
    <g transform="translate(-6 -6) scale(0.5)">
      <path d="M12 17v5" /><path
        d="M9 10.76a2 2 0 0 1-1.11 1.79l-1.78.9A2 2 0 0 0 5 15.24V16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-.76a2 2 0 0 0-1.11-1.79l-1.78-.9A2 2 0 0 1 15 10.76V7a1 1 0 0 1 1-1 2 2 0 0 0 0-4H8a2 2 0 0 0 0 4 1 1 0 0 1 1 1z"
      />
    </g>
  </g>
{/each}

{#if seg?.preview}<path class="pt-ghost" data-preview="segment" d={line(seg.preview)} />{/if}
{#if link}<path class="pt-ghost" class:ok={link.to} data-preview="pipe" d={line(link.pts)} />{/if}

{#each ports as p (p.key)}
  <g class="pt-port" class:used={used.has(p.key)} class:hot={link?.to?.key === p.key}>
    {#if link?.to?.key === p.key}<circle class="pt-halo" cx={p.x} cy={p.y} r={11 * u} />{/if}
    <circle class="pt-dot" cx={p.x} cy={p.y} r={(link?.to?.key === p.key ? 6 : 4.5) * u} />
    <!-- svelte-ignore a11y_no_static_element_interactions -->
    <circle
      class="pt-hit"
      data-port={p.key}
      cx={p.x}
      cy={p.y}
      r={10 * u}
      onpointerdown={(e) => start(e, p)}
      onpointermove={drag}
      onpointerup={drop}
      onpointercancel={() => (link = null)}
    >
      <title>{p.ref[0]} · {p.ref[1]}</title>
    </circle>
  </g>
{/each}

<style>
  .pt-seg,
  .pt-ghost,
  .pt-dot,
  .pt-halo,
  .pt-grip,
  .pt-pin circle {
    vector-effect: non-scaling-stroke;
  }
  .pt-seg {
    fill: none;
    stroke: transparent;
    stroke-width: 12px;
    pointer-events: stroke;
    cursor: ew-resize;
  }
  .pt-seg.across-y {
    cursor: ns-resize;
  }
  .pt-grip {
    fill: var(--surface);
    stroke: var(--accent);
    stroke-width: 1.5;
    pointer-events: none;
  }
  .pt-ghost {
    fill: none;
    stroke: var(--accent);
    stroke-width: 3px;
    stroke-dasharray: 6 4;
    stroke-linejoin: round;
    pointer-events: none;
  }
  .pt-pin {
    pointer-events: none;
  }
  .pt-pin circle {
    fill: var(--surface);
    stroke: var(--accent);
    stroke-width: 1.5px;
  }
  .pt-pin g {
    fill: none;
    stroke: var(--accent);
    stroke-width: 2;
    stroke-linecap: round;
    stroke-linejoin: round;
  }
  .pt-dot {
    fill: var(--surface);
    stroke: var(--accent);
    stroke-width: 2px;
    pointer-events: none;
  }
  .used .pt-dot,
  .hot .pt-dot {
    fill: var(--accent);
    stroke: var(--surface);
  }
  .pt-halo {
    fill: var(--accent-soft);
    stroke: var(--accent);
    stroke-width: 1px;
    pointer-events: none;
  }
  .pt-hit {
    fill: transparent;
    pointer-events: all;
    cursor: crosshair;
  }
  .pt-hit:hover {
    fill: var(--accent-soft);
  }
</style>

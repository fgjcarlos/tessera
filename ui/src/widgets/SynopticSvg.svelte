<script module>
  let uid = 0;
</script>

<script>
  // An image of a synoptic (#115). One with `parts` is an imported SVG: the sanitised file of the media library drawn inline in the item's box, its
  // elements bound by id (`it.parts`) with the same engine as symbols (lib/synoptic-svg.js `partFx`). A chunk of its own,
  // requested by Synoptic.svelte (and the editor's canvas) only when an image has parts. The text is what /<path>/media/<name>
  // serves, which the runtime sanitised on upload: never the diagram's JSON or anything the browser sends.
  //   it    the image item `{ id, x, y, w, h, parts }`     url   where the file is       tags   the tag state
  //   locks  { '<image>/<part>': the roles the user lacks to send its command } (#478)
  //   said   { '<image>/<part>': what its command on its way or not answered adds to its name } (#479)
  //   onrun(item)  a click or Enter on a part with a command    hl    a part id to highlight (the editor)
  // Every other image (and an SVG that cannot be read) is a plain <image>, or a dashed box with its name when it fails to load.
  import { needs } from '../lib/lock.js';
  import { loadSvgText, inlineSvg, partFx } from '../lib/synoptic-svg.js';

  let { it, url, tags = {}, onrun, locks = {}, said = {}, hl = '' } = $props();

  const prefix = `sv${uid++}-`; // ids of the file are scoped: two imports (or two synoptics) never share one
  let text = $state('');
  let failed = $state(false); // the file of an SVG could not be read
  let broken = $state(false); // the plain image could not be loaded
  $effect(() => {
    if (!it.parts) return;
    let live = true;
    loadSvgText(url).then(
      (t) => live && (text = t),
      () => live && (failed = true),
    );
    return () => (live = false);
  });
  const markup = $derived(inlineSvg(text, it, prefix));

  let g = $state();
  const find = (id) => g.querySelector(`[id="${prefix}${id}"]`);
  // the markup is drawn after this runs (`{@html}`): it depends on `markup`, so every redraw gets its effects again
  $effect(() => {
    if (!g || !markup) return;
    for (const [id, part] of Object.entries(it.parts ?? {})) {
      const el = find(id);
      if (!el) continue;
      const f = partFx(part, tags);
      const { classList: c, style } = el;
      style.setProperty('--sp-fill', f.fill ?? '');
      style.setProperty('--sp-stroke', f.stroke ?? '');
      style.setProperty('--sp-lv', f.level ?? '');
      style.display = f.display ?? '';
      style.rotate = f.rotate === undefined ? '' : `${f.rotate}deg`;
      c.toggle('sp-f', !!f.fill);
      c.toggle('sp-s', !!f.stroke);
      c.toggle('sp-r', f.rotate !== undefined);
      c.toggle('sp-l', f.level !== undefined);
      c.toggle('is-blink', f.blink);
      c.toggle('is-bad', f.state === 'bad');
      c.toggle('is-stale', f.state === 'stale');
      if (f.text !== undefined)
        (el.matches('text,tspan') ? el : el.querySelector('text,tspan'))?.replaceChildren(f.text);
      if (part.cmd && onrun && !el.dataset.sp) {
        c.add('sp-c');
        el.dataset.sp = id;
        el.setAttribute('role', 'button');
        el.setAttribute('tabindex', '0');
      }
      if (part.cmd && onrun) {
        const ref = `${it.id}/${id}`; // always has a slash: never a name every object has
        const lock = locks[ref];
        el.setAttribute('aria-label', (lock ? `${id}. ${needs(lock)}` : part.cmd.confirm || id) + (said[ref] ?? ''));
        if (lock) el.setAttribute('aria-disabled', 'true');
        else el.removeAttribute('aria-disabled');
      }
    }
  });
  $effect(() => {
    if (!g || !markup) return;
    g.querySelector('.sp-hl')?.classList.remove('sp-hl');
    if (hl) find(hl)?.classList.add('sp-hl');
  });

  const hit = (e) => e.target.closest?.('[data-sp]');
  function run(e, el) {
    e.stopPropagation(); // a link on the image itself is not followed by the click on one of its parts
    const id = el.dataset.sp;
    onrun?.({ id: `${it.id}/${id}`, cmd: it.parts[id].cmd, label: id }); // what Synoptic's run() takes: an item with a command; `<image>/<element>` is how the runtime is told which one
  }
</script>

{#if broken}
  <rect class="sp-box" x={it.x} y={it.y} width={it.w} height={it.h} />
  <text class="sp-id" x={it.x + it.w / 2} y={it.y + it.h / 2} text-anchor="middle">{it.src}</text>
{:else if !it.parts || failed}
  <image href={url} x={it.x} y={it.y} width={it.w} height={it.h} onerror={() => (broken = true)} />
{/if}
{#if it.parts && !failed}
  <!-- the parts that have a command are buttons (role, tabindex and label set above): the events are delegated from here -->
  <!-- svelte-ignore a11y_no_static_element_interactions -->
  <g
    class="sp"
    bind:this={g}
    onclick={(e) => {
      const el = hit(e);
      if (el) run(e, el);
    }}
    onkeydown={(e) => {
      const el = (e.key === 'Enter' || e.key === ' ') && hit(e);
      if (el) (e.preventDefault(), run(e, el));
    }}
  >
    {@html markup}
  </g>
{/if}

<style>
  .sp-box {
    fill: none;
    stroke: var(--faint);
    stroke-dasharray: 4 4;
  }
  .sp-id {
    fill: var(--faint);
    font-size: 11px;
    font-weight: 500;
  }
  /* what a binding does to an element of the file: its own colours lose to the rule's (the file may set them in style="") */
  :global(.sp .sp-f:is(path, rect, circle, ellipse, polygon, polyline, text, tspan)),
  :global(
    .sp .sp-f :is(path, rect, circle, ellipse, polygon, polyline, text, tspan):not([fill='none'], [style*='fill:none'])
  ) {
    fill: var(--sp-fill) !important;
  }
  :global(.sp .sp-s:is(path, rect, circle, ellipse, polygon, polyline, line, text, tspan)),
  :global(
    .sp
      .sp-s
      :is(path, rect, circle, ellipse, polygon, polyline, line, text, tspan):not(
        [stroke='none'],
        [style*='stroke:none']
      )
  ) {
    stroke: var(--sp-stroke) !important;
  }
  :global(.sp .sp-r) {
    transform-box: fill-box;
    transform-origin: 50% 50%;
    transition: rotate 0.5s;
  }
  /* level: the element is cut from the top, as a tank fills from the bottom */
  :global(.sp .sp-l) {
    clip-path: inset(calc((1 - var(--sp-lv)) * 100%) 0 0 0);
    transition: clip-path 0.6s;
  }
  :global(.sp .is-bad) {
    opacity: 0.55;
  }
  :global(.sp .is-stale) {
    opacity: 0.6;
  }
  :global(.sp .sp-c) {
    cursor: pointer;
  }
  :global(.sp .sp-c[aria-disabled]) {
    opacity: 0.45;
  }
  :global(.sp .sp-c:focus-visible) {
    outline: 2px solid var(--accent);
    outline-offset: 2px;
  }
  :global(.sp .sp-hl) {
    filter: drop-shadow(0 0 2px var(--accent)) drop-shadow(0 0 6px var(--accent));
  }
  @media (prefers-reduced-motion: no-preference) {
    :global(.sp .is-blink) {
      animation: sp-blink 1s steps(1) infinite;
    }
    @keyframes sp-blink {
      50% {
        opacity: 0.25;
      }
    }
  }
</style>

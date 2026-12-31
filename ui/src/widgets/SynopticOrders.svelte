<script>
  // #479: what became of the commands of a synoptic: a mark on each item or element that waits or was not answered, what
  // that adds to its accessible name, and the announcement. Its own chunk, loaded when the first order appears.
  // The marks are HTML over the drawing: they keep their size at any zoom, and an SVG part has no other place for them.
  import Icon from '../lib/Icon.svelte';
  import { nameOf } from '../lib/synoptic.js';
  import { t } from '../lib/i18n.js';

  let { svg, items, orders, onsaid } = $props();

  const shown = (v) => (typeof v === 'boolean' ? t(v ? 'On' : 'Off') : String(v));
  const list = $derived(
    Object.entries(orders ?? {}).map(([ref, o]) => {
      const waiting = o.state === 'waiting';
      const item = items.find((i) => i.id === ref);
      return {
        ref,
        waiting,
        name: item ? nameOf(item) : ref.slice(ref.indexOf('/') + 1),
        text: waiting
          ? t('Waiting for the equipment')
          : t('The equipment did not answer to {value}', { value: shown(o.value) }),
      };
    }),
  );
  // no prototype: an item may be called `constructor`
  $effect(() => onsaid({ __proto__: null, ...Object.fromEntries(list.map((m) => [m.ref, `. ${m.text}`])) }));

  // an item, or `<image>/<element>` of an imported SVG
  function target(ref) {
    const at = (id) => svg.querySelector(`[data-ref="${CSS.escape(id)}"]`);
    const [image, ...part] = ref.split('/');
    return at(ref) ?? at(image)?.querySelector(`[data-sp="${CSS.escape(part.join('/'))}"]`);
  }

  let box = $state();
  let marks = $state.raw([]);
  function place() {
    const o = box.getBoundingClientRect();
    marks = list.flatMap((m) => {
      const r = target(m.ref)?.getBoundingClientRect();
      return r?.width || r?.height ? [{ ...m, x: r.left - o.left, y: r.top - o.top }] : []; // hidden: no mark
    });
  }
  // placed again on zoom, pan, resize, a redrawn diagram, and when a symbol or an SVG file arrives
  $effect(() => {
    place();
    const drawn = new MutationObserver(place);
    drawn.observe(svg, {
      subtree: true,
      childList: true,
      attributeFilter: ['transform', 'viewBox', 'x', 'y', 'data-sp'],
    });
    const size = new ResizeObserver(place);
    size.observe(svg);
    return () => (drawn.disconnect(), size.disconnect());
  });

  // A live region that arrives already filled is not announced.
  let ready = $state(false);
  $effect(() => {
    const timer = setTimeout(() => (ready = true), 100);
    return () => clearTimeout(timer);
  });
</script>

<div class="om-layer" bind:this={box} aria-hidden="true">
  {#each marks as m (m.ref)}
    <span class="om" class:waiting={m.waiting} data-order={m.ref} style="left:{m.x}px;top:{m.y}px">
      <span class="om-icon"><Icon name={m.waiting ? 'loader-circle' : 'triangle-alert'} size={13} /></span>
    </span>
  {/each}
</div>
<!-- each line is announced when it is added, not the whole list again -->
<div class="sr-only" role="status" aria-atomic="false">
  {#if ready}
    {#each list as m (`${m.waiting} ${m.ref}`)}<p>{m.name}: {m.text}</p>{/each}
  {/if}
</div>

<style>
  .om-layer {
    position: absolute;
    inset: 0;
    overflow: hidden;
    pointer-events: none;
  }
  /* on the upper left corner: the lock's is the upper right one. Told apart by shape, not by colour alone */
  .om {
    position: absolute;
    display: grid;
    place-items: center;
    width: 22px;
    height: 22px;
    translate: -50% -50%;
    border: 2px solid var(--warn);
    border-radius: 50%;
    background: var(--surface);
    color: var(--warn);
  }
  .om.waiting {
    border: 2px dashed var(--muted);
    color: var(--fg);
  }
  .om-icon {
    display: inline-flex;
  }
  .waiting .om-icon {
    animation: turn 1.2s linear infinite;
  }
  @keyframes turn {
    to {
      rotate: 1turn;
    }
  }
  @media (prefers-reduced-motion: reduce) {
    .waiting .om-icon {
      animation: none;
    }
  }
</style>

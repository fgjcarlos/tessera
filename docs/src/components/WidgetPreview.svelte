<script module>
  // What each widget shows in the gallery when its catalog sample is not enough.
  const base = import.meta.env.BASE_URL.replace(/\/?$/, '/');
  const tags = (o) => ({ tags: Object.fromEntries(Object.entries(o).map(([k, v]) => [k, { v }])) });
  const PREVIEW = {
    image: { props: { label: '', fit: 'cover' }, state: { src: `${base}img/examples/packaging-line.jpg` } },
    camera: {
      props: { label: 'Line 2', icon: 'cctv', kind: 'mjpeg' },
      state: { src: `${base}img/examples/aquaculture-ras-farm.jpg` },
    },
    table: { size: [7, 4] },
    alarms: { size: [6, 3] },
    section: { size: [4, 2], props: { label: 'Pump cycle', icon: 'repeat', background: 'surface', border: true } },
    embed: { props: { label: 'Shift report', icon: 'file-text' }, state: { src: `${base}embed-demo.html` } },
    equipment: {
      props: { label: 'P101', kind: 'pump', prefix: 'P101' },
      state: tags({ 'P101/Run': true, 'P101/Fault': false, 'P101/Speed': 62, 'P101/Current': 21.5 }),
    },
    synoptic: {
      size: [4, 2.3],
      props: {
        label: 'Plant',
        diagram: {
          v: 1,
          canvas: { w: 420, h: 200, grid: 10, theme: 'classic' },
          items: [
            {
              id: 'tank',
              type: 'symbol',
              sym: 'core/tank',
              x: 20,
              y: 20,
              w: 90,
              h: 130,
              bind: { level: { tag: 'Level', span: [0, 100] }, value: { tag: 'Level', fmt: { dec: 0, unit: ' %' } } },
            },
            {
              id: 'pump',
              type: 'symbol',
              sym: 'core/pump',
              x: 200,
              y: 90,
              w: 80,
              h: 90,
              bind: { running: { tag: 'Run' } },
            },
            {
              id: 'pipe',
              type: 'pipe',
              kind: 'pipe',
              pts: [
                [65, 150],
                [65, 135],
                [200, 135],
              ],
              from: ['tank', 'out'],
              to: ['pump', 'in'],
              bind: { flow: { tag: 'Run' } },
            },
          ],
        },
      },
      state: tags({ Level: 62, Run: true }),
    },
  };
</script>

<script>
  // One widget at its catalog size, scaled down to the frame of a gallery card. A picture: not focusable, no events.
  import Demo from './Demo.svelte';
  import Icon from '../../../ui/src/lib/Icon.svelte';
  import { CATALOG } from '../../../ui/src/lib/catalog.js';

  let { type } = $props();
  const c = CATALOG[type];
  const p = PREVIEW[type] ?? {};
  const [cols, rows] = p.size ?? c.size;
  const width = cols * 100;
  const scale = Math.min(1, 256 / width, 168 / (rows * 104));
</script>

<div
  class="preview"
  inert
  aria-hidden="true"
  style:width="{width}px"
  style:transform="translate(-50%, -50%) scale({scale})"
>
  {#if type === 'notification'}
    <!-- it has no tile: a toast, as the dashboard shows it -->
    <div class="toast">
      <span class="ok"><Icon name="circle-check" size={20} /></span>
      <div><b>Recipe saved</b><br />Olive oil 1 L · batch B-2041</div>
    </div>
  {:else}
    <Demo
      {type}
      props={{ ...c.props, ...p.props }}
      state={p.state ?? c.sample?.() ?? null}
      sim={type === 'chart' ? { base: 24, amp: 0.4, series: ['Temperature', 'Setpoint'], offset: 0.8 } : null}
      height={rows}
      {width}
      bare
      log={false}
    />
  {/if}
</div>

<style>
  .preview {
    position: absolute;
    left: 50%;
    top: 50%;
  }
  .toast {
    display: flex;
    gap: 12px;
    padding: 14px 16px;
    border: 1px solid var(--line-strong);
    border-radius: 12px;
    background: var(--surface);
    color: var(--muted);
    font: 14px/1.45 var(--font-sans);
  }
  .toast b {
    color: var(--fg);
    font-weight: 600;
  }
  .ok {
    color: var(--ok);
  }
  .preview :global(.tessera-demo) {
    margin: 0;
  }
</style>

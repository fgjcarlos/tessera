<script>
  // Pipes without dragging (#97): with the pipe tool on, a new pipe from a port to another chosen in two lists; with a pipe
  // selected, the place of each segment a hand can drag (it pins the pipe, as dragging does).
  import { tick } from 'svelte';
  import Icon from '../../lib/Icon.svelte';
  import { portsOf, segments, dragSegment } from './pipe-tool.js';

  // pipe  the selected pipe or null; active  the pipe tool is on; oncreate(from, to) refs; onpin(id, pts)
  let { items, manifests, pipe, active, oncreate, onpin } = $props();
  const ports = $derived(active ? portsOf(items, manifests) : []);
  let from = $state('');
  let to = $state('');
  let first = $state();
  const a = $derived(ports.find((p) => p.key === from));
  const targets = $derived(a ? ports.filter((p) => p.ref[0] !== a.ref[0]) : []);
  const b = $derived(targets.find((p) => p.key === to));

  async function add() {
    oncreate(a.ref, b.ref);
    from = to = '';
    await tick();
    first?.focus(); // ready for the next one
  }
  function move(s, input) {
    const axis = s.horizontal ? 1 : 0;
    const d = Number(input.value) - pipe.pts[s.j][axis];
    if (input.value.trim() !== '' && Number.isFinite(d) && d) {
      const pts = dragSegment(pipe.pts, s.j, axis ? 0 : d, axis ? d : 0);
      if (JSON.stringify(pts) !== JSON.stringify(pipe.pts)) return onpin(pipe.id, pts);
    }
    input.value = pipe.pts[s.j][axis];
  }
</script>

{#if active}
  <section aria-label="New pipe">
    <h3>New pipe</h3>
    <label class="field">
      <span class="lbl">From</span>
      <select bind:this={first} bind:value={from}>
        <option value="">Choose a port</option>
        {#each ports as p (p.key)}<option value={p.key}>{p.ref.join(' · ')}</option>{/each}
      </select>
    </label>
    <label class="field">
      <span class="lbl">To</span>
      <select bind:value={to} disabled={!a}>
        <option value="">Choose a port</option>
        {#each targets as p (p.key)}<option value={p.key}>{p.ref.join(' · ')}</option>{/each}
      </select>
    </label>
    <button class="btn" disabled={!a || !b} onclick={add}><Icon name="plus" size={14} /> Add pipe</button>
  </section>
{/if}
{#if pipe && segments(pipe.pts).length}
  <section aria-label="Pipe segments">
    <h3>Segments</h3>
    <div class="grid2">
      {#each segments(pipe.pts) as s, i (s.j)}
        <label class="field">
          <span class="lbl">Segment {i + 1}, {s.horizontal ? 'Y' : 'X'}</span>
          <input
            type="number"
            step="any"
            value={pipe.pts[s.j][s.horizontal ? 1 : 0]}
            onchange={(e) => move(s, e.currentTarget)}
          />
        </label>
      {/each}
    </div>
  </section>
{/if}

<style>
  section {
    padding: 14px;
  }
  h3 {
    margin: 0 0 10px;
    font-size: 11px;
    font-weight: 600;
    letter-spacing: 0.05em;
    text-transform: uppercase;
    color: var(--faint);
  }
  .grid2 {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 8px;
  }
  .field {
    display: flex;
    flex-direction: column;
    gap: 5px;
    margin-bottom: 8px;
  }
  .lbl {
    font-size: 12px;
    color: var(--muted);
  }
  input,
  select {
    width: 100%;
    height: 32px;
    padding: 0 9px;
    border-radius: 8px;
    border: 1px solid var(--line-strong);
    background: var(--surface-2);
    color: var(--fg);
    font: inherit;
    font-size: 12.5px;
  }
  input:focus,
  select:focus {
    outline: none;
    border-color: var(--accent);
  }
  .btn {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    height: 32px;
    padding: 0 14px;
    border-radius: 9px;
    border: 1px solid var(--line-strong);
    font-size: 13px;
    font-weight: 550;
    color: var(--fg);
  }
  .btn:disabled {
    opacity: 0.5;
  }
</style>

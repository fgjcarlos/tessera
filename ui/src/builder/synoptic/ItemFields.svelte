<script>
  // Position, size and rotation of the selected item as numbers (#97): what the canvas does by dragging, exact and from the
  // keyboard. One undo step per field. Only what has a size shows it; a symbol turns.
  import { resize } from './geometry.js';

  // item  the selected item (not a pipe); onchange(fn)  fn(item) → the item changed
  let { item, onchange } = $props();
  const sized = $derived(item.w != null && item.h != null);
  const FIELDS = $derived([
    ['x', 'X'],
    ['y', 'Y'],
    ...(sized
      ? [
          ['w', 'Width'],
          ['h', 'Height'],
        ]
      : []),
    ...(item.type === 'symbol' ? [['rot', 'Rotation (°)']] : []),
  ]);

  function set(key, input) {
    const n = Number(input.value);
    if (input.value.trim() === '' || !Number.isFinite(n)) return (input.value = item[key] ?? 0);
    if (n === (item[key] ?? 0)) return;
    onchange((it) => {
      if (key === 'w') return resize(it, 'e', ...along(it, n - it.w, 0)); // the opposite side stays, turned or not
      if (key === 'h') return resize(it, 's', ...along(it, 0, n - it.h));
      if (key !== 'rot') return { ...it, [key]: n };
      const { rot, ...rest } = it;
      const deg = ((Math.round(n) % 360) + 360) % 360;
      return deg ? { ...rest, rot: deg } : rest;
    });
    input.value = item[key] ?? 0; // a value out of range was put back in it
  }
  // `resize` takes the pointer's move on the canvas: a change along the item's own axes, turned with it
  function along(it, dx, dy) {
    const a = ((it.rot || 0) * Math.PI) / 180;
    return [dx * Math.cos(a) - dy * Math.sin(a), dx * Math.sin(a) + dy * Math.cos(a)];
  }
</script>

<section aria-label="Position and size">
  <h3>Position{sized ? ' and size' : ''}</h3>
  <div class="grid2">
    {#each FIELDS as [key, label] (key)}
      <label class="field">
        <span class="lbl">{label}</span>
        <input type="number" step="any" value={item[key] ?? 0} onchange={(e) => set(key, e.currentTarget)} />
      </label>
    {/each}
  </div>
</section>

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
</style>

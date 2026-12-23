<script>
  // Position, size and rotation of the selected item as numbers (#97): what the canvas does by dragging, exact and from the
  // keyboard. One undo step per field. Only what has a size shows it; a symbol turns.
  import { t } from '../../lib/i18n.js';
  import FieldSection from './FieldSection.svelte';
  import { resize } from './geometry.js';

  // item  the selected item (not a pipe); onchange(fn)  fn(item) → the item changed
  let { item, onchange } = $props();
  const sized = $derived(item.w != null && item.h != null);
  const FIELDS = $derived([
    ['x', 'X'],
    ['y', 'Y'],
    ...(sized
      ? [
          ['w', t('Width')],
          ['h', t('Height')],
        ]
      : []),
    ...(item.type === 'symbol' ? [['rot', t('Rotation (°)')]] : []),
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

<FieldSection title={sized ? t('Position and size') : t('Position')} label={t('Position and size')}>
  <div class="grid2">
    {#each FIELDS as [key, label] (key)}
      <label class="field">
        <span class="lbl">{label}</span>
        <input type="number" step="any" value={item[key] ?? 0} onchange={(e) => set(key, e.currentTarget)} />
      </label>
    {/each}
  </div>
</FieldSection>

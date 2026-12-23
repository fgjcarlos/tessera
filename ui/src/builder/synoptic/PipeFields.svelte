<script>
  // Pipes without dragging (#97): with the pipe tool on, a new pipe from a port to another chosen in two lists; with a pipe
  // selected, the place of each segment a hand can drag (it pins the pipe, as dragging does).
  import { t } from '../../lib/i18n.js';
  import FieldSection from './FieldSection.svelte';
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
  <FieldSection title={t('New pipe')} label={t('New pipe')}>
    <label class="field">
      <span class="lbl">{t('From')}</span>
      <select bind:this={first} bind:value={from}>
        <option value="">{t('Choose a port')}</option>
        {#each ports as p (p.key)}<option value={p.key}>{p.ref.join(' · ')}</option>{/each}
      </select>
    </label>
    <label class="field">
      <span class="lbl">{t('To')}</span>
      <select bind:value={to} disabled={!a}>
        <option value="">{t('Choose a port')}</option>
        {#each targets as p (p.key)}<option value={p.key}>{p.ref.join(' · ')}</option>{/each}
      </select>
    </label>
    <button class="btn" disabled={!a || !b} onclick={add}><Icon name="plus" size={14} /> {t('Add pipe')}</button>
  </FieldSection>
{/if}
{#if pipe && segments(pipe.pts).length}
  <FieldSection title={t('Segments')} label={t('Pipe segments')}>
    <div class="grid2">
      {#each segments(pipe.pts) as s, i (s.j)}
        <label class="field">
          <span class="lbl">{t('Segment {n}, {axis}', { n: i + 1, axis: s.horizontal ? 'Y' : 'X' })}</span>
          <input
            type="number"
            step="any"
            value={pipe.pts[s.j][s.horizontal ? 1 : 0]}
            onchange={(e) => move(s, e.currentTarget)}
          />
        </label>
      {/each}
    </div>
  </FieldSection>
{/if}

<style>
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

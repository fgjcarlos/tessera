<script>
  import Icon from '../lib/Icon.svelte';
  import { layout, deleteWidgets } from '../lib/layout.svelte.js';

  const c = $derived(layout.confirm);
  const n = $derived(c?.ids.length ?? 0);
  // sections (#106): what they frame can stay or go with them
  const sections = $derived(c?.sections?.length ?? 0);
  const kept = $derived(c?.members?.length ?? 0); // framed widgets that are not selected
  const plain = $derived(n - sections); // widgets selected next to the section(s): deleted either way
  const noun = $derived(sections === 1 ? 'section' : 'sections');
  const widgets = (k) => `${k} widget${k === 1 ? '' : 's'}`;
  let confirmBtn = $state();

  $effect(() => confirmBtn?.focus());
</script>

<svelte:window onkeydown={(e) => e.key === 'Escape' && (layout.confirm = null)} />

<div class="backdrop" role="presentation" onclick={() => (layout.confirm = null)}></div>
<div
  class="dialog bui"
  class:wide={sections > 0}
  role="alertdialog"
  aria-modal="true"
  aria-labelledby="del-title"
  aria-describedby="del-desc"
>
  <span class="ico"><Icon name={sections ? 'frame' : 'unplug'} size={20} /></span>
  <h2 id="del-title">Delete {n === 1 ? (c.names[0] ?? 'this widget') : `${n} widgets`}?</h2>
  {#if sections}
    <p id="del-desc">
      {#if kept}
        {sections === 1 ? 'The section frames' : 'The sections frame'}
        {kept}{plain ? ' other' : ''} widget{kept === 1 ? '' : 's'}. Keep {kept === 1 ? 'it' : 'them'} on the page or delete
        {kept === 1 ? 'it' : 'them'} too.
      {:else if plain}
        {sections === 1 ? 'The section' : `The ${sections} sections`} and the {widgets(plain)} you selected will be deleted.
      {:else}
        {sections === 1 ? 'The section frames' : 'The sections frame'} no widgets.
      {/if}
      {#if kept && plain}
        You also selected {widgets(plain)}: {plain === 1 ? 'it is' : 'they are'} deleted either way.
      {/if}
      {#if c.wired}
        Some of the nodes you are deleting are wired to other nodes in Node-RED; deleting removes their wires when you
        apply.
      {/if}
      {#if c.wiredMembers}
        {c.wiredMembers} of the framed widgets {c.wiredMembers === 1 ? 'is' : 'are'} wired to other nodes in Node-RED: deleting
        them removes their wires too.
      {/if}
      You can undo it with Ctrl+Z.
    </p>
    <div class="actions">
      <button class="btn" onclick={() => (layout.confirm = null)}>Cancel</button>
      {#if kept}
        <button class="btn danger" onclick={() => deleteWidgets([...c.ids, ...c.members])}>
          <Icon name="trash-2" size={15} />
          {plain
            ? `Delete selection and ${kept} framed widget${kept === 1 ? '' : 's'}`
            : `Delete ${noun} and ${widgets(kept)}`}
        </button>
      {/if}
      <button class="btn danger" bind:this={confirmBtn} onclick={() => deleteWidgets(c.ids)}>
        <Icon name="trash-2" size={15} />
        {plain
          ? kept
            ? 'Delete selection, keep framed widgets'
            : 'Delete selection'
          : `Delete ${noun}${kept ? ' only' : ''}`}
      </button>
    </div>
  {:else}
    <p id="del-desc">
      {n === 1 ? 'It is' : 'Some of them are'} wired to other nodes in Node-RED. Deleting removes the
      {n === 1 ? 'node' : 'nodes'} and {n === 1 ? 'its' : 'their'} wires when you apply. You can undo it in the editor with
      Ctrl+Z.
    </p>
    <div class="actions">
      <button class="btn" onclick={() => (layout.confirm = null)}>Cancel</button>
      <button class="btn danger" bind:this={confirmBtn} onclick={() => deleteWidgets(c.ids)}>
        <Icon name="trash-2" size={15} /> Delete
      </button>
    </div>
  {/if}
</div>

<style>
  .backdrop {
    position: fixed;
    inset: 0;
    z-index: 60;
    background: rgb(0 0 0 / 0.45);
  }
  .dialog {
    position: fixed;
    top: 50%;
    left: 50%;
    z-index: 61;
    width: min(420px, calc(100vw - 32px));
    padding: 22px;
    border-radius: 16px;
    border: 1px solid var(--line-strong);
    background: var(--surface);
    box-shadow: 0 30px 80px -20px rgb(0 0 0 / 0.6);
    transform: translate(-50%, -50%);
    animation: pop 0.15s ease-out;
  }
  .dialog.wide {
    width: min(560px, calc(100vw - 32px));
  }
  @keyframes pop {
    from {
      opacity: 0;
      transform: translate(-50%, -48%) scale(0.98);
    }
  }
  .ico {
    display: grid;
    place-items: center;
    width: 40px;
    height: 40px;
    border-radius: 11px;
    background: color-mix(in srgb, var(--alarm) 14%, transparent);
    color: var(--alarm);
  }
  h2 {
    margin: 14px 0 6px;
    font-size: 16px;
    font-weight: 600;
  }
  p {
    margin: 0;
    font-size: 13.5px;
    line-height: 1.55;
    color: var(--muted);
  }
  .actions {
    display: flex;
    justify-content: flex-end;
    flex-wrap: wrap;
    gap: 8px;
    margin-top: 20px;
  }
  .btn {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    height: 36px;
    padding: 0 14px;
    border-radius: 9px;
    border: 1px solid var(--line-strong);
    font-size: 13.5px;
    font-weight: 550;
    color: var(--fg);
  }
  .btn:hover {
    background: var(--surface-2);
  }
  .btn.danger {
    border-color: transparent;
    background: var(--alarm);
    color: var(--alarm-fg);
  }
  .btn.danger:hover {
    filter: brightness(1.08);
  }
</style>

<script>
  import Icon from '../lib/Icon.svelte';
  import ModalDialog from './ModalDialog.svelte';
  import { layout, deleteWidgets } from '../lib/layout.svelte.js';
  import { t } from '../lib/i18n.js';

  const c = $derived(layout.confirm);
  const n = $derived(c?.ids.length ?? 0);
  // sections (#106): what they frame can stay or go with them
  const sections = $derived(c?.sections?.length ?? 0);
  const kept = $derived(c?.members?.length ?? 0); // framed widgets that are not selected
  const plain = $derived(n - sections); // widgets selected next to the section(s): deleted either way

  let confirmBtn = $state();

  $effect(() => confirmBtn?.focus());
</script>

<ModalDialog
  id="del-title"
  role="alertdialog"
  describedby="del-desc"
  width={sections ? 560 : 420}
  gap={0}
  padding={22}
  onclose={() => (layout.confirm = null)}
>
  <span class="ico"><Icon name={sections ? 'frame' : 'unplug'} size={20} /></span>
  <h2 id="del-title">
    {n > 1
      ? t('Delete {n} widgets?', { n })
      : c.names[0]
        ? t('Delete {name}?', { name: c.names[0] })
        : t('Delete this widget?')}
  </h2>
  {#if sections}
    <p id="del-desc">
      {#if kept}
        {kept === 1
          ? t('There is 1 more widget framed. Keep it on the page or delete it too.')
          : t('There are {n} more widgets framed. Keep them on the page or delete them too.', { n: kept })}
      {:else if plain}
        {t('Everything you selected will be deleted: sections ({sections}) and widgets ({widgets}).', {
          sections,
          widgets: plain,
        })}
      {:else}
        {t(sections === 1 ? 'The section frames no widgets.' : 'The sections frame no widgets.')}
      {/if}
      {#if kept && plain}
        {plain === 1
          ? t('You also selected 1 widget: it is deleted either way.')
          : t('You also selected {n} widgets: they are deleted either way.', { n: plain })}
      {/if}
      {#if c.wired}
        {t(
          'Some of the nodes you are deleting are wired to other nodes in Node-RED; deleting removes their wires when you apply.',
        )}
      {/if}
      {#if c.wiredMembers}
        {t('Framed widgets wired to other nodes in Node-RED: {n}. Deleting them removes their wires too.', {
          n: c.wiredMembers,
        })}
      {/if}
      {t('You can undo it with Ctrl+Z.')}
    </p>
    <div class="actions">
      <button class="btn" onclick={() => (layout.confirm = null)}>{t('Cancel')}</button>
      {#if kept}
        <button class="btn danger" onclick={() => deleteWidgets([...c.ids, ...c.members])}>
          <Icon name="trash-2" size={15} />
          {plain
            ? t('Delete the selection and what it frames ({n})', { n: kept })
            : t('Delete with its widgets ({n})', { n: kept })}
        </button>
      {/if}
      <button class="btn danger" bind:this={confirmBtn} onclick={() => deleteWidgets(c.ids)}>
        <Icon name="trash-2" size={15} />
        {plain
          ? kept
            ? t('Delete selection, keep framed widgets')
            : t('Delete selection')
          : kept
            ? t(sections === 1 ? 'Delete section only' : 'Delete sections only')
            : t(sections === 1 ? 'Delete section' : 'Delete sections')}
      </button>
    </div>
  {:else}
    <p id="del-desc">
      {n === 1
        ? t('It is wired to other nodes in Node-RED. Deleting removes the node and its wires when you apply.')
        : t(
            'Some of them are wired to other nodes in Node-RED. Deleting removes the nodes and their wires when you apply.',
          )}
      {t('You can undo it in the editor with Ctrl+Z.')}
    </p>
    <div class="actions">
      <button class="btn" onclick={() => (layout.confirm = null)}>{t('Cancel')}</button>
      <button class="btn danger" bind:this={confirmBtn} onclick={() => deleteWidgets(c.ids)}>
        <Icon name="trash-2" size={15} />
        {t('Delete')}
      </button>
    </div>
  {/if}
</ModalDialog>

<style>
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

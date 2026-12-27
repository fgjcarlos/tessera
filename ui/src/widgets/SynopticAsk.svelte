<script>
  // A synoptic command that asks first: its confirmation, or the number to send. Its own chunk, loaded when the diagram has one.
  import { t } from '../lib/i18n.js';

  let { it, label, onsend, onclose } = $props();
  const cmd = $derived(it.cmd);
  let v = $state(null);
  // without a min or a max the comparison is false
  const ok = $derived(!cmd.ask || (Number.isFinite(v) && !(v < cmd.min || v > cmd.max)));
  const focus = (n, on = true) => on && n.focus();
  function submit(e) {
    e.preventDefault();
    if (ok) onsend(v);
  }
</script>

<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
<form class="ask" data-unsent onsubmit={submit} onkeydown={(e) => e.key === 'Escape' && onclose()}>
  <div class="tile sy-dlg" role="alertdialog" aria-label={cmd.confirm || label}>
    <p>{cmd.confirm || label}</p>
    {#if cmd.ask}
      <input
        type="number"
        step="any"
        min={cmd.min}
        max={cmd.max}
        aria-label={t('Value')}
        aria-invalid={!ok}
        bind:value={v}
        use:focus
      />
    {/if}
    <div class="btns">
      <button type="button" onclick={onclose}>{t('Cancel')}</button>
      <button class="go" disabled={!ok} use:focus={!cmd.ask}>{t('Confirm')}</button>
    </div>
  </div>
</form>

<style>
  .ask {
    position: absolute;
    inset: 0;
    display: grid;
    place-items: center;
    background: color-mix(in srgb, var(--bg) 70%, transparent);
  }
  .sy-dlg {
    display: flex;
    flex-direction: column;
    gap: var(--gap);
    min-width: 200px;
    max-width: 90%;
    padding: var(--pad);
    font-size: 13px;
  }
  input {
    height: var(--ctl-h);
    padding: 0 10px;
    border: 1px solid var(--line-strong);
    border-radius: var(--r-8);
    background: var(--surface-2);
    color: var(--fg);
  }
  input[aria-invalid='true'] {
    border-color: var(--alarm);
  }
  .btns {
    display: flex;
    justify-content: flex-end;
    gap: var(--gap);
  }
  button {
    height: calc(2rem * var(--ctl-k));
    padding: 0 12px;
    border: 1px solid var(--line-strong);
    border-radius: var(--r-8);
    font-weight: 550;
  }
  .go {
    border-color: transparent;
    background: var(--accent);
    color: var(--accent-fg);
  }
  .go:disabled {
    opacity: 0.45;
  }
</style>

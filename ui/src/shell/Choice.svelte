<script>
  // One choice of a few, side by side, in the settings dialog.

  /** `options`: [value, text, …]. `font(value)`: the font of its text. `mark(option)`: a drawing before the text. */
  let { label, options, value, describedby, disabled, font, mark, onpick } = $props();
</script>

<div class="seg" role="radiogroup" aria-label={label} aria-describedby={describedby}>
  {#each options as o (o[0])}
    <button
      role="radio"
      aria-checked={value === o[0]}
      class:on={value === o[0]}
      style:font-family={font?.(o[0])}
      {disabled}
      onclick={() => onpick(o[0])}
    >
      {@render mark?.(o)}
      {o[1]}
    </button>
  {/each}
</div>

<style>
  .seg {
    display: inline-flex;
    flex-wrap: wrap;
    gap: 2px;
    padding: 2px;
    border-radius: 9px;
    background: var(--surface-2);
  }
  button {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    height: 26px;
    padding: 0 12px;
    border-radius: 7px;
    font-size: 12.5px;
    font-weight: 550;
    color: var(--muted);
  }
  button :global(svg rect) {
    fill: currentColor;
  }
  button :global(svg rect[stroke]) {
    fill: none;
  }
  button:hover:not(:disabled) {
    background: var(--surface-3);
    color: var(--fg);
  }
  button.on {
    background: var(--surface-3);
    color: var(--fg);
    box-shadow: inset 0 0 0 1px var(--accent);
  }
  button:disabled {
    opacity: 0.4;
    cursor: not-allowed;
  }
</style>

<script>
  // A section of the synoptic editor's inspector: title, and the look of its `.field` (a `.lbl` over an input or a select),
  // two by two inside a `.grid2`.
  let { title, label, children } = $props();
</script>

<section aria-label={label}>
  <h3>{title}</h3>
  {@render children()}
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
  section :global(.grid2) {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 8px;
  }
  section :global(.field) {
    display: flex;
    flex-direction: column;
    gap: 5px;
    margin-bottom: 8px;
  }
  section :global(.lbl) {
    font-size: 12px;
    color: var(--muted);
  }
  section :global(:is(input, select)) {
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
  section :global(:is(input, select):focus) {
    outline: none;
    border-color: var(--accent);
  }
</style>

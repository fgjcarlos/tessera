<script>
  // The box of a text field: border, hover, focus ring and error. The input inside is the caller's.
  // `tall`: it grows with what is inside, or with the tile (a text of several lines).
  let { invalid = false, tall = false, children } = $props();
</script>

<div class="field" class:invalid class:tall>{@render children()}</div>

<style>
  .field {
    position: relative;
    display: flex;
    align-items: center;
    height: var(--ctl-h);
    border-radius: var(--r-9);
    border: 1px solid var(--line-strong);
    background: var(--surface-2);
    transition:
      border-color 0.15s,
      box-shadow 0.15s;
  }
  .field.tall {
    flex: 1;
    align-items: stretch;
    height: auto;
    min-height: 0;
  }
  .field:hover {
    border-color: color-mix(in srgb, var(--accent) 45%, var(--line-strong));
  }
  .field:focus-within {
    border-color: var(--accent);
    box-shadow: 0 0 0 3px var(--accent-soft);
  }
  .field.invalid {
    border-color: var(--alarm);
    box-shadow: 0 0 0 3px color-mix(in srgb, var(--alarm) 16%, transparent);
  }
</style>

<script lang="ts">
  import type { Props, State } from './types';

  let { view, emit }: { view: { props: Props; state: State | null }; emit: (event: string, value: unknown) => void } =
    $props();
  const value = $derived(view.state?.value);
</script>

<div class="box">
  <button
    type="button"
    aria-label="Less"
    disabled={value !== undefined && value <= view.props.min}
    onclick={() => emit('step', -1)}
  >
    −
  </button>
  <div role="status"><span class="value">{value ?? '–'}</span><span class="unit">{view.props.unit}</span></div>
  <button
    type="button"
    aria-label="More"
    disabled={value !== undefined && value >= view.props.max}
    onclick={() => emit('step', 1)}
  >
    +
  </button>
</div>

<!-- The widget lives in a shadow root: styles stay inside, and the colours of the theme (var(--accent)…) get in -->
<style>
  .box {
    display: flex;
    height: 100%;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
  }
  .value {
    font-size: 32px;
    font-weight: 650;
    color: var(--fg);
  }
  .unit {
    margin-left: 4px;
    font-size: 14px;
    font-weight: 400;
    color: var(--muted);
  }
  button {
    width: 44px;
    height: 44px;
    border: 1px solid var(--line-strong);
    border-radius: 10px;
    background: var(--surface-2);
    color: var(--fg);
    font-size: 22px;
    cursor: pointer;
  }
  button:hover {
    border-color: var(--accent);
  }
  button:focus-visible {
    outline: 2px solid var(--accent);
    outline-offset: 2px;
  }
  button:disabled {
    opacity: 0.4;
    cursor: default;
  }
</style>

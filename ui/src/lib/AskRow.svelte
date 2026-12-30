<script>
  // Cancel and Confirm for a value that is not sent yet (#457): the switch and the slider show their question and put
  // this under it. No answer in 10 s cancels, so a question left open on a wall panel is not confirmed by the next
  // person; `value` starts that time again and `held` stops it (the slider is being dragged).
  import { onMount } from 'svelte';
  import { t } from './i18n.js';

  let { label, value, held = false, focus = false, onyes, onno } = $props();
  let no = $state();

  onMount(() => {
    if (focus) no.focus({ preventScroll: true }); // the safe answer
  });
  $effect(() => {
    void value;
    if (held) return;
    const timer = setTimeout(() => onno(), 10_000);
    return () => clearTimeout(timer);
  });
  // the second click of a double click opened nothing: it must not answer
  const answer = (e, fn) => e.detail < 2 && fn();
</script>

<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
<div role="group" aria-label={label} data-unsent class="ask" onkeydown={(e) => e.key === 'Escape' && onno()}>
  <div class="ask-in">
    <button type="button" class="ask-btn" bind:this={no} onclick={(e) => answer(e, onno)}>
      {t('Cancel')}
    </button>
    <button type="button" class="ask-btn ask-yes" onclick={(e) => answer(e, onyes)}>
      {t('Confirm')}
    </button>
  </div>
</div>

<style>
  .ask {
    container-type: inline-size;
    flex-shrink: 0;
    min-width: min(100%, 11rem);
  }
  .ask-in {
    display: flex;
    gap: var(--gap);
  }
  .ask-btn {
    flex: 1 1 0;
    height: calc(2rem * var(--ctl-k));
    padding: 0 0.5rem;
    border-width: 1px;
    border-style: solid;
    border-color: var(--line-strong);
    border-radius: var(--r-8);
    font-size: 13px;
    font-weight: 550;
    white-space: nowrap;
    cursor: pointer;
  }
  .ask-yes {
    border-color: transparent;
    background: var(--accent);
    color: var(--accent-fg);
  }
  @media (hover: hover) {
    .ask-btn:not(.ask-yes):hover {
      background: var(--surface-3);
    }
    .ask-yes:hover {
      filter: brightness(1.08);
    }
  }
  /* half a phone: each button as wide as its word */
  @container (max-width: 10.5rem) {
    .ask-in {
      gap: 4px;
    }
    .ask-btn {
      flex: 1 1 auto;
      padding: 0 2px;
      font-size: 12px;
    }
  }
</style>

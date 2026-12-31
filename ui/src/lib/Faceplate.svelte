<script>
  // The modal dialog of a faceplate (equipment card, synoptic symbol): scrim, focus trap, header with its close button, and
  // the look of the parts both have (labels, signal names, command buttons). What it shows is the caller's.
  import { onMount } from 'svelte';
  import { portal } from './portal.js';
  import Icon from './Icon.svelte';
  import { t } from './i18n.js';

  /**
   * `tone`: the colour of the state; `stripe` paints it on the left edge. `theme`: `data-eq` (equipment.css).
   * `onescape`: true when Escape only cancelled something inside. Snippets: `lead` (before the title), `sub` (under it), `footer`.
   */
  let { id, title, tone, theme, stripe, width, animated, onescape, onclose, lead, sub, children, footer } = $props();
  let box;

  const focusables = () => [
    ...box.querySelectorAll('button:not([disabled]), [href], input, select, textarea, [tabindex]:not([tabindex="-1"])'),
  ];
  function onkey(ev) {
    if (ev.key === 'Escape') {
      ev.preventDefault();
      ev.stopPropagation();
      if (!onescape?.()) onclose();
    } else if (ev.key === 'Tab') {
      // a focus trap: Tab and Shift+Tab stay inside the dialog
      const list = focusables();
      const at = list.indexOf(document.activeElement);
      if (!list.length) return ev.preventDefault();
      if (at === -1 || (ev.shiftKey && at === 0) || (!ev.shiftKey && at === list.length - 1)) {
        ev.preventDefault();
        list[at === -1 || !ev.shiftKey ? 0 : list.length - 1].focus();
      }
    }
  }
  onMount(() => box.querySelector('.x').focus());
</script>

<svelte:window onkeydown={onkey} />

<div class="scrim" class:animated use:portal onpointerdown={(ev) => ev.target === ev.currentTarget && onclose()}>
  <div
    class="tile fp"
    class:stripe
    bind:this={box}
    role="dialog"
    aria-modal="true"
    aria-labelledby={id}
    data-eq={theme}
    style:--c={tone}
    style:width="min({width}px, 100%)"
  >
    <header>
      {@render lead?.()}
      <div class="ti">
        <h2 {id}>{title}</h2>
        {@render sub()}
      </div>
      <button class="x" type="button" aria-label={t('Close faceplate')} onclick={onclose}>
        <Icon name="x" size={16} />
      </button>
    </header>
    {@render children()}
    <footer>{@render footer()}</footer>
  </div>
</div>

<style>
  .scrim {
    position: fixed;
    inset: 0;
    z-index: 70;
    display: grid;
    place-items: center;
    padding: 12px;
    background: color-mix(in srgb, var(--bg) 72%, transparent);
  }
  .fp {
    display: flex;
    flex-direction: column;
    gap: 14px;
    max-height: 100%;
    padding: 16px 18px;
    overflow: auto;
    background: var(--surface);
    border-color: var(--line-strong);
    box-shadow: 0 24px 60px -16px rgb(0 0 0 / 0.55);
  }
  .fp.stripe {
    box-shadow:
      inset 3px 0 0 var(--c),
      0 24px 60px -16px rgb(0 0 0 / 0.55);
  }
  header {
    display: flex;
    align-items: center;
    gap: 14px;
  }
  .ti {
    flex: 1;
    min-width: 0;
  }
  h2 {
    margin: 0;
    font-size: 17px;
    font-weight: 650;
    letter-spacing: -0.01em;
  }
  .ti :global(p) {
    margin: 2px 0 0;
    font-size: 12px;
    color: var(--muted);
  }
  .x {
    display: grid;
    place-items: center;
    align-self: flex-start;
    width: 32px;
    height: 32px;
    margin: -4px -6px 0 0;
    border-radius: var(--r-8);
    color: var(--muted);
  }
  .x:hover {
    background: var(--surface-2);
    color: var(--fg);
  }
  .fp :global(button:focus-visible),
  .fp :global(input:focus-visible) {
    outline: 2px solid var(--accent);
    outline-offset: 2px;
  }

  /* what both faceplates have inside. Only what they share: a rule here wins over the caller's */
  .fp :global(.lab) {
    font-size: 10.5px;
    font-weight: 650;
    letter-spacing: 0.06em;
    text-transform: uppercase;
    color: var(--muted);
  }
  .fp :global(.cap) {
    margin: 6px 0 0;
    font-size: 11px;
    color: var(--faint);
  }
  .fp :global(.ro) {
    display: flex;
    align-items: center;
    gap: 5px;
    font-size: 12px;
    color: var(--muted);
  }
  /* a command on its way, or not answered (#479) */
  .fp :global(.ord) {
    margin: 0 0 10px;
    font-weight: 600;
  }
  .fp :global(.ord svg) {
    flex: none;
  }
  .fp :global(.ord.no svg) {
    color: var(--warn);
  }
  .fp :global(.dim) {
    opacity: 0.55;
  }
  .fp :global(.sg) {
    border-top: 1px solid var(--line);
  }
  .fp :global(.sn b) {
    display: block;
    font-size: 13px;
    font-weight: 600;
  }
  .fp :global(.sn small) {
    display: block;
    overflow: hidden;
    font-size: 11px;
    color: var(--muted);
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .fp :global(.cmd),
  .fp :global(.cf) {
    display: flex;
    align-items: center;
    gap: 8px;
  }
  .fp :global(.cmd button) {
    flex: 1;
  }
  .fp :global(.cf p) {
    flex: 1;
    margin: 0;
    font-size: 13.5px;
    font-weight: 600;
  }
  .fp :global(.cmd button),
  .fp :global(.cf button) {
    height: 36px;
    padding: 0 16px;
    border: 1px solid var(--line-strong);
    border-radius: var(--r-8);
    font-size: 13px;
    font-weight: 600;
  }
  .fp :global(.go) {
    background: var(--accent);
    color: var(--accent-fg);
  }
  .fp :global(.ghost:hover:not(:disabled)) {
    background: var(--surface-2);
  }
  .fp :global(button:disabled) {
    opacity: 0.4;
    cursor: not-allowed;
  }

  .animated {
    animation: fp-fade 0.18s ease-out;
  }
  .animated .fp {
    animation: fp-in 0.28s cubic-bezier(0.16, 1, 0.3, 1);
  }
  @keyframes fp-fade {
    from {
      opacity: 0;
    }
  }
  @keyframes fp-in {
    from {
      opacity: 0;
      transform: translateY(10px) scale(0.985);
    }
  }
  @media (prefers-reduced-motion: reduce) {
    .animated,
    .animated .fp {
      animation: none;
    }
  }
</style>

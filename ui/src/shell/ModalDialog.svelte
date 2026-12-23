<script>
  // A modal dialog of the builder (media, versions, schedules, confirm a delete): backdrop, focus trap, Escape, the focus back
  // where it was when it closes, and the header. The caller unmounts it to close it, and may place the focus inside with `el`.
  import { onMount } from 'svelte';
  import Icon from '../lib/Icon.svelte';
  import { t } from '../lib/i18n.js';

  /**
   * `id`: of the title. `title`: draws the header; without it the caller draws an element with that id.
   * `width`, `height` in px, never over the window; `fill`: always that tall. `onescape`: true when Escape cancelled something inside.
   */
  let {
    id,
    title,
    icon,
    sub,
    role = 'dialog',
    describedby,
    close = t('Close'),
    width,
    height,
    fill = false,
    gap = 10,
    padding = 18,
    onescape,
    onclose,
    children,
    el = $bindable(),
  } = $props();

  onMount(() => {
    const previous = document.activeElement;
    return () => previous?.focus?.();
  });

  const FOCUSABLE =
    ['button', 'input', 'select', 'textarea'].map((t) => `${t}:not([disabled])`).join() + ', [href], [tabindex="0"]';

  function onkeydown(e) {
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation(); // the builder's shortcuts must not see it (it would clear the selection)
      if (!onescape?.()) onclose();
      return;
    }
    if (e.key !== 'Tab' || !el) return;
    // focus trap: Tab cycles inside the dialog and never reaches the builder behind it
    const items = [...el.querySelectorAll(FOCUSABLE)].filter((x) => x.offsetParent && !x.closest('[inert]'));
    if (!items.length) return;
    const i = items.indexOf(document.activeElement);
    if (e.shiftKey && i <= 0) {
      e.preventDefault();
      items.at(-1).focus();
    } else if (!e.shiftKey && i === items.length - 1) {
      e.preventDefault();
      items[0].focus();
    }
  }
</script>

<div class="backdrop" role="presentation" onclick={onclose}></div>
<div
  class="dialog bui"
  bind:this={el}
  {role}
  aria-modal="true"
  aria-labelledby={id}
  aria-describedby={describedby}
  tabindex="-1"
  style:gap="{gap}px"
  style:padding="{padding}px"
  style:width="min({width}px, calc(100vw - 32px))"
  style:height={fill ? `min(${height}px, calc(100vh - 32px))` : undefined}
  style:max-height={height && !fill ? `min(${height}px, calc(100vh - 32px))` : undefined}
  {onkeydown}
>
  {#if title}
    <header role="presentation">
      {#if icon}<Icon name={icon} size={16} />{/if}
      <h2 {id}>{title}</h2>
      <span class="sub">{sub}</span>
      <button class="close" onclick={onclose} aria-label={close} title={close}>
        <Icon name="x" size={16} />
      </button>
    </header>
  {/if}
  {@render children()}
</div>

<style>
  .backdrop {
    position: fixed;
    inset: 0;
    z-index: 70;
    background: rgb(0 0 0 / 0.45);
  }
  .dialog {
    position: fixed;
    top: 50%;
    left: 50%;
    z-index: 71;
    display: flex;
    flex-direction: column;
    border-radius: 16px;
    border: 1px solid var(--line-strong);
    background: var(--surface);
    color: var(--fg);
    box-shadow: 0 30px 80px -20px rgb(0 0 0 / 0.6);
    transform: translate(-50%, -50%);
    animation: pop 0.15s ease-out;
  }
  .dialog:focus {
    outline: none;
  }
  @keyframes pop {
    from {
      opacity: 0;
      transform: translate(-50%, -48%) scale(0.98);
    }
  }
  header {
    display: flex;
    align-items: center;
    gap: 8px;
  }
  h2 {
    margin: 0;
    font-size: 16px;
    font-weight: 600;
  }
  .sub {
    flex: 1;
    font-size: 12px;
    color: var(--faint);
  }
  .close {
    display: grid;
    place-items: center;
    width: 30px;
    height: 30px;
    border-radius: 8px;
    color: var(--muted);
  }
  .close:hover {
    background: var(--surface-2);
    color: var(--fg);
  }
  .close:focus-visible {
    outline: 2px solid var(--accent);
    outline-offset: 1px;
  }
</style>

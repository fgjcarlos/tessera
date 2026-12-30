<script>
  import { emit } from '../lib/store.svelte.js';
  import Icon from '../lib/Icon.svelte';
  import { echoGuard } from './echo.svelte.js';
  import AskRow from '../lib/AskRow.svelte';
  import { tick } from 'svelte';
  import { t } from '../lib/i18n.js';

  let { w } = $props();
  const echo = echoGuard(() => w.state?.value);
  const on = $derived(!!echo.show(w.state?.value));
  let next = $state(null); // #457: the value waiting for its Confirm; fixed when asked, whatever arrives meanwhile
  let button = $state();
  let box = $state();

  $effect(() => {
    if (w.props.disabled) next = null; // the flow locked it: there is nothing left to confirm
  });

  function send(v) {
    echo.sent(v);
    emit(w.id, 'change', v);
  }
  function toggle() {
    if (w.props.disabled) return;
    if (w.props.confirm) next = !on;
    else send(!on);
  }
  async function close(yes) {
    const v = next;
    const back = box?.contains(document.activeElement);
    next = null;
    if (yes && v !== null && !w.props.disabled) send(v);
    await tick();
    if (back) button?.focus({ preventScroll: true });
  }
</script>

{#if next !== null}
  <div class="tile s-box flex h-full w-full flex-col justify-center overflow-hidden px-(--pad-lg)" bind:this={box}>
    <div class="s-row flex flex-col gap-(--gap)">
      <p class="s-text min-w-0 overflow-hidden text-[15px] font-medium">
        <span class="s-two" title={w.props.confirm}>
          {w.props.confirm} <span class="text-accent">{t(next ? 'On' : 'Off')}</span>
        </span>
      </p>
      <AskRow
        label="{w.props.confirm} {t(next ? 'On' : 'Off')}"
        value={next}
        focus
        onyes={() => close(true)}
        onno={() => close(false)}
      />
    </div>
  </div>
{:else}
  <button
    bind:this={button}
    role="switch"
    aria-checked={on}
    onclick={toggle}
    disabled={w.props.disabled}
    class="tile s-box s-switch flex h-full w-full items-center px-(--pad-lg)"
  >
    {#if w.props.icon}
      <span class="s-chip grid shrink-0 place-items-center {on ? 'text-accent' : 'bg-surface-3 text-muted'}" class:on>
        <Icon name={w.props.icon} size={19} />
      </span>
    {/if}
    <span class="min-w-0 flex-1">
      <span class="s-name s-two text-[15px] font-medium" data-inline="label">{w.props.label}</span>
      <span class="s-state block truncate text-sm {on ? 'text-accent' : 'text-muted'}">
        {w.props.description || t(on ? 'On' : 'Off')}
      </span>
    </span>
    <span class="s-track relative shrink-0 rounded-full {on ? 'bg-accent' : 'bg-surface-3'}" class:on>
      <span class="s-knob absolute size-5 rounded-full"></span>
    </span>
  </button>
{/if}

<!-- Not utilities: the ones only this widget uses would be in the stylesheet that every dashboard downloads (#477). -->
<style>
  .s-box {
    container-type: inline-size;
  }
  .s-switch {
    gap: 1rem;
    text-align: left;
  }
  .s-switch:disabled {
    opacity: 0.5;
  }
  .s-two {
    display: -webkit-box;
    overflow: hidden;
    -webkit-box-orient: vertical;
    -webkit-line-clamp: 2;
    line-clamp: 2;
  }
  .s-text,
  .s-name {
    line-height: 1.375;
  }
  .s-row,
  .s-text {
    min-height: 0;
  }
  .s-state {
    margin-top: 0.125rem;
  }
  .s-chip {
    width: 2.5rem;
    height: 2.5rem;
    border-radius: var(--r-12);
  }
  .s-chip.on {
    background: var(--accent-soft);
  }
  .s-track {
    width: 3rem;
    height: 1.75rem;
  }
  .s-track:not(.on) {
    box-shadow: inset 0 0 0 1px var(--line-strong);
  }
  .s-chip,
  .s-track {
    transition:
      color 0.2s cubic-bezier(0.4, 0, 0.2, 1),
      background-color 0.2s cubic-bezier(0.4, 0, 0.2, 1);
  }
  .s-knob {
    top: 0.25rem;
    left: 0.25rem;
    background: #fff;
    box-shadow:
      0 4px 6px -1px rgb(0 0 0 / 0.1),
      0 2px 4px -2px rgb(0 0 0 / 0.1);
    transition: translate 0.2s cubic-bezier(0, 0, 0.2, 1);
  }
  .on > .s-knob {
    translate: 1.25rem 0;
  }
  @container (min-width: 24rem) {
    .s-row {
      flex-direction: row;
      align-items: center;
      justify-content: space-between;
    }
  }
  /* half a phone wide there is no room for the icon and the name: the name goes first */
  @container (max-width: 12rem) {
    .s-chip {
      display: none;
    }
    .s-name {
      -webkit-line-clamp: 3;
      line-clamp: 3;
      hyphens: auto;
      overflow-wrap: anywhere;
    }
  }
  @container (max-width: 8rem) {
    .s-name {
      margin-right: -8px; /* half of the gap to the switch */
      font-size: 13px;
    }
  }
</style>

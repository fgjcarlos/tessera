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
  <div class="tile @container flex h-full w-full flex-col justify-center overflow-hidden px-(--pad-lg)" bind:this={box}>
    <div class="flex min-h-0 flex-col gap-(--gap) @sm:flex-row @sm:items-center @sm:justify-between">
      <p class="min-h-0 min-w-0 overflow-hidden text-[15px] leading-snug font-medium">
        <span class="line-clamp-2" title={w.props.confirm}>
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
    class="tile @container flex h-full w-full items-center gap-4 px-(--pad-lg) text-left transition-colors hover:border-line-strong disabled:opacity-50"
  >
    {#if w.props.icon}
      <span
        class="s-chip grid size-10 shrink-0 place-items-center rounded-(--r-12) transition-colors duration-200 {on
          ? 'bg-accent-soft text-accent'
          : 'bg-surface-3 text-muted'}"
      >
        <Icon name={w.props.icon} size={19} />
      </span>
    {/if}
    <span class="min-w-0 flex-1">
      <span class="s-name line-clamp-2 text-[15px] leading-snug font-medium" data-inline="label">{w.props.label}</span>
      <span class="mt-0.5 block truncate text-sm {on ? 'text-accent' : 'text-muted'}">
        {w.props.description || t(on ? 'On' : 'Off')}
      </span>
    </span>
    <span
      class="relative h-7 w-12 shrink-0 rounded-full transition-colors duration-200 {on
        ? 'bg-accent'
        : 'bg-surface-3 ring-1 ring-line-strong ring-inset'}"
    >
      <span
        class="absolute top-1 left-1 size-5 rounded-full bg-white shadow-md transition-transform duration-200 ease-out {on
          ? 'translate-x-5'
          : ''}"
      ></span>
    </span>
  </button>
{/if}

<style>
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

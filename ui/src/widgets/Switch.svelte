<script>
  import { emit } from '../lib/store.svelte.js';
  import Icon from '../lib/Icon.svelte';
  import { echoGuard } from './echo.svelte.js';
  import { t } from '../lib/i18n.js';

  let { w } = $props();
  const echo = echoGuard(() => w.state?.value);
  const on = $derived(!!echo.show(w.state?.value));

  function toggle() {
    if (w.props.disabled) return;
    const next = !on;
    echo.sent(next);
    emit(w.id, 'change', next);
  }
</script>

<button
  role="switch"
  aria-checked={on}
  onclick={toggle}
  disabled={w.props.disabled}
  class="tile flex h-full w-full items-center gap-4 px-(--pad-lg) text-left transition-colors hover:border-line-strong disabled:opacity-50"
>
  {#if w.props.icon}
    <span
      class="grid size-10 shrink-0 place-items-center rounded-(--r-12) transition-colors duration-200 {on
        ? 'bg-accent-soft text-accent'
        : 'bg-surface-3 text-muted'}"
    >
      <Icon name={w.props.icon} size={19} />
    </span>
  {/if}
  <span class="min-w-0 flex-1">
    <span class="line-clamp-2 block text-[15px] leading-snug font-medium" data-inline="label">{w.props.label}</span>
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

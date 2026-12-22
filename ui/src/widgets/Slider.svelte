<script>
  import { emit } from '../lib/store.svelte.js';
  import { fmt } from '../lib/format.js';
  import { echoGuard } from './echo.svelte.js';

  let { w } = $props();
  let dragging = $state(false);
  let local = $state(0);

  const echo = echoGuard(() => w.state?.value);
  const value = $derived(dragging ? local : echo.show(w.state?.value ?? w.props.min));
  const pct = $derived(((value - w.props.min) / (w.props.max - w.props.min || 1)) * 100);
  const decimals = $derived(String(w.props.step).split('.')[1]?.length ?? 0);

  function input(e) {
    dragging = true;
    local = Number(e.currentTarget.value);
  }
  function commit() {
    if (!dragging) return;
    dragging = false;
    echo.sent(local);
    emit(w.id, 'change', local);
  }
</script>

<div class="tile flex h-full flex-col justify-center gap-(--gap-lg) px-(--pad-lg)">
  <div class="flex items-baseline justify-between gap-3">
    <span class="truncate text-[15px] font-medium" data-inline="label">{w.props.label}</span>
    <span class="num shrink-0 text-lg font-semibold tracking-tight">
      {fmt(value, decimals)}<span class="ml-1 text-sm font-normal text-muted">{w.props.unit}</span>
    </span>
  </div>
  <!-- the input is invisible, so its thumb shows the focus -->
  <div class="group relative h-6">
    <div class="absolute inset-x-0 top-1/2 h-1.5 -translate-y-1/2 rounded-full bg-surface-3">
      <div class="h-full rounded-full bg-accent" style:width="{pct}%"></div>
    </div>
    <div
      class="pointer-events-none absolute top-1/2 size-5 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-accent bg-white shadow-md transition-transform group-has-[:focus-visible]:outline-2 group-has-[:focus-visible]:outline-offset-2 group-has-[:focus-visible]:outline-accent {dragging
        ? 'scale-110'
        : ''}"
      style:left="calc(10px + (100% - 20px) * {pct / 100})"
    ></div>
    <input
      type="range"
      class="absolute inset-0 w-full cursor-pointer opacity-0"
      min={w.props.min}
      max={w.props.max}
      step={w.props.step}
      {value}
      disabled={w.props.disabled}
      oninput={input}
      onchange={commit}
      onpointerup={commit}
      aria-label={w.props.label}
      aria-valuetext={`${fmt(value, decimals)} ${w.props.unit ?? ''}`.trim()}
    />
  </div>
</div>

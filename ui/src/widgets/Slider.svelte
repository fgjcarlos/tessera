<script>
  import { emit } from '../lib/store.svelte.js';
  import { fmt } from '../lib/format.js';
  import { echoGuard } from './echo.svelte.js';
  import AskRow from '../lib/AskRow.svelte';
  import { onDestroy, untrack } from 'svelte';

  const GAP = 200; // ms between two values sent while dragging

  let { w } = $props();
  const id = untrack(() => w.id);
  let dragging = $state(false);
  let asking = $state(false); // #457: `local` waits for its Confirm
  let local = $state(0);
  let range = $state();
  let row = $state();

  const echo = echoGuard(() => w.state?.value);
  const server = $derived(echo.show(w.state?.value ?? w.props.min));
  const value = $derived(dragging || asking ? local : server);
  const pct = $derived(((value - w.props.min) / (w.props.max - w.props.min || 1)) * 100);
  const decimals = $derived(String(w.props.step).split('.')[1]?.length ?? 0);
  // a slider that asks sends nothing before the answer
  const live = $derived(w.props.sendOn === 'drag' && !w.props.confirm);

  let timer; // while it runs nothing is sent
  let last; // the last value sent in this drag
  let released = false;

  $effect(() => {
    if (!w.props.disabled) return;
    clearTimeout(timer);
    timer = undefined;
    dragging = asking = false;
  });
  // released less than GAP ago and the page changed: the final value still goes
  onDestroy(() => {
    clearTimeout(timer);
    if (timer && dragging && released && local !== last) emit(id, 'change', local);
  });

  function send() {
    echo.sent(local);
    emit(id, 'change', local);
  }
  // Sends the value of the drag, then again every GAP while it changes. The end of the drag waits for its turn too: a
  // key held down is a release per step.
  function step() {
    timer = undefined;
    if (local !== last) {
      last = local;
      send();
      timer = setTimeout(step, GAP);
    }
    if (released) dragging = false;
  }
  function input(e) {
    if (!dragging) last = undefined;
    dragging = true;
    released = false;
    local = Number(e.currentTarget.value);
    if (live && !timer) step();
  }
  function commit() {
    if (!dragging) return;
    if (live) {
      released = true;
      if (!timer) step();
      return;
    }
    dragging = false;
    if (w.props.confirm) asking = local !== server;
    else send();
  }
  function close(yes) {
    if (!asking) return;
    if (row?.contains(document.activeElement)) range?.focus({ preventScroll: true });
    asking = dragging = false;
    if (yes && !w.props.disabled) send();
  }
</script>

<div
  class="tile flex h-full flex-col justify-center px-(--pad-lg) {asking ? 'gap-1 overflow-hidden' : 'gap-(--gap-lg)'}"
>
  <div class="flex justify-between gap-3 {asking ? 'shrink-0 items-center' : 'items-baseline'}">
    {#if asking}
      <!-- the focus stays on the slider, so the question is announced -->
      <span role="alert" class="line-clamp-2 text-[13px] leading-tight font-medium" title={w.props.confirm}>
        {w.props.confirm}
      </span>
    {:else}
      <span class="truncate text-[15px] font-medium" data-inline="label">{w.props.label}</span>
    {/if}
    <span class="num shrink-0 text-lg font-semibold tracking-tight">
      {fmt(value, decimals)}<span class="ml-1 text-sm font-normal text-muted">{w.props.unit}</span>
    </span>
  </div>
  <!-- the input is invisible, so its thumb shows the focus -->
  <!-- while it asks, a low tile gives up the track before the question and its buttons -->
  <div class="group relative {asking ? 'h-5 min-h-0 overflow-clip [overflow-clip-margin:4px]' : 'h-6'}">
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
      bind:this={range}
      class="absolute inset-0 w-full cursor-pointer opacity-0"
      min={w.props.min}
      max={w.props.max}
      step={w.props.step}
      {value}
      disabled={w.props.disabled}
      oninput={input}
      onchange={commit}
      onpointerup={commit}
      onkeydown={(e) => e.key === 'Escape' && close(false)}
      aria-label={w.props.label}
      aria-valuetext={`${fmt(value, decimals)} ${w.props.unit ?? ''}`.trim()}
    />
  </div>
  {#if asking}
    <div class="shrink-0" bind:this={row}>
      <AskRow
        label={w.props.confirm}
        value={local}
        held={dragging}
        onyes={() => close(true)}
        onno={() => close(false)}
      />
    </div>
  {/if}
</div>

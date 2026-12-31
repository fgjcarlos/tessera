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

<div class="tile s-root flex h-full flex-col justify-center px-(--pad-lg)" class:asking>
  <div class="s-head flex justify-between gap-3">
    {#if asking}
      <!-- the focus stays on the slider, so the question is announced -->
      <span role="alert" class="s-ask text-[13px] font-medium" title={w.props.confirm}>
        {w.props.confirm}
      </span>
    {:else}
      <span class="truncate text-[15px] font-medium" data-inline="label">{w.props.label}</span>
    {/if}
    <span class="num s-value shrink-0 font-semibold tracking-tight">
      {fmt(value, decimals)}<span class="s-unit text-sm text-muted">{w.props.unit}</span>
    </span>
  </div>
  <!-- the input is invisible, so its thumb shows the focus -->
  <!-- while it asks, a low tile gives up the track before the question and its buttons -->
  <!-- only the track is dimmed: the value is still live, and read -->
  <div class="s-track relative" class:opacity-50={w.props.disabled}>
    <div class="s-line absolute rounded-full bg-surface-3">
      <div class="h-full rounded-full bg-accent" style:width="{pct}%"></div>
    </div>
    <div
      class="s-thumb absolute size-5 rounded-full"
      class:dragging
      style:left="calc(10px + (100% - 20px) * {pct / 100})"
    ></div>
    <input
      type="range"
      bind:this={range}
      class="s-range absolute inset-0 w-full"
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

<!-- Not utilities: the ones only this widget uses would be in the stylesheet that every dashboard downloads (#477). -->
<style>
  .s-root {
    gap: var(--gap-lg);
  }
  .s-head {
    align-items: baseline;
  }
  .s-ask {
    display: -webkit-box;
    overflow: hidden;
    -webkit-box-orient: vertical;
    -webkit-line-clamp: 2;
    line-clamp: 2;
    line-height: 1.25;
  }
  .s-value {
    font-size: 1.125rem;
    line-height: calc(1.75 / 1.125);
  }
  .s-unit {
    margin-left: 0.25rem;
    font-weight: 400;
  }
  .s-track {
    height: 1.5rem;
  }
  .s-line {
    inset-inline: 0;
    top: 50%;
    height: 0.375rem;
    translate: 0 -50%;
  }
  .s-thumb {
    top: 50%;
    translate: -50% -50%;
    border: 2px solid var(--accent);
    background: #fff;
    box-shadow:
      0 4px 6px -1px rgb(0 0 0 / 0.1),
      0 2px 4px -2px rgb(0 0 0 / 0.1);
    pointer-events: none;
    transition: scale 0.15s cubic-bezier(0.4, 0, 0.2, 1);
  }
  .s-thumb.dragging {
    scale: 1.1;
  }
  .s-track:has(:focus-visible) .s-thumb {
    outline: 2px solid var(--accent);
    outline-offset: 2px;
  }
  .s-range {
    cursor: pointer;
    opacity: 0;
  }
  .asking {
    gap: 0.25rem;
    overflow: hidden;
  }
  .asking .s-head {
    flex-shrink: 0;
    align-items: center;
  }
  .asking .s-track {
    height: 1.25rem;
    min-height: 0;
    overflow: clip;
    overflow-clip-margin: 4px;
  }
</style>

<script>
  import { fill, markdown } from '../lib/text.js';
  import Icon from '../lib/Icon.svelte';

  let { w } = $props();
  const p = $derived(w.props);
  const text = $derived(fill(p.format, w.state?.value));
  const html = $derived(p.markdown ? markdown(text) : null);

  const palette = {
    neutral: 'var(--fg)',
    accent: 'var(--accent)',
    success: 'var(--ok)',
    warning: 'var(--warn)',
    danger: 'var(--alarm)',
  };
  const color = $derived(palette[p.color] ?? palette.neutral);
  const align = $derived(['left', 'center', 'right'].includes(p.align) ? p.align : 'left');
  const size = $derived(['sm', 'md', 'lg', 'xl'].includes(p.size) ? p.size : 'md');
</script>

<div
  class="tile flex h-full flex-col justify-center gap-1 overflow-hidden px-(--pad-lg) py-(--pad-sm)"
  style:text-align={align}
  role="status"
  aria-live="polite"
>
  {#if p.label || p.icon}
    <div
      class="flex items-center gap-2"
      class:justify-center={align === 'center'}
      class:justify-end={align === 'right'}
    >
      {#if p.icon}<Icon name={p.icon} size={15} class="-mr-0.5 shrink-0 text-muted" />{/if}
      {#if p.label}<span class="truncate text-[13px] font-medium text-muted" data-inline="label">{p.label}</span>{/if}
    </div>
  {/if}
  {#if html !== null}
    <div class="txt rich t-{size} min-h-0 overflow-y-auto" style:color data-inline="format">{@html html}</div>
  {:else}
    <div class="txt t-{size} min-h-0 overflow-y-auto" style:color data-inline="format">{text || '—'}</div>
  {/if}
</div>

<style>
  .txt {
    font-weight: 600;
    letter-spacing: -0.01em;
    line-height: 1.25;
    overflow-wrap: anywhere;
    white-space: pre-line;
  }
  .t-sm {
    font-size: 14px;
    font-weight: 500;
  }
  .t-md {
    font-size: 18px;
  }
  .t-lg {
    font-size: 24px;
  }
  .t-xl {
    font-size: 32px;
    letter-spacing: -0.02em;
  }
  .rich {
    font-weight: 400;
    white-space: normal;
    line-height: 1.45;
  }
  .rich :global(p),
  .rich :global(h1),
  .rich :global(h2),
  .rich :global(h3) {
    margin: 0;
  }
  .rich > :global(* + *) {
    margin-top: 0.4em;
  }
  /* Headings step up the widget's own scale (14/18/24/32), capped at 32: no new sizes. */
  .rich :global(:is(h1, h2, h3)) {
    font-weight: 650;
    line-height: 1.2;
  }
  .t-sm :global(h1),
  .t-md :global(h2) {
    font-size: 24px;
  }
  .t-sm :global(h2),
  .t-md :global(h3) {
    font-size: 18px;
  }
  .t-sm :global(h3) {
    font-size: 14px;
  }
  .t-md :global(h1),
  .t-lg :global(:is(h1, h2)),
  .t-xl :global(:is(h1, h2, h3)) {
    font-size: 32px;
  }
  .t-lg :global(h3) {
    font-size: 24px;
  }
  .rich :global(ul),
  .rich :global(ol) {
    margin: 0;
    padding-left: 1.2em;
  }
  .rich :global(ul) {
    list-style: disc;
  }
  .rich :global(ol) {
    list-style: decimal;
  }
  .rich :global(strong) {
    font-weight: 650;
  }
  .rich :global(code) {
    padding: 0.05em 0.35em;
    border-radius: var(--r-5);
    background: var(--surface-3);
    font-size: 0.88em;
  }
  .rich :global(a) {
    color: var(--accent);
    text-decoration: underline;
    text-underline-offset: 2px;
  }
</style>

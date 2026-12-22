<script>
  import { emit } from '../lib/store.svelte.js';
  import Icon from '../lib/Icon.svelte';
  import { echoGuard } from './echo.svelte.js';
  import { t } from '../lib/i18n.js';

  let { w } = $props();
  const p = $derived(w.props);

  // Same rules as hexColor() in nodes/controls.js: '#rgb' / '#rrggbb' → lowercase '#rrggbb'.
  function hex(v) {
    const m = typeof v === 'string' && /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(v.trim());
    if (!m) return null;
    const h = m[1].toLowerCase();
    return '#' + (h.length === 3 ? [...h].map((c) => c + c).join('') : h);
  }
  // msg.ui may send the swatches as an array or a comma separated string
  const swatches = $derived(
    (Array.isArray(p.swatches) ? p.swatches : String(p.swatches ?? '').split(/[\s,]+/)).map(hex).filter(Boolean),
  );
  const echo = echoGuard(() => w.state?.value);
  const value = $derived(echo.show(hex(w.state?.value)));
  const custom = $derived(p.custom !== false);
  const isCustom = $derived(!!value && !swatches.includes(value));
  const uid = `co-${w.id}`;

  function pick(v) {
    v = hex(v);
    if (!v || p.disabled || v === value) return;
    echo.sent(v);
    emit(w.id, 'change', v);
  }
</script>

<div class="tile flex h-full flex-col justify-center gap-(--gap) px-(--pad-lg)" class:opacity-50={p.disabled}>
  <div class="flex items-center gap-2">
    {#if p.icon}<Icon name={p.icon} size={15} class="-mr-0.5 shrink-0 text-muted" />{/if}
    <span class="truncate text-[13px] font-medium text-muted" id="{uid}-label" data-inline="label">{p.label}</span>
    {#if value}<span class="ml-auto font-mono text-xs text-faint">{value}</span>{/if}
  </div>
  <div class="sw-row" role="radiogroup" aria-labelledby="{uid}-label">
    {#each swatches as c (c)}
      <button
        class="sw"
        role="radio"
        aria-checked={c === value}
        aria-label={c}
        title={c}
        disabled={p.disabled}
        style:--c={c}
        onclick={() => pick(c)}
      ></button>
    {/each}
    {#if custom}
      <label class="sw sw-custom" class:on={isCustom} title={t('Custom colour')} style:--c={isCustom ? value : null}>
        {#if !isCustom}<Icon name="pipette" size={14} />{/if}
        <input
          type="color"
          aria-label={t('Custom colour')}
          disabled={p.disabled}
          value={value ?? '#000000'}
          onchange={(ev) => pick(ev.currentTarget.value)}
        />
      </label>
    {/if}
  </div>
</div>

<style>
  .sw-row {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
  }
  .sw {
    position: relative;
    display: grid;
    place-items: center;
    width: calc(28px * var(--ctl-k, 1));
    height: calc(28px * var(--ctl-k, 1));
    border-radius: 999px;
    background: var(--c);
    box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--fg) 18%, transparent);
    transition: box-shadow 0.15s;
  }
  .sw[aria-checked='true'],
  .sw-custom.on {
    box-shadow:
      inset 0 0 0 1px color-mix(in srgb, var(--fg) 18%, transparent),
      0 0 0 2px var(--surface),
      0 0 0 4px var(--accent);
  }
  .sw:focus-visible,
  .sw-custom:focus-within {
    outline: none;
    box-shadow:
      0 0 0 2px var(--surface),
      0 0 0 4px var(--accent-soft),
      0 0 0 5px var(--accent);
  }
  .sw:disabled {
    cursor: not-allowed;
  }
  .sw-custom {
    cursor: pointer;
    color: var(--muted);
    background: var(--c, var(--surface-3));
  }
  .sw-custom input {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    opacity: 0;
    cursor: pointer;
  }
</style>

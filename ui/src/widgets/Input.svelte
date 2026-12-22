<script>
  import { emit } from '../lib/store.svelte.js';
  import { validate, stepDecimals } from '../lib/validate.js';
  import Icon from '../lib/Icon.svelte';
  import { echoGuard } from './echo.svelte.js';
  import { t } from '../lib/i18n.js';
  import { msg } from '../lib/i18n-msg.js';

  let { w } = $props();
  const p = $derived(w.props);
  const isNum = $derived(p.mode === 'number');
  const echo = echoGuard(() => w.state?.value ?? null);
  const server = $derived(echo.show(w.state?.value ?? null));
  const uid = `in-${w.id}`;

  let draft = $state('');
  let editing = $state(false);
  let error = $state('');
  let sent = $state(false);
  let reveal = $state(false);
  let timer;
  let flash;

  // Follow the server value while the user isn't editing.
  $effect(() => {
    const v = server;
    if (!editing) draft = v === null ? '' : String(v);
  });

  // Field buttons (−/+, show) must not blur the input: that would send the value.
  const keepFocus = (e) => e.preventDefault();

  const shown = (v) => (v === null || v === undefined ? '' : String(v));

  function commit() {
    clearTimeout(timer);
    // An empty password is "nothing typed", never a value to send.
    if (p.mode === 'password' && !draft && !p.required) return true;
    const r = validate(draft, p);
    if (!r.ok) {
      error = r.error;
      return false;
    }
    error = '';
    if (p.mode !== 'password' && shown(r.value) === shown(server)) return true;
    if (p.mode !== 'password') echo.sent(r.value);
    emit(w.id, 'change', r.value);
    if (p.mode === 'password') draft = '';
    sent = true;
    clearTimeout(flash);
    flash = setTimeout(() => (sent = false), 1200);
    return true;
  }

  function oninput(e) {
    draft = e.currentTarget.value;
    editing = true;
    if (error) error = validate(draft, p).ok ? '' : error;
    if (p.sendOn === 'change') {
      clearTimeout(timer);
      timer = setTimeout(commit, 500);
    }
  }

  function onkeydown(e) {
    if (e.key === 'Enter') {
      e.preventDefault();
      commit();
    } else if (e.key === 'Escape') {
      draft = shown(server);
      error = '';
      editing = false;
      e.currentTarget.blur();
    } else if (isNum && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) {
      e.preventDefault();
      bump(e.key === 'ArrowUp' ? 1 : -1);
    }
  }

  function onblur() {
    if (p.mode === 'password' && !draft) {
      editing = false;
      error = '';
      return;
    }
    // An invalid value stays in the field with its error until fixed or Escape.
    if (commit()) editing = false;
  }

  const atMin = $derived(isNum && p.min !== null && p.min !== '' && Number(shown(draft).replace(',', '.')) <= p.min);
  const atMax = $derived(isNum && p.max !== null && p.max !== '' && Number(shown(draft).replace(',', '.')) >= p.max);

  function bump(dir) {
    if (p.disabled) return;
    const step = Number(p.step) || 1;
    const cur = Number(shown(draft).replace(',', '.'));
    const hasMin = p.min !== null && p.min !== '';
    const hasMax = p.max !== null && p.max !== '';
    // Empty field: start at min (or 0) instead of stepping from nothing.
    let next = draft !== '' && Number.isFinite(cur) ? cur + dir * step : hasMin ? Number(p.min) : 0;
    if (hasMin) next = Math.max(Number(p.min), next);
    if (hasMax) next = Math.min(Number(p.max), next);
    draft = next.toFixed(stepDecimals(step));
    editing = true;
    error = '';
    clearTimeout(timer);
    timer = setTimeout(() => {
      if (commit() && document.activeElement?.id !== uid) editing = false;
    }, 400);
  }
</script>

<div
  class="tile flex h-full flex-col justify-center gap-(--gap) overflow-hidden px-(--pad-lg)"
  class:opacity-50={p.disabled}
>
  <div class="flex items-center gap-2">
    {#if p.icon}<Icon name={p.icon} size={15} class="-mr-0.5 shrink-0 text-muted" />{/if}
    <label for={uid} class="min-w-0 flex-1 truncate text-[13px] font-medium text-muted" data-inline="label">
      {p.label}{#if p.required}<span class="req" aria-hidden="true"> *</span>{/if}
    </label>
    {#if sent && !error}
      <span class="msg ok" aria-live="polite"><Icon name="check" size={13} />{t('Sent')}</span>
    {/if}
  </div>
  <div class="field" class:invalid={error} class:num={isNum}>
    {#if isNum}
      <button
        class="step"
        tabindex="-1"
        onmousedown={keepFocus}
        onclick={() => bump(-1)}
        disabled={p.disabled || atMin}
        aria-label={t('Decrease')}
      >
        <Icon name="minus" size={15} />
      </button>
    {/if}
    <input
      id={uid}
      type={p.mode === 'password' && !reveal ? 'password' : 'text'}
      inputmode={isNum ? 'decimal' : undefined}
      autocomplete={p.mode === 'password' ? 'off' : undefined}
      spellcheck={isNum ? false : undefined}
      value={draft}
      placeholder={p.placeholder}
      disabled={p.disabled}
      aria-invalid={!!error}
      aria-describedby={error ? `${uid}-err` : undefined}
      aria-required={p.required}
      {oninput}
      {onkeydown}
      {onblur}
      onfocus={() => (editing = true)}
    />
    {#if isNum && p.unit}<span class="unit">{p.unit}</span>{/if}
    {#if p.mode === 'password'}
      <button
        class="step"
        tabindex="-1"
        onmousedown={keepFocus}
        onclick={() => (reveal = !reveal)}
        aria-label={t(reveal ? 'Hide' : 'Show')}
        aria-pressed={reveal}
      >
        <Icon name={reveal ? 'eye-off' : 'eye'} size={15} />
      </button>
    {/if}
    {#if isNum}
      <button
        class="step"
        tabindex="-1"
        onmousedown={keepFocus}
        onclick={() => bump(1)}
        disabled={p.disabled || atMax}
        aria-label={t('Increase')}
      >
        <Icon name="plus" size={15} />
      </button>
    {/if}
  </div>
  {#if error}
    <p class="err" id="{uid}-err" role="alert"><Icon name="circle-alert" size={13} class="shrink-0" />{msg(error)}</p>
  {/if}
</div>

<style>
  .req {
    color: var(--alarm);
  }
  .msg {
    display: inline-flex;
    flex-shrink: 0;
    align-items: center;
    gap: 4px;
    max-width: 60%;
    overflow: hidden;
    font-size: 12px;
    font-weight: 550;
    white-space: nowrap;
    text-overflow: ellipsis;
  }
  .err {
    display: flex;
    align-items: center;
    gap: 5px;
    margin: -2px 0 0;
    font-size: 12px;
    font-weight: 550;
    line-height: 1.25;
    color: var(--alarm);
  }
  .msg.ok {
    color: var(--ok);
    animation: fade 1.2s ease-out forwards;
  }
  @keyframes fade {
    70% {
      opacity: 1;
    }
    to {
      opacity: 0;
    }
  }
  .field {
    display: flex;
    align-items: center;
    height: var(--ctl-h);
    border-radius: var(--r-9);
    border: 1px solid var(--line-strong);
    background: var(--surface-2);
    transition:
      border-color 0.15s,
      box-shadow 0.15s;
  }
  .field:hover {
    border-color: color-mix(in srgb, var(--accent) 45%, var(--line-strong));
  }
  .field:focus-within {
    border-color: var(--accent);
    box-shadow: 0 0 0 3px var(--accent-soft);
  }
  .field.invalid {
    border-color: var(--alarm);
    box-shadow: 0 0 0 3px color-mix(in srgb, var(--alarm) 16%, transparent);
  }
  input {
    flex: 1;
    width: 0;
    min-width: 0;
    height: 100%;
    padding: 0 12px;
    border: 0;
    background: transparent;
    color: var(--fg);
    font: inherit;
    font-size: 14.5px;
    font-weight: 550;
  }
  .num input {
    padding: 0 6px;
    text-align: center;
    font-variant-numeric: tabular-nums;
  }
  input:focus {
    outline: none;
  }
  input::placeholder {
    color: var(--faint);
    font-weight: 450;
  }
  .unit {
    flex-shrink: 0;
    padding-right: 6px;
    font-size: 13px;
    color: var(--muted);
  }
  .step {
    display: grid;
    flex-shrink: 0;
    place-items: center;
    width: 34px;
    height: 100%;
    color: var(--muted);
  }
  .step:hover:not(:disabled) {
    color: var(--fg);
    background: var(--surface-3);
  }
  .step:first-child {
    border-radius: var(--r-8) 0 0 var(--r-8);
  }
  .step:last-child {
    border-radius: 0 var(--r-8) var(--r-8) 0;
  }
  .step:disabled {
    opacity: 0.35;
  }
  @media (prefers-reduced-motion: reduce) {
    .msg.ok {
      animation: none;
    }
  }
</style>

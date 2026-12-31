<script>
  import { emit } from '../lib/store.svelte.js';
  import { validate, stepDecimals } from '../lib/validate.js';
  import Icon from '../lib/Icon.svelte';
  import Field from '../lib/Field.svelte';
  import { echoGuard } from './echo.svelte.js';
  import { t } from '../lib/i18n.js';

  let { w } = $props();
  const p = $derived(w.props);
  const isNum = $derived(p.mode === 'number');
  const isLong = $derived(p.mode === 'multiline'); // Enter is a new line: it sends when left, or with Ctrl+Enter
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
  let typed = false; // something in the field that was not sent

  // Follow the server value while the user isn't editing.
  $effect(() => {
    const v = server;
    if (!editing) draft = v === null ? '' : String(v);
  });

  // #479: an order with no answer is not an edit any more: the field goes back, and leaving it does not send it again.
  $effect(() => {
    if (w.state?.order?.state === 'unconfirmed' && !typed) editing = false;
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
    typed = false;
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
    editing = typed = true;
    if (error) error = validate(draft, p).ok ? '' : error;
    if (p.sendOn === 'change') {
      clearTimeout(timer);
      timer = setTimeout(commit, 500);
    }
  }

  function onkeydown(e) {
    if (e.key === 'Enter' && isLong && !e.ctrlKey && !e.metaKey) return;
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
    editing = typed = true;
    error = '';
    clearTimeout(timer);
    timer = setTimeout(() => {
      if (commit() && document.activeElement?.id !== uid) editing = false;
    }, 400);
  }
</script>

<Field {p} {uid} icon={p.icon} {sent} {error} tall={isLong}>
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
  {#if isLong}
    <textarea
      id={uid}
      value={draft}
      placeholder={p.placeholder}
      disabled={p.disabled}
      aria-invalid={!!error}
      aria-describedby={error ? `${uid}-err` : undefined}
      aria-required={p.required}
      aria-keyshortcuts="Control+Enter"
      data-unsent={(editing && draft !== shown(server)) || undefined}
      {oninput}
      {onkeydown}
      {onblur}
      onfocus={() => (editing = true)}></textarea>
  {:else}<input
      id={uid}
      class:num={isNum}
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
      data-unsent={(editing && draft !== shown(server)) || undefined}
      {oninput}
      {onkeydown}
      {onblur}
      onfocus={() => (editing = true)}
    />{/if}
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
</Field>

<style>
  input,
  textarea {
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
  textarea {
    padding: 8px 12px;
    line-height: 1.45;
    resize: none;
  }
  input.num {
    padding: 0 6px;
    text-align: center;
    font-variant-numeric: tabular-nums;
  }
  input:focus,
  textarea:focus {
    outline: none;
  }
  input::placeholder,
  textarea::placeholder {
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
</style>

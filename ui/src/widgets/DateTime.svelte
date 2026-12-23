<script>
  import { emit } from '../lib/store.svelte.js';
  import { toInput, checkValue, timestampOf } from '../lib/datetime.js';
  import Icon from '../lib/Icon.svelte';
  import Field from '../lib/Field.svelte';
  import { echoGuard } from './echo.svelte.js';
  import { t } from '../lib/i18n.js';

  let { w } = $props();
  const p = $derived(w.props);
  const mode = $derived(p.mode ?? 'date');
  const range = $derived(mode === 'range');
  const uid = $derived(`dt-${w.id}`);
  const type = $derived(mode === 'time' ? 'time' : mode === 'datetime' ? 'datetime-local' : 'date');

  // values are strings or { from, to }
  const echo = echoGuard(
    () => w.state?.value ?? null,
    (a, b) => JSON.stringify(a) === JSON.stringify(b),
  );
  const server = $derived(echo.show(w.state?.value ?? null));

  // What the inputs hold. Follows the server until the user edits.
  let draft = $state('');
  let editing = $state(false);
  let error = $state('');
  let sent = $state(false);
  let flash;
  $effect(() => {
    const v = toInput(mode, server);
    if (!editing) draft = v;
  });

  // Native min/max: a date bound covers the whole day in datetime mode.
  const bound = (b, end) =>
    !b ? undefined : mode === 'datetime' && b.length === 10 ? `${b}T${end ? '23:59' : '00:00'}` : b;
  const min = $derived(bound(p.min, false));
  const max = $derived(bound(p.max, true));

  const empty = $derived(range ? !draft?.from && !draft?.to : !draft);

  function commit() {
    const r = checkValue(mode, draft, p);
    if (!r.ok) {
      // a range waits for its second date without complaining
      error = range && /^Pick/.test(r.error) ? '' : r.error;
      return;
    }
    error = '';
    editing = false;
    const value = range ? { from: draft.from, to: draft.to } : draft;
    const timestamp = empty ? null : timestampOf(mode, value);
    // shown as the server stores it; the echo that follows brings the same value
    echo.sent(empty ? null : mode === 'datetime' ? new Date(timestamp).toISOString() : value);
    emit(w.id, 'change', { value: empty ? null : value, timestamp });
    sent = true;
    clearTimeout(flash);
    flash = setTimeout(() => (sent = false), 1200);
  }

  function set(v, part) {
    editing = true;
    draft = range ? { ...draft, [part]: v } : v;
    commit();
  }

  function clear() {
    editing = true;
    draft = range ? { from: '', to: '' } : '';
    commit();
  }

  const ICON = { date: 'calendar', time: 'clock', datetime: 'calendar-clock', range: 'calendar-range' };
</script>

<Field {p} {uid} target={range ? `${uid}-from` : uid} icon={p.icon || ICON[mode]} {sent} {error}>
  {#if range}
    <input
      id="{uid}-from"
      class="range"
      type="date"
      value={draft?.from ?? ''}
      {min}
      max={draft?.to || max}
      disabled={p.disabled}
      aria-label="{p.label}: {t('from')}"
      aria-invalid={!!error}
      onchange={(e) => set(e.currentTarget.value, 'from')}
    />
    <span class="sep" aria-hidden="true">→</span>
    <input
      id="{uid}-to"
      class="range"
      type="date"
      value={draft?.to ?? ''}
      min={draft?.from || min}
      {max}
      disabled={p.disabled}
      aria-label="{p.label}: {t('to')}"
      aria-invalid={!!error}
      onchange={(e) => set(e.currentTarget.value, 'to')}
    />
  {:else}
    <input
      id={uid}
      {type}
      value={draft}
      {min}
      {max}
      disabled={p.disabled}
      aria-invalid={!!error}
      aria-required={p.required}
      aria-describedby={error ? `${uid}-err` : undefined}
      onchange={(e) => set(e.currentTarget.value)}
    />
  {/if}
  {#if !p.required && !empty}
    <button class="clear" onclick={clear} disabled={p.disabled} aria-label="{t('Clear')} {p.label}">
      <Icon name="x" size={14} />
    </button>
  {/if}
</Field>

<style>
  input {
    flex: 1;
    width: 0;
    min-width: 0;
    height: 100%;
    padding: 0 10px 0 12px;
    border: 0;
    background: transparent;
    color: var(--fg);
    font: inherit;
    font-size: 14px;
    font-weight: 550;
    font-variant-numeric: tabular-nums;
  }
  input.range {
    padding: 0 6px 0 10px;
    font-size: 13px;
  }
  input:focus {
    outline: none;
  }
  input::-webkit-calendar-picker-indicator {
    opacity: 0.6;
    cursor: pointer;
  }
  input::-webkit-calendar-picker-indicator:hover {
    opacity: 1;
  }
  .sep {
    flex-shrink: 0;
    color: var(--faint);
    font-size: 13px;
  }
  .clear {
    display: grid;
    flex-shrink: 0;
    place-items: center;
    width: 30px;
    height: 100%;
    border-radius: 0 var(--r-8) var(--r-8) 0;
    color: var(--muted);
  }
  .clear:hover:not(:disabled) {
    color: var(--fg);
    background: var(--surface-3);
  }
  .clear:focus-visible {
    outline: 2px solid var(--accent);
    outline-offset: -2px;
  }
</style>

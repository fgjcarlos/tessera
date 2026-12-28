<script>
  import { untrack } from 'svelte';
  import { emit } from '../lib/store.svelte.js';
  import { asList, sameValue } from '../lib/options.js';
  import { cleanFields, initialValues, validateForm, checkField } from '../lib/form.js';
  import Icon from '../lib/Icon.svelte';
  import FieldBox from '../lib/FieldBox.svelte';
  import { t } from '../lib/i18n.js';
  import { msg } from '../lib/i18n-msg.js';

  let { w } = $props();
  const p = $derived(w.props);
  // Cleaned here too: builder previews pass the raw config (options as "R1, R2"…).
  const fields = $derived(cleanFields(p.fields));
  const server = $derived(w.state?.value ?? null);
  const uid = $derived(`form-${w.id}`);

  // What this browser has typed. It follows the server (msg.payload pre-fills)
  // until the user edits, and goes back to it on Cancel.
  let values = $state({});
  let dirty = $state(false);
  let unsent = $state(false); // typed and not sent: the flow does not change the page then (#454)
  let errors = $state({});
  let tried = $state(false); // after a submit attempt, errors update while typing
  let sent = $state(false);
  let reveal = $state({}); // password fields shown as text
  let flash;

  $effect(() => {
    const init = initialValues(fields, server);
    untrack(() => {
      // Edited: keep what the user typed for fields that still exist.
      if (!dirty) values = init;
      else values = { ...init, ...Object.fromEntries(Object.entries(values).filter(([k]) => k in init)) };
    });
  });

  function set(f, v) {
    values[f.key] = v;
    dirty = unsent = true;
    if (tried) {
      const r = checkField(f, v);
      if (r.ok) delete errors[f.key];
      else errors[f.key] = r.error;
    }
  }

  function submit(e) {
    e.preventDefault();
    if (p.disabled) return;
    const r = validateForm(fields, values);
    tried = true;
    errors = r.errors;
    if (!r.ok) {
      document.getElementById(`${uid}-${Object.keys(r.errors)[0]}`)?.focus();
      return;
    }
    emit(w.id, 'submit', r.value);
    tried = unsent = false;
    if (p.resetOnSubmit) {
      values = initialValues(fields, null);
      dirty = true; // keep the defaults even if the server holds a pre-fill
    }
    // a sent password does not stay on the screen
    for (const f of fields) if (f.type === 'password') values[f.key] = '';
    reveal = {};
    sent = true;
    clearTimeout(flash);
    flash = setTimeout(() => (sent = false), 1400);
  }

  function cancel() {
    values = initialValues(fields, server);
    dirty = unsent = false;
    errors = {};
    tried = false;
    reveal = {};
  }

  const text = (v) => (v === null || v === undefined ? '' : String(v));
  const errCount = $derived(Object.keys(errors).length);
</script>

<form
  class="tile form"
  class:opacity-50={p.disabled}
  onsubmit={submit}
  novalidate
  aria-labelledby="{uid}-title"
  data-unsent={unsent || undefined}
>
  <header>
    {#if p.icon}<Icon name={p.icon} size={15} class="shrink-0 text-muted" />{/if}
    <span id="{uid}-title" class="title" data-inline="label">{p.label}</span>
    {#if sent}
      <span class="msg ok" aria-live="polite"><Icon name="check" size={13} />{t('Sent')}</span>
    {:else if errCount}
      <span class="msg bad" aria-live="polite">
        <Icon name="circle-alert" size={13} />{t(errCount > 1 ? '{n} fields to fix' : '{n} field to fix', {
          n: errCount,
        })}
      </span>
    {/if}
  </header>

  <div class="body">
    {#if !fields.length}
      <p class="empty">{t("No fields yet. Add them in the node or the builder's inspector.")}</p>
    {/if}
    {#each fields as f (f.key)}
      {@const id = `${uid}-${f.key}`}
      {@const err = errors[f.key]}
      <div class="fld" class:toggle={f.type === 'toggle'} class:wide={f.multiple || f.type === 'multiline'}>
        {#if f.type === 'toggle'}
          <button
            {id}
            type="button"
            role="switch"
            class="sw-row"
            aria-checked={!!values[f.key]}
            disabled={p.disabled}
            onclick={() => set(f, !values[f.key])}
          >
            <span class="lbl">{f.label}</span>
            <span class="sw" class:on={values[f.key]}><span></span></span>
          </button>
        {:else if f.multiple}
          {@const list = asList(values[f.key])}
          <span id="{id}-lbl" class="lbl">
            {f.label}{#if f.required}<span class="req" title={t('Required')}> *</span>{/if}
          </span>
          <div
            {id}
            class="opts"
            class:invalid={!!err}
            role="group"
            tabindex="-1"
            aria-labelledby="{id}-lbl"
            aria-describedby={err ? `${id}-err` : undefined}
          >
            {#each f.options as o (String(o.value))}
              {@const on = list.some((v) => sameValue(v, o.value))}
              <label class="opt" class:on>
                <input
                  type="checkbox"
                  checked={on}
                  disabled={p.disabled}
                  onchange={() => set(f, on ? list.filter((v) => !sameValue(v, o.value)) : [...list, o.value])}
                />
                {o.label}
              </label>
            {/each}
          </div>
        {:else}
          <label for={id} class="lbl">
            {f.label}{#if f.required}<span class="req" aria-hidden="true"> *</span>{/if}
          </label>
          <FieldBox invalid={!!err} tall={f.type === 'multiline'}>
            {#if f.type === 'multiline'}
              <textarea
                {id}
                rows={f.rows}
                value={text(values[f.key])}
                placeholder={f.placeholder}
                disabled={p.disabled}
                aria-invalid={!!err}
                aria-required={f.required}
                aria-describedby={err ? `${id}-err` : undefined}
                aria-keyshortcuts="Control+Enter"
                oninput={(e) => set(f, e.currentTarget.value)}
                onkeydown={(e) => {
                  if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) e.currentTarget.form.requestSubmit();
                }}></textarea>
            {:else if f.type === 'select'}
              <select
                {id}
                value={text(values[f.key])}
                disabled={p.disabled}
                aria-invalid={!!err}
                aria-required={f.required}
                aria-describedby={err ? `${id}-err` : undefined}
                onchange={(e) => {
                  const o = f.options.find((x) => String(x.value) === e.currentTarget.value);
                  set(f, o ? o.value : null);
                }}
              >
                <option value="" disabled={f.required}>
                  {f.placeholder || t('Select…')}
                </option>
                {#each f.options as o (String(o.value))}
                  <option value={String(o.value)}>{o.label}</option>
                {/each}
              </select>
              <Icon name="chevron-down" size={15} class="chev" />
            {:else}
              <input
                {id}
                type={f.type === 'date' || (f.type === 'password' && !reveal[f.key]) ? f.type : 'text'}
                autocomplete={f.type === 'password' ? 'off' : undefined}
                spellcheck={f.type === 'password' ? false : undefined}
                inputmode={f.type === 'number' ? 'decimal' : undefined}
                class:num={f.type === 'number'}
                value={text(values[f.key])}
                placeholder={f.placeholder}
                disabled={p.disabled}
                aria-invalid={!!err}
                aria-required={f.required}
                aria-describedby={err ? `${id}-err` : undefined}
                oninput={(e) => {
                  // a decimal comma becomes a point as it is typed: the user sees the number that will be sent (#335)
                  if (f.type === 'number' && e.currentTarget.value.includes(','))
                    e.currentTarget.value = e.currentTarget.value.replaceAll(',', '.');
                  set(f, e.currentTarget.value);
                }}
              />
              {#if f.type === 'password'}
                <button
                  type="button"
                  class="eye"
                  onmousedown={(e) => e.preventDefault()}
                  onclick={() => (reveal[f.key] = !reveal[f.key])}
                  disabled={p.disabled}
                  aria-label={t(reveal[f.key] ? 'Hide' : 'Show')}
                  aria-controls={id}
                >
                  <Icon name={reveal[f.key] ? 'eye-off' : 'eye'} size={15} />
                </button>
              {/if}
            {/if}
          </FieldBox>
        {/if}
        {#if err}
          <p class="err" id="{id}-err"><Icon name="circle-alert" size={12} class="shrink-0" />{msg(err)}</p>
        {/if}
      </div>
    {/each}
  </div>

  <footer>
    {#if p.cancelLabel}
      <button type="button" class="btn ghost" onclick={cancel} disabled={p.disabled || (!dirty && !errCount)}>
        {p.cancelLabel === 'Cancel' ? t('Cancel') : p.cancelLabel}
      </button>
    {/if}
    <button type="submit" class="btn solid" disabled={p.disabled || !fields.length}>
      {p.submitLabel && p.submitLabel !== 'Submit' ? p.submitLabel : t('Submit')}
    </button>
  </footer>
</form>

<style>
  .form {
    display: flex;
    flex-direction: column;
    height: 100%;
    overflow: hidden;
  }
  header {
    display: flex;
    align-items: center;
    gap: 8px;
    padding: calc(12px * var(--pad-k)) calc(16px * var(--pad-k)) 4px;
  }
  .title {
    flex: 1;
    min-width: 0;
    overflow: hidden;
    font-size: 13px;
    font-weight: 500;
    color: var(--muted);
    white-space: nowrap;
    text-overflow: ellipsis;
  }
  .msg {
    display: inline-flex;
    flex-shrink: 0;
    align-items: center;
    gap: 4px;
    font-size: 12px;
    font-weight: 550;
    white-space: nowrap;
  }
  .msg.ok {
    color: var(--ok);
    animation: fade 1.4s ease-out forwards;
  }
  .msg.bad {
    color: var(--alarm);
  }
  @keyframes fade {
    70% {
      opacity: 1;
    }
    to {
      opacity: 0;
    }
  }
  .body {
    display: grid;
    flex: 1;
    grid-template-columns: repeat(auto-fill, minmax(180px, 1fr));
    align-content: start;
    gap: 10px 14px;
    min-height: 0;
    padding: 8px calc(16px * var(--pad-k)) calc(12px * var(--pad-k));
    overflow: auto;
  }
  .empty {
    grid-column: 1 / -1;
    margin: 8px 0;
    font-size: 13px;
    color: var(--faint);
  }
  .fld {
    display: flex;
    flex-direction: column;
    gap: 5px;
    min-width: 0;
  }
  .fld.toggle {
    justify-content: flex-end;
  }
  .fld.wide {
    grid-column: 1 / -1;
  }
  .lbl {
    overflow: hidden;
    font-size: 12.5px;
    font-weight: 500;
    color: var(--muted);
    white-space: nowrap;
    text-overflow: ellipsis;
  }
  .req {
    color: var(--alarm);
  }
  input,
  select,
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
    font-size: 14px;
    font-weight: 550;
  }
  textarea {
    height: auto;
    padding: 8px 12px;
    line-height: 1.45;
    resize: vertical;
  }
  .opts {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
    max-height: 164px;
    overflow: auto;
    border-radius: var(--r-9);
    outline: none;
  }
  .opts.invalid {
    box-shadow: 0 0 0 1px var(--alarm);
  }
  .opt {
    display: inline-flex;
    align-items: center;
    gap: 8px;
    min-height: var(--ctl-h);
    padding: 0 12px 0 10px;
    border: 1px solid var(--line-strong);
    border-radius: var(--r-9);
    background: var(--surface-2);
    font-size: 13.5px;
    font-weight: 500;
    cursor: pointer;
  }
  .opt.on {
    border-color: var(--accent);
    background: var(--accent-soft);
  }
  .opt:focus-within {
    border-color: var(--accent);
    box-shadow: inset 0 0 0 1px var(--accent);
  }
  .opt input {
    flex: none;
    width: 16px;
    height: 16px;
    accent-color: var(--accent);
  }
  input.num {
    font-variant-numeric: tabular-nums;
  }
  .eye {
    display: grid;
    flex-shrink: 0;
    place-items: center;
    width: 34px;
    height: 100%;
    border-radius: 0 var(--r-9) var(--r-9) 0;
    color: var(--muted);
  }
  .eye:hover:not(:disabled) {
    color: var(--fg);
    background: var(--surface-3);
  }
  .eye:focus-visible {
    outline: 2px solid var(--accent);
    outline-offset: -2px;
  }
  input[type='date'] {
    color-scheme: inherit;
  }
  input:focus,
  select:focus,
  textarea:focus {
    outline: none;
  }
  input::placeholder,
  textarea::placeholder {
    color: var(--faint);
    font-weight: 450;
  }
  select {
    appearance: none;
    padding-right: 32px;
    cursor: pointer;
  }
  select option {
    background: var(--surface);
    color: var(--fg);
  }
  .fld :global(.chev) {
    position: absolute;
    right: 10px;
    color: var(--muted);
    pointer-events: none;
  }
  .err {
    display: flex;
    align-items: center;
    gap: 4px;
    margin: -1px 0 0;
    font-size: 11.5px;
    font-weight: 550;
    color: var(--alarm);
  }
  .sw-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
    height: var(--ctl-h);
    padding: 0 10px 0 12px;
    border-radius: var(--r-9);
    border: 1px solid var(--line-strong);
    background: var(--surface-2);
    text-align: left;
  }
  .sw-row:hover:not(:disabled) {
    border-color: color-mix(in srgb, var(--accent) 45%, var(--line-strong));
  }
  .sw-row:focus-visible {
    outline: none;
    border-color: var(--accent);
    box-shadow: 0 0 0 3px var(--accent-soft);
  }
  .sw-row .lbl {
    color: var(--fg);
    font-size: 13.5px;
  }
  .sw {
    position: relative;
    flex-shrink: 0;
    width: 36px;
    height: 21px;
    border-radius: 999px;
    background: var(--surface-3);
    box-shadow: inset 0 0 0 1px var(--line-strong);
    transition: background-color 0.2s;
  }
  .sw span {
    position: absolute;
    top: 3px;
    left: 3px;
    width: 15px;
    height: 15px;
    border-radius: 50%;
    background: #fff;
    box-shadow: 0 1px 3px rgb(0 0 0 / 0.3);
    transition: transform 0.2s ease-out;
  }
  .sw.on {
    background: var(--accent);
    box-shadow: none;
  }
  .sw.on span {
    transform: translateX(15px);
  }
  footer {
    display: flex;
    justify-content: flex-end;
    gap: 8px;
    padding: 10px calc(16px * var(--pad-k)) calc(12px * var(--pad-k));
    border-top: 1px solid var(--line);
  }
  .btn {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    min-width: 88px;
    height: calc(36px * var(--ctl-k));
    padding: 0 16px;
    border-radius: var(--r-9);
    font-size: 13.5px;
    font-weight: 550;
    white-space: nowrap;
    transition:
      background-color 0.15s,
      filter 0.15s,
      transform 0.1s;
  }
  .btn:active:not(:disabled) {
    transform: scale(0.97);
  }
  .btn:disabled {
    opacity: 0.45;
    cursor: not-allowed;
  }
  .solid {
    background: var(--accent);
    color: var(--accent-fg);
    box-shadow:
      inset 0 1px 0 rgb(255 255 255 / 0.18),
      0 1px 2px rgb(0 0 0 / 0.25);
  }
  .solid:hover:not(:disabled) {
    filter: brightness(1.08);
  }
  .ghost {
    color: var(--muted);
  }
  .ghost:hover:not(:disabled) {
    background: var(--surface-3);
    color: var(--fg);
  }
  .btn:focus-visible {
    outline: 2px solid var(--accent);
    outline-offset: 2px;
  }
  @media (prefers-reduced-motion: reduce) {
    .msg.ok {
      animation: none;
    }
  }
</style>

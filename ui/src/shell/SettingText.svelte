<script>
  // A text setting (branding, custom font): the row, why the value was refused and what the field is for.
  import SettingRow from './SettingRow.svelte';
  import { describedBy } from '../lib/settings-tabs.js';

  /** `ids`: prefix of the ids of the error and the hint. `extra`: a button after the field, which then names itself. */
  let { label, field, changed, value, error, hint, ids, placeholder, url, disabled, oncommit, extra } = $props();
</script>

<SettingRow {label} {field} {changed} wrap={!extra}>
  <input
    class="text"
    type="text"
    inputmode={url ? 'url' : undefined}
    aria-label={extra ? label : undefined}
    {placeholder}
    aria-invalid={error ? 'true' : undefined}
    aria-describedby={describedBy(changed, field, `${ids}-${error ? 'err' : 'hint'}-${field}`)}
    value={value ?? ''}
    {disabled}
    onchange={(e) => oncommit(field, e.currentTarget)}
  />
  {@render extra?.()}
</SettingRow>
{#if error}<p class="err" id="{ids}-err-{field}" role="alert">{error}</p>{/if}
<p class="hint" id="{ids}-hint-{field}">{hint}</p>

<style>
  .text {
    flex: 1;
    min-width: 0;
    width: 100%;
    height: 28px;
    padding: 0 8px;
    border-radius: 7px;
    border: 1px solid var(--line-strong);
    background: var(--surface-2);
    color: var(--fg);
    font: inherit;
  }
  .text:focus {
    outline: none;
    border-color: var(--accent);
  }
  .text[aria-invalid='true'] {
    border-color: var(--alarm);
  }
  .err {
    margin: 0 4px 4px 128px;
    font-size: 12px;
    color: var(--alarm);
  }
  .hint {
    margin: 0 4px 6px 128px;
    font-size: 12px;
    color: var(--faint);
  }
</style>

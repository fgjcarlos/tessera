<script>
  // The device picker of the preview: Desktop / Tablet / Phone, the list of devices, the width × height and
  // rotate. Shared by the builder's toolbar and the dashboard's `?preview` (#150). `compact` (#196) drops the
  // size inputs (the widest part) so the toolbar can keep the picker in its bar one rung longer.
  import Icon from '../lib/Icon.svelte';
  import { DEVICES, preview, setDevice, setSize, rotate, landscape } from '../builder/preview.svelte.js';
  import { t } from '../lib/i18n.js';

  let { compact = false } = $props();
</script>

<div class="devices" role="group" aria-label={t('Device preview')}>
  {#each DEVICES.filter((d) => d.quick) as d (d.id)}
    <button
      class="dev-btn"
      class:open={preview.device === d.id}
      onclick={() => setDevice(d.id)}
      aria-pressed={preview.device === d.id}
      aria-label={t(d.title)}
      title={t(d.title)}
    >
      <Icon name={d.icon} size={16} />
    </button>
  {/each}
  <select
    class="dev-select"
    aria-label={t('Device')}
    title={t('Device')}
    value={DEVICES.some((d) => !d.quick && d.id === preview.device) || preview.device === 'custom'
      ? preview.device
      : ''}
    onchange={(e) => e.currentTarget.value && setDevice(e.currentTarget.value)}
  >
    <option value="">{t('Devices')}</option>
    <optgroup label={t('Phones')}>
      {#each DEVICES.filter((d) => d.kind === 'phone') as d (d.id)}<option value={d.id}>{d.label}</option>{/each}
    </optgroup>
    <optgroup label={t('Tablets')}>
      {#each DEVICES.filter((d) => d.kind === 'tablet') as d (d.id)}<option value={d.id}>{d.label}</option>{/each}
    </optgroup>
    <option value="custom" hidden disabled>{t('Custom')}</option>
  </select>
  {#if preview.device !== 'desktop'}
    {#if !compact}
      <input
        class="dev-num"
        type="number"
        min="240"
        max="3840"
        aria-label={t('Frame width')}
        title={t('Width (px)')}
        value={preview.width}
        oninput={(e) => e.currentTarget.value >= 240 && setSize(+e.currentTarget.value)}
        onchange={(e) => {
          setSize(+e.currentTarget.value || preview.width);
          e.currentTarget.value = preview.width;
        }}
      />
      <span class="times" aria-hidden="true">×</span>
      <input
        class="dev-num"
        type="number"
        min="240"
        max="3840"
        aria-label={t('Frame height')}
        title={t('Height (px)')}
        value={preview.height}
        oninput={(e) => e.currentTarget.value >= 240 && setSize(undefined, +e.currentTarget.value)}
        onchange={(e) => {
          setSize(undefined, +e.currentTarget.value || preview.height);
          e.currentTarget.value = preview.height;
        }}
      />
    {/if}
    <button
      class="dev-btn"
      class:open={landscape()}
      onclick={rotate}
      aria-pressed={landscape()}
      aria-label={landscape() ? t('Rotate to portrait') : t('Rotate to landscape')}
      title={landscape() ? t('Rotate to portrait') : t('Rotate to landscape')}
    >
      <Icon name="rotate-cw" size={16} />
    </button>
  {/if}
</div>

<style>
  .devices {
    display: inline-flex;
    gap: 2px;
    padding: 2px;
    border-radius: 11px;
    background: var(--surface-2);
  }
  .dev-select {
    width: 128px; /* the longest name in the list (Galaxy Tab S9) plus the arrow */
    height: 30px;
    padding: 0 4px;
    border-radius: 9px;
    border: 0;
    background: transparent;
    color: var(--muted);
    font: inherit;
    font-size: 13px;
    font-weight: 550;
    cursor: pointer;
  }
  .dev-select:hover {
    background: var(--surface-3);
    color: var(--fg);
  }
  .dev-select option {
    background: var(--surface);
    color: var(--fg);
  }
  .dev-num {
    width: 56px;
    height: 30px;
    padding: 0 4px;
    border-radius: 7px;
    border: 1px solid var(--line-strong);
    background: var(--surface);
    color: var(--fg);
    font-size: 12.5px;
    font-variant-numeric: tabular-nums;
    align-self: center;
  }
  .times {
    align-self: center;
    color: var(--faint);
  }
  .dev-btn {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    height: 34px;
    min-width: 34px;
    padding: 0 8px;
    border-radius: 9px;
    color: var(--muted);
    transition:
      background-color 0.15s,
      color 0.15s;
  }
  .dev-btn:hover,
  .dev-btn.open {
    background: var(--surface-3);
    color: var(--fg);
  }
</style>

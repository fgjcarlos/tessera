<script>
  // Dashboard branding (#93) in the builder's settings dialog: each field is a draft edit (one undo step) that Apply
  // writes to tessera-base. A value the runtime would drop is not taken: the field says why and keeps what the draft
  // had. `part` picks what this instance shows: the accent, the branding fields (title, logos) or the custom CSS.
  import { onMount } from 'svelte';
  import { ui } from '../lib/store.svelte.js';
  import { layout, changeApp } from '../lib/layout.svelte.js';
  import { openMedia } from '../lib/media-request.svelte.js';
  import { PRESETS, checkBrand, cleanAccent, MAX_SHORT } from '../lib/brand-edit.js';
  import Icon from '../lib/Icon.svelte';
  import ChangedDot from '../builder/ChangedDot.svelte';
  import { describedBy } from '../lib/settings-tabs.js';

  let { part, changed = new Set() } = $props();

  const id = $derived(ui.app.id);
  const d = $derived(layout.appDraft[id] ?? {});
  const accent = $derived(cleanAccent(d.accent)); // the draft is clean already; a state from an older source may not be
  let errors = $state({});
  let ready = $state(false); // the preset swatches exist (their token colours are read for the colour input)
  let swatches = {};
  onMount(() => (ready = true));

  /** Take a field from the form: into the draft, or the reason it was refused. */
  function commit(key, el) {
    const r = checkBrand(key, el.value);
    // the typed text stays so it can be fixed, but flagged: the draft (and the canvas) keep the previous value
    errors[key] = r.error ? `Not applied. ${r.error}` : '';
    if (r.error) return;
    el.value = r.value; // what was kept (trimmed, #abc → #aabbcc)
    if (r.value !== d[key]) changeApp(id, { [key]: r.value });
  }

  // the colour input needs #rrggbb: the colour itself, or the preset's token (each swatch carries its own data-accent)
  const swatch = $derived.by(() => {
    if (accent.startsWith('#')) return accent;
    const v = ready && swatches[accent] ? getComputedStyle(swatches[accent]).getPropertyValue('--accent').trim() : '';
    return /^#[0-9a-f]{6}$/i.test(v) ? v : '#000000';
  });

  const FIELDS = [
    ['title', 'Title', 'text', 'Shown in the header and the browser tab; the logo’s alt text'],
    ['shortName', 'Short name', 'text', `For small spaces such as an app icon (up to ${MAX_SHORT} characters)`],
    [
      'logo',
      'Logo',
      'image',
      'Pick one from the media library, or type a path served by Node-RED or an http(s) address',
    ],
    ['logoDark', 'Logo for dark theme', 'image', 'Optional; the logo is used when it is empty'],
  ];

  /** The library fills the field: the image's URL, relative to the dashboard (`media/<name>`), as one draft edit. */
  function pick(key, url) {
    errors[key] = '';
    changeApp(id, { [key]: url });
  }
</script>

<div class="branding">
  {#if part === 'accent'}
    <div class="row" role="group" aria-label="Accent" aria-describedby={describedBy(changed, 'accent')}>
      <span class="lab">Accent<ChangedDot on={changed.has('accent')} field="accent" /></span>
      {#each PRESETS as p (p)}
        <button
          type="button"
          class="swatch"
          class:current={accent === p}
          aria-label="{p[0].toUpperCase() + p.slice(1)} accent"
          aria-pressed={accent === p}
          title={p}
          disabled={!id}
          onclick={() => {
            errors.accent = '';
            changeApp(id, { accent: p });
          }}
        >
          <!-- the dot takes the preset's own tokens (the dark theme's, whatever the dashboard's theme) -->
          <span class="dot" data-theme="dark" data-accent={p} bind:this={swatches[p]}></span>
        </button>
      {/each}
      <input
        class="text hex"
        type="text"
        aria-label="Accent colour"
        aria-invalid={errors.accent ? 'true' : undefined}
        aria-describedby={errors.accent ? 'brand-err-accent' : undefined}
        placeholder="#1a73e8"
        value={accent}
        disabled={!id}
        onchange={(e) => commit('accent', e.currentTarget)}
      />
      <input
        class="picker"
        type="color"
        aria-label="Pick an accent colour"
        value={swatch}
        disabled={!id}
        onchange={(e) => commit('accent', e.currentTarget)}
      />
    </div>
    {#if errors.accent}<p class="err" id="brand-err-accent" role="alert">{errors.accent}</p>{/if}
  {:else if part === 'branding'}
    {#each FIELDS as [key, label, type, hint] (key)}
      {#if type === 'image'}
        <div class="row">
          <span class="lab">{label}<ChangedDot on={changed.has(key)} field={key} /></span>
          <input
            class="text"
            type="text"
            inputmode="url"
            aria-label={label}
            placeholder="media/logo.png, /logo.svg or https://…"
            aria-invalid={errors[key] ? 'true' : undefined}
            aria-describedby={describedBy(changed, key, errors[key] ? `brand-err-${key}` : `brand-hint-${key}`)}
            value={d[key] ?? ''}
            disabled={!id}
            onchange={(e) => commit(key, e.currentTarget)}
          />
          <button
            type="button"
            class="library"
            aria-label="Choose {label} from the media library"
            title="Choose from the media library"
            disabled={!id}
            onclick={() => openMedia({ onpick: (url) => pick(key, url) })}
          >
            <Icon name="image" size={15} />
          </button>
        </div>
      {:else}
        <label class="row">
          <span class="lab">{label}<ChangedDot on={changed.has(key)} field={key} /></span>
          <input
            class="text"
            type="text"
            aria-invalid={errors[key] ? 'true' : undefined}
            aria-describedby={describedBy(changed, key, errors[key] ? `brand-err-${key}` : `brand-hint-${key}`)}
            value={d[key] ?? ''}
            disabled={!id}
            onchange={(e) => commit(key, e.currentTarget)}
          />
        </label>
      {/if}
      {#if errors[key]}<p class="err" id="brand-err-{key}" role="alert">{errors[key]}</p>{/if}
      <p class="hint" id="brand-hint-{key}">{hint}</p>
    {/each}
  {:else}
    <label class="row block">
      <span class="lab">Custom CSS <em>(unsupported)</em><ChangedDot on={changed.has('css')} field="css" /></span>
      <textarea
        class="text css"
        rows="8"
        spellcheck="false"
        aria-invalid={errors.css ? 'true' : undefined}
        aria-describedby={describedBy(changed, 'css', 'brand-css-hint')}
        value={d.css ?? ''}
        disabled={!id}
        onchange={(e) => commit('css', e.currentTarget)}></textarea>
    </label>
    {#if errors.css}<p class="err wide" id="brand-err-css" role="alert">{errors.css}</p>{/if}
    <p class="hint wide" id="brand-css-hint">
      Served after the theme: it can restyle anything and may break between versions. The accent, title and logos
      preview here; the CSS shows on the dashboard after Apply & deploy.
    </p>
  {/if}
</div>

<style>
  .branding {
    display: grid;
    gap: 2px;
  }
  .row {
    display: flex;
    align-items: center;
    gap: 8px;
    min-height: 32px;
    padding: 2px 4px;
    font-size: 12.5px;
    color: var(--muted);
  }
  .row.block {
    align-items: flex-start;
    flex-direction: column;
    gap: 4px;
  }
  .block .lab {
    flex: none;
  }
  .lab {
    flex: 0 0 116px;
    display: flex;
    align-items: center;
    gap: 6px;
    color: var(--muted);
  }
  .lab em {
    font-style: normal;
    color: var(--faint);
  }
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
  .hex {
    flex: 0 0 96px;
    width: 96px;
    font-variant-numeric: tabular-nums;
  }
  .library {
    display: grid;
    place-items: center;
    flex-shrink: 0;
    width: 32px;
    height: 28px;
    border-radius: 8px;
    border: 1px solid var(--line-strong);
    background: var(--surface-2);
    color: var(--muted);
  }
  .library:hover {
    border-color: color-mix(in srgb, var(--accent) 50%, var(--line-strong));
    color: var(--accent);
  }
  .library:disabled {
    opacity: 0.5;
    cursor: not-allowed;
  }
  .css {
    height: auto;
    padding: 6px 8px;
    font-family: ui-monospace, monospace;
    font-size: 12px;
    resize: vertical;
  }
  .picker {
    width: 34px;
    height: 28px;
    padding: 0 2px;
    border-radius: 7px;
    border: 1px solid var(--line-strong);
    background: var(--surface-2);
  }
  .swatch {
    display: grid;
    place-items: center;
    width: 26px;
    height: 26px;
    border-radius: 50%;
    border: 1px solid var(--line-strong);
  }
  .swatch.current {
    border-color: var(--fg);
    box-shadow: 0 0 0 1px var(--fg);
  }
  .dot {
    width: 16px;
    height: 16px;
    border-radius: 50%;
    background: var(--accent);
  }
  .swatch:disabled {
    opacity: 0.4;
    cursor: not-allowed;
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
  .wide {
    margin-left: 4px;
  }
</style>

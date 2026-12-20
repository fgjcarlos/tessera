<script>
  // Dashboard style (#165) in the builder's settings dialog: the font, the density, the corner radius, the card and the gap between widgets (#385). Each is a
  // draft edit (one undo step) that Apply writes to tessera-base, like the branding. The font file and its name are
  // text: a value the runtime would drop is not taken (the field says why and keeps the draft's value), as in BrandingPanel.
  import { ui } from '../lib/store.svelte.js';
  import { layout, changeApp } from '../lib/layout.svelte.js';
  import { FONT_CHIPS, STYLE, checkBrand, cleanFontFamily, cleanFontUrl } from '../lib/brand-edit.js';
  import ChangedDot from '../builder/ChangedDot.svelte';
  import { describedBy } from '../lib/settings-tabs.js';

  let { changed = new Set() } = $props();

  const id = $derived(ui.app.id);
  const d = $derived(layout.appDraft[id] ?? {});
  let errors = $state({});

  const DENSITY = [
    ['compact', 'Compact'],
    ['', 'Normal'],
  ];
  const RADIUS = [
    ['none', 'None', 0],
    ['small', 'Small', 3],
    ['', 'Normal', 7],
    ['large', 'Large', 12],
  ];
  const CARD = [
    ['', 'Outlined'],
    ['flat', 'Flat'],
    ['none', 'None'],
  ];
  const GAP = [
    ['', 'Normal'],
    ['tight', 'Tight'],
    ['none', 'None'],
  ];
  /** font stack of a chip, each label in its own font ('' = System: the dashboard's default stack) */
  const stack = (v) => (v === 'custom' ? undefined : v === '' ? STYLE.base : STYLE.fonts[v]);

  function pick(key, value) {
    if (key === 'font') errors = {}; // the custom fields' messages belong to that choice
    if (value !== (d[key] ?? '')) changeApp(id, { [key]: value });
  }
  /** Take a text field from the form: into the draft, or the reason it was refused. */
  function commit(key, el) {
    const r = checkBrand(key, el.value);
    errors[key] = r.error ? `Not applied. ${r.error}` : '';
    if (r.error) return;
    el.value = r.value; // what was kept (trimmed)
    if (r.value !== (d[key] ?? '')) changeApp(id, { [key]: r.value });
  }

  // Custom with a name or a file missing is served as the default font: say it until both are there
  const incomplete = $derived(d.font === 'custom' && !(cleanFontFamily(d.fontFamily) && cleanFontUrl(d.fontUrl)));
  const FIELDS = [
    ['fontFamily', 'Family name', 'Plant Sans', 'The name the dashboard uses for the font (letters, digits, spaces)'],
    [
      'fontUrl',
      'Font file',
      '/fonts/plant.woff2',
      'Starts with /, as in /fonts/plant.woff2: a .woff2 served by Node-RED (httpStatic)',
    ],
  ];
</script>

{#snippet seg(field, label, options, hint)}
  <div class="row">
    <span class="lab">{label}<ChangedDot on={changed.has(field)} {field} /></span>
    <div class="ctl">
      <div
        class="seg"
        role="radiogroup"
        aria-label={label}
        aria-describedby={describedBy(changed, field, `style-hint-${field}`)}
      >
        {#each options as [v, text, rx] (v)}
          <button
            role="radio"
            aria-checked={(d[field] ?? '') === v}
            class:on={(d[field] ?? '') === v}
            disabled={!id}
            onclick={() => pick(field, v)}
          >
            <!-- the shape of the choice: stripes for the density, a card for the card, two tiles for the gap, a corner for the radius -->
            <svg viewBox="0 0 48 32" width="17" height="11" aria-hidden="true">
              {#if field === 'density'}
                {#each Array.from({ length: v === 'compact' ? 4 : 3 }) as _, i (i)}
                  <rect
                    x="2"
                    y={v === 'compact' ? 3 + i * 7 : 3 + i * 11}
                    width="44"
                    height={v === 'compact' ? 5 : 4}
                    rx="2"
                  />
                {/each}
              {:else if field === 'card'}
                <rect
                  x="3"
                  y="3"
                  width="42"
                  height="26"
                  rx="5"
                  fill={v === 'flat' ? 'currentColor' : 'none'}
                  fill-opacity=".35"
                  stroke={v === 'flat' ? 'none' : 'currentColor'}
                  stroke-width="4"
                  stroke-dasharray={v === 'none' ? '5 4' : undefined}
                />
              {:else if field === 'gap'}
                <rect x="2" y="6" width={22 - (v === 'none' ? 0 : v === 'tight' ? 2 : 4)} height="20" rx="3" />
                <rect
                  x={26 + (v === 'none' ? -2 : v === 'tight' ? 0 : 2)}
                  y="6"
                  width={22 - (v === 'none' ? 0 : v === 'tight' ? 2 : 4)}
                  height="20"
                  rx="3"
                />
              {:else}
                <rect x="3" y="3" width="42" height="26" {rx} fill="none" stroke="currentColor" stroke-width="4" />
              {/if}
            </svg>
            {text}
          </button>
        {/each}
      </div>
    </div>
  </div>
  <p class="hint" id="style-hint-{field}">{hint}</p>
{/snippet}

<div class="style">
  <div class="row">
    <span class="lab">Font<ChangedDot on={changed.has('font')} field="font" /></span>
    <div class="ctl">
      <div class="seg wrap" role="radiogroup" aria-label="Font" aria-describedby={describedBy(changed, 'font')}>
        {#each FONT_CHIPS as [v, text] (v)}
          <button
            role="radio"
            aria-checked={(d.font ?? '') === v}
            class:on={(d.font ?? '') === v}
            style:font-family={stack(v)}
            disabled={!id}
            onclick={() => pick('font', v)}
          >
            {text}
          </button>
        {/each}
      </div>
    </div>
  </div>

  {#if d.font === 'custom'}
    {#each FIELDS as [key, label, ph, hint] (key)}
      <label class="row">
        <span class="lab">{label}<ChangedDot on={changed.has(key)} field={key} /></span>
        <input
          class="text"
          type="text"
          inputmode={key === 'fontUrl' ? 'url' : undefined}
          placeholder={ph}
          aria-invalid={errors[key] ? 'true' : undefined}
          aria-describedby={describedBy(changed, key, errors[key] ? `style-err-${key}` : `style-hint-${key}`)}
          value={d[key] ?? ''}
          disabled={!id}
          onchange={(e) => commit(key, e.currentTarget)}
        />
      </label>
      {#if errors[key]}<p class="err" id="style-err-{key}" role="alert">{errors[key]}</p>{/if}
      <p class="hint" id="style-hint-{key}">{hint}</p>
    {/each}
    {#if incomplete}<p class="hint" role="status">Both are needed: until then the dashboard keeps its own font.</p>{/if}
  {/if}

  {@render seg('density', 'Density', DENSITY, 'Tighter paddings, gaps and heights. Normal is today’s look.')}
  {@render seg('radius', 'Corner radius', RADIUS, 'Dashboard only, not this editor. Normal is today’s look.')}
  {@render seg('card', 'Card', CARD, 'The look of the widget tiles. Outlined (border and shadow) is today’s look.')}
  {@render seg(
    'gap',
    'Gap',
    GAP,
    'The space between widgets. Normal (16 px) is today’s look. Grid presets are exact with Normal only.',
  )}
</div>

<style>
  .style {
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
  .lab {
    flex: 0 0 116px;
    display: flex;
    align-items: center;
    gap: 6px;
    color: var(--muted);
  }
  .ctl {
    flex: 1;
    min-width: 0;
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 8px;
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
  .seg {
    display: inline-flex;
    gap: 2px;
    padding: 2px;
    border-radius: 9px;
    background: var(--surface-2);
  }
  .seg.wrap {
    flex-wrap: wrap;
  }
  .seg button {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    height: 26px;
    padding: 0 12px;
    border-radius: 7px;
    font-size: 12.5px;
    font-weight: 550;
    color: var(--muted);
  }
  .seg button svg rect {
    fill: currentColor;
  }
  .seg button svg rect[stroke] {
    fill: none;
  }
  .seg button:hover:not(:disabled) {
    background: var(--surface-3);
    color: var(--fg);
  }
  .seg button.on {
    background: var(--surface-3);
    color: var(--fg);
    box-shadow: inset 0 0 0 1px var(--accent);
  }
  .seg button:disabled {
    opacity: 0.4;
    cursor: not-allowed;
  }
</style>

<script>
  // Dashboard style (#165) in the builder's settings dialog: the font, the density, the corner radius, the card and the gap between widgets (#385). Each is a
  // draft edit (one undo step) that Apply writes to tessera-base, like the branding. The font file and its name are
  // text: a value the runtime would drop is not taken (the field says why and keeps the draft's value), as in BrandingPanel.
  import { ui } from '../lib/store.svelte.js';
  import { layout, changeApp } from '../lib/layout.svelte.js';
  import { FONT_CHIPS, STYLE, checkBrand, cleanFontFamily, cleanFontUrl } from '../lib/brand-edit.js';
  import Choice from './Choice.svelte';
  import SettingRow from './SettingRow.svelte';
  import SettingText from './SettingText.svelte';
  import { describedBy } from '../lib/settings-tabs.js';
  import { t } from '../lib/i18n.js';

  let { changed = new Set() } = $props();

  const id = $derived(ui.app.id);
  const d = $derived(layout.appDraft[id] ?? {});
  let errors = $state({});

  const DENSITY = [
    ['compact', t('Compact')],
    ['', t('Normal')],
  ];
  const RADIUS = [
    ['none', t('None'), 0],
    ['small', t('Small'), 3],
    ['', t('Normal'), 7],
    ['large', t('Large'), 12],
  ];
  const CARD = [
    ['', t('Outlined')],
    ['flat', t('Flat')],
    ['none', t('None')],
  ];
  const GAP = [
    ['', t('Normal')],
    ['tight', t('Tight')],
    ['none', t('None')],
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
    errors[key] = r.error ? `${t('Not applied.')} ${r.error}` : '';
    if (r.error) return;
    el.value = r.value; // what was kept (trimmed)
    if (r.value !== (d[key] ?? '')) changeApp(id, { [key]: r.value });
  }

  // Custom with a name or a file missing is served as the default font: say it until both are there
  const incomplete = $derived(d.font === 'custom' && !(cleanFontFamily(d.fontFamily) && cleanFontUrl(d.fontUrl)));
  const FIELDS = [
    [
      'fontFamily',
      t('Family name'),
      'Plant Sans',
      t('The name the dashboard uses for the font (letters, digits, spaces)'),
    ],
    [
      'fontUrl',
      t('Font file'),
      '/fonts/plant.woff2',
      t('Starts with /, as in /fonts/plant.woff2: a .woff2 served by Node-RED (httpStatic)'),
    ],
  ];
</script>

{#snippet seg(field, label, options, hint)}
  <SettingRow {label} {field} {changed}>
    {#snippet mark([v, , rx])}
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
    {/snippet}
    <Choice
      {label}
      {options}
      value={d[field] ?? ''}
      describedby={describedBy(changed, field, `style-hint-${field}`)}
      disabled={!id}
      {mark}
      onpick={(v) => pick(field, v)}
    />
  </SettingRow>
  <p class="hint" id="style-hint-{field}">{hint}</p>
{/snippet}

<div class="style">
  <SettingRow label={t('Font')} field="font" {changed}>
    <Choice
      label={t('Font')}
      options={FONT_CHIPS.map(([v, text]) => [v, t(text)])}
      value={d.font ?? ''}
      describedby={describedBy(changed, 'font')}
      disabled={!id}
      font={stack}
      onpick={(v) => pick('font', v)}
    />
  </SettingRow>

  {#if d.font === 'custom'}
    {#each FIELDS as [key, label, ph, hint] (key)}
      <SettingText
        {label}
        field={key}
        {changed}
        value={d[key]}
        error={errors[key]}
        {hint}
        ids="style"
        placeholder={ph}
        url={key === 'fontUrl'}
        disabled={!id}
        oncommit={commit}
      />
    {/each}
    {#if incomplete}<p class="hint" role="status">
        {t('Both are needed: until then the dashboard keeps its own font.')}
      </p>{/if}
  {/if}

  {@render seg('density', t('Density'), DENSITY, t('Tighter paddings, gaps and heights. Normal is today’s look.'))}
  {@render seg('radius', t('Corner radius'), RADIUS, t('Dashboard only, not this editor. Normal is today’s look.'))}
  {@render seg(
    'card',
    t('Card'),
    CARD,
    t('The look of the widget tiles. Outlined (border and shadow) is today’s look.'),
  )}
  {@render seg(
    'gap',
    t('Gap'),
    GAP,
    t('The space between widgets. Normal (16 px) is today’s look. Grid presets are exact with Normal only.'),
  )}
</div>

<style>
  .style {
    display: grid;
    gap: 2px;
  }
  .hint {
    margin: 0 4px 6px 128px;
    font-size: 12px;
    color: var(--faint);
  }
</style>

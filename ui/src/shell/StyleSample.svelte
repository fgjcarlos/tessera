<script>
  // A small live sample of the draft font, density, corner radius (#165), card and gap (#385), pinned at the bottom of the Appearance
  // tab. It reads its own factors (the same ones the runtime serves), so it shows the draft whatever the canvas wears.
  import { ui } from '../lib/store.svelte.js';
  import { layout } from '../lib/layout.svelte.js';
  import { fontStack, factors, styleCaption } from '../lib/brand-edit.js';
  import { t } from '../lib/i18n.js';

  const d = $derived(layout.appDraft[ui.app.id] ?? {});
  const f = $derived(factors(d));
  const caption = $derived(styleCaption(d));
  const [head, ...tail] = $derived(caption.split(' · '));
</script>

<figure
  class="s-pin"
  style:--s-rk={f.radius}
  style:--s-pk={f.pad}
  style:--s-gk={f.gap}
  style:--s-cg={f.cell}
  style:--s-ck={f.ctl}
  style:--s-bg={f.bg}
  style:--s-bd={f.border}
  style:--s-font={fontStack(d)}
>
  <div class="s-sample" inert aria-hidden="true" data-style-sample>
    <div class="s-tile">
      <span class="s-lab">{t('Boiler 2')}</span>
      <span class="s-val">72.4 <small>°C</small></span>
      <span class="s-lab">{t('Setpoint 70')}</span>
    </div>
    <div class="s-tile">
      <div class="s-line"><span>{t('Auto mode')}</span><span class="s-tg"></span></div>
      <div class="s-line"><span class="s-btn">{t('Start')}</span><span class="s-btn o">{t('Stop')}</span></div>
    </div>
    <div class="s-tile">
      <div class="s-line"><span class="s-lab">{t('Flow')}</span><span>64 %</span></div>
      <div class="s-trk"><b></b><i></i></div>
    </div>
  </div>
  <figcaption class="s-cap" aria-live="polite" data-style-caption><b>{head}</b> · {tail.join(' · ')}</figcaption>
</figure>

<style>
  .s-pin {
    position: sticky;
    bottom: -16px;
    z-index: 1;
    margin: 10px -16px -16px;
    padding: 10px 16px 8px;
    background: var(--surface);
    border-top: 1px solid var(--line-strong);
  }
  .s-sample {
    display: grid;
    grid-template-columns: 1fr 1.15fr 1fr;
    gap: calc(12px * var(--s-gk) * var(--s-cg));
    font-family: var(--s-font);
    color: var(--fg);
  }
  .s-tile {
    display: flex;
    flex-direction: column;
    justify-content: center;
    gap: calc(6px * var(--s-gk));
    min-width: 0;
    padding: calc(16px * var(--s-pk));
    border-radius: calc(14px * var(--s-rk));
    background: var(--s-bg);
    border: var(--s-bd);
  }
  .s-lab {
    font-size: 12.5px;
    color: var(--muted);
  }
  .s-val {
    font-size: 22px;
    font-weight: 600;
    line-height: 1.1;
    font-variant-numeric: tabular-nums;
  }
  .s-val small {
    font-size: 13px;
    font-weight: 400;
    color: var(--muted);
  }
  .s-line {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: calc(8px * var(--s-gk));
    font-size: 13px;
  }
  .s-btn {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    height: calc(34px * var(--s-ck));
    padding: 0 12px;
    border-radius: calc(9px * var(--s-rk));
    background: var(--accent);
    color: var(--accent-fg);
    font-size: 13px;
    font-weight: 550;
  }
  .s-btn.o {
    background: transparent;
    border: 1px solid var(--line-strong);
    color: var(--fg);
  }
  .s-tg {
    position: relative;
    flex: none;
    width: 36px;
    height: 20px;
    border-radius: 999px;
    background: var(--accent);
  }
  .s-tg::after {
    content: '';
    position: absolute;
    top: 3px;
    left: 19px;
    width: 14px;
    height: 14px;
    border-radius: 50%;
    background: var(--accent-fg);
  }
  .s-trk {
    position: relative;
    height: 6px;
    margin: 8px 8px 8px 0;
    border-radius: 999px;
    background: var(--surface-3);
  }
  .s-trk b {
    display: block;
    width: 64%;
    height: 100%;
    border-radius: 999px;
    background: var(--accent);
  }
  .s-trk i {
    position: absolute;
    top: -6px;
    left: calc(64% - 9px);
    width: 18px;
    height: 18px;
    border-radius: 50%;
    border: 2px solid var(--accent);
    background: var(--surface);
  }
  .s-cap {
    margin: 6px 4px 0;
    font-size: 12px;
    color: var(--muted);
  }
  .s-cap b {
    color: var(--fg);
    font-weight: 600;
  }
</style>

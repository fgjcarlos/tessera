<script>
  import { t } from '../lib/i18n.js';

  // The dot beside a setting that differs from the last Apply (#166): the visual cue only. For assistive tech the
  // dialog renders a hidden "changed" text per changed field, outside the labels, and the control points to it with
  // aria-describedby (describedBy() in settings-tabs.js): its name stays as it was.
  let { on, field } = $props();
</script>

{#if on}<i class="chg" data-changed={field} title={t('Changed since the last Apply')} aria-hidden="true"></i>{/if}

<style>
  .chg {
    flex: none;
    width: 6px;
    height: 6px;
    border-radius: 50%;
    background: var(--accent);
    box-shadow: 0 0 0 2px var(--accent-soft);
  }
</style>

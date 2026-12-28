<script>
  // The tile of a one-field widget (Input, DateTime): label, "Sent", the box and the error under it.
  import Icon from './Icon.svelte';
  import FieldBox from './FieldBox.svelte';
  import { t } from './i18n.js';
  import { msg } from './i18n-msg.js';

  /** `target`: the id of the input the label names; the error is `<uid>-err`, for its aria-describedby. */
  let { p, uid, target = uid, icon, sent, error, tall = false, children } = $props();
</script>

<div
  class="tile flex h-full flex-col justify-center gap-(--gap) overflow-hidden px-(--pad-lg)"
  class:tall
  class:opacity-50={p.disabled}
>
  <div class="flex items-center gap-2">
    {#if icon}<Icon name={icon} size={15} class="-mr-0.5 shrink-0 text-muted" />{/if}
    <label for={target} class="min-w-0 flex-1 truncate text-[13px] font-medium text-muted" data-inline="label">
      {p.label}{#if p.required}<span class="req" aria-hidden="true"> *</span>{/if}
    </label>
    {#if sent && !error}
      <span class="ok" aria-live="polite"><Icon name="check" size={13} />{t('Sent')}</span>
    {/if}
  </div>
  <FieldBox invalid={!!error} {tall} {children} />
  {#if error}
    <p class="err" id="{uid}-err" role="alert"><Icon name="circle-alert" size={13} class="shrink-0" />{msg(error)}</p>
  {/if}
</div>

<style>
  .tall {
    padding-block: calc(12px * var(--pad-k));
  }
  .req {
    color: var(--alarm);
  }
  .ok {
    display: inline-flex;
    flex-shrink: 0;
    align-items: center;
    gap: 4px;
    font-size: 12px;
    font-weight: 550;
    white-space: nowrap;
    color: var(--ok);
    animation: fade 1.2s ease-out forwards;
  }
  @keyframes fade {
    70% {
      opacity: 1;
    }
    to {
      opacity: 0;
    }
  }
  .err {
    display: flex;
    align-items: center;
    gap: 5px;
    margin: -2px 0 0;
    font-size: 12px;
    font-weight: 550;
    line-height: 1.25;
    color: var(--alarm);
  }
  @media (prefers-reduced-motion: reduce) {
    .ok {
      animation: none;
    }
  }
</style>

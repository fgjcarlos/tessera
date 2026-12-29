<script>
  // Builder only (#461): what a tag name means on the page being edited, under the field that holds it. `~/Oxygen` says
  // the full name for the instance shown; the full name of one machine, bound on a page for all of them, offers `~/`.
  import { fullTag, shortTag } from '../lib/instances.js';
  import { instanceOf, pageShown } from '../builder/instance.svelte.js';
  import { t } from '../lib/i18n.js';

  let { value, onpick } = $props();
  const name = $derived(String(value ?? '').trim());
  const page = $derived(pageShown());
  const inst = $derived(instanceOf(page));
  // the machine a full name belongs to: the longest prefix, as one can be inside another
  const owner = $derived(
    inst && !name.startsWith('~/')
      ? page.instances
          .filter((i) => shortTag(name, i.prefix) !== name)
          .sort((a, b) => b.prefix.length - a.prefix.length)[0]
      : null,
  );
  const short = $derived(owner ? shortTag(name, owner.prefix) : '');
</script>

{#if name.startsWith('~/')}
  {#if inst}
    <span class="hint">{inst.name}: {fullTag(name, inst.prefix)}</span>
  {:else}
    <span class="hint warn">{t('~/ only works on a page with instances.')}</span>
  {/if}
{:else if owner}
  <span class="hint warn">
    {t('Every instance shows this tag of {name}.', { name: owner.name })}
    <!-- the field keeps the focus, so its own undo step takes the change -->
    <button type="button" onmousedown={(ev) => ev.preventDefault()} onclick={() => onpick(short)}>
      {t('Use {tag}', { tag: short })}
    </button>
  </span>
{/if}

<style>
  .hint {
    display: block;
    margin-top: 4px;
    font-size: 11.5px;
    line-height: 1.45;
    color: var(--muted);
    overflow-wrap: anywhere;
  }
  .warn {
    color: var(--warn);
  }
  button {
    color: var(--accent);
    font-weight: 600;
    text-decoration: underline;
    text-underline-offset: 2px;
  }
  button:focus-visible {
    outline: 2px solid var(--accent);
    outline-offset: 2px;
    border-radius: 3px;
  }
</style>

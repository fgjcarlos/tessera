<script>
  import { resolved, toggle } from '../lib/theme.svelte.js';
  import Icon from '../lib/Icon.svelte';
  import { t } from '../lib/i18n.js';
</script>

<button
  onclick={toggle}
  class="grid size-8 place-items-center rounded-(--r-8) text-muted transition-colors hover:bg-surface-2 hover:text-fg"
  aria-label={t('Toggle theme')}
  title={t('Toggle theme')}
>
  <Icon name={resolved() === 'dark' ? 'sun' : 'moon'} size={18} stroke={1.8} />
</button>

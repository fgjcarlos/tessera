<script>
  // The search field over a list of the builder (components, layers, tags, symbols).
  import Icon from '../lib/Icon.svelte';

  /** `small`: the synoptic editor's size. */
  let { value = $bindable(''), label, placeholder, small = false, onkeydown } = $props();
  let input;
  export const focus = () => input?.focus();
</script>

<label class="search" class:small>
  <Icon name="search" size={15} />
  <input
    type={small ? 'text' : 'search'}
    bind:this={input}
    bind:value
    {placeholder}
    aria-label={label}
    onkeydown={(e) => (onkeydown ? onkeydown(e) : e.key === 'Escape' && (value = ''))}
  />
</label>

<style>
  .search {
    display: flex;
    align-items: center;
    gap: 8px;
    margin: 10px 0 8px;
    padding: 0 10px;
    height: 34px;
    border-radius: 9px;
    border: 1px solid var(--line-strong);
    background: var(--surface-2);
    color: var(--faint);
  }
  .search.small {
    margin-top: 2px;
    height: 32px;
  }
  .search:focus-within {
    border-color: var(--accent);
    color: var(--accent);
  }
  input {
    flex: 1;
    min-width: 0;
    height: 100%;
    border: 0;
    outline: 0;
    background: transparent;
    color: var(--fg);
    font: inherit;
    font-size: 13px;
  }
  .small input {
    font-size: 12.5px;
  }
  input::placeholder {
    color: var(--faint);
  }
</style>

<script>
  // A translated phrase with some words marked: <b>, <kbd>, <code> or <em> (#98). Split here, never as HTML.
  // The words are elements of this component: a style of the caller reaches them with :global().
  let { text } = $props();
  const parts = $derived(text.split(/<(b|kbd|code|em)>(.*?)<\/\1>/)); // [text, tag, words, text, tag, words, text…]
</script>

{#each parts as s, i (i)}{#if i % 3 === 0}{s}{:else if i % 3 === 2}{@const tag = parts[i - 1]}{#if tag === 'b'}<b>
        {s}
      </b>{:else if tag === 'kbd'}<kbd>{s}</kbd>{:else if tag === 'code'}<code>{s}</code>{:else}<em>
        {s}
      </em>{/if}{/if}{/each}

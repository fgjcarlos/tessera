<script>
  // Wraps a template compiled in the browser: an error boundary, so a failing
  // template shows its error in the tile instead of breaking the page.
  let { C, data, send, onerror } = $props();
</script>

<svelte:boundary onerror={(e) => onerror(e)}>
  <C w={data.w} {send} />
</svelte:boundary>

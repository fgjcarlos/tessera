<script module>
  // Icons are standalone Lucide SVG files fetched on first use and cached.
  // `iconConfig.base` points at the folder that holds them (the app serves
  // ./icons/, the docs site its own copy).
  export const iconConfig = { base: './icons/' };
  const cache = new Map();
  const NAME = /^[a-z0-9]+(-[a-z0-9]+)*$/;

  function load(name) {
    if (!cache.has(name)) {
      cache.set(
        name,
        fetch(`${iconConfig.base}${name}.svg`)
          .then((r) => (r.ok ? r.text() : ''))
          .then((svg) => svg.match(/<svg[^>]*>([\s\S]*)<\/svg>/)?.[1] ?? '')
          .catch(() => ''),
      );
    }
    return cache.get(name);
  }
</script>

<script>
  /** name: Lucide icon name in kebab-case, e.g. "play", "rotate-ccw" (https://lucide.dev/icons) */
  let { name, size = 18, stroke = 2, class: cls = '' } = $props();
  let inner = $state('');

  $effect(() => {
    const n = name;
    if (!n || !NAME.test(n)) return void (inner = '');
    let live = true;
    load(n).then((s) => live && (inner = s));
    return () => (live = false);
  });
</script>

{#if name}
  <svg
    viewBox="0 0 24 24"
    width={size}
    height={size}
    fill="none"
    stroke="currentColor"
    stroke-width={stroke}
    stroke-linecap="round"
    stroke-linejoin="round"
    class="shrink-0 {cls}"
    aria-hidden="true"
  >
    {@html inner}
  </svg>
{/if}

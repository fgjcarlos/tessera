<script>
  import { ui } from './lib/store.svelte.js';
  import { resolved, toggle } from './lib/theme.svelte.js';
  import { registry } from './widgets/index.js';

  const page = $derived(ui.pages.find((p) => p.path === ui.route) ?? ui.pages[0]);
  const widgets = $derived(
    Object.values(ui.widgets)
      .filter((w) => w.page === page?.id && w.props.visible !== false)
      .sort((a, b) => a.order - b.order),
  );

  $effect(() => {
    const root = document.documentElement;
    root.dataset.theme = resolved();
    root.dataset.accent = ui.app.accent ?? 'teal';
    document.title = page ? `${page.title} · ${ui.app.title}` : ui.app.title;
  });

  // Mobile (4-column grid): narrow, compact widgets take half; the rest full width.
  const compact = new Set(['stat', 'switch', 'button']);
  const spanSm = (w) => (w.width <= 3 && w.height === 1 && compact.has(w.type) ? 2 : 4);

  const statusText = { live: 'Live', connecting: 'Connecting', offline: 'Reconnecting' };
</script>

<div class="min-h-dvh">
  <header class="sticky top-0 z-10 border-b border-line bg-bg/80 backdrop-blur-xl">
    <div class="mx-auto flex h-14 max-w-[1600px] items-center gap-4 px-4 md:px-6">
      <div class="flex min-w-0 items-center gap-2.5">
        <span class="size-2.5 shrink-0 rounded-[3px] bg-accent"></span>
        <span class="truncate text-[15px] font-semibold tracking-tight">{ui.app.title}</span>
      </div>

      {#if ui.pages.length > 1}
        <nav class="-mx-1 flex min-w-0 flex-1 gap-1 overflow-x-auto px-1" aria-label="Pages">
          {#each ui.pages as p (p.id)}
            <a
              href={`#/${p.path}`}
              class="rounded-lg px-3 py-1.5 text-sm whitespace-nowrap transition-colors
                {p.id === page?.id
                ? 'bg-surface-3 text-fg font-medium'
                : 'text-muted hover:text-fg hover:bg-surface-2'}"
              aria-current={p.id === page?.id ? 'page' : undefined}
            >
              {p.title}
            </a>
          {/each}
        </nav>
      {:else}
        <div class="flex-1"></div>
      {/if}

      <div class="flex shrink-0 items-center gap-2">
        <span
          class="flex items-center gap-2 rounded-full border border-line px-2.5 py-1 text-xs text-muted"
          title={ui.clientId ?? ''}
        >
          <span class="relative flex size-2">
            {#if ui.status === 'live'}
              <span class="absolute inline-flex size-full animate-ping rounded-full bg-ok opacity-40"></span>
            {/if}
            <span class="relative inline-flex size-2 rounded-full {ui.status === 'live' ? 'bg-ok' : 'bg-warn'}"></span>
          </span>
          <span class="hidden sm:inline">{statusText[ui.status]}</span>
        </span>
        <button
          onclick={toggle}
          class="grid size-8 place-items-center rounded-lg text-muted transition-colors hover:bg-surface-2 hover:text-fg"
          aria-label="Toggle theme"
        >
          {#if resolved() === 'dark'}
            <svg
              viewBox="0 0 24 24"
              class="size-[18px]"
              fill="none"
              stroke="currentColor"
              stroke-width="1.8"
              stroke-linecap="round"
            >
              <circle cx="12" cy="12" r="4" /><path
                d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41"
              />
            </svg>
          {:else}
            <svg
              viewBox="0 0 24 24"
              class="size-[18px]"
              fill="none"
              stroke="currentColor"
              stroke-width="1.8"
              stroke-linecap="round"
              stroke-linejoin="round"
            >
              <path
                d="M20.985 12.486a9 9 0 1 1-9.473-9.472c.405-.022.617.46.402.803a6 6 0 0 0 8.268 8.268c.344-.215.825-.004.803.401"
              />
            </svg>
          {/if}
        </button>
      </div>
    </div>
  </header>

  <main class="mx-auto max-w-[1600px] px-4 py-5 md:px-6 md:py-6">
    {#if page}
      <h1 class="mb-4 text-xl font-semibold tracking-tight md:mb-5">{page.title}</h1>
      {#if widgets.length}
        <div class="board">
          {#each widgets as w (w.id)}
            {@const C = registry[w.type]}
            <div class="cell" style:--w={w.width} style:--w-sm={spanSm(w)} style:--h={w.height}>
              {#if C}<C {w} />{/if}
            </div>
          {/each}
        </div>
      {:else}
        <p class="text-muted">No widgets on this page yet.</p>
      {/if}
    {:else if ui.status === 'live'}
      <div class="grid place-items-center py-32 text-center">
        <p class="font-medium">Nothing to show</p>
        <p class="mt-1 text-sm text-muted">Add an tessera page and some widgets in Node-RED, then deploy.</p>
      </div>
    {/if}
  </main>
</div>

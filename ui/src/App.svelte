<script>
  import { ui } from './lib/store.svelte.js';
  import { resolved } from './lib/theme.svelte.js';
  import { layout, syncFromWidgets, pageGeom } from './lib/layout.svelte.js';
  import Icon from './lib/Icon.svelte';
  import StatusPill from './shell/StatusPill.svelte';
  import ThemeToggle from './shell/ThemeToggle.svelte';
  import PageView from './shell/PageView.svelte';
  import EditToolbar from './shell/EditToolbar.svelte';

  const page = $derived(ui.pages.find((p) => p.path === ui.route) ?? ui.pages[0]);
  const widgets = $derived(
    Object.values(ui.widgets).filter((w) => w.page === page?.id && (layout.active || w.props.visible !== false)),
  );
  const sidebarNav = $derived(ui.app.nav === 'sidebar');
  const pg = $derived(page ? pageGeom(page) : null);
  let drawer = $state(false);

  $effect(() => {
    const root = document.documentElement;
    root.dataset.theme = resolved();
    root.dataset.accent = ui.app.accent ?? 'teal';
    document.title = `${layout.active ? 'Edit · ' : ''}${page ? `${page.title} · ` : ''}${ui.app.title}`;
  });

  // Keep the layout draft in step with deployed widgets.
  $effect(() => {
    if (layout.active && ui.widgets) syncFromWidgets();
  });

  // Close the mobile drawer when navigating.
  $effect(() => {
    void ui.route;
    drawer = false;
  });

  const href = (p) => `${layout.active ? '?edit=1' : ''}#/${p.path}`;
</script>

{#snippet brand()}
  <div class="flex min-w-0 items-center gap-2.5">
    <span class="size-2.5 shrink-0 rounded-[3px] bg-accent"></span>
    <span class="truncate text-[15px] font-semibold tracking-tight">{ui.app.title}</span>
  </div>
{/snippet}

{#snippet sideLinks()}
  <nav class="flex flex-col gap-0.5" aria-label="Pages">
    {#each ui.pages as p (p.id)}
      {@const current = p.id === page?.id}
      <a
        href={href(p)}
        class="flex items-center gap-3 rounded-lg px-3 py-2 text-sm transition-colors
          {current ? 'bg-surface-3 font-medium text-fg' : 'text-muted hover:bg-surface-2 hover:text-fg'}"
        aria-current={current ? 'page' : undefined}
      >
        <span class="grid size-5 place-items-center {current ? 'text-accent' : ''}">
          <Icon name={p.icon || 'layout-grid'} size={17} />
        </span>
        <span class="truncate">{p.title}</span>
      </a>
    {/each}
  </nav>
{/snippet}

{#snippet content()}
  <main
    class="mx-auto px-4 py-5 md:px-6 md:py-6 {pg?.fullWidth ? 'max-w-none' : 'max-w-[1600px]'}"
    class:pb-32={layout.active}
    class:fit-main={pg?.fit}
  >
    {#if page}
      <h1 class="mb-4 text-xl font-semibold tracking-tight md:mb-5">{page.title}</h1>
      <PageView {page} {widgets} />
    {:else if ui.status === 'live'}
      <div class="grid place-items-center py-32 text-center">
        <p class="font-medium">Nothing to show</p>
        <p class="mt-1 text-sm text-muted">Add a Tessera page and some widgets in Node-RED, then deploy.</p>
      </div>
    {/if}
  </main>
{/snippet}

{#if sidebarNav}
  <!-- ---------------------------------------------------- sidebar navigation -->
  <div class="chrome-sidebar min-h-dvh lg:pl-64">
    <aside class="fixed inset-y-0 left-0 z-20 hidden w-64 flex-col border-r border-line bg-surface lg:flex">
      <div class="flex h-16 items-center px-5">{@render brand()}</div>
      <div class="flex-1 overflow-y-auto px-3 py-2">{@render sideLinks()}</div>
      <div class="flex items-center justify-between border-t border-line px-4 py-3">
        <StatusPill compact={false} />
        <ThemeToggle />
      </div>
    </aside>

    <header
      class="sticky top-0 z-10 flex h-14 items-center gap-3 border-b border-line bg-bg/80 px-4 backdrop-blur-xl lg:hidden"
    >
      <button
        class="grid size-9 place-items-center rounded-lg text-muted hover:bg-surface-2 hover:text-fg"
        onclick={() => (drawer = true)}
        aria-label="Open navigation"
      >
        <Icon name="menu" size={20} />
      </button>
      <div class="min-w-0 flex-1">{@render brand()}</div>
      <StatusPill compact />
      <ThemeToggle />
    </header>

    {#if drawer}
      <div class="fixed inset-0 z-30 lg:hidden" role="dialog" aria-modal="true" aria-label="Navigation">
        <button class="absolute inset-0 bg-black/50" onclick={() => (drawer = false)} aria-label="Close navigation"
        ></button>
        <div class="drawer absolute inset-y-0 left-0 flex w-72 max-w-[85vw] flex-col bg-surface shadow-2xl">
          <div class="flex h-14 items-center justify-between px-4">
            {@render brand()}
            <button
              class="grid size-9 place-items-center rounded-lg text-muted hover:bg-surface-2"
              onclick={() => (drawer = false)}
              aria-label="Close navigation"
            >
              <Icon name="x" size={20} />
            </button>
          </div>
          <div class="px-3 py-2">{@render sideLinks()}</div>
        </div>
      </div>
    {/if}

    {@render content()}
  </div>
{:else}
  <!-- ------------------------------------------------------- tab navigation -->
  <div class="chrome-tabs min-h-dvh">
    <header class="sticky top-0 z-10 border-b border-line bg-bg/80 backdrop-blur-xl">
      <div class="mx-auto flex h-14 max-w-[1600px] items-center gap-4 px-4 md:px-6">
        {@render brand()}
        {#if ui.pages.length > 1}
          <nav class="-mx-1 flex min-w-0 flex-1 gap-1 overflow-x-auto px-1" aria-label="Pages">
            {#each ui.pages as p (p.id)}
              {@const current = p.id === page?.id}
              <a
                href={href(p)}
                class="flex items-center gap-2 rounded-lg px-3 py-1.5 text-sm whitespace-nowrap transition-colors
                  {current ? 'bg-surface-3 font-medium text-fg' : 'text-muted hover:bg-surface-2 hover:text-fg'}"
                aria-current={current ? 'page' : undefined}
              >
                {#if p.icon}<Icon name={p.icon} size={15} class={current ? 'text-accent' : ''} />{/if}
                {p.title}
              </a>
            {/each}
          </nav>
        {:else}
          <div class="flex-1"></div>
        {/if}
        <div class="flex shrink-0 items-center gap-2">
          <StatusPill />
          <ThemeToggle />
        </div>
      </div>
    </header>
    {@render content()}
  </div>
{/if}

{#if layout.active}
  <EditToolbar {page} />
{/if}

<style>
  /* height taken by the app chrome above the page (used by fit-to-screen and sticky sidebars) */
  .chrome-tabs,
  .chrome-sidebar {
    --chrome: 56px;
  }
  @media (min-width: 1024px) {
    .chrome-sidebar {
      --chrome: 0px;
    }
    .fit-main {
      display: flex;
      flex-direction: column;
      height: calc(100dvh - var(--chrome));
    }
  }
  .drawer {
    animation: slide-in 0.2s ease-out;
  }
  @keyframes slide-in {
    from {
      transform: translateX(-100%);
    }
  }
</style>

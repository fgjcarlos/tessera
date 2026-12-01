<script>
  import Notifications from './shell/Notifications.svelte';
  import { ui } from './lib/store.svelte.js';
  import { resolved, theme } from './lib/theme.svelte.js';
  import { layout, pageGeom, appGeom } from './lib/edit-state.svelte.js';
  import Icon from './lib/Icon.svelte';
  import StatusPill from './shell/StatusPill.svelte';
  import ThemeToggle from './shell/ThemeToggle.svelte';
  import PageView from './shell/PageView.svelte';
  import { preload, preloadAll } from './widgets/index.svelte.js';

  // The builder (palette, inspector, toolbar, drag and resize) is a separate
  // chunk, loaded only in edit mode: plain dashboards never download it.
  let builder = $state.raw(null);
  let builderError = $state('');
  if (layout.active) {
    preloadAll(); // the palette can drop any widget: have them all ready
    import('./builder/index.js').then((m) => (builder = m)).catch((e) => (builderError = String(e?.message ?? e)));
  }
  const editing = $derived(layout.active && !!builder);

  // The author's device preview (?preview, #150) is another chunk, also on demand: operators never get it.
  let preview = $state.raw(null);
  const previewing = !layout.active && new URLSearchParams(location.search).has('preview');
  if (previewing) import('./preview/index.js').then((m) => (preview = m));

  // In the builder, pages and widgets include unapplied/undeployed changes.
  const pages = $derived(editing ? builder.pageList() : ui.pages);
  const page = $derived(pages.find((p) => p.path === ui.route) ?? pages[0]);
  const widgets = $derived(
    editing
      ? page
        ? builder.pageWidgets(page.id)
        : []
      : Object.values(ui.widgets).filter((w) => w.page === page?.id && w.props.visible !== false),
  );
  const app = $derived(appGeom(ui.app));

  // Each page loads its own widget types (PageView). Once the browser is idle,
  // fetch the types the other pages use too, so navigating feels instant.
  $effect(() => {
    const types = Object.values(ui.widgets).map((w) => w.type);
    if (!types.length) return;
    const idle = window.requestIdleCallback ?? ((f) => setTimeout(f, 1500));
    const cancel = window.cancelIdleCallback ?? clearTimeout;
    const h = idle(() => preload(types), { timeout: 4000 });
    return () => cancel(h);
  });
  const nav = $derived(app.nav);
  const sideNav = $derived(nav === 'sidebar' || nav === 'sidebar-topbar');
  const pg = $derived(page ? pageGeom(page) : null);

  let drawer = $state(false); // phone navigation (drawer or dropdown)

  // Collapsed sidebar is a per-viewer preference.
  const COLLAPSE_KEY = 'tessera.nav.collapsed';
  let collapsedPref = $state(load());
  // The builder needs room for its palette and inspector: icon rail while editing.
  const collapsed = $derived(collapsedPref || layout.active);
  function load() {
    try {
      return localStorage.getItem(COLLAPSE_KEY) === '1';
    } catch {
      return false;
    }
  }
  // Animate the content's padding only after the viewer collapses the nav: a media-query change
  // (resize across the desktop breakpoint, a full-page capture) must not replay it from 0.
  let animateNav = $state(false);
  function toggleCollapsed() {
    animateNav = true;
    collapsedPref = !collapsedPref;
    try {
      localStorage.setItem(COLLAPSE_KEY, collapsedPref ? '1' : '0');
    } catch {}
  }

  $effect(() => {
    const root = document.documentElement;
    theme.app = layout.active ? app.theme : null;
    root.dataset.theme = resolved();
    root.dataset.accent = app.accent ?? 'teal';
    document.title = `${layout.active ? 'Edit · ' : ''}${page ? `${page.title} · ` : ''}${app.title}`;
  });

  // Keep the layout draft in step with deployed widgets.
  $effect(() => {
    if (editing && ui.widgets) builder.syncFromWidgets();
  });

  // Close phone navigation when navigating.
  $effect(() => {
    void ui.route;
    drawer = false;
  });

  const href = (p) => `${layout.active ? '?edit=1' : ''}#/${p.path}`;
  const go = (p) => (location.hash = `#/${p.path}`);

  // ------------------------------------------------------------ kiosk (#151)
  // A display mode, whatever the navigation: ?kiosk turns it on for this screen, ?kiosk=0 off, else the
  // dashboard's "Kiosk by default". No chrome until someone moves the pointer or touches the screen.
  const flag = new URLSearchParams(location.search).get('kiosk');
  const kiosk = $derived(!layout.active && (flag === null ? app.kioskDefault : flag !== '0'));
  let lastActivity = 0; // no interaction yet: rotation starts right away
  let showKioskUi = $state(false);
  let hideTimer;
  function activity() {
    lastActivity = Date.now();
    showKioskUi = true;
    clearTimeout(hideTimer);
    hideTimer = setTimeout(() => (showKioskUi = false), 3000);
  }
  // the next (1) or previous (-1) page included in kiosk ("Include in kiosk"), wrapping; none: stay
  function step(dir) {
    const n = pages.length;
    for (let k = 1, at = pages.indexOf(page); k <= n; k++) {
      const p = pages[(at + k * dir + n) % n];
      if (p.kiosk !== false) return go(p);
    }
  }

  // Rotate pages; pause for 30 s after someone touches the screen.
  $effect(() => {
    if (!kiosk || !app.kioskRotate || !pages.some((p) => p.kiosk !== false)) return;
    const t = setInterval(() => Date.now() - lastActivity > 30000 && step(1), app.kioskRotate * 1000);
    return () => clearInterval(t);
  });

  // the keys also belong to controls (a caret, a slider, a list): leave them alone there, and with a modifier
  const OWN = 'input,textarea,select,[contenteditable],[role=slider],[role=spinbutton],[role=listbox],[role=menu]';
  function kioskKeys(e) {
    if (!kiosk || (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft')) return;
    if (e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
    const t = e.composedPath()[0]; // inside a Shadow DOM too (template, extensions)
    if (t.isContentEditable || t.closest?.(OWN)) return;
    activity();
    step(e.key === 'ArrowRight' ? 1 : -1);
  }
</script>

<svelte:window
  onkeydown={(e) => {
    if (e.key === 'Escape') drawer = false;
    kioskKeys(e);
  }}
  onpointermove={() => kiosk && activity()}
  onpointerdown={() => kiosk && activity()}
/>

{#snippet brand(compact = false)}
  <div class="flex min-w-0 items-center gap-2.5" class:justify-center={compact}>
    <span class="size-2.5 shrink-0 rounded-[3px] bg-accent"></span>
    {#if !compact}<span class="truncate text-[15px] font-semibold tracking-tight">{app.title}</span>{/if}
  </div>
{/snippet}

{#snippet sideLinks(compact = false)}
  <nav class="flex flex-col gap-0.5" aria-label="Pages">
    {#each pages as p (p.id)}
      {@const current = p.id === page?.id}
      <a
        href={href(p)}
        data-page-drop={layout.active ? p.id : undefined}
        class:drop-target={layout.dropPage === p.id}
        title={compact ? p.title : undefined}
        class="flex items-center gap-3 rounded-lg py-2 text-sm transition-colors
          {compact ? 'justify-center px-0' : 'px-3'}
          {current ? 'bg-surface-3 font-medium text-fg' : 'text-muted hover:bg-surface-2 hover:text-fg'}"
        aria-current={current ? 'page' : undefined}
      >
        <span class="grid size-5 shrink-0 place-items-center {current ? 'text-accent' : ''}">
          <Icon name={p.icon || 'layout-grid'} size={17} />
        </span>
        {#if compact}<span class="sr-only">{p.title}</span>{:else}<span class="truncate">{p.title}</span>{/if}
      </a>
    {/each}
  </nav>
{/snippet}

{#snippet content(showTitle = true)}
  <main
    class="mx-auto w-full px-4 py-5 md:px-6 md:py-6 {pg?.fullWidth ? 'max-w-none' : 'max-w-[1600px]'}"
    class:pb-32={layout.active}
    class:fit-main={pg?.fit}
  >
    {#if page}
      {#if showTitle}<h1 class="mb-4 text-xl font-semibold tracking-tight md:mb-5">{page.title}</h1>{/if}
      {@const Frame = builder?.DeviceFrame ?? preview?.Frame}
      {#snippet view()}<PageView {page} {widgets} {builder} />{/snippet}
      {#if layout.active && !builder}
        <p class="py-24 text-center text-sm text-muted" role="status">
          {builderError ? `Could not load the builder: ${builderError}` : 'Loading the builder…'}
        </p>
      {:else if Frame}
        <Frame>{@render view()}</Frame>
      {:else if !previewing}
        {@render view()}
      {/if}
    {:else if ui.status === 'live'}
      <div class="grid place-items-center py-32 text-center">
        <p class="font-medium">Nothing to show</p>
        <p class="mt-1 text-sm text-muted">Add a Tessera page and some widgets in Node-RED, then deploy.</p>
      </div>
    {/if}
  </main>
{/snippet}

{#snippet drawerPanel()}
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
{/snippet}

{#if sideNav}
  <!-- --------------------------------------------- sidebar (+ optional top bar) -->
  <div
    class="chrome-side min-h-dvh"
    class:kiosk
    class:shown={showKioskUi || ui.status !== 'live'}
    class:with-topbar={nav === 'sidebar-topbar'}
    class:collapsed
    class:animate-nav={animateNav}
  >
    <aside class="side-nav fixed inset-y-0 left-0 z-20 hidden flex-col border-r border-line bg-surface lg:flex">
      <div class="flex h-16 items-center" class:px-5={!collapsed} class:justify-center={collapsed}>
        {@render brand(collapsed)}
      </div>
      <div class="flex-1 overflow-y-auto py-2" class:px-3={!collapsed} class:px-2.5={collapsed}>
        {@render sideLinks(collapsed)}
      </div>
      <div
        class="flex items-center gap-2 border-t border-line px-3 py-3"
        class:flex-col={collapsed}
        class:justify-between={!collapsed}
      >
        {#if nav === 'sidebar'}
          <StatusPill compact={collapsed} />
          <ThemeToggle />
        {/if}
        <button
          class="grid size-8 place-items-center rounded-lg text-muted transition-colors hover:bg-surface-2 hover:text-fg"
          class:ml-auto={nav === 'sidebar-topbar' && !collapsed}
          onclick={toggleCollapsed}
          aria-label={collapsed ? 'Expand navigation' : 'Collapse navigation'}
          title={collapsed ? 'Expand' : 'Collapse'}
        >
          <Icon name={collapsed ? 'panel-left-open' : 'panel-left-close'} size={18} stroke={1.8} />
        </button>
      </div>
    </aside>

    <div class="side-content">
      <header
        class="sticky top-0 z-10 flex h-14 items-center gap-3 border-b border-line bg-bg/80 px-4 backdrop-blur-xl md:px-6
          {nav === 'sidebar' ? 'lg:hidden' : ''}"
      >
        <button
          class="-ml-1 grid size-9 place-items-center rounded-lg text-muted hover:bg-surface-2 hover:text-fg lg:hidden"
          onclick={() => (drawer = true)}
          aria-label="Open navigation"
        >
          <Icon name="menu" size={20} />
        </button>
        {#if nav === 'sidebar-topbar' && page}
          <div class="flex min-w-0 flex-1 items-center gap-2.5">
            <span class="hidden text-accent lg:inline"><Icon name={page.icon || 'layout-grid'} size={18} /></span>
            <h1 class="truncate text-[15px] font-semibold tracking-tight">{page.title}</h1>
          </div>
        {:else}
          <div class="min-w-0 flex-1">{@render brand()}</div>
        {/if}
        <StatusPill compact />
        <ThemeToggle />
      </header>
      {@render content(kiosk || nav === 'sidebar')}
    </div>
    {@render drawerPanel()}
  </div>
{:else}
  <!-- -------------------------------------------------------------- top bar -->
  <div class="chrome-top min-h-dvh" class:kiosk class:shown={showKioskUi || ui.status !== 'live'}>
    <header class="sticky top-0 z-10 border-b border-line bg-bg/80 backdrop-blur-xl">
      <div class="mx-auto flex h-14 items-center gap-6 px-4 md:px-6 {pg?.fullWidth ? 'max-w-none' : 'max-w-[1600px]'}">
        {@render brand()}
        {#if pages.length > 1}
          <nav class="top-links hidden h-full min-w-0 flex-1 md:flex" aria-label="Pages">
            {#each pages as p (p.id)}
              {@const current = p.id === page?.id}
              <a
                href={href(p)}
                data-page-drop={layout.active ? p.id : undefined}
                class:drop-target={layout.dropPage === p.id}
                class="top-link relative flex h-full shrink-0 items-center gap-2 px-3 text-sm whitespace-nowrap transition-colors
                  {current ? 'font-medium text-fg' : 'text-muted hover:text-fg'}"
                class:current
                aria-current={current ? 'page' : undefined}
              >
                {#if p.icon}<Icon name={p.icon} size={15} class={current ? 'text-accent' : ''} />{/if}
                {p.title}
              </a>
            {/each}
          </nav>
        {/if}
        <div class="ml-auto flex shrink-0 items-center gap-2">
          <StatusPill />
          <ThemeToggle />
          {#if pages.length > 1}
            <button
              class="-mr-1 grid size-9 place-items-center rounded-lg text-muted hover:bg-surface-2 hover:text-fg md:hidden"
              onclick={() => (drawer = !drawer)}
              aria-label={drawer ? 'Close navigation' : 'Open navigation'}
              aria-expanded={drawer}
            >
              <Icon name={drawer ? 'x' : 'menu'} size={20} />
            </button>
          {/if}
        </div>
      </div>
      {#if drawer}
        <div class="dropdown border-t border-line px-3 py-2 md:hidden">
          {@render sideLinks()}
        </div>
      {/if}
    </header>
    {@render content(true)}
  </div>
{/if}

<Notifications />

{#if editing}
  <builder.Palette {page} />
  <builder.EditToolbar {page} {pages} {widgets} />
  <builder.Inspector {page} widgets={[...widgets, ...builder.feedbackWidgets()]} />
  {#if layout.confirm}<builder.ConfirmDelete />{/if}
{/if}

<style>
  /* height taken by the app chrome above the page (fit-to-screen, sticky sidebars) */
  .chrome-top,
  .chrome-side {
    --chrome: 56px;
  }
  .side-nav {
    width: 16rem;
    transition: width 0.2s ease;
  }
  .collapsed .side-nav {
    width: 72px;
  }
  @media (min-width: 1024px) {
    /* --edit-left: room for the builder palette while editing */
    .chrome-top {
      padding-left: var(--edit-left, 0px);
      padding-right: var(--edit-right, 0px);
    }
    .chrome-side .side-content {
      padding-right: var(--edit-right, 0px);
    }
    .side-nav {
      left: var(--edit-left, 0px) !important;
    }
    .chrome-side .side-content {
      padding-left: calc(16rem + var(--edit-left, 0px));
    }
    .chrome-side.animate-nav .side-content {
      transition: padding-left 0.2s ease;
    }
    .chrome-side.collapsed .side-content {
      padding-left: calc(72px + var(--edit-left, 0px));
    }
    .chrome-side:not(.with-topbar) {
      --chrome: 0px;
    }
    .fit-main {
      display: flex;
      flex-direction: column;
      height: calc(100dvh - var(--chrome));
    }
  }

  /* top bar: underline marks the current page; fade the edges when links scroll */
  .top-links {
    overflow-x: auto;
    scrollbar-width: none;
    mask-image: linear-gradient(to right, transparent, #000 12px, #000 calc(100% - 24px), transparent);
  }
  .top-links::-webkit-scrollbar {
    display: none;
  }
  .top-link::after {
    content: '';
    position: absolute;
    left: 12px;
    right: 12px;
    bottom: -1px;
    height: 2px;
    border-radius: 2px;
    background: var(--accent);
    transform: scaleX(0);
    transition: transform 0.2s ease;
  }
  .top-link.current::after {
    transform: scaleX(1);
  }
  .dropdown {
    animation: drop 0.15s ease-out;
  }
  @keyframes drop {
    from {
      opacity: 0;
      transform: translateY(-4px);
    }
  }

  /* builder: a page link under a dragged widget */
  .drop-target {
    outline: 2px dashed var(--accent);
    outline-offset: -2px;
    background: var(--accent-soft) !important;
    color: var(--fg) !important;
  }
  .drawer {
    animation: slide-in 0.2s ease-out;
  }
  @keyframes slide-in {
    from {
      transform: translateX(-100%);
    }
  }

  /* kiosk: the page fills the screen; the navigation (and the connection status in it) slides over it while someone is around */
  .kiosk {
    --chrome: 0px;
  }
  .kiosk > header,
  .kiosk .side-content > header {
    position: fixed;
    inset: 0 0 auto;
  }
  .kiosk > header,
  .kiosk .side-content > header,
  .kiosk .side-nav {
    transition:
      transform 0.3s,
      opacity 0.3s,
      visibility 0.3s;
  }
  .kiosk:not(.shown) > header,
  .kiosk:not(.shown) .side-content > header {
    transform: translateY(-100%);
    opacity: 0;
    visibility: hidden;
  }
  .kiosk:not(.shown) .side-nav {
    transform: translateX(-100%);
    opacity: 0;
    visibility: hidden;
  }
  .chrome-side.kiosk .side-content {
    padding-left: 0;
  }
  @media (min-width: 1024px) {
    .chrome-side.kiosk .side-content > header {
      left: 16rem;
    }
    .chrome-side.kiosk.collapsed .side-content > header {
      left: 72px;
    }
  }
</style>

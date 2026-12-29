<script>
  import { ui } from './lib/store.svelte.js';
  import { resolved, theme, fontChanged } from './lib/theme.svelte.js';
  import { layout, pageGeom, appGeom } from './lib/edit-state.svelte.js';
  import Icon from './lib/Icon.svelte';
  import StatusPill from './shell/StatusPill.svelte';
  import ThemeToggle from './shell/ThemeToggle.svelte';
  import FullscreenToggle from './shell/FullscreenToggle.svelte';
  import { enterFullscreen } from './lib/fullscreen.svelte.js';
  import { keepAwake } from './lib/wake-lock.js';
  import PageView from './shell/PageView.svelte';
  import { t, setLang, wanted } from './lib/i18n.js';
  import { preload, preloadAll } from './widgets/index.svelte.js';

  // The builder (palette, inspector, toolbar, drag and resize) is a separate
  // chunk, loaded only in edit mode: plain dashboards never download it.
  let builder = $state.raw(null);
  let builderError = $state('');
  if (layout.active) {
    preloadAll(); // the palette can drop any widget: have them all ready
    import('./builder/index.js')
      .then((m) => m.ready().then(() => (builder = m))) // with its texts in the page's language
      .catch((e) => (builderError = String(e?.message ?? e)));
  }
  const editing = $derived(layout.active && !!builder);

  // The author's device preview (?preview, #150) is another chunk, also on demand: operators never get it.
  let preview = $state.raw(null);
  const previewing = !layout.active && new URLSearchParams(location.search).has('preview');
  if (previewing) import('./preview/index.js').then((m) => m.ready().then(() => (preview = m)));

  // In the builder, pages and widgets include unapplied/undeployed changes.
  const pages = $derived(editing ? builder.pageList() : ui.pages);
  const page = $derived(pages.find((p) => p.path === ui.route) ?? pages[0]);
  const links = $derived(pages.filter((p) => layout.active || !p.hidden)); // #463
  const widgets = $derived(
    editing
      ? page
        ? builder.pageWidgets(page.id)
        : []
      : Object.values(ui.widgets).filter((w) => w.page === page?.id && w.props.visible !== false),
  );
  const app = $derived(appGeom(ui.app));
  // Branding (#93): the logo (the dark variant in the dark theme); the stylesheet is the runtime's (`app.brand` busts its cache)
  const logo = $derived((resolved() === 'dark' && ui.app.logoDark) || ui.app.logo);

  // Toasts and dialogs are a chunk of their own: fetched once the browser is idle, or right away when one arrives first.
  // A failed download is tried again with the next notice.
  let Notifications = $state.raw(null);
  const loadNotifications = () =>
    import('./shell/Notifications.svelte').then(
      (m) => (Notifications = m.default),
      () => {},
    );
  $effect(() => {
    if (ui.notices.length && !Notifications) loadNotifications();
  });

  // Each page loads its own widget types (PageView). Once the browser is idle,
  // fetch the types the other pages use too, so navigating feels instant.
  $effect(() => {
    const types = Object.values(ui.widgets).map((w) => w.type);
    if (!types.length) return;
    const idle = window.requestIdleCallback ?? ((f) => setTimeout(f, 1500));
    const cancel = window.cancelIdleCallback ?? clearTimeout;
    const h = idle(() => (preload(types), loadNotifications()), { timeout: 4000 });
    return () => cancel(h);
  });
  // The replay of the recorded values (#306), on pages with the option: its own chunk, fetched when someone opens it.
  let Replay = $state.raw(null);
  const openReplay = () => import('./replay/Replay.svelte').then((m) => (Replay = m.default));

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
    // a deploy changed the brand stylesheet (#93): its URL carries the version (the server wrote the current one in index.html)
    const css = document.getElementById('brand-css');
    const url = `brand.css?v=${ui.app.brand}`;
    if (ui.app.id && css.getAttribute('href') !== url) {
      css.onload = fontChanged; // charts read the font when they draw: redraw once the new one is there
      css.href = url;
    }
    document.title = `${layout.active ? `${t('Edit')} · ` : ''}${page ? `${page.title} · ` : ''}${app.title}`;
  });

  // The dashboard's language (#98), or the browser's: main.js has loaded this one already. A change renders everything again.
  let lang = $state(wanted);
  $effect(() => {
    setLang(ui.app.lang).then((l) => l && (lang = l));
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
  // Kiosk is the app in full screen: ?kiosk turns it on for this screen, ?kiosk=0 off, else the dashboard's
  // "Kiosk by default". Browsers only allow full screen after a gesture, so the first click or key asks for it.
  const flag = new URLSearchParams(location.search).get('kiosk');
  const kiosk = $derived(!layout.active && (flag === null ? app.kioskDefault : flag !== '0'));
  // Keep screen awake (#234): the dashboard's setting decides, kiosk or not; a redeploy that changes it sends a new init
  $effect(() => keepAwake(ui.app.keepAwake === true));
  const gesture = (e) => kiosk && !e.target.closest?.('[data-fs]') && enterFullscreen(); // the button decides for itself
</script>

<svelte:window
  onkeydown={(e) => {
    if (e.key === 'Escape') drawer = false;
    gesture(e);
  }}
  onpointerdown={gesture}
/>

{#snippet brand(compact = false)}
  <div class="flex min-w-0 items-center gap-2.5" class:justify-center={compact}>
    {#if logo}
      <img src={logo} alt={app.title} class="max-h-7 max-w-full shrink-0" />
    {:else}
      <span class="size-2.5 shrink-0 rounded-(--r-3) bg-accent"></span>
    {/if}
    {#if !compact}<span class="truncate text-[15px] font-semibold tracking-tight">{app.title}</span>{/if}
  </div>
{/snippet}

{#snippet tools(compact)}
  <StatusPill {compact} />
  {#if page?.replay && !layout.active}
    <button
      class="grid size-8 place-items-center rounded-(--r-8) text-muted transition-colors hover:bg-surface-2 hover:text-fg"
      onclick={openReplay}
      aria-label={t('Replay')}
      title={t('Replay')}
    >
      <Icon name="history" size={18} stroke={1.8} />
    </button>
  {/if}
  <ThemeToggle />
  <FullscreenToggle />
{/snippet}

{#snippet sideLinks(compact = false)}
  <nav class="flex flex-col gap-0.5" aria-label={t('Pages')}>
    {#each links as p (p.id)}
      {@const current = p.id === page?.id}
      <a
        href={href(p)}
        data-page-drop={layout.active ? p.id : undefined}
        class:drop-target={layout.dropPage === p.id}
        title={compact ? p.title : undefined}
        class="flex items-center gap-3 rounded-(--r-8) py-2 text-sm transition-colors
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
  <!-- process screen (live only): the page is its first widget, so from 1024 px there is no title and a small padding -->
  {@const screen = pg?.layout === 'screen' && !layout.active && !previewing}
  <main
    class="mx-auto w-full px-4 py-5 md:px-6 md:py-6 {pg?.fullWidth || screen ? 'max-w-none' : 'max-w-[1600px]'} {screen
      ? 'lg:p-2'
      : ''}"
    class:pb-32={layout.active}
    class:fit-main={pg?.fit && pg.layout !== 'screen'}
  >
    {#if page}
      {#if showTitle}
        <h1 class="mb-4 text-xl font-semibold tracking-tight md:mb-5 {screen ? 'lg:hidden' : ''}">{page.title}</h1>
      {/if}
      {@const Frame = builder?.DeviceFrame ?? preview?.Frame}
      {#snippet view()}<PageView {page} {widgets} {builder} />{/snippet}
      {#if layout.active && !builder}
        <p class="py-24 text-center text-sm text-muted" role="status">
          {builderError ? t('Could not load the builder: {error}', { error: builderError }) : t('Loading the builder…')}
        </p>
      {:else if Frame}
        <Frame>{@render view()}</Frame>
      {:else if !previewing}
        {@render view()}
      {/if}
    {:else if ui.status === 'live'}
      <div class="grid place-items-center py-32 text-center">
        <p class="font-medium">{t('Nothing to show')}</p>
        <p class="mt-1 text-sm text-muted">{t('Add a Tessera page and some widgets in Node-RED, then deploy.')}</p>
      </div>
    {/if}
  </main>
{/snippet}

{#snippet drawerPanel()}
  {#if drawer}
    <div class="fixed inset-0 z-30 lg:hidden" role="dialog" aria-modal="true" aria-label={t('Navigation')}>
      <button class="absolute inset-0 bg-black/50" onclick={() => (drawer = false)} aria-label={t('Close navigation')}
      ></button>
      <div class="drawer absolute inset-y-0 left-0 flex w-72 max-w-[85vw] flex-col bg-surface shadow-2xl">
        <div class="flex h-14 items-center justify-between px-4">
          {@render brand()}
          <button
            class="grid size-9 place-items-center rounded-(--r-8) text-muted hover:bg-surface-2"
            onclick={() => (drawer = false)}
            aria-label={t('Close navigation')}
          >
            <Icon name="x" size={20} />
          </button>
        </div>
        <div class="px-3 py-2">{@render sideLinks()}</div>
      </div>
    </div>
  {/if}
{/snippet}

{#key lang}
  {#if sideNav}
    <!-- --------------------------------------------- sidebar (+ optional top bar) -->
    <div
      class="chrome-side min-h-dvh"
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
          class="flex items-center gap-x-1 gap-y-2 border-t border-line px-3 py-3 {collapsed
            ? 'flex-col'
            : 'flex-wrap justify-between'}"
        >
          {#if nav === 'sidebar'}{@render tools(collapsed)}{/if}
          <button
            class="grid size-8 place-items-center rounded-(--r-8) text-muted transition-colors hover:bg-surface-2 hover:text-fg"
            class:ml-auto={nav === 'sidebar-topbar' && !collapsed}
            onclick={toggleCollapsed}
            aria-label={t(collapsed ? 'Expand navigation' : 'Collapse navigation')}
            title={t(collapsed ? 'Expand' : 'Collapse')}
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
            class="-ml-1 grid size-9 place-items-center rounded-(--r-8) text-muted hover:bg-surface-2 hover:text-fg lg:hidden"
            onclick={() => (drawer = true)}
            aria-label={t('Open navigation')}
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
          {@render tools(true)}
        </header>
        {@render content(nav === 'sidebar')}
      </div>
      {@render drawerPanel()}
    </div>
  {:else}
    <!-- -------------------------------------------------------------- top bar -->
    <div class="chrome-top min-h-dvh">
      <header class="sticky top-0 z-10 border-b border-line bg-bg/80 backdrop-blur-xl">
        <div
          class="mx-auto flex h-14 items-center gap-6 px-4 md:px-6 {pg?.fullWidth ? 'max-w-none' : 'max-w-[1600px]'}"
        >
          {@render brand()}
          {#if links.length > 1}
            <nav class="top-links hidden h-full min-w-0 flex-1 md:flex" aria-label={t('Pages')}>
              {#each links as p (p.id)}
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
            {@render tools()}
            {#if links.length > 1}
              <button
                class="-mr-1 grid size-9 place-items-center rounded-(--r-8) text-muted hover:bg-surface-2 hover:text-fg md:hidden"
                onclick={() => (drawer = !drawer)}
                aria-label={t(drawer ? 'Close navigation' : 'Open navigation')}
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

  {#if Notifications}<Notifications />{/if}
  {#if Replay && page?.replay}<Replay {page} {widgets} onclose={() => (Replay = null)} />{/if}

  {#if editing}
    <builder.Palette {page} />
    <builder.EditToolbar {page} {pages} {widgets} />
    <builder.Inspector {page} widgets={[...widgets, ...builder.feedbackWidgets()]} />
    {#if layout.confirm}<builder.ConfirmDelete />{/if}
    <builder.SynopticHost />
  {/if}
{/key}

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
    border-radius: var(--r-2);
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
</style>

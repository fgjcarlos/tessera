<script>
  // Toasts (stacked per corner, auto-dismiss, pause on hover) and dialogs
  // (one at a time, modal) pushed by tessera-notification nodes.
  import { tick } from 'svelte';
  import { ui, closeNotice } from '../lib/store.svelte.js';
  import Icon from '../lib/Icon.svelte';
  import { portal } from '../lib/portal.js';
  import { t } from '../lib/i18n.js';

  const ICON = { info: 'info', success: 'circle-check', warning: 'triangle-alert', error: 'circle-x' };
  const COLOR = { info: 'var(--accent)', success: 'var(--ok)', warning: 'var(--warn)', error: 'var(--alarm)' };
  const ON = { info: 'var(--accent-fg)', success: 'var(--ok-fg)', warning: 'var(--warn-fg)', error: 'var(--alarm-fg)' };
  const CORNERS = ['top-right', 'top-left', 'top-center', 'bottom-right', 'bottom-left', 'bottom-center'];

  const toasts = $derived(ui.notices.filter((n) => n.kind !== 'dialog'));
  const dialog = $derived(ui.notices.find((n) => n.kind === 'dialog'));
  const queued = $derived(ui.notices.filter((n) => n.kind === 'dialog').length - 1);

  // Auto-dismiss: one timer per toast, paused while hovered or focused.
  const timers = new Map();
  let paused = $state(null);
  $effect(() => {
    const keys = new Set(toasts.map((t) => t.key));
    for (const [k, t] of timers) if (!keys.has(k)) (clearTimeout(t.h), timers.delete(k));
    for (const n of toasts) {
      if (timers.has(n.key) || !(n.timeout > 0)) continue;
      const t = { left: n.timeout * 1000, start: 0, h: 0 };
      t.run = () => {
        t.start = Date.now();
        t.h = setTimeout(() => closeNotice(n.key), t.left);
      };
      t.run();
      timers.set(n.key, t);
    }
  });
  // The page the flow asked for (#454): nothing to offer once it is on screen.
  $effect(() => {
    if (ui.notices.some((n) => n.goto && n.goto === ui.route)) closeNotice('goto');
  });
  const pageTitle = (path) => ui.pages.find((p) => p.path === path)?.title ?? path;
  function hold(key, on) {
    const t = timers.get(key);
    if (!t) return;
    if (on) {
      clearTimeout(t.h);
      t.left -= Date.now() - t.start;
      paused = key;
    } else {
      t.run();
      paused = null;
    }
  }

  // Dialog focus: the primary button gets focus; focus returns afterwards.
  let okBtn = $state();
  let before = null;
  $effect(() => {
    if (!dialog) return;
    before ??= document.activeElement;
    tick().then(() => okBtn?.focus());
  });
  function answer(action) {
    const d = dialog;
    if (!d) return;
    closeNotice(d.key, action);
    tick().then(() => {
      if (!ui.notices.some((n) => n.kind === 'dialog')) {
        before?.focus?.();
        before = null;
      }
    });
  }
  function onkey(e) {
    if (!dialog) return;
    if (e.key === 'Escape' && dialog.cancel) {
      e.preventDefault();
      answer('cancel');
    }
    if (e.key === 'Tab') {
      // keep focus inside the dialog
      const f = [...document.querySelectorAll('.nt-dialog button')];
      const i = f.indexOf(document.activeElement);
      if (e.shiftKey && i <= 0) (e.preventDefault(), f.at(-1)?.focus());
      else if (!e.shiftKey && i === f.length - 1) (e.preventDefault(), f[0]?.focus());
    }
  }
</script>

<svelte:window onkeydown={onkey} />

<!-- on <body>: above stacking contexts of the app chrome or a host page -->
<div use:portal class="nt-root">
  {#each CORNERS as corner (corner)}
    {@const list = toasts.filter((t) => (t.position ?? 'top-right') === corner)}
    {#if list.length}
      <div class="nt-stack {corner}">
        {#each corner.startsWith('bottom') ? list : [...list].reverse() as n (n.key)}
          <div
            class="nt-toast"
            role={n.type === 'error' || n.type === 'warning' ? 'alert' : 'status'}
            style:--c={COLOR[n.type] ?? COLOR.info}
            onpointerenter={() => hold(n.key, true)}
            onpointerleave={() => hold(n.key, false)}
            onfocusin={() => hold(n.key, true)}
            onfocusout={() => hold(n.key, false)}
          >
            <span class="nt-ico"><Icon name={ICON[n.type] ?? 'info'} size={18} /></span>
            <div class="nt-body">
              {#if n.title}<b>{n.title}</b>{/if}
              {#if n.text}<p>{n.text}</p>{/if}
              {#if n.goto}
                <b>{t('Open {page}?', { page: pageTitle(n.goto) })}</b>
                <p>
                  {t(
                    n.hidden
                      ? 'This page is hidden now. What you typed here is not sent yet.'
                      : 'What you typed here is not sent yet.',
                  )}
                </p>
                <a class="nt-go" href="#/{n.goto}">{t('Open the page')}</a>
              {/if}
            </div>
            <button class="nt-x" onclick={() => closeNotice(n.key)} aria-label={t('Dismiss notification')}>
              <Icon name="x" size={15} />
            </button>
            {#if n.timeout > 0}
              <span class="nt-time" class:held={paused === n.key} style:animation-duration="{n.timeout}s"></span>
            {/if}
          </div>
        {/each}
      </div>
    {/if}
  {/each}

  {#if dialog}
    {#key dialog.key}
      <div class="nt-backdrop" role="presentation"></div>
      <div
        class="nt-dialog"
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="nt-title"
        aria-describedby="nt-text"
        style:--c={COLOR[dialog.type] ?? COLOR.info}
        style:--cf={ON[dialog.type] ?? ON.info}
      >
        <span class="nt-dico"><Icon name={ICON[dialog.type] ?? 'info'} size={22} /></span>
        <h2 id="nt-title">{dialog.title || t('Confirm')}</h2>
        {#if dialog.text}<p id="nt-text">{dialog.text}</p>{/if}
        <div class="nt-actions">
          {#if queued > 0}<span class="nt-queue">{t('+{n} more', { n: queued })}</span>{/if}
          {#if dialog.cancel}
            <button class="nt-btn" onclick={() => answer('cancel')}>
              {dialog.cancel === 'Cancel' ? t('Cancel') : dialog.cancel}
            </button>
          {/if}
          <button class="nt-btn primary" bind:this={okBtn} onclick={() => answer('ok')}>{dialog.ok || 'OK'}</button>
        </div>
      </div>
    {/key}
  {/if}
</div>

<style>
  .nt-stack {
    position: fixed;
    z-index: 1000; /* above the app chrome, builder panels and host pages (docs) */
    display: flex;
    flex-direction: column;
    gap: 10px;
    width: min(380px, calc(100vw - 24px));
    pointer-events: none;
  }
  .top-right {
    top: 16px;
    right: 16px;
  }
  .top-left {
    top: 16px;
    left: 16px;
  }
  .top-center {
    top: 16px;
    left: 50%;
    transform: translateX(-50%);
  }
  .bottom-right {
    right: 16px;
    bottom: 16px;
  }
  .bottom-left {
    bottom: 16px;
    left: 16px;
  }
  .bottom-center {
    bottom: 16px;
    left: 50%;
    transform: translateX(-50%);
  }
  .nt-toast {
    position: relative;
    display: flex;
    gap: 12px;
    padding: 13px 12px 13px 13px;
    overflow: hidden;
    border-radius: var(--r-12);
    border: 1px solid color-mix(in srgb, var(--c) 35%, var(--line-strong));
    background: color-mix(in srgb, var(--surface) 92%, var(--c));
    color: var(--fg);
    box-shadow: 0 14px 34px -12px rgb(0 0 0 / 0.45);
    pointer-events: auto;
    animation: nt-in 0.18s ease-out;
  }
  .bottom-right .nt-toast,
  .bottom-left .nt-toast,
  .bottom-center .nt-toast {
    animation-name: nt-in-up;
  }
  @keyframes nt-in {
    from {
      opacity: 0;
      transform: translateY(-8px);
    }
  }
  @keyframes nt-in-up {
    from {
      opacity: 0;
      transform: translateY(8px);
    }
  }
  .nt-ico {
    flex-shrink: 0;
    padding-top: 1px;
    color: var(--c);
  }
  .nt-body {
    flex: 1;
    min-width: 0;
    font-size: 13.5px;
    line-height: 1.45;
  }
  .nt-body b {
    display: block;
    font-weight: 600;
  }
  .nt-body p {
    margin: 0;
    color: var(--muted);
    white-space: pre-line;
    overflow-wrap: anywhere;
  }
  .nt-body b + p {
    margin-top: 2px;
  }
  .nt-go {
    display: inline-block;
    margin-top: 4px;
    padding: 6px 0;
    color: var(--c);
    font-weight: 600;
    text-decoration: underline;
    text-underline-offset: 3px;
  }
  .nt-x {
    display: grid;
    flex-shrink: 0;
    place-items: center;
    width: 26px;
    height: 26px;
    margin: -3px -2px 0 0;
    border-radius: var(--r-7);
    color: var(--faint);
  }
  .nt-x:hover {
    background: var(--surface-3);
    color: var(--fg);
  }
  .nt-time {
    position: absolute;
    left: 0;
    bottom: 0;
    height: 2px;
    width: 100%;
    background: var(--c);
    opacity: 0.5;
    transform-origin: left;
    animation: nt-time linear forwards;
  }
  .nt-time.held {
    animation-play-state: paused;
  }
  @keyframes nt-time {
    to {
      transform: scaleX(0);
    }
  }

  .nt-backdrop {
    position: fixed;
    inset: 0;
    z-index: 1001;
    background: rgb(0 0 0 / 0.5);
    backdrop-filter: blur(2px);
    animation: nt-fade 0.15s ease-out;
  }
  @keyframes nt-fade {
    from {
      opacity: 0;
    }
  }
  .nt-dialog {
    position: fixed;
    top: 50%;
    left: 50%;
    z-index: 1002;
    width: min(440px, calc(100vw - 32px));
    padding: 24px;
    border-radius: var(--r-16);
    border: 1px solid var(--line-strong);
    background: var(--surface);
    color: var(--fg);
    box-shadow: 0 30px 80px -20px rgb(0 0 0 / 0.6);
    transform: translate(-50%, -50%);
    animation: nt-pop 0.16s ease-out;
  }
  @keyframes nt-pop {
    from {
      opacity: 0;
      transform: translate(-50%, -48%) scale(0.98);
    }
  }
  .nt-dico {
    display: grid;
    place-items: center;
    width: 42px;
    height: 42px;
    border-radius: var(--r-12);
    background: color-mix(in srgb, var(--c) 15%, transparent);
    color: var(--c);
  }
  .nt-dialog h2 {
    margin: 14px 0 6px;
    font-size: 17px;
    font-weight: 600;
  }
  .nt-dialog p {
    margin: 0;
    font-size: 14px;
    line-height: 1.55;
    color: var(--muted);
    white-space: pre-line;
    overflow-wrap: anywhere;
  }
  .nt-actions {
    display: flex;
    align-items: center;
    justify-content: flex-end;
    gap: 8px;
    margin-top: 22px;
  }
  .nt-queue {
    margin-right: auto;
    font-size: 12px;
    color: var(--faint);
  }
  .nt-btn {
    height: 38px;
    padding: 0 16px;
    border-radius: var(--r-10);
    border: 1px solid var(--line-strong);
    color: var(--fg);
    font-size: 14px;
    font-weight: 550;
  }
  .nt-btn:hover {
    background: var(--surface-2);
  }
  .nt-btn.primary {
    border-color: transparent;
    background: var(--c);
    color: var(--cf);
  }
  .nt-btn.primary:hover {
    filter: brightness(1.08);
  }
  .nt-btn:focus-visible,
  .nt-go:focus-visible,
  .nt-x:focus-visible {
    outline: 2px solid var(--c);
    outline-offset: 2px;
  }
  @media (prefers-reduced-motion: reduce) {
    .nt-toast,
    .nt-dialog,
    .nt-backdrop {
      animation: none;
    }
    .nt-time {
      display: none;
    }
  }
</style>

<script>
  import { untrack } from 'svelte';
  import { emit, devtools } from '../lib/store.svelte.js';
  import Icon from '../lib/Icon.svelte';
  import { t } from '../lib/i18n.js';
  import { msg } from '../lib/i18n-msg.js';

  let { w } = $props();
  const p = $derived(w.props);
  const uid = `fi-${w.id}`;

  // idle -> asking (the server is giving a one-time token) -> uploading -> done | error. The server checks everything again:
  // what is checked here only saves the operator a round trip.
  let phase = $state('idle');
  let percent = $state(0);
  let name = $state('');
  let message = $state('');
  let drag = $state(false);
  let input;
  let file = null;
  let seq = 0;
  let timer;
  let xhr;
  const busy = $derived(phase === 'asking' || phase === 'uploading');

  const size = (n) => (n < 1048576 ? `${Math.max(1, Math.round(n / 1024))} KB` : `${+(n / 1048576).toFixed(1)} MB`);
  const accept = $derived(Array.isArray(p.accept) ? p.accept : []);
  // the builder's sample preview and the docs have no server: they show the steps instead of sending anything
  const simulated = () => devtools.mute || p.simulate === true;

  function fail(text) {
    clearTimeout(timer);
    phase = 'error';
    message = msg(text);
  }

  function finish(r) {
    phase = 'done';
    message = t('{name} uploaded ({size})', { name: r?.name ?? name, size: size(r?.size ?? file.size) });
  }

  function pick(f) {
    if (!f || busy || p.disabled) return;
    file = f;
    name = f.name;
    message = '';
    percent = 0;
    const ext = /\.([A-Za-z0-9]{1,5})$/.exec(f.name)?.[1]?.toLowerCase();
    if (accept.length && !accept.includes(`.${ext}`))
      return fail(t('Only {types} files', { types: accept.join(', ') }));
    if (!f.size) return fail('The file is empty');
    if (p.maxSize && f.size > p.maxSize) return fail(t('The file is over {size}', { size: size(p.maxSize) }));
    phase = 'asking';
    if (simulated()) return simulate();
    seq++;
    emit(w.id, 'ticket', { req: seq, name: f.name, size: f.size });
    timer = setTimeout(() => {
      emit(w.id, 'cancel', { req: seq }); // an answer that comes late is of no use: its ticket is released
      fail('The server did not answer: try again');
    }, 10000);
  }

  function simulate() {
    phase = 'uploading';
    timer = setInterval(() => {
      percent = Math.min(100, percent + 10);
      if (percent < 100) return;
      clearInterval(timer);
      finish();
    }, 150);
  }

  // The server's answer to this browser's `ticket` (a per-client props message): a token, or why not.
  $effect(() => {
    const got = p.ticket;
    if (!got || got.req !== seq || phase !== 'asking') return;
    untrack(() => {
      clearTimeout(timer);
      if (got.token) send(got.token);
      else fail(got.reason || 'The server refused the file');
    });
  });

  function send(token) {
    phase = 'uploading';
    // the socket's folder: the dashboard is served at /<path>/ and the route is /<path>/upload
    const base = import.meta.env.DEV ? '/tessera/' : location.pathname.replace(/[^/]*$/, '');
    xhr = new XMLHttpRequest();
    xhr.open('POST', `${base}upload`);
    xhr.setRequestHeader('X-Tessera-Token', token);
    xhr.upload.onprogress = (e) => e.lengthComputable && (percent = Math.round((e.loaded / e.total) * 100));
    xhr.onload = () => {
      let r = null;
      try {
        r = JSON.parse(xhr.responseText);
      } catch {
        // not JSON: a proxy's page
      }
      if (xhr.status === 201) finish(r);
      else fail(r?.error || t('The upload failed ({code})', { code: xhr.status }));
    };
    xhr.onerror = () => fail('The connection was lost: try again');
    xhr.send(file); // the file itself is the body: raw bytes, streamed by the browser
  }

  function cancel() {
    clearTimeout(timer);
    clearInterval(timer);
    if (phase === 'asking' && !simulated()) emit(w.id, 'cancel', { req: seq }); // the ticket is not going to be used
    xhr?.abort();
    phase = 'idle';
    message = t('Cancelled');
  }

  const onchange = (e) => {
    pick(e.currentTarget.files?.[0]);
    e.currentTarget.value = ''; // the same file can be chosen again
  };
  const ondrop = (e) => {
    e.preventDefault();
    drag = false;
    pick(e.dataTransfer?.files?.[0]);
  };
</script>

<!-- svelte-ignore a11y_no_static_element_interactions -->
<div
  class="tile flex h-full flex-col justify-center gap-(--gap) overflow-hidden px-(--pad-lg)"
  class:opacity-50={p.disabled}
  ondragover={(e) => {
    e.preventDefault();
    drag = true;
  }}
  ondragleave={() => (drag = false)}
  {ondrop}
>
  <div class="flex items-center gap-2">
    {#if p.icon}<Icon name={p.icon} size={15} class="-mr-0.5 shrink-0 text-muted" />{/if}
    <span class="min-w-0 flex-1 truncate text-[13px] font-medium text-muted" data-inline="label">{p.label}</span>
  </div>
  <div class="zone" class:drag>
    <input
      bind:this={input}
      id={uid}
      class="hidden"
      type="file"
      accept={accept.join(',') || undefined}
      tabindex="-1"
      aria-hidden="true"
      {onchange}
    />
    <button
      type="button"
      class="pick"
      disabled={busy || p.disabled}
      aria-describedby="{uid}-status"
      onclick={() => input.click()}
    >
      <Icon name="upload" size={15} />{t(phase === 'done' ? 'Upload another' : 'Choose a file')}
    </button>
    <span class="hint truncate">
      {t('or drop it here')}{accept.length ? ` · ${accept.join(' ')}` : ''}{p.maxSize
        ? ` · ${t('up to {size}', { size: size(p.maxSize) })}`
        : ''}
    </span>
  </div>
  <div id="{uid}-status" class="status" data-unsent={busy || undefined}>
    {#if busy}
      <span class="min-w-0 flex-1 truncate text-[12.5px] text-muted">{name}</span>
      <div
        class="bar"
        role="progressbar"
        aria-label={t('Upload progress')}
        aria-valuemin="0"
        aria-valuemax="100"
        aria-valuenow={phase === 'asking' ? undefined : percent}
      >
        <div class="fill" style:width="{percent}%"></div>
      </div>
      <span class="w-9 shrink-0 text-right text-[12px] text-muted tabular-nums">{percent}%</span>
      <button type="button" class="cancel" onclick={cancel}>{t('Cancel')}</button>
    {:else if phase === 'error'}
      <p class="msg err" role="alert"><Icon name="circle-alert" size={13} class="shrink-0" />{message}</p>
    {:else if message}
      <p class="msg" class:ok={phase === 'done'} role="status">
        {#if phase === 'done'}<Icon name="check" size={13} class="shrink-0" />{/if}{message}
      </p>
    {/if}
  </div>
</div>

<style>
  .zone {
    display: flex;
    align-items: center;
    gap: 10px;
    min-height: var(--ctl-h);
    padding: 0 8px;
    border: 1px dashed var(--line-strong);
    border-radius: var(--r-9);
    background: var(--surface-2);
    transition:
      border-color 0.15s,
      background-color 0.15s;
  }
  .zone.drag {
    border-color: var(--accent);
    background: var(--accent-soft);
  }
  .pick {
    display: inline-flex;
    flex-shrink: 0;
    align-items: center;
    gap: 6px;
    height: calc(2rem * var(--ctl-k));
    padding: 0 12px;
    border-radius: var(--r-8);
    background: var(--accent);
    color: var(--accent-fg);
    font-size: 13px;
    font-weight: 550;
    cursor: pointer;
  }
  .pick:hover:not(:disabled) {
    filter: brightness(1.08);
  }
  .pick:focus-visible,
  .cancel:focus-visible {
    outline: 2px solid var(--accent);
    outline-offset: 2px;
  }
  .pick:disabled {
    opacity: 0.45;
    cursor: not-allowed;
  }
  .hint {
    min-width: 0;
    font-size: 12px;
    color: var(--faint);
  }
  .status {
    display: flex;
    align-items: center;
    gap: 8px;
    min-height: 20px;
  }
  .bar {
    flex: 1;
    height: 6px;
    overflow: hidden;
    border-radius: var(--r-8);
    background: var(--surface-3);
  }
  .fill {
    height: 100%;
    background: var(--accent);
    transition: width 0.15s linear;
  }
  .cancel {
    flex-shrink: 0;
    padding: 2px 6px;
    border-radius: var(--r-8);
    font-size: 12px;
    color: var(--muted);
    cursor: pointer;
  }
  .cancel:hover {
    color: var(--fg);
    background: var(--surface-3);
  }
  .msg {
    display: flex;
    align-items: center;
    gap: 5px;
    margin: 0;
    min-width: 0;
    font-size: 12.5px;
    font-weight: 550;
    line-height: 1.25;
    color: var(--muted);
  }
  .msg.ok {
    color: var(--ok);
  }
  .msg.err {
    color: var(--alarm);
  }
  @media (prefers-reduced-motion: reduce) {
    .fill,
    .zone {
      transition: none;
    }
  }
</style>

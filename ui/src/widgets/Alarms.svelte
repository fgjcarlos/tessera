<script>
  import { untrack } from 'svelte';
  import { emit, devtools } from '../lib/store.svelte.js';
  import { layout } from '../lib/edit-state.svelte.js';
  import { SEVERITIES, severity, sortAlarms, counts, alarmTime, duration } from '../lib/alarms.js';
  import Icon from '../lib/Icon.svelte';
  import { t } from '../lib/i18n.js';
  import { msg } from '../lib/i18n-msg.js';

  let { w } = $props();
  const p = $derived(w.props);
  const active = $derived(w.state?.active ?? []);
  const history = $derived(w.state?.history ?? []);

  let tab = $state('active');
  let sortBy = $state(null); // null: the configured order
  const by = $derived(sortBy ?? p.sort ?? 'severity');
  const shown = $derived(tab === 'active' ? sortAlarms(active, by) : history);
  const n = $derived(counts(active));
  const unacked = $derived(active.filter((a) => !a.ack && !a.shelved).length);
  const shelvedN = $derived(active.filter((a) => a.shelved).length);
  // #292, #294: the entries of the history that are not an alarm
  const KINDS = {
    shelved: { label: 'Shelved', icon: 'bell-off' },
    unshelved: { label: 'Unshelved', icon: 'bell' },
    escalated: { label: 'Escalated', icon: 'chevrons-up' },
  };
  const kindOf = (k) => KINDS[k] ?? KINDS.unshelved;
  // #97: a screen reader hears the alarms that come in while the page is open, not the ones already there
  let said = $state('');
  let seen = null;
  $effect(() => {
    if (!w.state) return;
    const now = new Map(active.map((a) => [`${a.id} ${a.time}`, a]));
    const fresh = seen ? [...now].filter(([k, a]) => !seen.has(k) && !a.cleared && !a.shelved).map(([, a]) => a) : [];
    seen = now;
    if (!fresh.length) return;
    const text = fresh
      .map((a) => t('{severity} alarm: {text}', { severity: t(severity(a.severity).label), text: a.text }))
      .join('. ');
    said = untrack(() => said) === text ? `${text}\u00a0` : text; // the same alarm again is announced again
  });
  const showHistory = $derived(p.maxHistory !== 0);

  const ack = (id) => p.ackable !== false && !p.disabled && emit(w.id, 'ack', id);

  // #292: shelving needs a list bound to a rules node (it sends `shelve`: the durations its node allows) and, like Ack, not read-only. The browser
  // does not know the user's roles: the server decides, and the form says who may.
  const shelve = $derived(p.ackable !== false && w.state?.shelve?.choices?.length ? w.state.shelve : null);
  const mins = (m) => (m < 60 ? `${m} min` : `${m / 60} h`);
  let shelving = $state(null); // id of the alarm whose form is open
  let minutes = $state(15);
  let reason = $state('');
  // #328: why the server refused the last shelve/unshelve this browser sent (a per-client `props`, never stored). It
  // belongs to the alarm instance it was about: it goes when a new request is made, or the alarm clears or is shelved/unshelved.
  let refusal = $state(null);
  $effect(() => {
    const r = p.shelveRefused;
    if (r) untrack(() => (refusal = { id: r.id, text: r.text, shelved: !!active.find((a) => a.id === r.id)?.shelved }));
  });
  $effect(() => {
    if (!refusal) return;
    const a = active.find((x) => x.id === refusal.id);
    if (!a || a.cleared || !!a.shelved !== refusal.shelved) refusal = null;
  });
  // the form stays open until the server did it (the alarm is shelved) or the alarm is gone or cleared
  $effect(() => {
    if (shelving === null) return;
    const a = active.find((x) => x.id === shelving);
    if (!a || a.cleared || a.shelved) shelving = null;
  });
  const openShelve = (a) => {
    refusal = null;
    shelving = a.id;
    minutes = shelve.choices[0];
    reason = '';
  };
  const sendShelve = (e) => {
    e.preventDefault();
    const r = reason.trim();
    if (!r || shelving === null || p.disabled) return;
    refusal = null;
    emit(w.id, 'shelve', { id: shelving, minutes, reason: r });
  };
  const unshelve = (id) => {
    if (p.disabled) return;
    refusal = null;
    emit(w.id, 'unshelve', id);
  };

  // #252 (design note on #90): the alarms as shown — current tab, current order — saved as CSV in the browser.
  // The helpers are imported on click (their own chunks, never the core or this widget's budget). Only a failed
  // import() says "reload the page": the browser caches a failed module load, so a reload is the one way out.
  // Any other error says so without promising that a reload helps. `busy` keeps a double-click from exporting twice.
  let busy = false;
  let failed = $state(null); // null | 'load' | 'run'

  async function exportCsv() {
    if (busy) return;
    busy = true;
    failed = null;
    try {
      let csv, build;
      try {
        [csv, build] = await Promise.all([import('../lib/csv-export.js'), import('../lib/alarms-csv.js')]);
      } catch {
        failed = 'load';
        return;
      }
      try {
        const { columns, rows } = build.alarmsCsv(shown); // the events of the history too (#329)
        csv.download(csv.filename(w), columns, rows);
        emit(w.id, 'export', { count: rows.length });
      } catch (e) {
        console.error(e);
        failed = 'run';
      }
    } finally {
      busy = false;
    }
  }
</script>

<div class="tile flex h-full flex-col overflow-hidden" class:opacity-50={p.disabled}>
  <span class="sr-only" aria-live="assertive">{said}</span>
  <header>
    <div class="title">
      {#if p.icon}<Icon name={p.icon} size={15} class="shrink-0 text-muted" />{/if}
      <span class="truncate" data-inline="label">{p.label}</span>
    </div>
    <div class="counts" role="group" aria-label={t('Active alarms by severity')}>
      {#each SEVERITIES as s (s.id)}
        {#if n[s.id]}
          <span class="count" style:--t={s.tone} title="{n[s.id]} {t(s.label).toLowerCase()}">
            <Icon name={s.icon} size={12} />{n[s.id]}
          </span>
        {/if}
      {/each}
      {#if shelvedN}
        <span class="count shelved-n" title={t('{n} shelved', { n: shelvedN })}>
          <Icon name="bell-off" size={12} />{shelvedN}
        </span>
      {/if}
      {#if !active.length}
        <span class="count ok"><Icon name="circle-check" size={12} />{t('All clear')}</span>
      {/if}
    </div>
    <span class="flex-1"></span>
    <div class="tools">
      {#if showHistory}
        <div class="tabs" role="group" aria-label={t('Show')}>
          <button aria-pressed={tab === 'active'} onclick={() => (tab = 'active')}>
            {t('Active')} <span class="n">{active.length}</span>
          </button>
          <button aria-pressed={tab === 'history'} onclick={() => (tab = 'history')}>{t('History')}</button>
        </div>
      {/if}
      {#if tab === 'active' && active.length > 1}
        <button
          class="icon-btn"
          onclick={() => (sortBy = by === 'severity' ? 'time' : 'severity')}
          title={t(
            by === 'severity'
              ? 'Sorted by severity: click to sort by time'
              : 'Sorted by time: click to sort by severity',
          )}
          aria-label={t(by === 'severity' ? 'Sort by time' : 'Sort by severity')}
        >
          <Icon name={by === 'severity' ? 'arrow-down-wide-narrow' : 'clock-arrow-down'} size={15} />
        </button>
      {/if}
      {#if p.ackable !== false && tab === 'active' && unacked > 1}
        <button class="ack all" onclick={() => ack('*')} disabled={p.disabled}>
          <Icon name="check-check" size={14} />{t('Ack all')}
        </button>
      {/if}
      {#if failed === 'load'}
        <!-- the helper chunk could not be fetched; the browser caches that failure, so the way back is a reload -->
        <button
          type="button"
          class="csv-export-btn failed"
          aria-label={t('Export failed — reload the page')}
          title={t('The export helper did not load. Reload the page to try again.')}
          data-fs
          onclick={() => location.reload()}
        >
          <Icon name="rotate-cw" size={16} />
        </button>
      {:else if p.exportable !== false && !layout.active && !devtools.mute}
        <!-- 44 × 44 px hit area for gloved operators; data-fs keeps a kiosk click from consuming the fullscreen gesture -->
        <button
          type="button"
          class="csv-export-btn"
          class:failed={failed === 'run'}
          aria-label={t(failed ? 'Export failed — try again' : 'Export as CSV')}
          title={t(failed ? 'The export failed. Try again.' : 'Export as CSV')}
          data-fs
          onclick={exportCsv}
        >
          <Icon name="download" size={16} />
        </button>
      {/if}
    </div>
  </header>

  <ul class="list" aria-label={t(tab === 'active' ? 'Active alarms' : 'Alarm history')}>
    {#each shown as a (a.id + ':' + a.time + (a.kind ?? '') + (a.level ?? ''))}
      {@const s = severity(a.severity)}
      <li
        class="row"
        class:unacked={tab === 'active' && !a.ack && !a.shelved}
        class:blink={tab === 'active' &&
          !a.ack &&
          !a.cleared &&
          !a.shelved &&
          a.severity === 'critical' &&
          p.blink !== false}
        class:past={tab === 'history' || a.cleared || a.shelved}
        style:--t={s.tone}
      >
        <span class="sev" title={t(a.kind ? kindOf(a.kind).label : s.label)}>
          <Icon name={a.kind ? kindOf(a.kind).icon : s.icon} size={17} />
        </span>
        <div class="main">
          <span class="text">{a.kind ? `${t(kindOf(a.kind).label)}: ${a.text}` : a.text}</span>
          <span class="meta">
            <!-- #322: an alarm of a rules node shows its condition (the limit in force when adjusted); the id is the tooltip -->
            <span class="id" title={a.id}>{a.cond ?? a.id}</span>
            <span>{alarmTime(a.time)}</span>
            {#if a.kind === 'escalated'}
              <span>{t('level {n}', { n: a.level })}</span>
              <span>{t('after {time}', { time: `${a.elapsed} min` })}</span>
            {:else if a.kind}
              {#if a.kind === 'shelved'}<span>{t('until {time}', { time: alarmTime(a.until) })}</span>{/if}
              <span>{a.user ? t('by {user}', { user: a.user }) : t('no user')}</span>
              <span class="reason">{a.reason}</span>
            {/if}
            {#if a.cleared}
              <span>{t('cleared after {time}', { time: duration(a.clearTime - a.time) })}</span>
            {/if}
            {#if a.ack && a.ackTime}<span>
                {t('ack {time}', { time: alarmTime(a.ackTime) })}{a.ackUser
                  ? ` ${t('by {user}', { user: a.ackUser })}`
                  : ''}
              </span>{/if}
            {#if a.shelved}
              <span>{t('until {time}', { time: alarmTime(a.shelved.until) })}</span>
              <span>{a.shelved.user ? t('by {user}', { user: a.shelved.user }) : t('no user')}</span>
              <span class="reason">{a.shelved.reason}</span>
            {/if}
          </span>
        </div>
        {#if a.firstOut === true && a.group && !a.kind}
          <!-- #293: the first alarm of its group's burst (first-out); the history entry of that alarm keeps it -->
          <span class="badge first" title={t('First-out of {group}', { group: a.group })}>
            <Icon name="flag" size={12} />{t('First-out')}
          </span>
        {/if}
        {#if tab === 'active'}
          {#if a.level}
            <!-- #294: the level an unacknowledged alarm reached; it stays until the alarm is gone -->
            <span class="badge esc" title={t('Escalated to level {n}', { n: a.level })}>
              <Icon name="chevrons-up" size={12} />{t('Level {n}', { n: a.level })}
            </span>
          {/if}
          {#if a.cleared && !a.ack}
            <span class="badge">{t('Cleared')}</span>
          {/if}
          {#if a.shelved}
            <span class="badge"><Icon name="bell-off" size={12} />{t('Shelved')}</span>
            {#if shelve}
              <button
                class="ack"
                onclick={() => unshelve(a.id)}
                disabled={p.disabled}
                aria-label="{t('Unshelve')} {a.text}"
              >
                {t('Unshelve')}
              </button>
            {/if}
          {:else if !a.cleared && shelve}
            <button class="ack" onclick={() => openShelve(a)} disabled={p.disabled} aria-label="{t('Shelve')} {a.text}">
              <Icon name="bell-off" size={14} />{t('Shelve')}
            </button>
          {/if}
          <!-- a shelved alarm has no Ack button until it is unshelved -->
          {#if !a.shelved && !a.ack && p.ackable !== false}
            <button
              class="ack"
              onclick={() => ack(a.id)}
              disabled={p.disabled}
              aria-label="{t('Acknowledge')} {a.text}"
            >
              {t('Ack')}
            </button>
          {:else if a.ack}
            <span class="badge done"><Icon name="check" size={12} />{t('Acked')}</span>
          {/if}
        {/if}
      </li>
      {#if tab === 'active' && refusal?.id === a.id}
        <li class="refusal"><span role="alert">{msg(refusal.text)}</span></li>
      {/if}
      {#if tab === 'active' && shelving === a.id && shelve}
        <li class="shelf-form">
          <form onsubmit={sendShelve} aria-label="{t('Shelve')} {a.text}">
            <label>
              <span>{t('For')}</span>
              <select bind:value={minutes} aria-label={t('Shelve for')}>
                {#each shelve.choices as m (m)}<option value={m}>{mins(m)}</option>{/each}
              </select>
            </label>
            <label class="grow">
              <span>{t('Reason')}</span>
              <input type="text" bind:value={reason} maxlength="200" required aria-label={t('Reason')} />
            </label>
            <button class="ack" type="submit" disabled={!reason.trim()}>{t('Shelve')}</button>
            <button class="ack cancel" type="button" onclick={() => ((shelving = null), (refusal = null))}>
              {t('Cancel')}
            </button>
            {#if shelve.roles.length}
              <span class="hint">
                {t('Only users with the role {role} can shelve.', { role: shelve.roles.join(', ') })}
              </span>
            {/if}
          </form>
        </li>
      {/if}
    {:else}
      <li class="h-full min-h-[120px] flex flex-col items-center justify-center gap-2 text-[13px] text-faint">
        {#if tab === 'active'}
          <Icon name="shield-check" size={22} />
          <span>{p.emptyText || t('No active alarms')}</span>
        {:else}
          <Icon name="history" size={22} />
          <span>{t('No cleared alarms yet')}</span>
        {/if}
      </li>
    {/each}
  </ul>
</div>

<style>
  header {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 8px 10px;
    padding: calc(12px * var(--pad-k)) calc(14px * var(--pad-k)) 10px calc(16px * var(--pad-k));
    border-bottom: 1px solid var(--line);
  }
  .title {
    display: flex;
    align-items: center;
    gap: 8px;
    min-width: 0;
    font-size: 13px;
    font-weight: 500;
    color: var(--muted);
  }
  .counts {
    display: flex;
    flex-wrap: wrap;
    gap: 5px;
  }
  .count {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    height: 22px;
    padding: 0 8px;
    border-radius: 999px;
    background: color-mix(in srgb, var(--t) 14%, transparent);
    color: var(--t);
    font-size: 12px;
    font-weight: 650;
    font-variant-numeric: tabular-nums;
  }
  .count.ok {
    --t: var(--ok);
  }
  .tools {
    display: flex;
    align-items: center;
    gap: 6px;
  }
  .tabs {
    display: flex;
    padding: 2px;
    border-radius: var(--r-8);
    background: var(--surface-2);
    border: 1px solid var(--line);
  }
  .tabs button {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    height: 26px;
    padding: 0 10px;
    border-radius: var(--r-6);
    font-size: 12.5px;
    font-weight: 500;
    color: var(--muted);
  }
  .tabs button[aria-pressed='true'] {
    background: var(--surface);
    color: var(--fg);
    box-shadow: var(--shadow);
  }
  .tabs .n {
    font-size: 11px;
    color: var(--faint);
    font-variant-numeric: tabular-nums;
  }
  .icon-btn {
    display: grid;
    place-items: center;
    width: 30px;
    height: 30px;
    border-radius: var(--r-8);
    color: var(--muted);
  }
  .icon-btn:hover {
    background: var(--surface-3);
    color: var(--fg);
  }
  /* a 44 × 44 px hit area with a ~30 × 30 visual (WCAG 2.5.8), for gloved fingers on a plant tablet */
  .csv-export-btn {
    position: relative;
    display: grid;
    flex-shrink: 0;
    place-items: center;
    width: 44px;
    height: 44px;
    margin: -7px 0;
    color: var(--muted);
  }
  .csv-export-btn::before {
    position: absolute;
    inset: 7px;
    border-radius: var(--r-8);
    content: '';
  }
  .csv-export-btn:hover {
    color: var(--fg);
  }
  .csv-export-btn:hover::before {
    background: var(--surface-3);
  }
  .csv-export-btn.failed {
    color: var(--alarm);
  }
  .csv-export-btn:focus-visible {
    outline: 2px solid var(--accent);
    outline-offset: -6px;
  }
  .ack {
    display: inline-flex;
    flex-shrink: 0;
    align-items: center;
    gap: 5px;
    height: 30px;
    padding: 0 12px;
    border-radius: var(--r-8);
    border: 1px solid color-mix(in srgb, var(--t, var(--accent)) 45%, transparent);
    background: color-mix(in srgb, var(--t, var(--accent)) 12%, transparent);
    color: var(--fg);
    font-size: 12.5px;
    font-weight: 600;
  }
  .ack:hover:not(:disabled) {
    background: color-mix(in srgb, var(--t, var(--accent)) 22%, transparent);
  }
  .ack.all,
  .ack.cancel {
    --t: var(--accent);
  }
  .count.shelved-n {
    --t: var(--muted);
  }
  .reason {
    color: var(--muted);
  }
  .refusal {
    padding: 6px 14px 6px 16px;
    border-bottom: 1px solid var(--line);
    font-size: 12.5px;
    font-weight: 600;
    color: var(--alarm);
  }
  .shelf-form {
    padding: 8px 14px 10px 16px;
    border-bottom: 1px solid var(--line);
    background: var(--surface-2);
  }
  .shelf-form form {
    display: flex;
    flex-wrap: wrap;
    align-items: flex-end;
    gap: 8px 10px;
  }
  .shelf-form label {
    display: flex;
    flex-direction: column;
    gap: 3px;
    font-size: 12px;
    color: var(--muted);
  }
  .shelf-form label.grow {
    flex: 1;
    min-width: 160px;
  }
  .shelf-form select,
  .shelf-form input {
    height: 30px;
    padding: 0 8px;
    border-radius: var(--r-8);
    border: 1px solid var(--line-strong);
    background: var(--surface);
    color: var(--fg);
    font-size: 13px;
  }
  .shelf-form .hint {
    flex-basis: 100%;
    font-size: 12px;
    color: var(--faint);
  }
  .ack:disabled {
    opacity: 0.45;
  }
  button:focus-visible {
    outline: 2px solid var(--accent);
    outline-offset: 1px;
  }
  .list {
    flex: 1;
    min-height: 0;
    margin: 0;
    padding: 0;
    overflow: auto;
    list-style: none;
  }
  .row {
    display: flex;
    align-items: center;
    gap: 12px;
    min-height: 54px;
    padding: 8px 14px 8px 13px;
    border-bottom: 1px solid var(--line);
    border-left: 3px solid var(--t);
  }
  .row.unacked {
    background: color-mix(in srgb, var(--t) 7%, transparent);
  }
  .row.past {
    border-left-color: color-mix(in srgb, var(--t) 35%, transparent);
  }
  .row.blink {
    animation: blink 1.2s ease-in-out infinite;
  }
  @keyframes blink {
    50% {
      background: color-mix(in srgb, var(--t) 20%, transparent);
    }
  }
  .sev {
    display: grid;
    flex-shrink: 0;
    place-items: center;
    width: 32px;
    height: 32px;
    border-radius: var(--r-9);
    background: color-mix(in srgb, var(--t) 15%, transparent);
    color: var(--t);
  }
  .past .sev {
    background: var(--surface-3);
    color: var(--muted);
  }
  .main {
    display: flex;
    flex: 1;
    flex-direction: column;
    gap: 2px;
    min-width: 0;
  }
  .text {
    overflow: hidden;
    font-size: 14px;
    font-weight: 500;
    white-space: nowrap;
    text-overflow: ellipsis;
  }
  .unacked .text {
    font-weight: 650;
  }
  .past .text {
    color: var(--muted);
  }
  .meta {
    display: flex;
    flex-wrap: wrap;
    gap: 0 10px;
    font-size: 12px;
    color: var(--muted);
    font-variant-numeric: tabular-nums;
  }
  .id {
    font-family: var(--font-mono, ui-monospace, monospace);
    font-size: 11.5px;
  }
  .badge {
    display: inline-flex;
    flex-shrink: 0;
    align-items: center;
    gap: 4px;
    height: 22px;
    padding: 0 8px;
    border-radius: 999px;
    border: 1px solid var(--line-strong);
    font-size: 11.5px;
    font-weight: 600;
    color: var(--muted);
  }
  .badge.esc {
    border-color: color-mix(in srgb, var(--alarm) 45%, transparent);
    color: var(--alarm);
  }
  .badge.first {
    border-color: color-mix(in srgb, var(--accent) 55%, transparent);
    background: color-mix(in srgb, var(--accent) 12%, transparent);
    color: var(--accent);
  }
  .badge.done {
    border-color: transparent;
    color: var(--muted);
  }
  @media (prefers-reduced-motion: reduce) {
    .row.blink {
      animation: none;
      background: color-mix(in srgb, var(--t) 16%, transparent);
    }
  }
</style>

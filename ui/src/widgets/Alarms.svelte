<script>
  import { emit } from '../lib/store.svelte.js';
  import { SEVERITIES, severity, sortAlarms, counts, alarmTime, duration } from '../lib/alarms.js';
  import Icon from '../lib/Icon.svelte';

  let { w } = $props();
  const p = $derived(w.props);
  const active = $derived(w.state?.active ?? []);
  const history = $derived(w.state?.history ?? []);

  let tab = $state('active');
  let sortBy = $state(null); // null: the configured order
  const by = $derived(sortBy ?? p.sort ?? 'severity');
  const shown = $derived(tab === 'active' ? sortAlarms(active, by) : history);
  const n = $derived(counts(active));
  const unacked = $derived(active.filter((a) => !a.ack).length);
  const showHistory = $derived(p.maxHistory !== 0);

  const ack = (id) => p.ackable !== false && !p.disabled && emit(w.id, 'ack', id);
</script>

<div class="tile flex h-full flex-col overflow-hidden" class:opacity-50={p.disabled}>
  <header>
    <div class="title">
      {#if p.icon}<Icon name={p.icon} size={15} class="shrink-0 text-muted" />{/if}
      <span class="truncate" data-inline="label">{p.label}</span>
    </div>
    <div class="counts" aria-label="Active alarms by severity">
      {#each SEVERITIES as s (s.id)}
        {#if n[s.id]}
          <span class="count" style:--t={s.tone} title="{n[s.id]} {s.label.toLowerCase()}">
            <Icon name={s.icon} size={12} />{n[s.id]}
          </span>
        {/if}
      {/each}
      {#if !active.length}
        <span class="count ok"><Icon name="circle-check" size={12} />All clear</span>
      {/if}
    </div>
    <span class="flex-1"></span>
    <div class="tools">
      {#if showHistory}
        <div class="tabs" role="group" aria-label="Show">
          <button aria-pressed={tab === 'active'} onclick={() => (tab = 'active')}>
            Active <span class="n">{active.length}</span>
          </button>
          <button aria-pressed={tab === 'history'} onclick={() => (tab = 'history')}>History</button>
        </div>
      {/if}
      {#if tab === 'active' && active.length > 1}
        <button
          class="icon-btn"
          onclick={() => (sortBy = by === 'severity' ? 'time' : 'severity')}
          title="Sorted by {by}: click to sort by {by === 'severity' ? 'time' : 'severity'}"
          aria-label="Sort by {by === 'severity' ? 'time' : 'severity'}"
        >
          <Icon name={by === 'severity' ? 'arrow-down-wide-narrow' : 'clock-arrow-down'} size={15} />
        </button>
      {/if}
      {#if p.ackable !== false && tab === 'active' && unacked > 1}
        <button class="ack all" onclick={() => ack('*')} disabled={p.disabled}>
          <Icon name="check-check" size={14} />Ack all
        </button>
      {/if}
    </div>
  </header>

  <ul class="list" aria-label={tab === 'active' ? 'Active alarms' : 'Alarm history'}>
    {#each shown as a (a.id + ':' + a.time)}
      {@const s = severity(a.severity)}
      <li
        class="row"
        class:unacked={tab === 'active' && !a.ack}
        class:blink={tab === 'active' && !a.ack && !a.cleared && a.severity === 'critical' && p.blink !== false}
        class:past={tab === 'history' || a.cleared}
        style:--t={s.tone}
      >
        <span class="sev" title={s.label}><Icon name={s.icon} size={17} /></span>
        <div class="main">
          <span class="text">{a.text}</span>
          <span class="meta">
            <span class="id">{a.id}</span>
            <span>{alarmTime(a.time)}</span>
            {#if a.cleared}
              <span>cleared after {duration(a.clearTime - a.time)}</span>
            {/if}
            {#if a.ack && a.ackTime}<span>ack {alarmTime(a.ackTime)}</span>{/if}
          </span>
        </div>
        {#if tab === 'active'}
          {#if a.cleared && !a.ack}
            <span class="badge">Cleared</span>
          {/if}
          {#if !a.ack && p.ackable !== false}
            <button class="ack" onclick={() => ack(a.id)} disabled={p.disabled} aria-label="Acknowledge {a.text}">
              Ack
            </button>
          {:else if a.ack}
            <span class="badge done"><Icon name="check" size={12} />Acked</span>
          {/if}
        {/if}
      </li>
    {:else}
      <li class="empty">
        {#if tab === 'active'}
          <Icon name="shield-check" size={22} />
          <span>{p.emptyText || 'No active alarms'}</span>
        {:else}
          <Icon name="history" size={22} />
          <span>No cleared alarms yet</span>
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
    padding: 12px 14px 10px 16px;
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
    border-radius: 8px;
    background: var(--surface-2);
    border: 1px solid var(--line);
  }
  .tabs button {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    height: 26px;
    padding: 0 10px;
    border-radius: 6px;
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
    border-radius: 8px;
    color: var(--muted);
  }
  .icon-btn:hover {
    background: var(--surface-3);
    color: var(--fg);
  }
  .ack {
    display: inline-flex;
    flex-shrink: 0;
    align-items: center;
    gap: 5px;
    height: 30px;
    padding: 0 12px;
    border-radius: 8px;
    border: 1px solid color-mix(in srgb, var(--t, var(--accent)) 45%, transparent);
    background: color-mix(in srgb, var(--t, var(--accent)) 12%, transparent);
    color: var(--fg);
    font-size: 12.5px;
    font-weight: 600;
  }
  .ack:hover:not(:disabled) {
    background: color-mix(in srgb, var(--t, var(--accent)) 22%, transparent);
  }
  .ack.all {
    --t: var(--accent);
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
    border-radius: 9px;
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
    color: var(--faint);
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
  .badge.done {
    border-color: transparent;
    color: var(--faint);
  }
  .empty {
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 8px;
    height: 100%;
    min-height: 120px;
    font-size: 13px;
    color: var(--faint);
  }
  @media (prefers-reduced-motion: reduce) {
    .row.blink {
      animation: none;
      background: color-mix(in srgb, var(--t) 16%, transparent);
    }
  }
</style>

<script>
  // The schedule editor (#296): the `tessera-schedule` nodes as a week grid (weekly slots, drag to create and resize),
  // a list of exceptions and the name / tag / time zone. Edits are drafts (builder/schedule-request.svelte.js) until
  // Apply sends them to the Node-RED editor as one undoable edit. The grid math is lib/schedule-grid.js; the engine's own
  // rules (clean, overlaps, zoneOk) are lib/schedule.js. Builder chunk only: the toolbar renders it.
  import { onMount, tick } from 'svelte';
  import { SvelteSet } from 'svelte/reactivity';
  import Icon from '../lib/Icon.svelte';
  import { layout } from '../lib/layout.svelte.js';
  import { DAYS, yearly } from '../lib/schedule.js';
  import {
    snap,
    minToY,
    yToMin,
    slotFromDrag,
    dayPieces,
    resize,
    clashes,
    weekStart,
    addDays,
    weekDates,
    exceptionPieces,
  } from '../lib/schedule-grid.js';
  import {
    schedules,
    scheduleList,
    select,
    createSchedule,
    discard,
    isChanged,
    changedIds,
    blockedIds,
    errorsOf,
    applyDrafts,
    closeSchedules,
  } from '../builder/schedule-request.svelte.js';

  const HOUR = 32; // px per hour
  const PPM = HOUR / 60;
  const GUTTER = 44; // px, the hour labels
  const LABELS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
  const zones = typeof Intl !== 'undefined' && Intl.supportedValuesOf ? Intl.supportedValuesOf('timeZone') : [];

  let dialog = $state();
  let scroller = $state();
  let previous = null; // where the focus was: back there when the dialog closes
  let pop = $state(null); // { i, day }: the slot whose fields are open
  let drag = $state(null); // { kind: 'new', day, top, y0, m0, m1, moved } | { kind: 'edge', i, edge, top }

  const list = $derived(scheduleList());
  const d = $derived(schedules.drafts[schedules.selected]);
  const errors = $derived(d ? errorsOf(d) : []);
  const zoneBad = $derived(errors.some((m) => m.includes('time zone')));
  const bad = $derived(blockedIds());
  const changed = $derived(changedIds());
  const canSend = $derived(layout.linked && !layout.stale && changed.length > 0 && !bad.length);
  const clash = $derived(d ? clashes(d.slots) : new Set());
  const columns = $derived(Array.from({ length: 7 }, (_, day) => (d ? dayPieces(d.slots, day) : [])));
  const dates = $derived(weekDates(schedules.week));
  const over = $derived(d ? exceptionPieces(d.exceptions, schedules.week) : []);
  const inWeek = $derived(new Set(over.map((p) => p.i)));
  const slot = $derived(pop && d ? d.slots[pop.i] : null);
  const popAt = $derived.by(() => {
    if (!pop || !slot) return null;
    const p = columns[pop.day].find((x) => x.i === pop.i);
    const top = Math.min(minToY(p?.from ?? 0, PPM), 24 * HOUR - 300);
    const side =
      pop.day < 4
        ? `left: calc(${GUTTER}px + (100% - ${GUTTER}px) * ${(pop.day + 1) / 7} + 4px)`
        : `right: calc((100% - ${GUTTER}px) * ${(7 - pop.day) / 7} + 4px)`;
    return `top: ${Math.max(0, top)}px; ${side}`;
  });

  onMount(() => {
    previous = document.activeElement;
    if (scroller) scroller.scrollTop = 6 * HOUR; // working hours first
    (dialog.querySelector('[data-first]') ?? dialog).focus();
    return () => previous?.focus?.();
  });

  const dayNames = (s) => (s.days ?? []).map((k) => LABELS[DAYS.indexOf(k)] ?? k).join(', ');
  const nameOf = (s) => s.name || '(unnamed)';
  const focusFields = () =>
    tick().then(() => {
      const box = dialog?.querySelector('.pop');
      box?.scrollIntoView({ block: 'nearest' }); // the popover may sit below the visible hours
      box?.querySelector('input')?.focus();
    });

  // ---------------------------------------------------------------- slots
  function addSlot(fields) {
    d.slots.push({ name: `Slot ${d.slots.length + 1}`, ...fields });
    pop = { i: d.slots.length - 1, day: DAYS.indexOf(fields.days[0]) };
    focusFields();
  }
  const addDefault = () => addSlot({ days: DAYS.slice(0, 5), start: '08:00', end: '16:00' });

  function toggleDay(s, key, on) {
    s.days = DAYS.filter((k) => (k === key ? on : s.days.includes(k)));
  }

  function removeSlot() {
    d.slots.splice(pop.i, 1);
    pop = null;
    (dialog?.querySelector('[data-slot]') ?? dialog)?.focus();
  }

  function openSlot(i, day) {
    pop = { i, day };
    focusFields();
  }
  function slotKey(ev, i, day) {
    if (ev.key !== 'Enter' && ev.key !== ' ') return;
    ev.preventDefault();
    openSlot(i, day);
  }
  function closePop() {
    const at = pop;
    pop = null;
    if (at) tick().then(() => dialog?.querySelector(`[data-slot="${at.i}-${at.day}"]`)?.focus());
  }

  // ---------------------------------------------------------------- pointer: drag on empty space, drag an edge
  const minuteAt = (ev) => yToMin(ev.clientY - drag.top, PPM);

  function colDown(ev, day) {
    if (ev.button !== 0 || ev.target !== ev.currentTarget) return; // empty space only: slots and edges have their own
    pop = null;
    ev.currentTarget.setPointerCapture(ev.pointerId);
    const top = ev.currentTarget.getBoundingClientRect().top;
    const m = yToMin(ev.clientY - top, PPM);
    drag = { kind: 'new', day, top, y0: ev.clientY, m0: m, m1: m, moved: false };
  }
  function edgeDown(ev, i, edge) {
    if (ev.button !== 0) return;
    ev.stopPropagation();
    ev.currentTarget.setPointerCapture(ev.pointerId);
    drag = { kind: 'edge', i, edge, top: ev.currentTarget.closest('.col').getBoundingClientRect().top };
  }
  function move(ev) {
    if (!drag) return;
    if (drag.kind === 'new') {
      drag.m1 = minuteAt(ev);
      if (Math.abs(ev.clientY - drag.y0) > 4) drag.moved = true;
    } else Object.assign(d.slots[drag.i], resize(d.slots[drag.i], drag.edge, minuteAt(ev)));
  }
  function up() {
    const g = drag;
    drag = null;
    if (g?.kind === 'new' && g.moved) addSlot(slotFromDrag(g.day, g.m0, g.m1));
  }

  // ---------------------------------------------------------------- week and exceptions
  const setWeek = (text) => (schedules.week = weekStart(text) ?? schedules.week);
  // #361: an exception is yearly while its dates have no year; rows switched on stay so while being typed
  const yearlyRows = new SvelteSet();
  const isYearly = (ex) => yearlyRows.has(ex) || /^\s*\d\d-\d\d\s*$/.test(ex.from || '');
  function setYearly(ex, on) {
    const v = yearly(ex, on, new Date().getFullYear());
    if (on && !v.from) v.from = schedules.week.slice(5);
    if (!on && isYearly({ from: v.from })) v.from = ''; // a yearly text that isn't a date can't become one
    if (on) yearlyRows.add(ex);
    else yearlyRows.delete(ex);
    ex.from = v.from;
    ex.to = v.to;
  }
  const addException = () => d.exceptions.push({ from: schedules.week, to: '', start: '', end: '', name: '' });

  function onkeydown(ev) {
    if (ev.key === 'Escape') {
      ev.preventDefault();
      ev.stopPropagation(); // the builder's shortcuts must not see it (it would clear the selection)
      if (pop) closePop();
      else closeSchedules();
      return;
    }
    if (ev.key !== 'Tab' || !dialog) return;
    // focus trap: Tab cycles inside the dialog and never reaches the builder behind it
    const items = [...dialog.querySelectorAll('button:not([disabled]), input:not([disabled]), [tabindex="0"]')].filter(
      (el) => el.offsetParent && !el.closest('[inert]'),
    );
    if (!items.length) return;
    const i = items.indexOf(document.activeElement);
    if (ev.shiftKey && i <= 0) {
      ev.preventDefault();
      items.at(-1).focus();
    } else if (!ev.shiftKey && i === items.length - 1) {
      ev.preventDefault();
      items[0].focus();
    }
  }
</script>

<div class="backdrop" role="presentation" onclick={closeSchedules}></div>
<div
  class="dialog bui"
  bind:this={dialog}
  role="dialog"
  aria-modal="true"
  aria-labelledby="schedules-title"
  tabindex="-1"
  {onkeydown}
>
  <header role="presentation">
    <Icon name="calendar-clock" size={16} />
    <h2 id="schedules-title">Schedules</h2>
    <span class="sub">Drafts: nothing is saved until Apply</span>
    <button class="icon-btn" onclick={closeSchedules} aria-label="Close schedules (Esc)" title="Close (Esc)">
      <Icon name="x" size={16} />
    </button>
  </header>

  <div class="cols">
    <nav class="side" aria-label="Schedules">
      <ul>
        {#each list as s, n (s.id)}
          <li>
            <button
              class="item"
              class:on={s.id === schedules.selected}
              aria-current={s.id === schedules.selected ? 'true' : undefined}
              data-first={n === 0 || undefined}
              onclick={() => (select(s.id), (pop = null))}
            >
              <span class="nm">{s.name || '(unnamed)'}</span>
              {#if bad.includes(s.id)}
                <span class="mark err" title="Has errors" role="img" aria-label="Has errors">
                  <Icon name="triangle-alert" size={13} />
                </span>
              {:else if isChanged(s.id)}
                <span class="mark" title="Changed since the last apply" role="img" aria-label="Changed"></span>
              {/if}
            </button>
          </li>
        {/each}
      </ul>
      {#if !list.length}<p class="note">No schedules yet.</p>{/if}
      <button class="btn" data-first={!list.length || undefined} onclick={() => (createSchedule(), (pop = null))}>
        <Icon name="plus" size={14} /> New
      </button>
      <p class="hint">Deleting a schedule is done in Node-RED.</p>
    </nav>

    <div class="main">
      {#if !d}
        <p class="note">Choose a schedule, or create one with New.</p>
      {:else}
        <div class="fields">
          <label>Name <input type="text" bind:value={d.name} maxlength="80" /></label>
          <label>Tag <input type="text" bind:value={d.tag} maxlength="80" placeholder="e.g. plant.shift" /></label>
          <label class:bad={zoneBad}>
            Time zone
            <input
              type="text"
              bind:value={d.tz}
              list="schedule-zones"
              placeholder="empty = the server's"
              aria-invalid={zoneBad || undefined}
            />
          </label>
          <datalist id="schedule-zones">
            {#each zones as z (z)}<option value={z}></option>{/each}
          </datalist>
        </div>

        {#if errors.length}
          <ul class="errors" role="alert" aria-label="Errors">
            {#each errors as m (m)}<li>{m}</li>{/each}
          </ul>
        {/if}

        <div class="weekbar">
          <button class="btn sq" onclick={() => setWeek(addDays(schedules.week, -7))} aria-label="Previous week">
            <Icon name="chevron-left" size={15} />
          </button>
          <input
            type="date"
            value={schedules.week}
            onchange={(ev) => setWeek(ev.currentTarget.value)}
            aria-label="Week shown (any day of it)"
          />
          <button class="btn sq" onclick={() => setWeek(addDays(schedules.week, 7))} aria-label="Next week">
            <Icon name="chevron-right" size={15} />
          </button>
          <span class="range">Week of {dates[0]} – {dates[6]}</span>
          <span class="spacer"></span>
          <button class="btn" onclick={addDefault}><Icon name="plus" size={14} /> Add slot</button>
        </div>

        <div class="calhead" style:padding-left="{GUTTER}px">
          {#each dates as date, k (date)}
            <span>{LABELS[k]} <b>{date.slice(8)}</b></span>
          {/each}
        </div>
        <div class="cal" bind:this={scroller}>
          <div class="plot" style:height="{24 * HOUR}px" style:--hour="{HOUR}px">
            {#each { length: 23 } as _, h (h)}
              <span class="hour" style:top="{(h + 1) * HOUR}px">{String(h + 1).padStart(2, '0')}:00</span>
            {/each}
            <div class="days" style:margin-left="{GUTTER}px">
              {#each columns as pieces, day (day)}
                <div
                  class="col"
                  role="presentation"
                  onpointerdown={(ev) => colDown(ev, day)}
                  onpointermove={move}
                  onpointerup={up}
                  onpointercancel={up}
                >
                  {#each pieces as p (`${p.i}-${p.from}`)}
                    {@const s = d.slots[p.i]}
                    <div
                      class="slot"
                      class:clash={clash.has(p.i)}
                      class:cont={!p.head || !p.tail}
                      role="button"
                      tabindex="0"
                      data-slot="{p.i}-{day}"
                      aria-haspopup="dialog"
                      aria-label="{nameOf(s)}, {dayNames(s)} {s.start} to {s.end}{clash.has(p.i)
                        ? ', overlaps another slot'
                        : ''}"
                      style:top="{minToY(p.from, PPM)}px"
                      style:height="{Math.max(minToY(p.to - p.from, PPM), 8)}px"
                      style:left="calc({(p.lane / p.lanes) * 100}% + 2px)"
                      style:width="calc({100 / p.lanes}% - 4px)"
                      onclick={() => openSlot(p.i, day)}
                      onkeydown={(ev) => slotKey(ev, p.i, day)}
                    >
                      {#if p.head}
                        <span
                          class="edge top"
                          role="presentation"
                          onpointerdown={(ev) => edgeDown(ev, p.i, 'start')}
                          onclick={(ev) => ev.stopPropagation()}
                        ></span>
                      {/if}
                      <span class="lbl">{nameOf(s)}</span>
                      <span class="tm">{s.start}–{s.end}</span>
                      {#if p.tail}
                        <span
                          class="edge bottom"
                          role="presentation"
                          onpointerdown={(ev) => edgeDown(ev, p.i, 'end')}
                          onclick={(ev) => ev.stopPropagation()}
                        ></span>
                      {/if}
                    </div>
                  {/each}
                  {#each over.filter((x) => x.day === day) as x (`${x.i}-${x.from}`)}
                    <div
                      class="exc"
                      style:top="{minToY(x.from, PPM)}px"
                      style:height="{minToY(x.to - x.from, PPM)}px"
                      title="Exception: {x.name || 'holiday'}"
                    >
                      <span>{x.name}</span>
                    </div>
                  {/each}
                  {#if drag?.kind === 'new' && drag.day === day && drag.moved}
                    {@const a = snap(Math.min(drag.m0, drag.m1))}
                    {@const b = snap(Math.max(drag.m0, drag.m1))}
                    <div
                      class="ghost"
                      style:top="{minToY(a, PPM)}px"
                      style:height="{Math.max(minToY(b - a, PPM), 4)}px"
                    ></div>
                  {/if}
                </div>
              {/each}
            </div>

            {#if pop && slot && popAt}
              <div class="pop" role="dialog" aria-label="Slot fields" style={popAt}>
                <label>Name <input type="text" bind:value={slot.name} maxlength="80" /></label>
                <fieldset>
                  <legend>Days</legend>
                  {#each DAYS as k, n (k)}
                    <label class="day">
                      <input
                        type="checkbox"
                        checked={slot.days.includes(k)}
                        onchange={(ev) => toggleDay(slot, k, ev.currentTarget.checked)}
                      />
                      {LABELS[n]}
                    </label>
                  {/each}
                </fieldset>
                <div class="two">
                  <label>
                    Start <input type="text" bind:value={slot.start} placeholder="HH:MM" inputmode="numeric" />
                  </label>
                  <label>
                    End <input type="text" bind:value={slot.end} placeholder="HH:MM" inputmode="numeric" />
                  </label>
                </div>
                <p class="hint">An end before the start runs into the next day.</p>
                <div class="acts">
                  <button class="btn danger" onclick={removeSlot}><Icon name="trash-2" size={14} /> Delete</button>
                  <span class="spacer"></span>
                  <button class="btn" onclick={closePop}>Done</button>
                </div>
              </div>
            {/if}
          </div>
        </div>

        <h3>
          Exceptions
          <span class="hint">planned stops (with a name) and holidays (without); drawn over the week above</span>
        </h3>
        <div class="exrows">
          {#each d.exceptions as ex, i (i)}
            <div class="exrow" class:inweek={inWeek.has(i)}>
              {#if isYearly(ex)}
                <label>From <input type="text" bind:value={ex.from} placeholder="MM-DD" /></label>
                <label>To <input type="text" bind:value={ex.to} placeholder="MM-DD" /></label>
              {:else}
                <label>From <input type="date" bind:value={ex.from} /></label>
                <label>To <input type="date" bind:value={ex.to} /></label>
              {/if}
              <label title="The dates have no year (MM-DD): the exception applies every year">
                Every year
                <input
                  type="checkbox"
                  checked={isYearly(ex)}
                  onchange={(ev) => setYearly(ex, ev.currentTarget.checked)}
                />
              </label>
              <label>Start <input type="text" bind:value={ex.start} placeholder="HH:MM" inputmode="numeric" /></label>
              <label>End <input type="text" bind:value={ex.end} placeholder="HH:MM" inputmode="numeric" /></label>
              <label class="wide">Name <input type="text" bind:value={ex.name} maxlength="80" /></label>
              <button class="icon-btn" onclick={() => d.exceptions.splice(i, 1)} aria-label="Delete exception {i + 1}">
                <Icon name="trash-2" size={15} />
              </button>
            </div>
          {/each}
          {#if !d.exceptions.length}<p class="note">No exceptions.</p>{/if}
        </div>
        <div><button class="btn" onclick={addException}><Icon name="plus" size={14} /> Add exception</button></div>
      {/if}
    </div>
  </div>

  <footer>
    <span class="status" role="status">
      {#if !layout.linked}
        Open the builder from the Node-RED editor to apply.
      {:else if layout.stale}
        Reload the Node-RED editor (F5) to apply.
      {:else if bad.length}
        Fix the errors to apply.
      {:else if changed.length}
        {changed.length} schedule{changed.length === 1 ? '' : 's'} changed.
      {:else}
        {layout.notice}
      {/if}
    </span>
    {#if d && isChanged(d.id)}
      <button class="btn" onclick={() => (discard(d.id), (pop = null))}>Discard changes</button>
    {/if}
    <button class="btn" onclick={() => applyDrafts(false)} disabled={!canSend}>Apply</button>
    <button class="btn primary" onclick={() => applyDrafts(true)} disabled={!canSend}>
      <Icon name="rocket" size={14} /> Apply &amp; deploy
    </button>
  </footer>
</div>

<style>
  .backdrop {
    position: fixed;
    inset: 0;
    z-index: 70;
    background: rgb(0 0 0 / 0.45);
  }
  .dialog {
    position: fixed;
    top: 50%;
    left: 50%;
    z-index: 71;
    display: flex;
    flex-direction: column;
    gap: 10px;
    width: min(1180px, calc(100vw - 32px));
    height: min(820px, calc(100vh - 32px));
    padding: 16px;
    border-radius: 16px;
    border: 1px solid var(--line-strong);
    background: var(--surface);
    color: var(--fg);
    box-shadow: 0 30px 80px -20px rgb(0 0 0 / 0.6);
    transform: translate(-50%, -50%);
  }
  .dialog:focus {
    outline: none;
  }
  header,
  footer,
  .weekbar,
  .acts {
    display: flex;
    align-items: center;
    gap: 8px;
  }
  h2 {
    margin: 0;
    font-size: 15px;
    font-weight: 650;
  }
  h3 {
    margin: 6px 0 0;
    font-size: 12px;
    font-weight: 600;
    letter-spacing: 0.05em;
    text-transform: uppercase;
    color: var(--faint);
  }
  h3 .hint {
    letter-spacing: 0;
    text-transform: none;
  }
  .sub {
    flex: 1;
    font-size: 12px;
    color: var(--faint);
  }
  .spacer {
    flex: 1;
  }
  .cols {
    display: flex;
    flex: 1;
    min-height: 0;
    gap: 14px;
  }
  .side {
    display: flex;
    flex: none;
    flex-direction: column;
    gap: 8px;
    width: 190px;
    overflow-y: auto;
  }
  .side ul {
    margin: 0;
    padding: 0;
    list-style: none;
  }
  .item {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 6px;
    width: 100%;
    padding: 7px 10px;
    border-radius: 8px;
    border: 1px solid transparent;
    font-size: 13px;
    color: var(--muted);
    text-align: left;
  }
  .item:hover {
    background: var(--surface-2);
    color: var(--fg);
  }
  .item.on {
    border-color: var(--line-strong);
    background: var(--surface-2);
    color: var(--fg);
  }
  .nm {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .mark {
    flex: none;
    width: 8px;
    height: 8px;
    border-radius: 999px;
    background: var(--accent);
  }
  .mark.err {
    width: auto;
    height: auto;
    background: none;
    color: var(--alarm);
  }
  .main {
    display: flex;
    flex: 1;
    flex-direction: column;
    gap: 10px;
    min-width: 0;
    overflow-y: auto;
  }
  .fields {
    display: flex;
    flex-wrap: wrap;
    gap: 10px;
  }
  label {
    display: flex;
    flex-direction: column;
    gap: 3px;
    font-size: 11.5px;
    font-weight: 550;
    color: var(--muted);
  }
  .fields label {
    flex: 1;
    min-width: 160px;
  }
  label.bad input {
    border-color: var(--alarm);
  }
  input[type='text'],
  input[type='date'] {
    height: 30px;
    min-width: 0;
    padding: 0 8px;
    border-radius: 7px;
    border: 1px solid var(--line-strong);
    background: var(--surface-2);
    color: var(--fg);
    font: inherit;
    font-size: 13px;
  }
  input[type='checkbox'] {
    accent-color: var(--accent);
  }
  .btn,
  .icon-btn {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 6px;
    height: 30px;
    padding: 0 12px;
    border-radius: 8px;
    border: 1px solid var(--line-strong);
    background: var(--surface-2);
    color: var(--fg);
    font: inherit;
    font-size: 13px;
    font-weight: 550;
  }
  .btn.sq {
    width: 30px;
    padding: 0;
  }
  .icon-btn {
    width: 30px;
    padding: 0;
    border-color: transparent;
    background: none;
    color: var(--muted);
  }
  .btn:hover:not(:disabled),
  .icon-btn:hover {
    background: var(--surface-3);
  }
  .btn.primary {
    border-color: var(--accent);
    background: var(--accent);
    color: var(--accent-fg);
  }
  .btn.danger:hover {
    color: var(--alarm);
  }
  .btn:disabled {
    opacity: 0.4;
    cursor: not-allowed;
  }
  :focus-visible {
    outline: 2px solid var(--accent);
    outline-offset: 1px;
  }
  .range {
    font-size: 12px;
    color: var(--muted);
  }
  .note,
  .hint {
    margin: 0;
    font-size: 12px;
    color: var(--faint);
  }
  .note {
    padding: 8px 10px;
    border-radius: 8px;
    border: 1px dashed var(--line-strong);
  }
  .calhead {
    display: grid;
    grid-template-columns: repeat(7, 1fr);
    padding-right: 11px; /* the scroller's bar */
    font-size: 12px;
    color: var(--muted);
    text-align: center;
  }
  .calhead b {
    color: var(--fg);
  }
  .cal {
    flex: none;
    height: min(380px, 42vh);
    overflow-y: scroll;
    border-radius: 10px;
    border: 1px solid var(--line-strong);
    background: var(--surface-2);
  }
  .plot {
    position: relative;
  }
  .hour {
    position: absolute;
    left: 0;
    width: 40px;
    transform: translateY(-50%);
    font-size: 10.5px;
    text-align: right;
    color: var(--faint);
    font-variant-numeric: tabular-nums;
  }
  .days {
    display: grid;
    grid-template-columns: repeat(7, 1fr);
    height: 100%;
  }
  .col {
    position: relative;
    border-left: 1px solid var(--line);
    background-image: linear-gradient(to bottom, var(--line) 1px, transparent 1px);
    background-size: 100% var(--hour);
    touch-action: none;
    cursor: crosshair;
  }
  .slot {
    position: absolute;
    z-index: 1;
    overflow: hidden;
    padding: 2px 6px;
    border-radius: 6px;
    border: 1px solid var(--accent);
    background: color-mix(in srgb, var(--accent) 22%, var(--surface));
    color: var(--fg);
    font-size: 11.5px;
    line-height: 1.25;
    cursor: pointer;
  }
  .slot.cont {
    border-style: dashed;
  }
  .slot.clash {
    border-color: var(--alarm);
    background: color-mix(in srgb, var(--alarm) 22%, var(--surface));
  }
  .lbl {
    display: block;
    overflow: hidden;
    font-weight: 600;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .tm {
    display: block;
    color: var(--fg);
    font-variant-numeric: tabular-nums;
  }
  .edge {
    position: absolute;
    left: 0;
    right: 0;
    height: 7px;
    cursor: ns-resize;
  }
  .edge.top {
    top: 0;
  }
  .edge.bottom {
    bottom: 0;
  }
  .ghost {
    position: absolute;
    left: 2px;
    right: 2px;
    border-radius: 6px;
    border: 1px dashed var(--accent);
    background: var(--accent-soft);
    pointer-events: none;
  }
  .exc {
    position: absolute;
    z-index: 2;
    left: 0;
    right: 0;
    overflow: hidden;
    padding: 2px 4px;
    background: repeating-linear-gradient(
      135deg,
      color-mix(in srgb, var(--warn) 28%, transparent) 0 6px,
      color-mix(in srgb, var(--warn) 10%, transparent) 6px 12px
    );
    border-block: 1px solid var(--warn);
    font-size: 11px;
    font-weight: 600;
    color: var(--fg);
    pointer-events: none;
  }
  .pop {
    position: absolute;
    z-index: 5;
    display: flex;
    flex-direction: column;
    gap: 8px;
    width: 250px;
    padding: 12px;
    border-radius: 12px;
    border: 1px solid var(--line-strong);
    background: var(--surface);
    box-shadow: 0 16px 40px -12px rgb(0 0 0 / 0.5);
  }
  fieldset {
    display: flex;
    flex-wrap: wrap;
    gap: 4px 10px;
    margin: 0;
    padding: 0;
    border: 0;
  }
  legend {
    padding: 0;
    margin-bottom: 3px;
    font-size: 11.5px;
    font-weight: 550;
    color: var(--muted);
  }
  .day {
    flex-direction: row;
    align-items: center;
    gap: 4px;
    color: var(--fg);
  }
  .two {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 8px;
  }
  .exrows {
    display: flex;
    flex-direction: column;
    gap: 6px;
  }
  .exrow {
    display: flex;
    align-items: flex-end;
    gap: 8px;
    padding: 6px 8px;
    border-radius: 8px;
    border: 1px solid var(--line);
  }
  .exrow.inweek {
    border-color: color-mix(in srgb, var(--warn) 60%, var(--line));
  }
  .exrow input[type='text'] {
    width: 78px;
  }
  .exrow .wide {
    flex: 1;
  }
  .exrow .wide input {
    width: auto;
  }
  .errors {
    margin: 0;
    padding: 8px 10px 8px 26px;
    border-radius: 8px;
    border: 1px solid color-mix(in srgb, var(--alarm) 40%, var(--line-strong));
    background: color-mix(in srgb, var(--alarm) 12%, transparent);
    font-size: 12.5px;
  }
  footer {
    justify-content: flex-end;
    padding-top: 6px;
    border-top: 1px solid var(--line);
  }
  .status {
    flex: 1;
    font-size: 12.5px;
    color: var(--muted);
  }
</style>

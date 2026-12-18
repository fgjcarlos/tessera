<script>
  import { tick, untrack } from 'svelte';
  import { emit, devtools } from '../lib/store.svelte.js';
  import { columnsFor, cell, display, badgeTone, view, tableCsv } from '../lib/table.js';
  import { layout } from '../lib/edit-state.svelte.js';
  import Icon from '../lib/Icon.svelte';

  let { w } = $props();
  const p = $derived(w.props);
  const rows = $derived(w.state?.rows ?? []);
  const ids = $derived(w.state?.ids ?? []);
  const cols = $derived(columnsFor(p.columns, rows));

  let query = $state('');
  let sort = $state(null);
  let dir = $state(1);
  let picked = $state(null);

  const shown = $derived(view(rows, cols, { query, sort, dir }));

  // Virtual scroll: only the rows in view (plus a margin) are in the DOM.
  const ROW = 38;
  const OVERSCAN = 8;
  let scrollTop = $state(0);
  let viewH = $state(400);
  // Clamped to the filtered length: the spacers must shrink with the list.
  const first = $derived(
    Math.max(0, Math.min(Math.floor(scrollTop / ROW) - OVERSCAN, shown.length - Math.ceil(viewH / ROW) - OVERSCAN)),
  );
  const last = $derived(Math.min(shown.length, Math.ceil((scrollTop + viewH) / ROW) + OVERSCAN));
  const slice = $derived(shown.slice(first, last));

  // #290 row action buttons: one more column at the end, its buttons in a lazy chunk (TableActions.svelte)
  const actW = $derived(
    (Array.isArray(p.actions) ? p.actions : []).reduce(
      (n, a) => n + (a.icon ? 34 : 24 + String(a.label ?? '').length * 7) + 4,
      p.deleteRow === true ? 50 : 12,
    ),
  );
  const tail = $derived(Math.max(actionsOn && Actions ? actW : 0, adding ? 84 : 0)); // the last column: buttons, or Save / Cancel
  const template = $derived(
    (cols.map((c) => (c.width ? `${c.width}px` : 'minmax(90px, 1fr)')).join(' ') || '1fr') + (tail ? ` ${tail}px` : ''),
  );
  const minWidth = $derived(cols.reduce((n, c) => n + (c.width || 90), 0) + tail);

  // A new search or sort starts from the top.
  let scroller = $state();
  $effect(() => {
    (void query, sort, dir);
    if (scroller) scroller.scrollTop = 0;
    scrollTop = 0;
  });

  function toggleSort(key) {
    if (sort !== key) {
      sort = key;
      dir = 1;
    } else if (dir === 1) dir = -1;
    else sort = null;
  }

  function select(i) {
    if (!p.clickable) return;
    picked = ids[i];
    emit(w.id, 'select', ids[i]);
  }

  // #250 (design note on #90): the CSV is built and saved in the browser — the helper is imported on click,
  // so it is its own chunk and never lands in the core or this widget's budget — and then the node is told
  // how many rows were written. The event is muted in a preview (devtools.mute) like every other emit.
  //
  // The import is the one step a reload can fix: the chunk is a separate file, so a flaky plant network or a
  // tablet still asking for the old hash after a server upgrade leaves it unfetched. The browser caches a
  // failed module load, so a second click cannot recover — say so, and offer the reload that can (#253
  // review). Any other error (building the rows, saving the file) is not helped by a reload (#251 review):
  // it is logged and the button offers a retry, without promising more. `busy` keeps a double-click from
  // exporting the same table twice.
  let busy = $state(false);
  let exportError = $state(null); // null | 'load' | 'build'

  async function exportCsv() {
    if (busy) return;
    busy = true;
    exportError = null;
    const csv = await import('../lib/csv-export.js').catch(() => null);
    if (!csv) {
      exportError = 'load';
      busy = false;
      return;
    }
    try {
      // #289: the edits still waiting for the flow are in the file, as the table shows them
      const shown = Object.values(cells).some((c) => c.state === 'pending')
        ? (await import('../lib/table-edit.js')).withPending(rows, ids, cells)
        : rows;
      const { columns, rows: body } = tableCsv(p, shown, { query, sort, dir });
      csv.download(csv.filename(w), columns, body);
      emit(w.id, 'export', { count: body.length });
    } catch (e) {
      console.error('[tessera] CSV export failed', e);
      exportError = 'build';
    } finally {
      busy = false;
    }
  }

  // #289 inline editing. `cells[key]` is the state of one cell of this browser: pending (sent, waiting for the flow),
  // saved or rejected. The rules (table-edit.js) are loaded on the first commit: not in this widget's chunk. The key
  // is the server row id and the column, the same one table-edit.js uses to lay pending edits over the CSV.
  const keyOf = (id, column) => `${id}:${column}`;
  let cells = $state({});
  let editing = $state(null); // { id, column, text, error }
  let note = $state(null); // { text, error }: the last refusal or error, for screen readers too
  let denied = $state(false); // the server said this browser lacks the role: read-only from now on
  // #291: read-only (the node option or msg.ui.readOnly) hides add, delete and the actions and disables editing
  const can = $derived(!denied && !layout.active && !devtools.mute && p.readOnly !== true);
  const canEdit = $derived(can && cols.some((c) => c.editable));
  const actionsOn = $derived(can && ((Array.isArray(p.actions) && p.actions.length > 0) || p.deleteRow === true));
  const addOn = $derived(can && p.addRow === true && cols.some((c) => c.editable));
  let open = $state(false);
  const adding = $derived(open && addOn);
  // read-only or a refused role closes the form for good: it must not reappear blank when editing comes back
  $effect(() => {
    if (!addOn) open = false;
  });
  let AddRow = $state(null);
  let addBtn = $state();
  $effect(() => {
    if (adding && !AddRow)
      import('./TableAdd.svelte').then(
        (m) => (AddRow = m.default),
        () => ((open = false), (note = { text: 'The form did not load: reload the page', error: true })),
      );
  });
  const stopAdd = () => ((open = false), tick().then(() => addBtn?.focus()));
  const saveAdd = (values) => (emit(w.id, 'add', { values }), stopAdd());
  const timers = new Set();
  $effect(() => () => timers.forEach(clearTimeout));

  const focusCell = async (key) => {
    await tick();
    [...(scroller?.querySelectorAll('[data-edit]') ?? [])].find((b) => b.dataset.edit === key)?.focus();
  };
  function begin(i, c) {
    const st = cells[keyOf(ids[i], c.key)];
    if (st?.state === 'pending') return; // waiting for the flow
    const v = cell(rows[i], c.key);
    const text = v === null || v === undefined ? '' : String(v);
    note = null;
    editing = { id: ids[i], column: c.key, text: c.editType === 'date' ? text.slice(0, 10) : text, error: '' };
  }
  // Validates and sends. Returns whether the editor closed. `quiet` (blur): an invalid value is dropped, not kept open.
  async function commit(quiet = false) {
    const ed = editing;
    if (!ed) return false;
    const lib = await import('../lib/table-edit.js').catch(() => null);
    if (editing !== ed) return false; // another commit or a cancel got there first
    const col = cols.find((c) => c.key === ed.column);
    const r = lib ? lib.checkCell(col, ed.text) : { ok: false, error: 'The editor did not load: reload the page' };
    if (!r.ok) {
      note = { text: `${col.title}: ${r.error}`, error: true };
      if (quiet) editing = null;
      else ed.error = r.error;
      return quiet;
    }
    editing = null;
    note = null;
    const i = ids.indexOf(ed.id);
    if (i < 0 || String(cell(rows[i], ed.column) ?? '') === String(r.value ?? '')) return true; // gone, or no change
    const token = lib.newToken(); // #343: the key to claim the answer from a new connection
    cells[keyOf(ed.id, ed.column)] = { state: 'pending', value: r.value, at: gen, token };
    emit(w.id, 'edit', { id: ed.id, column: ed.column, value: r.value, token });
    return true;
  }
  function cancel() {
    const ed = editing;
    editing = null;
    note = null;
    if (ed) focusCell(keyOf(ed.id, ed.column));
  }
  async function editKey(e) {
    if (e.key === 'Escape') return (e.preventDefault(), cancel());
    if (e.key !== 'Enter' && e.key !== 'Tab') return;
    e.preventDefault();
    const ed = editing;
    // Tab goes to the next editable cell (Shift+Tab the previous one) once this one is saved
    const all = [...scroller.querySelectorAll('[data-edit], .edit-in')];
    const at = all.indexOf(e.currentTarget);
    const next = e.key === 'Tab' ? all[at + (e.shiftKey ? -1 : 1)]?.dataset.edit : null;
    if (await commit()) focusCell(next ?? keyOf(ed.id, ed.column));
  }
  // The server's answer to this browser's edit (a per-client props message): saved, rejected or refused.
  $effect(() => {
    const r = p.editResult;
    if (!r) return;
    untrack(() => {
      const key = keyOf(r.id, r.column);
      if (r.status === 'saved') {
        cells[key] = { state: 'saved' };
        const t = setTimeout(() => {
          timers.delete(t);
          if (cells[key]?.state === 'saved') delete cells[key];
        }, 2000);
        timers.add(t);
        return;
      }
      cells[key] = { state: 'rejected', reason: r.reason };
      note = { text: `${cols.find((c) => c.key === r.column)?.title ?? r.column}: ${r.reason}`, error: true };
      if (r.role) denied = true;
    });
  });
  // #336: the server's list of the edits it holds for this browser (sent after every init, and as the answer to `resume`).
  // A pending cell it leaves out is lost (a restart, a deploy, an expiry whose answer was missed): freed, so it never
  // stays blocked. One flagged `old` waits on another socket of this user: claimed with its token. Only cells made
  // before the latest init are judged (table-edit.js).
  let gen = 0; // the inits received: an init replaces `w`
  $effect.pre(() => {
    void w;
    gen++;
  });
  // #343: the greet (pendingCells) may predate an edit on its way: what it leaves out or offers is asked about with
  // `resume`, and only the reply (pendingResumed, after every edit this socket sent) frees a cell
  const judge = (list, final) =>
    untrack(async () => {
      if (!Object.values(cells).some((c) => c.state === 'pending')) return;
      const lib = await import('../lib/table-edit.js').catch(() => null);
      if (!lib) return;
      const { lost, claim } = lib.settlePending(cells, list, gen, final);
      if (lost.length) note = { text: 'The edit was lost', error: true };
      if (claim.length) emit(w.id, 'resume', { cells: claim });
    });
  $effect(() => {
    if (p.pendingCells) judge(p.pendingCells, false);
  });
  $effect(() => {
    if (p.pendingResumed) judge(p.pendingResumed, true);
  });
  // #334: the flow replaced the rows and a pending edit followed its row (rowKey) to a new server id: the marker, the
  // CSV and the edit guard follow it too
  $effect(() => {
    const list = p.pendingMoved;
    if (!Array.isArray(list)) return;
    untrack(() => {
      for (const m of list) {
        const from = keyOf(m.from, m.column);
        if (cells[from]?.state !== 'pending') continue;
        cells[keyOf(m.id, m.column)] = cells[from];
        delete cells[from];
      }
    });
  });
  // #290: the buttons' chunk loads when the table has actions; a click sends the row's server id and the action name
  // #338: the column shows once the chunk is in; one that did not load (flaky network) is tried again with the next
  // props (every init gives new ones: a reconnect, a deploy)
  let Actions = $state(null);
  $effect(() => {
    if (p && actionsOn && !Actions)
      import('./TableActions.svelte').then(
        (m) => (Actions = m.default),
        () => (note = { text: 'The actions did not load: reload the page', error: true }),
      );
  });
  const runAction = (id, a) => emit(w.id, a.del ? 'delete' : 'action', a.del ? { id } : { id, action: a.name });
  // the server refused an action (a per-client props message): said here, and read-only when the role is missing
  $effect(() => {
    const r = p.actionResult;
    if (!r) return;
    untrack(() => {
      note = { text: `${p.actions?.find((a) => a.name === r.action)?.label ?? r.action}: ${r.reason}`, error: true };
      if (r.role) denied = true;
    });
  });
  // #291: the server refused an add or a delete
  $effect(() => {
    const r = p.rowResult;
    if (!r) return;
    untrack(() => {
      note = { text: r.reason, error: true };
      if (r.role) denied = true;
    });
  });
  const STATE_TEXT = { pending: 'waiting for confirmation', saved: 'saved', rejected: 'rejected' };

  const TONE = { ok: 'var(--ok)', warn: 'var(--warn)', alarm: 'var(--alarm)', neutral: 'var(--muted)' };
</script>

<div class="tile flex h-full flex-col overflow-hidden">
  <header class="flex items-center gap-2 px-(--pad) pt-(--pad-sm) pb-2.5">
    {#if p.icon}<Icon name={p.icon} size={15} class="shrink-0 text-muted" />{/if}
    <span class="truncate text-[13px] font-medium text-muted" data-inline="label">{p.label}</span>
    <span class="count">{shown.length === rows.length ? rows.length : `${shown.length} / ${rows.length}`}</span>
    <span class="flex-1"></span>
    {#if p.search !== false && rows.length}
      <label class="find">
        <Icon name="search" size={14} />
        <input bind:value={query} placeholder="Search…" aria-label="Search rows" />
        {#if query}
          <button onclick={() => (query = '')} aria-label="Clear search"><Icon name="x" size={13} /></button>
        {/if}
      </label>
    {/if}
    {#if addOn}
      <button type="button" class="add-btn" bind:this={addBtn} aria-expanded={adding} onclick={() => (open = !open)}>
        <Icon name="plus" size={14} />{p.addLabel || 'Add'}
      </button>
    {/if}
    {#if exportError}
      <!-- #250: 'load' = the chunk could not be fetched (the browser caches that failure: reload); 'build' = the
           export itself failed (a reload would not help: try again) -->
      <button
        type="button"
        class="csv-export-btn failed"
        aria-label={exportError === 'load' ? 'Export failed — reload the page' : 'Export failed — try again'}
        title={exportError === 'load'
          ? 'The export helper did not load. Reload the page to try again.'
          : 'The export failed. Click to try again.'}
        data-fs
        onclick={exportError === 'load' ? () => location.reload() : exportCsv}
      >
        <Icon name={exportError === 'load' ? 'rotate-cw' : 'triangle-alert'} size={16} />
      </button>
    {:else if p.exportable !== false && !layout.active && !devtools.mute}
      <!-- #250: last in the header, 44 × 44 px hit area for gloved operators; data-fs keeps a kiosk click from
           consuming the fullscreen gesture (App.svelte) -->
      <button
        type="button"
        class="csv-export-btn"
        aria-label="Export as CSV"
        title="Export as CSV"
        data-fs
        onclick={exportCsv}
      >
        <Icon name="download" size={16} />
      </button>
    {/if}
  </header>

  {#if note}
    <div class="note" class:err={note.error} role={note.error ? 'alert' : 'status'}>
      <Icon name="triangle-alert" size={14} />
      <span class="truncate">{note.text}</span>
      <button type="button" onclick={() => (note = null)} aria-label="Dismiss"><Icon name="x" size={13} /></button>
    </div>
  {/if}

  {#if !rows.length && !adding}
    <div class="empty">
      <Icon name="table" size={22} />
      <span>{p.emptyText || 'No rows yet'}</span>
    </div>
  {:else}
    <div
      class="scroll"
      role="table"
      aria-label={p.label}
      aria-rowcount={shown.length + 1}
      bind:this={scroller}
      bind:clientHeight={viewH}
      onscroll={(e) => (scrollTop = e.currentTarget.scrollTop)}
    >
      <div class="grid-in" style:min-width="{minWidth}px">
        <div class="row head" role="row" style:grid-template-columns={template}>
          {#each cols as c (c.key)}
            <div
              role="columnheader"
              class="th a-{c.align}"
              aria-sort={sort === c.key ? (dir === 1 ? 'ascending' : 'descending') : 'none'}
            >
              <button onclick={() => toggleSort(c.key)} title="Sort by {c.title}">
                <span class="truncate">{c.title}</span>
                <Icon
                  name={sort === c.key ? (dir === 1 ? 'arrow-up' : 'arrow-down') : 'arrow-up-down'}
                  size={12}
                  class="sort-ico {sort === c.key ? 'on' : ''}"
                />
              </button>
            </div>
          {/each}
          {#if tail}<div role="columnheader" class="th"><span class="sr-only">Actions</span></div>{/if}
        </div>
        <div style:height="{first * ROW}px" aria-hidden="true"></div>
        {#each slice as i, k (ids[i])}
          <!-- svelte-ignore a11y_no_noninteractive_tabindex -->
          <div
            class="row body"
            class:click={p.clickable}
            class:alt={(first + k) % 2 === 1}
            class:picked={picked === ids[i]}
            role="row"
            tabindex={p.clickable ? 0 : undefined}
            style:grid-template-columns={template}
            onclick={() => select(i)}
            onkeydown={(e) => (e.key === 'Enter' || e.key === ' ') && (e.preventDefault(), select(i))}
          >
            {#each cols as c (c.key)}
              {@const v = cell(rows[i], c.key)}
              {@const text = display(v, c)}
              {@const st = cells[keyOf(ids[i], c.key)]}
              <div role="cell" class="td a-{c.align}" class:num={c.format === 'number'} title={text}>
                {#if c.editable && canEdit}
                  {#if editing && editing.id === ids[i] && editing.column === c.key}
                    {#if c.editType === 'select'}
                      <!-- svelte-ignore a11y_autofocus -->
                      <select
                        class="edit-in"
                        aria-label={c.title}
                        aria-invalid={editing.error ? 'true' : undefined}
                        autofocus
                        bind:value={editing.text}
                        onchange={() => commit()}
                        onkeydown={(e) => (e.stopPropagation(), editKey(e))}
                        onclick={(e) => e.stopPropagation()}
                      >
                        <option value="">—</option>
                        {#each c.options ?? [] as o (o.value)}
                          <option value={String(o.value)}>{o.label}</option>
                        {/each}
                      </select>
                    {:else}
                      <!-- svelte-ignore a11y_autofocus -->
                      <input
                        class="edit-in"
                        type={c.editType === 'number' ? 'number' : c.editType === 'date' ? 'date' : 'text'}
                        step={c.editType === 'number' ? 'any' : undefined}
                        min={c.editType === 'number' ? c.min : undefined}
                        max={c.editType === 'number' ? c.max : undefined}
                        aria-label={c.title}
                        aria-invalid={editing.error ? 'true' : undefined}
                        autofocus
                        bind:value={editing.text}
                        onkeydown={(e) => (e.stopPropagation(), editKey(e))}
                        onclick={(e) => e.stopPropagation()}
                        onblur={() => commit(true)}
                      />
                    {/if}
                  {:else}
                    <button
                      type="button"
                      class="edit-cell st-{st?.state ?? 'none'}"
                      data-edit={keyOf(ids[i], c.key)}
                      title={st?.reason ?? text}
                      onclick={(e) => (e.stopPropagation(), begin(i, c))}
                      onkeydown={(e) => e.stopPropagation()}
                    >
                      <span class="truncate">{st?.state === 'pending' ? display(st.value, c) : text}</span>
                      {#if st}
                        <Icon
                          name={st.state === 'saved' ? 'check' : st.state === 'pending' ? 'clock' : 'triangle-alert'}
                          size={12}
                          class="shrink-0"
                        />
                        <span class="sr-only">{STATE_TEXT[st.state]}{st.reason ? `: ${st.reason}` : ''}</span>
                      {/if}
                    </button>
                  {/if}
                {:else if c.format === 'badge' && text}
                  <span class="badge" style:--b={TONE[badgeTone(v)]}>{text}</span>
                {:else}
                  <span class="truncate">{text}</span>
                {/if}
              </div>
            {/each}
            {#if tail}
              <div role="cell" class="td">
                {#if actionsOn && Actions}
                  <Actions actions={p.actions} del={p.deleteRow === true} row={rows[i]} id={ids[i]} onrun={runAction} />
                {/if}
              </div>
            {/if}
          </div>
        {/each}
        <div style:height="{(shown.length - last) * ROW}px" aria-hidden="true"></div>
        {#if adding && AddRow}
          <AddRow
            {cols}
            {template}
            onsave={saveAdd}
            oncancel={stopAdd}
            onnote={(text) => (note = { text, error: true })}
          />
        {/if}
        {#if !shown.length}
          <div class="none">No rows match “{query}”.</div>
        {/if}
      </div>
    </div>
  {/if}
</div>

<style>
  .count {
    flex-shrink: 0;
    padding: 1px 7px;
    border-radius: 999px;
    background: var(--surface-3);
    font-size: 11px;
    font-weight: 600;
    color: var(--muted);
    font-variant-numeric: tabular-nums;
  }
  .find {
    display: flex;
    align-items: center;
    gap: 6px;
    width: min(220px, 45%);
    height: 30px;
    padding: 0 6px 0 9px;
    border-radius: var(--r-8);
    border: 1px solid var(--line-strong);
    background: var(--surface-2);
    color: var(--faint);
  }
  .find:focus-within {
    border-color: var(--accent);
  }
  .find input {
    flex: 1;
    width: 0;
    min-width: 0;
    border: 0;
    background: transparent;
    color: var(--fg);
    font: inherit;
    font-size: 12.5px;
  }
  .find input:focus {
    outline: none;
  }
  .find button {
    display: grid;
    place-items: center;
    width: 20px;
    height: 20px;
    border-radius: var(--r-5);
    color: var(--muted);
  }
  /* #250: a 44 × 44 px hit area with a ~30 × 30 visual (WCAG 2.5.8), for gloved fingers on a plant tablet */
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
  /* the chunk failed to load: same hit area, alarm tone, click reloads */
  .csv-export-btn.failed {
    color: var(--alarm);
  }
  .csv-export-btn:focus-visible {
    outline: 2px solid var(--accent);
    outline-offset: -6px;
  }
  .add-btn {
    display: flex;
    flex-shrink: 0;
    align-items: center;
    gap: 5px;
    height: 30px;
    padding: 0 10px;
    border: 1px solid var(--accent);
    border-radius: var(--r-8);
    color: var(--accent);
    font-size: 12.5px;
    font-weight: 600;
  }
  .add-btn:hover,
  .add-btn[aria-expanded='true'] {
    background: var(--accent-soft);
  }
  .scroll {
    position: relative;
    flex: 1;
    min-height: 0;
    overflow: auto;
    /* scroll wide tables inside the tile instead of widening the cell (phones, narrow cells) */
    contain: inline-size;
    border-top: 1px solid var(--line);
  }
  .row {
    display: grid;
    align-items: center;
    height: 38px;
    padding: 0 8px;
  }
  .head {
    position: sticky;
    top: 0;
    z-index: 1;
    height: 34px;
    border-bottom: 1px solid var(--line-strong);
    background: var(--surface);
  }
  .th button {
    display: flex;
    align-items: center;
    gap: 5px;
    width: 100%;
    min-width: 0;
    height: 34px;
    padding: 0 8px;
    font-size: 11.5px;
    font-weight: 600;
    letter-spacing: 0.03em;
    text-transform: uppercase;
    color: var(--muted);
  }
  .th.a-right button {
    flex-direction: row-reverse;
  }
  .th.a-center button {
    justify-content: center;
  }
  .th button:hover {
    color: var(--fg);
  }
  .th :global(.sort-ico) {
    flex-shrink: 0;
    opacity: 0.35;
  }
  .th :global(.sort-ico.on) {
    opacity: 1;
    color: var(--accent);
  }
  .body {
    position: relative;
    border-bottom: 1px solid var(--line);
    font-size: 13.5px;
  }
  .body.alt {
    background: color-mix(in srgb, var(--surface-2) 55%, transparent);
  }
  .body.click {
    cursor: pointer;
  }
  .body.click:hover,
  .edit-cell:hover {
    background: var(--surface-3);
  }
  .body:focus-visible,
  .edit-cell:focus-visible {
    outline: 2px solid var(--accent);
    outline-offset: -2px;
  }
  .body.picked {
    background: var(--accent-soft);
    box-shadow: inset 2px 0 0 var(--accent);
  }
  .td {
    display: flex;
    min-width: 0;
    padding: 0 8px;
    overflow: hidden;
    white-space: nowrap;
  }
  .td.num {
    font-variant-numeric: tabular-nums;
  }
  .a-right {
    justify-content: flex-end;
    text-align: right;
  }
  .a-center {
    justify-content: center;
    text-align: center;
  }
  .badge {
    display: inline-block;
    max-width: 100%;
    overflow: hidden;
    padding: 2px 8px;
    border-radius: 999px;
    border: 1px solid color-mix(in srgb, var(--b) 35%, transparent);
    background: color-mix(in srgb, var(--b) 13%, transparent);
    color: var(--b);
    font-size: 12px;
    font-weight: 600;
    text-overflow: ellipsis;
  }
  /* #289: editable cells are buttons (Tab reaches them, Enter opens the editor) */
  .edit-cell {
    display: flex;
    align-items: center;
    gap: 5px;
    justify-content: inherit;
    min-width: 0;
    width: 100%;
    height: 100%;
    padding: 0 4px;
    margin: 0 -4px;
    border-bottom: 1px dashed var(--line-strong);
    color: inherit;
    font: inherit;
    text-align: inherit;
    cursor: text;
  }
  .edit-cell.st-pending {
    background: color-mix(in srgb, var(--warn) 14%, transparent);
    color: var(--warn);
    cursor: progress;
  }
  .edit-cell.st-saved {
    color: var(--ok);
  }
  .edit-cell.st-rejected {
    border-bottom-color: var(--alarm);
    color: var(--alarm);
  }
  .edit-in {
    width: 100%;
    min-width: 0;
    height: 28px;
    padding: 0 6px;
    border: 1px solid var(--accent);
    border-radius: var(--r-5);
    background: var(--surface-2);
    color: var(--fg);
    font: inherit;
  }
  .edit-in[aria-invalid='true'] {
    border-color: var(--alarm);
  }
  .edit-in:focus-visible {
    outline: 2px solid var(--accent);
    outline-offset: 1px;
  }
  .note {
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 6px var(--pad);
    border-top: 1px solid var(--line);
    background: var(--surface-2);
    font-size: 12.5px;
    color: var(--muted);
  }
  .note.err {
    color: var(--alarm);
  }
  .note span {
    flex: 1;
    min-width: 0;
  }
  .note button {
    display: grid;
    place-items: center;
    width: 22px;
    height: 22px;
    border-radius: var(--r-5);
    color: var(--muted);
  }
  .empty,
  .none {
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 8px;
    color: var(--faint);
    font-size: 13px;
  }
  .empty {
    flex: 1;
    border-top: 1px solid var(--line);
  }
  .none {
    padding: 28px 0;
  }
</style>

<script>
  // The synoptic editor (#114), full screen over the builder: layout of design/synoptic-editor/01-workbench (Symbols /
  // Tags / Layers on the left, the canvas, the inspector on the right, a header with undo/redo, Cancel and Apply).
  // The draft, undo/redo, Cancel and Apply (validated by the shared schema, saved as one `diagram` config edit) are real;
  // so is the live editing (U7): the canvas draws the DRAFT with the tag values of the deployed synoptic (the dashboard's
  // own socket state) and of the editor's tag list, plus pinned preview values that never leave this window.
  // Chunk: synoptic-editor-*.
  import { t } from '../../lib/i18n.js';
  import { onMount, tick, untrack } from 'svelte';
  import Icon, { iconConfig } from '../../lib/Icon.svelte';
  import { ui } from '../../lib/store.svelte.js';
  import { msg } from '../i18n.js';
  import { fetchTags } from '../tags-request.js';
  import { instanceOf, pageShown } from '../instance.svelte.js';
  import { LIMITS } from '../../lib/synoptic-schema.js';
  import { begin, end, setField, fieldValue, pageList } from '../../lib/layout.svelte.js';
  import { closeSynoptic } from './request.svelte.js';
  import { createDraft, edit, undo, redo, canUndo, canRedo, isDirty, apply } from './draft.js';
  import Canvas from './Canvas.svelte';
  import PipeTool from './PipeTool.svelte';
  import BindingPanel from './BindingPanel.svelte';
  import Pins from './Pins.svelte';
  import FieldSection from './FieldSection.svelte';
  import ItemFields from './ItemFields.svelte';
  import PipeFields from './PipeFields.svelte';
  import { bothNames, boundTags, evalLive, fromList, merge, missing, status, valuesOf } from './live.js';
  import Palette from './Palette.svelte';
  import Layers from './Layers.svelte';
  import TagList from './TagList.svelte';
  import { MIME as TAG, parseDrag, plan, bindProps, valueFromTag, symbolFromTag, fitting, usage } from './tag-drop.js';
  import { check, itemError, partItem, writePart } from './bind.js';
  import SvgParts from './SvgParts.svelte';
  import { openMedia } from '../../lib/media-request.svelte.js';
  import { loadSvgText, svgSize } from '../../lib/synoptic-svg.js';
  import Arrange from './Arrange.svelte';
  import { MIME, newItem, newImage, freeSpot, isFull } from './palette.js';
  import { reorder, place as placeRows, checkId, renameItem } from './layers.js';
  import { align, distribute } from './align.js';
  import { MIME as CLIP, serialize, parse, paste, remember, recall } from './clipboard.js';
  import { manifestMap, geometry, followMoves, createPipe, unpin, flowSuggestion } from './pipe-tool.js';
  import { NARROW, RAIL, panes, drawerStep } from './panes.js';

  let { id } = $props();

  // What the node holds now: the editor's (undeployed edits included, it comes in the bridge's state), else the
  // deployed one, which the runtime serves by URL (a builder without the editor window).
  const stored = fieldValue({ id, props: ui.widgets[id]?.props }, 'diagram');
  let d = $state(stored && typeof stored === 'object' ? createDraft(stored) : stored ? null : createDraft({}));
  let loadError = $state('');
  if (!d)
    fetch(stored)
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(`HTTP ${r.status}`))))
      .then((json) => (d = createDraft(json)))
      .catch((e) => (loadError = t('Couldn’t load the diagram ({why}).', { why: e.message })));

  let error = $state(''); // why Apply was refused: the rule or limit, as the schema words it
  let notice = $state(''); // why a paste was refused; cleared by the next edit
  let asking = $state(false); // Cancel on a changed draft asks first
  let root = $state();
  let selected = $state([]); // item ids chosen on the canvas; the inspector (U6) reads it
  let entries = $state(null); // the symbols of the index, loaded by the palette
  let manifests = $state({}); // `<pack>/<name>` → manifest (ports), for the pipe tool and for re-routing
  let piping = $state(false); // the pipe tool is on (P)
  let suggest = $state(null); // { id, tag }: a new pipe's flow could follow the upstream pump's run tag
  let liveOn = $state(true); // the canvas shows tag values (Live pill); off: the design-time look
  let pins = $state({}); // { tag: value }: preview values. Local: never in the draft, gone when the editor closes
  let known = $state([]); // the first page of the known tags (the inspector's Tag picker and units)
  let polled = $state({}); // the editor's answer in the widget's state shape: the tags the deployed synoptic does not bind
  // the side panes: Tab hides them; below 1280 px the library is an icon rail with a flyout and the inspector a drawer
  let hidden = $state(false);
  let narrow = $state(typeof matchMedia === 'function' && matchMedia(NARROW).matches);
  // the inspector drawer (small screens): a selection opens it by itself (S1), emptying the selection closes it again
  let dr = $state({ open: false, auto: false, dismissed: false });
  const drawer = $derived(dr.open);
  const drawerEv = (ev) => (dr = drawerStep(dr, ev));
  let flyout = $state(''); // the rail section open over the canvas ('' = none)
  let left = $state(); // the library pane (the flyout when narrow)
  let folded = $state({ symbols: true, tags: true, layers: false }); // the accordion of the wide pane: which sections are open
  // The click changes the state itself: `toggle` comes in a later task, and a redraw before it (a live value) would write the
  // old value back. `ontoggle` stays for the browser opening a section on its own (find in page).
  const fold = (e, key) => {
    e.preventDefault();
    if (!narrow) folded[key] = !folded[key];
  };
  const sides = $derived(panes({ narrow, hidden, drawer }));
  const fly = $derived(sides.left === 'rail' ? flyout : '');
  const count = $derived(Array.isArray(d?.diagram.items) ? d.diagram.items.length : 0);
  const dirty = $derived(!!d && isDirty(d));
  const canvas = $derived(d?.diagram.canvas ?? {});
  const links = $derived(pageList().filter((p) => p.id !== ui.widgets[id]?.page)); // S5: where a click can go
  const title = $derived(ui.widgets[id]?.props?.label || t('Synoptic'));

  onMount(() => {
    const query = matchMedia(NARROW);
    const sync = () => {
      narrow = query.matches;
      flyout = '';
      if (narrow && left?.contains(document.activeElement)) root.focus(); // the pane is about to leave
    };
    query.addEventListener('change', sync);
    return () => query.removeEventListener('change', sync);
  });
  // the opener gets the focus back; the editor takes it while open
  onMount(() => {
    const opener = document.activeElement;
    root.focus();
    return () => opener?.isConnected && opener.focus?.({ preventScroll: true });
  });

  // Every edit is one undo step; pipes that touch a symbol it moved, resized, turned or flipped follow it inside the same step
  function change(fn) {
    error = notice = '';
    edit(d, (g) => {
      const was = geometry(g.items ?? []);
      fn(g);
      const items = g.items && followMoves(g, was, manifests);
      if (items !== g.items) g.items = items;
    });
  }
  const setCanvas = (key, raw) => {
    const text = key === 'theme'; // the others are numbers
    const n = text ? raw : Number(raw);
    if (raw !== '' && (text || Number.isFinite(n))) change((x) => ((x.v = 1), (x.canvas = { ...x.canvas, [key]: n })));
  };
  // Adds a symbol of the palette as one undo step and selects it. (x, y): its centre in canvas units, else the middle of
  // what the canvas shows now.
  function place(entry, x, y) {
    if (!d || !entry || isFull(d.diagram.items ?? [])) return;
    const at = x === undefined ? visibleCentre() : [x, y];
    let item;
    change((g) => {
      g.v = 1;
      g.items = g.items ?? [];
      item = newItem(entry, g.items, ...at, g.canvas);
      if (x === undefined) [item.x, item.y] = freeSpot(g.items, item.x, item.y, g.canvas?.grid || 10);
      g.items.push(item);
    });
    selected = [item.id];
  }
  function visibleCentre() {
    const [area, page] = ['.area', '.page'].map((q) => root.querySelector(q)?.getBoundingClientRect());
    const [w, h] = [canvas.w ?? 1200, canvas.h ?? 700];
    if (!area || !page?.width) return [w / 2, h / 2];
    const at = (c, p, len, max) => Math.min(max, Math.max(0, ((c - p) / len) * max));
    return [
      at(area.left + area.width / 2, page.left, page.width, w),
      at(area.top + area.height / 2, page.top, page.height, h),
    ];
  }
  const drop = ({ x, y, cx, cy, over, data }) =>
    data.types.includes(TAG)
      ? dropTag(parseDrag(data.getData(TAG)), x, y, over, cx, cy)
      : place(
          entries?.find((e) => e.id === data.getData(MIME)),
          x,
          y,
        );

  // --------------------------------------------------------- tags: drop on a symbol, a pipe or the canvas; Enter on a listed tag
  let chooser = $state(null); // { label, options: [{ key, label, note, pick }], x, y }: several things fit; (x, y) in the canvas pane's pixels
  const prefix = $derived(instanceOf(pageShown())?.prefix); // #461: what `~/` stands for in the diagram
  const used = $derived(bothNames(usage(items), prefix));
  function ask(label, cx, cy, options) {
    const box = root.querySelector('.centre').getBoundingClientRect();
    const x = Math.max(0, Math.min(cx - box.left, box.width - 200));
    const y = Math.max(0, Math.min(cy - box.top, box.height - 52 - 30 * options.length));
    chooser = { label, options, x, y };
  }
  function dropTag(tag, x, y, over, cx, cy) {
    if (!d || !tag) return;
    const it = over && items.find((i) => i.id === over);
    if (it) return bindTo(it, tag, cx, cy);
    if (isFull(items)) return (notice = t('The diagram holds the most items it may ({n}).', { n: LIMITS.items }));
    // empty canvas: a plain value display, or a symbol that fits the tag, placed on the drop point and bound
    const symbols = fitting(entries, manifests, tag).map((e) => ({
      key: e.id,
      label: t(e.label),
      note: plan({ type: 'symbol' }, manifests[e.id], tag)
        .bind.map((p) => p.name)
        .join(' + '),
      pick: () => addFromTag(symbolFromTag(e, manifests[e.id], items, tag, x, y, canvas), tag),
    }));
    const value = {
      key: 'value',
      label: t('Value display'),
      note: 'value',
      pick: () => addFromTag(valueFromTag(items, tag, x, y, canvas), tag),
    };
    ask(t('Show {name} as', { name: tag.name }), cx, cy, [value, ...symbols]);
  }
  // `item` (made from a tag by tag-drop.js) added as one undo step and selected
  function addFromTag(item, tag) {
    chooser = null;
    const why = item ? msg(itemError(item)) : t('no property of it fits {name}.', { name: tag.name });
    if (why) return (notice = t('Can’t add {name}: {why}', { name: tag.name, why }));
    change((g) => {
      g.v = 1;
      g.items = [...(g.items ?? []), item];
    });
    selected = [item.id];
    drawerEv('reveal');
  }
  // binds `tag` to the property that fits `it` (one undo step), or asks which when several do
  function bindTo(it, tag, cx, cy) {
    const r = plan(it, manifestOf(it), tag);
    if (r.bind.length) return commitTag(it, tag, r.bind);
    if (!r.ask.length) return (notice = t('{item} has no property that fits {name}.', { item: it.id, name: tag.name }));
    ask(
      t('Bind {name} to', { name: tag.name }),
      cx,
      cy,
      r.ask.map((p) => ({ key: p.name, label: p.name, note: t(p.type), pick: () => commitTag(it, tag, [p]) })),
    );
  }
  function commitTag(it, tag, props) {
    chooser = null;
    const why = check(it, (probe) => bindProps(probe, props, tag));
    if (why) return (notice = t('Can’t bind {name}: {why}', { name: tag.name, why: msg(why) }));
    change((g) => {
      const target = g.items.find((i) => i.id === it.id);
      if (target) bindProps(target, props, tag);
    });
    selected = [it.id];
    drawerEv('reveal');
  }
  // Enter on a listed tag: binds it to the selected item; with no single item selected, a used tag highlights its items
  function bindListed(tag, el) {
    if (selItem) {
      const r = el.getBoundingClientRect();
      return bindTo(selItem, tag, r.right + 4, r.top);
    }
    if (used[tag.name]) return markUsers(tag);
    notice = t('Select an item on the canvas first, then press Enter on {name}.', { name: tag.name });
  }
  const markUsers = (tag) => (selected = used[tag.name] ?? []);
  function chooserKey(e) {
    const btns = [...e.currentTarget.querySelectorAll('button')];
    const i = btns.indexOf(document.activeElement);
    if (e.key === 'Escape') {
      e.stopPropagation();
      chooser = null;
      root.focus();
    } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      btns.at((i + (e.key === 'ArrowDown' ? 1 : -1)) % btns.length)?.focus();
    }
  }
  const focusFirst = (node) => node.querySelector('button')?.focus();
  const step = (fn) => d && (fn(d), (error = notice = ''));

  // --------------------------------------------------------- pipes: draw (port to port), pin (drag a segment), unpin, flow
  onMount(() => {
    fetch(`${iconConfig.base.replace(/icons\/$/, '')}symbols/index.json`)
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(`HTTP ${r.status}`))))
      .then((json) => (manifests = manifestMap(json)))
      .catch(
        (e) => (notice = t('Couldn’t load the symbol ports ({why}): the pipe tool needs them.', { why: e.message })),
      );
  });
  function makePipe(from, to) {
    if (!d) return;
    if (isFull(d.diagram.items ?? []))
      return (notice = t('The diagram holds the most items it may ({n}).', { n: LIMITS.items }));
    let pipe = null;
    change((g) => {
      pipe = createPipe(g, manifests, from, to);
      if (pipe) g.items = [...(g.items ?? []), pipe];
    });
    if (!pipe) return;
    selected = [pipe.id];
    const tag = flowSuggestion(d.diagram.items, pipe);
    suggest = tag ? { id: pipe.id, tag } : null;
  }
  const pinPipe = (pipeId, pts) =>
    change((g) => {
      const p = g.items.find((it) => it.id === pipeId);
      if (p) ((p.pts = pts), (p.pin = true));
    });
  const unpinPipe = (pipeId) => change((g) => (g.items = unpin(g, manifests, pipeId)));
  function acceptFlow() {
    const { id: pipeId, tag } = suggest;
    suggest = null;
    change((g) => {
      const p = g.items.find((it) => it.id === pipeId);
      if (p) p.bind = { ...p.bind, flow: { tag } };
    });
  }
  // the chip goes when its pipe goes (undo) or gets a flow binding some other way
  $effect(() => {
    const p = suggest && d?.diagram.items?.find((it) => it.id === suggest.id);
    if (suggest && (!p || p.bind?.flow)) suggest = null;
  });

  // --------------------------------------------------------- layers, arrange and the clipboard: each is one undo step
  const items = $derived(Array.isArray(d?.diagram.items) ? d.diagram.items : []);
  const selPipe = $derived(
    selected.length === 1 ? items.find((it) => it.id === selected[0] && it.type === 'pipe') : null,
  );
  // --------------------------------------------------------- live editing: values from the dashboard socket (the deployed
  // synoptic's tags) and, for the tags only the draft binds, from the editor's tag list (tags-request.js, as the Tags panel:
  // every POLL ms while the editor is open; a slow editor is not asked again before it answered). The WebSocket protocol is not
  // touched. Pinned values go over both. Nothing here reaches the draft.
  const POLL = 2000;
  const MAX_LOOKUPS = 20; // shortcut: names asked one by one per round; past that the rest wait for the next one
  const socket = $derived(bothNames(ui.widgets[id]?.state?.tags ?? {}, prefix));
  const real = $derived(merge(polled, socket)); // what the plant says
  const tags = $derived(liveOn ? merge(polled, socket, pins) : merge({}, {}, pins));
  const shown = $derived(evalLive(items, tags));
  const pill = $derived.by(() => {
    if (!liveOn) return { tone: 'off', text: t('Live off') };
    const s = status(items, real);
    if (s.bad) return { tone: 'bad', text: t('Live · {n} bad', { n: s.bad }) };
    if (s.stale) return { tone: 'warn', text: t('Live · {n} stale', { n: s.stale }) };
    return s.good ? { tone: 'ok', text: t('Live') } : { tone: 'idle', text: t('Live · no data') };
  });
  const pinned = $derived(Object.keys(pins));
  const pin = (name, value) => {
    const { [name]: _, ...rest } = pins;
    pins = value === undefined ? rest : { ...rest, [name]: value };
  };
  let asked = false; // a request is out
  async function load() {
    if (asked) return;
    asked = true;
    try {
      const first = await fetchTags('');
      const rows = [...first.tags];
      const have = { ...bothNames(Object.fromEntries(rows.map((x) => [x.name, 1])), prefix), ...socket };
      for (const name of missing(
        untrack(() => items),
        have,
      ).slice(0, MAX_LOOKUPS)) {
        const row = await fetchTags(name).then((r) => r.tags.find((x) => x.name === name || x.full === name));
        if (row) rows.push(row);
      }
      known = first.tags;
      polled = bothNames(fromList(rows), prefix);
    } catch {
      // no editor window to ask (a builder opened alone) or it did not answer: the dashboard's socket and the pins remain
    } finally {
      asked = false;
    }
  }
  onMount(() => {
    const timer = setInterval(load, POLL);
    return () => clearInterval(timer);
  });
  // a tag bound now is looked up now, not at the next round
  $effect(() => {
    boundTags(items).join('\n');
    untrack(load);
  });
  // the known tags by either name (#461), for the unit and type of a bound one
  const named = $derived([...known, ...known.filter((x) => x.full).map((x) => ({ ...x, name: x.full }))]);
  const manifestOf = (it) => (it.type === 'symbol' ? manifests[it.sym] : undefined);
  const selItem = $derived(selected.length === 1 ? items.find((it) => it.id === selected[0]) : null);
  // one item selected (symbol or pipe: both have an inspector section) opens the drawer; an empty selection closes the auto one
  $effect(() => {
    const ev = selItem ? 'select' : selected.length ? '' : 'clear';
    if (ev) untrack(() => drawerEv(ev));
  });
  // #115: an image that is an SVG lists its elements; the one chosen (`part`) is what the binding panel edits and the canvas highlights
  const isSvg = (it) => it?.type === 'image' && /\.svg$/i.test(it.src);
  let pick = $state({ id: '', part: '' });
  const part = $derived(isSvg(selItem) && pick.id === selItem.id ? pick.part : '');
  const partView = $derived(part ? partItem(selItem, part) : null);
  const hl = $derived({ id: part ? selItem.id : '', part });
  let Svg = $state(); // the viewer's chunk for an SVG with bound elements, loaded by the first image that needs it
  $effect(() => {
    if (!Svg && (hl.id || items.some((it) => it.parts)))
      import('../../widgets/SynopticSvg.svelte').then((m) => (Svg = m.default));
  });
  const itemValues = $derived(selItem ? valuesOf(partView ?? selItem, tags) : {});
  // the panel's edits are applied to the part as if it were an item (one undo step), then written back into `parts`
  function partChange(fn) {
    const [imgId, id] = [selItem.id, part];
    change((g) => {
      const img = g.items.find((i) => i.id === imgId);
      if (!img) return;
      const view = partItem(img, id);
      fn({ items: [view] });
      writePart(img, view);
    });
  }
  // S6: pick an image of the media library (upload it there first) and add it as an item, sized like the file
  const mediaUrl = (src) => iconConfig.base.replace(/icons\/$/, '') + src;
  async function placeImage(src) {
    if (!d || isFull(d.diagram.items ?? [])) return;
    const size = await (/\.svg$/i.test(src)
      ? loadSvgText(mediaUrl(src), true).then(svgSize, () => null)
      : new Promise((done) => {
          const img = new Image();
          img.onload = () => done([img.naturalWidth, img.naturalHeight]);
          img.onerror = () => done(null);
          img.src = mediaUrl(src);
        }));
    const at = visibleCentre();
    let item;
    change((g) => {
      g.v = 1;
      g.items = g.items ?? [];
      item = newImage(src, size?.every((n) => n > 0) ? size : [300, 200], g.items, ...at, g.canvas);
      [item.x, item.y] = freeSpot(g.items, item.x, item.y, g.canvas?.grid || 10);
      g.items.push(item);
    });
    selected = [item.id];
    drawerEv('reveal');
  }

  const order = (mode) => selected.length && change((g) => (g.items = reorder(g.items, selected, mode)));
  const moveRows = (ids, target, above) => change((g) => (g.items = placeRows(g.items, ids, target, above)));
  const arrange = (fn, how) => change((g) => (g.items = fn(g.items, selected, how)));
  function rename(from, to) {
    const why = checkId(items, from, to);
    if (why) return why;
    change((g) => (g.items = renameItem(g.items, from, to)));
    selected = selected.map((x) => (x === from ? to : x));
    return '';
  }
  // `list` (clean items) added to the diagram `n` grid steps from where they were, selected
  function put(list, n) {
    const r = paste(items, list, n * (canvas.grid || 10));
    if (r.error) return (notice = r.error);
    change((g) => ((g.v = 1), (g.items = r.items)));
    selected = r.ids;
  }
  const copied = () => serialize(items, selected);
  let pasted = { text: null, n: 0 }; // pasting the same copy again goes one more step, not on top of the last paste
  const typing = (ev) => ev.target.closest?.('input, textarea, select');
  function oncopy(ev) {
    if (!d || !selected.length || typing(ev)) return;
    ev.preventDefault();
    ev.stopPropagation();
    const text = copied();
    remember(text);
    pasted = { text: null, n: 0 };
    ev.clipboardData?.setData(CLIP, text);
    ev.clipboardData?.setData('text/plain', text);
  }
  function onpaste(ev) {
    if (!d || typing(ev)) return;
    ev.preventDefault();
    ev.stopPropagation();
    const text = ev.clipboardData?.getData(CLIP) || ev.clipboardData?.getData('text/plain') || '';
    const own = parse(text) ? text : recall(); // what the system clipboard holds if it is ours, else the last copy
    const got = parse(own);
    if (!got) return;
    if (got.error) return (notice = t('Can’t paste: {why}', { why: msg(got.error) }));
    pasted = { text: own, n: pasted.text === own ? pasted.n + 1 : 1 };
    put(got.items, pasted.n);
  }
  function duplicate() {
    const got = selected.length && parse(copied());
    if (got?.items) put(got.items, 1);
  }

  function save() {
    if (!dirty) return;
    const r = apply(d);
    if (r.error) return (error = msg(r.error));
    // one undoable step of the builder's drafts; the toolbar's Apply sends it to the editor as one node edit
    begin('synoptic');
    setField([id], 'diagram', r.diagram);
    end();
    closeSynoptic();
  }
  const cancel = () => (dirty ? (asking = true) : closeSynoptic());

  // --------------------------------------------------------- side panes: Tab / the header button, the rail flyout, the drawer
  function togglePanes() {
    hidden = !hidden;
    flyout = '';
  }
  // closes the flyout; focus that was inside goes to its rail icon (`back`: Esc) or to the editor
  function closeFly(back) {
    const key = flyout;
    flyout = '';
    if (!left?.contains(document.activeElement)) return;
    const icon = back && root.querySelector(`[data-rail="${key}"]`);
    (icon || root).focus();
  }
  async function openFly(key) {
    if (flyout === key) return closeFly(true);
    flyout = key;
    await tick();
    left.querySelector(`[data-sec="${key}"] input, [data-sec="${key}"] button`)?.focus();
  }
  // a click outside the flyout and the rail closes it (the click still reaches what it hit)
  function outside(e) {
    if (fly && !e.target.closest?.('.left, .rail')) closeFly();
  }

  function onkeydown(e) {
    e.stopPropagation(); // the builder's shortcuts (Delete, Ctrl+Z, Esc…) never act on the page behind
    const k = e.key.toLowerCase();
    if (e.key === 'Escape') {
      e.preventDefault();
      if (asking) asking = false;
      else if (fly) closeFly(true);
      else cancel();
    } else if (e.key === 'Tab') {
      // on the canvas Tab hides (shows) the side panes; anywhere else it moves focus, so the keyboard reaches every control
      // (Shift+Tab leaves the canvas, and the header's Side panes button does what Tab does)
      if (!e.shiftKey && !e.ctrlKey && !e.metaKey && !e.altKey && e.target.classList?.contains('area')) {
        e.preventDefault();
        return togglePanes();
      }
      // focus trap: Tab cycles inside the editor and never reaches the builder behind it
      const list = [
        ...root.querySelectorAll(
          'button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea, summary, [tabindex="0"]',
        ),
      ].filter((el) => el.offsetParent);
      const i = list.indexOf(document.activeElement);
      if (list.length && e.shiftKey && i <= 0) (e.preventDefault(), list.at(-1).focus());
      else if (list.length && !e.shiftKey && i === list.length - 1) (e.preventDefault(), list[0].focus());
    } else if (k === 'p' && !e.ctrlKey && !e.metaKey && !e.altKey && !typing(e)) {
      e.preventDefault();
      piping = !piping;
    } else if ((e.ctrlKey || e.metaKey) && !typing(e)) {
      // e.code for the brackets: Shift turns the key into } and { on some layouts
      const cmd = {
        BracketRight: () => order(e.shiftKey ? 'front' : 'forward'),
        BracketLeft: () => order(e.shiftKey ? 'back' : 'backward'),
      }[e.code];
      if (k === 'z' || k === 'y') step(k === 'z' && !e.shiftKey ? undo : redo);
      else if (k === 'd') duplicate();
      else if (cmd) cmd();
      else return;
      e.preventDefault();
    }
  }
</script>

<div
  class="syn bui"
  role="dialog"
  aria-modal="true"
  aria-label={t('Synoptic editor')}
  tabindex="-1"
  bind:this={root}
  {onkeydown}
  onpointerdowncapture={outside}
  {oncopy}
  {onpaste}
>
  <header role="presentation">
    <button
      class="icon-btn"
      class:on={!hidden}
      aria-pressed={!hidden}
      title={t('Side panes (Tab on the canvas)')}
      aria-label={t('Side panes')}
      onclick={togglePanes}
    >
      <Icon name="panel-left" size={16} />
    </button>
    <span class="kind"><Icon name="pencil-ruler" size={15} /></span>
    <b class="name">{title}</b>
    {#if dirty}<small class="draft">· {t('draft')}</small>{/if}
    <span class="sep"></span>
    <button
      class="icon-btn"
      title={t('Undo (Ctrl+Z)')}
      aria-label={t('Undo')}
      disabled={!d || !canUndo(d)}
      onclick={() => step(undo)}
    >
      <Icon name="undo-2" size={16} />
    </button>
    <button
      class="icon-btn"
      title={t('Redo (Ctrl+Shift+Z)')}
      aria-label={t('Redo')}
      disabled={!d || !canRedo(d)}
      onclick={() => step(redo)}
    >
      <Icon name="redo-2" size={16} />
    </button>
    <span class="sep"></span>
    <Arrange
      {items}
      {selected}
      onalign={(mode) => arrange(align, mode)}
      ondistribute={(axis) => arrange(distribute, axis)}
    />
    <span class="sep"></span>
    <button
      class="icon-btn"
      title={t('Add an image or SVG from the media library')}
      aria-label={t('Add image')}
      disabled={!d}
      onclick={() => openMedia({ onpick: placeImage })}
    >
      <Icon name="image-plus" size={16} />
    </button>
    <button
      class="icon-btn"
      class:on={piping}
      aria-pressed={piping}
      title={t('Pipe tool (P): drag from a port to another')}
      aria-label={t('Pipe tool')}
      disabled={!d}
      onclick={() => (piping = !piping)}
    >
      <Icon name="cable" size={16} />
    </button>
    <span class="grow"></span>
    {#if pinned.length}
      <span class="pinned-chip" title={t('Preview values: only in this window, never saved')}>
        <Icon name="pin" size={12} />
        {t('{n} pinned · not saved', { n: pinned.length })}
      </span>
      <button class="btn" onclick={() => (pins = {})}>{t('Clear pins')}</button>
    {/if}
    <button
      class="pill {pill.tone}"
      aria-pressed={liveOn}
      title={liveOn
        ? t('The canvas shows the live tag values (commands never fire here). Click to switch off.')
        : t('Show the live tag values on the canvas')}
      onclick={() => (liveOn = !liveOn)}
    >
      <span class="dot"></span>{pill.text}
    </button>
    {#if narrow && !hidden}
      <button
        class="icon-btn lab"
        class:on={drawer}
        aria-pressed={drawer}
        aria-expanded={drawer}
        title={t('Inspector')}
        aria-label={t('Inspector')}
        onclick={() => drawerEv('toggle')}
      >
        <Icon name="panel-right" size={16} />
        {t('Inspector')}
      </button>
    {/if}
    <span class="count" class:over={count > LIMITS.items}>
      {count === 1
        ? t('1 item · limit {max}', { max: LIMITS.items })
        : t('{n} items · limit {max}', { n: count, max: LIMITS.items })}
    </span>
    <button class="btn" onclick={cancel}>{t('Cancel')}</button>
    <button class="btn primary" disabled={!dirty} onclick={save}>{t('Apply')}</button>
  </header>

  {#if error}
    <div class="msg err" role="alert">
      <Icon name="triangle-alert" size={15} />
      {t('Can’t apply: {why}', { why: error })}
    </div>
  {/if}
  {#if notice}
    <div class="msg err" role="alert"><Icon name="triangle-alert" size={15} /> {notice}</div>
  {/if}
  {#if asking}
    <div class="msg ask" role="alertdialog" aria-label={t('Discard changes')}>
      <span>{t('Discard your changes to this diagram?')}</span>
      <button class="btn" onclick={() => (asking = false)}>{t('Keep editing')}</button>
      <button class="btn danger" onclick={closeSynoptic}>{t('Discard')}</button>
    </div>
  {/if}

  <div class="panes" class:narrow class:bare={sides.left === 'none'} class:drawer={sides.right === 'drawer'}>
    {#if sides.left === 'rail'}
      <nav class="rail" aria-label={t('Library sections')}>
        {#each RAIL as r (r.key)}
          <button
            class="rail-btn"
            class:on={fly === r.key}
            data-rail={r.key}
            aria-expanded={fly === r.key}
            title={t(r.label)}
            onclick={() => openFly(r.key)}
          >
            <Icon name={r.icon} size={18} />
            <span>{t(r.label)}</span>
          </button>
        {/each}
      </nav>
    {/if}
    <aside
      class="left"
      class:fly={sides.left === 'rail'}
      class:off={sides.left === 'none' || (sides.left === 'rail' && !fly)}
      aria-label={t('Library')}
      bind:this={left}
      ondragend={() => fly && closeFly()}
    >
      {#if sides.left === 'rail'}
        <div class="fly-head">
          <b>{t(RAIL.find((r) => r.key === fly)?.label ?? '')}</b>
          <button class="icon-btn" aria-label={t('Close')} title={t('Close (Esc)')} onclick={() => closeFly(true)}>
            <Icon name="x" size={15} />
          </button>
        </div>
      {/if}
      <details
        data-sec="symbols"
        open={narrow || folded.symbols}
        hidden={narrow && fly !== 'symbols'}
        ontoggle={(e) => narrow || (folded.symbols = e.currentTarget.open)}
      >
        <summary onclick={(e) => fold(e, 'symbols')}>{t('Symbols')}</summary>
        <Palette
          bind:entries
          full={count >= LIMITS.items}
          onadd={(entry) => {
            place(entry);
            if (fly) closeFly();
          }}
        />
      </details>
      <details
        data-sec="tags"
        open={narrow || folded.tags}
        hidden={narrow && fly !== 'tags'}
        ontoggle={(e) => narrow || (folded.tags = e.currentTarget.open)}
      >
        <summary onclick={(e) => fold(e, 'tags')}>{t('Tags')}</summary>
        <TagList rows={known} {real} {used} onbind={bindListed} onmark={markUsers} />
      </details>
      <details
        data-sec="layers"
        open={narrow || folded.layers}
        hidden={narrow && fly !== 'layers'}
        ontoggle={(e) => narrow || (folded.layers = e.currentTarget.open)}
      >
        <summary onclick={(e) => fold(e, 'layers')}>{t('Layers')}</summary>
        <Layers {items} bind:selected onmove={moveRows} onrename={rename} />
      </details>
    </aside>

    <div class="centre" role="region" aria-label={t('Canvas')}>
      {#snippet overlay(o)}
        <PipeTool
          k={o.k}
          toCanvas={o.toCanvas}
          items={o.items}
          selected={o.selected}
          {manifests}
          active={piping}
          grid={canvas.grid || 10}
          oncreate={makePipe}
          onpin={pinPipe}
          onselect={(ids) => (selected = ids)}
          onexit={() => (piping = false)}
        />
      {/snippet}
      {#if piping}
        <p class="hint" role="status">{t('Pipe tool · drag from a port to another port · Esc to leave')}</p>
      {/if}
      {#if suggest}
        <div class="suggest" role="group" aria-label={t('Flow suggestion')}>
          <button class="accept" onclick={acceptFlow}>
            <Icon name="sparkles" size={14} /> <span>{t('Flow follows')} <b>{suggest.tag}</b></span>
          </button>
          <button
            class="dismiss"
            aria-label={t('Dismiss suggestion')}
            title={t('Dismiss')}
            onclick={() => (suggest = null)}
          >
            <Icon name="x" size={14} />
          </button>
        </div>
      {/if}
      {#if chooser}
        <div
          class="chooser"
          role="menu"
          tabindex="-1"
          aria-label={chooser.label}
          style="left:{chooser.x}px;top:{chooser.y}px"
          use:focusFirst
          onkeydown={chooserKey}
          onfocusout={(e) => e.currentTarget.contains(e.relatedTarget) || (chooser = null)}
        >
          <p>{chooser.label}</p>
          {#each chooser.options as o (o.key)}
            <button role="menuitem" onclick={o.pick}>{o.label} <small>{o.note}</small></button>
          {/each}
        </div>
      {/if}
      {#if d}
        <Canvas
          diagram={d.diagram}
          {id}
          live={shown}
          {tags}
          {Svg}
          {hl}
          onedit={change}
          ondrop={drop}
          {overlay}
          bind:selected
        />
      {:else if loadError}
        <p class="note pad" role="alert">{loadError}</p>
      {:else}
        <p class="note pad" role="status">{t('Loading the diagram…')}</p>
      {/if}
    </div>

    <aside class="right" class:off={sides.right === 'none'} aria-label={t('Inspector')}>
      {#if selected.length}<p class="note lead">{t('{n} selected.', { n: selected.length })}</p>{/if}
      {#if selPipe}
        <FieldSection title={t('Pipe')} label={t('Pipe')}>
          <p class="note in">
            {selPipe.from && selPipe.to
              ? `${selPipe.from.join('.')} → ${selPipe.to.join('.')}`
              : t('Not attached to ports.')}
          </p>
          {#if selPipe.pin}
            <p class="note in pinned"><Icon name="pin" size={13} /> {t('Pinned: it keeps the path you drew.')}</p>
            <button class="btn" onclick={() => unpinPipe(selPipe.id)}>
              <Icon name="pin-off" size={14} />
              {t('Unpin (re-route)')}
            </button>
          {:else}
            <p class="note in">
              {t('Routed around the equipment. Drag a segment, or set its place below, to pin it.')}
            </p>
          {/if}
        </FieldSection>
      {/if}
      <PipeFields {items} {manifests} pipe={selPipe} active={piping} oncreate={makePipe} onpin={pinPipe} />
      {#if selItem}
        {#key selItem.id}
          {#if !selPipe}
            <ItemFields
              item={selItem}
              onchange={(fn) => change((g) => (g.items = g.items.map((it) => (it.id === selItem.id ? fn(it) : it))))}
            />
          {/if}
          <Pins item={selItem} live={real} {pins} onpin={pin} />
          {#if isSvg(selItem)}
            <SvgParts item={selItem} {part} onpart={(p) => (pick = { id: selItem.id, part: p })} />
          {/if}
          {#key part}
            <BindingPanel
              item={partView ?? selItem}
              manifest={manifestOf(selItem)}
              tags={named}
              pages={links}
              value={itemValues}
              onchange={partView ? partChange : change}
            />
          {/key}
        {/key}
      {/if}
      {#if !selected.length}
        <FieldSection title={t('Canvas')}>
          <div class="grid2">
            <label class="field">
              <span class="lbl">{t('Width')}</span>
              <input
                type="number"
                value={canvas.w ?? 1200}
                disabled={!d}
                onchange={(e) => setCanvas('w', e.currentTarget.value)}
              />
            </label>
            <label class="field">
              <span class="lbl">{t('Height')}</span>
              <input
                type="number"
                value={canvas.h ?? 700}
                disabled={!d}
                onchange={(e) => setCanvas('h', e.currentTarget.value)}
              />
            </label>
          </div>
          <div class="grid2">
            <label class="field">
              <span class="lbl">{t('Grid')}</span>
              <input
                type="number"
                value={canvas.grid ?? 10}
                disabled={!d}
                onchange={(e) => setCanvas('grid', e.currentTarget.value)}
              />
            </label>
            <label class="field">
              <span class="lbl">{t('Theme')}</span>
              <select
                value={canvas.theme ?? 'classic'}
                disabled={!d}
                onchange={(e) => setCanvas('theme', e.currentTarget.value)}
              >
                <option value="classic">Tessera</option>
                <option value="isa101">ISA-101</option>
              </select>
            </label>
          </div>
          <p class="note in">{t('Up to {n} × {n}. Select an item to edit its properties.', { n: LIMITS.canvas })}</p>
        </FieldSection>
      {/if}
    </aside>
  </div>
</div>

<style>
  .syn {
    position: fixed;
    inset: 0;
    z-index: 50; /* over the builder's panels (35) and toolbar (40), under its dialogs (60+) and notices */
    display: flex;
    flex-direction: column;
    background: var(--bg);
    color: var(--fg);
    font-size: 13px;
  }
  .syn:focus {
    outline: none;
  }
  header {
    display: flex;
    align-items: center;
    gap: 8px;
    height: 52px;
    padding: 0 12px;
    border-bottom: 1px solid var(--line-strong);
    background: var(--surface);
  }
  .kind {
    display: grid;
    place-items: center;
    width: 28px;
    height: 28px;
    border-radius: 8px;
    background: var(--accent-soft);
    color: var(--accent);
  }
  .name {
    font-size: 13.5px;
  }
  .draft {
    color: var(--muted);
  }
  .sep {
    width: 1px;
    height: 22px;
    margin: 0 6px;
    background: var(--line-strong);
  }
  .grow {
    flex: 1;
  }
  .count {
    padding: 0 6px;
    font-size: 12px;
    color: var(--muted);
  }
  .count.over {
    color: var(--alarm);
    font-weight: 600;
  }
  .icon-btn {
    display: grid;
    place-items: center;
    width: 30px;
    height: 30px;
    border-radius: 8px;
    color: var(--muted);
  }
  .icon-btn.lab {
    display: inline-flex;
    gap: 6px;
    width: auto;
    padding: 0 10px;
    font-size: 12px;
    font-weight: 600;
  }
  .icon-btn:hover:not(:disabled) {
    background: var(--surface-3);
    color: var(--fg);
  }
  .icon-btn:disabled,
  .btn:disabled {
    opacity: 0.4;
    cursor: default;
  }
  .btn {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    height: 32px;
    padding: 0 14px;
    border-radius: 9px;
    border: 1px solid var(--line-strong);
    font-size: 13px;
    font-weight: 550;
    color: var(--fg);
  }
  .btn:hover:not(:disabled) {
    background: var(--surface-2);
  }
  .btn.primary {
    border-color: transparent;
    background: var(--accent);
    color: var(--accent-fg);
  }
  .btn.primary:hover:not(:disabled) {
    background: var(--accent);
    filter: brightness(1.08);
  }
  .btn.danger {
    border-color: transparent;
    background: var(--alarm);
    color: var(--alarm-fg);
  }
  .msg {
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 8px 14px;
    border-bottom: 1px solid var(--line);
  }
  .msg.err {
    background: color-mix(in srgb, var(--alarm) 14%, var(--surface));
    color: var(--fg);
  }
  .msg.err :global(svg) {
    color: var(--alarm);
  }
  .msg.ask {
    background: var(--surface-2);
  }
  .msg.ask span {
    flex: 1;
  }
  .panes {
    position: relative;
    display: grid;
    flex: 1;
    min-height: 0;
    grid-template-columns: 280px minmax(0, 1fr) 300px;
  }
  /* below 1280 px: the rail, the canvas and, open, the inspector drawer; Tab: the canvas alone */
  .panes.narrow {
    grid-template-columns: 56px minmax(0, 1fr);
  }
  .panes.narrow.drawer {
    grid-template-columns: 56px minmax(0, 1fr) 300px;
  }
  .panes.bare {
    grid-template-columns: minmax(0, 1fr);
  }
  .off {
    display: none;
  }
  .rail {
    display: flex;
    flex-direction: column;
    gap: 2px;
    padding: 6px;
    border-right: 1px solid var(--line-strong);
    background: var(--surface);
  }
  .rail-btn {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 3px;
    padding: 8px 0 6px;
    border-radius: 9px;
    font-size: 10px;
    font-weight: 600;
    color: var(--muted);
  }
  .rail-btn:hover {
    background: var(--surface-2);
    color: var(--fg);
  }
  .rail-btn.on {
    background: var(--surface-3);
    color: var(--fg);
  }
  .rail-btn.on :global(svg) {
    color: var(--accent);
  }
  /* the library over the canvas, beside the rail */
  .left.fly {
    position: absolute;
    z-index: 5;
    top: 0;
    bottom: 0;
    left: 56px;
    width: 300px;
    border-right: 1px solid var(--line-strong);
    box-shadow: 12px 0 28px -12px rgb(0 0 0 / 0.55);
  }
  .left.fly summary {
    display: none;
  }
  .fly-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 6px 8px 6px 14px;
    border-bottom: 1px solid var(--line);
    font-size: 11px;
    letter-spacing: 0.05em;
    text-transform: uppercase;
    color: var(--faint);
  }
  .left,
  .right {
    overflow-y: auto;
    background: var(--surface);
  }
  .left {
    border-right: 1px solid var(--line-strong);
  }
  .right {
    border-left: 1px solid var(--line-strong);
  }
  .centre {
    position: relative;
    min-width: 0;
    min-height: 0;
    background: var(--bg);
  }
  .hint,
  .suggest {
    position: absolute;
    z-index: 3; /* over the canvas toolbar's row */
    top: 8px;
    left: 50%;
    transform: translateX(-50%);
    display: flex;
    align-items: center;
    margin: 0;
    height: 30px;
    border-radius: 9px;
    font-size: 12px;
    box-shadow: 0 6px 16px -6px rgb(0 0 0 / 0.45);
  }
  .hint {
    padding: 0 12px;
    background: var(--surface);
    border: 1px solid var(--line-strong);
    color: var(--muted);
    pointer-events: none;
  }
  .suggest {
    top: 70px; /* under the canvas toolbar and the ruler */
    background: var(--accent);
    color: var(--accent-fg);
  }
  .suggest button {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    height: 100%;
    padding: 0 10px;
    color: inherit;
    font-weight: 600;
  }
  .suggest .dismiss {
    padding: 0 8px;
    border-left: 1px solid color-mix(in srgb, var(--accent-fg) 30%, transparent);
    opacity: 0.85;
  }
  .suggest button:focus-visible {
    outline: 2px solid var(--accent-fg);
    outline-offset: -3px;
  }
  .chooser {
    position: absolute;
    z-index: 4;
    width: 190px;
    padding: 6px;
    border-radius: 12px;
    border: 1px solid var(--line-strong);
    background: var(--surface);
    box-shadow: 0 12px 28px -8px rgb(0 0 0 / 0.55);
  }
  .chooser p {
    margin: 0;
    padding: 4px 6px 6px;
    font-size: 11.5px;
    color: var(--muted);
    overflow-wrap: anywhere;
  }
  .chooser button {
    display: flex;
    align-items: center;
    justify-content: space-between;
    width: 100%;
    height: 30px;
    padding: 0 8px;
    border-radius: 8px;
    font-size: 12.5px;
    font-weight: 550;
    color: var(--fg);
  }
  .chooser button:hover {
    background: var(--surface-2);
  }
  .chooser small {
    color: var(--faint);
    font-weight: 500;
  }
  .pinned {
    display: flex;
    align-items: center;
    gap: 6px;
    margin-bottom: 8px;
    color: var(--muted);
  }
  .lead {
    padding-bottom: 0;
  }
  .pill {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    height: 26px;
    padding: 0 10px;
    border-radius: 999px;
    border: 1px solid var(--line-strong);
    font-size: 12px;
    font-weight: 600;
    white-space: nowrap;
    color: var(--muted);
  }
  .pill:hover {
    background: var(--surface-2);
  }
  .pill .dot {
    width: 7px;
    height: 7px;
    border-radius: 50%;
    background: var(--faint);
  }
  .pill.ok {
    color: var(--ok);
  }
  .pill.ok .dot {
    background: var(--ok);
  }
  .pill.warn {
    color: var(--warn);
  }
  .pill.warn .dot {
    background: var(--warn);
  }
  .pill.bad {
    color: var(--alarm);
  }
  .pill.bad .dot {
    background: var(--alarm);
  }
  .pill:focus-visible {
    outline: 2px solid var(--accent);
    outline-offset: 2px;
  }
  .pinned-chip {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    height: 26px;
    padding: 0 10px;
    border-radius: 999px;
    background: var(--accent-soft);
    color: var(--accent);
    font-size: 12px;
    font-weight: 600;
  }
  .icon-btn.on {
    background: var(--accent-soft);
    color: var(--accent);
  }
  summary {
    padding: 11px 14px;
    border-bottom: 1px solid var(--line);
    font-size: 11px;
    font-weight: 600;
    letter-spacing: 0.05em;
    text-transform: uppercase;
    color: var(--faint);
    cursor: pointer;
  }
  summary:hover {
    color: var(--muted);
  }
  .note {
    margin: 0;
    padding: 12px 14px;
    font-size: 12px;
    line-height: 1.5;
    color: var(--faint);
  }
  .note.pad {
    padding: 24px;
  }
  .note.in {
    padding: 0;
    margin-top: 4px;
  }
  button:focus-visible,
  summary:focus-visible {
    outline: 2px solid var(--accent);
    outline-offset: -2px;
  }
</style>

# Changelog

All notable changes to this project are documented here.
The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the project uses [Semantic Versioning](https://semver.org).

## [Unreleased]

### Added

- **Context menu in the builder** (#101): right-click a widget, or press **Shift + F10** / the **Menu** key on the selection, for **Duplicate**, **Copy**, **Paste**, **Copy style**, **Paste style**, **Move to page ›**, **Arrange ›** (align, distribute and match size of #102 for 2 or more widgets), **Hide on phone** / **Hide on tablet** and **Delete**, with the shortcuts shown. Right-click on the empty page: **Paste**, **Add widget…** (opens the Components palette and focuses its search) and **Select all**. Every entry runs the existing action (same undo step); entries that don't apply are disabled, not hidden (Arrange and Add widget… also in the Tablet and Phone previews, which don't move or add widgets). A right-click on an unselected widget selects it, inside a multi-selection it keeps it. Keyboard navigable (arrows, Home, End, Enter, Space, Esc, → / ← for submenus) with `role="menu"` / `menuitem`, it closes on scroll, outside click and resize and stays inside the window. Builder chunk only: the core is unchanged. *Lock* arrives with #107.
- **Rotate the device preview** (builder): the **Tablet** and **Phone** previews get a rotate button that swaps the frame to landscape (Phone 844 px, Tablet 1024 px wide; portrait stays 390 / 768; hidden on Desktop; changing device goes back to portrait). The page follows the frame's width with the existing frame rules, so a landscape phone shows the tablet layout and a landscape tablet the desktop one, and editing follows the layout shown: phone gestures and ghosts only while the frame is phone-width, a landscape phone behaves like the Tablet preview (no drag or resize, hint only) and a landscape tablet like Desktop. Builder chunk only, the core does not grow.
- **Device preview in the builder** (#104): the toolbar has **Desktop**, **Tablet** (768 px) and **Phone** (390 px) buttons that render the page being edited inside a frame of that width, so authors see the tablet and phone layouts while editing without resizing the window (the app navigation and the panels keep following the window). Dashboards keep the window-width `@media` breakpoints, so they lay out exactly as before (classic scrollbars included); the frame, a named container in the builder chunk, carries the same layout rules for its own width, and an e2e spec compares each preview with a real window of that width. The per-device keys of #105 apply in the tablet and phone previews (see below).
- **Per-device layout, part 1** (#105): every widget can be hidden on phones or tablets and tuned for phones. New optional config `hideOn` (array with `phone` and/or `tablet`), `phoneOrder` (its position on phones; unset widgets keep their reading position) and `phoneHeight` (rows on phones), edited in the node's dialog (**Phone** row) and reaching the browsers in `init` (anything but those two devices is dropped). Empty or absent = as before, so existing flows are unchanged. `catalog.json` documents them in `grid` (an additive field, same `schemaVersion`) and the *Write a widget package* guide lists the new defaults. In the builder they are edited on the phone preview (see the next entry).
- **Per-device layout, part 2: editing it in the builder** (#105): in the **Phone** preview, dragging a widget reorders it inside its region and writes `phoneOrder` (the region is renumbered so the result is the order you see; back in reading order, nothing is stored) instead of `col`/`row`, and the corner handle changes only `phoneHeight` (rows; the width stays full); desktop geometry is never touched by phone-preview gestures, and each gesture is one undo step. Widgets hidden on the previewed device stay on the page as **ghosts** (faded, hatched, a *hidden on phone* label), in the builder only. The **Tablet** preview has no order or size of its own, so it selects and hides but dragging and resizing are disabled (a drag shows a hint). The inspector has **Hide on phone**, **Hide on tablet**, **Phone order** and **Phone rows** (clearable to automatic) in every preview. The three keys are builder geometry now: Apply writes them as undoable node edits, duplicates and page copies carry them, a paste keeps the hidden devices and rows, and a cross-page copy or move drops the phone position. The builder ↔ editor messages carry them, so `BRIDGE` is 19: an editor tab opened before the upgrade asks to be reloaded. Everything is in the builder chunk; the core grows by 0.2 KB (44.8 of 45 KB).
- **Add page from the editor sidebar**: the dashboard's **⋯** menu has **Add page** (a new empty page, last in the navigation; one undo step), and a dashboard without pages shows an **Add page** button instead of a dead end, so there is always a way to **Edit layout**. The empty-state text says what to do.
- **Extension widgets can opt in to copy / paste style and inline editing** (#103, #100): `catalog: { style: [...], inline: [...] }` in `defineWidget()` now reaches the browsers and `catalog.json` (the runtime dropped both before, so only the built-in widgets took part). Each must be an array of strings; anything else is dropped. The example knob lists `inline: ['label']`. See *Write a widget package*.
- **Inline editing in the builder** (#100): double-click a widget's title, or press **Enter** on the selected widget, to edit it in place instead of going to the inspector: the `label` of every widget with a header, the text of a **Text** and the caption of a **Button**. Plain text only (pasted text loses its formatting and line breaks); **Enter** or blur saves through the same path as the inspector, **Esc** cancels; one undo step (and redo). An empty title hides the header; a button keeps its caption if you empty it. `catalog.json` exports `inline` per widget, the props edited in place (an additive field, same `schemaVersion`).
- **Align, distribute and match size in the builder** (#102): with 2 or more widgets selected in a grid region, a bar above the toolbar aligns their edges or centers (left, right, top, bottom, horizontal, vertical) to the selection's bounding box, distributes 3 or more horizontally or vertically with equal gaps (one cell apart at most; with no room, as close as possible), and matches width, height or both to the first selected widget. All in grid cells through the usual placement (what overlaps is pushed down); one undo step (and redo) per action.
- **Duplicate page in the builder** (#92): the **Pages** panel gets a duplicate button: the page and all its widgets (deployed and not yet applied) are copied, without wires, to a new page with the path `<path>-copy` (then `-copy-2`, `-copy-3`…), placed right after the original in the navigation. One undo step (and redo); on Apply the copies are created in the page's own group of the *Tessera UI* flow. The editor sidebar's **Duplicate** names its copy the same way (it used to add `-2`).
  **Copy and paste** the selection across pages with **Ctrl+C** / **Ctrl+V** (Cmd on macOS): the block keeps its relative positions, goes to the first free spot of the target page and is converted if the grid differs; the copies have no wires, are created in the target page's group on Apply, and one undo step covers the paste.
- **Copy and paste style in the builder** (#103): **Ctrl+Alt+C** copies the visual props of the selected widget (variant, color, size, frame, icon position, format, decimals, thresholds… the `style` list of each widget in the catalog, never data, topic, page or geometry) and **Ctrl+Alt+V** applies them to the whole selection; a different widget type takes only the keys it has. One undo step (and redo). `catalog.json` exports `style` per widget (an additive field, same `schemaVersion`).
- **Builder redo** (#99): **Ctrl+Shift+Z** or **Ctrl+Y** (Cmd on macOS) and a toolbar button next to Undo bring back what you undid, for every undoable change (geometry, inspector edits, pages, grid, create and delete). Any new change clears the redo steps.
- **End-to-end tests** (#87): `npm run e2e` starts a throwaway Node-RED with the repo and the example extension installed and drives it with Playwright (Chromium): every page of the demo in dark and light, desktop and phone width without console errors; widget round trips; two browsers in sync; the extension knob; and the builder from the editor sidebar (drop, move, resize, undo, Apply & deploy). It runs in CI as its own job on Node-RED 4 (the declared minimum) and 5, with screenshots and traces of failures as an artifact, so `npm test` stays fast.

### Fixed

- **Example flow looked wrong in a dashboard with another grid**: `examples/tessera-demo.json` now declares its grid (12 columns, 104 px rows) on its base, since its widget sizes are written for it. Production and Shift were rearranged (two 3×3 tanks beside three stacked status tiles; shorter alarm list) so no tile is mostly empty.
- **Sidebar column shifted down on pages with a sidebar layout**: `.sticky-side` lost to `.region { position: relative }`, so the column was offset by its sticky `top` (24 px) instead of sticking while the page scrolls.
- **Page content under the sidebar navigation**: the content's `padding-left` transition (meant for collapsing the nav) replayed from 0 whenever the desktop media query was re-evaluated (resizing across 1024 px, full-page screenshots), drawing the title and left edge under the nav. It now animates only after the viewer collapses or expands the nav.

## [0.4.0] - 2026-11-29

**Extensions.** Eight new widgets (forms, an alarm list, bar and pie charts, a date and time picker, image, camera and embed) and your own components: HTML or Svelte templates in the flow, or whole widget packages from npm. The builder gets free placement on a finer, configurable grid and a link to the live dashboard. And dashboards got lighter: about 44 KB up front instead of ~110 KB, with each widget, and the builder, loaded only when it's needed.

### Added

- **Shift report page template and demo page** (#38): a new *Shift report* template (period picker, totals, units per line as a bar chart, downtime by cause as a pie), and the *Alarms* template now uses the alarm list to acknowledge instead of a table. The demo flow (Import → Examples) gets a *Shift* page with a date range, bar and pie charts, an alarm list fed by a simulated packing line, and an HTML template drawing the line.
- **Extension packages** (#69): other Node-RED modules can add their own widget types to Tessera. A package defines its node with `defineWidget()` from `require('@fgjcarlos/node-red-tessera')(RED)` (the same factory the built-in widgets use, so the message contract, stored state and `msg._client` work the same), plus a browser module (`export default function mount(el, ctx)`, any framework or none) served by the dashboard and loaded only on pages that use it, and a palette entry: the widget shows in the builder under **Extensions** with a live preview, inspector fields and its default size, and in `catalog.json`. A knob in `extensions/example-knob` and the guide *Write a widget package* show the whole thing.
- **Finer, configurable grid** (#74): each dashboard picks its grid: **Normal** (12 columns, 104 px rows, as before), **Fine** (24 columns, 44 px rows) or a custom row height (32–240 px). Change it in the builder's layout picker or in *Page & app*: every widget's size and position and every region's minimum height are converted so pages keep their look (exactly between Normal and Fine), in one undo step. New widgets get their default size in the dashboard's grid. Phones keep 4 columns.
- **Free placement** (#73): widgets in a grid region keep their **column and row** (`col`, `row`). In the builder, drag a widget to any cell: it stays there, on any row and with empty cells around it, instead of flowing after the previous widget; whatever it lands on is pushed down, so widgets never overlap. Arrow keys move the selected widget by a cell, and the inspector shows its column and row. Phones and sidebars follow the reading order. Existing dashboards look the same: their widgets get their cells, where they already are, the first time a page is edited.
- **View** link in the builder toolbar (#72): opens the current page of the live dashboard in another tab, without going back to Node-RED. A dot warns when there are changes not applied or not deployed yet, which the live view doesn't show.
- **Svelte templates** (#68): the Template node gets a **Format** option, HTML or **Svelte**. A Svelte template is a Svelte 5 component (runes) that receives `w` (props and the last message) and `send()`, and can import from Svelte itself (`svelte/transition`, `svelte/motion`…). It's compiled in the browser: only pages with a Svelte template download the compiler and runtime (about 260 KB gzipped, once, cached), so dashboards without one don't change size. Compile and render errors show in the tile with the line. Switching format swaps the starter code, if it wasn't edited.
- **Custom components** (#67): the **Template** node, in a new **Advanced** category and node set (`tessera-advanced`), renders your own HTML, CSS and JavaScript in a tile. It runs in a Shadow DOM, so styles don't leak either way, while the theme tokens (`--accent`, `--surface-2`…) follow dark and light. The script gets `root`, `on('message' | 'props' | 'destroy')` and `send(payload)`; the last message is stored and replayed, and `msg.ui` works as everywhere. Errors show in the tile with the template line. Edited with a code editor in the node and in the builder's inspector, with a live preview. Turn off **Tile frame** when the template draws its own card.
- **Image, camera and embed widgets** (#36), in a new **Media** category and node set (`tessera-media`). **Image**: a URL (optionally reloaded every N s, without flicker) or an image sent by the flow as a Buffer, base64 or data URI. **Camera**: MJPEG, HLS or video streams that reconnect by themselves and pause while the tab is hidden; HLS uses the browser's own player where there is one and loads hls.js on demand elsewhere. **Embed**: another web page in a sandboxed frame, with toggles for scripts, forms, pop-ups and same origin. Only http(s) and relative URLs are accepted.
- **Date / time picker** (#35): pick a date, a time, both, or a date range, with the browser's own pickers (each person's date format, native calendar on phones). Limits (`min`/`max`) grey out what can't be picked and the server checks them again. Outputs the date or time as text, date-and-time as ISO, and `msg.timestamp` in ms; a range sends `{ from, to }`. Part of the `tessera-inputs` set.
- **Manage pages from the editor sidebar** (#63): each page in the *Tessera* tab has a ⋯ menu to **edit**, **duplicate** (with its widgets, unwired) or **delete** it (with its widgets, after asking), and pages can be **reordered** by dragging. The dashboard's menu edits its settings and deletes empty pages. Badges flag **empty** pages and pages on the **same path**. Every action is undoable and published with Deploy.
- **Bar and pie charts** (#34): compare values by category (vertical or horizontal, grouped or stacked, values on the bars) or show parts of a whole (donut with the total in the middle, or a pie; percent or value labels). Send `{ label: value }` or `[{ label, value }]`; on a bar chart each `msg.topic` is a series. Theme-aware colours, legend, tooltips, and a click (or Enter) sends `{ label, series, value }`. Drawn in SVG, no extra library: 3–4 KB each, part of the `tessera-charts` set.
- **Alarm list widget** (#33): the active alarms of a machine or a line, with severities (critical, major, minor, info), a counter per severity, sorting by severity or time, and blinking for unacknowledged critical alarms. **Ack** and **Ack all** send each acknowledged alarm to the flow; cleared alarms move to a History tab. It follows the usual HMI life cycle: an alarm that clears before anyone acknowledges it stays in the list until it is acknowledged. Send `{ id, severity, text }` to raise, `{ id, active: false }` to clear. Part of the `tessera-data` set.
- **Form widget** (#32): several fields sent together as one message (`msg.payload = { key: value, … }`) when someone presses Submit. Fields can be text, number (min/max), select, toggle or date, with labels, defaults and required; errors show under each field and the server checks again. `msg.payload` pre-fills, `msg.ui.fields` replaces the fields, and Cancel goes back to the last values sent by the flow. Edited in the node or the builder's inspector; part of the `tessera-inputs` set.
- **Node groups you can switch off** (#58): Tessera's nodes are now split into Node-RED node sets, one per category: `tessera` (base, page, notification; always on), `tessera-indicators`, `tessera-charts`, `tessera-data`, `tessera-controls` and `tessera-inputs`. Disable the ones you don't use in **Manage palette** to keep the palette tidy. The builder's palette and the runtime `catalog.json` leave out the disabled ones, including templates that need them, and update when a set is enabled again. Existing installs upgrade with every set enabled.

### Changed

- **Smaller dashboards** (#51): a dashboard now downloads about 58 KB gzipped up front instead of ~110 KB. The visual builder (palette, inspector, toolbar, drag and resize, catalog) is a separate chunk loaded only in edit mode, and uPlot only on pages with a chart. A size budget (`npm run size`, 65 KB for the entry JS + CSS) runs in CI and fails if the builder or uPlot are loaded up front again.
- **Widgets load on demand** (#55): each widget type is its own chunk (1–4 KB gzipped), downloaded only by the pages that use it, with a skeleton of the same size while it loads; the other pages' widgets are fetched when the browser is idle, and the builder loads them all. The core a dashboard downloads up front is now ~43 KB and no longer grows with new widgets. `npm run size` enforces 45 KB for the core and 8 KB per widget.

## [0.3.1] - 2026-11-29

### Changed

- The example flow gains a *Production* page that uses every remaining node: text, status, progress (bar and tanks), dropdown, number and text inputs, a toast when a batch starts and a confirmation dialog for a simulated fault. Every Tessera node now appears in an example (a Flow Library scorecard check).
- README: images and links use absolute URLs, so they show on npm and the Flow Library; the quick start points to the example flow first.

## [0.3.0] - 2026-11-29

**Essentials.** Seven new widgets cover most real dashboards and HMIs: text, status, progress, dropdown, input, notifications and a data table. Each one works in the builder from day one, and a machine-readable catalog lets AI agents and tools build dashboards too.

### Added

- **Text widget** (#24): text or a formatted value — machine states, messages, short notes. A format template (`{{payload}} °C`, `Batch {{payload.id}}`), four sizes, alignment, theme colors (neutral, accent, success, warning, danger; change them with `msg.ui` to color by state), an optional label and icon, and optional safe Markdown (bold, italic, code, links, lists; HTML in messages is always shown as text). In the builder palette under *Indicators*, with its inspector fields.
- **Status widget** (#25): the state of a device as an **LED**, a **pill** or a full **tile**. A state list maps values to a label, theme color, icon and blink (case-insensitive; `on`/`off`, `1`/`0`, `yes`/`no` match `true`/`false`). Defaults to On/Off; unmatched values show as *unknown*. Blink respects reduced motion. Edit states in the node dialog or in the builder inspector, which gains a state list editor.
- **Progress widget** (#26): a horizontal bar or a vertical tank level for progress, fill and level values. Range, unit, decimals, warning/alarm limits marked on the bar and colored like Stat and Gauge, optional value inside the bar. Switching orientation (in the dialog or the inspector) resizes a default-sized widget between 3×1 and 2×3.
- **Dropdown widget** (#27): pick one value from a list. Options with typed values (text, number, boolean) in the editor and the builder inspector, or replaced at runtime with `msg.options` (strings or `{ label, value }`; per browser with `msg._client`). Themed list rendered above the page, full keyboard support (ARIA listbox), search for lists over 8 options, placeholder, `msg.ui.disabled`. Emits only values that are in the list. New *Inputs* category in the builder palette.
- **Input widget** (#28): type a text, a number or a password. Number mode with unit, limits, step, −/+ buttons, arrow keys and decimal comma; text mode with a full-match pattern and custom error. Sends on Enter/leaving the field or while typing (debounced). Required, limits and pattern are validated in the browser with an inline error and again on the server: invalid values are never sent. Password values are never stored or broadcast. The builder inspector shows only the fields that apply to the selected mode.
- **Notification** (#29): toasts (stacked per corner, auto-dismiss with a progress line, pause on hover; errors announced to screen readers) and modal confirmation dialogs (focus kept inside, Escape cancels, one at a time). For every browser or one (`msg._client`); `msg.ui` sets type, title, timeout, position and button labels per message; `msg.dismiss` closes them. Dialog answers keep the input message, and the first browser to answer closes the dialog in the others. A page-less node: the builder adds it from a new *Feedback* palette category and lists it under *Feedback on this dashboard*, with a preview button; applied nodes go to a *Feedback* group. Protocol: new `notify` and `dismiss` messages (see `DESIGN.md`).
- **Table widget** (#30): rows of data with automatic or configured columns (title, format text/number/date/badge, alignment, width, nested keys), sorting by column, search, virtual scrolling for large data, empty state and row click output. Replace or append mode (only new rows are sent to browsers), max rows kept on the server. Rows carry server-side ids, so a click always sends the row that was clicked and nothing else. New *Data* palette category; the inspector edits columns and suggests the keys of the current rows. The example flow gains a *Batches* page: a table with 20 production batches and a debug node for row clicks.
- **Catalog for AI agents and tools** (#41): `catalog.json`, generated at build time from the builder catalog, layout definitions and the editor defaults — node types, config keys (e.g. `icon` → `uiIcon`), defaults, inspector fields, sizes, message descriptions, page layouts and regions, navigation styles, page templates and builder conventions. A running dashboard serves the installed version at `/<path>/catalog.json`; the docs site serves the latest, plus `llms-full.txt` (every docs page as one text file), both linked from `llms.txt`.
- **Page templates** (#31): *Alarms* (device states in a band, alarm count, last event and an alarm log table) and *Production* (machine state, batch progress, tank levels; recipe, batch size, operator and Start/Abort in a sidebar). Templates can now give tables sample rows and dropdowns and inputs a sample value.

### Changed

- Builder palette categories: *Indicators*, *Charts*, *Data*, *Controls*, *Inputs* and *Feedback*.
- Docs: the home showcase includes status, progress, text and dropdown; the builder guide covers the new templates and Feedback widgets; the stated bundle size is corrected to about 110 KB gzipped (it includes the builder).
- Dev instance (`npm run dev:nr`) loads Tessera as an installed package, so its example flows show under Import → Examples.

## [0.2.0] - 2026-11-29

**The visual builder.** Build dashboards on the real page — add widgets and page templates, arrange and configure them, organise pages and layouts — and wire them in Node-RED. Everything the builder does becomes normal, undoable Node-RED editor edits.

### Added

- **Visual layout editor**: from the new *Tessera* tab in the Node-RED editor sidebar, open any page in edit mode, drag widgets to reorder them, resize them from the corner and move them between regions, with the real components and live data. *Apply* turns the changes into normal editor edits (undo with Ctrl+Z); *Apply & deploy* publishes them at once.
- **Builder palette** (#8): drag widgets from a *Components* palette onto the page; they show immediately with sample data. *Apply* creates configured nodes in a **Tessera UI** flow with one Node-RED group per page (one undoable step in the editor). Undeployed widgets stay visible in the builder; drop outside to cancel, × to discard, Ctrl+Z to undo. The palette groups components by category (Indicators, Charts, Controls…), with collapsible sections and a search over names, descriptions and tags.
- **Page templates** (#11): Monitoring, Control panel, Trend and Overview in the builder palette. Drag one onto a page to add its widgets (an empty page also takes its layout) or create a new page from it; plausible sample data and named chart series; one undo step. Templates are plain data in the catalog.
- **Properties inspector** (#10): right-hand panel in the builder generated from one schema per widget (text, number, segmented, color swatches, toggles, payload with type, searchable Lucide icon picker). Live preview; multi-selection edits shared fields (*Mixed* when values differ); page and app settings (title, icon, layout, fit, full width, theme, accent, navigation, kiosk rotation) when nothing is selected. Applied as node edits in the editor; new widgets and duplicates keep their edits. The sidebar navigation collapses to icons while editing.
- **Builder management** (#9): click / Shift+click / Ctrl+A selection; Ctrl+D duplicate (full node copy next to the original, same group); Delete (asks first when a node is wired; wires restored on undo); pages panel to add, rename, reorder and delete (empty) pages; move widgets to another page by dropping them on a page link or with *Move to…*; keyboard shortcuts help. All applied as one undoable editor step.
- **Layout regions** (#6): seven page templates (grid, sidebar left/right, top band, band + sidebar, three columns, two columns), a layout picker with thumbnails in the layout editor, drag splitters to resize sidebars and column splits, drag a region's bottom edge to set its minimum height, **Fit to screen** (no scrolling, rows share the height) and **Full width**.
- **Navigation styles** (#7): **Top bar** (classic header with underlined current page, phone menu), **Sidebar** (page icons, collapsible to an icon rail, phone drawer), **Sidebar + top bar** (header with the page title) and **Kiosk** (no navigation, optional page rotation that pauses on interaction, arrow keys, discreet status HUD). Selectable on the app node or from the layout editor. The old `tabs` value maps to Top bar.
- **Page layouts**: `Grid`, `Grid + sidebar (left)` and `Grid + sidebar (right)`. Widgets choose their `Region` (main grid or page sidebar).
- Page icons (Lucide).
- Layout editor: page selector in the toolbar.

### Changed

- Stat values scale down in narrow cards instead of being cut off.
- Documentation site: a *Visual builder* guide with screenshots; the docs now deploy with each release.

### Fixed

- Builder ↔ editor **protocol version**: an editor tab opened before an upgrade is detected (instead of silently ignoring new kinds of changes); the builder asks to reload the editor and **Reconnect** without losing pending edits. Apply reports when the editor applied nothing.

## [0.1.2] - 2026-11-28

### Changed

- Republished so the Node-RED Flow Library can index the package (no code changes).

## [0.1.1] - 2026-11-28

### Fixed

- Node definitions in the editor are now static literals, so the Node-RED Flow Library can list the nodes.
- npm package page shows the English README (translations moved to `i18n/`).
- READMEs: install from the palette, examples, no longer "not yet published".

## [0.1.0] - 2026-11-28

First public preview.

### Added

- First widgets: stat, gauge, chart, button, switch, slider.
- Pages, 12-column responsive grid, dark/light themes and four accent colors.
- Uniform message contract: `msg.payload`, `msg.ui`, per-browser messages with `_client.id`.
- Server-side state replay for new clients, including chart history.
- Button styles (solid, soft, outline, ghost), colors, sizes, icons, loading state and inline confirmation.
- 2,400+ Lucide icons loaded on demand, with an icon picker in the editor.
- Documentation site with live component demos.
- Example flow (Import → Examples) with a simulated plant.

[Unreleased]: https://github.com/fgjcarlos/tessera/compare/v0.4.0...HEAD
[0.4.0]: https://github.com/fgjcarlos/tessera/compare/v0.3.1...v0.4.0
[0.3.1]: https://github.com/fgjcarlos/tessera/compare/v0.3.0...v0.3.1
[0.3.0]: https://github.com/fgjcarlos/tessera/compare/v0.2.0...v0.3.0
[0.2.0]: https://github.com/fgjcarlos/tessera/compare/v0.1.2...v0.2.0
[0.1.2]: https://github.com/fgjcarlos/tessera/compare/v0.1.1...v0.1.2
[0.1.1]: https://github.com/fgjcarlos/tessera/compare/v0.1.0...v0.1.1
[0.1.0]: https://github.com/fgjcarlos/tessera/releases/tag/v0.1.0

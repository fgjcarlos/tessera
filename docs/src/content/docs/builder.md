---
title: Visual builder
description: Build dashboards on the real page — add, arrange and configure widgets, then wire them in Node-RED.
---

The builder opens your real dashboard, with live data, in edit mode. You add widgets from a palette, arrange and resize them on the page, set their properties, and organise pages and layouts. Everything you do comes back to the Node-RED editor as normal edits: pending until you **Deploy**, undoable with **Ctrl+Z** (redo with **Ctrl+Shift+Z** or **Ctrl+Y**). The Node-RED editor stays the source of truth.

![The builder: the Components palette on the left, the page being edited in the middle with a widget selected, its properties in the inspector on the right, the toolbar floating at the bottom](/tessera/img/builder-overview.jpg)

## Open it

In the Node-RED editor, open the **Tessera** tab in the right sidebar (▦) and click **Edit layout** next to a page. The builder opens in a new window.

![The Tessera tab in the Node-RED editor sidebar: the dashboard with its pages, each with an Edit layout button, an open-dashboard button and a menu](/tessera/img/editor-sidebar.jpg)

The builder starts from what the Node-RED editor has, including changes you haven't deployed yet.

At the bottom of the same tab, **Audit log…** shows who changed which widget, page or setting and the alarm actions, with filters and a CSV export (see the [audit log](/tessera/guides/audit-log/#viewing-and-exporting-it)). **Panel doctor…** next to it lists what is wrong with the dashboards and how to fix it (see the [panel doctor](/tessera/guides/panel-doctor/)).

## Add widgets

The **Components** palette on the left (its **Widgets** tab; the other tabs are [Layers](#layers) and [Tags](#tags)) lists every widget with its default size, grouped by category (*Indicators*, *Charts*, *Data*, *Controls*, *Inputs*, *Media*, *Feedback*). Collapse the sections you don't use, or search: names, descriptions and tags all match (try *toggle*, *trend* or *setpoint*).

**Drag** a widget onto the page — the main grid, a sidebar or a band — and drop it where you want it. It appears straight away with sample data, marked **NEW**. Drop it outside the page to cancel, or click **×** to discard it.

**Feedback** widgets ([notifications](/tessera/components/notification/)) don't take a place on the grid: they show on every page. **Click** one in the palette to add it; the palette lists them under *Feedback on this dashboard*, with a button to preview each one. On *Apply* they go to a *Feedback* group in the *Tessera UI* flow.

### Page templates

Templates build a whole page at once, with sample data so it looks right before you wire anything.

![The seven page templates in the palette, each with a thumbnail of its layout, a description, its widget count and a page button](/tessera/img/builder-templates.jpg)

| Template | Layout | Widgets |
|---|---|---|
| **Monitoring** | Grid | 4 KPIs, a gauge and a trend chart |
| **Control panel** | Sidebar right | process chart and KPIs; switches, setpoint sliders, Start/Stop in the sidebar |
| **Trend** | Top band | 4 KPIs in the band, a large chart |
| **Overview** | Band + sidebar | KPI band, gauge and chart, controls on the side |
| **Alarms** | Top band | device states (running, stopped, fault) in the band, alarm count, last event and an alarm list to acknowledge |
| **Shift report** | Top band | a period picker and two totals in the band, units per line (bar chart) and downtime by cause (pie chart) |
| **Production** | Sidebar right | machine state, batch progress and three tank levels; recipe, batch size, operator and Start/Abort in the sidebar |

- **Drag** a template onto the page to add its widgets. An empty page also takes the template's layout; otherwise the widgets go into the regions the page has.
- **+ page** creates a new page from the template.
- Installed [template packages](/tessera/guides/template-package/) add theirs here, with a picture. Click one to insert it into the page.

![A page created from the Control panel template: a chart and two KPIs in the main grid, switches, sliders and buttons in the sidebar, every widget marked NEW](/tessera/img/builder-template-page.jpg)

## Arrange

- **Drag** a widget to any cell of the grid: it stays where you drop it, on any row, even with empty cells around. If it lands on other widgets, they're pushed down. You can also drag between regions (main grid, sidebar, band…); in sidebars, widgets just go one after another.
- **Arrow keys** move the selected widget by one cell. The inspector shows its **Column** and **Row** too.
- **Resize** it from the bottom-right corner; it snaps to the dashboard's grid (12 columns by default), and pushes down what it now covers.
- **Align, distribute and match size**: with two or more widgets of the same grid region selected (Shift + click, or Ctrl + A), a bar appears above the toolbar. All in grid cells, each action one undo step (and redo):
  - **Align** the left, right, top or bottom edges, or the horizontal / vertical centers, to the selection's bounding box (a center that falls between two cells goes to the left / top one).
  - **Distribute** horizontally or vertically (3 or more widgets): the outermost widgets stay and the others get equal gaps, one cell apart at most when the space doesn't divide evenly. If the widgets are wider than the space between the outer ones, they sit side by side without gaps, as close as possible.
  - **Match width, height or both** to the **first selected** widget (the one you clicked first). A widget that no longer fits the grid is moved left, not cut.

  Widgets that end up overlapping are pushed down, as always. The bar isn't shown for sidebars and other stack regions, which have no cells.
- Arrange on a window at least 768 px wide: narrower, the page shows the phone layout. To arrange the phone layout use the [Phone preview](#preview-on-tablet-and-phone) from any window size.
- For finer steps, switch the dashboard to the **Fine** (24 × 44 px) or **Extra fine** (48 × 20 px) grid, or type any number of columns from 4 to 48 and a row height of 16–240 px, in **Dashboard settings** → *Layout* → *Grid*. Every widget is converted, so pages keep their look. The same section sets the columns of the Tablet and Phone previews. See [Grid size](/tessera/concepts/layout/#grid-size).
- **Resize regions** from the handles on the dashed outlines: the bar between the grid and a sidebar sets its width, the handle on a region's bottom edge sets a minimum height. See [Layout](/tessera/concepts/layout/#resizing-regions).

### The toolbar

The toolbar at the bottom groups its actions: the page and the panels (Pages, Dashboard settings, Version history) on the left, the preview controls, the selection actions, then Undo / Redo, the pending-changes summary and Apply / Apply & deploy on the right. When the window — or the two side panels — leave it too little room, it drops the least used actions first and keeps Undo, Redo, Apply & deploy and **More** at the narrowest width; everything it drops is in the **More** menu, under a heading of its group, with the same name and the same shortcut. **Revert unapplied changes** lives only in that menu (it is rare and irreversible).

The toolbar is one Tab stop: **←** / **→** (and **Home** / **End**) walk its controls across both rows and **Enter** / **Space** runs one. The menu is a proper menu: **↑** / **↓** move, **→** opens a submenu, **←** leaves it, **Esc** or **Tab** closes it and puts the focus back on the button. Align-and-distribute actions need a selection and the Desktop preview; while the bar cannot show their row, the menu keeps them but dims them, exactly as the row does.

## Configure: the properties inspector

The panel on the right edits whatever is selected, with a live preview on the page:

- **One widget**: every property, grouped in *Content* (label, icon, unit…), *Appearance* (style, color, size, decimals, ranges, thresholds…) and *Behaviour* (payload, topic, tag, confirmation…), plus *Layout* (width, height, region). Icons have a searchable picker with all ~2,400 Lucide icons.
- **Several widgets of the same type**: change them all at once; fields that differ show *Mixed*.
- **Several types**: their layout (width, height, region).
- **Nothing selected**: the **page** (title, icon, layout, fit to screen, full width) and a **Dashboard settings…** button for the **app** (grid, navigation, theme, accent, title, logos, custom CSS), which opens the [dashboard settings](#dashboard-settings) on the tab you used last.

## Select, duplicate, delete

- **Click** a widget to select it, **Shift + click** to add or remove widgets, **Ctrl + A** for the whole page; **Esc** or a click on the background clears the selection.
- **Ctrl + D** duplicates the selection right after the originals. In Node-RED the copy is a full copy of the node (payload, topic, thresholds…), placed next to the original, in the same group, without wires.
- **Ctrl + C** copies the selection and **Ctrl + V** pastes it on the page you are on, this one or another: the widgets keep their relative positions, as a block, at the first free spot of the page (and region); if the dashboard's grid changed since the copy, they are converted. Pasted widgets are created without wires (a full copy of the node otherwise, in the target page's group) and become the selection. The copy lives in the builder only: reloading it forgets it. One undo step.
- **Ctrl + Alt + C** copies the style of the (first) selected widget and **Ctrl + Alt + V** applies it to the whole selection. Style is the visual props each widget lists as `style` in the catalog (`catalog.json`): variant, color, size, full width and icons of a button, format, size, alignment and color of a text, decimals and thresholds of a stat, gauge or progress, orientation, the status style, the image fit, the template frame… never the label, data, payload, topic, page or position and size. Pasting onto another widget type applies only the keys that type has (a button's color on a text, nothing on a switch). Widgets from extension packages take part only if their catalog declares `style`. One undo step; the copied style lives in the builder only.
- **Double-click** a widget's title, or press **Enter** on the selected widget, to **edit it in place** instead of going to the inspector: the title (`label`) of every widget with a header, the text of a **Text** (its `format`, the part you see; double-click the text itself) and the caption of a **Button**. **Enter** or a click elsewhere saves, **Esc** cancels and restores it; the text is plain (pasted text loses its formatting and line breaks). It goes through the same path as the inspector, so it is one undo step (and redo) and Apply & deploy writes it to the node. An empty title is allowed (the header disappears); a button keeps its caption when you empty it. Enter edits the first thing the widget lists (its title; for a Text, the text), and a double-click edits the one under the pointer. The list is `inline` per widget in `catalog.json`.
- **Delete** removes the selection. If a node is wired to other nodes, the builder asks first; its wires are removed too. Undo in the Node-RED editor brings back the node and its wires. A [section](/tessera/components/section/) always asks, wired or not: **Delete section only** keeps the widgets it frames, **Delete with its widgets (N)** removes them too, **Cancel** (or Esc) does nothing. With other widgets selected too, the dialog says that those are deleted either way and warns when any node that goes is wired. The × on a section that is not applied yet asks as well. The dialog is keyboard operable (Tab, Enter, Esc; the first focus is on *Delete section only*) and the choice is one undo step.
- **Sections** (frames that group widgets) move and copy as a block: see [Sections in the builder](/tessera/components/section/#in-the-builder).

### Lock

**Lock** a widget (**Inspector → Layout → Lock position and size**, **Lock** in the [context menu](#context-menu), or the lock in its row of the [Layers](#layers) tab) so it can't be moved, resized or deleted from the canvas until you unlock it. A small lock shows on its tile while you edit; the live dashboard never shows it. Selecting, the inspector's other fields (label, data, style…), inline editing, copy and duplicate keep working: a copy of a locked widget is locked too. Locking is one undo step and, on **Apply**, is written to the node as `locked` (an editor-only setting: it is not a property of the widget and never reaches the browser or the flow's messages).

- **Every way of moving is covered**: dragging (also on the Phone preview, where it reorders), the size handle, the arrow keys, the *Width*, *Height*, *Column*, *Row* and *Region* fields, **Arrange**, **Move to page**, and **Delete** (key, toolbar, context menu, × on a new widget). The toolbar says why when a gesture skips a locked widget. A selection that mixes locked and unlocked widgets moves, resizes or deletes only the unlocked ones; **Arrange** still aligns to a locked widget (or matches its size) without moving it.
- **A locked widget is an obstacle, not a pushover**: the other widgets yield around it, and dragging or resizing one onto it (or into a locked section) stops at the last free spot. Changing the dashboard grid still converts every widget, locked ones included.
- **Locking a section locks what it frames**: neither the frame nor the widgets inside it can be moved, resized or deleted. A widget locked inside an unlocked section keeps the section from moving too (it would carry that widget), and *Delete section and N widgets* leaves it out.
- Extension widgets whose node doesn't define `locked` can't be locked (the toggle is disabled). The node's `locked` key is listed in `catalog.json` for tools that create nodes.

## Layers

The left column has three tabs, **Widgets** (the palette), **Layers** and [**Tags**](#tags). Layers lists the page you are editing as a tree: the **page**, its **regions**, the **sections** in them with the widgets they frame, then the loose widgets. Each row has the widget's icon and label (its type when it has none). The order is the page's reading order, the one the canvas has. Only regions that have widgets are listed. The tab you use is not remembered: the builder opens on **Widgets**.

![The Layers tab: the Control page as a tree, with the Pump cycle section and the widgets it frames, a padlock on the locked Stop button, and a struck-through Output whose eye is off, so it is missing from the canvas](/tessera/img/builder-layers.jpg)

*Layers with a section, a locked widget (padlock) and a widget hidden in the editor (struck through).*

- **Click** a row to select the widget on the page (**Shift** or **Ctrl + click** adds or removes it, as on the canvas). The other way works too: what you select on the page is highlighted in the tree, scrolled into view and its groups opened. Clicking a region or the page opens and closes it.
- **Search** filters by label or type (*gauge*, *section*…), in any case, every word has to match. The matches keep the groups they are in, and a search shows them even when a group is closed.
- **Hide in editor** (the eye): the widget disappears from the page you edit, and can't be clicked, so you can reach what is underneath. The tile keeps its place, nothing moves. It is a view of **this builder session only**: it is not stored in the flow, not undoable, never part of **Apply**, never changes the live dashboard, and reloading the builder shows everything again. Hiding a **section** hides its frame; the widgets it frames stay (hide them too if you want them gone).
- **Lock** (the padlock) locks and unlocks the widget like the [inspector's toggle](#lock), as one undo step, and shows the state: a widget whose section is locked shows the padlock dimmed (*Locked by its section*). It is disabled for widgets that can't be locked.
- **Drag to reorder** (Desktop view): drag a widget row onto another row to put it **before** it (upper half) or **after** it (lower half); a line shows where it lands. Drop it on a **region** row to move it to the end of that region, or on a **section** row to move it **into** the section's frame, in the first free spot that fits (if it doesn't fit, nothing happens and the toolbar says so; a drop on a member row puts it among the members, and a member dropped on a loose row leaves the frame). Dragging a **section** moves it with its widgets, before or after another section or to the end of a grid region. In a grid region the widget takes the cell of the one it goes before and the others yield around it, exactly as when you drag it there on the page (its position stays free: no cell is cleared); in a sidebar or band-like stack region the order changes. Every drop is one undo step. A locked widget (or a section that holds one) can't be dragged and nothing is pushed onto a locked widget; a section doesn't go in a stack region. Dragging works on the Desktop preview only. A click without moving still selects.
- **Keyboard**: the tree is an ARIA tree (`role="tree"`). **Tab** enters it on one row (the one you used last); **↑ ↓** move, **→** opens a group and then enters it, **←** closes it and then goes to the parent, **Home** and **End** go to the first and last row, **Alt + ↑ / Alt + ↓** move the widget one place up or down among its siblings (a widget among widgets, a section among sections; the same as a drag, one undo step), **Enter** (or Space) selects the widget, as a click does, or opens and closes a group (**Shift + Enter** adds to the selection). The arrow keys move the focus here, they don't move the selected widget on the page. **Tab** on a row reaches its *Hide* and *Lock* buttons.

## Tags

The **Tags** tab lists the tags the [tag table](/tessera/guides/tags/) knows (at most 100; the search narrows them down) with their **live value**, **quality** and **type**, refreshed every two seconds while the tab is showing. **Drag a tag onto the page** to add the widget that suits it, already bound to it and labelled with its key: a **Status** LED for a boolean, a **Stat** (the *Value* widget) for a number, **Text** for anything else. It goes through the same draft as a drop from the *Widgets* tab: one undo step, written as a normal node on **Apply**.

The inspector's **Tag** field (under *Behaviour*, on every widget that can be bound) is free text with the known tags as suggestions. The list comes from the Node-RED editor that opened the builder, so the tab needs the builder to be opened from it (*Edit layout*).

On a [page with instances](/tessera/guides/identical-machines/#edit-it) both lists start with the tags of the machine shown, as `~/Oxygen`. The list next to the page in the toolbar chooses that machine.

## Synoptic editor

With a [Synoptic](/tessera/components/synoptic/) selected, **Edit synoptic** (in the inspector, or in the tile's context menu) opens a full-screen editor for its diagram: a symbol palette, pipes that route themselves, tags you drop on a symbol, and a canvas that shows the real tag values while you work. **Apply** in the editor puts the diagram in the builder as one undoable change; **Apply & deploy** saves it as usual. See [the synoptic editor guide](/tessera/guides/synoptic-editor/).

## Context menu

**Right-click** a widget, or select it and press **Shift + F10** (or the **Menu** key), to get its menu. Every entry is an action you already have, with the same shortcut and the same single undo step:

![The context menu of the Main pump switch: Duplicate, Copy, Paste, Copy style, Paste style, Move to page, Arrange, Hide on phone, Hide on tablet, Lock and Delete, with their shortcuts; the entries that do not apply are dimmed](/tessera/img/builder-context-menu.jpg)

| Entry | Does |
|---|---|
| **Duplicate** (Ctrl + D), **Copy** (Ctrl + C), **Paste** (Ctrl + V) | As the shortcuts. Paste is disabled until you copy something. |
| **Copy style** (Ctrl + Alt + C), **Paste style** (Ctrl + Alt + V) | The style of the first selected widget onto the selection. Disabled for a widget with no style, or when nothing was copied or nothing applies. |
| **Move to page ›** | Lists the other pages; the selection goes below everything on the one you pick. |
| **Arrange ›** | Align, distribute and match size (see [Arrange](#arrange)) for two or more widgets of the same grid region; *Distribute* needs three. Disabled otherwise, and in the Tablet and Phone previews, which don't move cells. |
| **Hide on phone**, **Hide on tablet** | Hide the selection on that device (the entry reads **Show on…** when every selected widget is already hidden there). |
| **Lock** / **Unlock** | Locks the selection (see [Lock](#lock)); the entry reads **Unlock** when every selected widget is locked. |
| **Delete** (Del) | Deletes the selection, asking first for wired nodes. |

Right-clicking a widget that isn't selected selects it first; right-clicking inside a multi-selection keeps it, and the menu acts on all of it. **Right-click on the empty page** (or Shift + F10 with nothing selected) offers **Paste**, **Add widget…** (shows the Components palette and focuses its search; needs the Desktop preview, like dragging from the palette) and **Select all**.

Entries that don't apply are shown dimmed, not hidden. Use **↑ ↓**, **Home** and **End** to move, **→** to open a submenu and **←** to leave it, **Enter** or **Space** to run an entry and **Esc** to close it (the selection stays and the focus goes back where it was). The menu also closes when you click elsewhere, scroll or resize the window, and always stays inside the window. Double-click editing, dragging and resizing work as before; inside a text field and over the palette, toolbar or inspector you still get the browser's own menu.

## Pages

The **Pages** button in the toolbar opens the page list:

![The pages panel: each page with its widget count and the move up, move down, duplicate and delete buttons, and a field to add a page](/tessera/img/builder-pages.jpg)

- **Add** a page (it opens right away), **rename** it inline, **reorder** it with the arrows.
- **Duplicate** a page (the copy icon): the page and all its widgets, deployed or not yet applied, go to a new page titled *… (copy)* with the path `<path>-copy` (`-copy-2`, `-copy-3`… when taken), right after the original in the navigation. Widgets are copied without wires, with their settings and positions; on Apply they become nodes in the *Tessera UI* flow, in a group for the new page. One undo step.
- **Delete** empty pages. A page that still has widgets can't be deleted: move or delete them first.
- **Move widgets to another page** by dragging one onto that page's link in the navigation, or select widgets and use **Move to…** in the toolbar. On a narrow window the toolbar drops it: **More** → *Selection* → **Move to page**.

### Reusable templates

In **Pages**, choose **Save page** or select widgets and choose **Save selection** to store a reusable page or block on this dashboard. A section includes the widgets it frames. Templates preserve supported properties, regions and desktop/phone geometry, but never copy wires or topics. Custom Template code is omitted; its position is kept as an inert text marker you can replace.

Rename or delete saved templates in the same panel (a name is trimmed and has at most 80 characters). A saved page is available alongside the built-in page templates in **Components**, and can also be inserted into the current page; saved blocks can be inserted there too. Inserting a saved page into an **empty** page also replaces that page's layout with the template's; on a page that already has widgets, only the widgets are added to the regions it has. **Export JSON** shows the portable document to copy and share; to publish templates for others to install, see [Share page templates](/tessera/guides/template-package/). Paste a document into **Import template JSON** to validate and add it. Every failure (invalid JSON, an unreadable library, a rejected save) is reported in an alert inside the *Reusable templates* section, the typed text stays so you can fix it, and the saved library and builder history are not changed. Template edits are drafts: undo, redo, *Revert*, **Apply** and **Apply & deploy** work like other dashboard settings.

A template records the grid (columns and row height) of the dashboard it was saved on, and inserting it converts positions and sizes to the grid of the dashboard you insert into, as pasting does. Image, camera and embed widgets are saved without their `src` and with the default embed sandbox, since the endpoint belongs to the flow: set it again after inserting. If a saved template refers to a widget type missing from this installation's catalog or disabled in Node-RED's palette, the builder preserves it for future use but marks it unavailable, names the missing types and disables insertion and page creation; it can still be renamed, exported and deleted. An inert custom Template marker becomes text, so it only needs the text widget type enabled. If the stored library cannot be read (a newer version, or edited by hand), the builder leaves it untouched in Node-RED, says so and refuses to change it. This does not relax validation of imported JSON.

### From the Node-RED editor

The **Tessera** tab in the editor sidebar manages pages too, without opening the builder:

- The **⋯** menu of a page: **Edit page…** (title, path, icon, layout), **Duplicate** (a copy of the page and its widgets, not wired, in the *Tessera UI* flow, with the path `<path>-copy`, as in the builder) and **Delete** (the page and its widgets, after asking).
- The **⋯** menu of a dashboard: **Add page** (a new empty page, last in the navigation), **Edit dashboard…** (title, path, theme, navigation) and **Delete empty pages**. A dashboard without pages shows an **Add page** button too: add one and **Edit layout** is there.
- The arrow next to **Open dashboard** (↗): **Desktop**, **Tablet** or **Phone** opens the live dashboard in the [device preview](#on-the-live-dashboard) (`?preview&device=…`); the button itself opens it as viewers see it.
- Drag **≡** to **reorder** the pages.
- Badges flag pages that need a look: **empty** (no widgets) and **same path** (two pages of a dashboard on the same path: only one of them can be shown; change one in *Edit page*).

Each action is one normal editor change: undo it with Ctrl+Z (click the canvas first) and deploy to publish.

:::tip[Pages outlive deleted flows]
Pages and dashboards are Node-RED **configuration nodes**: they don't belong to a flow, so deleting every flow leaves them behind, and importing the example over an existing dashboard adds a second set. Clean up with **Delete empty pages**, or from the editor's *Configuration nodes* sidebar (filter **unused**).
:::

## Dashboard settings

The **Settings** button in the toolbar (*Dashboard settings*) opens one dialog with everything that applies to the page or the whole dashboard, in four tabs. It keeps the same height whatever the tab, and **Esc** closes it.

| Tab | What it has | Applies to |
| --- | --- | --- |
| **Layout** | the page's template (seven: grid, sidebars, bands, columns), *Fit to screen*, *Full width*, *Shift replay* and *Start hidden*; the grid preset, columns and row height, and the columns of the Tablet and Phone previews | the page (*This page*); the grid and the devices (*All pages*) |
| **Navigation** | the navigation style (top bar, sidebar, sidebar + top bar) and *Kiosk by default* (full screen) | *All pages* |
| **Appearance** | the **theme**, the **accent**, the branding (**title**, **short name** and **logos**) and the **style**: **font**, **density**, **corner radius**, **card** and **gap** | *Dashboard* |
| **Advanced** | the **custom CSS** (unsupported) | *Dashboard* |

A label next to each group says what it changes: *This page*, *All pages* or *Dashboard*. Details in [Layout](/tessera/concepts/layout/).

![The Dashboard settings dialog on its Layout tab: the page layouts, Fit to screen and Full width, and the grid presets, with the Navigation, Appearance and Advanced tabs beside it](/tessera/img/builder-settings.jpg)

The tabs are the [WAI-ARIA tab pattern](https://www.w3.org/WAI/ARIA/apg/patterns/tabs/): Tab goes to the tab list once and into the panel next; **←**, **→**, **Home** and **End** move between tabs.

**Changes since the last Apply** show twice, from the same draft that drives the toolbar's *N changes*: a number on each tab (how many of its settings differ from what the editor has) and a dot beside each changed setting. Putting a value back, **Undo** and **Revert** take them away.

### Branding

![The Appearance tab of Dashboard settings with a custom accent, a short name and two logos typed in: each changed field has a dot, the tab shows a count of 4 and the accent field is outlined in the new colour](/tessera/img/builder-branding.jpg)

*Drafts on the Appearance tab: the canvas already uses the new accent.*

The *Appearance* tab has the **accent** (the four presets, a hex field and a colour picker), the **title**, the **short name**, the **logo** and the **logo for the dark theme** (picked from the [media library](/tessera/guides/media-library/) with the image button next to the field, or a path such as `/logo.svg` or an `http(s)` address); the advanced, **unsupported** **custom CSS** is in *Advanced*. Each field takes its value when you leave it (Tab or Enter); one the runtime would drop (`javascript:`, `data:`, `//host`, a colour that is not a preset or `#rrggbb`, text over the limits) is refused with the reason and the draft keeps what it had.

Like any other change these are drafts: undo, redo and *Revert* work on them, and **Apply** writes them to the app node (`tessera-base`) as one undoable edit in the Node-RED editor, the same fields as its dialog. The canvas previews the accent (with the same text-on-accent and soft colours the dashboard gets, in both themes), the title and the logos before you apply. The **custom CSS** shows on the dashboard after **Apply & deploy**. See [Branding](/tessera/concepts/theming/#branding).

### Style: font, density and corner radius

![The Appearance tab of Dashboard settings scrolled to its Style group: Serif, Compact and a Large corner radius are chosen, each changed control has a dot, and a sample tile pinned at the bottom shows the result](/tessera/img/builder-style.jpg)

*The Style group, with a non-default choice: the sample at the bottom follows it.*

The *Style* group at the end of the *Appearance* tab has five controls, each a row of buttons:

- **Font**: System, Humanist, Geometric, Serif, Monospace (each button is drawn in its own stack) or **Custom (woff2)**, which asks for a **Family name** and a **Font file** (a path that starts with `/`, such as `/fonts/plant.woff2`, served by Node-RED through `httpStatic`; one the runtime would drop is flagged *Not applied* with the reason and never previewed).
- **Density**: Normal or Compact.
- **Corner radius**: None, Small, Normal or Large.
- **Card**: the look of the widget tiles. **Outlined** (today's look: a border and a shadow), **Flat** (the same surface, no border, no shadow) or **None** (transparent, no border, no shadow, so the widgets sit straight on the page). The builder's selection outline stays visible on a *None* card.
- **Gap**: the space between widgets. **Normal** (today's look: 16 px, 8 px above 24 columns, 12 px on phones), **Tight** (half of it) or **None** (0, so with *Card* **None** and *Corner radius* **None** the widgets touch edge to edge on desktop, tablet and phone). Dragging, resizing and dropping in the builder follow the gap you chose. The grid presets (*Normal*, *Fine*, *Extra fine*) convert exactly only with a **Normal** gap: with another one, changing the grid rounds sizes and cells a little.

A sample tile pinned at the bottom of the tab shows the draft, and the canvas previews it too. The preview is **only the dashboard**: the palette, the inspector, the toolbar and the dialog keep their own look, also when a font is already deployed. **Normal**, **Outlined** and **System** are today's look; picking it again takes the setting back to the default. They are drafts like the branding (undo, redo, *Revert*, a dot per changed control, and **Apply** writes them to `tessera-base` as one undoable edit). See [Font, density and corner radius](/tessera/concepts/theming/#font-density-and-corner-radius).

## Preview on tablet and phone

The three buttons next to the settings button (**Desktop**, **Tablet** 768 px, **Phone** 390 px) show the page being edited inside a frame of that width, centered, so you see the tablet or phone layout (columns, spans, stacked regions) while you edit, without resizing the browser window. **Desktop** is the full width, as always. Only the page is previewed: the navigation and the builder panels keep following the window.

Beside the buttons, the **device list**, grouped under *Phones* (iPhone SE 375×667, iPhone 15 393×852, Pixel 8 412×915, Galaxy S24 360×780) and *Tablets* (iPad mini 744×1133, iPad Air 820×1180, Galaxy Tab S9 800×1280), picks a real device, like the browser's dev tools; its size shows in the **width** and **height** fields. Once a device is shown, the **width** and **height** fields next to the list set any size (240–3840 px; the list then reads *Custom*), and you can **drag the frame**: its right edge changes the width, its bottom edge the height and its corner both (the frame is centered, so the width moves by twice the drag). The edges are buttons too: focus one and use the arrow keys (10 px, Shift for 50). The **height** is honoured: the page scrolls inside the frame, so you see what is above the fold. A frame wider than the page column runs under the inspector: type its width instead of dragging. The region **width handles** of the page layouts (sidebars, columns) are desktop chrome: they show only while the frame shows the desktop layout (1024 px and wider), since tablet and phone lay the regions out in one column. The choice is remembered in this browser.

![The builder in the Tablet preview: the page inside a 768 px frame, the sidebar region stacked under the main grid, and the device controls with their width and height fields in the toolbar](/tessera/img/builder-device-tablet.jpg)

![The builder in the Phone preview: the page inside a 390 px frame, the KPIs in two columns and the gauge and the chart full width](/tessera/img/builder-device-phone.jpg)

The **rotate** button turns the frame to landscape by swapping its width and height (Phone 844 × 390, Tablet 1024 × 768; click again to go back). The page reacts to the frame's width like on a real device: a landscape phone shows the tablet layout and a landscape tablet the desktop one. There is no rotate button, nor size fields, on **Desktop**.

The page's breakpoints (phone under 768 px, tablet 768–1023 px, desktop from 1024 px) follow the window on a dashboard, as always. In a preview the frame lays the page out by its own width, with the same breakpoints, so the preview matches a browser window of that width. The per-device settings (hide, phone order, phone height) apply in the tablet and phone previews, and you edit them there. Editing follows the layout the frame shows, not the button or the device: whatever the width (dragged or typed), phone is under 768 px, tablet 768–1023 px and desktop from 1024 px; a rotated phone is edited like the **Tablet** preview below and a rotated tablet like **Desktop**, so a gesture never writes keys for a layout other than the one on screen (see [Per device](/tessera/concepts/layout/#per-device)):

- **Phone preview**: **drag** a widget to reorder it inside its region. This writes `phoneOrder` (the region's widgets are renumbered so the result is the order you see; a widget that ends up in its reading position stays automatic) and never touches `col` or `row`. The **corner handle** changes only the rows on phones (`phoneHeight`, shown as ↕3 on the widget); the width is always the full one. Each gesture is one undo step (and redo), and **Apply** writes only those keys: the desktop layout is not changed. Widgets can't change region or page in the phone preview, and the arrow keys don't move widgets there.
- **Hidden widgets show as ghosts**: a widget hidden on the device being previewed stays on the page, faded and hatched, with a *hidden on phone* (or *tablet*) label, so you can still select and edit it. Ghosts exist only in the builder: the dashboard hides the widget.
- **Tablet preview**: the tablet has no order or size of its own, so it shows the desktop layout. Selecting, the inspector and the hide toggle work; dragging and resizing are disabled (a drag shows a hint and moves nothing), so a tablet-preview gesture can never change the desktop layout. Switch to **Desktop** to arrange.
- **Inspector → Phone and tablet** (every preview, for the whole selection): **Hide on phone**, **Hide on tablet**, **Phone order** and **Phone rows**. Clear the two number fields to go back to automatic. The **Width**, **Height**, **Column** and **Row** fields above them are the desktop layout: while the preview shows the tablet or the phone layout they are read-only, with an *Edit on Desktop* hint (switch to **Desktop**, or rotate a tablet to landscape, to edit them), so they never write the desktop cells from another layout. The **align, distribute and match size** bar is disabled there too, like **Arrange** in the context menu.
- New widgets come from the palette on the **Desktop** preview. Pasting or duplicating keeps the hidden devices and phone rows; the phone position is kept only by duplicate, and a copy or move to another page starts in reading order.

### On the live dashboard

The same device frame and controls are available on the live dashboard, for authors: open it with **`?preview`** in the address (`/tessera/?preview`), and optionally **`&device=desktop`**, **`tablet`** or **`phone`** (or any id of the device list, such as `iphone-15`) to start on that device: `/tessera/?preview&device=phone#/overview`. A small bar at the bottom of the page has the Desktop, Tablet and Phone buttons, the device list, the width × height fields and rotate, and the page shows inside the frame as in the builder (with the same layout as a browser window of that width, including what you hide per device). The widgets are the live ones: switches, sliders and buttons work and their events reach the flow. There is no editing. **Desktop** is the normal view. The choice is remembered in this browser (shared with the builder); `?device=` overrides it.

Operators never see this: without `?preview` the dashboard has no such button and does not even download the preview. In the Node-RED editor sidebar, the arrow next to **Open dashboard** opens the page as a **Desktop**, **Tablet** or **Phone** preview; a plain click of the button still opens the dashboard as before.

## Sample data

The **Live | Sample** toggle in the toolbar (right of the device buttons — or in the **More** menu's *Preview* section when the toolbar is narrow) makes every widget on the edit canvas show its **sample** state, the same one the palette previews use (an extension widget shows its `catalog.sample`), charts included. It works in the Desktop, Tablet and Phone previews, and helps to judge a layout before real data arrives, or to take a screenshot for your docs. A widget with no sample (a button, a section) keeps its live state.

![The builder with Sample selected in the toolbar: every widget shows its sample state, so the KPIs, the gauge, the chart, the switches and the slider have the values of the catalog instead of the live ones](/tessera/img/builder-sample.jpg)

Sample is only a view of your builder session: nothing is saved, applied or sent to the flow (*Apply* still says *No changes*), other browsers keep seeing the live dashboard, and a reload goes back to **Live**. While it is on, widgets don't send events: a switch or slider you move in the preview does nothing to the flow. Live data keeps arriving underneath, so **Live** shows the current state at once.

## Apply and deploy

The toolbar summarises your changes, e.g. *2 new · 1 deleted · 5 changed*.

- **Apply** sends everything to the Node-RED editor as one undoable step. New widgets become configured nodes (page, region, size, position, label…) in a flow called **Tessera UI**, with **one group per page**. Open it and wire them to your logic.
- **Apply & deploy** does both. The builder says *Deployed to Node-RED* only when Node-RED confirms the deploy, and *did not confirm* (with what to check) when it does not. If a node in the Node-RED editor is not properly configured, Node-RED itself would ask for a confirmation in the editor tab, so the builder does not deploy: your changes stay applied there and it names the nodes. Fix them in the editor (*Search for invalid nodes*) and deploy.
- Until you deploy, the builder marks applied widgets as **not deployed**, even if you close and reopen it.
- **Ctrl + Z** in the Node-RED editor undoes a whole Apply, including created nodes, groups and the flow.
- **View** opens the current page of the live dashboard in another tab, as viewers see it. It shows what is **deployed**: a dot on the button means there are changes it doesn't show yet. To see it on a phone or tablet, add `?preview` to its address (see [On the live dashboard](#on-the-live-dashboard)).

![The Tessera UI flow after Apply: the new widgets of the Control panel page in a group named after the page, ready to wire, and the notice that says so](/tessera/img/editor-tessera-ui.jpg)

## Schedules

**Schedules…** in the **More** menu of the toolbar (under *Panels*) opens the **Schedules** dialog: the shifts, planned stops and holidays of every `tessera-schedule` node on a week grid, where you drag to create a slot and drag its edges to move its start and end. **Apply** turns the changes into node edits (one **Ctrl + Z** in the Node-RED editor undoes them); **New** creates a schedule node. See [Schedule: edit in the builder](/tessera/guides/schedule/#edit-in-the-builder).

## Version history

The **clock** button of the toolbar opens the **Version history** panel: every deploy that changes the dashboard saved a version, and you can name one, preview it read-only and **restore** it (one **Ctrl + Z** in the Node-RED editor undoes the restore). See [Version history](/tessera/guides/version-history/).

## Keyboard shortcuts

The **?** button in the toolbar lists them too.

| Shortcut | Action |
|---|---|
| Click / Shift + click | Select / add to the selection |
| Ctrl + A | Select every widget on the page |
| In the Layers tree: ↑ ↓ → ← Home End | Move over the rows, open and close groups, go to the parent |
| In the Layers tree: Enter | Select the widget (Shift + Enter adds), or open / close a group |
| In the Layers tree: Alt + ↑ ↓ | Move the widget one place up or down among its siblings |
| Enter / double-click | Edit the title (a Text: its text; a Button: its caption) in place. Enter saves, Esc cancels |
| Drag | Move (drop on a page link to move it to that page) |
| Corner handle | Resize |
| Enter on a component, a template or a tag of the left column | Add it to the page, below everything, and select it |
| Arrow keys on a region's edge (Tab reaches it) | Change its width or its minimum height, one step |
| Arrow keys | Move the selected widget one cell |
| 2+ widgets selected | Align, distribute and match size (to the first selected) from the bar above the toolbar |
| Delete | Delete the selection |
| Ctrl + D | Duplicate the selection |
| Ctrl + C / Ctrl + V | Copy the selection, paste it on this or another page |
| Ctrl + Alt + C / Ctrl + Alt + V | Copy the style of the first selected widget, paste it on the selection |
| Ctrl + Z | Undo |
| Ctrl + Shift + Z / Ctrl + Y | Redo |
| Esc | Clear the selection, close panels |

### Without a mouse

A page can be built with the keyboard alone. **Tab** to a component in the palette and press **Enter** to add it. The **Layers** tab selects any widget; the arrow keys move it from the page, and the inspector has fields for its **width**, **height**, **column** and **row**. The edges of the regions are reached with Tab and change with the arrows. Shift + F10 opens the context menu.

## After upgrading Tessera

A Node-RED editor tab that was open before you upgraded keeps running the old code until you reload it. The builder notices: it shows a warning and disables Apply. Reload the editor tab (F5), then press **Reconnect** in the builder — your pending changes are kept.

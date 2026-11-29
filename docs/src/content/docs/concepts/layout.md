---
title: Layout
description: Pages, navigation, page layouts and the visual layout editor.
---

## The grid

Each page is a **12-column grid**. Every widget has:

| Property | Meaning |
|---|---|
| `width` | columns, 1–12 |
| `height` | rows (1 row = 104 px) |
| `order` | position on the page, ascending |
| `region` | `main` grid or the page `side`bar |

Widgets flow left to right, top to bottom, in `order`.

## Visual layout editor

You don't have to type numbers. In the Node-RED editor, open the **Tessera** tab in the right sidebar and click **Edit layout** next to a page. The real dashboard opens in edit mode:

- **Drag** a widget to move it, also between the main grid and the page sidebar.
- **Resize** it from the bottom-right corner; it snaps to the grid.
- **Undo** with the toolbar or Ctrl+Z.
- **Apply** sends the changes back to the Node-RED editor as normal edits: they show as pending, can be undone with Ctrl+Z, and go live when you **Deploy**. **Apply & deploy** does both.

The editor starts from what the Node-RED editor has, including layout edits and widgets you haven't deployed yet.

### Page templates

The palette's **Page templates** section builds a whole page at once, with sample data so it looks right before you wire anything:

| Template | Layout | Widgets |
|---|---|---|
| **Monitoring** | Grid | 4 KPIs, a gauge and a trend chart |
| **Control panel** | Sidebar right | process chart and KPIs; switches, setpoint sliders, Start/Stop in the sidebar |
| **Trend** | Top band | 4 KPIs in the band, a large chart |
| **Overview** | Band + sidebar | KPI band, gauge and chart, controls on the side |

- **Drag** a template onto the page to add its widgets there. An empty page also takes the template's layout; otherwise widgets go into the regions the page has.
- **+ page** creates a new page from the template.
- It's one undo step. On **Apply** the widgets become nodes in the *Tessera UI* flow like any other, ready to rename and wire.

### Properties inspector

The panel on the right edits whatever is selected, with a live preview on the page:

- **One widget**: every property, grouped in *Content* (label, icon, unit…), *Appearance* (style, color, size, decimals, ranges, thresholds…) and *Behaviour* (payload, topic, confirmation…), plus *Layout* (width, height, region). Icons have a searchable picker with all Lucide icons.
- **Several widgets of the same type**: change them all at once; fields that differ show *Mixed*.
- **Several types**: their layout (width, height, region).
- **Nothing selected**: the page (title, icon, layout, fit to screen, full width) and the app (title, theme, accent, navigation, kiosk rotation).

Edits are part of the same *Apply* as everything else: regular node edits in the Node-RED editor, undoable with Ctrl+Z. While you edit, the sidebar navigation collapses to icons to give the page more room.

### Selecting, duplicating and deleting

- **Click** a widget to select it, **Shift + click** to add or remove widgets, **Ctrl + A** for the whole page, **Esc** or a click on the background to clear.
- **Ctrl + D** duplicates the selection right after the originals. In Node-RED the copy is a full copy of the node (payload, topic, thresholds…), placed next to the original and in the same group, without wires.
- **Delete** removes the selection. If a node is wired to others, the builder asks first; its wires go too. Undo in the editor (Ctrl + Z) brings back the node and its wires.
- The **?** button in the toolbar lists every shortcut.

### Pages

The **Pages** button in the toolbar opens the page list:

- **Add** a page (it opens right away), **rename** it inline, **reorder** with the arrows.
- **Delete** empty pages. A page that still has widgets can't be deleted: move or delete them first.
- **Move widgets between pages** by dragging one onto a page link in the navigation, or select widgets and use **Move to…** in the toolbar.

New pages and moved widgets are applied like everything else: as undoable edits in the Node-RED editor.

### Adding widgets from the palette

The **Components** palette on the left lists every widget with its default size, grouped by category (*Indicators*, *Charts*, *Controls*…). Collapse the sections you don't use, or type in the search box: it matches names, descriptions and tags (try *toggle*, *trend* or *setpoint*). Drag one onto the page (or into a sidebar or band) and drop it where you want it: it appears straight away with sample data, marked **NEW**.

- Drop it outside the page to cancel, or click **×** on a new widget to discard it. Ctrl+Z also undoes it.
- **Apply** creates the nodes in Node-RED, already configured (page, region, size, position, label), in a flow called **Tessera UI** with **one group per page**. Open that flow and wire the new nodes to your logic.
- Until you deploy, the builder shows them marked **not deployed**, even if you close and reopen it.
- Undoing in the Node-RED editor (Ctrl+Z) removes the created nodes, and the group and flow if they were created by the same Apply.

## Navigation

Choose how people move between pages on the **app** config node, or visually from the layout editor (toolbar → layout picker → *Navigation*).

### Top bar

A classic website header: brand on the left, page links with an underline on the current page, status and theme on the right. With many pages the links scroll horizontally; on phones they fold into a menu.

![Top bar navigation](/tessera/img/nav-topbar.jpg)

### Sidebar

A vertical menu with page icons. The button at the bottom **collapses it to an icon rail**; each viewer's choice is remembered in their browser. On phones it becomes a drawer.

![Sidebar navigation](/tessera/img/nav-sidebar.jpg)

![Collapsed sidebar](/tessera/img/nav-sidebar-collapsed.jpg)

### Sidebar + top bar

The sidebar plus a header that shows the current page's icon and title, the connection status and the theme switch.

![Sidebar and top bar](/tessera/img/nav-sidebar-topbar.jpg)

### Kiosk

No navigation at all: the page fills the screen, ideal for wall displays and fixed panels. Moving the pointer shows a small HUD with the connection status and page dots.

- **Rotate pages** every *N* seconds (0 = off). Rotation pauses for 30 s after someone touches the screen.
- Arrow keys ← → switch pages.

![Kiosk mode](/tessera/img/nav-kiosk.jpg)

### Page icons

Give each page an **icon** (any [Lucide](https://lucide.dev/icons) name) on the **page** config node. Sidebars always show icons; the top bar shows them when set.

## Page layouts

Each page uses a **template** of regions. Pick it from the layout editor's toolbar (thumbnails) or on the page config node.

| Template | Regions |
|---|---|
| **Grid** | main grid |
| **Sidebar left / right** | main grid + a sidebar column |
| **Top band** | a full-width band (great for KPIs) above the main grid |
| **Band + sidebar** | band, then main grid + sidebar |
| **Three columns** | left column + main grid + right column |
| **Two columns** | two grids side by side |

Widgets choose their **Region** (main, sidebar, top band, left/right column, second column), or you drag them between regions in the layout editor. If a page switches to a template without that region, its widgets show in the main grid and keep their region for later.

Sidebar and column widgets take the full width of their column; only their height applies. Sidebars stay in view while you scroll.

### Resizing regions

In the layout editor every region is outlined with a dashed line:

- **Width**: drag the handle between a sidebar or column and the main grid. Sidebars snap to 240 – 560 px; two columns snap to 25 / 33 / 40 / 50 / 60 / 67 / 75 %.
- **Height**: drag the handle on a region's bottom edge to give it a minimum height in rows. Double-click the handle to go back to automatic height.

### Page options

- **Fit to screen**: the page fills the window with no scrolling and the rows share the available height. Ideal for HMI screens and wall displays (desktop only; phones keep scrolling).
- **Full width**: use the whole screen instead of a centered 1600 px column.

## Mobile

Below 768 px the grid becomes 4 columns:

- compact widgets (stat, switch, button) that are 3 columns or narrower and 1 row tall take **half** the width;
- everything else takes the **full** width;
- page sidebars stack below (right) or above (left) the grid.

## Recommended sizes

| Widget | Size |
|---|---|
| stat, switch, slider, button | 3 × 1 |
| gauge | 3 × 3 |
| chart | 6–12 × 3 |

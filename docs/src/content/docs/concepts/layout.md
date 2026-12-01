---
title: Layout
description: The grid, navigation styles, page layouts and regions.
---

## The grid

Each page is a grid of **12 columns with 104 px rows**, unless you pick another grid for the dashboard (see [Grid size](#grid-size)). Every widget has:

| Property | Meaning |
|---|---|
| `width` | columns, 1 to the number of columns |
| `height` | rows |
| `col`, `row` | the cell of its top-left corner, counted from 0 |
| `order` | reading order: phones and sidebars follow it |
| `region` | `main` grid or the page `side`bar |

In a grid region, a widget with `col` and `row` stays in that cell: it can sit on any row, with empty cells around it, and widgets never overlap. The builder sets them when you drag a widget, and pushes down what it lands on.

Widgets without `col`/`row` (dashboards made before Tessera 0.4, or nodes created by tools without a position) flow left to right, top to bottom, in `order`. The builder gives them their cells the first time you edit the page, where they already are, so nothing moves.

## Grid size

For finer steps, pick another grid for the whole dashboard: in the builder, open the layout picker (toolbar) → **Grid**, or *Page & app* in the inspector.

| Grid | Columns | Row height |
|---|---|---|
| **Normal** (default) | 12 | 104 px |
| **Fine** | 24 | 44 px (two rows and their gap = one normal row) |
| Custom | 12 or 24 | 32–240 px |

Changing the grid in the builder **converts every widget** (size and cell) and every region's minimum height, so pages keep their look; it's one undo step. Between Normal and Fine the conversion is exact. The *app* config node (`gridCols`, `rowHeight`) has the same settings, but there they're just numbers: the widgets aren't converted.

## Arrange visually

You don't have to type numbers: the [visual builder](/tessera/builder/) lets you drag, resize and configure widgets on the real page, and pick layouts and navigation with thumbnails.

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

Below 768 px the grid becomes 4 columns and widgets go one after another in reading order (row by row, left to right), ignoring their columns:

- compact widgets (stat, switch, button) that are 3 columns or narrower and 1 row tall take **half** the width;
- everything else takes the **full** width;
- page sidebars stack below (right) or above (left) the grid.

### Per device

Optional, per widget, to tune the phone and tablet layouts (empty = the same as desktop). A phone is a window under 768 px wide, a tablet 768–1023 px:

| Property | Meaning |
|---|---|
| `hideOn` | `phone` and/or `tablet`: the widget is not shown on those devices (in the editor, pick them in **Phone → Hide on**) |
| `phoneOrder` | its position on phones, counted from 0. A widget without it keeps its reading position; on a tie, the widgets with `phoneOrder` go first |
| `phoneHeight` | rows on phones instead of `height` |

For example, `phoneOrder: 0` brings a widget to the top of a phone, and `phoneHeight: 3` gives a chart more room there. In the [builder](/tessera/builder/) you set them from the Phone and Tablet previews (drag to reorder, corner handle for the rows) and from the inspector, with hidden widgets shown as ghosts.

## Recommended sizes

| Widget | Size |
|---|---|
| stat, switch, slider, button | 3 × 1 |
| gauge | 3 × 3 |
| chart | 6–12 × 3 |

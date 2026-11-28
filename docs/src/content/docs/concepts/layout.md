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

The editor shows the deployed widgets (deploy new widgets first) and picks up layout edits you haven't deployed yet.

## Navigation

On the **app** config node, choose how pages are listed:

- **Tabs**: a horizontal bar at the top. Best for a few pages.
- **Sidebar**: a vertical menu on the left with page icons. Becomes a drawer on phones.

Give each page an **icon** (any [Lucide](https://lucide.dev/icons) name) on the **page** config node.

## Page layouts

Also on the page config node:

| Layout | Use |
|---|---|
| **Grid** | everything on the 12-column grid |
| **Grid + sidebar (left / right)** | a 340 px column next to the grid for controls, alarms or KPIs. It stays in view while you scroll |

Put a widget in the page sidebar by setting its **Region** to *Page sidebar* (or drag it there in the layout editor). Sidebar widgets take the full sidebar width; only their height applies.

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

---
title: Layout
description: How widgets are placed on the page grid.
---

Each page is a **12-column grid**. Every widget has:

| Property | Meaning |
|---|---|
| `width` | columns, 1–12 |
| `height` | rows (1 row = 104 px) |
| `order` | position on the page, ascending |

Widgets flow left to right, top to bottom, in `order`.

## Mobile

Below 768 px the grid becomes 4 columns:

- compact widgets (stat, switch, button) that are 3 columns or narrower and 1 row tall take **half** the width;
- everything else takes the **full** width.

You don't need to design a separate mobile layout.

## Recommended sizes

| Widget | Size |
|---|---|
| stat, switch, slider, button | 3 × 1 |
| gauge | 3 × 3 |
| chart | 6–12 × 3 |

:::tip[Coming soon]
A visual layout editor in the Node-RED sidebar: drag and resize widgets instead of typing numbers.
:::

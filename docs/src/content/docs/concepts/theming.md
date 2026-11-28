---
title: Theming
description: Dark and light themes, accent colors and design tokens.
---

## Theme and accent

Set them on the **app** config node:

- **Theme**: `dark`, `light` or `system`. Viewers can still toggle from the header; their choice is remembered per browser.
- **Accent**: `teal`, `blue`, `violet` or `amber`.

Try the theme switch at the top of this page: the live demos follow it.

## Design tokens

Everything visual derives from CSS variables. Components never hardcode colors.

| Token | Use |
|---|---|
| `--bg`, `--surface`, `--surface-2`, `--surface-3` | page and tile backgrounds |
| `--line`, `--line-strong` | borders |
| `--fg`, `--muted`, `--faint` | text |
| `--accent`, `--accent-fg`, `--accent-soft` | brand color |
| `--ok`, `--warn`, `--alarm` | status |
| `--series-1` … `--series-6` | chart series |

Custom themes (your own brand colors) are on the roadmap.

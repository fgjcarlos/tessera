---
title: Theming
description: Dark and light themes, accent colors and design tokens.
---

## Theme and accent

Set them on the **app** config node:

- **Theme**: `dark`, `light` or `system`. Viewers can still toggle from the header; their choice is remembered per browser.
- **Accent**: `teal`, `blue`, `violet`, `amber` or any colour (see [Branding](#branding)).

Try the theme switch at the top of this page: the live demos follow it.

## Branding

Also on the **app** config node (the dialog has a colour picker with the four presets as quick picks):

| Field | What it does |
|---|---|
| **Accent** | A preset, or any hex colour (`#rrggbb` or `#rgb`). |
| **Logo**, **Dark logo** | An image URL shown in the top bar and the sidebar, with the title as its alt text. The dark one is used in the dark theme when set. |
| **Title** | The header text and the browser tab title. |
| **Short name** | The short app name, for the home screen once the dashboard is installable as an app. |
| **Custom CSS** | Advanced and **unsupported** (see below). |

**Custom accent.** The server derives the whole accent set from your colour, for dark and light: the colour of text on it (`--accent-fg`), the soft background (`--accent-soft`) and the first chart series. It nudges the lightness (never the hue) so that text on the accent and the accent on every surface (page, tiles, the selected link) reach WCAG AA, 4.5:1. A very light colour is darkened on the light theme and a very dark one lightened on the dark theme, so what you see can differ a little from what you typed; the presets are unchanged. Nothing is computed in the browser, so the dashboard does not get heavier.

**Logos** are a path relative to the dashboard (`/logo.svg`, served from Node-RED's `httpStatic` folder, so it works offline) or an `http(s)` URL. Anything else (`data:`, `javascript:`, `//host/…`) is ignored, with a warning in the Node-RED log.

**Custom CSS** is appended to one stylesheet, `/<path>/brand.css` (same origin, no CDN), loaded after the theme. It can restyle anything with the tokens below, but it is **not supported**: class names and structure may change between versions, so check it after you upgrade. Colors should still come from the tokens (`var(--accent)`), so both themes keep working.

A deploy that changes any of this updates open dashboards without a reload (the stylesheet URL carries a version).

![A dashboard in the dark theme with an orange accent and a logo of four tiles next to the title in the top bar; the switch, slider, chart line and gauge use the orange accent](/tessera/img/theming-branding-dark.jpg)

![The same dashboard in the light theme: the orange accent is darkened so text and controls keep their contrast, and the logo is the one for light backgrounds](/tessera/img/theming-branding-light.jpg)

*A custom accent (`#f76707`), a logo and a dark logo, in both themes. The light theme gets a darker orange, as described above.*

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

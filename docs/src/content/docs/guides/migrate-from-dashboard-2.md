---
title: Migrate from Dashboard 2
description: "Move a @flowfuse/node-red-dashboard (D2) flow to Tessera: what pages, groups, layouts and themes become, a node-by-node equivalence table, the message differences (msg.ui_update → msg.ui), and what has no direct equivalent."
---

[@flowfuse/node-red-dashboard](https://flows.nodered.org/node/@flowfuse/node-red-dashboard) (D2) is a Vue-based dashboard for Node-RED. This guide maps its nodes onto Tessera, names the places where the two differ on purpose, and gives a recipe to move one page at a time.

It assumes you know your D2 flow. If you are new to Tessera, read [Getting started](/tessera/getting-started/) first. Coming from the older `node-red-dashboard` instead? See [Migrate from Dashboard 1](/tessera/guides/migrate-from-dashboard-1/).

## Both can run at once

Tessera is a separate set of nodes with its own path: D2 serves its dashboard at the **Path** of its `ui-base` node (`/dashboard` by default), Tessera at the path of its `tessera-base` (`/tessera` by default). Install Tessera next to D2, build one page, compare it with the D2 page in another browser window, and only then unwire the old nodes. Nothing is shared between them: no state, no theme, no socket.

:::tip[Skip the manual work]
[Convert a Dashboard flow](/tessera/guides/convert-dashboard-flow/) turns an exported D2 flow into Tessera nodes in one command, keeping your wires. This guide still explains what each node becomes and what to fix after.
:::

:::note
Your flow logic does not move. The nodes that read a PLC, compute and decide stay as they are; only the widget nodes at the end of each wire change.
:::

## Three things that change

### 1. Pages, groups and layouts become pages and a grid

In D2 the layout is a tree with four shapes: a widget sits in a group, the group sits in a page, and the page picks a layout (Grid, Fixed, Tabs or Notebook) with responsive breakpoints. In Tessera a widget's node points at a page and carries its own geometry on one grid.

| Dashboard 2 | Tessera |
|---|---|
| `ui-base` (one dashboard) | `tessera-base`, one per path (you can run several dashboards) |
| `ui-page` | [`tessera-page`](/tessera/builder/), with its own URL path, layout and regions. A page hidden by default becomes a page with *Start hidden*, which opens only after a message [shows it](/tessera/guides/screens/#show-and-hide-a-page) |
| `ui-group` | Nothing is required. A [Section](/tessera/components/section/) widget gives a titled frame when you want one; it does not own its widgets |
| Grid, Fixed, Tabs and Notebook layouts | One grid per page. A Tabs page becomes one page per tab, or sections on one page; Fixed and Notebook become a grid you trim in the builder |
| Breakpoints (3 / 6 / 9 / 12 columns by screen width) | A layout per device (desktop, tablet, phone) on the page |
| Group width in page columns, widget width in group columns, height in 48 px rows | `width` and `height` in grid cells (12 columns × 104 px by default) |
| Order inside the group | `col` and `row` (free placement) or `order` (auto-flow) |
| — | `region`: main, sidebar, top band, left, right, second column |
| `ui-theme`, referenced by each page | One appearance per dashboard, in the `tessera-base` settings |

The grid, the regions and per-device behaviour are described in [Layout](/tessera/concepts/layout/). You do not have to compute any of it by hand: open the [visual builder](/tessera/builder/) and drag.

![The builder: the Components palette on the left, the page being edited in the middle with a widget selected, its properties in the inspector on the right, the toolbar floating at the bottom](/tessera/img/builder-overview.jpg)

### 2. A widget can take its value from a tag

Every D2 widget needs a wire. Tessera widgets accept one too, but they can also bind to a **tag** by name: one `tessera-tags` node holds the values your driver reads, and forty status LEDs need no wires at all. See [Tags](/tessera/guides/tags/).

This is also what [alarm rules](/tessera/guides/alarm-rules/) and [tag history](/tessera/guides/tag-history/) read, so it is worth doing while you migrate rather than after.

### 3. One message contract instead of per-node conventions

D2 has a convention per need: `msg.payload` is the value, `msg.ui_update` changes the properties a widget supports, `msg.enabled`, `msg.visible` and `msg.class` work on every widget, `msg.options` feeds a dropdown, `msg.action` overrides a chart's append/replace, `msg.playback` drives the audio player. Tessera has one rule for every widget:

- `msg.payload` is the **value**;
- `msg.ui` changes **any property** at runtime (`{ label: 'Flow', color: 'warning' }`);
- outputs carry `{ payload, topic, _client: { id } }`, and a message addressed with `_client` reaches one browser only and is not stored.

| Dashboard 2 | Tessera |
|---|---|
| `msg.ui_update { label: 'Flow' }` | `msg.ui { label: 'Flow' }` — the same idea, one key every widget accepts |
| `msg.enabled`, `msg.visible` | `msg.ui { disabled: true }` on a control, `msg.ui { visible: false }` on any widget. A hidden widget is only not shown: page [roles](/tessera/guides/users-and-roles/) decide who may see a page |
| `msg.options` (dropdown) | `msg.options` — the same |
| `msg._client.socketId` / `clientId` | `msg._client.id`, taken from an output that browser produced (a button press, a form) |

See [Messages](/tessera/concepts/messages/).

## Node by node

The **Check** column is what usually bites during a migration.

| Dashboard 2 | Tessera | Check |
|---|---|---|
| `ui-text` | [Text](/tessera/components/text/) or [Stat](/tessera/components/stat/) | The value must come from `msg.payload`: a flow/global context or JSONata source is computed in the flow first (the converter keeps those nodes). A `{{msg.payload.x}}` format becomes `{{payload.x}}`; there are no filters. For a number with a unit, thresholds and a sparkline, use Stat |
| `ui-markdown` | [Text](/tessera/components/text/) with Markdown on | Headings and lists carry over. D2 renders sanitised HTML and Mermaid diagrams; Tessera's Markdown escapes HTML and has no Mermaid renderer |
| `ui-button` | [Button](/tessera/components/button/) | The payload is typed in the node, as in D2. Icons are [Lucide](https://lucide.dev/icons) names, not MDI. A **Confirm** text gives an inline Yes/No. There is no emulate-click (an incoming message does not press the button) and no pointerdown/pointerup payloads |
| `ui-button-group`, `ui-radio-group` | [Segmented](/tessera/components/segmented/) | 2–6 options, horizontal or vertical; it emits the picked option's value. Per-option colours and icons do not carry over |
| `ui-switch` | [Switch](/tessera/components/switch/) | It sends `true` / `false`. Custom On/Off values need a `change` node after it, and the same before it when you feed the state back (the converter keeps those nodes). There is no indicator (*decouple*) mode |
| `ui-slider` | [Slider](/tessera/components/slider/) | It outputs when you release or, with **Send** on *while dragging*, up to 5 times per second too: the converter turns D2's *Output: all* into that. Min, max and step carry over |
| `ui-number-input` | [Input](/tessera/components/input/), mode *Number* | Min, max and step are there; the spinner buttons are not. The 300 ms delay and send-on-blur/enter become **on Enter or leaving the field**, or **while typing** |
| `ui-text-input` | [Input](/tessera/components/input/) (text, long text, number, password), [Color](/tessera/components/color/), [Date / time](/tessera/components/datetime/) | Email and tel become text, and a textarea **long text**. A colour goes to Color (`#rrggbb` only), a date or time to Date / time. A week or month has no equivalent (the converter keeps those nodes) |
| `ui-dropdown` | [Dropdown](/tessera/components/dropdown/) | `msg.options` replaces the list, as in D2. **Several options at once** sends an array, but once, when the list closes: D2 sends at each choice unless it is set to send on close. Chips and combobox typing have no equivalent |
| `ui-form` | [Form](/tessera/components/form/) | Fields are text, multiline, number, select (one or several), date, password and toggle, and Submit sends one object keyed by field name, as in D2. A password field has no default value. A multiline field keeps its rows, and a multiselect becomes a select with several options. An email field becomes text (validation lost). A time field keeps the whole form unconverted |
| `ui-table` | [Table](/tessera/components/table/) | An array of row objects replaces; append adds rows (a single object too); `[]` clears. D2's *Unique Key* becomes the [update mode](/tessera/components/table/#update-mode-change-a-row-by-its-key) with that **Row key**. Two things differ: a row that comes again keeps the properties the message does not have (D2 replaced the whole row), and a row without the key is an error (D2 added it). A row click sends the row. Checkbox selection has no equivalent. Tessera adds editable cells, row actions and CSV export |
| `ui-chart` | [Chart](/tessera/components/chart/), [Bar](/tessera/components/bar/), [Pie](/tessera/components/pie/) | One node per chart type. Line and area become Chart (area is drawn as a line); scatter and histogram have no equivalent. Series come from `msg.topic` and `[]` clears, in both; the time window becomes `window` seconds, and the Y axis limits of a line chart its `min` and `max`. Chart takes **one number per point** (`msg.timestamp` optional), not D2's arrays or `{ x, y }` objects: send the points one by one, or bind the chart to [tags](/tessera/guides/tag-history/). Bar and Pie take `{ label: value }`. The eCharts options (`chartOptions`) do not carry over |
| `ui-gauge` | [Gauge](/tessera/components/gauge/), [Stat](/tessera/components/stat/), [Progress](/tessera/components/progress/) | Half and ¾ gauges become Gauge, Tile becomes Stat, Tank and Battery become a vertical Progress. Two colour thresholds (warn, alarm) replace D2's segment list |
| `ui-progress` | [Progress](/tessera/components/progress/) | D2 renders a fixed 0–100 percentage; Tessera's Progress has min, max, decimals, warn/alarm zones and a vertical orientation |
| `ui-notification` | [Notification](/tessera/components/notification/) | Toasts and an OK/Cancel dialog, for everyone or for one browser through `_client`. The dialog answers `ok` or `cancel`; D2's input dialog (*showInput*) that returns typed text has no equivalent. Positions map (`top right` → `top-right`); the display time is seconds |
| `ui-audio` | [Audio](/tessera/components/audio/) | Built-in tones or a sound file your flow serves, and it can sound alarms by itself from an [alarm rules](/tessera/guides/alarm-rules/) node. D2's player waits for `msg.playback` (`play`, `pause`…); Tessera plays on arrival. Text-to-speech has no equivalent. The converter keeps audio nodes marked |
| `ui-file-input` | [File input](/tessera/components/file-input/) | Tessera saves the upload and sends `{ path, size, type, name }`; D2 sends the file content in `msg.payload` with `msg.file`. Accepted extensions and the size limit are node settings (10 MB by default, not D2's 1 MB socket buffer) |
| `ui-template` | [Template](/tessera/components/template/) | Your HTML, CSS and JavaScript (or a Svelte component) in a Shadow DOM, with `send()` and `on('message')`. Vue single-file components must be rewritten. A CSS scope (all pages or one page) becomes **Custom CSS** in the dashboard settings |
| `ui-control` | [`tessera-screens`](/tessera/guides/screens/) | Opens a page and tells which browsers are open. The messages are not the same: see below. The converter keeps the node marked |
| `ui-event` | [`tessera-screens`](/tessera/guides/screens/) | One message when a screen connects, changes page or leaves. The converter keeps the node marked: replace it by hand |
| `ui-link` | — | For a link in the menu there is no widget. Put a Markdown link in a [Text](/tessera/components/text/) widget, or show the page itself in an [Embed](/tessera/components/embed/) |
| `ui-spacer` | — | Leave the cell empty: placement is free |

## What `ui-control` and `ui-event` did, and what to do instead

The [`tessera-screens`](/tessera/guides/screens/) node opens a page on a browser and sends the events of both. The messages are different, so the converter keeps these nodes for you to replace. What D2 offered, and the Tessera answer:

| Dashboard 2 | Tessera |
|---|---|
| Switch the page a browser shows (name, index, `+1` / `-1`) | `msg.payload = { page: '<page-path>' }` to `tessera-screens`, on every screen, on the ones with a name (`msg.screen`) or on one browser (`msg._client`). By path only: no index, no `+1` / `-1` |
| Refresh the current view | Not available. A browser that joins already receives the current values and chart history, so the usual reason to refresh — resending state — does not apply |
| Show or hide pages | `msg.payload = { page: '<page-path>', visible: false }` to `tessera-screens`, one message per page. A hidden page [does not open](/tessera/guides/screens/#show-and-hide-a-page) either, unlike in Dashboard 2, where its address still works. To decide it per user, use [roles](/tessera/guides/users-and-roles/) |
| Enable or disable pages | Not available for a page. `msg.ui { disabled: true }` to each of its controls |
| Show, hide, enable or disable groups and widgets | Per widget: `msg.ui { visible: false }` and, on a control, `msg.ui { disabled: true }`. There is no switch for a group: send it to each of its widgets |
| Open or close a dialog group | A [Notification](/tessera/components/notification/) dialog asks one question; a whole dialog of widgets becomes a page or a [Form](/tessera/components/form/) |
| `connect`, `lost`, `change` and `tab` events; client presence | [`tessera-screens`](/tessera/guides/screens/) sends `connect`, `leave` and `page`. A cut of less than 10 seconds is not reported |
| `$pageview` and `$pageleave` (`ui-event`) | The `connect` and `page` events of `tessera-screens`, with the path of the page shown. The page it left is the one of the event before |
| Custom events from a template | The Template's `send()` is an ordinary output message |
| Address one browser | `msg._client.id`, taken from an output that browser produced or from an event of `tessera-screens`. It is how [notifications](/tessera/components/notification/) reach one screen |
| Navigate to an external URL | An [Embed](/tessera/components/embed/) widget, or a Markdown link in a [Text](/tessera/components/text/) widget |

If your flow switched pages to drive an operator through a sequence, one page whose content changes is usually clearer.

## Migrating one page

To do this for every page at once, run the [converter](/tessera/guides/convert-dashboard-flow/) and go straight to steps 5 and 6. By hand:

1. **Add a `tessera-base`** with its path, theme and navigation, if you do not have one yet. One is enough for the whole dashboard.
2. **Add a `tessera-page`** for the D2 page. Give it the layout that fits the screen it runs on ([Layout](/tessera/concepts/layout/)).
3. **Open the builder** (the *Tessera* tab in the Node-RED sidebar → **Edit layout**) and drag the widgets of that page onto it. A page template gets you most of the way in one drop. **Apply** writes them as nodes in a *Tessera UI* flow.
4. **Wire them** to the same places the D2 nodes were wired, or feed a [`tessera-tags`](/tessera/guides/tags/) node from your driver and bind the widgets by tag.
5. **Fix the contract** where the tables above say so: `msg.ui_update` becomes `msg.ui`, switch values, slider release, chart points one by one, file inputs that send a path instead of the data.
6. **Compare both** side by side (`/dashboard` and `/tessera`), then delete the D2 nodes of that page.

![The Tessera tab in the Node-RED editor sidebar: the dashboard with its pages, each with an Edit layout button, an open-dashboard button and a menu](/tessera/img/editor-sidebar.jpg)

## Theming

D2's `ui-theme` config node becomes settings on the `tessera-base` node, in the builder under **Dashboard settings → Appearance** ([Theming](/tessera/concepts/theming/)):

| Dashboard 2 | Tessera |
|---|---|
| Colours: surface, primary, page and group backgrounds, group outline | **Theme** (dark, light or system) and **Accent** (a preset or a hex colour). Widgets take their colours from the theme tokens; a per-widget colour is a property, not CSS |
| The colour presets | The theme and accent presets, or your own hex accent |
| Density / row height (48, 38 or 32 px) | **Grid** (columns and row height, 104 px by default) and **Density** |
| Page padding, group gap, widget gap | **Gap** (Normal, Tight or None) and the grid |
| Group border radius | **Corner radius** |
| A theme per page | One appearance per dashboard |
| `className` and per-widget CSS | **Custom CSS** in the dashboard settings |
| App icon (favicon and PWA) | **Logo** (and a dark variant) and **Short name** for the installed app |

![The dashboard settings dialog showing the appearance options: theme, accent, logo, font, density, corner radius, card look and gap](/tessera/img/theming-style.jpg)

## What you gain by moving

Things D2 had no answer for, and which are worth planning into the migration rather than bolting on later: [tags](/tessera/guides/tags/) instead of wires, [alarm rules](/tessera/guides/alarm-rules/) with priorities, shelving and escalation, [tag history](/tessera/guides/tag-history/) on disk, [synoptics and equipment](/tessera/guides/synoptic-editor/) for process screens, [users and roles](/tessera/guides/users-and-roles/), and a [visual builder](/tessera/builder/) that writes the nodes for you.

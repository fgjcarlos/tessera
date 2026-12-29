---
title: Migrate from Dashboard 1
description: "Move a node-red-dashboard (D1) flow to Tessera: what tabs, groups and units become, a node-by-node equivalence table, and what has no direct equivalent."
---

[node-red-dashboard](https://flows.nodered.org/node/node-red-dashboard) (D1) has been deprecated since June 2024. This guide maps its 21 nodes onto Tessera, names the places where the two differ on purpose, and gives a recipe to move one tab at a time.

It assumes you know your D1 flow. If you are new to Tessera, read [Getting started](/tessera/getting-started/) first.

## Both can run at once

Tessera is a separate set of nodes with its own path: D1 serves its dashboard at `/ui`, Tessera at the **Path** of its `tessera-base` node (`/tessera` by default). Install Tessera next to `node-red-dashboard`, build one page, compare it with the D1 tab in another browser window, and only then unwire the old nodes. Nothing is shared between them: no state, no theme, no socket.

:::tip[Skip the manual work]
[Convert a Dashboard flow](/tessera/guides/convert-dashboard-flow/) turns an exported D1 flow into Tessera nodes in one command, keeping your wires. This guide still explains what each node becomes and what to fix after.
:::

:::note
Your flow logic does not move. The nodes that read a PLC, compute and decide stay as they are; only the widget nodes at the end of each wire change.
:::

## Three things that change

### 1. Tabs and groups become pages and a grid

In D1 the layout **is** the tree: a widget sits in a group, the group sits in a tab, and the group's width in units decides where things land. In Tessera a widget's node points at a page and carries its own geometry.

| Dashboard 1 | Tessera |
|---|---|
| `ui_base` (one dashboard) | `tessera-base`, one per path (you can run several dashboards) |
| `ui_tab` | `tessera-page`, with its own URL path, layout and regions |
| `ui_group` | Nothing is required. A **Section** widget gives a titled frame when you want one |
| Group width in units, widget size in units | `width` and `height` in grid cells (12 columns × 104 px by default) |
| Order inside the group | `col` and `row` (free placement) or `order` (auto-flow) |
| — | `region`: main, sidebar, top band, left, right, second column |

The grid, the regions and per-device behaviour are described in [Layout](/tessera/concepts/layout/). You do not have to compute any of it by hand: open the [visual builder](/tessera/builder/) and drag.

![The builder: the Components palette on the left, the page being edited in the middle with a widget selected, its properties in the inspector on the right, the toolbar floating at the bottom](/tessera/img/builder-overview.jpg)

### 2. A widget can take its value from a tag

Every D1 widget needs a wire. Tessera widgets accept one too, but they can also bind to a **tag** by name: one `tessera-tags` node holds the values your driver reads, and forty status LEDs need no wires at all. See [Tags](/tessera/guides/tags/).

This is also what [alarm rules](/tessera/guides/alarm-rules/) and [tag history](/tessera/guides/tag-history/) read, so it is worth doing while you migrate rather than after.

### 3. One message contract instead of per-node properties

D1 grew a property per need: `msg.enabled`, `msg.className`, `msg.options`, `msg.highlight`, `msg.timeout`, and `{{topic}}` placeholders in config fields. Tessera has one rule for every widget:

- `msg.payload` is the **value**;
- `msg.ui` changes **any property** at runtime (`{ label: 'Flow', color: 'warning' }`);
- outputs carry `{ payload, topic, _client: { id } }`, and a message addressed with `_client` reaches one browser only.

See [Messages](/tessera/concepts/messages/).

## Node by node

The **Check** column is what usually bites during a migration.

| Dashboard 1 | Tessera | Check |
|---|---|---|
| `ui_base` | [`tessera-base`](/tessera/getting-started/) | Theme, accent, logo, font, density, corner radius, card look, gap, navigation, grid and kiosk live here. There is no "unit size": widgets are sized in grid cells |
| `ui_tab` | [`tessera-page`](/tessera/builder/) | A page has a **Path** (its URL) and an **Order**. A *hidden* tab becomes a page with *Start hidden*, which opens only after a message [shows it](/tessera/guides/screens/#show-and-hide-a-page); there is no *disabled* flag |
| `ui_group` | [Section](/tessera/components/section/) widget, or nothing | A section only frames and titles; it does not own its widgets, and it cannot be collapsed from the flow |
| `ui_spacer` | — | Leave the cell empty: placement is free |
| `ui_link` | — | For a link in the menu there is no widget. Put a Markdown link in a [Text](/tessera/components/text/) widget, or show the page itself in an [Embed](/tessera/components/embed/) (D1's *iframe* option) |
| `ui_button` | [Button](/tessera/components/button/) | The payload is typed in the node, as in D1. Icons are [Lucide](https://lucide.dev/icons) names, not Material or Font Awesome. A **Confirm** text gives an inline Yes/No. There is no pass-through mode |
| `ui_switch` | [Switch](/tessera/components/switch/) | It sends `true` / `false`. Custom On/Off values (`1`/`0`, `"ON"`/`"OFF"`) need a `change` node after it, and the same before it when you feed the state back |
| `ui_slider` | [Slider](/tessera/components/slider/) | It outputs when you release or, with **Send** on *while dragging*, up to 5 times per second too; the converter keeps D1's setting. Horizontal only: a vertical slider has no equivalent (for a level, show a vertical [Progress](/tessera/components/progress/)) |
| `ui_numeric` | [Input](/tessera/components/input/), mode *Number* | Min, max and step are there; the `+` / `−` buttons are not |
| `ui_text_input` | [Input](/tessera/components/input/) (text, long text, number, password) | Modes are text, long text, number and password. A colour goes to [Color](/tessera/components/color/), a date or time to [Date / time](/tessera/components/datetime/). Send **on Enter or leaving the field**, or **while typing**; there is no millisecond delay |
| `ui_date_picker` | [Date / time](/tessera/components/datetime/) | It also does time, date + time and a range. The output is `YYYY-MM-DD` (D1 sends milliseconds); `msg.timestamp` carries the number |
| `ui_colour_picker` | [Color](/tessera/components/color/) | Swatches plus an optional custom picker. The value is always `#rrggbb`: no rgb, hsl, hex8 or transparency |
| `ui_dropdown` | [Dropdown](/tessera/components/dropdown/) | `msg.options` replaces the list, as in D1. **Several options at once** sends an array when the list closes, as D1's *multiple*; the converter keeps it |
| `ui_form` | [Form](/tessera/components/form/) | Fields are text, multiline, number, select, date, password and toggle, and Submit sends one object keyed by field name, as in D1. A multiline field keeps its rows. A password field has no default value |
| `ui_text` | [Text](/tessera/components/text/) or [Stat](/tessera/components/stat/) | A **Format** such as `{{payload.level}} %` replaces the Angular `{{value \| number:1}}` filters; there are no filters and no raw HTML. Markdown is opt-in. For a number with a unit, thresholds and a sparkline, use Stat |
| `ui_gauge` | [Gauge](/tessera/components/gauge/) | Radial only, with warn and alarm zones. *Donut* → a [Pie](/tessera/components/pie/) in donut mode; *Level* (wave) → a vertical [Progress](/tessera/components/progress/); *Compass* has no equivalent |
| `ui_chart` | [Chart](/tessera/components/chart/), [Bar](/tessera/components/bar/), [Pie](/tessera/components/pie/) | One node per chart type instead of one with three modes. Series still come from `msg.topic`, and `[]` still clears. The Y axis minimum and maximum of a line chart become its `min` and `max`. A pre-formatted array (the D1 *Charts.md* format, and the state D1 could store and replay) is not accepted: send the points, or bind the chart to tags |
| `ui_audio` | [Audio](/tessera/components/audio/) | Built-in tones or a sound file your flow serves, and it can sound alarms by itself from an [alarm rules](/tessera/guides/alarm-rules/) node. It does not read text aloud (no TTS) and does not take a wav/mp3 buffer |
| `ui_toast` | [Notification](/tessera/components/notification/) | Toasts and an OK/Cancel dialog, for everyone or for one browser through `_client`. The dialog answers `ok` or `cancel`; the D1 *OK, Cancel and Input* dialog that returns typed text has no equivalent |
| `ui_ui_control` | [`tessera-screens`](/tessera/guides/screens/) | Opens a page and tells which browsers are open. The messages are not the same: see below. The converter keeps the node marked |
| `ui_template` | [Template](/tessera/components/template/) | Your HTML, CSS and JavaScript (or a Svelte component) in a Shadow DOM, with `send()` and `on('message')`. Angular and angular-material markup has to be rewritten. A D1 template *added to the site `<head>`* becomes **Custom CSS** in the dashboard settings |

Widely used contrib nodes, for reference: `node-red-node-ui-table` maps to [Table](/tessera/components/table/), an LED node to [Status](/tessera/components/status/), a level node to [Progress](/tessera/components/progress/). There is no map widget.

## What `ui_ui_control` did, and what to do instead

The [`tessera-screens`](/tessera/guides/screens/) node opens a page on a browser and sends its events. The messages are different, so the converter keeps this node for you to replace. What D1 offered, and the Tessera answer:

| `ui_ui_control` | Tessera |
|---|---|
| Switch the tab a browser shows | `msg.payload = { page: '<page-path>' }` to `tessera-screens`, on every screen, on the ones with a name (`msg.screen`) or on one browser (`msg._client`). By path, not by the name or the number of the tab |
| Refresh the page | Not available |
| Show or hide tabs | `msg.payload = { page: '<page-path>', visible: false }` to `tessera-screens`, one message per page. A hidden page [does not open](/tessera/guides/screens/#show-and-hide-a-page) either, unlike a hidden tab. To decide it per user, use [roles](/tessera/guides/users-and-roles/) |
| Enable or disable tabs | Not available for a page. `msg.ui { disabled: true }` to each of its controls |
| Show, hide, open or close groups | `msg.ui` on a widget, which every widget accepts |
| `connect`, `lost` and `change` events, `socketid` | [`tessera-screens`](/tessera/guides/screens/) sends `connect`, `leave` and `page`, with `msg._client.id` and the name of the screen. There is no `socketip`. A browser that joins already receives the current values and chart history, so the usual reason to watch `connect` — resending state to a new client — does not apply |
| Address one browser | `msg._client.id`, taken from an output that browser produced (a button press, a form) or from an event of `tessera-screens`. It is how [notifications](/tessera/components/notification/) reach one screen |

If your flow switched tabs to drive an operator through a sequence, one page whose content changes is usually clearer.

## Migrating one tab

To do this for every tab at once, run the [converter](/tessera/guides/convert-dashboard-flow/) and go straight to steps 5 and 6. By hand:

1. **Add a `tessera-base`** with its path, theme and navigation, if you do not have one yet. One is enough for the whole dashboard.
2. **Add a `tessera-page`** for the tab. Give it the layout that fits the screen it runs on ([Layout](/tessera/concepts/layout/)).
3. **Open the builder** (the *Tessera* tab in the Node-RED sidebar → **Edit layout**) and drag the widgets of that tab onto the page. A page template gets you most of the way in one drop. **Apply** writes them as nodes in a *Tessera UI* flow.
4. **Wire them** to the same places the D1 nodes were wired, or feed a [`tessera-tags`](/tessera/guides/tags/) node from your driver and bind the widgets by tag.
5. **Fix the contract** where the table above says so: switch values, slider release, date format, colour format.
6. **Compare both** side by side (`/ui` and `/tessera`), then delete the D1 nodes of that tab.

![The Tessera tab in the Node-RED editor sidebar: the dashboard with its pages, each with an Edit layout button, an open-dashboard button and a menu](/tessera/img/editor-sidebar.jpg)

## A complete case

The example **Migrated Dashboard 1** (*Import → Examples → 07 Migration*) is this guide's recipe applied to a whole flow: the classic D1 demo, converted with the [converter](/tessera/guides/convert-dashboard-flow/) and cleaned up in the builder. Download the **before** flow ([d1-demo.json](/tessera/flows/d1-demo.json)), run the converter on it, and compare both side by side. The example's comment and its kept *Tessera converter report* list what changed and what was fixed by hand.

## Theming

D1's *Site* and *Theme* tabs become settings on the `tessera-base` node, in the builder under **Dashboard settings → Appearance** ([Theming](/tessera/concepts/theming/)):

| Dashboard 1 | Tessera |
|---|---|
| Title, logo | **Title**, **Logo** (and a dark variant), **Short name** for the installed app |
| Theme style, base colour | **Theme** (dark, light or system) and **Accent** (a preset or a hex colour) |
| Font | **Font**: humanist, geometric, serif, mono, or your own family and URL |
| Size of a unit, widget spacing | **Grid** (columns and row height) and **Gap** |
| Angular Material colours per widget | Widgets take their colours from the theme tokens; a per-widget colour is a property, not CSS |
| A `ui_template` in the site `<head>` | **Custom CSS** in the dashboard settings |
| Date format (moment.js) | A [Text](/tessera/components/text/) **Format**, or format the value in your flow |

![The dashboard settings dialog showing the appearance options: theme, accent, logo, font, density, corner radius, card look and gap](/tessera/img/theming-style.jpg)

## What you gain by moving

Things D1 had no answer for, and which are worth planning into the migration rather than bolting on later: [tags](/tessera/guides/tags/) instead of wires, [alarm rules](/tessera/guides/alarm-rules/) with priorities, shelving and escalation, [tag history](/tessera/guides/tag-history/) on disk, [synoptics and equipment](/tessera/guides/synoptic-editor/) for process screens, [users and roles](/tessera/guides/users-and-roles/), and a [visual builder](/tessera/builder/) that writes the nodes for you.

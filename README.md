<div align="center">

# Tessera

**Build machine dashboards visually in Node-RED.**

Lay out an operator panel with live data, then wire its widgets as ordinary Node-RED nodes. The same flow can serve a machine touchscreen and a maintenance tablet on the local network.

[Try the live panel](https://fgjcarlos.github.io/tessera/#try-the-panel) · [Install Tessera](https://fgjcarlos.github.io/tessera/getting-started/) · [Watch the visual builder](https://fgjcarlos.github.io/tessera/builder/)

**English** · [Español](https://github.com/fgjcarlos/tessera/blob/main/i18n/README.es.md) · [Português](https://github.com/fgjcarlos/tessera/blob/main/i18n/README.pt.md)

[![CI](https://github.com/fgjcarlos/tessera/actions/workflows/ci.yml/badge.svg)](https://github.com/fgjcarlos/tessera/actions/workflows/ci.yml)
[![License: Apache 2.0](https://img.shields.io/badge/License-Apache_2.0-blue.svg)](https://github.com/fgjcarlos/tessera/blob/main/LICENSE)
[![Node-RED](https://img.shields.io/badge/Node--RED-%E2%89%A54.0-8f0000)](https://nodered.org)

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/fgjcarlos/tessera/main/.github/assets/screenshot-dark.png">
  <img alt="A Tessera dashboard: stats, gauge, real-time chart, switches, slider and button" src="https://raw.githubusercontent.com/fgjcarlos/tessera/main/.github/assets/screenshot-light.png" width="860">
</picture>

</div>

## Why Tessera

- **Build visually.** Drag widgets and page templates onto the real page, resize and configure them; they become nodes in Node-RED, ready to wire.
- **Layouts for real screens.** Seven page layouts with resizable regions, fit-to-screen for HMIs, top bar or sidebar navigation, and a full-screen kiosk mode for wall displays.
- **Looks great out of the box.** Dark and light themes, clean typography and careful spacing. No CSS needed.
- **One message contract.** `msg.payload` sets the value and `msg.ui` changes any property at runtime, the same way in every widget.
- **Values by name.** One `tessera-tags` node holds many PLC values; widgets bind to a tag instead of a wire and show “No data” when a source goes quiet.
- **Alarms on tags.** One `tessera-alarm-rules` node raises and clears alarms from tag values (limit, deadband, delay, priority) and tells your flow about each change, with no wiring.
- **History of tags.** One `tessera-history` node records tag values over time (on change or at an interval) into a built-in store on disk, with retention and a size cap, or into a store an extension package adds.
- **Reconnect a screen.** A browser joining a running dashboard receives the current widget values and chart history held in memory.
- **Small initial download.** The entry JavaScript and CSS stay under a 50 KiB gzip budget. The browser loads the visible widget types first and prefetches other pages’ types when idle. The visual builder loads in edit mode.
- **2,400+ icons** from [Lucide](https://lucide.dev/icons), loaded on demand.

> [!NOTE]
> Tessera is in early development (v0.x). Expect breaking changes until 1.0.

## Install

From your Node-RED user directory (usually `~/.node-red`):

```bash
npm install @fgjcarlos/node-red-tessera
```

Or search for `@fgjcarlos/node-red-tessera` in Node-RED's **Manage palette → Install**. You'll find a **tessera** category in the palette and a demo flow in **Import → Examples**. Don't need every widget? Disable whole groups (charts, data, inputs…) in **Manage palette** to keep the palette tidy ([how](https://fgjcarlos.github.io/tessera/getting-started/#choose-whats-in-your-palette)).

Coming from the deprecated **node-red-dashboard** (D1)? It can stay installed while you move one tab at a time: [Migrate from Dashboard 1](https://fgjcarlos.github.io/tessera/guides/migrate-from-dashboard-1/) maps all 21 of its nodes. Coming from **@flowfuse/node-red-dashboard** (D2)? [Migrate from Dashboard 2](https://fgjcarlos.github.io/tessera/guides/migrate-from-dashboard-2/) maps its nodes and the message differences.

## Quick start

**See it running:** import **Menu → Import → Examples → @fgjcarlos/node-red-tessera → tessera-demo**, deploy and open `http://localhost:1880/tessera`. It simulates a small plant: live values, a chart, controls, a batches table, a production page with notifications and a shift page with bar and pie charts, an alarm list and a template, and a media & forms page with a pre-filled form, an image, a camera and an embedded page (all served by the flow itself, so it works offline).

**Start from scratch:**

1. Drag a **stat** node onto your flow and create a **page** for it from its settings.
2. Wire any number into it, for example an inject node that repeats every second.
3. Deploy and open `http://localhost:1880/tessera`.

Or lay out the dashboard in the [visual builder](#visual-builder) and only wire the data.

## Visual builder

In the Node-RED editor, open the **Tessera** tab in the sidebar and click **Edit layout**. Your dashboard opens with live data: drag widgets or whole page templates from the palette, arrange them, set their properties in the inspector, then **Apply** — new widgets land in a *Tessera UI* flow, one group per page, ready to wire. Everything is a normal, undoable Node-RED edit. [Read the guide →](https://fgjcarlos.github.io/tessera/builder/)

<img alt="The Tessera visual builder: drag a Stat widget from the palette onto the page, rename it in the inspector, change the accent colour in Dashboard settings, then Apply" src="https://raw.githubusercontent.com/fgjcarlos/tessera/main/.github/assets/builder.gif" width="860">

## HMI

Tessera also draws process screens: a live synoptic, equipment cards with their faceplates, alarms and trends, all bound by tag. The animation is the **water treatment** example: click a line, open a pump's faceplate, Stop and Start it. It is one of three complete apps, next to a screenshot of every example, in the [Examples guide](https://fgjcarlos.github.io/tessera/guides/examples/).

<img alt="The water treatment example: a plant overview, a click on Line 1, a pump's faceplate with Stop and Start, and back to the overview" src="https://raw.githubusercontent.com/fgjcarlos/tessera/main/.github/assets/water-treatment.gif" width="860">

## Components

| | |
|---|---|
| [Stat](https://fgjcarlos.github.io/tessera/components/stat/) | Value with unit, thresholds and sparkline |
| [Text](https://fgjcarlos.github.io/tessera/components/text/) | Text or a formatted value, colors by state, optional Markdown |
| [Status](https://fgjcarlos.github.io/tessera/components/status/) | Device state as an LED, pill or tile; blink for alarms |
| [Progress](https://fgjcarlos.github.io/tessera/components/progress/) | Progress bar or vertical tank level, with limits |
| [Gauge](https://fgjcarlos.github.io/tessera/components/gauge/) | Radial gauge with warning and alarm zones |
| [Chart](https://fgjcarlos.github.io/tessera/components/chart/) | Real-time multi-series line chart |
| [Bar chart](https://fgjcarlos.github.io/tessera/components/bar/) | Compare values by category: grouped or stacked, vertical or horizontal |
| [Pie chart](https://fgjcarlos.github.io/tessera/components/pie/) | Parts of a whole, as a donut with the total or a pie |
| [State timeline](https://fgjcarlos.github.io/tessera/components/state-timeline/) | Run, idle, stop and fault over the shift: one row of coloured bands per machine, durations and totals |
| [Table](https://fgjcarlos.github.io/tessera/components/table/) | Rows with sorting, search, badges and row clicks; append mode |
| [Alarm list](https://fgjcarlos.github.io/tessera/components/alarms/) | Active alarms by severity, acknowledge one or all, history |
| [Button](https://fgjcarlos.github.io/tessera/components/button/) | 4 styles × 5 colors × 4 sizes, icons, confirmation |
| [Switch](https://fgjcarlos.github.io/tessera/components/switch/) | On/off toggle, in sync across browsers |
| [Slider](https://fgjcarlos.github.io/tessera/components/slider/) | Numeric input that sends on release |
| [Segmented](https://fgjcarlos.github.io/tessera/components/segmented/) | 2–6 options as a button group (Auto / Manual / Off) |
| [Color](https://fgjcarlos.github.io/tessera/components/color/) | Colour from swatches or a custom picker, sent as `#rrggbb` |
| [Dropdown](https://fgjcarlos.github.io/tessera/components/dropdown/) | Pick a value from a list; search, keyboard, runtime options |
| [Input](https://fgjcarlos.github.io/tessera/components/input/) | Text, number or password field with validation |
| [Form](https://fgjcarlos.github.io/tessera/components/form/) | Several fields sent together, with validation |
| [Date / time](https://fgjcarlos.github.io/tessera/components/datetime/) | Pick a date, a time, both, or a date range |
| [Image](https://fgjcarlos.github.io/tessera/components/image/) | A picture from a URL (refreshed) or sent by the flow |
| [Camera](https://fgjcarlos.github.io/tessera/components/camera/) | MJPEG, HLS or video streams that reconnect by themselves |
| [Embed](https://fgjcarlos.github.io/tessera/components/embed/) | Another web page, in a sandboxed frame |
| [Template](https://fgjcarlos.github.io/tessera/components/template/) | Your own component in HTML, CSS and JavaScript, or Svelte |
| [Notification](https://fgjcarlos.github.io/tessera/components/notification/) | Toasts and confirmation dialogs, for everyone or one browser |

Need something else? Write it in a [Template](https://fgjcarlos.github.io/tessera/components/template/), or ship it as a [widget package](https://fgjcarlos.github.io/tessera/guides/widget-package/) that adds its own node and palette entry. See the [docs](https://fgjcarlos.github.io/tessera) for every property and example.

## For AI agents

The [`@fgjcarlos/tessera-mcp`](https://fgjcarlos.github.io/tessera/guides/ai-agent/) server (in `mcp/`, stdio) lets Claude Code, Claude Desktop or any MCP client create pages and place, configure and wire widgets in your Node-RED, with the builder's placement rules and one checked deploy per change: `claude mcp add tessera --env TESSERA_NODE_RED_URL=http://127.0.0.1:1880 -- npx -y @fgjcarlos/tessera-mcp`. Agents can also use any other Node-RED MCP server: the widgets are regular nodes. Point them to [`llms-full.txt`](https://fgjcarlos.github.io/tessera/llms-full.txt) (the whole documentation as text) and [`catalog.json`](https://fgjcarlos.github.io/tessera/catalog.json) (node types, config keys, defaults, layouts and templates). A running dashboard serves the catalog of the installed version at `/tessera/catalog.json`, without the node groups that are disabled in Manage palette.

## Contributing

Contributions are welcome, from bug reports to new widgets. Read [CONTRIBUTING.md](https://github.com/fgjcarlos/tessera/blob/main/CONTRIBUTING.md) to get started. If you use an AI coding agent, point it to [AGENTS.md](https://github.com/fgjcarlos/tessera/blob/main/AGENTS.md).

[Report a bug](https://github.com/fgjcarlos/tessera/issues/new?template=bug_report.yml) · [Request a feature](https://github.com/fgjcarlos/tessera/issues/new?template=feature_request.yml)

## License

[Apache-2.0](https://github.com/fgjcarlos/tessera/blob/main/LICENSE). Icons by [Lucide](https://lucide.dev) (ISC).

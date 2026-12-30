<div align="center">

# Tessera

**Node-RED dashboards that look like a real HMI.**

Drag, drop, deploy. Every widget is a Node-RED node.

[**Try it in your browser**](https://fgjcarlos.github.io/tessera/#try-the-panel) · [Install](https://fgjcarlos.github.io/tessera/getting-started/) · [Components](#components) · [Examples](https://fgjcarlos.github.io/tessera/guides/examples/) · [Docs](https://fgjcarlos.github.io/tessera/)

**English** · [Español](https://github.com/fgjcarlos/tessera/blob/main/i18n/README.es.md) · [Português](https://github.com/fgjcarlos/tessera/blob/main/i18n/README.pt.md)

[![npm](https://img.shields.io/npm/v/@fgjcarlos/node-red-tessera?color=2dd4bf)](https://www.npmjs.com/package/@fgjcarlos/node-red-tessera)
[![CI](https://github.com/fgjcarlos/tessera/actions/workflows/ci.yml/badge.svg)](https://github.com/fgjcarlos/tessera/actions/workflows/ci.yml)
[![Node-RED](https://img.shields.io/badge/Node--RED-%E2%89%A54.0-8f0000)](https://nodered.org)
[![License: Apache 2.0](https://img.shields.io/badge/License-Apache_2.0-blue.svg)](https://github.com/fgjcarlos/tessera/blob/main/LICENSE)

<img alt="A water treatment plant in Tessera: the operator opens Line 1, its feed pump trips and turns red with an alarm, the operator acknowledges it and goes back to the plant overview" src="https://raw.githubusercontent.com/fgjcarlos/tessera/main/.github/assets/water-treatment.gif" width="860">

</div>

```bash
cd ~/.node-red && npm install @fgjcarlos/node-red-tessera
```

Restart Node-RED and import **Examples → tessera-demo**. Or install it from **Manage palette**, without a terminal.

> [!NOTE]
> Tessera is in early development (v0.x). Expect breaking changes until 1.0. It is a dashboard, not a full SCADA or a validated system: [what Tessera is not](https://fgjcarlos.github.io/tessera/what-tessera-is-not/).

## Build it by dragging, on live data

Open the **Tessera** tab in the Node-RED sidebar and click **Edit layout**. Drag a widget, or a PLC tag straight from the list, onto your real page. Rename it, change the accent colour, press **Apply & deploy**: it is live, and it is a normal node in your flow that you can wire, group and undo. [See the visual builder →](https://fgjcarlos.github.io/tessera/builder/)

<img alt="The Tessera visual builder: drag the tag Tank/Level onto the page, rename the new widget, change the accent colour, Apply and deploy, and the widget shows its live value" src="https://raw.githubusercontent.com/fgjcarlos/tessera/main/.github/assets/builder.gif" width="860">

## Draw your plant, not only cards

- **Live synoptics.** Tanks fill, pumps turn, pipes flow. Use the symbol library or [import your own SVG](https://fgjcarlos.github.io/tessera/guides/svg-import/).
- **Equipment cards with faceplates.** A pump, valve or tank with its signals, limits, trend, Start and Stop.
- **Ten equal tanks, one page.** [Build it once](https://fgjcarlos.github.io/tessera/guides/identical-machines/) and each tank gets its own, with its tags, values and alarms.
- **Alarms from your tags.** Limits, deadband, delay and priority in [one node](https://fgjcarlos.github.io/tessera/guides/alarm-rules/), with an alarm list to acknowledge and shelve, and [the figures](https://fgjcarlos.github.io/tessera/guides/alarm-figures/) that say which ones ring too often.
- **History on disk.** [Record tags](https://fgjcarlos.github.io/tessera/guides/tag-history/) and chart them, with limit lines, two axes and zoom, and no database to set up.
- **What happened during the shift.** [Replay it](https://fgjcarlos.github.io/tessera/guides/shift-replay/) on the synoptic and the charts, or get it [as a PDF](https://fgjcarlos.github.io/tessera/guides/shift-report/) when it ends.

Three complete apps come with the package, ready to import:

<table>
  <tr>
    <td width="33%" valign="top"><a href="https://fgjcarlos.github.io/tessera/guides/examples/#water-treatment"><img alt="Water treatment" src="https://raw.githubusercontent.com/fgjcarlos/tessera/main/docs/public/img/examples/water-treatment.jpg"></a><br><b>Water treatment</b><br>Two lines, pumps, filters and trips</td>
    <td width="33%" valign="top"><a href="https://fgjcarlos.github.io/tessera/guides/examples/#aquaculture-ras-farm"><img alt="Aquaculture RAS farm" src="https://raw.githubusercontent.com/fgjcarlos/tessera/main/docs/public/img/examples/aquaculture-ras-farm.jpg"></a><br><b>Aquaculture RAS farm</b><br>Tanks, oxygen and feeding</td>
    <td width="33%" valign="top"><a href="https://fgjcarlos.github.io/tessera/guides/examples/#packaging-line"><img alt="Packaging line" src="https://raw.githubusercontent.com/fgjcarlos/tessera/main/docs/public/img/examples/packaging-line.jpg"></a><br><b>Packaging line</b><br>OEE, stops and their reasons</td>
  </tr>
</table>

[See all the examples →](https://fgjcarlos.github.io/tessera/guides/examples/)

## Bring your Dashboard 1 or 2 with you

**node-red-dashboard** is no longer maintained. One command turns your exported flow into the same flow with Tessera nodes. Your logic and your wires stay as they were, and a report lists anything it could not convert.

```bash
npx --package @fgjcarlos/node-red-tessera tessera-flows-convert flows.json --out tessera-flows.json --report report.md
```

<img alt="The same demo flow side by side: on the left in Dashboard 1, on the right in Tessera" src="https://raw.githubusercontent.com/fgjcarlos/tessera/main/docs/public/img/home/migration.jpg" width="860">

<sub>The Dashboard 1 demo, converted and then arranged in the builder. Both run the same simulated plant.</sub>

[Convert a flow](https://fgjcarlos.github.io/tessera/guides/convert-dashboard-flow/) · [Migrate from Dashboard 1](https://fgjcarlos.github.io/tessera/guides/migrate-from-dashboard-1/) · [Migrate from Dashboard 2](https://fgjcarlos.github.io/tessera/guides/migrate-from-dashboard-2/)

## One flow, every screen, no cloud

The wall display, the maintenance tablet and your phone open the same address on your network. Dark and light themes, kiosk mode and phone and tablet layouts are included. Nothing is loaded from the internet, and the page starts with less than 50 KB of code.

<img alt="The water treatment example on a wall screen, a tablet in the light theme and a phone" src="https://raw.githubusercontent.com/fgjcarlos/tessera/main/docs/public/img/home/devices.jpg" width="860">

## Components

| | |
|---|---|
| **Indicators** | [Stat](https://fgjcarlos.github.io/tessera/components/stat/) · [Text](https://fgjcarlos.github.io/tessera/components/text/) · [Status](https://fgjcarlos.github.io/tessera/components/status/) · [Progress](https://fgjcarlos.github.io/tessera/components/progress/) · [Gauge](https://fgjcarlos.github.io/tessera/components/gauge/) |
| **Charts** | [Chart](https://fgjcarlos.github.io/tessera/components/chart/) · [Bar chart](https://fgjcarlos.github.io/tessera/components/bar/) · [Pie chart](https://fgjcarlos.github.io/tessera/components/pie/) · [State timeline](https://fgjcarlos.github.io/tessera/components/state-timeline/) |
| **HMI** | [Synoptic](https://fgjcarlos.github.io/tessera/components/synoptic/) · [Equipment](https://fgjcarlos.github.io/tessera/components/equipment/) · [Symbols](https://fgjcarlos.github.io/tessera/components/symbols/) |
| **Data** | [Table](https://fgjcarlos.github.io/tessera/components/table/) · [Alarm list](https://fgjcarlos.github.io/tessera/components/alarms/) |
| **Controls** | [Button](https://fgjcarlos.github.io/tessera/components/button/) · [Switch](https://fgjcarlos.github.io/tessera/components/switch/) · [Slider](https://fgjcarlos.github.io/tessera/components/slider/) · [Segmented](https://fgjcarlos.github.io/tessera/components/segmented/) · [Color](https://fgjcarlos.github.io/tessera/components/color/) |
| **Inputs** | [Dropdown](https://fgjcarlos.github.io/tessera/components/dropdown/) · [Input](https://fgjcarlos.github.io/tessera/components/input/) · [Date / time](https://fgjcarlos.github.io/tessera/components/datetime/) · [File upload](https://fgjcarlos.github.io/tessera/components/file-input/) · [Form](https://fgjcarlos.github.io/tessera/components/form/) |
| **Media** | [Image](https://fgjcarlos.github.io/tessera/components/image/) · [Camera](https://fgjcarlos.github.io/tessera/components/camera/) · [Embed](https://fgjcarlos.github.io/tessera/components/embed/) |
| **Feedback** | [Notification](https://fgjcarlos.github.io/tessera/components/notification/) · [Audio](https://fgjcarlos.github.io/tessera/components/audio/) |
| **Layout and custom** | [Section](https://fgjcarlos.github.io/tessera/components/section/) · [Template](https://fgjcarlos.github.io/tessera/components/template/) |

Every one speaks the same way: `msg.payload` sets the value, `msg.ui` changes any property. Missing something? Write it in a [Template](https://fgjcarlos.github.io/tessera/components/template/), or ship it as a [widget package](https://fgjcarlos.github.io/tessera/guides/widget-package/).

## Your first widget

1. Drag a **stat** node onto your flow and create a **page** for it from its settings.
2. Wire any number into it, for example an inject node that repeats every second.
3. Deploy and open `http://localhost:1880/tessera`.

[Getting started →](https://fgjcarlos.github.io/tessera/getting-started/)

## For AI agents

The [`@fgjcarlos/tessera-mcp`](https://fgjcarlos.github.io/tessera/guides/ai-agent/) server lets Claude Code, Claude Desktop or any MCP client build pages in your Node-RED:

```bash
claude mcp add tessera --env TESSERA_NODE_RED_URL=http://127.0.0.1:1880 -- npx -y @fgjcarlos/tessera-mcp
```

For any other agent: [`llms-full.txt`](https://fgjcarlos.github.io/tessera/llms-full.txt) (all the docs as text) and [`catalog.json`](https://fgjcarlos.github.io/tessera/catalog.json) (every node, key and default; your dashboard serves its own at `/tessera/catalog.json`).

## Contributing

Bug reports, ideas and new widgets are welcome: start with [CONTRIBUTING.md](https://github.com/fgjcarlos/tessera/blob/main/CONTRIBUTING.md), and point AI coding agents to [AGENTS.md](https://github.com/fgjcarlos/tessera/blob/main/AGENTS.md). If Tessera is useful to you, a star helps other people find it.

[Report a bug](https://github.com/fgjcarlos/tessera/issues/new?template=bug_report.yml) · [Request a feature](https://github.com/fgjcarlos/tessera/issues/new?template=feature_request.yml)

## License

[Apache-2.0](https://github.com/fgjcarlos/tessera/blob/main/LICENSE). Icons by [Lucide](https://lucide.dev) (ISC).

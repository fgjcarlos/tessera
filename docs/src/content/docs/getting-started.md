---
title: Getting started
description: Install Tessera and build your first dashboard in five minutes.
---

## Install

From your Node-RED user directory (usually `~/.node-red`):

```bash
npm install @fgjcarlos/node-red-tessera
```

Restart Node-RED. A new **tessera** category appears in the palette.

:::note
Tessera is in early development (v0.x). Expect breaking changes until 1.0.
:::

## Try the demo

In Node-RED open **Menu → Import → Examples → @fgjcarlos/node-red-tessera → tessera-demo**, deploy, and open **http://localhost:1880/tessera**. It simulates a small plant: live values, a chart, controls, a batches table, a production page (text, status, progress, dropdown, inputs and notifications) and a shift page (date range, bar and pie charts, an alarm list and a template) and a media & forms page (a pre-filled form, an image, a camera and an embedded page, all served by the flow itself, so it works offline).

Smaller examples, one per feature, are in the same menu: see [Examples](/tessera/guides/examples/).

## Install on a tablet

A dashboard can be added to the home screen of a tablet or wall screen and opened full screen, without the browser's address bar. Open `http://<host>:1880/tessera` (your dashboard path) in the device's browser, then:

- **Android (Chrome, Edge):** menu → **Install app** (or **Add to Home screen**).
- **iPad / iPhone (Safari):** **Share → Add to Home Screen**.

The app name is the dashboard's title (the **Short name** of the app node, when set, is the home-screen label) and the status bar takes its accent colour.

:::caution
Chrome and Edge only offer **Install app** over **HTTPS** or on `localhost`: on a plain-HTTP address of your plant network they show no install prompt (Safari on iOS and iPadOS does not have this limit). Serve Node-RED over HTTPS (`https` in `settings.js`, or a reverse proxy) to install on Android.
:::

Installing needs no service worker, so there is nothing to cache yet: with Node-RED stopped, the installed app shows the browser's error page. Offline support is a later step (#233).

## Your first dashboard

1. Drag a **stat** node onto the workspace and open it.
2. Next to **Page**, click the pencil to create a page. Inside it, create the **app** (title, theme, accent).
3. Wire an **inject** node (repeat every second, payload `$random() * 100` as JSONata) into the stat.
4. Deploy and open **http://localhost:1880/tessera**.

The value updates live. Open the page in a second browser: both stay in sync.

By default those values live in memory, so a Node-RED restart or a full deploy empties the page until new messages arrive. To keep them, set `contextStorage: { default: { module: 'localfilesystem' } }` in your `settings.js`: widgets then come back with the values they had, unless you set **Keep last value after restart** to *Don't keep* (input widgets start that way). See [Keeping values across restarts](/tessera/concepts/messages/#keeping-values-across-restarts).

## Build visually

Instead of configuring widgets one by one, open the [visual builder](/tessera/builder/): in the Node-RED editor, **Tessera** tab in the right sidebar → **Edit layout**. Drag widgets or a whole page template onto the page, arrange them, set their properties, then **Apply**: the new widgets appear as nodes in a **Tessera UI** flow, ready to wire.

## Add controls

Input widgets (**button**, **switch**, **slider**, **dropdown**, **input**, **date / time**, **form**, **table** row clicks, **bar**/**pie** clicks and **alarm list** acknowledgements) send a message when someone uses them:

```json
{ "payload": true, "topic": "pump", "_client": { "id": "c3-lq0z1" } }
```

Wire them into your logic, and wire your logic back into any widget to display results.

## Choose what's in your palette

Tessera's nodes come in groups, one per category. In Node-RED open **Menu → Manage palette → Nodes**, find `@fgjcarlos/node-red-tessera`, and disable the groups you don't use: their nodes leave the Node-RED palette and the builder's palette.

| Group | Nodes |
|---|---|
| `tessera` (always on) | base, page, notification, section |
| `tessera-indicators` | stat, text, status, progress, gauge |
| `tessera-charts` | chart, bar, pie |
| `tessera-data` | table, alarm list |
| `tessera-controls` | button, switch, slider |
| `tessera-inputs` | dropdown, input, date / time, form |
| `tessera-media` | image, camera, embed |
| `tessera-advanced` | template |

Turning a group off doesn't make your dashboards smaller or faster: a browser only ever downloads the widgets its pages use. It just keeps the palette tidy.

- Node-RED won't disable a group while its nodes are in your flows (the button shows **in use**). Delete those nodes and deploy first.
- Templates that need a disabled widget are hidden in the builder. The tessera-demo example uses every group.

:::caution
If you import or deploy a flow that uses a node from a disabled group, Node-RED stops **every** flow, not just Tessera's, and logs `Waiting for missing types to be registered`. To recover, enable the group again in **Manage palette**: the flows start right away, no restart needed.
:::

## Next steps

- [Messages](/tessera/concepts/messages/): the full `msg.payload` / `msg.ui` contract.
- [Layout](/tessera/concepts/layout/): sizing widgets on the grid (12 columns by default).
- [Examples](/tessera/guides/examples/): importable flows, one per feature.
- [Components](/tessera/components/stat/): every widget with live examples.
- [Install on a tablet](#install-on-a-tablet): add the dashboard to a home screen and open it full screen.
- [Choose what's in your palette](#choose-whats-in-your-palette): disable the groups of nodes you don't use.

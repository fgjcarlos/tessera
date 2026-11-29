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

In Node-RED open **Menu → Import → Examples → @fgjcarlos/node-red-tessera → tessera-demo**, deploy, and open **http://localhost:1880/tessera**. It simulates a small plant: live values, a chart, controls, a batches table and a production page (text, status, progress, dropdown, inputs and notifications).

## Your first dashboard

1. Drag a **stat** node onto the workspace and open it.
2. Next to **Page**, click the pencil to create a page. Inside it, create the **app** (title, theme, accent).
3. Wire an **inject** node (repeat every second, payload `$random() * 100` as JSONata) into the stat.
4. Deploy and open **http://localhost:1880/tessera**.

The value updates live. Open the page in a second browser: both stay in sync.

## Build visually

Instead of configuring widgets one by one, open the [visual builder](/tessera/builder/): in the Node-RED editor, **Tessera** tab in the right sidebar → **Edit layout**. Drag widgets or a whole page template onto the page, arrange them, set their properties, then **Apply**: the new widgets appear as nodes in a **Tessera UI** flow, ready to wire.

## Add controls

Input widgets (**button**, **switch**, **slider**, **dropdown**, **input**, and **table** row clicks) send a message when someone uses them:

```json
{ "payload": true, "topic": "pump", "_client": { "id": "c3-lq0z1" } }
```

Wire them into your logic, and wire your logic back into any widget to display results.

## Next steps

- [Messages](/tessera/concepts/messages/): the full `msg.payload` / `msg.ui` contract.
- [Layout](/tessera/concepts/layout/): sizing widgets on the 12-column grid.
- [Components](/tessera/components/stat/): every widget with live examples.

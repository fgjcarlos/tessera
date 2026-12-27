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

## Offline

The dashboard registers a small service worker that keeps **the app shell** (the page, its entry JavaScript and CSS, the manifest and the icons) in the browser. With Node-RED stopped, restarting or unreachable, opening the dashboard (in the browser or the installed app) shows that shell with the **Reconnecting** status instead of the browser's error page, and it goes live again by itself when Node-RED is back, with no reload.

- **Not cached:** anything with data (the WebSocket, widget values, charts, `catalog.json`), uploaded media, symbols, widget icons, the brand stylesheet, extensions, the widget components loaded lazily and everything from another origin. Offline you see the frame of the dashboard, not its pages or values: they arrive from Node-RED on reconnect.
- **Always fresh when online:** the page is fetched from the server first and the cache is only the fallback, so an upgrade or a redeploy is picked up on the next open. The saved shell is also shown when the server answers with an error, including a 404 while Node-RED is still starting, or takes more than about 3 seconds to answer (an unreachable host, a dropped VPN); a late answer still refreshes the cache. The first visit, with nothing saved, simply waits for the server. Each build of Tessera has its own cache; the previous one is deleted when the new worker activates.
- **HTTPS or `localhost` required:** browsers only run service workers there. On a plain-HTTP address of your plant network no worker is registered, nothing is cached and nothing is logged: the dashboard works as always, and with the server down the browser shows its own error page.

### Upgrades

A screen nobody touches keeps running the version of the dashboard it loaded. When the server is upgraded and the page reconnects, the runtime tells it which build it serves and, if that is not the one the page is running, the page **reloads itself**, with or without a service worker. It happens at most once every 10 minutes per tab, never in the builder (`?edit`) and never on a Vite dev server. If the reload cannot happen (the browser blocks `sessionStorage`, or a second upgrade lands inside the 10 minutes) nothing is shown: the dashboard keeps running and a manual reload updates it. A tab that was already open when you upgrade to the first version with this feature does not know about it: reload it once by hand.

### Connection indicator

The status next to the title (**Live**, **Connecting**, **Reconnecting**) follows the real link. When the connection closes cleanly (Node-RED stops or restarts) **Reconnecting** appears at once. When the network just disappears (Wi-Fi off, a cable pulled, a tablet out of range), the browser does not notice by itself, so the runtime sends a small heartbeat (10 bytes) to every browser every 5 seconds and the dashboard shows **Reconnecting** after **15 seconds** without anything from the server. It then drops that connection and reconnects on its own, with the current values, when the network is back; a cut shorter than that shows nothing. A tab that was hidden or asleep gets a fresh 15 seconds when you come back to it. The reply to a page switch is a single large message, so it gets 30 seconds; on a link slower than about 10 KB/s a page switch can still cost one reconnect (it recovers by itself). The runtime, for its part, frees a browser that stays silent for 30 seconds (one that is still receiving data does not count as silent). A tab opened before upgrading to the first version with this feature does not watch the connection: reload it once.

### Compression

Scripts, styles and data travel compressed. On the live connection only messages of 1 KB or more are: what a page needs when it opens or when you switch to it (a page with many charts goes from about 270 KB to 75 KB). Live values are too small to gain anything and go as they are. On a server short of CPU with many screens on a fast network, or behind a proxy that has trouble with compressed WebSockets, turn it off for the live connection in Node-RED's `settings.js` and restart Node-RED:

```js
tessera: { compress: false },
```

## Your first dashboard

1. Drag a **stat** node onto the workspace and open it.
2. Next to **Page**, click the pencil to create a page. Inside it, create the **app** (title, theme, accent).
3. Wire an **inject** node (repeat every second, payload `$random() * 100` as JSONata) into the stat.
4. Deploy and open **http://localhost:1880/tessera**.

The value updates live. Open the page in a second browser: both stay in sync.

By default those values live in memory, so a Node-RED restart or a full deploy empties the page until new messages arrive. To keep them, set `contextStorage: { default: { module: 'localfilesystem' } }` in your `settings.js`: widgets then come back with the values they had, unless you set **Keep last value after restart** to *Don't keep* (input widgets start that way). See [Keeping values across restarts](/tessera/concepts/messages/#keeping-values-across-restarts).

## Several dashboards

One Node-RED can serve more than one dashboard (the plant floor and the lab, say). **The path is the dashboard**: give each **app** (`tessera-base`) its own path (`/tessera`, `/lab`…) and each one is served at `/<path>` over its own WebSocket at `/<path>/ws`.

- A **page** belongs to the app chosen in its *App* field and a widget to the app of its page. A browser sees only the pages and widgets of the dashboard it opened, and a value or a button press never crosses to another dashboard.
- **Apps on the same path share one dashboard**: the pages of all of them are shown together (this is how the [examples](/tessera/guides/examples/) combine, each with its own app on `/tessera`). The dashboard's settings (title, theme, navigation, grid, branding, *Keep last value* default) are those of the **first** app the runtime starts; when that one is removed, the next one on the path takes over. The app's dialog and the *shared path* badge in the Tessera sidebar tell you when a path is shared and whose settings apply.
- The [builder](/tessera/builder/) edits the dashboard whose page you opened with **Edit layout**: it lists the pages and widgets of that path and adds new pages to the app it was opened from.
- Tags, the history, alarm rules and the media library are shared by every dashboard, and so are notifications: a `tessera-notification` reaches all of them. A [`tessera-screens`](/tessera/guides/screens/) node hears of the screens of all of them, and opens pages on them.
- Removing the last app of a path (and deploying) takes its dashboard away: the address answers *404* and its open browsers get no more updates.

Nothing changes with a single app, or with several apps on one path: they are served as before.

## Build visually

Instead of configuring widgets one by one, open the [visual builder](/tessera/builder/): in the Node-RED editor, **Tessera** tab in the right sidebar → **Edit layout**. Drag widgets or a whole page template onto the page, arrange them, set their properties, then **Apply**: the new widgets appear as nodes in a **Tessera UI** flow, ready to wire.

## Add controls

Input widgets (**button**, **switch**, **slider**, **segmented**, **color**, **dropdown**, **input**, **date / time**, **form**, **table** row clicks, **bar**/**pie** clicks and **alarm list** acknowledgements) send a message when someone uses them:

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
| `tessera-controls` | button, switch, slider, segmented, color |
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
- [Several dashboards](#several-dashboards): one app per dashboard, each at its own path.
- [Examples](/tessera/guides/examples/): importable flows, one per feature.
- [Components](/tessera/components/stat/): every widget with live examples.
- [Install on a tablet](#install-on-a-tablet): add the dashboard to a home screen and open it full screen.
- [Choose what's in your palette](#choose-whats-in-your-palette): disable the groups of nodes you don't use.

---
title: Panel doctor
description: "One button in the Node-RED editor that lists what is wrong with your dashboards (widgets nobody feeds, events that go nowhere, stale tags, full charts, slow browsers, an old bundle) and how to fix each one."
---

The **Panel doctor** lists what is wrong with your dashboards in one place. Each finding says what it is, how to fix it and links to the widget or page.

## Open it

In the Node-RED editor, open the **Tessera** tab of the sidebar and click **Panel doctor…** next to **Audit log…**. A panel lists the findings grouped by dashboard. **Show widget** closes the panel and reveals the node on its flow; **Open page** opens the page's settings. When nothing is wrong it says *Nothing wrong found.*

The editor checks run over the flow as it is in the editor, **including changes you have not deployed**. The others come from the running dashboards, so they reflect the **deployed** flow: when there are undeployed changes the panel says so. Deploy and open it again to see them.

Only editor users who may read the flows (`flows.read`) can run the runtime checks: with `adminAuth`, a user without that permission gets a message saying so, and an expired session asks you to sign in again. The editor checks are still shown.

## What each check means

| Finding | Meaning | How to fix it |
|---|---|---|
| **Shows nothing until a message or a tag arrives** | The widget has no **Tag** and nothing is wired to its input. Widgets that bind no value of their own (button, section, notification, audio, file input, synoptic, equipment) are not checked. | Set its **Tag** in its settings, or wire a node to its input. |
| **Sends its events nowhere** | The widget has an output (a button, switch, slider, form…) and nothing is wired to it. | Wire its output to the node that should act on it. Ignore it if you only want the widget to show a value. |
| **Tag has not received a value** (`tag-stale`) | A tag bound to a widget never got a value or has not been updated within its *stale timeout*. One finding per widget bound to it. | Check the node or device that writes the tag, and its name (see [Tags](/tessera/guides/tags/)). |
| **Commands with roles in this diagram** (`command-roles`) | A synoptic has commands with [roles](/tessera/guides/users-and-roles/#roles-on-controls-and-commands): only a user with one of the roles of a command can send it. | Nothing to do if you set them on purpose. Tessera did not check them before version 0.20: look at the **Roles** of each command in the synoptic editor. |
| **Chart is full** (`chart-full`) | The chart stores as many points as its **Max points**, so the oldest are being dropped. | Raise *Max points*, or shorten the window. |
| **State timeline is full** (`timeline-full`) | The state timeline stores as many changes as its **Max changes**, so the oldest are being dropped (the current state of each series is always kept). | Raise *Max changes*, shorten the window, or send a state only when it changes. |
| **Slow repaint** (`slow-repaint`) | A connected browser takes more than 250 ms (p95) to paint an update. | Show fewer widgets per page, lower the chart point count or the update rate, or use a faster device. |
| **Old build** (`old-build`) | A connected browser runs another version of the dashboard than the one Node-RED serves now (it was open during an upgrade). | Reload that browser. |

Repaint latency and the bundle version are **reported by each connected browser** (a `diag` message, about 10 seconds after it connects and then once a minute), so those two findings name a browser, and only browsers that are connected and have painted something appear. Browsers from before this feature report nothing and produce no finding.

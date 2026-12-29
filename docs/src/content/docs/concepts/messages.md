---
title: Messages
description: The message contract shared by every Tessera widget.
---

Every widget understands the same three things. Learn them once, use them everywhere.

## `msg.payload`: the value

Sending a message with a `payload` sets the widget's value:

| Widget | Payload |
|---|---|
| stat, gauge | number (or text, for stat) |
| switch | boolean (`true`/`false`, `"on"`, `1`…) |
| slider | number |
| chart | number, appended to the series named by `msg.topic`. `[]` clears the chart |

The runtime **stores the last value**, so browsers that open the page later see it straight away.

A value can also reach a widget by name instead of by wire: set the widget's `tag` and the runtime feeds it through this same `msg.payload` path. See [Tags](/tessera/guides/tags/).

## `msg.ui`: properties at runtime

Any property you can set in the editor can be changed from a flow:

```js
// disable a button and relabel it while the pump is off
return { ui: { disabled: true, label: 'Pump stopped' } };
```

Common properties: `label`, `disabled`, `visible`, `unit`, `min`, `max`, `variant`.

`visible: false` hides any widget, and `true` shows it again. In a region that places widgets on its own the ones after it move up; a widget with a fixed cell leaves it empty. It is not a security measure: the browser still gets the data. A whole page is hidden with a message to the [screens](/tessera/guides/screens/#show-and-hide-a-page) node. To keep a page from someone, use [roles](/tessera/guides/users-and-roles/).

A message may carry `ui`, `payload` or both.

## Output messages

Input widgets emit when a user interacts:

```json
{
  "payload": 24.5,
  "topic": "setpoint",
  "_client": { "id": "c3-lq0z1" }
}
```

`topic` comes from the node configuration. `_client.id` identifies the browser that triggered the event.

When the dashboard has [authentication in front of it](/tessera/guides/users-and-roles/), `_client` also carries the user: `{ "id": "c3-lq0z1", "user": { "name": "ana", "roles": ["operator"] } }`. Without authentication it is exactly `{ id }`.

A screen opened with a [name in its address](/tessera/guides/screens/) also carries it, as `_client.screen`: `{ "id": "c3-lq0z1", "screen": "wall-1" }`.

On a [page with instances](/tessera/guides/identical-machines/) the message also says which machine it comes from, as `instance`: `"tank-1"`. A message **to** a widget of that page with `msg.instance` reaches that machine only.

## Replying to one browser

If a message sent **to** a widget carries `_client.id`, it is delivered **only to that browser** and is not stored.
That makes per-user feedback trivial: keep `_client` on the message as it flows through your logic.

## What a browser receives

A browser gets the **definition** of every widget (type, page, geometry, properties: about 300 bytes each) but the **values** only of the page it is showing. Opening the dashboard sends that page's values, an update (`msg.payload`, a chart point, a Stat sample) is delivered only to the browsers showing its page, and switching page fetches the new page's current values: tiles show their skeleton for a moment and then the value as it is now, never the one from your last visit. A browser that reconnects asks for the page it is on. `msg.ui` changes, notifications and `_client` messages are not tied to a page.

For a dashboard of a few dozen tiles this changes little (the widget definitions are most of its first message). It matters with **many charts**: a 6-page dashboard with 18 charts of 2000 points sent 1.5 MB to every browser on load, a deploy and every reconnect, and now sends 280 KB. Idle traffic drops by the share of widgets that sit on other pages. The visual builder (`?edit`) keeps receiving everything.

## Keeping values across restarts

The last value is stored in the Node-RED **context store** of the widget's node, so it follows the `contextStorage` setting in your `settings.js`:

| `contextStorage` | After a Node-RED restart or a full deploy |
|---|---|
| the default (`memory`) | every page starts empty until new messages arrive |
| `localfilesystem` | every page shows the values it had before |

The option **Keep last value after restart** on each widget picks *Default (dashboard)*, *Keep* or *Don't keep*. The dashboard default is a checkbox on the base node (`tessera-base`), on out of the box; input widgets (form, input, date / time, dropdown) default to *Don't keep*, because what someone typed is not a plant reading.

Large state, chart points and alarm lists above all, is written at most every few seconds, and a pending write is flushed when you deploy or stop Node-RED, so a fast feed does not keep the disk busy.

Only the value that arrived as `msg.payload` persists: a `msg.ui` change is not saved, and a message with `_client.id` is never stored. Turning persistence off stops writing but does not clear what was stored: turn it back on and the last saved value comes back. Deleting the widget deletes its stored value; disabling it does not. A stored value that does not have the shape the widget writes is ignored, with a warning in the log.

---
title: Screens
description: "Know from the flow which browsers have the dashboard open and change the page they show: the tessera-screens node, how to name a wall display in its address, its connect, page and leave events, the message that opens a page, and the one that shows or hides a page for everybody."
---

A plant has a display on a wall, a tablet on a machine and a few browsers in the office. The `tessera-screens` node tells your flow **which of them are open and what each one shows**: it sends a message when a screen connects, when it changes page and when it leaves. And a message to the node **opens a page** on the screens you choose: an alarm is raised, and the display on the wall shows that machine. It can also [**hide a page**](#show-and-hide-a-page) that is not needed now.

```
[your flow: open this page on wall-1] ──► [tessera-screens] ──► [your flow: a list, a greeting, an alarm when the display is off…]
```

One node is enough: it works with the screens of every dashboard in that Node-RED.

The package ships the example **Open screens** (*Import → Examples → 03 Layout and design*, then open `/tessera/?screen=wall-1#/l-screens`).

## Give a screen a name

Put the name in the address the display opens:

```
http://<your-node-red>/tessera/?screen=wall-1#/line-2
```

`screen` goes **before** the `#`. A name has up to 64 characters. It combines with the other options of the address, such as `?kiosk=1&screen=wall-1`.

- Without a name a screen is reported too, with its `_client.id` only. That id changes each time the page loads, so it is no use to tell which display it is.
- **Several screens can share a name**, for example the two displays of a hall.
- **A name is not an identity.** Anyone can type it. To decide who may see or do something use [roles](/tessera/guides/users-and-roles/).
- The name is in the address only. A dashboard [installed as an app](/tessera/getting-started/) opens without it: on a wall display, open the address in the browser in kiosk mode.

## Open a page from the flow

```js
msg.payload = { page: 'tank-1' };   // the path of the page, as in /tessera/#/tank-1
msg.screen = 'wall-1';
```

| The message has | The page opens on |
|---|---|
| `msg.screen` | Every screen with that name |
| no `msg.screen`, but `msg._client.id` | That browser only |
| neither | **Every screen** |

`payload.dashboard`, optional, is the path of a dashboard: only its screens change. Each screen looks for the page in its own dashboard.

- **`msg.screen` goes first.** A button pressed in the office can move the display on the wall, although its message carries the `_client` of the office.
- **A button wired straight to the node moves the browser where it was pressed**, because of that `_client`. To move every screen, send a new message without it.
- **A screen never opens a page its user may not see.** If no screen could open it, the node logs a warning.
- **Text that is not sent yet is not lost.** When somebody has typed in a form, a field or a row of a table and has not sent it, or a file is uploading, the page does not change. A notice says which page was asked for, with a link to open it. What is typed inside a [Template](/tessera/components/template/) or a widget of another package is not detected.
- **A screen that is off does not get it later.** One that is away for a moment does: it opens the page when it comes back. For a display that has just been turned on, answer its `connect`.
- A screen does not go back to its page by itself. Send it another message when you want it to.
- An empty `msg.screen`, or a page that does not exist, is an error of the node: a *catch* node gets it, and nothing moves.

A page that changes by itself can surprise somebody who is about to press a button. Move the displays that people look at, by name, and leave alone the tablets that people work with.

## Show and hide a page

A page for cleaning, for commissioning or for a line that is stopped does not have to be in the navigation all the time:

```js
msg.payload = { page: 'cleaning', visible: false };   // true shows it again
```

It is for **every browser**. `payload.dashboard`, optional, is for a path that several dashboards have. `visible` has to be `true` or `false`: a text such as `"false"`, or a message with `msg.screen`, is an error of the node and changes nothing.

- **A hidden page is not in the navigation and does not open**, by its address, by a link of a synoptic or by a message. To open it, show it first; the two messages can go one after the other.
- **A browser that is showing it goes to the first page it may see.** When something typed there is not sent, it stays, and a notice offers the other page.
- **A page can start hidden**: tick *Start hidden* in the page, in its Node-RED dialog or in the [builder](/tessera/builder/).
- **It stays as the last message left it** after a deploy. After a restart of Node-RED too, when its [context is stored on disk](https://nodered.org/docs/user-guide/context#saving-context-data-to-the-file-system); with the default, in memory, the page is again as *Start hidden* says. Changing that option and deploying starts again from it.
- **The machines of a page with [instances](/tessera/guides/identical-machines/)** are hidden one by one, with the address of each (`tank/tank-1`), or all at once, with the path of the page (`tank`).
- The builder always has every page, and marks the hidden ones in its list of pages.
- A page cannot be disabled. To leave it in view without letting anybody use it, send `msg.ui = { disabled: true }` to its controls.

:::caution
**Hiding a page is not access control.** Its values can still reach a browser, and its widgets still accept what a browser sends. To keep a page from somebody use [roles](/tessera/guides/users-and-roles/). They go first: a message never shows a page to a user who may not see it.
:::

## The events

```json
{
  "payload": { "event": "connect", "page": "line-2", "dashboard": "tessera", "open": 1 },
  "topic": "screens",
  "_client": { "id": "c3-lq0z1", "screen": "wall-1" }
}
```

| Property | Meaning |
|---|---|
| `payload.event` | `connect`, `page` (it changed page) or `leave` |
| `payload.page` | The path of the page it shows. In `leave`, the last one. `null` when it may see no page |
| `payload.dashboard` | The path of its dashboard |
| `payload.open` | How many screens **with the same name** are open in that dashboard after the event. For a screen without a name, how many have none |
| `topic` | The one in the node |
| `_client` | `id`, plus `screen` when it has a name and `user` when it is [identified](/tessera/guides/users-and-roles/) |

Every other output of a named screen carries the name too: a button pressed on the wall display arrives with `msg._client.screen` set to `wall-1`.

## When it leaves, and when it does not

- **A cut of less than 10 seconds is not reported.** A display on a weak Wi-Fi does not come and go in your flow, and it keeps its `_client.id`. If it comes back showing another page, you get a `page`.
- `leave` arrives **10 seconds after** the browser closes. When the network or the power fails, the server first has to notice: about 45 seconds in all, at most.
- **A reload** is a `leave` and then a `connect`, in that order when the screen has a name. Without a name, the `leave` of the old page arrives 10 seconds later, after the `connect` of the new one.
- **After a deploy** that starts the node again, or a restart of Node-RED, you get a `connect` for each screen that is open. Start your own list empty when the flow starts and it is right again.
- The [builder](/tessera/builder/) and its previews are not screens.

## Recipes

**An alarm when a display is off.** Wire the node to a switch or a function:

```js
if (msg._client.screen !== 'wall-1') return null;
if (msg.payload.event === 'leave' && msg.payload.open === 0) return { payload: 'The display of line 2 is off' };
return null;
```

**The page of the machine in alarm, on the wall.** After an [alarm rules](/tessera/guides/alarm-rules/) node, and with the node `tessera-screens` next:

```js
if (msg.payload.state !== 'raised' || msg.payload.priority !== 1) return null;
return { payload: { page: 'tank-1' }, screen: 'wall-1' };
```

**A message to the screen that connects.** The message carries `_client`, so what you wire it to reaches **that screen only**. Wire it to a [Notification](/tessera/components/notification/) after setting `msg.payload` to the text.

**A list of the open screens.** Keep one entry per `_client.id`: add it on `connect` and `page`, delete it on `leave`. Send it to a [Table](/tessera/components/table/) in a new message, without `_client`, or only one browser would see it. The example does this.

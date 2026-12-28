---
title: Screens
description: "Know from the flow which browsers have the dashboard open: the tessera-screens node, its connect, page and leave events, how to name a wall display in its address, and what a short cut in the network does."
---

A plant has a display on a wall, a tablet on a machine and a few browsers in the office. The `tessera-screens` node tells your flow **which of them are open and what each one shows**: it sends a message when a screen connects, when it changes page and when it leaves.

```
[tessera-screens] ──► [your flow: a list, a greeting, an alarm when the wall display is off…]
```

The node has no input. One is enough: it hears of the screens of every dashboard in that Node-RED.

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

## The message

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

**A message to the screen that connects.** The message carries `_client`, so what you wire it to reaches **that screen only**. Wire it to a [Notification](/tessera/components/notification/) after setting `msg.payload` to the text.

**A list of the open screens.** Keep one entry per `_client.id`: add it on `connect` and `page`, delete it on `leave`. Send it to a [Table](/tessera/components/table/) in a new message, without `_client`, or only one browser would see it. The example does this.

## What it does not do

The flow cannot change the page a screen shows. The browser chooses its page, from its address or its navigation.

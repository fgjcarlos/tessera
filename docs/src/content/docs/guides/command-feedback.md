---
title: Wait for the equipment
description: "Make a control, an equipment card or a command of a synoptic wait for the real value after an order: it shows the order on its way, goes back when the equipment does not answer, and tells the flow on a second output."
---

A control shows what you send it at once: turn a switch on and it says **On**, even when the PLC refused the order or the wire is cut. With **Wait for the value** it says so only when the equipment confirms it.

| | What the control shows | What the flow gets |
|---|---|---|
| You send an order | The value you sent, with a dashed edge and *Waiting for the equipment* | The order, on output 1, as always |
| The value comes back | The value, as done | Nothing more |
| The time ends | The last real value, and *The equipment did not answer to 40* | A message on **output 2** |

It is **off by default**, and without it everything works as before. Every browser that shows the control sees the same, also one opened while it waits.

## Settings

The switch, slider, segmented control, dropdown and input have them, in the node and in the builder. The [equipment card](#equipment-card) and the [synoptic](#synoptic) have the first one:

| Setting | Key | Meaning |
|---|---|---|
| **Wait for the value** | `waitFor` | Seconds to wait, up to 3600. Empty: do not wait |
| **State tag** | `stateTag` | The [tag](/tessera/guides/tags/) that confirms, when it is not the tag of the control. On a page with instances it takes `~/` |
| **Tolerance** | `tolerance` | Slider and number input: how far the value may be from what was sent |

They are node settings, not properties: `msg.ui` cannot change them.

## What confirms an order

1. The **State tag**, if there is one. It only confirms: what the control shows still comes from its own **Tag**, or, if it has none, from the flow and from the orders that were confirmed.
2. Otherwise the **Tag** of the control.
3. With neither, the next `msg.payload` that is equal to what was sent. Send the value **the equipment reports**, in a message without `_client`: one with it is only for that browser and does not confirm. A node that reads the PLC and passes the same message on keeps the `_client` of the order, so delete it before the input:

   ```js
   delete msg._client; // in a function node, before the input of the control
   return msg;
   ```

A different value that arrives meanwhile is kept as the real one and the control goes on waiting. A tag with bad quality, stale or with no value yet never confirms. If the tag (or, with no tag, the control) already has the value you send, there is nothing to wait for. A switch is confirmed as off by `false`, `0`, `'0'`, `'false'` or `'off'`; an empty value is not an answer.

### Numbers

A setpoint of 40 may come back as 39.98. Without a **Tolerance**, it is equal when it is within **half a step**: with a step of 1, from 39.5 to 40.5. That is for values that are on a step. An input also takes values between two steps, such as 0.3 with a step of 1, and those must come back as they were sent (the rounding of a 32-bit PLC number is allowed for). Set a tolerance if yours do not.

A tag with a deadband does not change until the value moves more than it, so the tolerance must be at least the deadband.

## The second output

The node has a second output while it waits for the value. A message leaves it only when an order is not confirmed:

```js
{
  payload: {
    state: 'unconfirmed',
    sent: 40,      // the order
    value: 12      // the last real value
  },
  topic: 'tank/setpoint',
  _client: { id: '…', user: { name: 'ana', roles: ['operator'] } }  // who sent it
}
```

It never goes out of output 1, so a node that writes to the PLC cannot take it for an order. `_client` is there to say who sent the order. To show the message to everybody, write a new one without it, for example for a [notification](/tessera/components/notification/) or an [alarm list](/tessera/components/alarms/):

```js
// a function node on output 2, before an alarm list
const { sent, value } = msg.payload;
return { payload: { id: 'setpoint', severity: 'major', text: `Setpoint ${sent} not confirmed: it is ${value}` } };
```

## Equipment card

Set **Wait for the value** in the node and **Start** and **Stop** wait for the **run signal** of the equipment, the same tag that says *Running*. The card and its faceplate say that the order is on its way. The buttons stay usable, so a pump that you have just started can be stopped at once.

If the pump does not start in time, the card says so, and output 2 sends:

```js
{
  payload: { state: 'unconfirmed', item: 'RAS1/P101', action: 'start', sent: true, value: false },
  topic: 'RAS1/P101/Run',
  _client: { id: '…' }
}
```

## Synoptic

Set **Wait for the value** in the node. Which commands wait depends on what there is to compare with:

| Command | Confirmed by |
|---|---|
| `toggle` | Its own tag, or its **State tag** |
| `set` | Its **State tag**. Without one it does not wait |
| `pulse`, `goto` | They do not wait |

The **State tag** (`cmd.stateTag`) and the **Tolerance** (`cmd.tolerance`, for a number) are in the command, in the [synoptic editor](/tessera/guides/synoptic-editor/). A number has no step here: it must come back as it was sent, or within the tolerance.

Several commands can wait at the same time, each with its own mark on the drawing. The drawing itself never changes with an order: it shows what the tags say. A `toggle` sends the opposite of what its own tag says now: when that is the run signal of a pump, it cannot send *stop* until the pump has started. An equipment card can, because it has both buttons.

The message of output 2 is as the one of the card, with the `item` and, for an element of an SVG image, its `part`.

## Good to know

- **The server counts the time.** Closing the browser that sent the order changes nothing.
- **A new order replaces the one that waits**, and its time starts again. The replaced one sends no message. The new one is not done at once even when the equipment is already as asked, because the replaced one may still be obeyed: press **Stop** right after **Start** and the card waits until the end of the time, or until the pump has started and stopped.
- **An answer that comes late** removes the notice when it is equal to what was sent. So does the next order.
- **A restart, or a deploy that restarts the control, ends the wait**: the control shows the real value, and no message is sent.
- **A password input does not wait**, because its value is never kept. A button does not either: it has no value to compare.

The example **Wait for the equipment** (*Import → Examples → 04 HMI*, [see it](/tessera/guides/examples/#wait-for-the-equipment)) has a simulated PLC that sometimes does not answer.

:::caution
This is not a safety function. It says what the dashboard knows; interlocks stay in the PLC.
:::

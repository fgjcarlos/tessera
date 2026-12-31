---
title: Wait for the equipment
description: "Make a switch, a slider, a segmented control, a dropdown or an input wait for the real value after an order: it shows the order on its way, goes back when the equipment does not answer, and tells the flow on a second output."
---

A control shows what you send it at once: turn a switch on and it says **On**, even when the PLC refused the order or the wire is cut. With **Wait for the value** it says so only when the equipment confirms it.

| | What the control shows | What the flow gets |
|---|---|---|
| You send an order | The value you sent, with a dashed edge and *Waiting for the equipment* | The order, on output 1, as always |
| The value comes back | The value, as done | Nothing more |
| The time ends | The last real value, and *The equipment did not answer to 40* | A message on **output 2** |

It is **off by default**, and without it everything works as before. Every browser that shows the control sees the same, also one opened while it waits.

## Settings

The switch, slider, segmented control, dropdown and input have them, in the node and in the builder:

| Setting | Key | Meaning |
|---|---|---|
| **Wait for the value** | `waitFor` | Seconds to wait, up to 3600. Empty: do not wait |
| **State tag** | `stateTag` | The [tag](/tessera/guides/tags/) that confirms, when it is not the tag of the control. On a page with instances it takes `~/` |
| **Tolerance** | `tolerance` | Slider and number input: how far the value may be from what was sent |

They are node settings, not properties: `msg.ui` cannot change them.

## What confirms an order

1. The **State tag**, if there is one. It only confirms: what the control shows still comes from its own **Tag**, or, if it has none, from the flow and from the orders that were confirmed.
2. Otherwise the **Tag** of the control.
3. With neither, the next `msg.payload` that is equal to what was sent. Wire the value the equipment reports to the input, not the order itself: an order wired back to its own control confirms itself.

A different value that arrives meanwhile is kept as the real one and the control goes on waiting. A tag with bad quality, stale or with no value yet never confirms. If the tag already has the value you send, there is nothing to wait for.

### Numbers

A setpoint of 40 may come back as 39.98. Without a **Tolerance**, it is equal when it is within **half a step**: with a step of 1, from 39.5 to 40.5. That is for values that are on a step. An input also takes values between two steps, such as 0.3 with a step of 1, and those must come back as they were sent (the rounding of a 32-bit PLC number is allowed for). Set a tolerance if yours do not.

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

It never goes out of output 1, so a node that writes to the PLC cannot take it for an order. Wire it to a [notification](/tessera/components/notification/), a mail or a log.

## Good to know

- **The server counts the time.** Closing the browser that sent the order changes nothing.
- **A new order replaces the one that waits**, and its time starts again. The replaced one sends no message.
- **An answer that comes late** removes the notice when it is equal to what was sent. So does the next order.
- **A deploy or a restart ends the wait**: the control shows the real value, and no message is sent.
- **A password input does not wait**, because its value is never kept.

:::caution
This is not a safety function. It says what the dashboard knows; interlocks stay in the PLC.
:::

---
title: Identical machines
description: "One page for ten equal tanks: give a page a list of instances with a tag prefix each, bind its widgets to ~/ tags, and use msg.instance to know and choose the machine in your flow."
---

A plant has ten tanks and they are all the same. Without instances you need ten copies of one page, and every change has to be made ten times. With **instances** you build the page **once** and give it the list of machines: the dashboard has one page for each.

The package ships the example **Identical machines** (*Import → Examples → 04 HMI*, then open `/tessera/#/h-tanks/tank-1`): three tanks, a simulated PLC, a setpoint and the alarms of each tank.

## Give the page its instances

Open the page's settings (*Tessera* sidebar → page actions → **Edit page…**) and add a row for each machine:

| Name | Tag prefix | Address |
|---|---|---|
| Tank 1 | `RAS1/T101` | `tank-1` |
| Tank 2 | `RAS1/T102` | `tank-2` |

- **Name** is what the navigation shows.
- **Tag prefix** is what the tags of that machine have in common.
- **Address** comes from the name when you leave it empty. It is the end of the page's address (`/tessera/#/tank/tank-1`) and what your flow calls the machine. **It stays when you change the name**, so a tablet left on that address still works and the stored values are kept.

Deploy, and the navigation has *Tank 1* and *Tank 2* instead of the page. A tablet next to a tank can stay on its address.

## Bind the widgets with `~/`

A tag that starts with `~/` takes the prefix of the instance shown:

| In the widget | On Tank 1 | On Tank 2 |
|---|---|---|
| `~/Oxygen` | `RAS1/T101/Oxygen` | `RAS1/T102/Oxygen` |
| `RAS1/Air` | `RAS1/Air` | `RAS1/Air` |

A tag without `~/` is the same for all of them, such as the temperature of the hall.

`~/` works in:

- the **Tag** of a widget and the tag list of a [chart](/tessera/components/chart/);
- the **prefix** and the tags of an [equipment card](/tessera/components/equipment/) (`~/P1` for a pump of the tank, or `~/` alone when the machine is the page itself);
- the tags of a [synoptic](/tessera/components/synoptic/), in its bindings and its commands;
- **Only those of** in an [alarm list](/tessera/components/alarms/#the-alarms-of-one-machine) and in [audio](/tessera/components/audio/);
- the **Topic** of a node, for what it sends: `~/Setpoint` goes out as `RAS1/T101/Setpoint`.

On a page without instances `~/` means nothing.

[Tag history](/tessera/guides/tag-history/), [alarm rules](/tessera/guides/alarm-rules/) and the shift replay work with the full names, so there is nothing to change in them.

## Alarms of each machine

One [alarm rules](/tessera/guides/alarm-rules/) node has the rules of all the machines, with the full names of their tags: a row for the oxygen of Tank 1, another for that of Tank 2. Then, on the page:

- Give the [alarm list](/tessera/components/alarms/) that node as its **Source** and write `~/` in **Only those of**. The page of Tank 1 has only its alarms, and **Ack all** there does not touch those of Tank 2. A list you drag from the palette in the builder comes with `~/`.
- The same field in [audio](/tessera/components/audio/) keeps the page of Tank 1 silent when the alarm is of Tank 2.
- [Equipment cards](/tessera/components/equipment/) and [synoptics](/tessera/components/synoptic/) show the alarms of their own tags, so they need nothing.

For the whole plant, put a list with the field empty on another page.

## In the flow: `msg.instance`

**In.** A message reaches the machine it names, and without a name all of them:

```js
msg = { payload: 'Cleaning', instance: 'tank-2' }; // only the page of Tank 2
msg = { payload: 'Cleaning' };                     // every tank
```

An instance the page does not have is an error, which a *catch* node gets, and no widget changes. An empty text is an error too, so a mistake does not reach every machine.

**Out.** What a widget sends says where it comes from:

```js
{ payload: 8.2, topic: 'RAS1/T102/Setpoint', instance: 'tank-2', _client: { id: 'c12-lq3k' } }
```

Send the same message back to a widget of the page and the answer goes to that machine.

A widget with **Pass input messages through** sends a message for every machine once, not once per machine.

## Open the page of a machine

- **From the flow**, with [`tessera-screens`](/tessera/guides/screens/): `{ payload: { page: 'tank/tank-1' }, screen: 'wall-1' }`.
- **From a synoptic**: a link to the page goes to the same machine when the diagram is on a page that has it too (from Tank 2 to the trends of Tank 2), and to the first one otherwise.
- `/tessera/#/tank`, the address without a machine, opens the first one.

## Edit it

The [visual builder](/tessera/builder/) shows the page once, and what you change there changes for every machine. The list of instances is in the page's settings in Node-RED, not in the builder.

- **Choose whose values you see** with the list next to the page in the toolbar. It changes only what the builder shows. **View** opens the page of that machine.
- **The lists of tags start with those of that machine**, written with `~/`: pick `~/Oxygen` in a **Tag** field, or drag it from the **Tags** tab or onto a [synoptic](/tessera/components/synoptic/). In the dialogs of Node-RED they are those of the first machine.
- **Under the field you see the full name**, `Tank 2: RAS1/T102/Oxygen`. If you bind the full name of one machine, the builder says that every instance would show it, and **Use ~/Oxygen** changes it. This also helps when you turn a page you already had into one with instances.

## Good to know

- **Each machine keeps its own values**: the text you sent to Tank 2 is still there after a restart.
- **Taking a machine out of the list forgets its stored values.** Its tag history stays in the history node.
- When you give instances to a page that exists, its widgets fed by wire start empty: the values were of the page, not of a machine.
- **Roles** are those of the page, the same for every machine.
- A page has **50 instances** at most. Every browser gets the list of all of them when it connects, and the values of the one it shows. With 20 widgets and 50 machines that is about 10 KB on the network.
- A machine with several pages (values, trends) has the list in each one. Use the same addresses in both, and names that tell them apart in the navigation (*Tank 1*, *Tank 1 trends*).

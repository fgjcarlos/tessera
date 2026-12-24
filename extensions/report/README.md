# Shift report for Tessera

A Node-RED node that makes a **shift report as a PDF**, for [Tessera](https://github.com/fgjcarlos/tessera): a summary with your figures, the states of the machines, the alarms and the trends of the shift. It works offline and with no browser open.

```
[tessera-schedule] ──► [tessera-report] ──► [write file], e-mail…
```

![First page of a shift report: figures, states, alarms and trends](https://fgjcarlos.github.io/tessera/img/shift-report.jpg)

[The whole sample](https://fgjcarlos.github.io/tessera/shift-report.pdf) · [The guide](https://fgjcarlos.github.io/tessera/guides/shift-report/)

## Install

In the Node-RED editor, _Manage palette_ → _Install_ → `@fgjcarlos/node-red-tessera-report`. It needs Tessera 0.17 or later.

## Use

1. Record the tags you want in the report with a **tag history** node.
2. In the **shift report** node choose the dashboard, whose title, colour and language it takes, and add the tags: _states_ are drawn as a bar, _trends_ as a line.
3. Wire a **schedule** node to it. When a shift ends, out comes the PDF in `msg.payload` (a Buffer) and its name in `msg.filename`.

The example **Shift report** (_Import → Examples_) has the whole flow, with simulated data: shift, report, save to disk.

To make one by hand, send the period:

```js
msg.payload = { from: '2026-12-24T06:00', to: '2026-12-24T14:00', slot: 'Morning' };
```

### What you add to the message

| In `msg.payload` | What it is |
| --- | --- |
| `from`, `to` | The period: ISO 8601 or milliseconds, 31 days at most. Without an offset, in the node's time zone |
| `slot` | The name of the shift |
| `summary` | Your figures: `[{ label: 'OEE', value: 82.4, unit: '%' }]` or `{ OEE: '82 %' }`. Tessera does not calculate them |
| `alarms` | The messages of `tessera-alarm-rules`, collected in a list as they came out, or your own: `[{ text, severity, time, clearTime }]` |

A section without data says so.

### In the node

| Field | What it is |
| --- | --- |
| **States** | Tag, label and the names of its values, with a colour if you want: `0=Stopped:off, 1=Running:ok, 2=Fault:danger`. The colours are `ok`, `warn`, `danger`, `info` and `off` |
| **Trends** | Tag, label and unit |
| **Time zone** | The one of your schedule node; blank is the server's |
| **Language** | English, Spanish or Brazilian Portuguese; blank is the dashboard's |
| **Paper** | A4 or Letter |
| **Logo** | A PNG or JPEG file. Blank is the dashboard's logo, when it is a PNG or JPEG that Node-RED serves (`httpStatic`) |

## Good to know

- The history does not record that Node-RED was stopped: during that time a state keeps its last value. A shift that ended meanwhile gets no report on its own; send its `from` and `to`.
- The texts are drawn with Inter: Latin, Greek and Cyrillic letters. Others, such as Chinese or Arabic, are not in it.
- Nothing is downloaded and nothing is sent anywhere.

## License

Apache-2.0. The Inter font is under the SIL Open Font License (`fonts/OFL.txt`).

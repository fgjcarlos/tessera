---
title: Convert a Dashboard flow
description: "Turn a Dashboard 1 (ui_*) or Dashboard 2 (ui-*) flow into Tessera nodes with tessera-flows-convert: running it, reading its report, what it keeps unconverted and the cleanup left for the builder."
---

You do not have to rebuild a dashboard by hand. `tessera-flows-convert` reads an exported Node-RED flow that uses [node-red-dashboard](https://flows.nodered.org/node/node-red-dashboard) (Dashboard 1, `ui_*` nodes) or [@flowfuse/node-red-dashboard](https://flows.nodered.org/node/@flowfuse/node-red-dashboard) (Dashboard 2, `ui-*` nodes) and writes the same flow with Tessera nodes in their place. Your logic nodes, their ids and every wire stay as they were.

The result is a **skeleton**: every page and widget is there and wired, but the layout is approximate. You finish it in the builder.

## Run it

Export the flow from Node-RED (**Menu → Export → All flows**, or just the tabs you want, **Download**), then run the converter from the package. Nothing to install globally:

```sh
npx --package @fgjcarlos/node-red-tessera tessera-flows-convert flows.json --out tessera-flows.json --report report.md
```

If Tessera is already in your Node-RED palette, the same command is in your user directory:

```sh
~/.node-red/node_modules/.bin/tessera-flows-convert flows.json --out tessera-flows.json --report report.md
```

Then **Menu → Import** `tessera-flows.json`, **Deploy** and open `/tessera` (or the path you gave with `--path`).

:::caution
Import the converted flow **instead of** the original, not next to it: it keeps the original node ids, so Node-RED would ask to replace them anyway. Keep the exported `flows.json` as your backup.
:::

| Option | What it does |
|---|---|
| `--from auto\|d1\|d2` | Source dialect. `auto` (default) detects it from the node types |
| `--out <file>` | Output flow. Without it the JSON goes to stdout |
| `--report <file>` | Write the full Markdown report |
| `--path <segment>` | Dashboard mount path (default `tessera`) |
| `--title <name>` | Dashboard title (default: the source site name, else "Tessera") |
| `--sections` | Frame each named group with a [Section](/tessera/components/section/) widget |

`-` as the input reads from stdin, so it fits in a pipe.

## What it converts

| Source | Tessera |
|---|---|
| `ui_base` / `ui-base` | `tessera-base`: path, title, theme (light or dark) |
| `ui_tab` / `ui-page` | `tessera-page`, one per tab or page, in the same order. A hidden one starts hidden, and the report says so: it opens only after a message [shows it](/tessera/guides/screens/#show-and-hide-a-page) |
| `ui_group` / `ui-group` | Dissolved into page geometry: the group's widgets keep their place and order. With `--sections`, a Section widget frames them |
| Widgets | Their Tessera equivalent: text, gauge, chart, button, switch, slider, input, dropdown, form, table, notification, segmented control, file input, … |
| `ui_spacer` / `ui-spacer` | Removed: the grid does not need them |
| `ui-theme`, `ui-link` (D2 config) | Removed when nothing left references them, else kept: Tessera has its own theme and navigation |

Where a widget has a **conditional** mapping, the converter checks the condition on every node. A switch converts only with `true`/`false` values, a dropdown only for a single choice, a gauge `compass` never. When the condition fails, the node is kept as it was.

## Read the report

The converter tells you three things, in three places:

- **Exit code.** `0`: every dashboard node converted. `2`: partial, at least one node kept unconverted. `1`: nothing written (invalid JSON, no dashboard nodes, a mixed flow under `auto`, a write error).
- **Console summary.** One line per node kept unconverted, with the reason, then the counts.
- **The report**, as a Markdown file (`--report`) and as a *Tessera converter report* comment in the flow: counts, every node with its action, the **lossy properties** (settings that had no Tessera field and were dropped, such as a custom colour or a send-on-blur), and the next steps.

A kept node stays exactly as it was, with a `NOT CONVERTED` comment next to it that names the reason. It still needs its source package to run, so a partial conversion deploys cleanly only while that dashboard package is installed. Replace the kept nodes by hand and the warning goes away.

What is always kept unconverted, and why:

| Node | Why |
|---|---|
| `ui_template` with global scope, `ui-template` (Vue) | Custom markup Tessera cannot run. A local D1 template converts to a Template widget, but its AngularJS markup must be rewritten by hand |
| `ui_audio` / `ui-audio` | Text-to-speech has no Tessera equivalent, and D2's player waits for `msg.playback`. Use an [Audio](/tessera/components/audio/) widget by hand |
| `ui_ui_control` / `ui-control`, `ui_event` / `ui-event` | A [`tessera-screens`](/tessera/guides/screens/) node opens, shows and hides pages and sends the events, with other messages: replace it by hand |
| Charts `radar`, `polar-area`, `scatter`, `histogram`; gauge `compass` | No Tessera widget for that shape |
| Any widget whose condition failed | The reason names the condition |

### Mixed Dashboard 1 and 2 flows

A flow with both `ui_*` and `ui-*` nodes stops with exit code `1` under `--from auto`. Convert it once per dialect: `--from d1` converts the D1 nodes and keeps the D2 ones marked, then run that output again with `--from d2` and a different `--path`:

```sh
tessera-flows-convert flows.json --from d1 --out step1.json
tessera-flows-convert step1.json --from d2 --path line2 --out tessera-flows.json
```

Each dialect becomes its own dashboard (`/tessera` and `/line2`). Move pages between them in the builder if you want one.

## Clean up in the builder

The skeleton places every widget in a 12-column grid, in group order. Open the builder (**Tessera** sidebar → **Edit layout**) and, page by page:

1. **Trim the layout.** Group widths and pixel sizes are approximate; D1 gaps and D2 nested layouts are gone.
2. **Check the lossy properties** in the report: colours, fonts, `className` and custom CSS do not carry over.
3. **Fix the contracts** the report names: switch and slider behaviour, date formats, file inputs (Tessera saves the file and sends its path, not the data).
4. **Rewrite templates** by hand.
5. **Replace or remove** every kept node, then uninstall the old dashboard package when nothing uses it.

For what each node becomes and where the two differ on purpose, see [Migrate from Dashboard 1](/tessera/guides/migrate-from-dashboard-1/) and [Migrate from Dashboard 2](/tessera/guides/migrate-from-dashboard-2/).

:::tip[See a complete case]
The example **Migrated Dashboard 1** (*Import → Examples → 07 Migration*) is the classic D1 demo converted with this command and cleaned up in the builder. Its [before flow](/tessera/flows/d1-demo.json) is a download: convert it yourself and compare. See [Migrate from Dashboard 1 → A complete case](/tessera/guides/migrate-from-dashboard-1/#a-complete-case).
:::

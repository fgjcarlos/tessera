# Examples

Importable Node-RED flows for Tessera: **Menu → Import → Examples → @fgjcarlos/node-red-tessera**. The list of what each one shows is in the docs (*Guides → Examples*). This file is for whoever writes one; `test/examples.test.js` checks every rule below on every file, and `e2e/specs/examples.spec.js` deploys them all together and opens every page.

Node-RED lists only `*.json` files under `examples/` and its subfolders (this README and `tags-sample.csv` are ignored by the menu).

## Conventions

**Where and how it is named.** `examples/<NN Group>/<Name>.json`, one level of folders. Node-RED shows folders and files as they are named, in alphabetical order, so the number keeps the groups in the order of a learning path and the names are what the user reads:

| Folder                  | What goes there                                                    |
| ----------------------- | ------------------------------------------------------------------ |
| `01 Getting started`    | Getting started, Message contract                                  |
| `02 Widgets`            | one example per node set (indicators, charts, data, controls, …)   |
| `03 Layout and design`  | layouts and regions, navigation, Process screen, theming, notifications and per-client messages |
| `04 HMI`                | tags and CSV, one page for identical machines, alarm rules, schedule, synoptic, equipment templates |
| `05 Complete apps`      | full applications that combine features                            |
| `06 Benchmark`          | fixtures to measure Tessera on a real device (docs: *Guides → Tablet benchmark*) |
| `07 Migration`          | the classic Dashboard 1 demo converted to Tessera: the before/after of the migration guide and converter |
| `08 Templates`          | finished pages to start from, with the data in one place to replace; also in the docs' *Template gallery* (`docs/src/lib/templates.js`) |

The name is a short Title Case phrase of what it shows (`Message contract`, not `msg-demo`). The files at the root (`tessera-demo.json`, `equipment-demo.json`, `tessera-tags.json`, `tags-sample.csv`) predate this layout: the e2e specs and the docs load them by path, so they stay where they are, are exempt from the naming and id-prefix rules and are listed in the docs under _Earlier examples_.

**One flow per example.** Exactly one `tab` (named like the example) and, on it, at least one `comment` node that says what it shows and how to try it (the first line is the name, `info` has the details in Markdown: what to do, what to see, which URL to open).

**Ids.** Every node id starts with `ex_<slug>_` (`ex_msg_stat`), the tab is `ex_<slug>_tab`, the slug is lowercase letters and digits and unique. Ids are unique across all examples, so importing several into one editor never raises Node-RED's import-conflict dialog.

**One dashboard, shared.** The runtime has one dashboard per Node-RED (the hub keeps one app, one set of pages and one WebSocket at `/<path>/ws` of the _last_ `tessera-base` that started; a second path would load the page but never get data). So:

- Every example ships its own `tessera-base` (a `tessera-page` needs one) with `path: "tessera"` and the same settings: title `Tessera examples`, dark, teal accent, top bar, 12 × 104 grid. Whichever base starts last gives the settings, and they are the same.
- The pages of every example appear side by side in the top bar of `/tessera`. A page `path` must be unique across all examples: use a descriptive one (`start`, `message-contract`), never `home` or `main`.
- An example that is _about_ a base setting (theming, navigation, grid) changes it on its base and says in its comment that importing it changes the whole dashboard.

**Tags.** A `tessera-tags` node name is its namespace and must be unique across examples: prefix it with the slug (`MSG1`, `RAS1`), never `PLC1` or `PLANT` (those are the earlier examples').

**Simulation.** Data comes from `inject` and `function` nodes: no `http request`, MQTT, WebSocket, TCP, files, `exec`, no `require(`, `fetch(` or URL in a function, no CDN. A dashboard often runs on a plant network with no internet. (A flow may serve its own page or stream with `http in`, as the media demo does.)

**Size.** A partial example is small (aim at 40 nodes or fewer): one idea, a few widgets, short functions with a comment saying what they simulate or why. The complete apps and the benchmark fixture (`06 Benchmark`, heavy on purpose) are the only ones that may be large.

**Layout in the editor.** Comment on top, left to right: source → logic → widget. `x`/`y` on a grid of 20; no node on top of another.

## Checking one

```bash
node --test test/examples.test.js                                   # structure, types, config keys, references, isolation
npm run build && npx playwright test -c e2e/playwright.config.js e2e/specs/examples.spec.js   # deploys all, opens every page
```

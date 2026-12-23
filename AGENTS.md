# AGENTS.md

Guidance for AI coding agents (Claude Code, Codex, Copilot, Cursor, Gemini…) working on this repository. Humans may find it useful too.

## What this is

Tessera is a dashboard for Node-RED: a set of Node-RED nodes (`tessera-*`) plus a Svelte single-page app served by the Node-RED runtime. Its main goals are **visual quality by default**, **one uniform message contract** and a **small bundle**.

## Commands

```bash
npm install          # all workspaces (root, ui, docs)
npm run check        # format check + app build + tests + size budgets + docs build (run before finishing)
npm test             # runtime tests only (node:test, ~2 s)
npm run build        # build the SPA into dist/
npm run ws-size      # table of what goes over the WebSocket: `init` bytes (raw/gzip) for the demo, the complete apps and a 6-page dashboard with filled charts (also as one page shown, plus the `page` reply), and idle bytes/s per browser (needs no build; `-- 120` for a longer simulation). The `init` budgets are guarded by test/ws-budget.test.js (part of `npm test`)
npm run e2e          # Playwright end-to-end tests (needs a prior `npm run build`; Chromium once via `npx playwright install chromium`)
npm run format       # apply Prettier
npm run docs:shots # rebuild + retake the docs screenshots (docs/public/img/*.jpg, script and demo flow in docs/shots/; needs Chromium like e2e). Run it when the UI they show changes; not part of check or CI
npm run docs:gif   # re-record the README animation (.github/assets/builder.gif) and the same story as a video for the docs home (docs/public/video/builder.webm); script in docs/shots/gif.cjs, needs ffmpeg on PATH, ~1 min. Run it when the builder's look changes enough to show in it; not part of check or CI
npm run docs:examples-shots # rebuild + retake one screenshot per example (docs/public/img/examples/<slug>.jpg, script docs/shots/examples.cjs, `-- slug,slug` for some; needs Chromium, ~6 min). Run it when an example or the UI it shows changes; not part of check or CI
npm run docs:examples-video # re-record the videos of the 3 complete apps (docs/public/video/examples/*.webm) and the README GIF of the water treatment plant (.github/assets/water-treatment.gif); script docs/shots/examples-video.cjs, needs ffmpeg on PATH, ~4 min. Not part of check or CI
npm run docs:promo # rebuild + recompose the README images (docs/public/img/home/migration.jpg and devices.jpg, shared with the docs home) and the social card (docs/public/og.png; upload it by hand in GitHub → Settings → Social preview); script docs/shots/promo.cjs, installs node-red-dashboard in a temp folder (needs network), ~1 min. Not part of check or CI
npm run dev:nr       # Node-RED 5 (root devDependency) test instance on 127.0.0.1:1890, dashboard at /tessera (loads the repo as an installed package, examples included)
```

Always finish with `npm run check` passing. CI runs `npm run e2e` as a separate job (not part of `check`), in a matrix on Node-RED 4 (the floor the package declares, `node-red.version`) and 5, each split in 4 shards (`--shard=i/4`, one runner and one Node-RED per shard): run it when you touch the builder, the hub or a widget's round trip. `dev:nr` and a local `npm run e2e` use Node-RED 5, the root devDependency; to try 4 run `npm i --no-save node-red@4 && npm run e2e`, then `npm ci` (or `npm install`) to get 5 back. Node-RED 5 needs Node >= 22.9.

**E2E layout** (`e2e/`, Playwright, Chromium only): `global-setup.js` starts one throwaway Node-RED (temp user dir, free port, the repo and `extensions/example-knob` installed) with `examples/tessera-demo.json` plus every `e2e/fixtures/*.flow.json` (a JSON array of nodes, ids prefixed `e2e_`). Specs live in `e2e/specs/` and run one at a time against that shared instance, so a spec that deploys or edits the flow must restore it. `global-setup.js` logs the Node-RED version it starts. Specs must work on 4 and 5 (the editor UI differs: e.g. the builder spec opens the sidebar tab with `RED.sidebar.show`, not by clicking).

## Architecture in one minute

- **Node sets** (`package.json` → `node-red.nodes`): one per widget category, so users can disable a category in *Manage palette*. Each set is a `nodes/<set>.js` (runtime) plus `nodes/<set>.html` (editor). `tessera` (`tessera.js`/`.html`: base, page, notification, the sidebar and the builder bridge) is the core set and **must keep that name** (upgrades from one set rely on it); the others are `indicators`, `charts`, `data`, `controls`, `inputs`, `media`, `hmi` (`tessera-synoptic`, `tessera-equipment`), `advanced`. The set of a widget is `nodeSet(type)` in `ui/src/lib/catalog.js` (its category), checked by `test/node-sets.test.js`.
- `nodes/lib/hub.js`: the runtime shared by every set. A module-level **hub** keeps pages, widgets (with their last state) and connected clients, created once whichever set loads first. It serves `dist/` through `nodes/lib/static.js` (`serve-static` plus gzip, made once per file and kept in memory, and long caching of the hashed names) on `RED.httpNode` (and `catalog.json` without the types of disabled sets) and runs a WebSocket at `/<path>/ws` on the Node-RED HTTP server (`upgrade` event).
- `defineWidget(type, spec)` (from `require('./lib/hub')(RED)` in the set file) creates every widget node. `spec.props(config)` → initial props, `spec.initial` → initial state, `spec.input(msg, w)` handles `msg.payload`, `spec.event(ev, value, w, clientId)` handles browser events.
- **Protocol** (JSON over WS). Server → client: `init`, `state`, `props`, `append`. Client → server: `event`. Details in `DESIGN.md`.
- **Message contract**: `msg.payload` → value, `msg.ui` → props, outputs carry `{ payload, topic, _client: { id } }`. A message with `_client.id` goes only to that browser and is not stored.
- `ui/src/lib/store.svelte.js`: reactive client state (Svelte 5 runes) and the socket. Chart points are kept outside the reactive tree on purpose (performance).
- `ui/src/widgets/*.svelte`: one component per widget, registered as a loader (`() => import(...)`) in `ui/src/widgets/index.svelte.js` and rendered through `Widget.svelte`, which shows a skeleton until the chunk arrives. Each receives `w` (`{ id, type, props, state, width, height }`).
- **Visual builder**: loaded on demand (`import('./builder/index.js')` in `App.svelte`) only when the dashboard is opened with `?edit`. `ui/src/lib/edit-state.svelte.js` is the small part the dashboard always has (edit-mode flag, draft geometry); `ui/src/lib/layout.svelte.js` (draft/undo/apply), `ui/src/lib/catalog.js`, the panels in `ui/src/shell/` and the page editing in `ui/src/builder/` (drag, resize, region handles) are only in the builder chunk. `PageView.svelte` renders pages and takes the builder as an optional prop. The builder talks to the Node-RED editor that opened the window via `postMessage` (`hello` → `state`, `apply` → `applied`); the bridge and the *Tessera* sidebar tab live in the last `<script>` of `nodes/tessera.html`. The editor stays the source of truth: changes become undoable node edits.
- `docs/`: Astro Starlight. `docs/src/components/Demo.svelte` renders the real widgets fed by a simulated runtime (`dispatch()` from the store).

## Catalog for tools and agents

`ui/scripts/build-catalog.mjs` generates **`catalog.json`** at build time from `ui/src/lib/catalog.js`, `ui/src/lib/regions.js` and the node defaults in `nodes/tessera.html`: node types, config keys, defaults, inspector fields, sizes, messages, layouts and regions, navigation styles, page templates and builder conventions. It ships in `dist/` (served by the runtime at `/<path>/catalog.json`, i.e. the **installed** version) and on the docs site, next to **`llms-full.txt`** (every docs page as one text file). It is the contract for tools that create Tessera nodes (e.g. an MCP server): keep `catalog.js` complete — every widget needs `messages.input`/`messages.output` — and the tests in `test/agent-catalog.test.js` check it against the editor and the runtime. Bump `SCHEMA_VERSION` in the script when you change the JSON shape incompatibly.

**MCP server** (#86): `mcp/` is the workspace `@fgjcarlos/tessera-mcp` (stdio, official `@modelcontextprotocol/sdk`, plain CommonJS), published by the release workflow, **not** part of the main package (root `files` doesn't list it). It reads the installed `catalog.json` and edits the flows through the Admin API (`GET`/`POST /flows`, API v2 with the rev); `mcp/lib/model.js` holds the pure edits, `mcp/lib/server.js` the tools. It requires `schemaVersion` 1: when you bump `SCHEMA_VERSION`, update `mcp/lib/admin.js` and the model in the same change. It places widgets with generated copies of `placement.js`, `grid.js`, `grid-convert.js` and `rules.js` in `mcp/lib/shared/` (`mcp` in `SHARED` of `ui/scripts/build-shared.mjs`): never edit them. Its tests are `test/mcp.test.js` against a fake Admin API (`test/helpers/fake-node-red.js`). It must only write Tessera nodes (and the wire `wire_widget` is asked for): keep it so when you add a tool. Its version is the root's: `npm version` runs `mcp/scripts/sync-version.js` (root `version` script) and `test/mcp.test.js` fails when they differ.

## Adding a widget (checklist)

1. Runtime: `defineWidget('tessera-<name>', {...})` in the file of its node set, `nodes/<category>.js` (a new category means a new set: add it to `package.json` → `node-red.nodes`, with its `.js` and `.html`).
2. Editor: defaults + template + help in `nodes/<category>.html`. Shared editor helpers come from the core file through `window.TesseraEditor`, only inside functions such as `oneditprepare` (the core file may load later).
3. UI: `ui/src/widgets/<Name>.svelte` + loader entry in `ui/src/widgets/index.svelte.js`.
4. Catalog: entry in `ui/src/lib/catalog.js` (category, tags, size, props, `messages`, sample) and inspector fields in `FIELDS` — this also feeds `catalog.json`.
5. Docs: `docs/src/content/docs/components/<name>.mdx` with a live `<Demo>`, a properties table, input/output examples.
6. Tests: cover input → state and event → output in `test/runtime.test.js`. A widget that binds no value (no `tag` default in its node) goes in `NO_TAG` in `catalog.js`, one whose state is never stored in `NO_PERSIST`, one that draws no card (`.tile`) in `NO_CARD` (the others need `card` and `cardColor` in their node defaults); the tests read those lists and the catalog, so don't repeat them in a test. Every node type needs an example flow in `examples/` (`test/examples.test.js`).
7. `CHANGELOG.md` entry under *Unreleased*.

## Conventions

- **Colors only from tokens** (`ui/src/tokens.css`). Use Tailwind token utilities (`bg-surface`, `text-muted`, `border-line`) or `var(--token)`. Verify dark **and** light themes. Text, state and accent colours must reach 4.5:1 (`test/contrast.test.js`), and `e2e/specs/a11y.spec.js` runs axe on every page of the widget and HMI examples.
- **Look in `ui/src/lib/*.svelte` before writing a widget part again**: `CsvButton` (export button), `Field` / `FieldBox` (tile and box of a text field), `Faceplate` (modal dialog with focus trap), `ShadowFrame` (tile around a Shadow DOM), `MediaFrame`, `Equipment*`. Each is a shared chunk, not part of a widget's 8 KB.
- **The same in the builder** (`ui/src/shell/`): `ModalDialog` (backdrop, focus trap, Escape, focus back), `SearchBox`, `ListEditor` + `list-edit.js` (rows of a list in the inspector), `SettingRow` / `SettingText` / `Choice` (settings dialog); `ui/src/builder/menu.js` + `menu.css` (keys and look of a menu); `ui/src/builder/synoptic/FieldSection.svelte`.
- Svelte 5 runes (`$state`, `$derived`, `$effect`, `$props`). No legacy stores.
- Formatting: Prettier (`npm run format`). Conventional Commits for messages.
- Keep dependencies minimal. A dashboard downloads a fixed core of ~44 KB gzipped up front (entry JS + CSS) and each page loads only the widget components it uses. **`npm run size` enforces a 45 KB budget for the core and 8 KB per widget** (JS + CSS; part of `npm run check` and CI). The WebSocket has its own budget: `test/ws-budget.test.js` fails when the `init` of the demo (16.6 KB), of a chart at `maxPoints` (84 KB), of a 6-page dashboard with 18 filled charts (1.5 MB), of that dashboard for a browser with one page shown (paged `init`, 280 KB) or the reply to a page switch (261 KB) grows over measured + 20 %; re-measure with `npm run ws-size` and raise a number only on purpose. The budgets are raw JSON bytes; on the wire the hub deflates messages of 1 KB or more (#431, `deflate` in `nodes/lib/hub.js`): keep both `NoContextTakeover` options, without them `ws` ignores the threshold and compresses every live value. Widgets, uPlot, hls.js (HLS cameras in browsers without native HLS) and the builder are separate chunks loaded with `import()`: never import them statically from the dashboard code (render widgets with `<Widget {w} />`). Icons are fetched lazily from `dist/icons/` (Lucide, copied at build time); never import icon sets into the bundle.
- Do not commit build output (`dist/`, `docs/dist/`, `**/public/icons`).

## Languages (#98)

- Every text the dashboard shows goes through `t('English text', { value })` (`ui/src/lib/i18n.js`): the English text is the key and the fallback. Add its translation to **both** `ui/src/i18n/es.js` and `pt.js` (Brazilian): `test/i18n.test.js` fails on a missing one, one no longer used, and a literal in the markup outside `t()`. The texts come from `ui/scripts/i18n-texts.mjs` (also the ones built in `lib/` and the reasons the server sends, which `msg()` in `i18n-msg.js` translates where they are shown).
- Never translate what the author wrote (labels, titles, options). Pass whole phrases with `{values}`, not pieces glued together.
- Numbers and dates: `Intl` with `locale()`, never `undefined` or a fixed language.
- `t` is not reactive: `App.svelte` renders everything again when the language changes, so call it in the markup or in a function, not in a module-level constant. Don't name a variable `t` in a component that uses it.
- **No top-level `await` in `main.js`**: it splits the entry chunk and costs 3.5 KB of the core budget.
- The builder, the synoptic editor and `nodes/*.html` are not translated yet.

## Known pitfalls

- In a Svelte component, **do not name a prop or variable `state`**: it shadows the `$state` rune and breaks compilation silently at runtime. Alias it (`state: initial`).
- **Class names that match Tailwind utilities** (`outline`, `hidden`, `block`, `ring`…) get Tailwind styles applied. Prefix component-scoped classes (`v-outline`, `s-md`).
- **Widget geometry** is `width`, `height`, `col`, `row` (free placement, #73: the 0-based cell of the top-left corner in grid regions; empty = auto-flow by `order`), `order` and `region`. Node-RED reserves `x`/`y` (canvas position), hence `col`/`row`. In the builder, every geometry edit goes through `settle()` in `ui/src/lib/layout.svelte.js` (cells for unplaced widgets where auto-flow shows them, overlaps pushed down, `order` = reading order); the pure placement logic is `ui/src/lib/placement.js`. The grid itself is per dashboard (#74: `gridCols` 12 or 24, `rowHeight`; `ui/src/lib/grid.js`, conversions in `grid-convert.js`, builder only): never hard-code 12 columns or 104 px rows; catalog sizes are written for 12 × 104 and scaled with `sizeIn`.
- **Extension packages** (#69): third-party modules call `defineWidget(type, { client, catalog, … })` through the public API (`nodes/lib/api.js`, the package `main`/`exports`). The hub lives on `globalThis` (`Symbol.for(...)`) so a second copy of the module shares it, serves each `client` folder at `/<path>/ext/<type>/` and sends `ext` (module URL + palette entry) in `init`. In the browser, unknown types with an `ext` entry render through `ui/src/widgets/Extension.svelte` (`mount(el, ctx)` in a Shadow DOM); the builder adds them to `CATALOG`/`FIELDS` with `registerExtensions()`. In the editor, a node definition with `tessera: true` is a widget (`isWidget()` in `nodes/tessera.html`); extension widget types are their node types, without the `tessera-` prefix mapping. The example is `extensions/example-knob` (not shipped in the npm package).
- In Node-RED node `defaults`, **`icon` is reserved** (it's the node's palette icon). Widget icons use `uiIcon` / `uiIconRight` in config and are exposed as `icon` / `iconRight` props.
- Module-level code in `ui/src/lib` must not touch `window`/`document` unguarded: the docs import it during server rendering.
- In `nodes/*.html`, **register every node as `RED.nodes.registerType('literal-name', { …inline object… })`** with inline `defaults` (no spread, no helper that builds the definition) and literal `color`, `icon`, `inputs`, `outputs`. The Node-RED Flow Library parses these files statically to list the nodes.
- npm packs every root `README*` file and may pick the wrong one for the package page: translations live in `i18n/`.
- When you change the builder ↔ editor messages, **bump `BRIDGE`** in both `nodes/tessera.html` and `ui/src/lib/layout.svelte.js`. The same goes for a new key in the node `defaults` that the builder edits: the old tab drops it silently. An editor tab opened before an upgrade keeps running old code; the builder detects the mismatch and asks to reload instead of failing silently.
- **Shared pure code is generated, never edited twice**: `ui/scripts/build-shared.mjs` copies the modules it lists (e.g. the equipment templates, `ui/src/lib/equipment-kinds.js` → `nodes/lib/shared/equipmentKinds.js` and the inline copy in `nodes/tessera.html`) for the runtime and the Node-RED dialog. Edit the `ui/src/lib` source, run `node ui/scripts/build-shared.mjs`; `test/shared.test.js` fails when a copy is stale.
- **What only some pages or the builder need stays out of the core**: notifications are a lazy chunk (`App.svelte`), the look of synoptics and equipment is in `ui/src/synoptic.css` and `equipment.css` (imported by the components that draw them, not by `tokens.css`), builder-only layout helpers are in `regions-edit.js`, and the builder animates its cells itself (`glide` in `page-editor.svelte.js`): a Svelte `animate:` or `transition:` directive in `PageView` or `App` puts Svelte's animation code in every dashboard. `ui/vite.config.js` tells the bundler Svelte's modules have no side effects, so the ones only a widget uses leave the entry chunk.
- **Don't spread attributes** (`<input {...props}>`) in widgets or builder components: it pulls Svelte's spread runtime (~1.5 KB) into the core every dashboard downloads, even when only a lazy chunk uses it. Pass each attribute explicitly. `npm run size` shows the core growing.
- The **Template** widget (`tessera-template`) renders author HTML in a Shadow DOM: the page's reset wins over `:host` rules, so the tile padding is set outside (`--tile-pad`). Don't use `$state.snapshot` in widgets: it moves into the core bundle (the template copies with JSON). **Svelte templates** use a standalone Svelte runtime and compiler, built by `ui/scripts/build-svelte.mjs` into `dist/svelte/` (and `docs/public/svelte/`) and loaded with `import()` by `ui/src/lib/svelte-load.js`: never import `svelte/compiler` or the whole `svelte/internal/client` from the app, or the full runtime lands in the core (it went from 43 to 62 KB in a test).
- The docs use Tailwind **without preflight**; live demos get a scoped reset in `docs/src/styles/docs.css`.

## Releasing

1. Move the *Unreleased* entries in `CHANGELOG.md` under a new version heading and merge that to `main`.
2. `npm version <x.y.z>` (it also sets `@fgjcarlos/tessera-mcp` to that version) and `git push --follow-tags`. The `v*` tag triggers GitHub Actions: publish to npm (trusted publishing; the main package, then `@fgjcarlos/tessera-mcp`), create the GitHub release with the notes from that CHANGELOG section, and deploy the docs. A new npm package needs its trusted publisher configured on npmjs.com (package → Settings → Trusted publishing: GitHub Actions · `fgjcarlos/tessera` · `release.yml`) or a first manual publish: do that once for `@fgjcarlos/tessera-mcp` before its first release.
3. **Refresh the Node-RED Flow Library**: it doesn't pick up new npm versions reliably, and the editor's *Manage palette* installs from its catalogue. Once the version is on npm, submit the module again at <https://flows.nodered.org/add/node> (signed in) and check that `catalogue.nodered.org/catalogue.json` lists the new version. Until then, users get the previous version from the palette.

## Boundaries

- Don't change the WebSocket protocol or the message contract without an issue discussing it.
- Don't add telemetry, network calls to third parties or CDNs: dashboards often run offline on plant networks.
- Don't edit `LICENSE` or rewrite git history.

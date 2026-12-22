# Contributing to Tessera

Thanks for helping! Every contribution counts: bug reports, ideas, docs fixes, new widgets.
Issues and pull requests are welcome in **English, Spanish or Portuguese**.

## Ways to help

- **Found a bug?** [Open a bug report](https://github.com/fgjcarlos/tessera/issues/new?template=bug_report.yml).
- **Have an idea or need a widget?** [Request a feature](https://github.com/fgjcarlos/tessera/issues/new?template=feature_request.yml).
- **Want to code?** Look for issues labelled [`good first issue`](https://github.com/fgjcarlos/tessera/labels/good%20first%20issue) or [`help wanted`](https://github.com/fgjcarlos/tessera/labels/help%20wanted). Comment on the issue first so we don't duplicate work.

For larger changes (new widgets, protocol or API changes), please open an issue to discuss the design before writing code.

## Run it locally

Requirements: Node.js 22.9+. Node-RED 5 comes with `npm install` (devDependency), so `dev:nr` and `e2e` don't need a global install.

```bash
git clone https://github.com/fgjcarlos/tessera.git
cd tessera
npm install          # installs every workspace (ui, docs)
npm run build        # builds the dashboard into dist/
npm run dev:nr       # test Node-RED with a demo flow
```

Open the editor at http://127.0.0.1:1890 and the dashboard at http://127.0.0.1:1890/tessera.

| Command | What it does |
|---|---|
| `npm run dev:ui` | Dashboard with hot reload on http://localhost:5180 (needs `dev:nr` running) |
| `npm run docs:dev` | Docs site with hot reload |
| `npm test` | Runtime tests |
| `npm run e2e` | End-to-end tests with Playwright (run `npm run build` first; install Chromium once with `npx playwright install chromium`). It runs on Node-RED 5; CI also runs it on 4, the declared minimum (locally: `npm i --no-save node-red@4 && npm run e2e`, then `npm ci` to restore 5) |
| `npm run docs:shots` | Retake the screenshots of the docs and the README (`docs/public/img/*.jpg`, `.github/assets/screenshot-*.png`) from a throwaway Node-RED and a fixed demo flow (`docs/shots/`; needs Chromium like `e2e`). Run it when the UI they show changes and commit the images; it is not part of `check` or CI |
| `npm run docs:gif` | Re-record the animation of the README (`.github/assets/builder.gif`, and `docs/public/video/builder.webm` for the docs home): the builder on the demo flow, one captured frame per step, encoded with `ffmpeg` (needs it on the PATH, and Chromium like `e2e`). About a minute; run it when the builder's look changes enough to show in it, and commit the file; not part of `check` or CI |
| `npm run docs:promo` | Recompose the README images `migration.jpg` and `devices.jpg` and the social card (`docs/public/og.png`) from live screenshots. It installs the old Dashboard 1 in a temp folder, so it needs the network; not part of `check` or CI |
| `npm run format` | Format the code with Prettier |
| `npm run check` | Everything CI runs: format, tests, builds |

To try your local build in your own Node-RED, run `npm install /path/to/tessera` from `~/.node-red` and restart Node-RED.

## Project layout

| Path | What |
|---|---|
| `nodes/` | Node-RED runtime (`tessera.js`) and editor definitions (`tessera.html`) |
| `ui/src/widgets/` | One Svelte component per widget |
| `ui/src/lib/` | Client store and WebSocket, theme, icons, formatting |
| `ui/src/tokens.css` | Design tokens: the only place colors are defined |
| `docs/` | Documentation site (Astro Starlight). Component pages live in `docs/src/content/docs/components/` |
| `test/` | Runtime tests (`node:test`) |
| `e2e/` | End-to-end tests (Playwright): a throwaway Node-RED, flow fixtures in `fixtures/`, specs in `specs/` |
| `dev/` | Settings and demo flow for the test instance |

The architecture and protocol are described in [DESIGN.md](DESIGN.md).

## Pull requests

1. Fork the repo and create a branch from `main`: `git checkout -b fix/slider-rounding`.
2. Make your change. Keep it focused: one fix or feature per PR.
3. Run `npm run check` and make sure it passes.
4. If you changed how something looks, add a screenshot to the PR.
5. If you changed behavior, update the docs page and `CHANGELOG.md` (under *Unreleased*).
6. Open the PR and fill in the template.

### Commit messages

We use [Conventional Commits](https://www.conventionalcommits.org): `feat(button): add loading state`, `fix(chart): keep legend in sync`, `docs: ...`, `chore: ...`.

### Design guidelines

Tessera's main promise is that it **looks good by default**. When touching UI:

- Use the design tokens (`var(--accent)`, `bg-surface`, `text-muted`…). Never hardcode colors.
- Check both dark and light themes, and a phone-width screen.
- Prefer fewer, well-designed options over many settings.
- Keep the bundle small. Discuss new runtime dependencies in an issue first.

## Using AI coding agents

AI-assisted contributions are welcome. Point your agent to [AGENTS.md](AGENTS.md): it explains the architecture, conventions and the checks to run. You remain responsible for the change: review it, run it and test it before opening a PR.

## Code of conduct

This project follows our [Code of Conduct](CODE_OF_CONDUCT.md). Be kind.

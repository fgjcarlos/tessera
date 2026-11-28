# Changelog

All notable changes to this project are documented here.
The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the project uses [Semantic Versioning](https://semver.org).

## [Unreleased]

## [0.1.2] - 2026-11-28

### Changed

- Republished so the Node-RED Flow Library can index the package (no code changes).

## [0.1.1] - 2026-11-28

### Fixed

- Node definitions in the editor are now static literals, so the Node-RED Flow Library can list the nodes.
- npm package page shows the English README (translations moved to `i18n/`).
- READMEs: install from the palette, examples, no longer "not yet published".

## [0.1.0] - 2026-11-28

First public preview.

### Added

- First widgets: stat, gauge, chart, button, switch, slider.
- Pages, 12-column responsive grid, dark/light themes and four accent colors.
- Uniform message contract: `msg.payload`, `msg.ui`, per-browser messages with `_client.id`.
- Server-side state replay for new clients, including chart history.
- Button styles (solid, soft, outline, ghost), colors, sizes, icons, loading state and inline confirmation.
- 2,400+ Lucide icons loaded on demand, with an icon picker in the editor.
- Documentation site with live component demos.
- Example flow (Import → Examples) with a simulated plant.

[Unreleased]: https://github.com/fgjcarlos/tessera/compare/v0.1.2...HEAD
[0.1.2]: https://github.com/fgjcarlos/tessera/compare/v0.1.1...v0.1.2
[0.1.1]: https://github.com/fgjcarlos/tessera/compare/v0.1.0...v0.1.1
[0.1.0]: https://github.com/fgjcarlos/tessera/releases/tag/v0.1.0

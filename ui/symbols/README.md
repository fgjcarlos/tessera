# Core symbols

The sources of the `core/*` synoptic symbols (#111, #113). A symbol is `<id>.svg` + `<id>.json`; the build copies them to
`dist/symbols/core/`. The format is in `DESIGN.md` → _HMI: sinópticos_ §1; **`test/symbols.test.js` checks every rule
below on every file here**, so a new symbol that breaks one fails `npm test`.

Style: **Duotone**. Engineered line drawing with quiet depth: a 2-unit contour, 1-unit details at half opacity, and a
tint built from stacked fill opacities. Everything is one state colour in three strengths, so grey stays grey and an
alarm lights the whole drawing. All symbols are original drawings (no third-party libraries); the SVG is the source.

## Grid and boxes

- Coordinates snap to the 5-unit grid; the symbol box is a multiple of 10 (`viewBox="0 0 <w> <h>"` equals the manifest
  `size`). Tangent points (a nozzle meeting a circle) may be fractional.
- **Process axis `y = 50`**: inlets and outlets of in-line equipment (pump inlet, fan, valve, heat-exchanger tubes) sit on
  it, so symbols line up when placed side by side. **Base `y = 90`**: rotating equipment stands on a 44 × 6 base plate
  from `y = 84` to 90. Vertical vessels and instruments use their own box (tank 80 × 120, bubble 60 × 60).
- **Nozzles** are **8 units wide** (two walls 8 apart, centred on the port) and end in a **16-unit flange**, the width the
  viewer's pipes (wall 8) meet without a reducer: tank, pump (inlet and outlet). A port sits on the flange line, at the
  nozzle's axis.
- Boxes in use: pump, motor, fan 80 × 90; control valve 60 × 70; tank 80 × 120; heat exchanger 100 × 100; ISA bubble
  60 × 60; stack light 40 × 100.
- A new symbol of a known kind reuses its box; ports go to the edge of the box, as normalised `x`/`y` in the manifest
  (never in the SVG).

## Stroke

| What                                   | Width         | Opacity | Notes                                            |
| -------------------------------------- | ------------- | ------- | ------------------------------------------------ |
| Contour (`body`)                       | **2**, on the root `<svg>` | 100 %   | the viewer copies `fill`, `stroke`, `stroke-width` from the root |
| Details: flanges, seams, shrouds, bolts | **1**         | **50 %** (`stroke-opacity: .5`) | on a `data-part="body"` group |
| Moving parts (`rotor`), `flow` lines   | 1 to 1.2      | 100 %   | never heavier than the contour                   |

`stroke-linecap` and `stroke-linejoin` go on the part group (round joins on blades and valve bodies, butt caps on details),
**never on the root**: the viewer does not copy them. Allowed widths: 1, 1.2 and 2.

## Colour and depth

The symbols carry **no hue of their own**: every part paints from `var(--sym-state, var(--hmi-normal))`, and the theme
(`canvas.theme`, rules in `src/tokens.css`) decides what that is. In **ISA-101** it is grey. In **Tessera** (`classic`, the
default) the viewer marks each symbol with `data-k` (`machine`, `shape` or `process`, `kindOf` in `src/lib/synoptic.js`): the
process side takes `--sy-medium` (the accent), machinery `--sy-machine` (`--series-2`), shapes `--muted`, and a stopped or stale
item `--muted`. A new symbol of rotating equipment (manifest tag `rotating`) or a new shape must be added to that map
(`test/synoptic-style.test.js` fails otherwise); nothing else changes in its SVG.

- Colour only through tokens, never hex, `rgb()`, `hsl()` or `url()`. A part takes the state colour with
  `style="stroke: var(--sym-state, var(--hmi-normal))"` (or `fill:`). The only other variables are
  `--hmi-alarm-1..4` (lamps) and `--sym-<prop>` of a `number` prop of the manifest.
- Plain `fill`/`stroke` attributes are `none` or `currentColor` (foreground ink, only for the hub, the `M`, bolts, ticks and
  the loop number).
- **Depth**: a `fill` group with `fill-opacity: .09` on the whole body, plus a `.07` highlight band (a narrow rect on the
  left of cylinders) where opacities add. Valve bodies and actuator domes use `.12`. `level` uses `.34` to `.38`.
- No gradients, filters, masks, patterns or `<defs>`/ids: ids collide when a symbol is inlined twice.
- A detail budget of about 12 features per symbol keeps it under 2 KB (the limit is 4 KB).

## Parts

`data-part` is the only hook the viewer has (all CSS lives in the widget): `body`, `fill`, `level`, `rotor`, `flow`, `value`,
`lamp`, `needle`, `slide`. The viewer animates them (one shared loop, easing, all off under `prefers-reduced-motion`); a symbol
never carries motion code, it only declares where a part pivots or how far it travels.

- `body`: contour and detail strokes, state colour.
- `fill`: tint and highlights, `stroke="none"`.
- `level`: **fill only** (`stroke="none"`): the viewer scales it with `scaleY(var(--sym-level))` from its bottom edge, so a
  stroke (a meniscus line) would be squashed. Needs a `number` prop `level`. The control valve's diaphragm uses it for the
  stem position.
- `rotor`: spins around its **bounding-box centre**: circles, or shapes with 4- or 6-fold symmetry. No 3-blade impellers
  (they wobble). Needs a `boolean` prop `running`. It spins up and coasts down with inertia; a diagram may also bind a
  numeric `speed` (0 to 1, by `span`: a drive) without the manifest declaring it.
- `flow`: dashed lines animated while `is-running` or `is-open`. **The dash period must divide 16** (the keyframe shifts
  16): `4 4`, `3 5`, `6 10`, `8 8`, `10 6`. Needs a `boolean` prop `running` or `open`.
- `value`: a `<text>` the viewer fills with the formatted value; **one per symbol** (the same text goes in every value
  node), empty in the file. Static labels (the `M` of a motor, the `101` of the bubble) are plain `<text>` without a part.
  Needs a `text` prop `value`.
- `needle`: **rotates** by a bound number around a **pivot the SVG declares**, in its own units. A group with the stroke
  and `style="transform-origin: 40px 50px; rotate: calc(var(--sym-level, 0) * 150deg - 75deg)"`: draw it pointing up and give
  the angle in the `calc` (the gauge sweeps ±75deg from pointing up, so it never lies on the dial's base line; the selector knob points at the lit position with
  `calc((var(--sym-pos3, 0) - var(--sym-pos1, 0)) * 45deg)`). Needs a `number` prop; the viewer eases it with a slight
  overshoot. Stroke only (a hub that does not turn is a plain circle next to it).
- `slide`: **translates** by a bound number over a **travel the SVG declares**: a group with the stroke and
  `style="translate: 0 calc(var(--sym-level, 0) * -30px)"` (x then y, in symbol units; the cylinder's piston and rod
  stroke 30 up). Everything that moves goes inside it (fills too); the viewer eases it like the needle.
- **Lamps** (`data-part="lamp"`): one state colour is not enough for three lamps, so a lamp has its own colour from a
  token (`--hmi-alarm-1`, `--hmi-alarm-2`, `--hmi-normal`) and its `fill-opacity` follows a numeric prop. Markup:
  `<rect data-part="lamp" stroke="none" style="color: var(--hmi-alarm-1); fill: currentColor; fill-opacity: calc(0.14 + 0.86 * var(--sym-red, 0))">`.
  It must be **fill-only** and set the token through `color` with `fill: currentColor`: the viewer's glow (a two-layer
  `drop-shadow`) follows `currentColor` and the lamp's own alpha, so an unlit lamp barely glows. Declare the props as
  `number` (a `boolean` only sets a class). A boolean tag also lights them (`true` → 1). A single lamp (LED) may take
  `color: var(--sym-state, var(--hmi-normal))` instead of an alarm token, so a rule can turn it red; a symbol with several
  lamps (stack light, mode indicator, selector) uses tokens, one per meaning. The tint of the housing around a lamp stays
  a `fill` part.

## Shapes

Symbols of `category: shapes` (rectangle, circle, line, arrow) **stretch to the item's width and height** without
letterboxing: their root carries `preserveAspectRatio="none"` (the viewer reads it from the file, and the test requires it
exactly for the shapes). The viewer then draws their strokes non-scaling (`vector-effect`) at 2 units (details 1), so the
contour keeps its weight whatever the box. A circle in a wide box is an ellipse. Never set `preserveAspectRatio` on any other
symbol: a drawing with proportions (a pump) must not be distorted.

## Format limits

- One `<svg viewBox>`, `xmlns`, root `fill="none" stroke="currentColor" stroke-width="2"`.
- ≤ 4 KB, and it passes `sanitizeSvg` unchanged. No `<style>`, `<script>`, SMIL, `<foreignObject>`, `<image>`, `<use>`.
- The manifest declares every prop the symbol reacts to (`boolean` → class `is-<name>`, `number` → `--sym-<name>` 0 to 1,
  `text` → the value part). `fault` is accepted by all equipment: it sets `is-fault`, and the viewer draws the fault look in every theme (red
  contour and tint from `tokens.css`, and the badge, solid rail and the word from `SynopticSignature.svelte`).
- Ids are lowercase with dashes. `core/valve` is the **control** valve (kept from #112); the other valves are
  `valve-manual`, `valve-onoff`.

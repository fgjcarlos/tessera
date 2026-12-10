---
title: Import an SVG diagram
description: "Bring a P&ID you already have (Inkscape, draw.io, an exported drawing) into a synoptic and bind its elements to tags: how to prepare the SVG, what it needs, and what is bound."
---

If your plant is already drawn, you do not have to redraw it with the [symbol library](/tessera/components/symbols/). Upload the SVG to the [media library](/tessera/guides/media-library/), add it to a [synoptic](/tessera/components/synoptic/) as an **image** and bind the **elements that have an `id`** to tags: a tank's colour, a valve's visibility, a text, a rotation, a level. It works without any symbol.

## Steps

1. **Upload** the SVG in the builder's media library (it is [sanitised](/tessera/guides/media-library/#svg-is-sanitised-on-upload) on the way in).
2. In the [synoptic editor](/tessera/guides/synoptic-editor/) click **Add image** (the picture button in the header), pick the file and place it. It is an ordinary `image` item: move and resize it like any other.
3. With the image selected, the right pane lists its **Elements**: every element with an `id`, as a tree. Click one to **highlight it on the canvas** and bind it with the same panel as a symbol.
4. **Apply**, then **Apply & deploy** in the builder.

## What an element can bind

Each element has the same bindings as a symbol's properties, with the same rules (`op`, `v`, `set`), scale, span and format:

| Property | Effect |
|---|---|
| `fill`, `stroke` | The colour of the rule that applies (`ok`, `warn`, `alarm`…), over the colour the file gives it. A group (`<g>`) colours the shapes inside it. The element keeps its own colour when no rule matches |
| `show` | A boolean tag: on shows the element, off hides it. It beats a `display:none` in the file, so a layer you hid in your drawing program can be **switched on** by a tag (an alarm overlay) |
| `text` | Replaces the text of a `<text>` or `<tspan>` (or the first one inside a group) with the formatted value, or the rule's text |
| `rotate` | The scaled value, in degrees, about the centre of the element |
| `level` | A number mapped to 0–1 by its `span` that **clips the element from the top**, as a tank fills from the bottom |
| rules: `blink`, `hide` | Blink the element, or hide it |

A tag with no value or bad quality greys the element and a stale one dims it, as for any symbol. An element can also have a **command** (`set`, `toggle`, `pulse`, `goto`, with `confirm` and the number to ask for): it becomes a button (pointer, focus, Enter and Space), and the flow gets `{ item, part, action, value }` on the node's output, where `item` is the image and `part` the element's id. As always, the browser only says which element was clicked; the action, the value and the tag come from the stored diagram.

## Prepare the SVG

- **Give an `id` to every element that must change**, and nothing else needs one. Use letters, digits, `_`, `-` and `.`, starting with a letter or `_` (up to 64 characters): `tank-1`, `V101_open`. An id the editor cannot use is listed greyed out. Ids must be unique, as SVG requires; for a repeated id the first element wins.
- **Group what moves together.** A tank drawn as several shapes becomes one `<g id="tank-1">`: binding `fill` on the group recolours every shape inside, `show` hides it all.
- **Draw states as layers.** An alarm halo, a "running" overlay or a "forced" marker can be separate groups, hidden in the file; bind `show` on each one to a boolean tag.
- **Texts**: keep a placeholder in the `<text>` (`--`, `000.0`) with the right font and size; the binding replaces only the text. Convert nothing to outlines that you want to change.
- **Size**: the image is fitted to its box in the synoptic by the SVG's `viewBox` (or its `width` and `height`), so set a `viewBox` that crops tightly to the drawing.
- Avoid what the [sanitiser](/tessera/guides/media-library/#svg-is-sanitised-on-upload) drops: `<style>` blocks and `class`-based styling (put `fill`, `stroke` and `style=""` on the elements), scripts, animation, `<foreignObject>` and links to other files. A `<style>` block is the usual reason a drawing looks different after the upload: export with **inline styles**.

### Inkscape

- Select an object and open **Object → Object Properties** (`Ctrl+Shift+O`): the **ID** field is the id. Press **Set**. Inkscape gives every object an id like `path1234`: rename the ones you bind.
- **Layers** (and groups) get an id too; a layer you hid with the eye icon is saved with `display:none`, which `show` can switch on.
- Save as **Plain SVG** (not *Inkscape SVG*) to leave out its editor data; the sanitiser drops that anyway.

### draw.io (diagrams.net)

- The ids of draw.io shapes are not a name you choose, and the exported SVG does not carry them reliably: the practical way is to export the SVG (**File → Export as → SVG**) and open it in Inkscape, or in any text editor, to set the `id` of the elements you bind.
- Labels exported as HTML use `<foreignObject>`, which the sanitiser drops (the text would be missing). Untick **Formatted Text** on the labels that matter, so they export as plain SVG `<text>`, and check the result in the editor's canvas.
- Leave **Include a copy of my diagram** off: it only makes the file bigger.

### Other tools

Illustrator can use the layer names as ids (*Object IDs: Layer names* when saving as SVG) and encodes characters it cannot put in an id as `_x20_`; rename the ones you bind. Any program that lets you set an `id` or a name on an object will do; check the file in the editor's **Elements** list, which shows exactly what the runtime will see.

## What happens at deploy

- The runtime reads the **sanitised** file from the media library and keeps only the `parts` whose id exists in it. The others are dropped and logged as a warning on the node (*parts dropped, no element with that id in media/…*), and their tags are not followed. If you upload another version of the file, **deploy again** so the runtime reads its ids.
- The browser downloads the sanitised file from the dashboard and draws it inline (not as an `<img>`), so its elements can change. The ids are scoped per image: the same file can be imported twice, on the same synoptic or on several, without clashes.
- Elements with bindings count as items toward the synoptic's [limits](/tessera/components/synoptic/#limits) (500 items and parts), and their tags toward the 500 tags.
- The drawing code is a small chunk (`SynopticSvg`) that a synoptic loads when it has an `image` item at all: it also draws plain pictures, and an SVG without bound elements is not inlined.

## Limits and good to know

- The inlined drawing is only as safe as the sanitiser, which is the only barrier, so the dashboard serves (and inlines) only what the sanitiser makes of the stored file, even for one put in the media folder by hand (a file it refuses is a 404). Tests cover: no script, no handlers, no `foreignObject`, only same-document or raster `data:` references, no `xml:base`, and no `style` or attribute that loads a resource (`url()` to another file, `image-set()`, `image()`, `cross-fade()`, `element()` and `src()` are dropped, and so are custom property definitions, the only way `var()` could be made to hold a URL).
- Only SVG files can have bound elements; a PNG or JPEG is a plain picture.
- The editor reads the file again each time you select the image, so the list matches what you uploaded last.

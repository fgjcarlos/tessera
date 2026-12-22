---
title: Language
description: The interface in English, Spanish and Brazilian Portuguese, how the language is picked, and what is translated.
---

The dashboard's own texts are in **English**, **Spanish** and **Brazilian Portuguese**: buttons, empty states, alarm actions, validation errors, tooltips and what a screen reader says.

## How the language is picked

By default each browser gets its own: an operator with a browser in Spanish sees the dashboard in Spanish, with nothing to set up. A browser in any other language gets English.

To show the same language on every screen, fix it for the dashboard with **Language**, in the `tessera-base` node or in the builder (*Dashboard settings → Appearance*):

| `lang` | Interface |
|---|---|
| empty (default) | Each browser's language |
| `en` | English |
| `es` | Spanish |
| `pt` | Brazilian Portuguese |

**Numbers and dates** follow it: `21.5` in English is `21,5` in Spanish. With no language fixed they use the browser's own regional format, also in languages Tessera is not translated to. A CSV export is the same in every language.

## What is not translated

- **What you write**: titles, labels, options, units, states, alarm texts and messages from the flow. Write them in the language of the people who read them. The default labels of the buttons (*Submit* and *Cancel* in a form, *Cancel* in a dialog, *Add* in a table) are translated until you change them, and so are the names and states of the [equipment](/tessera/components/equipment/) templates.
- **The builder, the synoptic editor and the Node-RED dialogs**, which are in English for now.
- **[Extension widgets](/tessera/guides/widget-package/)**, whose texts are their package's.

A browser downloads only its own language (about 5 KB), and one in English downloads none.

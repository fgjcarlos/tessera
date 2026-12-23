---
title: Language
description: The interface in English, Spanish and Brazilian Portuguese, how the language is picked, and what is translated.
---

The texts of the dashboard, the visual builder and the synoptic editor are in **English**, **Spanish** and **Brazilian Portuguese**, and so are the dialogs of the nodes in Node-RED: buttons, empty states, alarm actions, validation errors, tooltips, the builder's panels and what a screen reader says.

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
- **The help of the nodes** in the Node-RED editor, which is in English for now.
- **What the builder puts in a new widget or page template**, such as the label *Temperature*: it is content of your flow from then on, so change it there. The reasons that come from Node-RED itself or from a template file that cannot be read are in English too.
- **[Extension widgets](/tessera/guides/widget-package/)**, whose texts are their package's.

## The builder

The builder follows the same rule as the dashboard: **Language** if it is set, else your browser's. The search of the component palette finds a widget by its name in your language and in English, with or without accents, so *grafica* and *chart* both find the chart.

The Node-RED palette, [`catalog.json`](/tessera/guides/ai-agent/) and these docs keep the English names.

In the synoptic editor, the names and the search of the symbols work in the same way. The ids of a diagram and the properties of a symbol (`level`, `running`) are the ones of the [stored diagram](/tessera/guides/synoptic-editor/), the same in every language.

## The Node-RED editor

The dialogs of the nodes, the *Tessera* sidebar, the audit log and the panel doctor follow the language of the Node-RED editor (*User settings → View → Language*), not the dashboard's: Spanish and Brazilian Portuguese, and English in any other. The names of the nodes in the palette are the same in every language.

## What it weighs

A browser downloads only its own language: about 5 KB for a dashboard, and 23 KB more in the builder. One in English downloads none.

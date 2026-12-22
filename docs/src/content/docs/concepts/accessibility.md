---
title: Accessibility
description: What Tessera does for keyboard and screen reader users and for contrast, how it is tested, and what depends on you.
---

The widgets are built to be used with a keyboard and a screen reader, and to be read in both themes. The reference is WCAG 2.2, level AA. This page says what is covered and what is not: it is not a certificate of conformance.

## What the widgets do

- **Keyboard.** Every control can be reached with **Tab** and used without a mouse, and the focus is always visible. Lists of options, segmented buttons and sliders use the arrow keys; bars, slices and synoptic symbols that can be clicked work with **Enter** and **Space**.
- **Screen readers.** Controls have a role, a name (the widget's label) and a value with its unit. A gauge, a progress bar and a chart say their values as text. A **new alarm is announced** while the page is open; the ones already in the list when you open it are not.
- **Contrast.** Text, state colours and the accent reach 4.5:1 on every surface in both themes. A [custom accent](/tessera/concepts/theming/) is adjusted to reach it too.
- **Not only colour.** States and alarms also have an icon or a text.
- **Reduced motion.** With *reduce motion* on in the system, transitions and blinking stop.

## The builder

The [builder](/tessera/builder/#without-a-mouse) can be used with the keyboard alone. In the [synoptic editor](/tessera/guides/synoptic-editor/#limits), drawing a pipe and resizing an item still need a mouse.

## What depends on you

- **Give every widget a label.** It is the name a screen reader says.
- **Describe images** with their alternative text.
- **Template and Embed widgets, and custom CSS,** show your own content: Tessera can't check it. In CSS, use the [design tokens](/tessera/concepts/theming/) to keep the contrast.
- **A synoptic's drawing** is read symbol by symbol, by its name or tag. Name the symbols that matter.

## How it is tested

Every change runs [axe](https://github.com/dequelabs/axe-core) on the pages of the widget and HMI examples, which use every type of node, in both themes, and a test measures the contrast of the colours with every accent preset. The builder is checked the same way: the inspector of every widget type, its panels and dialogs, and the synoptic editor. Automatic tools find only part of the problems. The one rule turned off asks that a button's name contain all the text in it: an equipment card or a synoptic symbol is named by what it is and its state, not by every number it shows.

Found a barrier? [Open an issue](https://github.com/fgjcarlos/tessera/issues) with the widget, the browser and the assistive technology you use.

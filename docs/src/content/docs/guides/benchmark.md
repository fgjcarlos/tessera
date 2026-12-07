---
title: Tablet benchmark
description: "How to measure a Tessera dashboard on the real device without dev tools: an importable heavy dashboard with an on-screen measurement panel, the protocol for each metric, and an empty results table to fill with the numbers."
---

This page is the way to measure a Tessera dashboard on a plant-floor tablet, and the place where the numbers go. The [results](#results) hold the first measurements, on one tablet; **what is not in that table has not been measured, and nothing here claims more than the table shows.**

The local socket benchmark (`npm run ws-size`) counts the bytes the server sends and stops when the message is received. What a person feels also includes parsing, rendering and the device. The benchmark below runs **in the tablet's own browser**, on the dashboard itself, and needs no dev tools, no cable and no extra software.

## What is measured and why

| Metric | What it is | Why it matters |
|---|---|---|
| **Time to first value** | From the start of the page load to the frame in which the first value is painted. | The wait of an operator who opens, or reloads, the dashboard. It includes the `init` message, which carries every widget of every page and each chart's history. |
| **Payload → repaint** | From the moment the server stamps a `msg.payload` to the frame painted after the browser applied it (median, p95, max; one sample per tick). | The delay between the plant changing and the screen showing it, rendering included. |
| **Memory** | The JS heap of the tab (`performance.memory`) at the start, now and at its peak; `n/a` where the browser does not expose it. | A dashboard left open for a shift must not grow without limit. |
| **Reconnect / recovery** | Two numbers per lost connection: how long the dashboard's status pill was away from *Live*, and the *data gap* (from the last value before the loss to the first value after it). | What happens when the Wi-Fi drops and comes back. |

Each is taken in the situations the protocol below describes: the demo flow against a multi-page dashboard, with the chart history full (`maxPoints`), after a simulated shift, and with a deliberately slow client.

## What is in the box

Two importable flows, in the editor under **Menu → Import → Examples → @fgjcarlos/node-red-tessera → 06 Benchmark**:

- **Tablet benchmark**: a heavy dashboard of 6 pages, each with 3 charts, 6 stats and 2 gauges (66 widgets, 18 charts of up to 2000 points), the same shape as the `6 pages, 18 charts at 2000 points` case of `npm run ws-size`, fed by simulators. Comparable with that case, not identical: its values and labels are its own. The first page, **Benchmark**, has the measurement panel, a **Feed rate** selector and a **Fill every chart to maxPoints** button.
- **Benchmark panel**: only the measurement panel, on its own page, with a heartbeat of one tick per second. Import it **next to** another flow to measure that one: the demo (`tessera-demo`), or your own dashboard.

Both are plain Tessera nodes (a Template widget, a dropdown, a button, function nodes): nothing is added to the dashboard's code. Nothing contacts another host and nothing is stored: the panel computes everything in the page, and the only traffic it adds is its own ticks and a clock ping every 30 seconds.

**The feed.** The simulators run on a *tick*. One tick is one new sample for every widget, so 3600 ticks are one hour of a plant with 1 Hz sensors. **Feed rate** sets how many ticks per second:

| Rate | Meaning |
|---|---|
| Paused | The widgets stop; the panel still gets a beat every second, which it needs to notice a lost connection. |
| 1 tick/s | A live plant. The default after a deploy. |
| 5 ticks/s | A busier one. |
| 16 ticks/s | An 8 h shift of 1 Hz sensors (28 800 ticks) in 30 minutes. |

An accelerated shift reproduces the number of updates, redraws and chart insertions of a shift, not what only a real day brings (the tablet warming up, the Wi-Fi sleeping, the battery). For that, leave the feed at 1 tick/s for 8 hours.

**Fill every chart to maxPoints** back-fills every chart with 2000 points (`maxPoints`, the default) in one go. By itself, a chart reaches 2000 points after 2000 ticks.

## Setup

1. **Pick the versions you measure and write them down.** The panel prints Tessera's version in its results; Node-RED prints its own in the first lines of its log (`Node-RED version`). The copied text leaves `Node-RED: (fill in)` and `(host)` blank on purpose: the browser cannot know them, so complete them by hand. Which Tessera matters: a version that sends every widget's updates to every browser, whichever page it shows, behaves differently from one with per-page subscriptions ([#204](https://github.com/fgjcarlos/tessera/issues/204)). Either can be measured; **record which one it was**, and repeat the same protocol on the other to compare them.
2. **Import one flow and deploy.** Importing *Tablet benchmark* adds its 6 pages to the dashboard of every other example, and a dashboard is one thing for the browser: import it alone (or with the one flow you mean to compare it to) for a clean measurement. Run Node-RED on the machine you will use in production, or as close as you can get, and reach it **over the network** the tablet will use.
3. **Prepare the tablet.** Charged or plugged in, screen set to stay on, no battery saver, other apps and tabs closed, the browser the plant uses.
4. **Open the page by its address**, not by navigating to it from another page: `http://<node-red-host>:1880/tessera/#/benchmark` (or `#/benchmark-panel` for the panel alone; use your dashboard's path if it is not `/tessera`). The time to first value counts from the page load.
5. **Keep that tab visible.** A browser slows or pauses a page in the background. The panel only measures while its page is the one on screen: the other pages of the flow are there to weigh on the dashboard, not to be looked at. It ignores samples taken while the tab is hidden.

## The protocol

Run each step on the tablet and repeat it at least three times; write down every run, not only the best one. **Reset** clears the latency, recovery and memory figures of the previous run (the time to first value stays until the page is reloaded). **Copy results** writes everything the panel knows as text in the box under the buttons and copies it to the clipboard where the browser allows it. Over plain HTTP it often does not: press and hold the text to select it.

### 1. Demo flow and multi-page installation

For each flow, deploy it alone, wait a minute, then take the four metrics at the default rate, 1 tick/s:

- **Demo flow**: import `tessera-demo` and **Benchmark panel**; open `#/benchmark-panel`.
- **Multi-page installation**: import **Tablet benchmark** and nothing else; open `#/benchmark`.

### 2. Time to first value

1. Cold: close the tab, clear the site's data (or use a private window) and open the address. Read **Time to first value**.
2. Warm: reload the page and read it again. Reload at least five times and use the median. Next to the number the panel shows the navigation type and the browser's own DOMContentLoaded and first contentful paint, for context.
3. After a deploy, let the page settle before reloading: a deploy sends everyone a new `init`.

### 3. Payload → repaint

Leave the page open at the chosen rate for at least two minutes after **Reset**. The panel shows the median, p95 and max of the delay and how many samples it has. It also shows the estimated **clock offset** and its error bar: read the delay as *the figure ± that error*. The **spread (p95 − median)** does not depend on the offset at all. [How it is measured](#how-each-number-is-measured) explains why.

### 4. Memory after a shift

1. Pick **16 ticks/s**, press **Reset** and note the memory at the start.
2. Leave it for 30 minutes (28 800 ticks, an 8 h shift of a 1 Hz plant). **Feed** shows the ticks and the equivalent hours.
3. Read **Memory**: now, start and peak, then **Copy results**. The browser garbage-collects, so the number goes up and down: look at it a few times and write the range, not one reading.

Where the panel says `n/a` the browser does not expose it (Safari on an iPad does not). Read the tab's memory from the operating system's own tools if you can and say how in the notes, or leave it empty.

For a real-time soak, leave the feed at 1 tick/s for 8 hours and read the same figures.

### 5. With the chart history full (`maxPoints`)

1. With **no tablet connected**, open the dashboard on a laptop and press **Fill every chart to maxPoints**. It sends about 36 000 chart points: pressing it with the tablet open measures that burst (the panel will show it in the latency), not a full dashboard.
2. Wait for the fill to finish (a few seconds) and repeat steps 2 to 4 on the tablet: the `init` it receives now carries 18 charts of 2000 points each.

### 6. With a deliberately slow client

The aim is a client that cannot keep up, to see how the panel's numbers degrade and where it breaks. Two ways; say which one you used:

- **A second, older device.** The most honest one: open the same address on an old tablet or phone and run steps 1 to 5 on it, then compare it with the tablet you care about.
- **Throttling on a laptop**, as a comparison and nothing more: in Chrome's DevTools, *Performance* tab, set **CPU: 4× slowdown** (or 6×), and in the *Network* tab a slow profile (for example *Slow 4G*), then reload. Chrome emulates a slower machine on a fast one; it is not the real device. Write *laptop, 4× CPU throttle* in the device column, never the laptop's name alone.

Run it at **16 ticks/s** as well: that is where a slow client falls behind. **Feed** then shows how many ticks the panel painted of the ones sent (the others reached it merged into one frame).

### 7. Losing Wi-Fi

1. With the feed at 1 tick/s, press **Reset**.
2. On the tablet turn the Wi-Fi off (or switch on airplane mode), wait ten seconds, then turn it on again. Keep the tab in front with the screen on the whole time.
3. When values arrive again, read **Reconnect / recovery**. It lists every recovery with the **status pill away** time (from the pill leaving *Live* to *Live* again) and the **data gap** (from the last value before the loss to the first one after it, which is what an operator lives through). Repeat three times.

The server sends a heartbeat every 5 seconds, and the dashboard shows *Reconnecting* after 15 seconds without hearing anything ([#243](https://github.com/fgjcarlos/tessera/issues/243)). So **the pill leaves *Live* about 15 seconds after the data stops**, and *status pill away* is measured from that moment: the **data gap** is what the operator lived through, and is about 15 seconds longer. Then the dashboard retries with a growing delay (0.3 s, 0.6 s… up to 5 s), so a recovery is not only how long the network was down: it also waits for the next attempt. On a Tessera without the heartbeat (before #243) the pill could *stay Live* while data had stopped; the panel says so if it happens, and then the data gap is the number to use.

Do not deploy during this step: a deploy also interrupts the data.

## How each number is measured

- **Time to first value.** `performance.now()` is the time since the navigation started. When the panel receives its first message (the dashboard hands every widget its last stored value right after `init`) it writes it on screen and waits for the frame after that: the callback of `requestAnimationFrame` runs before the browser paints, and a timer set inside it runs after. That instant, in milliseconds since the start of navigation, is the number. It needs the page loaded by its address with the tab visible, and it stops at the browser's paint: the screen's refresh is out of reach.
- **Payload → repaint.** The flow's clock puts the server's `Date.now()` in every tick (`ts`). When the panel has received the tick, written it on screen and the next frame is painted, it reads its own `Date.now()`. The difference is the delay **plus** the difference between the two clocks, which are never the same. To remove it, the panel asks the server what time it is: a ping, five times at the start and every 30 seconds after, answered by the flow with `_client` so that only that browser gets it. From the ping with the shortest round trip, `offset = server time − (send time + round trip / 2)`. That estimate is wrong by at most half the round trip, which the panel shows next to it. The corrected delay is `now + offset − ts`. Since the offset is the same for every sample, the **spread** between them needs no correction. The panel does not count the stored value it gets when it loads, the first one after a reconnection (neither is live) or the ones that arrive in the 3 seconds after a recovery (the server's backlog). It keeps the newest 600 samples.
- **Memory.** `performance.memory.usedJSHeapSize` every 5 seconds, where the browser has it. It is the JavaScript heap of this tab; Chrome rounds it on purpose, and it leaves out images, canvas and the rest of the browser, so it is a lower bound of what the tab uses.
- **Reconnect / recovery.** Every 100 ms the panel reads the dashboard's own status pill (*Live*, *Reconnecting*, *Connecting*) from the page, and it watches for a feed that stopped for 3 seconds. The pill time runs from the pill leaving *Live* to being *Live* again (resolution 100 ms). The data gap runs from the last value seen before to the first one after, so it carries up to one tick interval. If the pill is not found (its markup changed) the panel says so and reports only the data gap.
- **After a reconnection or a deploy.** The dashboard sends `init` again and mounts the panel again. The panel keeps its numbers on the page, so they survive that; reloading the page starts from zero.

## Limits

- The panel only measures while its own page is on screen; it cannot see what happens on pages that are not shown.
- It measures up to the browser's paint. The screen's own latency after that is out of its reach, and `Date.now()` has a resolution of a millisecond (coarser in some privacy modes).
- The clock offset is an estimate with an error bar; a link that takes a different time each way is not corrected.
- The simulators' data is a wave plus noise. A real plant's data changes and arrives differently: this measures a dashboard of this shape and size, not yours. To measure yours, import **Benchmark panel** next to it.
- The panel's own work (a write per tick, a refresh every half second) is part of what is measured. It is small, but it is not zero.
- Nothing here runs in CI: it needs a real device.

## Results

One row per run and metric. The device is written as it is, with the browser and its version, the Node-RED machine and version, the Tessera version the panel reports, the flow and the scenario, and in the notes anything odd. When you add a run, paste the text of **Copy results** next to the table if you can.

All runs below used the same Node-RED (5.0.10, on a VPS) and the same Tessera: 0.7.0 with [#235](https://github.com/fgjcarlos/tessera/issues/235) and [#204](https://github.com/fgjcarlos/tessera/issues/204) (per-page state) on, except run 4, which also has [#243](https://github.com/fgjcarlos/tessera/issues/243) (heartbeat). Dates are 2026-12-07.

### TCL 14" Android tablet

Chrome 158 in desktop-site mode, which reports `Linux x86_64` as the platform. Screen 800×1200 at 2×, 8 cores, 8 GB.

**Run 3: full charts, accelerated shift.** Flow *Tablet benchmark* with every chart filled to `maxPoints`, 16 ticks/s. 32 946 ticks sent, about 9.15 h of a 1 Hz plant, in about 34 minutes; 32 355 painted (the rest reached the panel merged into another frame).

| Metric | Value | Notes |
|---|---|---|
| Time to first value | 703 ms | Browser's own DOMContentLoaded 133 ms, first contentful paint 188 ms. |
| Payload → repaint | median 37 ms, p95 50 ms, max 131 ms, min 20 ms | Last 600 samples; clock offset 28 ± 14 ms. |
| Round trip (clock ping) | 27 / 30 ms | |
| JS heap | not measurable | `performance.memory` stayed at 9.5 MB from the start to the peak: this device does not expose a usable value. |
| Recovery, Wi-Fi off for about 25 s | status pill stayed *Live*; data gap 25.47 s | The socket never noticed the loss, so the pill did not change. Fixed by [#243](https://github.com/fgjcarlos/tessera/issues/243) (WebSocket heartbeat): see run 4. One recovery, not three. |

**Run 4: Wi-Fi loss with the heartbeat.** Same tablet, Tessera with [#243](https://github.com/fgjcarlos/tessera/issues/243) (heartbeat) on top of #235 and #204, 2026-12-07 22:09. Airplane mode, then back.

| Metric | Value | Notes |
|---|---|---|
| Recovery #1, airplane mode | status pill away 69.61 s, data gap 84.67 s | The pill left *Live* about 15 s after the data stopped (84.67 − 69.61 ≈ 15.1 s, the 15 s watchdog) and the dashboard recovered by itself. One recovery, not three. |

This run's latency figures (median 60 ms, p95 143 ms, clock offset 399 ± 14 ms against 28 ms before) are not comparable with the table above: the tablet's clock most likely resynced after airplane mode, so they are left out.

**Run 2: short run.** Same tablet and flow, 16 ticks/s, 655 ticks (about 41 s, 0.18 h simulated), 613 painted. Network reported by the browser: 4g.

| Metric | Value | Notes |
|---|---|---|
| Time to first value | 483 ms | DOMContentLoaded 119 ms, first contentful paint 172 ms. |
| Payload → repaint | median 34 ms, p95 46 ms, max 163 ms, min 17 ms | 600 samples; clock offset 4 ± 14 ms. |
| Round trip (clock ping) | 27 / 29 ms | |
| JS heap | 9.5 MB, flat | Start equal to peak. |

### Desktop baseline (not representative of plant-floor hardware)

Windows desktop, Chrome 158, 3840×2160 at 2×, 9 cores, 32 GB. Flow *Tablet benchmark*, feed paused (93 ticks, about 0.03 h). Included only as a reference for how fast the same page is on a fast machine.

| Metric | Value | Notes |
|---|---|---|
| Time to first value | 396 ms | DOMContentLoaded 102 ms, first contentful paint 128 ms. |
| Payload → repaint | median 20 ms, p95 23 ms, max 24 ms | 68 samples; clock offset 8 ± 12 ms. |
| Round trip (clock ping) | 24 / 26 ms | |
| JS heap | 11.0 MB | Start 16.2 MB, peak 17.8 MB. |
| Recovery | not measured | |

### What the results say

On this tablet, the payload → repaint delay stayed stable over a simulated 9 h shift: the median went from 34 ms in the short run to 37 ms after 32 946 ticks, with the charts full. The first value was painted in under a second (703 ms) when the page was loaded with every chart full. Memory could not be measured: `performance.memory` on Android Chrome stayed at 9.5 MB, so this run says nothing about heap growth. Before the heartbeat, losing the Wi-Fi was not detected: the status pill stayed *Live* for the 25 s the connection was down (run 3). With it ([#243](https://github.com/fgjcarlos/tessera/issues/243), run 4) the pill left *Live* about 15 s after the data stopped, matching the 15 s watchdog, and the dashboard recovered by itself; the operator still lived the whole data gap (84.67 s), of which the pill reported 69.61 s.

### Not measured yet

- The demo flow (`tessera-demo`) against the multi-page dashboard.
- A deliberately slow client.
- The same protocol without [#204](https://github.com/fgjcarlos/tessera/issues/204) (per-page state), to compare the two.
- Repeats: each figure above comes from one run (the recovery with the heartbeat is a single recovery), and the protocol asks for at least three.
- Memory by another route than `performance.memory`, and a real-time 8 h soak.

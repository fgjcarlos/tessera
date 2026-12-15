---
title: What Tessera is not
description: "The limits of Tessera: not a validated system, not compliant with 21 CFR Part 11 or EU GMP Annex 11 on its own, not a full SCADA, and an audit log for traceability only."
---

Tessera is a dashboard for Node-RED: operator panels, widgets wired to your flows, alarms, tag history and a visual builder. Knowing what it does **not** try to be helps you decide where it fits in your plant.

## Not a validated system

Tessera is not developed, tested or documented under a computerized system validation process (GAMP 5, IQ/OQ/PQ). There is no validation package, no supplier audit and no change control you can rely on for a regulated process. If your process needs a validated system, Tessera can show data next to it, but it is not that system.

## Not compliant with 21 CFR Part 11 or EU GMP Annex 11 on its own

Tessera does not target regulated customers such as pharmaceutical or food manufacturers. It has no electronic signatures, no signed confirmation of commands, and no tamper-evident records. Installing it does not make a Node-RED system compliant with 21 CFR Part 11 or EU GMP Annex 11, and nothing in these docs should be read as a compliance claim.

## Not a full SCADA

Tessera shows values and sends commands through Node-RED; it does not replace the parts of a SCADA or control system that keep a process safe and running:

- **Control and interlocks** belong in the PLC or controller. A dashboard command is a request your flow passes on, not a safety function.
- **Safety systems** (emergency stops, safety instrumented functions) must never depend on a dashboard, a browser or a network.
- **Availability** is that of your Node-RED instance: Tessera adds no redundancy or failover of its own.

## The audit log is for traceability

The [audit log](/tessera/guides/audit-log/) records who changed which dashboard and who acknowledged or shelved which alarm, so you can find out what happened. It is a plain append-only file with no cryptographic guarantee: anyone with access to the Node-RED machine can read, edit or delete it. It is not an audit trail for a regulated record.

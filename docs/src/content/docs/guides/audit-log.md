---
title: Audit log
description: "Who changed which widget, page or dashboard setting, and what it was before: an append-only log written by Node-RED on every deploy. How to view, filter and export it, where it is, what an entry holds, what is never written, retention and how to turn it off."
---

Tessera keeps a record of **who changed what** in your dashboards. Every deploy that changes a widget, a page or a dashboard setting adds one entry with the user, the time and, for each node, the values before and after.

:::caution[For traceability, not a validated system]
The audit log is a plain append-only file with no cryptographic guarantee: anyone with access to the Node-RED machine can read, edit or delete it. Tessera is not a validated system and is not compliant with 21 CFR Part 11 or EU GMP Annex 11 on its own. See [what Tessera is not](/tessera/what-tessera-is-not/).
:::

## When an entry is written

On **every deploy that changes a dashboard**: a **Deploy** from the Node-RED editor, an *Apply & deploy* from the [builder](/tessera/builder/#apply-and-deploy) and a change made through the Admin API (for example by the MCP server). A deploy that changes nothing of Tessera (a function node, the same flows again) writes nothing.

Node-RED tells Tessera who deployed: the user signed in to the editor (`adminAuth`) and the IP address of the request. Without `adminAuth` there is no user (`null`), and the IP is the only clue to who it was.

Changes made one flow at a time through the Admin API (`POST /flow`, `PUT /flow/:id`, `DELETE /flow/:id`) are attributed too, with `deploy` set to `flow.add`, `flow.update` or `flow.remove`. If Node-RED cannot tell who did it (for example a start with no request behind it), `user` and `ip` are `null`: Tessera never reuses the user of an earlier, rejected deploy.

When Node-RED **starts**, Tessera compares the dashboards with the state it saw last. A difference means the flows were changed while Node-RED was stopped (an edited `flows.json`, a restored backup): it is logged with `"source": "start"` and no user.

## Viewing and exporting it

In the Node-RED editor, open the **Tessera** tab of the sidebar and click **Audit log…** at the bottom. A panel shows the entries of the last 7 days, newest first, one row per changed node or alarm action, with the time, the user (or the IP when there is no user), the action, the node and, for a change, each setting as `before → after`.

Filter by:

| Filter | |
|---|---|
| **From**, **To** | UTC days, both included |
| **User** | Part of the user name, any case; `-` lists the entries with no user (no `adminAuth`, changes found at start, shelve expiries) |
| **Kind** | *Dashboard changes* (`config`) or *Alarm actions* (`alarm`) |
| **Page or widget** | Part of a node id or name, any case. A page id also finds the widgets placed on it (the page they had in that change, or the one they are on now); for alarms it looks at the rules node, the alarm id and its text |

The panel shows the newest 500 matching rows. **Export CSV** downloads all of them, up to the newest 100 000 (the panel says when the file was cut, and the response has `X-Tessera-Truncated: true`), as `tessera-audit-<from>-<to>.csv`, the same dialect as the [dashboard exports](/tessera/components/table/#export-as-csv): UTF-8 with a BOM so Excel reads accents, a cell starting with `=`, `+`, `-` or `@` prefixed with `'` so a spreadsheet does not run it as a formula, `before` and `after` as JSON. Columns: `time, kind, action, user, ip, source, deploy, dashboard, node, type, name, alarm, before, after, reason, until`.

Only editor users allowed to deploy (Node-RED's `flows.write` permission) can read the log: with `adminAuth`, a user with `permissions: "read"` is refused by Node-RED (`401`) and the panel says *You need permission to deploy (flows.write) to read the audit log*. Without `adminAuth` anyone who can open the editor can read it, as they can deploy.

The panel reads the admin API, so a script can do the same with an access token:

```sh
curl -H "Authorization: Bearer $TOKEN" \
  "http://localhost:1880/tessera/audit?from=2026-12-01&to=2026-12-14&kind=config&format=csv"
```

Without `format=csv` the answer is JSON: `{ "enabled": true, "rows": [ … ], "truncated": false }`, the same columns per row and at most 500 rows (`truncated` says there were more). With the audit log off (`tessera.audit.enabled: false`) the JSON has `"enabled": false` and no rows, and the CSV only its header row. A filter that is not valid (a date that is not `YYYY-MM-DD`, `from` after `to`, an unknown `kind`) is a `400` with `{ "error": "…" }`.

## Where it is

One file per day (UTC) in the Node-RED user directory:

```
~/.node-red/tessera-audit/2026-12-13.jsonl
~/.node-red/tessera-audit/state.json      (the last state seen, for the comparison at start)
```

Each line is one JSON object. Files are created readable by the Node-RED user only. Tessera only appends to them: no route or node edits or deletes an entry; only retention removes whole days.

If an entry cannot be written (disk full, no permission on the folder), Node-RED logs a warning and Tessera keeps the entry in memory, up to 1000 of them. The next write, of any entry, first writes the ones that waited, in order and with their own user and time; `state.json` is only updated once they are written. Entries still waiting when Node-RED stops are lost, but the changes they described are logged at the next start, with `"source": "start"` and no user.

## What an entry holds

```json
{
  "time": "2026-12-13T14:05:12.481Z",
  "kind": "config",
  "source": "deploy",
  "deploy": "full",
  "user": { "name": "ana" },
  "ip": "10.0.0.7",
  "changes": [
    { "dashboard": "b1", "id": "w1", "type": "tessera-gauge", "name": "Temperature", "action": "changed",
      "before": { "max": 80 }, "after": { "max": 100 } },
    { "dashboard": "b1", "id": "w2", "type": "tessera-chart", "name": "Trend", "action": "added",
      "before": null, "after": { "id": "w2", "type": "tessera-chart", "page": "p1", "label": "Trend" } }
  ]
}
```

| Field | |
|---|---|
| `time` | When it was written, ISO 8601 UTC |
| `kind` | `config` for dashboard changes |
| `source` | `deploy`, or `start` for changes found when Node-RED started |
| `deploy` | Node-RED's deployment type: `full`, `nodes`, `flows`, `reload`, or `flow.add` / `flow.update` / `flow.remove` for a single flow (`null` at start) |
| `user` | `{ name }` of the editor user, `null` without `adminAuth` |
| `ip` | IP address of the deploy request (`null` at start) |
| `changes` | One item per node: `dashboard` (its `tessera-base` id), `id`, `type`, `name`, `action` (`added`, `changed`, `removed`) |
| `before`, `after` | For `changed`, only the settings that differ (`null` for a setting that was not set). For `added` the whole node in `after`, for `removed` its last configuration in `before` |

### Alarm actions

Every **Ack** (one entry per alarm for **Ack all**), **shelve** and **unshelve** from an alarm list is logged too, with the dashboard user (see [users and roles](/tessera/guides/users-and-roles/)) and the time:

```json
{ "time": "2026-12-14T08:12:40.115Z", "kind": "alarm", "action": "shelved", "node": "r1", "alarm": "Tank/Level:>90",
  "text": "Tank high", "user": { "name": "ana" }, "reason": "sensor drift", "until": 1765700860115 }
```

| Field | |
|---|---|
| `kind` | `alarm` |
| `action` | `acknowledged`, `shelved` or `unshelved` |
| `node` | The `tessera-alarm-rules` node, or the `tessera-alarms` list when it is fed by a flow |
| `alarm`, `text` | The alarm id and its text |
| `user` | `{ name }` of the dashboard user, `null` without a login or for an expiry |
| `reason`, `until` | Shelve and unshelve only: the reason (for an unshelve `manual` or `expired`) and the end of the shelve, in ms |

An alarm acknowledged by a message from a flow, and a shelve ended because the alarm cleared, are not operator actions and are not logged; the alarm history shows them.

A dashboard covers the same nodes as a [version](/tessera/guides/version-history/#what-a-version-holds): the `tessera-base`, its pages and the widgets on them. Moving a node on the editor canvas or rewiring it is not a dashboard change and is not logged.

## What is never written

- **Credentials**: Node-RED keeps them apart and never hands them to Tessera.
- Any setting whose name looks like a secret (`password`, `secret`, `token`, `apiKey`, `credential`, `auth`…), at any depth: written as `"[redacted]"`.
- The user and password inside a URL (`rtsp://admin:pass@10.0.0.9/…` becomes `rtsp://[redacted]@10.0.0.9/…`).
- Query parameters of a URL whose name looks like a secret (`?token=…`, `&api_key=…`, `password=…`).

Changing only a secret is still logged: the entry shows `"[redacted]"` on both sides, so it says that it changed but not to what. To notice it, `state.json` keeps a salted hash of each secret (HMAC-SHA256 with a random salt stored in that same file); the value cannot be read from it and the hash is never copied to a day file.

:::note[Personal data]
User names and IP addresses identify people. Under the GDPR and similar laws, tell your users the log exists, why, and how long it is kept, and give access to it only to those who need it.
:::

## Settings

In `settings.js`:

```js
tessera: {
  audit: {
    enabled: true, // false: nothing is logged and no file is written
    days: 365,     // day files kept, today included; older ones are deleted (at start and when the day changes)
  },
},
```

Both are optional: the log is on by default and keeps 365 days. A `days` that is not a number of at least 1 logs a warning in Node-RED and 365 is used.

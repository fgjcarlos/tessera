---
title: Health endpoint
description: "GET /<path>/health: one JSON per dashboard with the Tessera and Node-RED versions, build, uptime, pages, stale tags and the browsers connected, for external monitors. Who may read it and the token in settings.js."
---

Each dashboard answers `GET /<path>/health` (for the default path, `http://<host>:1880/tessera/health`) with a small JSON document an external monitor (Uptime Kuma, Zabbix, Prometheus' blackbox exporter, a script) can poll to tell which panel is down without calling anybody.

## Who may read it

By default the endpoint answers **only requests from the Node-RED machine itself** (`127.0.0.1` or `::1`); any other gets `401`. To read it from elsewhere, set a token in `settings.js`:

```js
tessera: {
  health: { token: 'a-long-random-string' },
},
```

Then every request must carry it, as `Authorization: Bearer <token>` or as `X-Tessera-Token: <token>` (use the second when `httpNodeAuth` already takes the `Authorization` header; either one is enough):

```sh
curl -H "Authorization: Bearer a-long-random-string" http://panel-07:1880/tessera/health
```

With a token set, local requests need it too: behind a reverse proxy on the same machine every request looks local. **Without a token, a reverse proxy on the same machine opens the endpoint to everyone it lets through**: set one if you use a proxy. An empty token is the same as none. A token that is not a string, or has spaces (a trailing newline from a file or an environment variable counts), refuses every request, local ones too, with one warning in the Node-RED log: the endpoint stays closed rather than open to anyone a proxy lets through. One token serves every dashboard of the Node-RED; `httpNodeAuth`, when set, applies as well.

The report names no user and no IP address: the browsers are listed by their connection id only.

## The report

```json
{
  "schema": 1,
  "status": "degraded",
  "time": "2026-12-14T10:30:00.000Z",
  "dashboard": { "title": "Line 2", "path": "tessera" },
  "version": "0.13.0",
  "build": "3f9a1c2e",
  "nodeRed": "5.0.10",
  "node": "v22.12.0",
  "uptime": 86400,
  "pages": [{ "id": "a1b2", "title": "Home", "path": "home" }],
  "tags": { "bound": 24, "stale": 1, "staleNames": ["PLC1/Temp"] },
  "browsers": [
    { "id": "c3-mj2x", "page": "a1b2", "connected": "2026-12-14T06:02:11.000Z", "lastContact": "2026-12-14T10:29:55.000Z" }
  ]
}
```

| Field | |
|---|---|
| `schema` | Format version, `1`. New fields may be added in the same version; a field that changes meaning or goes away raises it |
| `status` | `ok`, or `degraded` when a tag shown on this dashboard is stale. The HTTP status is `200` either way: a monitor that gets no answer knows the panel is down |
| `time` | When the report was made (ISO 8601, UTC) |
| `dashboard` | Its title and path |
| `version` | Tessera's version |
| `build` | Id of the dashboard app build (`dist/`), `null` when it is not built |
| `nodeRed`, `node` | Node-RED and Node.js versions |
| `uptime` | Seconds since Node-RED started |
| `pages` | Every page of the dashboard, in menu order, also those only some [roles](/tessera/guides/users-and-roles/) may see |
| `tags` | The [tags](/tessera/guides/tags/) bound to widgets of this dashboard: how many, how many are stale (their timeout passed, or they never arrived) and the names of the first 100 stale ones, sorted |
| `browsers` | Every browser connected to this dashboard now: connection id, page shown (`null` for the builder or an older tab), when it connected and its last sign of life (the socket is checked every few seconds) |

The answer is never cached (`Cache-Control: no-store`).

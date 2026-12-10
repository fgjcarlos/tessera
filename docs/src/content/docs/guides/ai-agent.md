---
title: Build dashboards with an AI agent
description: "Let Claude Code, Claude Desktop or any MCP client create pages and place, configure and wire Tessera widgets in your Node-RED through the @fgjcarlos/tessera-mcp server: setup, environment variables, the Admin API token, the tools and what is safe."
---

`@fgjcarlos/tessera-mcp` is a small [MCP](https://modelcontextprotocol.io) server that runs on your machine (stdio) and lets an AI agent build and edit Tessera dashboards in a Node-RED instance from a description: *"a page with the line 3 temperatures, an OEE gauge and the alarm list"*.

It does what you do in the editor, no more: it reads the **installed** `catalog.json` of your dashboard (so it knows exactly the widgets, config keys and layouts of the version you run), places widgets on the dashboard grid with the **same rules as the [visual builder](/tessera/builder/)** (free cells, sizes scaled to your grid), and every change is **one normal Node-RED deploy** through the Admin API, refused if the flows changed in the meantime.

It needs Node-RED 4 or later with at least one `tessera-base` deployed, and Node.js 20 or later where the MCP client runs.

## Connect it

The server reads its settings from environment variables, so the MCP client passes them in its server entry.

### Claude Code

```bash
claude mcp add tessera \
  --env TESSERA_NODE_RED_URL=http://127.0.0.1:1880 \
  -- npx -y @fgjcarlos/tessera-mcp
```

Add `--env TESSERA_NODE_RED_TOKEN=<token>` when Node-RED has `adminAuth`. `claude mcp list` shows whether it connects.

### Claude Desktop

In `claude_desktop_config.json` (*Settings → Developer → Edit Config*):

```json
{
  "mcpServers": {
    "tessera": {
      "command": "npx",
      "args": ["-y", "@fgjcarlos/tessera-mcp"],
      "env": {
        "TESSERA_NODE_RED_URL": "http://127.0.0.1:1880",
        "TESSERA_NODE_RED_TOKEN": "<token, only with adminAuth>"
      }
    }
  }
}
```

Restart Claude Desktop. Any other client that starts a stdio MCP server takes the same three pieces: the command `npx -y @fgjcarlos/tessera-mcp` and the environment.

## Settings

| Variable | Default | What |
|---|---|---|
| `TESSERA_NODE_RED_URL` | `http://127.0.0.1:1880` | Where the Admin API is: Node-RED's URL, with `httpAdminRoot` if you set one (`https://plant.example/admin`). |
| `TESSERA_NODE_RED_TOKEN` | none | Admin API access token (sent as `Authorization: Bearer`). Needed when Node-RED has `adminAuth`. |
| `TESSERA_DASHBOARD_URL` | `TESSERA_NODE_RED_URL` | Where the dashboards are served, with `httpNodeRoot` if you set one (`https://plant.example/api`). |
| `TESSERA_DASHBOARD_PATH` | the path of the `tessera-base` | Dashboard path to read `catalog.json` from (`/<path>/catalog.json`). Only needed before the first base exists. |
| `TESSERA_DEPLOY_TYPE` | `nodes` | Node-RED's deployment type for each change: `nodes` (only the changed nodes restart), `flows` or `full`. |

## The Admin API token

With the default Node-RED settings (no `adminAuth`) the Admin API is open to anyone who can reach the port, and no token is needed. If you have secured it with [`adminAuth`](https://nodered.org/docs/user-guide/runtime/securing-node-red), the server needs a token with the `flows.read` and `flows.write` permissions. Ask Node-RED for one:

```bash
read -rp 'Node-RED user: ' NR_USER
read -rsp 'Password: ' NR_PASS; echo
curl -s http://127.0.0.1:1880/auth/token \
  -d client_id=node-red-admin -d grant_type=password \
  -d scope='flows.read flows.write' \
  --data-urlencode "username=$NR_USER" --data-urlencode "password=$NR_PASS"
unset NR_PASS
```

The password is typed at a prompt, so it stays out of your shell history and the process list.

Put the `access_token` of the answer in `TESSERA_NODE_RED_TOKEN`. Tokens expire (a week by default, `adminAuth.sessionExpiryTime`): when the server answers *refused the flows request (401)*, get a new one. Use a user whose permissions are exactly `flows.read` and `flows.write`.

## What the agent can do

| Tool | What it does |
|---|---|
| `list_widgets` | The widget types of the installed version (category, default size, outputs), filtered by category or text. |
| `describe_widget` | Everything to add one: config keys and defaults, inspector fields (options, ranges), size, input and output messages. |
| `list_pages` | The dashboards (`tessera-base`: path, grid), their pages and widget counts, the page templates and layouts. |
| `get_dashboard` | Layout summary: for each page, its widgets by region with grid cells, sizes and labels. |
| `create_page` | A page under a base, empty or from a [page template](/tessera/builder/). Several bases (several dashboards): pass `base` (an id or a path), the first one by default. |
| `add_widget` | A widget of a type on a page, with `config` validated against the catalog. Free cell, or `col`/`row`, `width`/`height` and `region`. |
| `update_widget` | Config, size, region or cell of a Tessera widget, by node id. |
| `remove_widget` | Deletes a Tessera widget, by node id. |
| `wire_widget` | Connects a widget's output to a node of your flows, or a node's output to the widget's input. A node on another tab moves the widget there ([details](#wiring-across-tabs)). |

Invalid input never reaches Node-RED: an unknown widget type, a config key that is not in the catalog, a number out of range, an unknown region or a cell outside the grid comes back as an error that says what is valid, and nothing is deployed.

### How widgets are placed

The server uses the builder's own placement code (generated into the package from `ui/src/lib/placement.js` and `grid.js`): the catalog size, written for the 12 × 104 px grid, is scaled to **your** dashboard's grid (`gridCols`, `rowHeight`), the widget takes the first free cell reading left to right and top to bottom, and with an explicit `col` and `row` the widgets it overlaps are pushed down, never up. Widgets that had no cell (dashboards made before free placement) get the cell where they were already shown, so nothing moves. `order` follows the reading order, as in the builder. The answer lists the widgets that moved.

New widgets go to a flow (tab) named **Tessera UI**, in a Node-RED group named after the page, exactly where the builder puts them; both are created when missing. Move them wherever you like afterwards.

### Wiring across tabs

Node-RED wires only connect nodes **on the same tab**, and `add_widget` puts widgets on *Tessera UI*, while your logic usually lives on another tab. So when you wire a widget to a node on a different tab, `wire_widget` first **moves the widget** to that node's tab (a Tessera widget works on any tab), takes it out of its *Tessera UI* group, and reports it in `movedToTab`. Your own nodes and groups are not edited, except for the wire. If the widget is already wired to nodes on its current tab, it is **not** moved: the call fails with a message saying so, and nothing is deployed. Remove those wires in the editor, or wire the widget to a node on its own tab.

## Try it

Ask: *"Create a page "Line 3" from the monitoring template, add a table for the last events and a button "Stop line", and wire the button to my node `line3-stop`."* The agent calls `list_pages` to see the templates, `create_page`, `describe_widget` for the table and the button, `add_widget` twice, and `wire_widget` with the id of your node (give it the id, or ask it to look in your flows).

Open the dashboard (or the Node-RED editor: the nodes are there, in the *Tessera UI* flow) to see the result. The builder shows pages and widgets created by the agent like any other.

## Safety

- **Every change is a real deploy.** The server writes your flows through the Admin API exactly as the editor's Deploy button does, and with `nodes` the nodes it changed restart. Try it on a test instance first, and back up your flows file (Node-RED keeps a single backup copy of the previous one) or keep it in git.
- **Conflicts are refused.** Each change reads the flows with their revision and deploys with it: if you or someone else deployed in between, Node-RED answers a conflict, nothing is overwritten and the agent is told to read again.
- **Only Tessera is touched.** The server edits `tessera-*` nodes, the *Tessera UI* flow and its page groups, and the one thing you ask `wire_widget` for: a wire. A wire from your node to a widget is stored in your node's own wires, so that node changes by that one wire. Your other nodes, flows and settings are returned exactly as they were. `update_widget` and `remove_widget` refuse any node that is not a Tessera widget. Removing a widget does not rewrite the wires that other nodes had to it. The answer lists them (`stillWiredFrom`). They stay, pointing at nothing, until you delete them in the editor.
- **The token is an admin credential.** With `flows.write` an agent (and whoever controls its prompts) can deploy any flow, including function nodes: keep the token in the client's configuration, never in a prompt or a repository, and prefer a Node-RED user that has only the flow permissions.
- **No telemetry.** The server talks only to the Node-RED URLs you configure. It makes no other network calls.

## First cut: what it does not do

No creating or editing `tessera-base` and page settings (theme, navigation, regions), no moving a widget to another page, no removing wires, and no widgets of [extension packages](/tessera/guides/widget-package/) beyond what the catalog lists. Do those in the editor or the builder.

## Versions

`@fgjcarlos/tessera-mcp` has the version of Tessera it is released with and is published to npm by the same release. It reads the catalog of the Tessera you run, so it follows your installation; update both together.

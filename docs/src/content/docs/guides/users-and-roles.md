---
title: Users and roles
description: "Know who is using the dashboard, show a page only to some users and let only some use a control: the user in _client of every output, roles on pages, controls and commands enforced on the server, and recipes for basic auth, a reverse proxy (oauth2-proxy, Authelia) and a custom hook."
---

By default a dashboard is open to anyone who can reach it. Put authentication in front of it and Tessera can tell **who** is using it:

- every message an operator sends carries the user: `_client: { id, user: { name, roles } }`;
- a page can list **roles**: it, and everything on it, reaches only the users that have one of them. The server decides, not the browser;
- a [control or command](#roles-on-controls-and-commands) can list **roles** too: everyone on the page sees it, only those users can use it.

With no authentication and no roles nothing changes: `_client` is `{ id }` and every page is for everyone.

## Who is the user

The identity is read **once, when the browser opens its WebSocket** (an upgrade request never goes through Express, so Tessera does it itself). The first source that answers wins:

| # | Source | Set in `settings.js` |
|---|---|---|
| 1 | Your own hook: `tessera.auth(req)` returns `{ name, roles }` or `null` | `tessera: { auth: … }` |
| 2 | `req.user` set by the middleware in `httpNodeAuth` (a function or an array of them) | `httpNodeAuth: …` |
| 3 | The proxy headers `X-Forwarded-User` (or `X-Forwarded-Preferred-Username`) and `X-Forwarded-Groups` (comma-separated) | `tessera: { trustProxyHeaders: true }` |

No source gives a user: the browser is **anonymous**. For `req.user`, the name is `username`, else `name`, else `id`, and the roles are `roles`, else `groups` (a list of text).

A hook that throws, rejects or answers something that is not `{ name, roles }` or `null`, a middleware that answers or fails, or an identity that does not answer in time **refuses the connection** (HTTP 401, or the connection is dropped: Node.js closes a waiting upgrade after about 5 seconds, before Tessera's own 10 s limit): a browser Tessera could not identify is never let in as an anonymous one.

:::note
`httpNodeMiddleware` is not used. Node-RED applies it to **http-in nodes** only, not to the dashboard, so it neither protects the dashboard nor tells Tessera who the user is. The middleware that sits in front of the dashboard is `httpNodeAuth`. The built-in `httpNodeAuth: { user, pass }` form protects the pages with one shared password: it has no user name or roles, and Express never sees the WebSocket upgrade, so use a function (recipe 1) when you want users.
:::

## Roles on pages

In the page's dialog (*Roles*) write the roles that may see it, separated by commas: `operator, admin`. Empty (the default) means everyone. A value that names no role (only commas or spaces between them, or a hand-edited flow with something that is not text) hides the page from everyone: a typo never makes a page public.

A user sees a page with roles only if they have **one of them**. An anonymous browser has none, so it never sees a page with roles: **it fails closed**. On the server, for a browser that cannot see a page:

- the page and its widgets are not in `init` (the full one and the one per page), and a page switch to it answers with the first page it can see;
- nothing of its widgets is sent afterwards: not `state`, `props`, `append` or samples, not even a message addressed to that browser with `msg._client.id`;
- an event from that browser for one of its widgets is **dropped**: no output, no change of state. Hiding a tile in the browser is not security, this is;
- the diagram of a synoptic on that page (`/<path>/synoptic/<id>.json`) answers `404`, as an unknown id does, and is never cached by a shared cache.

Roles apply **per dashboard**. When you run [several dashboards](/tessera/getting-started/#several-dashboards) (apps on different paths), a page belongs to one of them and its roles decide who sees it *there*: a browser only ever receives, sees and drives pages of the dashboard it connected to, minus the ones its user may not see. A user with the role on dashboard A gets A's restricted page and nothing of B; B's restricted pages stay hidden from anonymous browsers of B, and nothing in the page of one dashboard is reachable through the socket or the synoptic route of the other.

Pages **without** roles, and notifications, are for everyone, as before. To show a widget to everyone and let only some use it, give the roles to the [control](#roles-on-controls-and-commands) instead.

A page that [the flow hides](/tessera/guides/screens/#show-and-hide-a-page) is not protected: that is for a page nobody needs now, not for one that somebody must not see. Roles go first, so a message that shows a page shows it only to the users that may see it.

Changing the roles of a page and deploying sends every browser a fresh `init`: one that lost the page is moved to the first page it can see. A user's own roles are read when the browser connects, so a change of roles takes effect when it reloads the dashboard.

## Roles on controls and commands

A page can be for everyone to watch and for some to operate: operators start and stop a pump, only a supervisor changes its setpoint.

| Where | Setting | What it locks |
|---|---|---|
| Button, switch, slider, segmented, dropdown, input, date and time, color, form | **Roles** of the node | The control |
| [Equipment card](/tessera/components/equipment/#commands) | **Roles** of the node | **Start** and **Stop** |
| [Synoptic](/tessera/components/synoptic/#commands) | **Roles** of each command (`cmd.roles`) | That command |

Write the roles separated by commas (`operator, supervisor`): a user needs **one of them**. Empty (the default) means everyone who sees the page. In a diagram written by hand, `cmd.roles` is a list: `["supervisor"]`.

The **server** checks the role on every event. An event from a user without it changes nothing and sends nothing to the flow; it is not in the [audit log](/tessera/guides/audit-log/), and a synoptic or an equipment card writes a warning in the node log. The flow can still send values to a locked control, and everyone who sees the page sees them.

It **fails closed**, as pages do: an anonymous browser has no role, and a value that names no role (`, ,`) locks the control for everyone.

In the browser a locked control is dimmed and disabled, with a small chip in its corner (a lock and the name of the role); a screen reader says *You need the role supervisor*, or *Locked for everyone* when no role is named, which the chip says too. An equipment card and its faceplate open as always: the faceplate says which role is needed instead of showing **Start** and **Stop**. In a synoptic a locked button is dimmed with a lock, a symbol gets the lock and an element of an SVG is dimmed; a click (or **Enter**) on it says which role it needs, and the faceplate of a symbol says it instead of showing its buttons.

- **Page roles go first.** A role on a control never shows a page.
- **A message cannot change it.** Roles are a node setting, not a property: `msg.ui` does nothing to them.
- **A `goto` command** only opens a page, so its `roles` are not used: the roles of that page decide.
- As for pages, a user's own roles are read when the browser connects: a change of them takes effect when it reloads the dashboard.

:::caution
This is not a safety function. It decides who may use the dashboard's controls; interlocks stay in the PLC.
:::

The example **Command roles** (*Import → Examples → 04 HMI*, [see it](/tessera/guides/examples/#command-roles)) has a pump and a setpoint with different roles.

Table [editing](/tessera/components/table/#editing-cells) and row actions, [uploads](/tessera/components/file-input/), [alarm acknowledgement](/tessera/guides/alarm-rules/#ack-roles) and [alarm shelving](/tessera/guides/alarm-rules/#shelving) have their own roles settings.

## What the flow gets

```json
{
  "payload": true,
  "topic": "pump",
  "_client": { "id": "c3-lq0z1", "user": { "name": "ana", "roles": ["operator"] } }
}
```

`user` is there only when the browser is identified; otherwise `_client` is exactly `{ id }` (plus `screen` when the [screen has a name](/tessera/guides/screens/), which is not an identity: never decide a permission by it). It is a fresh copy on every message, so a node that edits it changes nothing else. It comes with every output a browser can cause: the widgets, a notification dialog's answer and an alarm acknowledgement. To limit who may use a control, set its [Roles](#roles-on-controls-and-commands). Use `user` in the flow to decide by the value, or by something finer:

```js
// function node after a slider: only admins may set more than 80
const roles = msg._client?.user?.roles ?? [];
return msg.payload <= 80 || roles.includes('admin') ? msg : null;
```

The slider has already taken the refused value: send it the one that applies.

Only `_client.id` is read from a message that comes **to** a widget: a `user` in it is ignored.

## Recipe 1: basic auth with users and roles

`httpNodeAuth` as a function checks the password and says who the user is. Node-RED runs it for every page request and Tessera runs it again when the WebSocket opens (the browser sends its credentials with it, as it does for the page).

```js
// settings.js
const users = {
  ana: { pass: 'change-me', roles: ['operator'] },
  boss: { pass: 'change-me-too', roles: ['operator', 'admin'] },
};
module.exports = {
  // …
  httpNodeAuth: (req, res, next) => {
    const cred = require('basic-auth')(req); // a Node-RED dependency; `npm i basic-auth` in the userDir if it is not found
    const u = cred && users[cred.name];
    if (!u || u.pass !== cred.pass) {
      res.set('WWW-Authenticate', 'Basic realm="Dashboard"');
      return res.sendStatus(401);
    }
    req.user = { username: cred.name, roles: u.roles };
    next();
  },
};
```

Keep real passwords out of the file (hashes with `bcryptjs`, or read them from the environment). `httpNodeAuth` covers **everything** under `httpNodeRoot`, http-in endpoints included.

## Recipe 2: a reverse proxy (oauth2-proxy, Authelia)

The proxy authenticates, forwards the user and the groups in headers and Node-RED trusts them:

```js
// settings.js
tessera: { trustProxyHeaders: true },
```

**oauth2-proxy** in reverse-proxy mode sends `X-Forwarded-User`, `X-Forwarded-Preferred-Username` and `X-Forwarded-Groups` (start it with `--reverse-proxy` and `--pass-user-headers`, and make your identity provider return the `groups` claim). **Authelia** with nginx's `auth_request` answers with `Remote-User` and `Remote-Groups`; map them to the names Tessera reads:

```nginx
location /tessera/ {
  auth_request /authelia;
  auth_request_set $user   $upstream_http_remote_user;
  auth_request_set $groups $upstream_http_remote_groups;
  proxy_set_header X-Forwarded-User   $user;
  proxy_set_header X-Forwarded-Groups $groups;
  proxy_pass http://127.0.0.1:1880;
  proxy_set_header Host $host;                  # the dashboard checks it, see below
  proxy_http_version 1.1;                       # the dashboard's WebSocket
  proxy_set_header Upgrade $http_upgrade;
  proxy_set_header Connection "upgrade";
}
```

Check the header names your proxy version sends. The groups become the roles, so a page with `roles: admin` is for the users in the group `admin`.

:::caution
Turn `trustProxyHeaders` on **only** when Node-RED can be reached through the proxy and nowhere else (listen on `127.0.0.1`, or firewall the port) and the proxy **overwrites** those headers. Otherwise anyone can send `X-Forwarded-Groups: admin` and become an admin.
:::

## Which sites can open the dashboard's WebSocket

A browser lets any web page open a WebSocket to any address it can reach, so Tessera refuses (`403`) a socket opened by a page of another site. A page is of the same site when its host is the one the request was sent to (the `Host` header, or `X-Forwarded-Host`); ports are not compared, and clients that are not browsers send no `Origin` and are not affected.

Behind a proxy that does not forward the host the dashboard stays *offline* and the Node-RED log says which origin was refused. Forward it (`proxy_set_header Host $host;` in nginx) or list the address operators type:

```js
// settings.js
tessera: { allowedOrigins: ['https://hmi.example.com'] }, // '*' accepts any site: no protection
```

A browser message is limited to 5 MB; change it with `tessera: { messageMaxSize: <bytes> }`. Uploaded files do not count, they have [their own limits](/tessera/components/file-input/).

## Recipe 3: the `tessera.auth` hook

For anything else (a JWT in a cookie, a token checked against your own service, a lookup in a database):

```js
// settings.js
tessera: {
  auth: async (req) => {
    const token = /(?:^|; )session=([^;]+)/.exec(req.headers.cookie || '')?.[1];
    if (!token) return null; // anonymous: pages with roles stay hidden
    const user = await verify(token); // your code; throw to refuse the connection
    return { name: user.email, roles: user.groups };
  },
},
```

`req` is the HTTP upgrade request of the WebSocket (headers, URL, remote address; no body, and no `req.user`). The hook may be `async`. `null` means anonymous and the next source is tried; throwing refuses the connection. The same hook is asked for the synoptic diagram route.

## Security notes

- **Fail closed.** No user, no page with roles and no control with roles. An identity error refuses the connection, never opens it.
- **Server side.** The filtering is on the server for `init`, every update, every event and the diagram route, and the role of a control or command is checked there on every event. The dashboard in the browser only shows what it was sent.
- **Trust proxy headers only behind the proxy** (see recipe 2).
- **Not covered.** Page roles guard pages and what is on them. The tag history endpoint (`/<path>/history`), the media library, the symbol packs and the app itself (title, theme, the page list of pages without roles) are as open as the dashboard: protect those with `httpNodeAuth` or the proxy. [Template](/tessera/components/template/) widgets, widgets from extension packages and notification answers have no roles of their own: put them on a page with roles.
- **The builder shows what you can see.** The visual builder (`?edit`) is a view of the dashboard as the **logged-in dashboard user** sees it: a page whose roles that user lacks is not in it. Editing pages from the Node-RED editor is not affected, and a copy of a page made in the builder keeps its roles. Access to the editor itself is Node-RED's `adminAuth`, a separate setting.

# Security policy

## Reporting a vulnerability

Please **do not open a public issue** for security problems.

Report them privately through [GitHub Security Advisories](https://github.com/fgjcarlos/tessera/security/advisories/new). You'll get a first answer within a week. Once a fix is released, we'll credit you in the advisory unless you prefer otherwise.

## Supported versions

Tessera is pre-1.0: only the latest release receives fixes.

## Deployment notes

Tessera serves the dashboard on Node-RED's HTTP server without authentication of its own. If your dashboard is reachable from untrusted networks, protect it with Node-RED's `httpNodeAuth`, a reverse proxy or a VPN.

The dashboard's WebSocket refuses pages of other sites (the `Origin` header). Behind a proxy that does not forward `Host`, add the public address to `tessera.allowedOrigins` in `settings.js`.

'use strict';
// A fake Node-RED for the MCP server tests (#86): the Admin API flows endpoints (API v2: rev, and the 409 of a
// stale rev) and the dashboard's catalog.json, served from the real generated catalog.
const http = require('node:http');

let catalog;
async function realCatalog() {
  catalog ??= JSON.parse(JSON.stringify(await (await import('../../ui/scripts/build-catalog.mjs')).buildCatalog()));
  return catalog;
}

/**
 * Options: flows, token (the Admin API then wants `Authorization: Bearer <token>`), httpNodeRoot ('' or '/api':
 * where the dashboard is served), path (the dashboard path), beforeDeploy(state) (runs when a deploy arrives: lets a
 * test change the rev as another deploy would). Returns { url, state: { flows, rev, deploys, requests }, close }.
 */
async function fakeNodeRed({ flows, token = '', httpNodeRoot = '', path = 'tessera', beforeDeploy } = {}) {
  const cat = await realCatalog();
  const state = { flows: JSON.parse(JSON.stringify(flows)), rev: 'r1', deploys: [], requests: [] };
  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (c) => (body += c));
    req.on('end', () => {
      state.requests.push(`${req.method} ${req.url}`);
      const send = (code, data) => {
        res.writeHead(code, { 'Content-Type': 'application/json' });
        res.end(data === undefined ? '' : JSON.stringify(data));
      };
      if (req.url === `${httpNodeRoot}/${path}/catalog.json`) return send(200, cat);
      if (req.url !== '/flows') return send(404, { error: 'not found' });
      if (token && req.headers.authorization !== `Bearer ${token}`) return send(401, { message: 'Unauthorized' });
      if (req.headers['node-red-api-version'] !== 'v2') return send(400, { error: 'v1 not supported by this fake' });
      if (req.method === 'GET') return send(200, { flows: state.flows, rev: state.rev });
      if (req.method !== 'POST') return send(405, {});
      beforeDeploy?.(state);
      const msg = JSON.parse(body);
      if (msg.rev !== state.rev)
        return send(409, { code: 'version_mismatch', message: 'Deploy failed: version mismatch' });
      state.flows = msg.flows;
      state.rev = `r${state.deploys.length + 2}`;
      state.deploys.push({ type: req.headers['node-red-deployment-type'], rev: msg.rev, flows: msg.flows });
      send(200, { rev: state.rev });
    });
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  return {
    url: `http://127.0.0.1:${server.address().port}`,
    state,
    close: () => new Promise((r) => server.close(r)),
  };
}

module.exports = { fakeNodeRed, realCatalog };

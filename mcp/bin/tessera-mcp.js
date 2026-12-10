#!/usr/bin/env node
'use strict';
// stdio MCP server: stdout is the protocol, so everything else goes to stderr.
const { StdioServerTransport } = require('@modelcontextprotocol/sdk/server/stdio.js');
const { loadConfig } = require('../lib/config');
const { createAdmin } = require('../lib/admin');
const { createServer } = require('../lib/server');

async function main() {
  const cfg = loadConfig();
  const server = createServer({ admin: createAdmin(cfg), dashboardPath: cfg.dashboardPath });
  await server.connect(new StdioServerTransport());
  console.error(`tessera-mcp ready (Node-RED at ${cfg.url})`);
}

main().catch((err) => {
  console.error(`tessera-mcp: ${err.message}`);
  process.exit(1);
});

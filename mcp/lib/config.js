'use strict';
// Settings from the environment (the MCP client passes them in its server entry, see mcp/README.md).

const DEPLOY_TYPES = ['nodes', 'flows', 'full'];

function loadConfig(env = process.env) {
  const url = (env.TESSERA_NODE_RED_URL || 'http://127.0.0.1:1880').replace(/\/+$/, '');
  const dashboardUrl = (env.TESSERA_DASHBOARD_URL || url).replace(/\/+$/, '');
  for (const [name, v] of [
    ['TESSERA_NODE_RED_URL', url],
    ['TESSERA_DASHBOARD_URL', dashboardUrl],
  ]) {
    let u;
    try {
      u = new URL(v);
    } catch {
      throw new Error(`${name} is not a URL: ${v}`);
    }
    if (!/^https?:$/.test(u.protocol)) throw new Error(`${name} must be http or https: ${v}`);
  }
  const deployType = env.TESSERA_DEPLOY_TYPE || 'nodes';
  if (!DEPLOY_TYPES.includes(deployType))
    throw new Error(`TESSERA_DEPLOY_TYPE must be one of ${DEPLOY_TYPES.join(', ')}: ${deployType}`);
  return {
    url,
    token: env.TESSERA_NODE_RED_TOKEN || '',
    dashboardUrl,
    dashboardPath: (env.TESSERA_DASHBOARD_PATH || '').replace(/^\/+|\/+$/g, ''),
    deployType,
  };
}

module.exports = { loadConfig };

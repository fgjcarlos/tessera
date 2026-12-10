'use strict';
// The Node-RED Admin API (flows, API v2) and the dashboard's catalog.json: plain fetch, no other network calls.

class AdminError extends Error {}

const TIMEOUT = 30000;

function createAdmin({ url, token, dashboardUrl = url, deployType = 'nodes', fetch = globalThis.fetch }) {
  // `auth`: only the Admin API gets the token; catalog.json is public and its host may be another one.
  async function call(base, path, opts = {}, auth = true) {
    // POST /flows may reach Node-RED and be applied even when the answer never arrives: say so
    const mayHaveApplied = opts.method === 'POST';
    let res;
    let text;
    try {
      res = await fetch(`${base}${path}`, {
        ...opts,
        headers: { ...(token && auth ? { Authorization: `Bearer ${token}` } : {}), ...opts.headers },
        signal: AbortSignal.timeout(TIMEOUT),
      });
      text = await res.text();
    } catch (err) {
      const why = err.cause?.code ?? err.cause?.message ?? err.message;
      throw new AdminError(
        mayHaveApplied
          ? `No answer from Node-RED to the deploy (${why}): the deploy may have been applied. Read the dashboard (get_dashboard) before retrying, so the change is not made twice`
          : `Cannot reach Node-RED at ${base}${path}: ${why}`,
      );
    }
    let data = null;
    try {
      data = text ? JSON.parse(text) : null;
    } catch {
      data = null;
    }
    return { res, data };
  }

  function check({ res, data }, what) {
    if (res.ok) return data;
    const why = data?.message || data?.error || res.statusText;
    // Node-RED answers 401 (not 403) to a token without the permission, too
    if (res.status === 401)
      throw new AdminError(
        token
          ? `Node-RED refused the ${what} (401): the token in TESSERA_NODE_RED_TOKEN is not valid or lacks the "flows.read" / "flows.write" permissions`
          : `Node-RED refused the ${what} (401): set TESSERA_NODE_RED_TOKEN to an Admin API access token (adminAuth)`,
      );
    if (res.status === 403)
      throw new AdminError(
        `Node-RED refused the ${what} (403): the token needs the "flows.read" and "flows.write" permissions`,
      );
    if (res.status === 409)
      throw new AdminError(
        'The flows changed in Node-RED since they were read (someone deployed, or the editor): nothing was deployed. Read them again and repeat the change',
      );
    throw new AdminError(`Node-RED answered ${res.status} to the ${what}: ${why}`);
  }

  return {
    /** { rev, flows }. */
    async getFlows() {
      const data = check(await call(url, '/flows', { headers: { 'Node-RED-API-Version': 'v2' } }), 'flows request');
      if (!Array.isArray(data?.flows))
        throw new AdminError('Node-RED did not answer with { rev, flows } (is it Node-RED 4 or later?)');
      return data;
    },
    /** Deploys `flows` if the flows are still at `rev`; returns the new rev. */
    async deploy(flows, rev) {
      const data = check(
        await call(url, '/flows', {
          method: 'POST',
          headers: {
            'Node-RED-API-Version': 'v2',
            'Node-RED-Deployment-Type': deployType,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ rev, flows }),
        }),
        'deploy',
      );
      return data?.rev;
    },
    /** The installed catalog.json of the dashboard served at /<path>/. */
    async getCatalog(path) {
      const where = `${dashboardUrl}/${path}/catalog.json`;
      const { res, data } = await call(`${dashboardUrl}/${path}`, '/catalog.json', {}, false);
      if (!res.ok || !data?.widgets)
        throw new AdminError(
          `Cannot read the catalog at ${where} (${res.status}): is the dashboard deployed at that path? Set TESSERA_DASHBOARD_URL (with httpNodeRoot) / TESSERA_DASHBOARD_PATH if it is elsewhere`,
        );
      if (data.schemaVersion !== 1)
        throw new AdminError(
          `The catalog has schemaVersion ${data.schemaVersion}, this tessera-mcp understands 1: update @fgjcarlos/tessera-mcp`,
        );
      return data;
    },
  };
}

module.exports = { createAdmin, AdminError };

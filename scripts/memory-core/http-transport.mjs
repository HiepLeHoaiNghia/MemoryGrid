// plan: plans/261116-memory-core-followup/plan.md (Phase 3, approved: APPROVE: build 261116-memory-core-followup)
//
// HTTP transport for the memory MCP server: one shared process that every agent session talks to, instead of one stdio server
// per session. One process owns the index, so sessions never fight over it.
//
// It is for the local machine only:
//   - it must be bound to 127.0.0.1 by the caller, and this module also refuses any peer that is not loopback;
//   - the Host header must name the loopback address and the actual port (or a port listed in MG_MEMORY_EXTRA_HOST_PORTS, for an ssh forward
//     on another port), which stops a web page from reaching it through DNS rebinding; a browser Origin that is not loopback is refused;
//   - request bodies are capped.
// POST /mcp takes one JSON-RPC message (or a batch) and answers JSON; GET /health says the service is up.

import http from 'node:http';
import { bearerOk } from './auth-token.mjs';

const LOOPBACK_ADDRESSES = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1']);
export const DEFAULT_MAX_BODY = 1_048_576;

const LOOPBACK_NAMES = ['127.0.0.1', 'localhost', '[::1]'];

/**
 * True when a Host header names a loopback name on the real `port` or on one of `extraPorts`. The extra ports exist for an ssh forward: the
 * client sends the port it connected to, which can differ from the server's. The name must still be a loopback name, so a listed port does not
 * make a foreign name acceptable.
 */
export function allowedHost(host, port, extraPorts = []) {
  if (typeof host !== 'string') return false;
  const wanted = host.toLowerCase();
  return [port, ...extraPorts].some((p) => LOOPBACK_NAMES.some((name) => wanted === `${name}:${p}`));
}

/**
 * Reads MG_MEMORY_EXTRA_HOST_PORTS: a comma list of ports (1-65535). Empty or unset means none. Anything else throws: a setting that is
 * meant to widen a security check must fail loudly, never be half-read.
 */
export function parseExtraHostPorts(value) {
  if (value === undefined || String(value).trim() === '') return [];
  return String(value).split(',').map((part) => {
    const text = part.trim();
    const port = Number(text);
    if (!/^\d{1,5}$/.test(text) || port < 1 || port > 65535) throw new Error(`MG_MEMORY_EXTRA_HOST_PORTS: "${text}" is not a port (1-65535); use a comma list such as "43819,43820"`);
    return port;
  });
}

/** True when a browser Origin points at the loopback interface (any port), or there is no Origin. */
export function allowedOrigin(origin) {
  if (origin === undefined) return true;
  try {
    const u = new URL(origin);
    return ['127.0.0.1', 'localhost', '[::1]'].includes(u.hostname);
  } catch {
    return false;
  }
}

function readBody(req, limit) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (c) => {
      size += c.length;
      if (size > limit) {
        reject(Object.assign(new Error('request body too large'), { status: 413 }));
        req.destroy();
        return;
      }
      chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

/**
 * @param {{handle: (backend: object, msg: object) => Promise<object | null>, backend: object, maxBodyBytes?: number, info?: object, extraHostPorts?: number[]}} opts
 *   `extraHostPorts`: ports other than the real one that a Host header may name (an ssh forward on another port); see parseExtraHostPorts.
 * @returns {http.Server} not yet listening
 */
export function createHttpServer({ handle, backend, maxBodyBytes = DEFAULT_MAX_BODY, info = { name: 'mg-memory' }, extraHostPorts = [], token = null }) {
  const server = http.createServer(async (req, res) => {
    const send = (status, body, headers = {}) => {
      const payload = body === undefined ? '' : JSON.stringify(body);
      res.writeHead(status, { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(payload), ...headers });
      res.end(payload);
    };
    try {
      const port = server.address()?.port;
      if (!LOOPBACK_ADDRESSES.has(req.socket.remoteAddress ?? '')) return send(403, { error: 'loopback only' });
      if (!allowedHost(req.headers.host, port, extraHostPorts)) return send(403, { error: 'host not allowed' });
      if (!allowedOrigin(req.headers.origin)) return send(403, { error: 'origin not allowed' });
      const url = new URL(req.url, `http://127.0.0.1:${port}`);
      if (url.pathname === '/health') {
        if (req.method !== 'GET') return send(405, { error: 'use GET' }, { Allow: 'GET' });
        return send(200, { ok: true, ...(typeof info === 'function' ? info() : info) });
      }
      if (url.pathname !== '/mcp') return send(404, { error: 'not found' });
      // plan-exempt — plans/ms-261201-engine-public-ready/plan.md (Phase 3, A2): with a token set, /mcp answers only to a caller that holds it.
      if (token && !bearerOk(req.headers.authorization, token)) return send(401, { error: 'a valid bearer token is required' }, { 'WWW-Authenticate': 'Bearer realm="mg-memory"' });
      if (req.method !== 'POST') return send(405, { error: 'use POST' }, { Allow: 'POST' });
      let msg;
      try {
        msg = JSON.parse(await readBody(req, maxBodyBytes));
      } catch (e) {
        if (e.status === 413) return send(413, { jsonrpc: '2.0', id: null, error: { code: -32600, message: 'request too large' } });
        return send(400, { jsonrpc: '2.0', id: null, error: { code: -32700, message: 'parse error' } });
      }
      if (Array.isArray(msg)) {
        const replies = (await Promise.all(msg.map((m) => handle(backend, m)))).filter(Boolean);
        return replies.length ? send(200, replies) : send(202);
      }
      const reply = await handle(backend, msg);
      return reply ? send(200, reply) : send(202);
    } catch (e) {
      // plan-exempt — plans/261217-codeql-triage/plan.md (Phase 1, T4): the caller gets a fixed text; the text of the exception (it can hold a path of this machine) goes to stderr.
      process.stderr.write(`${JSON.stringify({ internal_error: String(e?.stack || e) })}\n`);
      if (!res.headersSent) send(500, { jsonrpc: '2.0', id: null, error: { code: -32603, message: 'internal error' } });
    }
  });
  server.requestTimeout = 30_000;
  return server;
}

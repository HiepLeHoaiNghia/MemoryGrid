// plan-exempt — plans/261212-engine-oss-launch/plan.md (Phase 3). living-docs-exempt — benchmark tooling.
// A small MCP client over stdio (newline-delimited JSON-RPC), the same way an agent host talks to a server. No dependencies.
import { spawn } from 'node:child_process';

export class McpStdio {
  /** @param {string} command @param {string[]} args @param {{env?: object, cwd?: string, stderr?: 'ignore'|'inherit'}} opts */
  constructor(command, args = [], { env = process.env, cwd, stderr = 'ignore' } = {}) {
    this.proc = spawn(command, args, { env, cwd, stdio: ['pipe', 'pipe', stderr] });
    this.next = 1;
    this.pending = new Map();
    this.buffer = '';
    this.closed = false;
    this.proc.on('exit', (code) => {
      this.closed = true;
      for (const { reject } of this.pending.values()) reject(new Error(`server exited (${code}) before it answered`));
      this.pending.clear();
    });
    this.proc.stdout.on('data', (chunk) => {
      this.buffer += chunk;
      let i;
      while ((i = this.buffer.indexOf('\n')) >= 0) {
        const line = this.buffer.slice(0, i).trim();
        this.buffer = this.buffer.slice(i + 1);
        if (!line) continue;
        let m;
        try { m = JSON.parse(line); } catch { continue; }
        const p = m.id !== undefined ? this.pending.get(m.id) : undefined;
        if (p) { this.pending.delete(m.id); m.error ? p.reject(new Error(`${m.error.code}: ${m.error.message}`)) : p.resolve(m.result); }
      }
    });
  }

  request(method, params, timeoutMs = 120_000) {
    if (this.closed) return Promise.reject(new Error('server is closed'));
    const id = this.next++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => { this.pending.delete(id); reject(new Error(`${method} timed out after ${timeoutMs} ms`)); }, timeoutMs);
      this.pending.set(id, { resolve: (v) => { clearTimeout(timer); resolve(v); }, reject: (e) => { clearTimeout(timer); reject(e); } });
      this.proc.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`);
    });
  }

  async initialize() {
    const t0 = performance.now();
    const init = await this.request('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'mg-bench', version: '1' } });
    this.proc.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' })}\n`);
    return { serverInfo: init.serverInfo, seconds: (performance.now() - t0) / 1000 };
  }

  async listTools() {
    const tools = [];
    let cursor;
    do {
      const r = await this.request('tools/list', cursor ? { cursor } : {});
      tools.push(...r.tools);
      cursor = r.nextCursor;
    } while (cursor);
    return tools;
  }

  /** The text of a tool call, with isError kept: a refusal is an answer, not an exception. */
  async call(name, args, timeoutMs) {
    const r = await this.request('tools/call', { name, arguments: args }, timeoutMs);
    const text = (r.content ?? []).filter((c) => c.type === 'text').map((c) => c.text).join('\n');
    return { text, isError: r.isError === true, structured: r.structuredContent };
  }

  async close() {
    if (this.closed) return;
    this.proc.stdin.end();
    await new Promise((res) => { const t = setTimeout(() => { this.proc.kill('SIGKILL'); res(); }, 4000); this.proc.once('exit', () => { clearTimeout(t); res(); }); });
  }
}

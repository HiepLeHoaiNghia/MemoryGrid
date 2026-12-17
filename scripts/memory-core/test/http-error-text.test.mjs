// plan-exempt — plans/261217-codeql-triage/plan.md (Phase 1, T4). living-docs-exempt — test of the HTTP transport error answer.
//
// An unexpected exception in the handler must not hand its text (which can hold a path of this machine) to the caller; the text goes to stderr.
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { createHttpServer } from '../http-transport.mjs';

function post(port, body) {
  return new Promise((resolve, reject) => {
    const data = JSON.stringify(body);
    const req = http.request({ host: '127.0.0.1', port, method: 'POST', path: '/mcp', headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(data) } }, (res) => {
      let out = '';
      res.on('data', (c) => (out += c));
      res.on('end', () => resolve({ status: res.statusCode, body: out ? JSON.parse(out) : null }));
    });
    req.on('error', reject);
    req.end(data);
  });
}

test('T4 an unexpected exception answers -32603 with a fixed text; the exception text goes to stderr, never to the caller', async () => {
  const privatePath = ['', 'Users', 'someone', 'private', 'notes.md'].join('/');
  const handle = async () => { throw new Error(`ENOENT: no such file or directory, open '${privatePath}'`); };
  const server = createHttpServer({ handle, backend: {}, token: null });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const logged = [];
  const realWrite = process.stderr.write.bind(process.stderr);
  process.stderr.write = (chunk, ...rest) => { logged.push(String(chunk)); return realWrite(chunk, ...rest); };
  try {
    const r = await post(server.address().port, { jsonrpc: '2.0', id: 1, method: 'tools/list' });
    assert.equal(r.status, 500);
    assert.equal(r.body.error.code, -32603);
    assert.equal(r.body.error.message, 'internal error');
    assert.ok(!JSON.stringify(r.body).includes(privatePath), 'the path is not in the answer');
    assert.ok(logged.join('').includes(privatePath), 'the text of the exception is in stderr');
  } finally {
    process.stderr.write = realWrite;
    await new Promise((r) => server.close(r));
  }
});

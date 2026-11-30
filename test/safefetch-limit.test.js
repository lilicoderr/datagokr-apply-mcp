import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import zlib from 'node:zlib';
import { pinnedFetch } from '../src/safefetch.js';

async function listen(t, handler) {
  const srv = http.createServer(handler);
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  t.after(() => { srv.closeAllConnections(); srv.close(); });
  return srv.address().port;
}
const env = { DATAGO_ALLOW_LOCAL: '1' };

test('pinnedFetch: oversized body is rejected instead of buffered', async (t) => {
  const port = await listen(t, (_q, res) => { res.writeHead(200); res.end('x'.repeat(5000)); });
  await assert.rejects(pinnedFetch(`http://127.0.0.1:${port}/`, {}, { env, maxBytes: 1000 }), /너무 커요/);
});

test('pinnedFetch: gzip bomb is rejected after decompression limit', async (t) => {
  const port = await listen(t, (_q, res) => {
    res.writeHead(200, { 'content-encoding': 'gzip' });
    res.end(zlib.gzipSync(Buffer.alloc(200000, 97)));
  });
  await assert.rejects(pinnedFetch(`http://127.0.0.1:${port}/`, {}, { env, maxBytes: 10000 }), /너무 커요/);
});

test('pinnedFetch: body under the limit still works', async (t) => {
  const port = await listen(t, (_q, res) => { res.writeHead(200); res.end('{"ok":1}'); });
  const r = await pinnedFetch(`http://127.0.0.1:${port}/`, {}, { env, maxBytes: 1000 });
  assert.equal(await r.text(), '{"ok":1}');
});

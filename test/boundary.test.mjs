import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createMemoryTransport, startCheckout } from '../src/index.mjs';
import { assertBoundary, createTestSystem, deliver, outsideAllowed, reserve } from './helpers.mjs';

const srcDir = fileURLToPath(new URL('../src/', import.meta.url));

test('source files import no network module', () => {
  const forbidden = /node:(http|https|http2|net|tls|dgram|dns)\b|from\s+['"](http|https|http2|net|tls|dgram|dns)['"]|\bfetch\s*\(|XMLHttpRequest|WebSocket/;
  const files = fs.readdirSync(srcDir).filter((name) => name.endsWith('.mjs'));
  assert.ok(files.length >= 9);
  for (const name of files) {
    assert.doesNotMatch(fs.readFileSync(path.join(srcDir, name), 'utf8'), forbidden, name);
  }
});

test('a destination outside the allowed set is detected by the boundary check', () => {
  const transport = createMemoryTransport();
  transport.route('http://elsewhere.test/path', () => null);
  transport.route('memory://provider/status', () => null);
  transport.send({ destination: 'memory://provider/status' });
  transport.send({ destination: 'http://elsewhere.test/path' });
  assert.deepEqual(outsideAllowed(transport.destinations), ['http://elsewhere.test/path']);
});

test('a full checkout, payment, notification and reconciliation round trip stays inside the allowed set', async () => {
  const ctx = createTestSystem();
  const { paymentId } = await reserve(ctx);
  ctx.provider.completePayment(paymentId);
  deliver(ctx, paymentId, { copies: 3 });
  const refused = await startCheckout(ctx, { seatId: 'A1', customer: 'ben', amount: 40 });
  assert.equal(refused.ok, false);
  assert.ok(ctx.transport.destinations.length >= 4);
  assert.deepEqual(outsideAllowed(ctx.transport.destinations), []);
  assertBoundary();
});

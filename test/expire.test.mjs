import { test } from 'node:test';
import assert from 'node:assert/strict';
import { expireHolds, recordPayment } from '../src/index.mjs';
import { assertBoundary, createTestSystem, reserve } from './helpers.mjs';

test('expiry releases unpaid holds only', async () => {
  const ctx = createTestSystem({ holdMs: 1000 });
  const paid = await reserve(ctx, 'A1', 'ana');
  const unpaidB = await reserve(ctx, 'A2', 'ben');
  const unpaidC = await reserve(ctx, 'A3', 'cy');
  ctx.provider.completePayment(paid.paymentId);
  assert.equal(recordPayment(ctx, paid.paymentId).outcome, 'confirmed');

  ctx.clock.advance(1001);
  const summary = expireHolds(ctx);
  assert.deepEqual([...summary.expired].sort(), [unpaidB.reservation.id, unpaidC.reservation.id].sort());
  assert.deepEqual(summary.confirmed, []);
  assert.equal(ctx.store.getReservation(paid.reservation.id).state, 'confirmed');
  assert.equal(ctx.store.getSeat('A1').state, 'confirmed');
  assert.equal(ctx.store.getSeat('A2').state, 'free');
  assert.equal(ctx.store.getSeat('A3').state, 'free');
});

test('a hold is kept until its expiry time and released at it', async () => {
  const ctx = createTestSystem({ holdMs: 1000 });
  const { reservation } = await reserve(ctx);
  ctx.clock.advance(999);
  assert.deepEqual(expireHolds(ctx).expired, []);
  assert.equal(ctx.store.getSeat('A1').state, 'held');
  ctx.clock.advance(1);
  assert.deepEqual(expireHolds(ctx).expired, [reservation.id]);
  assert.equal(ctx.store.getSeat('A1').state, 'free');
});

test('expiry confirms a hold paid inside the window instead of releasing it', async () => {
  const ctx = createTestSystem({ holdMs: 1000 });
  const { reservation, paymentId } = await reserve(ctx);
  ctx.provider.completePayment(paymentId);
  ctx.clock.advance(1500);
  const summary = expireHolds(ctx);
  assert.deepEqual(summary.confirmed, [reservation.id]);
  assert.deepEqual(summary.expired, []);
  assert.equal(ctx.store.getReservation(reservation.id).state, 'confirmed');
  assert.equal(ctx.store.getSeat('A1').state, 'confirmed');
});

test('expiry leaves a hold alone while the recorder is down', async () => {
  const ctx = createTestSystem({ holdMs: 1000 });
  const { reservation } = await reserve(ctx);
  ctx.clock.advance(1001);
  ctx.store.setAvailable(false);
  const down = expireHolds(ctx);
  assert.deepEqual(down.skipped, [reservation.id]);
  assert.deepEqual(down.expired, []);
  assert.equal(ctx.store.getReservation(reservation.id).state, 'held');
  ctx.store.setAvailable(true);
  assert.deepEqual(expireHolds(ctx).expired, [reservation.id]);
});

test('a hold whose payment failed expires normally', async () => {
  const ctx = createTestSystem({ holdMs: 1000 });
  const { reservation, paymentId } = await reserve(ctx);
  ctx.provider.failPayment(paymentId);
  ctx.clock.advance(1000);
  assert.deepEqual(expireHolds(ctx).expired, [reservation.id]);
  assert.equal(ctx.store.getSeat('A1').state, 'free');
});

test('nothing addressed outside the allowed in-memory set (expire)', () => {
  assertBoundary();
});

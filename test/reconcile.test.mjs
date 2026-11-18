import { test } from 'node:test';
import assert from 'node:assert/strict';
import { expireHolds, reconcile } from '../src/index.mjs';
import { assertBoundary, createTestSystem, deliver, reserve } from './helpers.mjs';

test('a lost notification is recovered by the reconciliation poller', async () => {
  const ctx = createTestSystem();
  const { reservation, paymentId } = await reserve(ctx);
  ctx.provider.completePayment(paymentId);
  assert.equal(ctx.provider.scheduleNotification(paymentId, { copies: 0 }), 0);
  assert.deepEqual(ctx.provider.flush(), []);
  assert.equal(ctx.store.getReservation(reservation.id).state, 'held');

  const summary = reconcile(ctx);
  assert.deepEqual(summary.confirmed, [paymentId]);
  assert.equal(ctx.store.getReservation(reservation.id).state, 'confirmed');
  assert.equal(ctx.store.getSeat('A1').state, 'confirmed');
});

test('the poller leaves a pending payment alone', async () => {
  const ctx = createTestSystem();
  const { reservation, paymentId } = await reserve(ctx);
  const summary = reconcile(ctx);
  assert.deepEqual(summary.pending, [paymentId]);
  assert.equal(ctx.store.listPaymentRecords().length, 0);
  assert.equal(ctx.store.getReservation(reservation.id).state, 'held');
});

test('running the poller twice records the payment once', async () => {
  const ctx = createTestSystem();
  const { paymentId } = await reserve(ctx);
  ctx.provider.completePayment(paymentId);
  assert.deepEqual(reconcile(ctx).confirmed, [paymentId]);
  const second = reconcile(ctx);
  assert.equal(second.checked, 0);
  assert.deepEqual(second.confirmed, []);
  assert.equal(ctx.store.listPaymentRecords().length, 1);
});

test('the poller records a payment for an expired hold as refund required', async () => {
  const ctx = createTestSystem({ holdMs: 1000 });
  const { reservation, paymentId } = await reserve(ctx);
  ctx.clock.advance(1001);
  expireHolds(ctx);
  ctx.provider.completePayment(paymentId);
  const summary = reconcile(ctx);
  assert.deepEqual(summary.late, [paymentId]);
  assert.equal(ctx.store.getPaymentRecord(paymentId).outcome, 'late_refund_required');
  assert.equal(ctx.store.getReservation(reservation.id).state, 'expired');
  assert.equal(ctx.store.getSeat('A1').state, 'free');
});

test('the poller defers while the recorder is down and recovers afterwards', async () => {
  const ctx = createTestSystem();
  const { paymentId } = await reserve(ctx);
  ctx.provider.completePayment(paymentId);
  ctx.store.setAvailable(false);
  assert.deepEqual(reconcile(ctx).deferred, [paymentId]);
  assert.equal(ctx.store.listPaymentRecords().length, 0);
  ctx.store.setAvailable(true);
  assert.deepEqual(reconcile(ctx).confirmed, [paymentId]);
});

test('a notification and the poller together confirm once', async () => {
  const ctx = createTestSystem();
  const { paymentId } = await reserve(ctx);
  ctx.provider.completePayment(paymentId);
  assert.equal(deliver(ctx, paymentId)[0].outcome, 'confirmed');
  const summary = reconcile(ctx);
  assert.equal(summary.checked, 0);
  assert.equal(ctx.store.listPaymentRecords().length, 1);
  assert.equal(ctx.store.listReservations().filter((r) => r.state === 'confirmed').length, 1);
});

test('nothing addressed outside the allowed in-memory set (reconcile)', () => {
  assertBoundary();
});

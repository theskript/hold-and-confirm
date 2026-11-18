import { test } from 'node:test';
import assert from 'node:assert/strict';
import { expireHolds, handleNotification, recordPayment, releaseReservation, sign } from '../src/index.mjs';
import { SECRET, assertBoundary, createTestSystem, deliver, reserve } from './helpers.mjs';

test('recordPayment confirms a payment made inside the hold window', async () => {
  const ctx = createTestSystem();
  const { reservation, paymentId } = await reserve(ctx);
  ctx.provider.completePayment(paymentId);
  const result = recordPayment(ctx, paymentId);
  assert.deepEqual(result, { paymentId, outcome: 'confirmed', reservationId: reservation.id });
  assert.equal(ctx.store.getReservation(reservation.id).state, 'confirmed');
  assert.equal(ctx.store.getSeat('A1').state, 'confirmed');
  assert.equal(ctx.store.listPaymentRecords().length, 1);
});

test('recordPayment returns the same result however often it runs', async () => {
  const ctx = createTestSystem();
  const { paymentId } = await reserve(ctx);
  ctx.provider.completePayment(paymentId);
  const first = recordPayment(ctx, paymentId);
  for (let run = 0; run < 10; run += 1) assert.deepEqual(recordPayment(ctx, paymentId), first);
  assert.equal(ctx.store.listPaymentRecords().length, 1);
  assert.equal(ctx.store.listReservations().filter((r) => r.state === 'confirmed').length, 1);
});

test('a payment that is still pending is not recorded', async () => {
  const ctx = createTestSystem();
  const { paymentId } = await reserve(ctx);
  assert.equal(recordPayment(ctx, paymentId).outcome, 'not_paid_yet');
  assert.equal(recordPayment(ctx, paymentId).outcome, 'not_paid_yet');
  assert.equal(ctx.store.listPaymentRecords().length, 0);
  assert.equal(ctx.store.getSeat('A1').state, 'held');
});

test('a failed payment is not recorded and does not confirm the seat', async () => {
  const ctx = createTestSystem();
  const { paymentId } = await reserve(ctx);
  ctx.provider.failPayment(paymentId);
  assert.equal(recordPayment(ctx, paymentId).outcome, 'payment_failed');
  assert.equal(ctx.store.listPaymentRecords().length, 0);
  assert.equal(ctx.store.getSeat('A1').state, 'held');
});

test('an unknown payment id is not recorded', () => {
  const ctx = createTestSystem();
  assert.equal(recordPayment(ctx, 'pay_missing').outcome, 'unknown_payment');
  assert.equal(ctx.store.listPaymentRecords().length, 0);
});

test('a notification delivered once confirms the reservation once', async () => {
  const ctx = createTestSystem();
  const { reservation, paymentId } = await reserve(ctx);
  ctx.provider.completePayment(paymentId);
  const results = deliver(ctx, paymentId, { copies: 1 });
  assert.equal(results.length, 1);
  assert.equal(results[0].outcome, 'confirmed');
  assert.equal(ctx.store.getReservation(reservation.id).state, 'confirmed');
  assert.equal(ctx.store.listPaymentRecords().length, 1);
});

test('a notification delivered twice confirms the reservation once', async () => {
  const ctx = createTestSystem();
  const { reservation, paymentId } = await reserve(ctx);
  ctx.provider.completePayment(paymentId);
  const results = deliver(ctx, paymentId, { copies: 2 });
  assert.deepEqual(results.map((r) => r.outcome), ['confirmed', 'confirmed']);
  assert.equal(ctx.store.getReservation(reservation.id).state, 'confirmed');
  assert.equal(ctx.store.listPaymentRecords().length, 1);
});

test('a notification delivered five times confirms the reservation once', async () => {
  const ctx = createTestSystem();
  const { reservation, paymentId } = await reserve(ctx);
  ctx.provider.completePayment(paymentId);
  const results = deliver(ctx, paymentId, { copies: 5 });
  assert.equal(results.length, 5);
  assert.ok(results.every((r) => r.outcome === 'confirmed' && r.reservationId === reservation.id));
  assert.equal(ctx.store.listPaymentRecords().length, 1);
  assert.equal(ctx.store.listReservations().filter((r) => r.state === 'confirmed').length, 1);
});

test('notifications arriving out of order still confirm once', async () => {
  for (const reverse of [false, true]) {
    const ctx = createTestSystem();
    const { paymentId } = await reserve(ctx);
    ctx.provider.scheduleNotification(paymentId);
    ctx.provider.completePayment(paymentId);
    ctx.provider.scheduleNotification(paymentId);
    const results = ctx.provider.flush({ reverse });
    assert.equal(results.length, 2);
    assert.ok(results.every((r) => r.outcome === 'confirmed'));
    assert.equal(ctx.store.listPaymentRecords().length, 1);
    assert.equal(ctx.store.getSeat('A1').state, 'confirmed');
  }
});

test('a delayed notification does nothing until it is due', async () => {
  const ctx = createTestSystem({ holdMs: 1000 });
  const { reservation, paymentId } = await reserve(ctx);
  ctx.provider.completePayment(paymentId);
  ctx.provider.scheduleNotification(paymentId, { delayMs: 500 });
  assert.deepEqual(ctx.provider.flush(), []);
  assert.equal(ctx.store.getReservation(reservation.id).state, 'held');
  ctx.clock.advance(500);
  const results = ctx.provider.flush();
  assert.equal(results.length, 1);
  assert.equal(results[0].outcome, 'confirmed');
});

test('a notification with an invalid signature is rejected and recorded as rejected', async () => {
  const ctx = createTestSystem();
  const { reservation, paymentId } = await reserve(ctx);
  ctx.provider.completePayment(paymentId);
  const results = deliver(ctx, paymentId, { validSignature: false });
  assert.deepEqual(results, [{ outcome: 'rejected', reason: 'invalid_signature' }]);
  assert.deepEqual(ctx.store.listRejections().map((r) => r.reason), ['invalid_signature']);
  assert.equal(ctx.store.getReservation(reservation.id).state, 'held');
  assert.equal(ctx.store.listPaymentRecords().length, 0);
});

test('a notification whose body was changed after signing is rejected', async () => {
  const ctx = createTestSystem();
  const { reservation, paymentId } = await reserve(ctx);
  ctx.provider.completePayment(paymentId);
  const signedBody = JSON.stringify({ paymentId: 'pay_other' });
  const alteredBody = JSON.stringify({ paymentId });
  const result = handleNotification(ctx, { body: alteredBody, signature: sign(SECRET, signedBody) });
  assert.equal(result.outcome, 'rejected');
  assert.equal(ctx.store.getReservation(reservation.id).state, 'held');
});

test('a signed notification with an unreadable body is rejected', () => {
  const ctx = createTestSystem();
  const body = 'this is not json';
  const result = handleNotification(ctx, { body, signature: sign(SECRET, body) });
  assert.deepEqual(result, { outcome: 'rejected', reason: 'malformed' });
  assert.deepEqual(ctx.store.listRejections().map((r) => r.reason), ['malformed']);
});

test('a notification received while the recorder is down is deferred and confirms on redelivery', async () => {
  const ctx = createTestSystem();
  const { reservation, paymentId } = await reserve(ctx);
  ctx.provider.completePayment(paymentId);
  ctx.store.setAvailable(false);
  assert.deepEqual(deliver(ctx, paymentId).map((r) => r.outcome), ['deferred']);
  assert.equal(ctx.store.listPaymentRecords().length, 0);
  ctx.store.setAvailable(true);
  assert.deepEqual(deliver(ctx, paymentId).map((r) => r.outcome), ['confirmed']);
  assert.equal(ctx.store.getReservation(reservation.id).state, 'confirmed');
});

test('a payment after expiry is recorded as late, refund required, and the seat stays free', async () => {
  const ctx = createTestSystem({ holdMs: 1000 });
  const { reservation, paymentId } = await reserve(ctx);
  ctx.clock.advance(1001);
  expireHolds(ctx);
  ctx.provider.completePayment(paymentId);
  const [result] = deliver(ctx, paymentId);
  assert.equal(result.outcome, 'late_refund_required');
  assert.equal(result.message, 'late payment, refund required');
  assert.equal(ctx.store.getSeat('A1').state, 'free');
  assert.equal(ctx.store.getReservation(reservation.id).state, 'expired');
});

test('a late payment never confirms a seat now held by another customer', async () => {
  const ctx = createTestSystem({ holdMs: 1000 });
  const ana = await reserve(ctx, 'A1', 'ana');
  ctx.clock.advance(1001);
  expireHolds(ctx);
  const ben = await reserve(ctx, 'A1', 'ben');

  ctx.provider.completePayment(ana.paymentId);
  const [late] = deliver(ctx, ana.paymentId);
  assert.equal(late.outcome, 'late_refund_required');
  assert.equal(ctx.store.getSeat('A1').reservationId, ben.reservation.id);
  assert.equal(ctx.store.getSeat('A1').state, 'held');
  assert.equal(ctx.store.getReservation(ben.reservation.id).state, 'held');
  assert.equal(ctx.store.getReservation(ana.reservation.id).state, 'expired');

  ctx.provider.completePayment(ben.paymentId);
  const [onTime] = deliver(ctx, ben.paymentId);
  assert.equal(onTime.outcome, 'confirmed');
  assert.equal(ctx.store.getSeat('A1').reservationId, ben.reservation.id);
  assert.equal(ctx.store.getReservation(ana.reservation.id).state, 'expired');
});

test('a payment made after the window but before the expiry job releases the hold is late', async () => {
  const ctx = createTestSystem({ holdMs: 1000 });
  const { reservation, paymentId } = await reserve(ctx);
  ctx.clock.advance(1001);
  ctx.provider.completePayment(paymentId);
  assert.equal(recordPayment(ctx, paymentId).outcome, 'late_refund_required');
  assert.equal(ctx.store.getReservation(reservation.id).state, 'expired');
  assert.equal(ctx.store.getSeat('A1').state, 'free');
});

test('a payment made inside the window is confirmed even when reported after it, if the hold was not released', async () => {
  const ctx = createTestSystem({ holdMs: 1000 });
  const { reservation, paymentId } = await reserve(ctx);
  ctx.provider.completePayment(paymentId);
  ctx.clock.advance(1500);
  assert.equal(recordPayment(ctx, paymentId).outcome, 'confirmed');
  assert.equal(ctx.store.getReservation(reservation.id).state, 'confirmed');
  assert.equal(ctx.store.getSeat('A1').state, 'confirmed');
});

test('a payment for a released hold is recorded as late and does not confirm', async () => {
  const ctx = createTestSystem();
  const { reservation, paymentId } = await reserve(ctx);
  releaseReservation(ctx, reservation.id);
  ctx.provider.completePayment(paymentId);
  const [result] = deliver(ctx, paymentId);
  assert.equal(result.outcome, 'late_refund_required');
  assert.equal(ctx.store.getReservation(reservation.id).state, 'released');
  assert.equal(ctx.store.getSeat('A1').state, 'free');
});

test('a late payment reported five times gives one record', async () => {
  const ctx = createTestSystem({ holdMs: 1000 });
  const { paymentId } = await reserve(ctx);
  ctx.clock.advance(1001);
  expireHolds(ctx);
  ctx.provider.completePayment(paymentId);
  const results = deliver(ctx, paymentId, { copies: 5 });
  assert.equal(results.length, 5);
  assert.ok(results.every((r) => r.outcome === 'late_refund_required'));
  assert.equal(ctx.store.listPaymentRecords().length, 1);
});

test('nothing addressed outside the allowed in-memory set (confirm)', () => {
  assertBoundary();
});

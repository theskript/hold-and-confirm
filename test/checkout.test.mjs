import { test } from 'node:test';
import assert from 'node:assert/strict';
import { expireHolds, startCheckout } from '../src/index.mjs';
import { assertBoundary, checkInvariants, createTestSystem, mulberry32, reserve } from './helpers.mjs';

test('checkout holds the seat and creates a payment at the provider', async () => {
  const ctx = createTestSystem();
  const { reservation, paymentId } = await reserve(ctx, 'A1', 'ana', 40);
  assert.equal(reservation.state, 'held');
  assert.equal(reservation.paymentId, paymentId);
  assert.equal(ctx.store.getSeat('A1').state, 'held');
  assert.equal(ctx.provider.paymentCount(), 1);
  assert.deepEqual(ctx.store.getIntent(paymentId), { paymentId, reservationId: reservation.id, amount: 40 });
  assert.equal(ctx.provider.queryStatus(paymentId).status, 'pending');
});

test('two customers asking for the same seat in an interleaved schedule, exactly one wins', async () => {
  for (let seed = 1; seed <= 100; seed += 1) {
    const rand = mulberry32(seed);
    const ctx = createTestSystem();
    const ask = async (customer) => {
      for (let turns = Math.floor(rand() * 5); turns > 0; turns -= 1) await Promise.resolve();
      return startCheckout(ctx, { seatId: 'A1', customer, amount: 40 });
    };
    const results = await Promise.all([ask('ana'), ask('ben'), ask('cy')]);
    assert.equal(results.filter((result) => result.ok).length, 1, `seed ${seed}`);
    for (const result of results.filter((r) => !r.ok)) assert.equal(result.reason, 'seat_unavailable');
    assert.equal(ctx.store.listReservations().filter((r) => r.state === 'held').length, 1, `seed ${seed}`);
    assert.deepEqual(checkInvariants(ctx), [], `seed ${seed}`);
  }
});

test('the customer who loses a seat race gets a clear refusal', async () => {
  const ctx = createTestSystem();
  await reserve(ctx, 'A1', 'ana');
  const result = await startCheckout(ctx, { seatId: 'A1', customer: 'ben', amount: 40 });
  assert.equal(result.ok, false);
  assert.equal(result.reason, 'seat_unavailable');
  assert.match(result.message, /A1/);
  assert.equal(ctx.provider.paymentCount(), 1);
});

test('checkout refuses when the recorder is unavailable and takes no payment', async () => {
  const ctx = createTestSystem();
  ctx.store.setAvailable(false);
  const result = await startCheckout(ctx, { seatId: 'A1', customer: 'ana', amount: 40 });
  assert.equal(result.ok, false);
  assert.equal(result.reason, 'recorder_unavailable');
  assert.match(result.message, /no payment was taken/);
  assert.equal(ctx.provider.paymentCount(), 0);
  assert.equal(ctx.store.getSeat('A1').state, 'free');
  assert.equal(ctx.store.listReservations().length, 0);
});

test('checkout works again once the recorder recovers', async () => {
  const ctx = createTestSystem();
  ctx.store.setAvailable(false);
  assert.equal((await startCheckout(ctx, { seatId: 'A1', customer: 'ana', amount: 40 })).ok, false);
  ctx.store.setAvailable(true);
  assert.equal((await startCheckout(ctx, { seatId: 'A1', customer: 'ana', amount: 40 })).ok, true);
});

test('a recorder that fails after the hold leaves no payable hold and the expiry job frees the seat', async () => {
  const ctx = createTestSystem({ holdMs: 1000 });
  const provider = ctx.provider;
  ctx.provider = {
    ...provider,
    async createPayment(request) {
      const created = await provider.createPayment(request);
      ctx.store.setAvailable(false);
      return created;
    },
  };
  const result = await startCheckout(ctx, { seatId: 'A1', customer: 'ana', amount: 40 });
  assert.equal(result.ok, false);
  assert.equal(result.reason, 'recorder_unavailable');
  assert.deepEqual(ctx.store.listIntents(), []);

  ctx.store.setAvailable(true);
  assert.equal(ctx.store.getSeat('A1').state, 'held');
  ctx.clock.advance(1001);
  const summary = expireHolds(ctx);
  assert.equal(summary.expired.length, 1);
  assert.equal(ctx.store.getSeat('A1').state, 'free');
});

test('nothing addressed outside the allowed in-memory set (checkout)', () => {
  assertBoundary();
});

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { expireHolds, reconcile, startCheckout } from '../src/index.mjs';
import { assertBoundary, checkInvariants, createTestSystem, mulberry32 } from './helpers.mjs';

const SEQUENCES = 250;
const STEPS = 60;
const SEATS = ['A1', 'A2', 'A3'];
const CUSTOMERS = ['ana', 'ben', 'cy', 'dee'];
const EVENTS = [
  'hold', 'hold', 'hold',
  'pay', 'pay', 'pay',
  'notify', 'notify', 'notify',
  'lose',
  'advance', 'advance', 'advance',
  'expire', 'expire',
  'reconcile', 'reconcile',
  'outage',
];

async function runSequence(seed, tally) {
  const rand = mulberry32(seed);
  const pick = (list) => list[Math.floor(rand() * list.length)];
  const between = (low, high) => low + Math.floor(rand() * (high - low + 1));
  const ctx = createTestSystem({ seats: SEATS, holdMs: 100 });
  const paymentIds = [];
  let recorderUp = true;

  for (let step = 0; step < STEPS; step += 1) {
    const event = pick(EVENTS);
    if (event === 'hold') {
      const result = await startCheckout(ctx, { seatId: pick(SEATS), customer: pick(CUSTOMERS), amount: 40 });
      if (result.ok) paymentIds.push(result.paymentId);
    } else if (event === 'pay') {
      const pending = paymentIds.filter((id) => ctx.provider.queryStatus(id).status === 'pending');
      if (pending.length > 0) ctx.provider.completePayment(pick(pending));
    } else if (event === 'notify' && paymentIds.length > 0) {
      ctx.provider.scheduleNotification(pick(paymentIds), {
        copies: between(1, 5),
        delayMs: between(0, 60),
        validSignature: rand() > 0.15,
      });
      ctx.provider.flush({ reverse: rand() < 0.5 });
    } else if (event === 'lose' && paymentIds.length > 0) {
      ctx.provider.scheduleNotification(pick(paymentIds), { copies: 0 });
    } else if (event === 'advance') {
      ctx.clock.advance(between(1, 120));
    } else if (event === 'expire') {
      expireHolds(ctx);
    } else if (event === 'reconcile') {
      reconcile(ctx);
    } else if (event === 'outage') {
      recorderUp = !recorderUp;
      ctx.store.setAvailable(recorderUp);
    }
    assert.deepEqual(checkInvariants(ctx), [], `seed ${seed}, step ${step}, after ${event}`);
  }

  // Let everything settle: recorder back, late notifications delivered, poller and expiry run.
  ctx.store.setAvailable(true);
  ctx.clock.advance(1000);
  ctx.provider.flush();
  reconcile(ctx);
  expireHolds(ctx);
  assert.deepEqual(checkInvariants(ctx), [], `seed ${seed}, after settling`);
  assert.equal(ctx.store.listReservations().filter((r) => r.state === 'held').length, 0, `seed ${seed}: a hold never ended`);
  for (const id of paymentIds) {
    if (ctx.provider.queryStatus(id).status === 'paid') {
      assert.ok(ctx.store.getPaymentRecord(id), `seed ${seed}: ${id} was paid but never recorded`);
    }
  }

  const records = ctx.store.listPaymentRecords();
  tally.confirmed += records.filter((r) => r.outcome === 'confirmed').length;
  tally.late += records.filter((r) => r.outcome === 'late_refund_required').length;
  tally.rejected += ctx.store.listRejections().length;
}

test('the seeded generator gives the same numbers for the same seed', () => {
  const first = mulberry32(42);
  const second = mulberry32(42);
  const other = mulberry32(43);
  const a = Array.from({ length: 5 }, first);
  assert.deepEqual(Array.from({ length: 5 }, second), a);
  assert.notDeepEqual(Array.from({ length: 5 }, other), a);
  assert.ok(a.every((n) => n >= 0 && n < 1));
});

test('the invariant checker reports a seat confirmed twice', () => {
  const ctx = createTestSystem();
  const base = { seatId: 'A1', customer: 'x', createdAt: 0, expiresAt: 10, paymentId: null };
  ctx.store.insertReservation({ ...base, id: 'bad_1', state: 'confirmed' });
  ctx.store.insertReservation({ ...base, id: 'bad_2', state: 'confirmed' });
  const problems = checkInvariants(ctx).join('\n');
  assert.match(problems, /seat A1 confirmed 2 times/);
  assert.match(problems, /bad_1 is confirmed with 0 payment records/);
});

test('250 seeded random event sequences keep every invariant', async () => {
  const tally = { confirmed: 0, late: 0, rejected: 0 };
  for (let seed = 1; seed <= SEQUENCES; seed += 1) await runSequence(seed, tally);
  // The runs must exercise the interesting paths, or the invariants prove nothing.
  assert.ok(tally.confirmed > 0, 'no sequence confirmed a payment');
  assert.ok(tally.late > 0, 'no sequence recorded a late payment');
  assert.ok(tally.rejected > 0, 'no sequence rejected a notification');
});

test('nothing addressed outside the allowed in-memory set (simulation)', () => {
  assertBoundary();
});

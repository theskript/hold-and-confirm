import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  IllegalTransitionError,
  SeatUnavailableError,
  UnknownSeatError,
  assertReservationTransition,
  assertSeatTransition,
  confirmReservation,
  expireReservation,
  holdSeat,
  releaseReservation,
} from '../src/index.mjs';
import { createTestSystem } from './helpers.mjs';

test('a free seat can be held and the hold carries an expiry time', () => {
  const ctx = createTestSystem({ holdMs: 1000 });
  const start = ctx.clock.now();
  const reservation = holdSeat(ctx, 'A1', 'ana');
  assert.equal(reservation.state, 'held');
  assert.equal(reservation.expiresAt, start + 1000);
  assert.deepEqual(ctx.store.getSeat('A1'), { id: 'A1', state: 'held', reservationId: reservation.id });
});

test('a seat cannot be held twice', () => {
  const ctx = createTestSystem();
  holdSeat(ctx, 'A1', 'ana');
  assert.throws(() => holdSeat(ctx, 'A1', 'ben'), SeatUnavailableError);
  assert.equal(ctx.store.listReservations().length, 1);
});

test('holding a seat that does not exist throws', () => {
  const ctx = createTestSystem();
  assert.throws(() => holdSeat(ctx, 'Z9', 'ana'), UnknownSeatError);
});

test('confirming a held reservation confirms its seat', () => {
  const ctx = createTestSystem();
  const { id } = holdSeat(ctx, 'A1', 'ana');
  const confirmed = confirmReservation(ctx, id);
  assert.equal(confirmed.state, 'confirmed');
  assert.equal(ctx.store.getSeat('A1').state, 'confirmed');
});

test('a confirmed reservation cannot be confirmed again', () => {
  const ctx = createTestSystem();
  const { id } = holdSeat(ctx, 'A1', 'ana');
  confirmReservation(ctx, id);
  assert.throws(() => confirmReservation(ctx, id), IllegalTransitionError);
  assert.throws(() => expireReservation(ctx, id), IllegalTransitionError);
  assert.equal(ctx.store.getSeat('A1').state, 'confirmed');
});

test('releasing a hold frees the seat', () => {
  const ctx = createTestSystem();
  const { id } = holdSeat(ctx, 'A1', 'ana');
  const released = releaseReservation(ctx, id);
  assert.equal(released.state, 'released');
  assert.deepEqual(ctx.store.getSeat('A1'), { id: 'A1', state: 'free', reservationId: null });
});

test('an expired or released reservation cannot move again', () => {
  const ctx = createTestSystem();
  const first = holdSeat(ctx, 'A1', 'ana');
  expireReservation(ctx, first.id);
  assert.throws(() => confirmReservation(ctx, first.id), IllegalTransitionError);
  assert.throws(() => releaseReservation(ctx, first.id), IllegalTransitionError);
  const second = holdSeat(ctx, 'A2', 'ben');
  releaseReservation(ctx, second.id);
  assert.throws(() => confirmReservation(ctx, second.id), IllegalTransitionError);
  assert.throws(() => expireReservation(ctx, second.id), IllegalTransitionError);
});

test('a seat freed by expiry can be held by someone else under a new reservation', () => {
  const ctx = createTestSystem();
  const first = holdSeat(ctx, 'A1', 'ana');
  expireReservation(ctx, first.id);
  const second = holdSeat(ctx, 'A1', 'ben');
  assert.notEqual(second.id, first.id);
  assert.equal(ctx.store.getSeat('A1').reservationId, second.id);
  assert.equal(ctx.store.getReservation(first.id).state, 'expired');
});

test('the transition tables allow only free to held to confirmed, or back to free', () => {
  assert.doesNotThrow(() => assertSeatTransition('free', 'held'));
  assert.doesNotThrow(() => assertSeatTransition('held', 'free'));
  assert.doesNotThrow(() => assertSeatTransition('held', 'confirmed'));
  assert.throws(() => assertSeatTransition('free', 'confirmed'), IllegalTransitionError);
  assert.throws(() => assertSeatTransition('confirmed', 'free'), IllegalTransitionError);
  assert.throws(() => assertReservationTransition('expired', 'held'), IllegalTransitionError);
  assert.throws(() => assertReservationTransition('confirmed', 'released'), IllegalTransitionError);
});

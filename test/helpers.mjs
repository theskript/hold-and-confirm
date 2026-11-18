import assert from 'node:assert/strict';
import { ALLOWED_DESTINATIONS, createMemoryTransport, createSystem, manualClock, startCheckout } from '../src/index.mjs';

export const SECRET = 'test-shared-secret';

const transports = [];

// Every system a test builds uses a transport registered here, so the suite can check where traffic went.
export function createTestSystem({ seats = ['A1', 'A2', 'A3'], holdMs = 1000 } = {}) {
  const transport = createMemoryTransport();
  transports.push(transport);
  return createSystem({ seats, holdMs, secret: SECRET, clock: manualClock(), transport });
}

export const trafficSeen = () => transports.flatMap((transport) => transport.destinations);

export const outsideAllowed = (destinations) => destinations.filter((destination) => !ALLOWED_DESTINATIONS.has(destination));

export function assertBoundary() {
  assert.ok(trafficSeen().length > 0, 'the test file produced no provider traffic to check');
  assert.deepEqual(outsideAllowed(trafficSeen()), []);
}

export async function reserve(ctx, seatId = 'A1', customer = 'ana', amount = 40) {
  const result = await startCheckout(ctx, { seatId, customer, amount });
  assert.equal(result.ok, true, JSON.stringify(result));
  return { reservation: result.reservation, paymentId: result.paymentId };
}

// Sends one notification through the provider and returns what the endpoint answered.
export function deliver(ctx, paymentId, options) {
  ctx.provider.scheduleNotification(paymentId, options);
  return ctx.provider.flush();
}

export function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Returns a list of problems; an empty list means every invariant holds.
export function checkInvariants(ctx) {
  const problems = [];
  const { store } = ctx;
  const reservations = store.listReservations();
  const records = store.listPaymentRecords();
  const reservationById = new Map(reservations.map((reservation) => [reservation.id, reservation]));

  for (const seat of store.listSeats()) {
    const confirmed = reservations.filter((r) => r.seatId === seat.id && r.state === 'confirmed');
    const live = reservations.filter((r) => r.seatId === seat.id && (r.state === 'held' || r.state === 'confirmed'));
    if (confirmed.length > 1) problems.push(`seat ${seat.id} confirmed ${confirmed.length} times`);
    if (live.length > 1) problems.push(`seat ${seat.id} has ${live.length} live reservations`);
    if (seat.state === 'free' && live.length !== 0) problems.push(`seat ${seat.id} is free but has a live reservation`);
    if (seat.state !== 'free' && (live.length !== 1 || live[0].id !== seat.reservationId || live[0].state !== seat.state)) {
      problems.push(`seat ${seat.id} is ${seat.state} but its reservation disagrees`);
    }
  }

  const recordsPerReservation = new Map();
  for (const record of records) {
    recordsPerReservation.set(record.reservationId, (recordsPerReservation.get(record.reservationId) ?? 0) + 1);
    const reservation = reservationById.get(record.reservationId);
    if (record.outcome === 'confirmed' && reservation?.state !== 'confirmed') {
      problems.push(`record ${record.paymentId} says confirmed but ${record.reservationId} is not`);
    }
    if (record.outcome === 'late_refund_required' && reservation?.state === 'confirmed') {
      problems.push(`record ${record.paymentId} is late but ${record.reservationId} is confirmed`);
    }
  }
  for (const [reservationId, count] of recordsPerReservation) {
    if (count > 1) problems.push(`reservation ${reservationId} has ${count} payment records`);
  }

  for (const reservation of reservations.filter((r) => r.state === 'confirmed')) {
    const mine = records.filter((record) => record.reservationId === reservation.id);
    if (mine.length !== 1) {
      problems.push(`reservation ${reservation.id} is confirmed with ${mine.length} payment records`);
    } else if (!(mine[0].paidAt < reservation.expiresAt)) {
      problems.push(`reservation ${reservation.id} was confirmed for a payment made after its hold expired`);
    }
  }
  return problems;
}

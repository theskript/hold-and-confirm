export const RESERVATION_TRANSITIONS = Object.freeze({
  held: ['confirmed', 'expired', 'released'],
  confirmed: [],
  expired: [],
  released: [],
});

export const SEAT_TRANSITIONS = Object.freeze({
  free: ['held'],
  held: ['confirmed', 'free'],
  confirmed: [],
});

export class IllegalTransitionError extends Error {
  constructor(message) {
    super(message);
    this.name = 'IllegalTransitionError';
  }
}

export class SeatUnavailableError extends Error {
  constructor(seatId) {
    super(`seat ${seatId} is not free`);
    this.name = 'SeatUnavailableError';
  }
}

export class UnknownSeatError extends Error {
  constructor(seatId) {
    super(`seat ${seatId} does not exist`);
    this.name = 'UnknownSeatError';
  }
}

function assertTransition(table, kind, from, to) {
  if (!(table[from] ?? []).includes(to)) throw new IllegalTransitionError(`${kind} cannot go from ${from} to ${to}`);
}

export const assertReservationTransition = (from, to) => assertTransition(RESERVATION_TRANSITIONS, 'reservation', from, to);
export const assertSeatTransition = (from, to) => assertTransition(SEAT_TRANSITIONS, 'seat', from, to);

function needReservation(store, id) {
  const reservation = store.getReservation(id);
  if (!reservation) throw new Error(`unknown reservation ${id}`);
  return reservation;
}

// The free check and the hold happen in one synchronous step, so two callers cannot both win.
export function holdSeat(ctx, seatId, customer) {
  const { store, clock, holdMs } = ctx;
  const seat = store.getSeat(seatId);
  if (!seat) throw new UnknownSeatError(seatId);
  if (seat.state !== 'free') throw new SeatUnavailableError(seatId);
  return store.atomic(() => {
    assertSeatTransition('free', 'held');
    const id = store.nextId('rsv');
    const now = clock.now();
    store.insertReservation({
      id,
      seatId,
      customer,
      state: 'held',
      createdAt: now,
      expiresAt: now + holdMs,
      paymentId: null,
    });
    store.updateSeat(seatId, { state: 'held', reservationId: id });
    return store.getReservation(id);
  });
}

// Time is not checked here: whether a payment was in time is decided in confirm.mjs.
export function confirmReservation(ctx, reservationId) {
  const { store, clock } = ctx;
  const reservation = needReservation(store, reservationId);
  assertReservationTransition(reservation.state, 'confirmed');
  const seat = store.getSeat(reservation.seatId);
  if (seat.state !== 'held' || seat.reservationId !== reservation.id) {
    throw new IllegalTransitionError(`seat ${seat.id} is not held by ${reservation.id}`);
  }
  assertSeatTransition('held', 'confirmed');
  return store.atomic(() => {
    store.updateReservation(reservation.id, { state: 'confirmed', confirmedAt: clock.now() });
    store.updateSeat(seat.id, { state: 'confirmed' });
    return store.getReservation(reservation.id);
  });
}

// Frees the seat only if this reservation still holds it.
function endHold(ctx, reservationId, to) {
  const { store } = ctx;
  const reservation = needReservation(store, reservationId);
  assertReservationTransition(reservation.state, to);
  const seat = store.getSeat(reservation.seatId);
  return store.atomic(() => {
    store.updateReservation(reservation.id, { state: to });
    if (seat.state === 'held' && seat.reservationId === reservation.id) {
      assertSeatTransition('held', 'free');
      store.updateSeat(seat.id, { state: 'free', reservationId: null });
    }
    return store.getReservation(reservation.id);
  });
}

export const expireReservation = (ctx, reservationId) => endHold(ctx, reservationId, 'expired');
export const releaseReservation = (ctx, reservationId) => endHold(ctx, reservationId, 'released');

export class StoreUnavailableError extends Error {
  constructor() {
    super('the recorder is unavailable');
    this.name = 'StoreUnavailableError';
  }
}

export class DuplicateRecordError extends Error {
  constructor(what) {
    super(`${what} already exists`);
    this.name = 'DuplicateRecordError';
  }
}

// In-memory recorder of seats, reservations, payment intents and recorded payments.
export function createStore({ seats = [] } = {}) {
  let state = {
    seats: new Map(),
    reservations: new Map(),
    intents: new Map(),
    records: new Map(),
    rejections: [],
    counters: {},
  };
  let available = true;
  for (const id of seats) state.seats.set(id, { id, state: 'free', reservationId: null });

  const guard = () => {
    if (!available) throw new StoreUnavailableError();
  };
  const copy = (value) => (value === undefined ? undefined : { ...value });
  const copies = (map) => [...map.values()].map(copy);
  function need(map, id, what) {
    const value = map.get(id);
    if (!value) throw new Error(`unknown ${what} ${id}`);
    return value;
  }

  return {
    setAvailable(flag) {
      available = Boolean(flag);
    },
    async health() {
      guard();
      return true;
    },
    // Runs fn and restores every change if it throws.
    atomic(fn) {
      guard();
      const snapshot = structuredClone(state);
      try {
        return fn();
      } catch (error) {
        state = snapshot;
        throw error;
      }
    },
    nextId(prefix) {
      guard();
      const next = (state.counters[prefix] ?? 0) + 1;
      state.counters[prefix] = next;
      return `${prefix}_${next}`;
    },

    getSeat: (id) => copy(state.seats.get(id)),
    getReservation: (id) => copy(state.reservations.get(id)),
    getIntent: (paymentId) => copy(state.intents.get(paymentId)),
    getPaymentRecord: (paymentId) => copy(state.records.get(paymentId)),
    listSeats: () => copies(state.seats),
    listReservations: () => copies(state.reservations),
    listIntents: () => copies(state.intents),
    listPaymentRecords: () => copies(state.records),
    listRejections: () => state.rejections.map(copy),

    updateSeat(id, patch) {
      guard();
      Object.assign(need(state.seats, id, 'seat'), patch);
    },
    insertReservation(reservation) {
      guard();
      if (state.reservations.has(reservation.id)) throw new DuplicateRecordError(`reservation ${reservation.id}`);
      state.reservations.set(reservation.id, { ...reservation });
    },
    updateReservation(id, patch) {
      guard();
      Object.assign(need(state.reservations, id, 'reservation'), patch);
    },
    attachPayment(reservationId, { paymentId, amount }) {
      guard();
      const reservation = need(state.reservations, reservationId, 'reservation');
      if (state.intents.has(paymentId)) throw new DuplicateRecordError(`payment intent ${paymentId}`);
      state.intents.set(paymentId, { paymentId, reservationId, amount });
      reservation.paymentId = paymentId;
    },
    // The second line of defence behind recordPayment: one record per payment, enforced here too.
    insertPaymentRecord(record) {
      guard();
      if (state.records.has(record.paymentId)) throw new DuplicateRecordError(`payment record ${record.paymentId}`);
      state.records.set(record.paymentId, { ...record });
    },
    insertRejection(entry) {
      guard();
      state.rejections.push({ ...entry });
    },
  };
}

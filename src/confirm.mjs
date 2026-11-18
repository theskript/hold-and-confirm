import { confirmReservation, expireReservation } from './holds.mjs';
import { verifySignature } from './provider.mjs';
import { StoreUnavailableError } from './store.mjs';

export const OUTCOME = Object.freeze({
  CONFIRMED: 'confirmed',
  LATE: 'late_refund_required',
  NOT_PAID: 'not_paid_yet',
  FAILED: 'payment_failed',
  UNKNOWN: 'unknown_payment',
  REJECTED: 'rejected',
  DEFERRED: 'deferred',
});

const LATE_MESSAGE = 'late payment, refund required';

function resultOf(record) {
  const result = { paymentId: record.paymentId, outcome: record.outcome, reservationId: record.reservationId };
  if (record.outcome === OUTCOME.LATE) result.message = LATE_MESSAGE;
  return result;
}

// The only place a payment is recorded. The notification handler and the poller both end here.
// It asks the provider for the status instead of trusting a notification, so the order,
// number and content of notifications cannot change the outcome.
export function recordPayment(ctx, paymentId) {
  const { store, provider, clock } = ctx;

  const existing = store.getPaymentRecord(paymentId);
  if (existing) return resultOf(existing);

  const intent = store.getIntent(paymentId);
  if (!intent) return { paymentId, outcome: OUTCOME.UNKNOWN, reservationId: null };

  const status = provider.queryStatus(paymentId);
  if (status.status === 'failed') return { paymentId, outcome: OUTCOME.FAILED, reservationId: intent.reservationId };
  if (status.status !== 'paid') return { paymentId, outcome: OUTCOME.NOT_PAID, reservationId: intent.reservationId };

  return store.atomic(() => {
    const reservation = store.getReservation(intent.reservationId);
    const seat = store.getSeat(reservation.seatId);
    // In time means the customer paid before the hold ran out, whenever we heard about it.
    const inTime = status.paidAt < reservation.expiresAt;
    const holdsSeat = reservation.state === 'held' && seat.state === 'held' && seat.reservationId === reservation.id;

    let outcome;
    if (inTime && holdsSeat) {
      confirmReservation(ctx, reservation.id);
      outcome = OUTCOME.CONFIRMED;
    } else {
      if (reservation.state === 'held' && !inTime) expireReservation(ctx, reservation.id);
      outcome = OUTCOME.LATE;
    }

    store.insertPaymentRecord({
      paymentId,
      reservationId: reservation.id,
      outcome,
      amount: status.amount,
      paidAt: status.paidAt,
      recordedAt: clock.now(),
    });
    return resultOf(store.getPaymentRecord(paymentId));
  });
}

// The notification endpoint: verify, then hand over to recordPayment. A failure to record
// is answered as deferred so the provider repeats the notification and the poller covers it.
export function handleNotification(ctx, message) {
  const { store, clock, secret } = ctx;
  try {
    if (!verifySignature(secret, message.body, message.signature)) {
      store.insertRejection({ at: clock.now(), reason: 'invalid_signature' });
      return { outcome: OUTCOME.REJECTED, reason: 'invalid_signature' };
    }
    let event;
    try {
      event = JSON.parse(message.body);
    } catch {
      event = null;
    }
    if (!event || typeof event.paymentId !== 'string') {
      store.insertRejection({ at: clock.now(), reason: 'malformed' });
      return { outcome: OUTCOME.REJECTED, reason: 'malformed' };
    }
    return recordPayment(ctx, event.paymentId);
  } catch (error) {
    if (error instanceof StoreUnavailableError) return { outcome: OUTCOME.DEFERRED, reason: 'recorder_unavailable' };
    throw error;
  }
}

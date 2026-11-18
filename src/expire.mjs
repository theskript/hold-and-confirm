import { OUTCOME, recordPayment } from './confirm.mjs';
import { expireReservation } from './holds.mjs';
import { StoreUnavailableError } from './store.mjs';

// Releases holds whose time has run out. Before releasing, it asks about the payment, so a
// customer who paid in time but whose notification was lost is confirmed, not released.
// If that question cannot be recorded, the hold is left alone and retried on the next run.
export function expireHolds(ctx) {
  const { store, clock } = ctx;
  const now = clock.now();
  const summary = { expired: [], confirmed: [], skipped: [] };
  for (const reservation of store.listReservations()) {
    if (reservation.state !== 'held' || now < reservation.expiresAt) continue;
    try {
      if (reservation.paymentId) {
        const result = recordPayment(ctx, reservation.paymentId);
        if (result.outcome === OUTCOME.CONFIRMED) {
          summary.confirmed.push(reservation.id);
          continue;
        }
      }
      if (store.getReservation(reservation.id).state === 'held') expireReservation(ctx, reservation.id);
      summary.expired.push(reservation.id);
    } catch (error) {
      if (!(error instanceof StoreUnavailableError)) throw error;
      summary.skipped.push(reservation.id);
    }
  }
  return summary;
}

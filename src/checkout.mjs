import { SeatUnavailableError, holdSeat, releaseReservation } from './holds.mjs';
import { StoreUnavailableError } from './store.mjs';

const RECORDER_MESSAGE =
  'Checkout is unavailable: payments cannot be recorded right now, so no payment was taken. Please try again shortly.';

const refusal = (reason, message) => ({ ok: false, reason, message });

// Fails closed: if the recorder cannot be reached, no hold is made and no payment is created.
export async function startCheckout(ctx, { seatId, customer, amount }) {
  const { store } = ctx;

  try {
    await store.health();
  } catch (error) {
    if (error instanceof StoreUnavailableError) return refusal('recorder_unavailable', RECORDER_MESSAGE);
    throw error;
  }

  let reservation;
  try {
    reservation = holdSeat(ctx, seatId, customer);
  } catch (error) {
    if (error instanceof SeatUnavailableError) return refusal('seat_unavailable', `Seat ${seatId} is not available.`);
    if (error instanceof StoreUnavailableError) return refusal('recorder_unavailable', RECORDER_MESSAGE);
    throw error;
  }

  try {
    const { paymentId } = await ctx.provider.createPayment({ reservationId: reservation.id, amount });
    store.attachPayment(reservation.id, { paymentId, amount });
    return { ok: true, reservation: store.getReservation(reservation.id), paymentId };
  } catch (error) {
    try {
      releaseReservation(ctx, reservation.id);
    } catch {
      // The recorder is down, so the hold stays and the expiry job frees it later.
    }
    if (error instanceof StoreUnavailableError) return refusal('recorder_unavailable', RECORDER_MESSAGE);
    throw error;
  }
}

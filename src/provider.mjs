import { createHmac, timingSafeEqual } from 'node:crypto';

export const MERCHANT_NOTIFICATIONS = 'memory://merchant/notifications';
export const PROVIDER_PAYMENTS = 'memory://provider/payments';
export const PROVIDER_STATUS = 'memory://provider/status';
export const ALLOWED_DESTINATIONS = new Set([MERCHANT_NOTIFICATIONS, PROVIDER_PAYMENTS, PROVIDER_STATUS]);

export function sign(secret, body) {
  return createHmac('sha256', secret).update(body).digest('hex');
}

export function verifySignature(secret, body, signature) {
  if (typeof body !== 'string' || typeof signature !== 'string') return false;
  const expected = Buffer.from(sign(secret, body), 'hex');
  const given = Buffer.from(signature, 'hex');
  return given.length === expected.length && timingSafeEqual(given, expected);
}

// Every message the provider sends or receives goes through send(), which records its destination.
export function createMemoryTransport() {
  const routes = new Map();
  const destinations = [];
  return {
    destinations,
    route(destination, handler) {
      routes.set(destination, handler);
    },
    send(message) {
      destinations.push(message.destination);
      const handler = routes.get(message.destination);
      if (!handler) throw new Error(`no route for ${message.destination}`);
      return handler(message);
    },
  };
}

const EVENT_TYPES = { pending: 'payment.pending', paid: 'payment.succeeded', failed: 'payment.failed' };

// A simulated payment provider. Nothing here talks to a network.
export function createProvider({ clock, secret, transport }) {
  const payments = new Map();
  let paymentCount = 0;
  let eventCount = 0;
  let order = 0;
  let queue = [];

  function need(paymentId) {
    const payment = payments.get(paymentId);
    if (!payment) throw new Error(`the provider does not know ${paymentId}`);
    return payment;
  }

  transport.route(PROVIDER_PAYMENTS, ({ payload }) => {
    paymentCount += 1;
    const paymentId = `pay_${paymentCount}`;
    payments.set(paymentId, {
      paymentId,
      reservationId: payload.reservationId,
      amount: payload.amount,
      status: 'pending',
      paidAt: null,
      events: 0,
    });
    return { paymentId };
  });

  transport.route(PROVIDER_STATUS, ({ payload }) => {
    const payment = payments.get(payload.paymentId);
    if (!payment) return { status: 'unknown', paidAt: null, amount: null };
    return { status: payment.status, paidAt: payment.paidAt, amount: payment.amount };
  });

  return {
    async createPayment({ reservationId, amount }) {
      return transport.send({ destination: PROVIDER_PAYMENTS, payload: { reservationId, amount } });
    },
    // The polling answer: authoritative, and the only source of truth for status.
    queryStatus(paymentId) {
      return transport.send({ destination: PROVIDER_STATUS, payload: { paymentId } });
    },
    paymentCount: () => payments.size,

    // The customer pays on the provider's side; this sends nothing by itself.
    completePayment(paymentId) {
      const payment = need(paymentId);
      if (payment.status !== 'pending') throw new Error(`${paymentId} is already ${payment.status}`);
      payment.status = 'paid';
      payment.paidAt = clock.now();
    },
    failPayment(paymentId) {
      const payment = need(paymentId);
      if (payment.status !== 'pending') throw new Error(`${paymentId} is already ${payment.status}`);
      payment.status = 'failed';
    },

    // copies: 0 loses the notification, 1 delivers once, more repeat it. The event is
    // captured now and may be delivered later, which is how stale and reordered events arise.
    scheduleNotification(paymentId, { type, copies = 1, delayMs = 0, validSignature = true } = {}) {
      const payment = need(paymentId);
      payment.events += 1;
      eventCount += 1;
      const body = JSON.stringify({
        eventId: `evt_${eventCount}`,
        paymentId,
        type: type ?? EVENT_TYPES[payment.status],
        sequence: payment.events,
      });
      const signature = sign(validSignature ? secret : `${secret}-wrong`, body);
      const deliverAt = clock.now() + delayMs;
      for (let i = 0; i < copies; i += 1) {
        order += 1;
        queue.push({ deliverAt, order, message: { destination: MERCHANT_NOTIFICATIONS, body, signature } });
      }
      return copies;
    },
    // Delivers every notification that is due, oldest first or newest first.
    flush({ reverse = false } = {}) {
      const now = clock.now();
      const due = queue
        .filter((entry) => entry.deliverAt <= now)
        .sort((a, b) => a.deliverAt - b.deliverAt || a.order - b.order);
      queue = queue.filter((entry) => entry.deliverAt > now);
      if (reverse) due.reverse();
      return due.map((entry) => transport.send(entry.message));
    },
    pendingNotifications: () => queue.length,
  };
}

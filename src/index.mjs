import { systemClock } from './clock.mjs';
import { handleNotification } from './confirm.mjs';
import { MERCHANT_NOTIFICATIONS, createMemoryTransport, createProvider } from './provider.mjs';
import { createStore } from './store.mjs';

export * from './checkout.mjs';
export * from './clock.mjs';
export * from './confirm.mjs';
export * from './expire.mjs';
export * from './holds.mjs';
export * from './provider.mjs';
export * from './reconcile.mjs';
export * from './store.mjs';

// Wires the store, the simulated provider and the notification endpoint to one transport.
export function createSystem({
  seats = ['A1', 'A2', 'A3'],
  holdMs = 10 * 60 * 1000,
  secret = 'test-shared-secret',
  clock = systemClock(),
  transport = createMemoryTransport(),
} = {}) {
  const store = createStore({ seats });
  const provider = createProvider({ clock, secret, transport });
  const ctx = { clock, store, provider, transport, secret, holdMs };
  transport.route(MERCHANT_NOTIFICATIONS, (message) => handleNotification(ctx, message));
  return ctx;
}

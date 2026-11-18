import { test } from 'node:test';
import assert from 'node:assert/strict';
import { StoreUnavailableError, createStore } from '../src/index.mjs';

test('every mutation throws while the recorder is unavailable, reads still work', async () => {
  const store = createStore({ seats: ['A1'] });
  store.setAvailable(false);
  assert.throws(() => store.updateSeat('A1', { state: 'held' }), StoreUnavailableError);
  assert.throws(() => store.nextId('rsv'), StoreUnavailableError);
  assert.throws(() => store.insertRejection({ reason: 'x' }), StoreUnavailableError);
  assert.throws(() => store.atomic(() => 1), StoreUnavailableError);
  await assert.rejects(store.health(), StoreUnavailableError);
  assert.equal(store.getSeat('A1').state, 'free');
  store.setAvailable(true);
  assert.equal(await store.health(), true);
});

test('atomic rolls every change back when the function throws', () => {
  const store = createStore({ seats: ['A1'] });
  assert.throws(
    () =>
      store.atomic(() => {
        store.updateSeat('A1', { state: 'held', reservationId: 'rsv_1' });
        store.insertRejection({ reason: 'x' });
        throw new Error('stop half way');
      }),
    /stop half way/,
  );
  assert.deepEqual(store.getSeat('A1'), { id: 'A1', state: 'free', reservationId: null });
  assert.deepEqual(store.listRejections(), []);
});

test('the store refuses a second record for the same payment', () => {
  const store = createStore();
  store.insertPaymentRecord({ paymentId: 'pay_1', reservationId: 'rsv_1', outcome: 'confirmed' });
  assert.throws(
    () => store.insertPaymentRecord({ paymentId: 'pay_1', reservationId: 'rsv_1', outcome: 'confirmed' }),
    /already exists/,
  );
  assert.equal(store.listPaymentRecords().length, 1);
});

test('reads return copies, so callers cannot change stored state', () => {
  const store = createStore({ seats: ['A1'] });
  const seat = store.getSeat('A1');
  seat.state = 'confirmed';
  store.listSeats()[0].state = 'confirmed';
  assert.equal(store.getSeat('A1').state, 'free');
});

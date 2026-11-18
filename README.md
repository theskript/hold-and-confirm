# hold-and-confirm

A small demonstration of how a reservation system can hold a seat while a customer pays through a payment provider, and then confirm that payment exactly once, even when the provider's notifications are missed, repeated, late or out of order. It runs on invented data against a simulated payment provider, with no dependencies and no network.

## The problem

A customer picks a seat. The system holds it so nobody else can take it, and sends the customer to pay. Payment happens on the provider's side, and the system only learns about it from a notification. Notifications are not reliable: one can be lost, one can arrive twice, one can arrive after the hold has run out, and two can arrive in the wrong order. The system still has to end up in a state a customer would accept: a seat is never sold twice, a payment is never recorded twice, a paid customer is not left without a seat when the system could have known, and a customer who paid too late is flagged for a refund.

## Design

- Hold: a seat goes from free to held, and a hold has an expiry time. A held seat can become confirmed, or go back to free through expiry or release. Any other move throws.
- Expiry: a job releases holds whose time has run out. Before releasing a hold that has a payment, it asks about the payment, so a customer who paid in time but whose notification was lost is confirmed instead of released.
- One recording function: `recordPayment(paymentId)` in `src/confirm.mjs` is the only place a payment is recorded. It returns the same result however often it runs, and the store refuses a second record for the same payment as a second line of defence.
- Notification plus polling: the notification handler and the reconciliation poller both end in `recordPayment`. The function asks the provider for the payment's status instead of trusting the notification, so the number, order and timing of notifications cannot change the outcome. A notification is only a prompt to look.
- Late payment rule: a payment counts as in time if the provider says it was made before the hold's expiry time and the reservation still holds the seat. Otherwise it is recorded as "late payment, refund required" and never confirms a seat that was released or is now held by someone else. A payment made in time but reported after the expiry time is still confirmed if nothing has released the hold; once the hold is released, the payment is late.
- Fail closed: checkout checks the recorder first. If payments cannot be recorded, it refuses with a clear message and takes no payment.
- Transport boundary: every message to or from the provider goes through an injected in-memory transport that records its destination. Tests assert that nothing was addressed outside the allowed in-memory set.
- Signatures: notifications carry an HMAC of their body with a shared test secret. An invalid signature is rejected and recorded as rejected.

## Run

Requires Node.js 20 or later. There is no install step.

```sh
npm test
```

## What the tests measure

There are 65 tests in 10 files under `test/`. They cover:

- the seat and reservation state machine, including illegal moves and the injectable clock;
- a seat that cannot be held twice, and 100 seeded interleavings of three customers asking for one seat, each with exactly one winner;
- a notification delivered once, twice and five times, delayed, reordered, lost and recovered by the poller, with an invalid signature, with a changed body, and while the recorder is down;
- payments after expiry, for a released hold, and for a seat now held by someone else;
- expiry releasing unpaid holds only, and refusing to release while the recorder is down;
- checkout refusing when the recorder is unavailable;
- 250 seeded random sequences of 60 steps each (hold, pay, duplicate, lose, delay, expire, reconcile, recorder outage). After every step the checks are that no seat is confirmed twice, every confirmed reservation has exactly one recorded payment, no seat is both held and confirmed, and no reservation is confirmed for a payment made after its hold expired. After each sequence settles, every paid payment must have a record and no hold may remain;
- a boundary check that all provider traffic goes through the injected transport and that nothing was addressed outside the allowed in-memory set, plus a source scan that finds no network module;
- `docs/failure-modes.md`, a register of twelve failure modes, each with a guard; `test/registry.test.mjs` fails if a guard no longer exists.

## What the tests do not show

- There is no real payment provider. The simulated one behaves as the tests tell it to, so it shows that the design copes with the behaviours listed, not that a real provider behaves like that.
- There is no persistence. The store is in memory, and "the recorder is unavailable" is a switch, not a real outage.
- There is no multi-process concurrency. Interleavings are simulated in one process by yielding at await points, and the hold is one synchronous step. A shared database would need a real uniqueness constraint or lock.
- Time is simulated. Clock skew between the provider and the system is not modelled, and the provider's payment time is taken as correct.
- Refunds are flagged, not issued.
- The random sequences are seeded and finite. Passing them is evidence, not proof.
- The register test proves a guard exists, not that it works.

## Licence

MIT, see `LICENSE`.

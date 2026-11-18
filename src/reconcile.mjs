import { OUTCOME, recordPayment } from './confirm.mjs';
import { StoreUnavailableError } from './store.mjs';

const BUCKETS = {
  [OUTCOME.CONFIRMED]: 'confirmed',
  [OUTCOME.LATE]: 'late',
  [OUTCOME.FAILED]: 'failed',
};

// Covers every payment with no record, including holds that already ended: a customer can
// pay for a hold that expired, and that payment still has to be found.
export function reconcile(ctx) {
  const { store } = ctx;
  const summary = { checked: 0, confirmed: [], late: [], pending: [], failed: [], deferred: [] };
  for (const intent of store.listIntents()) {
    if (store.getPaymentRecord(intent.paymentId)) continue;
    summary.checked += 1;
    let result;
    try {
      result = recordPayment(ctx, intent.paymentId);
    } catch (error) {
      if (!(error instanceof StoreUnavailableError)) throw error;
      summary.deferred.push(intent.paymentId);
      continue;
    }
    summary[BUCKETS[result.outcome] ?? 'pending'].push(intent.paymentId);
  }
  return summary;
}

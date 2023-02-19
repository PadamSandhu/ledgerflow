import { InvalidPaymentTransitionError, PaymentAction, PaymentRecord, PaymentStatus } from '../ledger/types';

export const ALLOWED_TRANSITIONS: Record<PaymentStatus, PaymentAction[]> = {
  created: ['authorize'],
  authorized: ['capture'],
  captured: ['capture', 'settle', 'refund', 'dispute'],
  settled: ['refund', 'dispute'],
  refunded: ['refund', 'dispute'],
  disputed: ['resolve_dispute_won', 'resolve_dispute_lost'],
  dispute_won: [],
  dispute_lost: [],
};

export function getAvailableActions(payment: PaymentRecord): PaymentAction[] {
  const candidates = ALLOWED_TRANSITIONS[payment.status] ?? [];
  return candidates.filter((action) => {
    if (action === 'capture') return payment.holdRemaining > 0;
    if (action === 'refund' || action === 'dispute') return payment.capturedAmount - payment.refundedAmount > 0;
    return true;
  });
}

export function assertTransitionAllowed(payment: PaymentRecord, action: PaymentAction): void {
  const allowed = ALLOWED_TRANSITIONS[payment.status] ?? [];
  if (!allowed.includes(action)) {
    throw new InvalidPaymentTransitionError(
      `Cannot perform "${action}" while payment ${payment.id} is in "${payment.status}" state`
    );
  }
}

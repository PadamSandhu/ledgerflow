import {
  FeeRefundPolicy,
  InvalidPaymentTransitionError,
  PaymentAction,
  PaymentRecord,
  PaymentStatus,
} from '../ledger/types';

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

export interface TransitionInput {
  action: PaymentAction;
  amount?: number;
  finalCapture?: boolean;
  feePolicy?: FeeRefundPolicy;
  disputeFee?: number;
}

export interface TransitionPlan {
  nextStatus: PaymentStatus;
  actionAmount: number;
  releaseHoldAmount: number;
  platformFeeDelta: number;
  netMerchantDelta: number;
  disputeFeeAmount: number;
  updates: Partial<PaymentRecord>;
}

function assertPositiveInt(value: number, label: string): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value <= 0) {
    throw new InvalidPaymentTransitionError(`${label} must be a positive integer in minor units`);
  }
  return value;
}

export function getAvailableActions(payment: PaymentRecord): PaymentAction[] {
  const candidates = ALLOWED_TRANSITIONS[payment.status] ?? [];
  return candidates.filter((action) => {
    if (action === 'capture') {
      return payment.holdRemaining > 0;
    }
    if (action === 'refund' || action === 'dispute') {
      return payment.capturedAmount - payment.refundedAmount > 0;
    }
    return true;
  });
}

export function planPaymentTransition(payment: PaymentRecord, input: TransitionInput): TransitionPlan {
  const allowed = ALLOWED_TRANSITIONS[payment.status] ?? [];
  if (!allowed.includes(input.action)) {
    throw new InvalidPaymentTransitionError(
      `Cannot perform "${input.action}" while payment ${payment.id} is in "${payment.status}" state`
    );
  }

  switch (input.action) {
    case 'authorize': {
      const authAmount = assertPositiveInt(input.amount ?? payment.amount, 'authorization amount');
      if (authAmount > payment.amount) {
        throw new InvalidPaymentTransitionError(
          `Authorization amount (${authAmount}) cannot exceed payment amount (${payment.amount})`
        );
      }
      return {
        nextStatus: 'authorized',
        actionAmount: authAmount,
        releaseHoldAmount: 0,
        platformFeeDelta: 0,
        netMerchantDelta: 0,
        disputeFeeAmount: 0,
        updates: {
          status: 'authorized',
          authorizedAmount: authAmount,
          holdRemaining: authAmount,
        },
      };
    }

    case 'capture': {
      if (payment.holdRemaining <= 0) {
        throw new InvalidPaymentTransitionError(
          `Payment ${payment.id} has no remaining authorization hold to capture`
        );
      }
      const captureAmount = assertPositiveInt(input.amount ?? payment.holdRemaining, 'capture amount');
      if (captureAmount > payment.holdRemaining) {
        throw new InvalidPaymentTransitionError(
          `Capture amount (${captureAmount}) exceeds remaining authorization hold (${payment.holdRemaining})`
        );
      }

      const isFinal = input.finalCapture ?? captureAmount === payment.holdRemaining;
      const releaseHoldAmount = isFinal ? payment.holdRemaining : captureAmount;
      const nextHoldRemaining = isFinal ? 0 : payment.holdRemaining - captureAmount;

      const newCapturedTotal = payment.capturedAmount + captureAmount;
      const targetFeeTotal = Math.round((newCapturedTotal * payment.feeBps) / 10000);
      const feeDelta = targetFeeTotal - payment.platformFeeAmount;
      const netMerchantDelta = captureAmount - feeDelta;

      return {
        nextStatus: 'captured',
        actionAmount: captureAmount,
        releaseHoldAmount,
        platformFeeDelta: feeDelta,
        netMerchantDelta,
        disputeFeeAmount: 0,
        updates: {
          status: 'captured',
          capturedAmount: newCapturedTotal,
          holdRemaining: nextHoldRemaining,
          platformFeeAmount: targetFeeTotal,
        },
      };
    }

    case 'settle': {
      const netPayable = payment.capturedAmount - payment.platformFeeAmount;
      const netAlreadyRefunded = payment.refundedAmount - payment.refundedFeeAmount;
      const settleAmount = netPayable - netAlreadyRefunded;
      if (settleAmount <= 0) {
        throw new InvalidPaymentTransitionError(
          `Payment ${payment.id} has no remaining merchant payable to settle`
        );
      }
      return {
        nextStatus: 'settled',
        actionAmount: settleAmount,
        releaseHoldAmount: payment.holdRemaining,
        platformFeeDelta: 0,
        netMerchantDelta: settleAmount,
        disputeFeeAmount: 0,
        updates: {
          status: 'settled',
          holdRemaining: 0,
          settledAmount: settleAmount,
        },
      };
    }

    case 'refund': {
      const refundable = payment.capturedAmount - payment.refundedAmount;
      if (refundable <= 0) {
        throw new InvalidPaymentTransitionError(`Payment ${payment.id} has already been fully refunded`);
      }
      const refundAmount = assertPositiveInt(input.amount ?? refundable, 'refund amount');
      if (refundAmount > refundable) {
        throw new InvalidPaymentTransitionError(
          `Refund amount (${refundAmount}) exceeds remaining captured balance (${refundable})`
        );
      }

      const policy: FeeRefundPolicy = input.feePolicy ?? 'proportional';
      const newRefundedTotal = payment.refundedAmount + refundAmount;
      let feeReversal = 0;

      if (policy === 'proportional' && payment.capturedAmount > 0) {
        const targetRefundedFee = Math.round((newRefundedTotal * payment.platformFeeAmount) / payment.capturedAmount);
        feeReversal = targetRefundedFee - payment.refundedFeeAmount;
      }

      const netMerchantReversal = refundAmount - feeReversal;
      return {
        nextStatus: 'refunded',
        actionAmount: refundAmount,
        releaseHoldAmount: 0,
        platformFeeDelta: -feeReversal,
        netMerchantDelta: -netMerchantReversal,
        disputeFeeAmount: 0,
        updates: {
          status: 'refunded',
          refundedAmount: newRefundedTotal,
          refundedFeeAmount: payment.refundedFeeAmount + feeReversal,
        },
      };
    }

    case 'dispute': {
      const disputable = payment.capturedAmount - payment.refundedAmount;
      if (disputable <= 0) {
        throw new InvalidPaymentTransitionError(`Payment ${payment.id} has no remaining captured funds to dispute`);
      }
      const disputeAmount = assertPositiveInt(input.amount ?? disputable, 'dispute amount');
      if (disputeAmount > disputable) {
        throw new InvalidPaymentTransitionError(
          `Disputed amount (${disputeAmount}) exceeds remaining net captured balance (${disputable})`
        );
      }
      const disputeFee = input.disputeFee ?? 1500;
      if (!Number.isSafeInteger(disputeFee) || disputeFee < 0) {
        throw new InvalidPaymentTransitionError('Dispute fee must be a non-negative integer');
      }
      return {
        nextStatus: 'disputed',
        actionAmount: disputeAmount,
        releaseHoldAmount: 0,
        platformFeeDelta: 0,
        netMerchantDelta: 0,
        disputeFeeAmount: disputeFee,
        updates: {
          status: 'disputed',
          disputedAmount: disputeAmount,
          disputeFeeAmount: disputeFee,
        },
      };
    }

    case 'resolve_dispute_won': {
      return {
        nextStatus: 'dispute_won',
        actionAmount: payment.disputedAmount,
        releaseHoldAmount: 0,
        platformFeeDelta: 0,
        netMerchantDelta: 0,
        disputeFeeAmount: payment.disputeFeeAmount,
        updates: {
          status: 'dispute_won',
        },
      };
    }

    case 'resolve_dispute_lost': {
      return {
        nextStatus: 'dispute_lost',
        actionAmount: payment.disputedAmount,
        releaseHoldAmount: 0,
        platformFeeDelta: 0,
        netMerchantDelta: 0,
        disputeFeeAmount: payment.disputeFeeAmount,
        updates: {
          status: 'dispute_lost',
        },
      };
    }
  }
}

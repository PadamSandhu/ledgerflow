import { PaymentStatus } from '../ledger/types';

export function formatMinorUnits(amount: number, currency: string): string {
  const divisor = currency === 'JPY' ? 1 : 100;
  const fractionDigits = currency === 'JPY' ? 0 : 2;
  const value = amount / divisor;
  return new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency,
    minimumFractionDigits: fractionDigits,
    maximumFractionDigits: fractionDigits,
  }).format(value);
}

export function truncateHash(hash: string, prefixLen = 10, suffixLen = 8): string {
  if (hash.length <= prefixLen + suffixLen + 3) {
    return hash;
  }
  return `${hash.slice(0, prefixLen)}...${hash.slice(-suffixLen)}`;
}

export function statusBadgeTone(status: PaymentStatus): string {
  switch (status) {
    case 'created':
      return 'bg-slate-100 text-slate-700 border-slate-300';
    case 'authorized':
      return 'bg-amber-50 text-amber-800 border-amber-300';
    case 'captured':
      return 'bg-sky-50 text-sky-800 border-sky-300';
    case 'settled':
      return 'bg-emerald-50 text-emerald-800 border-emerald-300';
    case 'refunded':
      return 'bg-indigo-50 text-indigo-800 border-indigo-300';
    case 'disputed':
      return 'bg-rose-50 text-rose-800 border-rose-300';
    case 'dispute_won':
      return 'bg-teal-50 text-teal-800 border-teal-300';
    case 'dispute_lost':
      return 'bg-red-100 text-red-900 border-red-300';
  }
}

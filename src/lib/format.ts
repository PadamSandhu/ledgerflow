export function formatMinorUnits(amount: number, currency: string): string {
  const value = amount / 100;
  return new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency,
  }).format(value);
}

export function truncateHash(hash: string, prefixLen = 10, suffixLen = 8): string {
  if (hash.length <= prefixLen + suffixLen + 3) {
    return hash;
  }
  return `${hash.slice(0, prefixLen)}...${hash.slice(-suffixLen)}`;
}

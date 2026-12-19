// All money is stored and calculated as integer cents to avoid rounding errors.
// (The old system mixed DECIMAL columns, TRUNCATE and ROUND, giving different totals per report.)

export function toCents(rupees: number | string): number {
  const n = typeof rupees === 'string' ? Number(rupees.replace(/,/g, '')) : rupees;
  if (!Number.isFinite(n)) return 0;
  return Math.round(n * 100);
}

export function fromCents(cents: number): number {
  return cents / 100;
}

export function formatMoney(cents: number, withSymbol = false): string {
  const s = (cents / 100).toLocaleString('en-LK', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return withSymbol ? `Rs. ${s}` : s;
}

/** Percentage of a cent amount, rounded to the nearest cent. */
export function pctOf(cents: number, pct: number): number {
  return Math.round((cents * pct) / 100);
}

export function formatQty(q: number): string {
  return Number.isInteger(q) ? String(q) : q.toFixed(3).replace(/0+$/, '').replace(/\.$/, '');
}

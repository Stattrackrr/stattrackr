/** Christmas sale 2026 — runs through New Year's Day (AU). */
export const CHRISTMAS_SALE = {
  endsAt: new Date('2027-01-01T23:59:59+11:00'),
  endsLabel: '1 Jan 2027',
  percentOff: 50,
  /** Marketing "was" list prices (50% off → current Pro prices). */
  was: { monthly: 40, semiannual: 200, annual: 360 },
  now: { monthly: 20, semiannual: 100, annual: 180 },
} as const;

export function isChristmasSaleActive(now = new Date()): boolean {
  return now.getTime() <= CHRISTMAS_SALE.endsAt.getTime();
}

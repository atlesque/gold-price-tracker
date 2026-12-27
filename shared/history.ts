export type Period = 'week' | 'month' | 'year';
export interface Reference { date: string; price: number }
export interface PriceHistory {
  asOf: string;
  references: Record<Period, Reference | null>;
}

const dayFormat = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Brussels' });
export function brusselsDate(timestamp: number): string {
  return dayFormat.format(timestamp);
}

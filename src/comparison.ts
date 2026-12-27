import { brusselsDate, type Period, type PriceHistory } from '../shared/history';
import type { PriceResult } from '../shared/quote';

export const numberFormat = new Intl.NumberFormat('nl-BE', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const dateFormat = new Intl.DateTimeFormat('en-GB', { dateStyle: 'medium', timeZone: 'UTC' });

export function priceChange(price: number, reference: number) {
  const cents = Math.round(price * 100) - Math.round(reference * 100);
  const sign = cents > 0 ? '+' : cents < 0 ? '−' : '';
  const amount = Math.abs(cents) / 100;
  const percent = amount / reference * 100;
  const percentage = percent > 0 && percent < 0.005 ? '<0,01%' : `${sign}${numberFormat.format(percent)}%`;
  return {
    direction: cents > 0 ? 'up' : cents < 0 ? 'down' : 'flat',
    text: `${percentage}  ·  ${sign}€${numberFormat.format(amount)}`,
  };
}

export function initComparison(output: HTMLElement, periods: HTMLElement) {
  let history: PriceHistory | null = null;
  let price: number | undefined;
  let loading = false;

  function display() {
    const period = periods.querySelector<HTMLInputElement>('input:checked')!.value as Period;
    const reference = history?.references[period];
    if (!price || !reference || !Number.isFinite(reference.price) || reference.price <= 0 || !Number.isFinite(Date.parse(reference.date))) {
      output.textContent = loading ? '…' : 'Change unavailable';
      output.removeAttribute('title');
      output.removeAttribute('aria-label');
      delete output.dataset.direction;
      return;
    }
    const change = priceChange(price, reference.price);
    const date = dateFormat.format(Date.parse(reference.date));
    output.dataset.direction = change.direction;
    output.textContent = change.text;
    output.title = `Compared with €${numberFormat.format(reference.price)}/kg on ${date} · GOLD.DE`;
    output.setAttribute('aria-label', `Change over the last ${period}: ${change.text} per kilogram. ${output.title}`);
  }
  periods.addEventListener('change', display);

  return async (data: PriceResult) => {
    price = data.quote?.price;
    const asOf = brusselsDate(Date.parse(data.serverTime));
    if (history?.asOf !== asOf) history = null;
    if (!price || history || loading) return display();
    loading = true;
    display();
    try {
      const response = await fetch('/api/history', { signal: AbortSignal.timeout(12000) });
      if (response.ok) {
        const result: PriceHistory = await response.json();
        if (result.asOf === asOf && result.references) history = result;
      }
    } catch {
      // Retry with the next quote, without affecting the live price.
    } finally {
      loading = false;
      display();
    }
  };
}

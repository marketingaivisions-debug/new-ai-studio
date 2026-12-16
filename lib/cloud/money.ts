/** Amounts of money, kept in a currency's smallest unit (cents, paise) */

/** Currencies without decimals keep their amount as it is */
const ZERO_DECIMAL = new Set(['JPY', 'KRW', 'VND', 'CLP', 'PYG', 'UGX', 'RWF', 'XAF', 'XOF', 'XPF', 'BIF', 'DJF', 'GNF', 'KMF', 'MGA', 'VUV']);
export const minorFactor = (currency: string) => (ZERO_DECIMAL.has(currency) ? 1 : 100);

export function money(minor: number, currency: string) {
  const value = minor / minorFactor(currency);
  try {
    return new Intl.NumberFormat(undefined, { style: 'currency', currency }).format(value);
  } catch {
    return `${value.toFixed(minorFactor(currency) === 1 ? 0 : 2)} ${currency}`;
  }
}

/** Thousands marked in threes, or the Indian way: 1,499 · 1,00,000 · 1.499.000 */
const GROUPED = /^[1-9]\d{0,2}(?:,\d{2,3})*,\d{3}$|^[1-9]\d{0,2}(?:\.\d{3})+$/;

/**
 * What someone typed as a price, in the currency's smallest unit; null when it can't be read for certain.
 * "1,500" is one and a half thousand, "19,50" nineteen and a half.
 */
export function readPrice(typed: string, currency: string): number | null {
  const text = typed.replace(/[\s\u00a0\u202f'’]/g, '');
  const digits = minorFactor(currency) === 1 ? 0 : 2;
  const last = Math.max(text.lastIndexOf('.'), text.lastIndexOf(','));
  const mark = text[last];
  // A mark used twice groups thousands, and so does a single comma with three digits after it
  const grouping = last >= 0 && (text.indexOf(mark) !== last || (mark === ',' && text.length - last === 4 && !text.includes('.')));
  const whole = last < 0 || grouping ? text : text.slice(0, last);
  const rest = last < 0 || grouping ? '' : text.slice(last + 1);
  if (!/^\d+$/.test(whole) && !(GROUPED.test(whole) && (grouping || !whole.includes(mark)))) return null;
  if (!/^\d*$/.test(rest) || rest.length > digits) return null;
  const minor = Number(whole.replace(/[.,]/g, '')) * minorFactor(currency) + Number(rest.padEnd(digits, '0') || 0);
  return minor >= 1 && minor <= 99_999_999_999 ? minor : null;
}

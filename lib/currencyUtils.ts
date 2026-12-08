// Currency symbol mapping
export const CURRENCY_SYMBOLS: Record<string, string> = {
  USD: '$',
  AUD: '$',
  GBP: '£',
  EUR: '€',
};

// Exchange rates (base: USD)
// These should ideally be fetched from an API, but using static rates for now
export const EXCHANGE_RATES: Record<string, number> = {
  USD: 1.0,
  AUD: 1.52,  // 1 USD = 1.52 AUD
  GBP: 0.79,  // 1 USD = 0.79 GBP
  EUR: 0.92,  // 1 USD = 0.92 EUR
};

// Convert currency
export function convertCurrency(amount: number, fromCurrency: string, toCurrency: string): number {
  if (fromCurrency === toCurrency) return amount;
  
  // Convert to USD first (if not already USD)
  const amountInUSD = amount / (EXCHANGE_RATES[fromCurrency] || 1);
  
  // Convert from USD to target currency
  const convertedAmount = amountInUSD * (EXCHANGE_RATES[toCurrency] || 1);
  
  return convertedAmount;
}

// Get currency symbol
export function getCurrencySymbol(currency: string): string {
  return CURRENCY_SYMBOLS[currency] || '$';
}

export type OddsDisplayFormat = 'american' | 'decimal';

/** Default odds display for new users (no saved preference). */
export const DEFAULT_ODDS_FORMAT: OddsDisplayFormat = 'decimal';

export function readOddsFormatPreference(): OddsDisplayFormat {
  if (typeof window === 'undefined') return DEFAULT_ODDS_FORMAT;
  try {
    const saved = localStorage.getItem('oddsFormat');
    if (saved === 'decimal' || saved === 'american') return saved;
  } catch {
    // ignore
  }
  return DEFAULT_ODDS_FORMAT;
}

export function writeOddsFormatPreference(format: OddsDisplayFormat): void {
  if (typeof window === 'undefined') return;
  try {
    localStorage.setItem('oddsFormat', format);
  } catch {
    // ignore
  }
}

// Convert decimal odds to American odds
export function decimalToAmerican(decimal: number): string {
  if (decimal >= 2.0) {
    return `+${Math.round((decimal - 1) * 100)}`;
  } else {
    return `-${Math.round(100 / (decimal - 1))}`;
  }
}

// Convert American odds to decimal odds
export function americanToDecimal(american: number): number {
  if (american > 0) {
    return (american / 100) + 1;
  } else {
    return (100 / Math.abs(american)) + 1;
  }
}

/**
 * Parse a bookmaker odds string (American ±110 or decimal 1.91) into decimal price.
 * Used to rank "best" Aussie prices on the props board.
 */
export function oddsStringToDecimal(oddsStr: string | null | undefined): number | null {
  if (oddsStr == null) return null;
  const raw = String(oddsStr).trim();
  if (!raw || raw.toUpperCase() === 'N/A') return null;
  const cleaned = raw.replace(/[^0-9.+-]/g, '');
  const parsed = Number.parseFloat(cleaned);
  if (!Number.isFinite(parsed) || parsed === 0) return null;

  // Explicit American (+150 / -110) or |value| >= 100.
  if (/^[+-]/.test(raw) || Math.abs(parsed) >= 100) {
    return americanToDecimal(parsed);
  }
  // Unsigned 1.01–50 → already decimal (AU soccer / many AU boards).
  if (parsed > 1 && parsed < 50) return parsed;
  if (parsed < 0) return americanToDecimal(parsed);
  return americanToDecimal(parsed);
}

// Format odds based on user preference
export function formatOdds(
  decimal: number | null | undefined,
  format: OddsDisplayFormat
): string {
  if (decimal == null || !Number.isFinite(decimal) || decimal <= 1) {
    return '--';
  }

  if (format === 'american') {
    return decimalToAmerican(decimal);
  }
  return decimal.toFixed(2);
}

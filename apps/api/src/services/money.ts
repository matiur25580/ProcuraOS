/**
 * Exact money and FX primitives.
 *
 * Amounts are integer minor units. FX rates are rational values expressed as
 * quote major units per one base major unit; no binary floating-point math is used.
 */
export type RoundingMode = "down" | "up" | "half_up" | "half_even";

export class MoneyError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "MoneyError";
  }
}

const CURRENCY_EXPONENTS: Readonly<Record<string, number>> = {
  AED: 2, AUD: 2, BDT: 2, BRL: 2, CAD: 2, CHF: 2, CNY: 2, CZK: 2,
  DKK: 2, EUR: 2, GBP: 2, HKD: 2, HUF: 2, IDR: 2, ILS: 2, INR: 2,
  JPY: 0, KRW: 0, KWD: 3, LKR: 2, MXN: 2, MYR: 2, NPR: 2, NOK: 2,
  NZD: 2, OMR: 3, PHP: 2, PKR: 2, PLN: 2, QAR: 2, RON: 2, SAR: 2,
  SEK: 2, SGD: 2, THB: 2, TRY: 2, TWD: 2, USD: 2, VND: 0, ZAR: 2,
  BIF: 0, CLP: 0, DJF: 0, GNF: 0, ISK: 0, KMF: 0, PYG: 0, RWF: 0,
  UGX: 0, UYI: 0, VUV: 0, XAF: 0, XOF: 0, XPF: 0,
  BHD: 3, IQD: 3, JOD: 3, LYD: 3, TND: 3,
  CLF: 4, UYW: 4,
};

export function getCurrencyExponent(currency: string): number {
  const normalized = currency.toUpperCase();
  if (!/^[A-Z]{3}$/.test(normalized)) {
    throw new MoneyError("Currency must be a three-letter ISO 4217 code");
  }
  const exponent = CURRENCY_EXPONENTS[normalized];
  if (exponent === undefined) {
    throw new MoneyError(`Currency ${normalized} is not in the supported currency metadata table`);
  }
  return exponent;
}

export function assertMinorAmount(amount: number, allowZero = true): number {
  if (!Number.isSafeInteger(amount) || amount < 0 || (!allowZero && amount === 0)) {
    throw new MoneyError(allowZero
      ? "Amount must be a non-negative safe integer in minor units"
      : "Amount must be a positive safe integer in minor units");
  }
  return amount;
}

export function sumMinorAmounts(amounts: readonly number[]): number {
  let total = 0;
  for (const amount of amounts) {
    assertMinorAmount(amount);
    total += amount;
    if (!Number.isSafeInteger(total)) {
      throw new MoneyError("Sum exceeds safe monetary precision");
    }
  }
  return total;
}

function pow10(exponent: number): bigint {
  return 10n ** BigInt(exponent);
}

function roundPositiveRational(
  numerator: bigint,
  denominator: bigint,
  mode: RoundingMode,
): bigint {
  const quotient = numerator / denominator;
  const remainder = numerator % denominator;

  if (remainder === 0n || mode === "down") return quotient;
  if (mode === "up") return quotient + 1n;

  const doubledRemainder = remainder * 2n;
  if (doubledRemainder < denominator) return quotient;
  if (doubledRemainder > denominator) return quotient + 1n;

  if (mode === "half_up") return quotient + 1n;
  return quotient % 2n === 0n ? quotient : quotient + 1n;
}

export interface ConvertMinorUnitsInput {
  amountMinor: number;
  baseCurrency: string;
  quoteCurrency: string;
  rateNumerator: number;
  rateDenominator: number;
  roundingMode?: RoundingMode;
}

/**
 * Convert base minor units to quote minor units.
 * The rational rate is quote major units / base major unit.
 */
export function convertMinorUnits(input: ConvertMinorUnitsInput): number {
  const amountMinor = assertMinorAmount(input.amountMinor);
  const baseCurrency = input.baseCurrency.toUpperCase();
  const quoteCurrency = input.quoteCurrency.toUpperCase();

  if (baseCurrency === quoteCurrency) {
    throw new MoneyError("FX conversion requires two different currencies");
  }

  const baseExponent = getCurrencyExponent(baseCurrency);
  const quoteExponent = getCurrencyExponent(quoteCurrency);
  assertMinorAmount(input.rateNumerator, false);
  assertMinorAmount(input.rateDenominator, false);

  const numerator =
    BigInt(amountMinor) *
    BigInt(input.rateNumerator) *
    pow10(quoteExponent);
  const denominator =
    BigInt(input.rateDenominator) * pow10(baseExponent);

  const converted = roundPositiveRational(
    numerator,
    denominator,
    input.roundingMode ?? "half_even",
  );

  if (converted > BigInt(Number.MAX_SAFE_INTEGER)) {
    throw new MoneyError("Converted amount exceeds safe monetary precision");
  }
  return Number(converted);
}

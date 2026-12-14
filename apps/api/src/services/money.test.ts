import { describe, expect, it } from "vitest";
import {
  assertMinorAmount,
  convertMinorUnits,
  getCurrencyExponent,
  MoneyError,
  sumMinorAmounts,
} from "./money.js";

describe("currency metadata", () => {
  it.each([
    ["JPY", 0],
    ["USD", 2],
    ["INR", 2],
    ["KWD", 3],
    ["CLF", 4],
  ])("returns the configured exponent for %s", (currency, exponent) => {
    expect(getCurrencyExponent(currency)).toBe(exponent);
  });

  it("normalizes lowercase codes and rejects unsupported codes", () => {
    expect(getCurrencyExponent("inr")).toBe(2);
    expect(() => getCurrencyExponent("US")).toThrow(MoneyError);
    expect(() => getCurrencyExponent("ZZZ")).toThrow(MoneyError);
  });
});

describe("minor-unit validation and aggregation", () => {
  it("accepts non-negative safe integer amounts", () => {
    expect(assertMinorAmount(0)).toBe(0);
    expect(assertMinorAmount(Number.MAX_SAFE_INTEGER)).toBe(Number.MAX_SAFE_INTEGER);
    expect(assertMinorAmount(1, false)).toBe(1);
  });

  it.each([-1, 1.25, Number.NaN, Number.POSITIVE_INFINITY, Number.MAX_SAFE_INTEGER + 1])(
    "rejects invalid minor amount %s",
    (amount) => {
      expect(() => assertMinorAmount(amount)).toThrow(MoneyError);
    },
  );

  it("can require a positive amount", () => {
    expect(() => assertMinorAmount(0, false)).toThrow(MoneyError);
  });

  it("sums without allowing unsafe integer overflow", () => {
    expect(sumMinorAmounts([100, 250, 50])).toBe(400);
    expect(() => sumMinorAmounts([Number.MAX_SAFE_INTEGER, 1])).toThrow(
      "Sum exceeds safe monetary precision",
    );
  });
});

describe("exact FX conversion", () => {
  it("converts between currencies with different minor-unit exponents", () => {
    // 100.00 INR at 1/80 USD per INR = 1.25 USD.
    expect(
      convertMinorUnits({
        amountMinor: 10_000,
        baseCurrency: "INR",
        quoteCurrency: "USD",
        rateNumerator: 1,
        rateDenominator: 80,
      }),
    ).toBe(125);
  });

  it("supports zero- and three-decimal quote currencies", () => {
    expect(
      convertMinorUnits({
        amountMinor: 100,
        baseCurrency: "USD",
        quoteCurrency: "JPY",
        rateNumerator: 150,
        rateDenominator: 1,
      }),
    ).toBe(150);

    expect(
      convertMinorUnits({
        amountMinor: 100,
        baseCurrency: "USD",
        quoteCurrency: "KWD",
        rateNumerator: 1,
        rateDenominator: 1,
      }),
    ).toBe(1_000);
  });

  it("applies explicit rounding modes at exact half-unit boundaries", () => {
    const base = {
      amountMinor: 100,
      baseCurrency: "USD",
      quoteCurrency: "JPY",
      rateNumerator: 1,
      rateDenominator: 2,
    };
    expect(convertMinorUnits({ ...base, roundingMode: "down" })).toBe(0);
    expect(convertMinorUnits({ ...base, roundingMode: "up" })).toBe(1);
    expect(convertMinorUnits({ ...base, roundingMode: "half_up" })).toBe(1);
    expect(convertMinorUnits({ ...base, roundingMode: "half_even" })).toBe(0);
    expect(
      convertMinorUnits({ ...base, amountMinor: 300, roundingMode: "half_even" }),
    ).toBe(2);
  });

  it("rejects same-currency conversion, invalid rates and unsafe results", () => {
    const base = {
      amountMinor: 100,
      baseCurrency: "USD",
      quoteCurrency: "USD",
      rateNumerator: 1,
      rateDenominator: 1,
    };
    expect(() => convertMinorUnits(base)).toThrow("two different currencies");
    expect(() =>
      convertMinorUnits({ ...base, quoteCurrency: "JPY", rateNumerator: 0 }),
    ).toThrow(MoneyError);
    expect(() =>
      convertMinorUnits({
        ...base,
        quoteCurrency: "JPY",
        amountMinor: Number.MAX_SAFE_INTEGER,
        rateNumerator: Number.MAX_SAFE_INTEGER,
      }),
    ).toThrow("Converted amount exceeds safe monetary precision");
  });
});

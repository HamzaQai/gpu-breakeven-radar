import { describe, expect, it } from 'vitest';
import rawPrices from '../data/prices.json';
import { assertValidPricesPayload, validatePricesPayload } from '../src/lib/schema';

describe('prices.json Schema & Guardrail Validator', () => {
  it('accepts the real live-generated data/prices.json with 0 errors', () => {
    const errs = validatePricesPayload(rawPrices);
    expect(errs).toEqual([]);
    const parsed = assertValidPricesPayload(rawPrices);
    expect(parsed.gpu_offers.length).toBeGreaterThanOrEqual(30);
    expect(parsed.api_models.length).toBeGreaterThanOrEqual(20);
  });

  it('rejects negative, zero, NaN, and aberrant GPU hourly prices', () => {
    for (const badPrice of [-1.5, 0, Number.NaN, Number.POSITIVE_INFINITY, 999.99]) {
      const clone = structuredClone(rawPrices) as Record<string, unknown>;
      const offers = clone.gpu_offers as Record<string, unknown>[];
      offers[0].price_per_hour = badPrice;
      const errs = validatePricesPayload(clone);
      expect(errs.length).toBeGreaterThan(0);
      expect(errs.some((e) => e.includes('aberrant price_per_hour'))).toBe(true);
    }
  });

  it('rejects duplicate offer IDs and non-HTTPS source URLs', () => {
    const clone = structuredClone(rawPrices) as Record<string, unknown>;
    const offers = clone.gpu_offers as Record<string, unknown>[];
    offers[1].id = offers[0].id;
    offers[2].source_url = 'http://insecure.example.com/pricing';

    const errs = validatePricesPayload(clone);
    expect(errs.some((e) => e.includes('duplicate id'))).toBe(true);
    expect(errs.some((e) => e.includes('invalid source_url'))).toBe(true);
  });

  it('rejects corrupted API cached input price higher than uncached input price', () => {
    const clone = structuredClone(rawPrices) as Record<string, unknown>;
    const apis = clone.api_models as Record<string, unknown>[];
    apis[0].input_per_1m = 1.0;
    apis[0].cached_input_per_1m = 5.0;

    const errs = validatePricesPayload(clone);
    expect(errs.some((e) => e.includes('aberrant cached_input_per_1m'))).toBe(true);
  });
});

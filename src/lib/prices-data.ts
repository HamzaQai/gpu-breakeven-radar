import rawPrices from '../../data/prices.json';
import { assertValidPricesPayload } from './schema';
import type { PricesPayload } from './types';

export const LIVE_PRICES: PricesPayload = assertValidPricesPayload(rawPrices);

export function getLowestPriceByGpu(slug: string): number | null {
  const matches = LIVE_PRICES.gpu_offers.filter((o) => o.gpu_slug === slug);
  if (matches.length === 0) return null;
  return Math.min(...matches.map((m) => m.price_per_hour));
}

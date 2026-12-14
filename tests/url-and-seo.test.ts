import { describe, expect, it } from 'vitest';
import {
  buildProviderOutboundLink,
  getProviderAffiliateInfo,
  isPartnerIdConfigured,
} from '../src/lib/affiliates';
import { decodeStateFromQuery, encodeStateToQuery, sanitizeInput } from '../src/lib/calculator';
import { BREAKEVEN_PAGES, COMPARE_PAGES, GPU_PAGES, getAllStaticRoutes } from '../src/lib/seo-pages';
import { SELF_HOSTED_MODELS } from '../src/lib/catalog';
import { LIVE_PRICES } from '../src/lib/prices-data';

describe('Shareable URL State Round-Trip', () => {
  it('encodes and decodes full calculator state losslessly', () => {
    const original = sanitizeInput({
      selfHostedModelSlug: 'deepseek-r1',
      apiModelId: 'together-deepseek-r1',
      dailyTokensM: 125,
      inputRatio: 0.3,
      cacheHitRate: 0.2,
      utilizationPct: 65,
      quantization: 'int4',
      kvPrecision: 'fp16',
      avgContextTokens: 16384,
      peakConcurrency: 32,
      autoStopOffHours: true,
      preferredGpuSlug: 'h200-sxm',
    });

    const query = encodeStateToQuery(original);
    const decoded = decodeStateFromQuery(`?${query}`);
    expect(decoded).toEqual(original);
  });

  it('clamps malicious or out-of-range query parameters safely', () => {
    const decoded = decodeStateFromQuery('?tokens=-999&util=0&cache=500&quant=bogus&conc=99999');
    expect(decoded.dailyTokensM).toBe(0);
    expect(decoded.utilizationPct).toBe(5);
    expect(decoded.cacheHitRate).toBe(0.95);
    expect(decoded.quantization).toBe('fp8');
    expect(decoded.peakConcurrency).toBe(512);
  });
});

describe('Programmatic SEO & Super Board Affiliate Honesty Guard', () => {
  it('generates between 55 and 75 unique static routes with >= 4 FAQs and valid default configs on every programmatic page', () => {
    const routes = getAllStaticRoutes();
    const unique = new Set(routes);
    expect(unique.size).toBe(routes.length);
    expect(routes.length).toBeGreaterThanOrEqual(55);
    expect(routes.length).toBeLessThanOrEqual(75);
    expect(routes).toContain('/vram-calculator');
    expect(routes).toContain('/legal');
    expect(GPU_PAGES.length).toBe(9);
    expect(BREAKEVEN_PAGES.length).toBeGreaterThanOrEqual(24);
    expect(COMPARE_PAGES.length).toBeGreaterThanOrEqual(22);

    const validModels = new Set(SELF_HOSTED_MODELS.map((m) => m.slug));
    const validApis = new Set(LIVE_PRICES.api_models.map((a) => a.id));

    for (const p of [...GPU_PAGES, ...BREAKEVEN_PAGES, ...COMPARE_PAGES]) {
      expect(p.faq.length).toBeGreaterThanOrEqual(4);
      if (p.defaultCalculator.selfHostedModelSlug) {
        expect(validModels.has(p.defaultCalculator.selfHostedModelSlug)).toBe(true);
      }
      if (p.defaultCalculator.apiModelId) {
        expect(validApis.has(p.defaultCalculator.apiModelId)).toBe(true);
      }
    }
  });

  it('NEVER emits rel="sponsored" for REPLACE_* placeholder IDs and emits rel="sponsored" strictly when a real partner ID is configured', () => {
    for (const provider of ['runpod', 'vastai', 'digitalocean', 'vultr'] as const) {
      const info = getProviderAffiliateInfo(provider);
      const configured = isPartnerIdConfigured(info);
      const link = buildProviderOutboundLink(provider, 'test_campaign', 'h100-sxm');

      expect(link.isAffiliate).toBe(configured);
      expect(link.rel).toBe(configured ? 'sponsored noopener noreferrer' : 'noopener noreferrer');
      expect(link.href).toContain('utm_source=gpubreakeven');
      expect(link.href).not.toContain('REPLACE_');
    }

    // Verify helper behavior when a real partner ID IS active vs whitespace-only
    const mockConfigured = {
      ...getProviderAffiliateInfo('runpod'),
      affiliate_id: 'partner_live_12345',
    };
    expect(isPartnerIdConfigured(mockConfigured)).toBe(true);

    const mockWhitespace = {
      ...getProviderAffiliateInfo('runpod'),
      affiliate_id: '   ',
    };
    expect(isPartnerIdConfigured(mockWhitespace)).toBe(false);

    // RunPod Serverless destination MUST open /console/serverless, while Dedicated opens /console/gpu-cloud
    const rpDed = buildProviderOutboundLink('runpod', 'test', 'h100-sxm', 'dedicated_hourly');
    const rpSrv = buildProviderOutboundLink('runpod', 'test', 'h100-sxm', 'serverless_per_sec');
    expect(rpDed.href).toContain('/console/gpu-cloud');
    expect(rpSrv.href).toContain('/console/serverless');

    // Neutral providers always omit sponsored and match destination CTA copy
    for (const neutralProvider of ['modal', 'lambda'] as const) {
      const link = buildProviderOutboundLink(neutralProvider, 'test_campaign', 'h100-sxm');
      expect(link.isAffiliate).toBe(false);
      expect(link.rel).toBe('noopener noreferrer');
      expect(link.ctaLabel).toContain('pricing');
    }
  });
});

import { describe, expect, it } from 'vitest';
import {
  buildApiOutboundLink,
  buildProviderOutboundLink,
  getProviderAffiliateInfo,
  getProviderFactualNote,
  isPartnerIdConfigured,
  isProviderAffiliateActive,
  resolveApiProviderId,
} from '../src/lib/affiliates';
import {
  DAYS_PER_MONTH,
  calculateBreakEven,
  decodeStateFromQuery,
  encodeStateToQuery,
  sanitizeInput,
} from '../src/lib/calculator';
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
    expect(query).not.toContain('ops=');
    const decoded = decodeStateFromQuery(`?${query}`);
    expect(decoded).toEqual(original);

    const withOps = sanitizeInput({ ...original, opsOverheadMonthlyUsd: 2000 });
    const opsQuery = encodeStateToQuery(withOps);
    expect(opsQuery).toContain('ops=2000');
    expect(decodeStateFromQuery(`?${opsQuery}`)).toEqual(withOps);

    // Verify DevOps/SRE overhead honestly shifts dedicated monthlyCost and 1-replica breakEvenDailyTokensM
    const baseCalc = calculateBreakEven({ dailyTokensM: 40, opsOverheadMonthlyUsd: 0 }, LIVE_PRICES);
    const sreCalc = calculateBreakEven({ dailyTokensM: 40, opsOverheadMonthlyUsd: 500 }, LIVE_PRICES);
    expect(sreCalc.bestDedicated!.replicas).toBe(1);
    expect(sreCalc.bestDedicated!.monthlyCost).toBeCloseTo(baseCalc.bestDedicated!.monthlyCost + 500, 2);
    expect(sreCalc.bestDedicated!.breakEvenDailyTokensM!).toBeCloseTo(
      sreCalc.bestDedicated!.monthlyCost / (sreCalc.apiBlendedCostPer1M * DAYS_PER_MONTH),
      2
    );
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
  it('generates between 65 and 95 unique static routes with >= 4 FAQs and valid default configs on every programmatic page', () => {
    const routes = getAllStaticRoutes();
    const unique = new Set(routes);
    expect(unique.size).toBe(routes.length);
    expect(routes.length).toBeGreaterThanOrEqual(65);
    expect(routes.length).toBeLessThanOrEqual(95);
    expect(routes).toContain('/vram-calculator');
    expect(routes).toContain('/insights');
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
      expect(link.subId).toBeNull();
    }
  });

  it('injects network-specific SubID parameters for active GPU partners and supports API affiliate links', () => {
    const rp = buildProviderOutboundLink('runpod', 'home_verdict', 'mi300x', 'dedicated_hourly');
    expect(isProviderAffiliateActive('runpod')).toBe(true);
    expect(rp.href).toContain('ref=3zgp4bxj');
    expect(rp.href).toContain('subId1=home_verdict_mi300x');
    expect(rp.rel).toBe('sponsored noopener noreferrer');

    const doLink = buildProviderOutboundLink('digitalocean', 'vram_matrix', 'h100-sxm', 'dedicated_hourly');
    expect(isProviderAffiliateActive('digitalocean')).toBe(true);
    expect(doLink.href).toContain('refcode=d998a6aed792');
    expect(doLink.href).toContain('sid=vram_matrix_h100-sxm');
    expect(doLink.rel).toBe('sponsored noopener noreferrer');

    const vultrLink = buildProviderOutboundLink('vultr', 'gpu_h100', 'h100-sxm', 'dedicated_hourly');
    expect(isProviderAffiliateActive('vultr')).toBe(true);
    expect(vultrLink.href).toContain('ref=9942246-9J');
    expect(vultrLink.href).toContain('aff_sub=gpu_h100_h100-sxm');
    expect(vultrLink.rel).toBe('sponsored noopener noreferrer');
    expect(getProviderFactualNote('vultr').shortPerk).toContain('bare-metal GPUs');

    const vastLink = buildProviderOutboundLink('vastai', 'vram_matrix', 'h100-sxm', 'dedicated_hourly');
    expect(isProviderAffiliateActive('vastai')).toBe(true);
    expect(vastLink.href).toContain('ref_id=917648');
    expect(vastLink.href).toContain('subid=vram_matrix_h100-sxm');
    expect(vastLink.rel).toBe('sponsored noopener noreferrer');

    // Inactive API partner preserves official URL without rel="sponsored"
    const togetherModel = LIVE_PRICES.api_models.find((m) => m.id === 'together-llama-3-3-70b')!;
    const inactiveApi = buildApiOutboundLink(togetherModel, 'home_tri_api');
    expect(inactiveApi.isAffiliate).toBe(false);
    expect(inactiveApi.rel).toBe('noopener noreferrer');
    expect(inactiveApi.href).toBe(togetherModel.source_url);

    // Activated API partner injects affiliate_param, subid_param, UTMs, and rel="sponsored"
    const activeApi = buildApiOutboundLink(togetherModel, 'home_tri_api', {
      name: 'Together AI',
      program: 'Test Partner',
      base_url: 'https://www.together.ai/pricing',
      affiliate_param: 'ref',
      affiliate_id: 'tg_live_99',
      subid_param: 'subid',
      is_affiliate: true,
      sea_brand_bidding_allowed: false,
    });
    expect(activeApi.isAffiliate).toBe(true);
    expect(activeApi.rel).toBe('sponsored noopener noreferrer');
    expect(activeApi.href).toContain('ref=tg_live_99');
    expect(activeApi.href).toContain('subid=home_tri_api_llama-3-3-70b');
    expect(activeApi.href).toContain('utm_source=gpubreakeven');

    // Configured Novita AI affiliate maps novita models cleanly with ref=zdawmdj & utm_campaign SubID
    const novitaSample = {
      id: 'novita-deepseek-v3',
      provider: 'Novita AI',
      model_slug: 'deepseek-v3',
      source_url: 'https://novita.ai/pricing',
    };
    expect(resolveApiProviderId(novitaSample)).toBe('novita');
    const novitaLink = buildApiOutboundLink(novitaSample, 'home_tri_api');
    expect(novitaLink.isAffiliate).toBe(true);
    expect(novitaLink.rel).toBe('sponsored noopener noreferrer');
    expect(novitaLink.href).toContain('ref=zdawmdj');
    expect(novitaLink.href).toContain('utm_campaign=home_tri_api_deepseek-v3');
    expect(novitaLink.href).toContain('utm_source=gpubreakeven');
  });
});

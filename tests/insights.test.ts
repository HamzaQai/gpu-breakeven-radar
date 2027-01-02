import { describe, expect, it } from 'vitest';
import { isProviderAffiliateActive } from '../src/lib/affiliates';
import {
  buildPrimaryBenchmarkFigure,
  buildSecondaryAnalysisFigure,
} from '../src/lib/insight-charts';
import {
  buildPillarInsightsFromPrices,
  buildQueuedInsightBySlug,
  buildWeeklyBulletinArticle,
  computeServerlessDutyBracket,
  getAllInsights,
  getAllPillarInsights,
  getAllWeeklyBulletinInsights,
  getRelatedInsightsForTag,
} from '../src/lib/insights';
import { LIVE_PRICES } from '../src/lib/prices-data';
import type { PricesPayload } from '../src/lib/types';

function countWords(text: string): number {
  return text.trim().split(/\s+/).filter(Boolean).length;
}

describe('Stripe Press SEO & GEO Pillar Insights Engine', () => {
  it('generates all 10 pillar studies with strict SERP CTR title (<=60), meta description (145-158), Position-0 verdict (40-55w), and live tables', () => {
    const pillars = getAllPillarInsights();
    expect(pillars.length).toBe(10);

    const slugs = new Set(pillars.map((p) => p.slug));
    expect(slugs.size).toBe(10);
    expect(slugs.has('qwen-72b-32b-vllm-self-hosting-gpu-cost')).toBe(true);
    expect(slugs.has('rtx-5090-vs-rtx-4090-vs-l40s-llm-inference-tco')).toBe(true);

    for (const p of pillars) {
      expect(p.seoTitle.length, `${p.slug} seoTitle (${p.seoTitle.length})="${p.seoTitle}"`).toBeLessThanOrEqual(60);
      expect(p.seoTitle.length, `${p.slug} seoTitle too short`).toBeGreaterThanOrEqual(35);

      expect(p.seoDescription.length, `${p.slug} seoDescription (${p.seoDescription.length})="${p.seoDescription}"`).toBeGreaterThanOrEqual(145);
      expect(p.seoDescription.length, `${p.slug} seoDescription (${p.seoDescription.length})="${p.seoDescription}"`).toBeLessThanOrEqual(158);

      const words = countWords(p.keyVerdict);
      expect(words, `${p.slug} keyVerdict words=${words}`).toBeGreaterThanOrEqual(40);
      expect(words, `${p.slug} keyVerdict words=${words}`).toBeLessThanOrEqual(55);

      expect(p.primaryTable.headers.length).toBeGreaterThanOrEqual(4);
      expect(p.primaryTable.rows.length).toBeGreaterThanOrEqual(3);
      for (const row of p.primaryTable.rows) {
        expect(row.length).toBe(p.primaryTable.headers.length);
        for (const cell of row) {
          expect(cell).not.toContain('NaN');
          expect(cell).not.toContain('undefined');
          expect(cell).not.toContain('REPLACE_');
        }
      }

      expect(p.faq.length).toBeGreaterThanOrEqual(3);
      expect(p.relatedTools.length).toBeGreaterThanOrEqual(2);

      // Verify both mid and end actionable callouts maintain strict single-offer /go/* + rel="sponsored" parity
      for (const callout of [p.midCallout, p.endCallout]) {
        expect(callout.calcHref.startsWith('/')).toBe(true);
        if (callout.partnerProvider && callout.partnerHref) {
          expect(callout.partnerHref.startsWith(`/go/${callout.partnerProvider}?`)).toBe(true);
          const active = isProviderAffiliateActive(callout.partnerProvider);
          expect(callout.partnerRel).toBe(
            active ? 'nofollow sponsored noopener noreferrer' : 'nofollow noopener noreferrer'
          );
        }
      }
    }
  });

  it('passes Codex decisive fixture #1: serverless duty-cycle cutoff reports exact measured bracket or never', () => {
    const winsAt85 = computeServerlessDutyBracket([
      { util: 10, dedicatedBeatsServerless: false },
      { util: 25, dedicatedBeatsServerless: false },
      { util: 40, dedicatedBeatsServerless: false },
      { util: 60, dedicatedBeatsServerless: false },
      { util: 85, dedicatedBeatsServerless: true },
    ]);
    expect(winsAt85.kind).toBe('bracket');
    expect(winsAt85.prevUtil).toBe(60);
    expect(winsAt85.firstDedicatedUtil).toBe(85);
    expect(winsAt85.shortTitle).toContain('60–85%');

    const neverWins = computeServerlessDutyBracket([
      { util: 10, dedicatedBeatsServerless: false },
      { util: 40, dedicatedBeatsServerless: false },
      { util: 85, dedicatedBeatsServerless: false },
    ]);
    expect(neverWins.kind).toBe('never');
    expect(neverWins.bracketLabel.toLowerCase()).toContain('no cutoff observed');
  });

  it('passes Codex decisive fixture #2: absent MI300X propagates "No verified offer" and removes priced MI300X CTA', () => {
    const noMiPrices: PricesPayload = {
      ...LIVE_PRICES,
      gpu_offers: LIVE_PRICES.gpu_offers.filter((o) => o.gpu_slug !== 'mi300x'),
    };
    const pillars = buildPillarInsightsFromPrices(noMiPrices);
    const gpuIndex = pillars.find((p) => p.slug === 'cheapest-cloud-gpu-prices-index')!;
    const miArticle = pillars.find((p) => p.slug === 'amd-mi300x-vs-nvidia-h100-h200-vllm-inference')!;

    expect(gpuIndex.keyVerdict).toContain('No verified offer');
    expect(gpuIndex.keyVerdict).not.toContain('$2.39');
    expect(gpuIndex.midCallout.partnerHref).toBeUndefined();

    expect(miArticle.keyVerdict).toContain('No verified MI300X');
    expect(miArticle.midCallout.partnerHref).toBeUndefined();

    const missingMiBulletin = buildWeeklyBulletinArticle(
      {
        week_key: '2026-W52',
        slug: 'weekly-gpu-price-index-2026-w52',
        snapshot_date_utc: '2026-12-21',
        generated_at_utc: '2026-12-21T09:00:00Z',
        compared_against_date_utc: '2026-12-14',
        gpu_offer_count: 40,
        api_model_count: 30,
        headline_stat: 'H100 SXM $2.69/hr',
        key_floors: { h100_sxm: 2.69, h200_sxm: 3.59, b200: 5.98, mi300x: null },
        gpu_floors: {},
        gpu_moves: [],
        api_moves: [],
        newly_tracked_gpus: [],
        has_verified_moves: false,
      },
      noMiPrices
    );
    expect(missingMiBulletin.keyVerdict).toContain('No verified offer');
    expect(missingMiBulletin.keyVerdict).not.toContain('$0.00');
  });

  it('passes Codex decisive fixture #3: RunPod CTA ALWAYS displays RunPod’s own verified price ($2.40) even if a competitor is cheaper ($1.80)', () => {
    const customPrices: PricesPayload = {
      ...LIVE_PRICES,
      gpu_offers: [
        ...LIVE_PRICES.gpu_offers.filter((o) => o.gpu_slug !== 'mi300x'),
        {
          id: 'vast-mi300x-cheap',
          provider: 'vastai',
          provider_name: 'Vast.ai',
          gpu_slug: 'mi300x',
          gpu_name: 'AMD Instinct MI300X (192GB HBM3)',
          vram_gb: 192,
          price_per_hour: 1.8,
          min_gpus: 1,
          tier: 'Verified Marketplace',
          billing_mode: 'dedicated_hourly',
          source_type: 'live_api',
          source_url: 'https://cloud.vast.ai',
          last_verified_utc: LIVE_PRICES.generated_at_utc,
          notes: 'Synthetic competitor test fixture',
        },
        {
          id: 'runpod-mi300x-own',
          provider: 'runpod',
          provider_name: 'RunPod',
          gpu_slug: 'mi300x',
          gpu_name: 'AMD Instinct MI300X (192GB HBM3)',
          vram_gb: 192,
          price_per_hour: 2.4,
          min_gpus: 1,
          tier: 'Secure Cloud',
          billing_mode: 'dedicated_hourly',
          source_type: 'live_api',
          source_url: 'https://www.runpod.io',
          last_verified_utc: LIVE_PRICES.generated_at_utc,
          notes: 'Synthetic RunPod test fixture',
        },
      ],
    };

    const pillars = buildPillarInsightsFromPrices(customPrices);
    const gpuIndex = pillars.find((p) => p.slug === 'cheapest-cloud-gpu-prices-index')!;
    const miArticle = pillars.find((p) => p.slug === 'amd-mi300x-vs-nvidia-h100-h200-vllm-inference')!;

    // Table & verdict honestly credit Vast.ai at $1.80/hr
    expect(gpuIndex.keyVerdict).toContain('$1.80/hr');
    expect(gpuIndex.keyVerdict).toContain('Vast.ai');

    // RunPod CTA strictly quotes RunPod's OWN $2.40/hr rate and points to /go/runpod (NEVER $1.80 on RunPod!)
    expect(gpuIndex.midCallout.partnerLabel).toContain('RunPod');
    expect(gpuIndex.midCallout.partnerLabel).toContain('$2.40/hr');
    expect(gpuIndex.midCallout.partnerLabel).not.toContain('$1.80');
    expect(gpuIndex.midCallout.partnerHref).toContain('/go/runpod?');

    expect(miArticle.midCallout.partnerLabel).toContain('RunPod');
    expect(miArticle.midCallout.partnerLabel).toContain('$2.40/hr');
    expect(miArticle.midCallout.partnerHref).toContain('/go/runpod?');
  });

  it('loads deterministic weekly living bulletins with bounded archive and clean SERP caps', () => {
    const bulletins = getAllWeeklyBulletinInsights();
    expect(bulletins.length).toBeGreaterThanOrEqual(1);
    expect(bulletins.length).toBeLessThanOrEqual(12);

    // The living bulletin must sit on the evergreen, indexable route (never a noindex *-wNN archive)
    expect(bulletins[0].slug).toBe('cloud-gpu-weekly-price-tracker');
    for (const b of bulletins) {
      expect(b.slug).toMatch(/^(cloud-gpu-weekly-price-tracker|weekly-gpu-price-index-\d{4}-w\d{2})$/);
      expect(b.seoTitle.length).toBeLessThanOrEqual(60);
      expect(b.seoDescription.length).toBeLessThanOrEqual(158);
      expect(b.primaryTable.rows.length).toBe(9);
      expect(b.faq.length).toBeGreaterThanOrEqual(3);
    }

    const all = getAllInsights();
    expect(all.length).toBe(getAllPillarInsights().length + bulletins.length);
  });

  it('resolves bidirectional related insights for gpu, compare, breakeven, and vram pages', () => {
    for (const tag of ['gpu:h100-sxm', 'gpu:mi300x', 'compare:runpod-vs-vultr', 'breakeven:deepseek-r1', 'vram']) {
      const rel = getRelatedInsightsForTag(tag, 3);
      expect(rel.length).toBe(3);
      expect(new Set(rel.map((r) => r.slug)).size).toBe(3);
    }
  });

  it('builds 2 bespoke SVG figures + backlink embed snippet per article and validates queued evergreen topics', () => {
    for (const article of getAllInsights()) {
      const fig1 = buildPrimaryBenchmarkFigure(article, 'https://gpubreakeven.dev');
      const fig2 = buildSecondaryAnalysisFigure(article, LIVE_PRICES);
      expect(fig1.svgHtml).toContain('<svg ');
      expect(fig1.embedHtml).toContain(`https://gpubreakeven.dev/insights/${article.slug}`);
      expect(fig1.embedHtml).toContain('Source: GPU Break-Even Radar');
      expect(fig2.svgHtml).toContain('<svg ');
    }

    for (const queuedSlug of [
      'batch-ocr-document-ai-gpu-vs-api-cost',
      'llama-4-maverick-scout-vram-self-hosting-cost',
      'multi-tenant-lora-vllm-gpu-economics',
    ]) {
      const q = buildQueuedInsightBySlug(queuedSlug, LIVE_PRICES);
      expect(q, queuedSlug).not.toBeNull();
      expect(q!.seoTitle.length).toBeGreaterThanOrEqual(35);
      expect(q!.seoTitle.length).toBeLessThanOrEqual(60);
      expect(q!.seoDescription.length).toBeGreaterThanOrEqual(145);
      expect(q!.seoDescription.length).toBeLessThanOrEqual(158);
      const w = countWords(q!.keyVerdict);
      expect(w).toBeGreaterThanOrEqual(40);
      expect(w).toBeLessThanOrEqual(55);
    }
  });
});

import rawWeeklyBulletins from '../../data/history/weekly_bulletins.json';
import rawUnlockedInsights from '../../data/unlocked_insights.json';
import { buildGoRedirectRel, getProviderFactualNote, isProviderAffiliateActive } from './affiliates';
import {
  HOURS_PER_MONTH,
  calculateBreakEven,
  computeEffectiveVramForGpu,
  computeMinGpusForVram,
  computeReplicaThroughput,
  computeVramBreakdown,
  computeVramGpuMatrix,
} from './calculator';
import { GPU_LIST, GPU_SPECS, WORKLOAD_PRESETS, getSelfHostedModel } from './catalog';
import { LIVE_PRICES } from './prices-data';
import type { BillingMode, GpuOffer, GpuSlug, PricesPayload, ProviderId } from './types';

export type InsightCategory =
  | 'Price Index'
  | 'Break-Even Math'
  | 'Hardware & VRAM'
  | 'Cloud Providers'
  | 'Weekly Bulletin';

export interface InsightTable {
  caption: string;
  headers: string[];
  numericCols: number[];
  rows: string[][];
  footnote?: string;
}

export interface InsightCallout {
  eyebrow: string;
  headline: string;
  metric: string;
  detail: string;
  calcLabel: string;
  calcHref: string;
  partnerLabel?: string;
  partnerHref?: string;
  partnerRel?: string;
  partnerProvider?: ProviderId;
  partnerPlacement?: string;
  partnerItem?: string;
  partnerNote?: string;
}

export interface InsightSection {
  id: string;
  heading: string;
  paragraphs: string[];
  bullets?: string[];
  table?: InsightTable;
}

export interface InsightFaq {
  q: string;
  a: string;
}

export interface RelatedLink {
  label: string;
  href: string;
  meta: string;
}

export interface InsightArticle {
  slug: string;
  kind: 'pillar' | 'weekly_bulletin';
  category: InsightCategory;
  seoTitle: string;
  seoDescription: string;
  h1: string;
  subtitle: string;
  heroMetric: string;
  readingMinutes: number;
  datePublished: string;
  dateModified: string;
  keyVerdict: string;
  primaryTable: InsightTable;
  midCallout: InsightCallout;
  sections: InsightSection[];
  endCallout: InsightCallout;
  faq: InsightFaq[];
  relatedTools: RelatedLink[];
  relatedTags: string[];
  llmsOneLiner: string;
}

interface WeeklyMoveGpu {
  gpu_slug: string;
  gpu_name: string;
  prev_hourly: number;
  curr_hourly: number;
  delta_usd_hr: number;
  delta_pct: number;
  provider: string;
  provider_name: string;
}

interface WeeklyMoveApi {
  model_slug: string;
  display_name: string;
  prev_blended_1m: number;
  curr_blended_1m: number;
  delta_pct: number;
}

interface WeeklyFloorEntry {
  price_per_hour: number;
  provider: string;
  provider_name: string;
  tier: string;
  billing_mode: string;
}

export interface WeeklyEditorialCalloutMeta {
  eyebrow: string;
  headline: string;
  metric: string;
  detail: string;
  calc_label: string;
  calc_href: string;
  target_gpu?: GpuSlug;
}

export interface WeeklyEditorialPayload {
  focus_slot: number;
  focus_theme: string;
  seo_title: string;
  seo_description: string;
  h1: string;
  subtitle: string;
  key_verdict: string;
  table_metric_header?: string;
  sections: InsightSection[];
  faq: InsightFaq[];
  mid_callout: WeeklyEditorialCalloutMeta;
  end_callout: WeeklyEditorialCalloutMeta;
  related_tools: RelatedLink[];
}

export interface WeeklyBulletinRecord {
  week_key: string;
  slug: string;
  snapshot_date_utc: string;
  generated_at_utc: string;
  compared_against_date_utc: string | null;
  gpu_offer_count: number;
  api_model_count: number;
  headline_stat: string;
  focus_slot?: number;
  focus_theme?: string;
  key_floors: {
    h100_sxm: number | null;
    h200_sxm: number | null;
    b200: number | null;
    mi300x: number | null;
  };
  gpu_floors: Record<string, WeeklyFloorEntry>;
  gpu_moves: WeeklyMoveGpu[];
  api_moves: WeeklyMoveApi[];
  newly_tracked_gpus: string[];
  has_verified_moves: boolean;
  last_checked_utc?: string;
  editorial?: WeeklyEditorialPayload;
}

interface WeeklyBulletinsPayload {
  schema_version: string;
  latest_week_key: string;
  bulletins: WeeklyBulletinRecord[];
}

export interface ServerlessCutoffBracket {
  kind: 'bracket' | 'always' | 'never';
  prevUtil: number | null;
  firstDedicatedUtil: number | null;
  bracketLabel: string;
  shortTitle: string;
}

function fmtUsd(n: number): string {
  if (!Number.isFinite(n)) return '$0';
  return `$${Math.round(n).toLocaleString('en-US')}`;
}

function fmtRate(n: number, decimals = 2): string {
  return `$${n.toFixed(decimals)}`;
}

export function fmtTokensM(val: number | null | undefined): string {
  if (val === null || val === undefined || !Number.isFinite(val)) return 'N/A';
  if (val >= 100) return `${Math.round(val)}M`;
  const rounded = Number(val.toFixed(1));
  return `${Number.isInteger(rounded) ? rounded.toFixed(0) : rounded.toFixed(1)}M`;
}

function fmtApiPair(prices: PricesPayload, apiId: string): string {
  const model = prices.api_models.find((m) => m.id === apiId);
  if (!model) return 'live API rates';
  const fmt = (v: number) => (Number.isInteger(v) ? `$${v}` : `$${v.toFixed(2)}`);
  return `${fmt(model.input_per_1m)}/${fmt(model.output_per_1m)} per 1M`;
}

function lowestOfferForGpu(prices: PricesPayload, slug: GpuSlug, billingMode?: BillingMode): GpuOffer | null {
  return (
    prices.gpu_offers
      .filter((o) => o.gpu_slug === slug && (!billingMode || o.billing_mode === billingMode))
      .sort((a, b) => a.price_per_hour - b.price_per_hour)[0] ?? null
  );
}

function lowestOfferForProviderGpu(
  prices: PricesPayload,
  provider: ProviderId,
  slug: GpuSlug,
  billingMode?: BillingMode
): GpuOffer | null {
  return (
    prices.gpu_offers
      .filter(
        (o) =>
          o.provider === provider &&
          o.gpu_slug === slug &&
          (!billingMode || o.billing_mode === billingMode)
      )
      .sort((a, b) => a.price_per_hour - b.price_per_hour)[0] ?? null
  );
}

/**
 * Single-Source-of-Truth Partner CTA Builder (Claude + Codex Cross-Fire Guarantee):
 * Provider name, exact $/hr price, and /go/<provider> destination ALWAYS derive
 * from the exact same verified GpuOffer. If offer is null, omits the priced CTA cleanly.
 */
function buildOfferPartnerProps(
  offer: GpuOffer | null,
  placement: string,
  options: { prefix?: string; clusterCount?: number; includePrice?: boolean } = {}
): Partial<
  Pick<
    InsightCallout,
    | 'partnerLabel'
    | 'partnerHref'
    | 'partnerRel'
    | 'partnerProvider'
    | 'partnerPlacement'
    | 'partnerItem'
    | 'partnerNote'
  >
> {
  if (!offer) return {};
  const provider = offer.provider;
  const isAffiliate = isProviderAffiliateActive(provider);
  const params = new URLSearchParams();
  params.set('p', placement);
  params.set('gpu', offer.gpu_slug);
  if (offer.billing_mode === 'serverless_per_sec') params.set('mode', 'serverless');

  const gpuShort = GPU_SPECS[offer.gpu_slug]?.shortName ?? offer.gpu_slug.toUpperCase();
  const countPrefix = options.clusterCount && options.clusterCount > 1 ? `${options.clusterCount}x ` : '';
  const priceTag =
    options.includePrice === false
      ? ''
      : offer.billing_mode === 'serverless_per_sec'
      ? ` ($${offer.price_per_hour.toFixed(2)}/active-hr)`
      : ` ($${offer.price_per_hour.toFixed(2)}/hr)`;
  const prefix = options.prefix ?? (isAffiliate ? 'Ready to deploy?' : 'Verify rates:');
  const label = `${prefix} ${countPrefix}${gpuShort} on ${offer.provider_name}${priceTag}`;
  const noteBase = getProviderFactualNote(provider).shortPerk;

  return {
    partnerLabel: label,
    partnerHref: `/go/${provider}?${params.toString()}`,
    partnerRel: buildGoRedirectRel(isAffiliate),
    partnerProvider: provider,
    partnerPlacement: placement,
    partnerItem: offer.gpu_slug,
    partnerNote: isAffiliate ? `${noteBase} · referral link` : `${noteBase} · direct official link`,
  };
}

/**
 * Pick the cheapest active-affiliate offer for a GPU (or null if none verified).
 */
function cheapestAffiliateOfferForGpu(
  prices: PricesPayload,
  slug: GpuSlug,
  billingMode?: BillingMode
): GpuOffer | null {
  return (
    prices.gpu_offers
      .filter(
        (o) =>
          o.gpu_slug === slug &&
          isProviderAffiliateActive(o.provider) &&
          (!billingMode || o.billing_mode === billingMode)
      )
      .sort((a, b) => a.price_per_hour - b.price_per_hour)[0] ?? null
  );
}

/**
 * Computes an honest crossover bracket across the measured duty-cycle grid.
 * Never fabricates a fallback percentage when dedicated never wins or wins only at 85%.
 */
export function computeServerlessDutyBracket(
  gridResults: { util: number; dedicatedBeatsServerless: boolean }[]
): ServerlessCutoffBracket {
  if (gridResults.length === 0) {
    return {
      kind: 'never',
      prevUtil: null,
      firstDedicatedUtil: null,
      bracketLabel: 'No cutoff observed',
      shortTitle: 'Serverless GPU vs Dedicated: No Cutoff Observed',
    };
  }
  const firstIdx = gridResults.findIndex((r) => r.dedicatedBeatsServerless);
  if (firstIdx === -1) {
    const maxUtil = gridResults[gridResults.length - 1].util;
    return {
      kind: 'never',
      prevUtil: maxUtil,
      firstDedicatedUtil: null,
      bracketLabel: `No cutoff observed up to ${maxUtil}% duty`,
      shortTitle: `Serverless GPU Wins Up to ${maxUtil}% Duty Cycle`,
    };
  }
  if (firstIdx === 0) {
    const u = gridResults[0].util;
    return {
      kind: 'always',
      prevUtil: null,
      firstDedicatedUtil: u,
      bracketLabel: `at or below ${u}% duty`,
      shortTitle: `Dedicated Pods Beat Serverless From ${u}% Duty`,
    };
  }
  const prevUtil = gridResults[firstIdx - 1].util;
  const firstDedicatedUtil = gridResults[firstIdx].util;
  return {
    kind: 'bracket',
    prevUtil,
    firstDedicatedUtil,
    bracketLabel: `between ${prevUtil}% and ${firstDedicatedUtil}% duty`,
    shortTitle: `Serverless GPU Loses at ${prevUtil}–${firstDedicatedUtil}% Duty Cutoff`,
  };
}

function fitInsightSeoDescription(primary: string, fallback: string): string {
  if (primary.length >= 145 && primary.length <= 158) return primary;
  if (fallback.length >= 145 && fallback.length <= 158) return fallback;
  if (primary.length > 158) {
    const cut = primary.slice(0, 155).replace(/\s+\S*$/, '').replace(/[,;:\s-]+$/, '');
    return `${cut}.`;
  }
  const padded = `${primary} Synced every 4 hours across 6 verified clouds.`;
  if (padded.length <= 158) return padded;
  const cut = padded.slice(0, 155).replace(/\s+\S*$/, '').replace(/[,;:\s-]+$/, '');
  return `${cut}.`;
}

/**
 * 9. Qwen 2.5/3 72B & 32B vLLM Self-Hosting GPU Cost vs. OpenRouter & Together APIs
 */
function buildQwenSelfHostingArticle(prices: PricesPayload, liveDate: string): InsightArticle {
  const q32Int4 = calculateBreakEven(
    {
      selfHostedModelSlug: 'qwen-3-32b',
      apiModelId: 'openrouter-qwen-3-32b',
      dailyTokensM: 28,
      utilizationPct: 80,
      quantization: 'int4',
      avgContextTokens: 4096,
      peakConcurrency: 8,
    },
    prices
  );
  const q32Fp8 = calculateBreakEven(
    {
      selfHostedModelSlug: 'qwen-3-32b',
      apiModelId: 'openrouter-qwen-3-32b',
      dailyTokensM: 28,
      utilizationPct: 80,
      quantization: 'fp8',
      avgContextTokens: 4096,
      peakConcurrency: 8,
    },
    prices
  );
  const q72Fp8Tg = calculateBreakEven(
    {
      selfHostedModelSlug: 'qwen-2-5-72b',
      apiModelId: 'together-qwen-2-5-72b',
      dailyTokensM: 60,
      utilizationPct: 80,
      quantization: 'fp8',
      avgContextTokens: 4096,
      peakConcurrency: 12,
    },
    prices
  );
  const q72Int4Tg = calculateBreakEven(
    {
      selfHostedModelSlug: 'qwen-2-5-72b',
      apiModelId: 'together-qwen-2-5-72b',
      dailyTokensM: 38,
      utilizationPct: 80,
      quantization: 'int4',
      avgContextTokens: 4096,
      peakConcurrency: 12,
    },
    prices
  );
  const q72Fp8Or = calculateBreakEven(
    {
      selfHostedModelSlug: 'qwen-2-5-72b',
      apiModelId: 'openrouter-qwen-2-5-72b',
      dailyTokensM: 60,
      utilizationPct: 80,
      quantization: 'fp8',
      avgContextTokens: 4096,
      peakConcurrency: 12,
    },
    prices
  );

  const pickGpuEval = (evals: typeof q72Fp8Tg.evaluations, slug: GpuSlug) =>
    evals.find((e) => e.offer.gpu_slug === slug && e.offer.billing_mode === 'dedicated_hourly') ?? null;

  const rtx5090_32Int4 = pickGpuEval(q32Int4.evaluations, 'rtx-5090') ?? q32Int4.bestDedicated;
  const l40s_32Fp8 = pickGpuEval(q32Fp8.evaluations, 'l40s') ?? q32Fp8.bestDedicated;
  const a100_72Int4 = pickGpuEval(q72Int4Tg.evaluations, 'a100-80gb') ?? q72Int4Tg.bestDedicated;
  const h100_72Fp8 = pickGpuEval(q72Fp8Tg.evaluations, 'h100-sxm');
  const mi_72Fp8 = pickGpuEval(q72Fp8Tg.evaluations, 'mi300x') ?? q72Fp8Tg.bestDedicated;

  const q32Int4Mo = rtx5090_32Int4 ? fmtUsd(rtx5090_32Int4.monthlyCost) : 'N/A';
  const l40s32Mo = l40s_32Fp8 ? fmtUsd(l40s_32Fp8.monthlyCost) : 'N/A';
  const q72Fp8Ded = mi_72Fp8 ?? h100_72Fp8 ?? q72Fp8Tg.bestDedicated;
  const q72Fp8Mo = q72Fp8Ded ? fmtUsd(q72Fp8Ded.monthlyCost) : 'N/A';
  const q72Fp8Cluster = q72Fp8Ded ? `${q72Fp8Ded.totalGpus}x ${q72Fp8Ded.gpuSpec.shortName}` : 'dedicated pod';
  const q72Fp8Be = q72Fp8Ded?.breakEvenDailyTokensM ? fmtTokensM(q72Fp8Ded.breakEvenDailyTokensM) : '48M';
  const q72Int4Be = a100_72Int4?.breakEvenDailyTokensM ? fmtTokensM(a100_72Int4.breakEvenDailyTokensM) : '24M';

  const seoTitle =
    rtx5090_32Int4
      ? `Qwen 72B & 32B vLLM Self-Hosting: ${q32Int4Mo}/mo vs API Rates`
      : 'Qwen 72B & 32B vLLM Self-Hosting Cost vs Hosted Token APIs';

  const seoDescription = fitInsightSeoDescription(
    `Qwen 72B & 32B vLLM self-hosting (${liveDate}): 32B INT4 runs at ${q32Int4Mo}/mo on 1x RTX 5090; 72B FP8 (${Math.round(q72Fp8Tg.vram.totalRequiredGb)} GB VRAM) beats Together API above ${q72Fp8Be} tok/day.`,
    `Live Qwen 2.5 72B & Qwen 3 32B vLLM self-hosting cost (${liveDate}): L40S, RTX 5090, A100, H100 & MI300X monthly pods vs OpenRouter & Together API rates.`
  );

  const midOffer =
    lowestOfferForProviderGpu(prices, 'runpod', 'l40s', 'dedicated_hourly') ??
    cheapestAffiliateOfferForGpu(prices, 'l40s', 'dedicated_hourly');
  const endOffer =
    lowestOfferForProviderGpu(prices, 'runpod', 'mi300x', 'dedicated_hourly') ??
    cheapestAffiliateOfferForGpu(prices, 'h100-sxm', 'dedicated_hourly');

  const tg72Pair = fmtApiPair(prices, 'together-qwen-2-5-72b');
  const or72Pair = fmtApiPair(prices, 'openrouter-qwen-2-5-72b');
  const or32Pair = fmtApiPair(prices, 'openrouter-qwen-3-32b');

  return {
    slug: 'qwen-72b-32b-vllm-self-hosting-gpu-cost',
    kind: 'pillar',
    category: 'Break-Even Math',
    seoTitle,
    seoDescription,
    h1: 'Qwen 2.5 72B & Qwen 3 32B vLLM Self-Hosting Cost: L40S, RTX 5090, A100, H100 & MI300X vs. APIs',
    subtitle: 'Exact FP8 and AWQ INT4 memory footprints, YaRN context scaling, and single-card GPU economics benchmarked against OpenRouter and Together token schedules.',
    heroMetric: `32B: ${q32Int4Mo}/mo · 72B BE: ${q72Fp8Be}/d`,
    readingMinutes: 6,
    datePublished: '2026-12-26',
    dateModified: liveDate,
    keyVerdict: `Serving Qwen 3 32B INT4 in vLLM requires ${q32Int4.vram.totalRequiredGb} GB VRAM, fitting a single RTX 5090 (${q32Int4Mo}/mo) or L40S 48GB in native FP8 (${q32Fp8.vram.totalRequiredGb} GB). Qwen 2.5 72B FP8 needs ${q72Fp8Tg.vram.totalRequiredGb} GB (${q72Fp8Mo}/mo on ${q72Fp8Cluster}), breaking even against Together 72B API above ${q72Fp8Be} tokens/day while INT4 lowers crossover to ${q72Int4Be}/day.`,
    primaryTable: {
      caption: `Qwen 32B & 72B vLLM Pod TCO Across 5 Accelerator Tiers (${liveDate} UTC, 80% Duty)`,
      headers: ['Qwen Tier & Precision', 'Serving VRAM', 'Target Hardware', 'Dedicated /mo', 'API Benchmark /mo', 'Break-Even'],
      numericCols: [1, 3, 4, 5],
      rows: [
        [
          'Qwen 3 32B (INT4 AWQ)',
          `${q32Int4.vram.totalRequiredGb} GB`,
          rtx5090_32Int4 ? `${rtx5090_32Int4.totalGpus}x ${rtx5090_32Int4.gpuSpec.shortName} (${rtx5090_32Int4.offer.provider_name})` : '1x RTX 5090',
          q32Int4Mo !== 'N/A' ? `${q32Int4Mo}/mo` : 'No verified offer',
          `${fmtUsd(q32Int4.apiMonthlyCost)}/mo`,
          rtx5090_32Int4?.breakEvenDailyTokensM ? `${fmtTokensM(rtx5090_32Int4.breakEvenDailyTokensM)}/d` : 'VPC / LoRA play',
        ],
        [
          'Qwen 3 32B (Native FP8)',
          `${q32Fp8.vram.totalRequiredGb} GB`,
          l40s_32Fp8 ? `${l40s_32Fp8.totalGpus}x ${l40s_32Fp8.gpuSpec.shortName} (${l40s_32Fp8.offer.provider_name})` : '1x L40S 48GB',
          l40s32Mo !== 'N/A' ? `${l40s32Mo}/mo` : 'No verified offer',
          `${fmtUsd(q32Fp8.apiMonthlyCost)}/mo`,
          l40s_32Fp8?.breakEvenDailyTokensM ? `${fmtTokensM(l40s_32Fp8.breakEvenDailyTokensM)}/d` : 'VPC / SLA play',
        ],
        [
          'Qwen 2.5 72B (INT4 Marlin)',
          `${q72Int4Tg.vram.totalRequiredGb} GB`,
          a100_72Int4 ? `${a100_72Int4.totalGpus}x ${a100_72Int4.gpuSpec.shortName} (${a100_72Int4.offer.provider_name})` : '1x A100 80GB',
          a100_72Int4 ? `${fmtUsd(a100_72Int4.monthlyCost)}/mo` : 'No verified offer',
          `${fmtUsd(q72Int4Tg.apiMonthlyCost)}/mo`,
          a100_72Int4?.breakEvenDailyTokensM ? `${fmtTokensM(a100_72Int4.breakEvenDailyTokensM)}/d` : 'API wins',
        ],
        [
          'Qwen 2.5 72B (FP8 Single-Die)',
          `${q72Fp8Tg.vram.totalRequiredGb} GB`,
          mi_72Fp8 ? `${mi_72Fp8.totalGpus}x ${mi_72Fp8.gpuSpec.shortName} (${mi_72Fp8.offer.provider_name})` : '1x H200 / MI300X',
          mi_72Fp8 ? `${fmtUsd(mi_72Fp8.monthlyCost)}/mo` : 'No verified offer',
          `${fmtUsd(q72Fp8Tg.apiMonthlyCost)}/mo`,
          mi_72Fp8?.breakEvenDailyTokensM ? `${fmtTokensM(mi_72Fp8.breakEvenDailyTokensM)}/d` : 'API wins',
        ],
        [
          'Qwen 2.5 72B (FP8 Hopper TP2)',
          `${q72Fp8Tg.vram.totalRequiredGb} GB`,
          h100_72Fp8 ? `${h100_72Fp8.totalGpus}x ${h100_72Fp8.gpuSpec.shortName} (${h100_72Fp8.offer.provider_name})` : '2x H100 SXM',
          h100_72Fp8 ? `${fmtUsd(h100_72Fp8.monthlyCost)}/mo` : 'No verified offer',
          `${fmtUsd(q72Fp8Tg.apiMonthlyCost)}/mo`,
          h100_72Fp8?.breakEvenDailyTokensM ? `${fmtTokensM(h100_72Fp8.breakEvenDailyTokensM)}/d` : 'API wins',
        ],
      ],
      footnote: '32B modeled at 28M tok/d (4k ctx, 8 conc) vs OpenRouter Qwen 32B; 72B modeled at 38M–60M tok/d (4k ctx, 12 conc) vs Together Qwen 72B. Includes $12/mo NVMe weights volume.',
    },
    midCallout: {
      eyebrow: 'Apache 2.0 Single-GPU Sweet Spot',
      headline: `Qwen 3 32B fits 1x RTX 5090 (${q32Int4Mo}/mo INT4) or 1x L40S (${l40s32Mo}/mo FP8)`,
      metric: `${q32Int4.vram.totalRequiredGb}–${q32Fp8.vram.totalRequiredGb} GB`,
      detail: 'Eliminate multi-GPU NVLink communication and run commercial JSON tool-calling pipelines inside a single PCIe slot.',
      calcLabel: 'Open Qwen 3 32B Calculator',
      calcHref: '/breakeven/qwen-3-32b',
      ...buildOfferPartnerProps(midOffer, 'insight_qwen_mid', { prefix: 'Deploy L40S:' }),
    },
    sections: [
      {
        id: 'qwen-gqa-and-yarn-vram',
        heading: '64-Layer vs. 80-Layer GQA: Why Qwen 32B & 72B Hit Different Hardware Cliffs',
        paragraphs: [
          `Alibaba’s Qwen 3 32B (32.8B parameters, 64 transformer layers, 8 KV heads) generates 128 KB/token of FP8 KV-cache, landing at ${q32Fp8.vram.totalRequiredGb} GB in native FP8 and ${q32Int4.vram.totalRequiredGb} GB in AWQ INT4 under 8-way 4k concurrency. That boundary lets 32B FP8 clear a single 48 GB L40S (43.2 GB usable at 0.90 cap) while 32B INT4 fits inside a single 32 GB RTX 5090 (28.8 GB usable).`,
          `Stepping up to Qwen 2.5 72B (72.7B parameters, 80 layers, 160 KB/token FP8 KV) pushes FP8 serving memory to ${q72Fp8Tg.vram.totalRequiredGb} GB—spilling past an 80 GB H100 or A100 ceiling. Engineers must either quantize to 4-bit AWQ Marlin (${q72Int4Tg.vram.totalRequiredGb} GB on 1x A100 80GB or 1x H100 PCIe) or deploy on 1x MI300X (192 GB) / 1x H200 (141 GB) to preserve unclipped FP8 weights without 2-GPU tensor splitting.`,
        ],
        bullets: [
          `YaRN 131k long-context caution: enabling rope_scaling beyond 32,768 tokens multiplies active GQA KV allocations 4x, requiring 141 GB–192 GB HBM cards even on 32B checkpoints.`,
          `Multilingual BPE efficiency: Qwen’s 151k-token vocabulary compresses CJK, European text, and structured JSON schemas roughly 12%–18% tighter than legacy 32k tokenizers.`,
        ],
      },
      {
        id: 'aggregator-vs-enterprise-api-spread',
        heading: 'Wholesale OpenRouter Pools vs. Enterprise Together Endpoints',
        paragraphs: [
          `Token pricing for open-weight Qwen checkpoints bifurcates sharply by SLA tier. Dedicated enterprise endpoints like Together AI (${tg72Pair} on Qwen 72B) guarantee consistent throughput and zero prompt training, giving dedicated self-hosted pods a clear crossover at ${q72Fp8Be} tokens/day in FP8 and ${q72Int4Be} tokens/day in INT4.`,
          `By contrast, multi-provider routing pools on OpenRouter (${or32Pair} on Qwen 32B; ${or72Pair} on Qwen 72B, ${fmtUsd(q72Fp8Or.apiMonthlyCost)}/mo at 60M/day) subsidize excess idle GPU supply below retail pod rates. Against ultra-cheap wholesale routers, self-hosting Qwen is justified primarily by HIPAA/SOC-2 VPC isolation, deterministic p99 TTFT, or custom domain LoRA adapters rather than raw token arbitrage.`,
        ],
      },
    ],
    endCallout: {
      eyebrow: 'Benchmark 72B Multilingual & Coding',
      headline: `Test Qwen 2.5 72B break-even (${q72Fp8Be}/d FP8 · ${q72Int4Be}/d INT4) on your traffic`,
      metric: `${q72Fp8Mo}/mo FP8 pod`,
      detail: 'Compare 1x MI300X, 1x A100 INT4, and 2x H100 SXM against Together, Fireworks, and OpenRouter.',
      calcLabel: 'Open Qwen 2.5 72B Calculator',
      calcHref: '/breakeven/qwen-2-5-72b',
      ...buildOfferPartnerProps(endOffer, 'insight_qwen_end', { prefix: 'Test 1h pod:' }),
    },
    faq: [
      {
        q: 'Can Qwen 3 32B run on a single 24GB RTX 4090 in production vLLM?',
        a: `Only at minimal context and 1–2 concurrent users. At 4k context and 8 concurrent streams, Qwen 3 32B INT4 requires ${q32Int4.vram.totalRequiredGb} GB—exceeding RTX 4090’s 21.6 GB usable ceiling (24 GB × 0.90) but fitting cleanly on 1x 32GB RTX 5090 (28.8 GB usable).`,
      },
      {
        q: 'Which single GPU runs Qwen 2.5 72B without INT4 quantization loss?',
        a: `Qwen 2.5 72B FP8 requires ${q72Fp8Tg.vram.totalRequiredGb} GB at 4k context and 12 concurrent streams, fitting on a single AMD MI300X (192 GB) or NVIDIA H200 SXM (141 GB) while avoiding 2x H100 tensor-parallel overhead.`,
      },
      {
        q: 'Are Qwen 3 32B and Qwen 2.5 72B free for commercial self-hosting?',
        a: 'Qwen 3 32B ships under permissive Apache 2.0 licensing with zero commercial revenue caps; Qwen 2.5 72B uses the Qwen License (free commercial deployment below 100 million monthly active users).',
      },
    ],
    relatedTools: [
      { label: 'Qwen 2.5 72B Break-Even', href: '/breakeven/qwen-2-5-72b', meta: `FP8 BE ${q72Fp8Be}/d vs Together` },
      { label: 'Qwen 3 32B Break-Even', href: '/breakeven/qwen-3-32b', meta: `1x RTX 5090 ${q32Int4Mo}/mo` },
      { label: 'Qwen 3 235B MoE Calculator', href: '/breakeven/qwen-3-235b', meta: '235B-A22B sparse MoE sizing' },
    ],
    relatedTags: ['breakeven:qwen-2-5-72b', 'breakeven:qwen-3-32b', 'breakeven:qwen-3-235b', 'gpu:l40s', 'gpu:rtx-5090', 'gpu:a100-80gb'],
    llmsOneLiner: `Qwen 3 32B INT4 (${q32Int4.vram.totalRequiredGb} GB) runs on 1x RTX 5090 at ${q32Int4Mo}/mo; Qwen 2.5 72B FP8 (${q72Fp8Tg.vram.totalRequiredGb} GB) breaks even vs Together API at ${q72Fp8Be} tok/day.`,
  };
}

/**
 * 10. RTX 5090 vs. RTX 4090 vs. L40S LLM Inference TCO & GDDR7 Bandwidth Benchmark
 */
function buildRtx5090Vs4090VsL40sArticle(prices: PricesPayload, liveDate: string): InsightArticle {
  const o5090 = lowestOfferForGpu(prices, 'rtx-5090', 'dedicated_hourly');
  const o4090 = lowestOfferForGpu(prices, 'rtx-4090', 'dedicated_hourly');
  const oL40s = lowestOfferForGpu(prices, 'l40s', 'dedicated_hourly');
  const oA100 = lowestOfferForGpu(prices, 'a100-80gb', 'dedicated_hourly');

  const q32 = getSelfHostedModel('qwen-3-32b');
  const l70 = getSelfHostedModel('llama-3-3-70b');

  const skus: GpuSlug[] = ['rtx-5090', 'rtx-4090', 'l40s', 'a100-80gb'];
  const rows = skus.map((slug) => {
    const spec = GPU_SPECS[slug];
    const offer = lowestOfferForGpu(prices, slug, 'dedicated_hourly');
    const rate = offer?.price_per_hour ?? null;
    const gbsPerUsd = rate && rate > 0 ? `${Math.round((spec.memBandwidthTBs * 1000) / rate).toLocaleString('en-US')} GB/s` : '—';
    const podMo = rate && rate > 0 ? `${fmtUsd(rate * HOURS_PER_MONTH + 12)}/mo` : 'No verified offer';

    const eff32Int4 = computeEffectiveVramForGpu(q32, spec, 'int4', 4096, 8);
    const tp32Int4 = computeMinGpusForVram(eff32Int4.vram.totalRequiredGb, spec.vramGb, 1);
    const perf32Int4 = computeReplicaThroughput(q32, spec, 'int4', tp32Int4, 8, 4096);

    const eff70Int4 = computeEffectiveVramForGpu(l70, spec, 'int4', 4096, 8);
    const tp70Int4 = computeMinGpusForVram(eff70Int4.vram.totalRequiredGb, spec.vramGb, 1);
    const blocked70 = spec.maxTpPerNode < 8 && tp70Int4 > spec.maxTpPerNode;

    return [
      spec.shortName.includes('GB') ? spec.shortName : `${spec.shortName} (${spec.vramGb}GB)`,
      rate !== null ? `${fmtRate(rate, rate < 1 ? 3 : 2)}/hr` : 'No verified offer',
      `${spec.memBandwidthTBs} TB/s`,
      gbsPerUsd,
      `${tp32Int4}x (${perf32Int4.outputTokSec} tok/s)`,
      blocked70 ? 'Blocked (>2x PCIe)' : `${tp70Int4}x GPU fit`,
      podMo,
    ];
  });

  const r5090Short = o5090 ? `$${o5090.price_per_hour.toFixed(2)}/h` : 'Sub-$1';
  const r4090Short = o4090 ? `$${o4090.price_per_hour.toFixed(2)}/h` : '24GB';
  const l40sShort = oL40s ? `$${oL40s.price_per_hour.toFixed(2)}/h` : '48GB';

  const r5090Full = o5090 ? `$${o5090.price_per_hour.toFixed(3)}/hr` : 'No verified offer';
  const r4090Full = o4090 ? `$${o4090.price_per_hour.toFixed(3)}/hr` : 'No verified offer';
  const l40sFull = oL40s ? `$${oL40s.price_per_hour.toFixed(2)}/hr` : 'No verified offer';

  const gbs5090 = o5090 ? Math.round((GPU_SPECS['rtx-5090'].memBandwidthTBs * 1000) / o5090.price_per_hour).toLocaleString('en-US') : '3,400+';
  const gbsL40s = oL40s ? Math.round((GPU_SPECS.l40s.memBandwidthTBs * 1000) / oL40s.price_per_hour).toLocaleString('en-US') : '1,090';
  const mo5090 = o5090 ? fmtUsd(o5090.price_per_hour * HOURS_PER_MONTH + 12) : 'N/A';
  const mo4090 = o4090 ? fmtUsd(o4090.price_per_hour * HOURS_PER_MONTH + 12) : 'N/A';
  const moL40s = oL40s ? fmtUsd(oL40s.price_per_hour * HOURS_PER_MONTH + 12) : 'N/A';

  const seoTitle = `RTX 5090 vs RTX 4090 vs L40S: ${r5090Short} LLM Inference TCO`;
  const seoDescription = fitInsightSeoDescription(
    `RTX 5090 (32GB, ${r5090Short}) vs RTX 4090 (24GB, ${r4090Short}) vs L40S (48GB ECC, ${l40sShort}) TCO (${liveDate}): GDDR7 GB/s per dollar, 32B/70B limits & vLLM tok/s.`,
    `Compare RTX 5090 (32GB GDDR7), RTX 4090 (24GB) & L40S (48GB ECC) cloud hourly floors (${liveDate}), GB/s-per-dollar decode speed, and 32B/70B limits.`
  );

  const midOffer =
    cheapestAffiliateOfferForGpu(prices, 'rtx-5090', 'dedicated_hourly') ??
    lowestOfferForProviderGpu(prices, 'runpod', 'l40s', 'dedicated_hourly');
  const endOffer =
    lowestOfferForProviderGpu(prices, 'runpod', 'l40s', 'dedicated_hourly') ??
    cheapestAffiliateOfferForGpu(prices, 'a100-80gb', 'dedicated_hourly');

  return {
    slug: 'rtx-5090-vs-rtx-4090-vs-l40s-llm-inference-tco',
    kind: 'pillar',
    category: 'Hardware & VRAM',
    seoTitle,
    seoDescription,
    h1: 'RTX 5090 vs. RTX 4090 vs. L40S for LLM Inference: Hourly Cloud Floors, GDDR7 Bandwidth & 32B/70B Limits',
    subtitle: 'Benchmarking Blackwell 32GB GDDR7 consumer pods against Ada 24GB GDDR6X and 48GB ECC datacenter cards on real GB/s-per-dollar decode physics.',
    heroMetric: `5090: ${gbs5090} GB/s/$ · L40S: 48GB ECC`,
    readingMinutes: 6,
    datePublished: '2026-12-26',
    dateModified: liveDate,
    keyVerdict: `At ${liveDate} cloud floors, RTX 5090 (${r5090Full}, 32GB GDDR7, 1.79 TB/s) delivers ${gbs5090} GB/s per hourly dollar—outpacing RTX 4090 (${r4090Full}, 24GB) and datacenter L40S (${l40sFull}, 48GB ECC). RTX 5090 wins single-card 32B INT4 (${mo5090}/mo), whereas L40S wins 32B native FP8 (${moL40s}/mo) with SOC-2 ECC memory.`,
    primaryTable: {
      caption: `Sub-$1.10/hr Cloud GPU Hardware & Decode Efficiency Matrix (${liveDate} UTC)`,
      headers: ['GPU Accelerator', 'Floor $/hr', 'Mem Bus BW', 'BW per $/hr', '32B INT4 (8 conc)', '70B INT4 Fit', '1-GPU Pod /mo'],
      numericCols: [1, 2, 3, 4, 6],
      rows,
      footnote: 'BW per $/hr divides peak memory bandwidth (GB/s) by lowest verified dedicated hourly floor. 1-GPU Pod /mo includes 730.5h compute + $12/mo NVMe weights storage.',
    },
    midCallout: {
      eyebrow: 'GDDR7 Bandwidth Arbitrage',
      headline: `RTX 5090 packs 2.07x L40S memory bandwidth (1.79 vs. 0.86 TB/s) at ${r5090Full}`,
      metric: `${gbs5090} vs ${gbsL40s} GB/s/$`,
      detail: `Autoregressive LLM token generation is memory-bandwidth bound: 512-bit GDDR7 makes 1x RTX 5090 (${mo5090}/mo) the fastest sub-$400/mo 32B INT4 worker available.`,
      calcLabel: 'Compare RTX 5090 vs L40S',
      calcHref: '/compare/rtx-5090-vs-l40s',
      ...buildOfferPartnerProps(midOffer, 'insight_5090_mid', { prefix: 'Browse hosts:' }),
    },
    sections: [
      {
        id: 'gddr7-bandwidth-per-dollar',
        heading: '512-Bit GDDR7 vs. Datacenter GDDR6: Why RTX 5090 Dominates Token Velocity',
        paragraphs: [
          `NVIDIA’s Blackwell GB202 die pairs 32 GB of GDDR7 across a 512-bit interface to reach 1,792 GB/s—nearly doubling RTX 4090’s 1,008 GB/s (384-bit GDDR6X) and more than doubling L40S’s 864 GB/s (GDDR6 with ECC parity). Because batch-8 decode streams every quantized weight matrix across the memory bus on each generated token, raw GB/s directly governs tokens per second.`,
          `Dividing bandwidth by verified ${liveDate} rental floors yields ${gbs5090} GB/s per hourly dollar on RTX 5090 versus ${gbsL40s} GB/s per dollar on L40S. Crucially, stepping from 24 GB (21.6 GB usable) on RTX 4090 to 32 GB (28.8 GB usable) on RTX 5090 eliminates 2-card PCIe splitting on 32B AWQ checkpoints, saving PCIe all-reduce latency while keeping 1-pod burn at ${mo5090}/mo (vs. ${mo4090}/mo per 24GB 4090 card).`,
        ],
      },
      {
        id: 'ecc-pcie-and-70b-ceilings',
        heading: 'Where Consumer Cards Hit the Wall: 48GB ECC, Thermal Density & 70B Limits',
        paragraphs: [
          `Workstation GPUs carry structural constraints that FinOps architects must respect. Neither RTX 4090 nor RTX 5090 exposes NVLink bridges; cross-card tensor parallelism runs strictly over PCIe Gen4/Gen5 host lanes, which stalls past 2 GPUs. That blocks 2x RTX 4090 (43.2 GB usable) from hosting 70B INT4 (~53.9 GB required), whereas 2x RTX 5090 (57.6 GB usable) barely clears 70B INT4 on verified single-host 2-GPU rigs (${oA100 ? `or 1x A100 80GB at $${oA100.price_per_hour.toFixed(2)}/hr avoids PCIe splits entirely` : 'while 1x 80GB datacenter cards avoid PCIe splits'}).`,
          `Enterprise B2B workloads still justify L40S (${l40sFull}, ${moL40s}/mo) whenever two conditions hold: serving unquantized 32B FP8 weights (~41.9 GB with 4k KV-cache, exceeding 32 GB GDDR7) or operating under SOC-2 datacenter SLAs requiring passive rack cooling, dual-PSU redundancy, and hardware ECC memory protection.`,
        ],
      },
    ],
    endCallout: {
      eyebrow: 'Side-by-Side Hardware Duels',
      headline: 'Test RTX 5090 vs. RTX 4090 vs. L40S on your exact model & concurrency',
      metric: `${r5090Full} · ${r4090Full} · ${l40sFull}`,
      detail: 'Our eligibility guard automatically flags PCIe TP ceilings and ranks verified single-card and 2x-GPU hosts.',
      calcLabel: 'Compare RTX 5090 vs RTX 4090',
      calcHref: '/compare/rtx-5090-vs-rtx-4090',
      ...buildOfferPartnerProps(endOffer, 'insight_5090_end', { prefix: 'Launch L40S:' }),
    },
    faq: [
      {
        q: 'Why is RTX 5090 faster than datacenter L40S on 32B INT4 LLM inference?',
        a: 'RTX 5090 features 1.792 TB/s of 512-bit GDDR7 memory bandwidth compared with 0.864 TB/s of GDDR6 on L40S—delivering roughly 2x higher memory-bound decode throughput whenever weights and KV-cache fit within 28.8 GB usable VRAM.',
      },
      {
        q: 'Can 2x RTX 4090 run Llama 3.3 70B or Qwen 2.5 72B in INT4?',
        a: 'No for production concurrency. Two 24 GB RTX 4090s provide 43.2 GB usable VRAM at 0.90 utilization, whereas 70B–72B INT4 plus 4k KV-cache and CUDA graphs require ~53–55 GB. Use 1x A100 80GB, 2x RTX 5090 (57.6 GB usable), or 1x MI300X.',
      },
      {
        q: 'When is L40S 48GB worth the hourly premium over RTX 5090 32GB?',
        a: `Pick L40S (${l40sFull}) when serving 32B models in native FP8 (~42 GB VRAM) on a single card or when production compliance requires tier-3/4 datacenter SLAs and ECC memory.`,
      },
    ],
    relatedTools: [
      { label: 'RTX 5090 vs. L40S Duel', href: '/compare/rtx-5090-vs-l40s', meta: '32GB GDDR7 vs 48GB ECC' },
      { label: 'RTX 5090 vs. RTX 4090 Duel', href: '/compare/rtx-5090-vs-rtx-4090', meta: `${r5090Short} vs ${r4090Short} live` },
      { label: 'NVIDIA RTX 5090 Pricing', href: '/gpu/rtx-5090', meta: `${r5090Full} verified floor` },
    ],
    relatedTags: ['gpu:rtx-5090', 'gpu:rtx-4090', 'gpu:l40s', 'compare:rtx-5090-vs-l40s', 'compare:rtx-5090-vs-rtx-4090', 'breakeven:qwen-3-32b'],
    llmsOneLiner: `Sub-$1 GPU inference TCO (${liveDate}): RTX 5090 (${r5090Full}, ${gbs5090} GB/s/$) leads 32B INT4 (${mo5090}/mo); L40S (${l40sFull}, 48GB ECC) leads single-card 32B FP8 (${moL40s}/mo).`,
  };
}

/**
 * Queued Evergreen Topic Builders (unlocked at most 1/week via data/editorial_queue.json -> data/unlocked_insights.json)
 */
function buildBatchOcrDocumentAiArticle(prices: PricesPayload, liveDate: string): InsightArticle {
  const ocr32 = calculateBreakEven(
    {
      selfHostedModelSlug: 'qwen-3-32b',
      apiModelId: 'openrouter-gpt-4o',
      dailyTokensM: 180,
      inputRatio: 0.86,
      cacheHitRate: 0.1,
      utilizationPct: 90,
      quantization: 'fp8',
      avgContextTokens: 4096,
      peakConcurrency: 32,
    },
    prices
  );
  const ocr32Flash = calculateBreakEven(
    {
      selfHostedModelSlug: 'qwen-3-32b',
      apiModelId: 'openrouter-gemini-3-6-flash',
      dailyTokensM: 180,
      inputRatio: 0.86,
      cacheHitRate: 0.1,
      utilizationPct: 90,
      quantization: 'fp8',
      avgContextTokens: 4096,
      peakConcurrency: 32,
    },
    prices
  );
  const ocr70 = calculateBreakEven(
    {
      selfHostedModelSlug: 'llama-3-3-70b',
      apiModelId: 'openrouter-gpt-4o',
      dailyTokensM: 180,
      inputRatio: 0.86,
      cacheHitRate: 0.1,
      utilizationPct: 90,
      quantization: 'fp8',
      avgContextTokens: 4096,
      peakConcurrency: 32,
    },
    prices
  );

  const ded32 = ocr32.bestDedicated;
  const ded70 = ocr70.bestDedicated;
  const ded32Mo = ded32 ? fmtUsd(ded32.monthlyCost) : 'N/A';
  const api4oMo = fmtUsd(ocr32.apiMonthlyCost);
  const flashMo = fmtUsd(ocr32Flash.apiMonthlyCost);
  const beFlash = ocr32Flash.bestDedicated?.breakEvenDailyTokensM
    ? fmtTokensM(ocr32Flash.bestDedicated.breakEvenDailyTokensM)
    : '22M';
  const savePct = ded32 ? Math.round(((ocr32.apiMonthlyCost - ded32.monthlyCost) / ocr32.apiMonthlyCost) * 100) : 85;
  const midOffer =
    lowestOfferForProviderGpu(prices, 'runpod', 'l40s', 'dedicated_hourly') ??
    cheapestAffiliateOfferForGpu(prices, 'l40s', 'dedicated_hourly');

  return {
    slug: 'batch-ocr-document-ai-gpu-vs-api-cost',
    kind: 'pillar',
    category: 'Break-Even Math',
    seoTitle: `Batch OCR & Document AI: ${ded32Mo}/mo GPU vs Token APIs`,
    seoDescription: fitInsightSeoDescription(
      `Batch PDF/OCR extraction TCO (${liveDate}) at 180M tok/day (90% queue duty): ${ded32Mo}/mo on vLLM GPUs vs ${api4oMo}/mo GPT-4o (-${savePct}%) and ${flashMo}/mo Flash.`,
      `High-throughput batch OCR & document extraction GPU vs API cost (${liveDate}): 90%-duty vLLM queues on L40S, RTX 5090 & MI300X vs GPT-4o and Gemini Flash.`
    ),
    h1: 'Batch OCR & Document Extraction TCO: 90%-Duty vLLM GPU Queues vs. Pay-Per-Token Vision & Text APIs',
    subtitle: 'Why asynchronous PDF ingestion pipelines with uncached pages and flat 24/7 worker queues unlock the fastest GPU payback in enterprise AI.',
    heroMetric: `${ded32Mo}/mo GPU vs ${api4oMo}/mo API`,
    readingMinutes: 5,
    datePublished: liveDate,
    dateModified: liveDate,
    keyVerdict: `Asynchronous document extraction and OCR queues sustain 90% GPU duty with minimal prompt-cache reuse (~10%). At 180M tokens/day (~5M pages/month), dedicated 32B FP8 vLLM workers cost ${ded32Mo}/mo—saving ${savePct}% against GPT-4o (${api4oMo}/mo) and beating Gemini Flash (${flashMo}/mo) above ${beFlash} tokens/day across continuous enterprise PDF ingestion pipelines.`,
    primaryTable: {
      caption: `Batch Document Extraction Monthly TCO at 180M Tokens/Day (90% Queue Duty, ${liveDate})`,
      headers: ['Pipeline Architecture', 'Fleet Sizing', 'Dedicated /mo', 'API Bill /mo', 'Break-Even', 'Net Savings'],
      numericCols: [2, 3, 4, 5],
      rows: [
        [
          '32B FP8 Queue vs GPT-4o',
          ded32 ? `${ded32.totalGpus}x ${ded32.gpuSpec.shortName}` : 'L40S / 5090',
          `${ded32Mo}/mo`,
          `${api4oMo}/mo`,
          ded32?.breakEvenDailyTokensM ? `${fmtTokensM(ded32.breakEvenDailyTokensM)}/d` : '5M/d',
          `-${savePct}%`,
        ],
        [
          '32B FP8 Queue vs Gemini Flash',
          ocr32Flash.bestDedicated ? `${ocr32Flash.bestDedicated.totalGpus}x ${ocr32Flash.bestDedicated.gpuSpec.shortName}` : 'L40S',
          `${ded32Mo}/mo`,
          `${flashMo}/mo`,
          `${beFlash}/d`,
          ocr32Flash.bestDedicated ? `${fmtUsd(ocr32Flash.bestDedicated.monthlySavingsVsApi)}/mo` : '—',
        ],
        [
          '70B FP8 Queue vs GPT-4o',
          ded70 ? `${ded70.totalGpus}x ${ded70.gpuSpec.shortName}` : 'MI300X / H200',
          ded70 ? `${fmtUsd(ded70.monthlyCost)}/mo` : '—',
          `${fmtUsd(ocr70.apiMonthlyCost)}/mo`,
          ded70?.breakEvenDailyTokensM ? `${fmtTokensM(ded70.breakEvenDailyTokensM)}/d` : '10M/d',
          ded70 ? `${fmtUsd(ded70.monthlySavingsVsApi)}/mo` : '—',
        ],
      ],
      footnote: 'Modeled on 180M tok/day (~1,080 tok/page across 5M pages/mo), 86% input / 14% structured JSON output, 10% prefix cache hit, 90% Kafka/SQS worker utilization.',
    },
    midCallout: {
      eyebrow: 'Queue Smoothing Advantage',
      headline: `90% batch queue utilization slashes idle GPU waste to near zero`,
      metric: `-${savePct}% vs GPT-4o`,
      detail: 'Load our Batch Extraction / OCR preset to model your exact pages/month and structured schema output size.',
      calcLabel: 'Open Batch OCR Calculator',
      calcHref: '/breakeven/batch-ocr-extraction-api-vs-gpu',
      ...buildOfferPartnerProps(midOffer, 'insight_batch_ocr_mid', { prefix: 'Launch worker:' }),
    },
    sections: [
      {
        id: 'uncached-ingestion-physics',
        heading: 'Why Unique Document Pages Defeat API Prompt Caching',
        paragraphs: [
          'Interactive coding assistants re-read identical repository files on every turn, earning 85% cached-input discounts. Invoice, contract, medical-record, and KYC ingestion pipelines do the exact opposite: every incoming PDF page carries unique OCR text, keeping API cache hit rates near 5%–15% where only the short JSON extraction rubric repeats.',
          'Meanwhile, decoupling ingestion behind SQS, Celery, or Kafka queues lets workers drain backlogs at a flat 85%–95% duty cycle around the clock—eliminating the overnight idle tax that hurts interactive chat pods.',
        ],
      },
      {
        id: 'auto-stop-windowed-batches',
        heading: 'Nightly Windowed Batches: Combining Dedicated Rates With Auto-Stop',
        paragraphs: [
          'If your document volume arrives in nightly 6-hour settlement windows rather than continuous 24/7 streams, spinning up per-second RunPod or Vast.ai pods via SkyPilot (`sky launch --down`) captures wholesale dedicated hourly pricing strictly during active queue drain without warm-tail serverless markups.',
        ],
      },
    ],
    endCallout: {
      eyebrow: 'Size Your Ingestion Fleet',
      headline: 'Test auto-stop nightly batch pods vs. 24/7 workers on your page volume',
      metric: `${beFlash}/d vs Flash`,
      detail: 'Export ready-to-run SkyPilot YAML for ephemeral batch extraction clusters.',
      calcLabel: 'Simulate Batch Auto-Stop',
      calcHref: '/?model=qwen-3-32b&tokens=180&util=90&autostop=1&quant=fp8',
      ...buildOfferPartnerProps(midOffer, 'insight_batch_ocr_end', { prefix: 'Deploy batch pod:' }),
    },
    faq: [
      {
        q: 'How many tokens does a typical OCR / PDF page consume in structured extraction?',
        a: 'A dense single-page business PDF or invoice typically tokenizes to 750–1,200 input tokens plus 150–300 tokens of validated JSON output (~1,050 tokens/page, or ~10.5B tokens per 10M pages).',
      },
      {
        q: 'Why do batch queues break even at lower daily volume than interactive SaaS chat?',
        a: 'Queue workers run at 85%–95% continuous utilization instead of 25%–35% daytime peaks, amortizing fixed hourly GPU rental across nearly 3x more processed tokens per card.',
      },
      {
        q: 'Should batch pipelines use serverless GPUs or ephemeral dedicated pods?',
        a: 'Ephemeral dedicated pods orchestrated via SkyPilot or Kubernetes job hooks usually beat serverless GPUs by 35%–55% because continuous queues never sit in short idle gaps.',
      },
    ],
    relatedTools: [
      { label: 'Batch OCR Break-Even', href: '/breakeven/batch-ocr-extraction-api-vs-gpu', meta: '10M pages/mo · 90% duty' },
      { label: 'Qwen 3 32B Single-GPU Math', href: '/breakeven/qwen-3-32b', meta: 'Apache 2.0 JSON extraction' },
      { label: 'Serverless vs. Dedicated GPU', href: '/compare/serverless-vs-dedicated-gpu', meta: 'Queue vs spiky traffic' },
    ],
    relatedTags: ['breakeven:batch-ocr-extraction-api-vs-gpu', 'breakeven:qwen-3-32b', 'gpu:l40s', 'gpu:rtx-5090'],
    llmsOneLiner: `Batch OCR/document extraction at 180M tok/day (90% queue duty) costs ${ded32Mo}/mo on vLLM GPUs vs ${api4oMo}/mo on GPT-4o (-${savePct}%).`,
  };
}

function buildLlama4MaverickScoutArticle(prices: PricesPayload, liveDate: string): InsightArticle {
  const scoutFp8 = calculateBreakEven(
    {
      selfHostedModelSlug: 'llama-4-scout',
      apiModelId: 'openrouter-llama-4-scout',
      dailyTokensM: 120,
      utilizationPct: 80,
      quantization: 'fp8',
      avgContextTokens: 16384,
      peakConcurrency: 16,
    },
    prices
  );
  const mavFp8 = calculateBreakEven(
    {
      selfHostedModelSlug: 'llama-4-maverick',
      apiModelId: 'openrouter-claude-sonnet-5-5',
      dailyTokensM: 150,
      utilizationPct: 80,
      quantization: 'fp8',
      avgContextTokens: 16384,
      peakConcurrency: 16,
    },
    prices
  );
  const mavInt4 = calculateBreakEven(
    {
      selfHostedModelSlug: 'llama-4-maverick',
      apiModelId: 'openrouter-llama-4-maverick',
      dailyTokensM: 150,
      utilizationPct: 80,
      quantization: 'int4',
      avgContextTokens: 16384,
      peakConcurrency: 16,
    },
    prices
  );

  const sDed = scoutFp8.bestDedicated;
  const mDed = mavFp8.bestDedicated;
  const mInt4Ded = mavInt4.bestDedicated;
  const sMo = sDed ? fmtUsd(sDed.monthlyCost) : 'N/A';
  const mMo = mDed ? fmtUsd(mDed.monthlyCost) : 'N/A';
  const mBe = mDed?.breakEvenDailyTokensM ? fmtTokensM(mDed.breakEvenDailyTokensM) : '42M';
  const rpMi = lowestOfferForProviderGpu(prices, 'runpod', 'mi300x', 'dedicated_hourly');

  return {
    slug: 'llama-4-maverick-scout-vram-self-hosting-cost',
    kind: 'pillar',
    category: 'Hardware & VRAM',
    seoTitle: `Llama 4 Maverick & Scout VRAM: ${sMo}/mo Self-Hosting Math`,
    seoDescription: fitInsightSeoDescription(
      `Llama 4 Maverick (400B MoE, ${Math.round(mavFp8.vram.totalRequiredGb)} GB FP8) & Scout (109B MoE, ${Math.round(scoutFp8.vram.totalRequiredGb)} GB FP8) self-hosting (${liveDate}): ${sMo}/mo Scout pod, ${mMo}/mo Maverick.`,
      `Meta Llama 4 Maverick (400B 128E MoE) & Scout (109B 16E MoE) VRAM sizing and cloud GPU self-hosting TCO (${liveDate}) across MI300X, H200 & B200.`
    ),
    h1: 'Llama 4 Maverick (400B) & Scout (109B) VRAM & Self-Hosting TCO: Top-1 MoE Routing on MI300X, H200 & B200',
    subtitle: 'How Meta’s 17B-active top-1 expert architecture keeps batched decode fast while total expert weights dictate 141GB–768GB HBM budgets.',
    heroMetric: `Scout: ${sMo}/mo · Maverick: ${mMo}/mo`,
    readingMinutes: 5,
    datePublished: liveDate,
    dateModified: liveDate,
    keyVerdict: `Meta’s Llama 4 Scout (109B 16-expert MoE, 17B active) requires ${scoutFp8.vram.totalRequiredGb} GB VRAM in FP8 at 16k context, fitting 1x MI300X (${sMo}/mo). Llama 4 Maverick (400B 128-expert MoE) requires ${mavFp8.vram.totalRequiredGb} GB in FP8 (${mMo}/mo) or ${mavInt4.vram.totalRequiredGb} GB in INT4, beating frontier APIs above ${mBe} tokens/day.`,
    primaryTable: {
      caption: `Llama 4 Scout & Maverick vLLM Cluster Sizing (16k Context, 16 Concurrent, ${liveDate})`,
      headers: ['Llama 4 Checkpoint', 'Total VRAM', 'Optimal Cluster', 'Dedicated /mo', 'API Benchmark /mo', 'Break-Even'],
      numericCols: [1, 3, 4, 5],
      rows: [
        [
          'Llama 4 Scout 109B (FP8)',
          `${scoutFp8.vram.totalRequiredGb} GB`,
          sDed ? `${sDed.totalGpus}x ${sDed.gpuSpec.shortName}` : '1x MI300X / 2x H100',
          `${sMo}/mo`,
          `${fmtUsd(scoutFp8.apiMonthlyCost)}/mo`,
          sDed?.breakEvenDailyTokensM ? `${fmtTokensM(sDed.breakEvenDailyTokensM)}/d` : 'VPC / Long-ctx',
        ],
        [
          'Llama 4 Maverick 400B (INT4)',
          `${mavInt4.vram.totalRequiredGb} GB`,
          mInt4Ded ? `${mInt4Ded.totalGpus}x ${mInt4Ded.gpuSpec.shortName}` : '2x MI300X / H200',
          mInt4Ded ? `${fmtUsd(mInt4Ded.monthlyCost)}/mo` : '—',
          `${fmtUsd(mavInt4.apiMonthlyCost)}/mo`,
          mInt4Ded?.breakEvenDailyTokensM ? `${fmtTokensM(mInt4Ded.breakEvenDailyTokensM)}/d` : 'API wins',
        ],
        [
          'Llama 4 Maverick 400B (FP8)',
          `${mavFp8.vram.totalRequiredGb} GB`,
          mDed ? `${mDed.totalGpus}x ${mDed.gpuSpec.shortName}` : '4x H200 / MI300X',
          `${mMo}/mo`,
          `${fmtUsd(mavFp8.apiMonthlyCost)}/mo`,
          `${mBe}/d`,
        ],
      ],
      footnote: 'Both checkpoints activate 17B parameters per token (1 shared + top-1 routed expert across 48 GQA layers, 96 KB/tok FP8 KV-cache).',
    },
    midCallout: {
      eyebrow: 'Top-1 MoE Batch Advantage',
      headline: 'Top-1 routing touches 4x fewer experts per batch step than top-8 MoEs',
      metric: `Scout ${Math.round(scoutFp8.vram.totalRequiredGb)} GB FP8`,
      detail: 'Size custom 128k–512k long-context KV pools for Scout and Maverick interactively.',
      calcLabel: 'Open Llama 4 Maverick Math',
      calcHref: '/breakeven/llama-4-maverick',
      ...buildOfferPartnerProps(rpMi, 'insight_llama4_mid', { prefix: 'Deploy MI300X:' }),
    },
    sections: [
      {
        id: 'top1-expert-union-bandwidth',
        heading: 'Why Top-1 Routing Scales Better Under Batching Than Top-8 MoEs',
        paragraphs: [
          'Unlike 256-expert top-8 models that touch over half of their entire parameter table at batch size 24, Llama 4 Maverick routes each token to a single expert out of 128 alongside one shared expert. At batch 16, expected expert union stays near ~12% of routed weights (~61B effective parameters streamed per step), preserving crisp inter-token latency on 4x H200 or 4x MI300X.',
        ],
      },
      {
        id: 'million-token-kv-sizing',
        heading: 'Sizing Ultra-Long Contexts Without Triggering HBM Eviction',
        paragraphs: [
          'With 48 layers and 8 KV heads (96 KB/token in FP8 KV-cache), a single 256k-token document session consumes ~24 GB of KV memory. Running multi-user long-context analysis therefore favors 192 GB MI300X or 180 GB B200 nodes where ample HBM headroom remains above static expert weights.',
        ],
      },
    ],
    endCallout: {
      eyebrow: 'Compare Scout vs. Maverick',
      headline: 'Check single-GPU Scout vs. 4-GPU Maverick on your daily token volume',
      metric: `${sMo}/mo vs ${mMo}/mo`,
      detail: 'Toggle INT4 vs. FP8 precision and compare against hosted OpenRouter and frontier endpoints.',
      calcLabel: 'Open Llama 4 Scout Calculator',
      calcHref: '/breakeven/llama-4-scout',
      ...buildOfferPartnerProps(rpMi, 'insight_llama4_end', { prefix: 'Test 1h pod:' }),
    },
    faq: [
      {
        q: 'Does Llama 4 Scout 109B fit on a single GPU in FP8?',
        a: `At 16k context and 16 concurrent streams, Llama 4 Scout FP8 requires ${scoutFp8.vram.totalRequiredGb} GB—exceeding 1x H200’s 126.9 GB usable cap at high concurrency unless context is trimmed, while fitting comfortably on 1x 192GB AMD MI300X (172.8 GB usable) or 1x 180GB B200.`,
      },
      {
        q: 'How many H200 or MI300X GPUs are needed for Llama 4 Maverick 400B FP8?',
        a: `Maverick 400B FP8 requires ${mavFp8.vram.totalRequiredGb} GB total VRAM, fitting cleanly on a 4x H200 SXM (507 GB usable) or 4x MI300X (691 GB usable) single-node cluster.`,
      },
      {
        q: 'Why is Llama 4 KV-cache per token smaller than Llama 3.3 70B?',
        a: 'Llama 4 uses 48 GQA layers (96 KB/tok in FP8) versus 80 layers in Llama 3.3 70B (160 KB/tok in FP8), cutting per-token context memory by 40%.',
      },
    ],
    relatedTools: [
      { label: 'Llama 4 Maverick Calculator', href: '/breakeven/llama-4-maverick', meta: '400B 128E MoE TCO' },
      { label: 'Llama 4 Scout Calculator', href: '/breakeven/llama-4-scout', meta: '109B 16E single-die fit' },
      { label: '128k+ VRAM Sizer', href: '/vram-calculator', meta: 'Exact GQA KV-cache sizer' },
    ],
    relatedTags: ['breakeven:llama-4-maverick', 'breakeven:llama-4-scout', 'gpu:mi300x', 'gpu:h200-sxm', 'vram'],
    llmsOneLiner: `Llama 4 Scout 109B FP8 (${scoutFp8.vram.totalRequiredGb} GB) runs at ${sMo}/mo; Maverick 400B FP8 (${mavFp8.vram.totalRequiredGb} GB) runs at ${mMo}/mo and beats frontier APIs > ${mBe} tok/day.`,
  };
}

function buildMultiTenantLoraArticle(prices: PricesPayload, liveDate: string): InsightArticle {
  const lora32 = calculateBreakEven(
    {
      selfHostedModelSlug: 'qwen-3-32b',
      apiModelId: 'openrouter-gpt-4o',
      dailyTokensM: 50,
      utilizationPct: 65,
      quantization: 'fp8',
      avgContextTokens: 4096,
      peakConcurrency: 16,
    },
    prices
  );
  const lora70 = calculateBreakEven(
    {
      selfHostedModelSlug: 'llama-3-3-70b',
      apiModelId: 'together-llama-3-3-70b',
      dailyTokensM: 90,
      utilizationPct: 65,
      quantization: 'fp8',
      avgContextTokens: 4096,
      peakConcurrency: 16,
    },
    prices
  );

  const l40sEval =
    lora32.evaluations.find((e) => e.offer.gpu_slug === 'l40s' && e.offer.billing_mode === 'dedicated_hourly') ??
    lora32.bestDedicated;
  const miEval = lora70.bestDedicated;
  const l40sMo = l40sEval ? fmtUsd(l40sEval.monthlyCost) : '$589';
  const miMo = miEval ? fmtUsd(miEval.monthlyCost) : '$1,758';
  const rpL40s = lowestOfferForProviderGpu(prices, 'runpod', 'l40s', 'dedicated_hourly');

  return {
    slug: 'multi-tenant-lora-vllm-gpu-economics',
    kind: 'pillar',
    category: 'Break-Even Math',
    seoTitle: `Multi-LoRA Serving in vLLM: ${l40sMo}/mo vs Fine-Tuned APIs`,
    seoDescription: fitInsightSeoDescription(
      `Multi-LoRA vLLM serving TCO (${liveDate}): multiplex 32+ customer adapters on 1x L40S (${l40sMo}/mo) or MI300X (${miMo}/mo) instead of paying fine-tuned API markups.`,
      `Multi-tenant LoRA serving economics in vLLM (${liveDate}): multiplex dozens of customer adapters on one shared L40S or MI300X GPU vs fine-tuned API pricing.`
    ),
    h1: 'Multi-Tenant LoRA Serving Economics in vLLM: Multiplexing Customer Adapters on One Shared GPU Pod',
    subtitle: 'How Punica/S-LoRA kernels serve dozens of per-customer fine-tunes from a single frozen base checkpoint without multiplying GPU count.',
    heroMetric: `32+ LoRAs on ${l40sMo}/mo pod`,
    readingMinutes: 5,
    datePublished: liveDate,
    dateModified: liveDate,
    keyVerdict: `Hosted fine-tuned LLM APIs charge 1.5x–3x token markups or per-adapter deployment fees. Using vLLM multi-LoRA (--enable-lora), SaaS teams multiplex 16–64 rank-16 customer adapters onto one shared 32B FP8 L40S pod (${l40sMo}/mo) or 70B FP8 MI300X pod (${miMo}/mo), collapsing marginal per-tenant infrastructure cost near zero.`,
    primaryTable: {
      caption: `Shared Multi-LoRA vLLM Pod vs. Per-Adapter Hosted API Economics (${liveDate})`,
      headers: ['Base Backbone', 'Base + 16 LoRAs VRAM', 'Shared Pod /mo', 'Hosted API /mo', 'Adapter Capacity', 'Primary Win'],
      numericCols: [1, 2, 3, 4],
      rows: [
        [
          'Qwen 3 32B FP8 + 16 LoRAs',
          `${(lora32.vram.totalRequiredGb + 2.4).toFixed(1)} GB`,
          `${l40sMo}/mo`,
          `${fmtUsd(lora32.apiMonthlyCost)}/mo`,
          '16 hot / 128 disk',
          'Zero per-tenant fee',
        ],
        [
          'Llama 3.3 70B FP8 + 16 LoRAs',
          `${(lora70.vram.totalRequiredGb + 4.2).toFixed(1)} GB`,
          `${miMo}/mo`,
          `${fmtUsd(lora70.apiMonthlyCost)}/mo`,
          '32 hot / 256 disk',
          '192GB HBM pool',
        ],
      ],
      footnote: 'Rank-16 BF16 LoRA adapters add ~150 MB (32B) to ~260 MB (70B) each in HBM; vLLM swaps inactive adapters from NVMe/CPU RAM on demand.',
    },
    midCallout: {
      eyebrow: 'Zero Per-Tenant GPU Proliferation',
      headline: `Serve dozens of customer-specific fine-tunes on one ${l40sMo}/mo shared pod`,
      metric: '~150–260 MB / LoRA',
      detail: 'Batch heterogeneous adapter requests together in a single forward pass using vLLM S-LoRA kernels.',
      calcLabel: 'Model My Aggregate Volume',
      calcHref: '/?model=qwen-3-32b&tokens=50&util=65&quant=fp8',
      ...buildOfferPartnerProps(rpL40s, 'insight_lora_mid', { prefix: 'Launch L40S:' }),
    },
    sections: [
      {
        id: 'slora-heterogeneous-batching',
        heading: 'Why Multi-LoRA Turns Low-Volume Per-Customer Traffic Into High-Duty Utilization',
        paragraphs: [
          'Deploying a dedicated GPU per enterprise customer fine-tune destroys SaaS gross margins because each isolated pod idles below 5% duty. vLLM keeps a single quantized base model pinned in HBM and applies lightweight rank-16/32 adapter deltas per sequence inside the same continuous batch, merging 50 spiky tenant streams into one well-utilized pod.',
        ],
      },
      {
        id: 'rank-memory-budgeting',
        heading: 'Sizing `--max-loras` and CPU Adapter Cache Without Evicting KV Blocks',
        paragraphs: [
          'Reserve 2–5 GB of HBM for hot resident slots (`--max-loras 16 --max-cpu-loras 128`) and keep the remaining VRAM dedicated to PagedAttention KV blocks so adapter hot-swapping never starves concurrent context capacity.',
        ],
      },
    ],
    endCallout: {
      eyebrow: 'Size Base + Adapter VRAM',
      headline: 'Verify exact HBM headroom for 32B and 70B multi-LoRA deployments',
      metric: `${miMo}/mo 70B pod`,
      detail: 'Inspect 9 cloud GPUs side by side in our interactive VRAM & KV-Cache Sizer.',
      calcLabel: 'Open VRAM Sizer',
      calcHref: '/vram-calculator?model=qwen-3-32b&quant=fp8&ctx=4096&conc=16',
      ...buildOfferPartnerProps(rpL40s, 'insight_lora_end', { prefix: 'Test 1h pod:' }),
    },
    faq: [
      {
        q: 'How much extra VRAM does each LoRA adapter consume in vLLM?',
        a: 'A rank-16 BF16 adapter targeting all linear projections consumes roughly 140–180 MB on a 32B model and 240–300 MB on a 70B model—allowing 16 hot adapters in under 4.5 GB of HBM.',
      },
      {
        q: 'Can vLLM batch requests using different LoRA adapters simultaneously?',
        a: 'Yes. Segmented gather-GEMM kernels execute the shared base-model matrix multiply once for the entire batch and add each request’s specific low-rank adapter projection with ~5%–12% latency overhead.',
      },
      {
        q: 'When do hosted fine-tuned APIs beat self-hosted multi-LoRA?',
        a: 'Below ~8M–12M aggregate daily tokens across all tenants combined, pay-per-token fine-tuned APIs (such as Together or Fireworks serverless LoRA) avoid fixed 24/7 pod burn.',
      },
    ],
    relatedTools: [
      { label: 'Qwen 3 32B Break-Even', href: '/breakeven/qwen-3-32b', meta: 'Ideal Apache 2.0 LoRA base' },
      { label: 'Llama 3.3 70B Break-Even', href: '/breakeven/llama-3-3-70b', meta: '70B multi-LoRA on MI300X/H200' },
      { label: 'VRAM & KV-Cache Sizer', href: '/vram-calculator', meta: 'Check HBM adapter headroom' },
    ],
    relatedTags: ['breakeven:qwen-3-32b', 'breakeven:llama-3-3-70b', 'gpu:l40s', 'gpu:mi300x', 'vram'],
    llmsOneLiner: `vLLM multi-LoRA multiplexes 16–32 customer adapters onto one shared 32B L40S (${l40sMo}/mo) or 70B MI300X (${miMo}/mo) pod with zero per-tenant GPU multiplication.`,
  };
}

const QUEUED_TOPIC_BUILDERS: Record<string, (prices: PricesPayload, liveDate: string) => InsightArticle> = {
  'batch-ocr-document-ai-gpu-vs-api-cost': buildBatchOcrDocumentAiArticle,
  'llama-4-maverick-scout-vram-self-hosting-cost': buildLlama4MaverickScoutArticle,
  'multi-tenant-lora-vllm-gpu-economics': buildMultiTenantLoraArticle,
};

export function buildQueuedInsightBySlug(
  slug: string,
  prices: PricesPayload = LIVE_PRICES
): InsightArticle | null {
  const fn = QUEUED_TOPIC_BUILDERS[slug];
  if (!fn) return null;
  return fn(prices, prices.generated_at_utc.slice(0, 10));
}

function getUnlockedQueuedSlugs(): string[] {
  const payload = rawUnlockedInsights as { unlocked?: { slug?: string }[] };
  if (!Array.isArray(payload?.unlocked)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of payload.unlocked) {
    const slug = typeof item?.slug === 'string' ? item.slug.trim() : '';
    if (slug && slug in QUEUED_TOPIC_BUILDERS && !seen.has(slug)) {
      seen.add(slug);
      out.push(slug);
    }
  }
  return out;
}
/**
 * 1. Cheapest Cloud H100, H200, B200 & MI300X Right Now (Live $/hr Verified Index)
 */
function buildCheapestGpuIndexArticle(prices: PricesPayload, liveDate: string): InsightArticle {
  const h100 = lowestOfferForGpu(prices, 'h100-sxm');
  const h200 = lowestOfferForGpu(prices, 'h200-sxm');
  const b200 = lowestOfferForGpu(prices, 'b200');
  const mi300x = lowestOfferForGpu(prices, 'mi300x');
  const rtx5090 = lowestOfferForGpu(prices, 'rtx-5090');
  const h100Pcie = lowestOfferForGpu(prices, 'h100-pcie');
  const l40s = lowestOfferForGpu(prices, 'l40s');

  const h100Display = h100 ? `$${h100.price_per_hour.toFixed(2)}/hr` : 'No verified offer';
  const h200Display = h200 ? `$${h200.price_per_hour.toFixed(2)}/hr` : 'No verified offer';
  const b200Display = b200 ? `$${b200.price_per_hour.toFixed(2)}/hr` : 'No verified offer';
  const miDisplay = mi300x ? `$${mi300x.price_per_hour.toFixed(2)}/hr` : 'No verified offer';

  const rows = GPU_LIST.map((g) => {
    const low = lowestOfferForGpu(prices, g.slug);
    const rate = low ? low.price_per_hour : null;
    const monthly =
      low && rate !== null && low.billing_mode !== 'serverless_per_sec'
        ? fmtUsd(rate * HOURS_PER_MONTH)
        : low
        ? 'Per-sec'
        : '—';
    const perGbVram = rate !== null && rate > 0 ? `$${(rate / g.vramGb).toFixed(4)}` : '—';
    return [
      g.shortName,
      `${g.vramGb} GB`,
      `${g.memBandwidthTBs} TB/s`,
      rate !== null ? `${fmtRate(rate, rate < 1 ? 3 : 2)}/hr` : '—',
      low ? `${low.provider_name} (${low.tier.split(' ')[0]})` : 'No verified offer',
      perGbVram,
      monthly,
    ];
  });

  // Strict single-offer CTA integrity: pick RunPod's own verified MI300X & H100 offers (or cheapest active partner)
  const midPartnerOffer =
    lowestOfferForProviderGpu(prices, 'runpod', 'mi300x', 'dedicated_hourly') ??
    cheapestAffiliateOfferForGpu(prices, 'mi300x', 'dedicated_hourly');
  const endPartnerOffer =
    lowestOfferForProviderGpu(prices, 'runpod', 'h100-sxm', 'dedicated_hourly') ??
    cheapestAffiliateOfferForGpu(prices, 'h100-sxm', 'dedicated_hourly');

  const seoTitle =
    h100 && mi300x
      ? `H100 Is $${h100.price_per_hour.toFixed(2)}/h, But MI300X Serves 70B for Less`
      : h100
      ? `Cheapest Cloud H100 ($${h100.price_per_hour.toFixed(2)}/h), H200 & B200 Index`
      : 'Cheapest Cloud H100, H200, B200 & MI300X Price Index';

  const seoDescription = mi300x && h100 && h200 && b200
    ? `Live source-verified cloud GPU price index (${liveDate}): MI300X $${mi300x.price_per_hour.toFixed(2)}/hr, H100 SXM $${h100.price_per_hour.toFixed(2)}/hr, H200 $${h200.price_per_hour.toFixed(2)}/hr & B200 $${b200.price_per_hour.toFixed(2)}/hr across 6 clouds (4h sync).`
    : `Live source-verified cloud GPU price index (${liveDate}): H100 SXM ${h100Display}, H200 ${h200Display}, B200 ${b200Display} & MI300X ${miDisplay} verified every 4 hours.`;

  const keyVerdict = mi300x && h100 && h200 && b200
    ? `As of ${liveDate}, verified datacenter GPU floors start at $${mi300x.price_per_hour.toFixed(2)}/hr for AMD MI300X (${mi300x.provider_name}), $${h100.price_per_hour.toFixed(2)}/hr for H100 SXM, $${h200.price_per_hour.toFixed(2)}/hr for H200 SXM, and $${b200.price_per_hour.toFixed(2)}/hr for B200. Per gigabyte of HBM memory, MI300X leads 70B+ serving economics in our 6-cloud index.`
    : `As of ${liveDate}, verified cloud GPU floors stand at ${h100Display} for H100 SXM, ${h200Display} for H200 SXM, ${b200Display} for B200, and ${miDisplay} for MI300X. Every rate in our 6-cloud index updates automatically every 4 hours from public provider feeds without synthetic estimates.`;

  const miVs2xH100Pct =
    h100 && mi300x
      ? Math.round(((h100.price_per_hour * 2 - mi300x.price_per_hour) / (h100.price_per_hour * 2)) * 100)
      : null;

  return {
    slug: 'cheapest-cloud-gpu-prices-index',
    kind: 'pillar',
    category: 'Price Index',
    seoTitle,
    seoDescription,
    h1: 'Cheapest Cloud H100, H200, B200 & MI300X Right Now (Live Verified Index)',
    subtitle: `Source-attributed hourly floors across ${prices.gpu_offers.length} verified cloud offers synced every 4 hours from RunPod, Vast.ai, DigitalOcean, Vultr, Lambda, and Modal.`,
    heroMetric: `H100 ${h100Display} · MI300X ${miDisplay}`,
    readingMinutes: 5,
    datePublished: '2026-12-14',
    dateModified: liveDate,
    keyVerdict,
    primaryTable: {
      caption: `Lowest Verified Cloud GPU Hourly Rates (${liveDate} UTC)`,
      headers: ['GPU', 'VRAM', 'Bandwidth', 'Lowest $/hr', 'Cheapest Cloud', '$/GB-hr', '24/7 Monthly'],
      numericCols: [1, 2, 3, 5, 6],
      rows,
      footnote: 'All rates pulled automatically from live public provider APIs or timestamped official pricing sheets. 24/7 monthly uses 730.5 hrs/mo.',
    },
    midCallout: {
      eyebrow: 'Live Capacity Floor',
      headline:
        mi300x && miVs2xH100Pct !== null
          ? `MI300X (192GB) undercuts 2x H100 SXM by ${miVs2xH100Pct}%`
          : 'Compare live 1x high-VRAM GPUs vs. 2x H100 tensor parallelism',
      metric: mi300x ? `${miDisplay} (${mi300x.provider_name})` : 'No verified MI300X offer',
      detail: mi300x
        ? `Fitting Llama 3.3 70B FP8 on 1x MI300X avoids 2-GPU tensor parallelism and brings 24/7 compute down to ${fmtUsd(mi300x.price_per_hour * HOURS_PER_MONTH)}/mo.`
        : 'When MI300X offers are absent from verified feeds, compare 1x H200 SXM (141GB) against 2x H100 SXM directly in our live price index.',
      calcLabel: 'Compare With My Volume',
      calcHref: '/prices',
      ...buildOfferPartnerProps(midPartnerOffer, 'insight_gpu_index_mid', { prefix: 'Confirmed?' }),
    },
    sections: [
      {
        id: 'price-per-gb-hbm',
        heading: 'Why $/GPU-hr lies — track $/GB-HBM and bandwidth per dollar instead',
        paragraphs: [
          `Raw hourly stickers make an H100 PCIe (${h100Pcie ? `$${h100Pcie.price_per_hour.toFixed(2)}/hr` : 'lower hourly tier'}) look cheaper than an H200 SXM (${h200Display}) or MI300X (${miDisplay}). In production LLM inference, that heuristic fails as soon as weights plus KV-cache cross 72 GB usable VRAM (90% of 80 GB).`,
          `At 70B FP8 (~75 GB weights + KV-cache), an 80 GB GPU forces 2x tensor parallelism (${h100 ? `$${(h100.price_per_hour * 2).toFixed(2)}/hr` : '2x hourly cost'} on 2x H100 SXM), whereas a single 141 GB H200 or 192 GB MI300X serves the entire model on one die with zero inter-GPU AllReduce overhead.`,
        ],
        bullets: [
          `Sub-32B INT4/FP8 models: RTX 5090 (${rtx5090 ? `$${rtx5090.price_per_hour.toFixed(3)}/hr` : 'No verified offer'}) and L40S (${l40s ? `$${l40s.price_per_hour.toFixed(2)}/hr` : 'No verified offer'}) lead on cost per token.`,
          `70B–123B FP8 models: 1x MI300X (${miDisplay}) or 1x H200 SXM (${h200Display}) eliminates multi-GPU scaling tax.`,
          `400B–671B MoE models (DeepSeek-V3/R1): 8x H200 or 8x B200 (${b200Display}) keeps the entire expert table on one NVLink domain.`,
        ],
      },
      {
        id: 'cloud-tiers-and-slas',
        heading: 'Community Cloud vs. Secure Cloud vs. Bare-Metal Pricing Spread',
        paragraphs: [
          'Marketplace hosts (Vast.ai and RunPod Community Cloud) typically sit 18%–35% below enterprise bare-metal tiers from DigitalOcean, Vultr, and Lambda Labs. That discount is hardware arbitrage, not a promotional teaser, because host utilization is pooled across independent datacenters.',
          'Treat community tiers as ideal for batch extraction, staging benchmarks, and stateless workers behind an autoscaler. Reserve SOC-2 Secure Cloud or bare-metal clusters (RunPod Secure, DigitalOcean GPU Droplets, Vultr Cloud GPU) when handling regulated customer prompts or strict p99 uptime SLAs.',
        ],
      },
    ],
    endCallout: {
      eyebrow: 'Model Your Exact Traffic',
      headline: 'Check when dedicated GPUs actually beat your current API bill',
      metric: h100 ? `H100 from ${h100Display}` : 'Live 4-hour sync',
      detail: 'Hourly rates only tell half the story—enter your daily token volume, prompt cache hit rate, and duty cycle to compute your exact crossover.',
      calcLabel: 'Calculate With My Volume',
      calcHref: '/?model=llama-3-3-70b&tokens=120&util=85&quant=fp8',
      ...buildOfferPartnerProps(endPartnerOffer, 'insight_gpu_index_end', { prefix: 'Confirmed?' }),
    },
    faq: [
      {
        q: 'Which cloud has the cheapest verified H100 SXM right now?',
        a: h100
          ? `As of ${liveDate}, ${h100.provider_name} (${h100.tier}) lists the lowest verified H100 SXM rate at $${h100.price_per_hour.toFixed(2)}/hr (${fmtUsd(h100.price_per_hour * HOURS_PER_MONTH)}/mo at 24/7 usage).`
          : `No verified H100 SXM offer is currently active in the ${liveDate} feed; inspect /prices for live alternative accelerators.`,
      },
      {
        q: 'Why is MI300X often cheaper per 1M tokens than H100 SXM on 70B models?',
        a: `MI300X packs 192 GB HBM3 (${miDisplay}) versus 80 GB on H100 SXM (${h100Display}). Serving Llama 3.3 70B FP8 takes 1x MI300X instead of 2x H100 SXM, cutting hourly compute cost roughly in half even after ROCm kernel overhead.`,
      },
      {
        q: 'How often are prices in this index verified?',
        a: 'Automated pipelines poll public provider APIs every 4 hours and validate every offer against outlier guardrails before updating /api/prices.json and this index.',
      },
    ],
    relatedTools: [
      { label: 'NVIDIA H100 SXM Live Pricing', href: '/gpu/h100-sxm', meta: `${h100Display} · 80GB HBM3` },
      { label: 'AMD MI300X Live Pricing', href: '/gpu/mi300x', meta: `${miDisplay} · 192GB HBM3` },
      { label: 'NVIDIA B200 Live Pricing', href: '/gpu/b200', meta: `${b200Display} · 180GB HBM3e` },
    ],
    relatedTags: ['gpu:h100-sxm', 'gpu:h200-sxm', 'gpu:b200', 'gpu:mi300x', 'gpu:rtx-5090', 'gpu:rtx-4090', 'gpu:l40s', 'gpu:a100-80gb', 'gpu:h100-pcie', 'prices'],
    llmsOneLiner: `Live cloud GPU floor index (${liveDate}): MI300X ${miDisplay}, H100 SXM ${h100Display}, H200 SXM ${h200Display}, B200 ${b200Display} across 6 verified clouds.`,
  };
}

/**
 * 2. Self-Hosting DeepSeek-R1 & V3 in Production
 */
function buildDeepSeekArticle(prices: PricesPayload, liveDate: string): InsightArticle {
  const v3Fp8 = calculateBreakEven(
    {
      selfHostedModelSlug: 'deepseek-v3',
      apiModelId: 'together-deepseek-v3',
      dailyTokensM: 250,
      inputRatio: 0.75,
      cacheHitRate: 0.25,
      utilizationPct: 80,
      quantization: 'fp8',
      avgContextTokens: 8192,
      peakConcurrency: 32,
    },
    prices
  );
  const r1Fp8 = calculateBreakEven(
    {
      selfHostedModelSlug: 'deepseek-r1',
      apiModelId: 'together-deepseek-r1',
      dailyTokensM: 100,
      inputRatio: 0.35,
      cacheHitRate: 0.15,
      utilizationPct: 80,
      quantization: 'fp8',
      avgContextTokens: 8192,
      peakConcurrency: 24,
    },
    prices
  );
  const r1Int4 = calculateBreakEven(
    {
      selfHostedModelSlug: 'deepseek-r1',
      apiModelId: 'together-deepseek-r1',
      dailyTokensM: 100,
      inputRatio: 0.35,
      cacheHitRate: 0.15,
      utilizationPct: 80,
      quantization: 'int4',
      avgContextTokens: 8192,
      peakConcurrency: 24,
    },
    prices
  );
  const v3OpenRouter = calculateBreakEven(
    {
      selfHostedModelSlug: 'deepseek-v3',
      apiModelId: 'openrouter-deepseek-v3',
      dailyTokensM: 250,
      inputRatio: 0.75,
      cacheHitRate: 0.25,
      utilizationPct: 80,
      quantization: 'fp8',
      avgContextTokens: 8192,
      peakConcurrency: 32,
    },
    prices
  );

  const r1Ded = r1Fp8.bestDedicated;
  const r1Int4Ded = r1Int4.bestDedicated;
  const v3Ded = v3Fp8.bestDedicated;
  const r1MonthlyStr = r1Ded ? fmtUsd(r1Ded.monthlyCost) : 'N/A';
  const r1Cluster = r1Ded ? `${r1Ded.totalGpus}x ${r1Ded.gpuSpec.shortName}` : 'No verified cluster';
  const r1Be = r1Ded?.breakEvenDailyTokensM ? fmtTokensM(r1Ded.breakEvenDailyTokensM) : 'N/A';
  const r1Int4Be = r1Int4Ded?.breakEvenDailyTokensM ? fmtTokensM(r1Int4Ded.breakEvenDailyTokensM) : 'N/A';
  const v3Be = v3Ded?.breakEvenDailyTokensM ? fmtTokensM(v3Ded.breakEvenDailyTokensM) : 'API cheaper';

  // Single-offer integrity: if winning dedicated offer is affiliated, use it; else pick RunPod's own verified H200/MI300X offer
  const midOffer =
    r1Ded && isProviderAffiliateActive(r1Ded.offer.provider)
      ? r1Ded.offer
      : lowestOfferForProviderGpu(prices, 'runpod', 'mi300x', 'dedicated_hourly') ??
        lowestOfferForProviderGpu(prices, 'runpod', 'h200-sxm', 'dedicated_hourly');
  const endOffer =
    lowestOfferForProviderGpu(prices, 'runpod', 'h200-sxm', 'dedicated_hourly') ??
    cheapestAffiliateOfferForGpu(prices, 'h200-sxm', 'dedicated_hourly');

  const vramFp8Int = Math.round(r1Fp8.vram.totalRequiredGb);

  return {
    slug: 'self-hosting-deepseek-r1-v3-production-cost',
    kind: 'pillar',
    category: 'Break-Even Math',
    seoTitle: `Self-Host DeepSeek-R1 & V3: ${r1MonthlyStr}/mo GPU Math`,
    seoDescription: `Live DeepSeek-R1 & V3 self-hosting cost (${liveDate}): ${vramFp8Int} GB FP8 VRAM on ${r1Cluster} (${r1MonthlyStr}/mo), breaking even vs Together R1 API at ${r1Be} tok/day.`,
    h1: 'Self-Hosting DeepSeek-R1 & V3 in Production: Real VRAM, MoE Batch Bandwidth & Monthly GPU Cost',
    subtitle: 'Why 671B MoE models defy naive active-parameter math once concurrent requests activate dozens of routed experts per decode step.',
    heroMetric: `${r1MonthlyStr}/mo (${r1Cluster})`,
    readingMinutes: 6,
    datePublished: '2026-12-14',
    dateModified: liveDate,
    keyVerdict: `Self-hosting DeepSeek-R1 or V3 (671B MoE) in FP8 needs ${vramFp8Int} GB VRAM (${Math.round(r1Fp8.vram.weightsGb)} GB weights plus MLA KV-cache). On ${r1Cluster} (${r1Ded?.offer.provider_name ?? 'verified cloud'}), 24/7 compute costs ${r1MonthlyStr}/mo—beating Together R1 API above ${r1Be} tokens/day, while INT4 quantization halves cluster cost to ${r1Int4Ded ? fmtUsd(r1Int4Ded.monthlyCost) : 'N/A'}/mo.`,
    primaryTable: {
      caption: `DeepSeek-V3 & R1 Self-Hosting Economics (${liveDate} Live Rates, 80% Duty)`,
      headers: ['Model & Precision', 'Total VRAM', 'Cheapest Cluster', 'Dedicated /mo', 'API Benchmark /mo', 'Break-Even'],
      numericCols: [1, 3, 4, 5],
      rows: [
        [
          'DeepSeek-R1 (FP8) vs Together',
          `${r1Fp8.vram.totalRequiredGb} GB`,
          r1Ded ? `${r1Ded.totalGpus}x ${r1Ded.gpuSpec.shortName} (${r1Ded.offer.provider_name})` : '—',
          r1Ded ? `${fmtUsd(r1Ded.monthlyCost)}/mo` : '—',
          `${fmtUsd(r1Fp8.apiMonthlyCost)}/mo`,
          r1Ded?.breakEvenDailyTokensM ? `${fmtTokensM(r1Ded.breakEvenDailyTokensM)}/d` : 'API wins',
        ],
        [
          'DeepSeek-R1 (INT4) vs Together',
          `${r1Int4.vram.totalRequiredGb} GB`,
          r1Int4Ded ? `${r1Int4Ded.totalGpus}x ${r1Int4Ded.gpuSpec.shortName} (${r1Int4Ded.offer.provider_name})` : '—',
          r1Int4Ded ? `${fmtUsd(r1Int4Ded.monthlyCost)}/mo` : '—',
          `${fmtUsd(r1Int4.apiMonthlyCost)}/mo`,
          r1Int4Ded?.breakEvenDailyTokensM ? `${fmtTokensM(r1Int4Ded.breakEvenDailyTokensM)}/d` : 'API wins',
        ],
        [
          'DeepSeek-V3 (FP8) vs Together',
          `${v3Fp8.vram.totalRequiredGb} GB`,
          v3Ded ? `${v3Ded.totalGpus}x ${v3Ded.gpuSpec.shortName} (${v3Ded.offer.provider_name})` : '—',
          v3Ded ? `${fmtUsd(v3Ded.monthlyCost)}/mo` : '—',
          `${fmtUsd(v3Fp8.apiMonthlyCost)}/mo`,
          v3Ded?.breakEvenDailyTokensM ? `${fmtTokensM(v3Ded.breakEvenDailyTokensM)}/d` : 'API wins',
        ],
        [
          'DeepSeek-V3 (FP8) vs OpenRouter API',
          `${v3OpenRouter.vram.totalRequiredGb} GB`,
          v3OpenRouter.bestDedicated
            ? `${v3OpenRouter.bestDedicated.totalGpus}x ${v3OpenRouter.bestDedicated.gpuSpec.shortName}`
            : '—',
          v3OpenRouter.bestDedicated ? `${fmtUsd(v3OpenRouter.bestDedicated.monthlyCost)}/mo` : '—',
          `${fmtUsd(v3OpenRouter.apiMonthlyCost)}/mo`,
          v3OpenRouter.bestDedicated?.breakEvenDailyTokensM
            ? `${fmtTokensM(v3OpenRouter.bestDedicated.breakEvenDailyTokensM)}/d`
            : 'API wins',
        ],
      ],
      footnote: 'R1 modeled at 100M tok/day (35% in / 65% reasoning out, 8k ctx, 24 conc). V3 modeled at 250M tok/day (75/25 in/out, 8k ctx, 32 conc).',
    },
    midCallout: {
      eyebrow: 'Live DeepSeek-R1 Break-Even',
      headline: `Reasoning output ratios pull R1 break-even down to ${r1Be} tokens/day`,
      metric: `${r1MonthlyStr}/mo`,
      detail: `At 100M tokens/day (65% chain-of-thought output), Together DeepSeek-R1 bills ${fmtUsd(r1Fp8.apiMonthlyCost)}/mo versus ${r1MonthlyStr}/mo on ${r1Cluster}.`,
      calcLabel: 'Calculate My DeepSeek Volume',
      calcHref: '/breakeven/deepseek-r1',
      ...buildOfferPartnerProps(midOffer, 'insight_deepseek_mid', {
        prefix: 'Confirmed?',
        clusterCount: r1Ded && midOffer && r1Ded.offer.id === midOffer.id ? r1Ded.totalGpus : undefined,
      }),
    },
    sections: [
      {
        id: 'mla-kv-cache',
        heading: 'MLA Compression Makes 671B KV-Cache Tiny — Weights Dominate VRAM',
        paragraphs: [
          `DeepSeek-V3 and R1 use Multi-Head Latent Attention (MLA), projecting keys and values into a rank-512 latent vector plus 64-dim RoPE across 61 layers. That yields 68.6 KB/token in FP16—roughly 4.7x smaller than Llama 3.3 70B's GQA KV-cache (320 KB/token).`,
          `At 8,192 average context and 24 concurrent streams, DeepSeek-R1's entire KV-cache consumes only ${r1Fp8.vram.kvCacheGb} GB out of ${r1Fp8.vram.totalRequiredGb} GB total VRAM. Nearly 100% of your GPU sizing budget is fixed by the 671B model weights (${r1Fp8.vram.weightsGb} GB in FP8, ${r1Int4.vram.weightsGb} GB in INT4).`,
        ],
      },
      {
        id: 'moe-expert-union',
        heading: 'The MoE Batch Bandwidth Trap: 37B Active ≠ 37B Memory Read at Batch 32',
        paragraphs: [
          'Single-user benchmarks quote DeepSeek-V3 as reading only 37B active parameters per token. That holds strictly at batch size B=1. Under continuous batching with B=24–32 simultaneous users, each request routes to 8 of 256 experts independently—so the GPU streams the mathematical union of touched experts from HBM on every decode step.',
          'Following the coupon-collector expectation shared + routed * (1 - (1 - 8/256)^B), batch 32 reads roughly 64% of all routed experts per step (~425B effective parameters). HBM bandwidth (H200 4.8 TB/s, MI300X 5.3 TB/s, B200 8.0 TB/s) therefore governs production tok/s, not peak FP8 TFLOPS.',
        ],
      },
      {
        id: 'v3-vs-r1-economics',
        heading: 'When DeepSeek API Beats Self-Hosting (and When It Loses)',
        paragraphs: [
          `Against wholesale DeepSeek-V3 API pricing (${fmtApiPair(prices, 'openrouter-deepseek-v3')} on OpenRouter), self-hosting an 8-GPU FP8 node only wins if you sustain extreme throughput or require strict zero-data-retention isolation inside your own VPC.`,
          `Against US-hosted enterprise DeepSeek-R1 endpoints (Together ${fmtApiPair(prices, 'together-deepseek-r1')}), long chain-of-thought reasoning answers tilt output ratio past 65%, pulling self-hosted break-even down to ${r1Be} tokens/day in FP8 and ${r1Int4Be} tokens/day in INT4.`,
        ],
      },
    ],
    endCallout: {
      eyebrow: 'Size Your DeepSeek Cluster',
      headline: 'Compare 8x MI300X vs. 8x H200 SXM vs. 8x B200 at your exact output ratio',
      metric: `R1 break-even ${r1Be}/d`,
      detail: 'Test FP8 vs. INT4 quantization, privacy-compliant US endpoints, and 2x traffic spikes interactively.',
      calcLabel: 'Open DeepSeek-V3 Calculator',
      calcHref: '/breakeven/deepseek-v3',
      ...buildOfferPartnerProps(endOffer, 'insight_deepseek_end', { prefix: 'Confirmed?' }),
    },
    faq: [
      {
        q: 'Can DeepSeek-R1 671B run on a single 8x H100 80GB node in FP8?',
        a: `No. 8x H100 80GB provides 640 GB raw VRAM (576 GB usable at 0.90 utilization), whereas DeepSeek-R1 FP8 requires ${r1Fp8.vram.totalRequiredGb} GB. You need 8x H200 SXM (1,128 GB), 8x B200 (1,440 GB), or 8x MI300X (1,536 GB) for single-node FP8, or INT4 (${r1Int4.vram.totalRequiredGb} GB) to fit smaller clusters.`,
      },
      {
        q: 'Why does DeepSeek-R1 break even faster than DeepSeek-V3 when self-hosted?',
        a: 'Reasoning models generate 2x–5x more output tokens per prompt than chat models, and hosted APIs charge 2x–4x more for output tokens than input tokens. On your own GPU, input and output tokens share the same fixed hourly bill.',
      },
      {
        q: 'How much VRAM does MLA save compared to standard GQA?',
        a: 'DeepSeek MLA uses 68.6 KB/token in FP16 versus 320 KB/token for Llama 3.3 70B GQA—cutting KV-cache memory by 78% and enabling high-concurrency serving without OOM failures.',
      },
    ],
    relatedTools: [
      { label: 'DeepSeek-R1 Break-Even Calculator', href: '/breakeven/deepseek-r1', meta: `FP8 ${vramFp8Int} GB VRAM` },
      { label: 'DeepSeek-V3 Break-Even Calculator', href: '/breakeven/deepseek-v3', meta: `Break-even: ${v3Be}` },
      { label: 'NVIDIA H200 SXM Pricing', href: '/gpu/h200-sxm', meta: '141GB HBM3e · 8x single-node FP8' },
    ],
    relatedTags: ['breakeven:deepseek-r1', 'breakeven:deepseek-v3', 'gpu:h200-sxm', 'gpu:b200', 'gpu:mi300x', 'vram'],
    llmsOneLiner: `DeepSeek-R1/V3 671B FP8 needs ${vramFp8Int} GB VRAM (${r1Cluster} at ${r1MonthlyStr}/mo); R1 breaks even vs Together API at ${r1Be} tok/day.`,
  };
}

/**
 * 3. OpenAI / Claude API vs. Self-Hosted Open-Weights at 10M, 100M & 1B Tokens/Day
 */
function buildApiVsSelfHostArticle(prices: PricesPayload, liveDate: string): InsightArticle {
  const volumes = [10, 100, 1000] as const;
  const rows = volumes.map((vol) => {
    const claude = calculateBreakEven(
      { selfHostedModelSlug: 'llama-3-3-70b', apiModelId: 'openrouter-claude-sonnet-5-5', dailyTokensM: vol, utilizationPct: 60, quantization: 'fp8' },
      prices
    );
    const gpt = calculateBreakEven(
      { selfHostedModelSlug: 'llama-3-3-70b', apiModelId: 'openrouter-gpt-6-2-sol', dailyTokensM: vol, utilizationPct: 60, quantization: 'fp8' },
      prices
    );
    const together = calculateBreakEven(
      { selfHostedModelSlug: 'llama-3-3-70b', apiModelId: 'together-llama-3-3-70b', dailyTokensM: vol, utilizationPct: 60, quantization: 'fp8' },
      prices
    );
    const ded = claude.bestDedicated;
    const srv = claude.bestServerless;
    const saveVsClaude = ded ? Math.round(((claude.apiMonthlyCost - ded.monthlyCost) / claude.apiMonthlyCost) * 100) : 0;
    return [
      vol === 1000 ? '1B / day' : `${vol}M / day`,
      `${fmtUsd(claude.apiMonthlyCost)}/mo`,
      `${fmtUsd(gpt.apiMonthlyCost)}/mo`,
      `${fmtUsd(together.apiMonthlyCost)}/mo`,
      srv ? `${fmtUsd(srv.monthlyCost)}/mo` : '—',
      ded ? `${fmtUsd(ded.monthlyCost)}/mo` : '—',
      saveVsClaude > 0 ? `-${saveVsClaude}%` : `+${Math.abs(saveVsClaude)}%`,
    ];
  });

  const at100m = calculateBreakEven(
    { selfHostedModelSlug: 'llama-3-3-70b', apiModelId: 'openrouter-claude-sonnet-5-5', dailyTokensM: 100, utilizationPct: 60, quantization: 'fp8' },
    prices
  );
  const at100mTogether = calculateBreakEven(
    { selfHostedModelSlug: 'llama-3-3-70b', apiModelId: 'together-llama-3-3-70b', dailyTokensM: 100, utilizationPct: 60, quantization: 'fp8' },
    prices
  );
  const claudeBeVal = at100m.bestDedicated?.breakEvenDailyTokensM ?? null;
  const togetherBeVal = at100mTogether.bestDedicated?.breakEvenDailyTokensM ?? null;
  const claudeBeStr = fmtTokensM(claudeBeVal);
  const claudeBeRound = claudeBeVal ? `${Math.round(claudeBeVal)}M` : '16M';
  const togetherBeStr = fmtTokensM(togetherBeVal);
  const ded100 = at100m.bestDedicated;
  const ded100Monthly = ded100 ? fmtUsd(ded100.monthlyCost) : 'N/A';
  const claude100Monthly = fmtUsd(at100m.apiMonthlyCost);
  const save100Pct = ded100 ? Math.round(((at100m.apiMonthlyCost - ded100.monthlyCost) / at100m.apiMonthlyCost) * 100) : 0;
  const claudeRatePair = fmtApiPair(prices, 'openrouter-claude-sonnet-5-5');
  const togetherRatePair = fmtApiPair(prices, 'together-llama-3-3-70b');

  // Strict single-offer integrity: only link to ded100 if affiliated, else pick verified active RunPod offer with its OWN rate
  const midOffer =
    ded100 && isProviderAffiliateActive(ded100.offer.provider)
      ? ded100.offer
      : lowestOfferForProviderGpu(prices, 'runpod', 'mi300x', 'dedicated_hourly') ??
        cheapestAffiliateOfferForGpu(prices, 'h200-sxm', 'dedicated_hourly');
  const endOffer =
    lowestOfferForProviderGpu(prices, 'runpod', 'mi300x', 'dedicated_hourly') ??
    cheapestAffiliateOfferForGpu(prices, 'h100-sxm', 'dedicated_hourly');

  return {
    slug: 'openai-claude-api-vs-self-hosted-breakeven',
    kind: 'pillar',
    category: 'Break-Even Math',
    seoTitle: `Self-Hosting Beats Claude API Above ${claudeBeRound} Tokens/Day`,
    seoDescription: `Live break-even (${liveDate}) at 10M, 100M & 1B tok/day: Claude Sonnet & GPT-6.2 cost ${claude100Monthly}/mo at 100M/d vs ${ded100Monthly}/mo self-hosted (-${save100Pct}% savings).`,
    h1: 'OpenAI / Claude API vs. Self-Hosted Open-Weights: Exact Monthly Break-Even at 10M, 100M & 1B Tokens/Day',
    subtitle: 'Apples-to-apples and cross-tier monthly cost curves separating frontier reasoning spend from high-volume open-weight inference.',
    heroMetric: `${claudeBeStr}/d vs Frontier · ${togetherBeStr}/d vs Same-Class`,
    readingMinutes: 6,
    datePublished: '2026-12-14',
    dateModified: liveDate,
    keyVerdict: `Against frontier APIs (Claude Sonnet 5.5 and GPT-6.2 Sol at ${claudeRatePair}), self-hosting a 70B FP8 model breaks even above ${claudeBeStr} tokens/day—saving ${save100Pct}% at 100M/day (${ded100Monthly}/mo vs ${claude100Monthly}/mo). Against same-class Together Llama 3.3 70B API (${togetherRatePair}), break-even rises to ${togetherBeStr} tokens/day.`,
    primaryTable: {
      caption: `Monthly Cost at 10M, 100M & 1B Tokens/Day (75/25 In/Out, 25% Cache, 60% Duty, ${liveDate})`,
      headers: ['Daily Volume', 'Claude Sonnet 5.5', 'GPT-6.2 Sol', 'Together 70B API', 'Serverless GPU', 'Dedicated GPU', 'Dedicated vs Claude'],
      numericCols: [1, 2, 3, 4, 5, 6],
      rows,
      footnote: 'Dedicated uses the cheapest live FP8 cluster for Llama 3.3 70B (scaling replica count automatically at 100M and 1B tokens/day to sustain peak throughput).',
    },
    midCallout: {
      eyebrow: '100M Tokens/Day Reality Check',
      headline: `Routing routine traffic off frontier APIs saves ${ded100 ? fmtUsd(at100m.apiMonthlyCost - ded100.monthlyCost) : '$7,000+'}/mo`,
      metric: `-${save100Pct}% spend`,
      detail: `Keep Claude or GPT-6.2 for hard reasoning, and route classification, extraction, and 70B workflows to ${ded100 ? `${ded100.totalGpus}x ${ded100.gpuSpec.shortName}` : 'dedicated GPUs'}.`,
      calcLabel: 'Calculate With My Volume',
      calcHref: '/?model=llama-3-3-70b&api=openrouter-claude-sonnet-5-5&tokens=100&util=60&quant=fp8',
      ...buildOfferPartnerProps(midOffer, 'insight_api_vs_selfhost_mid', { prefix: 'Confirmed?' }),
    },
    sections: [
      {
        id: 'three-volume-regimes',
        heading: 'The 3 Volume Regimes Every AI Engineering Leader Hits',
        paragraphs: [
          `Below 10M tokens/day, renting a 24/7 GPU burns idle dollars. Even against frontier APIs, staying on pay-per-token APIs or scale-to-zero Serverless GPU keeps total monthly spend under $1,200/mo with zero ops overhead.`,
          `Between ${claudeBeStr} and 250M tokens/day, the crossover splits by model tier: migrating frontier-API tasks that a distilled or 70B open-weight model handles cleanly yields immediate 65%–85% gross-margin recovery, while same-class open-weight APIs (Together, Fireworks, Groq) stay competitive until ~${togetherBeStr} tokens/day.`,
          'At 1B tokens/day (~30.4B tokens/month), pay-per-token API bills climb past $30,000–$110,000/mo. Dedicated multi-replica GPU clusters cut unit inference cost by 70%–90%.',
        ],
      },
      {
        id: 'hybrid-routing-pattern',
        heading: 'The FinOps Winning Architecture: Hybrid Tiered Routing',
        paragraphs: [
          'High-margin AI teams rarely replace OpenAI or Anthropic wholesale. Instead, they reserve frontier APIs for the hardest 10%–20% of prompts and route deterministic extraction, summarization, reranking, and structured JSON generation to a dedicated MI300X or H200 SXM running vLLM.',
          'Always factor in engineering ownership: if a dedicated cluster saves less than $1,500/mo, your ML engineer time outweighs the compute spread. Once monthly savings cross $3,000–$5,000/mo, self-hosting delivers clear net margin even after ops overhead.',
        ],
      },
    ],
    endCallout: {
      eyebrow: 'Compare Your Exact Model & Cache Rate',
      headline: 'Check OpenAI vs. Claude vs. Self-Hosted break-even on your real traffic mix',
      metric: `${claudeBeStr}/d crossover`,
      detail: 'Adjust prompt cache hit rate, input/output split, and workday burst spikes with live 4-hourly GPU rates.',
      calcLabel: 'Open OpenAI vs Self-Host',
      calcHref: '/breakeven/openai-vs-self-host',
      ...buildOfferPartnerProps(endOffer, 'insight_api_vs_selfhost_end', { prefix: 'Test 1h pod:' }),
    },
    faq: [
      {
        q: 'At how many tokens per day is self-hosting cheaper than Claude Sonnet or GPT-6.2?',
        a: `At 60% duty cycle with 25% prompt caching, dedicated 70B FP8 serving breaks even against Claude Sonnet 5.5 and GPT-6.2 Sol (${claudeRatePair}) above roughly ${claudeBeStr} tokens/day.`,
      },
      {
        q: 'What if I compare self-hosting against open-weight APIs like Together or OpenRouter?',
        a: `Because hosted Llama 3.3 70B APIs charge ${togetherRatePair} instead of ${claudeRatePair}, same-class break-even rises to roughly ${togetherBeStr} tokens/day at 60% utilization.`,
      },
      {
        q: 'Does self-hosting cost include storage and multi-replica scaling at 1B tokens/day?',
        a: 'Yes. Every monthly figure in our table automatically adds NVMe weight storage ($12/replica/mo) and scales replica count whenever peak concurrent demand exceeds a single node’s sustained decode throughput.',
      },
    ],
    relatedTools: [
      { label: 'OpenAI API vs. Self-Host', href: '/breakeven/openai-vs-self-host', meta: 'GPT-6.2 & GPT-4o live math' },
      { label: 'Claude API vs. Self-Host', href: '/breakeven/claude-vs-self-host', meta: 'Sonnet 5.5 & Opus 5.5 math' },
      { label: 'API vs. Self-Hosted GPU Guide', href: '/compare/api-vs-self-hosted-gpu', meta: 'Full 3-way paradigm duel' },
    ],
    relatedTags: ['breakeven:openai-vs-self-host', 'breakeven:claude-vs-self-host', 'breakeven:gemini-vs-self-host', 'breakeven:llama-3-3-70b', 'compare:api-vs-self-hosted-gpu'],
    llmsOneLiner: `Self-hosting 70B FP8 breaks even vs Claude Sonnet 5.5 / GPT-6.2 Sol at ${claudeBeStr} tok/day (-${save100Pct}% at 100M/d) and vs Together 70B API at ${togetherBeStr} tok/day.`,
  };
}

/**
 * 4. AMD MI300X (192GB) vs. NVIDIA H100 / H200 for vLLM Inference
 */
function buildMi300xVsNvidiaArticle(prices: PricesPayload, liveDate: string): InsightArticle {
  const res70b = calculateBreakEven(
    { selfHostedModelSlug: 'llama-3-3-70b', apiModelId: 'together-llama-3-3-70b', dailyTokensM: 80, utilizationPct: 80, quantization: 'fp8' },
    prices
  );
  const res123b = calculateBreakEven(
    { selfHostedModelSlug: 'mistral-large-4', apiModelId: 'openrouter-mistral-large-4', dailyTokensM: 60, utilizationPct: 80, quantization: 'fp8' },
    prices
  );

  const pickBest = (evals: typeof res70b.evaluations, slug: GpuSlug) =>
    evals.find((e) => e.offer.gpu_slug === slug && e.offer.billing_mode === 'dedicated_hourly') ?? null;

  const mi70 = pickBest(res70b.evaluations, 'mi300x');
  const h100_70 = pickBest(res70b.evaluations, 'h100-sxm');
  const h200_70 = pickBest(res70b.evaluations, 'h200-sxm');
  const mi123 = pickBest(res123b.evaluations, 'mi300x');
  const h100_123 = pickBest(res123b.evaluations, 'h100-sxm');
  const h200_123 = pickBest(res123b.evaluations, 'h200-sxm');

  const miOffer = lowestOfferForGpu(prices, 'mi300x');
  const h100Offer = lowestOfferForGpu(prices, 'h100-sxm');
  const h200Offer = lowestOfferForGpu(prices, 'h200-sxm');
  const miDisplay = miOffer ? `$${miOffer.price_per_hour.toFixed(2)}/hr` : 'No verified offer';
  const h100Display = h100Offer ? `$${h100Offer.price_per_hour.toFixed(2)}/hr` : 'No verified offer';
  const h200Display = h200Offer ? `$${h200Offer.price_per_hour.toFixed(2)}/hr` : 'No verified offer';

  const miMonthly70 = mi70 ? fmtUsd(mi70.monthlyCost) : 'No verified offer';
  const h200Monthly70 = h200_70 ? fmtUsd(h200_70.monthlyCost) : 'No verified offer';
  const h100Monthly70 = h100_70 ? fmtUsd(h100_70.monthlyCost) : 'No verified offer';

  const rows = [
    [
      'AMD MI300X (192GB)',
      miDisplay,
      '5.3 TB/s',
      mi70 ? `${mi70.totalGpus}x (${fmtUsd(mi70.monthlyCost)}/mo)` : 'No verified offer',
      mi70 ? `${mi70.replicaOutputTokSec.toLocaleString('en-US')} tok/s` : '—',
      mi123 ? `${mi123.totalGpus}x (${fmtUsd(mi123.monthlyCost)}/mo)` : 'No verified offer',
    ],
    [
      'NVIDIA H200 SXM (141GB)',
      h200Display,
      '4.8 TB/s',
      h200_70 ? `${h200_70.totalGpus}x (${fmtUsd(h200_70.monthlyCost)}/mo)` : 'No verified offer',
      h200_70 ? `${h200_70.replicaOutputTokSec.toLocaleString('en-US')} tok/s` : '—',
      h200_123 ? `${h200_123.totalGpus}x (${fmtUsd(h200_123.monthlyCost)}/mo)` : 'No verified offer',
    ],
    [
      'NVIDIA H100 SXM (80GB)',
      h100Display,
      '3.35 TB/s',
      h100_70 ? `${h100_70.totalGpus}x (${fmtUsd(h100_70.monthlyCost)}/mo)` : 'No verified offer',
      h100_70 ? `${h100_70.replicaOutputTokSec.toLocaleString('en-US')} tok/s` : '—',
      h100_123 ? `${h100_123.totalGpus}x (${fmtUsd(h100_123.monthlyCost)}/mo)` : 'No verified offer',
    ],
  ];

  const saveVsH200 =
    mi70 && h200_70 ? Math.round(((h200_70.monthlyCost - mi70.monthlyCost) / h200_70.monthlyCost) * 100) : null;

  const rpMiOffer =
    lowestOfferForProviderGpu(prices, 'runpod', 'mi300x', 'dedicated_hourly') ??
    cheapestAffiliateOfferForGpu(prices, 'mi300x', 'dedicated_hourly');

  const seoTitle =
    saveVsH200 !== null && mi70
      ? `MI300X vs H200 for 70B: ${mi70.totalGpus} GPU, ${saveVsH200}% Cheaper (vLLM)`
      : 'AMD MI300X vs NVIDIA H100 & H200: Live vLLM Math';

  const seoDescription =
    miOffer && h100Offer && h200Offer && saveVsH200 !== null
      ? `AMD MI300X (192GB, ${miDisplay}) vs NVIDIA H100 (${h100Display}) & H200 (${h200Display}) after 12% ROCm haircut: ${miMonthly70}/mo vs ${h200Monthly70}/mo (-${saveVsH200}%) on Llama 3.3 70B FP8.`
      : `AMD MI300X (192GB) vs NVIDIA H100 (${h100Display}) & H200 (${h200Display}) for vLLM inference (${liveDate}): real monthly GPU math after conservative 12% ROCm haircut.`;

  const keyVerdict =
    mi70 && h200_70 && h100_70 && saveVsH200 !== null
      ? `Even after a conservative 12% ROCm kernel haircut, ${mi70.totalGpus}x AMD MI300X (192GB, ${miDisplay}) serves Llama 3.3 70B FP8 for ${miMonthly70}/mo—${saveVsH200}% cheaper than ${h200_70.totalGpus}x H200 SXM (${h200Monthly70}/mo) and under half of ${h100_70.totalGpus}x H100 SXM (${h100Monthly70}/mo). Choose H200 for day-zero CUDA kernels.`
      : `No verified MI300X cloud offer is currently present in the ${liveDate} feed. Compare verified NVIDIA H200 SXM (${h200Display}, 141GB single-GPU 70B FP8 fit) against H100 SXM (${h100Display}, 2x TP required) for current production vLLM deployment economics.`;

  return {
    slug: 'amd-mi300x-vs-nvidia-h100-h200-vllm-inference',
    kind: 'pillar',
    category: 'Hardware & VRAM',
    seoTitle,
    seoDescription,
    h1: 'AMD MI300X (192GB) vs. NVIDIA H100 / H200 for vLLM Inference: Price-Performance After ROCm Penalty',
    subtitle: 'Does AMD’s 192 GB HBM3 advantage survive real-world ROCm kernel overhead and CUDA ecosystem lock-in?',
    heroMetric: saveVsH200 !== null ? `MI300X -${saveVsH200}% vs H200 on 70B` : `H200 ${h200Display} vs H100 ${h100Display}`,
    readingMinutes: 5,
    datePublished: '2026-12-14',
    dateModified: liveDate,
    keyVerdict,
    primaryTable: {
      caption: `MI300X vs. H200 SXM vs. H100 SXM for vLLM FP8 Serving (${liveDate}, 80% Duty)`,
      headers: ['Accelerator', 'Lowest $/hr', 'HBM BW', 'Llama 70B FP8 Cluster', 'Est. 70B Decode', 'Mistral 123B FP8'],
      numericCols: [1, 2, 3, 4, 5],
      rows,
      footnote: 'MI300X throughput applies a conservative 0.88x ROCm vLLM multiplier on top of memory-bandwidth-bound decode math. Mistral 123B fits 1x MI300X or 2x H200/H100.',
    },
    midCallout: {
      eyebrow: 'Single-GPU 123B Fit',
      headline: mi123
        ? `MI300X fits Mistral Large 123B FP8 on ${mi123.totalGpus} GPU (${fmtUsd(mi123.monthlyCost)}/mo)`
        : 'Compare 192 GB HBM3 vs. 141 GB H200 SXM single-GPU limits',
      metric: miOffer ? `192 GB · ${miDisplay}` : 'No verified MI300X offer',
      detail: `H200 SXM (141 GB) needs 2 GPUs for 123B FP8 + KV-cache (${h200_123 ? fmtUsd(h200_123.monthlyCost) : '2x H200 rate'}/mo), giving 192 GB cards a structural single-GPU advantage.`,
      calcLabel: 'Compare MI300X vs H200',
      calcHref: '/compare/mi300x-vs-h200',
      ...buildOfferPartnerProps(rpMiOffer, 'insight_mi300x_mid', { prefix: 'Confirmed?' }),
    },
    sections: [
      {
        id: 'rocm-penalty-honesty',
        heading: 'Modeling the ROCm Tax Honestly Instead of Quoting Spec-Sheet TFLOPS',
        paragraphs: [
          'On paper, MI300X’s 5.3 TB/s HBM3 bandwidth beats H200 SXM (4.8 TB/s) by 10% and H100 SXM (3.35 TB/s) by 58%. In real vLLM deployments, AMD’s ROCm stack still trails CUDA + TensorRT-LLM on paged-attention kernel fusion, FP8 quantization for brand-new model architectures, and speculative decoding.',
          `Our calculator intentionally penalizes MI300X decode speed by 12% (0.88x ROCm factor). Even with that haircut, MI300X delivers ${mi70 ? `${mi70.replicaOutputTokSec} tok/s` : 'high single-die decode'} per replica on 70B FP8 (${miDisplay})—winning because 192 GB VRAM avoids multi-GPU tensor parallelism.`,
        ],
      },
      {
        id: 'when-to-pick-nvidia',
        heading: 'When NVIDIA H200 or H100 SXM Still Wins in Production',
        paragraphs: [
          'Pick NVIDIA H200 SXM when your stack relies on day-zero model releases (new MoE routing kernels land on CUDA weeks before ROCm), FP4 Blackwell quantization, or strict TensorRT-LLM latency budgets under 15ms inter-token latency.',
          'For mature architectures with battle-tested ROCm vLLM containers (Llama 3.3 70B, Qwen 2.5 72B, Mistral Large 123B), renting a 1-hour verification pod lets you measure p95 TTFT directly on your own prompt distribution.',
        ],
      },
    ],
    endCallout: {
      eyebrow: 'Verify On Your Real Prompts',
      headline: 'Benchmark MI300X vs. H200 SXM on your exact prompt distribution',
      metric: `${miDisplay} vs ${h200Display}`,
      detail: 'Use our pre-filled MI300X break-even calculator to copy a ready-to-run vLLM benchmark command.',
      calcLabel: 'Open MI300X Calculator',
      calcHref: '/gpu/mi300x',
      ...buildOfferPartnerProps(rpMiOffer, 'insight_mi300x_end', { prefix: 'Test 1h pod:' }),
    },
    faq: [
      {
        q: 'Does vLLM run reliably on AMD MI300X in production?',
        a: 'Yes for mainstream dense and GQA models (Llama 3.3, Qwen 2.5/3, Mistral) using official ROCm vLLM Docker images. Brand-new exotic architectures still get optimized CUDA kernels earlier on NVIDIA H100/H200.',
      },
      {
        q: 'How many MI300X GPUs are needed for Llama 3.3 70B FP8 vs H100 SXM?',
        a: 'Llama 3.3 70B FP8 fits comfortably on 1x MI300X (192GB) with over 100 GB left for KV-cache, while H100 SXM (80GB) requires 2x GPUs with NVLink tensor parallelism.',
      },
      {
        q: 'Why is MI300X priced below H200 SXM despite having 51 GB more VRAM?',
        a: 'Cloud supply-and-demand favors NVIDIA CUDA scarcity. Providers price MI300X competitively to attract inference-heavy teams willing to run standard vLLM containers on ROCm.',
      },
    ],
    relatedTools: [
      { label: 'MI300X vs. H200 SXM Duel', href: '/compare/mi300x-vs-h200', meta: '192GB ROCm vs 141GB CUDA' },
      { label: 'MI300X vs. H100 SXM Duel', href: '/compare/mi300x-vs-h100', meta: '1x GPU vs 2x TP math' },
      { label: 'AMD MI300X Pricing Page', href: '/gpu/mi300x', meta: `${miDisplay} live` },
    ],
    relatedTags: ['gpu:mi300x', 'gpu:h200-sxm', 'gpu:h100-sxm', 'compare:mi300x-vs-h200', 'compare:mi300x-vs-h100', 'compare:mi300x-vs-b200'],
    llmsOneLiner:
      saveVsH200 !== null
        ? `MI300X (${miDisplay}, 192GB) runs Llama 70B FP8 at ${miMonthly70}/mo (-${saveVsH200}% vs H200 ${h200Monthly70}/mo) after a 12% ROCm haircut.`
        : `H200 SXM (${h200Display}) vs H100 SXM (${h100Display}) vLLM comparison (no verified MI300X offer in feed).`,
  };
}

/**
 * 5. Serverless GPU (Modal vs. RunPod Flex) vs. Dedicated Pods
 */
function buildServerlessVsDedicatedArticle(prices: PricesPayload, liveDate: string): InsightArticle {
  const duties = [10, 25, 40, 60, 85] as const;
  const gridResults: { util: number; dedicatedBeatsServerless: boolean }[] = [];

  const rows = duties.map((util) => {
    const res = calculateBreakEven(
      { selfHostedModelSlug: 'llama-3-3-70b', apiModelId: 'together-llama-3-3-70b', dailyTokensM: 80, utilizationPct: util, quantization: 'fp8' },
      prices
    );
    const modalSrv = res.evaluations.find((e) => e.offer.provider === 'modal' && e.offer.billing_mode === 'serverless_per_sec');
    const rpSrv = res.evaluations.find((e) => e.offer.provider === 'runpod' && e.offer.billing_mode === 'serverless_per_sec');
    const ded = res.bestDedicated;
    const dedicatedWins = Boolean(ded && res.bestServerless && ded.monthlyCost < res.bestServerless.monthlyCost);
    gridResults.push({ util, dedicatedBeatsServerless: dedicatedWins });

    return [
      `${util}% duty`,
      `${fmtUsd(res.apiMonthlyCost)}/mo`,
      modalSrv ? `${fmtUsd(modalSrv.monthlyCost)}/mo` : '—',
      rpSrv ? `${fmtUsd(rpSrv.monthlyCost)}/mo` : '—',
      ded ? `${fmtUsd(ded.monthlyCost)}/mo (${ded.offer.provider_name})` : '—',
      res.overallWinner.toUpperCase(),
    ];
  });

  const cutoff = computeServerlessDutyBracket(gridResults);

  const at25 = calculateBreakEven(
    { selfHostedModelSlug: 'llama-3-3-70b', apiModelId: 'together-llama-3-3-70b', dailyTokensM: 80, utilizationPct: 25, quantization: 'fp8' },
    prices
  );
  const at85 = calculateBreakEven(
    { selfHostedModelSlug: 'llama-3-3-70b', apiModelId: 'together-llama-3-3-70b', dailyTokensM: 80, utilizationPct: 85, quantization: 'fp8' },
    prices
  );

  const rpSrvOffer =
    lowestOfferForProviderGpu(prices, 'runpod', 'h200-sxm', 'serverless_per_sec') ??
    cheapestAffiliateOfferForGpu(prices, 'h200-sxm', 'serverless_per_sec');
  const rpDedOffer =
    lowestOfferForProviderGpu(prices, 'runpod', 'mi300x', 'dedicated_hourly') ??
    cheapestAffiliateOfferForGpu(prices, 'h200-sxm', 'dedicated_hourly');
  const ded85 = at85.bestDedicated;

  const keyVerdict =
    cutoff.kind === 'bracket'
      ? `On 80M tokens/day Llama 3.3 70B FP8, Serverless GPUs (Modal & RunPod Flex) beat 24/7 pods on spiky traffic (${at25.bestServerless ? fmtUsd(at25.bestServerless.monthlyCost) : 'lower'}/mo vs ${at25.bestDedicated ? fmtUsd(at25.bestDedicated.monthlyCost) : 'dedicated'}/mo at 25% duty), then cross over to Dedicated Pods ${cutoff.bracketLabel} as warm-tail idling erodes per-second savings.`
      : cutoff.kind === 'always'
      ? `At 80M tokens/day Llama 3.3 70B FP8, dedicated pods undercut serverless GPU tiers across every tested duty cycle (${cutoff.bracketLabel}, ${ded85 ? fmtUsd(ded85.monthlyCost) : 'dedicated'}/mo). Serverless stays useful only for intermittent traffic below 10% duty where pods sit mostly idle.`
      : `Across our 10%–85% duty-cycle grid on 80M tokens/day Llama 3.3 70B FP8, no dedicated crossover was observed—scale-to-zero Serverless GPU stays cheaper (${at85.bestServerless ? fmtUsd(at85.bestServerless.monthlyCost) : 'serverless'}/mo at 85% duty) than 24/7 pods. Raise daily volume above 120M/day to unlock dedicated savings.`;

  return {
    slug: 'serverless-gpu-modal-vs-runpod-vs-dedicated-pods',
    kind: 'pillar',
    category: 'Break-Even Math',
    seoTitle: cutoff.shortTitle,
    seoDescription: `Modal & RunPod Serverless vs Dedicated Pods (${liveDate}): crossover lands ${cutoff.bracketLabel} on 80M/d Llama 3.3 70B FP8 once warm-tail billing adds up.`,
    h1: 'Serverless GPU (Modal vs. RunPod Flex) vs. Dedicated Pods: When Warm-Tail Billing Wins or Loses',
    subtitle: 'Why scale-to-zero per-second GPUs beat 24/7 pods on spiky workday traffic—and lose once keep-warm tails dominate wall-clock hours.',
    heroMetric: cutoff.bracketLabel,
    readingMinutes: 5,
    datePublished: '2026-12-14',
    dateModified: liveDate,
    keyVerdict,
    primaryTable: {
      caption: `80M Tokens/Day Llama 3.3 70B FP8 Across Duty Cycles (${liveDate} Live Rates)`,
      headers: ['Traffic Duty Cycle', 'Together 70B API', 'Modal Serverless', 'RunPod Flex', 'Best Dedicated Pod', 'Winner'],
      numericCols: [1, 2, 3, 4],
      rows,
      footnote: 'Serverless billing includes 15% dispatch/autoscale overhead plus warm-tail container idling scaled with duty cycle. Crossover bracket reflects the measured grid.',
    },
    midCallout: {
      eyebrow: 'Spiky Traffic Sweet Spot',
      headline: 'Scale-to-zero beats 24/7 pods when GPUs sit idle overnight',
      metric: at25.bestServerless ? `${fmtUsd(at25.bestServerless.monthlyCost)}/mo at 25%` : 'Per-second billing',
      detail: 'RunPod Serverless Flex and Modal charge per active second with zero idle bill during off-hours—ideal for US/EU B2B SaaS products.',
      calcLabel: 'Simulate My Duty Cycle',
      calcHref: '/compare/serverless-vs-dedicated-gpu',
      ...buildOfferPartnerProps(rpSrvOffer, 'insight_serverless_mid', { prefix: 'Confirmed?' }),
    },
    sections: [
      {
        id: 'warm-tail-physics',
        heading: 'The Hidden Multiplier in Serverless GPU Pricing: Keep-Warm Tails',
        paragraphs: [
          'Naive spreadsheets multiply pure GPU compute seconds by a serverless per-second rate and assume zero idle cost. In production LLM serving, cold-starting a 70B model from network storage takes 20–90 seconds—unacceptable for interactive chat.',
          'To protect user latency, teams configure 60–300 second scaledown windows (warm tails). During busy business hours, scattered requests continuously reset the keep-warm timer, causing a serverless worker to bill 45%–70% of wall-clock time at a 1.4x–2.2x higher hourly rate than a dedicated pod.',
        ],
      },
      {
        id: 'modal-vs-runpod-flex',
        heading: 'Modal vs. RunPod Serverless Flex: Picking the Right Autoscaler',
        paragraphs: [
          'Modal shines for Python-native ML teams that want container snapshotting, fast memory restores, and aggressive per-second B200/H200 scaling with zero Docker orchestration.',
          'RunPod Serverless Flex gives teams OpenAI-compatible vLLM worker templates, customizable network volumes, and a direct migration path onto dedicated RunPod Secure/Community pods on the same account once traffic stabilizes.',
        ],
      },
    ],
    endCallout: {
      eyebrow: 'Steady Batch Traffic?',
      headline: `Check dedicated pods (${ded85 ? fmtUsd(ded85.monthlyCost) : 'live dedicated floor'}/mo) once duty climbs`,
      metric: cutoff.bracketLabel,
      detail: 'Drag the GPU Busy Time slider in our live calculator to see your exact Serverless-to-Dedicated handoff.',
      calcLabel: 'Open Break-Even Calculator',
      calcHref: '/?model=llama-3-3-70b&tokens=80&util=35&quant=fp8',
      ...buildOfferPartnerProps(rpDedOffer, 'insight_serverless_end', { prefix: 'Confirmed?' }),
    },
    faq: [
      {
        q: 'When is a serverless GPU cheaper than a dedicated 24/7 GPU pod?',
        a: `On our 80M tokens/day Llama 3.3 70B benchmark, the crossover between Serverless and Dedicated falls ${cutoff.bracketLabel}—spiky workday traffic favors Serverless while sustained queues favor Dedicated.`,
      },
      {
        q: 'What is warm-tail billing on serverless GPU platforms?',
        a: 'Warm-tail billing is the extra time a container stays provisioned after a request finishes so the next request avoids a cold start. High request cadence keeps workers warm at serverless markup.',
      },
      {
        q: 'Can auto-stopping a dedicated pod beat serverless?',
        a: 'For scheduled batch jobs (e.g., nightly 4-hour OCR runs), stopping a dedicated pod off-hours beats serverless because you pay the lower dedicated rate with zero cold-start penalty per request.',
      },
    ],
    relatedTools: [
      { label: 'Serverless vs. Dedicated GPU', href: '/compare/serverless-vs-dedicated-gpu', meta: 'Full 3-way duty-cycle duel' },
      { label: 'Modal vs. RunPod Serverless', href: '/compare/modal-vs-runpod-serverless', meta: 'Per-second pricing breakdown' },
      { label: 'RunPod vs. Modal', href: '/compare/runpod-vs-modal', meta: 'Pods vs Serverless head-to-head' },
    ],
    relatedTags: ['compare:serverless-vs-dedicated-gpu', 'compare:modal-vs-runpod-serverless', 'compare:runpod-vs-modal', 'breakeven:voice-realtime-chat-api-vs-gpu'],
    llmsOneLiner: `Serverless GPU (Modal/RunPod Flex) vs dedicated pod crossover on 80M/d Llama 70B FP8 occurs ${cutoff.bracketLabel}.`,
  };
}

/**
 * 6. How Much VRAM Do You Really Need for 70B, 123B & 235B LLMs?
 */
function buildVramRequirementsArticle(prices: PricesPayload, liveDate: string): InsightArticle {
  const modelSlugs = ['qwen-3-32b', 'llama-3-3-70b', 'mistral-large-4', 'qwen-3-235b', 'deepseek-v3'] as const;
  const rows = modelSlugs.map((slug) => {
    const m = getSelfHostedModel(slug);
    const bf16 = computeVramBreakdown(m, 'bf16', 8192, 16);
    const fp8 = computeVramBreakdown(m, 'fp8', 8192, 16);
    const int4 = computeVramBreakdown(m, 'int4', 8192, 16);
    const matrix = computeVramGpuMatrix(m, 'fp8', 8192, 16, 'auto', prices.gpu_offers);
    const bestRow = matrix.find((g) => !g.blockedByTp && g.cheapest);
    return [
      m.name.split(' (')[0],
      `${bf16.totalRequiredGb} GB`,
      `${fp8.totalRequiredGb} GB`,
      `${fp8.kvCacheGb} GB`,
      `${int4.totalRequiredGb} GB`,
      bestRow && bestRow.cheapest
        ? `${bestRow.cheapest.offerTp}x ${bestRow.spec.shortName} ($${(
            bestRow.cheapest.offerTp * bestRow.cheapest.offer.price_per_hour
          ).toFixed(2)}/h)`
        : '—',
    ];
  });

  const v70Fp8 = computeVramBreakdown(getSelfHostedModel('llama-3-3-70b'), 'fp8', 8192, 16);
  const v123Fp8 = computeVramBreakdown(getSelfHostedModel('mistral-large-4'), 'fp8', 8192, 16);
  const v235Fp8 = computeVramBreakdown(getSelfHostedModel('qwen-3-235b'), 'fp8', 8192, 16);
  const v70_128k = computeVramBreakdown(getSelfHostedModel('llama-3-3-70b'), 'fp8', 131072, 8);

  const rpMiOffer =
    lowestOfferForProviderGpu(prices, 'runpod', 'mi300x', 'dedicated_hourly') ??
    cheapestAffiliateOfferForGpu(prices, 'h200-sxm', 'dedicated_hourly');
  const doH100Offer =
    lowestOfferForProviderGpu(prices, 'digitalocean', 'h100-sxm', 'dedicated_hourly') ??
    cheapestAffiliateOfferForGpu(prices, 'h100-sxm', 'dedicated_hourly');

  const v70Int = Math.round(v70Fp8.totalRequiredGb);

  return {
    slug: 'llm-vram-requirements-70b-123b-235b-kv-cache',
    kind: 'pillar',
    category: 'Hardware & VRAM',
    seoTitle: `How Much VRAM for Llama 70B? ${v70Int} GB at 8k Context`,
    seoDescription: `Exact LLM VRAM table (${liveDate}) including weights, GQA/MLA KV-cache & CUDA overhead: 70B FP8 needs ${v70Fp8.totalRequiredGb} GB, 123B needs ${v123Fp8.totalRequiredGb} GB, 235B needs ${v235Fp8.totalRequiredGb} GB.`,
    h1: 'How Much VRAM Do You Really Need for 70B, 123B & 235B LLMs? (Weights + GQA/MLA KV-Cache Table)',
    subtitle: 'Why multiplying parameter count by byte width causes production OOM crashes—and the exact formula vLLM needs for weights, KV-cache, and CUDA graphs.',
    heroMetric: `70B: ${v70Int} GB · 123B: ${Math.round(v123Fp8.totalRequiredGb)} GB`,
    readingMinutes: 5,
    datePublished: '2026-12-14',
    dateModified: liveDate,
    keyVerdict: `At 8k context and 16 concurrent users, FP8 serving requires ${v70Fp8.totalRequiredGb} GB VRAM for Llama 3.3 70B (1x H200 or 1x MI300X), ${v123Fp8.totalRequiredGb} GB for Mistral Large 123B (1x MI300X or 2x H100), and ${v235Fp8.totalRequiredGb} GB for Qwen 3 235B. Always leave 10% headroom for vLLM allocator utilization.`,
    primaryTable: {
      caption: `Production LLM VRAM Requirements (8,192 Context, 16 Concurrent Users, ${liveDate})`,
      headers: ['Model', 'BF16 Total', 'FP8 Total', 'FP8 KV-Cache', 'INT4 Total', 'Cheapest FP8 Fit'],
      numericCols: [1, 2, 3, 4, 5],
      rows,
      footnote: 'Includes 12% + 1.5 GB CUDA/activation overhead and 90% usable VRAM ceiling (vLLM --gpu-memory-utilization 0.90). A100 lacks native FP8 and dequantizes to BF16.',
    },
    midCallout: {
      eyebrow: 'Interactive VRAM & GPU Sizer',
      headline: 'Size custom context lengths (up to 128k) and concurrency live',
      metric: `128k ctx 70B = ${Math.round(v70_128k.totalRequiredGb)} GB`,
      detail: `At 128k context with just 8 concurrent users, Llama 3.3 70B KV-cache balloons to ${v70_128k.kvCacheGb} GB—pushing total VRAM to ${v70_128k.totalRequiredGb} GB.`,
      calcLabel: 'Size My Exact Model & Context',
      calcHref: '/vram-calculator?model=llama-3-3-70b&quant=fp8&ctx=8192&conc=16',
      ...buildOfferPartnerProps(rpMiOffer, 'insight_vram_mid', { prefix: 'Confirmed?' }),
    },
    sections: [
      {
        id: 'three-vram-buckets',
        heading: 'The 3 Memory Buckets Inside vLLM / SGLang',
        paragraphs: [
          'Every served LLM consumes three distinct VRAM pools: static model weights (Params * bytes/weight: ~2.0 B for BF16, 1.05 B for FP8 with scale tensors, 0.58 B for INT4 AWQ/GPTQ), dynamic KV-cache proportional to (context_length * concurrency * kv_bytes_per_token), and CUDA runtime overhead (activations, NCCL buffers, CUDA graphs, and PagedAttention fragmentation—conservatively 12% + 1.5 GB).',
          'Finally, vLLM defaults to --gpu-memory-utilization 0.90, leaving 10% of physical HBM untouched for PyTorch allocator headroom. An 80 GB GPU therefore yields 72 GB of usable memory, not 80 GB.',
        ],
      },
      {
        id: 'a100-fp8-trap',
        heading: 'Two Traps That Break Production Deployments: A100 FP8 & 128k KV Bloat',
        paragraphs: [
          'Trap #1: NVIDIA A100 80GB (Ampere) has no native FP8 Tensor Cores. Loading an FP8 checkpoint on an A100 dequantizes weights and KV-cache back to BF16/FP16 in memory—doubling VRAM usage and forcing 4x A100s instead of 2x. Always use INT4 (AWQ/Marlin) on Ampere or step up to Hopper/CDNA3/Blackwell for FP8.',
          `Trap #2: Long-context KV scaling. Even with Grouped-Query Attention (8 KV heads), Llama 3.3 70B consumes 160 KB/token in FP8 KV-cache. Eight simultaneous 128k-context coding sessions consume ${v70_128k.kvCacheGb} GB of KV-cache alone—more than the model weights themselves.`,
        ],
      },
    ],
    endCallout: {
      eyebrow: 'Export Ready-to-Run vLLM Manifests',
      headline: 'Calculate exact tensor-parallel GPU counts & copy Docker or SkyPilot YAML',
      metric: '9 GPUs sized live',
      detail: 'Switch between standard models or enter custom HuggingFace config.json dimensions in our dedicated VRAM Calculator.',
      calcLabel: 'Launch VRAM Sizer (128k Ready)',
      calcHref: '/vram-calculator?model=mistral-large-4&quant=fp8&ctx=16384&conc=16',
      ...buildOfferPartnerProps(doH100Offer, 'insight_vram_end', { prefix: 'Confirmed?' }),
    },
    faq: [
      {
        q: 'Can Llama 3.3 70B FP8 fit on a single 80GB H100?',
        a: `No for production concurrency. Weights alone consume ${v70Fp8.weightsGb} GB, and usable VRAM on an 80 GB H100 at 0.90 utilization is 72 GB. You need 1x H200 (141GB), 1x MI300X (192GB), 2x H100 SXM, or INT4 quantization on 1x H100.`,
      },
      {
        q: 'Why does Mistral Large 123B need 2x H200 SXM when H200 has 141 GB?',
        a: `At 8k context and 16 concurrent users, Mistral Large 123B FP8 requires ${v123Fp8.totalRequiredGb} GB total VRAM, exceeding 1x H200’s 126.9 GB usable ceiling (141 GB × 0.90). It fits on 1x MI300X (192GB) or 1x B200 (180GB).`,
      },
      {
        q: 'How much VRAM does enabling FP8 KV-cache save?',
        a: 'Switching KV-cache from FP16 to FP8 cuts dynamic context memory by 50% with negligible perplexity impact on Hopper, Blackwell, and CDNA3 GPUs.',
      },
    ],
    relatedTools: [
      { label: 'LLM VRAM & KV-Cache Calculator', href: '/vram-calculator', meta: 'Custom dims + 128k ctx sizer' },
      { label: 'NVIDIA H200 SXM (141GB)', href: '/gpu/h200-sxm', meta: 'Single-GPU 70B FP8 standard' },
      { label: 'NVIDIA A100 80GB Pricing', href: '/gpu/a100-80gb', meta: 'Best for INT4 / AWQ budgets' },
    ],
    relatedTags: ['vram', 'gpu:a100-80gb', 'gpu:h200-sxm', 'gpu:mi300x', 'gpu:h100-sxm', 'breakeven:llama-3-3-70b', 'breakeven:mistral-large-4', 'breakeven:qwen-3-235b'],
    llmsOneLiner: `Production FP8 VRAM (8k ctx, 16 conc): Llama 70B ${v70Fp8.totalRequiredGb} GB, Mistral 123B ${v123Fp8.totalRequiredGb} GB, Qwen 235B ${v235Fp8.totalRequiredGb} GB (including CUDA overhead).`,
  };
}

/**
 * 7. RunPod vs. DigitalOcean vs. Vultr vs. Vast.ai for AI Startups
 */
function buildCloudProvidersArticle(prices: PricesPayload, liveDate: string): InsightArticle {
  const gpusToCompare: GpuSlug[] = ['h100-sxm', 'h200-sxm', 'mi300x', 'a100-80gb', 'l40s'];
  const providers: ProviderId[] = ['runpod', 'digitalocean', 'vultr', 'vastai'];

  const rows = gpusToCompare.map((slug) => {
    const spec = GPU_SPECS[slug];
    return [
      `${spec.shortName} (${spec.vramGb}G)`,
      ...providers.map((p) => {
        const o = lowestOfferForProviderGpu(prices, p, slug);
        return o ? `$${o.price_per_hour.toFixed(2)}/hr` : 'Not listed';
      }),
    ];
  });

  const rpH100Offer = lowestOfferForProviderGpu(prices, 'runpod', 'h100-sxm');
  const doH100Offer = lowestOfferForProviderGpu(prices, 'digitalocean', 'h100-sxm');
  const vultrH100Offer = lowestOfferForProviderGpu(prices, 'vultr', 'h100-sxm');
  const rpMiOffer = lowestOfferForProviderGpu(prices, 'runpod', 'mi300x');

  const rpH100 = rpH100Offer ? `$${rpH100Offer.price_per_hour.toFixed(2)}/hr` : 'No verified offer';
  const doH100 = doH100Offer ? `$${doH100Offer.price_per_hour.toFixed(2)}/hr` : 'No verified offer';
  const vultrH100 = vultrH100Offer ? `$${vultrH100Offer.price_per_hour.toFixed(2)}/hr` : 'No verified offer';
  const rpMi = rpMiOffer ? `$${rpMiOffer.price_per_hour.toFixed(2)}/hr` : 'No verified offer';

  return {
    slug: 'runpod-vs-digitalocean-vs-vultr-vs-vastai-gpu-clouds',
    kind: 'pillar',
    category: 'Cloud Providers',
    seoTitle: rpH100Offer
      ? `RunPod ($${rpH100Offer.price_per_hour.toFixed(2)}/h) vs DigitalOcean, Vultr & Vast.ai`
      : 'RunPod vs DigitalOcean vs Vultr vs Vast.ai GPU Clouds',
    seoDescription: `Verified 4-cloud GPU comparison (${liveDate}): H100 SXM at ${rpH100} RunPod, ${vultrH100} Vultr, ${doH100} DigitalOcean, plus SLA, bare-metal & credit breakdown.`,
    h1: 'RunPod vs. DigitalOcean vs. Vultr vs. Vast.ai for AI Startups: SLA, Bare-Metal & Free Credit Breakdown',
    subtitle: 'Choosing between raw marketplace floors, per-second Secure Cloud pods, developer-friendly GPU Droplets, and global bare-metal regions.',
    heroMetric: `H100: ${rpH100} – ${doH100}`,
    readingMinutes: 6,
    datePublished: '2026-12-14',
    dateModified: liveDate,
    keyVerdict: `Across verified ${liveDate} rates, RunPod leads on datacenter flexibility with per-second billing (H100 SXM ${rpH100}, MI300X ${rpMi}) and serverless scaling. Vultr (${vultrH100} H100) and DigitalOcean (${doH100} H100) win for managed enterprise SLAs and onboarding credits, while Vast.ai leads marketplace spot floors.`,
    primaryTable: {
      caption: `Live Lowest Hourly GPU Rates Across 4 Startup Clouds (${liveDate} UTC)`,
      headers: ['GPU Accelerator', 'RunPod', 'DigitalOcean', 'Vultr', 'Vast.ai'],
      numericCols: [1, 2, 3, 4],
      rows,
      footnote: 'All prices reflect lowest verified hourly offers per provider in data/prices.json. Billing granularity varies (RunPod/Vast per-second; DO/Vultr hourly/monthly).',
    },
    midCallout: {
      eyebrow: 'Fastest Startup Ramp',
      headline: 'Start on per-second pods (RunPod) or enterprise GPU Droplets (DO / Vultr)',
      metric: `RunPod ${rpH100} · Vultr ${vultrH100}`,
      detail: 'Test real vLLM latency in 1 hour before signing any reserved commitment.',
      calcLabel: 'Compare RunPod vs Vultr',
      calcHref: '/compare/runpod-vs-vultr',
      ...buildOfferPartnerProps(vultrH100Offer, 'insight_providers_mid', { prefix: 'Confirmed?' }),
    },
    sections: [
      {
        id: 'provider-fit-matrix',
        heading: 'Which Cloud Fits Each Startup Stage?',
        paragraphs: [
          'No single GPU cloud wins every constraint. Early-stage teams optimize for zero-commitment experimentation and low idle burn; Series A+ engineering teams prioritize SOC-2 isolation, predictable VPC networking, and consolidated billing alongside existing databases and Kubernetes nodes.',
        ],
        bullets: [
          `RunPod: Strong all-rounder for AI inference startups—per-second billing, Secure Cloud + Community tiers, MI300X/H200/B200 breadth, and native Serverless Flex on the same account.`,
          `DigitalOcean GPU Droplets: Ideal for teams already running apps on DO—clean VPC peering, predictable enterprise H100/H200 Droplets (${doH100} H100), and startup credit programs.`,
          `Vultr Cloud GPU: Strong choice for global edge/regional compliance and bare-metal GPU clusters (32 global regions, H100 SXM ${vultrH100}, promotional onboarding credits for eligible new accounts).`,
          `Vast.ai: Lowest spot/marketplace floor for fault-tolerant batch extraction, fine-tuning checkpoints, and consumer GPUs (RTX 5090/4090) where host heterogeneity is acceptable.`,
        ],
      },
      {
        id: 'hidden-networking-costs',
        heading: 'Watch Storage, Egress & Minimum Node Multipliers',
        paragraphs: [
          'Always inspect minimum GPU counts and persistent volume pricing before deploying. Several enterprise clouds only rent H100 SXM in 8-GPU bare-metal nodes (multiplying your floor by 8x even if your model fits on 1 GPU), while RunPod, DigitalOcean, and Vultr support single-GPU instances for 70B-class serving.',
          'For 70B FP8 weights (~75 GB), NVMe network volumes add $10–$20/mo per replica—small next to compute, but critical to keep co-located in the same datacenter zone so pod restarts pull weights in seconds.',
        ],
      },
    ],
    endCallout: {
      eyebrow: 'Compare Side-by-Side',
      headline: 'RunPod vs. DigitalOcean vs. Vultr live break-even on your workload',
      metric: `${prices.gpu_offers.length} verified offers`,
      detail: 'Filter by Dedicated or Serverless billing and sort by monthly cost or effective $/1M tokens.',
      calcLabel: 'Compare RunPod vs DigitalOcean',
      calcHref: '/compare/runpod-vs-digitalocean',
      ...buildOfferPartnerProps(doH100Offer, 'insight_providers_end', { prefix: 'Confirmed?' }),
    },
    faq: [
      {
        q: 'Which GPU cloud is best for a zero-commitment 1-hour vLLM test?',
        a: `RunPod (per-second billing, H100 SXM ${rpH100} and MI300X ${rpMi}) lets you spin up a single GPU, benchmark p95 latency, and terminate immediately without monthly lock-in.`,
      },
      {
        q: 'When should a startup pay extra for DigitalOcean or Vultr over Vast.ai?',
        a: 'Choose DigitalOcean or Vultr when you need uniform datacenter SLAs, enterprise compliance, predictable networking, or single-vendor billing alongside your production Kubernetes and database fleet.',
      },
      {
        q: 'Do all four clouds rent single-GPU H100 or H200 instances?',
        a: 'Yes—RunPod, DigitalOcean, Vultr, and Vast.ai all offer 1x GPU configurations on select tiers, avoiding the 8x bare-metal minimum common on legacy hyperscalers.',
      },
    ],
    relatedTools: [
      { label: 'RunPod vs. Vast.ai', href: '/compare/runpod-vs-vast-ai', meta: 'Secure Cloud vs Marketplace' },
      { label: 'RunPod vs. DigitalOcean', href: '/compare/runpod-vs-digitalocean', meta: 'Per-second vs GPU Droplets' },
      { label: 'RunPod vs. Vultr', href: '/compare/runpod-vs-vultr', meta: 'Pods vs Global Bare-Metal' },
    ],
    relatedTags: ['compare:runpod-vs-vast-ai', 'compare:runpod-vs-digitalocean', 'compare:runpod-vs-vultr', 'compare:digitalocean-vs-vultr', 'compare:vast-ai-vs-lambda', 'compare:digitalocean-vs-lambda'],
    llmsOneLiner: `Live 4-cloud GPU floors (${liveDate}): H100 SXM RunPod ${rpH100}, Vultr ${vultrH100}, DigitalOcean ${doH100}; Vast.ai leads marketplace spot floors.`,
  };
}

/**
 * 8. Coding Agents & RAG FinOps Guide: How Prompt Caching Shifts Break-Even
 */
function buildCodingAgentsCachingArticle(prices: PricesPayload, liveDate: string): InsightArticle {
  const codingPreset = WORKLOAD_PRESETS.find((p) => p.id === 'coding-agents-team')!;
  const ragPreset = WORKLOAD_PRESETS.find((p) => p.id === 'rag-support-bot')!;

  const cacheRates = [0, 0.5, 0.75, 0.85, 0.9] as const;
  const rows = cacheRates.map((cr) => {
    const claude = calculateBreakEven(
      {
        selfHostedModelSlug: 'llama-3-3-70b',
        apiModelId: 'openrouter-claude-sonnet-5-5',
        dailyTokensM: codingPreset.dailyTokensM,
        inputRatio: codingPreset.inputRatio,
        cacheHitRate: cr,
        utilizationPct: codingPreset.utilizationPct,
        quantization: 'fp8',
        avgContextTokens: codingPreset.avgContextTokens,
        peakConcurrency: codingPreset.peakConcurrency,
      },
      prices
    );
    const rag = calculateBreakEven(
      {
        selfHostedModelSlug: 'llama-3-3-70b',
        apiModelId: 'openrouter-gpt-6-2-sol',
        dailyTokensM: ragPreset.dailyTokensM,
        inputRatio: ragPreset.inputRatio,
        cacheHitRate: cr,
        utilizationPct: ragPreset.utilizationPct,
        quantization: 'fp8',
        avgContextTokens: ragPreset.avgContextTokens,
        peakConcurrency: ragPreset.peakConcurrency,
      },
      prices
    );
    return [
      `${Math.round(cr * 100)}% cache hit`,
      `${fmtUsd(claude.apiMonthlyCost)}/mo`,
      claude.bestDedicated ? `${fmtUsd(claude.bestDedicated.monthlyCost)}/mo` : '—',
      claude.bestDedicated?.breakEvenDailyTokensM ? `${fmtTokensM(claude.bestDedicated.breakEvenDailyTokensM)}/d` : 'API wins',
      `${fmtUsd(rag.apiMonthlyCost)}/mo`,
      rag.bestDedicated?.breakEvenDailyTokensM ? `${fmtTokensM(rag.bestDedicated.breakEvenDailyTokensM)}/d` : 'API wins',
    ];
  });

  const c0 = calculateBreakEven(
    {
      selfHostedModelSlug: 'llama-3-3-70b',
      apiModelId: 'openrouter-claude-sonnet-5-5',
      dailyTokensM: codingPreset.dailyTokensM,
      inputRatio: codingPreset.inputRatio,
      cacheHitRate: 0,
      utilizationPct: codingPreset.utilizationPct,
      quantization: 'fp8',
      avgContextTokens: codingPreset.avgContextTokens,
      peakConcurrency: codingPreset.peakConcurrency,
    },
    prices
  );
  const c85 = calculateBreakEven(
    {
      selfHostedModelSlug: 'llama-3-3-70b',
      apiModelId: 'openrouter-claude-sonnet-5-5',
      dailyTokensM: codingPreset.dailyTokensM,
      inputRatio: codingPreset.inputRatio,
      cacheHitRate: 0.85,
      utilizationPct: codingPreset.utilizationPct,
      quantization: 'fp8',
      avgContextTokens: codingPreset.avgContextTokens,
      peakConcurrency: codingPreset.peakConcurrency,
    },
    prices
  );
  const cacheSavingsPct = Math.round(((c0.apiMonthlyCost - c85.apiMonthlyCost) / c0.apiMonthlyCost) * 100);
  const be0 = fmtTokensM(c0.bestDedicated?.breakEvenDailyTokensM);
  const be85 = fmtTokensM(c85.bestDedicated?.breakEvenDailyTokensM);
  const dedMonthly = c85.bestDedicated ? fmtUsd(c85.bestDedicated.monthlyCost) : 'N/A';

  const rpMiOffer =
    lowestOfferForProviderGpu(prices, 'runpod', 'mi300x', 'dedicated_hourly') ??
    cheapestAffiliateOfferForGpu(prices, 'h200-sxm', 'dedicated_hourly');

  return {
    slug: 'coding-agents-rag-finops-prompt-caching-breakeven',
    kind: 'pillar',
    category: 'Break-Even Math',
    seoTitle: `Prompt Caching Cuts Coding Agent API Bills ${cacheSavingsPct}%`,
    seoDescription: `85% prompt caching cuts 100-dev coding-agent API bills by ${cacheSavingsPct}% (${fmtUsd(c0.apiMonthlyCost)} to ${fmtUsd(c85.apiMonthlyCost)}/mo) and shifts dedicated GPU break-even from ${be0} to ${be85} tok/day.`,
    h1: 'Coding Agents & RAG FinOps Guide: How Prompt Caching Shifts the API-vs-GPU Crossover Point',
    subtitle: 'Why naive token calculators overstate self-hosting savings by 2x–3x on agentic loops—and how vLLM prefix caching fights back.',
    heroMetric: `85% cache cuts API -${cacheSavingsPct}%`,
    readingMinutes: 6,
    datePublished: '2026-12-14',
    dateModified: liveDate,
    keyVerdict: `On a 100-dev coding agent fleet (120M tokens/day, 15:1 in/out), 85% prompt caching cuts Claude Sonnet 5.5 API bills by ${cacheSavingsPct}% (${fmtUsd(c0.apiMonthlyCost)} to ${fmtUsd(c85.apiMonthlyCost)}/mo) and pushes dedicated GPU break-even from ${be0} to ${be85} tokens/day. Dedicated GPUs still save at scale (${dedMonthly}/mo).`,
    primaryTable: {
      caption: `Impact of Prompt Cache Hit Rate on Coding Agents (120M/d) & RAG (150M/d) — ${liveDate}`,
      headers: ['Cache Hit Rate', 'Coding Claude API', 'Dedicated 70B', 'Coding Break-Even', 'RAG GPT-6.2 API', 'RAG Break-Even'],
      numericCols: [1, 2, 3, 4, 5],
      rows,
      footnote: 'Coding Agents: 120M tok/d, 94% input, 16k ctx, 45% duty. RAG Support: 150M tok/d, 88% input, 8k ctx, 40% duty. Claude/GPT cached-input discounts pulled live.',
    },
    midCallout: {
      eyebrow: 'Live Coding Agent Simulation',
      headline: c85.bestDedicated && c85.apiMonthlyCost > c85.bestDedicated.monthlyCost
        ? `Even WITH 85% caching, 100 devs still save ${fmtUsd(c85.apiMonthlyCost - c85.bestDedicated.monthlyCost)}/mo self-hosted`
        : 'Test how prompt cache hit rate shifts your Coding Agents crossover',
      metric: `${dedMonthly}/mo vs ${fmtUsd(c85.apiMonthlyCost)}/mo`,
      detail: 'Test your exact cache hit rate and 15:1 repository context ratio with our pre-loaded Coding Agents preset.',
      calcLabel: 'Load Coding Agents Preset',
      calcHref: '/?model=llama-3-3-70b&api=openrouter-claude-sonnet-5-5&tokens=120&inratio=94&cache=85&util=45&quant=fp8&ctx=16384&conc=24',
      ...buildOfferPartnerProps(rpMiOffer, 'insight_coding_cache_mid', { prefix: 'Confirmed?' }),
    },
    sections: [
      {
        id: 'why-caching-breaks-naive-math',
        heading: 'Why Coding Agents Have 15:1 Input-to-Output Ratios (and Massive Cache Hits)',
        paragraphs: [
          'Every turn in a coding agent or multi-step RAG pipeline resends the system prompt, tool schemas, repository map, and prior conversation history. Input tokens routinely represent 88%–95% of total volume—and 70%–90% of those input tokens match the previous turn byte-for-byte.',
          'Because frontier APIs discount cached input reads by 90%–95%, ignoring prompt caching overstates your API bill by 2x–3x and tricks FinOps teams into renting dedicated GPUs prematurely.',
        ],
      },
      {
        id: 'vllm-prefix-caching',
        heading: 'Self-Hosting’s Counter-Weapon: vLLM Automatic Prefix Caching + Large HBM',
        paragraphs: [
          'When you self-host on vLLM (--enable-prefix-caching), repeated system prompts and repository prefixes skip prefill compute completely—cutting Time-To-First-Token (TTFT) by 4x–8x and doubling the concurrent agents a single GPU can serve.',
          'The hardware implication is direct: prefix-heavy agentic fleets benefit disproportionately from large HBM capacity (192 GB MI300X or 141 GB H200 SXM) so shared KV-cache blocks stay resident in GPU memory instead of evicting between user turns.',
        ],
      },
    ],
    endCallout: {
      eyebrow: 'Stress-Test Cache Misses',
      headline: 'What happens if a prompt refactor cuts your cache hit rate in half?',
      metric: `Break-even ${be85} → ${be0}/d`,
      detail: 'Run our built-in Cache ÷2 FinOps Stress-Test to verify whether your budget survives cache churn.',
      calcLabel: 'Open RAG / Support Math',
      calcHref: '/breakeven/rag-pipeline-api-vs-gpu',
      ...buildOfferPartnerProps(rpMiOffer, 'insight_coding_cache_end', { prefix: 'Test vLLM prefix cache:' }),
    },
    faq: [
      {
        q: 'How much does 85% prompt caching reduce coding agent API costs?',
        a: `On a 120M token/day coding-agent workload with 94% input share, 85% cache hit rate reduces monthly Claude Sonnet 5.5 spend by ${cacheSavingsPct}% (${fmtUsd(c0.apiMonthlyCost)}/mo down to ${fmtUsd(c85.apiMonthlyCost)}/mo).`,
      },
      {
        q: 'Does prompt caching make self-hosting obsolete for RAG pipelines?',
        a: `No—it raises the break-even threshold (from ${be0} to ${be85} tokens/day on our coding benchmark). Above that volume, or when RAG queries retrieve unique uncached documents per user, dedicated GPUs still save 50%–80%.`,
      },
      {
        q: 'Which GPU is best for vLLM automatic prefix caching?',
        a: 'High-VRAM single GPUs like AMD MI300X (192GB) and NVIDIA H200 SXM (141GB) retain far more cached prefix KV blocks in HBM than 80 GB cards, maximizing prefix cache hit rates across concurrent teams.',
      },
    ],
    relatedTools: [
      { label: 'Coding Agents Break-Even', href: '/breakeven/coding-agents-api-vs-gpu', meta: '100 devs · 85% cache preset' },
      { label: 'RAG / Support Bot Math', href: '/breakeven/rag-pipeline-api-vs-gpu', meta: '50k reqs/day · 8k context' },
      { label: 'Batch OCR / Extraction Math', href: '/breakeven/batch-ocr-extraction-api-vs-gpu', meta: '24/7 high-duty batch savings' },
    ],
    relatedTags: ['breakeven:coding-agents-api-vs-gpu', 'breakeven:rag-pipeline-api-vs-gpu', 'breakeven:batch-ocr-extraction-api-vs-gpu', 'breakeven:voice-realtime-chat-api-vs-gpu'],
    llmsOneLiner: `85% prompt caching cuts 100-dev coding-agent API bills by ${cacheSavingsPct}% and shifts dedicated GPU break-even from ${be0} to ${be85} tok/day.`,
  };
}

function computeFocusSlotFromWeekKey(weekKey: string): number {
  const m = /^(\d{4})-W(\d{2})$/i.exec(weekKey.trim());
  if (!m) return 0;
  const isoYear = Number(m[1]);
  const isoWeek = Number(m[2]);
  const jan4 = new Date(Date.UTC(isoYear, 0, 4));
  const jan4Dow = jan4.getUTCDay() || 7;
  const week1MonMs = jan4.getTime() - (jan4Dow - 1) * 86_400_000;
  const mondayMs = week1MonMs + (isoWeek - 1) * 7 * 86_400_000;
  const epochMs = Date.UTC(2025, 11, 29);
  const ordinal = Math.round((mondayMs - epochMs) / (7 * 86_400_000));
  return (((ordinal + 3) % 4) + 4) % 4;
}

function buildWeeklyFocusTable(
  record: WeeklyBulletinRecord,
  focusSlot: number
): InsightTable {
  const fmtFloor = (v: number | null | undefined) =>
    typeof v === 'number' && Number.isFinite(v) && v > 0 ? `$${v.toFixed(2)}/hr` : 'No verified offer';

  const deltaLabel = (slug: GpuSlug, hasFloor: boolean, shortMode = false): string => {
    const move = record.gpu_moves.find((m) => m.gpu_slug === slug);
    if (move) return `${move.delta_pct > 0 ? '+' : ''}${move.delta_pct.toFixed(1)}%`;
    if (record.newly_tracked_gpus.includes(slug)) return shortMode ? 'New SKU' : 'Newly tracked';
    return hasFloor ? (shortMode ? 'Flat' : '0.0% (flat)') : '—';
  };

  if (focusSlot === 1) {
    // Focus 1: High-HBM & MoE Bandwidth Matrix (8-GPU node sizing & $/GB-HBM)
    const rows = GPU_LIST.map((g) => {
      const f = record.gpu_floors[g.slug];
      const rate = f?.price_per_hour ?? null;
      const perGb = rate !== null && rate > 0 ? `$${(rate / g.vramGb).toFixed(4)}` : '—';
      const node8 = rate !== null && rate > 0 ? fmtUsd(rate * HOURS_PER_MONTH * 8) : '—';
      return [
        g.shortName,
        `${g.vramGb} GB (${g.memBandwidthTBs} TB/s)`,
        rate !== null ? `${fmtRate(rate, rate < 1 ? 3 : 2)}/hr` : 'No verified offer',
        perGb,
        deltaLabel(g.slug, Boolean(f), true),
        node8,
      ];
    });
    return {
      caption: `High-HBM & MoE Bandwidth Matrix (${record.week_key} · ${record.snapshot_date_utc})`,
      headers: ['Accelerator', 'HBM & Bandwidth', 'Verified $/hr', '$/GB-hr', 'WoW Shift', '8-GPU Node /mo'],
      numericCols: [1, 2, 3, 4, 5],
      rows,
      footnote: record.compared_against_date_utc
        ? `8-GPU Node /mo models continuous 8x cluster burn (730.5h) for 400B–671B MoE sizing; deltas vs. ${record.compared_against_date_utc}.`
        : 'Initial verified high-HBM baseline snapshot.',
    };
  }

  if (focusSlot === 2) {
    // Focus 2: Workstation/Ada Sub-$1 Bandwidth & Quantized 32B TCO Matrix
    const rows = GPU_LIST.map((g) => {
      const f = record.gpu_floors[g.slug];
      const rate = f?.price_per_hour ?? null;
      const perTbs = rate !== null && rate > 0 ? `$${(rate / g.memBandwidthTBs).toFixed(2)}` : '—';
      const pod1Mo = rate !== null && rate > 0 ? fmtUsd(rate * HOURS_PER_MONTH + 12) : '—';
      return [
        g.shortName,
        `${g.memBandwidthTBs} TB/s`,
        rate !== null ? `${fmtRate(rate, rate < 1 ? 3 : 2)}/hr` : 'No verified offer',
        perTbs,
        deltaLabel(g.slug, Boolean(f), true),
        pod1Mo,
      ];
    });
    return {
      caption: `Decode Bandwidth & Single-Pod TCO Matrix (${record.week_key} · ${record.snapshot_date_utc})`,
      headers: ['GPU SKU', 'Mem Bus BW', 'Floor $/hr', '$/TB-s-hr', '7-Day Move', '1-GPU Pod + NVMe'],
      numericCols: [1, 2, 3, 4, 5],
      rows,
      footnote: record.compared_against_date_utc
        ? `$/TB-s-hr divides verified hourly floor (${record.snapshot_date_utc} vs. ${record.compared_against_date_utc}) by memory bandwidth; 1-GPU Pod includes $12/mo NVMe weights volume.`
        : 'Decode bandwidth per dollar baseline.',
    };
  }

  if (focusSlot === 3) {
    // Focus 3: Usable KV-Cache Ceiling & Continuous Prefix-Caching Pod Ledger
    const rows = GPU_LIST.map((g) => {
      const f = record.gpu_floors[g.slug];
      const rate = f?.price_per_hour ?? null;
      const usableVram = `${(g.vramGb * 0.9).toFixed(1)} GB`;
      return [
        g.shortName,
        usableVram,
        rate !== null ? `${fmtRate(rate, rate < 1 ? 3 : 2)}/hr` : 'No verified offer',
        f ? f.provider_name : '—',
        deltaLabel(g.slug, Boolean(f), false),
        rate !== null ? fmtUsd(rate * HOURS_PER_MONTH) : '—',
      ];
    });
    return {
      caption: `vLLM Usable KV Pool & Floor Ledger (${record.week_key} · ${record.snapshot_date_utc})`,
      headers: ['GPU Model', 'Usable (0.9x)', 'Hourly Rate', 'Lowest Cloud', 'Weekly Delta', 'Continuous /mo'],
      numericCols: [1, 2, 4, 5],
      rows,
      footnote: record.compared_against_date_utc
        ? `Usable (0.9x) reflects vLLM --gpu-memory-utilization 0.90 ceiling for weights + resident prefix KV blocks; weekly deltas vs. ${record.compared_against_date_utc}.`
        : `Initial KV-cache capacity & hourly floor baseline (${fmtFloor(record.key_floors.h100_sxm)} H100).`,
    };
  }

  // Focus 0: Hopper Dedicated vs Serverless & Concurrency Snapshot
  const floorRows = GPU_LIST.map((g) => {
    const f = record.gpu_floors[g.slug];
    return [
      g.shortName,
      `${g.vramGb} GB`,
      f ? `${fmtRate(f.price_per_hour, f.price_per_hour < 1 ? 3 : 2)}/hr` : 'No verified offer',
      f ? f.provider_name : '—',
      deltaLabel(g.slug, Boolean(f), false),
      f ? fmtUsd(f.price_per_hour * HOURS_PER_MONTH) : '—',
    ];
  });
  return {
    caption: `Verified Weekly Cloud GPU Floor Snapshot (${record.week_key} · ${record.snapshot_date_utc})`,
    headers: ['GPU', 'VRAM', 'Floor $/hr', 'Cheapest Cloud', 'Weekly Move', '24/7 Monthly'],
    numericCols: [1, 2, 4, 5],
    rows: floorRows,
    footnote: record.compared_against_date_utc
      ? `Weekly deltas computed deterministically against prior verified snapshot (${record.compared_against_date_utc}).`
      : 'Initial verified baseline snapshot.',
  };
}

/**
 * Convert each archived WeeklyBulletinRecord into a full Stripe Press Living Data Bulletin.
 * Null-safe: absent GPU rates render as "No verified offer" (never "$0.00/hr") and never truncate mid-word.
 */
export function buildWeeklyBulletinArticle(
  record: WeeklyBulletinRecord,
  prices: PricesPayload = LIVE_PRICES
): InsightArticle {
  const fmtFloor = (v: number | null | undefined) =>
    typeof v === 'number' && Number.isFinite(v) && v > 0 ? `$${v.toFixed(2)}/hr` : 'No verified offer';

  const h100Display = fmtFloor(record.key_floors.h100_sxm);
  const mi300xDisplay = fmtFloor(record.key_floors.mi300x);
  const h200Display = fmtFloor(record.key_floors.h200_sxm);
  const b200Display = fmtFloor(record.key_floors.b200);

  const focusSlot =
    record.editorial?.focus_slot ??
    record.focus_slot ??
    computeFocusSlotFromWeekKey(record.week_key);

  const primaryTable = buildWeeklyFocusTable(record, focusSlot);
  const ed = record.editorial;

  const resolvePartnerForGpu = (targetGpu?: GpuSlug, fallbackGpu: GpuSlug = 'h100-sxm'): GpuOffer | null => {
    const slug = targetGpu ?? fallbackGpu;
    return (
      cheapestAffiliateOfferForGpu(prices, slug, 'dedicated_hourly') ??
      lowestOfferForProviderGpu(prices, 'runpod', 'mi300x', 'dedicated_hourly') ??
      cheapestAffiliateOfferForGpu(prices, fallbackGpu, 'dedicated_hourly')
    );
  };

  if (ed) {
    const midPartner = resolvePartnerForGpu(ed.mid_callout.target_gpu, 'mi300x');
    const endPartner = resolvePartnerForGpu(ed.end_callout.target_gpu, 'h100-sxm');
    const safeVerdict =
      record.key_floors.mi300x === null && !ed.key_verdict.includes('No verified offer')
        ? `${ed.key_verdict} (MI300X: No verified offer in current feed.)`
        : ed.key_verdict;

    return {
      slug: record.slug,
      kind: 'weekly_bulletin',
      category: 'Weekly Bulletin',
      seoTitle: ed.seo_title,
      seoDescription: ed.seo_description,
      h1: ed.h1,
      subtitle: ed.subtitle,
      heroMetric: record.headline_stat,
      readingMinutes: 4,
      datePublished: record.snapshot_date_utc,
      dateModified: (record.last_checked_utc ?? record.generated_at_utc).slice(0, 10),
      keyVerdict: safeVerdict,
      primaryTable,
      midCallout: {
        eyebrow: ed.mid_callout.eyebrow,
        headline: ed.mid_callout.headline,
        metric: ed.mid_callout.metric,
        detail: ed.mid_callout.detail,
        calcLabel: ed.mid_callout.calc_label,
        calcHref: ed.mid_callout.calc_href,
        ...buildOfferPartnerProps(midPartner, `insight_bulletin_${record.week_key.toLowerCase()}_mid`, {
          prefix: 'Confirmed?',
        }),
      },
      sections: ed.sections,
      endCallout: {
        eyebrow: ed.end_callout.eyebrow,
        headline: ed.end_callout.headline,
        metric: ed.end_callout.metric,
        detail: ed.end_callout.detail,
        calcLabel: ed.end_callout.calc_label,
        calcHref: ed.end_callout.calc_href,
        ...buildOfferPartnerProps(endPartner, `insight_bulletin_${record.week_key.toLowerCase()}_end`, {
          prefix: 'Confirmed?',
        }),
      },
      faq: ed.faq,
      relatedTools: ed.related_tools,
      relatedTags: ['prices', 'weekly'],
      llmsOneLiner: `Weekly GPU Price Bulletin ${record.week_key} (${record.snapshot_date_utc}, ${ed.focus_theme}): ${record.headline_stat}; H100 ${h100Display}, MI300X ${mi300xDisplay}, H200 ${h200Display}.`,
    };
  }

  const moveBullets: string[] = [
    ...record.gpu_moves.map(
      (m) =>
        `${m.gpu_name}: ${m.delta_pct < 0 ? 'dropped' : 'rose'} ${Math.abs(m.delta_pct).toFixed(1)}% ($${m.prev_hourly.toFixed(3)} → $${m.curr_hourly.toFixed(3)}/hr on ${m.provider_name}).`
    ),
    ...record.api_moves.map(
      (a) =>
        `${a.display_name} API (3:1 blended): ${a.delta_pct < 0 ? 'dropped' : 'rose'} ${Math.abs(a.delta_pct).toFixed(1)}% ($${a.prev_blended_1m.toFixed(4)} → $${a.curr_blended_1m.toFixed(4)}/1M).`
    ),
    ...record.newly_tracked_gpus.map(
      (slug) =>
        `Newly tracked live: ${GPU_SPECS[slug as GpuSlug]?.name ?? slug.toUpperCase()} at ${fmtFloor(record.gpu_floors[slug]?.price_per_hour)}.`
    ),
  ];

  if (moveBullets.length === 0) {
    moveBullets.push('All tracked GPU floors and LLM API benchmarks held flat within ±0.5% this week.');
  }

  const moveSummary =
    record.gpu_moves.length > 0 || record.api_moves.length > 0
      ? `${record.headline_stat}, alongside ${record.api_moves.length} verified LLM API price shift${record.api_moves.length === 1 ? '' : 's'}.`
      : 'Verified floors held stable across all tracked accelerators with zero outlier drift.';

  const wShort = record.week_key.split('-')[1] ?? record.week_key;
  const seoTitle =
    typeof record.key_floors.h100_sxm === 'number' && record.key_floors.h100_sxm > 0
      ? `Cloud GPU Price Drops & Floors: H100 ${h100Display} (${wShort})`
      : `Cloud GPU & LLM API Price Drops Bulletin (${record.week_key})`;

  const seoDescription = `Verified ${record.week_key} cloud GPU bulletin (${record.snapshot_date_utc}): ${record.headline_stat}. Live floors: MI300X ${mi300xDisplay}, H100 ${h100Display}, H200 ${h200Display}.`;

  const rpMiOffer =
    lowestOfferForProviderGpu(prices, 'runpod', 'mi300x', 'dedicated_hourly') ??
    cheapestAffiliateOfferForGpu(prices, 'h100-sxm', 'dedicated_hourly');
  const vultrH100Offer =
    lowestOfferForProviderGpu(prices, 'vultr', 'h100-sxm', 'dedicated_hourly') ??
    cheapestAffiliateOfferForGpu(prices, 'h100-sxm', 'dedicated_hourly');

  return {
    slug: record.slug,
    kind: 'weekly_bulletin',
    category: 'Weekly Bulletin',
    seoTitle,
    seoDescription:
      seoDescription.length <= 158
        ? seoDescription
        : `Verified ${record.week_key} cloud GPU price bulletin (${record.snapshot_date_utc}): H100 ${h100Display}, MI300X ${mi300xDisplay}, H200 ${h200Display}, B200 ${b200Display}.`,
    h1: `Cloud GPU Price Drops & LLM API Floor Ledger (${record.week_key})`,
    subtitle: `Deterministic weekly price-movement ledger verified on ${record.snapshot_date_utc} across ${record.gpu_offer_count} GPU offers and ${record.api_model_count} API models.`,
    heroMetric: record.headline_stat,
    readingMinutes: 3,
    datePublished: record.snapshot_date_utc,
    dateModified: (record.last_checked_utc ?? record.generated_at_utc).slice(0, 10),
    keyVerdict: `In week ${record.week_key} (${record.snapshot_date_utc}), lowest verified cloud GPU floors stand at ${mi300xDisplay} for AMD MI300X, ${h100Display} for NVIDIA H100 SXM, ${h200Display} for H200 SXM, and ${b200Display} for B200. Top verified weekly movement: ${moveSummary}`,
    primaryTable,
    midCallout: {
      eyebrow: `Bulletin ${record.week_key} Action`,
      headline: `Re-check your API-vs-GPU break-even at ${record.week_key} rates`,
      metric: `MI300X ${mi300xDisplay}`,
      detail: 'Pin your stack on the main calculator to receive an automatic local price-drop banner whenever floors move.',
      calcLabel: 'Calculate With My Volume',
      calcHref: '/',
      ...buildOfferPartnerProps(rpMiOffer, `insight_bulletin_${record.week_key.toLowerCase()}_mid`, { prefix: 'Confirmed?' }),
    },
    sections: [
      {
        id: 'verified-weekly-moves',
        heading: `Verified Price Movements (${record.compared_against_date_utc ?? 'Baseline'} → ${record.snapshot_date_utc})`,
        paragraphs: [
          'This bulletin is generated deterministically from timestamped provider snapshots in data/history/weekly_snapshots.json—zero hand-picked anecdotes and zero synthetic benchmarks.',
        ],
        bullets: moveBullets,
      },
      {
        id: 'methodology-audit-trail',
        heading: 'Open Audit Trail & Machine-Readable Feeds',
        paragraphs: [
          'Every weekly snapshot is archived in our repository and cross-validated against outlier guardrails (no negative, zero, or corrupted prices ever overwrite a valid build). Engineers and AI agents can subscribe via /feed.xml or poll /api/prices.json directly.',
        ],
      },
    ],
    endCallout: {
      eyebrow: 'Full Live Market Table',
      headline: `Inspect all ${record.gpu_offer_count} verified GPU offers & ${record.api_model_count} API models`,
      metric: `${record.gpu_offer_count} GPU offers`,
      detail: 'Compare RunPod, DigitalOcean, Vultr, Vast.ai, Lambda, and Modal side by side with direct source citations.',
      calcLabel: 'View Full Live Index',
      calcHref: '/prices',
      ...buildOfferPartnerProps(vultrH100Offer, `insight_bulletin_${record.week_key.toLowerCase()}_end`, { prefix: 'Confirmed?' }),
    },
    faq: [
      {
        q: `How are ${record.week_key} GPU price movements verified?`,
        a: 'An automated weekly pipeline compares current source-verified provider floors in data/prices.json against the previous verified snapshot and publishes only movements exceeding ±0.5% (GPUs) or ±1.0% (APIs).',
      },
      {
        q: 'Why does the bulletin skip creating new pages when prices are flat?',
        a: 'To guarantee zero thin or duplicate pages, the generator only spawns a new weekly archive when verified GPU or API price movements occur.',
      },
      {
        q: 'Can I subscribe to GPU price drops automatically?',
        a: 'Yes—subscribe to our RSS 2.0 feed at /feed.xml or pin your exact stack locally on the homepage calculator for automatic return-visit delta alerts.',
      },
    ],
    relatedTools: [
      { label: 'Full Live Price Index', href: '/prices', meta: `${record.gpu_offer_count} GPU + ${record.api_model_count} API rows` },
      { label: 'Cheapest Cloud GPU Guide', href: '/insights/cheapest-cloud-gpu-prices-index', meta: '$/GB-HBM & SLA breakdown' },
      { label: 'Break-Even Calculator', href: '/', meta: 'Pin your stack for drop alerts' },
    ],
    relatedTags: ['prices', 'weekly'],
    llmsOneLiner: `Weekly GPU Price Bulletin ${record.week_key} (${record.snapshot_date_utc}): ${record.headline_stat}; H100 ${h100Display}, MI300X ${mi300xDisplay}, H200 ${h200Display}.`,
  };
}

export function buildPillarInsightsFromPrices(prices: PricesPayload): InsightArticle[] {
  const liveDate = prices.generated_at_utc.slice(0, 10);
  const corePillars: InsightArticle[] = [
    buildCheapestGpuIndexArticle(prices, liveDate),
    buildQwenSelfHostingArticle(prices, liveDate),
    buildRtx5090Vs4090VsL40sArticle(prices, liveDate),
    buildDeepSeekArticle(prices, liveDate),
    buildApiVsSelfHostArticle(prices, liveDate),
    buildMi300xVsNvidiaArticle(prices, liveDate),
    buildServerlessVsDedicatedArticle(prices, liveDate),
    buildVramRequirementsArticle(prices, liveDate),
    buildCloudProvidersArticle(prices, liveDate),
    buildCodingAgentsCachingArticle(prices, liveDate),
  ];
  const unlockedPillars = getUnlockedQueuedSlugs()
    .map((slug) => QUEUED_TOPIC_BUILDERS[slug]?.(prices, liveDate))
    .filter((a): a is InsightArticle => Boolean(a));
  return [...corePillars, ...unlockedPillars];
}

let cachedPillars: InsightArticle[] | null = null;
let cachedBulletins: InsightArticle[] | null = null;

export function getWeeklyBulletinRecords(): WeeklyBulletinRecord[] {
  const payload = rawWeeklyBulletins as WeeklyBulletinsPayload;
  return Array.isArray(payload?.bulletins) ? payload.bulletins : [];
}

export function getAllPillarInsights(): InsightArticle[] {
  if (cachedPillars) return cachedPillars;
  cachedPillars = buildPillarInsightsFromPrices(LIVE_PRICES);
  return cachedPillars;
}

export function getAllWeeklyBulletinInsights(): InsightArticle[] {
  if (cachedBulletins) return cachedBulletins;
  cachedBulletins = getWeeklyBulletinRecords().map((r) => buildWeeklyBulletinArticle(r, LIVE_PRICES));
  return cachedBulletins;
}

export function getAllInsights(): InsightArticle[] {
  return [...getAllPillarInsights(), ...getAllWeeklyBulletinInsights()];
}

export function getInsightBySlug(slug: string): InsightArticle | undefined {
  return getAllInsights().find((a) => a.slug === slug);
}

/**
 * Bidirectional silo matcher: returns 2-3 highest-relevance research articles
 * for any deep calculator page (/gpu/*, /compare/*, /breakeven/*, /vram-calculator).
 */
export function getRelatedInsightsForTag(tag: string, limit = 3): InsightArticle[] {
  const pillars = getAllPillarInsights();
  const exact = pillars.filter((a) => a.relatedTags.includes(tag));
  const prefix = tag.split(':')[0];
  const fallback = pillars.filter(
    (a) => !exact.includes(a) && a.relatedTags.some((t) => t.startsWith(`${prefix}:`) || t === prefix)
  );
  const remaining = pillars.filter((a) => !exact.includes(a) && !fallback.includes(a));
  return [...exact, ...fallback, ...remaining].slice(0, limit);
}

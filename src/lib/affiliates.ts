import affiliatesJson from '../../config/affiliates.json';
import type { ApiModelPrice, BillingMode, GpuSlug, ProviderId } from './types';

export type ApiProviderId = 'together' | 'openrouter' | 'fireworks' | 'groq' | 'novita';

export interface PartnerAffiliateBase {
  name: string;
  program: string;
  base_url: string;
  affiliate_param: string | null;
  affiliate_id: string | null;
  subid_param?: string | null;
  is_affiliate: boolean;
  sea_brand_bidding_allowed: boolean;
}

export interface ProviderAffiliateInfo extends PartnerAffiliateBase {
  signup_url: string;
  partner_portal: string | null;
  serverless_base_url?: string;
  pricing_source_url: string;
  notes: string;
}

export type ApiProviderAffiliateInfo = PartnerAffiliateBase;

export interface OutboundLinkSpec {
  href: string;
  rel: string;
  isAffiliate: boolean;
  hasConfiguredPartnerId: boolean;
  providerName: string;
  ctaLabel: string;
  pricingSourceUrl: string;
  subId: string | null;
}

const config = affiliatesJson as {
  site_utm_source: string;
  site_utm_medium: string;
  disclosure_short: string;
  providers: Record<ProviderId, ProviderAffiliateInfo>;
  api_providers?: Record<ApiProviderId, ApiProviderAffiliateInfo>;
};

export function isPartnerIdConfigured(info: PartnerAffiliateBase | null | undefined): boolean {
  if (!info) return false;
  const param = (info.affiliate_param ?? '').trim();
  const id = (info.affiliate_id ?? '').trim();
  return Boolean(info.is_affiliate) && param.length > 0 && id.length > 0 && !id.startsWith('REPLACE_');
}

export function isProviderAffiliateActive(provider: ProviderId): boolean {
  return isPartnerIdConfigured(config.providers[provider]);
}

export function hasAnyConfiguredAffiliate(): boolean {
  const gpuActive = Object.values(config.providers).some(isPartnerIdConfigured);
  const apiActive = Object.values(config.api_providers ?? {}).some(isPartnerIdConfigured);
  return gpuActive || apiActive;
}

export function getUnconfiguredAffiliateProviders(): ProviderId[] {
  return (Object.entries(config.providers) as [ProviderId, ProviderAffiliateInfo][])
    .filter(([, info]) => info.is_affiliate && !isPartnerIdConfigured(info))
    .map(([id]) => id);
}

export function getDisclosureText(): string {
  if (hasAnyConfiguredAffiliate()) {
    return 'We may earn a commission if you sign up through affiliate-tagged links. Rankings and break-even math are 100% formula-driven and never influenced by commissions.';
  }
  return 'Rankings and break-even math are 100% formula-driven. Outbound links currently point directly to official providers (no active affiliate tracking parameters configured yet).';
}

export function getInlineAffiliateDisclosure(): string {
  return 'We may earn a commission if you sign up through this link.';
}

export function getProviderAffiliateInfo(provider: ProviderId): ProviderAffiliateInfo {
  return config.providers[provider];
}

export interface ProviderFactualNote {
  shortPerk: string;
  badgeText: string;
}

const PROVIDER_FACTUAL_NOTES: Record<ProviderId, ProviderFactualNote> = {
  runpod: {
    shortPerk: 'Billed per second · zero commitment · instant pods & serverless',
    badgeText: 'Per-sec billing',
  },
  vultr: {
    shortPerk: 'Global cloud & bare-metal GPUs · hourly on-demand (new-account promo terms apply)',
    badgeText: 'Global Cloud GPU',
  },
  digitalocean: {
    shortPerk: 'Predictable GPU Droplets · managed VPC & Kubernetes',
    badgeText: 'Managed VPC',
  },
  modal: {
    shortPerk: 'Scale-to-zero Python serverless · billed per active GPU-sec',
    badgeText: 'Scale-to-zero',
  },
  vastai: {
    shortPerk: 'P2P marketplace pricing · verify host uptime SLA before cutover',
    badgeText: 'Marketplace',
  },
  lambda: {
    shortPerk: 'On-demand NVIDIA clusters · NVLink multi-GPU availability',
    badgeText: 'NVIDIA clusters',
  },
};

export function getProviderFactualNote(provider: ProviderId): ProviderFactualNote {
  return PROVIDER_FACTUAL_NOTES[provider];
}

export function buildGoRedirectRel(isAffiliate: boolean): string {
  return isAffiliate ? 'nofollow sponsored noopener noreferrer' : 'nofollow noopener noreferrer';
}

export function sanitizeSubId(raw: string): string {
  return raw
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '_')
    .replace(/_+/g, '_')
    .replace(/^_|_$/g, '')
    .slice(0, 64);
}

function defaultCtaLabel(provider: ProviderId, name: string, billingMode?: BillingMode): string {
  if (provider === 'modal' || provider === 'lambda') {
    return `View ${name} pricing`;
  }
  if (billingMode === 'serverless_per_sec') {
    return `Open ${name} Serverless`;
  }
  if (provider === 'vastai') {
    return `Browse ${name} hosts`;
  }
  return `Launch on ${name}`;
}

export function buildProviderOutboundLink(
  provider: ProviderId,
  campaign: string,
  gpuSlug?: GpuSlug,
  billingMode?: BillingMode
): OutboundLinkSpec {
  const info = config.providers[provider];
  const destination =
    billingMode === 'serverless_per_sec' && info.serverless_base_url
      ? info.serverless_base_url
      : info.base_url;
  const url = new URL(destination);

  const configured = isPartnerIdConfigured(info);
  const subIdVal = sanitizeSubId(gpuSlug ? `${campaign}_${gpuSlug}` : campaign);
  let appliedSubId: string | null = null;

  if (configured && info.affiliate_param && info.affiliate_id) {
    url.searchParams.set(info.affiliate_param.trim(), info.affiliate_id.trim());
    const subParam = (info.subid_param ?? '').trim();
    if (subParam.length > 0 && subIdVal.length > 0) {
      url.searchParams.set(subParam, subIdVal);
      appliedSubId = subIdVal;
    }
  }

  url.searchParams.set('utm_source', config.site_utm_source);
  url.searchParams.set('utm_medium', config.site_utm_medium);
  url.searchParams.set('utm_campaign', campaign);
  if (gpuSlug) {
    url.searchParams.set('utm_content', gpuSlug);
  }

  return {
    href: url.toString(),
    // Strictly derive rel="sponsored" from an actually active partner ID (never mislabel non-affiliated URLs)
    rel: configured ? 'sponsored noopener noreferrer' : 'noopener noreferrer',
    isAffiliate: configured,
    hasConfiguredPartnerId: configured,
    providerName: info.name,
    ctaLabel: defaultCtaLabel(provider, info.name, billingMode),
    pricingSourceUrl: info.pricing_source_url,
    subId: appliedSubId,
  };
}

export function resolveApiProviderId(
  apiModel: Pick<ApiModelPrice, 'provider' | 'source_url'> &
    Partial<Pick<ApiModelPrice, 'id' | 'model_slug' | 'display_name'>>
): ApiProviderId | null {
  const p = (apiModel.provider ?? '').toLowerCase();
  const s = (apiModel.source_url ?? '').toLowerCase();
  const id = (apiModel.id ?? '').toLowerCase();
  const slug = (apiModel.model_slug ?? '').toLowerCase();
  const dn = (apiModel.display_name ?? '').toLowerCase();
  if (
    p.includes('novita') ||
    s.includes('novita.ai') ||
    id.includes('novita') ||
    slug.includes('novita') ||
    dn.includes('novita')
  ) {
    return 'novita';
  }
  if (p.includes('together') || s.includes('together.ai')) return 'together';
  if (p.includes('fireworks') || s.includes('fireworks.ai')) return 'fireworks';
  if (p.includes('groq') || s.includes('groq.com')) return 'groq';
  if (p.includes('openrouter') || s.includes('openrouter.ai')) return 'openrouter';
  return null;
}

export function buildApiOutboundLink(
  apiModel: Pick<ApiModelPrice, 'id' | 'provider' | 'source_url' | 'model_slug'> &
    Partial<Pick<ApiModelPrice, 'display_name'>>,
  campaign: string,
  overrideInfo?: ApiProviderAffiliateInfo
): OutboundLinkSpec {
  const apiPid = resolveApiProviderId(apiModel);
  const info = overrideInfo ?? (apiPid && config.api_providers ? config.api_providers[apiPid] : undefined);
  const configured = isPartnerIdConfigured(info);

  // Preserve exact model/pricing page URL; inject partner param + SubID + UTMs when configured
  const targetBase = apiModel.source_url || info?.base_url || 'https://openrouter.ai/models';
  const url = new URL(targetBase);
  const subIdVal = sanitizeSubId(`${campaign}_${apiModel.model_slug || apiModel.id}`);
  let appliedSubId: string | null = null;

  if (configured && info && info.affiliate_param && info.affiliate_id) {
    url.searchParams.set('utm_source', config.site_utm_source);
    url.searchParams.set('utm_medium', config.site_utm_medium);
    url.searchParams.set('utm_campaign', campaign);
    url.searchParams.set('utm_content', apiModel.model_slug || apiModel.id);
    url.searchParams.set(info.affiliate_param.trim(), info.affiliate_id.trim());
    const subParam = (info.subid_param ?? '').trim();
    if (subParam.length > 0 && subIdVal.length > 0) {
      url.searchParams.set(subParam, subIdVal);
      appliedSubId = subIdVal;
    }
  }

  const providerName = info?.name ?? apiModel.provider;
  return {
    href: url.toString(),
    rel: configured ? 'sponsored noopener noreferrer' : 'noopener noreferrer',
    isAffiliate: configured,
    hasConfiguredPartnerId: configured,
    providerName,
    ctaLabel: configured ? `Open ${providerName} API` : 'Official rate',
    pricingSourceUrl: apiModel.source_url,
    subId: appliedSubId,
  };
}

/**
 * Cookieless, zero-PII outbound CTR telemetry via Cloudflare Pages Function (/api/out).
 * Uses navigator.sendBeacon so navigation is never delayed and fails silently if offline.
 */
export function trackOutboundClick(provider: string, placement: string, item?: string): void {
  if (typeof window === 'undefined' || typeof navigator === 'undefined') return;
  try {
    const payload = JSON.stringify({
      provider: sanitizeSubId(provider),
      placement: sanitizeSubId(placement),
      item: item ? sanitizeSubId(item) : '',
      path: window.location.pathname.slice(0, 96),
    });
    if (typeof navigator.sendBeacon === 'function') {
      const blob = new Blob([payload], { type: 'application/json' });
      navigator.sendBeacon('/api/out', blob);
    }
  } catch {
    // Never disrupt user navigation
  }
}

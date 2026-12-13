import affiliatesJson from '../../config/affiliates.json';
import type { BillingMode, GpuSlug, ProviderId } from './types';

export interface ProviderAffiliateInfo {
  name: string;
  program: string;
  signup_url: string;
  partner_portal: string | null;
  base_url: string;
  serverless_base_url?: string;
  pricing_source_url: string;
  affiliate_param: string | null;
  affiliate_id: string | null;
  is_affiliate: boolean;
  sea_brand_bidding_allowed: boolean;
  notes: string;
}

export interface OutboundLinkSpec {
  href: string;
  rel: string;
  isAffiliate: boolean;
  hasConfiguredPartnerId: boolean;
  providerName: string;
  ctaLabel: string;
  pricingSourceUrl: string;
}

const config = affiliatesJson as {
  site_utm_source: string;
  site_utm_medium: string;
  disclosure_short: string;
  providers: Record<ProviderId, ProviderAffiliateInfo>;
};

export function isPartnerIdConfigured(info: ProviderAffiliateInfo): boolean {
  const param = (info.affiliate_param ?? '').trim();
  const id = (info.affiliate_id ?? '').trim();
  return Boolean(info.is_affiliate) && param.length > 0 && id.length > 0 && !id.startsWith('REPLACE_');
}

export function hasAnyConfiguredAffiliate(): boolean {
  return Object.values(config.providers).some(isPartnerIdConfigured);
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

  if (configured && info.affiliate_param && info.affiliate_id) {
    url.searchParams.set(info.affiliate_param.trim(), info.affiliate_id.trim());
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
  };
}

import type { APIRoute } from 'astro';
import rawWeeklyBulletins from '../../data/history/weekly_bulletins.json';
import rawPriceHistory from '../../data/price_history.json';
import rawStaticRates from '../../data/verified_static_rates.json';
import { getAllInsights } from '../lib/insights';
import { LIVE_PRICES } from '../lib/prices-data';
import { BREAKEVEN_PAGES, COMPARE_PAGES, getAllStaticRoutes } from '../lib/seo-pages';

const STATIC_DOC_LASTMOD = '2026-12-14';
const VRAM_CALC_LASTMOD = '2026-12-22';
const BREAKEVEN_EDITORIAL_BASELINE = '2026-12-22';
const COMPARE_EDITORIAL_BASELINE = '2026-12-20';
const NOINDEX_ROUTES = new Set<string>(['/404']);

interface DailyHistoryEntry {
  date_utc: string;
  api_blended_3to1_per_1m?: Record<string, number>;
}

function maxIsoDate(...dates: (string | null | undefined)[]): string {
  let best = '2026-12-14';
  for (const d of dates) {
    if (typeof d === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(d) && d > best) {
      best = d;
    }
  }
  return best;
}

function buildApiMeaningfulChangeDates(): Map<string, string> {
  const entries = [...(rawPriceHistory as DailyHistoryEntry[])].sort((a, b) =>
    a.date_utc.localeCompare(b.date_utc)
  );
  const lastSeen = new Map<string, number>();
  const changeDate = new Map<string, string>();

  for (const entry of entries) {
    const apis = entry.api_blended_3to1_per_1m ?? {};
    for (const [slug, rate] of Object.entries(apis)) {
      if (typeof rate !== 'number' || rate <= 0) continue;
      const prev = lastSeen.get(slug);
      if (prev !== undefined && Math.abs(rate - prev) / prev >= 0.02) {
        changeDate.set(slug, entry.date_utc);
      }
      lastSeen.set(slug, rate);
    }
  }
  return changeDate;
}

export const GET: APIRoute = ({ site }) => {
  const origin = (site?.toString() ?? 'https://gpubreakeven.dev').replace(/\/$/, '');
  const liveDate = LIVE_PRICES.generated_at_utc.slice(0, 10);

  const allInsights = getAllInsights();
  const indexableInsights = allInsights.filter((a) => !/-w\d{2}$/i.test(a.slug));
  const insightByRoute = new Map(indexableInsights.map((a) => [`/insights/${a.slug}`, a]));
  const latestInsightDate = maxIsoDate(
    ...indexableInsights.map((a) => (a.kind === 'weekly_bulletin' ? a.datePublished : a.dateModified))
  );

  const staticApiVerified = new Map<string, string>();
  for (const api of rawStaticRates.direct_api_benchmarks ?? []) {
    if (api.id && api.last_verified_utc) {
      staticApiVerified.set(api.id, api.last_verified_utc.slice(0, 10));
    }
  }

  const staticProviderVerified = new Map<string, string>();
  for (const offer of rawStaticRates.gpu_offers ?? []) {
    if (offer.provider && offer.last_verified_utc) {
      const d = offer.last_verified_utc.slice(0, 10);
      staticProviderVerified.set(offer.provider, maxIsoDate(staticProviderVerified.get(offer.provider), d));
    }
  }

  const apiChangeDates = buildApiMeaningfulChangeDates();

  const gpuWeeklyMoveDates = new Map<string, string>();
  for (const b of rawWeeklyBulletins.bulletins ?? []) {
    for (const m of b.gpu_moves ?? []) {
      if (Math.abs(m.delta_pct) >= 3.0) {
        gpuWeeklyMoveDates.set(m.gpu_slug, maxIsoDate(gpuWeeklyMoveDates.get(m.gpu_slug), b.snapshot_date_utc));
      }
    }
  }

  const breakevenByRoute = new Map(BREAKEVEN_PAGES.map((p) => [`/breakeven/${p.slug}`, p]));
  const compareByRoute = new Map(COMPARE_PAGES.map((p) => [`/compare/${p.slug}`, p]));

  const routes = getAllStaticRoutes().filter(
    (route) => !NOINDEX_ROUTES.has(route) && !/-w\d{2}\/?$/i.test(route)
  );

  const xml = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
    ...routes.map((route) => {
      const loc = route === '/' ? `${origin}/` : `${origin}${route}`;
      const insight = insightByRoute.get(route);
      const bePage = breakevenByRoute.get(route);
      const cmpPage = compareByRoute.get(route);

      let lastmod = liveDate;
      let changefreq = 'daily';

      if (route === '/legal' || route === '/methodology') {
        lastmod = STATIC_DOC_LASTMOD;
        changefreq = 'monthly';
      } else if (route === '/vram-calculator') {
        lastmod = VRAM_CALC_LASTMOD;
        changefreq = 'weekly';
      } else if (route === '/insights') {
        lastmod = latestInsightDate;
        changefreq = 'daily';
      } else if (insight) {
        lastmod = insight.kind === 'weekly_bulletin' ? insight.datePublished : insight.dateModified;
        changefreq = 'weekly';
      } else if (bePage) {
        const apiId = bePage.defaultCalculator.apiModelId;
        const apiModel = apiId ? LIVE_PRICES.api_models.find((m) => m.id === apiId) : undefined;
        lastmod = maxIsoDate(
          BREAKEVEN_EDITORIAL_BASELINE,
          apiId ? staticApiVerified.get(apiId) : null,
          apiModel ? apiChangeDates.get(apiModel.model_slug) : null
        );
        changefreq = 'weekly';
      } else if (cmpPage) {
        lastmod = maxIsoDate(
          COMPARE_EDITORIAL_BASELINE,
          cmpPage.leftProvider ? staticProviderVerified.get(cmpPage.leftProvider) : null,
          cmpPage.rightProvider ? staticProviderVerified.get(cmpPage.rightProvider) : null,
          cmpPage.leftGpu ? gpuWeeklyMoveDates.get(cmpPage.leftGpu) : null,
          cmpPage.rightGpu ? gpuWeeklyMoveDates.get(cmpPage.rightGpu) : null
        );
        changefreq = 'weekly';
      } else if (route === '/' || route === '/prices' || route.startsWith('/gpu/')) {
        lastmod = liveDate;
        changefreq = 'daily';
      }

      const priority =
        route === '/'
          ? '1.0'
          : route === '/vram-calculator'
          ? '0.95'
          : route === '/legal'
          ? '0.5'
          : route === '/insights' || route === '/prices' || route.startsWith('/breakeven/')
          ? '0.9'
          : route.startsWith('/insights/')
          ? '0.88'
          : '0.8';

      return `  <url><loc>${loc}</loc><lastmod>${lastmod}</lastmod><changefreq>${changefreq}</changefreq><priority>${priority}</priority></url>`;
    }),
    '</urlset>',
    '',
  ].join('\n');

  return new Response(xml, {
    headers: { 'Content-Type': 'application/xml; charset=utf-8' },
  });
};

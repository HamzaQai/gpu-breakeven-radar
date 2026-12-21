import type { APIRoute } from 'astro';
import { getAllInsights } from '../lib/insights';
import { LIVE_PRICES } from '../lib/prices-data';
import { getAllStaticRoutes } from '../lib/seo-pages';

const STATIC_DOC_LASTMOD = '2026-12-14';

export const GET: APIRoute = ({ site }) => {
  const origin = (site?.toString() ?? 'https://gpubreakeven.dev').replace(/\/$/, '');
  const liveDate = LIVE_PRICES.generated_at_utc.slice(0, 10);
  const insightByRoute = new Map(
    getAllInsights().map((a) => [`/insights/${a.slug}`, a])
  );
  const routes = getAllStaticRoutes();

  const xml = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
    ...routes.map((route) => {
      const loc = route === '/' ? `${origin}/` : `${origin}${route}`;
      const insight = insightByRoute.get(route);

      let lastmod = liveDate;
      let changefreq = 'daily';
      if (route === '/legal' || route === '/methodology') {
        lastmod = STATIC_DOC_LASTMOD;
        changefreq = 'monthly';
      } else if (insight) {
        lastmod = insight.kind === 'weekly_bulletin' ? insight.datePublished : insight.dateModified;
        changefreq = insight.kind === 'weekly_bulletin' ? 'weekly' : 'weekly';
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

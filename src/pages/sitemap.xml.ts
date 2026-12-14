import type { APIRoute } from 'astro';
import { LIVE_PRICES } from '../lib/prices-data';
import { getAllStaticRoutes } from '../lib/seo-pages';

export const GET: APIRoute = ({ site }) => {
  const origin = (site?.toString() ?? 'https://gpubreakeven.dev').replace(/\/$/, '');
  const lastmod = LIVE_PRICES.generated_at_utc.slice(0, 10);
  const routes = getAllStaticRoutes();

  const xml = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
    ...routes.map((route) => {
      const loc = route === '/' ? `${origin}/` : `${origin}${route}`;
      const priority =
        route === '/'
          ? '1.0'
          : route === '/vram-calculator'
          ? '0.95'
          : route === '/legal'
          ? '0.5'
          : route === '/prices' || route.startsWith('/breakeven/')
          ? '0.9'
          : '0.8';
      return `  <url><loc>${loc}</loc><lastmod>${lastmod}</lastmod><changefreq>daily</changefreq><priority>${priority}</priority></url>`;
    }),
    '</urlset>',
    '',
  ].join('\n');

  return new Response(xml, {
    headers: { 'Content-Type': 'application/xml; charset=utf-8' },
  });
};

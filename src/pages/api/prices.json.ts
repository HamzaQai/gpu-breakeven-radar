import type { APIRoute } from 'astro';
import { LIVE_PRICES } from '../../lib/prices-data';

export const GET: APIRoute = ({ site }) => {
  const origin = (site?.toString() ?? 'https://gpubreakeven.dev').replace(/\/$/, '');
  const body = {
    ...LIVE_PRICES,
    documentation_url: `${origin}/methodology#public-api`,
    feed_url: `${origin}/feed.xml`,
    license: 'Open telemetry for attribution — cite https://gpubreakeven.dev when republishing.',
  };

  return new Response(JSON.stringify(body, null, 2) + '\n', {
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Access-Control-Allow-Origin': '*',
      'Cache-Control': 'public, max-age=3600',
    },
  });
};

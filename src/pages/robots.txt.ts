import type { APIRoute } from 'astro';

export const GET: APIRoute = ({ site }) => {
  const origin = (site?.toString() ?? 'https://gpubreakeven.dev').replace(/\/$/, '');
  const body = [
    '# GPU Break-Even Radar — Open Indexing Policy (Search + AI Search Engines)',
    'User-agent: *',
    'Allow: /',
    'Disallow: /go/',
    'Disallow: /api/out',
    '',
    'User-agent: GPTBot',
    'Allow: /',
    'Disallow: /go/',
    'Disallow: /api/out',
    '',
    'User-agent: OAI-SearchBot',
    'Allow: /',
    'Disallow: /go/',
    'Disallow: /api/out',
    '',
    'User-agent: ChatGPT-User',
    'Allow: /',
    'Disallow: /go/',
    'Disallow: /api/out',
    '',
    'User-agent: PerplexityBot',
    'Allow: /',
    'Disallow: /go/',
    'Disallow: /api/out',
    '',
    'User-agent: ClaudeBot',
    'Allow: /',
    'Disallow: /go/',
    'Disallow: /api/out',
    '',
    'User-agent: anthropic-ai',
    'Allow: /',
    'Disallow: /go/',
    'Disallow: /api/out',
    '',
    'User-agent: Google-Extended',
    'Allow: /',
    'Disallow: /go/',
    'Disallow: /api/out',
    '',
    `Sitemap: ${origin}/sitemap.xml`,
    '',
  ].join('\n');

  return new Response(body, {
    headers: { 'Content-Type': 'text/plain; charset=utf-8' },
  });
};

// Cloudflare Pages Function: Cookieless, zero-PII outbound click CTR beacon (/api/out).
// Counts outbound clicks by provider, placement, and page into env.CLICK_METRICS KV (when bound)
// and emits structured zero-PII JSON logs to Cloudflare Real-Time Logs. Never reads IP/cookies/UA.

import { isBotOrQaRequest } from '../go/[provider].js';

const ALLOWED_PROVIDERS = new Set([
  'runpod',
  'digitalocean',
  'vultr',
  'vastai',
  'lambda',
  'modal',
  'together',
  'openrouter',
  'fireworks',
  'groq',
  'openai',
  'anthropic',
  'google',
  'deepseek',
  'mistral',
  'api',
]);

function cleanToken(val, maxLen = 48) {
  return String(val ?? '')
    .toLowerCase()
    .replace(/[^a-z0-9_/-]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, maxLen);
}

export async function onRequestPost(context) {
  const { request, env } = context;

  let body;
  try {
    const text = await request.text();
    if (!text || text.length > 512) {
      return new Response(null, { status: 400, headers: { 'Cache-Control': 'no-store' } });
    }
    body = JSON.parse(text);
  } catch {
    return new Response(null, { status: 400, headers: { 'Cache-Control': 'no-store' } });
  }

  const provider = cleanToken(body.provider, 24);
  if (!ALLOWED_PROVIDERS.has(provider)) {
    return new Response(null, { status: 400, headers: { 'Cache-Control': 'no-store' } });
  }

  const reqUrl = new URL(request.url);
  const botOrQa = isBotOrQaRequest(request, reqUrl);

  const placement = cleanToken(body.placement, 64) || 'unknown';
  const item = cleanToken(body.item, 32) || 'none';
  const path = cleanToken(body.path, 80) || '/';
  const day = new Date().toISOString().slice(0, 10);

  if (botOrQa) {
    return new Response(null, {
      status: 204,
      headers: {
        'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff',
        'X-Click-Filtered': 'bot-or-qa',
      },
    });
  }

  // Zero-PII structured event log (visible immediately in Cloudflare Pages Real-Time Logs)
  console.log(
    JSON.stringify({
      event: 'outbound_click',
      day,
      provider,
      placement,
      item,
      path,
    })
  );

  // Optional KV counter when CLICK_METRICS namespace is bound in Cloudflare Pages settings
  if (env && env.CLICK_METRICS && typeof env.CLICK_METRICS.get === 'function') {
    const kvKey = `ctr:${day}:${provider}:${placement}`;
    context.waitUntil(
      (async () => {
        try {
          const cur = Number((await env.CLICK_METRICS.get(kvKey)) || '0');
          await env.CLICK_METRICS.put(kvKey, String(cur + 1), { expirationTtl: 60 * 60 * 24 * 90 });
        } catch {
          // Non-fatal
        }
      })()
    );
  }

  return new Response(null, {
    status: 204,
    headers: {
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
    },
  });
}

export function onRequestGet() {
  return new Response(JSON.stringify({ status: 'ok', pii: false, cookies: false }), {
    status: 200,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
    },
  });
}

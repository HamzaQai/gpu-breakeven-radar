// Cloudflare Pages Function: Strict allowlisted zero-PII affiliate redirector (/go/[provider]).
// Supports optional CLICK_METRICS KV counter + clean SubID/UTM forwarding for external shares/RFCs.

const ALLOWLIST = {
  runpod: {
    base: 'https://www.runpod.io/console/gpu-cloud',
    serverless: 'https://www.runpod.io/console/serverless',
    param: 'ref',
    id: '3zgp4bxj',
    subidParam: 'subId1',
  },
  digitalocean: {
    base: 'https://www.digitalocean.com/products/gpu-droplets',
    param: 'refcode',
    id: 'd998a6aed792',
    subidParam: 'sid',
  },
  vultr: {
    base: 'https://www.vultr.com/products/cloud-gpu/',
    param: 'ref',
    id: '9942246-9J',
    subidParam: 'aff_sub',
  },
  vastai: {
    base: 'https://cloud.vast.ai/create/',
    param: 'ref_id',
    id: '917648',
    subidParam: 'subid',
  },
  lambda: {
    base: 'https://lambda.ai/pricing',
    param: null,
    id: null,
    subidParam: null,
  },
  modal: {
    base: 'https://modal.com/pricing',
    param: null,
    id: null,
    subidParam: null,
  },
  novita: {
    base: 'https://novita.ai/pricing',
    param: 'ref',
    id: 'zdawmdj',
    subidParam: 'utm_campaign',
  },
};

const BOT_UA_RE = /bot|crawl|spider|slurp|bingpreview|headlesschrome|playwright|puppeteer|lighthouse|curl|wget|python-requests|httpx|aiohttp|go-http-client|facebookexternalhit|twitterbot|linkedinbot|slackbot|discordbot|whatsapp|telegrambot|uptimerobot|ahrefs|semrush|mj12|bytespider/i;

export function isBotOrQaRequest(request, urlObj) {
  if (!request) return false;
  const method = String(request.method || 'GET').toUpperCase();
  if (method === 'HEAD') return true;
  if (urlObj?.searchParams?.get('qa') === '1') return true;
  const ua = request.headers?.get?.('user-agent') || '';
  if (!ua) return false;
  return BOT_UA_RE.test(ua);
}

function cleanToken(val, maxLen = 64) {
  return String(val ?? '')
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, maxLen);
}

export async function onRequestGet(context) {
  const { params, request, env } = context;
  const provider = cleanToken(params.provider, 24);
  const spec = Object.hasOwn(ALLOWLIST, provider) ? ALLOWLIST[provider] : null;

  if (!spec) {
    return new Response('Unknown provider', {
      status: 404,
      headers: {
        'Cache-Control': 'no-store',
        'X-Robots-Tag': 'noindex, nofollow',
      },
    });
  }

  const reqUrl = new URL(request.url);
  const botOrQa = isBotOrQaRequest(request, reqUrl);
  const mode = cleanToken(reqUrl.searchParams.get('mode'), 24);
  const placement = cleanToken(reqUrl.searchParams.get('p') || reqUrl.searchParams.get('campaign'), 64) || 'go_redirect';
  const gpu = cleanToken(reqUrl.searchParams.get('gpu'), 24);

  const target = new URL(mode === 'serverless' && spec.serverless ? spec.serverless : spec.base);
  target.searchParams.set('utm_source', 'gpubreakeven');
  target.searchParams.set('utm_medium', 'calculator');
  target.searchParams.set('utm_campaign', placement);
  if (gpu) target.searchParams.set('utm_content', gpu);
  if (!botOrQa && spec.param && spec.id) {
    target.searchParams.set(spec.param, spec.id);
    if (spec.subidParam) {
      target.searchParams.set(spec.subidParam, cleanToken(gpu ? `${placement}_${gpu}` : placement, 64));
    }
  }

  const day = new Date().toISOString().slice(0, 10);
  if (botOrQa) {
    console.log(JSON.stringify({ event: 'go_redirect_filtered', bot_filtered: true, day, provider, placement, gpu: gpu || 'none' }));
  } else {
    console.log(JSON.stringify({ event: 'go_redirect', day, provider, placement, gpu: gpu || 'none' }));
  }

  if (!botOrQa && env && env.CLICK_METRICS && typeof env.CLICK_METRICS.get === 'function') {
    const kvKey = `go:${day}:${provider}:${placement}`;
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

  const headers = {
    Location: target.toString(),
    'Cache-Control': 'no-store',
    'X-Robots-Tag': 'noindex, nofollow',
    'Referrer-Policy': 'strict-origin-when-cross-origin',
  };
  if (botOrQa) {
    headers['X-Click-Filtered'] = 'bot-or-qa';
  }

  return new Response(null, {
    status: 302,
    headers,
  });
}

export const onRequestHead = onRequestGet;

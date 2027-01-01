import { describe, expect, it } from 'vitest';
import routesConfig from '../public/_routes.json';
import { onRequestGet as goGet, onRequestHead as goHead } from '../functions/go/[provider].js';
import { onRequestPost as outPost } from '../functions/api/out.js';

describe('Anti-Bot & QA Click Bypass + _routes.json guard (GPU Break-Even)', () => {
  it('strips referral IDs and skips KV writes for bots, HeadlessChrome, HEAD, and ?qa=1', async () => {
    let kvPuts = 0;
    const waitUntilPromises: Promise<unknown>[] = [];
    const env = {
      CLICK_METRICS: {
        get: async () => '0',
        put: async () => {
          kvPuts++;
        },
      },
    };
    const waitUntil = (p: Promise<unknown>) => {
      waitUntilPromises.push(p);
    };

    const humanResp = await goGet({
      params: { provider: 'vastai' },
      request: new Request('https://gpubreakeven.dev/go/vastai?p=home', {
        headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/131.0.0.0' },
      }),
      env,
      waitUntil,
    });
    await Promise.all(waitUntilPromises);
    expect(humanResp.status).toBe(302);
    expect(humanResp.headers.get('X-Robots-Tag')).toBe('noindex, nofollow');
    expect(humanResp.headers.get('X-Click-Filtered')).toBeNull();
    expect(humanResp.headers.get('Location')).toContain('ref_id=917648');
    expect(kvPuts).toBe(1);

    for (const req of [
      new Request('https://gpubreakeven.dev/go/vastai?p=home&qa=1', { headers: { 'User-Agent': 'Mozilla/5.0 Chrome/131.0' } }),
      new Request('https://gpubreakeven.dev/go/runpod?p=home', { headers: { 'User-Agent': 'Googlebot/2.1' } }),
      new Request('https://gpubreakeven.dev/go/vastai?p=home', { headers: { 'User-Agent': 'Mozilla/5.0 HeadlessChrome/131.0' } }),
      new Request('https://gpubreakeven.dev/go/vastai?p=home', { method: 'HEAD' }),
    ]) {
      const resp = await goGet({ params: { provider: req.url.includes('runpod') ? 'runpod' : 'vastai' }, request: req, env, waitUntil });
      expect(resp.status).toBe(302);
      expect(resp.headers.get('X-Click-Filtered')).toBe('bot-or-qa');
      expect(resp.headers.get('Location')).not.toContain('ref_id=');
      expect(resp.headers.get('Location')).not.toContain('3zgp4bxj');
    }

    const headResp = await goHead({
      params: { provider: 'vastai' },
      request: new Request('https://gpubreakeven.dev/go/vastai', { method: 'HEAD' }),
      env,
      waitUntil,
    });
    expect(headResp.status).toBe(302);
    expect(headResp.headers.get('X-Click-Filtered')).toBe('bot-or-qa');

    const botOut = await outPost({
      request: new Request('https://gpubreakeven.dev/api/out', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'User-Agent': 'Playwright/1.49' },
        body: JSON.stringify({ provider: 'vastai', placement: 'home' }),
      }),
      env,
      waitUntil,
    });
    expect(botOut.status).toBe(204);
    expect(botOut.headers.get('X-Click-Filtered')).toBe('bot-or-qa');
    expect(kvPuts).toBe(1);

    expect(routesConfig.version).toBe(1);
    expect(routesConfig.include).toEqual(['/*']);
    expect(routesConfig.exclude).toContain('/_astro/*');
    expect(routesConfig.exclude).toContain('/api/prices.json');
    expect(routesConfig.exclude).not.toContain('/go/*');
    expect(routesConfig.exclude).not.toContain('/api/out');

    for (const badSlug of ['constructor', '__proto__', 'toString']) {
      const badResp = await goGet({
        params: { provider: badSlug },
        request: new Request(`https://gpubreakeven.dev/go/${badSlug}?p=home`),
        env,
        waitUntil,
      });
      expect(badResp.status, badSlug).toBe(404);
      expect(badResp.headers.get('X-Robots-Tag')).toBe('noindex, nofollow');
    }
  });
});

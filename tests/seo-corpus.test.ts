import { execSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { beforeAll, describe, expect, it } from 'vitest';
import { LIVE_PRICES } from '../src/lib/prices-data';

const ROOT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DIST_DIR = path.join(ROOT_DIR, 'dist');
const SITE_ORIGIN = 'https://gpubreakeven.dev';

interface BuiltPageAudit {
  route: string;
  filePath: string;
  title: string;
  description: string;
  canonical: string;
  ogImage: string;
  robotsMeta: string;
  noindex: boolean;
  figureCount: number;
  jsonLdBlocks: unknown[];
  goLinks: { href: string; rel: string }[];
  internalHrefs: string[];
  mainText: string;
  words: string[];
  shingles3: Set<string>;
  termFreq: Map<string, number>;
}

function decodeHtmlEntities(raw: string): string {
  const named: Record<string, string> = {
    '&amp;': '&',
    '&lt;': '<',
    '&gt;': '>',
    '&quot;': '"',
    '&#39;': "'",
    '&apos;': "'",
    '&nbsp;': ' ',
    '&middot;': '·',
    '&mdash;': '—',
    '&ndash;': '–',
    '&rarr;': '→',
    '&larr;': '←',
  };
  return raw
    .replace(/&(amp|lt|gt|quot|apos|nbsp|middot|mdash|ndash|rarr|larr|#39);/g, (m) => named[m] ?? m)
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex) => String.fromCodePoint(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, dec) => String.fromCodePoint(parseInt(dec, 10)));
}

function listHtmlFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      out.push(...listHtmlFiles(full));
    } else if (entry.isFile() && entry.name.endsWith('.html')) {
      out.push(full);
    }
  }
  return out.sort();
}

function routeFromHtmlPath(filePath: string): string {
  const rel = path.relative(DIST_DIR, filePath).split(path.sep).join('/');
  if (rel === 'index.html') return '/';
  if (rel.endsWith('/index.html')) return `/${rel.slice(0, -'/index.html'.length)}`;
  if (rel.endsWith('.html')) return `/${rel.slice(0, -'.html'.length)}`;
  return `/${rel}`;
}

function extractMainVisibleText(html: string): string {
  const mainMatch = /<main\b[^>]*>([\s\S]*?)<\/main>/i.exec(html);
  const region = mainMatch ? mainMatch[1] : html;
  const cleaned = region
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, ' ')
    .replace(/<noscript\b[^>]*>[\s\S]*?<\/noscript>/gi, ' ')
    .replace(/<svg\b[^>]*>[\s\S]*?<\/svg>/gi, ' ')
    .replace(/<[^>]+>/g, ' ');
  return decodeHtmlEntities(cleaned).replace(/\s+/g, ' ').trim();
}

function tokenizeWords(text: string): string[] {
  return text.toLowerCase().match(/[a-z0-9]+/g) ?? [];
}

function buildShingles(words: string[], k = 3): Set<string> {
  if (words.length < k) return new Set([words.join(' ')]);
  const s = new Set<string>();
  for (let i = 0; i <= words.length - k; i++) {
    s.add(`${words[i]} ${words[i + 1]} ${words[i + 2]}`);
  }
  return s;
}

function jaccardSimilarity(a: Set<string>, b: Set<string>): number {
  if (a.size === 0 && b.size === 0) return 1;
  if (a.size === 0 || b.size === 0) return 0;
  const [small, large] = a.size <= b.size ? [a, b] : [b, a];
  let inter = 0;
  for (const item of small) {
    if (large.has(item)) inter++;
  }
  return inter / (a.size + b.size - inter);
}

function extractAttr(tag: string, attr: string): string {
  const dq = new RegExp(`\\b${attr}\\s*=\\s*"([^"]*)"`, 'i').exec(tag);
  if (dq) return decodeHtmlEntities(dq[1]);
  const sq = new RegExp(`\\b${attr}\\s*=\\s*'([^']*)'`, 'i').exec(tag);
  if (sq) return decodeHtmlEntities(sq[1]);
  return '';
}

function parseBuiltPage(filePath: string): BuiltPageAudit {
  const raw = fs.readFileSync(filePath, 'utf-8');
  const route = routeFromHtmlPath(filePath);

  const titleMatch = /<title>([\s\S]*?)<\/title>/i.exec(raw);
  const title = titleMatch ? decodeHtmlEntities(titleMatch[1]).trim() : '';

  let description = '';
  let robotsMeta = '';
  let noindex = false;
  let ogImage = '';
  for (const metaTag of raw.match(/<meta\b[^>]*>/gi) ?? []) {
    const name = extractAttr(metaTag, 'name').toLowerCase();
    const prop = extractAttr(metaTag, 'property').toLowerCase();
    const content = extractAttr(metaTag, 'content');
    if (name === 'description') description = content.trim();
    if (name === 'robots') {
      robotsMeta = content.trim();
      if (content.toLowerCase().includes('noindex')) noindex = true;
    }
    if (prop === 'og:image') ogImage = content.trim();
  }

  const figureCount = (raw.match(/<figure\b/gi) ?? []).length;

  let canonical = '';
  for (const linkTag of raw.match(/<link\b[^>]*>/gi) ?? []) {
    if (extractAttr(linkTag, 'rel').toLowerCase() === 'canonical') {
      canonical = extractAttr(linkTag, 'href').trim();
    }
  }

  const jsonLdBlocks: unknown[] = [];
  const ldRegex = /<script\b[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi;
  let ldMatch: RegExpExecArray | null;
  while ((ldMatch = ldRegex.exec(raw)) !== null) {
    jsonLdBlocks.push(JSON.parse(ldMatch[1]));
  }

  const goLinks: { href: string; rel: string }[] = [];
  const internalHrefs: string[] = [];
  for (const aTag of raw.match(/<a\b[^>]*>/gi) ?? []) {
    const href = extractAttr(aTag, 'href').trim();
    if (!href) continue;
    const rel = extractAttr(aTag, 'rel').trim();
    if (href.startsWith('/go/') || href.startsWith(`${SITE_ORIGIN}/go/`)) {
      goLinks.push({ href, rel });
    }
    if (href.startsWith('/') && !href.startsWith('//')) {
      const cleanPath = href.split('#')[0].split('?')[0];
      const normalized = cleanPath.length > 1 && cleanPath.endsWith('/') ? cleanPath.slice(0, -1) : cleanPath || '/';
      internalHrefs.push(normalized);
    } else if (href.startsWith(SITE_ORIGIN)) {
      const sub = href.slice(SITE_ORIGIN.length) || '/';
      const cleanPath = sub.split('#')[0].split('?')[0];
      const normalized = cleanPath.length > 1 && cleanPath.endsWith('/') ? cleanPath.slice(0, -1) : cleanPath || '/';
      internalHrefs.push(normalized);
    }
  }

  const mainText = extractMainVisibleText(raw);
  const words = tokenizeWords(mainText);
  const termFreq = new Map<string, number>();
  for (const w of words) {
    termFreq.set(w, (termFreq.get(w) ?? 0) + 1);
  }

  return {
    route,
    filePath,
    title,
    description,
    canonical,
    ogImage,
    robotsMeta,
    noindex,
    figureCount,
    jsonLdBlocks,
    goLinks,
    internalHrefs,
    mainText,
    words,
    shingles3: buildShingles(words, 3),
    termFreq,
  };
}

describe('Full-Corpus Built dist/ SEO & Content Integrity Regression Suite', () => {
  const pages = new Map<string, BuiltPageAudit>();
  let sitemapEntries: { loc: string; lastmod: string }[] = [];
  let ogImageExists = false;
  let ogImageSize = 0;

  beforeAll(() => {
    const idxFile = path.join(DIST_DIR, 'index.html');
    const smFile = path.join(DIST_DIR, 'sitemap.xml');
    let needsBuild = !fs.existsSync(smFile) || !fs.existsSync(idxFile);
    if (!needsBuild) {
      const distMtime = fs.statSync(idxFile).mtimeMs;
      const latestSrcMtime = (dir: string): number => {
        let max = 0;
        for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
          const full = path.join(dir, entry.name);
          max = Math.max(max, entry.isDirectory() ? latestSrcMtime(full) : fs.statSync(full).mtimeMs);
        }
        return max;
      };
      if (Math.max(latestSrcMtime(path.join(ROOT_DIR, 'src')), latestSrcMtime(path.join(ROOT_DIR, 'data'))) > distMtime) {
        needsBuild = true;
      }
    }
    if (needsBuild) {
      execSync('npx astro build', { cwd: ROOT_DIR, stdio: 'pipe' });
    }

    for (const file of listHtmlFiles(DIST_DIR)) {
      const parsed = parseBuiltPage(file);
      pages.set(parsed.route, parsed);
    }

    const ogFile = path.join(DIST_DIR, 'og-image.png');
    ogImageExists = fs.existsSync(ogFile);
    ogImageSize = ogImageExists ? fs.statSync(ogFile).size : 0;

    const sitemapXml = fs.readFileSync(path.join(DIST_DIR, 'sitemap.xml'), 'utf-8');
    const urlRegex = /<url>\s*<loc>([^<]+)<\/loc>\s*<lastmod>([^<]+)<\/lastmod>[\s\S]*?<\/url>/g;
    let m: RegExpExecArray | null;
    while ((m = urlRegex.exec(sitemapXml)) !== null) {
      sitemapEntries.push({ loc: m[1].trim(), lastmod: m[2].trim() });
    }
  });

  it('guarantees exact sitemap <loc> parity, 0 slash/canonical mismatches, and 0 noindex routes in sitemap', () => {
    expect(pages.size).toBeGreaterThanOrEqual(75);
    const indexablePages = [...pages.values()].filter((p) => !p.noindex);
    const noindexPages = [...pages.values()].filter((p) => p.noindex);
    expect(noindexPages.map((p) => p.route)).toContain('/404');

    // D-004 & D-008: 0 indexable pages may match ISO-week *-wNN routes (historical weeklies stay built with noindex, follow)
    const indexableIsoWeekRoutes = indexablePages.filter((p) => /-w\d{2}\/?$/i.test(p.route));
    expect(indexableIsoWeekRoutes.map((p) => p.route)).toEqual([]);
    expect(noindexPages.some((p) => /-w\d{2}$/i.test(p.route))).toBe(true);

    const expectedLocs = new Set<string>();
    for (const p of indexablePages) {
      const expectedCanonical = p.route === '/' ? `${SITE_ORIGIN}/` : `${SITE_ORIGIN}${p.route}`;
      expect(p.canonical, `${p.route} canonical mismatch`).toBe(expectedCanonical);
      expectedLocs.add(expectedCanonical);
    }

    const sitemapLocs = sitemapEntries.map((e) => e.loc);
    expect(new Set(sitemapLocs).size).toBe(sitemapLocs.length);

    for (const loc of sitemapLocs) {
      if (loc !== `${SITE_ORIGIN}/`) {
        expect(loc.endsWith('/'), `Trailing slash in sitemap loc: ${loc}`).toBe(false);
      }
      const route = loc === `${SITE_ORIGIN}/` ? '/' : loc.slice(SITE_ORIGIN.length);
      const page = pages.get(route);
      expect(page, `Sitemap loc missing built HTML: ${loc}`).toBeDefined();
      expect(page?.noindex, `Noindex page leaked into sitemap: ${loc}`).toBe(false);
    }

    expect(new Set(sitemapLocs)).toEqual(expectedLocs);
  });

  it('enforces unique <title> (32..64c indexable, 30..65c all) and unique <meta description> (105..160c indexable, 95..165c all)', () => {
    const seenTitles = new Map<string, string>();
    const seenDescs = new Map<string, string>();

    for (const p of pages.values()) {
      expect(p.title.length, `${p.route} title too short (${p.title.length}): "${p.title}"`).toBeGreaterThanOrEqual(
        p.noindex ? 30 : 32
      );
      expect(p.title.length, `${p.route} title too long (${p.title.length}): "${p.title}"`).toBeLessThanOrEqual(
        p.noindex ? 65 : 64
      );
      expect(seenTitles.has(p.title), `Duplicate <title> "${p.title}" on ${p.route} and ${seenTitles.get(p.title)}`).toBe(
        false
      );
      seenTitles.set(p.title, p.route);

      expect(
        p.description.length,
        `${p.route} description too short (${p.description.length}): "${p.description}"`
      ).toBeGreaterThanOrEqual(p.noindex ? 95 : 105);
      expect(
        p.description.length,
        `${p.route} description too long (${p.description.length}): "${p.description}"`
      ).toBeLessThanOrEqual(p.noindex ? 165 : 160);
      expect(
        seenDescs.has(p.description),
        `Duplicate <meta description> on ${p.route} and ${seenDescs.get(p.description)}`
      ).toBe(false);
      seenDescs.set(p.description, p.route);
    }
  });

  it('verifies 100% of built pages declare og:image, article pages have bespoke 1200x630 PNGs + >=2 <figure> charts, and max-image-preview:large + .well-known/llms.txt exist', () => {
    expect(ogImageExists).toBe(true);
    expect(ogImageSize).toBeGreaterThan(5_000);

    // Verify dist/.well-known/llms.txt and dist/robots.txt (ChatGPT-User)
    const wellKnownLlmsPath = path.join(DIST_DIR, '.well-known', 'llms.txt');
    expect(fs.existsSync(wellKnownLlmsPath), 'dist/.well-known/llms.txt missing').toBe(true);
    expect(fs.statSync(wellKnownLlmsPath).size).toBeGreaterThan(1_000);
    const wellKnownLlms = fs.readFileSync(wellKnownLlmsPath, 'utf-8');
    const rootLlms = fs.readFileSync(path.join(DIST_DIR, 'llms.txt'), 'utf-8');
    expect(wellKnownLlms).toBe(rootLlms);

    const robotsTxt = fs.readFileSync(path.join(DIST_DIR, 'robots.txt'), 'utf-8');
    expect(robotsTxt).toContain('User-agent: ChatGPT-User');

    const seenArticleOgImages = new Set<string>();
    let articlePageCount = 0;

    for (const p of pages.values()) {
      if (p.noindex) {
        expect(p.robotsMeta.toLowerCase()).toContain('noindex');
      } else {
        expect(
          p.robotsMeta,
          `${p.route} missing max-image-preview:large in <meta name="robots">`
        ).toContain('max-image-preview:large');
      }

      if (p.route.startsWith('/insights/')) {
        articlePageCount++;
        const slug = p.route.slice('/insights/'.length);
        const expectedArticleOg = `${SITE_ORIGIN}/og/articles/${slug}.png`;

        expect(p.figureCount, `${p.route} must render >= 2 <figure> charts`).toBeGreaterThanOrEqual(2);
        expect(p.ogImage, `${p.route} must have unique per-article og:image`).toBe(expectedArticleOg);
        expect(seenArticleOgImages.has(p.ogImage), `Duplicate article og:image ${p.ogImage}`).toBe(false);
        seenArticleOgImages.add(p.ogImage);

        // Verify TechArticle JSON-LD image matches unique per-article OG PNG
        const flatLd = p.jsonLdBlocks.flatMap((b) => (Array.isArray(b) ? b : [b])) as Record<string, unknown>[];
        const techArticle = flatLd.find((node) => node && node['@type'] === 'TechArticle');
        expect(techArticle, `${p.route} missing TechArticle JSON-LD`).toBeDefined();
        const ldImg = techArticle?.image;
        const ldImgUrl =
          typeof ldImg === 'string'
            ? ldImg
            : ldImg && typeof ldImg === 'object'
            ? String((ldImg as Record<string, unknown>).url ?? '')
            : '';
        expect(ldImgUrl, `${p.route} TechArticle JSON-LD image mismatch`).toBe(expectedArticleOg);

        // Verify physical dist/og/articles/<slug>.png exists, has PNG magic bytes (89 50 4E 47), IHDR 1200x630, and size > 5000 bytes
        const pngDiskPath = path.join(DIST_DIR, 'og', 'articles', `${slug}.png`);
        expect(fs.existsSync(pngDiskPath), `Missing physical PNG: ${pngDiskPath}`).toBe(true);
        const pngBuf = fs.readFileSync(pngDiskPath);
        expect(pngBuf.length, `${pngDiskPath} size <= 5000 bytes`).toBeGreaterThan(5_000);
        expect(pngBuf[0]).toBe(0x89);
        expect(pngBuf[1]).toBe(0x50);
        expect(pngBuf[2]).toBe(0x4e);
        expect(pngBuf[3]).toBe(0x47);
        expect(pngBuf.subarray(12, 16).toString('ascii')).toBe('IHDR');
        expect(pngBuf.readUInt32BE(16)).toBe(1200);
        expect(pngBuf.readUInt32BE(20)).toBe(630);
      } else {
        expect(p.ogImage, `${p.route} missing default og:image`).toBe(`${SITE_ORIGIN}/og-image.png`);
      }
    }

    expect(articlePageCount).toBeGreaterThanOrEqual(13);

    // D-006: Verify built /prices HTML renders real source-verified Novita AI rows and active ref=zdawmdj affiliate links
    const pricesPage = pages.get('/prices');
    expect(pricesPage, 'Missing built /prices page').toBeDefined();
    const pricesRawHtml = fs.readFileSync(pricesPage!.filePath, 'utf-8');
    expect(pricesRawHtml).toContain('DeepSeek V4.1 Flash (Novita AI)');
    expect(pricesRawHtml).not.toMatch(/(DeepSeek-V3|DeepSeek-R1|Llama 3\.3 70B)[^<]*\(Novita AI\)/);
    expect(pricesRawHtml).toContain('ref=zdawmdj');

    // Enforce 3-gram Jaccard < 0.18 for the 2 new pillar studies against ALL other built pages
    const newStudyRoutes = [
      '/insights/qwen-72b-32b-vllm-self-hosting-gpu-cost',
      '/insights/rtx-5090-vs-rtx-4090-vs-l40s-llm-inference-tco',
    ];
    for (const targetRoute of newStudyRoutes) {
      const targetPage = pages.get(targetRoute);
      expect(targetPage, `Missing new pillar study ${targetRoute}`).toBeDefined();
      for (const other of pages.values()) {
        if (other.route === targetRoute) continue;
        const sim = jaccardSimilarity(targetPage!.shingles3, other.shingles3);
        expect(
          sim,
          `${targetRoute} vs ${other.route} 3-gram Jaccard ${sim.toFixed(3)} >= 0.18`
        ).toBeLessThan(0.18);
      }
    }
  });

  it('eliminates all JSON-LD Offer/Product without image and guarantees Dataset license & creator', () => {
    const defects: string[] = [];
    let datasetCount = 0;

    const inspectNode = (route: string, node: unknown) => {
      if (Array.isArray(node)) {
        for (const item of node) inspectNode(route, item);
        return;
      }
      if (!node || typeof node !== 'object') return;
      const obj = node as Record<string, unknown>;
      const typeVal = obj['@type'];

      if (typeVal === 'Offer' || typeVal === 'Product') {
        if (typeof obj.image !== 'string' || !obj.image.startsWith('https://')) {
          defects.push(`${route}: ${String(typeVal)} missing image`);
        }
      }
      if (typeVal === 'SoftwareApplication' || typeVal === 'WebApplication') {
        if (!obj.aggregateRating && !obj.review) {
          defects.push(`${route}: bare ${String(typeVal)} triggers GSC Software App errors without aggregateRating/review`);
        }
      }
      if (typeVal === 'Dataset') {
        datasetCount++;
        if (obj.license !== 'https://creativecommons.org/licenses/by/4.0/') {
          defects.push(`${route}: Dataset missing CC-BY-4.0 license`);
        }
        const creator = obj.creator as Record<string, unknown> | undefined;
        if (!creator || creator['@type'] !== 'Organization' || !creator.name || !creator.url) {
          defects.push(`${route}: Dataset missing Organization creator`);
        }
      }

      for (const val of Object.values(obj)) {
        inspectNode(route, val);
      }
    };

    for (const p of pages.values()) {
      inspectNode(p.route, p.jsonLdBlocks);
    }

    expect(datasetCount).toBeGreaterThanOrEqual(1);
    expect(defects).toEqual([]);
  });

  it('enforces rel*="nofollow" on 100% of /go/* redirect links across dist/', () => {
    let totalGoLinks = 0;
    const missingNofollow: string[] = [];

    for (const p of pages.values()) {
      for (const link of p.goLinks) {
        totalGoLinks++;
        const tokens = link.rel.toLowerCase().split(/\s+/).filter(Boolean);
        if (!tokens.includes('nofollow')) {
          missingNofollow.push(`${p.route} -> ${link.href} (rel="${link.rel}")`);
        }
      }
    }

    expect(totalGoLinks).toBeGreaterThanOrEqual(10);
    expect(missingNofollow).toEqual([]);
  });

  it('verifies 100% of indexable pages are reachable within BFS crawl depth <= 2 from /', () => {
    const depth = new Map<string, number>([['/', 0]]);
    const queue: string[] = ['/'];

    while (queue.length > 0) {
      const curr = queue.shift()!;
      const currDepth = depth.get(curr)!;
      const page = pages.get(curr);
      if (!page) continue;
      for (const target of page.internalHrefs) {
        if (pages.has(target) && !depth.has(target)) {
          depth.set(target, currDepth + 1);
          queue.push(target);
        }
      }
    }

    for (const p of pages.values()) {
      if (p.noindex) continue;
      const d = depth.get(p.route);
      expect(d, `Orphan indexable page unreachable from /: ${p.route}`).toBeDefined();
      expect(d!, `${p.route} exceeds BFS crawl depth 2 (got ${d})`).toBeLessThanOrEqual(2);
    }
  });

  it('prevents uniform cron <lastmod> spam (<= 40% of sitemap shares liveDate or today)', () => {
    expect(sitemapEntries.length).toBeGreaterThanOrEqual(74);
    const liveDate = LIVE_PRICES.generated_at_utc.slice(0, 10);
    const todayUtc = new Date().toISOString().slice(0, 10);

    const byDate = new Map<string, number>();
    for (const entry of sitemapEntries) {
      expect(entry.lastmod).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      byDate.set(entry.lastmod, (byDate.get(entry.lastmod) ?? 0) + 1);
    }

    expect(byDate.size).toBeGreaterThanOrEqual(5);
    const liveShare = (byDate.get(liveDate) ?? 0) / sitemapEntries.length;
    const todayShare = (byDate.get(todayUtc) ?? 0) / sitemapEntries.length;
    expect(liveShare).toBeLessThanOrEqual(0.4);
    expect(todayShare).toBeLessThanOrEqual(0.45);
  });

  it('enforces anti-clone pairwise text similarity <= 0.62 across all clusters and <= 0.58 on /insights/*', () => {
    const clusters: { name: string; prefix: string; maxCap: number; avgCap?: number }[] = [
      { name: 'breakeven', prefix: '/breakeven/', maxCap: 0.62 },
      { name: 'compare', prefix: '/compare/', maxCap: 0.62 },
      { name: 'gpu', prefix: '/gpu/', maxCap: 0.62 },
      { name: 'insights_weekly', prefix: '/insights/weekly-', maxCap: 0.58, avgCap: 0.45 },
      { name: 'insights_all', prefix: '/insights/', maxCap: 0.58, avgCap: 0.45 },
    ];

    for (const cluster of clusters) {
      const members = [...pages.values()].filter((p) => p.route.startsWith(cluster.prefix));
      expect(members.length, `Cluster ${cluster.name} has < 2 pages`).toBeGreaterThanOrEqual(2);

      let maxSim = 0;
      let sumSim = 0;
      let pairs = 0;
      let worstPair = '';

      for (let i = 0; i < members.length; i++) {
        for (let j = i + 1; j < members.length; j++) {
          const sim = jaccardSimilarity(members[i].shingles3, members[j].shingles3);
          sumSim += sim;
          pairs++;
          if (sim > maxSim) {
            maxSim = sim;
            worstPair = `${members[i].route} vs ${members[j].route}`;
          }
        }
      }

      const avgSim = sumSim / pairs;
      expect(
        maxSim,
        `Cluster ${cluster.name} 3-gram max_sim=${(maxSim * 100).toFixed(1)}% (${worstPair}) exceeds ${cluster.maxCap * 100}%`
      ).toBeLessThanOrEqual(cluster.maxCap);

      if (cluster.avgCap !== undefined) {
        expect(
          avgSim,
          `Cluster ${cluster.name} 3-gram avg_sim=${(avgSim * 100).toFixed(1)}% exceeds ${cluster.avgCap * 100}%`
        ).toBeLessThanOrEqual(cluster.avgCap);
      }
    }

    // Also guard corpus-wide TF-IDF cosine similarity across /insights/* (including w51, w52, w53) <= 0.58
    const allPages = [...pages.values()];
    const docCount = allPages.length;
    const df = new Map<string, number>();
    for (const p of allPages) {
      for (const term of p.termFreq.keys()) {
        df.set(term, (df.get(term) ?? 0) + 1);
      }
    }

    const insightPages = allPages.filter((p) => p.route.startsWith('/insights/'));
    const tfidfVecs = new Map<string, Map<string, number>>();
    for (const p of insightPages) {
      const vec = new Map<string, number>();
      let sq = 0;
      for (const [term, cnt] of p.termFreq.entries()) {
        const idf = Math.log((docCount + 1) / ((df.get(term) ?? 0) + 1)) + 1;
        const w = cnt * idf;
        vec.set(term, w);
        sq += w * w;
      }
      const norm = Math.sqrt(sq) || 1;
      for (const [term, w] of vec.entries()) {
        vec.set(term, w / norm);
      }
      tfidfVecs.set(p.route, vec);
    }

    let maxCos = 0;
    let sumCos = 0;
    let cosPairs = 0;
    let worstCosPair = '';
    for (let i = 0; i < insightPages.length; i++) {
      for (let j = i + 1; j < insightPages.length; j++) {
        const va = tfidfVecs.get(insightPages[i].route)!;
        const vb = tfidfVecs.get(insightPages[j].route)!;
        let dot = 0;
        const [small, large] = va.size <= vb.size ? [va, vb] : [vb, va];
        for (const [term, wa] of small.entries()) {
          const wb = large.get(term);
          if (wb !== undefined) dot += wa * wb;
        }
        sumCos += dot;
        cosPairs++;
        if (dot > maxCos) {
          maxCos = dot;
          worstCosPair = `${insightPages[i].route} vs ${insightPages[j].route}`;
        }
      }
    }

    expect(
      maxCos,
      `Insights TF-IDF cosine max_sim=${(maxCos * 100).toFixed(1)}% (${worstCosPair}) exceeds 58%`
    ).toBeLessThanOrEqual(0.58);
    expect(sumCos / cosPairs).toBeLessThanOrEqual(0.45);
  });
});

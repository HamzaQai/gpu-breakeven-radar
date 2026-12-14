import type { APIRoute } from 'astro';
import rawHistory from '../../data/price_history.json';
import { GPU_SPECS } from '../lib/catalog';
import { LIVE_PRICES } from '../lib/prices-data';
import type { GpuSlug } from '../lib/types';

interface HistoryEntry {
  date_utc: string;
  generated_at_utc: string;
  gpu_min_hourly: Record<string, number>;
  api_blended_3to1_per_1m: Record<string, number>;
}

function escapeXml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function toRfc822(iso: string): string {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? new Date().toUTCString() : d.toUTCString();
}

export const GET: APIRoute = ({ site }) => {
  const origin = (site?.toString() ?? 'https://gpubreakeven.dev').replace(/\/$/, '');
  const history = (rawHistory as HistoryEntry[]).slice().sort((a, b) => a.date_utc.localeCompare(b.date_utc));

  const items: { title: string; link: string; guid: string; pubDate: string; sortTs: number; description: string }[] = [];

  // 1. Emit dedicated RSS items for every verified GPU or API price drop between consecutive days
  for (let i = 1; i < history.length; i++) {
    const prev = history[i - 1];
    const curr = history[i];
    const sortTs = Date.parse(curr.generated_at_utc) || 0;

    for (const [slug, currPrice] of Object.entries(curr.gpu_min_hourly)) {
      const prevPrice = prev.gpu_min_hourly[slug];
      if (typeof prevPrice === 'number' && prevPrice > 0 && currPrice < prevPrice * 0.995) {
        const dropPct = (((prevPrice - currPrice) / prevPrice) * 100).toFixed(1);
        const gpuName = GPU_SPECS[slug as GpuSlug]?.shortName ?? slug.toUpperCase();
        items.push({
          title: `GPU Price Drop: ${gpuName} down -${dropPct}% to $${currPrice.toFixed(3)}/hr`,
          link: `${origin}/gpu/${slug}`,
          guid: `gpu-drop-${slug}-${curr.date_utc}`,
          pubDate: toRfc822(curr.generated_at_utc),
          sortTs: sortTs + 2,
          description: `Verified lowest cloud hourly rate for ${gpuName} dropped from $${prevPrice.toFixed(3)}/hr (${prev.date_utc}) to $${currPrice.toFixed(3)}/hr (${curr.date_utc}, -${dropPct}%). Compare live break-even math at ${origin}/gpu/${slug}.`,
        });
      }
    }

    for (const [slug, currPrice] of Object.entries(curr.api_blended_3to1_per_1m)) {
      const prevPrice = prev.api_blended_3to1_per_1m[slug];
      if (typeof prevPrice === 'number' && prevPrice > 0 && currPrice < prevPrice * 0.98) {
        const dropPct = (((prevPrice - currPrice) / prevPrice) * 100).toFixed(1);
        items.push({
          title: `LLM API Price Drop: ${slug} down -${dropPct}% ($${currPrice.toFixed(4)}/1M blended)`,
          link: `${origin}/prices`,
          guid: `api-drop-${slug}-${curr.date_utc}`,
          pubDate: toRfc822(curr.generated_at_utc),
          sortTs: sortTs + 1,
          description: `Verified 3:1 blended API price for ${slug} dropped from $${prevPrice.toFixed(4)}/1M (${prev.date_utc}) to $${currPrice.toFixed(4)}/1M (${curr.date_utc}, -${dropPct}%). Re-run self-host break-even at ${origin}/.`,
        });
      }
    }
  }

  // 2. Always include daily verified floor snapshots (most recent 14 days) so RSS readers always see fresh data
  for (const entry of history.slice(-14)) {
    const summaryParts = Object.entries(entry.gpu_min_hourly)
      .map(([slug, p]) => `${GPU_SPECS[slug as GpuSlug]?.shortName ?? slug}: $${p.toFixed(2)}/hr`)
      .join(' | ');
    items.push({
      title: `Daily Verified Cloud GPU Floor Snapshot (${entry.date_utc})`,
      link: `${origin}/prices`,
      guid: `snapshot-${entry.date_utc}`,
      pubDate: toRfc822(entry.generated_at_utc),
      sortTs: Date.parse(entry.generated_at_utc) || 0,
      description: `Lowest verified hourly GPU rates across RunPod, Vast.ai, Vultr, DigitalOcean, Lambda & Modal on ${entry.date_utc}: ${summaryParts}. JSON API: ${origin}/api/prices.json`,
    });
  }

  // Sort strictly newest-first before capping to 40 so newest drops & snapshots never get evicted
  items.sort((a, b) => b.sortTs - a.sortTs || a.guid.localeCompare(b.guid));

  const xml = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom">',
    '  <channel>',
    '    <title>GPU Break-Even Radar — Cloud GPU &amp; LLM API Price Drops</title>',
    `    <link>${origin}/</link>`,
    `    <atom:link href="${origin}/feed.xml" rel="self" type="application/rss+xml" />`,
    '    <description>Hourly source-verified cloud GPU price drops (B200, MI300X, H200, H100, A100, L40S, RTX 5090/4090) and LLM inference API rate changes.</description>',
    '    <language>en-us</language>',
    `    <lastBuildDate>${toRfc822(LIVE_PRICES.generated_at_utc)}</lastBuildDate>`,
    ...items.slice(0, 40).map(
      (it) =>
        `    <item>\n      <title>${escapeXml(it.title)}</title>\n      <link>${escapeXml(it.link)}</link>\n      <guid isPermaLink="false">${escapeXml(it.guid)}</guid>\n      <pubDate>${it.pubDate}</pubDate>\n      <description>${escapeXml(it.description)}</description>\n    </item>`
    ),
    '  </channel>',
    '</rss>',
    '',
  ].join('\n');

  return new Response(xml, {
    headers: {
      'Content-Type': 'application/rss+xml; charset=utf-8',
      'Cache-Control': 'public, max-age=3600',
    },
  });
};

import type { APIRoute } from 'astro';
import { GPU_LIST } from '../lib/catalog';
import { getAllInsights } from '../lib/insights';
import { LIVE_PRICES, getLowestPriceByGpu } from '../lib/prices-data';

export const GET: APIRoute = ({ site }) => {
  const origin = (site?.toString() ?? 'https://gpubreakeven.dev').replace(/\/$/, '');
  const insights = getAllInsights().filter((a) => !/-w\d{2}$/i.test(a.slug));

  const lines: string[] = [
    '# GPU Break-Even Radar — Full Verified Data & Research Digest (llms-full.txt)',
    '',
    `Canonical Origin: ${origin}`,
    `Last Verified UTC: ${LIVE_PRICES.generated_at_utc}`,
    `Publisher: Hamza Qaissi — EI (IntelliaCore), SIREN 943 851 030, France`,
    `JSON API: ${origin}/api/prices.json`,
    '',
    '## Verified Lowest Cloud GPU Hourly Rates',
    '| GPU | VRAM | Memory BW | Lowest $/hr | Canonical URL |',
    '| --- | ---: | ---: | ---: | --- |',
    ...GPU_LIST.map((g) => {
      const minP = getLowestPriceByGpu(g.slug);
      return `| ${g.name} | ${g.vramGb} GB | ${g.memBandwidthTBs} TB/s | $${minP ? minP.toFixed(3) : 'N/A'}/hr | ${origin}/gpu/${g.slug} |`;
    }),
    '',
    '## Live Research Verdicts & Primary Data Tables',
    '',
  ];

  for (const a of insights) {
    lines.push(`### ${a.h1}`);
    lines.push(`- URL: ${origin}/insights/${a.slug}`);
    lines.push(`- Verified Date: ${a.dateModified}`);
    lines.push(`- Key Verdict: ${a.keyVerdict}`);
    lines.push('');
    lines.push(`| ${a.primaryTable.headers.join(' | ')} |`);
    lines.push(`| ${a.primaryTable.headers.map(() => '---').join(' | ')} |`);
    for (const row of a.primaryTable.rows) {
      lines.push(`| ${row.join(' | ')} |`);
    }
    lines.push('');
  }

  return new Response(lines.join('\n'), {
    headers: {
      'Content-Type': 'text/plain; charset=utf-8',
      'Cache-Control': 'public, max-age=3600',
    },
  });
};

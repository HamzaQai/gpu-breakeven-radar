import type { APIRoute } from 'astro';
import { LIVE_PRICES, getLowestPriceByGpu } from '../lib/prices-data';
import { GPU_LIST } from '../lib/catalog';
import { BREAKEVEN_PAGES, COMPARE_PAGES, GPU_PAGES } from '../lib/seo-pages';

export const GET: APIRoute = ({ site }) => {
  const origin = (site?.toString() ?? 'https://gpubreakeven.pages.dev').replace(/\/$/, '');
  const lines: string[] = [
    '# GPU Break-Even Radar',
    '',
    '> Live Cloud GPU & AI Inference Break-Even Calculator comparing pay-per-token LLM APIs (OpenAI, Anthropic, Google Gemini, DeepSeek, Together AI, Fireworks, Groq) against dedicated & scale-to-zero Cloud GPUs (RunPod, Vast.ai, Lambda Labs, DigitalOcean, Vultr, Modal).',
    '',
    `Last Verified UTC: ${LIVE_PRICES.generated_at_utc}`,
    `Total Verified Offers: ${LIVE_PRICES.gpu_offers.length} Cloud GPU offers, ${LIVE_PRICES.api_models.length} LLM API models`,
    '',
    '## Core Tools',
    `- [Interactive Break-Even Calculator](${origin}/): Real-time VRAM, GQA/MLA KV-cache, FP8/INT4, prompt cache hit rate, and utilization break-even curves.`,
    `- [Full Live Price Index](${origin}/prices): Complete source-attributed hourly GPU and per-1M token API tables.`,
    `- [Methodology & Formulas](${origin}/methodology): Exact VRAM, throughput, and break-even equations plus FTC/EU affiliate disclosure.`,
    '',
    '## Lowest Verified Cloud GPU Hourly Rates (Snapshot)',
    ...GPU_LIST.map((g) => {
      const minP = getLowestPriceByGpu(g.slug);
      return `- [${g.name}](${origin}/gpu/${g.slug}): from $${minP ? minP.toFixed(2) : 'N/A'}/hr (${g.vramGb}GB VRAM, ${g.memBandwidthTBs} TB/s)`;
    }),
    '',
    '## Model Break-Even Calculators',
    ...BREAKEVEN_PAGES.map((p) => `- [${p.h1}](${origin}/breakeven/${p.slug}): ${p.lead}`),
    '',
    '## Cloud Provider & Hardware Duels',
    ...COMPARE_PAGES.map((c) => `- [${c.h1}](${origin}/compare/${c.slug}): ${c.lead}`),
    '',
    '## GPU Pricing Pages',
    ...GPU_PAGES.map((g) => `- [${g.h1}](${origin}/gpu/${g.slug})`),
    '',
  ];

  return new Response(lines.join('\n'), {
    headers: { 'Content-Type': 'text/plain; charset=utf-8' },
  });
};

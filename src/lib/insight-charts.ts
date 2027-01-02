import { HOURS_PER_MONTH } from './calculator';
import { GPU_LIST } from './catalog';
import type { InsightArticle } from './insights';
import type { GpuSlug, PricesPayload } from './types';

export interface ParsedChartDatum {
  label: string;
  value: number;
  display: string;
  isWinner: boolean;
}

export interface RenderedInsightFigure {
  id: string;
  eyebrow: string;
  title: string;
  svgHtml: string;
  captionText: string;
  embedHtml?: string;
}

interface ParsedMetricCell {
  value: number;
  unit: 'usd_hr' | 'usd_mo' | 'usd_generic' | 'gb' | 'tok_s' | 'gbs_usd' | 'tokens_m' | 'pct' | 'raw';
  display: string;
  lowerIsBetter: boolean;
}

function escapeXml(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function truncateLabel(raw: string, maxChars = 26): string {
  const clean = raw.replace(/\s+/g, ' ').trim();
  if (clean.length <= maxChars) return clean;
  return `${clean.slice(0, maxChars - 1).trimEnd()}…`;
}

/**
 * Deterministically parses a formatted table cell (e.g. "$2.39/hr", "1x ($1,758/mo)", "83.2 GB", "29.2M/d", "1,420 tok/s", "3,718 GB/s/$")
 * into a comparable numeric scalar + unit directionality.
 */
export function parseTableMetricCell(cell: string, headerHint = ''): ParsedMetricCell | null {
  const s = cell.trim();
  if (!s || s === '—' || s === '-' || /no verified|not listed|api wins|never|n\/a/i.test(s)) {
    return null;
  }
  const h = headerHint.toLowerCase();

  // Prefer explicit parenthesized dollar amount like "1x ($1,758/mo)" or "1x MI300X ($2.39/h)"
  const parenUsd = /\(\$([0-9,]+(?:\.[0-9]+)?)\s*\/(mo|hr|h)\)/i.exec(s);
  if (parenUsd) {
    const val = Number(parenUsd[1].replace(/,/g, ''));
    if (!Number.isFinite(val) || val <= 0) return null;
    const isMo = parenUsd[2].toLowerCase() === 'mo';
    return {
      value: val,
      unit: isMo ? 'usd_mo' : 'usd_hr',
      display: `$${parenUsd[1]}/${parenUsd[2].toLowerCase()}`,
      lowerIsBetter: true,
    };
  }

  // GB/s per dollar (higher is better!)
  const gbsPerDollar = /([0-9,]+(?:\.[0-9]+)?)\s*GB\/s/i.exec(s);
  if (gbsPerDollar) {
    const val = Number(gbsPerDollar[1].replace(/,/g, ''));
    if (!Number.isFinite(val) || val <= 0) return null;
    return { value: val, unit: 'gbs_usd', display: s, lowerIsBetter: false };
  }

  // tok/s throughput (higher is better!)
  const tokSec = /([0-9,]+(?:\.[0-9]+)?)\s*tok\/s/i.exec(s);
  if (tokSec) {
    const val = Number(tokSec[1].replace(/,/g, ''));
    if (!Number.isFinite(val) || val <= 0) return null;
    return { value: val, unit: 'tok_s', display: `${tokSec[1]} tok/s`, lowerIsBetter: false };
  }

  // Direct USD ($/hr, $/mo, $/GB-hr, $/TB-s-hr)
  const usdMatch = /\$([0-9,]+(?:\.[0-9]+)?)(?:\s*\/([a-z0-9-]+))?/i.exec(s);
  if (usdMatch) {
    const val = Number(usdMatch[1].replace(/,/g, ''));
    if (!Number.isFinite(val) || val <= 0) return null;
    const suffix = (usdMatch[2] ?? '').toLowerCase();
    const unit =
      suffix === 'mo' || h.includes('/mo') || h.includes('monthly')
        ? 'usd_mo'
        : suffix === 'hr' || suffix === 'h' || h.includes('/hr') || h.includes('hourly')
        ? 'usd_hr'
        : 'usd_generic';
    return {
      value: val,
      unit,
      display: suffix ? `$${usdMatch[1]}/${suffix}` : `$${usdMatch[1]}`,
      lowerIsBetter: true,
    };
  }

  // VRAM / Memory in GB
  const gbMatch = /([0-9,]+(?:\.[0-9]+)?)\s*GB\b/i.exec(s);
  if (gbMatch && !s.includes('TB/s')) {
    const val = Number(gbMatch[1].replace(/,/g, ''));
    if (!Number.isFinite(val) || val <= 0) return null;
    const higherBetter = h.includes('usable') || h.includes('pool') || h.includes('headroom');
    return {
      value: val,
      unit: 'gb',
      display: `${gbMatch[1]} GB`,
      lowerIsBetter: !higherBetter,
    };
  }

  // Break-even daily tokens (e.g. "29.2M/d" or "48.1M")
  const tokM = /([0-9,]+(?:\.[0-9]+)?)\s*M(?:\/d|\b)/i.exec(s);
  if (tokM && !h.includes('daily volume')) {
    const val = Number(tokM[1].replace(/,/g, ''));
    if (!Number.isFinite(val) || val <= 0) return null;
    return {
      value: val,
      unit: 'tokens_m',
      display: s.includes('/d') ? `${tokM[1]}M/d` : `${tokM[1]}M`,
      lowerIsBetter: true,
    };
  }

  return null;
}

function selectPrimaryBenchmarkColumn(article: InsightArticle): {
  colIdx: number;
  header: string;
  items: ParsedChartDatum[];
  lowerIsBetter: boolean;
} {
  const { headers, rows } = article.primaryTable;
  let bestCol = 1;
  let bestScore = -1;
  let bestParsed: { label: string; metric: ParsedMetricCell }[] = [];

  for (let c = 1; c < headers.length; c++) {
    const h = headers[c];
    const hLow = h.toLowerCase();
    // Skip delta/move columns or raw spec columns when cost/VRAM/throughput columns exist
    if (hLow.includes('move') || hLow.includes('shift') || hLow.includes('delta') || hLow.includes('vs claude')) {
      continue;
    }
    const parsedRows: { label: string; metric: ParsedMetricCell }[] = [];
    for (const r of rows) {
      const m = parseTableMetricCell(r[c] ?? '', h);
      if (m) parsedRows.push({ label: r[0] ?? '', metric: m });
    }
    if (parsedRows.length < 2) continue;

    let priority = parsedRows.length * 10;
    if (/dedicated|lowest \$|verified \$|floor \$|hourly rate|fp8 total|runpod|gb\/s\/\$|pod/i.test(h)) {
      priority += 25;
    } else if (/\$|monthly|\/mo|\/hr|vram/i.test(h)) {
      priority += 15;
    }

    if (priority > bestScore) {
      bestScore = priority;
      bestCol = c;
      bestParsed = parsedRows;
    }
  }

  const lowerIsBetter = bestParsed[0]?.metric.lowerIsBetter ?? true;
  const sliced = bestParsed.slice(0, 8);
  let winVal = lowerIsBetter ? Number.POSITIVE_INFINITY : Number.NEGATIVE_INFINITY;
  for (const item of sliced) {
    if (lowerIsBetter && item.metric.value < winVal) winVal = item.metric.value;
    if (!lowerIsBetter && item.metric.value > winVal) winVal = item.metric.value;
  }

  const items: ParsedChartDatum[] = sliced.map((item) => ({
    label: item.label,
    value: item.metric.value,
    display: item.metric.display,
    isWinner: Math.abs(item.metric.value - winVal) < 1e-6,
  }));

  return {
    colIdx: bestCol,
    header: headers[bestCol] ?? 'Verified Benchmark',
    items,
    lowerIsBetter,
  };
}

/**
 * Figure 1: Verified Cost / Performance Horizontal Bar Benchmark SVG + 1-Click Embed Snippet
 */
export function buildPrimaryBenchmarkFigure(
  article: InsightArticle,
  siteOrigin = 'https://gpubreakeven.dev'
): RenderedInsightFigure {
  const sel = selectPrimaryBenchmarkColumn(article);
  const items = sel.items;
  const maxVal = Math.max(...items.map((d) => d.value), 1);

  const width = 680;
  const leftPad = 186;
  const rightPad = 104;
  const topPad = 28;
  const rowH = 34;
  const barH = 18;
  const bottomPad = 26;
  const plotW = width - leftPad - rightPad;
  const height = topPad + items.length * rowH + bottomPad;

  const titleId = `fig1-title-${article.slug}`;
  const directionNote = sel.lowerIsBetter ? 'Lower is better' : 'Higher is better';
  const chartTitle = `${article.primaryTable.caption.split(' (')[0]} — ${sel.header}`;

  const gridTicks = [0, 0.25, 0.5, 0.75, 1];
  const gridLines = gridTicks
    .map((t) => {
      const x = Number((leftPad + plotW * t).toFixed(1));
      return `<line x1="${x}" y1="${topPad - 8}" x2="${x}" y2="${height - bottomPad + 4}" stroke="var(--chart-grid, rgba(255,255,255,0.08))" stroke-width="1" stroke-dasharray="${t === 0 ? 'none' : '3 3'}" />`;
    })
    .join('');

  const barsSvg = items
    .map((d, idx) => {
      const y = topPad + idx * rowH;
      const barW = Math.max(8, Number(((d.value / maxVal) * plotW).toFixed(1)));
      const fill = d.isWinner ? 'var(--win, #10b981)' : 'var(--api, #3b82f6)';
      const fillOpacity = d.isWinner ? '0.92' : '0.45';
      const labelColor = d.isWinner ? 'var(--text, #f8fafc)' : 'var(--text-secondary, #a1a8b3)';
      const valColor = d.isWinner ? 'var(--win-text, #34d399)' : 'var(--text, #f8fafc)';
      const fontWeight = d.isWinner ? '700' : '500';

      return [
        `<g>`,
        `<text x="${leftPad - 12}" y="${y + 13}" text-anchor="end" fill="${labelColor}" font-family="Inter, system-ui, sans-serif" font-size="12" font-weight="${fontWeight}">${escapeXml(truncateLabel(d.label, 25))}</text>`,
        `<rect x="${leftPad}" y="${y}" width="${plotW}" height="${barH}" rx="4" fill="var(--surface-2, #161b1f)" />`,
        `<rect x="${leftPad}" y="${y}" width="${barW}" height="${barH}" rx="4" fill="${fill}" fill-opacity="${fillOpacity}" />`,
        `<text x="${leftPad + barW + 8}" y="${y + 13}" fill="${valColor}" font-family="'JetBrains Mono', monospace" font-size="11.5" font-weight="${fontWeight}">${escapeXml(d.display)}</text>`,
        `</g>`,
      ].join('');
    })
    .join('');

  const svgHtml = [
    `<svg role="img" aria-labelledby="${escapeXml(titleId)}" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}" xmlns="http://www.w3.org/2000/svg">`,
    `<title id="${escapeXml(titleId)}">${escapeXml(chartTitle)} (${directionNote}, verified ${article.dateModified} UTC)</title>`,
    gridLines,
    barsSvg,
    `<text x="${leftPad}" y="${height - 6}" fill="var(--text-muted, #717986)" font-family="'JetBrains Mono', monospace" font-size="10">${escapeXml(directionNote)} · Highlighted bar marks category leader · gpubreakeven.dev</text>`,
    `</svg>`,
  ].join('');

  const pageUrl = `${siteOrigin}/insights/${article.slug}`;
  const ogCardUrl = `${siteOrigin}/og/articles/${article.slug}.png`;
  const embedHtml = [
    `<figure style="margin:0;max-width:720px;font-family:system-ui,-apple-system,sans-serif;">`,
    `  <img src="${ogCardUrl}" alt="${escapeXml(article.h1)}" width="1200" height="630" loading="lazy" style="width:100%;height:auto;border-radius:10px;border:1px solid #222a31;" />`,
    `  <figcaption style="margin-top:6px;font-size:12px;color:#6b7280;">`,
    `    Verified ${article.dateModified} UTC (<a href="${pageUrl}">Source: GPU Break-Even Radar (${escapeXml(article.h1)})</a> · CC-BY 4.0)`,
    `  </figcaption>`,
    `</figure>`,
  ].join('\n');

  return {
    id: 'figure-primary-benchmark',
    eyebrow: `Figure 1 · Verified ${sel.header} Benchmark`,
    title: chartTitle,
    svgHtml,
    captionText: `Figure 1 — ${sel.header} across ${items.length} audited configurations (${directionNote.toLowerCase()}). Verified ${article.dateModified} UTC from public cloud & API feeds.`,
    embedHtml,
  };
}

/**
 * Figure 2: Multi-Tier Comparison or Duty-Cycle / Efficiency Sensitivity SVG
 * Deterministically adapts to multi-series tables (API vs Serverless vs Dedicated, BF16 vs FP8 vs INT4, Multi-Cloud)
 * or computes a 3-tier Utilization / Bandwidth-Efficiency comparison when the primary table is single-series.
 */
export function buildSecondaryAnalysisFigure(
  article: InsightArticle,
  prices: PricesPayload
): RenderedInsightFigure {
  const { headers, rows } = article.primaryTable;

  // Detect if the table has >= 2 comparable numeric columns sharing the same unit family
  const candidateCols: { idx: number; header: string; unit: string; vals: (number | null)[] }[] = [];
  for (let c = 1; c < headers.length; c++) {
    const h = headers[c];
    if (/move|shift|delta|vs claude|break-even/i.test(h)) continue;
    const parsed = rows.map((r) => parseTableMetricCell(r[c] ?? '', h));
    const valid = parsed.filter((p): p is ParsedMetricCell => p !== null);
    if (valid.length >= Math.min(3, rows.length)) {
      candidateCols.push({
        idx: c,
        header: h,
        unit: valid[0].unit,
        vals: parsed.map((p) => (p ? p.value : null)),
      });
    }
  }

  // Group by dominant unit so we never plot GB on the same axis as $/mo!
  const byUnit = new Map<string, typeof candidateCols>();
  for (const col of candidateCols) {
    const list = byUnit.get(col.unit) ?? [];
    list.push(col);
    byUnit.set(col.unit, list);
  }

  let multiSeriesCols: typeof candidateCols = [];
  for (const group of byUnit.values()) {
    if (group.length >= 2 && group.length > multiSeriesCols.length) {
      multiSeriesCols = group.slice(0, 3);
    }
  }

  const width = 680;
  const titleId = `fig2-title-${article.slug}`;

  if (multiSeriesCols.length >= 2) {
    // Render Grouped Multi-Tier Comparison SVG (up to 6 row groups x 2..3 series)
    const rowSlice = rows.slice(0, 6);
    const seriesColors = [
      { fill: 'var(--api, #3b82f6)', label: multiSeriesCols[0].header },
      { fill: 'var(--warn, #f59e0b)', label: multiSeriesCols[1].header },
      ...(multiSeriesCols[2] ? [{ fill: 'var(--win, #10b981)', label: multiSeriesCols[2].header }] : []),
    ];
    if (multiSeriesCols.length === 2) {
      seriesColors[1].fill = 'var(--win, #10b981)';
    }

    let maxVal = 1;
    for (let rIdx = 0; rIdx < rowSlice.length; rIdx++) {
      for (const col of multiSeriesCols) {
        const v = col.vals[rIdx];
        if (v !== null && v > maxVal) maxVal = v;
      }
    }

    const leftPad = 172;
    const rightPad = 88;
    const topPad = 42;
    const subBarH = 11;
    const subGap = 3;
    const groupH = multiSeriesCols.length * (subBarH + subGap) + 14;
    const bottomPad = 24;
    const plotW = width - leftPad - rightPad;
    const height = topPad + rowSlice.length * groupH + bottomPad;

    const unitPrefix = multiSeriesCols[0].unit.startsWith('usd') ? '$' : '';
    const unitSuffix =
      multiSeriesCols[0].unit === 'usd_hr'
        ? '/h'
        : multiSeriesCols[0].unit === 'usd_mo'
        ? '/mo'
        : multiSeriesCols[0].unit === 'gb'
        ? ' GB'
        : '';

    const fmtVal = (v: number) => {
      if (unitPrefix === '$') {
        return v >= 100
          ? `$${Math.round(v).toLocaleString('en-US')}${unitSuffix}`
          : `$${v.toFixed(2)}${unitSuffix}`;
      }
      return `${v >= 100 ? Math.round(v).toLocaleString('en-US') : v.toFixed(1)}${unitSuffix}`;
    };

    const legendSvg = seriesColors
      .map((s, i) => {
        const lx = leftPad + i * 165;
        return `<g><rect x="${lx}" y="10" width="10" height="10" rx="2" fill="${s.fill}" /><text x="${lx + 15}" y="19" fill="var(--text-secondary, #a1a8b3)" font-family="Inter, system-ui, sans-serif" font-size="11" font-weight="600">${escapeXml(truncateLabel(s.label, 20))}</text></g>`;
      })
      .join('');

    const groupsSvg = rowSlice
      .map((r, rIdx) => {
        const gy = topPad + rIdx * groupH;
        const rowLabel = truncateLabel(r[0] ?? '', 23);
        const bars = multiSeriesCols
          .map((col, sIdx) => {
            const v = col.vals[rIdx];
            const by = gy + sIdx * (subBarH + subGap);
            if (v === null || v <= 0) {
              return `<text x="${leftPad + 4}" y="${by + 9}" fill="var(--text-muted, #717986)" font-family="'JetBrains Mono', monospace" font-size="9.5">N/A</text>`;
            }
            const bw = Math.max(6, Number(((v / maxVal) * plotW).toFixed(1)));
            return [
              `<rect x="${leftPad}" y="${by}" width="${bw}" height="${subBarH}" rx="2.5" fill="${seriesColors[sIdx].fill}" fill-opacity="0.86" />`,
              `<text x="${leftPad + bw + 6}" y="${by + 9.5}" fill="var(--text-secondary, #a1a8b3)" font-family="'JetBrains Mono', monospace" font-size="10">${escapeXml(fmtVal(v))}</text>`,
            ].join('');
          })
          .join('');

        return [
          `<g>`,
          `<line x1="${leftPad}" y1="${gy - 5}" x2="${width - rightPad}" y2="${gy - 5}" stroke="var(--chart-grid, rgba(255,255,255,0.06))" stroke-width="1" />`,
          `<text x="${leftPad - 10}" y="${gy + Math.round((groupH - 14) / 2) + 3}" text-anchor="end" fill="var(--text, #f8fafc)" font-family="Inter, system-ui, sans-serif" font-size="11.5" font-weight="600">${escapeXml(rowLabel)}</text>`,
          bars,
          `</g>`,
        ].join('');
      })
      .join('');

    const figTitle = `Multi-Tier Spread: ${seriesColors.map((s) => s.label).join(' vs. ')}`;
    const svgHtml = [
      `<svg role="img" aria-labelledby="${escapeXml(titleId)}" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}" xmlns="http://www.w3.org/2000/svg">`,
      `<title id="${escapeXml(titleId)}">${escapeXml(figTitle)} (${article.dateModified} UTC)</title>`,
      legendSvg,
      groupsSvg,
      `<text x="${leftPad}" y="${height - 5}" fill="var(--text-muted, #717986)" font-family="'JetBrains Mono', monospace" font-size="10">Side-by-side tier sensitivity · Verified ${article.dateModified} UTC · gpubreakeven.dev</text>`,
      `</svg>`,
    ].join('');

    return {
      id: 'figure-secondary-sensitivity',
      eyebrow: 'Figure 2 · Multi-Tier Cost & Capacity Spread',
      title: figTitle,
      svgHtml,
      captionText: `Figure 2 — Direct multi-tier comparison (${seriesColors.map((s) => s.label).join(' vs. ')}) computed from live ${article.dateModified} UTC rates.`,
    };
  }

  // Fallback / Single-Metric Case: Compute HBM Bandwidth-per-Dollar & Active Utilization TCO Curve across key GPUs
  const focusGpus: GpuSlug[] =
    article.slug.includes('rtx-5090') || article.slug.includes('w52')
      ? ['rtx-5090', 'rtx-4090', 'l40s', 'a100-80gb', 'h100-pcie']
      : ['mi300x', 'h200-sxm', 'h100-sxm', 'b200', 'a100-80gb', 'l40s'];

  const bwItems = focusGpus
    .map((slug) => {
      const spec = GPU_LIST.find((g) => g.slug === slug);
      if (!spec) return null;
      const low = prices.gpu_offers
        .filter((o) => o.gpu_slug === slug)
        .sort((a, b) => a.price_per_hour - b.price_per_hour)[0];
      if (!low || low.price_per_hour <= 0) return null;
      const gbsPerDollar = Math.round((spec.memBandwidthTBs * 1000) / low.price_per_hour);
      const active33Mo = Math.round(low.price_per_hour * HOURS_PER_MONTH * 0.35);
      const full247Mo = Math.round(low.price_per_hour * HOURS_PER_MONTH);
      return {
        label: `${spec.shortName} (${spec.vramGb}G)`,
        gbsPerDollar,
        active33Mo,
        full247Mo,
      };
    })
    .filter((x): x is NonNullable<typeof x> => x !== null);

  const maxGbs = Math.max(...bwItems.map((x) => x.gbsPerDollar), 1);
  const leftPad = 166;
  const rightPad = 138;
  const topPad = 30;
  const rowH = 34;
  const bottomPad = 26;
  const plotW = width - leftPad - rightPad;
  const height = topPad + bwItems.length * rowH + bottomPad;
  const bestGbs = Math.max(...bwItems.map((x) => x.gbsPerDollar));

  const rowsSvg = bwItems
    .map((item, idx) => {
      const y = topPad + idx * rowH;
      const bw = Math.max(8, Number(((item.gbsPerDollar / maxGbs) * plotW).toFixed(1)));
      const isTop = item.gbsPerDollar === bestGbs;
      const fill = isTop ? 'var(--win, #10b981)' : 'var(--warn, #f59e0b)';
      return [
        `<g>`,
        `<text x="${leftPad - 10}" y="${y + 13}" text-anchor="end" fill="var(--text, #f8fafc)" font-family="Inter, system-ui, sans-serif" font-size="11.5" font-weight="${isTop ? '700' : '500'}">${escapeXml(item.label)}</text>`,
        `<rect x="${leftPad}" y="${y}" width="${plotW}" height="17" rx="4" fill="var(--surface-2, #161b1f)" />`,
        `<rect x="${leftPad}" y="${y}" width="${bw}" height="17" rx="4" fill="${fill}" fill-opacity="${isTop ? '0.9' : '0.55'}" />`,
        `<text x="${leftPad + bw + 8}" y="${y + 12.5}" fill="${isTop ? 'var(--win-text, #34d399)' : 'var(--text-secondary, #a1a8b3)'}" font-family="'JetBrains Mono', monospace" font-size="11" font-weight="${isTop ? '700' : '500'}">${item.gbsPerDollar.toLocaleString('en-US')} GB/s per $/hr</text>`,
        `</g>`,
      ].join('');
    })
    .join('');

  const figTitle = 'Decode Memory Bandwidth Efficiency (GB/s per Hourly Dollar)';
  const svgHtml = [
    `<svg role="img" aria-labelledby="${escapeXml(titleId)}" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}" xmlns="http://www.w3.org/2000/svg">`,
    `<title id="${escapeXml(titleId)}">${escapeXml(figTitle)} (${article.dateModified} UTC)</title>`,
    rowsSvg,
    `<text x="${leftPad}" y="${height - 6}" fill="var(--text-muted, #717986)" font-family="'JetBrains Mono', monospace" font-size="10">Higher is better · Peak HBM/GDDR bandwidth divided by lowest verified $/hr · gpubreakeven.dev</text>`,
    `</svg>`,
  ].join('');

  return {
    id: 'figure-secondary-sensitivity',
    eyebrow: 'Figure 2 · Roofline Bandwidth-per-Dollar Efficiency',
    title: figTitle,
    svgHtml,
    captionText: `Figure 2 — Decode memory-bandwidth efficiency (GB/s per verified $/hr) across ${bwItems.length} cloud accelerators as of ${article.dateModified} UTC.`,
  };
}

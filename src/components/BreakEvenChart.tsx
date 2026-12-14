import { useMemo, useState } from 'preact/hooks';
import type { CalculationResult, ChartPoint } from '../lib/types';

interface Props {
  result: CalculationResult;
}

function fmtUsd(val: number): string {
  if (!Number.isFinite(val)) return '$0';
  if (val >= 10000) return `$${(val / 1000).toFixed(1)}k`;
  if (val >= 1000) return `$${(val / 1000).toFixed(2)}k`;
  return `$${Math.round(val)}`;
}

function fmtUsdFull(val: number): string {
  return `$${Math.round(val).toLocaleString('en-US')}`;
}

export default function BreakEvenChart({ result }: Props) {
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);

  const width = 720;
  const height = 224;
  const pad = { top: 22, right: 18, bottom: 30, left: 58 };
  const plotW = width - pad.left - pad.right;
  const plotH = height - pad.top - pad.bottom;

  const { yTicks, xTicks, apiPath, apiArea, dedPath, dedArea, srvPath, xForVol, yForCost } = useMemo(() => {
    const pts = result.chartPoints;
    const maxX = Math.max(1, result.chartMaxDailyM);

    let peakY = 500;
    for (const p of pts) {
      peakY = Math.max(
        peakY,
        p.apiMonthly,
        p.bestDedicatedMonthly ?? 0,
        p.bestServerlessMonthly ?? 0
      );
    }
    const mag = Math.pow(10, Math.floor(Math.log10(peakY)));
    const niceMaxY = Math.ceil((peakY * 1.12) / (mag / 2)) * (mag / 2);

    const xFn = (vol: number) => pad.left + (Math.min(maxX, Math.max(0, vol)) / maxX) * plotW;
    const yFn = (cost: number) => pad.top + plotH - (Math.min(niceMaxY, Math.max(0, cost)) / niceMaxY) * plotH;

    const buildLine = (getter: (p: ChartPoint) => number | null) => {
      const coords: { x: number; y: number }[] = [];
      pts.forEach((p) => {
        const v = getter(p);
        if (v === null) return;
        coords.push({ x: xFn(p.dailyTokensM), y: yFn(v) });
      });
      if (coords.length === 0) return { line: '', area: '' };
      const line = coords
        .map((c, idx) => `${idx === 0 ? 'M' : 'L'}${c.x.toFixed(1)},${c.y.toFixed(1)}`)
        .join(' ');
      const baseY = (pad.top + plotH).toFixed(1);
      const area = `${line} L${coords[coords.length - 1].x.toFixed(1)},${baseY} L${coords[0].x.toFixed(1)},${baseY} Z`;
      return { line, area };
    };

    const yTickArr = [0, 0.25, 0.5, 0.75, 1].map((f) => niceMaxY * f);
    const xTickArr = [0, 0.25, 0.5, 0.75, 1].map((f) => Number((maxX * f).toFixed(1)));
    const apiBuilt = buildLine((p) => p.apiMonthly);
    const dedBuilt = buildLine((p) => p.bestDedicatedMonthly);
    const srvBuilt = buildLine((p) => p.bestServerlessMonthly);

    return {
      maxY: niceMaxY,
      yTicks: yTickArr,
      xTicks: xTickArr,
      apiPath: apiBuilt.line,
      apiArea: apiBuilt.area,
      dedPath: dedBuilt.line,
      dedArea: dedBuilt.area,
      srvPath: srvBuilt.line,
      xForVol: xFn,
      yForCost: yFn,
    };
  }, [result]);

  const activePoint: ChartPoint | null =
    hoverIdx !== null && result.chartPoints[hoverIdx]
      ? result.chartPoints[hoverIdx]
      : null;

  const currentX = xForVol(result.input.dailyTokensM);
  const currentApiY = yForCost(result.apiMonthlyCost);
  const beVol = result.bestDedicated?.breakEvenDailyTokensM ?? null;
  const beVisible = beVol !== null && beVol > 0 && beVol <= result.chartMaxDailyM;
  const beX = beVisible && beVol !== null ? xForVol(beVol) : null;
  const beCost =
    beVisible && beVol !== null
      ? beVol * result.apiBlendedCostPer1M * 30.4375
      : null;
  const beY = beCost !== null ? yForCost(beCost) : null;

  const handlePointer = (clientX: number, rect: DOMRect) => {
    const relX = ((clientX - rect.left) / rect.width) * width;
    const clamped = Math.max(pad.left, Math.min(width - pad.right, relX));
    const ratio = (clamped - pad.left) / plotW;
    const idx = Math.round(ratio * (result.chartPoints.length - 1));
    setHoverIdx(Math.max(0, Math.min(result.chartPoints.length - 1, idx)));
  };

  return (
    <div class="chart-wrap">
      <div class="chart-head">
        <div>
          <div class="panel-title">Monthly Spend vs. Daily Token Volume</div>
          <div class="panel-sub">
            {activePoint ? (
              <span class="mono">
                Inspecting {activePoint.dailyTokensM}M tok/day: API {fmtUsdFull(activePoint.apiMonthly)}/mo
                {activePoint.bestDedicatedMonthly !== null
                  ? ` | Dedicated ${fmtUsdFull(activePoint.bestDedicatedMonthly)}/mo`
                  : ''}
                {activePoint.bestServerlessMonthly !== null
                  ? ` | Serverless ${fmtUsdFull(activePoint.bestServerlessMonthly)}/mo`
                  : ''}
              </span>
            ) : (
              <span>Hover or tap curve to inspect exact monthly spend at any scale.</span>
            )}
          </div>
        </div>
        <div class="chart-legend">
          <span class="legend-item">
            <span class="legend-swatch" style={{ background: 'var(--api)' }} />
            <span>{result.apiModel.display_name} API</span>
          </span>
          {result.bestDedicated && (
            <span class="legend-item">
              <span class="legend-swatch" style={{ background: 'var(--win)' }} />
              <span>
                {result.bestDedicated.offer.provider_name} {result.bestDedicated.gpuSpec.shortName}
              </span>
            </span>
          )}
          {result.bestServerless && (
            <span class="legend-item">
              <span
                class="legend-swatch"
                style={{
                  background: 'transparent',
                  borderTop: '2px dashed var(--warn)',
                  height: '0px',
                }}
              />
              <span>{result.bestServerless.offer.provider_name} Serverless ({result.serverlessWarmFloorPct}% warm floor)</span>
            </span>
          )}
        </div>
      </div>

      <svg
        viewBox={`0 0 ${width} ${height}`}
        class="chart-svg"
        role="img"
        aria-label={`Break-even curve comparing ${result.apiModel.display_name} API against self-hosted cloud GPUs`}
        onMouseMove={(e) => handlePointer(e.clientX, e.currentTarget.getBoundingClientRect())}
        onMouseLeave={() => setHoverIdx(null)}
        onTouchMove={(e) => {
          if (e.touches[0]) {
            handlePointer(e.touches[0].clientX, e.currentTarget.getBoundingClientRect());
          }
        }}
      >
        <defs>
          <linearGradient id="be-grad-api" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stop-color="var(--api)" stop-opacity="0.14" />
            <stop offset="100%" stop-color="var(--api)" stop-opacity="0" />
          </linearGradient>
          <linearGradient id="be-grad-ded" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stop-color="var(--win)" stop-opacity="0.16" />
            <stop offset="100%" stop-color="var(--win)" stop-opacity="0" />
          </linearGradient>
        </defs>

        {/* Subtle shaded GPU Savings Zone right of Break-Even crossover */}
        {beX !== null && beX < width - pad.right && (
          <rect
            x={beX}
            y={pad.top}
            width={Math.max(0, width - pad.right - beX)}
            height={plotH}
            fill="var(--win)"
            opacity="0.045"
          />
        )}

        {/* Horizontal gridlines + Y labels */}
        {yTicks.map((val, i) => {
          const y = yForCost(val);
          return (
            <g key={i}>
              <line
                x1={pad.left}
                x2={width - pad.right}
                y1={y}
                y2={y}
                stroke="var(--chart-grid)"
                stroke-width="1"
              />
              <text
                x={pad.left - 8}
                y={y + 4}
                text-anchor="end"
                fill="var(--text-muted)"
                font-size="11"
                font-family="var(--font-mono)"
              >
                {fmtUsd(val)}
              </text>
            </g>
          );
        })}

        {/* X axis ticks */}
        {xTicks.map((val, i) => {
          const x = xForVol(val);
          return (
            <g key={i}>
              <line
                x1={x}
                x2={x}
                y1={pad.top + plotH}
                y2={pad.top + plotH + 5}
                stroke="var(--border-strong)"
                stroke-width="1"
              />
              <text
                x={x}
                y={height - 12}
                text-anchor={i === 0 ? 'start' : i === xTicks.length - 1 ? 'end' : 'middle'}
                fill="var(--text-muted)"
                font-size="11"
                font-family="var(--font-mono)"
              >
                {val}M/d
              </text>
            </g>
          );
        })}

        {/* Break-even vertical guide */}
        {beX !== null && beY !== null && beVol !== null && (
          <g>
            <line
              x1={beX}
              x2={beX}
              y1={pad.top}
              y2={pad.top + plotH}
              stroke="var(--win)"
              stroke-width="1"
              stroke-dasharray="3 3"
              opacity="0.7"
            />
            <circle cx={beX} cy={beY} r="4.5" fill="var(--win)" stroke="var(--surface)" stroke-width="2" />
            <rect
              x={Math.min(width - pad.right - 134, Math.max(pad.left + 4, beX - 66))}
              y={Math.max(4, pad.top - 16)}
              width="132"
              height="20"
              rx="4"
              fill="var(--surface-2)"
              stroke="var(--win-border)"
              stroke-width="1"
            />
            <text
              x={Math.min(width - pad.right - 68, Math.max(pad.left + 70, beX))}
              y={Math.max(17, pad.top - 3)}
              text-anchor="middle"
              fill="var(--win-text)"
              font-size="10.5"
              font-weight="600"
              font-family="var(--font-mono)"
            >
              Break-even {beVol}M/d
            </text>
          </g>
        )}

        {/* Subtle area fills & Curves */}
        {apiArea && <path d={apiArea} fill="url(#be-grad-api)" pointer-events="none" />}
        {dedArea && <path d={dedArea} fill="url(#be-grad-ded)" pointer-events="none" />}
        {srvPath && (
          <path
            d={srvPath}
            fill="none"
            stroke="var(--warn)"
            stroke-width="1.9"
            stroke-dasharray="5 4"
            stroke-linejoin="round"
          />
        )}
        {dedPath && (
          <path
            d={dedPath}
            fill="none"
            stroke="var(--win)"
            stroke-width="2.3"
            stroke-linejoin="round"
          />
        )}
        {apiPath && (
          <path
            d={apiPath}
            fill="none"
            stroke="var(--api)"
            stroke-width="2.3"
            stroke-linejoin="round"
          />
        )}

        {/* Current volume indicator */}
        {result.input.dailyTokensM > 0 && result.input.dailyTokensM <= result.chartMaxDailyM && (
          <g>
            <line
              x1={currentX}
              x2={currentX}
              y1={pad.top}
              y2={pad.top + plotH}
              stroke="var(--text-muted)"
              stroke-width="1"
              stroke-dasharray="2 3"
              opacity="0.65"
            />
            <circle
              cx={currentX}
              cy={currentApiY}
              r="4"
              fill="var(--api)"
              stroke="var(--surface)"
              stroke-width="1.5"
            />
            {result.bestDedicated && (
              <circle
                cx={currentX}
                cy={yForCost(result.bestDedicated.monthlyCost)}
                r="4"
                fill="var(--win)"
                stroke="var(--surface)"
                stroke-width="1.5"
              />
            )}
          </g>
        )}

        {/* Hover crosshair */}
        {activePoint && (
          <g pointer-events="none">
            <line
              x1={xForVol(activePoint.dailyTokensM)}
              x2={xForVol(activePoint.dailyTokensM)}
              y1={pad.top}
              y2={pad.top + plotH}
              stroke="var(--text)"
              stroke-width="1"
              opacity="0.35"
            />
            <circle
              cx={xForVol(activePoint.dailyTokensM)}
              cy={yForCost(activePoint.apiMonthly)}
              r="4.5"
              fill="var(--api)"
            />
            {activePoint.bestDedicatedMonthly !== null && (
              <circle
                cx={xForVol(activePoint.dailyTokensM)}
                cy={yForCost(activePoint.bestDedicatedMonthly)}
                r="4.5"
                fill="var(--win)"
              />
            )}
            {activePoint.bestServerlessMonthly !== null && (
              <circle
                cx={xForVol(activePoint.dailyTokensM)}
                cy={yForCost(activePoint.bestServerlessMonthly)}
                r="4"
                fill="var(--warn)"
              />
            )}
          </g>
        )}

        {/* Invisible hit target */}
        <rect
          x={pad.left}
          y={pad.top}
          width={plotW}
          height={plotH}
          fill="transparent"
          style={{ cursor: 'crosshair' }}
        />
      </svg>
    </div>
  );
}

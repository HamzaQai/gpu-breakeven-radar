import { useEffect, useMemo, useState } from 'preact/hooks';
import {
  buildProviderOutboundLink,
  getDisclosureText,
  getInlineAffiliateDisclosure,
} from '../lib/affiliates';
import {
  DEFAULT_CALCULATOR_INPUT,
  calculateBreakEven,
  decodeStateFromQuery,
  encodeStateToQuery,
  sanitizeInput,
} from '../lib/calculator';
import { GPU_LIST, SELF_HOSTED_MODELS, WORKLOAD_PRESETS, getSelfHostedModel } from '../lib/catalog';
import type {
  CalculatorInput,
  GpuSlug,
  OfferEvaluation,
  PricesPayload,
  Quantization,
} from '../lib/types';
import BreakEvenChart from './BreakEvenChart';

interface Props {
  prices: PricesPayload;
  initialInput?: Partial<CalculatorInput>;
  campaign?: string;
}

type SortField = 'monthlyCost' | 'price_per_hour' | 'effectiveCostPer1MTokens' | 'breakEvenDailyTokensM';
type BillingFilter = 'all' | 'dedicated_hourly' | 'serverless_per_sec';

function fmtUsd(n: number): string {
  return `$${Math.round(n).toLocaleString('en-US')}`;
}

function fmtShortDate(iso: string): string {
  if (!iso || iso.length < 10) return 'Unknown';
  return iso.slice(0, 10);
}

function isOlderThanHours(iso: string, nowMs: number, maxHours: number): boolean {
  const t = Date.parse(iso);
  if (!Number.isFinite(t) || !Number.isFinite(nowMs)) return false;
  return nowMs - t > maxHours * 3600 * 1000;
}

export default function CalculatorApp({
  prices,
  initialInput = {},
  campaign = 'home_calculator',
}: Props) {
  const [input, setInput] = useState<CalculatorInput>(() =>
    sanitizeInput({ ...DEFAULT_CALCULATOR_INPUT, ...initialInput })
  );
  const [activePreset, setActivePreset] = useState<string>('saas-chat');
  const [sortField, setSortField] = useState<SortField>('monthlyCost');
  const [sortAsc, setSortAsc] = useState<boolean>(true);
  const [billingFilter, setBillingFilter] = useState<BillingFilter>('all');
  const [gpuFilter, setGpuFilter] = useState<GpuSlug | 'all'>(
    initialInput.preferredGpuSlug ?? 'all'
  );
  const [showAdvanced, setShowAdvanced] = useState<boolean>(false);
  const [copiedState, setCopiedState] = useState<'none' | 'url' | 'md' | 'vllm'>('none');
  // Use snapshot timestamp during SSR for hydration safety, then switch to live wall clock on client mount
  const [nowMs, setNowMs] = useState<number>(() => Date.parse(prices.generated_at_utc) || Date.now());

  // Hydrate shared URL query state + live wall clock on client mount
  useEffect(() => {
    if (typeof window === 'undefined') return;
    setNowMs(Date.now());
    if (window.location.search && window.location.search.length > 1) {
      const decoded = decodeStateFromQuery(window.location.search, {
        ...DEFAULT_CALCULATOR_INPUT,
        ...initialInput,
      });
      setInput(decoded);
      if (decoded.preferredGpuSlug) setGpuFilter(decoded.preferredGpuSlug);
      setActivePreset('custom');
    }
  }, []);

  const result = useMemo(
    () => calculateBreakEven({ ...input, preferredGpuSlug: gpuFilter }, prices),
    [input, gpuFilter, prices]
  );

  const sortedRows = useMemo(() => {
    const rows = result.evaluations.filter((e) => {
      if (billingFilter !== 'all' && e.offer.billing_mode !== billingFilter) return false;
      return true;
    });

    const copy = [...rows];
    copy.sort((a, b) => {
      let va = 0;
      let vb = 0;
      if (sortField === 'monthlyCost') {
        va = a.monthlyCost;
        vb = b.monthlyCost;
      } else if (sortField === 'price_per_hour') {
        va = a.offer.price_per_hour;
        vb = b.offer.price_per_hour;
      } else if (sortField === 'effectiveCostPer1MTokens') {
        va = a.effectiveCostPer1MTokens;
        vb = b.effectiveCostPer1MTokens;
      } else {
        va = a.breakEvenDailyTokensM ?? Number.POSITIVE_INFINITY;
        vb = b.breakEvenDailyTokensM ?? Number.POSITIVE_INFINITY;
      }
      return sortAsc ? va - vb : vb - va;
    });
    return copy;
  }, [result.evaluations, billingFilter, sortField, sortAsc]);

  const updateField = <K extends keyof CalculatorInput>(key: K, value: CalculatorInput[K]) => {
    setActivePreset('custom');
    setInput((prev) => sanitizeInput({ ...prev, [key]: value }));
  };

  const handleModelChange = (nextModelSlug: string) => {
    setActivePreset('custom');
    const prevModel = getSelfHostedModel(input.selfHostedModelSlug);
    const nextModel = getSelfHostedModel(nextModelSlug);
    // Keep same-model apples-to-apples benchmark synced when switching models unless user chose a cross-tier API
    const wasSameModel = result.apiModel.model_slug === prevModel.slug;
    const nextApiId = wasSameModel ? nextModel.defaultApiBenchmarkId : input.apiModelId;
    setInput((prev) =>
      sanitizeInput({
        ...prev,
        selfHostedModelSlug: nextModelSlug,
        apiModelId: nextApiId,
      })
    );
  };

  const applyPreset = (presetId: string) => {
    const p = WORKLOAD_PRESETS.find((w) => w.id === presetId);
    if (!p) return;
    setActivePreset(p.id);
    setInput((prev) =>
      sanitizeInput({
        ...prev,
        inputRatio: p.inputRatio,
        cacheHitRate: p.cacheHitRate,
        avgContextTokens: p.avgContextTokens,
        peakConcurrency: p.peakConcurrency,
        utilizationPct: p.utilizationPct,
      })
    );
  };

  const toggleSort = (field: SortField) => {
    if (sortField === field) {
      setSortAsc(!sortAsc);
    } else {
      setSortField(field);
      setSortAsc(true);
    }
  };

  const handleShareUrl = async () => {
    if (typeof window === 'undefined') return;
    const qs = encodeStateToQuery({ ...input, preferredGpuSlug: gpuFilter });
    const shareUrl = `${window.location.origin}${window.location.pathname}?${qs}`;
    window.history.replaceState(null, '', `?${qs}`);
    try {
      await navigator.clipboard.writeText(shareUrl);
      setCopiedState('url');
      setTimeout(() => setCopiedState('none'), 2200);
    } catch {
      window.prompt('Copy shareable calculation link:', shareUrl);
    }
  };

  const handleCopyVllm = async () => {
    try {
      await navigator.clipboard.writeText(result.vllmVerifyCommand);
      setCopiedState('vllm');
      setTimeout(() => setCopiedState('none'), 2200);
    } catch {
      // Ignore clipboard failure
    }
  };

  const handleCopyMarkdown = async () => {
    const qs = encodeStateToQuery({ ...input, preferredGpuSlug: gpuFilter });
    const shareUrl =
      typeof window !== 'undefined'
        ? `${window.location.origin}${window.location.pathname}?${qs}`
        : `https://gpubreakeven.pages.dev/?${qs}`;

    const top3 = result.evaluations.slice(0, 3);
    const lines = [
      `### Cloud GPU vs. LLM API Break-Even (${result.model.name} vs. ${result.apiModel.display_name})`,
      ...(result.isCrossTierComparison
        ? ['> Note: Cross-tier cost comparison only (different model families/quality tiers).']
        : []),
      `- **Volume:** ${input.dailyTokensM}M tokens/day (${Math.round(input.inputRatio * 100)}% in / ${Math.round((1 - input.inputRatio) * 100)}% out, ${Math.round(input.cacheHitRate * 100)}% cache hit)`,
      `- **Infra:** ${input.quantization.toUpperCase()} | ${input.utilizationPct}% duty cycle | ${result.vram.totalRequiredGb} GB VRAM | Prices verified ${fmtShortDate(prices.generated_at_utc)}`,
      `- **Verdict:** ${result.headlineSummary}`,
      '',
      '| Option | Cluster | Est. Monthly | Eff. $/1M tok | Break-Even | vs. API |',
      '|---|---|---:|---:|---:|---:|',
      `| **${result.apiModel.display_name} (API)** | Hosted API | ${fmtUsd(result.apiMonthlyCost)}/mo | $${result.apiBlendedCostPer1M.toFixed(3)} | Baseline | — |`,
      ...top3.map(
        (r) =>
          `| ${r.offer.provider_name} (${r.gpuSpec.shortName}) | ${r.totalGpus}x GPU | ${fmtUsd(r.monthlyCost)}/mo | $${r.effectiveCostPer1MTokens.toFixed(3)} | ${r.offer.billing_mode === 'serverless_per_sec' ? 'Per-sec (linear)' : r.breakEvenDailyTokensM ? `${r.breakEvenDailyTokensM}M/d` : 'Never'} | ${r.monthlySavingsVsApi >= 0 ? `-${fmtUsd(r.monthlySavingsVsApi)}` : `+${fmtUsd(Math.abs(r.monthlySavingsVsApi))}`} |`
      ),
      '',
      `Live interactive breakdown: ${shareUrl}`,
    ];
    try {
      await navigator.clipboard.writeText(lines.join('\n'));
      setCopiedState('md');
      setTimeout(() => setCopiedState('none'), 2200);
    } catch {
      // Ignore clipboard failure
    }
  };

  const proprietaryApis = useMemo(
    () => prices.api_models.filter((m) => m.category === 'proprietary'),
    [prices.api_models]
  );
  const openWeightApis = useMemo(
    () => prices.api_models.filter((m) => m.category !== 'proprietary'),
    [prices.api_models]
  );

  const weightsPct = Math.min(100, (result.vram.weightsGb / Math.max(1, result.vram.totalRequiredGb)) * 100);
  const kvPct = Math.min(100 - weightsPct, (result.vram.kvCacheGb / Math.max(1, result.vram.totalRequiredGb)) * 100);
  const ovhPct = Math.max(0, 100 - weightsPct - kvPct);

  // Super Board Decision #5: Strictly match Verdict CTA to the actual winning eligible offer
  const winnerOutbound =
    result.winningOffer && result.overallWinner !== 'api'
      ? buildProviderOutboundLink(
          result.winningOffer.offer.provider,
          `${campaign}_verdict`,
          result.winningOffer.offer.gpu_slug,
          result.winningOffer.offer.billing_mode
        )
      : null;

  const verifyOutbound = result.verifyTestOffer
    ? buildProviderOutboundLink(
        result.verifyTestOffer.offer.provider,
        `${campaign}_verify_1hr`,
        result.verifyTestOffer.offer.gpu_slug,
        result.verifyTestOffer.offer.billing_mode
      )
    : null;

  return (
    <div class="calc-grid">
      {/* LEFT RAIL: 4 Real Engineering Controls */}
      <aside class="panel" aria-label="Calculator parameters">
        <div class="panel-header">
          <div>
            <h2 class="panel-title">Workload &amp; Cluster Parameters</h2>
            <div class="panel-sub">Instant local math (&lt;2ms) &middot; zero backend calls</div>
          </div>
        </div>

        <div class="panel-pad">
          <div class="preset-bar" role="group" aria-label="Workload presets">
            {WORKLOAD_PRESETS.map((p) => (
              <button
                key={p.id}
                type="button"
                class={`preset-chip ${activePreset === p.id ? 'active' : ''}`}
                title={p.description}
                onClick={() => applyPreset(p.id)}
              >
                {p.label}
              </button>
            ))}
          </div>

          {/* 1. Target Models */}
          <div class="control-group">
            <div class="control-label-row">
              <label class="control-label" for="self-hosted-model">
                1. Self-Hosted Model (GPU)
              </label>
              <span class="control-value">
                {result.model.totalParamsB}B{result.model.architecture === 'moe' ? ` / ${result.model.activeParamsB}B act.` : ''}
              </span>
            </div>
            <select
              id="self-hosted-model"
              name="selfHostedModelSlug"
              class="select-input"
              value={input.selfHostedModelSlug}
              onChange={(e) => handleModelChange((e.target as HTMLSelectElement).value)}
            >
              {SELF_HOSTED_MODELS.map((m) => (
                <option key={m.slug} value={m.slug}>
                  {m.name}
                </option>
              ))}
            </select>
          </div>

          <div class="control-group">
            <div class="control-label-row">
              <label class="control-label" for="api-benchmark-model">
                Compare Against API
              </label>
              <span class="control-value">
                ${result.apiModel.input_per_1m}/${result.apiModel.output_per_1m}
              </span>
            </div>
            <select
              id="api-benchmark-model"
              name="apiModelId"
              class="select-input"
              value={result.apiModel.id}
              onChange={(e) => updateField('apiModelId', (e.target as HTMLSelectElement).value)}
            >
              <optgroup label="Same-Class Open-Weight Hosted APIs (Apples-to-Apples)">
                {openWeightApis.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.display_name} (${m.input_per_1m} in / ${m.output_per_1m} out)
                  </option>
                ))}
              </optgroup>
              <optgroup label="Proprietary Frontier APIs (Cross-Tier Cost Comparison)">
                {proprietaryApis.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.display_name} (${m.input_per_1m} in / ${m.output_per_1m} out)
                  </option>
                ))}
              </optgroup>
            </select>
          </div>

          {/* 2. Daily Volume & Prompt Cache */}
          <div class="control-group">
            <div class="control-label-row">
              <label class="control-label" for="daily-tokens-range">
                2. Daily Token Volume
              </label>
              <span class="control-value">{input.dailyTokensM.toLocaleString('en-US')}M / day</span>
            </div>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 84px', gap: '8px', alignItems: 'center' }}>
              <input
                id="daily-tokens-range"
                name="dailyTokensRange"
                type="range"
                class="range-input"
                min="0"
                max="300"
                step="1"
                value={Math.min(300, input.dailyTokensM)}
                onInput={(e) => updateField('dailyTokensM', Number((e.target as HTMLInputElement).value))}
              />
              <input
                id="daily-tokens-exact"
                name="dailyTokensM"
                aria-label="Exact daily millions of tokens"
                type="number"
                class="num-input"
                min="0"
                max="10000"
                step="1"
                value={input.dailyTokensM}
                onInput={(e) => updateField('dailyTokensM', Number((e.target as HTMLInputElement).value))}
              />
            </div>
            <div class="range-ticks mono">
              <span>{result.dailyInputTokensM}M in</span>
              <span>{result.dailyOutputTokensM}M out</span>
              <span>~{Math.round(input.dailyTokensM * 30.4375).toLocaleString('en-US')}M / mo</span>
            </div>
          </div>

          <div class="two-col-controls control-group">
            <div>
              <div class="control-label-row">
                <label class="control-label" for="cache-hit-range">
                  Prompt Cache Hit
                </label>
                <span class="control-value">{Math.round(input.cacheHitRate * 100)}%</span>
              </div>
              <input
                id="cache-hit-range"
                name="cacheHitRate"
                type="range"
                class="range-input"
                min="0"
                max="90"
                step="5"
                value={Math.round(input.cacheHitRate * 100)}
                onInput={(e) =>
                  updateField('cacheHitRate', Number((e.target as HTMLInputElement).value) / 100)
                }
              />
              <div class="range-ticks">
                <span>0%</span>
                <span>{result.apiModel.cached_input_per_1m !== null ? 'Supported' : 'N/A on API'}</span>
                <span>90%</span>
              </div>
            </div>

            <div>
              <div class="control-label-row">
                <label class="control-label" for="input-ratio-range">
                  Input Share
                </label>
                <span class="control-value">{Math.round(input.inputRatio * 100)}%</span>
              </div>
              <input
                id="input-ratio-range"
                name="inputRatio"
                type="range"
                class="range-input"
                min="15"
                max="95"
                step="5"
                value={Math.round(input.inputRatio * 100)}
                onInput={(e) =>
                  updateField('inputRatio', Number((e.target as HTMLInputElement).value) / 100)
                }
              />
              <div class="range-ticks">
                <span>CoT</span>
                <span>Chat</span>
                <span>RAG</span>
              </div>
            </div>
          </div>

          {/* 3. Utilization / Traffic Pattern */}
          <div class="control-group">
            <div class="control-label-row">
              <label class="control-label" for="utilization-range">
                3. Traffic Duty Cycle (Utilization)
              </label>
              <span class="control-value">{input.utilizationPct}%</span>
            </div>
            <input
              id="utilization-range"
              name="utilizationPct"
              type="range"
              class="range-input"
              min="10"
              max="100"
              step="5"
              value={input.utilizationPct}
              onInput={(e) => updateField('utilizationPct', Number((e.target as HTMLInputElement).value))}
            />
            <div class="range-ticks">
              <span>15% Spiky</span>
              <span>33% 8h/d Office</span>
              <span>85% 24/7 Flat</span>
            </div>
          </div>

          {/* 4. Quantization & Concurrency */}
          <div class="control-group">
            <div class="control-label-row">
              <span class="control-label">4. Quantization (Weights + KV)</span>
              <span class="control-value">{result.vram.totalRequiredGb} GB VRAM</span>
            </div>
            <div class="segmented" role="group" aria-label="Quantization precision">
              {(['bf16', 'fp8', 'int4'] as Quantization[]).map((q) => (
                <button
                  key={q}
                  type="button"
                  class={`seg-btn ${input.quantization === q ? 'active' : ''}`}
                  onClick={() => updateField('quantization', q)}
                >
                  {q.toUpperCase()}
                </button>
              ))}
            </div>
          </div>

          <div class="control-group">
            <button
              type="button"
              class="btn btn-sm"
              style={{ width: '100%', justifyContent: 'space-between' }}
              onClick={() => setShowAdvanced(!showAdvanced)}
              aria-expanded={showAdvanced}
            >
              <span>KV-Cache Context, Concurrency &amp; Auto-Stop</span>
              <span class="mono">{showAdvanced ? '−' : '+'}</span>
            </button>
          </div>

          {showAdvanced && (
            <div style={{ display: 'grid', gap: '12px', marginBottom: '12px' }}>
              <div class="two-col-controls">
                <div>
                  <div class="control-label-row">
                    <label class="control-label" for="ctx-input">
                      Avg Context
                    </label>
                    <span class="control-value">{(input.avgContextTokens / 1024).toFixed(0)}k</span>
                  </div>
                  <select
                    id="ctx-input"
                    name="avgContextTokens"
                    class="select-input mono"
                    value={input.avgContextTokens}
                    onChange={(e) =>
                      updateField('avgContextTokens', Number((e.target as HTMLSelectElement).value))
                    }
                  >
                    <option value={2048}>2,048 tok</option>
                    <option value={4096}>4,096 tok</option>
                    <option value={8192}>8,192 tok</option>
                    <option value={16384}>16,384 tok</option>
                    <option value={32768}>32,768 tok</option>
                    <option value={65536}>65,536 tok</option>
                  </select>
                </div>

                <div>
                  <div class="control-label-row">
                    <label class="control-label" for="conc-input">
                      Concurrency
                    </label>
                    <span class="control-value">{input.peakConcurrency} reqs</span>
                  </div>
                  <input
                    id="conc-input"
                    name="peakConcurrency"
                    type="number"
                    class="num-input"
                    min="1"
                    max="256"
                    value={input.peakConcurrency}
                    onInput={(e) =>
                      updateField('peakConcurrency', Number((e.target as HTMLInputElement).value))
                    }
                  />
                </div>
              </div>

              <label class="toggle-row">
                <span>
                  <strong style={{ color: 'var(--text)', display: 'block' }}>Auto-stop pods off-hours</strong>
                  Scheduled batch / internal hours only (bills active window instead of 730.5h/mo)
                </span>
                <input
                  id="autostop-checkbox"
                  name="autoStopOffHours"
                  type="checkbox"
                  checked={input.autoStopOffHours}
                  onChange={(e) =>
                    updateField('autoStopOffHours', (e.target as HTMLInputElement).checked)
                  }
                />
              </label>
            </div>
          )}

          {/* Stacked VRAM Telemetry Bar */}
          <div class="vram-summary" aria-label="VRAM allocation breakdown">
            <div class="control-label-row" style={{ marginBottom: '2px' }}>
              <span class="control-label">Required Serving VRAM</span>
              <span class="control-value">{result.vram.totalRequiredGb} GB</span>
            </div>
            <div class="vram-bar">
              <div class="vram-seg-weights" style={{ width: `${weightsPct}%` }} title={`Weights: ${result.vram.weightsGb} GB`} />
              <div class="vram-seg-kv" style={{ width: `${kvPct}%` }} title={`KV Cache: ${result.vram.kvCacheGb} GB`} />
              <div class="vram-seg-ovh" style={{ width: `${ovhPct}%` }} title={`CUDA/Activation Overhead: ${result.vram.runtimeOverheadGb} GB`} />
            </div>
            <div class="vram-legend mono">
              <span>Weights {result.vram.weightsGb}G</span>
              <span>KV {result.vram.kvCacheGb}G</span>
              <span>CUDA {result.vram.runtimeOverheadGb}G</span>
            </div>
          </div>
        </div>
      </aside>

      {/* RIGHT WORKSPACE: Verdict + KPIs + Interactive SVG Curve + Sortable Live Table */}
      <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr)', gap: '16px', minWidth: 0 }}>
        <section class="panel" aria-label="Break-even verdict and chart">
          {/* Verdict Banner */}
          <div class="verdict-card">
            <div class="verdict-top">
              <div style={{ flex: '1 1 380px', minWidth: 0 }}>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px', alignItems: 'center' }}>
                  <span class={`verdict-badge ${result.overallWinner}`}>
                    {result.overallWinner === 'dedicated'
                      ? 'DEDICATED GPU WINS'
                      : result.overallWinner === 'serverless'
                      ? 'SERVERLESS GPU WINS'
                      : 'PAY-PER-TOKEN API WINS'}
                    {' · '}
                    {result.winnerLabel}
                  </span>
                  {result.isCrossTierComparison && (
                    <span
                      class="badge badge-warn"
                      title="Self-hosted model and selected API belong to different model families/tiers. Validate accuracy parity on your own evals."
                    >
                      Cross-tier cost comparison &middot; model quality differs
                    </span>
                  )}
                </div>
                <h2 class="verdict-headline">{result.headlineSummary}</h2>
                <p class="verdict-sub">{result.subHeadline}</p>
                {result.serverlessFlipMarginPct !== null && result.serverlessFlipNextLabel && (
                  <p class="verdict-sub mono" style={{ marginTop: '4px', fontSize: '0.73rem', color: 'var(--warn-text)' }}>
                    Sensitivity: +{result.serverlessFlipMarginPct}% extra serverless idle/cold overhead flips winner to {result.serverlessFlipNextLabel}.
                  </p>
                )}
              </div>

              <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-end', gap: '4px' }}>
                <div class="action-bar">
                  <button type="button" class="btn btn-sm" onClick={handleShareUrl}>
                    {copiedState === 'url' ? 'Copied URL' : 'Share calculation'}
                  </button>
                  <button type="button" class="btn btn-sm" onClick={handleCopyMarkdown}>
                    {copiedState === 'md' ? 'Copied Markdown' : 'Copy RFC table'}
                  </button>
                  {winnerOutbound && (
                    <a
                      href={winnerOutbound.href}
                      target="_blank"
                      rel={winnerOutbound.rel}
                      class="btn btn-primary btn-sm"
                    >
                      {winnerOutbound.ctaLabel} &rarr;
                    </a>
                  )}
                </div>
                {winnerOutbound?.isAffiliate && (
                  <span style={{ fontSize: '0.68rem', color: 'var(--text-muted)' }}>
                    {getInlineAffiliateDisclosure()}
                  </span>
                )}
              </div>
            </div>

            {/* Honest 1-Hour Throughput Verification Strip (Active in API-Wins & Eligible States) */}
            {result.verifyTestOffer && verifyOutbound && (
              <div
                style={{
                  display: 'flex',
                  flexWrap: 'wrap',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: '8px',
                  padding: '8px 11px',
                  borderRadius: 'var(--radius-sm)',
                  background: 'var(--surface-2)',
                  border: '1px solid var(--border)',
                  fontSize: '0.75rem',
                  color: 'var(--text-secondary)',
                }}
              >
                <span>
                  <strong style={{ color: 'var(--text)' }}>Verify ~{result.verifyTestOffer.replicaOutputTokSec.toLocaleString('en-US')} est. tok/s yourself:</strong>{' '}
                  1-hour {result.verifyTestOffer.tpSize}x {result.verifyTestOffer.gpuSpec.shortName} test on{' '}
                  {result.verifyTestOffer.offer.provider_name} &asymp;{' '}
                  <span class="mono" style={{ color: 'var(--text)', fontWeight: 600 }}>
                    ${(result.verifyTestOffer.tpSize * result.verifyTestOffer.offer.price_per_hour).toFixed(2)}
                  </span>
                </span>
                <span style={{ display: 'inline-flex', gap: '8px', alignItems: 'center', flexWrap: 'wrap' }}>
                  <button type="button" class="btn btn-sm" style={{ minHeight: '28px', padding: '3px 8px', fontSize: '0.72rem' }} onClick={handleCopyVllm}>
                    {copiedState === 'vllm' ? 'Copied vLLM cmd' : 'Copy vLLM bench cmd'}
                  </button>
                  <a
                    href={verifyOutbound.href}
                    target="_blank"
                    rel={verifyOutbound.rel}
                    style={{ color: 'var(--win-text)', fontWeight: 600, textDecoration: 'underline', textUnderlineOffset: '2px' }}
                  >
                    1h test pod &rarr;
                  </a>
                </span>
              </div>
            )}
          </div>

          {/* 4-Column Tabular KPI Strip */}
          <div class="kpi-grid">
            <div class="kpi-cell">
              <div class="kpi-label">API Monthly Spend</div>
              <div class="kpi-val api">{fmtUsd(result.apiMonthlyCost)}/mo</div>
              <div class="kpi-meta mono">
                ${result.apiBlendedCostPer1M.toFixed(3)}/1M eff.
                {result.apiCacheSavingsMonthly > 1
                  ? ` (-${fmtUsd(result.apiCacheSavingsMonthly)} cache)`
                  : ''}
              </div>
            </div>

            <div class="kpi-cell">
              <div class="kpi-label">Best Dedicated GPU</div>
              <div class="kpi-val win">
                {result.bestDedicated ? `${fmtUsd(result.bestDedicated.monthlyCost)}/mo` : '—'}
              </div>
              <div class="kpi-meta mono">
                {result.bestDedicated
                  ? `${result.bestDedicated.totalGpus}x ${result.bestDedicated.gpuSpec.shortName} · ${result.bestDedicated.offer.provider_name}`
                  : 'None eligible'}
              </div>
            </div>

            <div class="kpi-cell">
              <div class="kpi-label">Best Serverless ({result.serverlessWarmFloorPct}% warm)</div>
              <div class="kpi-val warn">
                {result.bestServerless ? `${fmtUsd(result.bestServerless.monthlyCost)}/mo` : '—'}
              </div>
              <div class="kpi-meta mono">
                {result.bestServerless
                  ? `${result.bestServerless.tpSize}x ${result.bestServerless.gpuSpec.shortName} · ${result.bestServerless.offer.provider_name}`
                  : 'None eligible'}
              </div>
            </div>

            <div class="kpi-cell">
              <div class="kpi-label">1st Dedicated Break-Even</div>
              <div class="kpi-val">
                {result.bestDedicated?.breakEvenDailyTokensM
                  ? `${result.bestDedicated.breakEvenDailyTokensM}M/d`
                  : result.evaluations.length === 0
                  ? 'N/A'
                  : 'API cheaper'}
              </div>
              <div class="kpi-meta mono">
                {result.bestDedicated?.breakEvenDailyTokensM
                  ? `~${Math.round(result.bestDedicated.breakEvenDailyTokensM * 30.4375).toLocaleString('en-US')}M tok/mo`
                  : result.evaluations.length === 0
                  ? 'GPU VRAM/TP cap exceeded'
                  : 'Even at 100% GPU load'}
              </div>
            </div>
          </div>

          {/* Interactive SVG Break-Even Chart */}
          <BreakEvenChart result={result} />
        </section>

        {/* Live Sortable Provider Comparison Table */}
        <section class="panel" aria-label="Live cloud GPU price comparison table">
          <div class="table-toolbar">
            <div>
              <h3 class="panel-title">
                Eligible Cloud GPU Options ({sortedRows.length} verified{result.excludedCount > 0 ? ` · ${result.excludedCount} excluded by VRAM/TP` : ''})
              </h3>
              <div class="panel-sub">
                Sized for {result.vram.totalRequiredGb} GB VRAM ({input.quantization.toUpperCase()}) &amp; {input.utilizationPct}% peak duty cycle &middot; throughput values are roofline estimates
              </div>
            </div>

            <div class="filter-pills">
              <button
                type="button"
                class={`preset-chip ${billingFilter === 'all' ? 'active' : ''}`}
                onClick={() => setBillingFilter('all')}
              >
                All ({result.evaluations.length})
              </button>
              <button
                type="button"
                class={`preset-chip ${billingFilter === 'dedicated_hourly' ? 'active' : ''}`}
                onClick={() => setBillingFilter('dedicated_hourly')}
              >
                Dedicated
              </button>
              <button
                type="button"
                class={`preset-chip ${billingFilter === 'serverless_per_sec' ? 'active' : ''}`}
                onClick={() => setBillingFilter('serverless_per_sec')}
              >
                Serverless
              </button>
              <select
                id="gpu-filter-select"
                name="gpuFilter"
                aria-label="Filter by GPU model"
                class="select-input"
                style={{ width: 'auto', minHeight: '34px', padding: '4px 10px', fontSize: '0.76rem' }}
                value={gpuFilter}
                onChange={(e) => setGpuFilter((e.target as HTMLSelectElement).value as GpuSlug | 'all')}
              >
                <option value="all">All GPUs</option>
                {GPU_LIST.map((g) => (
                  <option key={g.slug} value={g.slug}>
                    {g.shortName} ({g.vramGb}GB)
                  </option>
                ))}
              </select>
            </div>
          </div>

          {sortedRows.length === 0 ? (
            <div class="panel-pad" style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
              <div style={{ fontWeight: 600, fontSize: '0.9rem' }}>
                No eligible GPU topology matches this filter ({result.vram.totalRequiredGb} GB VRAM required)
              </div>
              <p style={{ margin: 0, fontSize: '0.82rem', color: 'var(--text-secondary)' }}>
                {result.excludedReason ??
                  'This hardware filter cannot host the selected model within verified single-node tensor-parallel limits.'}
              </p>
              <div class="action-bar">
                {gpuFilter !== 'all' && (
                  <button type="button" class="btn btn-primary btn-sm" onClick={() => setGpuFilter('all')}>
                    Show all eligible GPUs
                  </button>
                )}
                {input.quantization !== 'int4' && (
                  <button type="button" class="btn btn-sm" onClick={() => updateField('quantization', 'int4')}>
                    Try INT4 quantization
                  </button>
                )}
              </div>
            </div>
          ) : (
            <div class="table-wrap">
              <table class="data-table">
                <thead>
                  <tr>
                    <th>Provider &amp; GPU</th>
                    <th class="num-col sortable" onClick={() => toggleSort('price_per_hour')}>
                      $/GPU-hr {sortField === 'price_per_hour' ? (sortAsc ? '↑' : '↓') : ''}
                    </th>
                    <th class="num-col">Cluster / Est. Speed</th>
                    <th class="num-col sortable" onClick={() => toggleSort('monthlyCost')}>
                      Est. Monthly {sortField === 'monthlyCost' ? (sortAsc ? '↑' : '↓') : ''}
                    </th>
                    <th class="num-col sortable" onClick={() => toggleSort('effectiveCostPer1MTokens')}>
                      Eff. $/1M {sortField === 'effectiveCostPer1MTokens' ? (sortAsc ? '↑' : '↓') : ''}
                    </th>
                    <th class="num-col sortable" onClick={() => toggleSort('breakEvenDailyTokensM')}>
                      Break-Even {sortField === 'breakEvenDailyTokensM' ? (sortAsc ? '↑' : '↓') : ''}
                    </th>
                    <th class="num-col">vs. API</th>
                    <th class="num-col">Action</th>
                  </tr>
                </thead>
                <tbody>
                  {sortedRows.map((row: OfferEvaluation) => {
                    const link = buildProviderOutboundLink(
                      row.offer.provider,
                      `${campaign}_table`,
                      row.offer.gpu_slug,
                      row.offer.billing_mode
                    );
                    const saves = row.monthlySavingsVsApi >= 0;
                    const isCached = Boolean(row.offer.is_cached_fallback);
                    const isStale = !isCached && isOlderThanHours(row.offer.last_verified_utc, nowMs, 72);
                    const isThinMarket =
                      typeof row.offer.sample_size === 'number' && row.offer.sample_size < 5;

                    return (
                      <tr key={row.offer.id} class={row.isBestValue ? 'row-best' : ''}>
                        <td>
                          <div class="provider-cell">
                            <span class="provider-name">
                              <span style={{ whiteSpace: 'nowrap' }}>
                                {row.offer.provider_name} &middot; {row.gpuSpec.shortName}
                              </span>
                              {row.isBestValue && <span class="badge badge-win">Best Value</span>}
                              {!row.isBestValue && row.isBestServerless && (
                                <span class="badge badge-warn">Best Serverless</span>
                              )}
                              {isThinMarket && (
                                <span class="badge badge-neutral">Thin market (n={row.offer.sample_size})</span>
                              )}
                            </span>
                            <span class="provider-tier">
                              {row.offer.tier} &middot;{' '}
                              <a
                                href={row.offer.source_url}
                                target="_blank"
                                rel="noopener noreferrer"
                                style={{
                                  textDecoration: 'underline',
                                  textUnderlineOffset: '2px',
                                  color: isCached || isStale ? 'var(--warn-text)' : undefined,
                                }}
                              >
                                {isCached
                                  ? `Cached (${fmtShortDate(row.offer.last_verified_utc)})`
                                  : isStale
                                  ? `${row.offer.source_type === 'live_api' ? 'Stale API' : 'Verified'} (${fmtShortDate(row.offer.last_verified_utc)})`
                                  : row.offer.source_type === 'live_api'
                                  ? `Live API (${fmtShortDate(row.offer.last_verified_utc)})`
                                  : `Verified List (${fmtShortDate(row.offer.last_verified_utc)})`}
                              </a>
                              {row.warning ? ` · ${row.warning}` : ''}
                            </span>
                          </div>
                        </td>
                        <td class="num-col">${row.offer.price_per_hour.toFixed(2)}</td>
                        <td class="num-col">
                          <div>
                            {row.totalGpus}x ({row.totalGpus * row.offer.vram_gb}GB)
                          </div>
                          <div class="provider-tier">
                            ~{row.replicaOutputTokSec.toLocaleString('en-US')} est. tok/s
                          </div>
                        </td>
                        <td class="num-col" style={{ fontWeight: 600 }}>
                          {fmtUsd(row.monthlyCost)}
                          <div class="provider-tier">{row.billedHoursPerMonth}h/mo</div>
                        </td>
                        <td class="num-col">
                          {input.dailyTokensM > 0 ? `$${row.effectiveCostPer1MTokens.toFixed(3)}` : '—'}
                        </td>
                        <td class="num-col">
                          {row.offer.billing_mode === 'serverless_per_sec'
                            ? 'Per-sec'
                            : row.breakEvenDailyTokensM !== null
                            ? `${row.breakEvenDailyTokensM}M/d`
                            : 'Never'}
                        </td>
                        <td class="num-col">
                          {input.dailyTokensM > 0 ? (
                            <span class={saves ? 'delta-pos' : 'delta-neg'}>
                              {saves ? `-${fmtUsd(row.monthlySavingsVsApi)}` : `+${fmtUsd(Math.abs(row.monthlySavingsVsApi))}`}
                              <div class="provider-tier">
                                {saves ? `-${Math.abs(row.savingsPctVsApi).toFixed(0)}%` : `+${Math.abs(row.savingsPctVsApi).toFixed(0)}%`}
                              </div>
                            </span>
                          ) : (
                            '—'
                          )}
                        </td>
                        <td class="num-col">
                          <a
                            href={link.href}
                            target="_blank"
                            rel={link.rel}
                            class={`btn btn-sm ${row.isBestValue ? 'btn-primary' : ''}`}
                          >
                            {row.offer.provider === 'modal' || row.offer.provider === 'lambda'
                              ? 'Pricing'
                              : row.offer.billing_mode === 'serverless_per_sec'
                              ? 'Serverless'
                              : 'Launch'}{' '}
                            &rarr;
                          </a>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}

          <div class="disclosure-inline">
            <span>{getDisclosureText()}</span>
            <span class="mono">
              Snapshot UTC: {prices.generated_at_utc.replace('T', ' ').replace('Z', ' UTC')} &middot;{' '}
              <a href="/methodology">Formulas &amp; Sources</a>
            </span>
          </div>
        </section>
      </div>
    </div>
  );
}

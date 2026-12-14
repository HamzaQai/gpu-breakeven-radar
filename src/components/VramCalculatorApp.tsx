import { useEffect, useMemo, useState } from 'preact/hooks';
import {
  buildProviderOutboundLink,
  getDisclosureText,
  getInlineAffiliateDisclosure,
} from '../lib/affiliates';
import {
  HOURS_PER_MONTH,
  buildDockerComposeYaml,
  buildSkyPilotYaml,
  computeVramBreakdown,
  computeVramGpuMatrix,
  encodeStateToQuery,
} from '../lib/calculator';
import { SELF_HOSTED_MODELS, getSelfHostedModel } from '../lib/catalog';
import type { KvPrecision, PricesPayload, Quantization, SelfHostedModelSpec } from '../lib/types';
import ProviderBadge, { GpuChipBadge, SelectChevron } from './ProviderBadge';

interface Props {
  prices: PricesPayload;
}

function fmtUsd(n: number): string {
  return `$${Math.round(n).toLocaleString('en-US')}`;
}

export default function VramCalculatorApp({ prices }: Props) {
  const [mode, setMode] = useState<'catalog' | 'custom'>('catalog');
  const [modelSlug, setModelSlug] = useState<string>('llama-3-3-70b');
  const [customParamsB, setCustomParamsB] = useState<number>(70);
  const [customLayers, setCustomLayers] = useState<number>(80);
  const [customKvHeads, setCustomKvHeads] = useState<number>(8);
  const [customHeadDim, setCustomHeadDim] = useState<number>(128);

  const [quantization, setQuantization] = useState<Quantization>('fp8');
  const [kvPrecision, setKvPrecision] = useState<KvPrecision>('auto');
  const [contextTokens, setContextTokens] = useState<number>(8192);
  const [concurrency, setConcurrency] = useState<number>(16);
  const [copiedCmd, setCopiedCmd] = useState<'none' | 'vllm' | 'docker' | 'skypilot' | 'url'>('none');

  // Hydrate VRAM calculator state from URL query params for shareable links
  useEffect(() => {
    if (typeof window === 'undefined' || !window.location.search) return;
    const p = new URLSearchParams(window.location.search);
    const m = p.get('mode');
    if (m === 'custom') {
      setMode('custom');
      const pb = Number(p.get('params'));
      const ly = Number(p.get('layers'));
      const kvh = Number(p.get('kvh'));
      const hd = Number(p.get('hdim'));
      if (Number.isFinite(pb) && pb >= 0.5) setCustomParamsB(Math.min(2000, pb));
      if (Number.isFinite(ly) && ly >= 1) setCustomLayers(Math.min(256, Math.round(ly)));
      if (Number.isFinite(kvh) && kvh >= 1) setCustomKvHeads(Math.min(128, Math.round(kvh)));
      if (Number.isFinite(hd) && hd >= 32) setCustomHeadDim(Math.min(512, Math.round(hd)));
    } else {
      const slug = p.get('model');
      if (slug && SELF_HOSTED_MODELS.some((x) => x.slug === slug)) setModelSlug(slug);
    }
    const q = p.get('quant');
    if (q === 'bf16' || q === 'fp8' || q === 'int4') setQuantization(q);
    const kv = p.get('kv');
    if (kv === 'auto' || kv === 'fp16' || kv === 'fp8') setKvPrecision(kv);
    const ctx = Number(p.get('ctx'));
    if (Number.isFinite(ctx) && ctx >= 512) setContextTokens(Math.min(131072, Math.round(ctx)));
    const conc = Number(p.get('conc'));
    if (Number.isFinite(conc) && conc >= 1) setConcurrency(Math.min(512, Math.round(conc)));
  }, []);

  const handleShareVramUrl = async () => {
    if (typeof window === 'undefined') return;
    const p = new URLSearchParams();
    if (mode === 'custom') {
      p.set('mode', 'custom');
      p.set('params', String(customParamsB));
      p.set('layers', String(customLayers));
      p.set('kvh', String(customKvHeads));
      p.set('hdim', String(customHeadDim));
    } else {
      p.set('model', modelSlug);
    }
    p.set('quant', quantization);
    if (kvPrecision !== 'auto') p.set('kv', kvPrecision);
    p.set('ctx', String(contextTokens));
    p.set('conc', String(concurrency));
    const url = `${window.location.origin}${window.location.pathname}?${p.toString()}`;
    window.history.replaceState(null, '', `?${p.toString()}`);
    try {
      await navigator.clipboard.writeText(url);
      setCopiedCmd('url');
      setTimeout(() => setCopiedCmd('none'), 2000);
    } catch {
      window.prompt('Copy VRAM calculation link:', url);
    }
  };

  const activeModel: SelfHostedModelSpec = useMemo(() => {
    if (mode === 'catalog') return getSelfHostedModel(modelSlug);
    const safeParams = Math.min(2000, Math.max(0.5, Number(customParamsB) || 70));
    const safeLayers = Math.min(256, Math.max(1, Math.round(Number(customLayers) || 80)));
    const safeKvHeads = Math.min(128, Math.max(1, Math.round(Number(customKvHeads) || 8)));
    const safeHeadDim = Math.min(512, Math.max(32, Math.round(Number(customHeadDim) || 128)));
    const kvBytesFp16 = 2 * safeLayers * safeKvHeads * safeHeadDim * 2;
    return {
      slug: 'llama-3-3-70b',
      name: `Custom ${safeParams}B Dense Model`,
      family: 'Custom',
      architecture: 'dense',
      totalParamsB: safeParams,
      activeParamsB: safeParams,
      hfRepoId: '<org>/<your-model>',
      kvBytesPerTokenFp16: kvBytesFp16,
      kvArchitectureNote: `Custom GQA (${safeLayers} layers, ${safeKvHeads} KV heads, ${safeHeadDim} dim) -> ${(kvBytesFp16 / 1024).toFixed(0)} KB/tok FP16`,
      nativeQuant: quantization,
      defaultApiBenchmarkId: 'together-llama-3-3-70b',
      defaultApiBenchmarkSlug: 'llama-3-3-70b',
      commonCrossTierApiSlugs: [],
      license: 'Custom',
      maxContext: 131_072,
      summary: 'User-defined transformer parameters.',
    };
  }, [mode, modelSlug, customParamsB, customLayers, customKvHeads, customHeadDim, quantization]);

  const vram = useMemo(
    () => computeVramBreakdown(activeModel, quantization, contextTokens, concurrency, kvPrecision),
    [activeModel, quantization, kvPrecision, contextTokens, concurrency]
  );

  const gpuMatrix = useMemo(
    () =>
      computeVramGpuMatrix(
        activeModel,
        quantization,
        contextTokens,
        concurrency,
        kvPrecision,
        prices.gpu_offers
      ),
    [activeModel, quantization, contextTokens, concurrency, kvPrecision, prices.gpu_offers]
  );

  // Guaranteed to match row #1 of the matrix (non-blocked, native-capable sorted first by $/hr)
  const bestFit = gpuMatrix.find((g) => !g.blockedByTp && g.cheapest) ?? null;

  const vllmCmd = useMemo(() => {
    const tp = bestFit?.cheapest?.offerTp ?? bestFit?.tpSize ?? 1;
    const kvFlag =
      kvPrecision === 'fp16'
        ? ''
        : kvPrecision === 'fp8' || quantization !== 'bf16'
        ? ' --kv-cache-dtype fp8'
        : '';
    const qFlag =
      quantization === 'fp8'
        ? ' --quantization fp8'
        : quantization === 'int4'
        ? ' --quantization awq_marlin'
        : '';
    return `vllm serve ${activeModel.hfRepoId} --tensor-parallel-size ${tp} --max-model-len ${contextTokens} --gpu-memory-utilization 0.90${qFlag}${kvFlag}`;
  }, [activeModel.hfRepoId, bestFit, quantization, kvPrecision, contextTokens]);

  const weightsPct = Math.min(100, (vram.weightsGb / Math.max(1, vram.totalRequiredGb)) * 100);
  const kvPct = Math.min(100 - weightsPct, (vram.kvCacheGb / Math.max(1, vram.totalRequiredGb)) * 100);
  const ovhPct = Math.max(0, 100 - weightsPct - kvPct);

  const handleCopyCmd = async () => {
    try {
      await navigator.clipboard.writeText(vllmCmd);
      setCopiedCmd('vllm');
      setTimeout(() => setCopiedCmd('none'), 2000);
    } catch {
      // Ignore clipboard failure
    }
  };

  const handleCopyYaml = async (kind: 'docker' | 'skypilot') => {
    if (!bestFit) return;
    const tp = bestFit.cheapest?.offerTp ?? bestFit.tpSize;
    const payload = {
      model: activeModel,
      gpuSpec: bestFit.spec,
      tpSize: tp,
      maxModelLen: contextTokens,
      quantization,
      kvPrecision,
      providerName: bestFit.cheapest?.offer.provider_name,
      hourlyRatePerGpu: bestFit.cheapest?.offer.price_per_hour,
    };
    const yaml = kind === 'docker' ? buildDockerComposeYaml(payload) : buildSkyPilotYaml(payload);
    try {
      await navigator.clipboard.writeText(yaml);
      setCopiedCmd(kind);
      setTimeout(() => setCopiedCmd('none'), 2000);
    } catch {
      window.prompt(kind === 'docker' ? 'Copy docker-compose.yml:' : 'Copy skypilot.yaml:', yaml);
    }
  };

  const bestPartnerLink =
    bestFit?.deployPartner
      ? buildProviderOutboundLink(
          bestFit.deployPartner.offer.provider,
          'vram_calculator_hero',
          bestFit.spec.slug,
          bestFit.deployPartner.offer.billing_mode
        )
      : null;

  const breakEvenHref =
    mode === 'catalog'
      ? `/?${encodeStateToQuery({
          selfHostedModelSlug: activeModel.slug,
          apiModelId: activeModel.defaultApiBenchmarkId,
          dailyTokensM: 80,
          inputRatio: 0.75,
          cacheHitRate: 0.25,
          utilizationPct: 50,
          quantization,
          kvPrecision,
          avgContextTokens: contextTokens,
          peakConcurrency: concurrency,
          autoStopOffHours: false,
          preferredGpuSlug: bestFit?.spec.slug ?? 'all',
        })}`
      : null;

  return (
    <div class="calc-grid">
      {/* LEFT CONTROLS */}
      <aside id="vram-controls" class="panel calc-controls-rail" aria-label="VRAM calculator controls">
        <div class="panel-header">
          <div>
            <h2 class="panel-title">Model &amp; KV-Cache Sizing</h2>
            <div class="panel-sub">Exact GQA / MLA transformer memory math</div>
          </div>
        </div>

        <div class="panel-pad">
          <div class="control-group">
            <div class="segmented" style={{ gridTemplateColumns: '1fr 1fr' }} role="group" aria-label="Model input mode">
              <button
                type="button"
                class={`seg-btn ${mode === 'catalog' ? 'active' : ''}`}
                onClick={() => setMode('catalog')}
              >
                Verified Models
              </button>
              <button
                type="button"
                class={`seg-btn ${mode === 'custom' ? 'active' : ''}`}
                onClick={() => setMode('custom')}
              >
                Custom Specs
              </button>
            </div>
          </div>

          {mode === 'catalog' ? (
            <div class="control-group">
              <div class="control-label-row">
                <label class="control-label" for="vram-model-select">
                  Target Open-Weight Model
                </label>
                <span class="control-value">{activeModel.totalParamsB}B</span>
              </div>
              <span class="select-wrap">
                <select
                  id="vram-model-select"
                  name="vramModel"
                  class="select-input"
                  value={modelSlug}
                  onChange={(e) => setModelSlug((e.target as HTMLSelectElement).value)}
                >
                  {SELF_HOSTED_MODELS.map((m) => (
                    <option key={m.slug} value={m.slug}>
                      {m.name}
                    </option>
                  ))}
                </select>
                <SelectChevron />
              </span>
              <div class="range-ticks" style={{ marginTop: '5px' }}>
                <span>{activeModel.kvArchitectureNote}</span>
              </div>
            </div>
          ) : (
            <div class="control-group" style={{ display: 'grid', gap: '10px' }}>
              <div class="two-col-controls">
                <div>
                  <label class="control-label" for="custom-params">Total Params (B)</label>
                  <input
                    id="custom-params"
                    type="number"
                    class="num-input"
                    min="0.5"
                    max="2000"
                    step="0.5"
                    value={customParamsB}
                    onInput={(e) => setCustomParamsB(Number((e.target as HTMLInputElement).value))}
                  />
                </div>
                <div>
                  <label class="control-label" for="custom-layers">Layers</label>
                  <input
                    id="custom-layers"
                    type="number"
                    class="num-input"
                    min="1"
                    max="256"
                    value={customLayers}
                    onInput={(e) => setCustomLayers(Number((e.target as HTMLInputElement).value))}
                  />
                </div>
              </div>
              <div class="two-col-controls">
                <div>
                  <label class="control-label" for="custom-kv-heads">GQA KV Heads</label>
                  <input
                    id="custom-kv-heads"
                    type="number"
                    class="num-input"
                    min="1"
                    max="128"
                    value={customKvHeads}
                    onInput={(e) => setCustomKvHeads(Number((e.target as HTMLInputElement).value))}
                  />
                </div>
                <div>
                  <label class="control-label" for="custom-head-dim">Head Dim</label>
                  <input
                    id="custom-head-dim"
                    type="number"
                    class="num-input"
                    min="32"
                    max="512"
                    step="32"
                    value={customHeadDim}
                    onInput={(e) => setCustomHeadDim(Number((e.target as HTMLInputElement).value))}
                  />
                </div>
              </div>
            </div>
          )}

          <div class="control-group">
            <div class="control-label-row">
              <span class="control-label">Weight Quantization</span>
              <span class="control-value">{vram.weightsGb} GB weights</span>
            </div>
            <div class="segmented" role="group" aria-label="Weight quantization">
              {(['bf16', 'fp8', 'int4'] as Quantization[]).map((q) => (
                <button
                  key={q}
                  type="button"
                  class={`seg-btn ${quantization === q ? 'active' : ''}`}
                  onClick={() => setQuantization(q)}
                >
                  {q.toUpperCase()}
                </button>
              ))}
            </div>
          </div>

          <div class="control-group">
            <div class="control-label-row">
              <span class="control-label">KV-Cache Dtype</span>
              <span class="control-value">{vram.kvCacheGb} GB KV</span>
            </div>
            <div class="segmented" role="group" aria-label="KV cache dtype">
              {(['auto', 'fp16', 'fp8'] as KvPrecision[]).map((kv) => (
                <button
                  key={kv}
                  type="button"
                  class={`seg-btn ${kvPrecision === kv ? 'active' : ''}`}
                  onClick={() => setKvPrecision(kv)}
                >
                  {kv === 'auto' ? 'AUTO' : kv.toUpperCase()}
                </button>
              ))}
            </div>
          </div>

          <div class="control-group">
            <div class="control-label-row">
              <label class="control-label" for="vram-ctx-select">
                Active Context Length
              </label>
              <span class="control-value">{(contextTokens / 1024).toFixed(0)}k tokens</span>
            </div>
            <span class="select-wrap">
              <select
                id="vram-ctx-select"
                name="contextTokens"
                class="select-input mono"
                value={contextTokens}
                onChange={(e) => setContextTokens(Number((e.target as HTMLSelectElement).value))}
              >
                <option value={2048}>2,048 tokens (2k)</option>
                <option value={4096}>4,096 tokens (4k)</option>
                <option value={8192}>8,192 tokens (8k)</option>
                <option value={16384}>16,384 tokens (16k)</option>
                <option value={32768}>32,768 tokens (32k)</option>
                <option value={65536}>65,536 tokens (64k)</option>
                <option value={131072}>131,072 tokens (128k)</option>
              </select>
              <SelectChevron />
            </span>
          </div>

          <div class="control-group">
            <div class="control-label-row">
              <label class="control-label" for="vram-conc-range">
                Concurrent Requests (Batch Size)
              </label>
              <span class="control-value">{concurrency} users</span>
            </div>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 78px', gap: '8px', alignItems: 'center' }}>
              <input
                id="vram-conc-range"
                type="range"
                class="range-input"
                min="1"
                max="128"
                step="1"
                value={Math.min(128, concurrency)}
                onInput={(e) => setConcurrency(Number((e.target as HTMLInputElement).value))}
              />
              <input
                id="vram-conc-num"
                aria-label="Exact concurrent requests"
                type="number"
                class="num-input"
                min="1"
                max="512"
                value={concurrency}
                onInput={(e) => setConcurrency(Math.max(1, Math.min(512, Number((e.target as HTMLInputElement).value) || 1)))}
              />
            </div>
          </div>

          <div class="vram-summary">
            <div class="control-label-row">
              <span class="control-label">Total Serving VRAM Required</span>
              <span class="control-value">{vram.totalRequiredGb} GB</span>
            </div>
            <div class="vram-bar">
              <div class="vram-seg-weights" style={{ width: `${weightsPct}%` }} />
              <div class="vram-seg-kv" style={{ width: `${kvPct}%` }} />
              <div class="vram-seg-ovh" style={{ width: `${ovhPct}%` }} />
            </div>
            <div class="vram-legend mono">
              <span>Weights {vram.weightsGb} GB</span>
              <span>KV {vram.kvCacheGb} GB</span>
              <span>CUDA/Act {vram.runtimeOverheadGb} GB</span>
            </div>
          </div>
        </div>
      </aside>

      {/* RIGHT WORKSPACE */}
      <div class="calc-workspace">
        <section class="panel" aria-label="VRAM sizing verdict">
          <div class="verdict-card">
            <div class="verdict-top">
              <div style={{ flex: '1 1 360px', minWidth: 0 }}>
                <span class="verdict-badge dedicated">
                  MINIMUM FOOTPRINT &middot; {vram.totalRequiredGb} GB VRAM ({quantization.toUpperCase()})
                </span>
                <h2 class="verdict-headline">
                  {bestFit && bestFit.cheapest
                    ? `Lowest-cost verified host: ${bestFit.cheapest.offerTp}x ${bestFit.spec.shortName} (${bestFit.cheapest.offer.provider_name}) at $${(bestFit.cheapest.offerTp * bestFit.cheapest.offer.price_per_hour).toFixed(2)}/hr`
                    : `Requires ${vram.totalRequiredGb} GB usable VRAM across multi-GPU tensor parallelism`}
                </h2>
                <p class="verdict-sub">
                  {activeModel.name} at {(contextTokens / 1024).toFixed(0)}k context &times; {concurrency} concurrent requests ={' '}
                  <span class="mono">{vram.weightsGb} GB</span> weights + <span class="mono">{vram.kvCacheGb} GB</span> KV cache +{' '}
                  <span class="mono">{vram.runtimeOverheadGb} GB</span> CUDA/activation buffer (sized against 90% usable VRAM).
                </p>
              </div>
              <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-end', gap: '4px' }}>
                <div class="action-bar">
                  <a href="#vram-controls" class="btn btn-sm mobile-only-jump">
                    Model inputs &darr;
                  </a>
                  <button type="button" class="btn btn-sm" onClick={handleShareVramUrl}>
                    {copiedCmd === 'url' ? 'Copied link ✓' : 'Share link'}
                  </button>
                  {breakEvenHref && (
                    <a href={breakEvenHref} class="btn btn-sm">
                      <span>Break-Even Calc</span>
                      <span aria-hidden="true">&rarr;</span>
                    </a>
                  )}
                  {bestFit?.deployPartner && bestPartnerLink && (
                    <a
                      href={bestPartnerLink.href}
                      target="_blank"
                      rel={bestPartnerLink.rel}
                      data-track-provider={bestFit.deployPartner.offer.provider}
                      data-track-placement="vram_verdict"
                      data-track-item={bestFit.spec.slug}
                      class="btn btn-primary btn-sm btn-cta-primary"
                    >
                      {`Launch ${bestFit.deployPartner.offerTp}x ${bestFit.spec.shortName} on ${bestFit.deployPartner.offer.provider_name} ($${(bestFit.deployPartner.offerTp * bestFit.deployPartner.offer.price_per_hour).toFixed(2)}/hr)\u00A0→`}
                    </a>
                  )}
                </div>
                {bestPartnerLink?.isAffiliate && (
                  <span style={{ fontSize: '0.68rem', color: 'var(--text-muted)' }}>
                    {getInlineAffiliateDisclosure()}
                  </span>
                )}
              </div>
            </div>

            <div class="vllm-strip">
              <code class="mono" style={{ fontSize: '0.73rem', color: 'var(--text)', wordBreak: 'break-all' }}>
                {vllmCmd}
              </code>
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap', maxWidth: '100%', minWidth: 0 }}>
                <span class="manifest-label mono">Deploy manifest:</span>
                <div class="manifest-seg" role="group" aria-label="Copy deployment manifest">
                  <button
                    type="button"
                    class={`manifest-seg-btn ${copiedCmd === 'vllm' ? 'copied' : ''}`}
                    onClick={handleCopyCmd}
                  >
                    {copiedCmd === 'vllm' ? 'vLLM ✓' : 'vLLM'}
                  </button>
                  <button
                    type="button"
                    class={`manifest-seg-btn ${copiedCmd === 'docker' ? 'copied' : ''}`}
                    onClick={() => handleCopyYaml('docker')}
                  >
                    {copiedCmd === 'docker' ? 'Docker ✓' : 'Docker'}
                  </button>
                  <button
                    type="button"
                    class={`manifest-seg-btn ${copiedCmd === 'skypilot' ? 'copied' : ''}`}
                    onClick={() => handleCopyYaml('skypilot')}
                  >
                    {copiedCmd === 'skypilot' ? 'SkyPilot ✓' : 'SkyPilot'}
                  </button>
                </div>
              </div>
            </div>
          </div>

          {/* 9-GPU Hardware Fit Matrix */}
          <div class="table-wrap">
            <table class="data-table responsive-cards">
              <thead>
                <tr>
                  <th>GPU Accelerator</th>
                  <th class="num-col">Min GPUs (TP)</th>
                  <th class="num-col">Usable VRAM (90%)</th>
                  <th class="num-col">Est. Decode</th>
                  <th class="num-col">Lowest Live Rate</th>
                  <th class="num-col">24/7 Monthly</th>
                  <th class="num-col">Actions</th>
                </tr>
              </thead>
              <tbody>
                {gpuMatrix.filter((r) => !r.blockedByTp).map((row) => {
                  const deploy = row.deployPartner ?? row.cheapest;
                  const outLink = deploy
                    ? buildProviderOutboundLink(
                        deploy.offer.provider,
                        'vram_calculator_table',
                        row.spec.slug,
                        deploy.offer.billing_mode
                      )
                    : null;
                  const beUrl =
                    mode === 'catalog'
                      ? `/?${encodeStateToQuery({
                          selfHostedModelSlug: activeModel.slug,
                          apiModelId: activeModel.defaultApiBenchmarkId,
                          dailyTokensM: 80,
                          inputRatio: 0.75,
                          cacheHitRate: 0.25,
                          utilizationPct: 50,
                          quantization,
                          kvPrecision,
                          avgContextTokens: contextTokens,
                          peakConcurrency: concurrency,
                          autoStopOffHours: false,
                          preferredGpuSlug: row.spec.slug,
                        })}`
                      : `/gpu/${row.spec.slug}`;

                  return (
                    <tr key={row.spec.slug} class={bestFit?.spec.slug === row.spec.slug ? 'row-best' : ''}>
                      <td class="col-provider">
                        <div class="provider-cell">
                          <span class="provider-name">
                            {row.cheapest && <ProviderBadge provider={row.cheapest.offer.provider} />}
                            <a href={`/gpu/${row.spec.slug}`} style={{ textDecoration: 'underline', textUnderlineOffset: '2px' }}>
                              {row.spec.shortName}
                            </a>
                            <GpuChipBadge gpuSlug={row.spec.slug} />
                            <span class="mono" style={{ fontSize: '0.72rem', color: 'var(--text-muted)' }}>
                              {row.spec.vramGb}GB &middot; {row.spec.memBandwidthTBs} TB/s
                            </span>
                            {bestFit?.spec.slug === row.spec.slug && <span class="badge badge-win">Cheapest Fit</span>}
                          </span>
                          <span class="provider-tier">
                            {row.blockedByTp
                              ? `Blocked: requires ${row.tpSize}x TP, exceeds ${row.spec.maxTpPerNode}x PCIe single-node limit`
                              : row.warning ?? row.spec.interconnect}
                          </span>
                        </div>
                      </td>
                      <td class="num-col" data-label="Min GPUs (TP)">
                        {row.blockedByTp ? (
                          <span class="badge badge-warn">Exceeds {row.spec.maxTpPerNode}x TP</span>
                        ) : (
                          <strong>{row.cheapest?.offerTp ?? row.tpSize}x</strong>
                        )}
                      </td>
                      <td class="num-col" data-label="Usable VRAM (90%)">
                        {row.blockedByTp ? (
                          '—'
                        ) : (
                          <div>
                            {row.usableVramGb} GB
                            <div class="provider-tier">+{row.headroomGb} GB free</div>
                          </div>
                        )}
                      </td>
                      <td class="num-col" data-label="Est. Decode">
                        {row.estTokSec ? `~${row.estTokSec.toLocaleString('en-US')} tok/s` : '—'}
                      </td>
                      <td class="num-col" data-label="Lowest Live Rate">
                        {row.cheapest ? (
                          <div>
                            ${(row.cheapest.offerTp * row.cheapest.offer.price_per_hour).toFixed(2)}/hr
                            <div class="provider-tier">
                              {row.cheapest.offer.provider_name} (${row.cheapest.offer.price_per_hour.toFixed(2)}/GPU)
                            </div>
                          </div>
                        ) : (
                          '—'
                        )}
                      </td>
                      <td class="num-col" data-label="24/7 Monthly" style={{ fontWeight: 600 }}>
                        {row.cheapest
                          ? `${fmtUsd(row.cheapest.offerTp * row.cheapest.offer.price_per_hour * HOURS_PER_MONTH)}/mo`
                          : '—'}
                      </td>
                      <td class="num-col col-action">
                        {!row.blockedByTp && deploy && outLink ? (
                          <span class="card-action-pair">
                            <a href={beUrl} class="btn btn-sm">
                              {mode === 'catalog' ? 'Break-Even' : 'GPU pricing'}
                            </a>
                            <a
                              href={outLink.href}
                              target="_blank"
                              rel={outLink.rel}
                              data-track-provider={deploy.offer.provider}
                              data-track-placement="vram_matrix_row"
                              data-track-item={row.spec.slug}
                              class={`btn btn-sm ${bestFit?.spec.slug === row.spec.slug ? 'btn-primary' : ''}`}
                            >
                              <span>{deploy.offer.provider_name}</span>
                              <span aria-hidden="true">&rarr;</span>
                            </a>
                          </span>
                        ) : (
                          <span class="provider-tier">Try INT4</span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          {gpuMatrix.some((r) => r.blockedByTp) && (
            <div style={{ padding: '10px 16px', borderTop: '1px solid var(--border)' }}>
              <details class="chart-drawer" style={{ marginTop: 0, paddingTop: 0, borderTop: 0 }}>
                <summary class="chart-drawer-summary">
                  <span class="mono" style={{ fontSize: '0.73rem', color: 'var(--text-muted)' }}>
                    Show {gpuMatrix.filter((r) => r.blockedByTp).length} GPUs blocked by VRAM / single-node TP limit
                  </span>
                  <span class="drawer-caret mono" aria-hidden="true">&#9662;</span>
                </summary>
                <div style={{ display: 'grid', gap: '6px', marginTop: '8px' }}>
                  {gpuMatrix
                    .filter((r) => r.blockedByTp)
                    .map((row) => (
                      <div key={row.spec.slug} class="blocked-gpu-row mono">
                        <span>
                          <strong>{row.spec.shortName}</strong> ({row.spec.vramGb}GB)
                        </span>
                        <span style={{ color: 'var(--warn-text)' }}>
                          Needs {row.tpSize}x TP (exceeds {row.spec.maxTpPerNode}x single-node limit — try INT4)
                        </span>
                      </div>
                    ))}
                </div>
              </details>
            </div>
          )}
          <div class="disclosure-inline">
            <span>{getDisclosureText()}</span>
            <span class="mono">
              <a href="/methodology">Exact VRAM &amp; KV-Cache Equations &rarr;</a>
            </span>
          </div>
        </section>
      </div>
    </div>
  );
}

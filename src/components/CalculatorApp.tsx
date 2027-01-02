import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import {
  buildApiOutboundLink,
  buildProviderOutboundLink,
  getDisclosureText,
  getProviderFactualNote,
  isProviderAffiliateActive,
  resolveApiProviderId,
} from '../lib/affiliates';
import {
  DEFAULT_CALCULATOR_INPUT,
  buildDockerComposeYaml,
  buildSkyPilotYaml,
  calculateBreakEven,
  computeStressTestSuite,
  decodeStateFromQuery,
  encodeStateToQuery,
  sanitizeInput,
} from '../lib/calculator';
import { GPU_LIST, GPU_SPECS, SELF_HOSTED_MODELS, WORKLOAD_PRESETS, getSelfHostedModel } from '../lib/catalog';
import type {
  CalculatorInput,
  GpuSlug,
  OfferEvaluation,
  PricesPayload,
  Quantization,
  StressScenarioId,
} from '../lib/types';
import BreakEvenChart from './BreakEvenChart';
import FinOpsBriefModal from './FinOpsBriefModal';
import ProviderBadge, { GpuChipBadge, ParadigmIcon, SelectChevron } from './ProviderBadge';

interface Props {
  prices: PricesPayload;
  initialInput?: Partial<CalculatorInput>;
  campaign?: string;
}

interface PinnedStackRecord {
  input: CalculatorInput;
  gpuFilter: GpuSlug | 'all';
  modelName: string;
  winnerLabel: string;
  winnerMonthlyCost: number;
  pinnedAtUtc: string;
}

const PIN_STORAGE_KEY = 'gpubreakeven_pinned_v1';

const SHORT_PRESET_LABELS: Record<string, string> = {
  'coding-agents-team': 'Coding Agents',
  'rag-support-bot': 'RAG / Support',
  'batch-extraction-ocr': 'Batch / OCR',
  'realtime-voice-chat': 'Real-Time Voice',
};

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

function formatFleetLabel(ev: OfferEvaluation): string {
  if (ev.totalGpus === 0) return `0 GPUs (${ev.gpuSpec.shortName})`;
  if (ev.replicas > 1) return `${ev.totalGpus}x ${ev.gpuSpec.shortName} (${ev.replicas}×${ev.tpSize})`;
  return `${ev.totalGpus}x ${ev.gpuSpec.shortName}`;
}

function buildCompactCtaLabel(offerEval: OfferEvaluation, isNeutral: boolean): string {
  const perGpuHr = offerEval.offer.price_per_hour.toFixed(2);
  const fleetHr = (offerEval.totalGpus * offerEval.offer.price_per_hour).toFixed(2);
  const cluster = `${offerEval.totalGpus}x ${offerEval.gpuSpec.shortName}`;
  const isSrv = offerEval.offer.billing_mode === 'serverless_per_sec';
  const rate = isSrv ? `$${perGpuHr}/hr` : `$${fleetHr}/hr`;

  if (isNeutral) {
    return isSrv
      ? `Open ${offerEval.offer.provider_name} Serverless (${rate})`
      : `View ${offerEval.offer.provider_name} ${cluster} (${rate})`;
  }
  if (isSrv) {
    return `Launch ${offerEval.offer.provider_name} Serverless (${rate})`;
  }
  return `Launch ${cluster} on ${offerEval.offer.provider_name} (${rate})`;
}

export default function CalculatorApp({
  prices,
  initialInput = {},
  campaign = 'home_calculator',
}: Props) {
  const [input, setInput] = useState<CalculatorInput>(() =>
    sanitizeInput({ ...DEFAULT_CALCULATOR_INPUT, ...initialInput })
  );
  const [activePreset, setActivePreset] = useState<string>('default');
  const [sortField, setSortField] = useState<SortField>('monthlyCost');
  const [sortAsc, setSortAsc] = useState<boolean>(true);
  const [billingFilter, setBillingFilter] = useState<BillingFilter>('all');
  const [gpuFilter, setGpuFilter] = useState<GpuSlug | 'all'>(initialInput.preferredGpuSlug ?? 'all');
  const [showAllOffers, setShowAllOffers] = useState<boolean>(false);
  const [presetPulse, setPresetPulse] = useState<boolean>(false);
  const [prevUtilBeforeBatch, setPrevUtilBeforeBatch] = useState<number | null>(null);
  const [activeStressId, setActiveStressId] = useState<StressScenarioId>('baseline');
  const [baselineSnapshot, setBaselineSnapshot] = useState<CalculatorInput | null>(null);
  const [briefOpen, setBriefOpen] = useState<boolean>(false);
  const [pinnedRecord, setPinnedRecord] = useState<PinnedStackRecord | null>(null);
  const [pinBannerDismissed, setPinBannerDismissed] = useState<boolean>(false);
  const [justPinned, setJustPinned] = useState<boolean>(false);
  const [copiedState, setCopiedState] = useState<'none' | 'url' | 'md' | 'slack' | 'vllm' | 'docker' | 'skypilot'>('none');
  const [showMobileSticky, setShowMobileSticky] = useState<boolean>(false);
  const [controlsDir, setControlsDir] = useState<'down' | 'up'>('down');
  const [nowMs, setNowMs] = useState<number>(() => Date.parse(prices.generated_at_utc) || Date.now());
  const verdictRef = useRef<HTMLDivElement>(null);
  const controlsRef = useRef<HTMLElement>(null);

  // Hydrate URL query state + validated pinned stack magnet + live wall clock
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
      setActivePreset('shared');
    }
    try {
      const raw = localStorage.getItem(PIN_STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as Partial<PinnedStackRecord>;
        if (parsed && parsed.input && typeof parsed.winnerMonthlyCost === 'number' && Number.isFinite(parsed.winnerMonthlyCost)) {
          const validGpuFilter: GpuSlug | 'all' =
            parsed.gpuFilter && (parsed.gpuFilter === 'all' || parsed.gpuFilter in GPU_SPECS)
              ? parsed.gpuFilter
              : 'all';
          const cleanInput = sanitizeInput(parsed.input);
          setPinnedRecord({
            input: cleanInput,
            gpuFilter: validGpuFilter,
            modelName: typeof parsed.modelName === 'string' && parsed.modelName.trim() ? parsed.modelName.slice(0, 64) : getSelfHostedModel(cleanInput.selfHostedModelSlug).name,
            winnerLabel: typeof parsed.winnerLabel === 'string' && parsed.winnerLabel.trim() ? parsed.winnerLabel.slice(0, 80) : '',
            winnerMonthlyCost: parsed.winnerMonthlyCost,
            pinnedAtUtc: typeof parsed.pinnedAtUtc === 'string' ? parsed.pinnedAtUtc : prices.generated_at_utc,
          });
        }
      }
    } catch {
      // Ignore storage errors
    }
  }, []);

  // Show mobile sticky verdict bar ONLY after the bottom edge of inline verdict has scrolled past the top of viewport (threshold: 0)
  useEffect(() => {
    if (typeof window === 'undefined' || !verdictRef.current || typeof IntersectionObserver === 'undefined') return;
    const obs = new IntersectionObserver(
      (entries) => {
        const entry = entries[0];
        if (!entry) return;
        setShowMobileSticky(!entry.isIntersecting && entry.boundingClientRect.bottom < 0);
      },
      { threshold: 0 }
    );
    obs.observe(verdictRef.current);
    return () => obs.disconnect();
  }, []);

  // Track real vertical direction toward #calc-controls for mobile sticky Tune arrow
  useEffect(() => {
    if (typeof window === 'undefined' || !controlsRef.current) return;
    const updateDir = () => {
      if (!controlsRef.current) return;
      const top = controlsRef.current.getBoundingClientRect().top;
      setControlsDir(top < 72 ? 'up' : 'down');
    };
    updateDir();
    window.addEventListener('scroll', updateDir, { passive: true });
    window.addEventListener('resize', updateDir, { passive: true });
    return () => {
      window.removeEventListener('scroll', updateDir);
      window.removeEventListener('resize', updateDir);
    };
  }, []);

  const result = useMemo(
    () => calculateBreakEven({ ...input, preferredGpuSlug: gpuFilter }, prices),
    [input, gpuFilter, prices]
  );

  const stressSuite = useMemo(
    () => computeStressTestSuite({ ...(baselineSnapshot ?? input), preferredGpuSlug: gpuFilter }, prices),
    [baselineSnapshot, input, gpuFilter, prices]
  );

  // Evaluate live price delta for returning user's pinned stack (0 PII)
  const pinnedLiveCheck = useMemo(() => {
    if (!pinnedRecord) return null;
    const liveRes = calculateBreakEven({ ...pinnedRecord.input, preferredGpuSlug: pinnedRecord.gpuFilter }, prices);
    const liveCost = liveRes.winningOffer ? liveRes.winningOffer.monthlyCost : liveRes.apiMonthlyCost;
    const delta = Math.round(liveCost - pinnedRecord.winnerMonthlyCost);
    const winnerChanged = liveRes.winnerLabel !== pinnedRecord.winnerLabel;
    return {
      liveWinner: liveRes.winnerLabel,
      liveCost,
      delta,
      winnerChanged,
    };
  }, [pinnedRecord, prices]);

  const sortedRows = useMemo(() => {
    const rows = result.evaluations.filter((e) => {
      if (billingFilter !== 'all' && e.offer.billing_mode !== billingFilter) return false;
      return true;
    });
    const copy = [...rows];
    copy.sort((a, b) => {
      const va =
        sortField === 'monthlyCost'
          ? a.monthlyCost
          : sortField === 'price_per_hour'
          ? a.offer.price_per_hour
          : sortField === 'effectiveCostPer1MTokens'
          ? a.effectiveCostPer1MTokens
          : a.breakEvenDailyTokensM ?? Number.POSITIVE_INFINITY;
      const vb =
        sortField === 'monthlyCost'
          ? b.monthlyCost
          : sortField === 'price_per_hour'
          ? b.offer.price_per_hour
          : sortField === 'effectiveCostPer1MTokens'
          ? b.effectiveCostPer1MTokens
          : b.breakEvenDailyTokensM ?? Number.POSITIVE_INFINITY;
      return sortAsc ? va - vb : vb - va;
    });
    return copy;
  }, [result.evaluations, billingFilter, sortField, sortAsc]);

  const bestPartnerServerless = useMemo(
    () =>
      result.evaluations.find(
        (e) => e.offer.billing_mode === 'serverless_per_sec' && isProviderAffiliateActive(e.offer.provider)
      ) ?? null,
    [result.evaluations]
  );

  const bestPartnerDedicated = useMemo(
    () =>
      result.evaluations.find(
        (e) => e.offer.billing_mode === 'dedicated_hourly' && isProviderAffiliateActive(e.offer.provider)
      ) ?? null,
    [result.evaluations]
  );

  const utmCampaignBase = activePreset && activePreset !== 'default' ? `${campaign}_${activePreset}` : campaign;

  const handlePinStack = () => {
    const winCost = result.winningOffer ? result.winningOffer.monthlyCost : result.apiMonthlyCost;
    const record: PinnedStackRecord = {
      input: { ...input },
      gpuFilter,
      modelName: result.model.name,
      winnerLabel: result.winnerLabel,
      winnerMonthlyCost: winCost,
      pinnedAtUtc: prices.generated_at_utc,
    };
    try {
      localStorage.setItem(PIN_STORAGE_KEY, JSON.stringify(record));
      setPinnedRecord(record);
      setPinBannerDismissed(true);
      setJustPinned(true);
      setTimeout(() => setJustPinned(false), 2400);
    } catch {
      // Ignore storage failure
    }
  };

  const handleLoadPinnedStack = () => {
    if (!pinnedRecord) return;
    setActivePreset('pinned');
    setActiveStressId('baseline');
    setBaselineSnapshot(null);
    setPrevUtilBeforeBatch(null);
    setInput(sanitizeInput(pinnedRecord.input));
    setGpuFilter(pinnedRecord.gpuFilter);
    setPinBannerDismissed(true);
  };

  const handleClearPinnedStack = () => {
    try {
      localStorage.removeItem(PIN_STORAGE_KEY);
    } catch {
      // Ignore
    }
    setPinnedRecord(null);
    setPinBannerDismissed(true);
  };

  const handleToggleSimulateBatch = () => {
    setActiveStressId('baseline');
    setBaselineSnapshot(null);
    if (prevUtilBeforeBatch !== null) {
      const restore = prevUtilBeforeBatch;
      setPrevUtilBeforeBatch(null);
      setInput((prev) => sanitizeInput({ ...prev, utilizationPct: restore }));
    } else {
      setPrevUtilBeforeBatch(input.utilizationPct);
      setActivePreset('custom');
      setInput((prev) => sanitizeInput({ ...prev, utilizationPct: 90 }));
    }
  };

  const handleSelectStress = (id: StressScenarioId) => {
    setPrevUtilBeforeBatch(null);
    const base = baselineSnapshot ?? input;
    if (id === 'baseline') {
      setActiveStressId('baseline');
      if (baselineSnapshot) {
        setInput(baselineSnapshot);
        setBaselineSnapshot(null);
      }
      return;
    }
    const targetScenario = stressSuite.scenarios.find((s) => s.id === id);
    if (!targetScenario) return;
    if (!baselineSnapshot) setBaselineSnapshot(base);
    setActiveStressId(id);
    setPresetPulse(false);
    setTimeout(() => setPresetPulse(true), 10);
    setTimeout(() => setPresetPulse(false), 480);
    setInput(sanitizeInput({ ...base, ...targetScenario.inputPatch }));
  };

  const updateField = <K extends keyof CalculatorInput>(key: K, value: CalculatorInput[K]) => {
    setActivePreset('custom');
    setActiveStressId('baseline');
    setBaselineSnapshot(null);
    setInput((prev) => sanitizeInput({ ...prev, [key]: value }));
  };

  const handleModelChange = (nextModelSlug: string) => {
    setActivePreset('custom');
    setActiveStressId('baseline');
    setBaselineSnapshot(null);
    const prevModel = getSelfHostedModel(input.selfHostedModelSlug);
    const nextModel = getSelfHostedModel(nextModelSlug);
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
    setActiveStressId('baseline');
    setBaselineSnapshot(null);
    setPrevUtilBeforeBatch(null);
    setPresetPulse(false);
    setTimeout(() => setPresetPulse(true), 10);
    setTimeout(() => setPresetPulse(false), 480);
    setInput((prev) =>
      sanitizeInput({
        ...prev,
        dailyTokensM: p.dailyTokensM,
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

  const buildShareUrl = () => {
    const qs = encodeStateToQuery({ ...input, preferredGpuSlug: gpuFilter });
    return typeof window !== 'undefined'
      ? `${window.location.origin}${window.location.pathname}?${qs}`
      : `https://gpubreakeven.dev/?${qs}`;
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
      window.prompt('Copy shareable link:', shareUrl);
    }
  };

  const handleCopySlackVerdict = async () => {
    const shareUrl = buildShareUrl();
    const winCost = result.winningOffer ? result.winningOffer.monthlyCost : result.apiMonthlyCost;
    const saveText =
      result.winningOffer && result.winningOffer.monthlySavingsVsApi > 0
        ? ` — saves ${fmtUsd(result.winningOffer.monthlySavingsVsApi)}/mo (-${Math.abs(result.winningOffer.savingsPctVsApi).toFixed(0)}%) vs. ${result.apiModel.display_name}`
        : ` (cheapest vs. dedicated GPU at ${input.dailyTokensM}M tok/day)`;
    const text = [
      `*GPU Break-Even (${result.model.name} · ${input.dailyTokensM}M tok/d · ${input.utilizationPct}% duty)*`,
      `Winner: *${result.winnerLabel}* at *${fmtUsd(winCost)}/mo*${saveText}`,
      `Live math: ${shareUrl}`,
    ].join('\n');
    try {
      await navigator.clipboard.writeText(text);
      setCopiedState('slack');
      setTimeout(() => setCopiedState('none'), 2200);
    } catch {
      window.prompt('Copy Slack verdict:', text);
    }
  };

  const handleCopyVllm = async () => {
    try {
      await navigator.clipboard.writeText(result.vllmVerifyCommand);
      setCopiedState('vllm');
      setTimeout(() => setCopiedState('none'), 2200);
    } catch {
      // Ignore
    }
  };

  const handleCopyDeployYaml = async (kind: 'docker' | 'skypilot') => {
    const target = result.verifyTestOffer ?? result.bestDedicated ?? result.winningOffer;
    if (!target) return;
    const payload = {
      model: result.model,
      gpuSpec: target.gpuSpec,
      tpSize: target.tpSize,
      maxModelLen: input.avgContextTokens,
      quantization: input.quantization,
      kvPrecision: input.kvPrecision ?? 'auto',
      providerName: target.offer.provider_name,
      hourlyRatePerGpu: target.offer.price_per_hour,
    };
    const yaml = kind === 'docker' ? buildDockerComposeYaml(payload) : buildSkyPilotYaml(payload);
    try {
      await navigator.clipboard.writeText(yaml);
      setCopiedState(kind);
      setTimeout(() => setCopiedState('none'), 2200);
    } catch {
      window.prompt(kind === 'docker' ? 'Copy docker-compose.yml:' : 'Copy skypilot.yaml:', yaml);
    }
  };

  const handleCopyMarkdown = async () => {
    const shareUrl = buildShareUrl();
    const top4 = result.evaluations.slice(0, 4);
    const annualSave =
      result.winningOffer && result.winningOffer.monthlySavingsVsApi > 0
        ? Math.round(result.winningOffer.monthlySavingsVsApi * 12)
        : 0;
    const lines = [
      `### FinOps Break-Even Brief: ${result.model.name} vs. ${result.apiModel.display_name}`,
      ...(result.isCrossTierComparison
        ? ['> Note: Cross-tier cost comparison only (different model families/quality tiers).']
        : []),
      `- **Workload:** ${input.dailyTokensM}M tokens/day (${Math.round(input.inputRatio * 100)}% in / ${Math.round((1 - input.inputRatio) * 100)}% out, ${Math.round(input.cacheHitRate * 100)}% cache hit, ${input.utilizationPct}% duty${(input.opsOverheadMonthlyUsd ?? 0) > 0 ? `, +$${(input.opsOverheadMonthlyUsd ?? 0).toLocaleString('en-US')}/mo Ops/SRE` : ''})`,
      `- **VRAM & Precision:** ${input.quantization.toUpperCase()} | ${result.vram.totalRequiredGb} GB (${result.vram.weightsGb}G weights + ${result.vram.kvCacheGb}G KV + ${result.vram.runtimeOverheadGb}G CUDA) | Prices as of ${fmtShortDate(prices.generated_at_utc)}`,
      `- **Verdict:** ${result.headlineSummary}${annualSave > 0 ? ` (**${fmtUsd(annualSave)}/yr** annualized)` : ''}`,
      `- **Stress Resilience:** ${stressSuite.robustnessCount}/${stressSuite.totalScenarios} stress shocks hold baseline paradigm`,
      '',
      '| Option | Topology | Est. Monthly | Eff. $/1M | Break-Even | vs. API |',
      '|---|---|---:|---:|---:|---:|',
      `| **${result.apiModel.display_name} (API)** | Hosted API | ${fmtUsd(result.apiMonthlyCost)}/mo | $${result.apiBlendedCostPer1M.toFixed(3)} | Baseline | — |`,
      ...top4.map(
        (r) =>
          `| ${r.offer.provider_name} · ${r.gpuSpec.shortName} (${r.offer.billing_mode === 'serverless_per_sec' ? 'Serverless' : 'Dedicated'}) | ${r.totalGpus}x ($${r.offer.price_per_hour.toFixed(2)}/hr) | ${fmtUsd(r.monthlyCost)}/mo | $${r.effectiveCostPer1MTokens.toFixed(3)} | ${r.offer.billing_mode === 'serverless_per_sec' ? 'Per-sec' : r.breakEvenDailyTokensM ? `${r.breakEvenDailyTokensM}M/d` : 'Never'} | ${r.monthlySavingsVsApi >= 0 ? `-${fmtUsd(r.monthlySavingsVsApi)} (-${Math.abs(r.savingsPctVsApi).toFixed(0)}%)` : `+${fmtUsd(Math.abs(r.monthlySavingsVsApi))} (+${Math.abs(r.savingsPctVsApi).toFixed(0)}%)`} |`
      ),
      '',
      `Interactive permalink: ${shareUrl}`,
      `*Calculated on [gpubreakeven.dev](https://gpubreakeven.dev) — 4-hourly verified Cloud GPU & LLM API prices.*`,
    ];
    try {
      await navigator.clipboard.writeText(lines.join('\n'));
      setCopiedState('md');
      setTimeout(() => setCopiedState('none'), 2200);
    } catch {
      // Ignore
    }
  };

  const proprietaryApis = useMemo(() => prices.api_models.filter((m) => m.category === 'proprietary'), [prices.api_models]);
  const openWeightApis = useMemo(() => prices.api_models.filter((m) => m.category !== 'proprietary'), [prices.api_models]);

  const weightsPct = Math.min(100, (result.vram.weightsGb / Math.max(1, result.vram.totalRequiredGb)) * 100);
  const kvPct = Math.min(100 - weightsPct, (result.vram.kvCacheGb / Math.max(1, result.vram.totalRequiredGb)) * 100);
  const ovhPct = Math.max(0, 100 - weightsPct - kvPct);

  const winnerOutbound =
    result.winningOffer && result.overallWinner !== 'api'
      ? buildProviderOutboundLink(
          result.winningOffer.offer.provider,
          `${utmCampaignBase}_verdict`,
          result.winningOffer.offer.gpu_slug,
          result.winningOffer.offer.billing_mode
        )
      : null;

  const winnerIsNeutral =
    result.winningOffer?.offer.provider === 'modal' || result.winningOffer?.offer.provider === 'lambda';
  const winnerHasNoAffiliate =
    !result.winningOffer || !isProviderAffiliateActive(result.winningOffer.offer.provider);

  const mobileStickyOutbound =
    result.winningOffer && result.overallWinner !== 'api'
      ? buildProviderOutboundLink(
          result.winningOffer.offer.provider,
          `${utmCampaignBase}_mobile_sticky`,
          result.winningOffer.offer.gpu_slug,
          result.winningOffer.offer.billing_mode
        )
      : null;

  const bestDedicatedOutbound = result.bestDedicated
    ? buildProviderOutboundLink(
        result.bestDedicated.offer.provider,
        `${utmCampaignBase}_tri_dedicated`,
        result.bestDedicated.offer.gpu_slug,
        result.bestDedicated.offer.billing_mode
      )
    : null;

  const bestServerlessOutbound = result.bestServerless
    ? buildProviderOutboundLink(
        result.bestServerless.offer.provider,
        `${utmCampaignBase}_tri_serverless`,
        result.bestServerless.offer.gpu_slug,
        result.bestServerless.offer.billing_mode
      )
    : null;

  // Single clean secondary partner CTA whenever a non-affiliated provider (Modal, Lambda, Vast.ai) or API wins
  const secondaryPartnerEval =
    result.overallWinner === 'serverless' && winnerHasNoAffiliate && bestPartnerServerless
      ? bestPartnerServerless
      : (result.overallWinner === 'api' || winnerHasNoAffiliate) && bestPartnerDedicated
      ? bestPartnerDedicated
      : null;

  const secondaryPartnerOutbound = secondaryPartnerEval
    ? buildProviderOutboundLink(
        secondaryPartnerEval.offer.provider,
        `${utmCampaignBase}_verdict_partner`,
        secondaryPartnerEval.offer.gpu_slug,
        secondaryPartnerEval.offer.billing_mode
      )
    : null;

  const verifyOutbound = result.verifyTestOffer
    ? buildProviderOutboundLink(
        result.verifyTestOffer.offer.provider,
        `${utmCampaignBase}_verify_1hr`,
        result.verifyTestOffer.offer.gpu_slug,
        result.verifyTestOffer.offer.billing_mode
      )
    : null;

  const verifyPartnerOutbound = result.verifyPartnerOffer
    ? buildProviderOutboundLink(
        result.verifyPartnerOffer.offer.provider,
        `${utmCampaignBase}_verify_partner_1hr`,
        result.verifyPartnerOffer.offer.gpu_slug,
        result.verifyPartnerOffer.offer.billing_mode
      )
    : null;

  const apiOutbound = buildApiOutboundLink(result.apiModel, `${utmCampaignBase}_tri_api`);
  const apiTrackProvider = resolveApiProviderId(result.apiModel) ?? 'api';

  const visibleTableRows = showAllOffers ? sortedRows : sortedRows.slice(0, 5);
  const verdictCost = result.winningOffer ? result.winningOffer.monthlyCost : result.apiMonthlyCost;

  return (
    <div>
      {/* Return-Visit Magnet Banner (Only shown when user previously pinned a stack, 0 PII) */}
      {pinnedRecord && pinnedLiveCheck && !pinBannerDismissed && (
        <div class="pinned-magnet-bar mono" role="status">
          <span>
            <strong>Pinned ({pinnedRecord.modelName}):</strong>{' '}
            {pinnedLiveCheck.delta <= -5
              ? `${pinnedLiveCheck.liveWinner} dropped ${fmtUsd(Math.abs(pinnedLiveCheck.delta))}/mo since your last visit`
              : pinnedLiveCheck.winnerChanged
              ? `winner shifted to ${pinnedLiveCheck.liveWinner} (${fmtUsd(pinnedLiveCheck.liveCost)}/mo)`
              : `${pinnedLiveCheck.liveWinner} · ${fmtUsd(pinnedLiveCheck.liveCost)}/mo`}
          </span>
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: '10px' }}>
            <button type="button" class="pinned-action-btn" onClick={handleLoadPinnedStack}>
              Load stack &rarr;
            </button>
            <button type="button" class="pinned-dismiss-btn" onClick={handleClearPinnedStack} aria-label="Unpin saved stack">
              &times;
            </button>
          </span>
        </div>
      )}

      {/* 4 Single-Line Workload Preset Pills (Zero clutter, 1 click) */}
      <div class="preset-pill-bar" role="group" aria-label="Real-world workload presets">
        {WORKLOAD_PRESETS.map((p) => (
          <button
            key={p.id}
            type="button"
            class={`preset-pill ${activePreset === p.id ? 'active' : ''}`}
            aria-pressed={activePreset === p.id}
            title={`${p.label}: ${p.meta} — ${p.description}`}
            onClick={() => applyPreset(p.id)}
          >
            {SHORT_PRESET_LABELS[p.id] ?? p.label}
          </button>
        ))}
      </div>

      <div class="calc-grid calc-grid-main">
        {/* LEFT RAIL: Mode Simple (STRICTLY 4 Visible Controls + 1 Collapsed Expert Drawer) */}
        <aside id="calc-controls" ref={controlsRef} class="panel calc-controls-rail" aria-label="Calculator parameters">
          <div class="panel-pad">
            {/* 1. Self-Hosted Model */}
            <div class="control-group">
              <div class="control-label-row">
                <label class="control-label" for="self-hosted-model">
                  Self-Hosted Model
                </label>
                <span class="control-value">{result.model.totalParamsB}B</span>
              </div>
              <span class="select-wrap">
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
                <SelectChevron />
              </span>
            </div>

            {/* 2. Compare Against API */}
            <div class="control-group">
              <div class="control-label-row">
                <label class="control-label" for="api-benchmark-model">
                  Compare Against API
                </label>
                <span class="control-value">${result.apiModel.input_per_1m}/${result.apiModel.output_per_1m}</span>
              </div>
              <span class="select-wrap">
                <select
                  id="api-benchmark-model"
                  name="apiModelId"
                  class="select-input"
                  value={result.apiModel.id}
                  onChange={(e) => updateField('apiModelId', (e.target as HTMLSelectElement).value)}
                >
                  <optgroup label="Open-Weight Hosted APIs (Same-Class)">
                    {openWeightApis.map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.display_name.replace(' Instruct Turbo', '').replace(' (Together AI)', ' · Together').replace(' (Novita AI)', ' · Novita').replace(' (OpenRouter)', ' · OpenRouter')} (${m.input_per_1m}/{m.output_per_1m})
                      </option>
                    ))}
                  </optgroup>
                  <optgroup label="Proprietary Frontier APIs (Cross-Tier)">
                    {proprietaryApis.map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.display_name.replace(' (Anthropic)', '').replace(' (OpenAI)', '')} (${m.input_per_1m}/{m.output_per_1m})
                      </option>
                    ))}
                  </optgroup>
                </select>
                <SelectChevron />
              </span>
            </div>

            {/* 3. Daily Token Volume */}
            <div class="control-group">
              <div class="control-label-row">
                <label class="control-label" for="daily-tokens-range">
                  Daily Token Volume
                </label>
                <span class="control-value">{input.dailyTokensM.toLocaleString('en-US')}M / day</span>
              </div>
              <input
                id="daily-tokens-range"
                name="dailyTokensRange"
                type="range"
                class="range-input"
                min="0"
                max="400"
                step="1"
                value={Math.min(400, input.dailyTokensM)}
                onInput={(e) => updateField('dailyTokensM', Number((e.target as HTMLInputElement).value))}
              />
              <div class="range-ticks mono">
                <span>API est. {fmtUsd(result.apiMonthlyCost)}/mo</span>
                <span>~{Math.round(input.dailyTokensM * 30.4375).toLocaleString('en-US')}M/mo</span>
              </div>
            </div>

            {/* 4. GPU Busy Time */}
            <div class="control-group">
              <div class="control-label-row">
                <label class="control-label" for="util-range">
                  GPU Busy Time
                </label>
                <span class="control-value">{input.utilizationPct}%</span>
              </div>
              <input
                id="util-range"
                name="utilizationPct"
                type="range"
                class="range-input"
                min="10"
                max="100"
                step="1"
                value={input.utilizationPct}
                onInput={(e) => updateField('utilizationPct', Number((e.target as HTMLInputElement).value))}
              />
              <div class="range-ticks mono">
                <span>15%</span>
                <span>8h day</span>
                <span>24/7</span>
              </div>
            </div>

            {/* 5. DevOps / SRE Overhead (3-pill honest engineering TCO toggle) */}
            <div class="control-group">
              <div class="control-label-row">
                <span class="control-label" id="ops-overhead-label">
                  DevOps / SRE Overhead
                </span>
                <span class="control-value">
                  {(input.opsOverheadMonthlyUsd ?? 0) > 0
                    ? `+$${(input.opsOverheadMonthlyUsd ?? 0).toLocaleString('en-US')}/mo`
                    : '$0 / mo'}
                </span>
              </div>
              <div class="segmented segmented-ops" role="group" aria-labelledby="ops-overhead-label">
                {(
                  [
                    { val: 0, label: '$0 Self-Managed' },
                    { val: 500, label: '+$500/mo Light Ops' },
                    { val: 2000, label: '+$2,000/mo Prod SRE' },
                  ] as const
                ).map((opt) => {
                  const isActive = (input.opsOverheadMonthlyUsd ?? 0) === opt.val;
                  return (
                    <button
                      key={opt.val}
                      type="button"
                      class={`seg-btn seg-btn-ops ${isActive ? 'active' : ''}`}
                      aria-pressed={isActive}
                      onClick={() => updateField('opsOverheadMonthlyUsd', opt.val)}
                    >
                      {opt.label}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* 1 Collapsed Expert Drawer: Caching, Precision, KV-Cache & Exact VRAM */}
            <details class="expert-drawer">
              <summary class="expert-drawer-summary">
                <span>Cache, precision &amp; VRAM</span>
                <span class="mono" style={{ color: 'var(--text-muted)', fontSize: '0.7rem' }}>
                  {input.quantization.toUpperCase()} &middot; {result.vram.totalRequiredGb}GB &#9662;
                </span>
              </summary>

              <div class="expert-drawer-body">
                <div class="control-group">
                  <div class="control-label-row">
                    <label class="control-label" for="daily-tokens-exact">
                      Exact Daily Volume (M)
                    </label>
                    <span class="control-value">{result.dailyInputTokensM}M in / {result.dailyOutputTokensM}M out</span>
                  </div>
                  <input
                    id="daily-tokens-exact"
                    name="dailyTokensM"
                    type="number"
                    class="num-input"
                    min="0"
                    max="10000"
                    step="1"
                    value={input.dailyTokensM}
                    onInput={(e) => updateField('dailyTokensM', Number((e.target as HTMLInputElement).value))}
                  />
                </div>

                <div class="two-col-controls control-group">
                  <div>
                    <div class="control-label-row">
                      <label class="control-label" for="cache-hit-range">
                        Cache Hit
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
                      onInput={(e) => updateField('cacheHitRate', Number((e.target as HTMLInputElement).value) / 100)}
                    />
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
                      onInput={(e) => updateField('inputRatio', Number((e.target as HTMLInputElement).value) / 100)}
                    />
                  </div>
                </div>

                <div class="control-group">
                  <div class="control-label-row">
                    <span class="control-label">Quantization</span>
                    <span class="control-value">{result.vram.totalRequiredGb} GB VRAM</span>
                  </div>
                  <div class="segmented" role="group" aria-label="Model quantization precision">
                    {(['bf16', 'fp8', 'int4'] as Quantization[]).map((q) => (
                      <button
                        key={q}
                        type="button"
                        class={`seg-btn ${input.quantization === q ? 'active' : ''}`}
                        aria-pressed={input.quantization === q}
                        onClick={() => updateField('quantization', q)}
                      >
                        {q.toUpperCase()}
                      </button>
                    ))}
                  </div>
                </div>

                <div class="two-col-controls control-group">
                  <div>
                    <div class="control-label-row">
                      <label class="control-label" for="ctx-input">
                        Context
                      </label>
                      <span class="control-value">{(input.avgContextTokens / 1024).toFixed(0)}k</span>
                    </div>
                    <span class="select-wrap">
                      <select
                        id="ctx-input"
                        name="avgContextTokens"
                        class="select-input mono"
                        value={input.avgContextTokens}
                        onChange={(e) => updateField('avgContextTokens', Number((e.target as HTMLSelectElement).value))}
                      >
                        <option value={2048}>2,048</option>
                        <option value={4096}>4,096</option>
                        <option value={8192}>8,192</option>
                        <option value={16384}>16,384</option>
                        <option value={32768}>32,768</option>
                        <option value={65536}>65,536</option>
                        <option value={131072}>128k tokens (long ctx)</option>
                      </select>
                      <SelectChevron />
                    </span>
                  </div>
                  <div>
                    <div class="control-label-row">
                      <label class="control-label" for="conc-input">
                        Concurrency
                      </label>
                      <span class="control-value">{input.peakConcurrency}</span>
                    </div>
                    <input
                      id="conc-input"
                      name="peakConcurrency"
                      type="number"
                      class="num-input"
                      min="1"
                      max="256"
                      value={input.peakConcurrency}
                      onInput={(e) => updateField('peakConcurrency', Number((e.target as HTMLInputElement).value))}
                    />
                  </div>
                </div>

                <label class="toggle-row">
                  <span>
                    <strong style={{ color: 'var(--text)', display: 'block' }}>Auto-stop off-hours</strong>
                    Bills active traffic hours only
                  </span>
                  <input
                    id="autostop-checkbox"
                    name="autoStopOffHours"
                    type="checkbox"
                    checked={input.autoStopOffHours}
                    onChange={(e) => updateField('autoStopOffHours', (e.target as HTMLInputElement).checked)}
                  />
                </label>

                <div class="vram-summary" aria-label="VRAM allocation breakdown">
                  <div class="control-label-row" style={{ marginBottom: '2px' }}>
                    <span class="control-label">Serving VRAM</span>
                    <a href="/vram-calculator" class="inline-dim-link mono">
                      Edit model dims&nbsp;&rarr;
                    </a>
                  </div>
                  <div class="vram-bar">
                    <div class="vram-seg-weights" style={{ width: `${weightsPct}%` }} />
                    <div class="vram-seg-kv" style={{ width: `${kvPct}%` }} />
                    <div class="vram-seg-ovh" style={{ width: `${ovhPct}%` }} />
                  </div>
                  <div class="vram-legend mono">
                    <span>W {result.vram.weightsGb}G</span>
                    <span>KV {result.vram.kvCacheGb}G</span>
                    <span>CUDA {result.vram.runtimeOverheadGb}G</span>
                  </div>
                </div>
              </div>
            </details>
          </div>
        </aside>

        {/* RIGHT WORKSPACE TOP (Order 1 Mobile): Monumental Verdict + Compact 3-Way Cards */}
        <section class="panel calc-verdict-top" aria-label="Break-even verdict">
          <div ref={verdictRef} class={`verdict-card ${presetPulse ? 'pulse-flash' : ''}`}>
              <div class="verdict-top">
                <div style={{ minWidth: 0 }}>
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px', alignItems: 'center' }}>
                    <span class={`verdict-badge ${result.overallWinner}`}>
                      {result.overallWinner === 'dedicated'
                        ? 'DEDICATED GPU WINS'
                        : result.overallWinner === 'serverless'
                        ? 'SERVERLESS WINS'
                        : 'API WINS'}
                    </span>
                    {result.isCrossTierComparison && (
                      <span class="badge badge-warn">Cross-tier quality</span>
                    )}
                  </div>

                  {/* Monumental Apple/Wise Verdict Number */}
                  <div class="verdict-hero-row">
                    <span class="verdict-big-num num">{fmtUsd(verdictCost)}/mo</span>
                    {result.winningOffer && result.winningOffer.monthlySavingsVsApi > 0 ? (
                      <span class="verdict-save-pill mono">
                        Save {fmtUsd(result.winningOffer.monthlySavingsVsApi)}/mo (-
                        {Math.abs(result.winningOffer.savingsPctVsApi).toFixed(0)}%)
                      </span>
                    ) : (
                      <span class="verdict-neutral-pill mono">Cheapest option</span>
                    )}
                  </div>

                  <p class="verdict-sub">
                    <strong style={{ color: 'var(--text)' }}>{result.winnerLabel}</strong>
                    {result.bestDedicated?.breakEvenDailyTokensM
                      ? ` · Dedicated breaks even at ${result.bestDedicated.breakEvenDailyTokensM}M tok/d`
                      : ''}
                  </p>
                </div>

                {/* Clean 1-Row Utility Actions */}
                <div class="verdict-utils">
                  <button type="button" class="btn btn-xs" onClick={handleCopySlackVerdict}>
                    {copiedState === 'slack' ? 'Copied ✓' : 'Share'}
                  </button>
                  <button type="button" class="btn btn-xs btn-brief" onClick={() => setBriefOpen(true)}>
                    CFO Brief
                  </button>
                  <button
                    type="button"
                    class={`btn btn-xs ${justPinned || pinnedRecord ? 'btn-pinned' : ''}`}
                    onClick={handlePinStack}
                    title="Pin this stack locally to track price drops on your next visit (0 PII)"
                  >
                    {justPinned ? 'Pinned ✓' : 'Pin'}
                  </button>
                </div>
              </div>

              {/* Single Primary CTA + At Most 1 Clean Secondary Partner Link */}
              <div class="verdict-cta-row">
                {result.winningOffer && winnerOutbound ? (
                  <a
                    href={winnerOutbound.href}
                    target="_blank"
                    rel={winnerOutbound.rel}
                    data-track-provider={result.winningOffer.offer.provider}
                    data-track-placement={`${utmCampaignBase}_verdict`}
                    data-track-item={result.winningOffer.offer.gpu_slug}
                    class={`btn btn-cta-primary ${
                      Math.abs(result.winningOffer.savingsPctVsApi) >= 20 && !winnerIsNeutral
                        ? 'btn-win'
                        : 'btn-primary'
                    }`}
                  >
                    {`${buildCompactCtaLabel(result.winningOffer, winnerIsNeutral)}\u00A0→`}
                  </a>
                ) : (
                  <a
                    href={apiOutbound.href}
                    target="_blank"
                    rel={apiOutbound.rel}
                    data-track-provider={apiTrackProvider}
                    data-track-placement={`${utmCampaignBase}_verdict_api`}
                    data-track-item={result.apiModel.model_slug}
                    class="btn btn-primary btn-cta-primary"
                  >
                    {`Stay on ${result.apiModel.display_name}\u00A0→`}
                  </a>
                )}

                {secondaryPartnerEval && secondaryPartnerOutbound && (
                  <a
                    href={secondaryPartnerOutbound.href}
                    target="_blank"
                    rel={secondaryPartnerOutbound.rel}
                    data-track-provider={secondaryPartnerEval.offer.provider}
                    data-track-placement={`${utmCampaignBase}_verdict_partner`}
                    data-track-item={secondaryPartnerEval.offer.gpu_slug}
                    class="verdict-partner-alt mono"
                  >
                    {secondaryPartnerEval.offer.billing_mode === 'serverless_per_sec'
                      ? `or ${secondaryPartnerEval.offer.provider_name} Serverless (${fmtUsd(secondaryPartnerEval.monthlyCost)}/mo)\u00A0→`
                      : `or ${secondaryPartnerEval.offer.provider_name} Dedicated (${fmtUsd(secondaryPartnerEval.monthlyCost)}/mo · $${(secondaryPartnerEval.totalGpus * secondaryPartnerEval.offer.price_per_hour).toFixed(2)}/hr)\u00A0→`}
                    {isProviderAffiliateActive(secondaryPartnerEval.offer.provider) && (
                      <span class="partner-inline-pill">Partner</span>
                    )}
                  </a>
                )}
              </div>

              {result.winningOffer && (
                <div class="verdict-micro mono">
                  {getProviderFactualNote(result.winningOffer.offer.provider).shortPerk}
                  {winnerOutbound?.isAffiliate ? ' · referral link' : ''}
                </div>
              )}
            </div>

            {/* Ultra-Scannable 3-Column Summary (API vs Serverless vs Dedicated) */}
            <div class="tri-compare-grid tri-compact" role="region" aria-label="3-way cost comparison">
              <div class={`tri-col ${result.overallWinner === 'api' ? 'winner-api' : ''}`}>
                <div class="tri-head">
                  <span class="provider-row-head">
                    <ParadigmIcon kind="api" />
                    <span class="tri-title">API</span>
                  </span>
                  {result.overallWinner === 'api' && <span class="badge badge-neutral">Best</span>}
                </div>
                <div class="kpi-val api">{fmtUsd(result.apiMonthlyCost)}/mo</div>
                <div class="tri-foot mono">
                  <span class="tri-sub-trim">${result.apiBlendedCostPer1M.toFixed(2)}/1M</span>
                  <a
                    href={apiOutbound.href}
                    target="_blank"
                    rel={apiOutbound.rel}
                    data-track-provider={apiTrackProvider}
                    data-track-placement={`${utmCampaignBase}_tri_api`}
                    data-track-item={result.apiModel.model_slug}
                    class="tri-link"
                  >
                    Rate &rarr;
                  </a>
                </div>
              </div>

              <div class={`tri-col ${result.overallWinner === 'serverless' ? 'winner-serverless' : ''}`}>
                <div class="tri-head">
                  <span class="provider-row-head">
                    <ParadigmIcon kind="serverless" />
                    <span class="tri-title">Serverless</span>
                  </span>
                  {result.overallWinner === 'serverless' && <span class="badge badge-warn">Best</span>}
                </div>
                <div class="kpi-val warn">{result.bestServerless ? `${fmtUsd(result.bestServerless.monthlyCost)}/mo` : '—'}</div>
                <div class="tri-foot mono">
                  <span class="tri-sub-trim">
                    {result.bestServerless ? `${result.bestServerless.offer.provider_name} · ${result.bestServerless.gpuSpec.shortName}` : 'N/A'}
                  </span>
                  {result.bestServerless && bestServerlessOutbound && (
                    <a
                      href={bestServerlessOutbound.href}
                      target="_blank"
                      rel={bestServerlessOutbound.rel}
                      data-track-provider={result.bestServerless.offer.provider}
                      data-track-placement={`${utmCampaignBase}_tri_serverless`}
                      data-track-item={result.bestServerless.offer.gpu_slug}
                      class="tri-link"
                    >
                      {result.bestServerless.offer.provider === 'modal' ? 'Pricing' : 'Launch'} &rarr;
                    </a>
                  )}
                </div>
              </div>

              <div class={`tri-col ${result.overallWinner === 'dedicated' ? 'winner-dedicated' : ''}`}>
                <div class="tri-head">
                  <span class="provider-row-head">
                    <ParadigmIcon kind="dedicated" />
                    <span class="tri-title">Dedicated</span>
                  </span>
                  {result.overallWinner === 'dedicated' && <span class="badge badge-win">Best</span>}
                </div>
                <div class="kpi-val win">{result.bestDedicated ? `${fmtUsd(result.bestDedicated.monthlyCost)}/mo` : '—'}</div>
                <div class="tri-foot mono">
                  <span class="tri-sub-trim">
                    {result.bestDedicated ? `${result.bestDedicated.offer.provider_name} · ${formatFleetLabel(result.bestDedicated)}` : 'N/A'}
                  </span>
                  {result.bestDedicated && bestDedicatedOutbound && (
                    <a
                      href={bestDedicatedOutbound.href}
                      target="_blank"
                      rel={bestDedicatedOutbound.rel}
                      data-track-provider={result.bestDedicated.offer.provider}
                      data-track-placement={`${utmCampaignBase}_tri_dedicated`}
                      data-track-item={result.bestDedicated.offer.gpu_slug}
                      class="tri-link"
                    >
                      Launch &rarr;
                    </a>
                  )}
                </div>
              </div>
            </div>
          </section>

        {/* RIGHT WORKSPACE MIDDLE (Order 3 Mobile, stitched flush on Desktop): Break-Even Curve + Deploy Drawer */}
        <section class="panel calc-chart-panel" aria-label="Break-even curve and deployment commands">
          {/* 3-Zone Break-Even SVG Curve (Visible Above Fold!) + Collapsed Stress-Test Drawer */}
          <BreakEvenChart
              result={result}
              stressSuite={stressSuite}
              activeStressId={activeStressId}
              onSelectStress={handleSelectStress}
              onSimulateBatch={handleToggleSimulateBatch}
              isBatchSimulated={prevUtilBeforeBatch !== null}
            />

            {/* Collapsed-by-default Deploy Manifest Drawer (vLLM / Docker / SkyPilot + 1h test pod) */}
            {result.verifyTestOffer && verifyOutbound && (
              <div style={{ padding: '0 14px 12px' }}>
                <details class="chart-drawer">
                  <summary class="chart-drawer-summary">
                    <span class="mono" style={{ fontSize: '0.73rem', color: 'var(--text-secondary)' }}>
                      Deploy: vLLM &middot; Docker &middot; SkyPilot ({result.verifyTestOffer.tpSize}x {result.verifyTestOffer.gpuSpec.shortName}/replica{result.verifyTestOffer.replicas > 1 ? ` · ${result.verifyTestOffer.totalGpus}x fleet` : ''})
                    </span>
                    <span class="drawer-caret mono" aria-hidden="true">&#9662;</span>
                  </summary>
                  <div class="vllm-strip" style={{ marginTop: '8px', fontSize: '0.73rem', color: 'var(--text-secondary)' }}>
                    <div class="manifest-seg" role="group" aria-label="Copy deployment manifest">
                      <button type="button" class={`manifest-seg-btn ${copiedState === 'vllm' ? 'copied' : ''}`} onClick={handleCopyVllm}>
                        {copiedState === 'vllm' ? 'vLLM ✓' : 'vLLM'}
                      </button>
                      <button type="button" class={`manifest-seg-btn ${copiedState === 'docker' ? 'copied' : ''}`} onClick={() => handleCopyDeployYaml('docker')}>
                        {copiedState === 'docker' ? 'Docker ✓' : 'Docker'}
                      </button>
                      <button type="button" class={`manifest-seg-btn ${copiedState === 'skypilot' ? 'copied' : ''}`} onClick={() => handleCopyDeployYaml('skypilot')}>
                        {copiedState === 'skypilot' ? 'SkyPilot ✓' : 'SkyPilot'}
                      </button>
                    </div>
                    <div style={{ display: 'flex', gap: '10px', alignItems: 'center', flexWrap: 'wrap' }}>
                      <a
                        href={verifyOutbound.href}
                        target="_blank"
                        rel={verifyOutbound.rel}
                        data-track-provider={result.verifyTestOffer.offer.provider}
                        data-track-placement={`${utmCampaignBase}_verify_1hr`}
                        data-track-item={result.verifyTestOffer.offer.gpu_slug}
                        style={{ color: 'var(--win-text)', fontWeight: 600, textDecoration: 'underline', textUnderlineOffset: '2px', whiteSpace: 'nowrap' }}
                      >
                        1h test pod ({result.verifyTestOffer.offer.provider_name} &middot; $
                        {(result.verifyTestOffer.tpSize * result.verifyTestOffer.offer.price_per_hour).toFixed(2)})&nbsp;&rarr;
                      </a>
                      {result.verifyPartnerOffer && verifyPartnerOutbound && (
                        <a
                          href={verifyPartnerOutbound.href}
                          target="_blank"
                          rel={verifyPartnerOutbound.rel}
                          data-track-provider={result.verifyPartnerOffer.offer.provider}
                          data-track-placement={`${utmCampaignBase}_verify_partner_1hr`}
                          data-track-item={result.verifyPartnerOffer.offer.gpu_slug}
                          class="btn btn-xs"
                        >
                          1h test pod on {result.verifyPartnerOffer.offer.provider_name} ($
                          {(result.verifyPartnerOffer.tpSize * result.verifyPartnerOffer.offer.price_per_hour).toFixed(2)})&nbsp;&rarr;
                        </a>
                      )}
                    </div>
                  </div>
                </details>
              </div>
            )}
          </section>

        {/* Live Sortable Provider Comparison Table (Order 4 Mobile, Top 5 by default + Expand All) */}
        <section class="panel calc-table-panel" aria-label="Live cloud GPU price comparison table">
            <div class="table-toolbar">
              <div>
                <h3 class="panel-title">
                  Eligible Cloud GPUs ({sortedRows.length} verified{result.excludedCount > 0 ? ` · ${result.excludedCount} excluded` : ''})
                </h3>
                <div class="panel-sub">
                  {result.vram.totalRequiredGb} GB VRAM ({input.quantization.toUpperCase()}) &middot; {input.utilizationPct}% duty
                  {(input.opsOverheadMonthlyUsd ?? 0) > 0
                    ? ` · +$${(input.opsOverheadMonthlyUsd ?? 0).toLocaleString('en-US')}/mo Ops`
                    : ''}
                </div>
              </div>

              <div class="filter-pills">
                <button type="button" class={`pill-btn ${billingFilter === 'all' ? 'active' : ''}`} onClick={() => setBillingFilter('all')}>
                  All ({result.evaluations.length})
                </button>
                <button type="button" class={`pill-btn ${billingFilter === 'dedicated_hourly' ? 'active' : ''}`} onClick={() => setBillingFilter('dedicated_hourly')}>
                  Dedicated
                </button>
                <button type="button" class={`pill-btn ${billingFilter === 'serverless_per_sec' ? 'active' : ''}`} onClick={() => setBillingFilter('serverless_per_sec')}>
                  Serverless
                </button>
                <span class="select-wrap select-wrap-compact">
                  <select
                    id="gpu-filter-select"
                    name="gpuFilter"
                    aria-label="Filter by GPU accelerator"
                    class="select-input select-compact"
                    value={gpuFilter}
                    onChange={(e) => setGpuFilter((e.target as HTMLSelectElement).value as GpuSlug | 'all')}
                  >
                    <option value="all">All GPUs</option>
                    {GPU_LIST.map((g) => (
                      <option key={g.slug} value={g.slug}>
                        {g.shortName}
                      </option>
                    ))}
                  </select>
                  <SelectChevron />
                </span>
                <span class="select-wrap select-wrap-compact mobile-sort-wrap">
                  <select
                    id="mobile-sort-select"
                    name="mobileSort"
                    aria-label="Sort GPU offers"
                    class="select-input select-compact mobile-sort-select"
                    value={sortField}
                    onChange={(e) => {
                      setSortField((e.target as HTMLSelectElement).value as SortField);
                      setSortAsc(true);
                    }}
                  >
                    <option value="monthlyCost">Sort: Monthly</option>
                    <option value="price_per_hour">Sort: $/hr</option>
                    <option value="effectiveCostPer1MTokens">Sort: $/1M</option>
                    <option value="breakEvenDailyTokensM">Sort: Break-Even</option>
                  </select>
                  <SelectChevron />
                </span>
              </div>
            </div>

            {sortedRows.length === 0 ? (
              <div class="panel-pad" style={{ color: 'var(--text-secondary)', fontSize: '0.86rem' }}>
                <strong style={{ color: 'var(--text)', display: 'block', marginBottom: '4px' }}>
                  No eligible GPU fits {result.model.name} ({result.vram.totalRequiredGb} GB VRAM) under this filter.
                </strong>
                <span>{result.excludedReason ?? 'Switch to INT4 or select All GPUs.'}</span>
                {gpuFilter !== 'all' && (
                  <div style={{ marginTop: '10px' }}>
                    <button type="button" class="btn btn-sm btn-primary" onClick={() => setGpuFilter('all')}>
                      Show all eligible GPUs
                    </button>
                  </div>
                )}
              </div>
            ) : (
              <div class="table-wrap">
                <table class="data-table responsive-cards">
                  <thead>
                    <tr>
                      <th>Provider &amp; GPU</th>
                      <th class="num-col"><button type="button" class="sort-btn" onClick={() => toggleSort('price_per_hour')}>$/hr</button></th>
                      <th class="num-col">Cluster</th>
                      <th class="num-col"><button type="button" class="sort-btn" onClick={() => toggleSort('monthlyCost')}>Monthly</button></th>
                      <th class="num-col"><button type="button" class="sort-btn" onClick={() => toggleSort('effectiveCostPer1MTokens')}>Eff. $/1M</button></th>
                      <th class="num-col"><button type="button" class="sort-btn" onClick={() => toggleSort('breakEvenDailyTokensM')}>Break-Even</button></th>
                      <th class="num-col">vs. API</th>
                      <th class="num-col">Action</th>
                    </tr>
                  </thead>
                  <tbody>
                    {visibleTableRows.map((row) => {
                      const link = buildProviderOutboundLink(
                        row.offer.provider,
                        `${utmCampaignBase}_table`,
                        row.offer.gpu_slug,
                        row.offer.billing_mode
                      );
                      const saves = row.monthlySavingsVsApi >= 0;
                      const deltaBarPct = Math.max(8, Math.min(100, Math.abs(row.savingsPctVsApi)));
                      const isCached = Boolean(row.offer.is_cached_fallback);
                      const isStale = !isCached && isOlderThanHours(row.offer.last_verified_utc, nowMs, 72);

                      return (
                        <tr key={row.offer.id} class={row.isBestValue ? 'row-best' : ''}>
                          <td class="col-provider">
                            <div class="provider-cell">
                              <span class="provider-name">
                                <ProviderBadge provider={row.offer.provider} />
                                <span style={{ whiteSpace: 'nowrap' }}>
                                  {row.offer.provider_name} &middot; {row.gpuSpec.shortName}
                                </span>
                                <GpuChipBadge gpuSlug={row.offer.gpu_slug} compact />
                                {row.isBestValue && <span class="badge badge-win">Best Value</span>}
                                {!row.isBestValue && row.isBestServerless && <span class="badge badge-warn">Best Serverless</span>}
                              </span>
                              <span class="provider-tier">
                                {row.offer.tier} &middot;{' '}
                                <a
                                  href={row.offer.source_url}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  style={{ textDecoration: 'underline', textUnderlineOffset: '2px', color: isCached || isStale ? 'var(--warn-text)' : undefined }}
                                >
                                  {isCached
                                    ? `Cached (${fmtShortDate(row.offer.last_verified_utc)})`
                                    : row.offer.source_type === 'live_api'
                                    ? `Live API (${fmtShortDate(row.offer.last_verified_utc)})`
                                    : `Verified (${fmtShortDate(row.offer.last_verified_utc)})`}
                                </a>
                              </span>
                            </div>
                          </td>
                          <td class="num-col" data-label="$/hr">${row.offer.price_per_hour.toFixed(2)}</td>
                          <td class="num-col" data-label="Cluster">
                            <div>{row.totalGpus}x ({row.totalGpus * row.offer.vram_gb}GB)</div>
                            <div class="provider-tier">~{row.replicaOutputTokSec.toLocaleString('en-US')} tok/s</div>
                          </td>
                          <td class="num-col" data-label="Monthly" style={{ fontWeight: 600 }}>
                            {fmtUsd(row.monthlyCost)}
                            <div class="provider-tier">{row.billedHoursPerMonth}h/mo</div>
                          </td>
                          <td class="num-col" data-label="Eff. $/1M">
                            {input.dailyTokensM > 0 ? `$${row.effectiveCostPer1MTokens.toFixed(3)}` : '—'}
                          </td>
                          <td class="num-col" data-label="Break-Even">
                            {row.offer.billing_mode === 'serverless_per_sec'
                              ? 'Per-sec'
                              : row.breakEvenDailyTokensM !== null
                              ? `${row.breakEvenDailyTokensM}M/d`
                              : 'Never'}
                          </td>
                          <td class="num-col" data-label="vs. API">
                            {input.dailyTokensM > 0 ? (
                              <span class={saves ? 'delta-pos' : 'delta-neg'}>
                                {saves ? `-${fmtUsd(row.monthlySavingsVsApi)}` : `+${fmtUsd(Math.abs(row.monthlySavingsVsApi))}`}
                                <div class="provider-tier">
                                  {saves ? `-${Math.abs(row.savingsPctVsApi).toFixed(0)}%` : `+${Math.abs(row.savingsPctVsApi).toFixed(0)}%`}
                                </div>
                                <div class="row-meter" aria-hidden="true">
                                  <div class={`row-meter-fill ${saves ? 'save' : 'cost'}`} style={{ width: `${deltaBarPct.toFixed(0)}%` }} />
                                </div>
                              </span>
                            ) : (
                              '—'
                            )}
                          </td>
                          <td class="num-col col-action">
                            <a
                              href={link.href}
                              target="_blank"
                              rel={link.rel}
                              data-track-provider={row.offer.provider}
                              data-track-placement={`${utmCampaignBase}_table`}
                              data-track-item={row.offer.gpu_slug}
                              class={`btn btn-sm ${row.isBestValue ? 'btn-primary' : ''}`}
                            >
                              <span>
                                {row.offer.provider === 'modal' || row.offer.provider === 'lambda'
                                  ? 'Pricing'
                                  : row.offer.billing_mode === 'serverless_per_sec'
                                  ? 'Serverless'
                                  : 'Launch'}
                              </span>
                              <span aria-hidden="true">&rarr;</span>
                            </a>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}

            {sortedRows.length > 5 && (
              <div class="table-expand-bar">
                <span class="mono" style={{ fontSize: '0.73rem', color: 'var(--text-muted)' }}>
                  Showing {showAllOffers ? sortedRows.length : 5} of {sortedRows.length} verified offers
                </span>
                <button type="button" class="btn btn-sm" aria-expanded={showAllOffers} onClick={() => setShowAllOffers((prev) => !prev)}>
                  {showAllOffers ? 'Show top 5' : `Show all ${sortedRows.length} offers`}
                </button>
              </div>
            )}

            <div class="disclosure-inline">
              <span style={{ fontSize: '0.72rem' }}>{getDisclosureText()}</span>
              <span class="mono">
                <a href="/api/prices.json">JSON API</a> &middot; <a href="/methodology">Formulas</a>
              </span>
            </div>
          </section>
      </div>

      <div class="calc-compliance-line">
        <span>
          Hamza Qaissi — EI (IntelliaCore), SIREN <span class="mono">943 851 030</span> &middot; FTC / EU affiliate disclosure &middot; 0 PII
        </span>
        <span class="mono">
          <a href="/methodology">Methodology</a> &middot; <a href="/legal">Legal</a>
        </span>
      </div>

      {/* Mobile Sticky Verdict Bar — Appears ONLY after bottom of inline verdict exits viewport top (0 overlap, inert when hidden!) */}
      <div
        class={`mobile-sticky-verdict ${showMobileSticky ? 'is-visible' : ''}`}
        role="region"
        aria-label="Live verdict summary"
        aria-hidden={!showMobileSticky}
      >
        <div class="mobile-sticky-info">
          <span class="mobile-sticky-winner">
            {result.winningOffer ? result.winnerLabel : `${result.apiModel.display_name} API`}
          </span>
          <span class="mobile-sticky-meta mono">
            <strong>{fmtUsd(verdictCost)}/mo</strong>
            {result.winningOffer && result.winningOffer.monthlySavingsVsApi > 0 && (
              <span style={{ color: 'var(--win-text)', marginLeft: '6px' }}>
                -{Math.abs(result.winningOffer.savingsPctVsApi).toFixed(0)}%
              </span>
            )}
          </span>
        </div>
        {result.winningOffer && mobileStickyOutbound ? (
          <a
            href={mobileStickyOutbound.href}
            target="_blank"
            rel={mobileStickyOutbound.rel}
            tabIndex={showMobileSticky ? undefined : -1}
            data-track-provider={result.winningOffer.offer.provider}
            data-track-placement={`${utmCampaignBase}_mobile_sticky`}
            data-track-item={result.winningOffer.offer.gpu_slug}
            class={`btn btn-sm ${winnerIsNeutral ? 'btn-primary' : 'btn-win'}`}
            style={{ whiteSpace: 'nowrap', flexShrink: 0 }}
          >
            {winnerIsNeutral
              ? `View ${result.winningOffer.offer.provider_name}\u00A0→`
              : `Launch ${result.winningOffer.offer.provider_name}\u00A0→`}
          </a>
        ) : (
          <a
            href="#calc-controls"
            tabIndex={showMobileSticky ? undefined : -1}
            aria-label={controlsDir === 'down' ? 'Scroll down to calculator controls' : 'Scroll up to calculator controls'}
            class="btn btn-sm btn-primary"
            style={{ whiteSpace: 'nowrap', flexShrink: 0 }}
          >
            {controlsDir === 'down' ? 'Tune\u00A0↓' : 'Tune\u00A0↑'}
          </a>
        )}
      </div>

      <FinOpsBriefModal
        open={briefOpen}
        onClose={() => setBriefOpen(false)}
        result={result}
        stressSuite={stressSuite}
        shareUrl={buildShareUrl()}
        generatedAtUtc={prices.generated_at_utc}
        winnerOutbound={winnerOutbound}
        copiedState={copiedState}
        onCopyMarkdown={handleCopyMarkdown}
        onCopyUrl={handleShareUrl}
        onCopyYaml={handleCopyDeployYaml}
      />
    </div>
  );
}

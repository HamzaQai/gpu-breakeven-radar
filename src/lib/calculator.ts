import { isProviderAffiliateActive } from './affiliates';
import { GPU_LIST, GPU_SPECS, getSelfHostedModel } from './catalog';
import type {
  ApiModelPrice,
  CalculationResult,
  CalculatorInput,
  ChartPoint,
  GpuHardwareSpec,
  GpuOffer,
  GpuSlug,
  KvPrecision,
  OfferEvaluation,
  PricesPayload,
  Quantization,
  SelfHostedModelSpec,
  StressScenarioId,
  StressScenarioResult,
  StressTestSuite,
  VramBreakdown,
} from './types';

export const DAYS_PER_MONTH = 30.4375;
export const HOURS_PER_MONTH = 730.5;
export const SECONDS_PER_DAY = 86_400;
const USABLE_VRAM_FRACTION = 0.9; // vLLM --gpu-memory-utilization 0.90
const RUNTIME_OVERHEAD_MULTIPLIER = 1.12; // CUDA graphs, activations, fragmentation
const RUNTIME_OVERHEAD_BASE_GB = 1.5;
const SERVERLESS_ACTIVE_OVERHEAD = 1.15; // autoscaling & request dispatch margin
const STORAGE_OVERHEAD_PER_REPLICA_MONTHLY = 12; // ~$12/mo NVMe volume for model weights

const BYTES_PER_WEIGHT: Record<Quantization, number> = {
  bf16: 2.0,
  fp8: 1.05,
  int4: 0.58,
};

const KV_SCALE_BY_QUANT: Record<Quantization, number> = {
  bf16: 1.0, // FP16/BF16 KV cache
  fp8: 0.5, // FP8 KV cache in vLLM
  int4: 0.5, // FP8 KV cache paired with W4A16/AWQ
};

export function resolveKvScale(quantization: Quantization, kvPrecision: KvPrecision = 'auto'): number {
  if (kvPrecision === 'fp16') return 1.0;
  if (kvPrecision === 'fp8') return 0.5;
  return KV_SCALE_BY_QUANT[quantization];
}

// Super Board Decision #1: Default to apples-to-apples same-model hosted API (Llama 3.3 70B vs Together Llama 3.3 70B)
export const DEFAULT_CALCULATOR_INPUT: CalculatorInput = {
  selfHostedModelSlug: 'llama-3-3-70b',
  apiModelId: 'together-llama-3-3-70b',
  dailyTokensM: 80,
  inputRatio: 0.75,
  cacheHitRate: 0.25,
  utilizationPct: 50,
  quantization: 'fp8',
  kvPrecision: 'auto',
  avgContextTokens: 4096,
  peakConcurrency: 16,
  autoStopOffHours: false,
  opsOverheadMonthlyUsd: 0,
  preferredGpuSlug: 'all',
};

function clamp(val: number, min: number, max: number): number {
  if (!Number.isFinite(val)) return min;
  return Math.min(max, Math.max(min, val));
}

export function sanitizeInput(raw: Partial<CalculatorInput>): CalculatorInput {
  const merged: CalculatorInput = {
    ...DEFAULT_CALCULATOR_INPUT,
    ...raw,
  };
  const validQuants: Quantization[] = ['bf16', 'fp8', 'int4'];
  const validKv: KvPrecision[] = ['auto', 'fp16', 'fp8'];
  return {
    selfHostedModelSlug: merged.selfHostedModelSlug || DEFAULT_CALCULATOR_INPUT.selfHostedModelSlug,
    apiModelId: merged.apiModelId || DEFAULT_CALCULATOR_INPUT.apiModelId,
    dailyTokensM: clamp(Number(merged.dailyTokensM), 0, 10_000),
    inputRatio: clamp(Number(merged.inputRatio), 0.1, 0.95),
    cacheHitRate: clamp(Number(merged.cacheHitRate), 0, 0.95),
    utilizationPct: clamp(Number(merged.utilizationPct), 5, 100),
    quantization: validQuants.includes(merged.quantization) ? merged.quantization : 'fp8',
    kvPrecision: merged.kvPrecision && validKv.includes(merged.kvPrecision) ? merged.kvPrecision : 'auto',
    avgContextTokens: clamp(Math.round(Number(merged.avgContextTokens)), 512, 262_144),
    peakConcurrency: clamp(Math.round(Number(merged.peakConcurrency)), 1, 512),
    autoStopOffHours: Boolean(merged.autoStopOffHours),
    opsOverheadMonthlyUsd: clamp(Math.round(Number(merged.opsOverheadMonthlyUsd ?? 0)), 0, 50_000),
    preferredGpuSlug: merged.preferredGpuSlug ?? 'all',
  };
}

/**
 * Exact VRAM required for weights + KV cache + CUDA/activation overhead.
 */
export function computeVramBreakdown(
  model: SelfHostedModelSpec,
  quantization: Quantization,
  avgContextTokens: number,
  peakConcurrency: number,
  kvPrecision: KvPrecision = 'auto'
): VramBreakdown {
  const safeCtx = Math.max(128, avgContextTokens);
  const safeConc = Math.max(1, peakConcurrency);

  const weightsGb = (model.totalParamsB * 1e9 * BYTES_PER_WEIGHT[quantization]) / 1024 ** 3;
  const kvBytesPerTok = model.kvBytesPerTokenFp16 * resolveKvScale(quantization, kvPrecision);
  const kvCacheGb = (kvBytesPerTok * safeCtx * safeConc) / 1024 ** 3;

  const subtotal = weightsGb + kvCacheGb;
  const totalRequiredGb = subtotal * RUNTIME_OVERHEAD_MULTIPLIER + RUNTIME_OVERHEAD_BASE_GB;
  const runtimeOverheadGb = totalRequiredGb - subtotal;

  return {
    weightsGb: Number(weightsGb.toFixed(2)),
    kvCacheGb: Number(kvCacheGb.toFixed(2)),
    runtimeOverheadGb: Number(runtimeOverheadGb.toFixed(2)),
    totalRequiredGb: Number(totalRequiredGb.toFixed(2)),
  };
}

/**
 * Effective per-GPU VRAM requirement.
 * Ampere GPUs lacking native FP8 Tensor Cores (e.g., A100 80GB) dequantize FP8 weights
 * and KV cache to BF16/FP16 in VRAM, requiring BF16-class memory capacity.
 */
export function computeEffectiveVramForGpu(
  model: SelfHostedModelSpec,
  gpuSpec: GpuHardwareSpec,
  quantization: Quantization,
  avgContextTokens: number,
  peakConcurrency: number,
  kvPrecision: KvPrecision = 'auto'
): { vram: VramBreakdown; dequantizedToBf16: boolean } {
  const dequantizedToBf16 = quantization === 'fp8' && !gpuSpec.fp8Native;
  if (dequantizedToBf16) {
    return {
      vram: computeVramBreakdown(
        model,
        'bf16',
        avgContextTokens,
        peakConcurrency,
        kvPrecision === 'fp8' ? 'fp16' : kvPrecision
      ),
      dequantizedToBf16: true,
    };
  }
  return {
    vram: computeVramBreakdown(model, quantization, avgContextTokens, peakConcurrency, kvPrecision),
    dequantizedToBf16: false,
  };
}

/**
 * Smallest valid Tensor/Expert Parallelism GPU count (power-of-2 within a node: 1, 2, 4, 8, or multiples of 8)
 * respecting both total VRAM requirement and provider minimum node size.
 */
export function computeMinGpusForVram(
  totalRequiredVramGb: number,
  perGpuVramGb: number,
  providerMinGpus = 1
): number {
  const usablePerGpu = Math.max(1, perGpuVramGb * USABLE_VRAM_FRACTION);
  const rawNeeded = Math.ceil(totalRequiredVramGb / usablePerGpu);
  let tp = 1;
  if (rawNeeded <= 1) tp = 1;
  else if (rawNeeded <= 2) tp = 2;
  else if (rawNeeded <= 4) tp = 4;
  else if (rawNeeded <= 8) tp = 8;
  else tp = Math.ceil(rawNeeded / 8) * 8;

  return Math.max(tp, Math.max(1, providerMinGpus));
}

/**
 * Unified eligibility guard (Super Board Decision #2 — enforced identically on all filters).
 * Rejects:
 *   1. Consumer/PCIe GPUs whose practical single-node TP cap (maxTpPerNode < 8) cannot fit 1 replica.
 *   2. Offers whose observed market price covers only max_verified_gpus (e.g., Vast.ai 1-GPU sample)
 *      when the workload requires multi-GPU tensor parallelism (tpSize > max_verified_gpus).
 */
export function checkOfferEligibility(
  offer: GpuOffer,
  gpuSpec: GpuHardwareSpec,
  tpSize: number
): { eligible: boolean; reason: string | null } {
  if (gpuSpec.maxTpPerNode < 8 && tpSize > gpuSpec.maxTpPerNode) {
    const maxUsableGb = Number((gpuSpec.maxTpPerNode * offer.vram_gb * USABLE_VRAM_FRACTION).toFixed(1));
    return {
      eligible: false,
      reason: `${gpuSpec.shortName} caps at ${gpuSpec.maxTpPerNode}x PCIe TP (${maxUsableGb} GB usable VRAM), which cannot fit this workload.`,
    };
  }
  const maxVerified = offer.max_verified_gpus ?? (offer.provider === 'vastai' ? 1 : undefined);
  if (maxVerified !== undefined && tpSize > maxVerified) {
    return {
      eligible: false,
      reason: `${offer.provider_name} price feed samples ${maxVerified}x GPU hosts only; ${tpSize}x multi-GPU topology is unverified.`,
    };
  }
  return { eligible: true, reason: null };
}

/**
 * Effective parameters loaded from HBM during one batched decode step of size B.
 * - Dense: all totalParamsB loaded once per batched step.
 * - MoE (Super Board Decision #3): union of routed experts across B concurrent sequences:
 *     P_step(B) = P_shared + (P_total - P_shared) * (1 - (1 - k/E)^B)
 */
export function computeBatchedStepParamsB(model: SelfHostedModelSpec, batchSize: number): number {
  const safeB = clamp(batchSize, 1, 256);
  if (
    model.architecture === 'moe' &&
    model.expertsTotal &&
    model.expertsTopK &&
    model.expertsTotal > 0
  ) {
    const shared = model.sharedParamsB ?? Math.min(model.activeParamsB * 0.4, model.totalParamsB * 0.1);
    const routedTotal = Math.max(0, model.totalParamsB - shared);
    const probExpertUntouched = Math.pow(1 - model.expertsTopK / model.expertsTotal, safeB);
    const expectedUnionFraction = 1 - probExpertUntouched;
    return shared + routedTotal * expectedUnionFraction;
  }
  return model.totalParamsB;
}

/**
 * First-principles roofline decode & prefill estimator (est. aggregate tok/s per replica).
 * Combines HBM memory-bandwidth read of (batched weights + KV cache) with compute FLOPs ceiling.
 */
export function computeReplicaThroughput(
  model: SelfHostedModelSpec,
  gpuSpec: GpuHardwareSpec,
  quantization: Quantization,
  tpSize: number,
  peakConcurrency: number,
  avgContextTokens = 4096,
  kvPrecision: KvPrecision = 'auto'
): { outputTokSec: number; prefillTokSec: number; warning: string | null } {
  const safeB = clamp(peakConcurrency, 1, 128);
  const safeCtx = clamp(avgContextTokens, 128, 262_144);

  let warning: string | null = null;
  let quantEfficiency = 1.0;

  if (quantization === 'fp8' && !gpuSpec.fp8Native) {
    quantEfficiency = 0.62;
    warning = 'No native FP8 Tensor Cores on A100 (dequantized to BF16). Prefer INT4 or H100/H200.';
  } else if (quantization === 'int4') {
    quantEfficiency = 0.84;
  }

  const isNvlink =
    gpuSpec.interconnect.toLowerCase().includes('nvlink') ||
    gpuSpec.interconnect.toLowerCase().includes('infinity fabric');
  const tpLog = Math.log2(Math.max(1, tpSize));
  const tpScaleEfficiency = Math.pow(isNvlink ? 0.9 : 0.78, tpLog);
  // Honest ROCm vLLM kernel efficiency factor vs CUDA Hopper/Blackwell (~0.85x realized HBM efficiency)
  const rocmEfficiency = gpuSpec.isRocm ? 0.85 : 1.0;

  // 1. Batched step memory read in exact SI bytes vs SI bytes/sec (avoids GiB vs decimal GB/s 6.87% bias)
  const stepParamsB = computeBatchedStepParamsB(model, safeB);
  const stepWeightsBytes = stepParamsB * 1e9 * BYTES_PER_WEIGHT[quantization];
  const kvBytesPerTok = model.kvBytesPerTokenFp16 * resolveKvScale(quantization, kvPrecision);
  const stepKvBytes = kvBytesPerTok * safeCtx * safeB;

  // Practical vLLM/SGLang HBM decode bandwidth efficiency ~65% of theoretical peak (TB/s * 1e12 bytes/s)
  const effectiveBwBytesPerSec =
    gpuSpec.memBandwidthTBs * 1e12 * 0.65 * tpSize * tpScaleEfficiency * quantEfficiency * rocmEfficiency;
  const bwStepSec = (stepWeightsBytes + stepKvBytes) / Math.max(1, effectiveBwBytesPerSec);

  // 2. Compute step time (2 * activeParamsB GFLOPs per generated token * B tokens)
  const effectiveTflops =
    quantization === 'bf16' || !gpuSpec.fp8Native ? gpuSpec.bf16Tflops : gpuSpec.fp8Tflops;
  const effectiveGflops =
    effectiveTflops *
    1000 *
    0.35 *
    tpSize *
    tpScaleEfficiency *
    rocmEfficiency *
    (model.architecture === 'moe' ? 0.78 : 1.0);
  const computeStepSec = (safeB * 2 * model.activeParamsB) / Math.max(1, effectiveGflops);

  // Roofline with slight overlap penalty + ~1.5ms per-step CUDA/NCCL kernel overhead
  const stepSec =
    Math.max(bwStepSec, computeStepSec) + 0.2 * Math.min(bwStepSec, computeStepSec) + 0.0015;
  const outputTokSec = Math.max(10, safeB / stepSec);

  // Prefill is compute-bound (~52% MFU)
  const prefillTokSec = Math.max(
    outputTokSec * 2.5,
    ((effectiveTflops * 1000 * 0.52 * tpSize * tpScaleEfficiency * rocmEfficiency) / (2 * model.activeParamsB)) *
      (model.architecture === 'moe' ? 0.72 : 1.0)
  );

  if (gpuSpec.isRocm && !warning) {
    warning = 'AMD ROCm / vLLM (modeled at 0.85x CUDA kernel efficiency) — verify FP8/INT4 kernel parity before cutover.';
  } else if (tpSize > 8 && !warning) {
    warning = `Requires multi-node (${tpSize}x GPUs) — factor in InfiniBand networking and ops.`;
  } else if (!isNvlink && tpSize >= 4 && !warning) {
    warning = `${tpSize}x PCIe tensor parallelism incurs higher inter-GPU latency than NVLink SXM.`;
  }

  return {
    outputTokSec: Math.round(outputTokSec),
    prefillTokSec: Math.round(prefillTokSec),
    warning,
  };
}

/**
 * Serverless warm-tail floor fraction (Super Board Decision #4).
 * Loading 30GB–700GB weights on cold start takes 15s–120s, so real production serverless endpoints
 * retain warm scaledown windows (60s–300s) during active duty hours rather than billing pure compute seconds.
 */
export function computeServerlessWarmFloor(weightsGb: number): number {
  if (weightsGb < 45) return 0.25;
  if (weightsGb < 140) return 0.4;
  return 0.55;
}

export function computeApiMonthlyCost(
  dailyTokensM: number,
  inputRatio: number,
  cacheHitRate: number,
  apiModel: ApiModelPrice
): { monthlyCost: number; monthlyCostNoCache: number; blendedPer1M: number } {
  const safeDailyM = Math.max(0, dailyTokensM);
  const inM = safeDailyM * inputRatio;
  const outM = safeDailyM * (1 - inputRatio);

  const effectiveCachePrice =
    apiModel.cached_input_per_1m !== null ? apiModel.cached_input_per_1m : apiModel.input_per_1m;

  const dailyCostNoCache = inM * apiModel.input_per_1m + outM * apiModel.output_per_1m;
  const dailyCost =
    inM * (1 - cacheHitRate) * apiModel.input_per_1m +
    inM * cacheHitRate * effectiveCachePrice +
    outM * apiModel.output_per_1m;

  const blendedPer1M =
    inputRatio * (1 - cacheHitRate) * apiModel.input_per_1m +
    inputRatio * cacheHitRate * effectiveCachePrice +
    (1 - inputRatio) * apiModel.output_per_1m;

  return {
    monthlyCost: dailyCost * DAYS_PER_MONTH,
    monthlyCostNoCache: dailyCostNoCache * DAYS_PER_MONTH,
    blendedPer1M,
  };
}

function computeOfferCostAtVolume(
  dailyTokensM: number,
  inputRatio: number,
  utilizationPct: number,
  autoStopOffHours: boolean,
  warmFloorFactor: number,
  offer: GpuOffer,
  tpSize: number,
  replicaOutputTokSec: number,
  replicaPrefillTokSec: number,
  opsOverheadMonthlyUsd = 0
): { replicas: number; totalGpus: number; billedHoursPerMonth: number; monthlyCost: number } {
  const safeDailyM = Math.max(0, dailyTokensM);
  const dailyInputTok = safeDailyM * 1_000_000 * inputRatio;
  const dailyOutputTok = safeDailyM * 1_000_000 * (1 - inputRatio);
  const utilFrac = clamp(utilizationPct / 100, 0.05, 1.0);
  const safeOps = Math.max(0, opsOverheadMonthlyUsd);

  if (offer.billing_mode === 'serverless_per_sec') {
    if (safeDailyM === 0) {
      return { replicas: 0, totalGpus: 0, billedHoursPerMonth: 0, monthlyCost: 0 };
    }
    const activeSecondsPerDay =
      (dailyOutputTok / replicaOutputTokSec + dailyInputTok / replicaPrefillTokSec) *
      SERVERLESS_ACTIVE_OVERHEAD;
    const pureComputeHoursPerMonth = (activeSecondsPerDay / 3600) * DAYS_PER_MONTH;

    // Include autoscaling overhead in peak replica sizing so required compute hours are never silently capped
    const peakReplicas = Math.max(1, Math.ceil(activeSecondsPerDay / (SECONDS_PER_DAY * utilFrac)));

    // Warm-container idle tail floor across active traffic duty cycle (scaledown_window reality)
    const warmTailHoursPerReplica = utilFrac * HOURS_PER_MONTH * warmFloorFactor;
    const aggregateWarmTailHours = peakReplicas * warmTailHoursPerReplica;
    const billedReplicaHours = Math.min(
      peakReplicas * HOURS_PER_MONTH,
      Math.max(pureComputeHoursPerMonth, aggregateWarmTailHours)
    );
    const billedGpuHours = billedReplicaHours * tpSize;
    const monthlyCost = billedGpuHours * offer.price_per_hour + safeOps;

    return {
      replicas: peakReplicas,
      totalGpus: peakReplicas * tpSize,
      billedHoursPerMonth: Number(billedReplicaHours.toFixed(1)),
      monthlyCost,
    };
  }

  // Dedicated cloud GPU pod / instance
  const peakLoadFactor =
    dailyOutputTok / (SECONDS_PER_DAY * utilFrac * replicaOutputTokSec) +
    dailyInputTok / (SECONDS_PER_DAY * utilFrac * replicaPrefillTokSec);
  const replicas = Math.max(1, Math.ceil(peakLoadFactor));
  const totalGpus = replicas * tpSize;

  const billedHoursPerMonth = autoStopOffHours
    ? Math.min(HOURS_PER_MONTH, HOURS_PER_MONTH * Math.min(1, utilFrac * 1.1))
    : HOURS_PER_MONTH;

  const computeCost = totalGpus * offer.price_per_hour * billedHoursPerMonth;
  const storageCost = replicas * STORAGE_OVERHEAD_PER_REPLICA_MONTHLY;
  return {
    replicas,
    totalGpus,
    billedHoursPerMonth: Number(billedHoursPerMonth.toFixed(1)),
    monthlyCost: computeCost + storageCost + safeOps,
  };
}

export function computeMaxDailyVolumePerReplica(
  inputRatio: number,
  utilizationPct: number,
  replicaOutputTokSec: number,
  replicaPrefillTokSec: number
): number {
  const utilFrac = clamp(utilizationPct / 100, 0.05, 1.0);
  const secPer1MTokens =
    (1_000_000 * (1 - inputRatio)) / replicaOutputTokSec +
    (1_000_000 * inputRatio) / replicaPrefillTokSec;
  if (secPer1MTokens <= 0) return 0;
  return (SECONDS_PER_DAY * utilFrac) / secPer1MTokens;
}

/**
 * First dedicated-GPU break-even crossover (M tokens/day) for 1 replica.
 * Returns null for serverless (billed per-second, no single static crossover) or when
 * 1 dedicated replica saturates before catching up to API spend.
 */
export function solveBreakEvenDailyTokensM(
  apiBlendedPer1M: number,
  inputRatio: number,
  utilizationPct: number,
  autoStopOffHours: boolean,
  offer: GpuOffer,
  tpSize: number,
  replicaOutputTokSec: number,
  replicaPrefillTokSec: number,
  opsOverheadMonthlyUsd = 0
): number | null {
  if (apiBlendedPer1M <= 0) return null;

  // Super Board Decision #4: Serverless bills per-second (linear + warm floor), never return fake 0.1M/d
  if (offer.billing_mode === 'serverless_per_sec') {
    return null;
  }

  const utilFrac = clamp(utilizationPct / 100, 0.05, 1.0);
  const billedHours = autoStopOffHours
    ? Math.min(HOURS_PER_MONTH, HOURS_PER_MONTH * Math.min(1, utilFrac * 1.1))
    : HOURS_PER_MONTH;
  const perReplicaMonthly =
    tpSize * offer.price_per_hour * billedHours + STORAGE_OVERHEAD_PER_REPLICA_MONTHLY;
  const safeOps = Math.max(0, opsOverheadMonthlyUsd);

  const monthlyApiPerDailyM = apiBlendedPer1M * DAYS_PER_MONTH;
  if (monthlyApiPerDailyM <= 0) return null;

  const maxDailyM = computeMaxDailyVolumePerReplica(
    inputRatio,
    utilizationPct,
    replicaOutputTokSec,
    replicaPrefillTokSec
  );
  if (maxDailyM <= 0) return null;

  for (let replicas = 1; replicas <= 16; replicas++) {
    const monthlyCostAtReplicas = replicas * perReplicaMonthly + safeOps;
    const breakEvenM = monthlyCostAtReplicas / monthlyApiPerDailyM;
    if (breakEvenM <= replicas * maxDailyM) {
      return Number(breakEvenM.toFixed(2));
    }
    if (safeOps === 0) break;
  }

  return null;
}

function buildVllmVerifyCommand(
  model: SelfHostedModelSpec,
  quantization: Quantization,
  tpSize: number,
  avgContextTokens: number,
  peakConcurrency: number,
  kvPrecision: KvPrecision = 'auto'
): string {
  const qFlag =
    quantization === 'fp8'
      ? ' --quantization fp8'
      : quantization === 'int4'
      ? ' --quantization awq_marlin'
      : '';
  const kvFlag =
    kvPrecision === 'fp16'
      ? ''
      : kvPrecision === 'fp8' || quantization !== 'bf16'
      ? ' --kv-cache-dtype fp8'
      : '';
  const serverCmd = `vllm serve ${model.hfRepoId} --tensor-parallel-size ${tpSize} --gpu-memory-utilization 0.90${qFlag}${kvFlag}`;
  const benchCmd =
    `vllm bench serve --model ${model.hfRepoId} --num-prompts ${Math.max(32, peakConcurrency * 4)}` +
    ` --max-concurrency ${peakConcurrency} --random-input-len ${Math.round(avgContextTokens * 0.75)}` +
    ` --random-output-len ${Math.round(avgContextTokens * 0.25)}`;
  return `# Terminal 1 (start server):\n${serverCmd}\n\n# Terminal 2 (run once http://localhost:8000/health returns 200):\n${benchCmd}`;
}

export function calculateBreakEven(
  rawInput: Partial<CalculatorInput>,
  prices: PricesPayload
): CalculationResult {
  const input = sanitizeInput(rawInput);
  const kvPrecision: KvPrecision = input.kvPrecision ?? 'auto';
  const model = getSelfHostedModel(input.selfHostedModelSlug);
  const apiModel =
    prices.api_models.find((m) => m.id === input.apiModelId) ??
    prices.api_models.find((m) => m.id === model.defaultApiBenchmarkId) ??
    prices.api_models[0];

  const isCrossTierComparison = apiModel.model_slug !== model.slug;

  const vram = computeVramBreakdown(
    model,
    input.quantization,
    input.avgContextTokens,
    input.peakConcurrency,
    kvPrecision
  );
  const warmFloorFactor = computeServerlessWarmFloor(vram.weightsGb);

  const apiCalc = computeApiMonthlyCost(
    input.dailyTokensM,
    input.inputRatio,
    input.cacheHitRate,
    apiModel
  );

  const dailyInputTokensM = Number((input.dailyTokensM * input.inputRatio).toFixed(3));
  const dailyOutputTokensM = Number((input.dailyTokensM * (1 - input.inputRatio)).toFixed(3));

  const candidateOffers =
    input.preferredGpuSlug && input.preferredGpuSlug !== 'all'
      ? prices.gpu_offers.filter((o) => o.gpu_slug === input.preferredGpuSlug)
      : prices.gpu_offers;

  let excludedCount = 0;
  let firstExclusionReason: string | null = null;
  const evaluations: OfferEvaluation[] = [];

  for (const offer of candidateOffers) {
    const gpuSpec: GpuHardwareSpec = GPU_SPECS[offer.gpu_slug];
    const effectiveVram = computeEffectiveVramForGpu(
      model,
      gpuSpec,
      input.quantization,
      input.avgContextTokens,
      input.peakConcurrency,
      kvPrecision
    );
    const tpSize = computeMinGpusForVram(effectiveVram.vram.totalRequiredGb, offer.vram_gb, offer.min_gpus);

    // Unified eligibility check — NEVER bypassed by explicit GPU filter
    const elig = checkOfferEligibility(offer, gpuSpec, tpSize);
    if (!elig.eligible) {
      excludedCount += 1;
      if (!firstExclusionReason) firstExclusionReason = elig.reason;
      continue;
    }

    const tpPerf = computeReplicaThroughput(
      model,
      gpuSpec,
      input.quantization,
      tpSize,
      input.peakConcurrency,
      input.avgContextTokens,
      kvPrecision
    );

    const opsOverhead = input.opsOverheadMonthlyUsd ?? 0;

    const costEval = computeOfferCostAtVolume(
      input.dailyTokensM,
      input.inputRatio,
      input.utilizationPct,
      input.autoStopOffHours,
      warmFloorFactor,
      offer,
      tpSize,
      tpPerf.outputTokSec,
      tpPerf.prefillTokSec,
      opsOverhead
    );

    const maxDailyM = computeMaxDailyVolumePerReplica(
      input.inputRatio,
      input.utilizationPct,
      tpPerf.outputTokSec,
      tpPerf.prefillTokSec
    );

    const breakEvenM = solveBreakEvenDailyTokensM(
      apiCalc.blendedPer1M,
      input.inputRatio,
      input.utilizationPct,
      input.autoStopOffHours,
      offer,
      tpSize,
      tpPerf.outputTokSec,
      tpPerf.prefillTokSec,
      opsOverhead
    );

    const monthlyTokensM = input.dailyTokensM * DAYS_PER_MONTH;
    const effectiveCostPer1MTokens =
      monthlyTokensM > 0 ? costEval.monthlyCost / monthlyTokensM : 0;

    const monthlySavingsVsApi = apiCalc.monthlyCost - costEval.monthlyCost;
    const savingsPctVsApi =
      apiCalc.monthlyCost > 0 ? (monthlySavingsVsApi / apiCalc.monthlyCost) * 100 : 0;

    let warning = tpPerf.warning;
    if (offer.min_gpus > 1 && tpSize === offer.min_gpus) {
      const nodeNote = `Minimum allocation is ${offer.min_gpus}x GPUs (${offer.tier}).`;
      warning = warning ? `${warning} ${nodeNote}` : nodeNote;
    }

    evaluations.push({
      offer,
      gpuSpec,
      tpSize,
      replicas: costEval.replicas,
      totalGpus: costEval.totalGpus,
      effectiveHourlyRate: Number((costEval.totalGpus * offer.price_per_hour).toFixed(2)),
      billedHoursPerMonth: costEval.billedHoursPerMonth,
      monthlyCost: Number(costEval.monthlyCost.toFixed(2)),
      effectiveCostPer1MTokens: Number(effectiveCostPer1MTokens.toFixed(4)),
      replicaOutputTokSec: tpPerf.outputTokSec,
      replicaPrefillTokSec: tpPerf.prefillTokSec,
      maxDailyTokensMPerReplica: Number(maxDailyM.toFixed(1)),
      monthlySavingsVsApi: Number(monthlySavingsVsApi.toFixed(2)),
      savingsPctVsApi: Number(savingsPctVsApi.toFixed(1)),
      breakEvenDailyTokensM: breakEvenM,
      neverBreaksEven: offer.billing_mode === 'dedicated_hourly' && breakEvenM === null,
      isBestValue: false,
      isBestDedicated: false,
      isBestServerless: false,
      fitsSingleNode: tpSize <= 8,
      warning,
    });
  }

  evaluations.sort(
    (a, b) => a.monthlyCost - b.monthlyCost || a.offer.price_per_hour - b.offer.price_per_hour
  );

  const dedicatedList = evaluations.filter((e) => e.offer.billing_mode === 'dedicated_hourly');
  const serverlessList = evaluations.filter((e) => e.offer.billing_mode === 'serverless_per_sec');

  const bestDedicated = dedicatedList[0] ?? null;
  const bestServerless = serverlessList[0] ?? null;
  if (bestDedicated) bestDedicated.isBestDedicated = true;
  if (bestServerless) bestServerless.isBestServerless = true;
  if (evaluations[0]) evaluations[0].isBestValue = true;

  // Determine overall winner strictly from eligible offers
  let overallWinner: 'api' | 'serverless' | 'dedicated' = 'api';
  let winningOffer: OfferEvaluation | null = null;
  let bestMonthly = apiCalc.monthlyCost;

  if (bestServerless && bestServerless.monthlyCost < bestMonthly) {
    overallWinner = 'serverless';
    winningOffer = bestServerless;
    bestMonthly = bestServerless.monthlyCost;
  }
  if (bestDedicated && bestDedicated.monthlyCost < bestMonthly) {
    overallWinner = 'dedicated';
    winningOffer = bestDedicated;
    bestMonthly = bestDedicated.monthlyCost;
  }

  // Serverless flip margin transparency (Super Board Decision #4)
  let serverlessFlipMarginPct: number | null = null;
  let serverlessFlipNextLabel: string | null = null;
  if (overallWinner === 'serverless' && bestServerless && bestServerless.monthlyCost > 0) {
    const runnersUp: { cost: number; label: string }[] = [
      { cost: apiCalc.monthlyCost, label: `${apiModel.display_name} API` },
    ];
    if (bestDedicated) {
      runnersUp.push({
        cost: bestDedicated.monthlyCost,
        label: `${bestDedicated.totalGpus}x ${bestDedicated.gpuSpec.shortName} (${bestDedicated.offer.provider_name})`,
      });
    }
    runnersUp.sort((a, b) => a.cost - b.cost);
    const nextBest = runnersUp[0];
    if (nextBest && nextBest.cost > bestServerless.monthlyCost) {
      serverlessFlipMarginPct = Number(
        (((nextBest.cost - bestServerless.monthlyCost) / bestServerless.monthlyCost) * 100).toFixed(1)
      );
      serverlessFlipNextLabel = nextBest.label;
    }
  }

  const fmtMoney = (n: number) => `$${Math.round(Math.abs(n)).toLocaleString('en-US')}`;

  let winnerLabel = `${apiModel.display_name} API`;
  let headlineSummary = '';
  let subHeadline = '';

  if (evaluations.length === 0) {
    overallWinner = 'api';
    winningOffer = null;
    winnerLabel = 'No Eligible GPU Topology';
    headlineSummary =
      firstExclusionReason ??
      `No eligible GPU configuration fits ${model.name} (${vram.totalRequiredGb} GB VRAM) under this filter.`;
    subHeadline = `API cost remains ${fmtMoney(apiCalc.monthlyCost)}/mo (${apiModel.display_name}). Switch to INT4 or clear the GPU filter to view eligible datacenter hardware.`;
  } else if (input.dailyTokensM === 0) {
    overallWinner = 'api';
    winningOffer = null;
    winnerLabel = 'Stay on API ($0/mo)';
    headlineSummary = 'At 0 tokens/day, pay-per-token APIs and scale-to-zero GPUs cost $0/mo.';
    subHeadline = bestDedicated?.breakEvenDailyTokensM
      ? `First dedicated break-even: ${bestDedicated.breakEvenDailyTokensM}M tokens/day on ${bestDedicated.tpSize}x ${bestDedicated.gpuSpec.shortName} (${bestDedicated.offer.provider_name}).`
      : 'Increase daily token volume to locate your break-even crossover.';
  } else if (overallWinner === 'dedicated' && bestDedicated) {
    winnerLabel = `${bestDedicated.totalGpus}x ${bestDedicated.gpuSpec.shortName} (${bestDedicated.offer.provider_name})`;
    const firstBe = bestDedicated.breakEvenDailyTokensM
      ? ` First 1-replica crossover: ${bestDedicated.breakEvenDailyTokensM}M tok/day (before replica #2 scaling at ${bestDedicated.maxDailyTokensMPerReplica}M/day).`
      : '';
    headlineSummary = `At ${input.dailyTokensM}M tok/day, ${bestDedicated.totalGpus}x ${bestDedicated.gpuSpec.shortName} (${bestDedicated.offer.provider_name}) estimates ${fmtMoney(bestDedicated.monthlyCost)}/mo — saving ${fmtMoney(bestDedicated.monthlySavingsVsApi)}/mo (-${Math.abs(bestDedicated.savingsPctVsApi).toFixed(0)}%) vs. ${apiModel.display_name}.`;
    subHeadline = `Effective $${bestDedicated.effectiveCostPer1MTokens.toFixed(3)}/1M vs. API $${apiCalc.blendedPer1M.toFixed(3)}/1M.${firstBe}`;
  } else if (overallWinner === 'serverless' && bestServerless) {
    winnerLabel = `${bestServerless.tpSize}x ${bestServerless.gpuSpec.shortName} Serverless (${bestServerless.offer.provider_name})`;
    headlineSummary = `At ${input.dailyTokensM}M tok/day (${input.utilizationPct}% duty cycle), ${bestServerless.offer.provider_name} Serverless estimates ${fmtMoney(bestServerless.monthlyCost)}/mo — saving ${fmtMoney(bestServerless.monthlySavingsVsApi)}/mo (-${Math.abs(bestServerless.savingsPctVsApi).toFixed(0)}%) vs. ${apiModel.display_name}.`;
    subHeadline = bestDedicated?.breakEvenDailyTokensM
      ? `Includes ${Math.round(warmFloorFactor * 100)}% warm-tail floor (${bestServerless.billedHoursPerMonth}h/mo billed). Dedicated ${bestDedicated.gpuSpec.shortName} (${bestDedicated.offer.provider_name}) costs ${fmtMoney(bestDedicated.monthlyCost)}/mo (1st crossover vs. API: ${bestDedicated.breakEvenDailyTokensM}M/day).`
      : `Includes ${Math.round(warmFloorFactor * 100)}% warm-tail floor (${bestServerless.billedHoursPerMonth}h/mo billed, $${bestServerless.effectiveCostPer1MTokens.toFixed(3)}/1M eff.).`;
  } else {
    winnerLabel = `${apiModel.display_name} (API Wins)`;
    if (bestDedicated?.breakEvenDailyTokensM) {
      headlineSummary = `Stay on ${apiModel.display_name} API (${fmtMoney(apiCalc.monthlyCost)}/mo) — dedicated ${bestDedicated.tpSize}x ${bestDedicated.gpuSpec.shortName} (${bestDedicated.offer.provider_name}) first breaks even at ${bestDedicated.breakEvenDailyTokensM}M tok/day.`;
      subHeadline = `Renting ${bestDedicated.totalGpus}x ${bestDedicated.gpuSpec.shortName} at ${input.dailyTokensM}M/day would cost ${fmtMoney(bestDedicated.monthlyCost)}/mo (+${fmtMoney(Math.abs(bestDedicated.monthlySavingsVsApi))}/mo extra idle overhead).`;
    } else {
      headlineSummary = `Stay on ${apiModel.display_name} API (${fmtMoney(apiCalc.monthlyCost)}/mo) — at $${apiCalc.blendedPer1M.toFixed(3)}/1M blended, API stays cheaper than dedicated GPUs across this topology.`;
      subHeadline = 'Self-hosting against this API tier is driven by data residency, custom LoRAs, or SLA guarantees rather than raw $/token.';
    }
  }

  // Honest 1-hour validation pod target (prefers cheapest dedicated pod)
  const verifyTestOffer = bestDedicated ?? evaluations[0] ?? null;
  // Secondary active-partner 1-hour test pod when the cheapest dedicated host is non-affiliated (e.g. Vast.ai / Lambda)
  const verifyPartnerOffer =
    verifyTestOffer && !isProviderAffiliateActive(verifyTestOffer.offer.provider)
      ? evaluations.find(
          (e) =>
            e.offer.billing_mode === 'dedicated_hourly' &&
            isProviderAffiliateActive(e.offer.provider)
        ) ?? null
      : null;
  const vllmVerifyCommand = buildVllmVerifyCommand(
    model,
    input.quantization,
    verifyTestOffer?.tpSize ?? 1,
    input.avgContextTokens,
    input.peakConcurrency,
    kvPrecision
  );

  // Build 40-point chart framing current volume + first crossover
  const beAnchor = bestDedicated?.breakEvenDailyTokensM ?? 0;
  const chartMaxDailyM = Math.max(
    10,
    Math.ceil(Math.max(input.dailyTokensM * 1.8, beAnchor * 1.8, 30) / 5) * 5
  );

  const chartSteps = 40;
  const chartOps = input.opsOverheadMonthlyUsd ?? 0;
  const chartPoints: ChartPoint[] = [];
  for (let i = 0; i <= chartSteps; i++) {
    const vol = Number(((chartMaxDailyM * i) / chartSteps).toFixed(2));
    const apiAtVol = computeApiMonthlyCost(vol, input.inputRatio, input.cacheHitRate, apiModel).monthlyCost;
    const dedAtVol = bestDedicated
      ? computeOfferCostAtVolume(
          vol,
          input.inputRatio,
          input.utilizationPct,
          input.autoStopOffHours,
          warmFloorFactor,
          bestDedicated.offer,
          bestDedicated.tpSize,
          bestDedicated.replicaOutputTokSec,
          bestDedicated.replicaPrefillTokSec,
          chartOps
        ).monthlyCost
      : null;
    const srvAtVol = bestServerless
      ? computeOfferCostAtVolume(
          vol,
          input.inputRatio,
          input.utilizationPct,
          input.autoStopOffHours,
          warmFloorFactor,
          bestServerless.offer,
          bestServerless.tpSize,
          bestServerless.replicaOutputTokSec,
          bestServerless.replicaPrefillTokSec,
          chartOps
        ).monthlyCost
      : null;

    chartPoints.push({
      dailyTokensM: vol,
      apiMonthly: Number(apiAtVol.toFixed(2)),
      bestDedicatedMonthly: dedAtVol !== null ? Number(dedAtVol.toFixed(2)) : null,
      bestServerlessMonthly: srvAtVol !== null ? Number(srvAtVol.toFixed(2)) : null,
    });
  }

  return {
    input,
    model,
    apiModel,
    vram,
    dailyInputTokensM,
    dailyOutputTokensM,
    apiMonthlyCost: Number(apiCalc.monthlyCost.toFixed(2)),
    apiMonthlyCostNoCache: Number(apiCalc.monthlyCostNoCache.toFixed(2)),
    apiCacheSavingsMonthly: Number((apiCalc.monthlyCostNoCache - apiCalc.monthlyCost).toFixed(2)),
    apiBlendedCostPer1M: Number(apiCalc.blendedPer1M.toFixed(4)),
    evaluations,
    excludedCount,
    excludedReason: firstExclusionReason,
    bestDedicated,
    bestServerless,
    winningOffer,
    overallWinner,
    isCrossTierComparison,
    serverlessWarmFloorPct: Math.round(warmFloorFactor * 100),
    serverlessFlipMarginPct,
    serverlessFlipNextLabel,
    winnerLabel,
    headlineSummary,
    subHeadline,
    vllmVerifyCommand,
    verifyTestOffer,
    verifyPartnerOffer,
    chartMaxDailyM,
    chartPoints,
  };
}

export function encodeStateToQuery(input: CalculatorInput): string {
  const params = new URLSearchParams();
  params.set('model', input.selfHostedModelSlug);
  params.set('api', input.apiModelId);
  params.set('tokens', String(input.dailyTokensM));
  params.set('util', String(input.utilizationPct));
  params.set('quant', input.quantization);
  if (input.kvPrecision && input.kvPrecision !== 'auto') {
    params.set('kv', input.kvPrecision);
  }
  params.set('cache', String(Math.round(input.cacheHitRate * 100)));
  params.set('in', String(Math.round(input.inputRatio * 100)));
  params.set('ctx', String(input.avgContextTokens));
  params.set('conc', String(input.peakConcurrency));
  if (input.autoStopOffHours) params.set('autostop', '1');
  if (input.opsOverheadMonthlyUsd && input.opsOverheadMonthlyUsd > 0) {
    params.set('ops', String(Math.round(input.opsOverheadMonthlyUsd)));
  }
  if (input.preferredGpuSlug && input.preferredGpuSlug !== 'all') {
    params.set('gpu', input.preferredGpuSlug);
  }
  return params.toString();
}

export function decodeStateFromQuery(
  search: string,
  fallback: Partial<CalculatorInput> = {}
): CalculatorInput {
  const params = new URLSearchParams(search.startsWith('?') ? search.slice(1) : search);
  const parsed: Partial<CalculatorInput> = { ...fallback };

  const model = params.get('model');
  if (model) parsed.selfHostedModelSlug = model;

  const api = params.get('api');
  if (api) parsed.apiModelId = api;

  const tokens = params.get('tokens');
  if (tokens !== null && tokens !== '') parsed.dailyTokensM = Number(tokens);

  const util = params.get('util');
  if (util !== null && util !== '') parsed.utilizationPct = Number(util);

  const quant = params.get('quant');
  if (quant === 'bf16' || quant === 'fp8' || quant === 'int4') {
    parsed.quantization = quant;
  }

  const kv = params.get('kv');
  if (kv === 'auto' || kv === 'fp16' || kv === 'fp8') {
    parsed.kvPrecision = kv;
  }

  const cache = params.get('cache');
  if (cache !== null && cache !== '') parsed.cacheHitRate = Number(cache) / 100;

  const inPct = params.get('in');
  if (inPct !== null && inPct !== '') parsed.inputRatio = Number(inPct) / 100;

  const ctx = params.get('ctx');
  if (ctx !== null && ctx !== '') parsed.avgContextTokens = Number(ctx);

  const conc = params.get('conc');
  if (conc !== null && conc !== '') parsed.peakConcurrency = Number(conc);

  const autostop = params.get('autostop');
  if (autostop !== null) parsed.autoStopOffHours = autostop === '1' || autostop === 'true';

  const ops = params.get('ops');
  if (ops !== null && ops !== '') parsed.opsOverheadMonthlyUsd = Number(ops);

  const gpu = params.get('gpu');
  if (gpu && (gpu === 'all' || gpu in GPU_SPECS)) {
    parsed.preferredGpuSlug = gpu as GpuSlug | 'all';
  }

  return sanitizeInput(parsed);
}

export interface VramMatrixRow {
  spec: GpuHardwareSpec;
  tpSize: number;
  totalVramGb: number;
  usableVramGb: number;
  requiredVramGb: number;
  headroomGb: number;
  dequantizedToBf16: boolean;
  blockedByTp: boolean;
  cheapest: { offer: GpuOffer; offerTp: number } | null;
  deployPartner: { offer: GpuOffer; offerTp: number } | null;
  estTokSec: number | null;
  warning: string | null;
}

/**
 * Pure 9-GPU hardware fit matrix for /vram-calculator.
 * Applies BF16 dequantized VRAM on GPUs without native FP8 Tensor Cores (e.g., A100 80GB)
 * and guarantees row #0 strictly matches the Cheapest Fit verdict.
 */
export function computeVramGpuMatrix(
  model: SelfHostedModelSpec,
  quantization: Quantization,
  contextTokens: number,
  concurrency: number,
  kvPrecision: KvPrecision,
  gpuOffers: GpuOffer[]
): VramMatrixRow[] {
  return GPU_LIST.map((spec) => {
    const { vram: rowVram, dequantizedToBf16 } = computeEffectiveVramForGpu(
      model,
      spec,
      quantization,
      contextTokens,
      concurrency,
      kvPrecision
    );
    const tpSize = computeMinGpusForVram(rowVram.totalRequiredGb, spec.vramGb, 1);
    const totalVramGb = tpSize * spec.vramGb;
    const usableVramGb = Number((totalVramGb * USABLE_VRAM_FRACTION).toFixed(1));
    const headroomGb = Number((usableVramGb - rowVram.totalRequiredGb).toFixed(1));
    const blockedByTp = spec.maxTpPerNode < 8 && tpSize > spec.maxTpPerNode;

    const matchingOffers = gpuOffers
      .filter((o) => o.gpu_slug === spec.slug && o.billing_mode === 'dedicated_hourly')
      .map((offer) => {
        const offerTp = computeMinGpusForVram(rowVram.totalRequiredGb, offer.vram_gb, offer.min_gpus);
        const elig = checkOfferEligibility(offer, spec, offerTp);
        return { offer, offerTp, elig };
      })
      .filter((x) => x.elig.eligible)
      .sort((a, b) => a.offerTp * a.offer.price_per_hour - b.offerTp * b.offer.price_per_hour);

    const cheapest = matchingOffers[0] ? { offer: matchingOffers[0].offer, offerTp: matchingOffers[0].offerTp } : null;
    const partnerMatch = matchingOffers.find((x) => isProviderAffiliateActive(x.offer.provider));
    const deployPartner = partnerMatch ? { offer: partnerMatch.offer, offerTp: partnerMatch.offerTp } : cheapest;

    const perf = !blockedByTp
      ? computeReplicaThroughput(model, spec, quantization, tpSize, concurrency, contextTokens, kvPrecision)
      : null;

    const warning = dequantizedToBf16
      ? `No native FP8 Tensor Cores on ${spec.shortName} (dequantized to BF16: ~${rowVram.totalRequiredGb} GB VRAM required). Prefer INT4 or H100/H200/MI300X.`
      : perf?.warning ?? null;

    return {
      spec,
      tpSize,
      totalVramGb,
      usableVramGb,
      requiredVramGb: rowVram.totalRequiredGb,
      headroomGb,
      dequantizedToBf16,
      blockedByTp,
      cheapest,
      deployPartner,
      estTokSec: perf?.outputTokSec ?? null,
      warning,
    };
  }).sort((a, b) => {
    if (a.blockedByTp !== b.blockedByTp) return a.blockedByTp ? 1 : -1;
    if (a.dequantizedToBf16 !== b.dequantizedToBf16) return a.dequantizedToBf16 ? 1 : -1;
    const ca = a.cheapest ? a.cheapest.offerTp * a.cheapest.offer.price_per_hour : Number.POSITIVE_INFINITY;
    const cb = b.cheapest ? b.cheapest.offerTp * b.cheapest.offer.price_per_hour : Number.POSITIVE_INFINITY;
    return ca - cb;
  });
}

function buildVllmArgsList(
  model: SelfHostedModelSpec,
  tpSize: number,
  maxModelLen: number,
  quantization: Quantization,
  kvPrecision: KvPrecision = 'auto'
): string[] {
  const args = [
    model.hfRepoId,
    '--tensor-parallel-size',
    String(tpSize),
    '--max-model-len',
    String(maxModelLen),
    '--gpu-memory-utilization',
    '0.90',
  ];
  if (quantization === 'fp8') {
    args.push('--quantization', 'fp8');
  } else if (quantization === 'int4') {
    args.push('--quantization', 'awq_marlin');
  }
  if (kvPrecision !== 'fp16' && (kvPrecision === 'fp8' || quantization !== 'bf16')) {
    args.push('--kv-cache-dtype', 'fp8');
  }
  return args;
}

/**
 * Deterministic Docker Compose deployment manifest for the calculated vLLM cluster.
 * Automatically adapts runtime config for NVIDIA CUDA vs. AMD ROCm (MI300X).
 */
export function buildDockerComposeYaml(params: {
  model: SelfHostedModelSpec;
  gpuSpec: GpuHardwareSpec;
  tpSize: number;
  maxModelLen: number;
  quantization: Quantization;
  kvPrecision?: KvPrecision;
  providerName?: string;
  hourlyRatePerGpu?: number;
}): string {
  const { model, gpuSpec, tpSize, maxModelLen, quantization, kvPrecision = 'auto', providerName, hourlyRatePerGpu } = params;
  const vllmArgs = buildVllmArgsList(model, tpSize, maxModelLen, quantization, kvPrecision);
  const fleetHr = hourlyRatePerGpu ? `$${(tpSize * hourlyRatePerGpu).toFixed(2)}/hr` : 'live cloud rate';
  const isRocm = Boolean(gpuSpec.isRocm);
  const image = isRocm ? 'rocm/vllm:latest' : 'vllm/vllm-openai:latest';

  const lines = [
    `# Generated via https://gpubreakeven.dev`,
    `# Topology: ${tpSize}x ${gpuSpec.shortName}${providerName ? ` (${providerName}, ${fleetHr})` : ''} · ${model.name} (${quantization.toUpperCase()})`,
    `services:`,
    `  vllm:`,
    `    image: ${image}`,
    `    ipc: host`,
    `    ports:`,
    `      - "8000:8000"`,
    `    environment:`,
    `      - HF_TOKEN=\${HF_TOKEN:-}`,
    ...(isRocm
      ? [
          `      - HIP_VISIBLE_DEVICES=${Array.from({ length: tpSize }, (_, i) => i).join(',')}`,
          `    devices:`,
          `      - /dev/kfd:/dev/kfd`,
          `      - /dev/dri:/dev/dri`,
          `    group_add:`,
          `      - video`,
          `    security_opt:`,
          `      - seccomp:unconfined`,
        ]
      : [
          `    deploy:`,
          `      resources:`,
          `        reservations:`,
          `          devices:`,
          `            - driver: nvidia`,
          `              count: ${tpSize}`,
          `              capabilities: [gpu]`,
        ]),
    `    volumes:`,
    `      - hf-cache:/root/.cache/huggingface`,
    `    command:`,
    ...vllmArgs.map((a) => `      - "${a}"`),
    `volumes:`,
    `  hf-cache:`,
  ];
  return lines.join('\n');
}

const SKYPILOT_ACCEL_MAP: Record<GpuSlug, string> = {
  b200: 'B200',
  mi300x: 'MI300X',
  'h200-sxm': 'H200',
  'h100-sxm': 'H100',
  'h100-pcie': 'H100',
  'a100-80gb': 'A100-80GB',
  l40s: 'L40S',
  'rtx-5090': 'RTX5090',
  'rtx-4090': 'RTX4090',
};

/**
 * Deterministic SkyPilot YAML manifest for 1-command multi-cloud GPU launch (`sky launch`).
 */
export function buildSkyPilotYaml(params: {
  model: SelfHostedModelSpec;
  gpuSpec: GpuHardwareSpec;
  tpSize: number;
  maxModelLen: number;
  quantization: Quantization;
  kvPrecision?: KvPrecision;
  providerName?: string;
  hourlyRatePerGpu?: number;
}): string {
  const { model, gpuSpec, tpSize, maxModelLen, quantization, kvPrecision = 'auto', providerName, hourlyRatePerGpu } = params;
  const accel = SKYPILOT_ACCEL_MAP[gpuSpec.slug] ?? gpuSpec.shortName;
  const vllmArgs = buildVllmArgsList(model, tpSize, maxModelLen, quantization, kvPrecision).join(' ');
  const fleetHr = hourlyRatePerGpu ? `$${(tpSize * hourlyRatePerGpu).toFixed(2)}/hr` : 'live cloud rate';
  const cloudHint =
    providerName?.toLowerCase().includes('runpod')
      ? 'runpod'
      : providerName?.toLowerCase().includes('lambda')
      ? 'lambda'
      : providerName?.toLowerCase().includes('vast')
      ? 'vast'
      : 'runpod';

  return [
    `# Generated via https://gpubreakeven.dev`,
    `# Topology: ${tpSize}x ${gpuSpec.shortName}${providerName ? ` (${providerName}, ${fleetHr})` : ''} · ${model.name} (${quantization.toUpperCase()})`,
    `# Launch: sky launch -c vllm-${model.slug} skypilot.yaml --env HF_TOKEN`,
    `name: vllm-${model.slug}`,
    ``,
    `resources:`,
    `  cloud: ${cloudHint}`,
    `  accelerators: ${accel}:${tpSize}`,
    `  ports: 8000`,
    `  disk_size: 256`,
    ``,
    `envs:`,
    `  HF_TOKEN: ""`,
    ``,
    `setup: |`,
    `  pip install -U vllm`,
    ``,
    `run: |`,
    `  vllm serve ${vllmArgs} --host 0.0.0.0 --port 8000`,
  ].join('\n');
}

/**
 * Pure deterministic 4-scenario FinOps stress test suite (<1ms).
 * Tests financial robustness of the chosen architecture under:
 * 1) Baseline, 2) Traffic 2x (volume & concurrency double), 3) Cache Hit /2, 4) 8h Office Burst (33% duty).
 */
export function computeStressTestSuite(
  baseInput: CalculatorInput,
  prices: PricesPayload
): StressTestSuite {
  const cleanBase = sanitizeInput(baseInput);
  const baseRes = calculateBreakEven(cleanBase, prices);

  const rawDoubledVol = Number((cleanBase.dailyTokensM * 2).toFixed(2));
  const simDoubledVol = Math.min(10000, rawDoubledVol);
  const volCapped = rawDoubledVol > 10000;
  const simDoubledConc = Math.min(512, Math.max(1, Math.round(cleanBase.peakConcurrency * 2)));
  const hasApiCacheDiscount = baseRes.apiModel.cached_input_per_1m !== null;

  const defs: {
    id: StressScenarioId;
    label: string;
    shortLabel: string;
    assumption: string;
    patch: Partial<CalculatorInput>;
  }[] = [
    {
      id: 'baseline',
      label: 'Baseline',
      shortLabel: 'Base',
      assumption: `${cleanBase.dailyTokensM}M/d · ${cleanBase.utilizationPct}% duty · ${Math.round(cleanBase.cacheHitRate * 100)}% cache`,
      patch: {},
    },
    {
      id: 'traffic_2x',
      label: 'Traffic 2× Surge',
      shortLabel: 'Traffic 2×',
      assumption: `${simDoubledVol}M/d${volCapped ? ' (capped)' : ''} · ${simDoubledConc} concurrent`,
      patch: {
        dailyTokensM: simDoubledVol,
        peakConcurrency: simDoubledConc,
      },
    },
    {
      id: 'cache_half',
      label: 'Cache Hit ÷2',
      shortLabel: 'Cache ÷2',
      assumption: hasApiCacheDiscount
        ? `${Math.round(cleanBase.cacheHitRate * 50)}% prompt cache (context churn)`
        : 'N/A (selected API has no cache discount)',
      patch: {
        cacheHitRate: Number((cleanBase.cacheHitRate * 0.5).toFixed(2)),
      },
    },
    {
      id: 'burst_8h',
      label: '8h Office Burst',
      shortLabel: '8h Burst',
      assumption: '33% duty cycle · 16h/d overnight idle',
      patch: {
        utilizationPct: 33,
        autoStopOffHours: false,
      },
    },
  ];

  const scenarios: StressScenarioResult[] = defs.map((d) => {
    const res = d.id === 'baseline' ? baseRes : calculateBreakEven({ ...cleanBase, ...d.patch }, prices);
    const winnerMonthlyCost = res.winningOffer ? res.winningOffer.monthlyCost : res.apiMonthlyCost;
    const monthlySavingsVsApi = Math.max(0, Number((res.apiMonthlyCost - winnerMonthlyCost).toFixed(2)));
    const savingsPctVsApi =
      res.apiMonthlyCost > 0 ? Number(((monthlySavingsVsApi / res.apiMonthlyCost) * 100).toFixed(1)) : 0;

    return {
      id: d.id,
      label: d.label,
      shortLabel: d.shortLabel,
      assumption: d.assumption,
      overallWinner: res.overallWinner,
      winnerLabel: res.winnerLabel,
      winnerMonthlyCost,
      apiMonthlyCost: res.apiMonthlyCost,
      monthlySavingsVsApi,
      savingsPctVsApi,
      flippedFromBaseline: res.overallWinner !== baseRes.overallWinner,
      inputPatch: d.patch,
    };
  });

  // Count ONLY the 3 real stress shocks (never inflate robustness by counting baseline against itself)
  const shocks = scenarios.filter((s) => s.id !== 'baseline');
  const robustnessCount = shocks.filter((s) => !s.flippedFromBaseline).length;
  const baselineMonthlySavings = scenarios[0]?.monthlySavingsVsApi ?? 0;

  return {
    baselineWinner: baseRes.overallWinner,
    robustnessCount,
    totalScenarios: shocks.length,
    annualizedBaselineSavings: Math.round(baselineMonthlySavings * 12),
    scenarios,
  };
}

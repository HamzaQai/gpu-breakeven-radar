import { describe, expect, it } from 'vitest';
import {
  DEFAULT_CALCULATOR_INPUT,
  buildDockerComposeYaml,
  buildSkyPilotYaml,
  calculateBreakEven,
  computeApiMonthlyCost,
  computeBatchedStepParamsB,
  computeMinGpusForVram,
  computeReplicaThroughput,
  computeStressTestSuite,
  computeVramBreakdown,
  computeVramGpuMatrix,
  solveBreakEvenDailyTokensM,
} from '../src/lib/calculator';
import { GPU_SPECS, WORKLOAD_PRESETS, getSelfHostedModel } from '../src/lib/catalog';
import { LIVE_PRICES } from '../src/lib/prices-data';

describe('VRAM & KV-Cache Sizing', () => {
  it('computes monotonically decreasing VRAM from BF16 -> FP8 -> INT4 for Llama 3.3 70B', () => {
    const model = getSelfHostedModel('llama-3-3-70b');
    const bf16 = computeVramBreakdown(model, 'bf16', 4096, 16);
    const fp8 = computeVramBreakdown(model, 'fp8', 4096, 16);
    const int4 = computeVramBreakdown(model, 'int4', 4096, 16);

    expect(bf16.weightsGb).toBeGreaterThan(125);
    expect(bf16.weightsGb).toBeLessThan(140);
    expect(fp8.weightsGb).toBeGreaterThan(65);
    expect(fp8.weightsGb).toBeLessThan(75);
    expect(int4.weightsGb).toBeGreaterThan(35);
    expect(int4.weightsGb).toBeLessThan(43);

    expect(bf16.totalRequiredGb).toBeGreaterThan(fp8.totalRequiredGb);
    expect(fp8.totalRequiredGb).toBeGreaterThan(int4.totalRequiredGb);

    expect(computeMinGpusForVram(bf16.totalRequiredGb, 80, 1)).toBeGreaterThanOrEqual(2);
    expect(computeMinGpusForVram(fp8.totalRequiredGb, 141, 1)).toBe(1);
    expect(computeMinGpusForVram(int4.totalRequiredGb, 80, 1)).toBe(1);
  });

  it('models DeepSeek-V3 MLA compressed KV cache far smaller than dense 70B GQA', () => {
    const deepseek = getSelfHostedModel('deepseek-v3');
    const llama = getSelfHostedModel('llama-3-3-70b');
    const dsVram = computeVramBreakdown(deepseek, 'fp8', 8192, 32);
    const llVram = computeVramBreakdown(llama, 'fp8', 8192, 32);

    expect(dsVram.kvCacheGb).toBeLessThan(llVram.kvCacheGb * 0.35);
    expect(computeMinGpusForVram(dsVram.totalRequiredGb, 141, 1)).toBe(8);
  });
});

describe('Super Board Physics: MoE Batched Expert-Union & Roofline Calibration', () => {
  it('computes MoE batched expert-union weights (~277B at B=16 for DeepSeek-V3, NOT 37B)', () => {
    const ds = getSelfHostedModel('deepseek-v3');
    const stepB1 = computeBatchedStepParamsB(ds, 1);
    const stepB16 = computeBatchedStepParamsB(ds, 16);
    const stepB64 = computeBatchedStepParamsB(ds, 64);

    expect(stepB1).toBeCloseTo(36.47, 1); // 16 + 655*(8/256)
    expect(stepB16).toBeGreaterThan(250);
    expect(stepB16).toBeLessThan(300);
    expect(stepB64).toBeGreaterThan(520);
    expect(stepB64).toBeLessThan(640);
  });

  it('lands DeepSeek-V3 8x H200 (B=16 & B=64) and Llama 70B 2x H100 output tok/s within ±30% of reference benchmarks', () => {
    const ds = getSelfHostedModel('deepseek-v3');
    // Reference: SGLang DeepSeek-V3 FP8 on 8x H200 (1k in / 1k out, ACL Findings 2026 Table 8):
    // B=16 -> 769 tok/s, B=64 -> 1,666 tok/s. Rough roofline cross-check within ±30%.
    const dsPerf16 = computeReplicaThroughput(ds, GPU_SPECS['h200-sxm'], 'fp8', 8, 16, 4096);
    const dsPerf64 = computeReplicaThroughput(ds, GPU_SPECS['h200-sxm'], 'fp8', 8, 64, 4096);
    expect(dsPerf16.outputTokSec).toBeGreaterThanOrEqual(540);
    expect(dsPerf16.outputTokSec).toBeLessThanOrEqual(1050);
    expect(dsPerf64.outputTokSec).toBeGreaterThanOrEqual(1170);
    expect(dsPerf64.outputTokSec).toBeLessThanOrEqual(2165);

    // Reference: Llama 3.3 70B FP8 on 2x H100 SXM (interpolated roofline envelope against SemiAnalysis 1x H100 FP8 ~1,496 tok/s saturation)
    const llama = getSelfHostedModel('llama-3-3-70b');
    const llPerf16 = computeReplicaThroughput(llama, GPU_SPECS['h100-sxm'], 'fp8', 2, 16, 4096);
    const llPerf48 = computeReplicaThroughput(llama, GPU_SPECS['h100-sxm'], 'fp8', 2, 48, 4096);
    expect(llPerf16.outputTokSec).toBeGreaterThanOrEqual(500);
    expect(llPerf16.outputTokSec).toBeLessThanOrEqual(900);
    expect(llPerf48.outputTokSec).toBeGreaterThanOrEqual(1100);
    expect(llPerf48.outputTokSec).toBeLessThanOrEqual(1950);
  });

  it('emits separate two-terminal vllm serve and vllm bench serve commands (never chained with &&)', () => {
    const res = calculateBreakEven({}, LIVE_PRICES);
    expect(res.vllmVerifyCommand).toContain('# Terminal 1');
    expect(res.vllmVerifyCommand).toContain('# Terminal 2');
    expect(res.vllmVerifyCommand).toContain('vllm serve ');
    expect(res.vllmVerifyCommand).toContain('vllm bench serve ');
    expect(res.vllmVerifyCommand).not.toContain('&& vllm bench');
  });
});

describe('Super Board Guards: Eligibility, Same-Model Default & Serverless Warm Floor', () => {
  it('defaults to apples-to-apples same-model comparison (Llama 3.3 70B vs Together Llama 3.3 70B)', () => {
    expect(DEFAULT_CALCULATOR_INPUT.selfHostedModelSlug).toBe('llama-3-3-70b');
    expect(DEFAULT_CALCULATOR_INPUT.apiModelId).toBe('together-llama-3-3-70b');

    const sameModel = calculateBreakEven({}, LIVE_PRICES);
    expect(sameModel.isCrossTierComparison).toBe(false);

    const crossTier = calculateBreakEven(
      { apiModelId: 'openrouter-claude-sonnet-5-5' },
      LIVE_PRICES
    );
    expect(crossTier.isCrossTierComparison).toBe(true);
  });

  it('BLOCKING GUARD (Codex): filtering RTX 4090 on Llama 70B FP8 returns 0 eligible offers and NEVER recommends 8x RTX 4090', () => {
    const res = calculateBreakEven(
      {
        selfHostedModelSlug: 'llama-3-3-70b',
        apiModelId: 'together-llama-3-3-70b',
        dailyTokensM: 80,
        quantization: 'fp8',
        preferredGpuSlug: 'rtx-4090',
      },
      LIVE_PRICES
    );
    expect(res.evaluations.length).toBe(0);
    expect(res.winningOffer).toBeNull();
    expect(res.bestDedicated).toBeNull();
    expect(res.excludedCount).toBeGreaterThan(0);
    expect(res.excludedReason).toContain('2x PCIe TP');
  });

  it('BLOCKING GUARD (Codex): excludes Vast.ai 1-GPU marketplace offers when tpSize > 1 is required', () => {
    const res = calculateBreakEven(
      {
        selfHostedModelSlug: 'deepseek-v3',
        apiModelId: 'together-deepseek-v3',
        dailyTokensM: 200,
        quantization: 'fp8',
      },
      LIVE_PRICES
    );
    const vastMultiGpu = res.evaluations.filter((e) => e.offer.provider === 'vastai' && e.tpSize > 1);
    expect(vastMultiGpu.length).toBe(0);
  });

  it('enforces serverless warm-tail floor, omits fake 0.1M/d break-even, and aligns winningOffer with overallWinner', () => {
    const res = calculateBreakEven(
      {
        selfHostedModelSlug: 'llama-3-3-70b',
        apiModelId: 'openrouter-claude-sonnet-5-5',
        dailyTokensM: 20,
        utilizationPct: 15,
        quantization: 'fp8',
      },
      LIVE_PRICES
    );
    expect(res.bestServerless).not.toBeNull();
    // Serverless must return null for breakEvenDailyTokensM (linear per-sec, not 0.1M/d)
    expect(res.bestServerless!.breakEvenDailyTokensM).toBeNull();
    // Warm-tail floor for 70B FP8 (~69GB) is 40% of active duty cycle -> >= 0.15 * 730.5 * 0.40 = 43.8h/mo
    expect(res.bestServerless!.billedHoursPerMonth).toBeGreaterThanOrEqual(43.8);
    // Spiky 15% utilization: serverless still beats always-on 24/7 dedicated pods
    expect(res.bestServerless!.monthlyCost).toBeLessThan(res.bestDedicated!.monthlyCost);

    if (res.overallWinner === 'serverless') {
      expect(res.winningOffer?.offer.id).toBe(res.bestServerless!.offer.id);
      expect(res.serverlessFlipMarginPct).not.toBeNull();
    } else if (res.overallWinner === 'dedicated') {
      expect(res.winningOffer?.offer.id).toBe(res.bestDedicated!.offer.id);
    } else {
      expect(res.winningOffer).toBeNull();
    }
  });
});

describe('Edge-Case Resilience', () => {
  it('handles 0 tokens/day without NaN, Infinity, or division by zero', () => {
    const res = calculateBreakEven(
      {
        selfHostedModelSlug: 'llama-3-3-70b',
        apiModelId: 'together-llama-3-3-70b',
        dailyTokensM: 0,
        utilizationPct: 40,
        quantization: 'fp8',
      },
      LIVE_PRICES
    );

    expect(res.apiMonthlyCost).toBe(0);
    expect(res.overallWinner).toBe('api');
    expect(res.winningOffer).toBeNull();
    expect(Number.isFinite(res.apiBlendedCostPer1M)).toBe(true);
    for (const ev of res.evaluations) {
      expect(Number.isFinite(ev.monthlyCost)).toBe(true);
      expect(ev.effectiveCostPer1MTokens).toBe(0);
    }
    expect(res.bestServerless?.monthlyCost).toBe(0);
  });

  it('scales multi-GPU replicas cleanly at sustained 24/7 volume (2,500M tokens/day, 80% util) where dedicated wins', () => {
    const res = calculateBreakEven(
      {
        selfHostedModelSlug: 'llama-3-3-70b',
        apiModelId: 'together-llama-3-3-70b',
        dailyTokensM: 2500,
        utilizationPct: 80,
        quantization: 'fp8',
      },
      LIVE_PRICES
    );

    expect(res.bestDedicated).not.toBeNull();
    expect(res.bestDedicated!.replicas).toBeGreaterThan(1);
    expect(res.overallWinner).toBe('dedicated');
    expect(res.winningOffer?.offer.id).toBe(res.bestDedicated!.offer.id);
    expect(res.bestDedicated!.monthlySavingsVsApi).toBeGreaterThan(0);
  });

  it('honestly flags neverBreaksEven when ultra-cheap Flash API beats expensive GPU cluster', () => {
    const flashApi = LIVE_PRICES.api_models.find((m) => m.id === 'openrouter-deepseek-v4-flash');
    const b200Secure = LIVE_PRICES.gpu_offers.find((o) => o.id === 'runpod-secure-b200');
    expect(flashApi).toBeDefined();
    expect(b200Secure).toBeDefined();

    const apiCalc = computeApiMonthlyCost(100, 0.75, 0.5, flashApi!);
    const be = solveBreakEvenDailyTokensM(
      apiCalc.blendedPer1M,
      0.75,
      20,
      false,
      b200Secure!,
      8,
      1800,
      8000
    );
    expect(be).toBeNull();
  });

  it('strictly increases break-even volume when prompt cache hit rate rises on cache-enabled APIs', () => {
    const noCache = calculateBreakEven(
      {
        selfHostedModelSlug: 'llama-3-3-70b',
        apiModelId: 'openrouter-claude-sonnet-5-5',
        dailyTokensM: 40,
        cacheHitRate: 0,
        quantization: 'fp8',
      },
      LIVE_PRICES
    );
    const highCache = calculateBreakEven(
      {
        selfHostedModelSlug: 'llama-3-3-70b',
        apiModelId: 'openrouter-claude-sonnet-5-5',
        dailyTokensM: 40,
        cacheHitRate: 0.8,
        quantization: 'fp8',
      },
      LIVE_PRICES
    );

    expect(highCache.apiMonthlyCost).toBeLessThan(noCache.apiMonthlyCost);
    expect(highCache.bestDedicated!.breakEvenDailyTokensM!).toBeGreaterThan(
      noCache.bestDedicated!.breakEvenDailyTokensM!
    );
  });

  it('surfaces explicit Ampere non-native FP8 warning and BF16-dequantized VRAM (4x A100, not 2x) on A100 80GB', () => {
    const res = calculateBreakEven(
      {
        selfHostedModelSlug: 'llama-3-3-70b',
        apiModelId: 'together-llama-3-3-70b',
        dailyTokensM: 80,
        quantization: 'fp8',
        preferredGpuSlug: 'a100-80gb',
      },
      LIVE_PRICES
    );
    expect(res.evaluations.length).toBeGreaterThan(0);
    expect(res.evaluations[0].warning).toContain('No native FP8');
    // A100 lacks native FP8 Tensor Cores; dequantized BF16 weights + FP16 KV (~171 GB) exceed 2x A100 (144 GB usable) -> requires 4x
    expect(res.evaluations[0].tpSize).toBe(4);
  });

  it('models AMD MI300X 192GB with honest 0.85x ROCm warning and fits 123B FP8 on 1 GPU', () => {
    const res = calculateBreakEven(
      {
        selfHostedModelSlug: 'mistral-large-4',
        apiModelId: 'openrouter-mistral-large-4',
        dailyTokensM: 80,
        quantization: 'fp8',
        preferredGpuSlug: 'mi300x',
      },
      LIVE_PRICES
    );
    expect(res.evaluations.length).toBeGreaterThanOrEqual(2);
    const runpodMi300x = res.evaluations.find((e) => e.offer.provider === 'runpod');
    expect(runpodMi300x).toBeDefined();
    expect(runpodMi300x!.tpSize).toBe(1);
    expect(runpodMi300x!.warning).toContain('ROCm');
  });

  it('evaluates all 4 real-world 2027 workload presets cleanly without NaN or broken invariants', () => {
    expect(WORKLOAD_PRESETS.length).toBe(4);
    const ids = WORKLOAD_PRESETS.map((p) => p.id);
    expect(ids).toEqual([
      'coding-agents-team',
      'rag-support-bot',
      'batch-extraction-ocr',
      'realtime-voice-chat',
    ]);
    for (const preset of WORKLOAD_PRESETS) {
      const res = calculateBreakEven(
        {
          dailyTokensM: preset.dailyTokensM,
          inputRatio: preset.inputRatio,
          cacheHitRate: preset.cacheHitRate,
          avgContextTokens: preset.avgContextTokens,
          peakConcurrency: preset.peakConcurrency,
          utilizationPct: preset.utilizationPct,
        },
        LIVE_PRICES
      );
      expect(Number.isFinite(res.apiMonthlyCost)).toBe(true);
      expect(res.evaluations.length).toBeGreaterThan(5);
      expect(res.vram.totalRequiredGb).toBeGreaterThan(50);
    }
  });

  it('CODEX REGRESSION: serverless peak replicas include 1.15x overhead and never discard required compute hours at 153M tok/day 100% duty', () => {
    const res = calculateBreakEven(
      {
        selfHostedModelSlug: 'llama-3-3-70b',
        apiModelId: 'together-llama-3-3-70b',
        dailyTokensM: 153,
        utilizationPct: 100,
        quantization: 'fp8',
        preferredGpuSlug: 'h200-sxm',
      },
      LIVE_PRICES
    );
    const modalH200 = res.evaluations.find((e) => e.offer.id === 'modal-h200-sxm');
    expect(modalH200).toBeDefined();
    expect(modalH200!.replicas).toBe(2);
    expect(modalH200!.billedHoursPerMonth).toBeGreaterThanOrEqual(835.4);
  });

  it('CODEX REGRESSION: explicit kvPrecision fp16 doubles KV cache VRAM AND slows decode throughput consistently', () => {
    const llama = getSelfHostedModel('llama-3-3-70b');
    const vramFp8Kv = computeVramBreakdown(llama, 'fp8', 8192, 16, 'fp8');
    const vramFp16Kv = computeVramBreakdown(llama, 'fp8', 8192, 16, 'fp16');
    expect(vramFp16Kv.kvCacheGb).toBeCloseTo(vramFp8Kv.kvCacheGb * 2, 1);

    const perfFp8Kv = computeReplicaThroughput(llama, GPU_SPECS['h200-sxm'], 'fp8', 1, 16, 8192, 'fp8');
    const perfFp16Kv = computeReplicaThroughput(llama, GPU_SPECS['h200-sxm'], 'fp8', 1, 16, 8192, 'fp16');
    expect(perfFp16Kv.outputTokSec).toBeLessThan(perfFp8Kv.outputTokSec);

    const calcFp16 = calculateBreakEven(
      {
        selfHostedModelSlug: 'llama-3-3-70b',
        quantization: 'fp8',
        kvPrecision: 'fp16',
        avgContextTokens: 8192,
        peakConcurrency: 16,
      },
      LIVE_PRICES
    );
    expect(calcFp16.vram.kvCacheGb).toBeGreaterThan(39);
    expect(calcFp16.vllmVerifyCommand).not.toContain('--kv-cache-dtype fp8');
  });

  it('AUDIT REGRESSION: /vram-calculator FP8 matrix ranks 1x MI300X strictly on row #1 (never 2x A100 above Cheapest Fit)', () => {
    const llama = getSelfHostedModel('llama-3-3-70b');
    const matrix = computeVramGpuMatrix(llama, 'fp8', 8192, 16, 'auto', LIVE_PRICES.gpu_offers);
    const bestFit = matrix.find((g) => !g.blockedByTp && g.cheapest);

    expect(matrix[0].spec.slug).toBe('mi300x');
    expect(matrix[0].tpSize).toBe(1);
    expect(bestFit?.spec.slug).toBe(matrix[0].spec.slug);

    const a100Row = matrix.find((g) => g.spec.slug === 'a100-80gb');
    expect(a100Row).toBeDefined();
    expect(a100Row!.dequantizedToBf16).toBe(true);
    expect(a100Row!.tpSize).toBe(4);
    expect(a100Row!.requiredVramGb).toBeGreaterThan(180);
    expect(matrix.findIndex((g) => g.spec.slug === 'a100-80gb')).toBeGreaterThan(0);
  });

  it('generates deterministic Docker Compose (CUDA & ROCm) and SkyPilot YAML with gpubreakeven.dev attribution', () => {
    const llama = getSelfHostedModel('llama-3-3-70b');
    const rocmCompose = buildDockerComposeYaml({
      model: llama,
      gpuSpec: GPU_SPECS['mi300x'],
      tpSize: 1,
      maxModelLen: 8192,
      quantization: 'fp8',
      kvPrecision: 'auto',
      providerName: 'RunPod',
      hourlyRatePerGpu: 2.39,
    });
    expect(rocmCompose).toContain('# Generated via https://gpubreakeven.dev');
    expect(rocmCompose).toContain('rocm/vllm:latest');
    expect(rocmCompose).toContain('/dev/kfd:/dev/kfd');
    expect(rocmCompose).toContain('--quantization');

    const cudaCompose = buildDockerComposeYaml({
      model: llama,
      gpuSpec: GPU_SPECS['h200-sxm'],
      tpSize: 2,
      maxModelLen: 8192,
      quantization: 'fp8',
    });
    expect(cudaCompose).toContain('vllm/vllm-openai:latest');
    expect(cudaCompose).toContain('driver: nvidia');
    expect(cudaCompose).toContain('count: 2');

    const skyYaml = buildSkyPilotYaml({
      model: llama,
      gpuSpec: GPU_SPECS['mi300x'],
      tpSize: 1,
      maxModelLen: 8192,
      quantization: 'fp8',
      providerName: 'RunPod',
      hourlyRatePerGpu: 2.39,
    });
    expect(skyYaml).toContain('# Generated via https://gpubreakeven.dev');
    expect(skyYaml).toContain('cloud: runpod');
    expect(skyYaml).toContain('accelerators: MI300X:1');
    expect(skyYaml).toContain('vllm serve ');
  });

  it('populates secondary active-partner 1h test pod when cheapest dedicated host is non-affiliated (e.g. Lambda)', () => {
    // Qwen 3 32B FP8 fits on 1x H100 SXM (tpSize=1), so Lambda 1-GPU offer (non-affiliated) triggers verifyPartnerOffer
    const customPrices = {
      ...LIVE_PRICES,
      gpu_offers: LIVE_PRICES.gpu_offers.map((o) =>
        o.provider === 'lambda' && o.gpu_slug === 'h100-sxm'
          ? { ...o, price_per_hour: 1.05 }
          : o
      ),
    };
    const res = calculateBreakEven(
      {
        selfHostedModelSlug: 'qwen-3-32b',
        apiModelId: 'openrouter-qwen-3-32b',
        dailyTokensM: 120,
        utilizationPct: 80,
        quantization: 'fp8',
        preferredGpuSlug: 'h100-sxm',
      },
      customPrices
    );
    expect(res.verifyTestOffer?.offer.provider).toBe('lambda');
    expect(res.verifyPartnerOffer).not.toBeNull();
    expect(['runpod', 'digitalocean', 'vastai']).toContain(res.verifyPartnerOffer!.offer.provider);

    // When cheapest dedicated IS already an active partner (MI300X on RunPod), verifyPartnerOffer stays null (no duplicate button)
    const runpodFirst = calculateBreakEven(
      {
        selfHostedModelSlug: 'llama-3-3-70b',
        apiModelId: 'together-llama-3-3-70b',
        dailyTokensM: 250,
        utilizationPct: 90,
        quantization: 'fp8',
        preferredGpuSlug: 'mi300x',
      },
      LIVE_PRICES
    );
    expect(runpodFirst.verifyTestOffer?.offer.provider).toBe('runpod');
    expect(runpodFirst.verifyPartnerOffer).toBeNull();
  });

  it('computes 4-scenario FinOps stress-test suite with accurate shock behavior and annualized savings', () => {
    const suite = computeStressTestSuite(
      {
        selfHostedModelSlug: 'llama-3-3-70b',
        apiModelId: 'openrouter-claude-sonnet-5-5',
        dailyTokensM: 80,
        utilizationPct: 80,
        cacheHitRate: 0.6,
        inputRatio: 0.75,
        quantization: 'fp8',
        avgContextTokens: 8192,
        peakConcurrency: 16,
        autoStopOffHours: false,
      },
      LIVE_PRICES
    );
    expect(suite.scenarios.length).toBe(4);
    expect(suite.scenarios.map((s) => s.id)).toEqual(['baseline', 'traffic_2x', 'cache_half', 'burst_8h']);
    expect(suite.totalScenarios).toBe(3);
    expect(suite.robustnessCount).toBeGreaterThanOrEqual(0);
    expect(suite.robustnessCount).toBeLessThanOrEqual(3);

    const base = suite.scenarios[0];
    const t2x = suite.scenarios[1];
    const cacheHalf = suite.scenarios[2];
    const burst = suite.scenarios[3];

    // Traffic 2x doubles API spend
    expect(t2x.apiMonthlyCost).toBeCloseTo(base.apiMonthlyCost * 2, 0);
    // Halving cache hit on Claude Sonnet strictly raises API spend
    expect(cacheHalf.apiMonthlyCost).toBeGreaterThan(base.apiMonthlyCost);
    // Annualized savings matches 12x baseline monthly savings
    expect(suite.annualizedBaselineSavings).toBe(Math.round(base.monthlySavingsVsApi * 12));
    // Burst scenario tests 33% duty cycle
    expect(burst.inputPatch.utilizationPct).toBe(33);
  });

  it('CODEX DECISIVE TEST: fractional 0.20M tok/day Traffic 2x shock matches direct 0.40M calculation exactly (no Math.round to 0)', () => {
    const lowVolInput = {
      selfHostedModelSlug: 'llama-3-3-70b',
      apiModelId: 'together-llama-3-3-70b',
      dailyTokensM: 0.2,
      utilizationPct: 50,
      cacheHitRate: 0.25,
      inputRatio: 0.75,
      quantization: 'fp8' as const,
      avgContextTokens: 8192,
      peakConcurrency: 8,
      autoStopOffHours: false,
    };
    const suite = computeStressTestSuite(lowVolInput, LIVE_PRICES);
    const t2x = suite.scenarios.find((s) => s.id === 'traffic_2x')!;
    const direct = calculateBreakEven(
      { ...lowVolInput, dailyTokensM: 0.4, peakConcurrency: 16 },
      LIVE_PRICES
    );
    const directCost = direct.winningOffer ? direct.winningOffer.monthlyCost : direct.apiMonthlyCost;

    expect(t2x.overallWinner).toBe(direct.overallWinner);
    expect(Math.abs(t2x.winnerMonthlyCost - directCost)).toBeLessThan(0.01);
    expect(Math.abs(t2x.apiMonthlyCost - direct.apiMonthlyCost)).toBeLessThan(0.01);
    expect(t2x.assumption).toContain('0.4M/d');
  });

  it('keeps totalGpus = replicas * tpSize on 80M/day fleet scenarios while YAML manifests use per-replica tpSize', () => {
    const res = calculateBreakEven(
      {
        selfHostedModelSlug: 'llama-3-3-70b',
        apiModelId: 'together-llama-3-3-70b',
        dailyTokensM: 80,
        utilizationPct: 100,
        quantization: 'fp8',
      },
      LIVE_PRICES
    );
    expect(res.bestDedicated).not.toBeNull();
    expect(res.verifyTestOffer).not.toBeNull();

    const evalRow = res.verifyTestOffer!;
    expect(evalRow.totalGpus).toBe(evalRow.replicas * evalRow.tpSize);

    const compose = buildDockerComposeYaml({
      model: res.model,
      gpuSpec: evalRow.gpuSpec,
      tpSize: evalRow.tpSize,
      maxModelLen: 8192,
      quantization: 'fp8',
    });
    const sky = buildSkyPilotYaml({
      model: res.model,
      gpuSpec: evalRow.gpuSpec,
      tpSize: evalRow.tpSize,
      maxModelLen: 8192,
      quantization: 'fp8',
    });

    expect(compose).toContain(`# Topology: ${evalRow.tpSize}x `);
    expect(compose).toContain(`"--tensor-parallel-size"`);
    expect(compose).toContain(`"${evalRow.tpSize}"`);
    expect(sky).toContain(`--tensor-parallel-size ${evalRow.tpSize}`);
  });
});

export type GpuSlug =
  | 'b200'
  | 'mi300x'
  | 'h200-sxm'
  | 'h100-sxm'
  | 'h100-pcie'
  | 'a100-80gb'
  | 'l40s'
  | 'rtx-5090'
  | 'rtx-4090';

export type ProviderId =
  | 'runpod'
  | 'vastai'
  | 'vultr'
  | 'digitalocean'
  | 'lambda'
  | 'modal';

export type BillingMode = 'dedicated_hourly' | 'serverless_per_sec';
export type SourceType = 'live_api' | 'verified_list';
export type Quantization = 'bf16' | 'fp8' | 'int4';
export type KvPrecision = 'auto' | 'fp16' | 'fp8';

export interface GpuOffer {
  id: string;
  provider: ProviderId;
  provider_name: string;
  tier: string;
  billing_mode: BillingMode;
  gpu_slug: GpuSlug;
  gpu_name: string;
  vram_gb: number;
  price_per_hour: number;
  price_per_second?: number;
  price_p25_per_hour?: number;
  sample_size?: number;
  min_gpus: number;
  max_verified_gpus?: number;
  stock_status?: string;
  is_cached_fallback?: boolean;
  source_type: SourceType;
  source_url: string;
  api_endpoint?: string;
  last_verified_utc: string;
  notes: string;
}

export interface ApiModelPrice {
  id: string;
  openrouter_id?: string;
  model_slug: string;
  provider: string;
  display_name: string;
  category?: 'proprietary' | 'open_weight_api';
  input_per_1m: number;
  output_per_1m: number;
  cached_input_per_1m: number | null;
  context_length: number;
  is_cached_fallback?: boolean;
  source_type: SourceType;
  source_url: string;
  api_endpoint?: string;
  last_verified_utc: string;
}

export interface SourceStatus {
  status: 'ok' | 'fallback_cached' | 'failed';
  mode: SourceType;
  count: number;
  last_success_utc?: string;
  last_verified_utc?: string;
  error?: string;
}

export interface PricesPayload {
  schema_version: string;
  generated_at_utc: string;
  sources: Record<string, SourceStatus>;
  gpu_offers: GpuOffer[];
  api_models: ApiModelPrice[];
}

export interface GpuHardwareSpec {
  slug: GpuSlug;
  name: string;
  shortName: string;
  architecture: string;
  vramGb: number;
  memBandwidthTBs: number;
  fp8Native: boolean;
  fp8Tflops: number;
  bf16Tflops: number;
  interconnect: string;
  maxTpPerNode: number;
  tdpWatts: number;
  isRocm?: boolean;
  bestFor: string;
}

export interface SelfHostedModelSpec {
  slug: string;
  name: string;
  family: string;
  architecture: 'dense' | 'moe';
  totalParamsB: number;
  activeParamsB: number;
  /** For MoE models: total routed experts per MoE layer (E), active top-k per token (k), and non-routed shared params (B). */
  expertsTotal?: number;
  expertsTopK?: number;
  sharedParamsB?: number;
  /** HuggingFace model repo ID for the copy-paste vLLM benchmark verification command. */
  hfRepoId: string;
  /** Exact KV cache size per token in FP16/BF16 (bytes), derived from 2 * layers * kv_heads * head_dim * 2 (or MLA latent dim). */
  kvBytesPerTokenFp16: number;
  kvArchitectureNote: string;
  nativeQuant: Quantization;
  defaultApiBenchmarkId: string;
  defaultApiBenchmarkSlug: string;
  commonCrossTierApiSlugs: string[];
  license: string;
  maxContext: number;
  summary: string;
}

export interface CalculatorInput {
  /** Self-hosted open-weight model slug (e.g. 'llama-3-3-70b', 'deepseek-v3') */
  selfHostedModelSlug: string;
  /** API price entry ID to compare against (from prices.json api_models[].id) */
  apiModelId: string;
  /** Total tokens per day in millions (input + output combined) */
  dailyTokensM: number;
  /** Share of input tokens (0.10 to 0.95). Default 0.75 (3:1 input:output). */
  inputRatio: number;
  /** Prompt cache hit rate on input tokens (0.0 to 0.95). Default 0.30. */
  cacheHitRate: number;
  /** Traffic duty cycle / utilization percentage (10 to 100). 85 = 24/7 steady, 33 = 8h/day business hours, 15 = spiky agentic. */
  utilizationPct: number;
  /** Weight & KV quantization level */
  quantization: Quantization;
  /** Optional explicit KV-cache dtype override ('auto' derives from quantization: FP16 for BF16, FP8 for FP8/INT4) */
  kvPrecision?: KvPrecision;
  /** Average active context length per concurrent request (tokens) */
  avgContextTokens: number;
  /** Peak concurrent active requests */
  peakConcurrency: number;
  /** Whether dedicated GPU instances are auto-stopped during off-hours (only realistic for scheduled batch/internal tools, NOT 24/7 customer APIs). */
  autoStopOffHours: boolean;
  /** Optional monthly DevOps / SRE engineering overhead in USD added to dedicated/self-hosted GPU monthly cost (default 0). */
  opsOverheadMonthlyUsd?: number;
  /** Optional filter to highlight a specific GPU slug */
  preferredGpuSlug?: GpuSlug | 'all';
}

export interface VramBreakdown {
  weightsGb: number;
  kvCacheGb: number;
  runtimeOverheadGb: number;
  totalRequiredGb: number;
}

export interface OfferEvaluation {
  offer: GpuOffer;
  gpuSpec: GpuHardwareSpec;
  tpSize: number;
  replicas: number;
  totalGpus: number;
  effectiveHourlyRate: number;
  billedHoursPerMonth: number;
  monthlyCost: number;
  effectiveCostPer1MTokens: number;
  replicaOutputTokSec: number;
  replicaPrefillTokSec: number;
  maxDailyTokensMPerReplica: number;
  monthlySavingsVsApi: number;
  savingsPctVsApi: number;
  breakEvenDailyTokensM: number | null;
  neverBreaksEven: boolean;
  isBestValue: boolean;
  isBestDedicated: boolean;
  isBestServerless: boolean;
  fitsSingleNode: boolean;
  warning: string | null;
}

export interface ChartPoint {
  dailyTokensM: number;
  apiMonthly: number;
  bestDedicatedMonthly: number | null;
  bestServerlessMonthly: number | null;
}

export interface CalculationResult {
  input: CalculatorInput;
  model: SelfHostedModelSpec;
  apiModel: ApiModelPrice;
  vram: VramBreakdown;
  dailyInputTokensM: number;
  dailyOutputTokensM: number;
  apiMonthlyCost: number;
  apiMonthlyCostNoCache: number;
  apiCacheSavingsMonthly: number;
  apiBlendedCostPer1M: number;
  evaluations: OfferEvaluation[];
  excludedCount: number;
  excludedReason: string | null;
  bestDedicated: OfferEvaluation | null;
  bestServerless: OfferEvaluation | null;
  winningOffer: OfferEvaluation | null;
  overallWinner: 'api' | 'serverless' | 'dedicated';
  isCrossTierComparison: boolean;
  serverlessWarmFloorPct: number;
  serverlessFlipMarginPct: number | null;
  serverlessFlipNextLabel: string | null;
  winnerLabel: string;
  headlineSummary: string;
  subHeadline: string;
  vllmVerifyCommand: string;
  verifyTestOffer: OfferEvaluation | null;
  verifyPartnerOffer: OfferEvaluation | null;
  chartMaxDailyM: number;
  chartPoints: ChartPoint[];
}

export type StressScenarioId = 'baseline' | 'traffic_2x' | 'cache_half' | 'burst_8h';

export interface StressScenarioResult {
  id: StressScenarioId;
  label: string;
  shortLabel: string;
  assumption: string;
  overallWinner: 'api' | 'serverless' | 'dedicated';
  winnerLabel: string;
  winnerMonthlyCost: number;
  apiMonthlyCost: number;
  monthlySavingsVsApi: number;
  savingsPctVsApi: number;
  flippedFromBaseline: boolean;
  inputPatch: Partial<CalculatorInput>;
}

export interface StressTestSuite {
  baselineWinner: 'api' | 'serverless' | 'dedicated';
  robustnessCount: number;
  totalScenarios: number;
  annualizedBaselineSavings: number;
  scenarios: StressScenarioResult[];
}

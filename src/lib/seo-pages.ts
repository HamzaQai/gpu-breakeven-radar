import type { CalculatorInput, GpuSlug, ProviderId } from './types';

export interface GpuPageConfig {
  slug: GpuSlug;
  seoTitle: string;
  seoDescription: string;
  h1: string;
  lead: string;
  defaultCalculator: Partial<CalculatorInput>;
  faq: { q: string; a: string }[];
}

export interface BreakEvenPageConfig {
  slug: string;
  seoTitle: string;
  seoDescription: string;
  h1: string;
  lead: string;
  defaultCalculator: Partial<CalculatorInput>;
  keyTakeaways: string[];
  faq: { q: string; a: string }[];
}

export interface ComparePageConfig {
  slug: string;
  seoTitle: string;
  seoDescription: string;
  h1: string;
  lead: string;
  kind: 'providers' | 'gpus' | 'paradigm';
  leftProvider?: ProviderId;
  rightProvider?: ProviderId;
  leftGpu?: GpuSlug;
  rightGpu?: GpuSlug;
  defaultCalculator: Partial<CalculatorInput>;
  verdictBullets: { title: string; detail: string }[];
  faq: { q: string; a: string }[];
}

export const GPU_PAGES: GpuPageConfig[] = [
  {
    slug: 'h100-sxm',
    seoTitle: 'NVIDIA H100 SXM Cloud Pricing & LLM Break-Even Calculator (2026)',
    seoDescription:
      'Live hourly H100 80GB SXM pricing across RunPod, Vast.ai, Lambda Labs, DigitalOcean, Vultr & Modal. Calculate exact daily token break-even vs. LLM APIs.',
    h1: 'NVIDIA H100 SXM (80GB) Cloud Pricing & Break-Even',
    lead: 'Compare verified H100 SXM5 hourly rates across 6 cloud providers and compute the exact daily token volume where dedicated H100 pods beat pay-per-token LLM APIs.',
    defaultCalculator: {
      selfHostedModelSlug: 'llama-3-3-70b',
      apiModelId: 'together-llama-3-3-70b',
      dailyTokensM: 80,
      quantization: 'fp8',
      preferredGpuSlug: 'h100-sxm',
    },
    faq: [
      {
        q: 'Can a single H100 SXM 80GB serve Llama 3.3 70B in production?',
        a: 'In BF16 (~131 GB weights), Llama 3.3 70B requires at least 2x H100 80GB. In FP8 (~74 GB weights), it fits in 1x H100 only at tiny concurrency/context; production workloads with 16+ concurrent requests typically run 2x H100 SXM (FP8) or 1x H100 SXM (INT4 AWQ) to preserve KV-cache headroom.',
      },
      {
        q: 'Why is H100 SXM faster than H100 PCIe for LLM decoding?',
        a: 'LLM token generation is memory-bandwidth bound. H100 SXM delivers 3.35 TB/s HBM3 bandwidth and 900 GB/s NVLink vs. 2.0 TB/s on H100 PCIe — roughly 1.6x higher single-stream and continuous-batching decode speed.',
      },
    ],
  },
  {
    slug: 'h100-pcie',
    seoTitle: 'NVIDIA H100 PCIe Cloud Pricing & Break-Even Calculator (2026)',
    seoDescription:
      'Live H100 80GB PCIe hourly pricing on RunPod and Lambda Labs. Compare $/token economics against H100 SXM and LLM APIs.',
    h1: 'NVIDIA H100 PCIe (80GB) Cloud Pricing & Break-Even',
    lead: 'Lower hourly entry cost than SXM5 while preserving 80GB VRAM and native FP8 Tensor Cores — ideal when VRAM capacity matters more than peak NVLink throughput.',
    defaultCalculator: {
      selfHostedModelSlug: 'qwen-3-32b',
      apiModelId: 'openrouter-qwen-3-32b',
      dailyTokensM: 60,
      quantization: 'fp8',
      preferredGpuSlug: 'h100-pcie',
    },
    faq: [
      {
        q: 'When should I choose H100 PCIe over H100 SXM?',
        a: 'Choose H100 PCIe for 1-GPU deployments (e.g., 32B FP8 or 70B INT4) at moderate concurrency where RunPod Community ($1.99/hr) cuts your fixed monthly floor by ~26% vs. H100 SXM ($2.69/hr). For multi-GPU tensor parallelism (TP>=2), SXM NVLink wins.',
      },
    ],
  },
  {
    slug: 'h200-sxm',
    seoTitle: 'NVIDIA H200 SXM (141GB) Cloud Pricing & Break-Even Calculator (2026)',
    seoDescription:
      'Live H200 141GB HBM3e hourly rates across RunPod, Vast.ai, DigitalOcean & Modal. See when 1x H200 beats 2x H100 for 70B+ LLM inference.',
    h1: 'NVIDIA H200 SXM (141GB HBM3e) Pricing & Break-Even',
    lead: '141GB HBM3e and 4.8 TB/s memory bandwidth let a single H200 host 70B FP8 models with massive KV cache — eliminating the 2-GPU NVLink tax of H100 80GB.',
    defaultCalculator: {
      selfHostedModelSlug: 'llama-3-3-70b',
      apiModelId: 'together-llama-3-3-70b',
      dailyTokensM: 100,
      quantization: 'fp8',
      avgContextTokens: 8192,
      peakConcurrency: 24,
      preferredGpuSlug: 'h200-sxm',
    },
    faq: [
      {
        q: 'Is 1x H200 cheaper than 2x H100 SXM for Llama 3.3 70B FP8?',
        a: 'Yes, frequently. On RunPod Community Cloud, 1x H200 SXM ($3.59/hr) costs 33% less than 2x H100 SXM ($5.38/hr) while fitting Llama 3.3 70B FP8 (~74 GB weights) plus ~50 GB of KV cache with zero tensor-parallel communication overhead.',
      },
    ],
  },
  {
    slug: 'b200',
    seoTitle: 'NVIDIA B200 Blackwell Cloud Pricing & LLM Break-Even Calculator (2026)',
    seoDescription:
      'Live NVIDIA Blackwell B200 (180GB/192GB) hourly cloud pricing on RunPod, Vast.ai, Lambda Labs, Vultr & Modal with live MoE break-even modeling.',
    h1: 'NVIDIA B200 Blackwell (180GB) Pricing & Break-Even',
    lead: '8.0 TB/s HBM3e bandwidth and 4,500 FP8 TFLOPS make B200 the throughput leader for DeepSeek-V3/R1, Llama 4 Maverick, and high-concurrency enterprise inference.',
    defaultCalculator: {
      selfHostedModelSlug: 'deepseek-r1',
      apiModelId: 'together-deepseek-r1',
      dailyTokensM: 120,
      inputRatio: 0.35,
      quantization: 'fp8',
      utilizationPct: 60,
      preferredGpuSlug: 'b200',
    },
    faq: [
      {
        q: 'When does renting a B200 beat H200 or H100 on cost per million tokens?',
        a: 'B200 carries a higher hourly floor ($5.98–$8.99/hr), so low-volume apps waste idle spend. At high concurrency or massive MoE clusters (DeepSeek-V3/R1, 100M+ tokens/day), B200 8.0 TB/s bandwidth reduces required GPU count and cuts $/1M tokens below Hopper.',
      },
    ],
  },
  {
    slug: 'a100-80gb',
    seoTitle: 'NVIDIA A100 80GB Cloud Pricing & LLM Break-Even Calculator (2026)',
    seoDescription:
      'Live A100 80GB SXM4 & PCIe hourly prices across RunPod, Vast.ai, Lambda Labs, Vultr & Modal. Includes Ampere non-native FP8 caveat.',
    h1: 'NVIDIA A100 80GB Cloud Pricing & Break-Even',
    lead: 'Still the lowest-cost path to 80GB HBM2e VRAM ($1.12–$1.39/hr community), best paired with INT4 AWQ/GPTQ or BF16 rather than Hopper-native FP8.',
    defaultCalculator: {
      selfHostedModelSlug: 'llama-3-3-70b',
      apiModelId: 'together-llama-3-3-70b',
      dailyTokensM: 35,
      quantization: 'int4',
      preferredGpuSlug: 'a100-80gb',
    },
    faq: [
      {
        q: 'Why does the calculator flag FP8 on A100 80GB?',
        a: 'NVIDIA Ampere (A100) lacks native FP8 Tensor Cores. Running FP8 weights on A100 requires dequantization to BF16/FP16 in software (Marlin/W8A16), forfeiting Hopper FP8 compute throughput. Use INT4 AWQ or step up to H100/H200 for native FP8.',
      },
    ],
  },
  {
    slug: 'l40s',
    seoTitle: 'NVIDIA L40S (48GB) Cloud Pricing & LLM Break-Even Calculator (2026)',
    seoDescription:
      'Live L40S 48GB cloud GPU prices across RunPod, Vast.ai, DigitalOcean, Vultr & Modal. Best datacenter GPU for 32B FP8 models.',
    h1: 'NVIDIA L40S (48GB) Cloud Pricing & Break-Even',
    lead: '48GB ECC VRAM with native Ada FP8 Tensor Cores starting under $0.80/hr — the sweet spot for Qwen 3 32B and enterprise models that do not need 80GB HBM.',
    defaultCalculator: {
      selfHostedModelSlug: 'qwen-3-32b',
      apiModelId: 'openrouter-qwen-3-32b',
      dailyTokensM: 60,
      quantization: 'fp8',
      preferredGpuSlug: 'l40s',
    },
    faq: [
      {
        q: 'What LLM sizes run best on a single L40S 48GB?',
        a: 'Models up to ~32B parameters in FP8 (~34 GB weights, leaving ~9 GB for KV cache and CUDA graphs) or 70B models split across 2x L40S in INT4. Avoid 4x+ L40S PCIe for latency-critical decoding due to lower 864 GB/s memory bandwidth.',
      },
    ],
  },
  {
    slug: 'rtx-5090',
    seoTitle: 'NVIDIA RTX 5090 (32GB) Cloud Pricing & LLM Break-Even Calculator (2026)',
    seoDescription:
      'Live RTX 5090 32GB GDDR7 cloud pricing on RunPod and Vast.ai. 1.79 TB/s bandwidth per dollar benchmarked against LLM APIs.',
    h1: 'NVIDIA RTX 5090 (32GB GDDR7) Pricing & Break-Even',
    lead: 'At 1.792 TB/s GDDR7 memory bandwidth and ~$0.59–$0.69/hr on community clouds, RTX 5090 delivers almost A100-class decode speed at half the hourly cost for models <= 32B INT4.',
    defaultCalculator: {
      selfHostedModelSlug: 'qwen-3-32b',
      apiModelId: 'openrouter-qwen-3-32b',
      dailyTokensM: 50,
      quantization: 'int4',
      preferredGpuSlug: 'rtx-5090',
    },
    faq: [
      {
        q: 'Can RTX 5090 32GB run Qwen 3 32B without multi-GPU splitting?',
        a: 'Yes in INT4 (AWQ/GPTQ ~19 GB weights, leaving ~9.8 GB usable VRAM for KV cache). In FP8 (~34 GB weights), 32B overflows a single 32GB card and requires 2x RTX 5090 or 1x L40S 48GB.',
      },
    ],
  },
  {
    slug: 'rtx-4090',
    seoTitle: 'NVIDIA RTX 4090 (24GB) Cloud Pricing & LLM Break-Even Calculator (2026)',
    seoDescription:
      'Live RTX 4090 24GB cloud GPU rates on RunPod and Vast.ai. Compute exact token break-even for 8B–32B self-hosted inference.',
    h1: 'NVIDIA RTX 4090 (24GB) Cloud Pricing & Break-Even',
    lead: 'Ultra-low $0.34/hr community cloud floor with 1.0 TB/s GDDR6X bandwidth. Unbeatable entry point for INT4 quantized 8B–32B workloads and dev/staging clusters.',
    defaultCalculator: {
      selfHostedModelSlug: 'qwen-3-32b',
      apiModelId: 'openrouter-qwen-3-32b',
      dailyTokensM: 50,
      quantization: 'int4',
      preferredGpuSlug: 'rtx-4090',
    },
    faq: [
      {
        q: 'Is RTX 4090 suitable for production customer-facing APIs?',
        a: 'Consumer RTX 4090 pods typically run on Community/Marketplace hosts without enterprise datacenter SLAs. For mission-critical production SLAs, pair RunPod Secure Cloud (L40S / H100) or multi-host failover.',
      },
    ],
  },
];

export const BREAKEVEN_PAGES: BreakEvenPageConfig[] = [
  {
    slug: 'llama-3-3-70b',
    seoTitle: 'Llama 3.3 70B Self-Hosted GPU vs. API Break-Even Calculator (2026)',
    seoDescription:
      'Exact break-even calculator for Llama 3.3 70B Instruct: compare Together AI, Fireworks, Groq & OpenRouter API spend against RunPod, Vast.ai, Modal & Lambda GPUs.',
    h1: 'Llama 3.3 70B: API vs. Dedicated GPU Break-Even',
    lead: 'Calculate the exact daily token volume where self-hosting Llama 3.3 70B on H200, H100, or A100 beats Together AI, Fireworks, Groq, or proprietary APIs.',
    defaultCalculator: {
      selfHostedModelSlug: 'llama-3-3-70b',
      apiModelId: 'together-llama-3-3-70b',
      dailyTokensM: 60,
      inputRatio: 0.75,
      cacheHitRate: 0.25,
      utilizationPct: 45,
      quantization: 'fp8',
    },
    keyTakeaways: [
      '70.6B weights consume ~74 GB in FP8 (~41 GB in INT4 AWQ) plus 160 KB/token FP8 KV cache.',
      '1x H200 SXM (141GB) often undercuts 2x H100 SXM (160GB) by ~30% while eliminating TP all-reduce latency.',
      'Against Together AI ($1.04/$1.04), dedicated GPU pods break even around mid-tens of millions of tokens/day; against Claude Sonnet / GPT-6.2 Sol, break-even drops below 15M tokens/day.',
    ],
    faq: [
      {
        q: 'How much VRAM does Llama 3.3 70B actually need with vLLM KV cache?',
        a: 'With 80 layers and 8 GQA KV heads (128 dim), Llama 3.3 70B uses 320 KB/token in FP16 KV cache (160 KB/token in FP8). At 16 concurrent 4K-context requests, KV cache adds ~10.5 GB in FP8 on top of ~74 GB weights + ~12% CUDA overhead (~96 GB total).',
      },
    ],
  },
  {
    slug: 'deepseek-v3',
    seoTitle: 'DeepSeek-V3 (671B MoE) Self-Hosted vs. API Break-Even Calculator (2026)',
    seoDescription:
      'Should you self-host DeepSeek-V3 671B on 8x H200/B200 or pay per token? Live break-even calculator modeling MLA KV cache, prompt caching, and utilization.',
    h1: 'DeepSeek-V3 (671B MoE): Self-Host vs. API Break-Even',
    lead: 'DeepSeek-V3 uses Multi-head Latent Attention (MLA) to shrink KV cache ~15x, yet still requires ~700+ GB VRAM for FP8 weights — meaning break-even against cheap DeepSeek APIs requires massive sustained scale.',
    defaultCalculator: {
      selfHostedModelSlug: 'deepseek-v3',
      apiModelId: 'together-deepseek-v3',
      dailyTokensM: 250,
      inputRatio: 0.75,
      cacheHitRate: 0.4,
      utilizationPct: 70,
      quantization: 'fp8',
    },
    keyTakeaways: [
      '671B total parameters require ~704 GB VRAM in FP8 -> minimum 8x H200 (1,128 GB) or 8x B200 (1,440 GB) single node.',
      'Because only 37B parameters are active per token, an 8x H200 node sustains huge decode throughput once loaded.',
      'Against direct/OpenRouter DeepSeek pricing (~$0.25/$0.95), you need enormous volume (often 300M+ tok/day) to beat API; against US-hosted Together/Fireworks ($1.25/$1.25) or strict zero-data-retention compliance, break-even arrives much sooner.',
    ],
    faq: [
      {
        q: 'Why is self-hosting DeepSeek-V3 often more expensive than the official API below 200M tokens/day?',
        a: 'An 8x H200 SXM cluster costs $21,000–$31,000/month 24/7 regardless of idle hours. Unless you need US/EU zero-data-retention hosting or generate hundreds of millions of tokens daily, serverless APIs remain dramatically cheaper.',
      },
    ],
  },
  {
    slug: 'deepseek-r1',
    seoTitle: 'DeepSeek-R1 Reasoning Self-Hosted vs. API Break-Even Calculator (2026)',
    seoDescription:
      'Compare self-hosting DeepSeek-R1 671B on 8x H200/B200 vs. Together AI, Fireworks & OpenRouter reasoning token pricing (1:2 input/output ratio).',
    h1: 'DeepSeek-R1 (671B): Reasoning API vs. Dedicated GPU Break-Even',
    lead: 'Reasoning workloads flip the token ratio (heavy chain-of-thought output tokens priced at $2–$8/1M). Model exact 8x H200 / 8x B200 break-even for output-heavy pipelines.',
    defaultCalculator: {
      selfHostedModelSlug: 'deepseek-r1',
      apiModelId: 'together-deepseek-r1',
      dailyTokensM: 120,
      inputRatio: 0.3,
      cacheHitRate: 0.2,
      utilizationPct: 65,
      quantization: 'fp8',
    },
    keyTakeaways: [
      'Reasoning chains generate 2x–4x more output tokens than input tokens, making API output pricing ($7–$8/1M on US clouds) the dominant bill driver.',
      'On US-hosted compliant infrastructure (Together/Fireworks $3/$7-$8), an 8x H200 RunPod cluster can break even well below 150M tokens/day.',
    ],
    faq: [
      {
        q: 'How does output-to-input ratio affect DeepSeek-R1 break-even?',
        a: 'Because API providers charge 2x–5x more per output token than input token, switching from 75% input (chat) to 30% input (reasoning CoT) slashes your break-even daily token threshold by more than half.',
      },
    ],
  },
  {
    slug: 'deepseek-v4-flash',
    seoTitle: 'DeepSeek V4.1 Flash API vs. Self-Hosted GPU Break-Even (2026)',
    seoDescription:
      'Can any dedicated cloud GPU beat DeepSeek V4.1 Flash ($0.14/$0.42 per 1M tokens)? Run the honest break-even math with utilization & cache hits.',
    h1: 'DeepSeek V4.1 Flash API vs. Self-Hosted GPU Math',
    lead: 'An honesty test for self-hosting: when an API charges $0.14 input / $0.42 output (and $0.0042 cached), can renting dedicated GPUs actually save money?',
    defaultCalculator: {
      selfHostedModelSlug: 'qwen-3-32b',
      apiModelId: 'openrouter-deepseek-v4-flash',
      dailyTokensM: 80,
      inputRatio: 0.75,
      cacheHitRate: 0.5,
      utilizationPct: 50,
      quantization: 'fp8',
    },
    keyTakeaways: [
      'At ~$0.17/1M blended (with 50% prompt cache hits), DeepSeek V4.1 Flash is near the physical marginal compute floor.',
      'Only compact 32B INT4/FP8 models running at high 24/7 utilization on low-cost cards (RTX 5090 / L40S) or zero-data-retention requirements justify self-hosting against Flash-tier APIs.',
    ],
    faq: [
      {
        q: 'Why would a team self-host if DeepSeek V4.1 Flash API is cheaper?',
        a: 'Three non-price reasons: strict EU/US data residency (GDPR/HIPAA/SOC2), deterministic custom LoRA fine-tunes, or guaranteed P99 latency without upstream provider rate limits.',
      },
    ],
  },
  {
    slug: 'qwen-2-5-72b',
    seoTitle: 'Qwen 2.5 72B Self-Hosted GPU vs. API Break-Even Calculator (2026)',
    seoDescription:
      'Live break-even analysis for Qwen 2.5 72B Instruct on H200, H100 & A100 vs. Together AI, Fireworks & OpenRouter APIs.',
    h1: 'Qwen 2.5 72B: API vs. Dedicated GPU Break-Even',
    lead: 'Evaluate exact monthly spend for Qwen 2.5 72B Instruct across 6 GPU clouds vs. serverless inference APIs.',
    defaultCalculator: {
      selfHostedModelSlug: 'qwen-2-5-72b',
      apiModelId: 'together-qwen-2-5-72b',
      dailyTokensM: 55,
      inputRatio: 0.75,
      cacheHitRate: 0.2,
      utilizationPct: 50,
      quantization: 'fp8',
    },
    keyTakeaways: [
      '72.7B parameters require ~76 GB in FP8 (1x H200 or 2x H100 SXM) or ~42 GB in INT4 (1x H100/A100 80GB).',
      'Against Together AI ($1.20/$1.20), 1x H200 SXM Community breaks even quickly under steady production traffic.',
    ],
    faq: [
      {
        q: 'Does Qwen 2.5 72B fit on a single 80GB H100?',
        a: 'In INT4 (AWQ), yes (~42 GB weights, ~30 GB free for KV cache). In FP8 (~76 GB weights), 80GB leaves virtually zero room for KV cache and CUDA graphs, so use 1x H200 (141GB) or 2x H100.',
      },
    ],
  },
  {
    slug: 'qwen-3-32b',
    seoTitle: 'Qwen 3 32B Self-Hosted GPU vs. API Break-Even Calculator (2026)',
    seoDescription:
      'Single-GPU Apache 2.0 inference math: Qwen 3 32B on L40S, RTX 5090, RTX 4090 & H100 vs. API pricing.',
    h1: 'Qwen 3 32B Dense: Single-GPU Break-Even Calculator',
    lead: 'Apache 2.0 32B models unlock sub-$600/mo dedicated single-GPU hosting on L40S and RTX 5090 — slashing break-even thresholds for mid-sized SaaS apps.',
    defaultCalculator: {
      selfHostedModelSlug: 'qwen-3-32b',
      apiModelId: 'openrouter-claude-sonnet-5-5',
      dailyTokensM: 15,
      inputRatio: 0.75,
      cacheHitRate: 0.3,
      utilizationPct: 40,
      quantization: 'fp8',
    },
    keyTakeaways: [
      '32.8B parameters require ~35 GB in FP8 (1x L40S 48GB) or ~19 GB in INT4 (1x RTX 4090 24GB or 1x RTX 5090 32GB).',
      'Replacing mid-tier proprietary APIs ($2/$10) with fine-tuned Qwen 3 32B on 1x L40S breaks even below 6M tokens/day.',
    ],
    faq: [
      {
        q: 'Which GPU gives the lowest monthly cost for Qwen 3 32B?',
        a: 'For INT4 community hosting, 1x RTX 4090 ($0.34/hr = ~$260/mo) or RTX 5090 ($0.69/hr = ~$516/mo). For FP8 datacenter reliability, 1x L40S ($0.79–$1.09/hr on RunPod).',
      },
    ],
  },
  {
    slug: 'qwen-3-235b',
    seoTitle: 'Qwen 3 235B-A22B MoE Self-Hosted vs. API Break-Even (2026)',
    seoDescription:
      'Calculate exact GPU count (2x H200 / 4x H100) and token break-even for Qwen 3 235B-A22B Apache 2.0 MoE.',
    h1: 'Qwen 3 235B-A22B (MoE): Dedicated GPU Break-Even',
    lead: '235B total parameters with only 22B active per token: frontier-class Apache 2.0 quality with 22B-class decode latency once you clear the ~246 GB FP8 VRAM floor.',
    defaultCalculator: {
      selfHostedModelSlug: 'qwen-3-235b',
      apiModelId: 'openrouter-claude-sonnet-5-5',
      dailyTokensM: 80,
      inputRatio: 0.75,
      cacheHitRate: 0.35,
      utilizationPct: 55,
      quantization: 'fp8',
    },
    keyTakeaways: [
      '235B weights in FP8 (~246 GB) fit cleanly on 2x H200 SXM (282 GB) or 4x H100 SXM (320 GB).',
      'With only 22B active params/token, 2x H200 delivers massive continuous-batching throughput.',
    ],
    faq: [
      {
        q: 'How many GPUs are required to run Qwen 3 235B-A22B?',
        a: 'In FP8: 2x B200 (360GB), 2x H200 (282GB), or 4x H100/A100 80GB (320GB). In INT4 (~136 GB weights): 2x H100 or even 1x B200 (180GB).',
      },
    ],
  },
  {
    slug: 'llama-4-maverick',
    seoTitle: 'Llama 4 Maverick (400B MoE) GPU vs. API Break-Even Calculator (2026)',
    seoDescription:
      'VRAM, KV-cache, and hourly cloud GPU break-even math for Llama 4 Maverick (400B total / 17B active MoE).',
    h1: 'Llama 4 Maverick (400B MoE): API vs. Dedicated GPU',
    lead: '128 experts with 17B active parameters deliver high throughput per GPU — calculate whether 4x H200 or 4x H100 INT4 beats serverless Maverick APIs.',
    defaultCalculator: {
      selfHostedModelSlug: 'llama-4-maverick',
      apiModelId: 'openrouter-llama-4-maverick',
      dailyTokensM: 180,
      inputRatio: 0.75,
      cacheHitRate: 0.3,
      utilizationPct: 65,
      quantization: 'fp8',
    },
    keyTakeaways: [
      '400B FP8 weights (~420 GB) require 4x H200 (564 GB) or 4x B200 (720 GB) or 8x H100 (640 GB).',
      'INT4 quantization (~232 GB) halves the hardware floor to 2x H200 or 4x H100.',
    ],
    faq: [
      {
        q: 'Can Llama 4 Maverick fit on a single 8x H100 node?',
        a: 'Yes. 8x H100 80GB provides 640 GB total VRAM (~576 GB usable at 90%), comfortably fitting 400B FP8 weights (~420 GB) with over 100 GB left for KV cache.',
      },
    ],
  },
  {
    slug: 'llama-4-scout',
    seoTitle: 'Llama 4 Scout (109B MoE) GPU vs. API Break-Even Calculator (2026)',
    seoDescription:
      'Single-H200 / single-H100 INT4 break-even analysis for Llama 4 Scout (109B total / 17B active MoE).',
    h1: 'Llama 4 Scout (109B MoE): Single-GPU Break-Even',
    lead: 'Purpose-built by Meta to fit on 1x H200 (FP8) or 1x H100 (INT4) with 17B-active decode speeds and massive context capacity.',
    defaultCalculator: {
      selfHostedModelSlug: 'llama-4-scout',
      apiModelId: 'openrouter-gemini-3-6-flash',
      dailyTokensM: 60,
      inputRatio: 0.85,
      cacheHitRate: 0.4,
      utilizationPct: 50,
      quantization: 'int4',
    },
    keyTakeaways: [
      '109B INT4 weights (~63 GB) fit on a single 80GB H100 or A100; FP8 (~114 GB) fits on a single 141GB H200.',
      'Only 17B parameters activate per token, driving ultra-high tokens/sec per dollar.',
    ],
    faq: [
      {
        q: 'Does Llama 4 Scout run on 1x H100 80GB?',
        a: 'Yes in INT4 (~63 GB weights). In FP8 (~114 GB weights), you need 1x H200 (141GB) or 2x H100 80GB.',
      },
    ],
  },
  {
    slug: 'mistral-large-4',
    seoTitle: 'Mistral Large 4 Self-Hosted GPU vs. API Break-Even Calculator (2026)',
    seoDescription:
      'Calculate the exact daily token break-even for self-hosting Mistral Large 4 on H100/H200/B200 vs. Mistral API.',
    h1: 'Mistral Large 4: API vs. Self-Hosted GPU Break-Even',
    lead: 'European enterprise sovereign AI math: compare Mistral Large 4 API ($0.70/$2.10) against dedicated 2x H100 or 1x B200 clusters.',
    defaultCalculator: {
      selfHostedModelSlug: 'mistral-large-4',
      apiModelId: 'openrouter-mistral-large-4',
      dailyTokensM: 90,
      inputRatio: 0.75,
      cacheHitRate: 0.3,
      utilizationPct: 55,
      quantization: 'fp8',
    },
    keyTakeaways: [
      '123B FP8 weights (~129 GB) fit on 1x B200 (180GB) or 2x H100 SXM (160GB).',
      'Prompt caching (10x cheaper cached input) significantly raises the break-even threshold for RAG apps.',
    ],
    faq: [
      {
        q: 'What is the cheapest cloud GPU setup for Mistral Large 4?',
        a: 'In INT4 (~71 GB weights), 1x H200 SXM or 2x A100 80GB; in FP8 (~129 GB), 2x H100 SXM or 1x B200.',
      },
    ],
  },
  {
    slug: 'claude-sonnet-5-5-vs-self-hosted',
    seoTitle: 'Claude Sonnet 5.5 API vs. Self-Hosted GPU Break-Even (2026)',
    seoDescription:
      'Spending $5k–$50k/mo on Claude Sonnet 5.5 ($2/$10 per 1M)? See the exact daily token threshold where offloading traffic to dedicated GPUs saves 60–80%.',
    h1: 'Claude Sonnet 5.5 API vs. Self-Hosted Open-Weight GPUs',
    lead: 'When your Claude Sonnet 5.5 bill crosses $3,000/month, routing repetitive classification, RAG, or extraction workloads to a fine-tuned 70B/32B model on dedicated GPUs yields massive margin expansion.',
    defaultCalculator: {
      selfHostedModelSlug: 'llama-3-3-70b',
      apiModelId: 'openrouter-claude-sonnet-5-5',
      dailyTokensM: 30,
      inputRatio: 0.7,
      cacheHitRate: 0.4,
      utilizationPct: 45,
      quantization: 'fp8',
    },
    keyTakeaways: [
      'Claude Sonnet 5.5 ($2.00 input / $0.10 cached / $10.00 output) gives 95% savings on prompt cache hits — toggle the cache slider to see how much caching delays self-hosting break-even.',
      'Even with 40% prompt cache hits, 30M tokens/day costs ~$3,500+/mo on API vs. ~$2,600/mo on 1x H200 SXM RunPod.',
    ],
    faq: [
      {
        q: 'How much does Anthropic prompt caching change the break-even point?',
        a: 'Dramatically. With 0% cache hits, a 75% input workload blends to $4.00/1M; with 75% cache hits, it drops to $2.93/1M — pushing the break-even volume up by ~36%. Always check your real cache-hit ratio before migrating.',
      },
    ],
  },
  {
    slug: 'gpt-6-2-sol-vs-self-hosted',
    seoTitle: 'OpenAI GPT-6.2 Sol API vs. Self-Hosted GPU Break-Even (2026)',
    seoDescription:
      'Live migration calculator: compare OpenAI GPT-6.2 Sol ($2/$10 per 1M) spend against self-hosting Llama 3.3 70B or Qwen 3 on RunPod, Vast.ai, or Modal.',
    h1: 'OpenAI GPT-6.2 Sol API vs. Self-Hosted Cloud GPUs',
    lead: 'Quantify exact dollar savings from migrating high-volume OpenAI GPT-6.2 Sol pipelines to dedicated or scale-to-zero cloud GPUs.',
    defaultCalculator: {
      selfHostedModelSlug: 'qwen-2-5-72b',
      apiModelId: 'openrouter-gpt-6-2-sol',
      dailyTokensM: 40,
      inputRatio: 0.75,
      cacheHitRate: 0.35,
      utilizationPct: 50,
      quantization: 'fp8',
    },
    keyTakeaways: [
      'GPT-6.2 Sol ($2.00 in / $0.10 cached / $10.00 out) hits ~$4,250/mo at 40M tokens/day (35% cache hit).',
      'At spiky traffic (15% utilization), Modal scale-to-zero beats both OpenAI API and always-on dedicated GPUs.',
    ],
    faq: [
      {
        q: 'Should I move 100% of OpenAI traffic to self-hosted GPUs?',
        a: 'Rarely on day one. Most profitable AI startups use a router: keep hard frontier reasoning on GPT-6.2 / Claude, and offload 70–85% of repetitive structured/RAG calls to dedicated vLLM GPUs.',
      },
    ],
  },
];

export const COMPARE_PAGES: ComparePageConfig[] = [
  {
    slug: 'runpod-vs-vast-ai',
    seoTitle: 'RunPod vs. Vast.ai (2026): Live GPU Pricing & Reliability Breakdown',
    seoDescription:
      'Head-to-head live hourly GPU pricing comparison between RunPod (Community & Secure Cloud) and Vast.ai verified hosts across H100, H200, B200, A100, L40S & RTX 4090.',
    h1: 'RunPod vs. Vast.ai: Live GPU Cloud Comparison',
    lead: 'Both deliver aggressive hourly GPU pricing, but differ sharply on SLA predictability, network storage, and template ecosystem.',
    kind: 'providers',
    leftProvider: 'runpod',
    rightProvider: 'vastai',
    defaultCalculator: {
      selfHostedModelSlug: 'llama-3-3-70b',
      apiModelId: 'together-llama-3-3-70b',
      dailyTokensM: 80,
      quantization: 'fp8',
    },
    verdictBullets: [
      {
        title: 'Raw Lowest Hourly Floor',
        detail: 'Vast.ai verified marketplace often wins on A100 80GB and RTX 5090/4090 spot/community pricing, though availability fluctuates host-by-host.',
      },
      {
        title: 'Production Reliability & Upgrade Path',
        detail: 'RunPod lets you prototype on Community Cloud ($2.69/hr H100 SXM) and promote to tier-3/4 Secure Cloud ($4.39/hr) with persistent network volumes and serverless endpoints in one platform.',
      },
      {
        title: 'Billing Granularity',
        detail: 'Both bill per second with zero long-term lock-in.',
      },
    ],
    faq: [
      {
        q: 'Which is better for production LLM inference: RunPod or Vast.ai?',
        a: 'RunPod Secure Cloud offers cleaner production SLAs, standardized networking, and built-in vLLM templates. Vast.ai shines for batch inference, fine-tuning, and cost-minimized stateless workers behind your own load balancer.',
      },
    ],
  },
  {
    slug: 'runpod-vs-lambda',
    seoTitle: 'RunPod vs. Lambda Labs (2026): Live H100, B200 & A100 Pricing Comparison',
    seoDescription:
      'Compare live RunPod hourly rates against Lambda Labs on-demand H100, B200 & A100 instances with real break-even math.',
    h1: 'RunPod vs. Lambda Labs: Cloud GPU Comparison',
    lead: 'Flexible single-GPU per-second pods (RunPod) vs. bare-metal AI neocloud clusters with InfiniBand and zero egress (Lambda Labs).',
    kind: 'providers',
    leftProvider: 'runpod',
    rightProvider: 'lambda',
    defaultCalculator: {
      selfHostedModelSlug: 'llama-3-3-70b',
      apiModelId: 'together-llama-3-3-70b',
      dailyTokensM: 90,
      quantization: 'fp8',
    },
    verdictBullets: [
      {
        title: 'Single-GPU Flexibility',
        detail: 'RunPod offers 1x B200, 1x H200, 1x H100 SXM/PCIe, L40S, and RTX 5090/4090 on demand. Lambda Labs focuses heavily on H100 and 8x multi-GPU nodes.',
      },
      {
        title: '8x Multi-GPU Clusters',
        detail: 'Lambda Labs shines on 8x H100/B200 InfiniBand nodes with simple flat pricing and zero data egress fees.',
      },
    ],
    faq: [
      {
        q: 'Is RunPod cheaper than Lambda Labs for 1x H100 SXM?',
        a: 'RunPod Community Cloud ($2.69/hr) is ~37% cheaper than Lambda Labs ($4.29/hr), while RunPod Secure Cloud ($4.39/hr) sits within ~2% of Lambda Labs.',
      },
    ],
  },
  {
    slug: 'runpod-vs-modal',
    seoTitle: 'RunPod vs. Modal (2026): Dedicated 24/7 Pods vs. Scale-to-Zero Serverless',
    seoDescription:
      'Exact utilization crossover between Modal per-second scale-to-zero GPUs and RunPod dedicated pods. Stop overpaying for idle GPUs.',
    h1: 'RunPod vs. Modal: Dedicated Pods vs. Scale-to-Zero GPU',
    lead: 'Modal costs more per active GPU-hour ($4.29/hr H100 vs. $2.69/hr RunPod Community), yet wins by 50%+ whenever your traffic utilization drops below ~45%.',
    kind: 'providers',
    leftProvider: 'runpod',
    rightProvider: 'modal',
    defaultCalculator: {
      selfHostedModelSlug: 'llama-3-3-70b',
      apiModelId: 'together-llama-3-3-70b',
      dailyTokensM: 40,
      utilizationPct: 20,
      quantization: 'fp8',
    },
    verdictBullets: [
      {
        title: 'Low / Spiky Utilization (< 40%)',
        detail: 'Modal scale-to-zero eliminates night & weekend idle burn — you pay strictly for active inference seconds.',
      },
      {
        title: 'Sustained 24/7 Utilization (> 55%)',
        detail: 'RunPod dedicated pods win decisively once your GPUs stay busy more than half the day.',
      },
    ],
    faq: [
      {
        q: 'At what utilization does dedicated RunPod beat Modal serverless?',
        a: 'Roughly when your active compute hours exceed (RunPod $/hr) / (Modal $/hr * 1.15) — typically around 45–55% sustained utilization for H100 SXM Community, or ~75% vs. RunPod Secure Cloud.',
      },
    ],
  },
  {
    slug: 'api-vs-self-hosted-gpu',
    seoTitle: 'LLM API vs. Self-Hosted Cloud GPU: The Complete 2026 Break-Even Guide',
    seoDescription:
      'The 3-zone economics of AI inference in 2026: when to stay on APIs, when to use scale-to-zero serverless GPUs, and when to rent dedicated H100/H200 pods.',
    h1: 'LLM API vs. Self-Hosted Cloud GPU: Exact Break-Even Math',
    lead: 'Forget rules of thumb. Three numbers dictate your optimal AI infrastructure in 2026: daily token volume, traffic duty cycle, and prompt cache hit rate.',
    kind: 'paradigm',
    defaultCalculator: {
      selfHostedModelSlug: 'llama-3-3-70b',
      apiModelId: 'together-llama-3-3-70b',
      dailyTokensM: 80,
      utilizationPct: 45,
      cacheHitRate: 0.25,
      quantization: 'fp8',
    },
    verdictBullets: [
      {
        title: 'Zone 1 — Low Volume (< $1,500/mo API spend)',
        detail: 'Stay on APIs. Engineering ops overhead + idle GPU burn wipe out theoretical per-token savings.',
      },
      {
        title: 'Zone 2 — Spiky / Mid Volume (10%–40% duty cycle)',
        detail: 'Use scale-to-zero serverless GPUs (Modal) or open-weight serverless APIs so you never pay for midnight idle VRAM.',
      },
      {
        title: 'Zone 3 — High Sustained Volume (30M+ tokens/day)',
        detail: 'Dedicated H200/H100/L40S pods on RunPod, Vast.ai, DigitalOcean, or Vultr cut inference bills by 40%–80%.',
      },
    ],
    faq: [
      {
        q: 'What hidden costs should CTOs add to self-hosted GPU math?',
        a: 'Include persistent model weight storage (~$10–$20/mo, already factored into our calculator), redundant failover replicas for 99.9% SLA (2x minimum replicas), and ~2–5 hrs/month of DevOps/vLLM maintenance.',
      },
    ],
  },
  {
    slug: 'h100-vs-h200',
    seoTitle: 'NVIDIA H100 vs. H200 for LLM Inference (2026): Live Cloud Pricing & TCO',
    seoDescription:
      'Compare H100 80GB vs. H200 141GB HBM3e live cloud prices, memory bandwidth (3.35 vs 4.8 TB/s), and 70B FP8 total monthly cost.',
    h1: 'NVIDIA H100 SXM vs. H200 SXM: Inference Cost Duel',
    lead: 'H200 costs ~20–33% more per GPU-hour, but its 141GB VRAM frequently cuts required GPU count in half for 70B–123B models.',
    kind: 'gpus',
    leftGpu: 'h100-sxm',
    rightGpu: 'h200-sxm',
    defaultCalculator: {
      selfHostedModelSlug: 'llama-3-3-70b',
      apiModelId: 'together-llama-3-3-70b',
      dailyTokensM: 90,
      quantization: 'fp8',
    },
    verdictBullets: [
      {
        title: '70B FP8 Models -> H200 Wins',
        detail: '1x H200 (141GB) replaces 2x H100 (160GB), saving ~$1,300/month on RunPod Community while removing TP communication latency.',
      },
      {
        title: '32B FP8 or 70B INT4 -> H100 Wins',
        detail: 'When the model + KV cache fits comfortably inside 72GB usable VRAM, 1x H100 SXM ($2.69/hr) undercuts 1x H200 ($3.59/hr).',
      },
    ],
    faq: [
      {
        q: 'How much faster is H200 than H100 for token decoding?',
        a: 'H200 provides 4.8 TB/s HBM3e bandwidth vs. 3.35 TB/s on H100 SXM (+43% theoretical, typically +25% to +40% real-world decode throughput at larger batch sizes).',
      },
    ],
  },
  {
    slug: 'h100-vs-b200',
    seoTitle: 'NVIDIA H100 vs. B200 Blackwell (2026): Cloud GPU Price & Performance Duel',
    seoDescription:
      'Live hourly rates and throughput-per-dollar comparison between NVIDIA H100 SXM (80GB) and Blackwell B200 (180GB).',
    h1: 'NVIDIA H100 SXM vs. B200 Blackwell: Cost per Million Tokens',
    lead: 'B200 packs 2.25x the VRAM and 2.39x the memory bandwidth of H100 SXM — find out when paying ~2.1x more per hour yields cheaper tokens.',
    kind: 'gpus',
    leftGpu: 'h100-sxm',
    rightGpu: 'b200',
    defaultCalculator: {
      selfHostedModelSlug: 'mistral-large-4',
      apiModelId: 'openrouter-claude-sonnet-5-5',
      dailyTokensM: 80,
      quantization: 'fp8',
    },
    verdictBullets: [
      {
        title: '100B–180B FP8 Models on 1 GPU',
        detail: '1x B200 (180GB) fits models like Mistral Large 4 (123B FP8) on a single chip with 8.0 TB/s bandwidth.',
      },
      {
        title: 'Budget Entry Floor',
        detail: 'H100 SXM remains far cheaper for moderate-traffic apps (< 50M tok/day) that cannot saturate a B200.',
      },
    ],
    faq: [
      {
        q: 'Is B200 worth 2x the hourly price of H100 SXM?',
        a: 'Only if you either (a) avoid multi-GPU splitting thanks to 180GB VRAM, or (b) run high-concurrency workloads that actually utilize B200 8.0 TB/s memory bandwidth.',
      },
    ],
  },
  {
    slug: 'h100-vs-a100-80gb',
    seoTitle: 'NVIDIA H100 vs. A100 80GB (2026): Live Pricing & FP8 vs. INT4 Math',
    seoDescription:
      'Compare H100 80GB and A100 80GB cloud pricing across RunPod, Vast.ai, Lambda, Vultr & Modal. See why FP8 favors H100 while INT4 favors A100.',
    h1: 'NVIDIA H100 vs. A100 80GB: Which 80GB GPU Wins?',
    lead: 'Both offer 80GB VRAM, yet A100 rents for half the hourly price ($1.12–$1.39/hr) while H100 delivers 2.5x–3.5x faster FP8 inference.',
    kind: 'gpus',
    leftGpu: 'h100-sxm',
    rightGpu: 'a100-80gb',
    defaultCalculator: {
      selfHostedModelSlug: 'llama-3-3-70b',
      apiModelId: 'together-llama-3-3-70b',
      dailyTokensM: 40,
      quantization: 'int4',
    },
    verdictBullets: [
      {
        title: 'Low-Volume 70B INT4 -> A100 80GB Wins',
        detail: 'If 1 replica easily handles your peak traffic, 1x A100 80GB ($1.19–$1.39/hr) halves your monthly fixed floor.',
      },
      {
        title: 'High Concurrency & Native FP8 -> H100 SXM Wins',
        detail: 'H100 native FP8 Tensor Cores + 3.35 TB/s HBM3 produce 2.5x+ more tokens per GPU before requiring replica #2.',
      },
    ],
    faq: [
      {
        q: 'Should I run FP8 models on an A100 80GB?',
        a: 'No — A100 lacks native FP8 hardware support. Use INT4 (AWQ/GPTQ) on A100 or rent H100/L40S/H200 for native FP8.',
      },
    ],
  },
  {
    slug: 'l40s-vs-rtx-4090',
    seoTitle: 'NVIDIA L40S (48GB) vs. RTX 4090 (24GB) Cloud GPU Pricing (2026)',
    seoDescription:
      'Compare datacenter L40S 48GB against consumer RTX 4090 24GB for 8B–32B LLM inference across RunPod, Vast.ai, DigitalOcean & Vultr.',
    h1: 'NVIDIA L40S (48GB) vs. RTX 4090 (24GB): Sub-$1/hr GPU Duel',
    lead: 'Both use NVIDIA Ada Lovelace silicon with native FP8 — L40S doubles VRAM to 48GB ECC for enterprise reliability, while RTX 4090 wins on raw bandwidth per dollar.',
    kind: 'gpus',
    leftGpu: 'l40s',
    rightGpu: 'rtx-4090',
    defaultCalculator: {
      selfHostedModelSlug: 'qwen-3-32b',
      apiModelId: 'openrouter-claude-haiku-5-5',
      dailyTokensM: 25,
      quantization: 'fp8',
    },
    verdictBullets: [
      {
        title: '32B FP8 on 1 Card -> L40S Wins',
        detail: '48GB VRAM fits 32B FP8 cleanly on a single datacenter card ($0.79/hr RunPod Community, $1.09/hr Secure).',
      },
      {
        title: '32B INT4 / Small Models -> RTX 4090 Wins',
        detail: 'At $0.34/hr community cloud and 1,008 GB/s bandwidth (faster than L40S 864 GB/s!), RTX 4090 wins on budget INT4 workloads.',
      },
    ],
    faq: [
      {
        q: 'Why is RTX 4090 memory bandwidth higher than L40S?',
        a: 'RTX 4090 uses faster GDDR6X memory (1,008 GB/s) vs. L40S GDDR6 ECC (864 GB/s). You pay for L40S to get 48GB ECC VRAM and enterprise datacenter hosting compliance.',
      },
    ],
  },
  {
    slug: 'runpod-vs-digitalocean',
    seoTitle: 'RunPod vs. DigitalOcean GPU Droplets (2026): Live Pricing Comparison',
    seoDescription:
      'Compare RunPod Secure & Community Cloud against DigitalOcean HGX H200 ($4.47/hr), H100 ($4.41/hr) & L40S ($1.57/hr) GPU Droplets.',
    h1: 'RunPod vs. DigitalOcean GPU Droplets: Pricing & Break-Even',
    lead: 'DigitalOcean revised GPU Droplet pricing makes HGX H200 ($4.47/hr) cheaper than RunPod Secure Cloud ($5.29/hr) while keeping familiar VPC/Droplet ops.',
    kind: 'providers',
    leftProvider: 'runpod',
    rightProvider: 'digitalocean',
    defaultCalculator: {
      selfHostedModelSlug: 'llama-3-3-70b',
      apiModelId: 'together-llama-3-3-70b',
      dailyTokensM: 90,
      quantization: 'fp8',
    },
    verdictBullets: [
      {
        title: 'Enterprise H200 Pricing Surprise',
        detail: 'DigitalOcean HGX H200 ($4.47/hr) undercuts RunPod Secure Cloud H200 ($5.29/hr) by 15.5% with unified VPC billing.',
      },
      {
        title: 'Broadest Hardware & Budget Floor',
        detail: 'RunPod Community Cloud still delivers the lowest hourly floor ($3.59/hr H200, $2.69/hr H100 SXM, $0.79/hr L40S) plus B200 & RTX 5090.',
      },
    ],
    faq: [
      {
        q: 'When should a startup pick DigitalOcean GPU Droplets over RunPod?',
        a: 'When your application, managed Postgres, and VPC already live on DigitalOcean — or when you need tier-1 datacenter HGX H200 at $4.47/hr without moving to Community Cloud hosts.',
      },
    ],
  },
  {
    slug: 'runpod-vs-vultr',
    seoTitle: 'RunPod vs. Vultr Cloud GPU (2026): Live API Pricing Comparison',
    seoDescription:
      'Compare live hourly GPU rates from RunPod GraphQL and Vultr v2 API across L40S, A100, H100 & B200 nodes.',
    h1: 'RunPod vs. Vultr Cloud GPU: Live Pricing Comparison',
    lead: 'Both expose transparent real-time pricing APIs: compare RunPod per-second single-GPU pods against Vultr enterprise Cloud GPU & 8x Bare Metal nodes.',
    kind: 'providers',
    leftProvider: 'runpod',
    rightProvider: 'vultr',
    defaultCalculator: {
      selfHostedModelSlug: 'deepseek-v3',
      apiModelId: 'together-deepseek-v3',
      dailyTokensM: 200,
      quantization: 'fp8',
    },
    verdictBullets: [
      {
        title: '1-GPU & Flexible Scaling',
        detail: 'RunPod wins on 1x–4x GPU flexibility (L40S at $0.79–$1.09/hr vs. Vultr $1.67/hr; 1x H100 & 1x B200 available).',
      },
      {
        title: '8x Bare Metal Clusters',
        detail: 'Vultr Bare Metal 8x B200 ($8.49/GPU-hr) and 8x H100 ($4.45/GPU-hr) compete closely with RunPod Secure Cloud while providing full bare-metal isolation and 32 global regions.',
      },
    ],
    faq: [
      {
        q: 'Does Vultr sell single H100 or B200 GPUs via API?',
        a: 'Vultr Cloud GPU sells single L40S instances ($1.671/hr), while H100, A100, and B200 are provisioned as 4x or 8x Bare Metal nodes.',
      },
    ],
  },
];

export function getAllStaticRoutes(): string[] {
  return [
    '/',
    '/prices',
    '/methodology',
    ...GPU_PAGES.map((p) => `/gpu/${p.slug}`),
    ...BREAKEVEN_PAGES.map((p) => `/breakeven/${p.slug}`),
    ...COMPARE_PAGES.map((p) => `/compare/${p.slug}`),
  ];
}

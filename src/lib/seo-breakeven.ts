import type { CalculatorInput } from './types';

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

export const BREAKEVEN_PAGES: BreakEvenPageConfig[] = [
  {
    slug: 'llama-3-3-70b',
    seoTitle: 'Llama 3.3 70B Self-Hosted GPU vs. API Break-Even Calculator (2026)',
    seoDescription:
      'Exact break-even calculator for Llama 3.3 70B Instruct: compare Together AI, Fireworks, Groq & OpenRouter API spend against RunPod, Vast.ai, DigitalOcean & Modal GPUs.',
    h1: 'Llama 3.3 70B: API vs. Dedicated GPU Break-Even',
    lead: 'Calculate the exact daily token volume where self-hosting Llama 3.3 70B on MI300X, H200, H100, or A100 beats Together AI, Fireworks, Groq, or proprietary APIs.',
    defaultCalculator: {
      selfHostedModelSlug: 'llama-3-3-70b',
      apiModelId: 'together-llama-3-3-70b',
      dailyTokensM: 80,
      inputRatio: 0.75,
      cacheHitRate: 0.25,
      utilizationPct: 50,
      quantization: 'fp8',
    },
    keyTakeaways: [
      '70.6B weights consume ~69.0 GB in FP8 (~38.1 GB in INT4 AWQ) plus 160 KB/token FP8 KV cache.',
      '1x AMD MI300X ($2.39/hr RunPod, $2.59/hr DO) or 1x H200 SXM ($3.59/hr) fits 90 GB FP8+KV VRAM on one chip, slashing cost vs. 2x H100 SXM ($5.38/hr).',
      'At 50% workday duty cycle against Together AI ($1.04/$1.04), single-chip MI300X and Modal B200 Serverless both undercut API spend cleanly.',
    ],
    faq: [
      {
        q: 'How much VRAM does Llama 3.3 70B actually need with vLLM KV cache?',
        a: 'With 80 layers and 8 GQA KV heads (128 dim), Llama 3.3 70B uses 320 KB/token in FP16 KV cache (160 KB/token in FP8). At 16 concurrent 4K-context requests, KV cache adds ~10.0 GB in FP8 on top of ~69.0 GB weights + ~11.0 GB CUDA overhead (~90.0 GB total).',
      },
      {
        q: 'What is the cheapest dedicated GPU to serve Llama 3.3 70B in FP8?',
        a: '1x AMD MI300X 192GB on RunPod Secure Cloud ($2.39/hr ≈ $1,758/mo) or DigitalOcean ($2.59/hr ≈ $1,904/mo) beats 1x H200 SXM ($3.59/hr) and 2x H100 SXM ($5.38/hr) thanks to 192GB HBM3 capacity.',
      },
      {
        q: 'When does Groq ($0.59/$0.79) beat self-hosting Llama 3.3 70B?',
        a: 'At Groq LPU rates with 50% cache hits (~$0.50/1M blended), self-hosting only beats Groq on pure cost at high sustained 24/7 utilization (>110M tokens/day) — otherwise self-hosting is chosen for zero-data-retention or custom LoRAs.',
      },
      {
        q: 'Does INT4 quantization make 1x H100 or 1x A100 80GB viable for Llama 3.3 70B?',
        a: 'Yes. INT4 AWQ cuts weights to ~38.1 GB (~55 GB total with KV cache + CUDA overhead), fitting cleanly on 1x A100 80GB ($1.19/hr) or 1x H100 PCIe ($1.99/hr).',
      },
    ],
  },
  {
    slug: 'deepseek-v3',
    seoTitle: 'DeepSeek-V3 (671B MoE) Self-Hosted vs. API Break-Even Calculator (2026)',
    seoDescription:
      'Should you self-host DeepSeek-V3 671B on 8x H200/B200/MI300X or pay per token? Live break-even calculator modeling batched MoE expert-union reads & MLA KV cache.',
    h1: 'DeepSeek-V3 (671B MoE): Self-Host vs. API Break-Even',
    lead: 'DeepSeek-V3 uses Multi-head Latent Attention (MLA) to shrink KV cache ~15x, yet batched decoding reads the union of active experts (~277B params/step at B=16) and requires ~740+ GB VRAM.',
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
      '671B total parameters require ~656 GB FP8 weights (~740+ GB with KV + CUDA) -> minimum 8x MI300X, 8x H200 (1,128 GB), or 8x B200 (1,440 GB).',
      'At batch size B=16 (256 experts, top-8), decoding reads 1 - (1 - 8/256)^16 ≈ 39.8% of routed experts per layer (~277B params/step), not 37B.',
      'Against direct DeepSeek API rates, self-hosting rarely beats API on raw price below massive scale; against US-hosted Together/Fireworks ($1.25/$1.25) or zero-data-retention compliance, 8x MI300X/H200 breaks even far sooner.',
    ],
    faq: [
      {
        q: 'Why is self-hosting DeepSeek-V3 often more expensive than the official API below 200M tokens/day?',
        a: 'An 8x MI300X/H200 cluster costs $14,000–$31,000/month 24/7 regardless of idle hours. Unless you need US/EU zero-data-retention hosting or generate hundreds of millions of tokens daily, serverless APIs remain dramatically cheaper.',
      },
      {
        q: 'Why does DeepSeek-V3 decode slower at batch size 16 than naive 37B math predicts?',
        a: 'Each sequence activates top-8 of 256 routed experts independently. Across 16 concurrent sequences, ~39.8% of all routed experts are touched per decode step (~277B params loaded from HBM), making MoE batching memory-bandwidth heavy.',
      },
      {
        q: 'Can DeepSeek-V3 671B fit on an 8x H100 80GB node?',
        a: 'Not in FP8 (~656 GB weights + ~80 GB overhead exceeds 576 GB usable VRAM on 8x 80GB). You need INT4 quantization (~362 GB weights) to fit on 8x H100, or 8x H200 / 8x MI300X / 8x B200 for native FP8.',
      },
      {
        q: 'What is the cheapest verified 8-GPU node for DeepSeek-V3 FP8?',
        a: '8x AMD MI300X on RunPod Secure Cloud ($2.39/GPU-hr ≈ $13,980/mo) or DigitalOcean ($2.59/GPU-hr ≈ $15,150/mo) undercuts 8x H200 SXM ($21,000+/mo) by over 30%.',
      },
    ],
  },
  {
    slug: 'deepseek-r1',
    seoTitle: 'DeepSeek-R1 Reasoning Self-Hosted vs. API Break-Even Calculator (2026)',
    seoDescription:
      'Compare self-hosting DeepSeek-R1 671B on 8x MI300X/H200/B200 vs. Together AI, Fireworks & OpenRouter reasoning token pricing (1:2 input/output ratio).',
    h1: 'DeepSeek-R1 (671B): Reasoning API vs. Dedicated GPU Break-Even',
    lead: 'Reasoning workloads flip the token ratio (heavy chain-of-thought output tokens priced at $2–$8/1M). Model exact 8x MI300X / H200 / B200 break-even for output-heavy pipelines.',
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
      'On US-hosted compliant infrastructure (Together/Fireworks $3/$7–$8), an 8x MI300X or 8x H200 cluster breaks even far earlier than chat workloads.',
      'MLA KV cache keeps 16k–32k chain-of-thought traces compact in VRAM (~68.6 KB/tok FP16).',
    ],
    faq: [
      {
        q: 'How does output-to-input ratio affect DeepSeek-R1 break-even?',
        a: 'Because API providers charge 2x–5x more per output token than input token, switching from 75% input (chat) to 30% input (reasoning CoT) slashes your break-even daily token threshold by more than half.',
      },
      {
        q: 'Does self-hosting DeepSeek-R1 require 8x B200 or is 8x H200 / MI300X enough?',
        a: '8x H200 (1,128 GB) and 8x MI300X (1,536 GB) both fit full FP8 weights with huge MLA KV-cache margin. Step up to 8x B200 (64 TB/s aggregate HBM3e) only when peak concurrency saturates Hopper/CDNA3 throughput.',
      },
      {
        q: 'How big is the KV cache for 16 concurrent DeepSeek-R1 16k-token reasoning traces?',
        a: 'Thanks to MLA compression (34.3 KB/tok in FP8 KV), 16 concurrent 16k-token traces consume less than 9 GB of VRAM — compared to >40 GB on a standard GQA 70B model.',
      },
      {
        q: 'Can I verify DeepSeek-R1 throughput before signing an 8-GPU commitment?',
        a: 'Yes — every state generates a 2-terminal vllm serve + vllm bench serve script so you can benchmark a 1-hour on-demand node (~$19–$29 for 1 hour) with your real CoT prompt distribution.',
      },
    ],
  },
  {
    slug: 'deepseek-v4-flash',
    seoTitle: 'DeepSeek V4.1 Flash API vs. Self-Hosted GPU Break-Even (2026)',
    seoDescription:
      'Can any dedicated cloud GPU beat DeepSeek V4.1 Flash ($0.14/$0.42 per 1M tokens)? Run the honest break-even math with utilization & cache hits.',
    h1: 'DeepSeek V4.1 Flash API vs. Self-Hosted GPU Math',
    lead: 'An honesty test for self-hosting: when an API charges ~$0.15/1M blended, can renting dedicated GPUs actually save money?',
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
      'Flash-tier API pricing sits near the physical marginal compute floor once prompt caching is active.',
      'Only compact 32B INT4/FP8 models running at sustained 24/7 utilization on low-cost GPUs (RTX 5090 / L40S) or zero-data-retention requirements justify self-hosting.',
      'The calculator honestly reports "API cheaper / Never" whenever 1 GPU saturates before catching up to API spend.',
    ],
    faq: [
      {
        q: 'Why would a team self-host if DeepSeek V4.1 Flash API is cheaper?',
        a: 'Three non-price reasons: strict EU/US data residency (GDPR/HIPAA/SOC2), deterministic custom LoRA fine-tunes, or guaranteed P99 latency without upstream provider rate limits.',
      },
      {
        q: 'Why does the calculator say "Never" for break-even on some GPUs here?',
        a: 'If a single GPU reaches 100% token throughput saturation while its fixed monthly rental is STILL higher than the equivalent API bill, adding replica #2 doubles fixed cost — so dedicated GPUs never mathematically cross below that API rate.',
      },
      {
        q: 'Which GPU gets closest to Flash-tier API $/1M token pricing?',
        a: 'High-bandwidth low-floor cards like RTX 5090 ($0.50–$0.69/hr, 1.79 TB/s) or L40S ($0.79/hr) running 24/7 flat batch queues (85–95% utilization) on INT4 models.',
      },
      {
        q: 'How much does prompt caching discount DeepSeek V4.1 Flash?',
        a: 'DeepSeek cached input reads drop by >90%, pulling blended API cost down even further on repetitive system prompts and agentic coding loops.',
      },
    ],
  },
  {
    slug: 'deepseek-v4-pro',
    seoTitle: 'DeepSeek V4 Pro API vs. Self-Hosted GPU Break-Even Calculator (2026)',
    seoDescription:
      'Live break-even analysis comparing DeepSeek V4 Pro API pricing against self-hosting DeepSeek-V3/R1 or Qwen 3 235B on 8x MI300X, H200, or B200.',
    h1: 'DeepSeek V4 Pro API vs. Self-Hosted Cloud GPUs',
    lead: 'Benchmark DeepSeek V4 Pro API spend against dedicated MI300X, H200, and B200 clusters with real prompt-cache and utilization modeling.',
    defaultCalculator: {
      selfHostedModelSlug: 'deepseek-v3',
      apiModelId: 'openrouter-deepseek-v4-pro',
      dailyTokensM: 180,
      inputRatio: 0.7,
      cacheHitRate: 0.4,
      utilizationPct: 65,
      quantization: 'fp8',
    },
    keyTakeaways: [
      'DeepSeek V4 Pro sits cleanly in the mid-tier API price band (~$0.91/1M blended at 3:1), where high-volume sustained traffic starts approaching dedicated cluster economics.',
      'Offloading deterministic subtasks to Qwen 3 235B-A22B (2x MI300X / 2x H200) or Llama 3.3 70B (1x MI300X) dramatically lowers the break-even threshold vs. 8-GPU 671B clusters.',
    ],
    faq: [
      {
        q: 'At what daily volume does self-hosting beat DeepSeek V4 Pro API?',
        a: 'Against a 2x H200 or 2x MI300X cluster running Qwen 3 235B-A22B, break-even arrives around 120M–200M tokens/day under steady 65%+ utilization; for full 671B 8-GPU nodes, you need 400M+ sustained tokens/day.',
      },
      {
        q: 'Is comparing Qwen 3 235B to DeepSeek V4 Pro an apples-to-apples test?',
        a: 'No — the calculator automatically flags Cross-tier cost comparison whenever model families differ so teams validate eval quality parity before migrating.',
      },
      {
        q: 'How does prompt caching affect DeepSeek V4 Pro break-even?',
        a: 'With 50%+ prompt cache hits on long system contexts, blended API cost drops substantially, pushing the dedicated break-even point further right.',
      },
      {
        q: 'Should startups deploy dedicated GPUs or Serverless GPUs against DeepSeek V4 Pro?',
        a: 'Below 40% duty cycle, scale-to-zero Serverless (Modal / RunPod Serverless Flex) avoids paying for overnight idle GPUs and beats always-on clusters.',
      },
    ],
  },
  {
    slug: 'qwen-2-5-72b',
    seoTitle: 'Qwen 2.5 72B Self-Hosted GPU vs. API Break-Even Calculator (2026)',
    seoDescription:
      'Live break-even analysis for Qwen 2.5 72B Instruct on MI300X, H200, H100 & A100 vs. Together AI, Fireworks & OpenRouter APIs.',
    h1: 'Qwen 2.5 72B: API vs. Dedicated GPU Break-Even',
    lead: 'Evaluate exact monthly spend for Qwen 2.5 72B Instruct across 6 GPU clouds vs. serverless inference APIs.',
    defaultCalculator: {
      selfHostedModelSlug: 'qwen-2-5-72b',
      apiModelId: 'together-qwen-2-5-72b',
      dailyTokensM: 60,
      inputRatio: 0.75,
      cacheHitRate: 0.2,
      utilizationPct: 50,
      quantization: 'fp8',
    },
    keyTakeaways: [
      '72.7B parameters require ~71 GB in FP8 (1x MI300X, 1x H200, or 2x H100 SXM) or ~39 GB in INT4 (1x H100/A100 80GB).',
      'Against Together AI ($1.20/$1.20), 1x MI300X ($2.39/hr) or 1x H200 SXM ($3.59/hr) breaks even quickly under steady production traffic.',
    ],
    faq: [
      {
        q: 'Does Qwen 2.5 72B fit on a single 80GB H100?',
        a: 'In INT4 (AWQ), yes (~39 GB weights, ~33 GB free for KV cache). In FP8 (~71 GB weights), 80GB leaves virtually zero room for KV cache and CUDA graphs, so use 1x MI300X (192GB), 1x H200 (141GB), or 2x H100.',
      },
      {
        q: 'How much KV cache does Qwen 2.5 72B use per token?',
        a: 'Qwen 2.5 72B uses 80 layers with 8 GQA KV heads (128 dim): 320 KB/token in FP16 KV cache, or 160 KB/token in FP8 KV cache — identical KV footprint to Llama 3.3 70B.',
      },
      {
        q: 'Is Together AI ($1.20/$1.20) or Fireworks AI ($0.90/$0.90) cheaper than self-hosting Qwen 2.5 72B?',
        a: 'Below ~45M tokens/day at 50% duty cycle, Fireworks ($0.90) and OpenRouter often beat 24/7 H100/H200 clusters. Above ~50M–60M tokens/day, 1x MI300X ($2.39/hr) or 1x H200 takes the lead.',
      },
      {
        q: 'What is the cheapest cloud GPU for Qwen 2.5 72B INT4?',
        a: '1x A100 80GB on RunPod Community ($1.19/hr) or Vast.ai (~$1.13/hr) runs under $900/month 24/7 for low-to-medium concurrency INT4 workloads.',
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
      '32.8B parameters require ~32 GB in FP8 (1x L40S 48GB) or ~17.7 GB in INT4 (1x RTX 5090 32GB or 2x RTX 4090).',
      'Replacing $2/$10 proprietary APIs with fine-tuned Qwen 3 32B on 1x L40S breaks even below 6M tokens/day.',
    ],
    faq: [
      {
        q: 'Which GPU gives the lowest monthly cost for Qwen 3 32B?',
        a: 'For INT4 community hosting, 1x RTX 5090 (~$0.50–$0.69/hr = ~$380–$516/mo) delivers 1.79 TB/s decode speed. For FP8 datacenter reliability, 1x L40S ($0.79–$1.09/hr on RunPod).',
      },
      {
        q: 'Can Qwen 3 32B FP8 run on a single L40S 48GB with 16 concurrent users?',
        a: 'At 4k context and 16 concurrent users in FP8 KV cache (128 KB/tok), KV cache takes ~8 GB on top of ~32 GB weights + ~5 GB CUDA overhead (~45 GB total), slightly exceeding 43.2 GB usable on 1x L40S — reduce concurrency to 8–10 or use 1x H100 PCIe 80GB.',
      },
      {
        q: 'How fast does Qwen 3 32B decode on 1x H100 SXM vs. 1x L40S?',
        a: 'Because H100 SXM has 3.88x the memory bandwidth of L40S (3.35 TB/s vs. 0.864 TB/s), H100 SXM delivers over 3x higher batched decode throughput — critical for high-concurrency SaaS traffic.',
      },
      {
        q: 'Is Qwen 3 32B licensed for commercial self-hosting?',
        a: 'Yes, Qwen 3 32B is released under Apache 2.0 with zero commercial revenue or user-count restrictions.',
      },
    ],
  },
  {
    slug: 'qwen-3-235b',
    seoTitle: 'Qwen 3 235B-A22B MoE Self-Hosted vs. API Break-Even (2026)',
    seoDescription:
      'Calculate exact GPU count (2x MI300X / 2x H200 / 4x H100) and token break-even for Qwen 3 235B-A22B Apache 2.0 MoE.',
    h1: 'Qwen 3 235B-A22B (MoE): Dedicated GPU Break-Even',
    lead: '235B total parameters with only 22B active per token: frontier-class Apache 2.0 quality fitting on 2x MI300X (384GB) or 2x H200 (282GB) in FP8.',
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
      '235B weights in FP8 (~230 GB) fit cleanly on 2x MI300X (384 GB), 2x B200 (360 GB), 2x H200 (282 GB), or 4x H100 SXM (320 GB).',
      'Batched expert-union modeling (128 experts, top-8) accounts for real HBM traffic at concurrency B=16–32.',
    ],
    faq: [
      {
        q: 'How many GPUs are required to run Qwen 3 235B-A22B?',
        a: 'In FP8: 2x MI300X (384GB), 2x B200 (360GB), 2x H200 (282GB), or 4x H100/A100 80GB (320GB). In INT4 (~127 GB weights): 1x MI300X (192GB), 1x B200 (180GB), or 2x H100.',
      },
      {
        q: 'What is the lowest-cost 24/7 cluster for Qwen 3 235B-A22B FP8?',
        a: '2x AMD MI300X on RunPod Secure Cloud ($4.78/hr ≈ $3,500/mo) or DigitalOcean ($5.18/hr ≈ $3,795/mo) undercuts 2x H200 SXM ($7.18/hr ≈ $5,257/mo) by over 33%.',
      },
      {
        q: 'Does Qwen 3 235B-A22B beat OpenRouter Qwen 3 235B API on cost?',
        a: 'OpenRouter lists Qwen 3 235B aggressively (~$0.20/1M blended), so self-hosting vs. OpenRouter is driven by privacy/SLA rather than raw price — whereas replacing $2/$10 proprietary APIs with Qwen 3 235B yields massive savings above ~35M tokens/day.',
      },
      {
        q: 'Why does Qwen 3 235B-A22B have smaller KV cache than Llama 3.3 70B?',
        a: 'Qwen 3 235B uses only 4 GQA KV heads across 94 layers (188 KB/tok FP16 vs. 320 KB/tok for Llama 3.3 70B), keeping long-context batching lean.',
      },
    ],
  },
  {
    slug: 'llama-4-maverick',
    seoTitle: 'Llama 4 Maverick (400B MoE) GPU vs. API Break-Even Calculator (2026)',
    seoDescription:
      'VRAM, KV-cache, and hourly cloud GPU break-even math for Llama 4 Maverick (400B total / 17B active MoE).',
    h1: 'Llama 4 Maverick (400B MoE): API vs. Dedicated GPU',
    lead: '128 experts with top-1 routed + 1 shared expert (17B active) keep batched memory reads far leaner than top-8 MoEs — calculate 4x MI300X/H200 vs. API economics.',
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
      '400B FP8 weights (~391 GB) require 4x MI300X (768 GB), 4x H200 (564 GB), 4x B200 (720 GB), or 8x H100 (640 GB).',
      'Because Maverick uses top-1 routed experts (not top-8), batch size B=16 touches only ~11.8% of routed experts per decode step (~60B params/step), preserving ultra-high batched throughput.',
    ],
    faq: [
      {
        q: 'Can Llama 4 Maverick fit on a single 8x H100 node?',
        a: 'Yes. 8x H100 80GB provides 640 GB total VRAM (~576 GB usable at 90%), comfortably fitting 400B FP8 weights (~391 GB) with over 130 GB left for KV cache.',
      },
      {
        q: 'Why does Llama 4 Maverick scale better under batching than DeepSeek-V3?',
        a: 'Maverick routes top-1 of 128 experts per token instead of top-8 of 256. At B=16, the union of touched experts is only 1 - (1 - 1/128)^16 ≈ 11.8% vs. 39.8% for DeepSeek-V3, slashing HBM bandwidth pressure per decode step.',
      },
      {
        q: 'How many GPUs does Llama 4 Maverick need in INT4?',
        a: 'INT4 (~216 GB weights) cuts the cluster size in half: 2x MI300X (384 GB), 2x H200 (282 GB), or 4x H100 80GB (320 GB).',
      },
      {
        q: 'What is the cheapest cloud setup for Llama 4 Maverick FP8?',
        a: '4x MI300X on RunPod Secure Cloud ($9.56/hr ≈ $7,000/mo) beats 4x H200 SXM ($14.36/hr) and 8x H100 SXM ($21.52/hr) by more than 33%.',
      },
    ],
  },
  {
    slug: 'llama-4-scout',
    seoTitle: 'Llama 4 Scout (109B MoE) GPU vs. API Break-Even Calculator (2026)',
    seoDescription:
      'Single-H200 / single-MI300X / single-H100 INT4 break-even analysis for Llama 4 Scout (109B total / 17B active MoE).',
    h1: 'Llama 4 Scout (109B MoE): Single-GPU Break-Even',
    lead: 'Purpose-built by Meta to fit on 1x MI300X or 1x H200 (FP8) or 1x H100 (INT4) with 17B-active decode speeds and massive context capacity.',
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
      '109B INT4 weights (~59 GB) fit on a single 80GB H100 or A100; FP8 (~107 GB) fits cleanly on 1x MI300X (192GB) or 1x H200 (141GB).',
      'Only 16 routed experts (top-1 + shared) deliver high decode speeds per GPU.',
    ],
    faq: [
      {
        q: 'Does Llama 4 Scout run on 1x H100 80GB?',
        a: 'Yes in INT4 (~59 GB weights, ~13 GB headroom for KV + CUDA at 90% utilization). In FP8 (~107 GB weights), you need 1x H200 (141GB), 1x MI300X (192GB), or 2x H100 80GB.',
      },
      {
        q: 'Why is 1x MI300X 192GB great for long-context Llama 4 Scout?',
        a: 'With 107 GB FP8 weights leaving ~66 GB usable VRAM on 192GB HBM3, 1x MI300X holds massive 32k–64k concurrent KV caches without spilling to a second GPU.',
      },
      {
        q: 'How does Llama 4 Scout compare to Gemini 3.6 Flash on cost?',
        a: 'Against Gemini 3.6 Flash (~$1.50/1M blended at 3:1), 1x MI300X or 1x H100 INT4 breaks even cleanly around 35M–55M tokens/day.',
      },
      {
        q: 'What is the KV cache size per token on Llama 4 Scout?',
        a: '48 layers with 8 GQA KV heads (128 dim) = 192 KB/token in FP16 KV cache, or 96 KB/token in FP8 KV cache.',
      },
    ],
  },
  {
    slug: 'mistral-large-4',
    seoTitle: 'Mistral Large 4 Self-Hosted GPU vs. API Break-Even Calculator (2026)',
    seoDescription:
      'Calculate the exact daily token break-even for self-hosting Mistral Large 4 on MI300X/H100/H200/B200 vs. Mistral API.',
    h1: 'Mistral Large 4: API vs. Self-Hosted GPU Break-Even',
    lead: 'European enterprise sovereign AI math: compare Mistral Large 4 API ($0.70/$2.10) against dedicated 1x MI300X, 1x B200, or 2x H100 clusters.',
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
      '123B FP8 weights (~120 GB) fit on 1x MI300X (192GB), 1x B200 (180GB), or 2x H100 SXM (160GB).',
      'Prompt caching (10x cheaper cached input) raises the break-even threshold for RAG apps.',
    ],
    faq: [
      {
        q: 'What is the cheapest cloud GPU setup for Mistral Large 4?',
        a: 'In FP8 (~120 GB weights), 1x AMD MI300X 192GB ($2.39/hr RunPod, $2.59/hr DO) fits the entire model + KV cache on a single card — undercutting 2x H100 SXM ($5.38/hr) by 55%.',
      },
      {
        q: 'Can Mistral Large 4 FP8 fit on 1x H200 SXM (141GB)?',
        a: '120 GB FP8 weights + KV cache + 12% CUDA overhead (~148+ GB) exceeds 126.9 GB usable VRAM on 1x H200, so H200 requires 2x cards in FP8 (or 1x H200 in INT4 at ~66 GB weights).',
      },
      {
        q: 'When does self-hosting Mistral Large 4 beat Mistral API?',
        a: 'On 1x MI300X ($1,758/mo), break-even against Mistral Large 4 API (~$0.90/1M with 30% cache) arrives around 65M–80M tokens/day under steady traffic.',
      },
      {
        q: 'Why do EU enterprises self-host Mistral Large 4 even below pure price break-even?',
        a: 'Strict GDPR / AI Act data residency, zero third-party prompt logging, and predictable VPC latency often justify self-hosting inside EU datacenters.',
      },
    ],
  },
  {
    slug: 'mistral-large',
    seoTitle: 'Mistral Large Sovereign GPU vs. Frontier API Break-Even (2026)',
    seoDescription:
      'Compare self-hosting Mistral Large (123B) on dedicated EU/US GPUs (MI300X, B200, 2x H100) against GPT-6.2 Sol and Claude Sonnet 5.5 APIs.',
    h1: 'Mistral Large (123B): Sovereign GPU vs. Frontier API Break-Even',
    lead: 'Replacing $2/$10 US frontier APIs with self-hosted Mistral Large 123B on 1x MI300X or 1x B200 cuts monthly AI spend by 60–75% while keeping full data sovereignty.',
    defaultCalculator: {
      selfHostedModelSlug: 'mistral-large-4',
      apiModelId: 'openrouter-claude-sonnet-5-5',
      dailyTokensM: 40,
      inputRatio: 0.75,
      cacheHitRate: 0.35,
      utilizationPct: 50,
      quantization: 'fp8',
    },
    keyTakeaways: [
      '123B FP8 fits on a single 192GB MI300X ($2.39/hr RunPod) or 180GB B200 ($5.98/hr), eliminating multi-GPU overhead.',
      'Against $2/$10 frontier APIs (Claude Sonnet 5.5 / GPT-6.2 Sol), 1x MI300X breaks even under 20M tokens/day.',
    ],
    faq: [
      {
        q: 'How much VRAM does Mistral Large 123B need in BF16 vs. FP8 vs. INT4?',
        a: 'Weights alone take ~229 GB in BF16 (2x MI300X / 4x H100), ~120 GB in FP8 (1x MI300X / 1x B200 / 2x H100), and ~66 GB in INT4 AWQ (1x H200 / 2x H100).',
      },
      {
        q: 'How much does 40M tokens/day cost on Claude Sonnet 5.5 vs. self-hosted Mistral Large?',
        a: 'At 40M tok/day (75% input, 35% cache hit), Claude Sonnet 5.5 runs ~$4,250+/mo vs. ~$1,758/mo on 1x MI300X RunPod — saving ~$2,500/mo (-58%).',
      },
      {
        q: 'Does Mistral Large require NVLink for 2x H100?',
        a: 'Yes, for production latency on 2x 80GB GPUs, choose H100 SXM (NVLink 4) over PCIe — or avoid tensor parallelism entirely using 1x MI300X (192GB) or 1x B200 (180GB).',
      },
      {
        q: 'Should we test accuracy parity before migrating from GPT/Claude to Mistral Large?',
        a: 'Always. The calculator flags Cross-tier cost comparison whenever model families differ — run your eval harness on a 1-hour test pod before routing production traffic.',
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
      'Claude Sonnet 5.5 ($2.00 input / $0.10 cached / $10.00 output) gives 95% savings on prompt cache hits — toggle the cache slider to see how caching shifts break-even.',
      'Even with 40% prompt cache hits, 30M tokens/day costs ~$3,500+/mo on API vs. ~$1,758/mo on 1x MI300X RunPod or ~$2,634/mo on 1x H200 SXM.',
    ],
    faq: [
      {
        q: 'How much does Anthropic prompt caching change the break-even point?',
        a: 'Dramatically. With 0% cache hits, a 75% input workload blends to $4.00/1M; with 75% cache hits, it drops to $2.93/1M — pushing break-even volume up by ~36%. Always check your real cache-hit ratio before migrating.',
      },
      {
        q: 'Which open-weight model is the best offload target for Claude Sonnet 5.5 pipelines?',
        a: 'For extraction, RAG synthesis, and structured JSON classification, fine-tuned Qwen 3 32B (1x L40S, ~$589/mo) or Llama 3.3 70B (1x MI300X, ~$1,758/mo) captures 70–85% of routine traffic while keeping hard reasoning on Claude.',
      },
      {
        q: 'At what monthly Claude spend should a startup consider a hybrid router?',
        a: 'Once monthly Anthropic spend exceeds $4,000–$5,000/mo on repetitive high-volume workflows, a simple router offloading 70% of calls to 1x–2x GPUs typically pays back engineering time in under 30 days.',
      },
      {
        q: 'What if our Claude traffic is spiky (only during US business hours)?',
        a: 'Compare Modal or RunPod Serverless Flex in Column 2 of the calculator — scale-to-zero GPUs eliminate overnight idle costs while still beating $10/1M output API pricing.',
      },
    ],
  },
  {
    slug: 'claude-vs-self-host',
    seoTitle: 'Anthropic Claude API vs. Self-Hosted Cloud GPU Break-Even (2026)',
    seoDescription:
      'Complete Anthropic Claude (Haiku, Sonnet, Opus 5.5) vs. self-hosted GPU break-even calculator modeling 95% prompt cache discounts, duty cycles & vLLM VRAM.',
    h1: 'Anthropic Claude API vs. Self-Hosted GPU: Break-Even Math',
    lead: 'Anthropic prompt caching slashes cached input costs by up to 95%, yet $10–$25/1M output tokens still drive steep bills above 20M tokens/day. Run the exact crossover math.',
    defaultCalculator: {
      selfHostedModelSlug: 'llama-3-3-70b',
      apiModelId: 'openrouter-claude-sonnet-5-5',
      dailyTokensM: 50,
      inputRatio: 0.75,
      cacheHitRate: 0.6,
      utilizationPct: 50,
      quantization: 'fp8',
    },
    keyTakeaways: [
      'Claude Haiku 5.5 ($0.20 blended) is almost impossible to beat on price with dedicated GPUs; Claude Sonnet 5.5 ($2/$10) and Opus 5.5 ($5/$25) break even rapidly on output-heavy workflows.',
      'Anthropic 95% cache hit discount protects input-heavy coding agents — test the "Coding Agents Team" preset (85% cache hit, 15:1 ratio) above to see the exact impact.',
    ],
    faq: [
      {
        q: 'Does self-hosting beat Claude Haiku 5.5 on pure price?',
        a: 'Rarely. Haiku 5.5 prices near the physical marginal compute floor, so dedicated GPUs only make sense against Haiku if you need data residency or custom weights.',
      },
      {
        q: 'Why do coding agents with 85% prompt cache hit often stay cheaper on Claude than naive spreadsheets claim?',
        a: 'At 15:1 input/output and 85% cache hits, 80% of all tokens hit Anthropic $0.10/1M cache read pricing — slashing blended API cost by over 65% compared to uncached list rates.',
      },
      {
        q: 'When does offloading Claude Opus 5.5 ($5/$25) to self-hosted GPUs pay off?',
        a: 'Even 10M tokens/day on Opus 5.5 costs ~$3,000+/mo; offloading repeatable reasoning templates to Qwen 3 235B or Llama 3.3 70B on 1x–2x GPUs cuts unit cost by 70%+.',
      },
      {
        q: 'How should teams migrate off Claude without losing answer quality?',
        a: 'Log 5,000 real production Claude traces, distill/fine-tune an open-weight model (Qwen 3 32B / Llama 3.3 70B) on narrow high-volume intents, verify eval parity, and keep Claude as the fallback tier.',
      },
    ],
  },
  {
    slug: 'claude-opus-5-5-vs-self-hosted',
    seoTitle: 'Claude Opus 5.5 ($5/$25) API vs. Self-Hosted GPU Break-Even (2026)',
    seoDescription:
      'Quantify exact monthly savings from offloading high-volume Claude Opus 5.5 tasks to Qwen 3 235B or DeepSeek-R1 on dedicated cloud GPUs.',
    h1: 'Claude Opus 5.5 API vs. Self-Hosted Cloud GPUs',
    lead: 'At $5 input / $25 output per 1M tokens, even 15M–25M daily tokens on Opus 5.5 exceed $5,000/month — see exact offload savings on 2x MI300X, 2x H200, or 8x H200.',
    defaultCalculator: {
      selfHostedModelSlug: 'qwen-3-235b',
      apiModelId: 'openrouter-claude-opus-5-5',
      dailyTokensM: 25,
      inputRatio: 0.65,
      cacheHitRate: 0.35,
      utilizationPct: 50,
      quantization: 'fp8',
    },
    keyTakeaways: [
      'Opus 5.5 output tokens ($25/1M) dominate costs whenever output share exceeds 25%.',
      '2x MI300X ($3,500/mo) running Qwen 3 235B-A22B FP8 breaks even against Opus 5.5 below 15M tokens/day.',
    ],
    faq: [
      {
        q: 'Can any open-weight model replace Claude Opus 5.5 on 100% of tasks?',
        a: 'No — treat this as a Cross-tier cost comparison for offloading repeatable sub-tasks (summarization, SQL/JSON extraction, grading) rather than a blind 1:1 replacement for frontier coding/reasoning.',
      },
      {
        q: 'How much does 25M tokens/day cost on Claude Opus 5.5?',
        a: 'At 65% input (35% cached) and 35% output, 25M tok/day exceeds $8,000/month — more than double the cost of a dedicated 2x MI300X cluster running Qwen 3 235B-A22B.',
      },
      {
        q: 'Why does prompt caching matter less on output-heavy Opus workloads?',
        a: 'Prompt caching only discounts input tokens; output tokens always bill at the full $25/1M rate.',
      },
      {
        q: 'Is Serverless GPU cheaper than Dedicated for low-volume Opus offloading?',
        a: 'Yes — below 30% traffic duty cycle, Modal or RunPod Serverless Flex cuts monthly GPU spend further by eliminating overnight idle billing.',
      },
    ],
  },
  {
    slug: 'gpt-6-2-sol-vs-self-hosted',
    seoTitle: 'OpenAI GPT-6.2 Sol API vs. Self-Hosted GPU Break-Even (2026)',
    seoDescription:
      'Live migration calculator: compare OpenAI GPT-6.2 Sol ($2/$10 per 1M) spend against self-hosting Llama 3.3 70B or Qwen 3 on RunPod, DigitalOcean, Vast.ai, or Modal.',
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
      'At spiky traffic (15% utilization), Modal / RunPod Serverless beats both OpenAI API and always-on dedicated GPUs.',
    ],
    faq: [
      {
        q: 'Should I move 100% of OpenAI traffic to self-hosted GPUs?',
        a: 'Rarely on day one. Most profitable AI startups use a router: keep hard frontier reasoning on GPT-6.2 / Claude, and offload 70–85% of repetitive structured/RAG calls to dedicated vLLM GPUs.',
      },
      {
        q: 'How does OpenAI prompt caching impact GPT-6.2 Sol break-even?',
        a: 'Cached reads drop input cost from $2.00 to $0.10/1M (95% discount). At 70% cache hit, blended API cost drops significantly — adjust the Prompt Cache Hit slider to match your OpenAI Usage dashboard.',
      },
      {
        q: 'What is the fastest way to benchmark self-hosted replacement quality vs. GPT-6.2 Sol?',
        a: 'Spin up a 1-hour MI300X ($2.39) or H200 ($3.59) pod on RunPod, replay 1,000 logged production prompts with our vllm bench serve script, and grade outputs with GPT-6.2 as LLM-as-a-judge.',
      },
      {
        q: 'How much monthly spend does a 1x MI300X save vs. 40M tok/day on GPT-6.2 Sol?',
        a: 'Roughly $2,400–$2,600/month (~58% gross margin recovery) while fitting Qwen 2.5 72B FP8 on a single 192GB chip.',
      },
    ],
  },
  {
    slug: 'openai-vs-self-host',
    seoTitle: 'OpenAI API vs. Self-Hosted Cloud GPU Break-Even Calculator (2026)',
    seoDescription:
      'Compare OpenAI GPT-6.2 Sol, GPT-6.2 Astra, GPT-5, GPT-4o & GPT-6 Luna API bills against dedicated & serverless GPUs on RunPod, DigitalOcean, Vast.ai & Modal.',
    h1: 'OpenAI API vs. Self-Hosted GPU: Complete Break-Even Calculator',
    lead: 'When does leaving OpenAI APIs for dedicated vLLM GPUs actually save money? Model prompt cache hits, token ratios, and real 24/7 idle burn across every OpenAI tier.',
    defaultCalculator: {
      selfHostedModelSlug: 'llama-3-3-70b',
      apiModelId: 'openrouter-gpt-6-2-sol',
      dailyTokensM: 60,
      inputRatio: 0.75,
      cacheHitRate: 0.4,
      utilizationPct: 50,
      quantization: 'fp8',
    },
    keyTakeaways: [
      'OpenAI mini/nano tiers (GPT-6 Luna at $0.20 blended) usually beat self-hosted GPUs on pure cost; flagship tiers (GPT-6.2 Sol / GPT-5 / GPT-4o / Astra) break even cleanly between 15M and 35M tokens/day.',
      'Because vLLM exposes an OpenAI-compatible /v1/chat/completions endpoint, routing offloaded workloads requires changing only base_url and model name.',
    ],
    faq: [
      {
        q: 'How hard is it to migrate code from OpenAI SDK to self-hosted vLLM?',
        a: 'Minimal code change: vLLM and SGLang implement the OpenAI Chat Completions and Structured Outputs API natively, so existing OpenAI Python/Node SDKs switch by pointing base_url to your GPU endpoint.',
      },
      {
        q: 'At what monthly OpenAI bill is self-hosting worth the DevOps effort?',
        a: 'Generally once monthly OpenAI API spend on repeatable mid-tier tasks exceeds $3,000–$5,000/month. Below $1,500/mo, engineering ops time outweighs raw GPU savings.',
      },
      {
        q: 'Does OpenAI Batch API (50% discount) change the break-even calculation?',
        a: 'Yes — for 24-hour async batch jobs, OpenAI Batch halves API cost, which roughly doubles the daily token threshold needed for dedicated GPUs to win. Compare against our Batch Extraction / OCR preset (90% flat GPU utilization).',
      },
      {
        q: 'Which cloud GPU provider gives the easiest OpenAI-compatible deployment?',
        a: 'RunPod (one-click vLLM pod & Serverless Flex templates) and DigitalOcean GPU Droplets both deploy OpenAI-compatible vLLM endpoints in under 5 minutes.',
      },
    ],
  },
  {
    slug: 'gpt-4o-vs-self-hosted',
    seoTitle: 'OpenAI GPT-4o API vs. Self-Hosted GPU Break-Even Calculator (2026)',
    seoDescription:
      'Still paying $2.50/$10 per 1M tokens on GPT-4o? Calculate exact monthly savings from migrating legacy GPT-4o workloads to Llama 3.3 70B or Qwen 3 32B on cloud GPUs.',
    h1: 'GPT-4o API vs. Self-Hosted Cloud GPUs: Migration Math',
    lead: 'Legacy GPT-4o pipelines ($2.50 in / $10.00 out) carry some of the highest margin-recovery upside when migrated to modern 32B–70B open-weight models on dedicated GPUs.',
    defaultCalculator: {
      selfHostedModelSlug: 'llama-3-3-70b',
      apiModelId: 'openrouter-gpt-4o',
      dailyTokensM: 35,
      inputRatio: 0.75,
      cacheHitRate: 0.25,
      utilizationPct: 45,
      quantization: 'fp8',
    },
    keyTakeaways: [
      'GPT-4o blends to ~$4.00+/1M tokens at moderate cache rates — over 5x higher than effective $/1M on a single MI300X or H200 running Llama 3.3 70B FP8.',
      'Even 15M–20M daily tokens on GPT-4o pays for a dedicated RunPod or DigitalOcean GPU with thousands saved monthly.',
    ],
    faq: [
      {
        q: 'Do modern open-weight 70B models match legacy GPT-4o quality?',
        a: 'For text extraction, RAG, summarization, and coding, Llama 3.3 70B, Qwen 2.5 72B, and Qwen 3 32B match or surpass legacy GPT-4o on most enterprise text evals — verify multimodal/vision needs separately.',
      },
      {
        q: 'How much does 35M tokens/day cost on GPT-4o vs. 1x MI300X?',
        a: '35M tok/day on GPT-4o (75% input, 25% cache) costs ~$4,300+/mo vs. ~$1,758/mo on 1x MI300X RunPod — recovering >$2,500/mo immediately.',
      },
      {
        q: 'What if I only need GPT-4o-level text at <10M tokens/day?',
        a: 'At <10M tokens/day, either switch to a cheaper API (DeepSeek / Qwen / GPT-6 Luna) or deploy Qwen 3 32B on 1x L40S ($0.79/hr ≈ $589/mo) or Modal Serverless.',
      },
      {
        q: 'Are there hidden egress fees when migrating off OpenAI to RunPod or DigitalOcean?',
        a: 'Text token traffic is tiny (~100M tokens ≈ 400 MB/day = ~12 GB/month), making cloud network egress negligible (<$2/mo).',
      },
    ],
  },
  {
    slug: 'gemini-vs-self-host',
    seoTitle: 'Google Gemini API vs. Self-Hosted Cloud GPU Break-Even (2026)',
    seoDescription:
      'Compare Google Gemini 4 Carbon, Gemini 4 Neon & Gemini 3.6 Flash API bills against self-hosting open-weight LLMs on MI300X, H200, H100 & B200.',
    h1: 'Google Gemini API vs. Self-Hosted Cloud GPU: Break-Even',
    lead: 'Model exact crossover volume between Google Gemini 4 Neon/Carbon and Gemini 3.6 Flash APIs vs. self-hosted Llama 4, Qwen 3, and DeepSeek clusters.',
    defaultCalculator: {
      selfHostedModelSlug: 'qwen-3-235b',
      apiModelId: 'openrouter-gemini-4-neon',
      dailyTokensM: 50,
      inputRatio: 0.8,
      cacheHitRate: 0.4,
      utilizationPct: 50,
      quantization: 'fp8',
    },
    keyTakeaways: [
      'Gemini 4 Neon ($6.00 blended 3:1) and Gemini 4 Carbon ($8.00 blended) break even against 1x–2x dedicated GPUs below 20M tokens/day.',
      'For ultra-long 200k–1M token context windows, Gemini context caching avoids the huge KV-cache VRAM blowup of self-hosted GQA models.',
    ],
    faq: [
      {
        q: 'When does Google Gemini beat self-hosting even at high daily token volume?',
        a: 'When your workload relies on 128k–1M token contexts across many concurrent users: self-hosted KV-cache VRAM scales linearly with context × concurrency, forcing expensive multi-GPU clusters.',
      },
      {
        q: 'Which open-weight model handles long context best if migrating off Gemini?',
        a: 'DeepSeek-V3/R1 (MLA compressed KV cache at 68.6 KB/tok FP16) and Llama 4 Scout (1M+ native context, 192 KB/tok FP16) minimize long-context VRAM bloat.',
      },
      {
        q: 'How does Gemini 3.6 Flash compare to dedicated L40S or MI300X?',
        a: 'At ~$1.50/1M blended, Gemini 3.6 Flash stays cheaper below ~35M tokens/day; above ~45M–60M tokens/day at steady utilization, 1x MI300X or 1x L40S wins.',
      },
      {
        q: 'Can I compare Gemini context caching in this calculator?',
        a: 'Yes — set the Prompt Cache Hit slider to your real Gemini context-cache hit rate (0%–90%) and adjust Avg Context inside Advanced settings to see exact KV-cache VRAM.',
      },
    ],
  },
  {
    slug: 'coding-agents-api-vs-gpu',
    seoTitle: 'Coding Agents Team (100 Devs): API vs. Cloud GPU Break-Even (2026)',
    seoDescription:
      'Calculate real LLM costs for 100 developers running coding agents (15:1 input/output, 85% prompt cache hit, 16k context) on Claude/OpenAI APIs vs. dedicated GPUs.',
    h1: 'Coding Agents Team (100 Devs): API vs. Self-Hosted GPU Math',
    lead: 'Coding agents have extreme token economics: 15:1 input-to-output ratio, 85% prefix cache hits, and 16k active context. See why prompt caching changes the break-even equation dramatically.',
    defaultCalculator: {
      selfHostedModelSlug: 'qwen-3-235b',
      apiModelId: 'openrouter-claude-sonnet-5-5',
      dailyTokensM: 120,
      inputRatio: 0.94,
      cacheHitRate: 0.85,
      avgContextTokens: 16384,
      peakConcurrency: 24,
      utilizationPct: 45,
      quantization: 'fp8',
    },
    keyTakeaways: [
      'At 94% input share and 85% prompt cache hit, cached input reads dominate — cutting Claude Sonnet 5.5 / GPT-6.2 Sol effective $/1M by >70% vs. uncached list prices.',
      'Self-hosted coding clusters MUST enable vLLM Automatic Prefix Caching (--enable-prefix-caching) and size KV cache for 16k context × 24 concurrent developers (~70+ GB KV alone on dense 70B!).',
    ],
    faq: [
      {
        q: 'Why does a 100-dev coding agent team burn so much KV-cache VRAM?',
        a: 'With 24 concurrent developers holding 16k-token repo contexts, Llama 3.3 70B FP8 needs ~60 GB of KV cache ALONE on top of ~69 GB weights (~146 GB total) — forcing 1x MI300X (192GB), 1x B200 (180GB), or 2x H200.',
      },
      {
        q: 'Does 85% prompt cache hit make Claude/OpenAI API cheaper than self-hosting for coding teams?',
        a: 'It narrows the gap massively! At 120M tok/day (94% input, 85% cache hit), Claude Sonnet 5.5 drops to ~$3,700/mo — close to a 2x MI300X cluster running Qwen 3 235B-A22B, while a 1x MI300X running 70B still cuts costs by >50%.',
      },
      {
        q: 'Should engineering teams use dedicated 24/7 pods or auto-stop pods for internal coding agents?',
        a: 'Internal dev teams peak strictly during business hours (45% duty cycle). Toggle "Auto-stop pods off-hours" or use Serverless GPUs to slash night/weekend burn by ~50%.',
      },
      {
        q: 'Which open-weight models perform best for self-hosted enterprise coding agents?',
        a: 'Qwen 3 235B-A22B (2x MI300X/H200), DeepSeek-V3 (8x MI300X/H200), and Qwen 3 32B (1x L40S/H100 for fast autocomplete/FIM) lead open-weight coding evals.',
      },
    ],
  },
  {
    slug: 'rag-pipeline-api-vs-gpu',
    seoTitle: 'RAG & Customer Support Bot (50k Reqs/Day): API vs. GPU Break-Even',
    seoDescription:
      'Model exact VRAM, 8k retrieved context KV-cache, and monthly cost for a 50,000 req/day RAG or support bot across APIs, Serverless GPUs, and Dedicated Pods.',
    h1: 'RAG / Support Bot (50k Reqs/Day, 8k Ctx): API vs. GPU',
    lead: 'High-context retrieval pipelines (8:1 input/output, 8k avg context, 55% prefix cache) are prefill-heavy and KV-hungry. Size the right GPU cluster and verify exact break-even.',
    defaultCalculator: {
      selfHostedModelSlug: 'llama-3-3-70b',
      apiModelId: 'together-llama-3-3-70b',
      dailyTokensM: 150,
      inputRatio: 0.88,
      cacheHitRate: 0.55,
      avgContextTokens: 8192,
      peakConcurrency: 20,
      utilizationPct: 40,
      quantization: 'fp8',
    },
    keyTakeaways: [
      '50k RAG requests/day at ~3k–8k tokens/req equals ~150M+ tokens/day — where Together/OpenAI bills quickly exceed $4,500–$8,000/month.',
      '20 concurrent 8k-context sessions add ~25 GB of FP8 KV cache on 70B dense models (~107 GB total VRAM), making 1x MI300X (192GB) or 1x H200 (141GB) ideal single-card hosts.',
    ],
    faq: [
      {
        q: 'Why do RAG pipelines often OOM on 1x H100 80GB even when weights fit?',
        a: 'Retrieved chunks inflate active context to 8k–16k tokens per user. At 20 concurrent users, KV cache adds 25–50 GB of VRAM on top of model weights — overflowing 80GB GPUs under peak traffic.',
      },
      {
        q: 'Is Dedicated GPU or Serverless GPU better for a 50k req/day support bot?',
        a: 'At 150M tokens/day and 40% duty cycle, both Serverless (Modal B200) and single-chip Dedicated (1x MI300X RunPod) dramatically beat hosted APIs; 1x MI300X typically wins on predictable monthly cost.',
      },
      {
        q: 'Does prefix caching help on RAG pipelines?',
        a: 'Yes — your system prompt, tool definitions, and hot knowledge-base articles stay cached in KV memory, cutting both API input charges and self-hosted prefill latency.',
      },
      {
        q: 'Can Qwen 3 32B handle enterprise RAG synthesis instead of 70B?',
        a: 'Often yes when paired with a strong reranker. Switching from 70B to Qwen 3 32B cuts required VRAM in half and allows single-card L40S or H100 PCIe hosting under $1,500/mo.',
      },
    ],
  },
  {
    slug: 'batch-ocr-extraction-api-vs-gpu',
    seoTitle: 'Batch Extraction & OCR (10M Pages/Mo): API vs. Cloud GPU Break-Even',
    seoDescription:
      'At 90% 24/7 utilization (10M pages/month), dedicated cloud GPUs crush pay-per-token LLM APIs by 60–80%. Run the exact batch inference break-even math.',
    h1: 'Batch Extraction / OCR (10M Pages/Mo): API vs. Dedicated GPU',
    lead: 'Batch document pipelines have zero idle waste — you can saturate GPUs at 90% utilization 24/7, unlocking the steepest possible self-hosting savings (60–80% off API bills).',
    defaultCalculator: {
      selfHostedModelSlug: 'llama-3-3-70b',
      apiModelId: 'together-llama-3-3-70b',
      dailyTokensM: 250,
      inputRatio: 0.85,
      cacheHitRate: 0.15,
      avgContextTokens: 4096,
      peakConcurrency: 32,
      utilizationPct: 90,
      quantization: 'fp8',
    },
    keyTakeaways: [
      '10M document pages/month (~750–1,000 tokens/page = ~250M+ tokens/day) costs $7,900+/mo on Together AI and $15,000+/mo on frontier APIs.',
      'At 90% flat 24/7 duty cycle, 1x–2x MI300X or H200 pods crush both APIs and scale-to-zero Serverless GPUs by 55–80%.',
    ],
    faq: [
      {
        q: 'Why do batch extraction & OCR jobs get the highest ROI from dedicated GPUs?',
        a: 'Because queues smooth out traffic spikes to 85–95% utilization 24/7, you never pay for idle overnight GPUs — turning every dollar of hourly GPU rental into maximum token throughput.',
      },
      {
        q: 'Is Serverless GPU ever cheaper than Dedicated for 10M pages/month batch processing?',
        a: 'Almost never. Serverless charges 1.5x–2.2x higher per-GPU-hour rates to absorb idle elasticity; when your GPUs run 90% of the month, always-on Dedicated pods win decisively.',
      },
      {
        q: 'Can I use Vast.ai or RunPod Community Cloud for batch extraction?',
        a: 'Yes! Stateless document queues with retry checkpoints are the single best use case for low-cost RunPod Community ($2.69/hr H100, $0.79/hr L40S) and Vast.ai verified hosts.',
      },
      {
        q: 'How does Structured JSON extraction affect prefill vs. decode ratios?',
        a: 'Document extraction is 80–90% input (raw page OCR) and 10–20% short JSON output — making high-TFLOPS FP8 GPUs (H100, H200, B200, MI300X) tear through pages at massive throughput.',
      },
    ],
  },
  {
    slug: 'voice-realtime-chat-api-vs-gpu',
    seoTitle: 'Real-Time Voice & Chat AI (8h/Day Peak): API vs. Serverless vs. GPU',
    seoDescription:
      'Bursty 8h/day voice & chat assistants expose the hidden idle-GPU trap. Compare Hosted APIs, Modal/RunPod Serverless GPUs, and Dedicated Pods.',
    h1: 'Real-Time Voice / Chat (8h/Day Peak): API vs. Serverless vs. GPU',
    lead: 'Interactive voice & chat apps require low time-to-first-token (TTFT) during business hours while sitting nearly idle overnight — the exact regime where Serverless GPUs and APIs beat 24/7 pods.',
    defaultCalculator: {
      selfHostedModelSlug: 'llama-3-3-70b',
      apiModelId: 'together-llama-3-3-70b',
      dailyTokensM: 45,
      inputRatio: 0.65,
      cacheHitRate: 0.3,
      avgContextTokens: 4096,
      peakConcurrency: 16,
      utilizationPct: 33,
      quantization: 'fp8',
    },
    keyTakeaways: [
      'At 33% duty cycle (8h/day peak) and 45M tokens/day, an always-on 24/7 pod wastes 67% of its monthly rental overnight.',
      'Scale-to-zero Serverless GPUs (Modal / RunPod Serverless Flex) or fast APIs (Groq / Together) frequently beat dedicated 24/7 H100/H200 clusters here.',
    ],
    faq: [
      {
        q: 'Why does a 24/7 dedicated H100 cluster often lose on real-time voice/chat apps?',
        a: 'Voice/chat traffic clusters heavily into an 8–10 hour window (33% duty cycle). You must provision GPUs for peak concurrency while still paying 730.5 hours/month for quiet nighttime hours.',
      },
      {
        q: 'How do cold starts affect real-time voice on Serverless GPUs?',
        a: 'To protect sub-500ms voice TTFT, production serverless endpoints keep at least 1 warm worker or a 180s–300s scaledown window — which our calculator explicitly models via the 25%–55% warm-tail floor.',
      },
      {
        q: 'Which GPU delivers the lowest token latency for real-time voice?',
        a: 'B200 (8.0 TB/s), H200 (4.8 TB/s), and H100 SXM (3.35 TB/s) deliver the fastest per-user decode tok/s — or run compact Qwen 3 32B / Llama 4 Scout on 1x H100 for 80–120+ tok/s per stream.',
      },
      {
        q: 'When should a voice startup switch from Groq/API to dedicated GPUs?',
        a: 'Once global multi-timezone usage lifts duty cycle above 50–60% and daily volume clears ~60M–100M tokens/day, or when custom fine-tuned voice personas require private weights.',
      },
    ],
  },
  {
    slug: 'groq-vs-self-hosted-gpu',
    seoTitle: 'Groq LPU API vs. Self-Hosted Cloud GPU Break-Even Calculator (2026)',
    seoDescription:
      'Compare Groq LPU Llama 3.3 70B ($0.59/$0.79 per 1M, 50% cached) against self-hosting on RunPod MI300X, H200, H100 & DigitalOcean GPUs.',
    h1: 'Groq API vs. Self-Hosted Cloud GPU: Honest Break-Even Math',
    lead: 'Groq prices Llama 3.3 70B aggressively ($0.59 in / $0.295 cached / $0.79 out) with ultra-low LPU latency. Find the exact scale where dedicated GPUs actually undercut Groq.',
    defaultCalculator: {
      selfHostedModelSlug: 'llama-3-3-70b',
      apiModelId: 'groq-llama-3-3-70b',
      dailyTokensM: 120,
      inputRatio: 0.75,
      cacheHitRate: 0.3,
      utilizationPct: 70,
      quantization: 'fp8',
    },
    keyTakeaways: [
      'With 30% prompt caching, Groq Llama 3.3 70B blends to ~$0.57/1M tokens — setting a high bar for self-hosting.',
      'Only 1x MI300X ($2.39/hr RunPod) or high-utilization 24/7 INT4 clusters undercut Groq on pure $/token above ~100M tokens/day.',
    ],
    faq: [
      {
        q: 'Can dedicated NVIDIA H100/H200 GPUs beat Groq Llama 3.3 70B on price?',
        a: 'At 50% duty cycle, Groq ($0.59/$0.79) usually beats 2x H100 SXM ($3,942/mo) and 1x H200 SXM ($2,634/mo) below 150M+ tokens/day. 1x MI300X ($1,758/mo) crosses below Groq around ~100M tokens/day at high utilization.',
      },
      {
        q: 'Why would a company self-host instead of using Groq API?',
        a: 'Custom fine-tuned weights / LoRAs (unsupported on standard Groq endpoints), strict VPC data residency, long >128k contexts, or guaranteed private capacity without shared rate limits.',
      },
      {
        q: 'Does Groq offer prompt caching discounts?',
        a: 'Yes — Groq discounts cached input tokens by 50% ($0.295/1M on Llama 3.3 70B), which is modeled directly in our calculator.',
      },
      {
        q: 'How does per-user decode speed compare between Groq LPU and vLLM on H200/B200?',
        a: 'Groq LPU leads single-stream speed (250+ tok/s/user), while vLLM on H200/B200/MI300X achieves higher aggregate throughput across large continuous batches (B=16–64).',
      },
    ],
  },
  {
    slug: 'together-ai-vs-self-hosted-gpu',
    seoTitle: 'Together AI Serverless API vs. Self-Hosted GPU Break-Even (2026)',
    seoDescription:
      'Compare Together AI Llama 3.3 70B ($1.04), Qwen 2.5 72B ($1.20), and DeepSeek-V3/R1 API bills against renting GPUs on RunPod, DigitalOcean, Vast.ai & Modal.',
    h1: 'Together AI API vs. Self-Hosted Cloud GPUs: Break-Even',
    lead: 'Together AI charges flat serverless rates ($1.04–$1.25/1M for 70B/DeepSeek-V3, $3/$7 for R1) with no prompt-cache discount. See exact daily volume where renting your own GPU saves 30–65%.',
    defaultCalculator: {
      selfHostedModelSlug: 'llama-3-3-70b',
      apiModelId: 'together-llama-3-3-70b',
      dailyTokensM: 80,
      inputRatio: 0.75,
      cacheHitRate: 0.25,
      utilizationPct: 50,
      quantization: 'fp8',
    },
    keyTakeaways: [
      'At 80M tokens/day on Llama 3.3 70B, Together AI costs $2,532/mo — already beaten by 1x MI300X RunPod ($1,758/mo, -31%), 1x MI300X DigitalOcean ($1,904/mo, -25%), and Modal 1x B200 Serverless ($1,911/mo, -25%).',
      'Because Together AI standard serverless endpoints do not discount cached prompts, input-heavy RAG and agent pipelines break even faster vs. Together than vs. Anthropic/OpenAI.',
    ],
    faq: [
      {
        q: 'At what daily volume does 1x MI300X beat Together AI Llama 3.3 70B?',
        a: 'At Together AI $1.04/1M flat rate, 1x MI300X on RunPod Secure Cloud ($1,758/mo) breaks even at ~55.5M tokens/day (~1.69B tokens/month).',
      },
      {
        q: 'When does Together AI remain cheaper than renting dedicated GPUs?',
        a: 'Below ~40M–55M tokens/day (roughly <$1,700/mo API spend), or on 671B MoEs (DeepSeek-V3) below ~400M tokens/day where an 8-GPU node fixed floor is too high.',
      },
      {
        q: 'What about Together AI DeepSeek-R1 ($3 in / $7 out)?',
        a: 'For output-heavy reasoning workloads (30% in / 70% out = $5.80/1M blended), Together AI hits $17,650/mo at just 100M tok/day — where an 8x MI300X node ($13,980/mo) already saves >$3,600/mo.',
      },
      {
        q: 'Does Modal Serverless beat Together AI on bursty 70B workloads?',
        a: 'Yes! At 80M tok/day and 50% duty cycle, Modal 1x B200 Serverless ($1,911/mo including 40% warm-tail floor) saves $621/mo (-25%) vs. Together AI with zero 24/7 commitment.',
      },
    ],
  },
  {
    slug: 'fireworks-ai-vs-self-hosted-gpu',
    seoTitle: 'Fireworks AI Serverless API vs. Self-Hosted GPU Break-Even (2026)',
    seoDescription:
      'Live break-even calculator comparing Fireworks AI Llama 3.3 70B ($0.90), Qwen 2.5 72B ($0.90), and DeepSeek-R1 ($3/$8) against RunPod, DigitalOcean & Modal GPUs.',
    h1: 'Fireworks AI API vs. Self-Hosted Cloud GPUs: Break-Even',
    lead: 'Fireworks AI delivers ultra-fast FP8 serverless inference at $0.90/1M for 70B models and $3/$8 for DeepSeek-R1. Calculate exact crossover volume against your own cloud GPUs.',
    defaultCalculator: {
      selfHostedModelSlug: 'llama-3-3-70b',
      apiModelId: 'fireworks-llama-3-3-70b',
      dailyTokensM: 90,
      inputRatio: 0.75,
      cacheHitRate: 0.2,
      utilizationPct: 55,
      quantization: 'fp8',
    },
    keyTakeaways: [
      'At $0.90/1M flat on Llama 3.3 70B & Qwen 2.5 72B, Fireworks AI undercuts Together AI by 13–25%, pushing dedicated break-even to ~64M tokens/day on 1x MI300X.',
      'On DeepSeek-R1 ($3.00 in / $8.00 out), high output pricing pulls dedicated 8-GPU break-even down below 90M tokens/day.',
    ],
    faq: [
      {
        q: 'At what volume does self-hosting beat Fireworks AI on Llama 3.3 70B ($0.90/1M)?',
        a: '1x MI300X on RunPod Secure Cloud ($1,758/mo) crosses below Fireworks AI around ~64M tokens/day (~1.95B tokens/mo); 1x H200 SXM ($2,634/mo) requires ~96M tokens/day at steady utilization.',
      },
      {
        q: 'When should I stay on Fireworks AI instead of renting RunPod or DigitalOcean GPUs?',
        a: 'Below $2,000/month API spend, or when traffic is extremely spiky (<20% duty cycle) and you do not want to manage vLLM autoscaling or LoRA hot-swapping yourself.',
      },
      {
        q: 'How does Fireworks DeepSeek-R1 ($8/1M output) compare to self-hosted 8x MI300X?',
        a: 'At 70% output share, Fireworks R1 blends to $6.50/1M ($19,784/mo at 100M tok/day), making an 8x MI300X cluster (~$13,980/mo) ~$5,800/mo cheaper.',
      },
      {
        q: 'Can I benchmark my own vLLM throughput against Fireworks latency before switching?',
        a: 'Yes — copy the 2-terminal vllm serve + vllm bench serve command from the calculator verdict bar to test real TTFT and tok/s on a 1-hour pod (~$2.39–$5.38).',
      },
    ],
  },
];

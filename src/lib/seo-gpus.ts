import type { CalculatorInput, GpuSlug } from './types';

export interface GpuPageConfig {
  slug: GpuSlug;
  seoTitle: string;
  seoDescription: string;
  h1: string;
  lead: string;
  defaultCalculator: Partial<CalculatorInput>;
  faq: { q: string; a: string }[];
}

export const GPU_PAGES: GpuPageConfig[] = [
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
      {
        q: 'Can a single NVIDIA B200 180GB serve Llama 3.3 70B or Mistral Large 4 in FP8?',
        a: 'Yes. With ~162 GB usable VRAM (90% utilization), a single B200 comfortably hosts Llama 3.3 70B FP8 (~69 GB weights) with ~80+ GB free for KV cache, and even Mistral Large 4 123B FP8 (~120 GB weights) on one chip with zero tensor-parallel overhead.',
      },
      {
        q: 'Why does Modal 1x B200 Serverless often win at 50% duty cycle?',
        a: 'Because B200 decodes ~1.6x faster than H200 and fits 70B FP8 on 1 GPU instead of 2, billed active seconds drop sharply — letting scale-to-zero B200 beat always-on 24/7 pods on bursty workday traffic even with a 40% warm-tail floor.',
      },
      {
        q: 'How many B200 GPUs are required to self-host DeepSeek-V3 or DeepSeek-R1 (671B FP8)?',
        a: 'DeepSeek-V3/R1 FP8 weights require ~656 GB plus KV cache and CUDA graphs (~740+ GB total), fitting cleanly inside a single 8x B200 NVLink 5 node (1,440 GB total VRAM, 1,296 GB usable).',
      },
    ],
  },
  {
    slug: 'mi300x',
    seoTitle: 'AMD Instinct MI300X (192GB) Cloud Pricing & LLM Break-Even Calculator (2026)',
    seoDescription:
      'Live AMD MI300X 192GB HBM3 hourly cloud pricing on RunPod ($2.39/hr), DigitalOcean ($2.59/hr), and Vultr ($3.85/hr). Compare 192GB TCO against NVIDIA H200 & H100.',
    h1: 'AMD Instinct MI300X (192GB HBM3) Cloud Pricing & Break-Even',
    lead: '192GB HBM3 and 5.3 TB/s bandwidth starting at $2.39/hr on RunPod Secure Cloud and $2.59/hr on DigitalOcean — letting a single card host 70B–123B FP8 models with massive KV-cache headroom.',
    defaultCalculator: {
      selfHostedModelSlug: 'llama-3-3-70b',
      apiModelId: 'together-llama-3-3-70b',
      dailyTokensM: 80,
      quantization: 'fp8',
      utilizationPct: 50,
      preferredGpuSlug: 'mi300x',
    },
    faq: [
      {
        q: 'Why is AMD MI300X ($2.39–$2.59/hr) so disruptive for 70B–123B LLM inference?',
        a: 'MI300X packs 192 GB HBM3 (36% more VRAM than H200 and 2.4x more than H100 80GB) at roughly one-third less per hour than H200 SXM ($3.59/hr). For Llama 3.3 70B or Mistral Large 4 in FP8, 1x MI300X replaces 2x H100 SXM while cutting monthly pod spend by over 50%.',
      },
      {
        q: 'How does the calculator account for AMD ROCm vs. NVIDIA CUDA vLLM performance?',
        a: 'We apply an explicit, conservative 0.85x ROCm/vLLM kernel efficiency factor to MI300X bandwidth and compute relative to CUDA Hopper/Blackwell, and flag every MI300X row to benchmark your exact FP8/AWQ kernels with our 1-hour vllm bench serve strip before cutover.',
      },
      {
        q: 'Can 4x or 8x AMD MI300X run DeepSeek-V3 (671B FP8)?',
        a: 'In FP8 (~656 GB weights + KV cache + CUDA overhead ≈ 740 GB), DeepSeek-V3 exceeds 4x MI300X usable VRAM (691 GB at 90%) and requires an 8x MI300X node (1,536 GB total, 1,382 GB usable), available on RunPod Secure Cloud and Vultr Bare Metal.',
      },
      {
        q: 'Which cloud providers offer single-GPU AMD MI300X without an 8-GPU minimum?',
        a: 'Both RunPod Secure Cloud ($2.39/hr live GraphQL) and DigitalOcean GPU Droplets ($2.59/hr official rate card) allow 1x MI300X on-demand provisioning, while Vultr provisions 8x MI300X Bare Metal nodes ($3.85/GPU-hr).',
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
        a: 'Yes when 1 replica handles your peak burst. On RunPod Community Cloud, 1x H200 SXM ($3.59/hr) costs 33% less than 2x H100 SXM ($5.38/hr). However, if bursty workday traffic pushes 1x H200 past sustained roofline decode throughput, replica #2 flips the cost advantage back to 2x H100 SXM or 1x MI300X.',
      },
      {
        q: 'How much faster is H200 SXM than H100 SXM for LLM token generation?',
        a: 'H200 upgrades HBM3 (3.35 TB/s) to HBM3e (4.8 TB/s), a +43% memory bandwidth increase. Since LLM decode is memory-bandwidth bound, H200 typically achieves 25%–40% higher sustained tokens/sec at matching batch sizes.',
      },
      {
        q: 'How does DigitalOcean HGX H200 pricing compare to RunPod H200?',
        a: 'DigitalOcean HGX H200 ($4.47/hr) undercuts RunPod Secure Cloud H200 ($5.29/hr) by 15.5% for tier-1 datacenter hosting, while RunPod Community Cloud ($3.59/hr) remains the cheapest single-GPU H200 entry point.',
      },
      {
        q: 'Can an 8x H200 SXM node serve DeepSeek-V3 and DeepSeek-R1 671B in FP8?',
        a: 'Yes. 8x H200 SXM delivers 1,128 GB total HBM3e (~1,015 GB usable at 90%), fitting 656 GB of FP8 weights plus over 300 GB for MLA KV cache and CUDA graphs inside a single NVLink 4 node.',
      },
    ],
  },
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
        a: 'In BF16 (~131 GB weights), Llama 3.3 70B requires at least 2x H100 80GB. In FP8 (~69 GB weights), it leaves almost zero room for KV cache and CUDA graphs on 72 GB usable VRAM — so production 16+ concurrency workloads run 2x H100 SXM (FP8) or 1x H100 SXM (INT4 AWQ).',
      },
      {
        q: 'Why is H100 SXM faster than H100 PCIe for LLM decoding?',
        a: 'LLM token generation is memory-bandwidth bound. H100 SXM delivers 3.35 TB/s HBM3 bandwidth and 900 GB/s NVLink vs. 2.0 TB/s on H100 PCIe — roughly 1.6x higher single-stream and continuous-batching decode speed.',
      },
      {
        q: 'What is the cheapest verified cloud price for 1x H100 SXM right now?',
        a: 'RunPod Community Cloud and Vast.ai verified hosts sit at the lowest hourly floor (~$2.50–$2.69/hr live), while enterprise datacenter SLAs (Lambda Labs $4.29/hr, RunPod Secure $4.39/hr, DigitalOcean $4.41/hr) cluster closely around $4.30–$4.45/hr.',
      },
      {
        q: 'At what utilization does Modal H100 Serverless beat dedicated RunPod H100 SXM?',
        a: 'Modal H100 Serverless ($4.29/hr per active second) beats 24/7 RunPod Community H100 ($2.69/hr) whenever sustained duty cycle drops below ~40–45%, and beats RunPod Secure Cloud ($4.39/hr) up to ~70% duty cycle.',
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
      {
        q: 'Why does H100 PCIe have lower decode throughput than H100 SXM?',
        a: 'H100 PCIe uses HBM2e at 2.0 TB/s memory bandwidth (same as A100 80GB) instead of H100 SXM HBM3 at 3.35 TB/s, reducing bandwidth-bound token generation speed by ~40% while still retaining native Hopper FP8 Tensor Cores.',
      },
      {
        q: 'Is 1x H100 PCIe better than 1x A100 80GB for FP8 models?',
        a: 'Yes. Even though both have 2.0 TB/s memory bandwidth, H100 PCIe executes FP8 natively in Tensor Cores without dequantization overhead, whereas A100 (Ampere) lacks native FP8 hardware support.',
      },
      {
        q: 'Should I run 4x H100 PCIe for a 70B or 235B model?',
        a: 'Avoid 4x PCIe tensor parallelism for latency-sensitive chat if NVLink SXM or 1x–2x MI300X/H200 is available: PCIe Gen5 all-reduce overhead degrades multi-GPU scaling efficiency compared to 900 GB/s NVLink 4.',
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
        a: 'NVIDIA Ampere (A100) lacks native FP8 Tensor Cores. Running FP8 weights on A100 requires software dequantization to BF16/FP16 (Marlin/W8A16), forfeiting Hopper FP8 compute throughput. Use INT4 AWQ or step up to H100/H200/MI300X for native FP8.',
      },
      {
        q: 'Can 1x A100 80GB host Llama 3.3 70B in INT4 AWQ?',
        a: 'Yes. Llama 3.3 70B INT4 weights take ~38.1 GB, leaving ~34 GB of usable VRAM (at 90% utilization) for KV cache and CUDA graphs — making 1x A100 80GB at ~$1.19–$1.39/hr one of the cheapest 70B serving rigs.',
      },
      {
        q: 'Is A100 80GB SXM4 worth paying more than A100 80GB PCIe?',
        a: 'For single-GPU serving, both share ~2.0 TB/s memory bandwidth (SXM4 is slightly faster at 2.039 TB/s vs. 1.935 TB/s PCIe). SXM4 matters mainly for 2x–8x multi-GPU NVLink 3 tensor parallelism.',
      },
      {
        q: 'When should I upgrade from A100 80GB to L40S 48GB or H100 80GB?',
        a: 'Step down to L40S 48GB ($0.79/hr) if your model is <= 32B FP8 (native Ada FP8 + lower monthly cost). Step up to H100 SXM ($2.69/hr) or MI300X ($2.39/hr) once concurrency saturates A100 throughput.',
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
        a: 'Models up to ~32B parameters in FP8 (~32 GB weights, leaving ~11 GB usable for KV cache and CUDA graphs) or 70B models split across 2x L40S in INT4. Avoid 4x+ L40S PCIe for latency-critical decoding due to 864 GB/s memory bandwidth.',
      },
      {
        q: 'Why choose L40S 48GB over RTX 4090 or RTX 5090?',
        a: 'L40S runs on enterprise datacenter servers (RunPod Secure Cloud, DigitalOcean, Vultr, Modal) with 48GB ECC memory and production SLAs — whereas RTX 4090/5090 cards are consumer GPUs restricted to community/marketplace hosts.',
      },
      {
        q: 'How much does a 24/7 L40S pod cost per month on RunPod vs. DigitalOcean?',
        a: 'On RunPod Community Cloud ($0.79/hr), 1x L40S runs ~$589/mo (including storage); RunPod Secure Cloud ($1.09/hr) is ~$808/mo; DigitalOcean L40S GPU Droplet ($1.57/hr) is ~$1,159/mo.',
      },
      {
        q: 'Does L40S support native FP8 inference in vLLM?',
        a: 'Yes. L40S uses NVIDIA Ada Lovelace architecture with native FP8 Tensor Cores (733 FP8 TFLOPS), enabling full FP8 weight and KV-cache acceleration in vLLM and SGLang.',
      },
    ],
  },
  {
    slug: 'rtx-5090',
    seoTitle: 'NVIDIA RTX 5090 (32GB) Cloud Pricing & LLM Break-Even Calculator (2026)',
    seoDescription:
      'Live RTX 5090 32GB GDDR7 cloud pricing on RunPod and Vast.ai. 1.79 TB/s bandwidth per dollar benchmarked against LLM APIs.',
    h1: 'NVIDIA RTX 5090 (32GB GDDR7) Pricing & Break-Even',
    lead: 'At 1.792 TB/s GDDR7 memory bandwidth and ~$0.50–$0.69/hr on community clouds, RTX 5090 delivers nearly A100-class decode speed at half the hourly cost for models <= 32B INT4.',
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
        a: 'Yes in INT4 (AWQ/GPTQ ~17.7 GB weights, leaving ~11 GB usable VRAM for KV cache and CUDA graphs). In FP8 (~32 GB weights), 32B overflows a single 32GB card and requires 2x RTX 5090 or 1x L40S 48GB.',
      },
      {
        q: 'Why is RTX 5090 much faster than L40S 48GB at token decoding?',
        a: 'RTX 5090 uses 512-bit GDDR7 delivering 1.792 TB/s memory bandwidth — more than double L40S GDDR6 (0.864 TB/s). For bandwidth-bound <=32B INT4 models, 1x RTX 5090 decodes roughly 2x faster at lower hourly cost.',
      },
      {
        q: 'Why does the calculator block RTX 5090 for 70B FP8 models?',
        a: 'Consumer PCIe cards are capped at 2x single-node tensor parallelism (57.6 GB usable VRAM at 90%), which cannot hold Llama 3.3 70B FP8 (~90 GB total with KV cache). Use INT4 on 2x RTX 5090 or step up to 1x MI300X / H200.',
      },
      {
        q: 'Is RTX 5090 safe for customer-facing production APIs?',
        a: 'RTX 5090 instances live on Community/Marketplace hosts without tier-3/4 enterprise SLAs. Pair stateless workers behind multi-host failover, or use L40S / H100 / MI300X Secure Cloud for strict SLA workloads.',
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
        a: 'Consumer RTX 4090 pods typically run on Community/Marketplace hosts without enterprise datacenter SLAs. For mission-critical production SLAs, pair RunPod Secure Cloud (L40S / H100 / MI300X) or multi-host failover.',
      },
      {
        q: 'Can 1x RTX 4090 24GB serve Qwen 3 32B in INT4?',
        a: 'With ~17.7 GB weights and 21.6 GB usable VRAM (90%), 1x RTX 4090 fits Qwen 3 32B INT4 only at tiny batch/context sizes (1–2 users). Multi-user serving requires 2x RTX 4090 or 1x RTX 5090 32GB.',
      },
      {
        q: 'Why does RTX 4090 cap at 2x GPUs in this calculator?',
        a: 'Splitting a 70B+ model across 4x–8x consumer PCIe RTX 4090s suffers severe PCIe all-reduce latency and rare host availability. Our unified eligibility guard caps RTX 4090 at 2x TP (43.2 GB usable VRAM).',
      },
      {
        q: 'How much does a 24/7 RTX 4090 pod cost on RunPod vs. Vast.ai?',
        a: 'Both RunPod Community and Vast.ai verified median hover around $0.34–$0.40/hr (~$260–$305/mo 24/7 including volume storage), giving the lowest fixed entry point to test self-hosted vLLM.',
      },
    ],
  },
];

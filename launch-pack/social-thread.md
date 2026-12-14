# X (Twitter) & LinkedIn Ready-to-Post Copy (Post-Super-Board Apples-to-Apples Edition)

---

## X / Twitter Thread (5 concise posts — attach `public/og-image.png` or Dark Mode screenshot to Tweet 1)

**1/**
Most "self-host vs. API" GPU calculators cheat in two ways:
1. They compare a 70B open model against a frontier API price
2. They ignore KV-cache VRAM, MoE batched expert reads, and overnight idle burn

We built an honest, apples-to-apples Cloud GPU vs. LLM API Break-Even Calculator:
https://gpubreakeven.pages.dev

**2/**
Apples-to-apples test today (`Llama 3.3 70B FP8` vs `Together AI Llama 3.3 70B` at $1.04/$1.04, 80M tok/day, 50% duty cycle):
- Together API: $2,532/mo
- Scale-to-zero Modal 1x B200 (w/ 40% warm-tail floor = 255.2h/mo): $1,911/mo (-25%)
- Cheapest 24/7 Dedicated (2x H100 SXM RunPod, $2.69/hr): $3,942/mo (+56% vs API!)

Notice the trap: 90 GB VRAM fits on 1x H200, yet 50% bursty traffic forces 2x H200 ($5,269/mo) for peak throughput — so always-on dedicated loses badly to both API and Serverless here.

**3/**
Another huge trap in MoE calculators:

DeepSeek-V3 only activates 37B params for 1 user — NOT at batch size 16.
Across 16 concurrent sequences (256 experts, top-8):
`1 - (1 - 8/256)^16 ≈ 39.8%` of routed experts get loaded every decode step (~277B params/step!).

Once you model that, you see why self-hosting 671B MoEs loses to APIs below huge sustained scale.

**4/**
Every estimate is labeled `~est. tok/s` (never fake "benchmarks") and paired with a 1-click two-terminal `vllm serve` / `vllm bench serve` command + 1-hour pod test cost (`~$5.38` on 2x H100 SXM) so you can verify throughput on real silicon before migrating.

**5/**
100% static (Astro + Preact, <2ms local math, zero login):
- Live hourly sync from RunPod GraphQL, Vast.ai, Vultr & OpenRouter + dated rate cards for Modal, DigitalOcean & Lambda
- Shareable URLs + 1-click Markdown RFC table export
- Open formulas on `/methodology`

Try your real token volume: https://gpubreakeven.pages.dev

---

## LinkedIn Post (Single high-signal CTO post)

Most "leave LLM APIs and rent GPUs" spreadsheets fail their first week in production for three concrete engineering reasons:

1. **Apples-to-oranges pricing & bursty capacity traps:** Comparing a self-hosted 70B model to a frontier API hides quality-tier tradeoffs. When you compare **Llama 3.3 70B FP8** apples-to-apples against **Together AI Llama 3.3 70B (\$1.04/\$1.04)** at 80M tokens/day and a 50% workday duty cycle:
   - Hosted API: **\$2,532/month**
   - **Serverless GPU** (Modal 1x B200, including a 40% warm-tail floor = 255.2h/mo billed): **\$1,911/month** (-25%, with +32.5% flip margin back to API).
   - Cheapest **24/7 Dedicated** cluster (**2x H100 SXM** on RunPod at \$2.69/hr): **\$3,942/month** (+56% *more* expensive than API — and while 90 GB VRAM fits on 1x H200, peak workday bursts exceed 1x H200 sustained decode throughput, pushing H200 to 2x replicas at \$5,269/mo!).
2. **MoE batched memory reads:** Under batching (`B=16`), DeepSeek-V3 loads ~40% of its 256 routed experts every step (~277B params, not 37B), making self-hosting 671B MoEs a compliance/latency decision rather than a pure cost win below massive sustained volume.
3. **Unverified throughput guesses:** Roofline numbers should be tested on real silicon before signing cluster commitments.

We built an open, zero-login **Cloud GPU vs. LLM API Break-Even Calculator** across 45 cloud GPU SKUs and 30 verified LLM APIs — complete with shareable URLs, Markdown RFC export, and copy-paste `vllm bench serve` commands to verify estimates in a 1-hour pod.

Test your exact workload: https://gpubreakeven.pages.dev (`/methodology` has every equation).

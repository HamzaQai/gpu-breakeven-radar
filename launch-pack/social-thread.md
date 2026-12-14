# X (Twitter) & LinkedIn Ready-to-Post Copy (V2 Launch Edition)

---

## X / Twitter Thread (5 concise posts — attach `public/og-image.png` to Tweet 1)

**1/**
Most "self-host vs. API" GPU spreadsheets fail in week 1 because they ignore:
1. Overnight idle burn (duty cycle)
2. KV-cache VRAM bloat
3. MoE batched expert reads

We built a free, live-priced Break-Even & VRAM Calculator across 48 GPU SKUs & 30 LLM APIs:
https://gpubreakeven.dev

**2/**
Live surprise #1 — Apples-to-apples Llama 3.3 70B FP8 vs. Together AI ($1.04/$1.04):
- At 80M tok/d (50% workday duty): Modal 1x B200 Serverless ($1,911/mo w/ 40% warm-tail floor) beats Together ($2,532/mo) while always-on 2x H100 SXM ($3,942/mo) LOSES.
- At 250M tok/d (24/7 batch OCR): 1x AMD MI300X 192GB ($2.39/hr RunPod, even w/ 0.85x ROCm penalty) hits $1,758/mo (-78% vs Together!).

**3/**
Live surprise #2 — MoE batching math:

DeepSeek-V3 only activates 37B params for 1 user — NOT at batch size 16.
Under uniform routing across 256 experts (top-8):
`1 - (1 - 8/256)^16 ≈ 39.8%` of routed experts get loaded every decode step (~277B params/step!).

Now you see why self-hosting 671B MoEs loses to APIs below huge sustained volume.

**4/**
We also shipped:
- Dedicated VRAM & KV-Cache Sizer (incl. custom model specs): https://gpubreakeven.dev/vram-calculator
- 4 1-click real-world workload presets (Coding Agents, RAG, Batch OCR, Voice/Chat)
- Copyable Markdown RFC tables & two-terminal `vllm serve` / `vllm bench serve` cmds

**5/**
100% static, zero login, hourly GitHub Actions sync:
- Public JSON API (CORS): https://gpubreakeven.dev/api/prices.json
- GPU price-drop RSS feed: https://gpubreakeven.dev/feed.xml
- Open equations & affiliate disclosure: https://gpubreakeven.dev/methodology

Test your real token volume: https://gpubreakeven.dev

---

## LinkedIn Post (Single high-signal CTO post)

Most "leave LLM APIs and rent GPUs" spreadsheets fail in production for three concrete engineering reasons:

1. **Ignoring traffic duty cycle & burst capacity:** Comparing Llama 3.3 70B FP8 apples-to-apples against Together AI ($1.04/$1.04) on today's live cloud rates:
   - At **80M tok/day (50% workday duty cycle)**: Together API costs **$2,532/mo**, Modal 1x B200 Serverless (with a 40% warm-tail floor) drops to **$1,911/mo (-25%)**, while always-on **2x H100 SXM ($3,942/mo)** loses badly to both.
   - Switch to **24/7 Batch Extraction / OCR (250M tok/day, 90% flat)**: **1x AMD MI300X 192GB ($2.39/hr on RunPod Secure Cloud, even with a conservative 0.85x ROCm efficiency penalty)** costs **$1,758/mo — saving ~$6,156/mo (-78%)** vs. Together AI.
2. **MoE batched memory reads:** Under uniform routing at batch size `B=16`, DeepSeek-V3 loads ~40% of its 256 routed experts every step (~277B params/step, not 37B), explaining why self-hosting 671B MoEs on 8-GPU nodes is rarely cheaper than APIs below massive scale.
3. **Unverified throughput guesses:** Roofline estimates should always be tested on real silicon before signing cluster commitments.

We built an open, zero-login **Cloud GPU vs. LLM API Break-Even Calculator** + dedicated **VRAM / KV-Cache Sizer** across 48 cloud GPU SKUs and 30 LLM APIs — complete with 1-click Markdown RFC reports, public JSON API (`/api/prices.json`), and copy-paste `vllm bench serve` commands:

https://gpubreakeven.dev
https://gpubreakeven.dev/vram-calculator

# Reddit Launch Posts (`r/LocalLLaMA` & `r/MachineLearning`) — V2 Fast Cross-Fire Edition

---

## 1. `r/LocalLLaMA`

**Title (78 chars):**
`DeepSeek-V3 at batch 16 reads ~277B params/step, not 37B — I built a VRAM calc`

**Body:**
"37B active" is per token. Under uniform routing across 256 routed experts (top-8), at batch size 16 the union of routed experts per layer is `1 - (1 - 8/256)^16 ≈ 39.8%` of all routed experts — so batched decoding is HBM bandwidth-bound on ~277B params/step, not 37B.

That changes which GPUs actually make sense for self-hosting vs. APIs, so I put both tools together in a free, zero-login static site:
- **VRAM & Multi-GPU Sizer (incl. custom model specs):** https://gpubreakeven.dev/vram-calculator
- **Live Cloud GPU vs. LLM API Break-Even Calculator:** https://gpubreakeven.dev

Four details built in after getting burned by naive GPU spreadsheets:
1. **Strict PCIe TP cap:** Consumer RTX 4090 / RTX 5090 cards are hard-capped at `2x PCIe TP`, which is why 8x 4090 rigs don't show up for 70B+ FP8 (fight me in the comments). Single-GPU Vast.ai marketplace prices are also never extrapolated to 4x/8x clusters.
2. **AMD MI300X 192GB live at $2.39/hr (RunPod) & $2.59/hr (DigitalOcean):** Fits Llama 3.3 70B AND Mistral Large 4 123B in FP8 on a single card. I apply an explicit **0.85x ROCm/vLLM kernel efficiency penalty** vs. CUDA Hopper — tell me if your real ROCm bench says otherwise. On our 24/7 Batch OCR preset (250M tok/day, 90% flat), 1x MI300X still beats Together AI by **-78%** ($1,758 vs $7,914/mo).
3. **Real-world workload presets + 3-way comparison (API vs. Serverless GPU vs. Dedicated Pod):** At 80M tok/day (50% workday duty cycle) on Llama 3.3 70B FP8 vs. Together ($1.04/$1.04), Modal 1x B200 Serverless ($1,911/mo with 40% warm-tail floor) beats both Together ($2,532/mo) and always-on 2x H100 SXM ($3,942/mo).
4. **Verify on real silicon:** Every scenario ships the exact two-terminal `vllm serve` + `vllm bench serve` commands + 1-hour test pod cost. Also includes a public `/api/prices.json` and `/feed.xml` RSS of GPU price drops.

*Disclosure: RunPod and DigitalOcean links are referral links; Modal and Lambda aren't, and rankings ignore commissions. All equations are open on `/methodology`.*

What models, ROCm factors, or vLLM flags should I add next?

---

## 2. `r/MachineLearning`

**Title:**
`[P] First-Principles LLM Inference Break-Even & VRAM Calculator: MoE Expert-Union Roofline, GQA/MLA KV-Cache & Serverless Warm-Tail Modeling`

**Body:**
We built an open static calculator analyzing VRAM sizing and the 3-zone cost boundary between hosted LLM APIs, warm-tail serverless GPUs, and always-on dedicated GPU clusters across 48 cloud GPU SKUs (including live AMD MI300X 192GB, B200, H200, H100, A100, L40S, RTX 5090/4090) and 30 LLM API schedules:
- Break-Even Calculator: https://gpubreakeven.dev
- Dedicated VRAM & KV-Cache Sizer: https://gpubreakeven.dev/vram-calculator
- Open JSON API & RSS Feed: https://gpubreakeven.dev/api/prices.json | https://gpubreakeven.dev/feed.xml

**Key modeling choices (`/methodology`):**
- **Memory sizing:** Exact weights (`2.0` BF16 / `1.05` FP8 / `0.58` INT4 bytes/param) + GQA or DeepSeek MLA (`61 × 576 × 2` B/tok FP16) KV-cache + 12% CUDA/activation overhead against `0.90 × VRAM`.
- **Batched MoE decode bandwidth:** Computes expected union of routed experts per decode step under uniform routing `P_shared + (P_total - P_shared) * (1 - (1 - k/E)^B)` in exact SI bytes vs. SI bytes/sec, plus an explicit 0.85x ROCm efficiency factor on MI300X.
- **Serverless warm-tail floor & flip-margin sensitivity:** Models weight-dependent scaledown floors (25%/40%/55% of active duty cycle) instead of pure compute seconds, reporting the exact `%` overhead that flips the winner.
- **Reproducibility:** Shareable URL state, 1-click Markdown RFC table export, per-offer UTC timestamps, and copyable `vllm serve` / `vllm bench serve` verification commands.

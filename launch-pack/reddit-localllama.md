# Reddit Launch Posts (`r/LocalLLaMA` & `r/MachineLearning`) — Post-Super-Board Edition

---

## 1. `r/LocalLLaMA`

**Title:**
`I built an honest Cloud GPU vs. LLM API Break-Even Calculator (models MoE batched expert-union reads, GQA/MLA KV-cache, warm-tail serverless floor & 1-hour vLLM verification cmds)`

**Body:**
Every week people ask whether renting an H100/H200/B200/L40S/RTX 5090 beats staying on hosted APIs — and most calculators either compare different quality tiers (70B vs. frontier APIs) or forget KV-cache VRAM, MoE batched expert loading, and overnight idle burn.

I built a fast static calculator pulling hourly public APIs (RunPod GraphQL, Vast.ai verified 1-GPU median, Vultr v2, OpenRouter) + dated official rate cards (Modal, RunPod Serverless, DigitalOcean, Lambda, Together, Fireworks, Groq):

**Link:** `https://gpubreakeven.pages.dev`

**4 things the real math shows (live APIs synced `2026-12-14`):**
1. **Apples-to-apples Llama 3.3 70B FP8 vs. Together AI (\$1.04/\$1.04) at 80M tokens/day (50% duty cycle):**
   - Together API: **\$2,532/mo**
   - Modal 1x B200 Serverless (with 40% warm-tail floor = 255.2h/mo billed): **\$1,911/mo** (-25%; +32.5% extra cold/idle overhead flips it back to API).
   - Cheapest 24/7 Dedicated (2x H100 SXM RunPod Community at \$2.69/hr, `~680 est. tok/s`): **\$3,942/mo** (+56% more expensive than API!). And even though 90 GB VRAM fits on 1x H200 (141 GB), squeezing 80M/d into a 50% workday duty cycle pushes 1x H200 (`~545 est. tok/s`) past peak headroom, forcing 2x H200 (\$5,269/mo).
2. **MoE batched decoding is NOT `activeParamsB`:** At batch size `B=16`, DeepSeek-V3 (256 experts, top-8) reads `1 - (1 - 8/256)^16 ≈ 39.8%` of routed experts per layer (~277B params/step, not 37B). That immediately explains why self-hosting DeepSeek-V3 on 8x H200/B200 loses to Together/DeepSeek APIs below massive sustained volume unless you need zero-data-retention compliance.
3. **No impossible consumer topologies:** Filtering RTX 4090 on 70B FP8 explicitly refuses to recommend 8x RTX 4090 (capped at 2x PCIe TP = 43.2 GB usable VRAM), and 1-GPU Vast.ai pricing is never extrapolated to multi-GPU TP clusters.
4. **Don't trust our `~est. tok/s` blindly:** Every state includes a 1-click two-terminal `vllm serve` / `vllm bench serve` command + 1-hour pod test cost (`~$5.38` on 2x H100 SXM) so you can verify throughput on real silicon.

If you switch to comparing an open-weight model against a frontier API (like Claude Sonnet 5.5), the UI explicitly tags it **`Cross-tier cost comparison · model quality differs`**.

All formulas are open on `/methodology`. What models or vLLM flags should I add next?

---

## 2. `r/MachineLearning`

**Title:**
`[P] First-Principles LLM Inference Break-Even Calculator: Dense/MoE Expert-Union Roofline, GQA/MLA KV-Cache & Serverless Warm-Tail Modeling`

**Body:**
We built an open static calculator analyzing the 3-zone cost boundary between hosted LLM APIs, warm-tail serverless GPUs, and always-on dedicated GPU clusters across 45 cloud GPU SKUs and 30 LLM API schedules: `https://gpubreakeven.pages.dev`

**Key modeling choices (`/methodology`):**
- **Memory sizing:** Exact weights (`2.0` BF16 / `1.05` FP8 / `0.58` INT4 bytes/param) + GQA or DeepSeek MLA (`61 × 576 × B_kv`) KV-cache + 12% CUDA graph/activation overhead against `0.90 × VRAM`.
- **Batched MoE decode bandwidth:** Computes expected union of routed experts per decode step `P_shared + (P_total - P_shared) * (1 - (1 - k/E)^B)` combined with active KV reads and roofline compute ceiling.
- **Serverless warm-tail floor & sensitivity:** Models weight-dependent scaledown floors (25%/40%/55% of active duty cycle) instead of pure compute seconds, reporting the exact flip margin (`+X%` overhead) whenever serverless wins.
- **Reproducibility:** Shareable URL state, per-offer `last_verified_utc` timestamps (with explicit `Cached` tags on API fallback), and copyable `vllm bench serve` verification commands.

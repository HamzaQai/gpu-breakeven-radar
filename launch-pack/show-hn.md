# Show HN — Ready-to-Post Draft (Post-Super-Board Verified Numbers)

**Title (max 80 chars):**
`Show HN: Live Cloud GPU vs. LLM API Break-Even Calculator (VRAM, MoE, Idle)`

**URL:**
`https://gpubreakeven.pages.dev` *(replace with custom `.dev` domain only after validation; run `npm run check-launch-ready` first!)*

---

## First Comment (Post immediately after submission — apples-to-apples engineer tone, zero fluff)

Hi HN,

I built a zero-backend, client-side break-even calculator that answers a question teams keep getting wrong in back-of-the-envelope spreadsheets: **at what daily token volume and traffic duty cycle is it actually cheaper to self-host an open-weight model on cloud GPUs (RunPod, Vast.ai, Lambda, DigitalOcean, Vultr, Modal) instead of paying the same model's hosted API?**

Default apples-to-apples scenario right on load (**Llama 3.3 70B Instruct FP8 vs. Together AI Llama 3.3 70B at \$1.04/\$1.04**, 80M tokens/day, 3:1 input/output, 50% traffic duty cycle, 16 concurrent 4k-context requests, prices verified `2026-12-13`):
- **Together AI Hosted API:** **\$2,532/mo** (`$1.040/1M`)
- **Dedicated 1x H200 SXM (RunPod Community, \$3.59/hr):** **\$2,634/mo** (`~582 est. tok/s` roofline) — notice **API stays slightly cheaper** at 50% duty cycle because 1x H200 hits capacity right around 80M/d under 12h/day bursts, whereas 1x H200 (141GB) still beats 2x H100 SXM (\$3,942/mo) by 33% thanks to fitting 90.0 GB VRAM (69 GB FP8 weights + 10 GB KV cache + 11 GB CUDA graphs) on a single chip.
- **Scale-to-zero Serverless (Modal 1x B200, 40% warm-tail floor = 241.6h/mo billed):** **\$1,810/mo** (`-29%` vs. API; `+39.9%` extra idle/cold overhead flips the winner back to API).

Four details we modeled after getting burned by naive GPU calculators:
1. **MoE batched expert-union bandwidth:** Under continuous batching of size `B`, decoding doesn't read just `activeParamsB` — it reads the union of routed experts across the batch: `P_shared + (P_total - P_shared) * (1 - (1 - k/E)^B)`. For DeepSeek-V3 (256 experts, top-8, B=16), that's ~277B params/step, not 37B — which honestly shows why self-hosting DeepSeek-V3 on 8x H200/B200 rarely beats hosted APIs on raw price below massive sustained volume.
2. **Serverless warm-tail floor + flip-margin sensitivity:** Pure compute-second billing ignores scaledown keep-alive windows for 70GB–700GB weights. We model a 25%–55% warm-tail floor by model size and print the exact `%` overhead that flips the winner.
3. **Strict hardware/market eligibility guards:** Consumer RTX 4090/5090 cards cap at `2x PCIe TP` (so filtering RTX 4090 on 70B FP8 returns 0 eligible topologies instead of recommending an impossible 8x 4090 cluster), and 1-GPU marketplace feeds (Vast.ai) are never extrapolated to multi-GPU clusters.
4. **Verify our `~est. tok/s` yourself:** Every scenario prints the 1-hour pod test cost (e.g., `1x H200 on RunPod ≈ $3.59`) + a 1-click copyable `vllm bench serve` command so you can benchmark real hardware instead of trusting roofline math.

**Implementation:** 100% static Astro + Preact (~27 KB gzipped JS, `<2ms` recalc, zero PII), hourly GitHub Actions sync from official public APIs (RunPod GraphQL, Vast.ai bundles median, Vultr REST v2, OpenRouter) + timestamped rate cards (Modal, DigitalOcean, Lambda, Together, Fireworks, Groq), per-offer verification dates + cached-fallback labeling, shareable URLs, and 1-click Markdown RFC table export. All formulas and disclosures are open on `/methodology`.

Curious where our roofline estimates differ from your production vLLM/SGLang numbers — especially KV-cache overhead (`12% + 1.5 GB`) and serverless scaledown windows.

# Show HN — Ready-to-Post Draft (V2 Fast Cross-Fire Edition — 14:30 Launch)

**Title (78 chars):**
`Show HN: GPU vs. API break-even calculator for LLM inference, with live prices`

**URL:**
`https://gpubreakeven.dev`

---

## First Comment (Post immediately after submission — zero hype, verifiable on load)

Hi HN,

I kept seeing "just self-host it" vs. "APIs are cheaper" threads with no numbers, so I built the calculator.

It pulls live $/hr every 4 hours via GitHub Actions (RunPod GraphQL, Vast.ai verified 1-GPU median, Vultr REST v2, OpenRouter) plus dated rate cards (Modal, DigitalOcean, Lambda, Together, Fireworks, Groq), and models throughput from HBM memory bandwidth, traffic duty cycle, and prompt cache hits.

Three surprises that popped out of the live data today (`2026-12-14`, apples-to-apples **Llama 3.3 70B FP8 vs. Together AI at $1.04/$1.04**):
- **Default 80M tok/day at 50% duty cycle:** Together API is **$2,532/mo**, Modal 1x B200 Serverless (with a 40% warm-tail floor = 255.2h/mo billed) beats it at **$1,911/mo (-25%; +32.5% extra overhead flips back to API)**, while always-on **2x H100 SXM ($3,942/mo)** and **2x H200 SXM ($5,269/mo)** both lose badly — because squeezing 80M/d into a 12h workday burst pushes 1x H200 past sustained decode roofline.
- **24/7 Batch Extraction / OCR preset (250M tok/day, 90% flat duty cycle):** **1x AMD MI300X 192GB on RunPod Secure Cloud ($2.39/hr)** comes in at **$1,758/mo (-78% vs. Together $7,914/mo)**, even after applying a conservative **0.85x ROCm/vLLM kernel efficiency penalty**.
- **MoE batched decoding (DeepSeek-V3):** "37B active" is per token. Under uniform routing across 256 routed experts (top-8) at batch size `B=16`, decoding touches `1 - (1 - 8/256)^16 ≈ 39.8%` of routed experts per layer (~277B params/step). That explains why self-hosting 671B MoEs on 8x H200/B200/MI300X rarely beats APIs on raw price below massive sustained volume.

Also included:
- Dedicated VRAM & KV-cache sizer (`/vram-calculator`, supports custom model dimensions + strict 2x PCIe TP cap blocking impossible 8x RTX 4090 rigs).
- 1-click **Copy Markdown Report** (RFC/Jira/Slack ready), shareable URL permalinks, copyable two-terminal `vllm serve` + `vllm bench serve` commands to test real silicon in a 1-hour pod, plus open `/api/prices.json` and `/feed.xml` price-drop RSS.

**Disclosure:** RunPod, DigitalOcean, and Vultr links are referral links; Modal and Lambda aren't, and rankings are 100% formula-driven regardless. Every formula is open on `/methodology` — tell me where our roofline model or warm-tail assumptions are wrong against your production vLLM/SGLang numbers.

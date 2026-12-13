# GPU Break-Even Radar

**Live Cloud GPU & AI Inference Break-Even Calculator** comparing pay-per-token LLM APIs (OpenAI, Anthropic, Google Gemini, DeepSeek, Together AI, Fireworks AI, Groq) against dedicated & scale-to-zero Cloud GPUs (RunPod, Vast.ai, Lambda Labs, DigitalOcean, Vultr, Modal).

## Highlights
- **0 EUR/month static hosting** (Astro 5 Static SSG + Preact island, ~25 KB gzipped JS, Cloudflare Pages ready).
- **Automated hourly live pricing pipeline** (`scripts/fetch_prices.py` + `.github/workflows/update-prices.yml`) consuming official zero-auth public APIs (**RunPod GraphQL**, **Vast.ai Verified Bundles**, **Vultr v2 REST**, **OpenRouter Models API**) plus audited official rate cards (**Modal**, **DigitalOcean**, **Lambda Labs**, **Together AI**, **Fireworks**, **Groq**) with strict schema & outlier guardrails.
- **Real ML systems math** (`src/lib/calculator.ts`): BF16/FP8/INT4 weights, exact GQA & DeepSeek MLA KV-cache VRAM sizing, 12% CUDA overhead, Ampere non-native FP8 detection, traffic duty cycle / idle burn, prompt caching discounts, and 3-zone comparison (**API vs. Scale-to-Zero Serverless vs. Dedicated Cloud GPU**).
- **33 static SEO & GEO pages** (`/`, `/prices`, `/methodology`, 8 `/gpu/*`, 12 `/breakeven/*`, 10 `/compare/*`) + `sitemap.xml`, `robots.txt` (allowing `GPTBot`, `OAI-SearchBot`, `PerplexityBot`, `ClaudeBot`), and `llms.txt`.

## Commands
```bash
npm install
npm run fetch-prices      # Sync live public GPU & API pricing + update price_history.json
npm run validate-prices   # Validate data/prices.json schema & outlier bounds
npm test                  # Run Vitest unit suite (VRAM, KV-cache, break-even, schema, URLs)
python -m unittest discover -s tests -p "test_*.py" -v  # Pipeline atomic fallback tests
npm run typecheck         # Astro + TypeScript strict check
npm run build             # Build 33 static HTML routes into dist/
npm run preview           # Preview static production build locally
```

## Affiliate & Editorial Policy
Outbound partner links are centralized in `config/affiliates.json` and tagged `rel="sponsored noopener noreferrer"`. Providers without affiliate programs (Modal, Lambda Labs) remain included neutrally (`rel="noopener noreferrer"`) and rank #1 whenever the formula favors them.

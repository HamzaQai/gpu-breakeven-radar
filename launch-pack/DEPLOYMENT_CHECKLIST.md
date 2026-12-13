# Deployment, Affiliate Activation & Super Board Kill-Gate Checklist (0 EUR Launch)

## Step 0 — Mandatory Super Board Pre-Launch Gate (`NO-GO` until Green!)
Before posting on Show HN / Reddit, run:
```powershell
cd C:\Antigravity\gpu-breakeven-radar
npm run check-launch-ready
```
- **Hard Blocker (Revenue Gate):** `config/affiliates.json` MUST have **at least 1 real partner ID** replacing `REPLACE_*` (RunPod self-serve referral takes ~2 min; Vultr Affiliate & Vast.ai self-serve same day; DigitalOcean CJ takes a few days).
- Note: Any provider whose `affiliate_id` still starts with `REPLACE_` automatically emits a **clean direct link (`rel="noopener noreferrer"`, NO `sponsored`)** so we never look commercial without earning commissions.

---

## Step 1 — Free Hosting on Cloudflare Pages (0 EUR / month)
1. Push `C:\Antigravity\gpu-breakeven-radar` to GitHub:
   ```powershell
   cd C:\Antigravity\gpu-breakeven-radar
   git init
   git add .
   git commit -m "feat: launch GPU Break-Even Radar v2 (Super Board hardened)"
   git branch -M main
   git remote add origin https://github.com/<your-handle>/gpu-breakeven-radar.git
   git push -u origin main
   ```
2. Trigger **GitHub → Actions → Hourly Live GPU & LLM Price Sync → Run workflow** to verify live CI sync.
3. Connect GitHub repo in **Cloudflare Dashboard → Workers & Pages → Pages → Connect to Git**:
   - **Framework preset:** `Astro` | **Build command:** `npm run build` | **Output:** `dist`
   - Enable **Cloudflare Web Analytics** (free, cookie-less, 0 PII) to track visitor counts & Show HN spike.
   - `public/_headers` automatically applies strict security headers (`X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`) and immutable asset caching.
4. **Domain Gate (10–12 EUR ONLY after `*.pages.dev` + first partner attribution click verified):**
   - Buy 1 `.dev` or `.com` via **Cloudflare Registrar (~10–12 EUR/yr)**, update `site:` in `astro.config.mjs`, attach to Cloudflare Pages.

---

## Step 2 — Affiliate Program Signups & Centralized Activation (`config/affiliates.json`)

| Provider | Program & Terms | Signup URL | Field in `config/affiliates.json` |
|---|---|---|---|
| **RunPod** | Self-serve referral (day 1 credits) → **PartnerStack 10% cash recurring (6 mo)** after 25 paying referrals; applies to Pods & Serverless | `https://www.runpod.io/console/user/settings` | `providers.runpod.affiliate_id` |
| **Vultr** | **\$35–\$100 CPA** per active 30+ day customer (30-day cookie) | `https://www.vultr.com/affiliate/` | `providers.vultr.affiliate_id` |
| **DigitalOcean** | **CJ Affiliate 10% cash recurring (12 mo)** on GPU Droplets | `https://www.digitalocean.com/affiliates` | `providers.digitalocean.affiliate_id` |
| **Vast.ai** | Compute credit referral (**strictly NO brand-keyword SEA ads**) | `https://cloud.vast.ai/account/` | `providers.vastai.affiliate_id` |
| **Modal / Lambda** | Neutral editorial (`is_affiliate: false`, no `sponsored`) | N/A | Leave `null` |

After pasting real ID(s), run `npm run check-launch-ready` → confirm **STATUS: GREEN** → run `npm test && npm run build` → push to trigger Cloudflare Pages redeploy!

---

## Step 3 — Zero-Cost Launch Sequence
1. **Day 0 (Tue–Thu, 14:00–16:00 UTC):** Post `launch-pack/show-hn.md` + First Comment on Hacker News, AND `launch-pack/reddit-localllama.md` on `r/LocalLLaMA`.
2. **Day 1:** Publish X thread + LinkedIn post (`launch-pack/social-thread.md`) with `public/og-image.png` / Dark Mode chart screenshot.
3. **Day 1:** Submit `sitemap.xml` to **Google Search Console** & **Bing Webmaster Tools** (feeds ChatGPT Search).
4. **Day 3:** Post `[P]` summary on `r/MachineLearning` incorporating any community feedback from HN.

---

## Step 4 — Super Board Objective Kill-Gates (Logged in `C:\Antigravity\market-watch\cli.py`)
- **Pre-Launch Stop Gate:** NO public launch if `npm run check-launch-ready` fails (`0` real partner IDs) or any test fails.
- **J+7 Post-Launch Gate (Show HN + Reddit):** `< 1,000` qualified visitors **OR** `< 5%` outbound CTR → **1 single surgical iteration** on angle/presets/hook.
- **J+30 / 100 Outbound Clicks Gate (Super Board strict bar):** After 30 days (or 2,000 visitors / 100 attributed outbound clicks post-conversion window): `0 EUR` verified affiliate commissions AND `0` referred signups with spend → **KILL affiliate track** (either pivot to paid live price-data API/MCP only if `>= 3` inbound requests, or archive cleanly at ≤ 15 EUR sunk cost).

"""Live Cloud GPU & LLM API Pricing Fetcher (Zero-Auth Public Endpoints + Verified Static Grids).

Guarantees:
- Never invents prices or fabricates benchmarks.
- Strict schema & outlier validation before touching data/prices.json.
- Atomic file replacement; if a live source is temporarily down, preserves the last verified entries
  for that source with their original last_verified_utc timestamp (never silently fakes freshness).
- Tracks daily historical prices in data/price_history.json for transparent price-drop auditing.
"""

from __future__ import annotations

import json
import os
import statistics
import sys
import urllib.error
import urllib.parse
import urllib.request
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

from validate_prices import validate_prices_payload

ROOT_DIR = Path(__file__).resolve().parent.parent
DATA_DIR = ROOT_DIR / "data"
STATIC_RATES_PATH = DATA_DIR / "verified_static_rates.json"
PRICES_PATH = DATA_DIR / "prices.json"
HISTORY_PATH = DATA_DIR / "price_history.json"

USER_AGENT = "GPU-BreakEven-Radar/1.0 (+https://gpubreakeven.dev/methodology)"

RUNPOD_GPU_MAP: dict[str, tuple[str, str]] = {
    "NVIDIA B200": ("b200", "NVIDIA B200"),
    "NVIDIA H200": ("h200-sxm", "NVIDIA H200 SXM"),
    "NVIDIA H100 80GB HBM3": ("h100-sxm", "NVIDIA H100 SXM"),
    "NVIDIA H100 PCIe": ("h100-pcie", "NVIDIA H100 PCIe"),
    "NVIDIA A100-SXM4-80GB": ("a100-80gb", "NVIDIA A100 80GB SXM"),
    "NVIDIA A100 80GB PCIe": ("a100-80gb", "NVIDIA A100 80GB PCIe"),
    "NVIDIA L40S": ("l40s", "NVIDIA L40S"),
    "NVIDIA GeForce RTX 5090": ("rtx-5090", "NVIDIA RTX 5090"),
    "NVIDIA GeForce RTX 4090": ("rtx-4090", "NVIDIA RTX 4090"),
    "AMD Instinct MI300X OAM": ("mi300x", "AMD Instinct MI300X"),
}

VAST_GPU_MAP: dict[str, tuple[str, str, int, int]] = {
    # vast_name -> (gpu_slug, display_name, expected_vram_gb, min_vram_mb)
    "B200": ("b200", "NVIDIA B200", 180, 160000),
    "H200": ("h200-sxm", "NVIDIA H200 SXM", 141, 130000),
    "H100 SXM": ("h100-sxm", "NVIDIA H100 SXM", 80, 76000),
    "H100 PCIE": ("h100-pcie", "NVIDIA H100 PCIe", 80, 76000),
    "A100 SXM4": ("a100-80gb", "NVIDIA A100 80GB SXM", 80, 76000),
    "L40S": ("l40s", "NVIDIA L40S", 48, 44000),
    "RTX 5090": ("rtx-5090", "NVIDIA RTX 5090", 32, 30000),
    "RTX 4090": ("rtx-4090", "NVIDIA RTX 4090", 24, 22000),
}

OPENROUTER_TRACKED_MODELS: dict[str, dict[str, str]] = {
    "openai/gpt-6.2-sol": {
        "model_slug": "gpt-6-2-sol",
        "provider": "OpenAI",
        "display_name": "GPT-6.2 Sol",
        "category": "proprietary",
        "official_url": "https://openai.com/api/pricing/",
    },
    "openai/gpt-6.2-astra": {
        "model_slug": "gpt-6-2-astra",
        "provider": "OpenAI",
        "display_name": "GPT-6.2 Astra",
        "category": "proprietary",
        "official_url": "https://openai.com/api/pricing/",
    },
    "openai/gpt-6-luna": {
        "model_slug": "gpt-6-luna",
        "provider": "OpenAI",
        "display_name": "GPT-6 Luna",
        "category": "proprietary",
        "official_url": "https://openai.com/api/pricing/",
    },
    "openai/gpt-5": {
        "model_slug": "gpt-5",
        "provider": "OpenAI",
        "display_name": "GPT-5",
        "category": "proprietary",
        "official_url": "https://openai.com/api/pricing/",
    },
    "openai/gpt-4o": {
        "model_slug": "gpt-4o",
        "provider": "OpenAI",
        "display_name": "GPT-4o",
        "category": "proprietary",
        "official_url": "https://openai.com/api/pricing/",
    },
    "anthropic/claude-sonnet-5.5": {
        "model_slug": "claude-sonnet-5-5",
        "provider": "Anthropic",
        "display_name": "Claude Sonnet 5.5",
        "category": "proprietary",
        "official_url": "https://platform.claude.com/docs/en/pricing",
    },
    "anthropic/claude-opus-5.5": {
        "model_slug": "claude-opus-5-5",
        "provider": "Anthropic",
        "display_name": "Claude Opus 5.5",
        "category": "proprietary",
        "official_url": "https://platform.claude.com/docs/en/pricing",
    },
    "anthropic/claude-haiku-5.5": {
        "model_slug": "claude-haiku-5-5",
        "provider": "Anthropic",
        "display_name": "Claude Haiku 5.5",
        "category": "proprietary",
        "official_url": "https://platform.claude.com/docs/en/pricing",
    },
    "google/gemini-4-carbon": {
        "model_slug": "gemini-4-carbon",
        "provider": "Google",
        "display_name": "Gemini 4 Carbon",
        "category": "proprietary",
        "official_url": "https://ai.google.dev/pricing",
    },
    "google/gemini-4-neon": {
        "model_slug": "gemini-4-neon",
        "provider": "Google",
        "display_name": "Gemini 4 Neon",
        "category": "proprietary",
        "official_url": "https://ai.google.dev/pricing",
    },
    "google/gemini-3.6-flash": {
        "model_slug": "gemini-3-6-flash",
        "provider": "Google",
        "display_name": "Gemini 3.6 Flash",
        "category": "proprietary",
        "official_url": "https://ai.google.dev/pricing",
    },
    "deepseek/deepseek-v4.1-flash": {
        "model_slug": "deepseek-v4-flash",
        "provider": "DeepSeek",
        "display_name": "DeepSeek V4.1 Flash",
        "category": "open_weight_api",
        "official_url": "https://api-docs.deepseek.com/",
    },
    "deepseek/deepseek-v4-pro-0813": {
        "model_slug": "deepseek-v4-pro",
        "provider": "DeepSeek",
        "display_name": "DeepSeek V4 Pro",
        "category": "open_weight_api",
        "official_url": "https://api-docs.deepseek.com/",
    },
    "deepseek/deepseek-chat-v3.1": {
        "model_slug": "deepseek-v3",
        "provider": "DeepSeek",
        "display_name": "DeepSeek-V3.1 (API)",
        "category": "open_weight_api",
        "official_url": "https://api-docs.deepseek.com/",
    },
    "deepseek/deepseek-r1-0528": {
        "model_slug": "deepseek-r1",
        "provider": "DeepSeek",
        "display_name": "DeepSeek-R1 (API)",
        "category": "open_weight_api",
        "official_url": "https://api-docs.deepseek.com/",
    },
    "meta-llama/llama-3.3-70b-instruct": {
        "model_slug": "llama-3-3-70b",
        "provider": "OpenRouter / Meta",
        "display_name": "Llama 3.3 70B Instruct (API)",
        "category": "open_weight_api",
        "official_url": "https://openrouter.ai/meta-llama/llama-3.3-70b-instruct",
    },
    "meta-llama/llama-4-maverick": {
        "model_slug": "llama-4-maverick",
        "provider": "OpenRouter / Meta",
        "display_name": "Llama 4 Maverick 400B (API)",
        "category": "open_weight_api",
        "official_url": "https://openrouter.ai/meta-llama/llama-4-maverick",
    },
    "meta-llama/llama-4-scout": {
        "model_slug": "llama-4-scout",
        "provider": "OpenRouter / Meta",
        "display_name": "Llama 4 Scout 109B (API)",
        "category": "open_weight_api",
        "official_url": "https://openrouter.ai/meta-llama/llama-4-scout",
    },
    "qwen/qwen-2.5-72b-instruct": {
        "model_slug": "qwen-2-5-72b",
        "provider": "OpenRouter / Qwen",
        "display_name": "Qwen 2.5 72B Instruct (API)",
        "category": "open_weight_api",
        "official_url": "https://openrouter.ai/qwen/qwen-2.5-72b-instruct",
    },
    "qwen/qwen3-235b-a22b-2507": {
        "model_slug": "qwen-3-235b",
        "provider": "OpenRouter / Qwen",
        "display_name": "Qwen 3 235B-A22B (API)",
        "category": "open_weight_api",
        "official_url": "https://openrouter.ai/qwen/qwen3-235b-a22b-2507",
    },
    "qwen/qwen3-32b": {
        "model_slug": "qwen-3-32b",
        "provider": "OpenRouter / Qwen",
        "display_name": "Qwen 3 32B Dense (API)",
        "category": "open_weight_api",
        "official_url": "https://openrouter.ai/qwen/qwen3-32b",
    },
    "mistralai/mistral-large-4-0": {
        "model_slug": "mistral-large-4",
        "provider": "Mistral",
        "display_name": "Mistral Large 4 (API)",
        "category": "open_weight_api",
        "official_url": "https://openrouter.ai/mistralai/mistral-large-4-0",
    },
}


def utc_now_iso() -> str:
    return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def http_json(url: str, data: bytes | None = None, headers: dict[str, str] | None = None, timeout: int = 20) -> Any:
    hdrs = {"User-Agent": USER_AGENT, "Accept": "application/json"}
    if headers:
        hdrs.update(headers)
    req = urllib.request.Request(url, data=data, headers=hdrs)
    with urllib.request.urlopen(req, timeout=timeout) as resp:
        return json.loads(resp.read().decode("utf-8"))


def fetch_runpod(now_iso: str) -> list[dict[str, Any]]:
    query = {
        "query": """
        {
          gpuTypes {
            id
            displayName
            memoryInGb
            securePrice
            communityPrice
            secureCloud
            communityCloud
            lowestPrice(input: { gpuCount: 1 }) {
              uninterruptablePrice
              stockStatus
            }
          }
        }
        """
    }
    res = http_json(
        "https://api.runpod.io/graphql",
        data=json.dumps(query).encode("utf-8"),
        headers={"Content-Type": "application/json"},
    )
    gpu_types = res.get("data", {}).get("gpuTypes", [])
    if not gpu_types:
        raise RuntimeError("RunPod GraphQL returned empty gpuTypes")

    offers: list[dict[str, Any]] = []
    for g in gpu_types:
        gid = g.get("id", "")
        if gid not in RUNPOD_GPU_MAP:
            continue
        gpu_slug, gpu_name = RUNPOD_GPU_MAP[gid]
        vram = int(g.get("memoryInGb") or 0)
        stock = (g.get("lowestPrice") or {}).get("stockStatus") or "Unknown"
        variant_suffix = "-pcie" if "PCIe" in gid and gpu_slug == "a100-80gb" else ""

        if g.get("communityCloud") and isinstance(g.get("communityPrice"), (int, float)) and g["communityPrice"] > 0.05:
            offers.append(
                {
                    "id": f"runpod-community-{gpu_slug}{variant_suffix}",
                    "provider": "runpod",
                    "provider_name": "RunPod",
                    "tier": "Community Cloud",
                    "billing_mode": "dedicated_hourly",
                    "gpu_slug": gpu_slug,
                    "gpu_name": gpu_name,
                    "vram_gb": vram,
                    "price_per_hour": round(float(g["communityPrice"]), 4),
                    "min_gpus": 1,
                    "stock_status": stock,
                    "source_type": "live_api",
                    "source_url": "https://www.runpod.io/pricing",
                    "api_endpoint": "https://api.runpod.io/graphql",
                    "last_verified_utc": now_iso,
                    "notes": "Billed per second on RunPod Community Cloud (verified third-party hosts).",
                }
            )
        if g.get("secureCloud") and isinstance(g.get("securePrice"), (int, float)) and g["securePrice"] > 0.05:
            offers.append(
                {
                    "id": f"runpod-secure-{gpu_slug}{variant_suffix}",
                    "provider": "runpod",
                    "provider_name": "RunPod",
                    "tier": "Secure Cloud",
                    "billing_mode": "dedicated_hourly",
                    "gpu_slug": gpu_slug,
                    "gpu_name": gpu_name,
                    "vram_gb": vram,
                    "price_per_hour": round(float(g["securePrice"]), 4),
                    "min_gpus": 1,
                    "stock_status": stock,
                    "source_type": "live_api",
                    "source_url": "https://www.runpod.io/pricing",
                    "api_endpoint": "https://api.runpod.io/graphql",
                    "last_verified_utc": now_iso,
                    "notes": "Tier-3/4 datacenter SLA on RunPod Secure Cloud; billed per second.",
                }
            )
    if len(offers) < 6:
        raise RuntimeError(f"RunPod parsed too few valid GPU offers ({len(offers)})")
    return offers


def fetch_vastai(now_iso: str) -> list[dict[str, Any]]:
    query_obj = {
        "verified": {"eq": True},
        "rentable": {"eq": True},
        "num_gpus": {"eq": 1},
        "limit": 500,
    }
    q_enc = urllib.parse.quote(json.dumps(query_obj))
    res = http_json(f"https://console.vast.ai/api/v0/bundles/?q={q_enc}")
    raw_offers = res.get("offers", [])
    if not raw_offers:
        raise RuntimeError("Vast.ai API returned empty offers")

    buckets: dict[str, list[float]] = {}
    for o in raw_offers:
        gname = o.get("gpu_name")
        if gname not in VAST_GPU_MAP:
            continue
        gpu_slug, _, expected_vram, min_vram_mb = VAST_GPU_MAP[gname]
        vram_mb = o.get("gpu_ram") or 0
        # Exclude modified/non-standard VRAM cards when comparing standard SKUs (e.g. 48GB modded 4090)
        if vram_mb < min_vram_mb:
            continue
        if gpu_slug == "rtx-4090" and vram_mb > 28000:
            continue
        dph = o.get("dph_total")
        if isinstance(dph, (int, float)) and 0.05 <= dph <= 50.0:
            buckets.setdefault(gname, []).append(float(dph))

    offers: list[dict[str, Any]] = []
    for gname, prices in sorted(buckets.items()):
        gpu_slug, display_name, expected_vram, _ = VAST_GPU_MAP[gname]
        prices.sort()
        median_price = round(statistics.median(prices), 3)
        p25_price = round(prices[len(prices) // 4], 3)
        offers.append(
            {
                "id": f"vastai-verified-{gpu_slug}",
                "provider": "vastai",
                "provider_name": "Vast.ai",
                "tier": f"Verified Marketplace (Median of {len(prices)})",
                "billing_mode": "dedicated_hourly",
                "gpu_slug": gpu_slug,
                "gpu_name": display_name,
                "vram_gb": expected_vram,
                "price_per_hour": median_price,
                "price_p25_per_hour": p25_price,
                "sample_size": len(prices),
                "min_gpus": 1,
                "max_verified_gpus": 1,
                "source_type": "live_api",
                "source_url": "https://vast.ai/pricing",
                "api_endpoint": "https://console.vast.ai/api/v0/bundles/",
                "last_verified_utc": now_iso,
                "notes": f"Live median across {len(prices)} verified 1-GPU hosts (p25: ${p25_price:.2f}/hr).",
            }
        )
    if len(offers) < 4:
        raise RuntimeError(f"Vast.ai parsed too few GPU buckets ({len(offers)})")
    return offers


def fetch_vultr(now_iso: str) -> list[dict[str, Any]]:
    vcg = http_json("https://api.vultr.com/v2/plans?type=vcg").get("plans", [])
    vbm = http_json("https://api.vultr.com/v2/plans-metal").get("plans_metal", [])
    offers: list[dict[str, Any]] = []

    for p in vcg:
        if p.get("gpu_type") == "NVIDIA_L40S" and p.get("gpu_vram_gb") == 48:
            hourly = float(p.get("hourly_cost", 0))
            if hourly > 0:
                offers.append(
                    {
                        "id": "vultr-cloud-l40s",
                        "provider": "vultr",
                        "provider_name": "Vultr",
                        "tier": "Cloud GPU",
                        "billing_mode": "dedicated_hourly",
                        "gpu_slug": "l40s",
                        "gpu_name": "NVIDIA L40S",
                        "vram_gb": 48,
                        "price_per_hour": round(hourly, 3),
                        "min_gpus": 1,
                        "source_type": "live_api",
                        "source_url": "https://www.vultr.com/pricing/#cloud-gpu",
                        "api_endpoint": "https://api.vultr.com/v2/plans?type=vcg",
                        "last_verified_utc": now_iso,
                        "notes": "Single-GPU Vultr Cloud GPU L40S instance.",
                    }
                )
                break

    bm_targets = {
        "vbm-48c-1024gb-4-a100-gpu": ("a100-80gb", "NVIDIA A100 80GB PCIe", 80, 4),
        "vbm-112c-2048gb-8-h100-gpu": ("h100-sxm", "NVIDIA H100 SXM", 80, 8),
        "vbm-256c-3072gb-8-b200-gpu": ("b200", "NVIDIA B200", 192, 8),
        "vbm-256c-2048gb-8-mi300x-gpu": ("mi300x", "AMD Instinct MI300X", 192, 8),
    }
    for p in vbm:
        pid = p.get("id", "")
        if pid in bm_targets:
            gpu_slug, gpu_name, per_gpu_vram, num_gpus = bm_targets[pid]
            node_hr = float(p.get("hourly_cost", 0))
            if node_hr > 0:
                per_gpu_hr = round(node_hr / num_gpus, 3)
                offers.append(
                    {
                        "id": f"vultr-bm-{gpu_slug}",
                        "provider": "vultr",
                        "provider_name": "Vultr",
                        "tier": f"Bare Metal ({num_gpus}x Node)",
                        "billing_mode": "dedicated_hourly",
                        "gpu_slug": gpu_slug,
                        "gpu_name": gpu_name,
                        "vram_gb": per_gpu_vram,
                        "price_per_hour": per_gpu_hr,
                        "min_gpus": num_gpus,
                        "source_type": "live_api",
                        "source_url": "https://www.vultr.com/pricing/#cloud-gpu",
                        "api_endpoint": "https://api.vultr.com/v2/plans-metal",
                        "last_verified_utc": now_iso,
                        "notes": f"Bare-metal {num_gpus}-GPU node (${node_hr:.2f}/hr total -> ${per_gpu_hr:.2f}/GPU-hr).",
                    }
                )
    if not offers:
        raise RuntimeError("Vultr API returned no matched GPU plans")
    return offers


def fetch_openrouter(now_iso: str) -> list[dict[str, Any]]:
    res = http_json("https://openrouter.ai/api/v1/models")
    models = res.get("data", [])
    by_id = {m.get("id"): m for m in models if isinstance(m, dict) and m.get("id")}
    api_models: list[dict[str, Any]] = []

    for or_id, meta in OPENROUTER_TRACKED_MODELS.items():
        m = by_id.get(or_id)
        if not m:
            continue
        pr = m.get("pricing") or {}
        try:
            pin = round(float(pr["prompt"]) * 1_000_000, 4)
            pout = round(float(pr["completion"]) * 1_000_000, 4)
            raw_cache = pr.get("input_cache_read")
            pcache = round(float(raw_cache) * 1_000_000, 4) if raw_cache not in (None, "", "0") else None
        except (KeyError, ValueError, TypeError):
            continue
        if pin <= 0 or pout <= 0:
            continue
        ctx = int(m.get("context_length") or 128000)
        api_models.append(
            {
                "id": f"openrouter-{meta['model_slug']}",
                "openrouter_id": or_id,
                "model_slug": meta["model_slug"],
                "provider": meta["provider"],
                "display_name": meta["display_name"],
                "category": meta["category"],
                "input_per_1m": pin,
                "output_per_1m": pout,
                "cached_input_per_1m": pcache,
                "context_length": ctx,
                "source_type": "live_api",
                "source_url": meta["official_url"],
                "api_endpoint": "https://openrouter.ai/api/v1/models",
                "last_verified_utc": now_iso,
            }
        )
    if len(api_models) < 10:
        raise RuntimeError(f"OpenRouter returned too few tracked models ({len(api_models)})")
    return api_models


# Novita publishes its serverless catalog on an unauthenticated JSON endpoint. Only models that
# endpoint actually lists may be shown: never hand-enter a Novita price in verified_static_rates.json.
NOVITA_MODELS_URL = "https://api.novita.ai/v3/openai/models"
NOVITA_TRACKED_MODELS: dict[str, dict[str, str]] = {
    "deepseek/deepseek-v4.1-flash": {
        "model_slug": "deepseek-v4-flash",
        "display_name": "DeepSeek V4.1 Flash (Novita AI)",
    },
    "deepseek/deepseek-v4-pro-0813": {
        "model_slug": "deepseek-v4-pro",
        "display_name": "DeepSeek V4 Pro (Novita AI)",
    },
}


def parse_novita_models(res: Any, now_iso: str) -> list[dict[str, Any]]:
    by_id = {m.get("id"): m for m in (res or {}).get("data", []) if isinstance(m, dict)}
    rows: list[dict[str, Any]] = []
    for novita_id, meta in NOVITA_TRACKED_MODELS.items():
        m = by_id.get(novita_id)
        if not m:
            continue
        pricing = m.get("pricing") or {}
        try:
            pin = round(float(pricing["prompt"]["price_per_m_decimal"]), 4)
            pout = round(float(pricing["completion"]["price_per_m_decimal"]), 4)
            raw_cache = (pricing.get("input_cache_read") or {}).get("price_per_m_decimal")
            pcache = round(float(raw_cache), 4) if raw_cache not in (None, "", "0") else None
        except (KeyError, ValueError, TypeError):
            continue
        if pin <= 0 or pout <= 0:
            continue
        rows.append(
            {
                "id": f"novita-{meta['model_slug']}",
                "novita_id": novita_id,
                "model_slug": meta["model_slug"],
                "provider": "Novita AI",
                "display_name": meta["display_name"],
                "category": "open_weight_api",
                "input_per_1m": pin,
                "output_per_1m": pout,
                "cached_input_per_1m": pcache,
                "context_length": int(m.get("context_size") or 128000),
                "source_type": "live_api",
                "source_url": "https://novita.ai/pricing",
                "api_endpoint": NOVITA_MODELS_URL,
                "last_verified_utc": now_iso,
            }
        )
    if not rows:
        raise RuntimeError("Novita API returned none of the tracked models")
    return rows


def fetch_novita(now_iso: str) -> list[dict[str, Any]]:
    return parse_novita_models(http_json(NOVITA_MODELS_URL), now_iso)


def load_previous_prices(path: Path) -> dict[str, Any] | None:
    if not path.exists():
        return None
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except Exception:
        return None


def update_price_history(payload: dict[str, Any], history_path: Path) -> None:
    day = payload["generated_at_utc"][:10]
    history: list[dict[str, Any]] = []
    if history_path.exists():
        try:
            loaded = json.loads(history_path.read_text(encoding="utf-8"))
            if isinstance(loaded, list):
                history = loaded
        except Exception:
            history = []

    gpu_min_by_slug: dict[str, float] = {}
    for offer in payload["gpu_offers"]:
        slug = offer["gpu_slug"]
        p = offer["price_per_hour"]
        if slug not in gpu_min_by_slug or p < gpu_min_by_slug[slug]:
            gpu_min_by_slug[slug] = p

    api_blended_by_slug: dict[str, float] = {}
    for m in payload["api_models"]:
        slug = m["model_slug"]
        # 3:1 input:output reference blended $/1M tokens
        blended = round(0.75 * m["input_per_1m"] + 0.25 * m["output_per_1m"], 4)
        if slug not in api_blended_by_slug or blended < api_blended_by_slug[slug]:
            api_blended_by_slug[slug] = blended

    entry = {
        "date_utc": day,
        "generated_at_utc": payload["generated_at_utc"],
        "gpu_min_hourly": dict(sorted(gpu_min_by_slug.items())),
        "api_blended_3to1_per_1m": dict(sorted(api_blended_by_slug.items())),
    }

    history = [h for h in history if h.get("date_utc") != day]
    history.append(entry)
    history = sorted(history, key=lambda x: x["date_utc"])[-180:]

    tmp = history_path.with_suffix(".json.tmp")
    tmp.write_text(json.dumps(history, indent=2) + "\n", encoding="utf-8")
    os.replace(tmp, history_path)


def run_pipeline(
    prices_path: Path = PRICES_PATH,
    static_path: Path = STATIC_RATES_PATH,
    history_path: Path = HISTORY_PATH,
    fetchers: dict[str, Any] | None = None,
) -> dict[str, Any]:
    now_iso = utc_now_iso()
    prev = load_previous_prices(prices_path)
    static_data = json.loads(static_path.read_text(encoding="utf-8"))

    active_fetchers = fetchers or {
        "runpod": fetch_runpod,
        "vastai": fetch_vastai,
        "vultr": fetch_vultr,
        "openrouter": fetch_openrouter,
        "novita": fetch_novita,
    }

    source_status: dict[str, dict[str, Any]] = {}
    live_gpu_offers: list[dict[str, Any]] = []
    live_api_models: list[dict[str, Any]] = []

    for provider_key in ("runpod", "vastai", "vultr"):
        try:
            rows = active_fetchers[provider_key](now_iso)
            for row in rows:
                row["is_cached_fallback"] = False
            live_gpu_offers.extend(rows)
            source_status[provider_key] = {
                "status": "ok",
                "mode": "live_api",
                "count": len(rows),
                "last_success_utc": now_iso,
            }
        except Exception as exc:
            fallback = [
                {**x, "is_cached_fallback": True}
                for x in (prev or {}).get("gpu_offers", [])
                if x.get("provider") == provider_key and x.get("source_type") == "live_api"
            ]
            if fallback:
                live_gpu_offers.extend(fallback)
                source_status[provider_key] = {
                    "status": "fallback_cached",
                    "mode": "live_api",
                    "count": len(fallback),
                    "error": f"{type(exc).__name__}: {exc}",
                    "last_success_utc": fallback[0].get("last_verified_utc"),
                }
            else:
                source_status[provider_key] = {
                    "status": "failed",
                    "mode": "live_api",
                    "count": 0,
                    "error": f"{type(exc).__name__}: {exc}",
                }

    for api_key in ("openrouter", "novita"):
        if api_key not in active_fetchers:
            continue
        try:
            rows = active_fetchers[api_key](now_iso)
            for row in rows:
                row["is_cached_fallback"] = False
            live_api_models.extend(rows)
            source_status[api_key] = {
                "status": "ok",
                "mode": "live_api",
                "count": len(rows),
                "last_success_utc": now_iso,
            }
        except Exception as exc:
            fallback = [
                {**x, "is_cached_fallback": True}
                for x in (prev or {}).get("api_models", [])
                if x.get("source_type") == "live_api" and str(x.get("id", "")).startswith(f"{api_key}-")
            ]
            if fallback:
                live_api_models.extend(fallback)
                source_status[api_key] = {
                    "status": "fallback_cached",
                    "mode": "live_api",
                    "count": len(fallback),
                    "error": f"{type(exc).__name__}: {exc}",
                    "last_success_utc": fallback[0].get("last_verified_utc"),
                }
            else:
                source_status[api_key] = {
                    "status": "failed",
                    "mode": "live_api",
                    "count": 0,
                    "error": f"{type(exc).__name__}: {exc}",
                }

    static_gpus = static_data.get("gpu_offers", [])
    static_apis = static_data.get("direct_api_benchmarks", [])
    source_status["verified_static_rates"] = {
        "status": "ok",
        "mode": "verified_list",
        "count": len(static_gpus) + len(static_apis),
        "last_verified_utc": static_data.get("last_verified_utc"),
    }

    payload: dict[str, Any] = {
        "schema_version": "1.0.0",
        "generated_at_utc": now_iso,
        "sources": source_status,
        "gpu_offers": sorted(
            live_gpu_offers + static_gpus,
            key=lambda x: (x["gpu_slug"], x["price_per_hour"], x["provider"]),
        ),
        "api_models": sorted(
            live_api_models + static_apis,
            key=lambda x: (x["model_slug"], x["input_per_1m"], x["provider"]),
        ),
    }

    errors = validate_prices_payload(payload)
    if errors:
        raise ValueError("Refusing to overwrite prices.json — validation failed:\n" + "\n".join(errors))

    tmp_path = prices_path.with_suffix(".json.tmp")
    tmp_path.write_text(json.dumps(payload, indent=2) + "\n", encoding="utf-8")
    os.replace(tmp_path, prices_path)
    update_price_history(payload, history_path)
    return payload


def main() -> int:
    try:
        payload = run_pipeline()
    except Exception as exc:
        print(f"[ERROR] Price pipeline failed cleanly without corrupting {PRICES_PATH}: {exc}", file=sys.stderr)
        return 1

    print(
        f"[OK] Updated {PRICES_PATH} at {payload['generated_at_utc']}: "
        f"{len(payload['gpu_offers'])} GPU offers, {len(payload['api_models'])} API models"
    )
    for src, info in payload["sources"].items():
        print(f"  - {src:22s}: {info['status']:15s} ({info['count']} rows)")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

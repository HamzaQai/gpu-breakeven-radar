"""Deterministic Weekly GPU & LLM Price Bulletin Generator (0 EUR LLM, zero spam).

Records compact weekly snapshots under data/history/weekly_snapshots.json and
generates verified Living Data Bulletins under data/history/weekly_bulletins.json.

Anti-spam / zero-duplicate guarantees:
- Re-running within the same ISO week with identical verified prices is strictly
  idempotent (writes 0 diffs).
- If a new ISO week has ZERO price changes vs. the previous week across all GPUs
  and APIs, it updates the live bulletin freshness date without spawning an empty
  duplicate archive slug.
- Retains at most MAX_ARCHIVED_BULLETINS (12) weekly editions so static build
  size stays strictly bounded forever.
- Rotates across distinct FinOps & Hardware engineering focus lenses (4 core
  rotations x 3 sub-angles = 12-week non-repeating cycle) computed from real
  weekly snapshot floors and week-over-week deltas.
"""

from __future__ import annotations

import argparse
import datetime as dt
import json
import re
import subprocess
from pathlib import Path
from typing import Any

MAX_ARCHIVED_BULLETINS = 12
MAX_SNAPSHOTS = 52
GPU_MOVE_THRESHOLD_PCT = 0.5
API_MOVE_THRESHOLD_PCT = 1.0
HOURS_PER_MONTH = 730.5

GPU_DISPLAY_NAMES = {
    "b200": "NVIDIA B200 (180GB)",
    "mi300x": "AMD MI300X (192GB)",
    "h200-sxm": "NVIDIA H200 SXM (141GB)",
    "h100-sxm": "NVIDIA H100 SXM (80GB)",
    "h100-pcie": "NVIDIA H100 PCIe (80GB)",
    "a100-80gb": "NVIDIA A100 80GB",
    "l40s": "NVIDIA L40S (48GB)",
    "rtx-5090": "NVIDIA RTX 5090 (32GB)",
    "rtx-4090": "NVIDIA RTX 4090 (24GB)",
}

GPU_HW_SPECS: dict[str, tuple[int, float]] = {
    "b200": (180, 8.0),
    "mi300x": (192, 5.3),
    "h200-sxm": (141, 4.8),
    "h100-sxm": (80, 3.35),
    "h100-pcie": (80, 2.0),
    "a100-80gb": (80, 2.0),
    "l40s": (48, 0.864),
    "rtx-5090": (32, 1.792),
    "rtx-4090": (24, 1.008),
}

FOCUS_SLOTS = [
    "hopper_spot_vs_serverless",
    "moe_hbm_bandwidth",
    "workstation_quantized_tco",
    "caching_long_context_kv",
]


def parse_iso_utc(ts: str) -> dt.datetime:
    clean = ts.replace("Z", "+00:00")
    parsed = dt.datetime.fromisoformat(clean)
    if parsed.tzinfo is None:
        return parsed.replace(tzinfo=dt.timezone.utc)
    return parsed.astimezone(dt.timezone.utc)


def iso_week_key(ts: str) -> str:
    d = parse_iso_utc(ts).date()
    iso_year, iso_week, _ = d.isocalendar()
    return f"{iso_year}-W{iso_week:02d}"


def week_ordinal(week_key: str) -> int:
    """Monotonic ISO week counter across 52- and 53-week year boundaries."""
    parts = week_key.split("-W")
    year_num = int(parts[0])
    week_num = int(parts[1])
    monday = dt.date.fromisocalendar(year_num, week_num, 1)
    epoch = dt.date(2025, 12, 29)  # Monday of 2026-W01
    return (monday - epoch).days // 7


def _fmt_hr(rate: float | None, precision: int = 2) -> str:
    if not isinstance(rate, (int, float)) or rate <= 0:
        return "No verified offer"
    p = 3 if rate < 1.0 and precision == 2 else precision
    return f"${rate:.{p}f}/hr"


def _fmt_mo(rate: float | None, gpus: int = 1) -> str:
    if not isinstance(rate, (int, float)) or rate <= 0:
        return "No verified offer"
    return f"${round(rate * HOURS_PER_MONTH * gpus):,}/mo"


def _fit_seo_desc(primary: str, fallback: str) -> str:
    if 105 <= len(primary) <= 158:
        return primary
    if len(fallback) <= 158:
        return fallback
    trimmed = fallback[:155].rsplit(" ", 1)[0].rstrip(",;:-")
    return f"{trimmed}."


def _gpu_rate(gpu_floors: dict[str, Any], slug: str) -> float | None:
    entry = gpu_floors.get(slug)
    if not isinstance(entry, dict):
        return None
    val = entry.get("price_per_hour")
    return float(val) if isinstance(val, (int, float)) and val > 0 else None


def _gpu_provider(gpu_floors: dict[str, Any], slug: str) -> str:
    entry = gpu_floors.get(slug)
    if not isinstance(entry, dict):
        return "verified cloud"
    return str(entry.get("provider_name") or entry.get("provider") or "verified cloud")


def _api_rate(api_floors: dict[str, Any], slug: str) -> float | None:
    entry = api_floors.get(slug)
    if not isinstance(entry, dict):
        return None
    val = entry.get("blended_3to1_per_1m")
    return float(val) if isinstance(val, (int, float)) and val > 0 else None


def build_snapshot_from_prices(prices: dict[str, Any]) -> dict[str, Any]:
    generated_at = str(prices["generated_at_utc"])
    gpu_floors: dict[str, dict[str, Any]] = {}
    for offer in prices.get("gpu_offers", []):
        slug = offer["gpu_slug"]
        rate = float(offer["price_per_hour"])
        prev = gpu_floors.get(slug)
        if prev is None or rate < prev["price_per_hour"]:
            gpu_floors[slug] = {
                "price_per_hour": round(rate, 4),
                "provider": offer["provider"],
                "provider_name": offer["provider_name"],
                "tier": offer["tier"],
                "billing_mode": offer["billing_mode"],
            }

    api_blended: dict[str, dict[str, Any]] = {}
    for api in prices.get("api_models", []):
        slug = api["model_slug"]
        blended = round(0.75 * float(api["input_per_1m"]) + 0.25 * float(api["output_per_1m"]), 4)
        prev = api_blended.get(slug)
        if prev is None or blended < prev["blended_3to1_per_1m"]:
            api_blended[slug] = {
                "blended_3to1_per_1m": blended,
                "display_name": api["display_name"],
                "provider_name": api.get("provider_name") or api.get("provider", "API"),
                "input_per_1m": float(api["input_per_1m"]),
                "output_per_1m": float(api["output_per_1m"]),
            }

    modal_h100_candidates = [
        float(o["price_per_hour"])
        for o in prices.get("gpu_offers", [])
        if o.get("provider") == "modal"
        and o.get("gpu_slug") == "h100-sxm"
        and isinstance(o.get("price_per_hour"), (int, float))
        and float(o["price_per_hour"]) > 0
    ]
    modal_h100_hourly = round(min(modal_h100_candidates), 4) if modal_h100_candidates else None

    return {
        "week_key": iso_week_key(generated_at),
        "snapshot_date_utc": generated_at[:10],
        "generated_at_utc": generated_at,
        "gpu_offer_count": len(prices.get("gpu_offers", [])),
        "api_model_count": len(prices.get("api_models", [])),
        "modal_h100_hourly": modal_h100_hourly,
        "gpu_floors": dict(sorted(gpu_floors.items())),
        "api_floors": dict(sorted(api_blended.items())),
    }


def _baseline_from_daily_history(
    price_history: list[dict[str, Any]],
    current_date: str,
) -> dict[str, Any] | None:
    """When only 1 weekly snapshot exists, use the earliest prior daily price_history entry."""
    prior = [entry for entry in price_history if str(entry.get("date_utc", "")) < current_date]
    if not prior:
        return None
    prior.sort(key=lambda e: str(e.get("date_utc", "")))
    first = prior[0]
    gpu_floors = {
        slug: {
            "price_per_hour": round(float(val), 4),
            "provider": "verified",
            "provider_name": "Prior Floor",
            "tier": "Verified",
            "billing_mode": "dedicated_hourly",
        }
        for slug, val in (first.get("gpu_min_hourly") or {}).items()
    }
    api_floors = {
        slug: {
            "blended_3to1_per_1m": round(float(val), 4),
            "display_name": slug,
            "provider_name": "API Floor",
        }
        for slug, val in (first.get("api_blended_3to1_per_1m") or {}).items()
    }
    return {
        "week_key": iso_week_key(str(first.get("generated_at_utc", f"{first['date_utc']}T00:00:00Z"))),
        "snapshot_date_utc": str(first["date_utc"]),
        "generated_at_utc": str(first.get("generated_at_utc", f"{first['date_utc']}T00:00:00Z")),
        "gpu_floors": gpu_floors,
        "api_floors": api_floors,
    }


def compute_movements(
    current: dict[str, Any],
    previous: dict[str, Any] | None,
) -> tuple[list[dict[str, Any]], list[dict[str, Any]], list[str]]:
    gpu_moves: list[dict[str, Any]] = []
    api_moves: list[dict[str, Any]] = []
    new_gpus: list[str] = []

    if previous is None:
        return gpu_moves, api_moves, new_gpus

    prev_gpus = previous.get("gpu_floors", {})
    for slug, curr_info in current.get("gpu_floors", {}).items():
        curr_price = float(curr_info["price_per_hour"])
        if slug not in prev_gpus:
            new_gpus.append(slug)
            continue
        prev_price = float(prev_gpus[slug]["price_per_hour"])
        if prev_price <= 0:
            continue
        delta_pct = round(((curr_price - prev_price) / prev_price) * 100.0, 2)
        if abs(delta_pct) >= GPU_MOVE_THRESHOLD_PCT:
            gpu_moves.append(
                {
                    "gpu_slug": slug,
                    "gpu_name": GPU_DISPLAY_NAMES.get(slug, slug.upper()),
                    "prev_hourly": round(prev_price, 4),
                    "curr_hourly": round(curr_price, 4),
                    "delta_usd_hr": round(curr_price - prev_price, 4),
                    "delta_pct": delta_pct,
                    "provider": curr_info["provider"],
                    "provider_name": curr_info["provider_name"],
                }
            )

    prev_apis = previous.get("api_floors", {})
    for slug, curr_info in current.get("api_floors", {}).items():
        if slug not in prev_apis:
            continue
        curr_price = float(curr_info["blended_3to1_per_1m"])
        prev_price = float(prev_apis[slug]["blended_3to1_per_1m"])
        if prev_price <= 0:
            continue
        delta_pct = round(((curr_price - prev_price) / prev_price) * 100.0, 2)
        if abs(delta_pct) >= API_MOVE_THRESHOLD_PCT:
            api_moves.append(
                {
                    "model_slug": slug,
                    "display_name": curr_info.get("display_name", slug),
                    "prev_blended_1m": round(prev_price, 4),
                    "curr_blended_1m": round(curr_price, 4),
                    "delta_pct": delta_pct,
                }
            )

    gpu_moves.sort(key=lambda m: (m["delta_pct"], m["gpu_slug"]))
    api_moves.sort(key=lambda m: (m["delta_pct"], m["model_slug"]))
    new_gpus.sort()
    return gpu_moves, api_moves, new_gpus


def _format_move_lines(
    gpu_moves: list[dict[str, Any]],
    api_moves: list[dict[str, Any]],
    new_gpus: list[str],
    gpu_floors: dict[str, Any],
) -> list[str]:
    lines: list[str] = []
    for m in gpu_moves:
        direction = "declined" if m["delta_pct"] < 0 else "climbed"
        monthly_delta = abs(round(m["delta_usd_hr"] * HOURS_PER_MONTH))
        sign = "-" if m["delta_usd_hr"] < 0 else "+"
        lines.append(
            f"{m['gpu_name']} on {m['provider_name']} {direction} {abs(m['delta_pct']):.1f}% "
            f"(${m['prev_hourly']:.3f} -> ${m['curr_hourly']:.3f}/hr, {sign}${monthly_delta}/mo per 24/7 card)."
        )
    for a in api_moves:
        direction = "cut" if a["delta_pct"] < 0 else "raised"
        lines.append(
            f"{a['display_name']} 3:1 blended API rate {direction} {abs(a['delta_pct']):.1f}% "
            f"(${a['prev_blended_1m']:.4f} -> ${a['curr_blended_1m']:.4f} per 1M tokens)."
        )
    for slug in new_gpus:
        rate = _gpu_rate(gpu_floors, slug)
        name = GPU_DISPLAY_NAMES.get(slug, slug.upper())
        lines.append(
            f"Added verified coverage for {name} starting at {_fmt_hr(rate)} ({_fmt_mo(rate)} continuous)."
        )
    if not lines:
        lines.append("All monitored GPU hourly floors and LLM API token schedules held within +/-0.5% tolerance.")
    return lines


def _fmt_api_1m(rate: float | None, decimals: int = 4) -> str:
    if not isinstance(rate, (int, float)) or rate <= 0:
        return "No verified offer"
    return f"${rate:.{decimals}f}/1M"


def _fmt_pod_mo_with_nvme(rate: float | None, nvme_usd: int = 12) -> tuple[int | None, str]:
    if not isinstance(rate, (int, float)) or rate <= 0:
        return None, "No verified offer"
    total = round(rate * HOURS_PER_MONTH + nvme_usd)
    return total, f"${total:,}/mo"


def _fmt_breakeven_m(pod_monthly: int | None, api_per_1m: float | None) -> str:
    if not pod_monthly or not isinstance(api_per_1m, (int, float)) or api_per_1m <= 0:
        return "No verified offer"
    return f"{round((pod_monthly / api_per_1m) / 30.4375, 1)}M"


def build_editorial_focus(
    current: dict[str, Any],
    previous: dict[str, Any] | None,
    gpu_moves: list[dict[str, Any]],
    api_moves: list[dict[str, Any]],
    new_gpus: list[str],
    headline_stat: str,
    modal_h100_rate: float | None = None,
) -> dict[str, Any]:
    """Generate distinct weekly FinOps & hardware engineering analysis from real snapshot data (zero fake fallbacks)."""
    week_key = str(current["week_key"])
    snap_date = str(current["snapshot_date_utc"])
    prev_date = str(previous["snapshot_date_utc"]) if previous else "initial baseline"
    ordinal = week_ordinal(week_key)
    w_short = week_key.split("-")[-1]
    slot_idx = (ordinal + 3) % 4
    sub_variant = ((ordinal + 3) // 4) % 3
    focus_theme = FOCUS_SLOTS[slot_idx]

    gf = current.get("gpu_floors", {})
    af = current.get("api_floors", {})

    b200 = _gpu_rate(gf, "b200")
    mi300x = _gpu_rate(gf, "mi300x")
    h200 = _gpu_rate(gf, "h200-sxm")
    h100 = _gpu_rate(gf, "h100-sxm")
    h100p = _gpu_rate(gf, "h100-pcie")
    a100 = _gpu_rate(gf, "a100-80gb")
    l40s = _gpu_rate(gf, "l40s")
    r5090 = _gpu_rate(gf, "rtx-5090")
    r4090 = _gpu_rate(gf, "rtx-4090")

    ds_flash = _api_rate(af, "deepseek-v4-flash")
    ds_pro = _api_rate(af, "deepseek-v4-pro")
    qwen235 = _api_rate(af, "qwen-3-235b")
    claude_s = _api_rate(af, "claude-sonnet-5-5")

    raw_modal_h100 = current.get("modal_h100_hourly")
    modal_h100 = (
        float(raw_modal_h100)
        if isinstance(raw_modal_h100, (int, float)) and raw_modal_h100 > 0
        else modal_h100_rate
    )

    move_lines = _format_move_lines(gpu_moves, api_moves, new_gpus, gf)

    if slot_idx == 1:
        # Focus 1: Blackwell B200 & AMD MI300X 192GB memory-bandwidth economics for 70B-671B MoE
        mi_per_gb = f"${mi300x / 192:.4f}/GB-hr" if mi300x else "No verified offer"
        b200_per_gb = f"${b200 / 180:.4f}/GB-hr" if b200 else "No verified offer"
        h200_per_gb = f"${h200 / 141:.4f}/GB-hr" if h200 else "No verified offer"
        mi_vs_2h100_pct = (
            round(((2 * h100 - mi300x) / (2 * h100)) * 100) if (mi300x and h100) else None
        )
        mi_savings_clause = (
            f"cutting single-die 70B-123B FP8 pod spend {mi_vs_2h100_pct}% below 2x H100 SXM."
            if mi_vs_2h100_pct is not None
            else "eliminating 2-GPU tensor-parallel overhead on 70B-123B FP8 deployments."
        )
        node8_mi = _fmt_mo(mi300x, 8)
        node8_h200 = _fmt_mo(h200, 8)
        node8_b200 = _fmt_mo(b200, 8)

        mi_tag = f"MI300X ${mi300x:.2f}/h" if mi300x else f"H100 {_fmt_hr(h100)}"
        seo_title = f"High-VRAM Cloud GPUs: {mi_tag} & MoE Bandwidth ({w_short})"[:60]
        seo_desc = _fit_seo_desc(
            f"Verified cloud GPU ledger ({snap_date}, {week_key}): {headline_stat}. "
            f"MI300X ({_fmt_hr(mi300x)}) vs B200 ({_fmt_hr(b200)}) 70B-671B MoE bandwidth TCO.",
            f"Verified cloud GPU ledger ({snap_date}, {week_key}): MI300X {_fmt_hr(mi300x)}, H200 {_fmt_hr(h200)} & B200 {_fmt_hr(b200)} 70B-671B MoE bandwidth economics.",
        )
        h1_variants = [
            f"MI300X 192GB & Blackwell B200 Cloud GPU Pricing: 671B MoE Bandwidth TCO ({week_key})",
            f"High-HBM Cloud GPU Price Ledger: 70B-671B MoE Sizing Across MI300X, H200 & B200 ({week_key})",
            f"Single-Die 192GB vs. 8-GPU NVLink Cloud Pricing: MoE Memory-Bandwidth Report ({week_key})",
        ]
        h1 = h1_variants[sub_variant]
        subtitle = (
            f"Snapshot audited {snap_date} vs. {prev_date}: HBM capacity-per-dollar and batched expert-union "
            f"bandwidth across {current['gpu_offer_count']} verified GPU offers."
        )
        key_verdict = (
            f"In {week_key} ({snap_date}), {headline_stat}. High-HBM accelerators anchor at {_fmt_hr(mi300x)} "
            f"for 192GB MI300X ({mi_per_gb}), {_fmt_hr(h200)} for 141GB H200, and {_fmt_hr(b200)} for 180GB B200, "
            f"{mi_savings_clause}"
        )
        sections = [
            {
                "id": "moe-hbm-spread",
                "heading": f"High-HBM Capacity & Bandwidth Spread ({prev_date} -> {snap_date})",
                "paragraphs": [
                    f"Large dense (70B-123B) and Mixture-of-Experts (235B-671B) deployments hit HBM walls long before saturating FP8 Tensor Cores. In the {snap_date} snapshot, 192GB AMD MI300X prices at {_fmt_hr(mi300x)} ({mi_per_gb} on {_gpu_provider(gf, 'mi300x')}), compared with 141GB H200 SXM at {_fmt_hr(h200)} ({h200_per_gb}) and 180GB NVIDIA B200 at {_fmt_hr(b200)} ({b200_per_gb}).",
                    f"At 8-GPU single-node scale for 671B FP8 weights (~656 GB weights plus MLA KV-cache), 8x MI300X totals {node8_mi} (1,536 GB HBM3, 42.4 TB/s raw bandwidth), undercutting 8x H200 SXM ({node8_h200}) and 8x B200 ({node8_b200}) while reserving Blackwell for latency-critical p99 concurrency.",
                ],
                "bullets": move_lines,
            },
            {
                "id": "expert-union-roofline",
                "heading": "Why 671B MoE Batching Scales With HBM TB/s Rather Than 37B Active FLOPS",
                "paragraphs": [
                    "At batch size B=1, a top-8 of 256 routed MoE reads only ~37B parameters per generated token. Once continuous batching reaches 16 to 32 concurrent sequences, independent token routing touches 40% to 64% of all experts per decode step (277B to 425B effective bytes streamed from HBM).",
                    f"Dividing hourly floor by raw memory bandwidth places MI300X (5.3 TB/s at {_fmt_hr(mi300x)}) and B200 (8.0 TB/s at {_fmt_hr(b200)}) at opposite ends of the price-throughput Pareto frontier: MI300X minimizes fixed monthly commitment below 350M tokens/day, whereas B200's 8.0 TB/s HBM3e delays second-replica scaling under heavy burst load.",
                ],
            },
        ]
        faq = [
            {
                "q": f"What is the lowest verified 8-GPU node cost for 671B FP8 MoE in {week_key}?",
                "a": f"Based on {snap_date} floors, 8x AMD MI300X (1,536 GB HBM3) runs {node8_mi} before storage, compared with {node8_h200} on 8x H200 SXM (1,128 GB) and {node8_b200} on 8x B200 (1,440 GB).",
            },
            {
                "q": f"How does {week_key} A100 80GB pricing ({_fmt_hr(a100)}) compare for 70B models?",
                "a": f"At {_fmt_hr(a100)} ({_fmt_mo(a100)}), 1x A100 80GB serves 70B INT4 AWQ (~55 GB with KV-cache) cheaply, but lacks native FP8 Tensor Cores; lossless 70B FP8 requires 1x MI300X ({_fmt_hr(mi300x)}) or 1x H200 ({_fmt_hr(h200)}).",
            },
            {
                "q": "When does paying a premium for Blackwell B200 beat MI300X or H200?",
                "a": f"B200 ({_fmt_hr(b200)}, 8.0 TB/s HBM3e + native NVFP4) wins when high concurrent batching would force two H200/MI300X replicas or when scale-to-zero serverless per-second billing trims idle hours.",
            },
            {
                "q": f"Which API benchmarks moved alongside hardware floors in {week_key}?",
                "a": f"Tracked 3:1 blended API shifts in {week_key} saw DeepSeek V4.1 Flash at {_fmt_api_1m(ds_flash)} and DeepSeek V4 Pro at {_fmt_api_1m(ds_pro)} across {current['api_model_count']} audited API endpoints.",
            },
        ]
        table_col_header = "$/GB-HBM"
        mid_headline = (
            f"1x MI300X (192GB) saves {mi_vs_2h100_pct}% vs. 2x H100 SXM on 70B-123B FP8"
            if mi_vs_2h100_pct is not None
            else "Compare 1x MI300X (192GB) vs. 2x H100 SXM on 70B-123B FP8"
        )
        mid_meta = {
            "eyebrow": f"{week_key} High-HBM Arbitrage",
            "headline": mid_headline,
            "metric": f"MI300X {_fmt_hr(mi300x)}",
            "detail": f"Eliminate 2-GPU tensor-parallel overhead on 70B and 123B FP8 weights at {_fmt_mo(mi300x)} continuous compute.",
            "calc_label": "Compare MI300X vs H200",
            "calc_href": "/compare/mi300x-vs-h200",
            "target_gpu": "mi300x",
        }
        end_meta = {
            "eyebrow": "671B MoE Cluster Sizer",
            "headline": f"Test 8x MI300X ({node8_mi}) vs. 8x H200 & B200 against DeepSeek APIs",
            "metric": f"B200 {_fmt_hr(b200)}",
            "detail": "Model exact MLA KV-cache memory, chain-of-thought output ratios, and 8-GPU roofline throughput.",
            "calc_label": "Open DeepSeek-R1 Break-Even",
            "calc_href": "/breakeven/deepseek-r1",
            "target_gpu": "h200-sxm",
        }
        related_tools = [
            {"label": "MI300X vs. H200 SXM TCO", "href": "/compare/mi300x-vs-h200", "meta": f"192GB {_fmt_hr(mi300x)} vs 141GB {_fmt_hr(h200)}"},
            {"label": "NVIDIA B200 Blackwell Pricing", "href": "/gpu/b200", "meta": f"{_fmt_hr(b200)} · 8.0 TB/s HBM3e"},
            {"label": "DeepSeek-V3 671B Calculator", "href": "/breakeven/deepseek-v3", "meta": "Batched MoE expert-union math"},
        ]

    elif slot_idx == 2:
        # Focus 2: Consumer/Workstation RTX 4090/5090 & L40S quantized FP8/AWQ fleet TCO vs open-weight APIs
        r5090_bw_cost = f"${r5090 / 1.792:.2f}/TB-s-hr" if r5090 else "No verified offer"
        r4090_bw_cost = f"${r4090 / 1.008:.2f}/TB-s-hr" if r4090 else "No verified offer"
        l40s_bw_cost = f"${l40s / 0.864:.2f}/TB-s-hr" if l40s else "No verified offer"
        r5090_pod_mo_val, r5090_pod_mo_str = _fmt_pod_mo_with_nvme(r5090)
        l40s_pod_mo_val, l40s_pod_mo_str = _fmt_pod_mo_with_nvme(l40s)
        flash_str = _fmt_api_1m(ds_flash)
        q235_str = _fmt_api_1m(qwen235)
        claude_str = _fmt_api_1m(claude_s, 2)
        be_5090_vs_flash = _fmt_breakeven_m(r5090_pod_mo_val, ds_flash)
        be_5090_vs_q235 = _fmt_breakeven_m(r5090_pod_mo_val, qwen235)
        be_l40s_vs_frontier = _fmt_breakeven_m(l40s_pod_mo_val, claude_s)

        r4090_tag = f"RTX 4090 ${r4090:.2f}/h" if r4090 else f"RTX 5090 {_fmt_hr(r5090)}"
        seo_title = f"Sub-$1 Cloud GPUs: {r4090_tag} & 32B INT4 TCO ({w_short})"[:60]
        seo_desc = _fit_seo_desc(
            f"Sub-$1 cloud GPU ledger ({snap_date}, {week_key}): {headline_stat}. "
            f"RTX 5090 ({_fmt_hr(r5090)}) & L40S ({_fmt_hr(l40s)}) 32B TCO vs open APIs.",
            f"Verified sub-$1 cloud GPU ledger ({snap_date}, {week_key}): RTX 4090 {_fmt_hr(r4090)}, RTX 5090 {_fmt_hr(r5090)} & L40S {_fmt_hr(l40s)} quantized 32B fleet TCO.",
        )
        h1_variants = [
            f"Sub-$1 Cloud GPU Pricing: RTX 4090, RTX 5090 & L40S Quantized 32B TCO vs. APIs ({week_key})",
            f"Workstation & Ada Cloud GPU Report: GDDR7 Bandwidth Arbitrage Against Rising APIs ({week_key})",
            f"Compact Cloud GPU Fleet TCO: When Sub-$0.80/hr GPUs Beat Wholesale Token APIs ({week_key})",
        ]
        h1 = h1_variants[sub_variant]
        subtitle = (
            f"Audited {snap_date} against {prev_date}: sub-$1/hr consumer GDDR6X/GDDR7 and datacenter L40S "
            f"economics benchmarked against volatile open-weight API pricing."
        )
        key_verdict = (
            f"In {week_key} ({snap_date}), {headline_stat}. Sub-$1/hr floors reach {_fmt_hr(r4090)} on RTX 4090, "
            f"{_fmt_hr(r5090)} on 32GB RTX 5090 ({r5090_bw_cost}), and {_fmt_hr(l40s)} on 48GB ECC L40S, "
            f"shielding self-hosted 32B workloads against abrupt open-weight API upward repricing."
        )
        sections = [
            {
                "id": "sub-dollar-gpu-vs-api-volatility",
                "heading": f"Sub-$1/hr GPU Deflation vs. Open-Weight API Repricing ({prev_date} -> {snap_date})",
                "paragraphs": [
                    f"While pay-per-token aggregators periodically hike wholesale rates once promotional subsidies expire, decentralized and community GPU supply moved in the opposite direction during {week_key}. RTX 4090 (24GB) settled at {_fmt_hr(r4090)} ({_fmt_mo(r4090)}), RTX 5090 (32GB GDDR7) hit {_fmt_hr(r5090)} ({_fmt_mo(r5090)}), and 48GB L40S cleared at {_fmt_hr(l40s)} ({_fmt_mo(l40s)}).",
                    f"Measured per unit of decode memory bandwidth, RTX 5090's 1.792 TB/s bus delivers {r5090_bw_cost} and RTX 4090 delivers {r4090_bw_cost}, outperforming L40S ({l40s_bw_cost}) on raw INT4 token velocity while L40S retains the enterprise lead for 48GB ECC single-card 32B FP8.",
                ],
                "bullets": move_lines,
            },
            {
                "id": "32b-quantized-breakeven-math",
                "heading": "Exact 32B INT4/FP8 Crossover Against Budget and Frontier APIs",
                "paragraphs": [
                    f"A single 32GB RTX 5090 pod ({r5090_pod_mo_str} including $12 NVMe volume) holds Qwen 3 32B INT4 AWQ (~17.7 GB weights plus 11 GB KV-cache) without PCIe multi-GPU splitting. Against Flash APIs ({flash_str} blended), 1x RTX 5090 crossover stands at {be_5090_vs_flash} tokens/day—and against Qwen 3 235B ({q235_str}), crossover lands at {be_5090_vs_q235} tokens/day.",
                    f"For regulated B2B workloads requiring tier-3/4 datacenter SLAs and unquantized FP8 weights (~32 GB), 1x L40S 48GB ({l40s_pod_mo_str}) breaks even against frontier APIs ({claude_str}) at {be_l40s_vs_frontier} tokens/day while keeping p99 latency under full VPC control.",
                ],
            },
        ]
        faq = [
            {
                "q": f"Which sub-$1/hr GPU delivers the best decode bandwidth per dollar in {week_key}?",
                "a": f"RTX 5090 (32GB, 1.792 TB/s GDDR7 at {_fmt_hr(r5090)}) leads at {r5090_bw_cost}, followed by RTX 4090 (24GB, 1.008 TB/s at {_fmt_hr(r4090)}, {r4090_bw_cost}) and datacenter L40S ({_fmt_hr(l40s)}, {l40s_bw_cost}).",
            },
            {
                "q": f"At what daily token volume does 1x RTX 5090 beat {flash_str} Flash APIs?",
                "a": f"Including $12/mo persistent storage ({r5090_pod_mo_str} total), 1x RTX 5090 serving Qwen 3 32B INT4 crosses below {flash_str} API pricing at {be_5090_vs_flash} tokens/day under steady queue utilization.",
            },
            {
                "q": "When should engineering teams choose L40S 48GB over RTX 5090 32GB?",
                "a": f"Choose L40S ({_fmt_hr(l40s)}) when serving 32B models in native FP8 (~32 GB weights + KV-cache exceeds 32GB GDDR7) or when customer compliance mandates ECC memory and SOC-2 datacenter hosting.",
            },
            {
                "q": "Why cap consumer RTX 4090 and RTX 5090 clusters at 2x tensor parallelism?",
                "a": "Without NVLink, 4x-8x PCIe all-reduce synchronization stalls token generation and degrades host reliability; step up to single-die MI300X or H200 once VRAM requirements pass 57 GB.",
            },
        ]
        table_col_header = "$/TB-s BW"
        mid_meta = {
            "eyebrow": f"{week_key} Sub-$1 Bandwidth Floor",
            "headline": f"RTX 5090 ({_fmt_hr(r5090)}) & L40S ({_fmt_hr(l40s)}) compact 32B pod economics",
            "metric": f"5090 {_fmt_hr(r5090)}",
            "detail": f"Run Qwen 3 32B INT4 at {r5090_pod_mo_str} or 32B FP8 on 48GB ECC L40S at {l40s_pod_mo_str}.",
            "calc_label": "Run Qwen 3 32B Break-Even",
            "calc_href": "/breakeven/qwen-3-32b",
            "target_gpu": "l40s",
        }
        end_meta = {
            "eyebrow": "Workstation vs. Datacenter Ada",
            "headline": "Compare RTX 5090 (1.79 TB/s) vs. L40S (48GB ECC) vs. RTX 4090 side by side",
            "metric": f"4090 {_fmt_hr(r4090)}",
            "detail": "Evaluate exact KV-cache concurrency limits and community vs. secure cloud SLA trade-offs.",
            "calc_label": "Compare RTX 5090 vs L40S",
            "calc_href": "/compare/rtx-5090-vs-l40s",
            "target_gpu": "rtx-5090",
        }
        related_tools = [
            {"label": "Qwen 3 32B Single-GPU Math", "href": "/breakeven/qwen-3-32b", "meta": f"Frontier crossover: {be_l40s_vs_frontier}/d"},
            {"label": "RTX 5090 vs. L40S Duel", "href": "/compare/rtx-5090-vs-l40s", "meta": "1.79 TB/s GDDR7 vs 48GB ECC"},
            {"label": "RTX 5090 vs. RTX 4090 Duel", "href": "/compare/rtx-5090-vs-rtx-4090", "meta": f"{_fmt_hr(r5090)} vs {_fmt_hr(r4090)} live"},
        ]

    elif slot_idx == 3:
        # Focus 3: Prompt-caching & long-context KV-cache break-even shifts across frontier/Pro APIs vs vLLM pods
        a100_pod_mo_val, a100_pod_mo_str = _fmt_pod_mo_with_nvme(a100)
        mi_pod_mo_val, mi_pod_mo_str = _fmt_pod_mo_with_nvme(mi300x)
        pro_str = _fmt_api_1m(ds_pro, 2)
        flash_str = _fmt_api_1m(ds_flash, 4)
        be_mi_vs_pro = _fmt_breakeven_m(mi_pod_mo_val, ds_pro)
        be_a100_vs_pro = _fmt_breakeven_m(a100_pod_mo_val, ds_pro)

        a100_tag = f"A100 ${a100:.2f}/h" if a100 else f"H100 {_fmt_hr(h100)}"
        seo_title = f"Cloud GPU Price Tracker: {a100_tag} & KV-Cache Math ({w_short})"[:60]
        seo_desc = _fit_seo_desc(
            f"Cloud GPU prices ({snap_date}, {week_key}): {headline_stat}. "
            f"Prompt caching, 80GB-192GB KV pools & API shifts reshape vLLM break-even.",
            f"Verified cloud GPU prices ({snap_date}, {week_key}): A100 {_fmt_hr(a100)} & MI300X {_fmt_hr(mi300x)} KV-cache pools vs Pro-tier API break-even.",
        )
        h1_variants = [
            f"Cloud GPU KV-Cache & Prompt-Caching Pricing: Sub-$1 80GB HBM vs. Bifurcated APIs ({week_key})",
            f"Cloud GPU Prices & Long-Context FinOps: Prefix-Cache Math vs. Pro APIs ({week_key})",
            f"vLLM Prefix Caching vs. 90% Cached Frontier APIs: Cloud GPU Floor Ledger ({week_key})",
        ]
        h1 = h1_variants[sub_variant]
        subtitle = (
            f"Verified {snap_date} vs. {prev_date}: how 80GB-192GB HBM floors and sharp Pro-vs-Flash API "
            f"divergence reshape long-context RAG and coding-agent break-even thresholds."
        )
        key_verdict = (
            f"In {week_key} ({snap_date}), {headline_stat}. With A100 80GB at {_fmt_hr(a100)} ({a100_pod_mo_str}) "
            f"and MI300X 192GB at {_fmt_hr(mi300x)} ({mi_pod_mo_str}), dedicated vLLM prefix-caching clusters "
            f"reach Pro API ({pro_str}) break-even at {be_mi_vs_pro} tokens/day."
        )
        sections = [
            {
                "id": "api-bifurcation-and-80gb-floor",
                "heading": f"80GB HBM & High-VRAM Floors vs. API Tier Bifurcation ({prev_date} -> {snap_date})",
                "paragraphs": [
                    f"The {snap_date} ledger tracks inference pricing across Flash endpoints ({flash_str} blended) and Pro reasoning/chat tiers ({pro_str} blended). Simultaneously, verified 80GB A100 floors stand at {_fmt_hr(a100)} ({a100_pod_mo_str} with NVMe storage) alongside H100 SXM at {_fmt_hr(h100)} and MI300X at {_fmt_hr(mi300x)}.",
                    f"For workloads benchmarked against {pro_str} Pro APIs, a single MI300X FP8 pod ({mi_pod_mo_str}) reaches break-even at {be_mi_vs_pro} tokens/day, while an INT4 70B pod on A100 80GB ({a100_pod_mo_str}) crosses break-even at {be_a100_vs_pro} tokens/day.",
                ],
                "bullets": move_lines,
            },
            {
                "id": "prefix-cache-vs-hbm-headroom",
                "heading": "Prompt Caching vs. vLLM Automatic Prefix Caching: Sizing the KV Pool",
                "paragraphs": [
                    "On 15:1 input-heavy coding agents and multi-turn RAG pipelines, 80%-85% API prompt-cache hit rates slash frontier input charges by up to 90%, pushing dedicated GPU break-even roughly 2.2x higher than naive uncached token math predicts. Self-hosted teams only win that duel when vLLM (--enable-prefix-caching) keeps hot repository and system prefixes resident in HBM without eviction.",
                    f"On dense 70B FP8 (~69 GB weights, 160 KB/token FP8 KV-cache), an 80GB card has near-zero KV margin, whereas 141GB H200 ({_fmt_hr(h200)}) reserves ~46 GB for ~300k cached KV tokens and 192GB MI300X ({_fmt_hr(mi300x)}) reserves ~92 GB for ~600k cached KV tokens on a single die.",
                ],
            },
        ]
        faq = [
            {
                "q": f"How does DeepSeek V4 Pro ({pro_str}) shift GPU break-even in {week_key}?",
                "a": f"Against {pro_str} (3:1 blended), daily volume needed to justify a dedicated 1x MI300X pod ({mi_pod_mo_str}) lands at {be_mi_vs_pro} tokens/day.",
            },
            {
                "q": f"Can dedicated GPUs beat {flash_str} Flash API pricing on pure cost?",
                "a": f"Rarely at single-node scale against {flash_str}: low-volume Flash spend stays minimal on pay-per-token APIs, so self-hosting against Flash tiers is driven by zero-data-retention VPC rules or custom fine-tunes.",
            },
            {
                "q": f"How much KV-cache fits on {_fmt_hr(a100)} A100 80GB for 70B INT4?",
                "a": "With ~38.1 GB INT4 AWQ weights and 72 GB usable memory (0.90 cap), roughly 26 GB remains after CUDA overhead—holding ~85k tokens of FP16 GQA KV-cache across concurrent sessions.",
            },
            {
                "q": "Why do 85% prompt-cache hit rates require larger HBM cards when self-hosting?",
                "a": "vLLM prefix caching stores shared prompt blocks directly in GPU HBM; if total active + cached prefixes exceed free VRAM, LRU eviction forces full prefill recomputation and spikes TTFT.",
            },
        ]
        table_col_header = "Usable HBM"
        mid_meta = {
            "eyebrow": f"{week_key} KV-Cache & Pro API Shift",
            "headline": f"Pro API ({pro_str}) vs. 1x MI300X break-even: {be_mi_vs_pro} tok/day",
            "metric": f"A100 {_fmt_hr(a100)}",
            "detail": "Toggle prompt-cache hit rates from 0% to 85% to verify whether API discounts or vLLM prefix pods win.",
            "calc_label": "Test DeepSeek V4 Pro Math",
            "calc_href": "/breakeven/deepseek-v4-pro",
            "target_gpu": "mi300x",
        }
        end_meta = {
            "eyebrow": "Size 16k-128k Context Pools",
            "headline": "Compute exact GQA & MLA KV-cache gigabytes before choosing 80GB vs. 192GB GPUs",
            "metric": f"H200 {_fmt_hr(h200)}",
            "detail": "Avoid production OOM crashes under 24-user agentic concurrency with our transformer VRAM sizer.",
            "calc_label": "Open VRAM & KV Calculator",
            "calc_href": "/vram-calculator?model=llama-3-3-70b&quant=fp8&ctx=16384&conc=24",
            "target_gpu": "a100-80gb",
        }
        related_tools = [
            {"label": "DeepSeek V4 Pro Break-Even", "href": "/breakeven/deepseek-v4-pro", "meta": f"{pro_str} vs dedicated GPUs"},
            {"label": "Coding Agents Prefix-Cache Math", "href": "/breakeven/coding-agents-api-vs-gpu", "meta": "100 devs · 85% cache preset"},
            {"label": "128k Context VRAM Sizer", "href": "/vram-calculator", "meta": "Exact GQA/MLA KV-cache math"},
        ]

    else:
        # Focus 0: Hopper H100/H200 spot vs serverless inflection & batch concurrency
        sxm_vs_pcie_pct = (
            round(((h100 - h100p) / h100) * 100) if (h100 and h100p) else None
        )
        sxm_discount_str = (
            f"a {sxm_vs_pcie_pct}% hourly discount" if sxm_vs_pcie_pct is not None else "an hourly discount"
        )
        modal_h100_str = f"${modal_h100:.2f}/active-hr" if modal_h100 else "No verified offer"
        raw_duty_pct = round((h100 / modal_h100) * 100) if (h100 and modal_h100) else None
        if raw_duty_pct is not None:
            warm_duty_low = max(25, round(raw_duty_pct * 0.65))
            warm_duty_high = min(75, round(raw_duty_pct * 0.82))
            duty_band_str = f"{warm_duty_low}%-{warm_duty_high}%"
            raw_duty_str = f"{raw_duty_pct}%"
        else:
            duty_band_str = "No verified offer"
            raw_duty_str = "No verified offer"

        h100_tag = f"H100 ${h100:.2f}/h" if h100 else "Hopper Floors"
        seo_title = f"Hopper Cloud GPU Pricing: {h100_tag} & Serverless ({w_short})"[:60]
        seo_desc = _fit_seo_desc(
            f"Hopper cloud GPU pricing ({snap_date}, {week_key}): {headline_stat}. "
            f"H100 ({_fmt_hr(h100)}) & H200 ({_fmt_hr(h200)}) pod vs serverless duty math.",
            f"Verified Hopper cloud GPU pricing ({snap_date}, {week_key}): H100 {_fmt_hr(h100)} & H200 {_fmt_hr(h200)} dedicated pod vs scale-to-zero duty-cycle math.",
        )
        h1_variants = [
            f"Hopper H100 & H200 Cloud GPU Pricing: Serverless Duty-Cycle Cutoff & Concurrency ({week_key})",
            f"Dedicated Hopper Pods vs. Scale-to-Zero Serverless GPUs: Warm-Tail Price Bulletin ({week_key})",
            f"H100 SXM vs. PCIe & H200 Cloud GPU Capacity Ledger: Concurrency Scaling ({week_key})",
        ]
        h1 = h1_variants[sub_variant]
        subtitle = (
            f"Benchmarked {snap_date} against {prev_date}: dedicated Hopper hourly floors versus scale-to-zero "
            f"per-second GPU billing across {current['gpu_offer_count']} verified cloud offers."
        )
        key_verdict = (
            f"In {week_key} ({snap_date}), {headline_stat}. Hopper floors sit at {_fmt_hr(h100p)} for H100 PCIe, "
            f"{_fmt_hr(h100)} for H100 SXM, and {_fmt_hr(h200)} for H200 SXM (Modal Serverless H100: {modal_h100_str}), "
            f"placing warm-tail serverless-to-dedicated crossover at {duty_band_str} duty."
        )
        sections = [
            {
                "id": "hopper-sxm-pcie-h200-spread",
                "heading": f"Hopper SXM, PCIe & H200 Floor Spreads ({prev_date} -> {snap_date})",
                "paragraphs": [
                    f"Across the {snap_date} verification sweep, H100 PCIe ({_fmt_hr(h100p)}, {_fmt_mo(h100p)}) trades at {sxm_discount_str} to H100 SXM ({_fmt_hr(h100)}, {_fmt_mo(h100)}), while 141GB H200 SXM clears at {_fmt_hr(h200)} ({_fmt_mo(h200)}). That three-tier Hopper ladder maps cleanly onto concurrency regimes.",
                    "Single-stream and moderate-batch 32B FP8 services rarely saturate H100 PCIe's 2.0 TB/s HBM2e bus. Once continuous batching climbs past 20 concurrent users—or tensor parallelism spans 2+ GPUs—H100 SXM's 3.35 TB/s HBM3 and 900 GB/s NVLink 4 cut cost per million tokens decisively.",
                ],
                "bullets": move_lines,
            },
            {
                "id": "serverless-warm-tail-inflection",
                "heading": f"Dedicated Pods vs. Scale-to-Zero Serverless ({duty_band_str} Duty Inflection)",
                "paragraphs": [
                    f"Comparing dedicated H100 SXM ({_fmt_hr(h100)}) against per-second Modal Serverless H100 ({modal_h100_str}) yields a raw compute ratio of {raw_duty_str} and a warm-tail production crossover band of {duty_band_str} traffic duty cycle once 60s-300s keep-warm windows are billed.",
                    "Teams running business-hours SaaS traffic below 30% duty minimize spend on scale-to-zero Modal or RunPod Serverless Flex workers; sustained queues and multi-region production APIs above 50% duty recover margin by locking in per-second dedicated pods.",
                ],
            },
        ]
        faq = [
            {
                "q": f"At what utilization do dedicated H100 pods beat serverless GPUs in {week_key}?",
                "a": f"With dedicated H100 SXM at {_fmt_hr(h100)} vs. Modal Serverless H100 ({modal_h100_str}), warm-tail container idling places crossover at {duty_band_str} sustained duty cycle.",
            },
            {
                "q": f"Is H100 PCIe ({_fmt_hr(h100p)}) or H100 SXM ({_fmt_hr(h100)}) better for 1-GPU FP8?",
                "a": "H100 PCIe lowers fixed monthly spend on 1-GPU 32B FP8 endpoints below bandwidth saturation, whereas H100 SXM delivers +67% decode bandwidth (3.35 vs 2.0 TB/s) and mandatory NVLink for 2x+ GPU splits.",
            },
            {
                "q": f"When does 1x H200 SXM ({_fmt_hr(h200)}) undercut 2x H100 SXM?",
                "a": f"On 70B FP8 (~90 GB with KV-cache), 1x H200 SXM ({_fmt_mo(h200)}) replaces 2x H100 SXM ({_fmt_mo(h100, 2)}) whenever a single H200 replica meets peak tok/s demand.",
            },
            {
                "q": "How does the weekly pipeline avoid spawning thin ISO-week archive pages?",
                "a": "Weekly runs refresh verified snapshot telemetry in place without spawning new indexable ISO-week URLs; new indexable articles unlock strictly from keyword-vetted evergreen studies.",
            },
        ]
        table_col_header = "Pod vs Srv"
        mid_meta = {
            "eyebrow": f"{week_key} Duty-Cycle Cutoff",
            "headline": f"Dedicated Hopper pods vs. serverless ({modal_h100_str}) crossover: {duty_band_str}",
            "metric": f"H100 {_fmt_hr(h100)}",
            "detail": "Simulate warm-tail idling and workday burst peaks across Modal, RunPod Flex, and 24/7 pods.",
            "calc_label": "Simulate My Duty Cycle",
            "calc_href": "/compare/serverless-vs-dedicated-gpu",
            "target_gpu": "h100-sxm",
        }
        end_meta = {
            "eyebrow": "Hopper SKU Selection",
            "headline": f"Compare H100 SXM ({_fmt_hr(h100)}) vs. H200 ({_fmt_hr(h200)}) vs. H100 PCIe ({_fmt_hr(h100p)})",
            "metric": f"H200 {_fmt_hr(h200)}",
            "detail": "Check replica scaling thresholds where 2x H100 SXM overtakes 1x H200 under burst concurrency.",
            "calc_label": "Compare H100 vs H200",
            "calc_href": "/compare/h100-vs-h200",
            "target_gpu": "h200-sxm",
        }
        related_tools = [
            {"label": "Serverless vs. Dedicated GPU", "href": "/compare/serverless-vs-dedicated-gpu", "meta": f"Duty crossover: {duty_band_str}"},
            {"label": "H100 SXM vs. H200 SXM Duel", "href": "/compare/h100-vs-h200", "meta": f"{_fmt_hr(h100)} vs {_fmt_hr(h200)} TCO"},
            {"label": "H100 SXM vs. H100 PCIe Duel", "href": "/compare/h100-sxm-vs-h100-pcie", "meta": "NVLink HBM3 vs PCIe HBM2e"},
        ]

    return {
        "focus_slot": slot_idx,
        "focus_theme": focus_theme,
        "seo_title": seo_title,
        "seo_description": seo_desc,
        "h1": h1,
        "subtitle": subtitle,
        "key_verdict": key_verdict,
        "table_metric_header": table_col_header,
        "sections": sections,
        "faq": faq,
        "mid_callout": mid_meta,
        "end_callout": end_meta,
        "related_tools": related_tools,
    }


EVERGREEN_BULLETIN_SLUG = "cloud-gpu-weekly-price-tracker"
ISO_WEEK_SLUG_RE = re.compile(r"-w\d{2}$", re.I)


def build_bulletin_record(
    current: dict[str, Any],
    previous: dict[str, Any] | None,
    slug_override: str | None = None,
    modal_h100_rate: float | None = None,
) -> dict[str, Any]:
    week_key = str(current["week_key"])
    slug = slug_override or EVERGREEN_BULLETIN_SLUG
    gpu_moves, api_moves, new_gpus = compute_movements(current, previous)

    h100_rate = current["gpu_floors"].get("h100-sxm", {}).get("price_per_hour")
    mi300x_rate = current["gpu_floors"].get("mi300x", {}).get("price_per_hour")
    h200_rate = current["gpu_floors"].get("h200-sxm", {}).get("price_per_hour")
    b200_rate = current["gpu_floors"].get("b200", {}).get("price_per_hour")

    biggest_drop = next((m for m in gpu_moves if m["delta_pct"] < 0), None)
    if biggest_drop:
        headline_stat = (
            f"{biggest_drop['gpu_name']} fell {abs(biggest_drop['delta_pct']):.1f}% "
            f"to ${biggest_drop['curr_hourly']:.3f}/hr"
        )
    elif api_moves and api_moves[0]["delta_pct"] < 0:
        top_api = api_moves[0]
        headline_stat = (
            f"{top_api['display_name']} fell {abs(top_api['delta_pct']):.1f}% "
            f"to ${top_api['curr_blended_1m']:.4f}/1M"
        )
    else:
        floor_parts = []
        if isinstance(h100_rate, (int, float)):
            floor_parts.append(f"H100 SXM ${h100_rate:.2f}/hr")
        if isinstance(mi300x_rate, (int, float)):
            floor_parts.append(f"MI300X ${mi300x_rate:.2f}/hr")
        if isinstance(h200_rate, (int, float)):
            floor_parts.append(f"H200 ${h200_rate:.2f}/hr")
        headline_stat = " · ".join(floor_parts) if floor_parts else "Verified weekly GPU floor snapshot"

    editorial = build_editorial_focus(
        current,
        previous,
        gpu_moves,
        api_moves,
        new_gpus,
        headline_stat,
        modal_h100_rate=modal_h100_rate,
    )

    return {
        "week_key": week_key,
        "slug": slug,
        "snapshot_date_utc": current["snapshot_date_utc"],
        "generated_at_utc": current["generated_at_utc"],
        "compared_against_date_utc": previous["snapshot_date_utc"] if previous else None,
        "gpu_offer_count": current["gpu_offer_count"],
        "api_model_count": current["api_model_count"],
        "headline_stat": headline_stat,
        "focus_slot": editorial["focus_slot"],
        "focus_theme": editorial["focus_theme"],
        "key_floors": {
            "h100_sxm": h100_rate,
            "h200_sxm": h200_rate,
            "b200": b200_rate,
            "mi300x": mi300x_rate,
        },
        "gpu_floors": current["gpu_floors"],
        "gpu_moves": gpu_moves,
        "api_moves": api_moves,
        "newly_tracked_gpus": new_gpus,
        "has_verified_moves": bool(gpu_moves or api_moves or new_gpus),
        "editorial": editorial,
    }


def _extract_modal_h100_from_prices_file(prices_path: Path) -> float | None:
    if not prices_path.exists():
        return None
    try:
        prices = json.loads(prices_path.read_text(encoding="utf-8"))
    except Exception:
        return None
    matches = [
        float(o["price_per_hour"])
        for o in prices.get("gpu_offers", [])
        if o.get("provider") == "modal"
        and o.get("gpu_slug") == "h100-sxm"
        and isinstance(o.get("price_per_hour"), (int, float))
        and float(o["price_per_hour"]) > 0
    ]
    return round(min(matches), 4) if matches else None


def rebuild_bulletins_from_snapshots(
    snapshots_path: Path,
    price_history_path: Path,
    bulletins_path: Path,
) -> int:
    """Deterministically rebuilds archived bulletins while preserving legacy slugs (no new -wNN routes)."""
    snapshots: list[dict[str, Any]] = json.loads(snapshots_path.read_text(encoding="utf-8"))
    daily_history: list[dict[str, Any]] = (
        json.loads(price_history_path.read_text(encoding="utf-8"))
        if price_history_path.exists()
        else []
    )
    existing_payload: dict[str, Any] = (
        json.loads(bulletins_path.read_text(encoding="utf-8"))
        if bulletins_path.exists()
        else {"bulletins": []}
    )
    last_checked_by_week = {
        str(b.get("week_key")): b.get("last_checked_utc")
        for b in existing_payload.get("bulletins", [])
        if b.get("week_key")
    }
    slug_by_week = {
        str(b.get("week_key")): str(b.get("slug"))
        for b in existing_payload.get("bulletins", [])
        if b.get("week_key") and b.get("slug")
    }
    live_modal_h100 = _extract_modal_h100_from_prices_file(price_history_path.parent / "prices.json")

    snapshots.sort(key=lambda s: str(s.get("week_key", "")))
    rebuilt: list[dict[str, Any]] = []
    for idx, snap in enumerate(snapshots):
        baseline = (
            snapshots[idx - 1]
            if idx > 0
            else _baseline_from_daily_history(daily_history, str(snap["snapshot_date_utc"]))
        )
        wk = str(snap.get("week_key", ""))
        rec = build_bulletin_record(
            snap,
            baseline,
            slug_override=slug_by_week.get(wk),
            modal_h100_rate=live_modal_h100,
        )
        rec["last_checked_utc"] = last_checked_by_week.get(rec["week_key"]) or snap["generated_at_utc"]
        rebuilt.append(rec)

    rebuilt.sort(key=lambda b: str(b.get("week_key", "")), reverse=True)
    rebuilt = rebuilt[:MAX_ARCHIVED_BULLETINS]
    payload = {
        "schema_version": "1.1",
        "latest_week_key": rebuilt[0]["week_key"] if rebuilt else "",
        "max_archived_weeks": MAX_ARCHIVED_BULLETINS,
        "bulletins": rebuilt,
    }
    bulletins_path.write_text(json.dumps(payload, indent=2) + "\n", encoding="utf-8")
    return len(rebuilt)


def generate_weekly_artifacts(
    prices_path: Path,
    price_history_path: Path,
    history_dir: Path,
) -> dict[str, Any]:
    prices = json.loads(prices_path.read_text(encoding="utf-8"))
    daily_history = (
        json.loads(price_history_path.read_text(encoding="utf-8"))
        if price_history_path.exists()
        else []
    )

    history_dir.mkdir(parents=True, exist_ok=True)
    snapshots_path = history_dir / "weekly_snapshots.json"
    bulletins_path = history_dir / "weekly_bulletins.json"

    existing_snapshots: list[dict[str, Any]] = (
        json.loads(snapshots_path.read_text(encoding="utf-8"))
        if snapshots_path.exists()
        else []
    )
    existing_bulletins_payload: dict[str, Any] = (
        json.loads(bulletins_path.read_text(encoding="utf-8"))
        if bulletins_path.exists()
        else {"schema_version": "1.1", "latest_week_key": "", "bulletins": []}
    )
    existing_bulletins: list[dict[str, Any]] = list(existing_bulletins_payload.get("bulletins", []))

    current_snap = build_snapshot_from_prices(prices)
    week_key = current_snap["week_key"]

    prior_week_snaps = [s for s in existing_snapshots if s.get("week_key") != week_key]
    prior_week_snaps.sort(key=lambda s: str(s.get("week_key", "")))
    baseline = (
        prior_week_snaps[-1]
        if prior_week_snaps
        else _baseline_from_daily_history(daily_history, current_snap["snapshot_date_utc"])
    )

    # The living bulletin always sits on the evergreen, indexable route. A latest record still carrying a
    # legacy *-wNN slug (built noindex) is promoted to it; older *-wNN records stay as frozen archives.
    if existing_bulletins and (
        not existing_bulletins[0].get("slug") or ISO_WEEK_SLUG_RE.search(str(existing_bulletins[0]["slug"]))
    ):
        existing_bulletins[0] = {**existing_bulletins[0], "slug": EVERGREEN_BULLETIN_SLUG}
    preserved_slug = str(existing_bulletins[0]["slug"]) if existing_bulletins else EVERGREEN_BULLETIN_SLUG
    candidate_bulletin = build_bulletin_record(
        current_snap,
        baseline,
        slug_override=preserved_slug,
        modal_h100_rate=current_snap.get("modal_h100_hourly"),
    )

    changed_urls: list[str] = []
    evergreen_ping_urls = ["/insights", "/insights/cheapest-cloud-gpu-prices-index", "/prices", "/"]
    if not re.search(r"-w\d{2}$", preserved_slug, re.I):
        evergreen_ping_urls.append(f"/insights/{preserved_slug}")

    if existing_bulletins:
        latest_existing = existing_bulletins[0]
        same_week = latest_existing.get("week_key") == week_key
        if same_week:
            comparable_old = {k: v for k, v in latest_existing.items() if k != "last_checked_utc"}
            comparable_new = {k: v for k, v in candidate_bulletin.items() if k != "last_checked_utc"}
            if comparable_old != comparable_new:
                candidate_bulletin["last_checked_utc"] = current_snap["generated_at_utc"]
                existing_bulletins[0] = candidate_bulletin
                changed_urls.extend(evergreen_ping_urls)
        elif not candidate_bulletin["has_verified_moves"]:
            latest_copy = dict(latest_existing)
            if latest_copy.get("last_checked_utc") != current_snap["generated_at_utc"]:
                latest_copy["last_checked_utc"] = current_snap["generated_at_utc"]
                existing_bulletins[0] = latest_copy
                changed_urls.extend(["/insights", "/insights/cheapest-cloud-gpu-prices-index"])
        else:
            candidate_bulletin["last_checked_utc"] = current_snap["generated_at_utc"]
            existing_bulletins[0] = candidate_bulletin
            changed_urls.extend(evergreen_ping_urls)
    else:
        candidate_bulletin["last_checked_utc"] = current_snap["generated_at_utc"]
        existing_bulletins = [candidate_bulletin]
        changed_urls.extend(evergreen_ping_urls)

    updated_snapshots = [s for s in existing_snapshots if s.get("week_key") != week_key]
    updated_snapshots.append(current_snap)
    updated_snapshots.sort(key=lambda s: str(s.get("week_key", "")))
    updated_snapshots = updated_snapshots[-MAX_SNAPSHOTS:]

    existing_bulletins = existing_bulletins[:MAX_ARCHIVED_BULLETINS]

    new_bulletins_payload = {
        "schema_version": "1.1",
        "latest_week_key": existing_bulletins[0]["week_key"] if existing_bulletins else "",
        "max_archived_weeks": MAX_ARCHIVED_BULLETINS,
        "bulletins": existing_bulletins,
    }

    snapshots_json = json.dumps(updated_snapshots, indent=2) + "\n"
    bulletins_json = json.dumps(new_bulletins_payload, indent=2) + "\n"

    wrote_files = False
    if not snapshots_path.exists() or snapshots_path.read_text(encoding="utf-8") != snapshots_json:
        snapshots_path.write_text(snapshots_json, encoding="utf-8")
        wrote_files = True
    if not bulletins_path.exists() or bulletins_path.read_text(encoding="utf-8") != bulletins_json:
        bulletins_path.write_text(bulletins_json, encoding="utf-8")
        wrote_files = True

    return {
        "week_key": week_key,
        "latest_slug": existing_bulletins[0]["slug"] if existing_bulletins else "",
        "bulletin_count": len(existing_bulletins),
        "wrote_files": wrote_files,
        "changed_urls": sorted(set(changed_urls)),
    }


def _tokenize_3grams(text: str) -> set[str]:
    words = re.findall(r"[a-z0-9]+", text.lower())
    if len(words) < 3:
        return {" ".join(words)} if words else set()
    return {f"{words[i]} {words[i + 1]} {words[i + 2]}" for i in range(len(words) - 2)}


def jaccard_3gram_similarity(text_a: str, text_b: str) -> float:
    sa = _tokenize_3grams(text_a)
    sb = _tokenize_3grams(text_b)
    if not sa and not sb:
        return 1.0
    if not sa or not sb:
        return 0.0
    inter = len(sa & sb)
    return inter / float(len(sa) + len(sb) - inter)


def article_dict_to_corpus_text(article: dict[str, Any]) -> str:
    parts: list[str] = [
        str(article.get("h1", "")),
        str(article.get("subtitle", "")),
        str(article.get("keyVerdict", "")),
    ]
    pt = article.get("primaryTable") or {}
    parts.append(str(pt.get("caption", "")))
    for row in pt.get("rows") or []:
        if isinstance(row, list):
            parts.extend(str(c) for c in row)
    for sec in article.get("sections") or []:
        parts.append(str(sec.get("heading", "")))
        parts.extend(str(p) for p in (sec.get("paragraphs") or []))
        parts.extend(str(b) for b in (sec.get("bullets") or []))
    for f in article.get("faq") or []:
        parts.append(str(f.get("q", "")))
        parts.append(str(f.get("a", "")))
    return " ".join(parts)


KEYWORD_STOPWORDS = {
    "a",
    "an",
    "and",
    "at",
    "by",
    "for",
    "from",
    "how",
    "in",
    "is",
    "of",
    "on",
    "or",
    "the",
    "to",
    "vs",
    "with",
}


def _normalize_keyword_tokens(text: str) -> set[str]:
    tokens = re.findall(r"[a-z0-9]+", text.lower())
    filtered = {t for t in tokens if t not in KEYWORD_STOPWORDS and (len(t) > 1 or t.isdigit())}
    return filtered if filtered else set(tokens)


def keyword_token_overlap(keyword_phrase: str, live_heading: str) -> float:
    kw_tokens = _normalize_keyword_tokens(keyword_phrase)
    doc_tokens = _normalize_keyword_tokens(live_heading)
    if not kw_tokens or not doc_tokens:
        return 0.0
    return len(kw_tokens & doc_tokens) / float(len(kw_tokens))


def validate_candidate_editorial_topic(
    candidate: dict[str, Any],
    existing_articles: list[dict[str, Any]],
    rules: dict[str, Any] | None = None,
    blocked_slugs: list[str] | None = None,
    target_keywords: list[str] | None = None,
) -> tuple[bool, str]:
    cfg = rules or {}
    min_t = int(cfg.get("min_title_chars", 32))
    max_t = int(cfg.get("max_title_chars", 64))
    min_d = int(cfg.get("min_description_chars", 105))
    max_d = int(cfg.get("max_description_chars", 158))
    max_kw_overlap = float(cfg.get("max_keyword_token_overlap", 0.60))
    max_competing_kw_overlap = float(cfg.get("max_competing_slug_keyword_overlap", 0.55))
    max_jac = float(cfg.get("max_jaccard_3gram", 0.18))
    max_competing_jac = float(cfg.get("max_competing_slug_jaccard_3gram", 0.15))

    slug = str(candidate.get("slug", "")).strip()
    title = str(candidate.get("seoTitle", "")).strip()
    desc = str(candidate.get("seoDescription", "")).strip()

    if not slug or re.search(r"-w\d{2}$", slug, re.I):
        return False, f"invalid or ISO-week slug {slug!r}"
    if not (min_t <= len(title) <= max_t):
        return False, f"seoTitle length {len(title)} outside {min_t}..{max_t}: {title!r}"
    if not (min_d <= len(desc) <= max_d):
        return False, f"seoDescription length {len(desc)} outside {min_d}..{max_d}: {desc!r}"

    competing_set = {s.strip() for s in (blocked_slugs or []) if isinstance(s, str) and s.strip()}
    if slug in competing_set:
        return False, f"cannibalization_blocked_slugs must list competing live slugs, not candidate's own slug {slug!r}"

    existing_slugs = {str(a.get("slug", "")) for a in existing_articles}
    if slug in existing_slugs:
        return False, f"slug {slug!r} already exists in corpus"

    existing_titles = {str(a.get("seoTitle", "")).strip().lower() for a in existing_articles}
    if title.lower() in existing_titles:
        return False, f"duplicate seoTitle {title!r}"

    effective_keywords = [
        kw.strip()
        for kw in (target_keywords if target_keywords is not None else [title, str(candidate.get("h1", ""))])
        if isinstance(kw, str) and kw.strip()
    ]
    if not effective_keywords:
        return False, "missing target_keywords for anti-cannibalization check"

    for art in existing_articles:
        other_slug = str(art.get("slug", ""))
        if re.search(r"-w\d{2}$", other_slug, re.I):
            continue
        is_competing = other_slug in competing_set
        kw_cap = max_competing_kw_overlap if is_competing else max_kw_overlap
        for kw in effective_keywords:
            for field_name in ("seoTitle", "h1"):
                live_heading = str(art.get(field_name, "")).strip()
                if not live_heading:
                    continue
                ov = keyword_token_overlap(kw, live_heading)
                if ov >= kw_cap:
                    return (
                        False,
                        f"target_keyword {kw!r} token overlap {ov:.2f} >= {kw_cap:.2f} with {other_slug!r} {field_name} ({live_heading!r})",
                    )

    cand_text = article_dict_to_corpus_text(candidate)
    for art in existing_articles:
        other_slug = str(art.get("slug", ""))
        if re.search(r"-w\d{2}$", other_slug, re.I):
            continue
        jac_cap = max_competing_jac if other_slug in competing_set else max_jac
        sim = jaccard_3gram_similarity(cand_text, article_dict_to_corpus_text(art))
        if sim >= jac_cap:
            return False, f"3-gram Jaccard {sim:.3f} >= {jac_cap:.3f} vs {other_slug!r}"

    return True, "ok"


def _inspect_insights_via_esbuild(repo_root: Path, candidate_slug: str) -> tuple[list[dict[str, Any]], dict[str, Any] | None]:
    js = f"""
import('esbuild').then(async esb => {{
  const code = `
    import {{ getAllPillarInsights, buildQueuedInsightBySlug }} from './src/lib/insights.ts';
    const existing = getAllPillarInsights();
    const candidate = buildQueuedInsightBySlug({json.dumps(candidate_slug)});
    process.stdout.write(JSON.stringify({{ existing, candidate }}));
  `;
  const r = await esb.build({{
    stdin: {{ contents: code, resolveDir: process.cwd(), loader: 'ts' }},
    bundle: true,
    platform: 'node',
    format: 'cjs',
    write: false,
  }});
  new Function('require', 'module', 'exports', r.outputFiles[0].text)(null, {{}}, {{}});
}});
"""
    raw = subprocess.check_output(["node", "-e", js], cwd=str(repo_root), text=True, encoding="utf-8")
    parsed = json.loads(raw)
    return list(parsed.get("existing") or []), parsed.get("candidate")


def unlock_next_editorial_topic(
    repo_root: Path,
    queue_path: Path,
    unlocked_path: Path,
    week_key: str,
    timestamp_utc: str,
) -> dict[str, Any]:
    """Unlocks at most 1 queued evergreen topic per weekly run if all SEO, keyword-overlap & Jaccard gates pass."""
    if not queue_path.exists():
        return {"unlocked_slug": None, "reason": "no_queue_file"}

    queue_payload = json.loads(queue_path.read_text(encoding="utf-8"))
    rules = queue_payload.get("anti_cannibalization") or {}
    queue_items = sorted(
        list(queue_payload.get("queue") or []),
        key=lambda item: int(item.get("priority", 999)),
    )

    unlocked_payload = (
        json.loads(unlocked_path.read_text(encoding="utf-8"))
        if unlocked_path.exists()
        else {"schema_version": "1.0", "unlocked": []}
    )
    unlocked_list: list[dict[str, Any]] = list(unlocked_payload.get("unlocked") or [])

    # Enforce max 1 unlock per ISO week (idempotent across retries within the same week)
    if any(str(u.get("week_key")) == week_key for u in unlocked_list):
        return {"unlocked_slug": None, "reason": f"already_unlocked_in_{week_key}"}

    unlocked_slugs = {str(u.get("slug", "")).strip() for u in unlocked_list}
    for item in queue_items:
        slug = str(item.get("slug", "")).strip()
        if not slug or slug in unlocked_slugs:
            continue
        existing_articles, candidate = _inspect_insights_via_esbuild(repo_root, slug)
        if not candidate:
            continue
        ok, reason = validate_candidate_editorial_topic(
            candidate=candidate,
            existing_articles=existing_articles,
            rules=rules,
            blocked_slugs=list(item.get("cannibalization_blocked_slugs") or []),
            target_keywords=list(item.get("target_keywords") or []),
        )
        if ok:
            unlocked_list.append(
                {
                    "slug": slug,
                    "week_key": week_key,
                    "unlocked_at_utc": timestamp_utc,
                    "seo_title": candidate.get("seoTitle", ""),
                }
            )
            new_payload = {
                "schema_version": str(unlocked_payload.get("schema_version", "1.0")),
                "unlocked": unlocked_list,
            }
            unlocked_path.write_text(json.dumps(new_payload, indent=2) + "\n", encoding="utf-8")
            return {"unlocked_slug": slug, "reason": "unlocked"}

    return {"unlocked_slug": None, "reason": "no_eligible_queued_topic"}


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Generate deterministic weekly GPU & LLM price bulletins.")
    parser.add_argument("--changed-urls-out", type=Path, help="Optional file to write changed URLs for IndexNow.")
    parser.add_argument(
        "--rebuild-from-snapshots",
        action="store_true",
        help="Rebuild archived weekly_bulletins.json deterministically from weekly_snapshots.json.",
    )
    parser.add_argument(
        "--unlock-queued",
        action="store_true",
        help="Unlock at most 1 queued evergreen insight from data/editorial_queue.json if SEO & Jaccard checks pass.",
    )
    parser.add_argument(
        "--render-visuals",
        action="store_true",
        help="Re-generate public/og/articles/<slug>.png cards via scripts/generate_article_visuals.py.",
    )
    args = parser.parse_args(argv)

    repo_root = Path(__file__).resolve().parent.parent
    history_dir = repo_root / "data" / "history"
    price_history_path = repo_root / "data" / "price_history.json"

    if args.rebuild_from_snapshots:
        count = rebuild_bulletins_from_snapshots(
            snapshots_path=history_dir / "weekly_snapshots.json",
            price_history_path=price_history_path,
            bulletins_path=history_dir / "weekly_bulletins.json",
        )
        print(f"Rebuilt {count} archived weekly bulletins from weekly_snapshots.json.")
        return 0

    result = generate_weekly_artifacts(
        prices_path=repo_root / "data" / "prices.json",
        price_history_path=price_history_path,
        history_dir=history_dir,
    )

    unlocked_slug = None
    if args.unlock_queued:
        prices = json.loads((repo_root / "data" / "prices.json").read_text(encoding="utf-8"))
        unlock_res = unlock_next_editorial_topic(
            repo_root=repo_root,
            queue_path=repo_root / "data" / "editorial_queue.json",
            unlocked_path=repo_root / "data" / "unlocked_insights.json",
            week_key=result["week_key"],
            timestamp_utc=str(prices.get("generated_at_utc", "")),
        )
        unlocked_slug = unlock_res.get("unlocked_slug")
        if unlocked_slug:
            result["wrote_files"] = True
            result["changed_urls"] = sorted(
                set(result["changed_urls"]) | {"/insights", f"/insights/{unlocked_slug}", "/"}
            )
            print(f"Unlocked queued evergreen study: {unlocked_slug}")

    if args.render_visuals:
        visuals_script = repo_root / "scripts" / "generate_article_visuals.py"
        if visuals_script.exists():
            subprocess.check_call(["python", str(visuals_script)], cwd=str(repo_root))

    if args.changed_urls_out:
        args.changed_urls_out.write_text(
            "\n".join(result["changed_urls"]) + ("\n" if result["changed_urls"] else ""),
            encoding="utf-8",
        )

    print(
        f"Weekly Bulletin Generator: week={result['week_key']} "
        f"latest={result['latest_slug']} archived={result['bulletin_count']} "
        f"unlocked={unlocked_slug or 'none'} wrote={result['wrote_files']}"
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

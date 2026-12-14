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
"""

from __future__ import annotations

import argparse
import datetime as dt
import json
import sys
from pathlib import Path
from typing import Any

MAX_ARCHIVED_BULLETINS = 12
MAX_SNAPSHOTS = 52
GPU_MOVE_THRESHOLD_PCT = 0.5
API_MOVE_THRESHOLD_PCT = 1.0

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

    return {
        "week_key": iso_week_key(generated_at),
        "snapshot_date_utc": generated_at[:10],
        "generated_at_utc": generated_at,
        "gpu_offer_count": len(prices.get("gpu_offers", [])),
        "api_model_count": len(prices.get("api_models", [])),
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

    # Sort biggest drops first
    gpu_moves.sort(key=lambda m: (m["delta_pct"], m["gpu_slug"]))
    api_moves.sort(key=lambda m: (m["delta_pct"], m["model_slug"]))
    new_gpus.sort()
    return gpu_moves, api_moves, new_gpus


def build_bulletin_record(
    current: dict[str, Any],
    previous: dict[str, Any] | None,
) -> dict[str, Any]:
    week_key = str(current["week_key"])
    slug = f"weekly-gpu-price-index-{week_key.lower()}"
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

    return {
        "week_key": week_key,
        "slug": slug,
        "snapshot_date_utc": current["snapshot_date_utc"],
        "generated_at_utc": current["generated_at_utc"],
        "compared_against_date_utc": previous["snapshot_date_utc"] if previous else None,
        "gpu_offer_count": current["gpu_offer_count"],
        "api_model_count": current["api_model_count"],
        "headline_stat": headline_stat,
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
    }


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
        else {"schema_version": "1.0", "latest_week_key": "", "bulletins": []}
    )
    existing_bulletins: list[dict[str, Any]] = list(existing_bulletins_payload.get("bulletins", []))

    current_snap = build_snapshot_from_prices(prices)
    week_key = current_snap["week_key"]

    # Pick comparison baseline: previous ISO week snapshot if present, else earliest daily history entry
    prior_week_snaps = [s for s in existing_snapshots if s.get("week_key") != week_key]
    prior_week_snaps.sort(key=lambda s: str(s.get("week_key", "")))
    baseline = (
        prior_week_snaps[-1]
        if prior_week_snaps
        else _baseline_from_daily_history(daily_history, current_snap["snapshot_date_utc"])
    )

    candidate_bulletin = build_bulletin_record(current_snap, baseline)

    # Anti-spam zero-duplicate guard:
    # If this is a brand-new ISO week with ZERO verified moves and we already have a previous bulletin,
    # refresh the latest bulletin's last_checked_utc without creating a hollow duplicate weekly slug.
    same_week_existing = next((b for b in existing_bulletins if b.get("week_key") == week_key), None)
    changed_urls: list[str] = []

    if same_week_existing is not None:
        # Update same-week bulletin only if actual floors/moves changed
        comparable_old = {k: v for k, v in same_week_existing.items() if k != "last_checked_utc"}
        comparable_new = {k: v for k, v in candidate_bulletin.items() if k != "last_checked_utc"}
        if comparable_old != comparable_new:
            candidate_bulletin["last_checked_utc"] = current_snap["generated_at_utc"]
            existing_bulletins = [
                candidate_bulletin if b.get("week_key") == week_key else b for b in existing_bulletins
            ]
            changed_urls.extend(["/insights", f"/insights/{candidate_bulletin['slug']}", "/prices", "/"])
    elif not candidate_bulletin["has_verified_moves"] and existing_bulletins:
        # 0 verified price movement in new week: avoid empty duplicate page; update live freshness stamp only
        latest = dict(existing_bulletins[0])
        if latest.get("last_checked_utc") != current_snap["generated_at_utc"]:
            latest["last_checked_utc"] = current_snap["generated_at_utc"]
            existing_bulletins[0] = latest
            changed_urls.extend(["/insights", f"/insights/{latest['slug']}"])
    else:
        candidate_bulletin["last_checked_utc"] = current_snap["generated_at_utc"]
        existing_bulletins.append(candidate_bulletin)
        changed_urls.extend(["/insights", f"/insights/{candidate_bulletin['slug']}", "/prices", "/"])

    # Upsert snapshot for week_key and cap rolling retention
    updated_snapshots = [s for s in existing_snapshots if s.get("week_key") != week_key]
    updated_snapshots.append(current_snap)
    updated_snapshots.sort(key=lambda s: str(s.get("week_key", "")))
    updated_snapshots = updated_snapshots[-MAX_SNAPSHOTS:]

    # Sort newest bulletin first and cap archive retention
    existing_bulletins.sort(key=lambda b: str(b.get("week_key", "")), reverse=True)
    existing_bulletins = existing_bulletins[:MAX_ARCHIVED_BULLETINS]

    new_bulletins_payload = {
        "schema_version": "1.0",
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


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Generate deterministic weekly GPU & LLM price bulletins.")
    parser.add_argument("--changed-urls-out", type=Path, help="Optional file to write changed URLs for IndexNow.")
    args = parser.parse_args(argv)

    repo_root = Path(__file__).resolve().parent.parent
    result = generate_weekly_artifacts(
        prices_path=repo_root / "data" / "prices.json",
        price_history_path=repo_root / "data" / "price_history.json",
        history_dir=repo_root / "data" / "history",
    )

    if args.changed_urls_out:
        args.changed_urls_out.write_text(
            "\n".join(result["changed_urls"]) + ("\n" if result["changed_urls"] else ""),
            encoding="utf-8",
        )

    print(
        f"Weekly Bulletin Generator: week={result['week_key']} "
        f"latest={result['latest_slug']} archived={result['bulletin_count']} "
        f"wrote={result['wrote_files']}"
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

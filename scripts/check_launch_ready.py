"""Super Board Pre-Launch Gate Checker (blocks public launch if placeholders or stale/invalid prices remain)."""

from __future__ import annotations

import json
import sys
from pathlib import Path

from validate_prices import validate_prices_payload

ROOT = Path(__file__).resolve().parent.parent


def main() -> int:
    aff_path = ROOT / "config" / "affiliates.json"
    prices_path = ROOT / "data" / "prices.json"

    aff = json.loads(aff_path.read_text(encoding="utf-8"))
    prices = json.loads(prices_path.read_text(encoding="utf-8"))

    schema_errs = validate_prices_payload(prices)
    blockers: list[str] = []
    warnings: list[str] = []

    if schema_errs:
        blockers.append(f"prices.json schema failed ({len(schema_errs)} errors)")

    active_affiliates: list[str] = []
    placeholder_affiliates: list[str] = []
    for pid, info in aff.get("providers", {}).items():
        if info.get("is_affiliate"):
            aid = str(info.get("affiliate_id") or "")
            if not aid or aid.startswith("REPLACE_"):
                placeholder_affiliates.append(pid)
            else:
                active_affiliates.append(pid)

    if not active_affiliates:
        blockers.append(
            f"NO-GO (Revenue Gate): 0 real partner IDs configured in config/affiliates.json "
            f"(placeholders still set on: {', '.join(placeholder_affiliates)}). "
            "Activate at least 1 paying partner ID (RunPod / Vultr / DigitalOcean) before public Show HN launch."
        )
    elif placeholder_affiliates:
        warnings.append(
            f"Partial affiliate activation: active={active_affiliates}, pending={placeholder_affiliates} "
            "(pending providers safely emit direct non-sponsored links)."
        )

    fallback_sources = [
        k for k, v in prices.get("sources", {}).items() if v.get("status") != "ok"
    ]
    if fallback_sources:
        warnings.append(f"Sources currently on cached fallback: {', '.join(fallback_sources)}")

    print("=== GPU Break-Even Radar — Super Board Launch Readiness Check ===")
    print(f"  prices.json : {len(prices['gpu_offers'])} GPU offers, {len(prices['api_models'])} API models (UTC {prices['generated_at_utc']})")
    print(f"  affiliates  : active={active_affiliates or 'NONE'} | pending={placeholder_affiliates}")

    for w in warnings:
        print(f"  [WARN]  {w}")
    for b in blockers:
        print(f"  [BLOCK] {b}")

    if blockers:
        print("\nSTATUS: CONDITIONAL / BLOCKED FOR PUBLIC LAUNCH (technical build is clean; configure >=1 real partner ID first).")
        return 1

    print("\nSTATUS: GREEN — READY FOR PUBLIC LAUNCH!")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

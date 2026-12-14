"""Super Board Pre-Launch Gate Checker (blocks public launch if any enabled affiliate has a placeholder/blank ID or prices fail validation)."""

from __future__ import annotations

import json
import sys
from pathlib import Path
from typing import Any

from validate_prices import validate_prices_payload

ROOT = Path(__file__).resolve().parent.parent


def evaluate_launch_readiness(aff: dict[str, Any], prices: dict[str, Any]) -> tuple[list[str], list[str], list[str], list[str]]:
    """Return (active_affiliates, placeholder_affiliates, warnings, blockers)."""
    schema_errs = validate_prices_payload(prices)
    blockers: list[str] = []
    warnings: list[str] = []

    if schema_errs:
        blockers.append(f"prices.json schema failed ({len(schema_errs)} errors)")

    active_affiliates: list[str] = []
    placeholder_affiliates: list[str] = []
    for section in ("providers", "api_providers"):
        for pid, info in aff.get(section, {}).items():
            if info.get("is_affiliate"):
                param = str(info.get("affiliate_param") or "").strip()
                aid = str(info.get("affiliate_id") or "").strip()
                if not param or not aid or aid.startswith("REPLACE_"):
                    placeholder_affiliates.append(pid)
                else:
                    active_affiliates.append(pid)

    if not active_affiliates:
        blockers.append(
            f"NO-GO (Revenue Gate): 0 real partner IDs configured in config/affiliates.json "
            f"(placeholders/blank on: {', '.join(placeholder_affiliates) or 'none'}). "
            "Activate at least 1 real partner ID before public launch."
        )
    elif placeholder_affiliates:
        blockers.append(
            f"NO-GO (Config Hygiene): enabled affiliate(s) still lack a valid param or non-placeholder ID: "
            f"{', '.join(placeholder_affiliates)}. Either paste the real partner ID or explicitly set "
            "'is_affiliate': false for providers not yet approved."
        )

    fallback_sources = [
        k for k, v in prices.get("sources", {}).items() if v.get("status") != "ok"
    ]
    if fallback_sources:
        warnings.append(f"Sources currently on cached fallback: {', '.join(fallback_sources)}")

    return active_affiliates, placeholder_affiliates, warnings, blockers


def main() -> int:
    aff = json.loads((ROOT / "config" / "affiliates.json").read_text(encoding="utf-8"))
    prices = json.loads((ROOT / "data" / "prices.json").read_text(encoding="utf-8"))

    active_affiliates, placeholder_affiliates, warnings, blockers = evaluate_launch_readiness(aff, prices)

    print("=== GPU Break-Even Radar — Super Board Launch Readiness Check ===")
    print(f"  prices.json : {len(prices['gpu_offers'])} GPU offers, {len(prices['api_models'])} API models (UTC {prices['generated_at_utc']})")
    print(f"  affiliates  : active={active_affiliates or 'NONE'} | unconfigured_enabled={placeholder_affiliates or 'NONE'}")

    for w in warnings:
        print(f"  [WARN]  {w}")
    for b in blockers:
        print(f"  [BLOCK] {b}")

    if blockers:
        print("\nSTATUS: BLOCKED FOR PUBLIC LAUNCH (technical build is clean; resolve affiliate blocker(s) above first).")
        return 1

    print("\nSTATUS: GREEN — READY FOR PUBLIC LAUNCH!")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

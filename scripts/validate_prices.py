"""Strict schema and sanity validator for GPU Break-Even Radar prices.json."""

from __future__ import annotations

import json
import math
import sys
from pathlib import Path
from typing import Any

VALID_GPU_SLUGS = {
    "b200",
    "mi300x",
    "h200-sxm",
    "h100-sxm",
    "h100-pcie",
    "a100-80gb",
    "l40s",
    "rtx-5090",
    "rtx-4090",
}

VALID_BILLING_MODES = {"dedicated_hourly", "serverless_per_sec"}
VALID_SOURCE_TYPES = {"live_api", "verified_list"}


def _is_finite_number(val: Any) -> bool:
    return isinstance(val, (int, float)) and not isinstance(val, bool) and math.isfinite(val)


def validate_prices_payload(payload: Any) -> list[str]:
    """Return list of validation errors (empty list == valid)."""
    errors: list[str] = []
    if not isinstance(payload, dict):
        return ["Root payload must be a JSON object"]

    for req_key in ("schema_version", "generated_at_utc", "sources", "gpu_offers", "api_models"):
        if req_key not in payload:
            errors.append(f"Missing required root key: {req_key}")
    if errors:
        return errors

    gpu_offers = payload["gpu_offers"]
    api_models = payload["api_models"]

    if not isinstance(gpu_offers, list) or len(gpu_offers) < 10:
        errors.append(f"gpu_offers must be a list with >= 10 verified entries (got {type(gpu_offers).__name__})")
    if not isinstance(api_models, list) or len(api_models) < 10:
        errors.append(f"api_models must be a list with >= 10 verified entries (got {type(api_models).__name__})")

    seen_gpu_ids: set[str] = set()
    providers_seen: set[str] = set()

    if isinstance(gpu_offers, list):
        for idx, item in enumerate(gpu_offers):
            prefix = f"gpu_offers[{idx}]"
            if not isinstance(item, dict):
                errors.append(f"{prefix}: must be an object")
                continue
            oid = item.get("id")
            if not isinstance(oid, str) or not oid.strip():
                errors.append(f"{prefix}: missing valid id")
            elif oid in seen_gpu_ids:
                errors.append(f"{prefix}: duplicate id '{oid}'")
            else:
                seen_gpu_ids.add(oid)

            gslug = item.get("gpu_slug")
            if gslug not in VALID_GPU_SLUGS:
                errors.append(f"{prefix} ({oid}): invalid gpu_slug '{gslug}'")

            price = item.get("price_per_hour")
            if not _is_finite_number(price) or price < 0.05 or price > 50.0:
                errors.append(f"{prefix} ({oid}): aberrant price_per_hour={price!r} (expected 0.05..50.0)")

            vram = item.get("vram_gb")
            if not _is_finite_number(vram) or vram < 8 or vram > 512:
                errors.append(f"{prefix} ({oid}): invalid vram_gb={vram!r}")

            min_gpus = item.get("min_gpus")
            if not isinstance(min_gpus, int) or isinstance(min_gpus, bool) or min_gpus < 1 or min_gpus > 64:
                errors.append(f"{prefix} ({oid}): invalid min_gpus={min_gpus!r}")

            if item.get("billing_mode") not in VALID_BILLING_MODES:
                errors.append(f"{prefix} ({oid}): invalid billing_mode={item.get('billing_mode')!r}")

            if item.get("source_type") not in VALID_SOURCE_TYPES:
                errors.append(f"{prefix} ({oid}): invalid source_type={item.get('source_type')!r}")

            surl = item.get("source_url")
            if not isinstance(surl, str) or not surl.startswith("https://"):
                errors.append(f"{prefix} ({oid}): source_url must be https:// URL")

            if not isinstance(item.get("last_verified_utc"), str) or "T" not in item["last_verified_utc"]:
                errors.append(f"{prefix} ({oid}): missing ISO last_verified_utc")

            if isinstance(item.get("provider"), str):
                providers_seen.add(item["provider"])

    if len(providers_seen) < 5:
        errors.append(f"Expected >= 5 distinct GPU cloud providers, got {sorted(providers_seen)}")

    seen_api_ids: set[str] = set()
    if isinstance(api_models, list):
        for idx, item in enumerate(api_models):
            prefix = f"api_models[{idx}]"
            if not isinstance(item, dict):
                errors.append(f"{prefix}: must be an object")
                continue
            mid = item.get("id")
            if not isinstance(mid, str) or not mid.strip():
                errors.append(f"{prefix}: missing valid id")
            elif mid in seen_api_ids:
                errors.append(f"{prefix}: duplicate id '{mid}'")
            else:
                seen_api_ids.add(mid)

            pin = item.get("input_per_1m")
            pout = item.get("output_per_1m")
            pcache = item.get("cached_input_per_1m")
            if not _is_finite_number(pin) or pin < 0.005 or pin > 250.0:
                errors.append(f"{prefix} ({mid}): aberrant input_per_1m={pin!r}")
            if not _is_finite_number(pout) or pout < 0.005 or pout > 500.0:
                errors.append(f"{prefix} ({mid}): aberrant output_per_1m={pout!r}")
            if pcache is not None:
                if not _is_finite_number(pcache) or pcache < 0.0 or (
                    _is_finite_number(pin) and pcache > pin * 1.05
                ):
                    errors.append(f"{prefix} ({mid}): aberrant cached_input_per_1m={pcache!r}")

            ctx = item.get("context_length")
            if not isinstance(ctx, int) or isinstance(ctx, bool) or ctx < 4096 or ctx > 10_000_000:
                errors.append(f"{prefix} ({mid}): invalid context_length={ctx!r}")

            if item.get("source_type") not in VALID_SOURCE_TYPES:
                errors.append(f"{prefix} ({mid}): invalid source_type={item.get('source_type')!r}")

            surl = item.get("source_url")
            if not isinstance(surl, str) or not surl.startswith("https://"):
                errors.append(f"{prefix} ({mid}): source_url must be https:// URL")

            if not isinstance(item.get("last_verified_utc"), str) or "T" not in item["last_verified_utc"]:
                errors.append(f"{prefix} ({mid}): missing ISO last_verified_utc")

    return errors


def main() -> int:
    if len(sys.argv) < 2:
        print("Usage: python scripts/validate_prices.py <path-to-prices.json>", file=sys.stderr)
        return 2
    path = Path(sys.argv[1])
    if not path.exists():
        print(f"File not found: {path}", file=sys.stderr)
        return 1
    try:
        payload = json.loads(path.read_text(encoding="utf-8"))
    except json.JSONDecodeError as exc:
        print(f"Invalid JSON in {path}: {exc}", file=sys.stderr)
        return 1

    errs = validate_prices_payload(payload)
    if errs:
        print(f"VALIDATION FAILED ({len(errs)} errors):", file=sys.stderr)
        for e in errs:
            print(f"  - {e}", file=sys.stderr)
        return 1

    print(
        f"OK: {path} validated ({len(payload['gpu_offers'])} GPU offers across "
        f"{len({x['provider'] for x in payload['gpu_offers']})} providers, "
        f"{len(payload['api_models'])} API models)"
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

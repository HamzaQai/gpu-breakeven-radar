"""Unit tests for the live pricing pipeline & atomic fallback protection."""

from __future__ import annotations

import json
import sys
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "scripts"))

import check_launch_ready  # noqa: E402
import fetch_prices  # noqa: E402
import validate_prices  # noqa: E402


class TestPricePipelineSafety(unittest.TestCase):
    def setUp(self) -> None:
        self.real_prices = json.loads((ROOT / "data" / "prices.json").read_text(encoding="utf-8"))

    def test_real_prices_passes_validator(self) -> None:
        errs = validate_prices.validate_prices_payload(self.real_prices)
        self.assertEqual(errs, [])

    def test_fallback_preserves_last_good_data_when_live_apis_fail(self) -> None:
        with tempfile.TemporaryDirectory() as tmpdir:
            tmp = Path(tmpdir)
            prices_path = tmp / "prices.json"
            history_path = tmp / "price_history.json"
            prices_path.write_text(json.dumps(self.real_prices), encoding="utf-8")

            def failing_fetcher(_now: str):
                raise ConnectionError("Simulated upstream 503 outage")

            payload = fetch_prices.run_pipeline(
                prices_path=prices_path,
                static_path=ROOT / "data" / "verified_static_rates.json",
                history_path=history_path,
                fetchers={
                    "runpod": failing_fetcher,
                    "vastai": failing_fetcher,
                    "vultr": failing_fetcher,
                    "openrouter": failing_fetcher,
                    "novita": failing_fetcher,
                },
            )
            self.assertEqual(payload["sources"]["runpod"]["status"], "fallback_cached")
            self.assertEqual(payload["sources"]["openrouter"]["status"], "fallback_cached")
            api_ids = [x["id"] for x in payload["api_models"]]
            self.assertEqual(len(api_ids), len(set(api_ids)))
            self.assertEqual(len(api_ids), len(self.real_prices["api_models"]))
            self.assertEqual(len(payload["gpu_offers"]), len(self.real_prices["gpu_offers"]))
            self.assertEqual(validate_prices.validate_prices_payload(payload), [])
            # Codex Risk #5: cached fallback rows MUST carry is_cached_fallback=True and preserve original date
            rp_rows = [x for x in payload["gpu_offers"] if x["provider"] == "runpod" and x["source_type"] == "live_api"]
            self.assertTrue(len(rp_rows) > 0)
            self.assertTrue(all(x.get("is_cached_fallback") is True for x in rp_rows))
            orig_ts = {x["id"]: x["last_verified_utc"] for x in self.real_prices["gpu_offers"]}
            for r in rp_rows:
                self.assertEqual(r["last_verified_utc"], orig_ts[r["id"]])

    def test_novita_rows_come_only_from_its_live_public_api(self) -> None:
        static = json.loads((ROOT / "data" / "verified_static_rates.json").read_text(encoding="utf-8"))
        self.assertEqual([x["id"] for x in static["direct_api_benchmarks"] if "novita" in x["id"]], [])
        rows = [x for x in self.real_prices["api_models"] if x["provider"] == "Novita AI"]
        for r in rows:
            self.assertEqual(r["source_type"], "live_api")
            self.assertIn(r["novita_id"], fetch_prices.NOVITA_TRACKED_MODELS)

    def test_novita_parser_uses_decimal_usd_and_skips_unlisted_models(self) -> None:
        sample = {
            "data": [
                {
                    "id": "deepseek/deepseek-v4.1-flash",
                    "context_size": 1048576,
                    "pricing": {
                        "prompt": {"price_per_m": 3000, "price_per_m_decimal": "0.3"},
                        "completion": {"price_per_m": 12000, "price_per_m_decimal": "1.2"},
                        "input_cache_read": {"price_per_m": 60, "price_per_m_decimal": "0.006"},
                    },
                }
            ]
        }
        rows = fetch_prices.parse_novita_models(sample, "2027-01-02T00:00:00Z")
        self.assertEqual([r["id"] for r in rows], ["novita-deepseek-v4-flash"])
        self.assertEqual(
            (rows[0]["input_per_1m"], rows[0]["output_per_1m"], rows[0]["cached_input_per_1m"]), (0.3, 1.2, 0.006)
        )
        with self.assertRaises(RuntimeError):
            fetch_prices.parse_novita_models({"data": []}, "2027-01-02T00:00:00Z")

    def test_corrupt_fetcher_never_overwrites_valid_prices_json(self) -> None:
        with tempfile.TemporaryDirectory() as tmpdir:
            tmp = Path(tmpdir)
            prices_path = tmp / "prices.json"
            history_path = tmp / "price_history.json"
            original_raw = json.dumps(self.real_prices)
            prices_path.write_text(original_raw, encoding="utf-8")

            def corrupt_runpod(now: str):
                return [
                    {
                        "id": "runpod-corrupt-h100",
                        "provider": "runpod",
                        "provider_name": "RunPod",
                        "tier": "Corrupt",
                        "billing_mode": "dedicated_hourly",
                        "gpu_slug": "h100-sxm",
                        "gpu_name": "NVIDIA H100 SXM",
                        "vram_gb": 80,
                        "price_per_hour": -4.2,  # invalid negative price!
                        "min_gpus": 1,
                        "source_type": "live_api",
                        "source_url": "https://www.runpod.io/pricing",
                        "last_verified_utc": now,
                        "notes": "corrupt test row",
                    }
                ]

            def ok_from_cached(provider_key: str):
                return lambda _now: [
                    x for x in self.real_prices["gpu_offers"] if x["provider"] == provider_key
                ]

            with self.assertRaises(ValueError):
                fetch_prices.run_pipeline(
                    prices_path=prices_path,
                    static_path=ROOT / "data" / "verified_static_rates.json",
                    history_path=history_path,
                    fetchers={
                        "runpod": corrupt_runpod,
                        "vastai": ok_from_cached("vastai"),
                        "vultr": ok_from_cached("vultr"),
                        "openrouter": lambda _now: [
                            x for x in self.real_prices["api_models"] if x["source_type"] == "live_api"
                        ],
                    },
                )

            # Assert existing prices.json was completely untouched!
            self.assertEqual(prices_path.read_text(encoding="utf-8"), original_raw)

    def test_launch_gate_blocks_mixed_placeholder_and_whitespace_ids(self) -> None:
        aff_mixed = {
            "providers": {
                "runpod": {"is_affiliate": True, "affiliate_param": "ref", "affiliate_id": "live_rp_123"},
                "vultr": {"is_affiliate": True, "affiliate_param": "ref", "affiliate_id": "REPLACE_VULTR_REF_ID"},
            }
        }
        _, placeholders, _, blockers = check_launch_ready.evaluate_launch_readiness(aff_mixed, self.real_prices)
        self.assertEqual(placeholders, ["vultr"])
        self.assertTrue(len(blockers) >= 1)

        aff_whitespace = {
            "providers": {
                "runpod": {"is_affiliate": True, "affiliate_param": "ref", "affiliate_id": "   "},
            }
        }
        active, placeholders2, _, blockers2 = check_launch_ready.evaluate_launch_readiness(
            aff_whitespace, self.real_prices
        )
        self.assertEqual(active, [])
        self.assertEqual(placeholders2, ["runpod"])
        self.assertTrue(len(blockers2) >= 1)

        aff_clean = {
            "providers": {
                "runpod": {"is_affiliate": True, "affiliate_param": "ref", "affiliate_id": "live_rp_123"},
                "vultr": {"is_affiliate": False, "affiliate_param": "ref", "affiliate_id": "REPLACE_VULTR_REF_ID"},
            }
        }
        active3, placeholders3, _, blockers3 = check_launch_ready.evaluate_launch_readiness(
            aff_clean, self.real_prices
        )
        self.assertEqual(active3, ["runpod"])
        self.assertEqual(placeholders3, [])
        self.assertEqual(blockers3, [])


if __name__ == "__main__":
    unittest.main()

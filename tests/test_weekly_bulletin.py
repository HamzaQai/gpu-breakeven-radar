"""Unit tests for Weekly Living Bulletin generator & IndexNow submitter."""

from __future__ import annotations

import json
import sys
import tempfile
import unittest
from pathlib import Path

SCRIPTS_DIR = Path(__file__).resolve().parent.parent / "scripts"
if str(SCRIPTS_DIR) not in sys.path:
    sys.path.insert(0, str(SCRIPTS_DIR))

import generate_weekly_bulletin as gwb  # noqa: E402
import ping_indexnow as idxnow  # noqa: E402


def _make_prices(ts: str, h100: float, rtx5090: float, deepseek_out: float) -> dict:
    return {
        "schema_version": "1.0",
        "generated_at_utc": ts,
        "gpu_offers": [
            {
                "id": "rp-h100",
                "provider": "runpod",
                "provider_name": "RunPod",
                "gpu_slug": "h100-sxm",
                "tier": "Community Cloud",
                "billing_mode": "dedicated_hourly",
                "price_per_hour": h100,
            },
            {
                "id": "va-5090",
                "provider": "vastai",
                "provider_name": "Vast.ai",
                "gpu_slug": "rtx-5090",
                "tier": "Verified Marketplace",
                "billing_mode": "dedicated_hourly",
                "price_per_hour": rtx5090,
            },
        ],
        "api_models": [
            {
                "id": "or-ds",
                "provider": "openrouter",
                "model_slug": "deepseek-v4-flash",
                "display_name": "DeepSeek V4.1 Flash",
                "input_per_1m": 0.05,
                "output_per_1m": deepseek_out,
            }
        ],
    }


class WeeklyBulletinAndIndexNowTests(unittest.TestCase):
    def test_weekly_bulletin_idempotency_and_zero_move_dedup(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            prices_path = root / "prices.json"
            hist_path = root / "price_history.json"
            out_dir = root / "history"

            hist_path.write_text("[]", encoding="utf-8")
            prices_path.write_text(json.dumps(_make_prices("2026-12-14T09:00:00Z", 2.69, 0.50, 0.48)), encoding="utf-8")

            r1 = gwb.generate_weekly_artifacts(prices_path, hist_path, out_dir)
            self.assertTrue(r1["wrote_files"])
            self.assertEqual(r1["bulletin_count"], 1)

            # Re-run identical week & prices -> strictly idempotent
            r2 = gwb.generate_weekly_artifacts(prices_path, hist_path, out_dir)
            self.assertFalse(r2["wrote_files"])
            self.assertEqual(r2["bulletin_count"], 1)

            # New ISO week with ZERO price moves -> MUST NOT spawn hollow duplicate edition
            prices_path.write_text(json.dumps(_make_prices("2026-12-21T09:00:00Z", 2.69, 0.50, 0.48)), encoding="utf-8")
            r3 = gwb.generate_weekly_artifacts(prices_path, hist_path, out_dir)
            self.assertEqual(r3["bulletin_count"], 1)
            self.assertEqual(r3["latest_slug"], "weekly-gpu-price-index-2026-w51")

            # Next ISO week WITH verified price drop -> publishes new weekly edition cleanly
            prices_path.write_text(json.dumps(_make_prices("2026-12-28T09:00:00Z", 2.49, 0.45, 0.40)), encoding="utf-8")
            r4 = gwb.generate_weekly_artifacts(prices_path, hist_path, out_dir)
            self.assertTrue(r4["wrote_files"])
            self.assertEqual(r4["bulletin_count"], 2)
            self.assertEqual(r4["latest_slug"], "weekly-gpu-price-index-2026-w53")

    def test_indexnow_allowlist_and_normalization(self) -> None:
        urls = idxnow.validate_and_normalize_urls(
            [
                "/",
                "https://gpubreakeven.dev/",
                "/insights/",
                "https://gpubreakeven.dev/insights",
                "/insights/cheapest-cloud-gpu-prices-index",
            ]
        )
        self.assertEqual(
            urls,
            [
                "https://gpubreakeven.dev",
                "https://gpubreakeven.dev/insights",
                "https://gpubreakeven.dev/insights/cheapest-cloud-gpu-prices-index",
            ],
        )

        # Must reject external domains and non-HTTPS schemes
        with self.assertRaises(ValueError):
            idxnow.validate_and_normalize_urls(["https://evil.example.com/insights"])
        with self.assertRaises(ValueError):
            idxnow.validate_and_normalize_urls(["http://gpubreakeven.dev/insights"])

        # Permanent rejection codes (400/403/422) MUST NOT be masked silently
        self.assertTrue(idxnow.is_permanent_rejection(403))
        self.assertTrue(idxnow.is_permanent_rejection(422))
        self.assertFalse(idxnow.is_permanent_rejection(503))

        # Absent MI300X stores None (not 0.0) in weekly bulletin key_floors
        snap = gwb.build_snapshot_from_prices(_make_prices("2026-12-14T09:00:00Z", 2.69, 0.50, 0.48))
        rec = gwb.build_bulletin_record(snap, None)
        self.assertIsNone(rec["key_floors"]["mi300x"])

    def test_weekly_focus_rotation_across_year_boundary(self) -> None:
        timestamps = [
            ("2026-12-18T12:00:00Z", 2.69, 0.516, 0.48),  # 2026-W51
            ("2026-12-21T12:00:00Z", 2.69, 0.492, 0.59),  # 2026-W52
            ("2026-12-28T12:00:00Z", 2.69, 0.482, 0.24),  # 2026-W53
            ("2027-01-05T12:00:00Z", 2.59, 0.470, 0.24),  # 2027-W01
        ]
        snaps = [gwb.build_snapshot_from_prices(_make_prices(*row)) for row in timestamps]
        records = [
            gwb.build_bulletin_record(snaps[i], snaps[i - 1] if i > 0 else None)
            for i in range(len(snaps))
        ]

        slots = [r["focus_slot"] for r in records]
        themes = [r["focus_theme"] for r in records]
        h1s = [r["editorial"]["h1"] for r in records]
        self.assertEqual(len(set(slots)), 4)
        self.assertEqual(len(set(themes)), 4)
        self.assertEqual(len(set(h1s)), 4)

        for r in records:
            ed = r["editorial"]
            self.assertGreaterEqual(len(ed["seo_title"]), 32)
            self.assertLessEqual(len(ed["seo_title"]), 60)
            self.assertGreaterEqual(len(ed["seo_description"]), 105)
            self.assertLessEqual(len(ed["seo_description"]), 158)
            self.assertGreaterEqual(len(ed["faq"]), 4)


if __name__ == "__main__":
    unittest.main()

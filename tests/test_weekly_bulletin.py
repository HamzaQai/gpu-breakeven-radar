"""Unit tests for Weekly Living Bulletin generator & IndexNow submitter."""

from __future__ import annotations

import json
import re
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
            self.assertEqual(r1["latest_slug"], "cloud-gpu-weekly-price-tracker")
            self.assertFalse(any(re.search(r"-w\d{2}(/|$)", u, re.I) for u in r1["changed_urls"]))

            # Re-run identical week & prices -> strictly idempotent
            r2 = gwb.generate_weekly_artifacts(prices_path, hist_path, out_dir)
            self.assertFalse(r2["wrote_files"])
            self.assertEqual(r2["bulletin_count"], 1)

            # New ISO week with ZERO price moves -> refreshes timestamp without spawning new -wNN routes
            prices_path.write_text(json.dumps(_make_prices("2026-12-21T09:00:00Z", 2.69, 0.50, 0.48)), encoding="utf-8")
            r3 = gwb.generate_weekly_artifacts(prices_path, hist_path, out_dir)
            self.assertEqual(r3["bulletin_count"], 1)
            self.assertEqual(r3["latest_slug"], "cloud-gpu-weekly-price-tracker")

            # Next ISO week WITH verified price drop -> refreshes latest snapshot in place without spawning -wNN routes
            prices_path.write_text(json.dumps(_make_prices("2026-12-28T09:00:00Z", 2.49, 0.45, 0.40)), encoding="utf-8")
            r4 = gwb.generate_weekly_artifacts(prices_path, hist_path, out_dir)
            self.assertTrue(r4["wrote_files"])
            self.assertEqual(r4["bulletin_count"], 1)
            self.assertEqual(r4["latest_slug"], "cloud-gpu-weekly-price-tracker")
            self.assertFalse(any(re.search(r"-w\d{2}(/|$)", u, re.I) for u in r4["changed_urls"]))

    def test_legacy_iso_week_slug_is_promoted_to_evergreen_route(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            prices_path, hist_path, out_dir = root / "prices.json", root / "price_history.json", root / "history"
            hist_path.write_text("[]", encoding="utf-8")
            prices_path.write_text(json.dumps(_make_prices("2026-12-28T09:00:00Z", 2.69, 0.50, 0.48)), encoding="utf-8")
            gwb.generate_weekly_artifacts(prices_path, hist_path, out_dir)
            bulletins_path = out_dir / "weekly_bulletins.json"
            payload = json.loads(bulletins_path.read_text(encoding="utf-8"))
            latest = payload["bulletins"][0]
            payload["bulletins"] = [
                {**latest, "slug": "weekly-gpu-price-index-2026-w53"},
                {**latest, "slug": "weekly-gpu-price-index-2026-w52", "week_key": "2026-W52"},
            ]
            bulletins_path.write_text(json.dumps(payload), encoding="utf-8")

            prices_path.write_text(json.dumps(_make_prices("2027-01-04T09:00:00Z", 2.49, 0.45, 0.40)), encoding="utf-8")
            res = gwb.generate_weekly_artifacts(prices_path, hist_path, out_dir)
            slugs = [b["slug"] for b in json.loads(bulletins_path.read_text(encoding="utf-8"))["bulletins"]]
            self.assertEqual(slugs, ["cloud-gpu-weekly-price-tracker", "weekly-gpu-price-index-2026-w52"])
            self.assertIn("/insights/cloud-gpu-weekly-price-tracker", res["changed_urls"])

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
            self.assertFalse(ed["seo_title"].startswith(r["week_key"]))
            self.assertFalse(ed["h1"].startswith(r["week_key"]))
            self.assertGreaterEqual(len(ed["seo_title"]), 32)
            self.assertLessEqual(len(ed["seo_title"]), 60)
            self.assertGreaterEqual(len(ed["seo_description"]), 105)
            self.assertLessEqual(len(ed["seo_description"]), 158)
            self.assertGreaterEqual(len(ed["faq"]), 4)

    def test_editorial_queue_anti_cannibalization_gate(self) -> None:
        existing = [
            {
                "slug": "existing-study",
                "seoTitle": "Existing Cloud GPU Study: H100 vs API Break-Even",
                "seoDescription": "A" * 150,
                "h1": "Existing Cloud GPU Study on Hopper H100 Clusters",
                "subtitle": "Detailed analysis of Hopper clusters and token APIs.",
                "keyVerdict": "Hopper clusters break even above twenty million daily tokens in production.",
                "sections": [
                    {
                        "heading": "Hopper Architecture",
                        "paragraphs": ["Hopper Tensor Cores accelerate FP8 matrix multiplications across NVLink domains."],
                    }
                ],
                "faq": [],
            }
        ]
        # 1. Rejects candidate whose 3-gram Jaccard >= 0.18 (near-duplicate copy)
        clone_candidate = dict(existing[0], slug="clone-study", seoTitle="Clone Hardware Economics: B200 Token Throughput")
        ok_clone, reason_clone = gwb.validate_candidate_editorial_topic(
            clone_candidate,
            existing,
            target_keywords=["unique keyword without title overlap"],
        )
        self.assertFalse(ok_clone)
        self.assertIn("Jaccard", reason_clone)

        # 2. Rejects colliding candidate whose target_keywords normalized token overlap is >= 0.60 with existing live seoTitle or h1
        distinct_candidate = {
            "slug": "distinct-lora-study",
            "seoTitle": "Multi-LoRA Serving in vLLM: $589/mo vs Fine-Tuned APIs",
            "seoDescription": "Multi-LoRA vLLM serving economics (2027-01-02): multiplex 32 customer adapters onto one shared L40S pod ($589/mo) with zero per-tenant GPU waste.",
            "h1": "Multi-Tenant LoRA Serving Economics in vLLM",
            "subtitle": "How Punica segmented gather-GEMM kernels serve dozens of fine-tunes concurrently.",
            "keyVerdict": "Shared Punica multi-LoRA workers eliminate isolated low-utilization per-customer pods.",
            "sections": [
                {
                    "heading": "Adapter Memory Budgeting",
                    "paragraphs": ["Rank-16 adapters occupy 160 megabytes each inside GPU high-bandwidth memory."],
                }
            ],
            "faq": [],
        }
        ok_kw_collide, reason_kw_collide = gwb.validate_candidate_editorial_topic(
            distinct_candidate,
            existing,
            target_keywords=["cloud gpu study hopper h100 clusters"],
        )
        self.assertFalse(ok_kw_collide)
        self.assertIn("token overlap", reason_kw_collide)

        # 3. Rejects if cannibalization_blocked_slugs contains the candidate's own slug (must list real competing live slugs!)
        ok_self_block, reason_self_block = gwb.validate_candidate_editorial_topic(
            distinct_candidate,
            existing,
            blocked_slugs=["distinct-lora-study"],
            target_keywords=["multi tenant lora adapter vllm serving economics"],
        )
        self.assertFalse(ok_self_block)
        self.assertIn("own slug", reason_self_block)

        # 4. Accepts genuinely distinct topic within strict 32..64 title, 105..158 description, <0.60 keyword overlap & <0.18 Jaccard
        ok_dist, reason_dist = gwb.validate_candidate_editorial_topic(
            distinct_candidate,
            existing,
            blocked_slugs=["existing-study"],
            target_keywords=["multi tenant lora adapter vllm serving economics"],
        )
        self.assertTrue(ok_dist, reason_dist)

        # 5. Audit real data/editorial_queue.json against live pillar insights
        repo_root = Path(__file__).resolve().parent.parent
        queue_data = json.loads((repo_root / "data" / "editorial_queue.json").read_text(encoding="utf-8"))
        rules = queue_data.get("anti_cannibalization") or {}
        for item in queue_data.get("queue", []):
            q_slug = item["slug"]
            blocked = list(item.get("cannibalization_blocked_slugs") or [])
            t_kws = list(item.get("target_keywords") or [])
            self.assertGreaterEqual(len(blocked), 1, q_slug)
            self.assertNotIn(q_slug, blocked, f"{q_slug} must not list its own slug in cannibalization_blocked_slugs")
            self.assertGreaterEqual(len(t_kws), 2, q_slug)
            live_existing, cand = gwb._inspect_insights_via_esbuild(repo_root, q_slug)
            self.assertIsNotNone(cand, q_slug)
            live_slugs = {a["slug"] for a in live_existing}
            for b in blocked:
                self.assertIn(b, live_slugs, f"{q_slug} blocked slug {b!r} must be a real competing live slug")
            ok_live, reason_live = gwb.validate_candidate_editorial_topic(
                candidate=cand,
                existing_articles=live_existing,
                rules=rules,
                blocked_slugs=blocked,
                target_keywords=t_kws,
            )
            self.assertTrue(ok_live, f"{q_slug} failed live queue validation: {reason_live}")


if __name__ == "__main__":
    unittest.main()

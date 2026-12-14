"""Zero-dependency IndexNow submitter for https://gpubreakeven.dev.

Notifies Bing, ChatGPT Search, Copilot, Perplexity, and Yandex of newly created
or updated URLs in < 60s. Strictly allowlists URLs to https://gpubreakeven.dev.
"""

from __future__ import annotations

import argparse
import json
import sys
import urllib.error
import urllib.request
from pathlib import Path
from urllib.parse import urlparse

SITE_HOST = "gpubreakeven.dev"
SITE_ORIGIN = f"https://{SITE_HOST}"
INDEXNOW_KEY = "2d52e1b1f12152dd640c2a5788b301c4"
INDEXNOW_ENDPOINT = "https://api.indexnow.org/indexnow"
MAX_URLS_PER_BATCH = 100

PILLAR_INSIGHT_SLUGS = [
    "cheapest-cloud-gpu-prices-index",
    "self-hosting-deepseek-r1-v3-production-cost",
    "openai-claude-api-vs-self-hosted-breakeven",
    "amd-mi300x-vs-nvidia-h100-h200-vllm-inference",
    "serverless-gpu-modal-vs-runpod-vs-dedicated-pods",
    "llm-vram-requirements-70b-123b-235b-kv-cache",
    "runpod-vs-digitalocean-vs-vultr-vs-vastai-gpu-clouds",
    "coding-agents-rag-finops-prompt-caching-breakeven",
]


def validate_and_normalize_urls(raw_urls: list[str]) -> list[str]:
    """Allowlist strictly https://gpubreakeven.dev URLs, deduplicate preserving order."""
    seen: set[str] = set()
    clean: list[str] = []
    for raw in raw_urls:
        candidate = raw.strip()
        if not candidate:
            continue
        if candidate.startswith("/"):
            candidate = f"{SITE_ORIGIN}{candidate}" if candidate != "/" else SITE_ORIGIN
        parsed = urlparse(candidate)
        if parsed.scheme != "https" or parsed.netloc.lower() != SITE_HOST:
            raise ValueError(f"Rejected URL outside {SITE_ORIGIN}: {candidate!r}")
        # Match trailingSlash: 'never' convention (root is https://gpubreakeven.dev)
        path = parsed.path.rstrip("/") if parsed.path not in ("", "/") else ""
        normalized = f"{SITE_ORIGIN}{path}"
        if normalized not in seen:
            seen.add(normalized)
            clean.append(normalized)
    return clean[:MAX_URLS_PER_BATCH]


def build_indexnow_payload(urls: list[str], key: str = INDEXNOW_KEY) -> dict[str, object]:
    normalized = validate_and_normalize_urls(urls)
    if not normalized:
        raise ValueError("No valid URLs provided for IndexNow submission.")
    return {
        "host": SITE_HOST,
        "key": key,
        "keyLocation": f"{SITE_ORIGIN}/{key}.txt",
        "urlList": normalized,
    }


def collect_all_insight_urls(repo_root: Path) -> list[str]:
    urls = [
        SITE_ORIGIN,
        f"{SITE_ORIGIN}/insights",
        f"{SITE_ORIGIN}/vram-calculator",
        f"{SITE_ORIGIN}/prices",
        *[f"{SITE_ORIGIN}/insights/{slug}" for slug in PILLAR_INSIGHT_SLUGS],
    ]
    bulletins_path = repo_root / "data" / "history" / "weekly_bulletins.json"
    if bulletins_path.exists():
        data = json.loads(bulletins_path.read_text(encoding="utf-8"))
        for b in data.get("bulletins", []):
            slug = b.get("slug")
            if isinstance(slug, str) and slug:
                urls.append(f"{SITE_ORIGIN}/insights/{slug}")
    return validate_and_normalize_urls(urls)


def submit_indexnow(
    urls: list[str],
    *,
    dry_run: bool = False,
    timeout_sec: int = 15,
) -> tuple[int, str]:
    payload = build_indexnow_payload(urls)
    body = json.dumps(payload, separators=(",", ":")).encode("utf-8")
    if dry_run:
        return 200, f"DRY_RUN payload ({len(payload['urlList'])} URLs): {json.dumps(payload)}"

    req = urllib.request.Request(
        INDEXNOW_ENDPOINT,
        data=body,
        method="POST",
        headers={
            "Content-Type": "application/json; charset=utf-8",
            "User-Agent": "GPUBreakEvenRadar-IndexNow/1.0 (+https://gpubreakeven.dev)",
        },
    )
    try:
        with urllib.request.urlopen(req, timeout=timeout_sec) as resp:
            status = getattr(resp, "status", 200)
            text = resp.read().decode("utf-8", errors="replace").strip()
            return status, text or "OK"
    except urllib.error.HTTPError as exc:
        err_body = exc.read().decode("utf-8", errors="replace").strip()
        return exc.code, err_body or str(exc)


PERMANENT_REJECT_CODES = {400, 403, 422}


def is_permanent_rejection(status_code: int) -> bool:
    """HTTP 400/403/422 indicate broken key, wrong host, or malformed payload — never mask silently."""
    return status_code in PERMANENT_REJECT_CODES


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Submit verified gpubreakeven.dev URLs to IndexNow.")
    parser.add_argument("--urls", nargs="*", default=[], help="Explicit URLs or paths to submit.")
    parser.add_argument("--urls-file", type=Path, help="Newline-delimited file of URLs/paths to submit.")
    parser.add_argument("--all-insights", action="store_true", help="Submit /insights hub, all 8 pillars, and weekly bulletins.")
    parser.add_argument("--dry-run", action="store_true", help="Validate and print payload without HTTP request.")
    parser.add_argument(
        "--soft-fail",
        action="store_true",
        help="Exit 0 on transient 5xx/429/network errors, but STILL fail loudly on permanent 400/403/422 rejections.",
    )
    args = parser.parse_args(argv)

    repo_root = Path(__file__).resolve().parent.parent
    key_file = repo_root / "public" / f"{INDEXNOW_KEY}.txt"
    if not key_file.exists() or key_file.read_text(encoding="utf-8").strip() != INDEXNOW_KEY:
        print(f"ERROR: IndexNow key file missing or mismatched at {key_file}", file=sys.stderr)
        return 1

    urls: list[str] = list(args.urls)
    if args.urls_file and args.urls_file.exists():
        urls.extend(args.urls_file.read_text(encoding="utf-8").splitlines())
    if args.all_insights:
        urls.extend(collect_all_insight_urls(repo_root))

    if not urls:
        print("No URLs specified for IndexNow submission; nothing to do.")
        return 0

    try:
        clean_urls = validate_and_normalize_urls(urls)
    except ValueError as exc:
        print(f"ERROR: {exc}", file=sys.stderr)
        return 1

    try:
        status, msg = submit_indexnow(clean_urls, dry_run=args.dry_run)
    except Exception as exc:
        print(f"WARN: IndexNow transient network failure: {exc}", file=sys.stderr)
        return 0 if args.soft_fail else 1

    print(f"IndexNow HTTP {status} ({len(clean_urls)} URLs): {msg}")
    if status in (200, 202):
        return 0
    if is_permanent_rejection(status):
        print(
            f"ERROR: Permanent IndexNow rejection HTTP {status} (check key file or URL host). Refusing to mask under --soft-fail.",
            file=sys.stderr,
        )
        return 1
    return 0 if args.soft_fail else 1


if __name__ == "__main__":
    raise SystemExit(main())

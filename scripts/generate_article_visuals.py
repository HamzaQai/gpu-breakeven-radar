"""Deterministic Koyfin x Stripe Press 1200x630 PNG Hero/OG Card Generator.

Reads all active insight articles (pillar + weekly + unlocked evergreen studies)
directly from `src/lib/insights.ts` via Node + esbuild and renders a unique,
high-contrast `1200x630` PNG data card at `public/og/articles/<slug>.png`.

Every card includes:
1. Brand header (`GPU BREAK-EVEN RADAR · gpubreakeven.dev`), category pill, and verified UTC date.
2. Wrapped high-contrast H1 headline + emerald/accent Hero Metric callout box.
3. Bespoke multi-bar data chart drawn directly from that article's real `primaryTable` numbers.
"""

from __future__ import annotations

import argparse
import json
import re
import subprocess
from pathlib import Path
from typing import Any

from PIL import Image, ImageDraw, ImageFont

WIDTH = 1200
HEIGHT = 630

BG_COLOR = (10, 13, 14)         # #0a0d0e
SURFACE_COLOR = (17, 21, 24)    # #111518
SURFACE_2 = (22, 28, 33)        # #161c21
BORDER_COLOR = (36, 45, 53)     # #242d35
GRID_DOT = (25, 32, 38)         # #192026
TEXT_PRIMARY = (248, 250, 252)  # #f8fafc
TEXT_SECONDARY = (161, 168, 179)  # #a1a8b3
TEXT_MUTED = (113, 121, 134)    # #717986

EMERALD = (16, 185, 129)        # #10b981
EMERALD_TEXT = (52, 211, 153)   # #34d399
EMERALD_BG = (14, 35, 29)       # subtle emerald tint
COBALT = (59, 130, 246)         # #3b82f6
AMBER = (245, 158, 11)          # #f59e0b
VIOLET = (167, 139, 250)        # #a78bfa
CYAN = (56, 189, 248)           # #38bdf8

CATEGORY_ACCENTS: dict[str, tuple[int, int, int]] = {
    "Price Index": COBALT,
    "Break-Even Math": EMERALD,
    "Hardware & VRAM": AMBER,
    "Cloud Providers": VIOLET,
    "Weekly Bulletin": CYAN,
}

SANS_BOLD_CANDIDATES = [
    "C:/Windows/Fonts/segoeuib.ttf",
    "C:/Windows/Fonts/arialbd.ttf",
    "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf",
    "/usr/share/fonts/truetype/liberation/LiberationSans-Bold.ttf",
]
SANS_REG_CANDIDATES = [
    "C:/Windows/Fonts/segoeui.ttf",
    "C:/Windows/Fonts/arial.ttf",
    "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf",
    "/usr/share/fonts/truetype/liberation/LiberationSans-Regular.ttf",
]
MONO_BOLD_CANDIDATES = [
    "C:/Windows/Fonts/consolab.ttf",
    "C:/Windows/Fonts/courbd.ttf",
    "/usr/share/fonts/truetype/dejavu/DejaVuSansMono-Bold.ttf",
    "/usr/share/fonts/truetype/liberation/LiberationMono-Bold.ttf",
]
MONO_REG_CANDIDATES = [
    "C:/Windows/Fonts/consola.ttf",
    "C:/Windows/Fonts/cour.ttf",
    "/usr/share/fonts/truetype/dejavu/DejaVuSansMono.ttf",
    "/usr/share/fonts/truetype/liberation/LiberationMono-Regular.ttf",
]


def load_font(candidates: list[str], size: int) -> ImageFont.FreeTypeFont | ImageFont.ImageFont:
    for path_str in candidates:
        p = Path(path_str)
        if p.exists():
            try:
                return ImageFont.truetype(str(p), size=size)
            except OSError:
                continue
    try:
        return ImageFont.load_default(size=size)
    except TypeError:
        return ImageFont.load_default()


def load_all_insights_from_ts(repo_root: Path) -> list[dict[str, Any]]:
    js = """
import('esbuild').then(async esb => {
  const code = `
    import { getAllInsights } from './src/lib/insights.ts';
    process.stdout.write(JSON.stringify(getAllInsights()));
  `;
  const r = await esb.build({
    stdin: { contents: code, resolveDir: process.cwd(), loader: 'ts' },
    bundle: true,
    platform: 'node',
    format: 'cjs',
    write: false,
  });
  new Function('require', 'module', 'exports', r.outputFiles[0].text)(null, {}, {});
});
"""
    out = subprocess.check_output(["node", "-e", js], cwd=str(repo_root), text=True, encoding="utf-8")
    return list(json.loads(out))


def parse_metric_cell(cell: str, header: str) -> tuple[float, str, bool] | None:
    """Return (numeric_value, formatted_display, lower_is_better) or None."""
    s = cell.strip()
    if not s or s in ("—", "-") or re.search(r"no verified|not listed|api wins|never|n/a", s, re.I):
        return None
    h = header.lower()

    paren_usd = re.search(r"\(\$([0-9,]+(?:\.[0-9]+)?)\s*/(mo|hr|h)\)", s, re.I)
    if paren_usd:
        val = float(paren_usd.group(1).replace(",", ""))
        if val > 0:
            return val, f"${paren_usd.group(1)}/{paren_usd.group(2).lower()}", True

    gbs = re.search(r"([0-9,]+(?:\.[0-9]+)?)\s*GB/s", s, re.I)
    if gbs:
        val = float(gbs.group(1).replace(",", ""))
        if val > 0:
            return val, f"{gbs.group(1)} GB/s", False

    tok_s = re.search(r"([0-9,]+(?:\.[0-9]+)?)\s*tok/s", s, re.I)
    if tok_s:
        val = float(tok_s.group(1).replace(",", ""))
        if val > 0:
            return val, f"{tok_s.group(1)} tok/s", False

    usd = re.search(r"\$([0-9,]+(?:\.[0-9]+)?)(?:\s*/([a-z0-9-]+))?", s, re.I)
    if usd:
        val = float(usd.group(1).replace(",", ""))
        if val > 0:
            suf = f"/{usd.group(2)}" if usd.group(2) else ""
            return val, f"${usd.group(1)}{suf}", True

    gb = re.search(r"([0-9,]+(?:\.[0-9]+)?)\s*GB\b", s, re.I)
    if gb and "TB/s" not in s:
        val = float(gb.group(1).replace(",", ""))
        if val > 0:
            higher_better = any(k in h for k in ("usable", "pool", "headroom"))
            return val, f"{gb.group(1)} GB", not higher_better

    tok_m = re.search(r"([0-9,]+(?:\.[0-9]+)?)\s*M(?:/d|\b)", s, re.I)
    if tok_m and "daily volume" not in h:
        val = float(tok_m.group(1).replace(",", ""))
        if val > 0:
            suf = "M/d" if "/d" in s else "M"
            return val, f"{tok_m.group(1)}{suf}", True

    return None


def extract_chart_series(article: dict[str, Any]) -> tuple[str, list[dict[str, Any]], bool]:
    pt = article.get("primaryTable") or {}
    headers: list[str] = list(pt.get("headers") or [])
    rows: list[list[str]] = list(pt.get("rows") or [])

    best_col = 1
    best_score = -1
    best_items: list[tuple[str, float, str, bool]] = []

    for c in range(1, len(headers)):
        h = headers[c]
        hl = h.lower()
        if any(k in hl for k in ("move", "shift", "delta", "vs claude")):
            continue
        parsed_rows: list[tuple[str, float, str, bool]] = []
        for r in rows:
            if c >= len(r):
                continue
            m = parse_metric_cell(str(r[c]), h)
            if m:
                parsed_rows.append((str(r[0]), m[0], m[1], m[2]))
        if len(parsed_rows) < 2:
            continue
        score = len(parsed_rows) * 10
        if re.search(r"dedicated|lowest \$|verified \$|floor \$|hourly rate|fp8 total|runpod|bw per \$|pod", h, re.I):
            score += 25
        elif re.search(r"\$|monthly|/mo|/hr|vram", h, re.I):
            score += 15
        if score > best_score:
            best_score = score
            best_col = c
            best_items = parsed_rows

    header_label = headers[best_col] if best_col < len(headers) else "Verified Benchmark"
    lower_is_better = best_items[0][3] if best_items else True
    sliced = best_items[:6]

    if not sliced:
        return header_label, [], lower_is_better

    target_val = (
        min(x[1] for x in sliced)
        if lower_is_better
        else max(x[1] for x in sliced)
    )
    out = [
        {
            "label": x[0],
            "value": x[1],
            "display": x[2],
            "is_winner": abs(x[1] - target_val) < 1e-6,
        }
        for x in sliced
    ]
    return header_label, out, lower_is_better


def wrap_text_lines(
    draw: ImageDraw.ImageDraw,
    text: str,
    font: ImageFont.FreeTypeFont | ImageFont.ImageFont,
    max_width: int,
    max_lines: int = 4,
) -> list[str]:
    words = text.split()
    lines: list[str] = []
    curr: list[str] = []
    for w in words:
        trial = " ".join(curr + [w])
        bbox = draw.textbbox((0, 0), trial, font=font)
        if (bbox[2] - bbox[0]) <= max_width or not curr:
            curr.append(w)
        else:
            lines.append(" ".join(curr))
            curr = [w]
            if len(lines) == max_lines - 1:
                break
    if curr and len(lines) < max_lines:
        used_words = sum(len(line.split()) for line in lines)
        remaining = words[used_words:]
        tail = " ".join(remaining)
        while tail and (draw.textbbox((0, 0), tail, font=font)[2] - draw.textbbox((0, 0), tail, font=font)[0]) > max_width:
            remaining = remaining[:-1]
            tail = (" ".join(remaining)).rstrip(" ,;:-") + "…"
        if tail:
            lines.append(tail)
    return lines


def trim_to_px(
    draw: ImageDraw.ImageDraw,
    text: str,
    font: ImageFont.FreeTypeFont | ImageFont.ImageFont,
    max_px: int,
) -> str:
    clean = " ".join(text.split())
    if (draw.textbbox((0, 0), clean, font=font)[2] - draw.textbbox((0, 0), clean, font=font)[0]) <= max_px:
        return clean
    while len(clean) > 3:
        clean = clean[:-1]
        candidate = clean.rstrip() + "…"
        if (draw.textbbox((0, 0), candidate, font=font)[2] - draw.textbbox((0, 0), candidate, font=font)[0]) <= max_px:
            return candidate
    return clean


def render_article_card(article: dict[str, Any], out_path: Path) -> None:
    img = Image.new("RGB", (WIDTH, HEIGHT), BG_COLOR)
    draw = ImageDraw.Draw(img)

    # Architectural 24px dot grid background
    for gx in range(24, WIDTH, 24):
        for gy in range(24, HEIGHT, 24):
            draw.point((gx, gy), fill=GRID_DOT)

    category = str(article.get("category", "Break-Even Math"))
    accent = CATEGORY_ACCENTS.get(category, EMERALD)

    # Top accent bar + outer 1px frame
    draw.rectangle([0, 0, WIDTH, 4], fill=accent)
    draw.rectangle([0, 4, WIDTH - 1, HEIGHT - 1], outline=BORDER_COLOR, width=1)

    font_brand = load_font(MONO_BOLD_CANDIDATES, 15)
    font_pill = load_font(MONO_BOLD_CANDIDATES, 13)
    font_h1 = load_font(SANS_BOLD_CANDIDATES, 33)
    font_sub = load_font(SANS_REG_CANDIDATES, 16)
    font_label = load_font(MONO_BOLD_CANDIDATES, 12)
    font_metric = load_font(MONO_BOLD_CANDIDATES, 23)
    font_chart_title = load_font(MONO_BOLD_CANDIDATES, 13)
    font_bar_label = load_font(SANS_REG_CANDIDATES, 14)
    font_bar_label_win = load_font(SANS_BOLD_CANDIDATES, 14)
    font_bar_val = load_font(MONO_BOLD_CANDIDATES, 13)
    font_foot = load_font(MONO_REG_CANDIDATES, 12)

    # Top Header Bar (x: 48..1152, y: 32..72)
    draw.rounded_rectangle([48, 30, 74, 56], radius=6, fill=SURFACE_2, outline=accent, width=1)
    draw.ellipse([57, 39, 65, 47], fill=EMERALD)
    draw.text((86, 34), "GPU BREAK-EVEN RADAR", fill=TEXT_PRIMARY, font=font_brand)
    draw.text((295, 35), "·  gpubreakeven.dev", fill=TEXT_MUTED, font=font_foot)

    verified_date = str(article.get("dateModified") or article.get("datePublished") or "")[:10]
    cat_upper = category.upper()
    date_label = f"VERIFIED {verified_date} UTC"

    date_w = draw.textbbox((0, 0), date_label, font=font_pill)[2] + 24
    cat_w = draw.textbbox((0, 0), cat_upper, font=font_pill)[2] + 24

    date_x2 = 1152
    date_x1 = date_x2 - date_w
    draw.rounded_rectangle([date_x1, 29, date_x2, 57], radius=14, fill=SURFACE_COLOR, outline=BORDER_COLOR, width=1)
    draw.text((date_x1 + 12, 35), date_label, fill=TEXT_SECONDARY, font=font_pill)

    cat_x2 = date_x1 - 10
    cat_x1 = cat_x2 - cat_w
    draw.rounded_rectangle([cat_x1, 29, cat_x2, 57], radius=14, fill=SURFACE_2, outline=accent, width=1)
    draw.text((cat_x1 + 12, 35), cat_upper, fill=TEXT_PRIMARY, font=font_pill)

    draw.line([(48, 76), (1152, 76)], fill=BORDER_COLOR, width=1)

    # LEFT COLUMN (x: 48..604): H1 + Subtitle + Hero Metric Callout + Footer
    left_x = 48
    left_max_w = 552

    h1_text = str(article.get("h1", "")).strip()
    h1_lines = wrap_text_lines(draw, h1_text, font_h1, left_max_w, max_lines=4)
    curr_y = 104
    for line in h1_lines:
        draw.text((left_x, curr_y), line, fill=TEXT_PRIMARY, font=font_h1)
        curr_y += 42

    curr_y += 10
    sub_text = str(article.get("subtitle", "")).strip()
    sub_lines = wrap_text_lines(draw, sub_text, font_sub, left_max_w, max_lines=3)
    for sline in sub_lines:
        draw.text((left_x, curr_y), sline, fill=TEXT_SECONDARY, font=font_sub)
        curr_y += 23

    # Hero Metric Callout Box (anchored cleanly at y=432..530)
    box_y1 = max(curr_y + 18, 428)
    box_y2 = min(box_y1 + 96, 542)
    draw.rounded_rectangle(
        [left_x, box_y1, left_x + left_max_w, box_y2],
        radius=12,
        fill=EMERALD_BG,
        outline=EMERALD,
        width=1,
    )
    draw.rectangle([left_x, box_y1 + 12, left_x + 3, box_y2 - 12], fill=EMERALD)
    draw.text((left_x + 18, box_y1 + 14), "LIVE VERIFIED VERDICT METRIC", fill=EMERALD_TEXT, font=font_label)
    hero_metric = trim_to_px(draw, str(article.get("heroMetric", "")), font_metric, left_max_w - 36)
    draw.text((left_x + 18, box_y1 + 42), hero_metric, fill=TEXT_PRIMARY, font=font_metric)

    # Bottom Editorial Imprint
    draw.text(
        (left_x, 578),
        "4-Hourly Cloud GPU & LLM API Telemetry  ·  Open JSON & CC-BY 4.0 Charts",
        fill=TEXT_MUTED,
        font=font_foot,
    )

    # RIGHT COLUMN (x: 632..1152, y: 102..596): Koyfin Data Benchmark Chart Panel
    px1, py1, px2, py2 = 632, 102, 1152, 596
    draw.rounded_rectangle([px1, py1, px2, py2], radius=14, fill=SURFACE_COLOR, outline=BORDER_COLOR, width=1)

    metric_header, series, lower_is_better = extract_chart_series(article)
    panel_title = trim_to_px(draw, f"LIVE DATA · {metric_header.upper()}", font_chart_title, 340)
    dir_tag = "LOWER = BETTER" if lower_is_better else "HIGHER = BETTER"

    draw.text((px1 + 20, py1 + 18), panel_title, fill=TEXT_PRIMARY, font=font_chart_title)
    dir_w = draw.textbbox((0, 0), dir_tag, font=font_label)[2]
    draw.text((px2 - 20 - dir_w, py1 + 19), dir_tag, fill=EMERALD_TEXT, font=font_label)
    draw.line([(px1 + 1, py1 + 48), (px2 - 1, py1 + 48)], fill=BORDER_COLOR, width=1)

    if series:
        max_val = max(max(item["value"] for item in series), 1e-6)
        chart_top = py1 + 66
        avail_h = (py2 - 38) - chart_top
        row_step = min(66, max(48, avail_h // len(series)))
        bar_x1 = px1 + 22
        bar_max_w = (px2 - px1) - 152

        # Vertical subtle gridlines
        for frac in (0.25, 0.5, 0.75, 1.0):
            gx = int(bar_x1 + bar_max_w * frac)
            for dot_y in range(chart_top - 4, py2 - 36, 6):
                draw.point((gx, dot_y), fill=BORDER_COLOR)

        for idx, item in enumerate(series):
            ry = chart_top + idx * row_step
            is_win = bool(item["is_winner"])
            lbl_font = font_bar_label_win if is_win else font_bar_label
            lbl_color = TEXT_PRIMARY if is_win else TEXT_SECONDARY
            clean_lbl = trim_to_px(draw, str(item["label"]), lbl_font, bar_max_w + 110)
            draw.text((bar_x1, ry), clean_lbl, fill=lbl_color, font=lbl_font)

            by1 = ry + 21
            by2 = by1 + 18
            draw.rounded_rectangle([bar_x1, by1, bar_x1 + bar_max_w, by2], radius=4, fill=SURFACE_2)

            bw = max(10, int((item["value"] / max_val) * bar_max_w))
            bar_color = EMERALD if is_win else accent if accent != EMERALD else COBALT
            if not is_win:
                # Slightly muted secondary bar for clear visual hierarchy
                bar_color = tuple(int(c * 0.72 + SURFACE_2[i] * 0.28) for i, c in enumerate(bar_color))  # type: ignore[assignment]
            draw.rounded_rectangle([bar_x1, by1, bar_x1 + bw, by2], radius=4, fill=bar_color)

            val_color = EMERALD_TEXT if is_win else TEXT_PRIMARY
            val_txt = trim_to_px(draw, str(item["display"]), font_bar_val, 112)
            draw.text((bar_x1 + bw + 10, by1 + 1), val_txt, fill=val_color, font=font_bar_val)

    caption_str = trim_to_px(
        draw,
        str((article.get("primaryTable") or {}).get("caption") or "Source: data/prices.json"),
        font_foot,
        (px2 - px1) - 40,
    )
    draw.line([(px1 + 1, py2 - 32), (px2 - 1, py2 - 32)], fill=BORDER_COLOR, width=1)
    draw.text((px1 + 20, py2 - 23), caption_str, fill=TEXT_MUTED, font=font_foot)

    out_path.parent.mkdir(parents=True, exist_ok=True)
    img.save(out_path, format="PNG", optimize=True)


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Generate unique 1200x630 PNG OG cards for all insight articles.")
    parser.add_argument("--manifest", type=Path, help="Optional JSON manifest of insight articles.")
    parser.add_argument("--out-dir", type=Path, help="Output directory (defaults to public/og/articles).")
    args = parser.parse_args(argv)

    repo_root = Path(__file__).resolve().parent.parent
    out_dir = args.out_dir or (repo_root / "public" / "og" / "articles")

    articles = (
        json.loads(args.manifest.read_text(encoding="utf-8"))
        if args.manifest
        else load_all_insights_from_ts(repo_root)
    )

    out_dir.mkdir(parents=True, exist_ok=True)
    rendered: list[str] = []
    for art in articles:
        slug = str(art.get("slug", "")).strip()
        if not slug:
            continue
        dest = out_dir / f"{slug}.png"
        render_article_card(art, dest)
        rendered.append(slug)

    print(f"Generated {len(rendered)} article 1200x630 PNG cards in {out_dir}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

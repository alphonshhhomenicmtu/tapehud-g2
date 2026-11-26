#!/usr/bin/env python3
"""
Render broadcast-grade 1920x1080 30fps H.264 MP4 demo video for TapeHUD G2 (Even Realities G2).
Uses 100% REAL Even Hub Simulator v0.9.5 captures (docs/screenshots/01..12 + raw alpha masks),
dynamic live metrics from verification-report.json, smooth 30fps transitions, and synced captions.
"""
import concurrent.futures
import json
import math
import os
import subprocess
import time
import wave
import numpy as np
from PIL import Image, ImageDraw, ImageFilter, ImageFont

BASE_DIR = "/Users/mac/GENAI/agent-earn/dorahacks/tapehud-g2/demo-video"
SHOT_DIR = "/Users/mac/GENAI/agent-earn/dorahacks/tapehud-g2/docs/screenshots"
RAW_DIR = os.path.join(SHOT_DIR, "raw")
REPORT_PATH = os.path.join(SHOT_DIR, "verification-report.json")
FFMPEG = "/Users/mac/GENAI/agent-earn/dorahacks/even-realities/demo-video/bin/ffmpeg"
TIMELINE_PATH = os.path.join(BASE_DIR, "timeline.json")
MASTER_WAV = os.path.join(BASE_DIR, "audio", "master_mix.wav")
VOICE_WAV = os.path.join(BASE_DIR, "audio", "voice_norm_14lufs.wav")
OUT_MP4 = os.path.join(BASE_DIR, "tapehud-g2-demo-1080p.mp4")
CHUNK_DIR = os.path.join(BASE_DIR, "chunks")

W, H = 1920, 1080
FPS = 30

AVENIR = "/System/Library/Fonts/Avenir Next.ttc"
MENLO = "/System/Library/Fonts/Menlo.ttc"

BG_DARK = (6, 10, 12)
PANEL_BG = (12, 20, 18)
PANEL_BORDER = (27, 50, 40)
EMERALD = (34, 229, 132)
EMERALD_BRIGHT = (74, 255, 160)
EMERALD_DIM = (22, 118, 72)
EMERALD_SOFT = (11, 36, 25)
TEXT_PRIMARY = (244, 249, 246)
TEXT_SECONDARY = (162, 186, 174)
TEXT_MUTED = (96, 126, 112)

CHAPTERS = [
    (1, "01 EQUITIES"),
    (2, "02 4-CEX L2"),
    (3, "03 MARGIN"),
    (4, "04 EXECUTE"),
    (5, "05 VERIFIED"),
    (6, "06 SHIP IT"),
]

SHOT_01 = "01-equities-nvda-15m-candles.png"
SHOT_02 = "02-cex-4venue-l2-spread.png"
SHOT_03 = "03-session-margin-gauge.png"
SHOT_04 = "04-alerts-telegram-bridge.png"
SHOT_05 = "05-actions-spot-to-margin.png"
SHOT_06 = "06-confirm-spot-to-margin-gate.png"
SHOT_07 = "07-armed-undo-countdown-ring.png"
SHOT_08 = "08-executed-spot-to-margin-toast.png"
SHOT_09 = "09-margin-updated-post-transfer.png"
SHOT_10 = "10-context-menu-overlay.png"
SHOT_11 = "11-voice-command-deck.png"
SHOT_12 = "12-companion-webview.png"


def load_live_report() -> dict:
    if os.path.exists(REPORT_PATH):
        with open(REPORT_PATH) as f:
            return json.load(f)
    return {}


def build_scene_meta(report: dict) -> dict:
    nvda = report.get("nvdaQuote") or {}
    nvda_px = float(nvda.get("regularPrice", 149.3))
    nvda_chg = float(nvda.get("regularChangePct", -1.1))
    cex = report.get("cexTop") or {}
    btc_mid = float(cex.get("compositeMid", 60534.0))
    arb_bps = float(cex.get("arbBps", 13.4))
    disp_bps = float(cex.get("dispersionBps", 13.4))
    sess = report.get("sessionAfterTransfer") or {}
    util_after = float(sess.get("marginUtilizationPct", 72.9))
    spot_after = float(sess.get("spotCashUsd", 14000))

    return {
        "01_intro": {
            "layout": "intro",
            "track": "TRACK 03 · EXCHANGES & STOCKS · TAPEHUD G2",
            "shot": SHOT_01,
        },
        "02_equities": {
            "layout": "hero",
            "track": "TRACK 03 · US EQUITIES + EARNINGS",
            "shot": SHOT_01,
            "prev_shot": None,
            "transition": "fade",
            "gesture": "● LIVE EQUITIES · 15M CANDLES",
            "kicker": "WALL STREET TAPE ON EVEN G2",
            "headline": "US Equities +\nEarnings Risk.",
            "source_bar": "PROXY :8793 -> Yahoo Finance v8 (15m + Pre/Post) & Nasdaq Earnings · Snapshot fallback",
            "cards": [
                ("LIVE EQUITY QUOTE", f"NVDA ${nvda_px:.2f} ({nvda_chg:+.2f}%)", "Extended hours, day range & 7-ticker watchlist (NVDA-MSTR)"),
                ("CATALYST & MARGIN CUE", "EARN T-18h · MARGIN 76.7%", "Proactive HUD alert triggers above 75% utilization"),
                ("DUAL 276x68 RASTER", "15m Candles + Prev Close", "4-bit monochrome PNG via updateImageRawData"),
            ],
            "footer_chip": "0 LVGL MISSING GLYPHS · PIXEL-FITTED WITH @evenrealities/pretext",
            "confirm_pulse": False,
        },
        "03_cex_l2": {
            "layout": "hero",
            "track": "TRACK 03 · 4-VENUE CEX L2 SCANNER",
            "shot": SHOT_02,
            "prev_shot": SHOT_01,
            "transition": "swipe_up",
            "gesture": "↕ SWIPE DOWN · 4/4 CEX LIVE",
            "kicker": "MULTI-EXCHANGE MICROSTRUCTURE",
            "headline": "4-CEX Spread &\nL2 Imbalance.",
            "source_bar": "LIVE CORS REST: Binance · OKX · Bybit · Coinbase (BTC / ETH / SOL Top-5 L2 Books)",
            "cards": [
                ("CROSS-VENUE BASIS", f"BTC ${btc_mid:,.1f} · +{arb_bps:.1f} bps", f"Live dispersion {disp_bps:.1f} bps across all 4 venues"),
                ("VENUE MID LADDER", "BN · OK · BY · CB", "Instant visual highlight of highest bid vs lowest ask venue"),
                ("TOP-5 ORDERBOOK OBI", "Mirrored Bid / Ask Bars", "Quantifies buy vs sell depth pressure in one glance"),
            ],
            "footer_chip": "100% CORS-ENABLED · LIVE ON GITHUB PAGES WITH ZERO BACKEND",
            "confirm_pulse": False,
        },
        "04_margin": {
            "layout": "hero",
            "track": "TRACK 03 · IBKR PAPER + SESSION RISK",
            "shot": SHOT_03,
            "prev_shot": SHOT_02,
            "transition": "swipe_up",
            "gesture": "↕ SWIPE DOWN · MARGIN GAUGE",
            "kicker": "IBKR CLIENT PORTAL + DEMO BOOK",
            "headline": "Margin Gauge &\nCollateral Split.",
            "source_bar": "ADAPTER: Optional IBKR Client Portal (localhost:5000) + transparent DEMO SESSION book",
            "cards": [
                ("SESSION PNL & RISK", "Margin 76.7% > 75% WARN", "Net session PnL + open equity & crypto hedge exposure"),
                ("COLLATERAL SPLIT", "Spot $14,500 / Margin $9,200", "Excess liquidity bar updates live on every tick"),
                ("ONE-TAP REMEDIATION", "Move $500 Spot -> Margin?", "Directly fulfills the official Exchanges & Stocks prompt"),
            ],
            "footer_chip": "PAPER / DEMO ONLY · ZERO CUSTODY · ZERO PRIVATE KEYS IN EHPK",
            "confirm_pulse": False,
        },
        "05_telegram": {
            "layout": "hero",
            "track": "SPECIAL PRIZE · BEST TELEGRAM INTEGRATION",
            "shot": SHOT_04,
            "prev_shot": SHOT_03,
            "transition": "swipe_up",
            "gesture": "↕ SWIPE DOWN · TELEGRAM BRIDGE",
            "kicker": "TWO-WAY TELEGRAM ALERT BRIDGE",
            "headline": "Desk Alerts &\nActive Rules.",
            "source_bar": "BRIDGE: Telegram Bot API (sendMessage + getUpdates) + zero-key Local Alert Desk fallback",
            "cards": [
                ("INCOMING RISK PING", "NVDA T-18h & Margin 78%", "Suggests moving $500 spot -> margin before post-market"),
                ("LIVE WATCH RULES", "NVDA >= $152 · BTC >= 12bps", "Monitors US equities & 4-CEX arb spreads continuously"),
                ("1-TAP SESSION DIGEST", "Push Live PnL -> Telegram", "Delivers structured session briefs right from the glasses"),
            ],
            "footer_chip": "ELIGIBLE FOR TRACK 03 + BEST TELEGRAM INTEGRATION ($1,000)",
            "confirm_pulse": False,
        },
        "06_actions": {
            "layout": "hero",
            "track": "READ & WRITE · HANDS-FREE CONTROLS",
            "shot": SHOT_05,
            "prev_shot": SHOT_04,
            "transition": "tap",
            "gesture": "● SINGLE TAP · ACTION SHEET",
            "kicker": "CONTEXT-AWARE SESSION ACTIONS",
            "headline": "Act in Seconds.\nZero Typing.",
            "source_bar": "CONTROLS: Spot <-> Margin ($250-$2.5k), +/-2% Alerts, Trim 50%, Flatten Hedge, TG Digest",
            "cards": [
                ("PRIMARY ACTION", "Move $500 Spot -> Margin", "Previews exact margin drop (76.7% -> 72.9%) before staging"),
                ("POSITION RISK", "Trim 50% · Flatten Hedge", "Lock partial gains or unwind BTC hedge hands-free"),
                ("DOUBLE-TAP BACK", "Zero Accidental Writes", "Every action requires Confirm Gate + 2.0s Undo Ring"),
            ],
            "footer_chip": "TEMPLE TOUCHPAD OR R1 RING · SINGLE-HAND NAVIGATION",
            "confirm_pulse": False,
        },
        "07_confirm_ring": {
            "layout": "confirm_ring",
            "track": "SAFETY GATE · 2.0s COMMIT-LOCKED UNDO RING",
            "shot_idle": SHOT_06,
            "shot_armed": SHOT_07,
            "prev_shot": SHOT_05,
            "gesture_idle": "▲ CONFIRM GATE · YES / NO",
            "gesture_armed": "▲ ARMED 1.6s · TAP TO UNDO!",
            "kicker": "COMMIT-LOCKED SAFETY RING",
            "headline": "Yes Arms 2.0s.\n2nd Tap Undoes.",
            "source_bar": "STATE MACHINE: idle -> armed -> committing -> done (monotonic commitId race guard)",
            "cards": [
                ("EXPLICIT YES / NO", "Move $500 spot -> margin?", "Double-bordered gate shows exact pre/post margin impact"),
                ("76x76 UNDO RING", "Drains Live 2.0s -> 0.0s", "Tap again anytime during countdown to abort with 0 writes"),
                ("RACE-SAFE COMMIT", "Monotonic commitId Lock", "Late taps or stale timers can never double-execute"),
            ],
            "footer_chip": "PROVEN IN VITEST FAKE-TIMER SUITE + LIVE SIMULATOR QA",
            "confirm_pulse": True,
        },
        "08_post_transfer": {
            "layout": "menu_ledger",
            "track": "EXECUTION VERIFIED · LIVE MARGIN DROP",
            "shot_menu": SHOT_08,
            "shot_ledger": SHOT_09,
            "gesture_menu": "★ CONFIRMED · SPOT -> MARGIN",
            "gesture_ledger": f"● MARGIN SAFE · {util_after:.1f}% UTIL",
            "kicker": "INSTANT LEDGER & GAUGE UPDATE",
            "headline": "76.7% -> 72.9%.\nSafely Cleared.",
            "source_bar": "VERIFIED RECEIPT: Moved $500 Spot -> Margin (DEMO SESSION) · Excess Liquidity +$500",
            "cards": [
                ("UTILIZATION CLEARED", f"Margin Now {util_after:.1f}%", "Visually drops left of the 75% WARN vertical marker"),
                ("UPDATED COLLATERAL", f"Spot ${spot_after:,.0f} / Mgn $9,700", "Excess liquidity rises immediately to $2,740"),
                ("IMMUTABLE RECEIPTS", "2 Confirmed Audit Entries", "Spot->Margin + Telegram Digest logged via G2 menu"),
            ],
            "footer_chip": "NATIVE EVEN G2 CONTEXT MENU · 8 INSTANT VIEWS & ACTIONS",
            "confirm_pulse": False,
        },
        "09_voice_companion": {
            "layout": "companion",
            "track": "VOICE DECK · ZERO-KEY STT + WEB SIMULATOR",
            "shot_voice": SHOT_11,
            "shot_menu": SHOT_10,
        },
        "10_close": {
            "layout": "close",
            "track": "TAPEHUD G2 · READY FOR EVEN REALITIES G2",
        },
    }


def ease_out_cubic(x: float) -> float:
    x = max(0.0, min(1.0, x))
    return 1.0 - (1.0 - x) ** 3


def ease_in_out_cubic(x: float) -> float:
    x = max(0.0, min(1.0, x))
    return 4 * x * x * x if x < 0.5 else 1 - ((-2 * x + 2) ** 3) / 2


def font(path: str, size: int, index: int = 0) -> ImageFont.FreeTypeFont:
    return ImageFont.truetype(path, size, index=index)


def load_fonts():
    return {
        "brand": font(AVENIR, 23, 8),
        "hero_title": font(AVENIR, 82, 8),
        "hero_sub": font(AVENIR, 32, 2),
        "hero_tag": font(AVENIR, 21, 5),
        "h1": font(AVENIR, 42, 0),
        "card_val": font(AVENIR, 24, 2),
        "card_sub": font(AVENIR, 17, 7),
        "caption": font(AVENIR, 29, 2),
        "stat_big": font(AVENIR, 36, 8),
        "stat_lbl": font(AVENIR, 16, 5),
        "mono_sm": font(MENLO, 13, 1),
        "mono_xs": font(MENLO, 12, 1),
        "mono_md": font(MENLO, 15, 1),
        "mono_reg": font(MENLO, 14, 0),
        "pill": font(MENLO, 14, 1),
        "close_title": font(AVENIR, 52, 8),
        "close_sub": font(AVENIR, 22, 5),
    }


def make_studio_backdrop() -> Image.Image:
    yy, xx = np.mgrid[0:H, 0:W].astype(np.float32)
    dist = np.sqrt(((xx - 660.0) / 1050.0) ** 2 + ((yy - 490.0) / 720.0) ** 2)
    glow = np.clip(1.0 - dist, 0.0, 1.0) ** 2.2
    r = 6.0 + 5.0 * glow
    g = 10.0 + 22.0 * glow
    b = 12.0 + 14.0 * glow
    grid_mask = ((xx.astype(int) % 48 == 0) | (yy.astype(int) % 48 == 0)).astype(np.float32)
    grid_vis = grid_mask * (0.28 + 0.72 * glow)
    r += grid_vis * 5.0
    g += grid_vis * 11.0
    b += grid_vis * 9.0
    ex = (xx - W * 0.5) / (W * 0.55)
    ey = (yy - H * 0.5) / (H * 0.6)
    vig = np.clip(1.0 - 0.35 * (ex * ex + ey * ey), 0.55, 1.0)
    arr = np.stack([r * vig, g * vig, b * vig], axis=-1)
    return Image.fromarray(np.clip(arr, 0, 255).astype(np.uint8), mode="RGB")


def make_g2_lens(filename: str, target_w: int, target_h: int) -> Image.Image:
    raw_path = os.path.join(RAW_DIR, filename)
    comp_path = os.path.join(SHOT_DIR, filename)
    bg = Image.new("RGBA", (target_w, target_h), (3, 9, 6, 255))
    if os.path.exists(raw_path):
        raw = Image.open(raw_path).convert("RGBA")
        resample = Image.NEAREST if (target_w % 576 == 0 and target_h % 288 == 0) else Image.LANCZOS
        fg = raw.resize((target_w, target_h), resample)
        _, _, _, a_ch = fg.split()
        b1 = Image.merge("RGBA", (
            Image.new("L", (target_w, target_h), 18),
            Image.new("L", (target_w, target_h), 245),
            Image.new("L", (target_w, target_h), 105),
            a_ch.filter(ImageFilter.GaussianBlur(radius=4.5)).point(lambda p: int(p * 0.32)),
        ))
        b2 = Image.merge("RGBA", (
            Image.new("L", (target_w, target_h), 12),
            Image.new("L", (target_w, target_h), 220),
            Image.new("L", (target_w, target_h), 90),
            a_ch.filter(ImageFilter.GaussianBlur(radius=12.0)).point(lambda p: int(p * 0.14)),
        ))
        out = Image.alpha_composite(Image.alpha_composite(Image.alpha_composite(bg, b2), b1), fg)
    else:
        im = Image.open(comp_path).convert("RGBA")
        out = im.resize((target_w, target_h), Image.LANCZOS)
    arr = np.array(out.convert("RGB"), dtype=np.float32)
    arr[::2, :, :] *= 0.975
    return Image.fromarray(np.clip(arr, 0, 255).astype(np.uint8), mode="RGB")


def draw_rounded_box(draw, box, radius, fill=None, outline=None, width=1):
    draw.rounded_rectangle(box, radius=radius, fill=fill, outline=outline, width=width)


def draw_pill(draw, x, y, text, fnt, fg, bg, border, pad_x=16, pad_y=7):
    bb = draw.textbbox((0, 0), text, font=fnt)
    tw, th = bb[2] - bb[0], bb[3] - bb[1]
    h = th + pad_y * 2
    w = tw + pad_x * 2
    draw_rounded_box(draw, (x, y, x + w, y + h), radius=h // 2, fill=bg, outline=border, width=1)
    draw.text((x + pad_x, y + pad_y - bb[1]), text, font=fnt, fill=fg)
    return w, h


def draw_lens_bezel(canvas, draw, lens_img, x, y, pad=18, confirm_glow=0.0, tap_ring=0.0):
    lw, lh = lens_img.size
    bx0, by0 = x - pad, y - pad
    bx1, by1 = x + lw + pad, y + lh + pad
    border_col = (int(30 + 28 * confirm_glow), int(68 + 165 * confirm_glow), int(50 + 82 * confirm_glow))
    draw_rounded_box(draw, (bx0, by0, bx1, by1), radius=24, fill=(8, 14, 12), outline=border_col, width=2 if confirm_glow < 0.3 else 3)
    draw_rounded_box(draw, (x - 3, y - 3, x + lw + 3, y + lh + 3), radius=10, fill=(2, 7, 5), outline=(18, 42, 31), width=1)
    canvas.paste(lens_img, (x, y))
    ret_col = (44, 150, 96) if confirm_glow < 0.3 else EMERALD_BRIGHT
    rl, off = 14, 9
    draw.line([(bx0 + off, by0 + off + rl), (bx0 + off, by0 + off), (bx0 + off + rl, by0 + off)], fill=ret_col, width=2)
    draw.line([(bx1 - off - rl, by0 + off), (bx1 - off, by0 + off), (bx1 - off, by0 + off + rl)], fill=ret_col, width=2)
    draw.line([(bx0 + off, by1 - off - rl), (bx0 + off, by1 - off), (bx0 + off + rl, by1 - off)], fill=ret_col, width=2)
    draw.line([(bx1 - off - rl, by1 - off), (bx1 - off, by1 - off), (bx1 - off, by1 - off - rl)], fill=ret_col, width=2)
    if tap_ring > 0.01:
        a = max(0.0, 1.0 - tap_ring)
        c = (int(34 * a + 10 * (1 - a)), int(229 * a + 30 * (1 - a)), int(132 * a + 20 * (1 - a)))
        exp = int(tap_ring * 10)
        draw_rounded_box(draw, (bx0 - exp, by0 - exp, bx1 + exp, by1 + exp), radius=26 + exp, outline=c, width=2)


def wrap_text_lines(draw, text, fnt, max_w):
    lines, cur = [], ""
    for w in text.split(" "):
        test = (cur + " " + w).strip()
        bb = draw.textbbox((0, 0), test, font=fnt)
        if bb[2] - bb[0] <= max_w or not cur:
            cur = test
        else:
            lines.append(cur)
            cur = w
    if cur:
        lines.append(cur)
    return lines


def load_voice_envelope(wav_path: str, total_frames: int) -> np.ndarray:
    with wave.open(wav_path, "rb") as wf:
        ch, sr = wf.getnchannels(), wf.getframerate()
        raw = wf.readframes(wf.getnframes())
    data = np.frombuffer(raw, dtype=np.int16).astype(np.float32) / 32768.0
    if ch == 2:
        data = data.reshape(-1, 2).mean(axis=1)
    spf = sr / FPS
    env = np.zeros(total_frames, dtype=np.float32)
    for fi in range(total_frames):
        i0, i1 = int(fi * spf), min(len(data), int((fi + 1) * spf))
        if i1 > i0:
            env[fi] = min(1.0, float(np.sqrt(np.mean(data[i0:i1] ** 2))) * 5.2)
    return np.convolve(env, np.array([0.2, 0.6, 0.2], dtype=np.float32), mode="same")


class SceneRenderer:
    def __init__(self, timeline: dict):
        self.tl = timeline
        self.report = load_live_report()
        self.scene_meta = build_scene_meta(self.report)
        self.total_dur = float(timeline["total_duration_s"])
        self.total_frames = int(math.ceil(self.total_dur * FPS))
        self.fonts = load_fonts()
        self.backdrop = make_studio_backdrop()
        self.voice_env = load_voice_envelope(VOICE_WAV, self.total_frames)

        self.chapter_spans = {}
        for seg in timeline["segments"]:
            ch = seg["chapter"]
            if ch not in self.chapter_spans:
                self.chapter_spans[ch] = [seg["start"], seg["end"]]
            else:
                self.chapter_spans[ch][1] = seg["end"]
        self.chapter_spans[1][0] = 0.0
        self.chapter_spans[6][1] = self.total_dur

        shots = [SHOT_01, SHOT_02, SHOT_03, SHOT_04, SHOT_05, SHOT_06, SHOT_07, SHOT_08, SHOT_09, SHOT_10, SHOT_11]
        self.lenses_2x = {s: make_g2_lens(s, 1152, 576) for s in shots}
        self.lenses_15x = {s: make_g2_lens(s, 864, 432) for s in [SHOT_01, SHOT_10, SHOT_11]}
        self.lenses_mini = {s: make_g2_lens(s, 520, 260) for s in [SHOT_01, SHOT_02, SHOT_07]}

        comp_raw = Image.open(os.path.join(SHOT_DIR, SHOT_12)).convert("RGB")
        self.comp_w = 780
        self.comp_h = int(round(comp_raw.height * (self.comp_w / comp_raw.width)))
        self.companion_img = comp_raw.resize((self.comp_w, self.comp_h), Image.LANCZOS)

    def find_segment(self, t: float):
        segs = self.tl["segments"]
        if t < segs[0]["start"]:
            return segs[0], 0.0
        for seg in segs:
            if t < seg["end"]:
                return seg, max(0.0, t - seg["start"])
        return segs[-1], max(0.0, t - segs[-1]["start"])

    def find_caption(self, t: float):
        for cap in self.tl["captions"]:
            if cap["start"] <= t <= cap["end"] + 0.06:
                a = max(0.0, min(1.0, (t - cap["start"]) / 0.10, (cap["end"] + 0.06 - t) / 0.10))
                return cap["text"], a
        return None, 0.0

    def draw_top_chrome(self, draw, t, seg, track_text):
        draw.rectangle((0, 0, W, 76), fill=(7, 12, 14))
        draw.line([(0, 76), (W, 76)], fill=(20, 38, 30), width=1)
        pulse = 0.7 + 0.3 * math.sin(t * 3.0)
        draw.ellipse((56, 30, 72, 46), fill=(int(28 * pulse + 10), int(235 * pulse + 15), int(130 * pulse + 10)))
        draw.text((84, 24), "TAPEHUD G2", font=self.fonts["brand"], fill=TEXT_PRIMARY)
        draw.line([(256, 24), (256, 52)], fill=(34, 58, 47), width=2)
        draw_pill(draw, 272, 22, track_text, self.fonts["mono_sm"], fg=EMERALD, bg=EMERALD_SOFT, border=(28, 84, 56), pad_x=14, pad_y=6)

        bar_x0, seg_w, gap = 928, 148, 10
        active_ch = seg["chapter"]
        for idx, (ch_num, ch_lbl) in enumerate(CHAPTERS):
            x0 = bar_x0 + idx * (seg_w + gap)
            c_start, c_end = self.chapter_spans[ch_num]
            frac = 1.0 if t >= c_end else (0.0 if t <= c_start else (t - c_start) / max(0.01, c_end - c_start))
            is_act = ch_num == active_ch
            is_done = ch_num < active_ch or (frac >= 0.999 and not is_act)
            draw.text((x0, 18), ch_lbl, font=self.fonts["mono_xs"], fill=TEXT_PRIMARY if is_act else (EMERALD_DIM if is_done else TEXT_MUTED))
            draw_rounded_box(draw, (x0, 46, x0 + seg_w, 52), radius=3, fill=(20, 34, 28))
            if frac > 0.005:
                draw_rounded_box(draw, (x0, 46, x0 + max(6, int(round(seg_w * frac))), 52), radius=3, fill=EMERALD if is_act else (26, 130, 80))

    def draw_bottom_bar(self, canvas, draw, fi, t):
        el_m, el_s = divmod(int(t), 60)
        tot_m, tot_s = divmod(int(round(self.total_dur)), 60)
        draw.text((56, 984), f"{el_m:02d}:{el_s:02d} / {tot_m:02d}:{tot_s:02d}", font=self.fonts["mono_reg"], fill=TEXT_MUTED)
        lvl = float(self.voice_env[min(fi, len(self.voice_env) - 1)])
        for bi, bw in enumerate([0.65, 1.0, 0.85, 0.95, 0.55]):
            bh = max(4, int(round(20 * lvl * bw * (0.82 + 0.18 * math.sin(t * 14.0 + bi * 1.4)))))
            draw_rounded_box(draw, (186 + bi * 7, 1002 - bh, 186 + bi * 7 + 4, 1002), radius=2, fill=EMERALD if lvl > 0.08 else (32, 54, 44))
        draw.text((1694, 984), "EVEN HUB SIM v0.9.5", font=self.fonts["mono_reg"], fill=TEXT_MUTED)

        cap_text, alpha = self.find_caption(t)
        if cap_text and alpha > 0.02:
            fnt = self.fonts["caption"]
            lines = wrap_text_lines(draw, cap_text, fnt, 1340)
            widths = [draw.textbbox((0, 0), ln, font=fnt)[2] for ln in lines]
            box_w = min(1420, max(widths) + 64)
            box_h = len(lines) * 37 + 24
            cx0, cy0 = (W - box_w) // 2, 988 - box_h // 2
            overlay = Image.new("RGBA", (box_w + 4, box_h + 4), (0, 0, 0, 0))
            od = ImageDraw.Draw(overlay)
            od.rounded_rectangle((2, 2, box_w + 2, box_h + 2), radius=16, fill=(7, 13, 16, int(232 * alpha)), outline=(34, 68, 52, int(220 * alpha)), width=2)
            ty = 12
            for ln, lw in zip(lines, widths):
                lx = (box_w + 4 - lw) // 2
                od.text((lx + 1, ty + 2), ln, font=fnt, fill=(0, 0, 0, int(180 * alpha)))
                od.text((lx, ty), ln, font=fnt, fill=(246, 250, 248, int(252 * alpha)))
                ty += 37
            canvas.paste(overlay, (cx0 - 2, cy0 - 2), overlay)

    def render_intro(self, canvas, draw, t, seg, t_local):
        p1, p2, p3 = ease_out_cubic(t / 0.65), ease_out_cubic((t - 0.25) / 0.70), ease_out_cubic((t - 0.55) / 0.70)
        lx = 84
        dy1, dy2, dy3 = int((1 - p1) * 24), int((1 - p2) * 20), int((1 - p3) * 18)
        draw_pill(draw, lx, 204 + dy1, "EVEN REALITIES G2 · TRACK 03 EXCHANGES & STOCKS", self.fonts["pill"], fg=EMERALD, bg=EMERALD_SOFT, border=(32, 96, 64), pad_x=18, pad_y=8)
        draw.text((lx, 264 + dy1), "TapeHUD G2", font=self.fonts["hero_title"], fill=TEXT_PRIMARY)
        draw.text((lx, 378 + dy2), "Wall Street + 4-CEX Microstructure", font=self.fonts["hero_sub"], fill=(196, 218, 206))
        draw.text((lx, 428 + dy2), "Heads-Up Terminal for Even Realities G2", font=self.fonts["hero_sub"], fill=(142, 174, 158))
        draw.line([(lx, 496 + dy2), (lx + 580, 496 + dy2)], fill=(28, 56, 43), width=2)
        draw.text((lx, 520 + dy2), "US Equities + Pre/Post + Earnings  ·  Binance / OKX / Bybit / Coinbase L2", font=self.fonts["hero_tag"], fill=TEXT_SECONDARY)
        draw.text((lx, 554 + dy2), "IBKR Paper Risk  ·  Spot->Margin 2.0s Undo Ring  ·  2-Way Telegram", font=self.fonts["hero_tag"], fill=TEXT_SECONDARY)
        cx = lx
        for ch in ["576x288 4-Bit Micro-OLED", "SDK v0.0.16 · EHPK v1.0", "Zero-Install GitHub Pages"]:
            pw, _ = draw_pill(draw, cx, 632 + dy3, ch, self.fonts["mono_sm"], fg=TEXT_PRIMARY, bg=PANEL_BG, border=PANEL_BORDER, pad_x=16, pad_y=9)
            cx += pw + 14
        lens_x, lens_y = 956, 262 + int((1 - p2) * 22) + int(math.sin(t * 1.4) * 4)
        draw.text((lens_x - 16, lens_y - 46), "● LIVE EVEN HUB G2 SIMULATOR v0.9.5", font=self.fonts["mono_sm"], fill=EMERALD)
        draw_lens_bezel(canvas, draw, self.lenses_15x[SHOT_01], lens_x, lens_y, pad=18, confirm_glow=0.18 + 0.08 * math.sin(t * 2.2))
        draw.text((lens_x - 16, lens_y + 432 + 34), "100% REAL LVGL WAVEGUIDE CAPTURES · ZERO MOCKUPS · ZERO PRIVATE KEYS", font=self.fonts["mono_xs"], fill=TEXT_MUTED)

    def draw_right_rail(self, draw, seg, t_local, meta, reveal_times=None):
        rx, rw = 1292, 572
        draw.text((rx, 152), meta["kicker"], font=self.fonts["mono_md"], fill=EMERALD)
        hy = 186
        for hl in meta["headline"].split("\n"):
            draw.text((rx, hy), hl, font=self.fonts["h1"], fill=TEXT_PRIMARY)
            hy += 50
        draw.rectangle((rx, 298, rx + 72, 302), fill=EMERALD)
        seg_dur = max(4.0, seg["speech_dur"])
        if reveal_times is None:
            reveal_times = [0.15, min(1.8, seg_dur * 0.28), min(3.8, seg_dur * 0.56)]
        for idx, (label, value, sub) in enumerate(meta["cards"]):
            p = ease_out_cubic((t_local - reveal_times[idx]) / 0.42)
            if p <= 0.02:
                continue
            cx0 = rx + int((1.0 - p) * 26)
            cy0 = 326 + idx * 148
            blend = lambda c1, c2: tuple(int(c1[i] * (1 - p) + c2[i] * p) for i in range(3))
            draw_rounded_box(draw, (cx0, cy0, cx0 + rw, cy0 + 130), radius=14, fill=blend(BG_DARK, PANEL_BG), outline=blend(BG_DARK, PANEL_BORDER), width=1)
            draw_rounded_box(draw, (cx0 + 1, cy0 + 18, cx0 + 6, cy0 + 112), radius=3, fill=blend(BG_DARK, EMERALD))
            draw.text((cx0 + 24, cy0 + 18), label, font=self.fonts["mono_xs"], fill=blend(BG_DARK, EMERALD))
            draw.text((cx0 + 24, cy0 + 44), value, font=self.fonts["card_val"], fill=blend(BG_DARK, TEXT_PRIMARY))
            sub_lines = wrap_text_lines(draw, sub, self.fonts["card_sub"], rw - 44)
            draw.text((cx0 + 24, cy0 + 84), sub_lines[0], font=self.fonts["card_sub"], fill=blend(BG_DARK, TEXT_SECONDARY))
        draw_rounded_box(draw, (rx, 808, rx + rw, 854), radius=10, fill=EMERALD_SOFT, outline=(28, 84, 56), width=1)
        draw.text((rx + 18, 822), meta["footer_chip"], font=self.fonts["mono_sm"], fill=EMERALD)

    def render_hero(self, canvas, draw, t, seg, t_local, meta):
        lens_x, lens_y, lw = 80, 200, 1152
        draw.text((lens_x - 16, 152), "● EVEN HUB G2 SIMULATOR v0.9.5  ·  576x288 4-BIT MICRO-OLED", font=self.fonts["mono_sm"], fill=TEXT_MUTED)
        g_w = draw.textbbox((0, 0), meta["gesture"], font=self.fonts["pill"])[2] + 32
        g_flash = max(0.0, 1.0 - t_local / 0.85)
        draw_pill(draw, lens_x + lw + 18 - g_w, 144, meta["gesture"], self.fonts["pill"], fg=EMERALD_BRIGHT, bg=(int(11 + 20 * g_flash), int(36 + 65 * g_flash), int(25 + 40 * g_flash)), border=EMERALD_BRIGHT if g_flash > 0.25 else (34, 118, 76), pad_x=16, pad_y=6)
        cur = self.lenses_2x[meta["shot"]]
        prev_name = meta.get("prev_shot")
        if prev_name and t_local < 0.38:
            u = ease_out_cubic(t_local / 0.38)
            prev = self.lenses_2x[prev_name]
            if meta.get("transition") == "swipe_up":
                frame = Image.new("RGB", cur.size, (3, 9, 6))
                sh = int(round(u * cur.size[1]))
                frame.paste(prev, (0, -sh))
                frame.paste(cur, (0, cur.size[1] - sh))
                lens_img = frame
            else:
                lens_img = Image.blend(prev, cur, u)
        else:
            lens_img = cur
        tap_ring = (t_local / 0.45) if (meta.get("transition") == "tap" and t_local < 0.45) else 0.0
        draw_lens_bezel(canvas, draw, lens_img, lens_x, lens_y, pad=18, confirm_glow=0.0, tap_ring=tap_ring)
        draw_rounded_box(draw, (lens_x - 18, 808, lens_x + lw + 18, 854), radius=10, fill=(10, 17, 15), outline=(22, 42, 34), width=1)
        draw.text((lens_x, 822), meta["source_bar"], font=self.fonts["mono_sm"], fill=TEXT_SECONDARY)
        self.draw_right_rail(draw, seg, t_local, meta)

    def render_confirm_ring(self, canvas, draw, t, seg, t_local, meta):
        arm_t = 3.80
        if t_local < 0.36 and meta.get("prev_shot"):
            u = ease_out_cubic(t_local / 0.36)
            lens_img = Image.blend(self.lenses_2x[meta["prev_shot"]], self.lenses_2x[meta["shot_idle"]], u)
            gesture, tap_ring, glow = meta["gesture_idle"], u, 0.45
        elif t_local < arm_t:
            lens_img = self.lenses_2x[meta["shot_idle"]]
            gesture, tap_ring, glow = meta["gesture_idle"], 0.0, 0.45 + 0.15 * math.sin(t_local * 3.0)
        elif t_local < arm_t + 0.34:
            u = ease_out_cubic((t_local - arm_t) / 0.34)
            lens_img = Image.blend(self.lenses_2x[meta["shot_idle"]], self.lenses_2x[meta["shot_armed"]], u)
            gesture, tap_ring, glow = meta["gesture_armed"], u, 0.75 + 0.25 * u
        else:
            lens_img = self.lenses_2x[meta["shot_armed"]]
            gesture, tap_ring, glow = meta["gesture_armed"], 0.0, 0.72 + 0.28 * math.sin(t_local * 5.0)
        lens_x, lens_y, lw = 80, 200, 1152
        draw.text((lens_x - 16, 152), "● EVEN HUB G2 SIMULATOR v0.9.5  ·  76x76 4-BIT UNDO RING", font=self.fonts["mono_sm"], fill=TEXT_MUTED)
        g_w = draw.textbbox((0, 0), gesture, font=self.fonts["pill"])[2] + 32
        draw_pill(draw, lens_x + lw + 18 - g_w, 144, gesture, self.fonts["pill"], fg=EMERALD_BRIGHT, bg=EMERALD_SOFT, border=EMERALD_BRIGHT, pad_x=16, pad_y=6)
        draw_lens_bezel(canvas, draw, lens_img, lens_x, lens_y, pad=18, confirm_glow=glow, tap_ring=tap_ring)
        draw_rounded_box(draw, (lens_x - 18, 808, lens_x + lw + 18, 854), radius=10, fill=(10, 17, 15), outline=(22, 42, 34), width=1)
        draw.text((lens_x, 822), meta["source_bar"], font=self.fonts["mono_sm"], fill=TEXT_SECONDARY)
        self.draw_right_rail(draw, seg, t_local, meta, reveal_times=[0.15, 3.60, 6.20])

    def render_menu_ledger(self, canvas, draw, t, seg, t_local, meta):
        switch_t = 2.60
        if t_local < switch_t:
            lens_img, gesture, tap_ring = self.lenses_2x[meta["shot_menu"]], meta["gesture_menu"], 0.0
        elif t_local < switch_t + 0.36:
            u = ease_out_cubic((t_local - switch_t) / 0.36)
            lens_img, gesture, tap_ring = Image.blend(self.lenses_2x[meta["shot_menu"]], self.lenses_2x[meta["shot_ledger"]], u), meta["gesture_ledger"], u
        else:
            lens_img, gesture, tap_ring = self.lenses_2x[meta["shot_ledger"]], meta["gesture_ledger"], 0.0
        lens_x, lens_y, lw = 80, 200, 1152
        draw.text((lens_x - 16, 152), "● EVEN HUB G2 SIMULATOR v0.9.5  ·  CONFIRMED TRANSFER & GAUGE", font=self.fonts["mono_sm"], fill=TEXT_MUTED)
        g_w = draw.textbbox((0, 0), gesture, font=self.fonts["pill"])[2] + 32
        draw_pill(draw, lens_x + lw + 18 - g_w, 144, gesture, self.fonts["pill"], fg=EMERALD_BRIGHT, bg=EMERALD_SOFT, border=EMERALD, pad_x=16, pad_y=6)
        draw_lens_bezel(canvas, draw, lens_img, lens_x, lens_y, pad=18, confirm_glow=0.20, tap_ring=tap_ring)
        draw_rounded_box(draw, (lens_x - 18, 808, lens_x + lw + 18, 854), radius=10, fill=(10, 17, 15), outline=(22, 42, 34), width=1)
        draw.text((lens_x, 822), meta["source_bar"], font=self.fonts["mono_sm"], fill=TEXT_SECONDARY)
        self.draw_right_rail(draw, seg, t_local, meta, reveal_times=[0.20, 2.50, 4.80])

    def render_companion(self, canvas, draw, t, seg, t_local, meta):
        seg_dur = max(6.0, seg["speech_dur"])
        lx = 68
        draw.text((lx, 114), "16 KHZ VOICE DECK  +  NATIVE OS MENU  +  COMPANION CONSOLE", font=self.fonts["mono_md"], fill=EMERALD)
        draw.text((lx, 146), "Zero-Key Voice Guard & Live Mirror", font=self.fonts["h1"], fill=TEXT_PRIMARY)

        lens_x, lens_y = 86, 246
        u_swap = ease_out_cubic((t_local - seg_dur * 0.58) / 0.45)
        l1, l2 = self.lenses_15x[meta["shot_voice"]], self.lenses_15x[meta["shot_menu"]]
        lens_img = l1 if u_swap <= 0.01 else (l2 if u_swap >= 0.99 else Image.blend(l1, l2, u_swap))
        hdr = "■ LIVE G2 VOICE DECK (16kHz PCM + VAD)" if u_swap < 0.5 else "≡ NATIVE EVEN G2 OS CONTEXT MENU (8 ITEMS)"
        draw.text((lens_x - 16, 212), hdr, font=self.fonts["mono_sm"], fill=EMERALD_BRIGHT)
        draw_lens_bezel(canvas, draw, lens_img, lens_x, lens_y, pad=16, confirm_glow=0.25)

        steps = [
            ("STEP 1 · G2 MIC", "16 kHz PCM + VAD", "Silence-gated 4-mic\ncapture · 0 false triggers"),
            ("STEP 2 · NEGATION", "Hard Abort Guard", "\"Don't move 500...\"\nstages 0 writes cleanly"),
            ("STEP 3 · ZERO-KEY", "Live GitHub Pages", "Direct 4-CEX CORS +\nverified US equity tape"),
        ]
        active_step = 0 if t_local < seg_dur * 0.34 else (1 if t_local < seg_dur * 0.68 else 2)
        for i, (k, title, desc) in enumerate(steps):
            sx = lx + i * 306
            is_act = i == active_step
            draw_rounded_box(draw, (sx, 724, sx + 286, 864), radius=14, fill=(14, 28, 22) if is_act else PANEL_BG, outline=EMERALD if is_act else PANEL_BORDER, width=2 if is_act else 1)
            draw.text((sx + 18, 740), k, font=self.fonts["mono_xs"], fill=EMERALD)
            draw.text((sx + 18, 764), title, font=self.fonts["card_val"], fill=TEXT_PRIMARY)
            for di, dl in enumerate(desc.split("\n")):
                draw.text((sx + 18, 804 + di * 22), dl, font=self.fonts["card_sub"], fill=TEXT_SECONDARY)

        win_x, win_y, win_w, tb_h, view_h = 1044, 114, 816, 40, 706
        draw_rounded_box(draw, (win_x, win_y, win_x + win_w, win_y + tb_h + view_h + 16), radius=18, fill=(10, 15, 14), outline=(36, 68, 54), width=2)
        draw.ellipse((win_x + 18, win_y + 14, win_x + 30, win_y + 26), fill=(90, 48, 48))
        draw.ellipse((win_x + 38, win_y + 14, win_x + 50, win_y + 26), fill=(96, 82, 42))
        draw.ellipse((win_x + 58, win_y + 14, win_x + 70, win_y + 26), fill=(36, 130, 76))
        draw.text((win_x + 92, win_y + 12), "TapeHUD G2 Companion WebView  ·  Live G2 Canvas + Equities + 4-CEX", font=self.fonts["mono_xs"], fill=TEXT_SECONDARY)
        draw.line([(win_x + 2, win_y + tb_h), (win_x + win_w - 2, win_y + tb_h)], fill=(24, 44, 35), width=1)
        scroll_y = int(round(ease_in_out_cubic((t_local - seg_dur * 0.25) / (seg_dur * 0.45)) * max(0, self.comp_h - view_h)))
        crop = self.companion_img.crop((0, scroll_y, self.comp_w, min(self.comp_h, scroll_y + view_h)))
        canvas.paste(crop, (win_x + (win_w - self.comp_w) // 2, win_y + tb_h + 8))

    def render_close(self, canvas, draw, t, seg, t_local):
        title = "TapeHUD G2 for Even Realities G2"
        sub = "US Equities + Earnings  ·  Binance / OKX / Bybit / Coinbase L2  ·  IBKR Paper  ·  2.0s Undo Ring  ·  Telegram"
        draw.text(((W - draw.textbbox((0, 0), title, font=self.fonts["close_title"])[2]) // 2, 110), title, font=self.fonts["close_title"], fill=TEXT_PRIMARY)
        draw.text(((W - draw.textbbox((0, 0), sub, font=self.fonts["close_sub"])[2]) // 2, 180), sub, font=self.fonts["close_sub"], fill=TEXT_SECONDARY)
        trio = [
            (SHOT_01, "US EQUITIES + 15M CANDLES", 0.10),
            (SHOT_02, "4-CEX L2 SPREAD & OBI", 0.30),
            (SHOT_07, "2.0s COMMIT-LOCKED UNDO RING", 0.50),
        ]
        lw, lh, gap = 520, 260, 56
        x_start = (W - (lw * 3 + gap * 2)) // 2
        for idx, (fname, lbl, delay) in enumerate(trio):
            p = ease_out_cubic((t_local - delay) / 0.48)
            lx = x_start + idx * (lw + gap)
            ly = 278 + int((1 - p) * 20)
            draw_lens_bezel(canvas, draw, self.lenses_mini[fname], lx, ly, pad=12, confirm_glow=0.35 if idx == 2 else 0.14)
            draw.text((lx + (lw - draw.textbbox((0, 0), lbl, font=self.fonts["mono_sm"])[2]) // 2, ly + lh + 22), lbl, font=self.fonts["mono_sm"], fill=EMERALD)

        stats = [
            ("0", "LVGL Missing Glyphs"),
            ("0", "Console Errors"),
            ("20 / 20", "Vitest + Voice Evals"),
            ("102 KB", "Verified .ehpk Bundle"),
            ("4 / 4 LIVE", "CEX Venues + 7 Equities"),
        ]
        cw, cgap = 326, 24
        sx0 = (W - (cw * 5 + cgap * 4)) // 2
        for idx, (val, lbl) in enumerate(stats):
            p = ease_out_cubic((t_local - 0.45 - idx * 0.12) / 0.45)
            cx, cy = sx0 + idx * (cw + cgap), 622 + int((1 - p) * 16)
            draw_rounded_box(draw, (cx, cy, cx + cw, cy + 122), radius=14, fill=PANEL_BG, outline=PANEL_BORDER, width=1)
            draw.text((cx + (cw - draw.textbbox((0, 0), val, font=self.fonts["stat_big"])[2]) // 2, cy + 20), val, font=self.fonts["stat_big"], fill=EMERALD_BRIGHT)
            draw.text((cx + (cw - draw.textbbox((0, 0), lbl, font=self.fonts["stat_lbl"])[2]) // 2, cy + 76), lbl, font=self.fonts["stat_lbl"], fill=TEXT_SECONDARY)

        foot = "DORAHACKS EVEN REALITIES HACKATHON  ·  TRACK 03 EXCHANGES & STOCKS  +  BEST TELEGRAM"
        fw = draw.textbbox((0, 0), foot, font=self.fonts["mono_sm"])[2] + 44
        fx = (W - fw) // 2
        draw_rounded_box(draw, (fx, 796, fx + fw, 840), radius=22, fill=EMERALD_SOFT, outline=(30, 92, 62), width=1)
        draw.text((fx + 22, 810), foot, font=self.fonts["mono_sm"], fill=EMERALD)

    def render_frame(self, fi: int) -> Image.Image:
        t = fi / FPS
        seg, t_local = self.find_segment(t)
        meta = self.scene_meta[seg["id"]]
        canvas = self.backdrop.copy()
        draw = ImageDraw.Draw(canvas)
        self.draw_top_chrome(draw, t, seg, meta["track"])
        layout = meta["layout"]
        if layout == "intro":
            self.render_intro(canvas, draw, t, seg, t_local)
        elif layout == "hero":
            self.render_hero(canvas, draw, t, seg, t_local, meta)
        elif layout == "confirm_ring":
            self.render_confirm_ring(canvas, draw, t, seg, t_local, meta)
        elif layout == "menu_ledger":
            self.render_menu_ledger(canvas, draw, t, seg, t_local, meta)
        elif layout == "companion":
            self.render_companion(canvas, draw, t, seg, t_local, meta)
        elif layout == "close":
            self.render_close(canvas, draw, t, seg, t_local)
        self.draw_bottom_bar(canvas, draw, fi, t)
        if t < 0.45:
            canvas = Image.blend(Image.new("RGB", (W, H), (4, 7, 9)), canvas, ease_out_cubic(t / 0.45))
        elif t > self.total_dur - 0.75:
            canvas = Image.blend(Image.new("RGB", (W, H), (4, 7, 9)), canvas, max(0.0, ease_out_cubic((self.total_dur - t) / 0.75)))
        return canvas


def render_chunk(args):
    chunk_idx, f_start, f_end, timeline_path, out_chunk = args
    with open(timeline_path) as f:
        tl = json.load(f)
    renderer = SceneRenderer(tl)
    proc = subprocess.Popen(
        [
            FFMPEG, "-y", "-v", "error", "-f", "rawvideo", "-vcodec", "rawvideo",
            "-pix_fmt", "rgb24", "-s", f"{W}x{H}", "-r", str(FPS), "-i", "-",
            "-c:v", "libx264", "-preset", "veryfast", "-crf", "14", "-pix_fmt", "yuv420p", out_chunk,
        ],
        stdin=subprocess.PIPE,
    )
    for fi in range(f_start, f_end):
        proc.stdin.write(renderer.render_frame(fi).tobytes())
    proc.stdin.close()
    if proc.wait() != 0:
        raise RuntimeError(f"ffmpeg chunk {chunk_idx} failed")
    return chunk_idx, out_chunk, f_end - f_start


def main():
    t0 = time.time()
    with open(TIMELINE_PATH) as f:
        tl = json.load(f)
    total_dur = float(tl["total_duration_s"])
    total_frames = int(math.ceil(total_dur * FPS))
    print(f"Rendering {total_frames} frames ({total_dur:.2f}s @ {FPS}fps) at {W}x{H}...")
    os.makedirs(CHUNK_DIR, exist_ok=True)
    num_workers = min(8, os.cpu_count() or 4)
    chunk_size = math.ceil(total_frames / num_workers)
    jobs = [
        (idx, idx * chunk_size, min(total_frames, (idx + 1) * chunk_size), TIMELINE_PATH, os.path.join(CHUNK_DIR, f"chunk_{idx:02d}.mp4"))
        for idx in range(num_workers)
        if idx * chunk_size < total_frames
    ]
    chunk_paths = [None] * len(jobs)
    with concurrent.futures.ProcessPoolExecutor(max_workers=num_workers) as ex:
        for idx, path, nframes in ex.map(render_chunk, jobs):
            chunk_paths[idx] = path
            print(f"  chunk {idx:02d} done ({nframes} frames) in {time.time() - t0:.1f}s")
    concat_txt = os.path.join(CHUNK_DIR, "concat.txt")
    with open(concat_txt, "w") as f:
        for p in chunk_paths:
            f.write(f"file '{p}'\n")
    subprocess.run(
        [
            FFMPEG, "-y", "-v", "warning", "-f", "concat", "-safe", "0", "-i", concat_txt,
            "-i", MASTER_WAV, "-map", "0:v:0", "-map", "1:a:0",
            "-c:v", "libx264", "-profile:v", "high", "-level:v", "4.1", "-preset", "medium", "-crf", "18",
            "-pix_fmt", "yuv420p", "-r", str(FPS), "-c:a", "aac", "-b:a", "192k", "-ar", "48000", "-ac", "2",
            "-movflags", "+faststart", "-shortest", OUT_MP4,
        ],
        check=True,
    )
    print(f"DONE! {OUT_MP4} ({os.path.getsize(OUT_MP4) / (1024 * 1024):.2f} MB) in {time.time() - t0:.1f}s")


if __name__ == "__main__":
    main()

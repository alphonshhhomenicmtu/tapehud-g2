#!/usr/bin/env python3
"""
Generate broadcast-grade neural voiceover (en-US-AndrewMultilingualNeural) for TapeHUD G2,
synced captions, studio ambient bed + micro-foley, and -14 LUFS stereo master mix.
"""
import asyncio
import hashlib
import json
import os
import re
import subprocess
import wave
import edge_tts
import numpy as np

from synth_ambient import synth_pad_bed, SR

BASE_DIR = "/Users/mac/GENAI/agent-earn/dorahacks/tapehud-g2/demo-video"
AUDIO_DIR = os.path.join(BASE_DIR, "audio")
SEG_DIR = os.path.join(AUDIO_DIR, "segments")
FFMPEG = "/Users/mac/GENAI/agent-earn/dorahacks/even-realities/demo-video/bin/ffmpeg"
FFPROBE = "/Users/mac/GENAI/agent-earn/dorahacks/even-realities/demo-video/bin/ffprobe"

VOICE = "en-US-AndrewMultilingualNeural"
RATE = "+6%"

# 10 crisp native-English founder demo beats (~115-125s total)
SEGMENTS = [
    {
        "id": "01_intro",
        "chapter": 1,
        "chapter_label": "01 EQUITIES",
        "pause_after": 0.42,
        "sfx_at_start": "whoosh",
        "text": (
            "If you trade US equities alongside centralized crypto exchanges, risk never waits until you are back at your desk. "
            "Earnings gaps, cross-exchange spreads, and margin warnings happen while you are walking away from your screens."
        ),
        "captions": [
            "If you trade US equities alongside centralized crypto exchanges,",
            "risk never waits until you are back at your desk.",
            "Earnings gaps, cross-exchange spreads, and margin warnings happen while you are walking away from your screens.",
        ],
    },
    {
        "id": "02_equities",
        "chapter": 1,
        "chapter_label": "01 EQUITIES",
        "pause_after": 0.44,
        "sfx_at_start": "tap",
        "text": (
            "This is TapeHUD G2 running live on the official Even Hub G2 simulator. "
            "First view: live US equities with pre-market and after-hours pricing, an 18-hour NVDA earnings countdown, "
            "dual 15-minute monochrome candlestick tiles, and a proactive banner warning that margin utilization hit 76.7 percent."
        ),
        "captions": [
            "This is TapeHUD G2 running live on the official Even Hub G2 simulator.",
            "First view: live US equities with pre-market and after-hours pricing, an 18-hour NVDA earnings countdown,",
            "dual 15-minute monochrome candlestick tiles, and a proactive banner warning that margin utilization hit 76.7 percent.",
        ],
    },
    {
        "id": "03_cex_l2",
        "chapter": 2,
        "chapter_label": "02 4-CEX L2",
        "pause_after": 0.44,
        "sfx_at_start": "swipe",
        "text": (
            "Swipe down for the live four-venue CEX microstructure scanner across Binance, OKX, Bybit, and Coinbase. "
            "In one glance you see live cross-exchange basis in basis points, a four-venue mid-price ladder on the left, "
            "and mirrored top-of-book L2 bid-ask imbalance bars on the right."
        ),
        "captions": [
            "Swipe down for the live four-venue CEX microstructure scanner across Binance, OKX, Bybit, and Coinbase.",
            "In one glance you see live cross-exchange basis in basis points, a four-venue mid-price ladder on the left,",
            "and mirrored top-of-book L2 bid-ask imbalance bars on the right.",
        ],
    },
    {
        "id": "04_margin",
        "chapter": 3,
        "chapter_label": "03 MARGIN",
        "pause_after": 0.42,
        "sfx_at_start": "swipe",
        "text": (
            "Swipe again for Session Risk. TapeHUD tracks net session PnL, open Interactive Brokers paper and crypto positions, "
            "a live margin gauge against the 75 percent warning line, and your Spot versus Margin collateral split."
        ),
        "captions": [
            "Swipe again for Session Risk. TapeHUD tracks net session PnL, open Interactive Brokers paper and crypto positions,",
            "a live margin gauge against the 75 percent warning line,",
            "and your Spot versus Margin collateral split.",
        ],
    },
    {
        "id": "05_telegram",
        "chapter": 3,
        "chapter_label": "03 MARGIN",
        "pause_after": 0.40,
        "sfx_at_start": "swipe",
        "text": (
            "One more swipe brings up two-way Telegram alerts alongside active price and arbitrage rules. "
            "Risk Desk just pinged about NVDA earnings and asks whether to move 500 dollars from spot to margin before post-market."
        ),
        "captions": [
            "One more swipe brings up two-way Telegram alerts alongside active price and arbitrage rules.",
            "Risk Desk just pinged about NVDA earnings and asks whether to move 500 dollars from spot to margin before post-market.",
        ],
    },
    {
        "id": "06_actions",
        "chapter": 4,
        "chapter_label": "04 EXECUTE",
        "pause_after": 0.38,
        "sfx_at_start": "tap",
        "text": (
            "Tap once to open hands-free session controls: move 500 dollars spot to margin, trim 50 percent of a winner, "
            "flatten your BTC hedge, or push a live digest straight to Telegram."
        ),
        "captions": [
            "Tap once to open hands-free session controls: move 500 dollars spot to margin, trim 50 percent of a winner,",
            "flatten your BTC hedge, or push a live digest straight to Telegram.",
        ],
    },
    {
        "id": "07_confirm_ring",
        "chapter": 4,
        "chapter_label": "04 EXECUTE",
        "pause_after": 0.40,
        "sfx_at_start": "tap",
        "text": (
            "Every write lands on a double-bordered Confirm Gate: Move 500 dollars spot to margin, Yes or No, showing the exact impact before execution. "
            "Tapping Yes arms a commit-locked 2.0-second undo countdown ring. Tap again to cancel with zero writes, or let the ring finish."
        ),
        "captions": [
            "Every write lands on a double-bordered Confirm Gate: Move 500 dollars spot to margin, Yes or No, showing the exact impact before execution.",
            "Tapping Yes arms a commit-locked 2.0-second undo countdown ring.",
            "Tap again to cancel with zero writes, or let the ring finish.",
        ],
    },
    {
        "id": "08_post_transfer",
        "chapter": 5,
        "chapter_label": "05 VERIFIED",
        "pause_after": 0.44,
        "sfx_at_start": "confirm",
        "text": (
            "Two seconds later, the paper transfer confirms cleanly. "
            "Back on Session Risk, margin utilization drops from 76.7 percent down to 72.9 percent, safely below the warning line, "
            "and Spot cash updates immediately to 14,000 dollars."
        ),
        "captions": [
            "Two seconds later, the paper transfer confirms cleanly.",
            "Back on Session Risk, margin utilization drops from 76.7 percent down to 72.9 percent, safely below the warning line,",
            "and Spot cash updates immediately to 14,000 dollars.",
        ],
    },
    {
        "id": "09_voice_companion",
        "chapter": 5,
        "chapter_label": "05 VERIFIED",
        "pause_after": 0.44,
        "sfx_at_start": "tap",
        "text": (
            "Long-press opens the 16 kilohertz voice deck with local silence gating, zero-key local speech fallback, "
            "and a hard negation guard so commands like Don't move 500 to margin never stage a write. "
            "Everything mirrors live in the companion console and works zero-install on GitHub Pages."
        ),
        "captions": [
            "Long-press opens the 16 kilohertz voice deck with local silence gating, zero-key local speech fallback,",
            "and a hard negation guard so commands like Don't move 500 to margin never stage a write.",
            "Everything mirrors live in the companion console and works zero-install on GitHub Pages.",
        ],
    },
    {
        "id": "10_close",
        "chapter": 6,
        "chapter_label": "06 SHIP IT",
        "pause_after": 0.85,
        "sfx_at_start": "confirm",
        "text": (
            "US equities, four-exchange L2 microstructure, Interactive Brokers paper risk, Telegram alerts, and a 2.0-second undo ring — "
            "packaged as a verified EHPK bundle with zero missing glyphs and 20 passing tests. That is TapeHUD G2."
        ),
        "captions": [
            "US equities, four-exchange L2 microstructure, Interactive Brokers paper risk, Telegram alerts, and a 2.0-second undo ring —",
            "packaged as a verified EHPK bundle with zero missing glyphs and 20 passing tests.",
            "That is TapeHUD G2.",
        ],
    },
]


def probe_duration(path: str) -> float:
    out = subprocess.check_output(
        [FFPROBE, "-v", "error", "-show_entries", "format=duration", "-of", "default=noprint_wrappers=1:nokey=1", path],
        text=True,
    ).strip()
    return float(out)


def mp3_to_pcm_float(mp3_path: str, wav_path: str):
    subprocess.run(
        [FFMPEG, "-y", "-v", "error", "-i", mp3_path, "-ar", str(SR), "-ac", "1", "-c:a", "pcm_s16le", wav_path],
        check=True,
    )
    with wave.open(wav_path, "rb") as wf:
        raw = wf.readframes(wf.getnframes())
    samples = np.frombuffer(raw, dtype=np.int16).astype(np.float64) / 32768.0
    above = np.where(np.abs(samples) > 0.008)[0]
    if len(above) > 0:
        start = max(0, int(above[0]) - int(0.030 * SR))
        end = min(len(samples), int(above[-1]) + int(0.055 * SR))
        return samples[start:end], start / SR
    return samples, 0.0


def spoken_weight(text: str) -> float:
    t = re.sub(r"\d+\.\d+", " seventy six point seven ", text)
    t = re.sub(r"\bNVDA\b", " N V D A ", t)
    t = re.sub(r"\bCEX\b", " C E X ", t)
    t = re.sub(r"\bPnL\b", " P N L ", t)
    t = re.sub(r"\bEHPK\b", " E H P K ", t)
    t = re.sub(r"\bL2\b", " L two ", t)
    t = re.sub(r"\bG2\b", " G two ", t)
    chars = len(re.sub(r"\s+", "", t))
    pauses = t.count(",") * 3 + t.count("—") * 5 + t.count(":") * 4 + t.count(".") * 6
    return max(4.0, float(chars + pauses))


def snap_to_energy_dip(samples: np.ndarray, approx_s: float, search_radius_s: float = 0.35) -> float:
    dur_s = len(samples) / SR
    lo = max(0.05, approx_s - search_radius_s)
    hi = min(dur_s - 0.05, approx_s + search_radius_s)
    if hi <= lo:
        return approx_s
    step = int(0.010 * SR)
    win = int(0.040 * SR)
    best_t = approx_s
    best_score = 1e9
    for idx in range(int(lo * SR), int(hi * SR), step):
        seg = samples[max(0, idx - win // 2): min(len(samples), idx + win // 2)]
        rms = float(np.sqrt(np.mean(seg ** 2) + 1e-12))
        t_cur = idx / SR
        score = rms + 0.015 * abs(t_cur - approx_s) / search_radius_s
        if score < best_score:
            best_score = score
            best_t = t_cur
    return best_t


async def synth_one(seg: dict):
    mp3_path = os.path.join(SEG_DIR, f"{seg['id']}.mp3")
    meta_path = os.path.join(SEG_DIR, f"{seg['id']}.json")
    sig = hashlib.sha256(f"{VOICE}|{RATE}|{seg['text']}".encode()).hexdigest()[:16]

    if os.path.exists(mp3_path) and os.path.exists(meta_path) and os.path.getsize(mp3_path) > 1000:
        try:
            with open(meta_path) as mf:
                meta = json.load(mf)
            if meta.get("sig") == sig:
                return seg["id"], mp3_path, meta.get("s_bounds", [])
        except Exception:
            pass

    last_err = None
    for attempt in range(1, 8):
        try:
            tts_text = seg["text"].replace(" — ", ", ").replace("—", ", ") if attempt >= 4 else seg["text"]
            comm = edge_tts.Communicate(tts_text, VOICE, rate=RATE, boundary="SentenceBoundary")
            s_bounds = []
            chunks = []
            async for ch in comm.stream():
                if ch["type"] == "audio":
                    chunks.append(ch["data"])
                elif ch["type"] == "SentenceBoundary":
                    s_bounds.append({"start": ch["offset"] / 1e7, "dur": ch["duration"] / 1e7, "text": ch["text"]})
            if not chunks:
                raise RuntimeError("Empty audio stream")
            with open(mp3_path, "wb") as f:
                for b in chunks:
                    f.write(b)
            with open(meta_path, "w") as mf:
                json.dump({"sig": sig, "s_bounds": s_bounds}, mf)
            print(f"  [tts ok] {seg['id']} ({os.path.getsize(mp3_path)//1024} KB)", flush=True)
            return seg["id"], mp3_path, s_bounds
        except Exception as e:
            last_err = e
            print(f"  [retry {attempt}/7] {seg['id']}: {e}", flush=True)
            await asyncio.sleep(1.2 + 0.6 * attempt)
    raise RuntimeError(f"Failed TTS for {seg['id']}: {last_err}")


async def synthesize_all():
    os.makedirs(SEG_DIR, exist_ok=True)
    for seg in SEGMENTS:
        assert re.sub(r"\s+", " ", seg["text"]).strip() == re.sub(r"\s+", " ", " ".join(seg["captions"])).strip(), seg["id"]

    res_map = {}
    for seg in SEGMENTS:
        sid, mp3, sb = await synth_one(seg)
        res_map[sid] = (mp3, sb)
        await asyncio.sleep(0.25)

    lead_in_s = 0.70
    cursor_s = lead_in_s
    timeline = {"voice": VOICE, "rate": RATE, "lead_in_s": lead_in_s, "segments": [], "captions": [], "sfx_events": []}
    voice_chunks = [np.zeros(int(lead_in_s * SR), dtype=np.float64)]

    for seg in SEGMENTS:
        mp3_path, s_bounds = res_map[seg["id"]]
        wav_path = os.path.join(SEG_DIR, f"{seg['id']}.wav")
        samples, trim_off = mp3_to_pcm_float(mp3_path, wav_path)
        seg_dur = len(samples) / SR
        seg_start = cursor_s
        seg_end = seg_start + seg_dur

        caps = seg["captions"]
        weights = [spoken_weight(c) for c in caps]
        total_w = sum(weights)
        cue_times = [0.0]
        cum_w = 0.0
        for ci in range(len(caps) - 1):
            cum_w += weights[ci]
            approx_t = (cum_w / total_w) * seg_dur
            snapped = None
            for sb in s_bounds:
                sb_end = (sb["start"] + sb["dur"]) - trim_off
                if abs(sb_end - approx_t) < 0.75 and 0.15 < sb_end < seg_dur - 0.15:
                    snapped = sb_end
                    break
            if snapped is None:
                snapped = snap_to_energy_dip(samples, approx_t, search_radius_s=0.38)
            cue_times.append(max(cue_times[-1] + 0.35, min(seg_dur - 0.35, snapped)))
        cue_times.append(seg_dur)

        for ci, ctext in enumerate(caps):
            timeline["captions"].append({
                "segment_id": seg["id"],
                "start": round(seg_start + cue_times[ci], 3),
                "end": round(seg_start + cue_times[ci + 1], 3),
                "text": ctext,
            })

        if seg.get("sfx_at_start"):
            timeline["sfx_events"].append([round(max(0.05, seg_start - 0.15), 3), seg["sfx_at_start"]])

        pause_s = seg["pause_after"]
        timeline["segments"].append({
            "id": seg["id"],
            "chapter": seg["chapter"],
            "chapter_label": seg["chapter_label"],
            "start": round(seg_start, 3),
            "speech_end": round(seg_end, 3),
            "end": round(seg_end + pause_s, 3),
            "speech_dur": round(seg_dur, 3),
            "text": seg["text"],
        })
        voice_chunks.append(samples)
        voice_chunks.append(np.zeros(int(round(pause_s * SR)), dtype=np.float64))
        cursor_s = seg_end + pause_s
        print(f"  {seg['id']:20s}: {seg_start:6.2f}s -> {cursor_s:6.2f}s ({seg_dur:5.2f}s)")

    voice_arr = np.concatenate(voice_chunks)
    voice_raw_wav = os.path.join(AUDIO_DIR, "voice_raw.wav")
    pcm = (np.clip(voice_arr, -0.99, 0.99) * 32767.0).astype(np.int16)
    with wave.open(voice_raw_wav, "wb") as wf:
        wf.setnchannels(1)
        wf.setsampwidth(2)
        wf.setframerate(SR)
        wf.writeframes(pcm.tobytes())

    voice_norm_wav = os.path.join(AUDIO_DIR, "voice_norm_14lufs.wav")
    subprocess.run(
        [
            FFMPEG, "-y", "-v", "error", "-i", voice_raw_wav,
            "-af", "highpass=f=75,equalizer=f=260:t=q:w=1.2:g=-1.5,equalizer=f=3200:t=q:w=1.4:g=1.5,loudnorm=I=-14:TP=-1.5:LRA=9:linear=true",
            "-ar", str(SR), "-ac", "2", "-c:a", "pcm_s16le", voice_norm_wav,
        ],
        check=True,
    )

    exact_dur = probe_duration(voice_norm_wav)
    bed_wav = os.path.join(AUDIO_DIR, "ambient_bed.wav")
    synth_pad_bed(exact_dur, bed_wav, sfx_events=timeline["sfx_events"])

    master_wav = os.path.join(AUDIO_DIR, "master_mix.wav")
    subprocess.run(
        [
            FFMPEG, "-y", "-v", "error", "-i", voice_norm_wav, "-i", bed_wav,
            "-filter_complex",
            "[1:a]volume=0.14[bed];[bed][0:a]sidechaincompress=threshold=0.03:ratio=3.5:attack=40:release=450:makeup=1[ducked_bed];"
            "[0:a][ducked_bed]amix=inputs=2:duration=first:dropout_transition=0:normalize=0,loudnorm=I=-14:TP=-1.2:LRA=8[out]",
            "-map", "[out]", "-ar", str(SR), "-ac", "2", "-c:a", "pcm_s16le", master_wav,
        ],
        check=True,
    )

    timeline["total_duration_s"] = round(probe_duration(master_wav), 3)
    with open(os.path.join(BASE_DIR, "timeline.json"), "w") as f:
        json.dump(timeline, f, indent=2)
    print(f"TOTAL MASTER DURATION: {timeline['total_duration_s']:.2f}s")


if __name__ == "__main__":
    asyncio.run(synthesize_all())

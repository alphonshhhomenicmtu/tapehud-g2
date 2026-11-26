#!/usr/bin/env python3
"""Warm minimalist studio ambient bed + subtle tactile UI micro-foley (48 kHz stereo WAV) for TapeHUD G2."""
import os
import wave
import numpy as np

SR = 48000


def lowpass_1pole(x: np.ndarray, cutoff_hz: float, sr: int = SR) -> np.ndarray:
    n = len(x)
    freqs = np.fft.rfftfreq(n, 1.0 / sr)
    gain = 1.0 / np.sqrt(1.0 + (freqs / cutoff_hz) ** 4)
    return np.fft.irfft(np.fft.rfft(x) * gain, n=n)


def synth_pad_bed(duration_s: float, out_wav: str, sfx_events=None):
    n = int(round(duration_s * SR))
    t = np.arange(n, dtype=np.float64) / SR

    # Clean institutional modern chord cycle: Em9 -> Cmaj7 -> Gmaj7 -> Dadd9
    chords = [
        [82.41, 123.47, 196.00, 293.66, 369.99],
        [65.41, 130.81, 196.00, 246.94, 329.63],
        [98.00, 146.83, 246.94, 369.99, 440.00],
        [73.42, 146.83, 220.00, 329.63, 369.99],
    ]
    chord_len = 8.5
    xfade = 2.2

    left = np.zeros(n, dtype=np.float64)
    right = np.zeros(n, dtype=np.float64)
    rng = np.random.default_rng(77)

    for seg in range(int(np.ceil(duration_s / chord_len)) + 1):
        chord = chords[seg % len(chords)]
        seg_start = seg * chord_len - xfade * 0.5
        seg_end = (seg + 1) * chord_len + xfade * 0.5
        i0 = max(0, int(seg_start * SR))
        i1 = min(n, int(seg_end * SR))
        if i1 <= i0:
            continue
        ts = t[i0:i1]
        env = np.ones_like(ts)
        m_in = ts < (seg_start + xfade)
        if np.any(m_in):
            u = np.clip((ts[m_in] - seg_start) / xfade, 0.0, 1.0)
            env[m_in] = 0.5 - 0.5 * np.cos(np.pi * u)
        m_out = ts > (seg_end - xfade)
        if np.any(m_out):
            u = np.clip((seg_end - ts[m_out]) / xfade, 0.0, 1.0)
            env[m_out] = np.minimum(env[m_out], 0.5 - 0.5 * np.cos(np.pi * u))

        seg_l = np.zeros_like(ts)
        seg_r = np.zeros_like(ts)
        weights = [0.28, 0.24, 0.22, 0.16, 0.10]
        for idx, (freq, w) in enumerate(zip(chord, weights)):
            phase0 = rng.uniform(0, 2 * np.pi)
            detune = 1.0016 if idx % 2 == 0 else 0.9984
            vib = 0.0011 * np.sin(2 * np.pi * (0.14 + 0.03 * idx) * ts + phase0)
            sig_l = np.sin(2 * np.pi * freq * (1.0 + vib) * ts + phase0)
            sig_r = np.sin(2 * np.pi * freq * detune * (1.0 - vib) * ts + phase0 + 0.7)
            sig_l += 0.16 * np.sin(2 * np.pi * freq * 2.0 * ts + phase0 * 1.2)
            sig_r += 0.16 * np.sin(2 * np.pi * freq * detune * 2.0 * ts + phase0 * 1.6)
            pan = 0.5 + 0.26 * ((idx / 4.0) - 0.5) * (1 if idx % 2 == 0 else -1)
            seg_l += w * (1.0 - pan) * sig_l
            seg_r += w * pan * sig_r

        left[i0:i1] += seg_l * env
        right[i0:i1] += seg_r * env

    bpm = 94.0
    beat_phase = (t * (bpm / 60.0)) % 1.0
    pulse_env = np.exp(-beat_phase * 7.2) * 0.11
    beat_idx = np.floor(t * (bpm / 60.0)).astype(int)
    pulse_freq = np.where((beat_idx % 4) == 0, 82.41, 123.47)
    pulse = np.sin(2 * np.pi * pulse_freq * t) * pulse_env
    left += pulse * 0.34
    right += pulse * 0.34

    left = lowpass_1pole(left, 1400.0)
    right = lowpass_1pole(right, 1400.0)
    breath = 0.88 + 0.12 * np.sin(2 * np.pi * 0.08 * t)
    left *= breath
    right *= breath

    peak = max(np.max(np.abs(left)), np.max(np.abs(right)), 1e-6)
    left = (left / peak) * 0.32
    right = (right / peak) * 0.32

    fi_n = int(1.6 * SR)
    fo_n = int(2.8 * SR)
    if fi_n < n:
        fi = 0.5 - 0.5 * np.cos(np.pi * np.linspace(0, 1, fi_n))
        left[:fi_n] *= fi
        right[:fi_n] *= fi
    if fo_n < n:
        fo = 0.5 + 0.5 * np.cos(np.pi * np.linspace(0, 1, fo_n))
        left[-fo_n:] *= fo
        right[-fo_n:] *= fo

    if sfx_events:
        for t_ev, kind in sfx_events:
            idx0 = int(round(t_ev * SR))
            if idx0 < 0 or idx0 >= n:
                continue
            if kind == "swipe":
                L = int(0.09 * SR)
                ts = np.arange(L) / SR
                f_sweep = np.linspace(380.0, 680.0, L)
                phase = 2 * np.pi * np.cumsum(f_sweep) / SR
                s = np.sin(phase) * (np.sin(np.pi * ts / 0.09) ** 2) * np.exp(-ts * 18.0) * 0.14
            elif kind == "tap":
                L = int(0.06 * SR)
                ts = np.arange(L) / SR
                s = (np.sin(2 * np.pi * 880.0 * ts) * 0.6 + np.sin(2 * np.pi * 1320.0 * ts) * 0.35) * np.exp(-ts * 65.0) * 0.18
            elif kind == "confirm":
                L = int(0.26 * SR)
                ts = np.arange(L) / SR
                n1 = np.sin(2 * np.pi * 587.33 * ts) * np.exp(-ts * 16.0)
                ts2 = np.maximum(0.0, ts - 0.075)
                n2 = np.where(ts >= 0.075, np.sin(2 * np.pi * 880.0 * ts2) * np.exp(-ts2 * 12.0), 0.0)
                s = (n1 * 0.55 + n2 * 0.75) * 0.22
            elif kind == "whoosh":
                L = int(0.22 * SR)
                ts = np.arange(L) / SR
                noise = lowpass_1pole(rng.normal(0, 1, L), 700.0)
                s = noise * (np.sin(np.pi * ts / 0.22) ** 2) * 0.07
            else:
                continue
            idx1 = min(n, idx0 + len(s))
            s = s[: idx1 - idx0]
            left[idx0:idx1] += s
            right[idx0:idx1] += s

    stereo = np.tanh(np.stack([left, right], axis=1))
    pcm = (np.clip(stereo, -0.98, 0.98) * 32767.0).astype(np.int16)
    os.makedirs(os.path.dirname(out_wav), exist_ok=True)
    with wave.open(out_wav, "wb") as wf:
        wf.setnchannels(2)
        wf.setsampwidth(2)
        wf.setframerate(SR)
        wf.writeframes(pcm.tobytes())
    print(f"Wrote ambient bed: {out_wav} ({duration_s:.2f}s)")

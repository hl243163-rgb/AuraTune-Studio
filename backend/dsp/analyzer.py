"""Real-time Pre/Post-EQ 4096-pt FFT RTA spectrum analyzer, 4x True Peak & K-weighted LUFS metering."""
from __future__ import annotations

import math
import threading
import time

import numpy as np
from scipy.signal import lfilter
from scipy.signal.windows import blackmanharris

# 128 logarithmic RTA frequency bins spanning 20 Hz to 20 kHz
RTA_FREQS = np.geomspace(20.0, 20000.0, 128, dtype=np.float64)
# Studio standard +4.5 dB/octave psychoacoustic display tilt centered at 1 kHz (like FabFilter Pro-Q 4)
RTA_TILT_DB = 4.5 * np.log2(np.clip(RTA_FREQS, 28.0, 16000.0) / 1000.0)
# Smooth 7-tap Gaussian kernel in log-frequency space for silky organic harmonic hills
_SMOOTH_X = np.arange(-3, 4, dtype=np.float64)
_SMOOTH_KERNEL = np.exp(-0.5 * (_SMOOTH_X / 1.45) ** 2)
_SMOOTH_KERNEL /= np.sum(_SMOOTH_KERNEL)


class SpectrumAndMeterAnalyzer:
    """Thread-safe real-time dual RTA (Pre/Post EQ), True Peak, RMS, LUFS, and Clipping meter."""

    def __init__(self, fs: float = 48000.0, fft_size: int = 8192) -> None:
        self.fs = float(fs)
        self.fft_size = int(fft_size)
        self._lock = threading.Lock()

        self._window = blackmanharris(self.fft_size, sym=False).astype(np.float64)
        self._win_norm = 2.0 / float(np.sum(self._window))

        self._pre_ring = np.zeros(self.fft_size, dtype=np.float64)
        self._post_ring = np.zeros(self.fft_size, dtype=np.float64)
        self._pre_rta = np.full(len(RTA_FREQS), -100.0, dtype=np.float64)
        self._post_rta = np.full(len(RTA_FREQS), -100.0, dtype=np.float64)
        self._peak_rta = np.full(len(RTA_FREQS), -100.0, dtype=np.float64)

        # Meter states
        self.peak_l_db = -100.0
        self.peak_r_db = -100.0
        self.true_peak_l_db = -100.0
        self.true_peak_r_db = -100.0
        self.peak_hold_l_db = -100.0
        self.peak_hold_r_db = -100.0
        self.rms_l_db = -100.0
        self.rms_r_db = -100.0
        self.lufs_momentary = -100.0
        self.clip_count = 0
        self.limiter_gr_db = 0.0

        self._build_bin_mapping()
        self._build_k_weight()
        self._lufs_energy_ring = np.zeros(32, dtype=np.float64)
        self._lufs_idx = 0
        self._last_feed_ts = 0.0

    def set_sample_rate(self, fs: float) -> None:
        with self._lock:
            self.fs = float(fs)
            self._build_bin_mapping()
            self._build_k_weight()

    def reset_peaks(self) -> None:
        with self._lock:
            self.peak_hold_l_db = -100.0
            self.peak_hold_r_db = -100.0
            self.clip_count = 0
            self._peak_rta.fill(-100.0)

    def _build_bin_mapping(self) -> None:
        """Precompute FFT frequencies & band slices for smooth staircase-free logarithmic RTA."""
        self._fft_freqs = np.fft.rfftfreq(self.fft_size, d=1.0 / self.fs)
        self._log_fft_freqs = np.log10(np.maximum(self._fft_freqs, 1.0))
        self._log_rta_freqs = np.log10(RTA_FREQS)
        edges = np.geomspace(18.5, 21000.0, len(RTA_FREQS) + 1)
        self._bin_slices: list[tuple[int, int]] = []
        max_idx = len(self._fft_freqs) - 1
        for i in range(len(RTA_FREQS)):
            lo = int(np.searchsorted(self._fft_freqs, edges[i], side="left"))
            hi = int(np.searchsorted(self._fft_freqs, edges[i + 1], side="right"))
            lo = max(1, min(lo, max_idx))
            hi = max(lo + 1, min(hi, max_idx + 1))
            self._bin_slices.append((lo, hi))

    def _build_k_weight(self) -> None:
        """Simplified ITU-R BS.1770 K-weighting high-pass (38 Hz) for momentary LUFS."""
        fc = 38.0
        w0 = 2.0 * math.pi * fc / self.fs
        cos_w0 = math.cos(w0)
        alpha = math.sin(w0) / (2.0 * 0.5)
        b0 = (1.0 + cos_w0) * 0.5
        b1 = -(1.0 + cos_w0)
        b2 = (1.0 + cos_w0) * 0.5
        a0 = 1.0 + alpha
        a1 = -2.0 * cos_w0
        a2 = 1.0 - alpha
        self._kw_b = np.array([b0 / a0, b1 / a0, b2 / a0], dtype=np.float64)
        self._kw_a = np.array([1.0, a1 / a0, a2 / a0], dtype=np.float64)
        self._kw_zi = np.zeros((2, 2), dtype=np.float64)

    @staticmethod
    def _estimate_true_peak_4x(ch: np.ndarray) -> float:
        """Fast 4x Catmull-Rom cubic inter-sample true-peak estimator."""
        if len(ch) < 4:
            return float(np.max(np.abs(ch))) if len(ch) else 0.0
        sample_peak = float(np.max(np.abs(ch)))
        # Only compute cubic sub-samples if signal is loud enough to matter (> -30 dBFS)
        if sample_peak < 0.03:
            return sample_peak
        p0 = ch[:-3]
        p1 = ch[1:-2]
        p2 = ch[2:-1]
        p3 = ch[3:]
        tp = sample_peak
        for t in (0.25, 0.5, 0.75):
            t2 = t * t
            t3 = t2 * t
            y = 0.5 * (
                (2.0 * p1)
                + (-p0 + p2) * t
                + (2.0 * p0 - 5.0 * p1 + 4.0 * p2 - p3) * t2
                + (-p0 + 3.0 * p1 - 3.0 * p2 + p3) * t3
            )
            m = float(np.max(np.abs(y)))
            if m > tp:
                tp = m
        return tp

    def _compute_log_rta(self, ring: np.ndarray) -> np.ndarray:
        spec = np.abs(np.fft.rfft(ring * self._window)) * self._win_norm
        spec_db = 20.0 * np.log10(np.maximum(spec, 1e-5))
        # Sub-bin log interpolation eliminates low-frequency staircase plateaus completely
        interp_db = np.interp(self._log_rta_freqs, self._log_fft_freqs[1:], spec_db[1:])

        out = np.empty(len(RTA_FREQS), dtype=np.float64)
        for i, (lo, hi) in enumerate(self._bin_slices):
            if hi - lo <= 2:
                out[i] = interp_db[i]
            else:
                seg = spec[lo:hi]
                val = float(np.sqrt(np.mean(seg * seg)))
                out[i] = 20.0 * math.log10(max(val, 1e-5))

        # Apply +4.5 dB/oct mastering tilt + gentle fractional-octave smoothing for silky liquid hills
        tilted = out + RTA_TILT_DB
        padded = np.pad(tilted, (3, 3), mode="edge")
        return np.convolve(padded, _SMOOTH_KERNEL, mode="valid")

    def feed(self, pre_block: np.ndarray, post_block: np.ndarray, limiter_gr_db: float = 0.0) -> None:
        """Feed stereo float64 pre-EQ and post-EQ audio blocks from audio callback."""
        n = post_block.shape[0]
        if n == 0:
            return

        pre_mono = 0.5 * (pre_block[:, 0] + pre_block[:, 1])
        post_mono = 0.5 * (post_block[:, 0] + post_block[:, 1])

        # Compute meters outside lock
        pk_l = float(np.max(np.abs(post_block[:, 0])))
        pk_r = float(np.max(np.abs(post_block[:, 1])))
        tp_l = self._estimate_true_peak_4x(post_block[:, 0])
        tp_r = self._estimate_true_peak_4x(post_block[:, 1])
        rms_l = float(np.sqrt(np.mean(post_block[:, 0] ** 2)))
        rms_r = float(np.sqrt(np.mean(post_block[:, 1] ** 2)))

        clips = int(np.sum(np.abs(post_block) >= 0.9995))

        kw, self._kw_zi = lfilter(self._kw_b, self._kw_a, post_block, axis=0, zi=self._kw_zi)
        block_energy = float(np.mean(kw[:, 0] ** 2 + kw[:, 1] ** 2))

        with self._lock:
            self._last_feed_ts = time.monotonic()
            if n >= self.fft_size:
                self._pre_ring[:] = pre_mono[-self.fft_size :]
                self._post_ring[:] = post_mono[-self.fft_size :]
            else:
                self._pre_ring[:-n] = self._pre_ring[n:]
                self._pre_ring[-n:] = pre_mono
                self._post_ring[:-n] = self._post_ring[n:]
                self._post_ring[-n:] = post_mono

            pk_l_db = 20.0 * math.log10(max(pk_l, 1e-5))
            pk_r_db = 20.0 * math.log10(max(pk_r, 1e-5))
            tp_l_db = 20.0 * math.log10(max(tp_l, 1e-5))
            tp_r_db = 20.0 * math.log10(max(tp_r, 1e-5))
            rms_l_db = 20.0 * math.log10(max(rms_l, 1e-5))
            rms_r_db = 20.0 * math.log10(max(rms_r, 1e-5))

            # Smooth meter decay
            self.peak_l_db = max(pk_l_db, self.peak_l_db - 1.8)
            self.peak_r_db = max(pk_r_db, self.peak_r_db - 1.8)
            self.true_peak_l_db = max(tp_l_db, self.true_peak_l_db - 1.8)
            self.true_peak_r_db = max(tp_r_db, self.true_peak_r_db - 1.8)
            self.peak_hold_l_db = max(self.peak_hold_l_db - 0.12, tp_l_db)
            self.peak_hold_r_db = max(self.peak_hold_r_db - 0.12, tp_r_db)
            self.rms_l_db = 0.72 * self.rms_l_db + 0.28 * rms_l_db
            self.rms_r_db = 0.72 * self.rms_r_db + 0.28 * rms_r_db
            self.clip_count += clips
            self.limiter_gr_db = limiter_gr_db

            self._lufs_energy_ring[self._lufs_idx] = block_energy
            self._lufs_idx = (self._lufs_idx + 1) % len(self._lufs_energy_ring)
            mean_e = float(np.mean(self._lufs_energy_ring))
            self.lufs_momentary = -0.691 + 10.0 * math.log10(max(mean_e, 1e-10))

    def snapshot(self) -> dict:
        """Compute RTA spectrum & return full telemetry payload for WebSocket push (~30Hz)."""
        now = time.monotonic()
        with self._lock:
            idle = (now - self._last_feed_ts) > 0.16
            if idle:
                # Smooth ballistic decay when passive WASAPI Loopback pauses during silence
                self._pre_ring.fill(0.0)
                self._post_ring.fill(0.0)
                self.peak_l_db = max(-100.0, self.peak_l_db - 2.6)
                self.peak_r_db = max(-100.0, self.peak_r_db - 2.6)
                self.true_peak_l_db = max(-100.0, self.true_peak_l_db - 2.6)
                self.true_peak_r_db = max(-100.0, self.true_peak_r_db - 2.6)
                self.peak_hold_l_db = max(-100.0, self.peak_hold_l_db - 0.35)
                self.peak_hold_r_db = max(-100.0, self.peak_hold_r_db - 0.35)
                self.rms_l_db = max(-100.0, self.rms_l_db - 2.8)
                self.rms_r_db = max(-100.0, self.rms_r_db - 2.8)
                self.lufs_momentary = max(-100.0, self.lufs_momentary - 1.5)
                self.limiter_gr_db = 0.0

            pre_ring = self._pre_ring.copy()
            post_ring = self._post_ring.copy()
            metrics = {
                "peak_l_db": round(self.peak_l_db, 1),
                "peak_r_db": round(self.peak_r_db, 1),
                "true_peak_l_db": round(self.true_peak_l_db, 1),
                "true_peak_r_db": round(self.true_peak_r_db, 1),
                "peak_hold_l_db": round(self.peak_hold_l_db, 1),
                "peak_hold_r_db": round(self.peak_hold_r_db, 1),
                "rms_l_db": round(self.rms_l_db, 1),
                "rms_r_db": round(self.rms_r_db, 1),
                "lufs": round(max(self.lufs_momentary, -70.0), 1),
                "clip_count": self.clip_count,
                "limiter_gr_db": round(self.limiter_gr_db, 2),
                "headroom_db": round(max(0.0, -max(self.peak_hold_l_db, self.peak_hold_r_db)), 1),
            }

        pre_raw = self._compute_log_rta(pre_ring)
        post_raw = self._compute_log_rta(post_ring)

        # Silky mastering ballistics (responsive attack, liquid-smooth release)
        self._pre_rta = np.where(pre_raw > self._pre_rta, 0.44 * pre_raw + 0.56 * self._pre_rta, 0.16 * pre_raw + 0.84 * self._pre_rta)
        self._post_rta = np.where(post_raw > self._post_rta, 0.44 * post_raw + 0.56 * self._post_rta, 0.16 * post_raw + 0.84 * self._post_rta)
        self._peak_rta = np.maximum(self._peak_rta - 0.24, self._post_rta)

        return {
            "freqs": np.round(RTA_FREQS, 1).tolist(),
            "pre_rta": np.round(self._pre_rta, 1).tolist(),
            "post_rta": np.round(self._post_rta, 1).tolist(),
            "peak_rta": np.round(self._peak_rta, 1).tolist(),
            "meters": metrics,
        }

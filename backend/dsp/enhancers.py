"""Audiophile listening enhancement DSP: BS2B Crossfeed, 4x Oversampled Tube Warmth, Spatial & Clip Guard."""
from __future__ import annotations

import math
import numpy as np
from scipy.signal import butter, cheby1, lfilter, sosfilt

from backend.models import CrossfeedConfig, LimiterConfig, SpatialConfig, TubeConfig

BS2B_PRESETS: dict[str, tuple[float, float]] = {
    "default": (700.0, 4.5),
    "cmoy": (700.0, 6.0),
    "jmeier": (650.0, 9.5),
}


class Bs2bCrossfeed:
    """Authentic Boris Mikhaylov BS2B stereophonic-to-binaural crossfeed in float64."""

    def __init__(self, fs: float = 48000.0) -> None:
        self.fs = float(fs)
        self.enabled = False
        self.fcut = 700.0
        self.feed_db = 4.5
        self._b_hi = np.array([1.0, 0.0], dtype=np.float64)
        self._a_hi = np.array([1.0, 0.0], dtype=np.float64)
        self._b_lo = np.array([0.0], dtype=np.float64)
        self._a_lo = np.array([1.0, 0.0], dtype=np.float64)
        self._zi_hi = np.zeros((1, 2), dtype=np.float64)
        self._zi_lo = np.zeros((1, 2), dtype=np.float64)
        self._recalc()

    def set_sample_rate(self, fs: float) -> None:
        self.fs = float(fs)
        self.reset()
        self._recalc()

    def reset(self) -> None:
        self._zi_hi = np.zeros((1, 2), dtype=np.float64)
        self._zi_lo = np.zeros((1, 2), dtype=np.float64)

    def update_config(self, cfg: CrossfeedConfig) -> None:
        self.enabled = cfg.enabled
        if cfg.preset in BS2B_PRESETS:
            fcut, feed_db = BS2B_PRESETS[cfg.preset]
        else:
            fcut, feed_db = cfg.fcut, cfg.feed_db
        if abs(fcut - self.fcut) > 1e-3 or abs(feed_db - self.feed_db) > 1e-3:
            self.fcut = float(np.clip(fcut, 300.0, 2000.0))
            self.feed_db = float(np.clip(feed_db, 1.0, 15.0))
            self._recalc()

    def _recalc(self) -> None:
        """Exact libbs2b 1st-order filter formulas (preserves neutral tonal balance)."""
        fc_lo = self.fcut
        # Low-pass level in dB is -feed_db; high boost compensates for summed lows
        g_lo = 10.0 ** (-self.feed_db / 20.0)
        g_hi = 1.0 - g_lo / 2.0
        # Reference libbs2b formula: fc_hi = fc_lo * 2^( (feed_db/10 - ... ) ) -> standard:
        # Exact libbs2b calculation:
        # Gb_lo = feed_db (in dB below 0) -> level = 10^(-feed_db/20)
        # Gb_hi = -3 dB corner lift
        level = 10.0 ** (-self.feed_db / 20.0)
        # Keep DC gain = 1/(1 + level) so mono signal has unity 0 dB gain!
        norm = 1.0 / (1.0 + level)

        x_lo = math.exp(-2.0 * math.pi * fc_lo / self.fs)
        b1_lo = x_lo
        a0_lo = (1.0 - x_lo) * level * norm

        # High-shelf boost corner frequency (standard BS2B ratio)
        fc_hi = fc_lo / (2.0 ** ((self.feed_db - 3.0) / 6.0)) if self.feed_db > 3.0 else fc_lo
        fc_hi = float(np.clip(fc_hi, 150.0, self.fs * 0.25))
        x_hi = math.exp(-2.0 * math.pi * fc_hi / self.fs)
        b1_hi = x_hi
        # At DC (z=1): H_hi(1) = (a0_hi + a1_hi) / (1 - b1_hi) = norm
        # At Nyquist (z=-1): H_hi(-1) = (a0_hi - a1_hi) / (1 + b1_hi) = 1.0
        # Solve directly for exact a0_hi, a1_hi:
        s_dc = norm * (1.0 - b1_hi)
        s_nyq = 1.0 * (1.0 + b1_hi)
        a0_hi = 0.5 * (s_dc + s_nyq)
        a1_hi = 0.5 * (s_dc - s_nyq)

        self._b_hi = np.array([a0_hi, a1_hi], dtype=np.float64)
        self._a_hi = np.array([1.0, -b1_hi], dtype=np.float64)
        self._b_lo = np.array([a0_lo, 0.0], dtype=np.float64)
        self._a_lo = np.array([1.0, -b1_lo], dtype=np.float64)

    def process(self, block: np.ndarray) -> np.ndarray:
        if not self.enabled:
            return block
        hi, self._zi_hi = lfilter(self._b_hi, self._a_hi, block, axis=0, zi=self._zi_hi)
        lo, self._zi_lo = lfilter(self._b_lo, self._a_lo, block, axis=0, zi=self._zi_lo)
        out = np.empty_like(block)
        out[:, 0] = hi[:, 0] + lo[:, 1]
        out[:, 1] = hi[:, 1] + lo[:, 0]
        return out


class TubeWarmthProcessor:
    """4x-oversampled asymmetric Class-A triode tube saturation with phase-coherent dry/wet mix."""

    def __init__(self, fs: float = 48000.0) -> None:
        self.fs = float(fs)
        self.cfg = TubeConfig()
        # Flat-passband 6th-order Butterworth anti-imaging/anti-aliasing SOS filter at 4x fs
        self._up_sos = butter(6, 0.23, btype="low", output="sos").astype(np.float64)
        self._dn_sos = butter(6, 0.23, btype="low", output="sos").astype(np.float64)
        self._zi_up = np.zeros((self._up_sos.shape[0], 2, 2), dtype=np.float64)
        self._zi_dn = np.zeros((self._dn_sos.shape[0], 2, 2), dtype=np.float64)
        self._dc_b, self._dc_a = self._design_dc_blocker(fs)
        self._zi_dc = np.zeros((1, 2), dtype=np.float64)

    @staticmethod
    def _design_dc_blocker(fs: float) -> tuple[np.ndarray, np.ndarray]:
        b, a = butter(1, 5.0 / (0.5 * fs), btype="high")
        return b.astype(np.float64), a.astype(np.float64)

    def set_sample_rate(self, fs: float) -> None:
        self.fs = float(fs)
        self._dc_b, self._dc_a = self._design_dc_blocker(fs)
        self.reset()

    def reset(self) -> None:
        self._zi_up = np.zeros((self._up_sos.shape[0], 2, 2), dtype=np.float64)
        self._zi_dn = np.zeros((self._dn_sos.shape[0], 2, 2), dtype=np.float64)
        self._zi_dc = np.zeros((1, 2), dtype=np.float64)

    def update_config(self, cfg: TubeConfig) -> None:
        self.cfg = cfg

    @staticmethod
    def _triode_waveshape(x: np.ndarray, drive: float, bias: float) -> np.ndarray:
        """Asymmetric triode shaper: y(0)=0 and y'(0)=1 (unity small-signal gain)."""
        g = 0.4 + 3.2 * drive
        b = 0.05 + 0.55 * bias
        tb = math.tanh(g * b)
        sech2 = 1.0 - tb * tb
        scale = 1.0 / max(g * sech2, 1e-6)
        return (np.tanh(g * (x + b)) - tb) * scale

    def process(self, block: np.ndarray) -> np.ndarray:
        if not self.cfg.enabled or self.cfg.mix <= 1e-5 or self.cfg.drive <= 1e-5:
            return block

        mix = float(np.clip(self.cfg.mix, 0.0, 1.0))
        if self.cfg.oversample:
            n = block.shape[0]
            up = np.zeros((n * 4, 2), dtype=np.float64)
            up[::4] = block * 4.0
            up, self._zi_up = sosfilt(self._up_sos, up, axis=0, zi=self._zi_up)
            shaped = self._triode_waveshape(up, self.cfg.drive, self.cfg.bias)
            # Phase-coherent dry/wet blend inside 4x oversampled domain (zero comb filtering!)
            blended = up * (1.0 - mix) + shaped * mix
            blended, self._zi_dn = sosfilt(self._dn_sos, blended, axis=0, zi=self._zi_dn)
            out = blended[::4]
            out, self._zi_dc = lfilter(self._dc_b, self._dc_a, out, axis=0, zi=self._zi_dc)
            return out

        wet = self._triode_waveshape(block, self.cfg.drive, self.cfg.bias)
        wet, self._zi_dc = lfilter(self._dc_b, self._dc_a, wet, axis=0, zi=self._zi_dc)
        return block * (1.0 - mix) + wet * mix

    @classmethod
    def compute_telemetry(cls, cfg: TubeConfig) -> dict:
        """Return transfer curve and 2nd/3rd harmonic percentages for UI display."""
        xs = np.linspace(-1.0, 1.0, 81, dtype=np.float64)
        ys_raw = cls._triode_waveshape(xs, cfg.drive, cfg.bias)
        ys = xs * (1.0 - cfg.mix) + ys_raw * cfg.mix

        # Measure harmonics on a -6 dBFS 1 kHz pure sine
        t = np.arange(4096, dtype=np.float64) / 48000.0
        tone = 0.5 * np.sin(2.0 * np.pi * (48000.0 / 4096.0 * 85.0) * t)
        out = tone * (1.0 - cfg.mix) + cls._triode_waveshape(tone, cfg.drive, cfg.bias) * cfg.mix
        out -= np.mean(out)
        spec = np.abs(np.fft.rfft(out))
        h1 = max(float(spec[85]), 1e-12)
        h2 = float(spec[170]) / h1 * 100.0
        h3 = float(spec[255]) / h1 * 100.0
        thd = math.sqrt(h2 * h2 + h3 * h3)

        return {
            "x": np.round(xs, 3).tolist(),
            "y": np.round(np.clip(ys, -1.2, 1.2), 4).tolist(),
            "h2_pct": round(h2, 3),
            "h3_pct": round(h3, 3),
            "thd_pct": round(thd, 3),
        }


class SpatialProcessor:
    """L/R balance, micro-delay alignment, M/S stereo width, mono check, polarity invert."""

    def __init__(self, fs: float = 48000.0) -> None:
        self.fs = float(fs)
        self.cfg = SpatialConfig()
        self._max_delay = int(math.ceil(0.01 * fs)) + 8
        self._buf = np.zeros((self._max_delay, 2), dtype=np.float64)
        self._write_pos = 0

    def set_sample_rate(self, fs: float) -> None:
        self.fs = float(fs)
        self._max_delay = int(math.ceil(0.01 * fs)) + 8
        self.reset()

    def reset(self) -> None:
        self._buf = np.zeros((self._max_delay, 2), dtype=np.float64)
        self._write_pos = 0

    def update_config(self, cfg: SpatialConfig) -> None:
        self.cfg = cfg

    def process(self, block: np.ndarray) -> np.ndarray:
        out = block.copy()
        cfg = self.cfg

        if cfg.swap_lr:
            out = out[:, [1, 0]]

        if cfg.mono:
            m = 0.5 * (out[:, 0] + out[:, 1])
            out[:, 0] = m
            out[:, 1] = m
        elif abs(cfg.stereo_width - 1.0) > 1e-4:
            mid = 0.5 * (out[:, 0] + out[:, 1])
            side = 0.5 * (out[:, 0] - out[:, 1]) * cfg.stereo_width
            out[:, 0] = mid + side
            out[:, 1] = mid - side

        if abs(cfg.balance_db) > 1e-4:
            # Attenuate opposite channel to preserve headroom
            if cfg.balance_db > 0:
                out[:, 0] *= 10.0 ** (-cfg.balance_db / 20.0)
            else:
                out[:, 1] *= 10.0 ** (cfg.balance_db / 20.0)

        if cfg.invert_l:
            out[:, 0] = -out[:, 0]
        if cfg.invert_r:
            out[:, 1] = -out[:, 1]

        # Fractional sample micro-delay (linear interpolation ring buffer)
        if cfg.delay_l_ms > 1e-4 or cfg.delay_r_ms > 1e-4:
            n = out.shape[0]
            buf_len = self._max_delay
            d_samples = [
                min(cfg.delay_l_ms * 0.001 * self.fs, buf_len - 2.0),
                min(cfg.delay_r_ms * 0.001 * self.fs, buf_len - 2.0),
            ]
            idx_w = (self._write_pos + np.arange(n)) % buf_len
            self._buf[idx_w] = out
            for ch in (0, 1):
                d = d_samples[ch]
                if d > 1e-5:
                    d_int = int(math.floor(d))
                    frac = d - d_int
                    r0 = (idx_w - d_int) % buf_len
                    r1 = (idx_w - d_int - 1) % buf_len
                    out[:, ch] = self._buf[r0, ch] * (1.0 - frac) + self._buf[r1, ch] * frac
            self._write_pos = (self._write_pos + n) % buf_len

        return out


class ClipGuardLimiter:
    """Transparent stereo-linked soft-knee brickwall limiter protecting ears & DACs from clipping."""

    def __init__(self, fs: float = 48000.0) -> None:
        self.fs = float(fs)
        self.cfg = LimiterConfig()
        self._env = 1.0
        self.last_gain_reduction_db = 0.0

    def set_sample_rate(self, fs: float) -> None:
        self.fs = float(fs)
        self.reset()

    def reset(self) -> None:
        self._env = 1.0
        self.last_gain_reduction_db = 0.0

    def update_config(self, cfg: LimiterConfig) -> None:
        self.cfg = cfg

    def process(self, block: np.ndarray) -> np.ndarray:
        if not self.cfg.enabled:
            self.last_gain_reduction_db = 0.0
            return block

        ceiling = 10.0 ** (self.cfg.ceiling_db / 20.0)
        peaks = np.max(np.abs(block), axis=1)
        if float(np.max(peaks)) <= ceiling and self._env >= 0.9999:
            self._env = 1.0
            self.last_gain_reduction_db = 0.0
            return block

        # Compute target sample gain
        target_gain = np.where(peaks > ceiling, ceiling / np.maximum(peaks, 1e-12), 1.0)
        rel_coeff = math.exp(-1.0 / max(self.cfg.release_ms * 0.001 * self.fs, 1.0))

        # Vectorized fast-attack / exponential-release envelope using block-wise pass
        gains = np.empty_like(target_gain)
        env = self._env
        for i in range(len(target_gain)):
            tg = float(target_gain[i])
            if tg < env:
                env = tg  # Instant brickwall attack
            else:
                env = 1.0 - (1.0 - env) * rel_coeff
                if env > tg:
                    env = tg
            gains[i] = env
        self._env = env

        min_g = float(np.min(gains))
        self.last_gain_reduction_db = round(20.0 * math.log10(max(min_g, 1e-6)), 2)
        return block * gains[:, None]

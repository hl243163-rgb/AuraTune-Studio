"""64-bit double-precision RBJ parametric biquad filters & frequency response analyzer."""
from __future__ import annotations

import math
from typing import Sequence

import numpy as np
from scipy.signal import sosfilt

from backend.models import FilterType, PeqBand, PeqConfig

# Canonical 320-point logarithmic display/calculation grid (20 Hz to 20 kHz)
LOG_FREQ_GRID = np.geomspace(20.0, 20000.0, 320, dtype=np.float64)


def design_biquad_sos(
    filter_type: FilterType,
    freq: float,
    gain_db: float,
    q: float,
    fs: float,
) -> np.ndarray:
    """Compute a normalized float64 second-order section [b0, b1, b2, 1.0, a1, a2]."""
    nyquist = 0.5 * fs
    fc = float(np.clip(freq, 10.0, nyquist * 0.96))
    qv = float(np.clip(q, 0.1, 25.0))
    gdb = float(np.clip(gain_db, -24.0, 24.0))

    # Identity bypass if gain is effectively zero for gain-based filters
    if filter_type in ("PK", "LSQ", "HSQ") and abs(gdb) < 1e-6:
        return np.array([1.0, 0.0, 0.0, 1.0, 0.0, 0.0], dtype=np.float64)

    w0 = 2.0 * math.pi * fc / fs
    cos_w0 = math.cos(w0)
    sin_w0 = math.sin(w0)
    alpha = sin_w0 / (2.0 * qv)
    a_lin = 10.0 ** (gdb / 40.0)

    if filter_type == "PK":
        b0 = 1.0 + alpha * a_lin
        b1 = -2.0 * cos_w0
        b2 = 1.0 - alpha * a_lin
        a0 = 1.0 + alpha / a_lin
        a1 = -2.0 * cos_w0
        a2 = 1.0 - alpha / a_lin
    elif filter_type == "LSQ":
        two_sqrt_a_alpha = 2.0 * math.sqrt(a_lin) * alpha
        b0 = a_lin * ((a_lin + 1.0) - (a_lin - 1.0) * cos_w0 + two_sqrt_a_alpha)
        b1 = 2.0 * a_lin * ((a_lin - 1.0) - (a_lin + 1.0) * cos_w0)
        b2 = a_lin * ((a_lin + 1.0) - (a_lin - 1.0) * cos_w0 - two_sqrt_a_alpha)
        a0 = (a_lin + 1.0) + (a_lin - 1.0) * cos_w0 + two_sqrt_a_alpha
        a1 = -2.0 * ((a_lin - 1.0) + (a_lin + 1.0) * cos_w0)
        a2 = (a_lin + 1.0) + (a_lin - 1.0) * cos_w0 - two_sqrt_a_alpha
    elif filter_type == "HSQ":
        two_sqrt_a_alpha = 2.0 * math.sqrt(a_lin) * alpha
        b0 = a_lin * ((a_lin + 1.0) + (a_lin - 1.0) * cos_w0 + two_sqrt_a_alpha)
        b1 = -2.0 * a_lin * ((a_lin - 1.0) + (a_lin + 1.0) * cos_w0)
        b2 = a_lin * ((a_lin + 1.0) + (a_lin - 1.0) * cos_w0 - two_sqrt_a_alpha)
        a0 = (a_lin + 1.0) - (a_lin - 1.0) * cos_w0 + two_sqrt_a_alpha
        a1 = 2.0 * ((a_lin - 1.0) - (a_lin + 1.0) * cos_w0)
        a2 = (a_lin + 1.0) - (a_lin - 1.0) * cos_w0 - two_sqrt_a_alpha
    elif filter_type == "LPQ":
        b0 = (1.0 - cos_w0) * 0.5
        b1 = 1.0 - cos_w0
        b2 = (1.0 - cos_w0) * 0.5
        a0 = 1.0 + alpha
        a1 = -2.0 * cos_w0
        a2 = 1.0 - alpha
    elif filter_type == "HPQ":
        b0 = (1.0 + cos_w0) * 0.5
        b1 = -(1.0 + cos_w0)
        b2 = (1.0 + cos_w0) * 0.5
        a0 = 1.0 + alpha
        a1 = -2.0 * cos_w0
        a2 = 1.0 - alpha
    elif filter_type == "NO":
        b0 = 1.0
        b1 = -2.0 * cos_w0
        b2 = 1.0
        a0 = 1.0 + alpha
        a1 = -2.0 * cos_w0
        a2 = 1.0 - alpha
    elif filter_type == "BP":
        b0 = alpha
        b1 = 0.0
        b2 = -alpha
        a0 = 1.0 + alpha
        a1 = -2.0 * cos_w0
        a2 = 1.0 - alpha
    elif filter_type == "AP":
        b0 = 1.0 - alpha
        b1 = -2.0 * cos_w0
        b2 = 1.0 + alpha
        a0 = 1.0 + alpha
        a1 = -2.0 * cos_w0
        a2 = 1.0 - alpha
    else:
        return np.array([1.0, 0.0, 0.0, 1.0, 0.0, 0.0], dtype=np.float64)

    inv_a0 = 1.0 / a0
    return np.array(
        [b0 * inv_a0, b1 * inv_a0, b2 * inv_a0, 1.0, a1 * inv_a0, a2 * inv_a0],
        dtype=np.float64,
    )


def eval_sos_complex(sos_row: np.ndarray, freqs: np.ndarray, fs: float) -> np.ndarray:
    """Evaluate exact complex H(e^{jw}) of a single biquad SOS section."""
    w = 2.0 * np.pi * freqs / fs
    z_inv1 = np.exp(-1j * w)
    z_inv2 = z_inv1 * z_inv1
    num = sos_row[0] + sos_row[1] * z_inv1 + sos_row[2] * z_inv2
    den = sos_row[3] + sos_row[4] * z_inv1 + sos_row[5] * z_inv2
    return num / np.where(np.abs(den) < 1e-18, 1e-18, den)


def get_active_bands(bands: Sequence[PeqBand]) -> list[PeqBand]:
    """Return bands active in the signal path (respecting Solo mode)."""
    solo_bands = [b for b in bands if b.solo and b.enabled]
    if solo_bands:
        return solo_bands
    return [b for b in bands if b.enabled]


def compute_peq_response(
    peq: PeqConfig,
    fs: float = 48000.0,
    freqs: np.ndarray | None = None,
) -> dict:
    """Compute per-band magnitude, combined magnitude, phase (deg), and recommended preamp."""
    fgrid = LOG_FREQ_GRID if freqs is None else np.asarray(freqs, dtype=np.float64)
    active = get_active_bands(peq.bands) if peq.enabled else []
    active_ids = {b.id for b in active}

    h_total = np.ones(len(fgrid), dtype=np.complex128)
    band_curves: dict[str, list[float]] = {}

    for band in peq.bands:
        sos_row = design_biquad_sos(band.filter_type, band.freq, band.gain, band.q, fs)
        h_band = eval_sos_complex(sos_row, fgrid, fs)
        mag_band_db = 20.0 * np.log10(np.maximum(np.abs(h_band), 1e-12))
        band_curves[band.id] = np.round(mag_band_db, 3).tolist()
        if band.id in active_ids:
            h_total *= h_band

    raw_mag_db = 20.0 * np.log10(np.maximum(np.abs(h_total), 1e-12))
    max_boost_db = float(np.max(raw_mag_db)) if len(raw_mag_db) else 0.0

    if peq.enabled and peq.auto_preamp:
        effective_preamp_db = min(0.0, -(max_boost_db + peq.auto_preamp_margin_db)) if max_boost_db > 0.0 else 0.0
    elif peq.enabled:
        effective_preamp_db = float(peq.preamp_db)
    else:
        effective_preamp_db = 0.0

    total_mag_db = raw_mag_db + effective_preamp_db
    phase_deg = np.degrees(np.angle(h_total))

    return {
        "freqs": np.round(fgrid, 2).tolist(),
        "total_mag_db": np.round(total_mag_db, 3).tolist(),
        "raw_mag_db": np.round(raw_mag_db, 3).tolist(),
        "phase_deg": np.round(phase_deg, 2).tolist(),
        "band_curves": band_curves,
        "max_boost_db": round(max_boost_db, 2),
        "effective_preamp_db": round(effective_preamp_db, 2),
    }


class ParametricEqProcessor:
    """Real-time 64-bit SOS cascade parametric equalizer with click-free crossfading."""

    def __init__(self, fs: float = 48000.0) -> None:
        self.fs = float(fs)
        self._sos: np.ndarray | None = None
        self._zi: np.ndarray | None = None
        self._gain_lin: float = 1.0
        self._enabled: bool = True

        # Previous filter bank kept for 1-block smooth crossfade on parameter updates
        self._prev_sos: np.ndarray | None = None
        self._prev_zi: np.ndarray | None = None
        self._prev_gain_lin: float = 1.0
        self._prev_enabled: bool = True
        self._need_xfade: bool = False

    def set_sample_rate(self, fs: float, peq: PeqConfig) -> None:
        self.fs = float(fs)
        self._zi = None
        self._prev_sos = None
        self._need_xfade = False
        self.update_config(peq, smooth=False)

    def reset(self) -> None:
        if self._sos is not None:
            self._zi = np.zeros((self._sos.shape[0], 2, 2), dtype=np.float64)
        self._prev_sos = None
        self._prev_zi = None
        self._need_xfade = False

    def update_config(self, peq: PeqConfig, smooth: bool = True) -> float:
        """Rebuild float64 SOS matrix and return effective preamp dB."""
        resp = compute_peq_response(peq, self.fs)
        eff_preamp_db = resp["effective_preamp_db"]
        new_gain_lin = 10.0 ** (eff_preamp_db / 20.0)

        active = get_active_bands(peq.bands) if peq.enabled else []
        rows: list[np.ndarray] = []
        for b in active:
            row = design_biquad_sos(b.filter_type, b.freq, b.gain, b.q, self.fs)
            # Skip identity rows for efficiency
            if not (abs(row[0] - 1.0) < 1e-12 and abs(row[1]) < 1e-12 and abs(row[2]) < 1e-12 and abs(row[4]) < 1e-12 and abs(row[5]) < 1e-12):
                rows.append(row)

        new_sos = np.vstack(rows).astype(np.float64) if rows else None

        if smooth:
            # Snapshot old state for click-free 1-block cosine crossfade
            self._prev_sos = self._sos
            self._prev_zi = self._zi.copy() if self._zi is not None else None
            self._prev_gain_lin = self._gain_lin
            self._prev_enabled = self._enabled
            self._need_xfade = True

        # Preserve state if band count matches and smooth is off, else start clean
        if new_sos is not None:
            if not smooth and self._sos is not None and self._sos.shape[0] == new_sos.shape[0] and self._zi is not None:
                pass
            else:
                self._zi = np.zeros((new_sos.shape[0], 2, 2), dtype=np.float64)
        else:
            self._zi = None

        self._sos = new_sos
        self._gain_lin = new_gain_lin
        self._enabled = peq.enabled
        return eff_preamp_db

    def _run_bank(
        self,
        block: np.ndarray,
        sos: np.ndarray | None,
        zi: np.ndarray | None,
        gain_lin: float,
        enabled: bool,
    ) -> tuple[np.ndarray, np.ndarray | None]:
        if not enabled:
            return block, zi
        out = block * gain_lin
        if sos is not None and len(sos) > 0:
            if zi is None or zi.shape[0] != sos.shape[0]:
                zi = np.zeros((sos.shape[0], 2, 2), dtype=np.float64)
            # sosfilt expects (n_sections, 2, channels) when axis=0 on (frames, channels)
            out, new_zi = sosfilt(sos, out, axis=0, zi=zi)
            return out, new_zi
        return out, zi

    def process(self, block: np.ndarray) -> np.ndarray:
        """Process a stereo float64 block of shape (frames, 2)."""
        new_out, self._zi = self._run_bank(block, self._sos, self._zi, self._gain_lin, self._enabled)

        if self._need_xfade:
            old_out, _ = self._run_bank(
                block, self._prev_sos, self._prev_zi, self._prev_gain_lin, self._prev_enabled
            )
            n = block.shape[0]
            t = np.linspace(0.0, math.pi, n, dtype=np.float64)
            fade_in = (0.5 * (1.0 - np.cos(t)))[:, None]
            new_out = old_out * (1.0 - fade_in) + new_out * fade_in
            self._prev_sos = None
            self._prev_zi = None
            self._need_xfade = False

        return new_out

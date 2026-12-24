"""Mathematical AutoEQ Parametric EQ Optimizer using Trust-Region Reflective Nonlinear Least Squares."""
from __future__ import annotations

import math
import numpy as np
from scipy.optimize import least_squares

from backend.dsp.biquad import LOG_FREQ_GRID, compute_peq_response, design_biquad_sos, eval_sos_complex
from backend.models import FilterType, PeqBand, PeqConfig


def smooth_fr_octave(curve_db: np.ndarray, freqs: np.ndarray, oct_width: float) -> np.ndarray:
    """Apply Gaussian smoothing in log2-frequency space (fractional octave bandwidth)."""
    if oct_width <= 1e-4:
        return curve_db.copy()
    log2_f = np.log2(freqs)
    sigma = oct_width * 0.5
    diff = log2_f[:, None] - log2_f[None, :]
    w = np.exp(-0.5 * (diff / sigma) ** 2)
    w /= np.sum(w, axis=1, keepdims=True)
    return w @ curve_db


def _seed_band_freqs(error_db: np.ndarray, freqs: np.ndarray, num_bands: int) -> list[tuple[FilterType, float, float, float]]:
    """Smart initialization: Low Shelf + High Shelf + Peaking bands seeded at major error extrema."""
    # Always reserve 1 LSQ + 1 HSQ when num_bands >= 5
    seeds: list[tuple[FilterType, float, float, float]] = []
    if num_bands >= 5:
        bass_mask = freqs <= 120.0
        bass_err = float(np.mean(error_db[bass_mask]))
        seeds.append(("LSQ", 105.0, float(np.clip(bass_err, -9.0, 9.0)), 0.71))

        treble_mask = freqs >= 9000.0
        treble_err = float(np.mean(error_db[treble_mask]))
        seeds.append(("HSQ", 10000.0, float(np.clip(treble_err, -9.0, 9.0)), 0.71))
        pk_count = num_bands - 2
    else:
        pk_count = num_bands

    # Pick well-separated log-frequency anchor points biased toward large spectral errors
    work = np.abs(error_db).copy()
    # Restrict peaking seeds mostly to 35 Hz .. 11500 Hz
    work[(freqs < 35.0) | (freqs > 11500.0)] *= 0.25

    chosen_freqs: list[float] = []
    for _ in range(pk_count):
        idx = int(np.argmax(work))
        fc = float(freqs[idx])
        gain = float(np.clip(error_db[idx] * 0.65, -8.0, 8.0))
        q = 1.6 if fc < 4000.0 else 2.5
        chosen_freqs.append(fc)
        seeds.append(("PK", fc, gain, q))
        # Suppress neighborhood (0.35 octaves) so bands distribute cleanly across spectrum
        log_dist = np.abs(np.log2(freqs / fc))
        work *= 1.0 - np.exp(-0.5 * (log_dist / 0.32) ** 2)

    seeds.sort(key=lambda s: s[1])
    return seeds


def optimize_autoeq(
    measured_db: np.ndarray,
    target_db: np.ndarray,
    fs: float = 48000.0,
    num_bands: int = 10,
    max_gain_db: float = 9.0,
    smooth_oct: float = 0.16,
) -> dict:
    """
    Solve optimal parametric EQ bands minimizing psychoacoustic weighted RMSE between
    (measured_FR + PEQ) and target_FR across 20 Hz - 16 kHz.
    """
    freqs = LOG_FREQ_GRID
    meas_smooth = smooth_fr_octave(measured_db, freqs, smooth_oct)
    error_db = target_db - meas_smooth

    # Psychoacoustic weights: focus tightly on 25 Hz - 8 kHz; gentle weight above 8 kHz to avoid rig artifacts
    weights = np.ones_like(freqs)
    weights[freqs < 28.0] = 0.55
    weights[(freqs >= 8000.0) & (freqs < 12000.0)] = 0.50
    weights[freqs >= 12000.0] = 0.20

    # Downsample optimization grid to 120 log points for sub-300ms convergence
    opt_idx = np.linspace(0, len(freqs) - 1, 120).astype(int)
    opt_f = freqs[opt_idx]
    opt_err = error_db[opt_idx]
    opt_w = weights[opt_idx]

    seeds = _seed_band_freqs(error_db, freqs, num_bands)
    ftypes = [s[0] for s in seeds]

    # Pack parameters: [log10(fc), gain_db, log10(q)] per band + global offset
    x0_list: list[float] = []
    lb_list: list[float] = []
    ub_list: list[float] = []

    for ft, fc, g, q in seeds:
        if ft == "LSQ":
            x0_list.extend([math.log10(fc), g, math.log10(q)])
            lb_list.extend([math.log10(45.0), -max_gain_db, math.log10(0.5)])
            ub_list.extend([math.log10(220.0), max_gain_db, math.log10(1.2)])
        elif ft == "HSQ":
            x0_list.extend([math.log10(fc), g, math.log10(q)])
            lb_list.extend([math.log10(5000.0), -max_gain_db, math.log10(0.5)])
            ub_list.extend([math.log10(15000.0), max_gain_db, math.log10(1.2)])
        else:
            x0_list.extend([math.log10(fc), g, math.log10(q)])
            lb_list.extend([math.log10(25.0), -max_gain_db, math.log10(0.5)])
            ub_list.extend([math.log10(14000.0), max_gain_db, math.log10(6.5)])

    # Add free overall level offset parameter (so optimizer aligns shape without wasting a band on DC shift)
    x0_list.append(0.0)
    lb_list.append(-6.0)
    ub_list.append(6.0)

    x0 = np.clip(np.array(x0_list, dtype=np.float64), lb_list, ub_list)
    lb = np.array(lb_list, dtype=np.float64)
    ub = np.array(ub_list, dtype=np.float64)

    n_b = len(ftypes)

    def residuals(params: np.ndarray) -> np.ndarray:
        h_tot = np.ones(len(opt_f), dtype=np.complex128)
        q_reg = 0.0
        for i in range(n_b):
            fc = 10.0 ** params[3 * i]
            gdb = params[3 * i + 1]
            qv = 10.0 ** params[3 * i + 2]
            sos = design_biquad_sos(ftypes[i], fc, gdb, qv, fs)
            h_tot *= eval_sos_complex(sos, opt_f, fs)
            # Mild regularization against overly high Q on huge boosts
            if qv > 4.5 and gdb > 3.0:
                q_reg += 0.04 * (qv - 4.5) * (gdb - 3.0)
        eq_db = 20.0 * np.log10(np.maximum(np.abs(h_tot), 1e-12)) + params[-1]
        res = (eq_db - opt_err) * opt_w
        if q_reg > 0.0:
            res = np.append(res, q_reg)
        else:
            res = np.append(res, 0.0)
        return res

    sol = least_squares(
        residuals,
        x0,
        bounds=(lb, ub),
        method="trf",
        ftol=1e-4,
        xtol=1e-4,
        max_nfev=140,
    )

    p = sol.x
    bands: list[PeqBand] = []
    for i in range(n_b):
        fc = round(float(10.0 ** p[3 * i]), 1)
        gdb = round(float(p[3 * i + 1]), 2)
        qv = round(float(10.0 ** p[3 * i + 2]), 2)
        bands.append(
            PeqBand(
                id=f"aeq{i + 1}",
                enabled=abs(gdb) >= 0.05,
                filter_type=ftypes[i],
                freq=fc,
                gain=gdb,
                q=qv,
            )
        )
    bands.sort(key=lambda b: b.freq)
    for idx, b in enumerate(bands, start=1):
        b.id = f"b{idx}"

    peq_cfg = PeqConfig(enabled=True, auto_preamp=True, auto_preamp_margin_db=0.5, bands=bands)
    resp = compute_peq_response(peq_cfg, fs, freqs=freqs)
    raw_eq_db = np.asarray(resp["raw_mag_db"], dtype=np.float64)

    # Evaluate compensated FR normalized at 1 kHz for clear visual comparison against target
    comp_raw = measured_db + raw_eq_db
    idx_1k = int(np.argmin(np.abs(freqs - 1000.0)))
    comp_norm = comp_raw - comp_raw[idx_1k]

    eval_mask = (freqs >= 30.0) & (freqs <= 10000.0)
    rmse_before = float(np.sqrt(np.mean((measured_db[eval_mask] - target_db[eval_mask]) ** 2)))
    rmse_after = float(np.sqrt(np.mean((comp_norm[eval_mask] - target_db[eval_mask]) ** 2)))

    return {
        "peq": peq_cfg.model_dump(),
        "freqs": np.round(freqs, 2).tolist(),
        "measured_db": np.round(measured_db, 2).tolist(),
        "target_db": np.round(target_db, 2).tolist(),
        "compensated_db": np.round(comp_norm, 2).tolist(),
        "rmse_before_db": round(rmse_before, 2),
        "rmse_after_db": round(rmse_after, 2),
    }

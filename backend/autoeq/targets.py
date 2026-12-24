"""Scientifically modeled headphone & IEM target response curves (20 Hz - 20 kHz)."""
from __future__ import annotations

import numpy as np

from backend.dsp.biquad import LOG_FREQ_GRID

# Keypoints: (frequency Hz, relative SPL dB normalized to 0 dB at 1 kHz)
_RAW_TARGETS: dict[str, dict] = {
    "harman_oe_2018": {
        "id": "harman_oe_2018",
        "name": "Harman Over-Ear 2018",
        "category": "Over-Ear",
        "description": "哈曼 2018 头戴标准曲线：紧实下潜低频 + 均衡中频 + 3kHz 自然耳廓增益",
        "points": [
            (20, 5.6), (25, 5.7), (31.5, 5.8), (40, 5.7), (50, 5.5), (63, 5.0),
            (80, 4.1), (100, 3.0), (125, 1.9), (160, 0.9), (200, 0.2), (250, -0.1),
            (315, -0.2), (400, -0.2), (500, -0.1), (630, 0.0), (800, 0.0), (1000, 0.0),
            (1250, 0.4), (1600, 1.6), (2000, 4.2), (2500, 7.1), (3000, 8.6), (3500, 8.4),
            (4000, 7.3), (5000, 5.2), (6300, 3.4), (8000, 2.2), (10000, 0.5),
            (12500, -1.5), (16000, -4.2), (20000, -7.5),
        ],
    },
    "harman_ie_2019": {
        "id": "harman_ie_2019",
        "name": "Harman In-Ear 2019 v2",
        "category": "IEM",
        "description": "哈曼 2019 入耳耳塞目标曲线：充沛极低频氛围与明亮清晰的人声高频",
        "points": [
            (20, 8.2), (25, 8.2), (31.5, 8.0), (40, 7.6), (50, 7.0), (63, 6.2),
            (80, 5.0), (100, 3.6), (125, 2.1), (160, 0.7), (200, -0.4), (250, -0.8),
            (315, -0.8), (400, -0.6), (500, -0.4), (630, -0.2), (800, -0.1), (1000, 0.0),
            (1250, 0.5), (1600, 2.0), (2000, 4.8), (2500, 8.4), (3000, 10.4), (3500, 10.0),
            (4000, 8.5), (5000, 6.4), (6300, 4.5), (8000, 2.8), (10000, 0.2),
            (12500, -2.5), (16000, -5.8), (20000, -9.5),
        ],
    },
    "ief_neutral_2023": {
        "id": "ief_neutral_2023",
        "name": "IEF Neutral 2023",
        "category": "Reference",
        "description": "Crinacle IEF 2023 中性参考曲线：直白无染低频 + 监听级精准中高频",
        "points": [
            (20, 0.4), (31.5, 0.4), (50, 0.3), (80, 0.2), (125, 0.1), (200, 0.0),
            (400, 0.0), (630, 0.0), (1000, 0.0), (1250, 0.5), (1600, 1.8), (2000, 4.3),
            (2500, 7.0), (3000, 8.0), (3500, 7.5), (4000, 6.4), (5000, 4.6),
            (6300, 3.0), (8000, 1.8), (10000, 0.2), (12500, -1.4), (16000, -3.5), (20000, -6.0),
        ],
    },
    "ief_neutral_bass": {
        "id": "ief_neutral_bass",
        "name": "IEF Neutral + Bass Shelf",
        "category": "Audiophile",
        "description": "IEF 中性底色叠加 +5dB 干净极低频，兼顾发烧解析与流行乐动态",
        "points": [
            (20, 5.2), (31.5, 5.1), (50, 4.6), (80, 3.4), (125, 1.8), (200, 0.4),
            (315, 0.0), (500, 0.0), (1000, 0.0), (1250, 0.5), (1600, 1.8), (2000, 4.3),
            (2500, 7.0), (3000, 8.0), (3500, 7.5), (4000, 6.4), (5000, 4.6),
            (6300, 3.0), (8000, 1.8), (10000, 0.2), (12500, -1.4), (16000, -3.5), (20000, -6.0),
        ],
    },
    "jm1_df_tilted": {
        "id": "jm1_df_tilted",
        "name": "JM-1 / Diffuse Field (-0.8 dB/oct)",
        "category": "Modern 5128",
        "description": "现代 B&K 5128 扩散场叠加 -0.8 dB/倍频程自然房间倾斜，音色宽松耐听",
        "points": [
            (20, 4.8), (31.5, 4.4), (50, 3.8), (80, 3.0), (125, 2.2), (200, 1.5),
            (315, 0.9), (500, 0.4), (800, 0.1), (1000, 0.0), (1250, 0.4), (1600, 1.4),
            (2000, 3.6), (2500, 6.2), (3000, 7.6), (3500, 7.2), (4000, 6.0),
            (5000, 4.2), (6300, 2.6), (8000, 1.2), (10000, -0.5), (12500, -2.2),
            (16000, -4.4), (20000, -6.8),
        ],
    },
    "studio_flat": {
        "id": "studio_flat",
        "name": "Flat Differential (0 dB)",
        "category": "Utility",
        "description": "0 dB 纯平参考线（用于直接拉平相对偏差或自定义目标曲线）",
        "points": [(20, 0.0), (1000, 0.0), (20000, 0.0)],
    },
}


def interpolate_log_curve(points: list[tuple[float, float]], freqs: np.ndarray = LOG_FREQ_GRID) -> np.ndarray:
    """Interpolate (freq, dB) pairs smoothly on a logarithmic frequency axis and normalize at 1 kHz."""
    pts = sorted(points, key=lambda x: x[0])
    fx = np.log10(np.array([p[0] for p in pts], dtype=np.float64))
    fy = np.array([p[1] for p in pts], dtype=np.float64)
    out = np.interp(np.log10(freqs), fx, fy)
    # Normalize around 1 kHz so all curves align intuitively at 0 dB @ 1 kHz
    ref_1k = float(np.interp(np.log10(1000.0), np.log10(freqs), out))
    return out - ref_1k


def apply_preference_tilt(
    curve_db: np.ndarray,
    freqs: np.ndarray = LOG_FREQ_GRID,
    bass_boost_db: float = 0.0,
    treble_tilt_db: float = 0.0,
) -> np.ndarray:
    """Apply smooth audiophile bass shelf (<150 Hz) and treble tilt (>2 kHz) to a target curve."""
    out = curve_db.copy()
    if abs(bass_boost_db) > 1e-4:
        # Smooth logistic low-shelf transition centered at 105 Hz
        s = 1.0 / (1.0 + (freqs / 105.0) ** 2.4)
        out += bass_boost_db * s
    if abs(treble_tilt_db) > 1e-4:
        # Smooth high-frequency tilt starting above 1.5 kHz, reaching full tilt at 12 kHz
        t = np.clip((np.log2(np.maximum(freqs, 20.0) / 1500.0)) / math.log2(12000.0 / 1500.0), 0.0, 1.2)
        out += treble_tilt_db * t
    return out


import math


def list_targets() -> list[dict]:
    result = []
    for tid, meta in _RAW_TARGETS.items():
        curve = interpolate_log_curve(meta["points"])
        result.append({
            "id": meta["id"],
            "name": meta["name"],
            "category": meta["category"],
            "description": meta["description"],
            "freqs": np.round(LOG_FREQ_GRID, 2).tolist(),
            "curve_db": np.round(curve, 2).tolist(),
        })
    return result


def get_target_curve(
    target_id: str,
    freqs: np.ndarray = LOG_FREQ_GRID,
    bass_boost_db: float = 0.0,
    treble_tilt_db: float = 0.0,
) -> np.ndarray:
    meta = _RAW_TARGETS.get(target_id, _RAW_TARGETS["harman_oe_2018"])
    base = interpolate_log_curve(meta["points"], freqs)
    return apply_preference_tilt(base, freqs, bass_boost_db, treble_tilt_db)

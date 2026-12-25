"""Curated Hi-Fi wired headphone & IEM FR library + Squiglink/AutoEQ/Equalizer APO parser & exporters."""
from __future__ import annotations

import json
import re
from typing import Sequence

import numpy as np

from backend.autoeq.targets import interpolate_log_curve
from backend.dsp.biquad import LOG_FREQ_GRID, compute_peq_response
from backend.models import FilterType, PeqBand, PeqConfig, SpatialConfig

# Curated reference profiles modeling the acoustic signature of iconic wired Hi-Fi headphones & IEMs
HEADPHONE_DB: list[dict] = [
    {
        "id": "moondrop_position",
        "brand": "Moondrop",
        "name": "Moondrop 准星 Position (水月雨 · 陨月重工)",
        "type": "10mm Al-Mg Dynamic IEM · 18Ω · 119dB/Vrms",
        "default_target": "harman_ie_2019",
        "notes": "10mm 铝镁球顶动圈，基于 VDSF/HRTF 精准调音：极低频克制干净、声场定位锐利、中高频通透微亮，配原道 NK1 推力充沛",
        "points": [
            (20, 4.6), (31.5, 4.8), (50, 4.4), (80, 3.2), (125, 1.6), (200, 0.2),
            (315, -0.2), (500, -0.1), (800, 0.0), (1000, 0.0), (1500, 1.8), (2200, 6.2),
            (3000, 9.8), (3800, 8.6), (5000, 6.4), (6500, 5.2), (8000, 5.8),
            (10500, 2.2), (13500, 2.6), (16500, -3.2), (20000, -8.0),
        ],
    },
    {
        "id": "sennheiser_hd600",
        "brand": "Sennheiser",
        "name": "Sennheiser HD 600",
        "type": "Open-Back Over-Ear · 300Ω",
        "default_target": "harman_oe_2018",
        "notes": "经典监听人声标杆：中频极度顺滑自然，极低频 (<60Hz) 滚降明显，3.5kHz 略显直白",
        "points": [
            (20, -4.5), (31.5, -2.6), (50, -0.5), (80, 1.2), (125, 1.4), (200, 0.8),
            (315, 0.2), (500, 0.0), (800, 0.0), (1000, 0.0), (1500, 1.2), (2000, 4.1),
            (2800, 8.2), (3500, 9.6), (4500, 6.2), (6000, 4.1), (8000, 3.0),
            (10000, 0.4), (13000, -1.2), (16000, -5.5), (20000, -9.0),
        ],
    },
    {
        "id": "sennheiser_hd650",
        "brand": "Sennheiser",
        "name": "Sennheiser HD 650 / HD 6XX",
        "type": "Open-Back Over-Ear · 300Ω",
        "default_target": "harman_oe_2018",
        "notes": "温润宽松乐感经典：中低频饱满，高频偏柔暗（所谓“森海面纱”），极低频滚降",
        "points": [
            (20, -3.5), (31.5, -1.6), (50, 0.8), (80, 2.3), (125, 2.5), (200, 1.7),
            (315, 0.8), (500, 0.2), (1000, 0.0), (1500, 1.0), (2000, 3.8),
            (3000, 7.6), (3800, 7.2), (5000, 4.0), (6300, 2.6), (8000, 1.5),
            (10000, -1.2), (13000, -3.4), (16000, -7.0), (20000, -10.5),
        ],
    },
    {
        "id": "sennheiser_hd800s",
        "brand": "Sennheiser",
        "name": "Sennheiser HD 800 S",
        "type": "Open-Back Flagship · 300Ω",
        "default_target": "harman_oe_2018",
        "notes": "声场王者：极宽广声场与超高解析，2kHz 略凹、6kHz 存在经典尖峰，极低频偏瘦",
        "points": [
            (20, -3.2), (31.5, -1.8), (50, -0.3), (80, 0.8), (125, 0.9), (200, 0.3),
            (400, 0.0), (800, 0.0), (1000, 0.0), (1600, 0.6), (2200, 2.2),
            (3000, 6.4), (4000, 5.8), (5000, 5.2), (6000, 8.4), (7200, 4.8),
            (8500, 3.6), (10000, 3.2), (13000, 1.0), (16000, -2.8), (20000, -6.5),
        ],
    },
    {
        "id": "hifiman_sundara",
        "brand": "HiFiMAN",
        "name": "HiFiMAN Sundara (2020)",
        "type": "Planar Magnetic Open-Back · 37Ω",
        "default_target": "harman_oe_2018",
        "notes": "高性价比平板标杆：低频线性但偏克制，1.8-2kHz 平板经典微凹，8kHz 略明亮",
        "points": [
            (20, -1.8), (31.5, -0.8), (50, 0.2), (80, 0.5), (125, 0.4), (250, 0.1),
            (500, 0.0), (1000, 0.0), (1500, 0.2), (2000, 1.9), (2800, 6.2),
            (3500, 7.4), (4500, 6.0), (6000, 5.2), (8000, 5.4), (10000, 3.0),
            (13000, 1.2), (16000, -2.0), (20000, -5.5),
        ],
    },
    {
        "id": "hifiman_arya_stealth",
        "brand": "HiFiMAN",
        "name": "HiFiMAN Arya Stealth",
        "type": "Planar Magnetic Open-Back · 32Ω",
        "default_target": "harman_oe_2018",
        "notes": "大尺寸隐形磁体平板：下潜优异、纵深声场开阔，1.8kHz 凹陷与 7.5-9kHz 亮度特征",
        "points": [
            (20, 0.6), (31.5, 1.0), (50, 1.1), (80, 0.9), (125, 0.5), (250, 0.1),
            (500, 0.0), (1000, 0.0), (1700, -0.8), (2200, 2.8), (3200, 7.6),
            (4500, 6.4), (6000, 5.5), (8200, 6.6), (10500, 3.8), (13500, 2.2),
            (16000, -1.2), (20000, -4.5),
        ],
    },
    {
        "id": "hifiman_edition_xs",
        "brand": "HiFiMAN",
        "name": "HiFiMAN Edition XS",
        "type": "Planar Magnetic Open-Back · 18Ω",
        "default_target": "harman_oe_2018",
        "notes": "宽松大气的入门进阶平板：低频量感略多于 Sundara，2kHz 略远，12kHz 空气感突出",
        "points": [
            (20, 0.8), (31.5, 1.3), (50, 1.4), (80, 1.1), (125, 0.6), (250, 0.1),
            (500, 0.0), (1000, 0.0), (1800, -1.2), (2500, 4.4), (3400, 7.2),
            (4800, 5.4), (6500, 4.6), (8500, 5.2), (11500, 4.5), (15000, -0.5), (20000, -4.8),
        ],
    },
    {
        "id": "beyerdynamic_dt1990_pro",
        "brand": "Beyerdynamic",
        "name": "Beyerdynamic DT 1990 Pro (Balanced Pads)",
        "type": "Open-Back Tesla · 250Ω",
        "default_target": "harman_oe_2018",
        "notes": "德国拜雅高解析监听：瞬态迅猛，8.2kHz 标志性拜雅高频尖峰，降峰后极其均衡",
        "points": [
            (20, 1.0), (31.5, 2.1), (50, 3.2), (80, 3.8), (125, 3.0), (200, 1.6),
            (400, 0.2), (800, 0.0), (1000, 0.0), (1600, 1.4), (2400, 5.8),
            (3200, 6.2), (4500, 3.8), (6000, 4.4), (7200, 6.5), (8200, 10.6),
            (9500, 6.0), (11500, 2.4), (15000, -2.5), (20000, -6.5),
        ],
    },
    {
        "id": "beyerdynamic_dt770_250",
        "brand": "Beyerdynamic",
        "name": "Beyerdynamic DT 770 Pro (250Ω)",
        "type": "Closed-Back Studio · 250Ω",
        "default_target": "harman_oe_2018",
        "notes": "经典封闭式录音棚监听：深沉极低频 + 200Hz 小凹槽 + 8.5kHz 高频齿音峰",
        "points": [
            (20, 4.2), (31.5, 4.6), (50, 4.0), (80, 2.6), (125, 0.8), (200, -2.6),
            (315, -0.5), (500, 0.1), (1000, 0.0), (1800, 2.8), (3000, 6.6),
            (4200, 3.4), (6000, 6.2), (8500, 9.2), (10500, 4.5), (14000, -1.0), (20000, -6.0),
        ],
    },
    {
        "id": "focal_clear_mg",
        "brand": "Focal",
        "name": "Focal Clear / Clear MG",
        "type": "Open-Back Dynamic · 55Ω",
        "default_target": "harman_oe_2018",
        "notes": "法式动态拳击感标杆：中低频弹性极佳，1.3kHz 温暖厚实，高频略收敛",
        "points": [
            (20, 0.2), (31.5, 1.6), (50, 3.0), (80, 3.4), (125, 2.4), (250, 0.8),
            (500, 0.2), (1000, 0.0), (1300, 1.8), (2200, 4.8), (3200, 7.6),
            (4500, 5.4), (6000, 4.8), (8000, 1.6), (10500, -1.8), (14000, -3.8), (20000, -7.8),
        ],
    },
    {
        "id": "ath_r70x",
        "brand": "Audio-Technica",
        "name": "Audio-Technica ATH-R70x",
        "type": "Open-Back Reference · 470Ω",
        "default_target": "harman_oe_2018",
        "notes": "铁三角羽量级开放监听：中低频温暖丰厚，极低频滚降，高频平顺不刺耳",
        "points": [
            (20, -2.5), (31.5, -0.6), (50, 1.6), (80, 3.2), (125, 3.4), (200, 2.4),
            (350, 1.0), (600, 0.2), (1000, 0.0), (1800, 3.2), (3000, 7.2),
            (4200, 5.2), (6000, 2.8), (8500, 2.2), (11000, -0.8), (15000, -4.5), (20000, -8.5),
        ],
    },
    {
        "id": "sony_mdr7506",
        "brand": "Sony",
        "name": "Sony MDR-7506",
        "type": "Closed-Back Monitor · 63Ω",
        "default_target": "harman_oe_2018",
        "notes": "广播室常青树：3.2kHz 与 9kHz 前凸以便抓细节，听音乐易累耳，EQ 后脱胎换骨",
        "points": [
            (20, -0.5), (31.5, 1.5), (50, 3.4), (80, 4.2), (125, 3.0), (250, 0.8),
            (500, 0.0), (1000, 0.0), (1800, 3.5), (3200, 11.4), (4500, 7.0),
            (6500, 4.5), (9000, 7.6), (12000, 1.5), (16000, -4.5), (20000, -9.0),
        ],
    },
    {
        "id": "moondrop_blessing3",
        "brand": "Moondrop",
        "name": "Moondrop Blessing 3 (水月雨)",
        "type": "Hybrid IEM (2DD+4BA) · 14.8Ω",
        "default_target": "harman_ie_2019",
        "notes": "水月雨经典圈铁耳塞：极低频干净克制、中高频清澈通透，适度补低频与压 3kHz 更耐听",
        "points": [
            (20, 4.8), (31.5, 4.6), (50, 3.8), (80, 2.4), (125, 1.0), (200, 0.0),
            (400, -0.2), (800, 0.0), (1000, 0.0), (1600, 2.4), (2400, 7.8),
            (3100, 10.6), (4200, 8.2), (6000, 5.2), (8000, 4.6), (11000, 1.8),
            (14500, 2.4), (17000, -3.5), (20000, -8.5),
        ],
    },
    {
        "id": "truthear_hexa",
        "brand": "Truthear",
        "name": "Truthear Hexa",
        "type": "Hybrid IEM (1DD+3BA) · 20.5Ω",
        "default_target": "ief_neutral_bass",
        "notes": "入门高口碑中性监听塞：接近 IEF Neutral 曲线，极低频干净偏少，高频延伸平顺",
        "points": [
            (20, 4.2), (31.5, 4.0), (50, 3.3), (80, 2.1), (125, 0.9), (200, 0.1),
            (400, 0.0), (800, 0.0), (1000, 0.0), (1600, 1.9), (2500, 6.8),
            (3100, 8.4), (4500, 6.2), (6000, 3.8), (8000, 3.2), (11000, 1.2),
            (14500, 0.6), (17000, -4.0), (20000, -8.0),
        ],
    },
    {
        "id": "sennheiser_ie600",
        "brand": "Sennheiser",
        "name": "Sennheiser IE 600",
        "type": "Single Dynamic IEM · 18Ω",
        "default_target": "harman_ie_2019",
        "notes": "森海单动圈旗舰代表：丰满弹性极低频 + 明亮通透高频，7.8kHz 略带金属亮泽",
        "points": [
            (20, 7.6), (31.5, 7.8), (50, 7.2), (80, 5.4), (125, 2.8), (200, 0.4),
            (400, -0.4), (800, -0.1), (1000, 0.0), (1600, 2.2), (2500, 8.0),
            (3300, 9.8), (4800, 6.8), (6500, 6.5), (7800, 7.2), (10000, 2.5),
            (13000, -0.8), (16000, -4.5), (20000, -9.0),
        ],
    },
]


def list_headphones() -> list[dict]:
    items = []
    for hp in HEADPHONE_DB:
        curve = interpolate_log_curve(hp["points"])
        items.append({
            "id": hp["id"],
            "brand": hp["brand"],
            "name": hp["name"],
            "type": hp["type"],
            "default_target": hp["default_target"],
            "notes": hp["notes"],
            "freqs": np.round(LOG_FREQ_GRID, 2).tolist(),
            "curve_db": np.round(curve, 2).tolist(),
        })
    return items


def get_headphone_curve(headphone_id: str, freqs: np.ndarray = LOG_FREQ_GRID) -> tuple[dict, np.ndarray]:
    for hp in HEADPHONE_DB:
        if hp["id"] == headphone_id:
            return hp, interpolate_log_curve(hp["points"], freqs)
    raise KeyError(f"Unknown headphone id: {headphone_id}")


def parse_fr_text(raw_text: str, freqs: np.ndarray = LOG_FREQ_GRID) -> np.ndarray:
    """
    Parse Squiglink / AutoEQ / REW frequency response text or CSV:
    Supports tab, comma, semicolon, or whitespace separated `freq spl` pairs;
    automatically skips comment lines (`*`, `#`, `//`) and header rows.
    """
    points: list[tuple[float, float]] = []
    for line in raw_text.splitlines():
        s = line.strip()
        if not s or s.startswith(("#", "*", "//", ";")):
            continue
        parts = re.split(r"[\s,;]+", s)
        if len(parts) < 2:
            continue
        try:
            f = float(parts[0])
            db = float(parts[1])
            if 5.0 <= f <= 40000.0 and -120.0 <= db <= 200.0:
                points.append((f, db))
        except ValueError:
            continue

    if len(points) < 5:
        raise ValueError("未能解析出足够的频响数据点（至少需要 5 行 `频率 声压dB` 格式数据）")
    return interpolate_log_curve(points, freqs)


_APO_FILTER_RE = re.compile(
    r"Filter\s+(\d+)\s*:\s*(ON|OFF)\s+(PK|LSC|LSQ|LS|HSC|HSQ|HS|LPQ|LP|HPQ|HP|NO|BP|AP)\s+"
    r"Fc\s+([\d.]+)\s*Hz(?:\s+Gain\s+([+-]?[\d.]+)\s*dB)?(?:\s+Q\s+([\d.]+))?",
    re.IGNORECASE,
)
_APO_PREAMP_RE = re.compile(r"Preamp\s*:\s*([+-]?[\d.]+)\s*dB", re.IGNORECASE)


def _normalize_apo_type(code: str) -> FilterType:
    c = code.upper()
    if c in ("LSC", "LSQ", "LS"):
        return "LSQ"
    if c in ("HSC", "HSQ", "HS"):
        return "HSQ"
    if c in ("LPQ", "LP"):
        return "LPQ"
    if c in ("HPQ", "HP"):
        return "HPQ"
    if c in ("PK", "NO", "BP", "AP"):
        return c  # type: ignore[return-value]
    return "PK"


def parse_equalizer_apo_text(raw_text: str) -> PeqConfig:
    """Import Equalizer APO / Peace / AutoEQ ParametricEQ.txt into PeqConfig."""
    preamp_db = 0.0
    m_pre = _APO_PREAMP_RE.search(raw_text)
    if m_pre:
        preamp_db = float(np.clip(float(m_pre.group(1)), -24.0, 12.0))

    bands: list[PeqBand] = []
    for idx, m in enumerate(_APO_FILTER_RE.finditer(raw_text), start=1):
        enabled = m.group(2).upper() == "ON"
        ftype = _normalize_apo_type(m.group(3))
        fc = float(np.clip(float(m.group(4)), 10.0, 24000.0))
        gain = float(np.clip(float(m.group(5)), -24.0, 24.0)) if m.group(5) is not None else 0.0
        q = float(np.clip(float(m.group(6)), 0.1, 25.0)) if m.group(6) is not None else 1.41
        bands.append(PeqBand(id=f"imp{idx}", enabled=enabled, filter_type=ftype, freq=fc, gain=gain, q=q))

    if not bands:
        raise ValueError("未在文本中识别到 Equalizer APO 滤波器行（如 `Filter 1: ON PK Fc 100 Hz Gain 2.5 dB Q 1.41`）")

    return PeqConfig(
        enabled=True,
        auto_preamp=(m_pre is None),
        preamp_db=preamp_db,
        bands=bands[:31],
    )


def export_equalizer_apo_text(
    peq: PeqConfig,
    fs: float = 48000.0,
    profile_name: str = "CrestEQ",
    device_selector: str | None = None,
    convolution_wav_path: str | None = None,
    output_gain_db: float = 0.0,
    spatial: SpatialConfig | None = None,
) -> str:
    """Export PeqConfig (plus optional output gain, spatial matrix & FIR) to Equalizer APO format."""
    resp = compute_peq_response(peq, fs)
    eff_preamp = float(resp["effective_preamp_db"]) + float(output_gain_db)

    # Extra digital headroom if Mid/Side stereo widening > 100% is active
    if spatial is not None and not spatial.mono and spatial.stereo_width > 1.001:
        eff_preamp -= 20.0 * float(np.log10(spatial.stereo_width))

    lines = [
        "# CrestEQ — Hi-Fi Parametric EQ Export",
        f"# Profile: {profile_name}",
    ]
    if device_selector and device_selector.lower() != "all":
        lines.append(f"Device: {device_selector}")
    lines.append(f"Preamp: {eff_preamp:.2f} dB")

    for i, b in enumerate(peq.bands, start=1):
        state = "ON" if (peq.enabled and b.enabled) else "OFF"
        apo_type = {"LSQ": "LSC", "HSQ": "HSC"}.get(b.filter_type, b.filter_type)
        if b.filter_type in ("LPQ", "HPQ", "NO", "BP", "AP"):
            lines.append(f"Filter {i}: {state} {apo_type} Fc {b.freq:.1f} Hz Q {b.q:.3f}")
        else:
            lines.append(f"Filter {i}: {state} {apo_type} Fc {b.freq:.1f} Hz Gain {b.gain:+.2f} dB Q {b.q:.3f}")

    if spatial is not None:
        if spatial.mono:
            lines.append("Copy: L=0.5*L+0.5*R R=0.5*L+0.5*R")
        elif abs(spatial.stereo_width - 1.0) > 1e-3:
            w = float(spatial.stereo_width)
            a = 0.5 * (1.0 + w)
            b_coef = 0.5 * (1.0 - w)
            lines.append(f"Copy: L={a:.4f}*L+{b_coef:.4f}*R R={b_coef:.4f}*L+{a:.4f}*R")
        if spatial.swap_lr:
            lines.append("Copy: L=R R=L")
        if spatial.invert_l:
            lines.append("Copy: L=-1*L")
        if spatial.invert_r:
            lines.append("Copy: R=-1*R")
        if abs(spatial.balance_db) > 0.05:
            if spatial.balance_db > 0:
                lines.append("Channel: L")
                lines.append(f"Preamp: {-abs(spatial.balance_db):.2f} dB")
            else:
                lines.append("Channel: R")
                lines.append(f"Preamp: {-abs(spatial.balance_db):.2f} dB")
            lines.append("Channel: all")
        if spatial.delay_l_ms > 0.005:
            lines.append("Channel: L")
            lines.append(f"Delay: {spatial.delay_l_ms:.2f} ms")
            lines.append("Channel: all")
        if spatial.delay_r_ms > 0.005:
            lines.append("Channel: R")
            lines.append(f"Delay: {spatial.delay_r_ms:.2f} ms")
            lines.append("Channel: all")

    if convolution_wav_path:
        lines.append(f"Convolution: {convolution_wav_path}")

    return "\n".join(lines) + "\n"


def export_wavelet_graphic_eq(peq: PeqConfig, fs: float = 48000.0) -> str:
    """Export current PEQ response to 127-band Wavelet / AutoEQ GraphicEQ.txt format."""
    wf_freqs = np.geomspace(20.0, 20000.0, 127, dtype=np.float64)
    resp = compute_peq_response(peq, fs, freqs=wf_freqs)
    mags = resp["total_mag_db"]
    pairs = "; ".join(f"{f:.1f} {g:.2f}" for f, g in zip(wf_freqs, mags))
    return f"GraphicEQ: {pairs}\n"


def export_portable_dac_json(peq: PeqConfig, fs: float = 48000.0, profile_name: str = "CrestEQ") -> str:
    """Export PEQ bands in clean JSON for Qudelix-5K / FiiO / Moondrop / Roon reference."""
    resp = compute_peq_response(peq, fs)
    payload = {
        "generator": "CrestEQ",
        "profile": profile_name,
        "preamp_db": resp["effective_preamp_db"],
        "filters": [
            {
                "index": i + 1,
                "enabled": b.enabled,
                "type": b.filter_type,
                "frequency_hz": round(b.freq, 2),
                "gain_db": round(b.gain, 2),
                "q": round(b.q, 3),
            }
            for i, b in enumerate(peq.bands)
        ],
    }
    return json.dumps(payload, indent=2, ensure_ascii=False)

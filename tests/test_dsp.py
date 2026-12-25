"""Comprehensive acoustic DSP, AutoEQ, FIR, and API verification tests for AuraTune Studio."""
from __future__ import annotations

import io
import math

import numpy as np
import soundfile as sf
from fastapi.testclient import TestClient
from scipy.signal import fftconvolve

from backend.api.server import create_app
from backend.autoeq.database import (
    export_equalizer_apo_text,
    get_headphone_curve,
    parse_equalizer_apo_text,
    parse_fr_text,
)
from backend.autoeq.optimizer import optimize_autoeq
from backend.autoeq.targets import get_target_curve
from backend.dsp.biquad import LOG_FREQ_GRID, ParametricEqProcessor, compute_peq_response
from backend.dsp.convolver import PartitionedConvolver, export_peq_to_fir_wav
from backend.dsp.enhancers import Bs2bCrossfeed, ClipGuardLimiter, SpatialProcessor, TubeWarmthProcessor
from backend.models import CrossfeedConfig, FirConfig, LimiterConfig, PeqBand, PeqConfig, SpatialConfig, TubeConfig


def test_biquad_peaking_exact_gain_and_autopreamp() -> None:
    fs = 48000.0
    peq = PeqConfig(
        enabled=True,
        auto_preamp=False,
        preamp_db=0.0,
        bands=[PeqBand(id="b1", enabled=True, filter_type="PK", freq=1000.0, gain=6.0, q=1.41)],
    )
    proc = ParametricEqProcessor(fs)
    proc.update_config(peq, smooth=False)

    # Generate 1 kHz pure stereo sine (0.25 amplitude)
    t = np.arange(8192, dtype=np.float64) / fs
    x = np.column_stack([0.25 * np.sin(2.0 * np.pi * 1000.0 * t)] * 2)
    y = np.vstack([proc.process(x[i : i + 512]) for i in range(0, len(x), 512)])

    # Check steady-state RMS gain matches +6.0 dB within 0.05 dB
    rms_in = float(np.sqrt(np.mean(x[4096:, 0] ** 2)))
    rms_out = float(np.sqrt(np.mean(y[4096:, 0] ** 2)))
    gain_db = 20.0 * math.log10(rms_out / rms_in)
    assert abs(gain_db - 6.0) < 0.05

    # Check Auto-Preamp sets negative headroom automatically
    peq_auto = peq.model_copy(update={"auto_preamp": True, "auto_preamp_margin_db": 0.5})
    resp = compute_peq_response(peq_auto, fs)
    assert resp["effective_preamp_db"] <= -6.4
    assert max(resp["total_mag_db"]) <= -0.45


def test_bs2b_crossfeed_transfers_lows_to_contralateral_ear() -> None:
    fs = 48000.0
    cf = Bs2bCrossfeed(fs)
    cf.update_config(CrossfeedConfig(enabled=True, preset="default"))

    # Hard-left 200 Hz sine (Right channel silent)
    t = np.arange(4096, dtype=np.float64) / fs
    x = np.column_stack([0.5 * np.sin(2.0 * np.pi * 200.0 * t), np.zeros(4096, dtype=np.float64)])
    y = cf.process(x)

    rms_l = float(np.sqrt(np.mean(y[2048:, 0] ** 2)))
    rms_r = float(np.sqrt(np.mean(y[2048:, 1] ** 2)))
    # Contralateral R ear must receive real low-frequency crossfeed energy (~ -4.5 dB below L)
    assert rms_r > 0.1 * rms_l
    assert rms_r < rms_l


def test_tube_warmth_even_harmonics_and_unity_small_signal() -> None:
    fs = 48000.0
    cfg = TubeConfig(enabled=True, drive=0.55, mix=0.75, bias=0.65, oversample=True)
    tel = TubeWarmthProcessor.compute_telemetry(cfg)
    assert tel["h2_pct"] > tel["h3_pct"]  # Authentic triode even-harmonic dominance!
    assert tel["h2_pct"] > 0.2

    proc = TubeWarmthProcessor(fs)
    proc.update_config(cfg)
    t = np.arange(4096, dtype=np.float64) / fs
    tiny = np.column_stack([0.005 * np.sin(2.0 * np.pi * 1000.0 * t)] * 2)
    out = proc.process(tiny)
    ratio = float(np.sqrt(np.mean(out[2048:, 0] ** 2)) / np.sqrt(np.mean(tiny[2048:, 0] ** 2)))
    assert abs(20.0 * math.log10(ratio)) < 0.25  # Unity small-signal gain!


def test_partitioned_fft_convolver_exact_match() -> None:
    fs = 48000
    rng = np.random.default_rng(7)
    ir = rng.standard_normal((1350, 2)) * np.exp(-np.arange(1350)[:, None] / 400.0)
    sig = rng.standard_normal((4096, 2)) * 0.2

    conv = PartitionedConvolver(float(fs), block_size=512)
    conv.load_ir_array(ir, fs, name="test_ir")
    conv.update_config(FirConfig(enabled=True, mix=1.0, auto_gain=False, gain_db=0.0))

    y_stream = np.vstack([conv.process(sig[i : i + 512]) for i in range(0, len(sig), 512)])
    ref_l = fftconvolve(sig[:, 0], ir[:, 0])[: len(sig)]
    ref_r = fftconvolve(sig[:, 1], ir[:, 1])[: len(sig)]
    ref = np.column_stack([ref_l, ref_r])

    max_err = float(np.max(np.abs(y_stream - ref)))
    assert max_err < 1e-10


def test_fir_wav_export_linear_and_minimum_phase() -> None:
    peq = PeqConfig(
        enabled=True,
        auto_preamp=True,
        bands=[
            PeqBand(id="b1", enabled=True, filter_type="LSQ", freq=90.0, gain=4.5, q=0.71),
            PeqBand(id="b2", enabled=True, filter_type="PK", freq=6000.0, gain=-4.0, q=3.0),
        ],
    )
    for mode in ("linear", "minimum"):
        raw = export_peq_to_fir_wav(peq, fs=48000, taps=4096, phase_mode=mode)
        data, sr = sf.read(io.BytesIO(raw))
        assert sr == 48000
        assert data.shape[1] == 2
        assert len(data) > 1000
        assert np.all(np.isfinite(data))


def test_autoeq_optimizer_converges_dramatically() -> None:
    _, meas = get_headphone_curve("sennheiser_hd600", LOG_FREQ_GRID)
    target = get_target_curve("harman_oe_2018", LOG_FREQ_GRID)
    res = optimize_autoeq(meas, target, fs=48000.0, num_bands=10, max_gain_db=9.0)
    assert res["rmse_before_db"] > 1.5
    assert res["rmse_after_db"] < res["rmse_before_db"] * 0.45
    assert len(res["peq"]["bands"]) == 10


def test_squiglink_and_apo_parsers_roundtrip() -> None:
    sample_fr = """* Squiglink measurement export
Freq,SPL
20 92.1
50 94.5
100 95.0
500 94.8
1000 95.0
3000 103.0
8000 98.0
16000 88.0
"""
    curve = parse_fr_text(sample_fr, LOG_FREQ_GRID)
    assert len(curve) == len(LOG_FREQ_GRID)
    assert abs(float(curve[int(np.argmin(np.abs(LOG_FREQ_GRID - 1000.0)))])) < 0.1

    peq = PeqConfig(
        enabled=True,
        auto_preamp=False,
        preamp_db=-3.5,
        bands=[
            PeqBand(id="b1", enabled=True, filter_type="LSQ", freq=105.0, gain=4.0, q=0.71),
            PeqBand(id="b2", enabled=True, filter_type="PK", freq=6000.0, gain=-3.2, q=3.5),
        ],
    )
    txt = export_equalizer_apo_text(peq, 48000.0, "Test")
    parsed = parse_equalizer_apo_text(txt)
    assert abs(parsed.preamp_db - (-3.5)) < 0.05
    assert len(parsed.bands) == 2
    assert parsed.bands[0].filter_type == "LSQ"
    assert abs(parsed.bands[1].freq - 6000.0) < 0.5


def test_clip_guard_limiter_prevents_digital_clipping() -> None:
    lim = ClipGuardLimiter(48000.0)
    lim.update_config(LimiterConfig(enabled=True, ceiling_db=-0.5, release_ms=50.0))
    hot = np.full((512, 2), 1.8, dtype=np.float64)
    out = lim.process(hot)
    ceiling = 10.0 ** (-0.5 / 20.0)
    assert float(np.max(np.abs(out))) <= ceiling + 1e-6
    assert lim.last_gain_reduction_db < -4.0


def test_spatial_polarity_and_mono() -> None:
    sp = SpatialProcessor(48000.0)
    sp.update_config(SpatialConfig(mono=True))
    x = np.column_stack([np.ones(64), np.zeros(64)])
    y = sp.process(x)
    assert np.allclose(y[:, 0], 0.5)
    assert np.allclose(y[:, 1], 0.5)


def test_fastapi_endpoints_smoke() -> None:
    app, _, audio, _ = create_app()
    client = TestClient(app)

    assert client.get("/api/health").status_code == 200
    st = client.get("/api/state")
    assert st.status_code == 200
    assert "peq_response" in st.json()

    cat = client.get("/api/autoeq/catalog")
    assert cat.status_code == 200
    assert len(cat.json()["headphones"]) >= 12
    assert len(cat.json()["targets"]) >= 5

    opt = client.post("/api/autoeq/optimize", json={"headphone_id": "sennheiser_hd800s", "target_id": "harman_oe_2018"})
    assert opt.status_code == 200
    assert opt.json()["rmse_after_db"] < 1.5

    assert client.get("/api/peq/export/apo").status_code == 200
    assert client.get("/api/peq/export/wavelet").status_code == 200
    assert client.get("/api/peq/export/dac-json").status_code == 200
    wav_resp = client.get("/api/peq/export/fir-wav?taps=2048&phase=linear")
    assert wav_resp.status_code == 200
    assert len(wav_resp.content) > 2000

    ir_resp = client.post("/api/fir/preset/nearfield_studio")
    assert ir_resp.status_code == 200
    assert ir_resp.json()["ir_summary"]["loaded"] is True

    devs = client.get("/api/audio/devices")
    assert devs.status_code == 200
    assert "outputs" in devs.json()

    apo_st = client.get("/api/eq-apo/status")
    assert apo_st.status_code == 200
    apo_json = apo_st.json()
    assert "installer_bundled" in apo_json
    assert "hooked_devices" in apo_json
    audio.stop()


def test_equalizer_apo_stock_demo_config_clean_hook(tmp_path) -> None:
    from backend.audio.eq_apo import EqualizerApoManager

    cfg_dir = tmp_path / "config"
    cfg_dir.mkdir()
    stock = "Preamp: -6 dB\nInclude: example.txt\nGraphicEQ: 25 0; 1000 0\n"
    (cfg_dir / "config.txt").write_text(stock, encoding="utf-8")

    mgr = EqualizerApoManager(tmp_path)
    mgr.custom_config_dir = cfg_dir
    res = mgr.install_include_hook()
    assert res["ok"] is True
    new_txt = (cfg_dir / "config.txt").read_text(encoding="utf-8")
    assert "Include: cresteq_active.txt" in new_txt
    assert "Preamp: -6 dB" not in new_txt
    assert (cfg_dir / "config.txt.cresteq.bak").read_text(encoding="utf-8") == stock


def test_equalizer_apo_migrates_legacy_auratune_hook_without_double_eq(tmp_path) -> None:
    from backend.audio.eq_apo import EqualizerApoManager

    cfg_dir = tmp_path / "config"
    cfg_dir.mkdir()
    (cfg_dir / "config.txt").write_text("# AuraTune Studio Live Sync\nInclude: auratune_active.txt\n", encoding="utf-8")
    (cfg_dir / "auratune_active.txt").write_text("Preamp: -3 dB\n", encoding="utf-8")

    mgr = EqualizerApoManager(tmp_path)
    mgr.custom_config_dir = cfg_dir
    res = mgr.install_include_hook()
    assert res["ok"] is True
    new_txt = (cfg_dir / "config.txt").read_text(encoding="utf-8")
    assert "Include: cresteq_active.txt" in new_txt
    assert "auratune_active.txt" not in new_txt
    assert not (cfg_dir / "auratune_active.txt").exists()


def test_equalizer_apo_export_includes_spatial_and_gain() -> None:
    peq = PeqConfig(
        enabled=True,
        auto_preamp=False,
        preamp_db=-2.0,
        bands=[PeqBand(id="b1", enabled=True, filter_type="PK", freq=1000.0, gain=3.0, q=1.41)],
    )
    sp = SpatialConfig(balance_db=1.5, stereo_width=1.2, delay_r_ms=0.45)
    txt = export_equalizer_apo_text(
        peq,
        48000.0,
        "Spatial Test",
        device_selector="NICEHCK HiFi Audio",
        output_gain_db=-1.0,
        spatial=sp,
    )
    assert "Device: NICEHCK HiFi Audio" in txt
    assert "Copy: L=" in txt
    assert "Channel: L\nPreamp: -1.50 dB" in txt
    assert "Channel: R\nDelay: 0.45 ms" in txt

"""Pydantic models for AuraTune Studio DSP state, AutoEQ, FIR, Player, and Routing."""
from __future__ import annotations

from typing import Literal, Optional
from pydantic import BaseModel, Field

FilterType = Literal["PK", "LSQ", "HSQ", "LPQ", "HPQ", "NO", "BP", "AP"]


class PeqBand(BaseModel):
    id: str
    enabled: bool = True
    filter_type: FilterType = "PK"
    freq: float = Field(default=1000.0, ge=10.0, le=24000.0)
    gain: float = Field(default=0.0, ge=-24.0, le=24.0)
    q: float = Field(default=1.41, ge=0.1, le=25.0)
    solo: bool = False


def default_peq_bands() -> list[PeqBand]:
    """10-band Hi-Fi parametric EQ layout initialized flat."""
    specs: list[tuple[str, FilterType, float, float]] = [
        ("b1", "LSQ", 32.0, 0.71),
        ("b2", "PK", 64.0, 1.20),
        ("b3", "PK", 125.0, 1.20),
        ("b4", "PK", 250.0, 1.41),
        ("b5", "PK", 500.0, 1.41),
        ("b6", "PK", 1000.0, 1.41),
        ("b7", "PK", 2000.0, 1.60),
        ("b8", "PK", 4000.0, 1.80),
        ("b9", "PK", 8000.0, 2.20),
        ("b10", "HSQ", 12000.0, 0.71),
    ]
    return [
        PeqBand(id=bid, enabled=True, filter_type=ft, freq=freq, gain=0.0, q=q)
        for bid, ft, freq, q in specs
    ]


class PeqConfig(BaseModel):
    enabled: bool = True
    auto_preamp: bool = True
    auto_preamp_margin_db: float = Field(default=0.5, ge=0.0, le=6.0)
    preamp_db: float = Field(default=0.0, ge=-24.0, le=12.0)
    bands: list[PeqBand] = Field(default_factory=default_peq_bands)


class CrossfeedConfig(BaseModel):
    enabled: bool = False
    preset: Literal["default", "cmoy", "jmeier", "custom"] = "default"
    fcut: float = Field(default=700.0, ge=300.0, le=2000.0)
    feed_db: float = Field(default=4.5, ge=1.0, le=15.0)


class TubeConfig(BaseModel):
    enabled: bool = False
    drive: float = Field(default=0.25, ge=0.0, le=1.0)
    mix: float = Field(default=0.40, ge=0.0, le=1.0)
    bias: float = Field(default=0.35, ge=0.0, le=1.0)
    oversample: bool = True


class SpatialConfig(BaseModel):
    balance_db: float = Field(default=0.0, ge=-12.0, le=12.0)
    delay_l_ms: float = Field(default=0.0, ge=0.0, le=5.0)
    delay_r_ms: float = Field(default=0.0, ge=0.0, le=5.0)
    stereo_width: float = Field(default=1.0, ge=0.0, le=1.6)
    mono: bool = False
    swap_lr: bool = False
    invert_l: bool = False
    invert_r: bool = False


class FirConfig(BaseModel):
    enabled: bool = False
    ir_name: str = ""
    ir_path: str = ""
    mix: float = Field(default=1.0, ge=0.0, le=1.0)
    auto_gain: bool = True
    gain_db: float = Field(default=0.0, ge=-18.0, le=18.0)


class LimiterConfig(BaseModel):
    enabled: bool = True
    ceiling_db: float = Field(default=-0.3, ge=-6.0, le=0.0)
    release_ms: float = Field(default=80.0, ge=10.0, le=500.0)


class DspProfile(BaseModel):
    name: str = "Studio Reference"
    category: str = ""
    description: str = ""
    headphone_model: str = ""
    target_name: str = "harman_oe_2018"
    peq: PeqConfig = Field(default_factory=PeqConfig)
    crossfeed: CrossfeedConfig = Field(default_factory=CrossfeedConfig)
    tube: TubeConfig = Field(default_factory=TubeConfig)
    spatial: SpatialConfig = Field(default_factory=SpatialConfig)
    fir: FirConfig = Field(default_factory=FirConfig)
    limiter: LimiterConfig = Field(default_factory=LimiterConfig)


class DspMasterState(BaseModel):
    bypass: bool = False
    active_slot: Literal["A", "B"] = "A"
    slot_a: DspProfile = Field(default_factory=lambda: DspProfile(name="Preset A · Reference"))
    slot_b: DspProfile = Field(default_factory=lambda: DspProfile(name="Preset B · Compare"))
    output_gain_db: float = Field(default=0.0, ge=-48.0, le=6.0)


class GeneratorState(BaseModel):
    enabled: bool = False
    mode: Literal[
        "sine",
        "sweep",
        "pink",
        "white",
        "polarity_in",
        "polarity_out",
        "left_only",
        "right_only",
        "audition_loop",
    ] = "sine"
    freq: float = Field(default=1000.0, ge=20.0, le=20000.0)
    level_db: float = Field(default=-18.0, ge=-60.0, le=-3.0)
    sweep_start: float = Field(default=20.0, ge=20.0, le=18000.0)
    sweep_end: float = Field(default=20000.0, ge=40.0, le=20000.0)
    sweep_duration_s: float = Field(default=12.0, ge=2.0, le=60.0)
    sweep_loop: bool = True


class AudioRoutingConfig(BaseModel):
    mode: Literal["player", "loopback", "bridge"] = "player"
    output_device_id: Optional[int] = None
    input_device_id: Optional[int] = None
    loopback_device_id: Optional[int] = None
    wasapi_exclusive: bool = False
    sample_rate: int = Field(default=48000, ge=44100, le=192000)
    block_size: int = Field(default=512, ge=64, le=4096)
    eq_apo_auto_sync: bool = False
    eq_apo_device_selector: str = "all"


class AutoEqRequest(BaseModel):
    headphone_id: Optional[str] = None
    custom_fr_text: Optional[str] = None
    target_id: str = "harman_oe_2018"
    num_bands: int = Field(default=10, ge=3, le=15)
    max_gain_db: float = Field(default=9.0, ge=1.0, le=18.0)
    bass_boost_db: float = Field(default=0.0, ge=-8.0, le=12.0)
    treble_tilt_db: float = Field(default=0.0, ge=-8.0, le=8.0)
    smooth_oct: float = Field(default=0.16, ge=0.0, le=0.5)
    apply_to_active: bool = True

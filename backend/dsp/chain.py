"""Master 64-bit Stereo Hi-Fi DSP Chain with click-free A/B, Bypass, and Blind ABX testing."""
from __future__ import annotations

import math
import random
import threading
from typing import Literal

import numpy as np

from backend.dsp.analyzer import SpectrumAndMeterAnalyzer
from backend.dsp.biquad import ParametricEqProcessor, compute_peq_response
from backend.dsp.convolver import PartitionedConvolver
from backend.dsp.enhancers import Bs2bCrossfeed, ClipGuardLimiter, SpatialProcessor, TubeWarmthProcessor
from backend.models import DspMasterState, DspProfile


class SingleSlotChain:
    """Complete 64-bit DSP chain for a single preset slot (Slot A or Slot B)."""

    def __init__(self, fs: float = 48000.0, block_size: int = 512) -> None:
        self.fs = float(fs)
        self.block_size = int(block_size)
        self.peq = ParametricEqProcessor(fs)
        self.convolver = PartitionedConvolver(fs, block_size)
        self.tube = TubeWarmthProcessor(fs)
        self.crossfeed = Bs2bCrossfeed(fs)
        self.spatial = SpatialProcessor(fs)
        self.limiter = ClipGuardLimiter(fs)

    def set_stream_params(self, fs: float, block_size: int, profile: DspProfile) -> None:
        self.fs = float(fs)
        self.block_size = int(block_size)
        self.peq.set_sample_rate(fs, profile.peq)
        self.convolver.set_stream_params(fs, block_size)
        self.tube.set_sample_rate(fs)
        self.crossfeed.set_sample_rate(fs)
        self.spatial.set_sample_rate(fs)
        self.limiter.set_sample_rate(fs)
        self.apply_profile(profile, smooth=False)

    def apply_profile(self, profile: DspProfile, smooth: bool = True) -> float:
        eff_preamp = self.peq.update_config(profile.peq, smooth=smooth)
        self.convolver.update_config(profile.fir)
        self.tube.update_config(profile.tube)
        self.crossfeed.update_config(profile.crossfeed)
        self.spatial.update_config(profile.spatial)
        self.limiter.update_config(profile.limiter)
        return eff_preamp

    def process(self, block: np.ndarray, output_gain_lin: float) -> tuple[np.ndarray, float]:
        x = self.peq.process(block)
        x = self.convolver.process(x)
        x = self.tube.process(x)
        x = self.crossfeed.process(x)
        x = self.spatial.process(x)
        x = x * output_gain_lin
        x = self.limiter.process(x)
        return x, self.limiter.last_gain_reduction_db


class AbxSession:
    """Statistically rigorous Blind ABX listening test tracker."""

    def __init__(self) -> None:
        self.active = False
        self.listening_to: Literal["A", "B", "X"] = "A"
        self._hidden_x: Literal["A", "B"] = "A"
        self.total_trials = 0
        self.correct_trials = 0
        self.history: list[dict] = []

    def start(self) -> dict:
        self.active = True
        self.total_trials = 0
        self.correct_trials = 0
        self.history = []
        self.listening_to = "X"
        self._hidden_x = random.choice(["A", "B"])
        return self.status()

    def stop(self) -> dict:
        self.active = False
        return self.status()

    def select(self, choice: Literal["A", "B", "X"]) -> dict:
        self.listening_to = choice
        return self.status()

    def submit_guess(self, guess: Literal["A", "B"]) -> dict:
        if not self.active:
            return self.status()
        correct = guess == self._hidden_x
        self.total_trials += 1
        if correct:
            self.correct_trials += 1
        self.history.append({
            "trial": self.total_trials,
            "guess": guess,
            "actual": self._hidden_x,
            "correct": correct,
        })
        self._hidden_x = random.choice(["A", "B"])
        return self.status()

    def effective_slot(self, fallback_slot: Literal["A", "B"]) -> Literal["A", "B"]:
        if not self.active:
            return fallback_slot
        if self.listening_to == "X":
            return self._hidden_x
        return self.listening_to

    @staticmethod
    def _binomial_pvalue(k: int, n: int) -> float:
        """One-tailed p-value P(X >= k) under H0: p = 0.5."""
        if n <= 0:
            return 1.0
        total = 0.0
        for i in range(k, n + 1):
            total += math.comb(n, i) * (0.5 ** n)
        return round(min(1.0, total), 4)

    def status(self) -> dict:
        return {
            "active": self.active,
            "listening_to": self.listening_to,
            "total_trials": self.total_trials,
            "correct_trials": self.correct_trials,
            "accuracy_pct": round(self.correct_trials / self.total_trials * 100.0, 1) if self.total_trials else 0.0,
            "p_value": self._binomial_pvalue(self.correct_trials, self.total_trials),
            "significant": self.total_trials >= 6 and self._binomial_pvalue(self.correct_trials, self.total_trials) <= 0.05,
            "history": self.history[-15:],
        }


class MasterDspEngine:
    """Thread-safe dual-slot (A/B) 64-bit DSP engine with click-free crossfade & telemetry."""

    def __init__(self, fs: float = 48000.0, block_size: int = 512) -> None:
        self.fs = float(fs)
        self.block_size = int(block_size)
        self._lock = threading.RLock()

        self.state = DspMasterState()
        self.chain_a = SingleSlotChain(fs, block_size)
        self.chain_b = SingleSlotChain(fs, block_size)
        self.analyzer = SpectrumAndMeterAnalyzer(fs)
        self.abx = AbxSession()

        self._last_mode_key: str = "A"
        self._prev_output_block: np.ndarray | None = None
        self.chain_a.apply_profile(self.state.slot_a, smooth=False)
        self.chain_b.apply_profile(self.state.slot_b, smooth=False)

    def set_stream_params(self, fs: float, block_size: int) -> None:
        with self._lock:
            self.fs = float(fs)
            self.block_size = int(block_size)
            self.chain_a.set_stream_params(fs, block_size, self.state.slot_a)
            self.chain_b.set_stream_params(fs, block_size, self.state.slot_b)
            self.analyzer.set_sample_rate(fs)

    def active_profile(self) -> DspProfile:
        return self.state.slot_a if self.state.active_slot == "A" else self.state.slot_b

    def active_chain(self) -> SingleSlotChain:
        return self.chain_a if self.state.active_slot == "A" else self.chain_b

    def update_state(self, new_state: DspMasterState) -> dict:
        with self._lock:
            self.state = new_state
            self.chain_a.apply_profile(self.state.slot_a, smooth=True)
            self.chain_b.apply_profile(self.state.slot_b, smooth=True)
            return self.get_full_response()

    def copy_slot(self, src: Literal["A", "B"], dst: Literal["A", "B"]) -> dict:
        with self._lock:
            src_prof = self.state.slot_a if src == "A" else self.state.slot_b
            copied = src_prof.model_copy(deep=True)
            copied.name = f"Preset {dst} · Copy of {src}"
            if dst == "A":
                self.state.slot_a = copied
                self.chain_a.apply_profile(copied, smooth=True)
            else:
                self.state.slot_b = copied
                self.chain_b.apply_profile(copied, smooth=True)
            return self.get_full_response()

    def get_full_response(self) -> dict:
        with self._lock:
            prof = self.active_profile()
            peq_resp = compute_peq_response(prof.peq, self.fs)
            tube_tel = TubeWarmthProcessor.compute_telemetry(prof.tube)
            ir_info = self.active_chain().convolver.get_ir_summary()
            return {
                "state": self.state.model_dump(),
                "peq_response": peq_resp,
                "tube_telemetry": tube_tel,
                "ir_summary": ir_info,
                "abx": self.abx.status(),
                "sample_rate": int(self.fs),
            }

    def process_block(self, block: np.ndarray) -> np.ndarray:
        """Process stereo float64 block (frames, 2) through active slot with click-free switching."""
        with self._lock:
            pre = np.asarray(block, dtype=np.float64)
            out_gain = 10.0 ** (self.state.output_gain_db / 20.0)

            if self.state.bypass:
                mode_key = "BYPASS"
                post = pre * out_gain
                gr_db = 0.0
            else:
                eff_slot = self.abx.effective_slot(self.state.active_slot)
                mode_key = eff_slot
                # Always keep active slot warm; if switching A<->B, process both for seamless crossfade
                if mode_key != self._last_mode_key:
                    out_a, gr_a = self.chain_a.process(pre, out_gain)
                    out_b, gr_b = self.chain_b.process(pre, out_gain)
                    new_out = out_a if mode_key == "A" else out_b
                    gr_db = gr_a if mode_key == "A" else gr_b
                    if self._last_mode_key == "BYPASS":
                        old_out = pre * out_gain
                    else:
                        old_out = out_a if self._last_mode_key == "A" else out_b
                    n = pre.shape[0]
                    fade = (0.5 * (1.0 - np.cos(np.linspace(0.0, math.pi, n, dtype=np.float64))))[:, None]
                    post = old_out * (1.0 - fade) + new_out * fade
                else:
                    chain = self.chain_a if mode_key == "A" else self.chain_b
                    post, gr_db = chain.process(pre, out_gain)

            if mode_key == "BYPASS" and self._last_mode_key != "BYPASS":
                # Smooth fade into bypass
                prev_chain = self.chain_a if self._last_mode_key == "A" else self.chain_b
                old_out, _ = prev_chain.process(pre, out_gain)
                n = pre.shape[0]
                fade = (0.5 * (1.0 - np.cos(np.linspace(0.0, math.pi, n, dtype=np.float64))))[:, None]
                post = old_out * (1.0 - fade) + post * fade

            self._last_mode_key = mode_key

        self.analyzer.feed(pre, post, limiter_gr_db=gr_db)
        return post

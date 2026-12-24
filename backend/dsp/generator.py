"""Precision acoustic signal generator: sine, log sweep, pink/white noise, polarity check & Hi-Fi reference audition track."""
from __future__ import annotations

import math
import numpy as np

from backend.models import GeneratorState


class AcousticSignalGenerator:
    """Zero-click float64 acoustic test signal & reference audition synthesizer."""

    def __init__(self, fs: float = 48000.0) -> None:
        self.fs = float(fs)
        self.cfg = GeneratorState()
        self._phase = 0.0
        self._sweep_t = 0.0
        self._current_freq = 1000.0
        self._audition_sample = 0
        self._rng = np.random.default_rng(2026)
        # Paul Kellet stereo pink noise state (7 poles per channel)
        self._pink_b = np.zeros((7, 2), dtype=np.float64)
        # Smooth frequency & level slewing to avoid zipper noise
        self._cur_level = 10.0 ** (-18.0 / 20.0)

    def set_sample_rate(self, fs: float) -> None:
        self.fs = float(fs)

    def update_config(self, cfg: GeneratorState) -> None:
        was_enabled = self.cfg.enabled
        old_mode = self.cfg.mode
        self.cfg = cfg
        if (not was_enabled and cfg.enabled) or (old_mode != cfg.mode and cfg.mode == "sweep"):
            self._sweep_t = 0.0
        if cfg.mode != "sweep":
            self._current_freq = cfg.freq

    @property
    def current_freq(self) -> float:
        return round(self._current_freq, 1)

    def _gen_pink(self, frames: int) -> np.ndarray:
        """Accurate -3 dB/octave stereo decorrelated pink noise (Paul Kellet filter)."""
        white = self._rng.standard_normal((frames, 2)) * 0.18
        out = np.empty((frames, 2), dtype=np.float64)
        b0, b1, b2, b3, b4, b5, b6 = self._pink_b
        for i in range(frames):
            w = white[i]
            b0 = 0.99886 * b0 + w * 0.0555179
            b1 = 0.99332 * b1 + w * 0.0750759
            b2 = 0.96900 * b2 + w * 0.1538520
            b3 = 0.86650 * b3 + w * 0.3104856
            b4 = 0.55000 * b4 + w * 0.5329522
            b5 = -0.7616 * b5 - w * 0.0168980
            out[i] = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + w * 0.5362) * 0.18
            b6 = w * 0.115926
        self._pink_b[:] = [b0, b1, b2, b3, b4, b5, b6]
        return out

    def _gen_hifi_audition_loop(self, frames: int) -> np.ndarray:
        """
        Procedural full-spectrum stereo Hi-Fi acoustic audition loop (8-second cycle):
        - Sub-bass & bass warmth (41 Hz -> 65 Hz -> 55 Hz -> 49 Hz)
        - Lush Rhodes electric piano stereo chords (midrange timbre & vocal-band clarity)
        - Stereo-panned acoustic harp/pluck harmonics (tests BS2B Crossfeed & imaging!)
        - Delicate brushed hi-hat / air shimmer (6 kHz - 16 kHz treble & sibilance test)
        """
        idx = self._audition_sample + np.arange(frames, dtype=np.float64)
        self._audition_sample = int((self._audition_sample + frames) % int(self.fs * 8.0))
        t = idx / self.fs
        loop_t = np.mod(t, 8.0)

        # 4-chord progression (2s each): Fmaj9 -> Em7 -> Dm9 -> Cmaj9
        bar = np.floor(loop_t / 2.0).astype(int)
        bar_t = np.mod(loop_t, 2.0)

        bass_freqs = np.array([43.65, 41.20, 36.71, 32.70])  # F1, E1, D1, C1 (sub-bass extension!)
        chord_sets = np.array([
            [174.61, 220.00, 261.63, 329.63, 392.00],  # Fmaj9
            [164.81, 196.00, 246.94, 293.66, 392.00],  # Em7
            [146.83, 174.61, 220.00, 261.63, 329.63],  # Dm9
            [130.81, 164.81, 196.00, 246.94, 293.66],  # Cmaj9
        ])

        f_bass = bass_freqs[bar]
        bass_env = np.exp(-bar_t * 1.15) * np.minimum(bar_t / 0.015, 1.0)
        # Upright bass fundamental + warm 2nd/3rd harmonic
        sub = (
            0.34 * np.sin(2.0 * np.pi * f_bass * loop_t)
            + 0.16 * np.sin(2.0 * np.pi * 2.0 * f_bass * loop_t)
            + 0.06 * np.sin(2.0 * np.pi * 3.0 * f_bass * loop_t)
        ) * bass_env

        # Rhodes stereo electric piano pad (subtle L/R detuning & pan)
        pad_l = np.zeros(frames, dtype=np.float64)
        pad_r = np.zeros(frames, dtype=np.float64)
        chord_env = np.exp(-bar_t * 0.75) * np.minimum(bar_t / 0.025, 1.0)
        pans = [-0.55, -0.25, 0.0, 0.3, 0.6]
        for k in range(5):
            fk = chord_sets[bar, k]
            # Warm Rhodes bell + fundamental
            voice = (
                0.085 * np.sin(2.0 * np.pi * fk * loop_t)
                + 0.025 * np.sin(2.0 * np.pi * 2.0 * fk * loop_t) * np.exp(-bar_t * 2.5)
                + 0.012 * np.sin(2.0 * np.pi * 4.0 * fk * loop_t) * np.exp(-bar_t * 6.0)
            ) * chord_env
            p = pans[k]
            pad_l += voice * (0.5 * (1.0 - p))
            pad_r += voice * (0.5 * (1.0 + p))

        # Stereo-panned acoustic pluck arpeggio (0.25s steps, hard L/R imaging test!)
        step_idx = np.floor(loop_t / 0.25).astype(int)
        step_t = np.mod(loop_t, 0.25)
        pluck_note = chord_sets[bar, step_idx % 5] * 2.0  # 1 octave up (300 Hz - 1.6 kHz)
        pluck_env = np.exp(-step_t * 14.0) * np.minimum(step_t / 0.003, 1.0)
        pluck = (
            0.09 * np.sin(2.0 * np.pi * pluck_note * loop_t)
            + 0.045 * np.sin(2.0 * np.pi * 2.0 * pluck_note * loop_t) * np.exp(-step_t * 20.0)
            + 0.02 * np.sin(2.0 * np.pi * 3.0 * pluck_note * loop_t) * np.exp(-step_t * 28.0)
        ) * pluck_env
        # Alternate L/R panning to dramatically showcase BS2B Crossfeed!
        is_left = (step_idx % 2) == 0
        pluck_l = pluck * np.where(is_left, 0.88, 0.12)
        pluck_r = pluck * np.where(is_left, 0.12, 0.88)

        # Crisp brushed cymbal / transient air (tests 6k-15k Hz treble extension)
        hat_t = np.mod(loop_t, 0.5)
        hat_env = np.exp(-hat_t * 32.0) * np.minimum(hat_t / 0.002, 1.0)
        raw_n = self._rng.standard_normal((frames, 2))
        # High-frequency difference filter (hp emphasis > 6 kHz)
        hf_l = np.diff(raw_n[:, 0], prepend=0.0)
        hf_r = np.diff(raw_n[:, 1], prepend=0.0)
        air_l = hf_l * 0.032 * hat_env
        air_r = hf_r * 0.032 * hat_env

        out = np.empty((frames, 2), dtype=np.float64)
        out[:, 0] = sub + pad_l + pluck_l + air_l
        out[:, 1] = sub + pad_r + pluck_r + air_r
        return out * 1.15

    def generate(self, frames: int) -> np.ndarray:
        """Generate float64 stereo block of shape (frames, 2)."""
        if not self.cfg.enabled:
            return np.zeros((frames, 2), dtype=np.float64)

        target_lvl = 10.0 ** (float(np.clip(self.cfg.level_db, -60.0, -3.0)) / 20.0)
        levels = np.linspace(self._cur_level, target_lvl, frames, dtype=np.float64)
        self._cur_level = target_lvl

        mode = self.cfg.mode

        if mode == "audition_loop":
            # Audition loop gets a comfortable listening scale relative to level_db
            out = self._gen_hifi_audition_loop(frames)
            return out * (levels[:, None] * 2.4)

        if mode == "sine":
            f = float(np.clip(self.cfg.freq, 20.0, 20000.0))
            self._current_freq = f
            inc = 2.0 * math.pi * f / self.fs
            phases = self._phase + inc * np.arange(frames, dtype=np.float64)
            self._phase = float((self._phase + inc * frames) % (2.0 * math.pi))
            s = np.sin(phases) * levels
            return np.column_stack([s, s])

        if mode == "sweep":
            f0 = float(np.clip(self.cfg.sweep_start, 20.0, 19000.0))
            f1 = float(np.clip(self.cfg.sweep_end, f0 + 10.0, 20000.0))
            dur = float(np.clip(self.cfg.sweep_duration_s, 1.0, 60.0))
            k = math.log(f1 / f0) / dur
            dt = np.arange(frames, dtype=np.float64) / self.fs
            t_vals = self._sweep_t + dt
            if self.cfg.sweep_loop:
                t_vals = np.mod(t_vals, dur)
            else:
                t_vals = np.minimum(t_vals, dur)
            inst_freqs = f0 * np.exp(k * t_vals)
            self._current_freq = float(inst_freqs[-1])
            dphi = 2.0 * np.pi * inst_freqs / self.fs
            phases = self._phase + np.cumsum(dphi)
            self._phase = float(phases[-1] % (2.0 * math.pi))
            self._sweep_t = float((self._sweep_t + frames / self.fs) % dur) if self.cfg.sweep_loop else min(self._sweep_t + frames / self.fs, dur)
            s = np.sin(phases) * levels
            return np.column_stack([s, s])

        if mode == "pink":
            return self._gen_pink(frames) * levels[:, None]

        if mode == "white":
            return self._rng.standard_normal((frames, 2)) * (0.28 * levels[:, None])

        if mode in ("polarity_in", "polarity_out"):
            # Warm pulsed 220Hz + 440Hz tone so in-phase vs out-of-phase is unmistakable
            inc = 2.0 * math.pi * 220.0 / self.fs
            phases = self._phase + inc * np.arange(frames, dtype=np.float64)
            self._phase = float((self._phase + inc * frames) % (2.0 * math.pi))
            s = (0.7 * np.sin(phases) + 0.3 * np.sin(2.0 * phases)) * levels
            self._current_freq = 220.0
            if mode == "polarity_out":
                return np.column_stack([s, -s])
            return np.column_stack([s, s])

        if mode in ("left_only", "right_only"):
            inc = 2.0 * math.pi * 440.0 / self.fs
            phases = self._phase + inc * np.arange(frames, dtype=np.float64)
            self._phase = float((self._phase + inc * frames) % (2.0 * math.pi))
            s = np.sin(phases) * levels
            z = np.zeros(frames, dtype=np.float64)
            self._current_freq = 440.0
            return np.column_stack([s, z]) if mode == "left_only" else np.column_stack([z, s])

        return np.zeros((frames, 2), dtype=np.float64)

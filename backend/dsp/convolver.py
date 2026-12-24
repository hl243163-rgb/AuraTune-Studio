"""Real-time float64 Uniformly Partitioned FFT Stereo Convolver & Linear/Minimum-Phase FIR Exporter."""
from __future__ import annotations

import io
import math
from math import gcd
from pathlib import Path
from typing import Literal

import numpy as np
import soundfile as sf
from scipy.signal import minimum_phase, resample_poly

from backend.dsp.biquad import LOG_FREQ_GRID, compute_peq_response
from backend.models import FirConfig, PeqConfig


class PartitionedConvolver:
    """Zero-artifact uniformly partitioned overlap-save FFT stereo convolver (float64)."""

    def __init__(self, fs: float = 48000.0, block_size: int = 512) -> None:
        self.fs = float(fs)
        self.part_size = int(block_size)
        self.fft_size = self.part_size * 2
        self.cfg = FirConfig()

        # Raw loaded IR (at original sample rate) so we can re-resample if fs changes
        self._raw_ir: np.ndarray | None = None
        self._raw_fs: int = int(fs)
        self._ir_name: str = ""
        self._ir_path: str = ""

        # Resampled & partitioned frequency-domain IR
        self._ir_resampled: np.ndarray | None = None
        self._H_parts: np.ndarray | None = None  # shape (num_parts, 2, fft_bins)
        self._num_parts: int = 0
        self._auto_gain_lin: float = 1.0

        # Streaming overlap-save ring buffers
        self._in_ring = np.zeros((self.fft_size, 2), dtype=np.float64)
        self._fdl: np.ndarray | None = None  # shape (num_parts, 2, fft_bins)
        self._fdl_pos: int = 0
        self._pending_in = np.zeros((0, 2), dtype=np.float64)
        self._pending_out = np.zeros((0, 2), dtype=np.float64)

    def set_stream_params(self, fs: float, block_size: int) -> None:
        self.fs = float(fs)
        self.part_size = int(max(64, block_size))
        self.fft_size = self.part_size * 2
        self._in_ring = np.zeros((self.fft_size, 2), dtype=np.float64)
        self._pending_in = np.zeros((0, 2), dtype=np.float64)
        self._pending_out = np.zeros((0, 2), dtype=np.float64)
        if self._raw_ir is not None:
            self._prepare_partitions()

    def update_config(self, cfg: FirConfig) -> None:
        self.cfg = cfg

    def clear_ir(self) -> None:
        self._raw_ir = None
        self._ir_resampled = None
        self._H_parts = None
        self._fdl = None
        self._num_parts = 0
        self._ir_name = ""
        self._ir_path = ""

    def load_ir_array(self, ir: np.ndarray, ir_fs: int, name: str, path: str = "") -> dict:
        """Load mono or stereo impulse response numpy array and prepare FFT partitions."""
        arr = np.asarray(ir, dtype=np.float64)
        if arr.ndim == 1:
            arr = np.column_stack([arr, arr])
        elif arr.shape[1] == 1:
            arr = np.column_stack([arr[:, 0], arr[:, 0]])
        elif arr.shape[1] > 2:
            arr = arr[:, :2]

        # Cap IR length at 4.0 seconds for safe real-time CPU headroom
        max_len = int(ir_fs * 4.0)
        if arr.shape[0] > max_len:
            arr = arr[:max_len]

        self._raw_ir = arr
        self._raw_fs = int(ir_fs)
        self._ir_name = name
        self._ir_path = path
        self._prepare_partitions()
        return self.get_ir_summary()

    def load_ir_file(self, path: str | Path) -> dict:
        p = Path(path)
        data, sr = sf.read(str(p), dtype="float64", always_2d=True)
        return self.load_ir_array(data, int(sr), name=p.name, path=str(p))

    def load_ir_bytes(self, raw_bytes: bytes, filename: str) -> dict:
        data, sr = sf.read(io.BytesIO(raw_bytes), dtype="float64", always_2d=True)
        return self.load_ir_array(data, int(sr), name=filename, path="")

    def load_builtin_preset(self, preset_id: str) -> dict:
        """Synthesize high-craft acoustic/linear-phase impulse responses on demand."""
        fs = int(self.fs)
        if preset_id == "nearfield_studio":
            ir = synthesize_nearfield_studio_ir(fs)
            return self.load_ir_array(ir, fs, name="Nearfield Studio Control Room (Built-in)")
        if preset_id == "linear_sub_tight":
            ir = synthesize_linear_sub_tightener_ir(fs)
            return self.load_ir_array(ir, fs, name="Linear-Phase Sub-Bass Tightener (Built-in)")
        if preset_id == "concert_hall":
            ir = synthesize_concert_hall_ir(fs)
            return self.load_ir_array(ir, fs, name="Warm Mastering Room Ambience (Built-in)")
        raise ValueError(f"Unknown built-in IR preset: {preset_id}")

    def _prepare_partitions(self) -> None:
        if self._raw_ir is None or len(self._raw_ir) == 0:
            self._H_parts = None
            self._num_parts = 0
            return

        ir = self._raw_ir
        if self._raw_fs != int(self.fs):
            g = gcd(int(self.fs), self._raw_fs)
            up = int(self.fs) // g
            down = self._raw_fs // g
            ir_l = resample_poly(ir[:, 0], up, down)
            ir_r = resample_poly(ir[:, 1], up, down)
            ir = np.column_stack([ir_l, ir_r]).astype(np.float64)

        self._ir_resampled = ir
        # Compute auto-gain normalization so 1 kHz / broadband RMS gain is ~0 dB
        n_fft_norm = max(4096, 1 << (len(ir) - 1).bit_length())
        spec_l = np.abs(np.fft.rfft(ir[:, 0], n=n_fft_norm))
        spec_r = np.abs(np.fft.rfft(ir[:, 1], n=n_fft_norm))
        freqs = np.fft.rfftfreq(n_fft_norm, d=1.0 / self.fs)
        mid_mask = (freqs >= 250.0) & (freqs <= 2500.0)
        mid_avg = float(np.sqrt(0.5 * (np.mean(spec_l[mid_mask] ** 2) + np.mean(spec_r[mid_mask] ** 2))))
        self._auto_gain_lin = 1.0 / max(mid_avg, 1e-4)
        self._auto_gain_lin = float(np.clip(self._auto_gain_lin, 0.05, 20.0))

        # Partition IR into chunks of part_size
        p = self.part_size
        num_parts = max(1, math.ceil(ir.shape[0] / p))
        padded_len = num_parts * p
        padded = np.zeros((padded_len, 2), dtype=np.float64)
        padded[: ir.shape[0]] = ir

        fft_bins = self.fft_size // 2 + 1
        H_parts = np.zeros((num_parts, 2, fft_bins), dtype=np.complex128)
        for k in range(num_parts):
            chunk = padded[k * p : (k + 1) * p]
            buf = np.zeros((self.fft_size, 2), dtype=np.float64)
            buf[:p] = chunk
            H_parts[k, 0] = np.fft.rfft(buf[:, 0])
            H_parts[k, 1] = np.fft.rfft(buf[:, 1])

        self._H_parts = H_parts
        self._num_parts = num_parts
        self._fdl = np.zeros((num_parts, 2, fft_bins), dtype=np.complex128)
        self._fdl_pos = 0
        self._in_ring = np.zeros((self.fft_size, 2), dtype=np.float64)
        self._pending_in = np.zeros((0, 2), dtype=np.float64)
        self._pending_out = np.zeros((0, 2), dtype=np.float64)

    def reset(self) -> None:
        self._in_ring.fill(0.0)
        if self._fdl is not None:
            self._fdl.fill(0.0)
        self._fdl_pos = 0
        self._pending_in = np.zeros((0, 2), dtype=np.float64)
        self._pending_out = np.zeros((0, 2), dtype=np.float64)

    def _process_partition(self, chunk: np.ndarray) -> np.ndarray:
        """Process exactly self.part_size stereo frames via Overlap-Save FDL."""
        p = self.part_size
        self._in_ring[:p] = self._in_ring[p:]
        self._in_ring[p:] = chunk

        assert self._fdl is not None and self._H_parts is not None
        self._fdl[self._fdl_pos, 0] = np.fft.rfft(self._in_ring[:, 0])
        self._fdl[self._fdl_pos, 1] = np.fft.rfft(self._in_ring[:, 1])

        # Circularly index FDL from newest to oldest partition
        indices = (self._fdl_pos - np.arange(self._num_parts)) % self._num_parts
        Y = np.sum(self._fdl[indices] * self._H_parts, axis=0)  # shape (2, fft_bins)

        self._fdl_pos = (self._fdl_pos + 1) % self._num_parts

        out = np.empty((p, 2), dtype=np.float64)
        out[:, 0] = np.fft.irfft(Y[0], n=self.fft_size)[p:]
        out[:, 1] = np.fft.irfft(Y[1], n=self.fft_size)[p:]
        return out

    def process(self, block: np.ndarray) -> np.ndarray:
        if not self.cfg.enabled or self._H_parts is None or self._fdl is None:
            return block

        n = block.shape[0]
        if n == self.part_size and len(self._pending_in) == 0:
            wet = self._process_partition(block)
        else:
            # Handle arbitrary block sizes seamlessly
            self._pending_in = np.vstack([self._pending_in, block])
            outs = []
            while len(self._pending_in) >= self.part_size:
                chunk = self._pending_in[: self.part_size]
                self._pending_in = self._pending_in[self.part_size :]
                outs.append(self._process_partition(chunk))
            if outs:
                self._pending_out = np.vstack([self._pending_out, *outs])
            if len(self._pending_out) >= n:
                wet = self._pending_out[:n]
                self._pending_out = self._pending_out[n:]
            else:
                wet = np.zeros_like(block)

        gain = (self._auto_gain_lin if self.cfg.auto_gain else 1.0) * (10.0 ** (self.cfg.gain_db / 20.0))
        mix = float(np.clip(self.cfg.mix, 0.0, 1.0))
        return block * (1.0 - mix) + (wet * gain) * mix

    def get_ir_summary(self) -> dict:
        """Return waveform envelope & magnitude spectrum for UI inspection."""
        if self._ir_resampled is None:
            return {
                "loaded": False,
                "name": "",
                "path": "",
                "length_samples": 0,
                "duration_ms": 0.0,
                "sample_rate": int(self.fs),
                "auto_gain_db": 0.0,
                "waveform": [],
                "spectrum_freqs": [],
                "spectrum_db": [],
            }

        ir = self._ir_resampled
        n = ir.shape[0]
        mono = 0.5 * (ir[:, 0] + ir[:, 1])

        # Downsample waveform to 180 display bins
        bins = 180
        if n <= bins:
            wf = mono.tolist()
        else:
            step = n / bins
            wf = [
                float(mono[int(i * step) : max(int((i + 1) * step), int(i * step) + 1)][
                    np.argmax(np.abs(mono[int(i * step) : max(int((i + 1) * step), int(i * step) + 1)]))
                ])
                for i in range(bins)
            ]
        peak = max(max(abs(v) for v in wf), 1e-9)
        wf_norm = [round(v / peak, 4) for v in wf]

        n_fft = max(8192, 1 << (n - 1).bit_length())
        spec = np.abs(np.fft.rfft(mono * self._auto_gain_lin, n=n_fft))
        f_fft = np.fft.rfftfreq(n_fft, d=1.0 / self.fs)
        spec_interp = np.interp(LOG_FREQ_GRID, f_fft, spec)
        spec_db = 20.0 * np.log10(np.maximum(spec_interp, 1e-6))

        return {
            "loaded": True,
            "name": self._ir_name,
            "path": self._ir_path,
            "length_samples": n,
            "duration_ms": round(n / self.fs * 1000.0, 1),
            "sample_rate": int(self.fs),
            "auto_gain_db": round(20.0 * math.log10(max(self._auto_gain_lin, 1e-6)), 2),
            "waveform": wf_norm,
            "spectrum_freqs": np.round(LOG_FREQ_GRID, 2).tolist(),
            "spectrum_db": np.round(np.clip(spec_db, -36.0, 24.0), 2).tolist(),
        }


def synthesize_nearfield_studio_ir(fs: int = 48000) -> np.ndarray:
    """Natural acoustic studio control room early-reflection stereo IR (~55ms)."""
    rng = np.random.default_rng(42)
    length = int(0.065 * fs)
    ir = np.zeros((length, 2), dtype=np.float64)
    # Direct crisp impulse
    ir[0, 0] = 1.0
    ir[0, 1] = 1.0
    # Subtle contralateral acoustic crosstalk (speaker-to-opposite-ear ~0.26 ms delay)
    itd = max(1, int(0.00026 * fs))
    ir[itd, 0] += 0.14
    ir[itd, 1] += 0.14
    # Discrete studio early reflections (desk, side walls, ceiling)
    reflections = [
        (0.0032, 0.08, 0.06),
        (0.0058, 0.05, 0.075),
        (0.0094, 0.06, 0.045),
        (0.0145, 0.04, 0.05),
        (0.0210, 0.03, 0.032),
        (0.0295, 0.02, 0.022),
    ]
    for delay_s, gl, gr in reflections:
        idx = int(delay_s * fs)
        if idx < length:
            ir[idx, 0] += gl
            ir[idx, 1] += gr
    # Gentle air-damped diffuse tail
    t = np.arange(length, dtype=np.float64) / fs
    env = np.exp(-t / 0.016) * (t > 0.004)
    noise = rng.standard_normal((length, 2)) * 0.015 * env[:, None]
    # Simple 1-pole low-pass on diffuse tail for warm room tone
    for ch in (0, 1):
        acc = 0.0
        for i in range(length):
            acc = 0.72 * acc + 0.28 * noise[i, ch]
            ir[i, ch] += acc
    return ir


def synthesize_linear_sub_tightener_ir(fs: int = 48000, taps: int = 4097) -> np.ndarray:
    """Linear-phase FIR sub-bass clarity & rumble-control contour."""
    n_fft = 8192
    freqs = np.fft.rfftfreq(n_fft, d=1.0 / fs)
    # Gentle +1.8 dB sub-bass shelf at 45 Hz with tight rolloff below 22 Hz & airy +0.8 dB above 12 kHz
    mag_db = np.zeros_like(freqs)
    mag_db += -12.0 * (1.0 / (1.0 + (freqs / 18.0) ** 4))
    mag_db += 1.8 * np.exp(-0.5 * ((np.log2(np.maximum(freqs, 1.0) / 48.0)) / 0.65) ** 2)
    mag_db += -1.0 * np.exp(-0.5 * ((np.log2(np.maximum(freqs, 1.0) / 180.0)) / 0.55) ** 2)
    mag_db += 0.8 * (1.0 / (1.0 + (12000.0 / np.maximum(freqs, 1.0)) ** 3))
    mag_lin = 10.0 ** (mag_db / 20.0)

    h_full = np.fft.irfft(mag_lin, n=n_fft)
    h_shift = np.fft.fftshift(h_full)
    mid = n_fft // 2
    half = taps // 2
    h = h_shift[mid - half : mid + half + 1] * np.kaiser(taps, 8.0)
    return np.column_stack([h, h]).astype(np.float64)


def synthesize_concert_hall_ir(fs: int = 48000) -> np.ndarray:
    """Tasteful warm acoustic hall ambience IR (~220ms) to open up dry IEM staging."""
    rng = np.random.default_rng(108)
    length = int(0.24 * fs)
    ir = np.zeros((length, 2), dtype=np.float64)
    ir[0, 0] = 1.0
    ir[0, 1] = 1.0
    t = np.arange(length, dtype=np.float64) / fs
    pre_delay = t > 0.012
    env = np.exp(-np.maximum(t - 0.012, 0.0) / 0.068) * pre_delay
    noise = rng.standard_normal((length, 2)) * 0.032 * env[:, None]
    for ch in (0, 1):
        acc = 0.0
        for i in range(length):
            acc = 0.82 * acc + 0.18 * noise[i, ch]
            ir[i, ch] += acc
    return ir


def export_peq_to_fir_wav(
    peq: PeqConfig,
    fs: int = 48000,
    taps: int = 8192,
    phase_mode: Literal["linear", "minimum"] = "linear",
) -> bytes:
    """Synthesize a high-precision Linear-Phase or Minimum-Phase FIR .wav from current PEQ."""
    taps = int(np.clip(taps, 512, 65536))
    if taps % 2 == 0:
        taps += 1  # Odd length for exact symmetric Type-I linear phase

    n_fft = 1 << (taps * 2 - 1).bit_length()
    freqs = np.fft.rfftfreq(n_fft, d=1.0 / fs)
    safe_freqs = np.maximum(freqs, 10.0)

    resp = compute_peq_response(peq, float(fs), freqs=safe_freqs)
    mag_db = np.asarray(resp["total_mag_db"], dtype=np.float64)
    mag_lin = 10.0 ** (mag_db / 20.0)
    mag_lin[0] = mag_lin[1]

    # Symmetric zero-phase impulse via IFFT + Kaiser window
    h_full = np.fft.irfft(mag_lin, n=n_fft)
    h_shift = np.fft.fftshift(h_full)
    mid = n_fft // 2
    half = taps // 2
    h_lin = h_shift[mid - half : mid + half + 1] * np.kaiser(taps, 8.6)

    if phase_mode == "minimum":
        # Convert linear-phase FIR to minimum-phase FIR via real cepstrum (half-length)
        h_out = minimum_phase(h_lin, method="homomorphic")
        # Pad or keep clean float32 stereo WAV
    else:
        h_out = h_lin

    stereo = np.column_stack([h_out, h_out]).astype(np.float32)
    buf = io.BytesIO()
    sf.write(buf, stereo, fs, format="WAV", subtype="FLOAT")
    return buf.getvalue()

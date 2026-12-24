"""Real-time Windows WASAPI/PortAudio engine: Lossless Hi-Fi Player, Signal Generator & System-Wide Bridge."""
from __future__ import annotations

import io
import math
import threading
from math import gcd
from pathlib import Path
from typing import Optional

import numpy as np
import sounddevice as sd
import soundfile as sf
from scipy.signal import resample_poly

from backend.dsp.chain import MasterDspEngine
from backend.dsp.generator import AcousticSignalGenerator
from backend.models import AudioRoutingConfig, GeneratorState

VIRTUAL_HINTS = ("vb-audio", "cable", "virtual", "voicemeeter", "loopback", "mirroring", "stereo mix", "立体声混音", "nahimic")
DAC_HINTS = ("nicehck", "hifi", "usb", "dac", "fiio", "moondrop", "topping", "smsl", "ifi", "qudelix", "dragonfly", "hiby", "shanling", "headphone", "耳机", "realtek")


class LosslessTrackPlayer:
    """Thread-safe in-memory lossless stereo audio player (FLAC / WAV / AIFF / OGG / MP3)."""

    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._raw_data: Optional[np.ndarray] = None
        self._raw_sr: int = 48000
        self._data: Optional[np.ndarray] = None  # Resampled float64 stereo at stream_sr
        self._stream_sr: int = 48000

        self.filename: str = ""
        self.format_info: str = ""
        self.orig_sr: int = 0
        self.orig_channels: int = 0
        self.duration_s: float = 0.0
        self.pos: int = 0
        self.playing: bool = False
        self.loop: bool = True
        self.waveform: list[float] = []

    def _prepare_for_sr(self, stream_sr: int) -> None:
        self._stream_sr = int(stream_sr)
        if self._raw_data is None:
            self._data = None
            return
        if self._raw_sr == self._stream_sr:
            self._data = self._raw_data
        else:
            g = gcd(self._stream_sr, self._raw_sr)
            up = self._stream_sr // g
            down = self._raw_sr // g
            l_ch = resample_poly(self._raw_data[:, 0], up, down)
            r_ch = resample_poly(self._raw_data[:, 1], up, down)
            self._data = np.column_stack([l_ch, r_ch]).astype(np.float64)
        self.pos = min(self.pos, max(0, len(self._data) - 1))

    def set_stream_sr(self, stream_sr: int) -> None:
        with self._lock:
            if stream_sr != self._stream_sr:
                ratio = (self.pos / max(len(self._data), 1)) if self._data is not None else 0.0
                self._prepare_for_sr(stream_sr)
                if self._data is not None:
                    self.pos = int(ratio * len(self._data))

    def load_bytes(self, raw_bytes: bytes, filename: str, stream_sr: int) -> dict:
        with sf.SoundFile(io.BytesIO(raw_bytes)) as f:
            sr = int(f.samplerate)
            ch = int(f.channels)
            fmt = f"{f.format} · {f.subtype}"
            data = f.read(dtype="float64", always_2d=True)
        return self._store_track(data, sr, ch, fmt, filename, stream_sr)

    def load_file(self, path: str | Path, stream_sr: int) -> dict:
        p = Path(path)
        with sf.SoundFile(str(p)) as f:
            sr = int(f.samplerate)
            ch = int(f.channels)
            fmt = f"{f.format} · {f.subtype}"
            data = f.read(dtype="float64", always_2d=True)
        return self._store_track(data, sr, ch, fmt, p.name, stream_sr)

    def _store_track(
        self,
        data: np.ndarray,
        sr: int,
        ch: int,
        fmt: str,
        filename: str,
        stream_sr: int,
    ) -> dict:
        if data.shape[1] == 1:
            stereo = np.column_stack([data[:, 0], data[:, 0]])
        else:
            stereo = data[:, :2].copy()

        # Build 160-bar waveform overview
        mono = 0.5 * (stereo[:, 0] + stereo[:, 1])
        bins = 160
        n = len(mono)
        if n >= bins:
            step = n // bins
            wf = [float(np.max(np.abs(mono[i * step : (i + 1) * step]))) for i in range(bins)]
        else:
            wf = [float(abs(v)) for v in mono]
        pk = max(max(wf) if wf else 1.0, 1e-6)
        wf_norm = [round(v / pk, 3) for v in wf]

        with self._lock:
            self._raw_data = stereo
            self._raw_sr = sr
            self.filename = filename
            self.format_info = fmt
            self.orig_sr = sr
            self.orig_channels = ch
            self.duration_s = round(len(stereo) / sr, 2)
            self.pos = 0
            self.waveform = wf_norm
            self._prepare_for_sr(stream_sr)
            self.playing = True
        return self.status()

    def control(self, action: str, position_s: Optional[float] = None, loop: Optional[bool] = None) -> dict:
        with self._lock:
            if loop is not None:
                self.loop = bool(loop)
            if action == "play" and self._data is not None:
                self.playing = True
            elif action == "pause":
                self.playing = False
            elif action == "stop":
                self.playing = False
                self.pos = 0
            elif action == "seek" and position_s is not None and self._data is not None:
                target = int(np.clip(position_s * self._stream_sr, 0, max(0, len(self._data) - 1)))
                self.pos = target
        return self.status()

    def read_block(self, frames: int) -> np.ndarray:
        with self._lock:
            if not self.playing or self._data is None or len(self._data) == 0:
                return np.zeros((frames, 2), dtype=np.float64)

            total = len(self._data)
            out = np.zeros((frames, 2), dtype=np.float64)
            filled = 0
            while filled < frames:
                rem = frames - filled
                avail = total - self.pos
                take = min(rem, avail)
                out[filled : filled + take] = self._data[self.pos : self.pos + take]
                self.pos += take
                filled += take
                if self.pos >= total:
                    if self.loop:
                        self.pos = 0
                    else:
                        self.playing = False
                        self.pos = 0
                        break
            return out

    def status(self) -> dict:
        with self._lock:
            pos_s = (self.pos / self._stream_sr) if (self._data is not None and self._stream_sr > 0) else 0.0
            return {
                "loaded": self._data is not None,
                "filename": self.filename,
                "format_info": self.format_info,
                "orig_sr": self.orig_sr,
                "orig_channels": self.orig_channels,
                "duration_s": self.duration_s,
                "position_s": round(pos_s, 2),
                "playing": self.playing,
                "loop": self.loop,
                "waveform": self.waveform,
            }


class AudioEngineController:
    """Manages live Windows PortAudio/WASAPI audio streams feeding MasterDspEngine."""

    def __init__(self, dsp: MasterDspEngine) -> None:
        self.dsp = dsp
        self.player = LosslessTrackPlayer()
        self.generator = AcousticSignalGenerator(dsp.fs)
        self.routing = AudioRoutingConfig()

        self._lock = threading.RLock()
        self._out_stream: Optional[sd.OutputStream] = None
        self._in_stream: Optional[sd.InputStream] = None
        self._running = False
        self._actual_sr = 48000
        self._actual_block = 512
        self._actual_exclusive = False
        self._actual_out_name = ""
        self._actual_in_name = ""
        self._latency_ms = 0.0
        self._xrun_count = 0
        self._last_error = ""

        # Lock-free-style ring buffer for duplex system bridge (supports decoupled input/output clocks!)
        self._ring_cap = 32768
        self._bridge_ring = np.zeros((self._ring_cap, 2), dtype=np.float64)
        self._ring_w = 0
        self._ring_r = 0
        self._ring_lock = threading.Lock()

        # Select sensible default output device (prefer WASAPI USB DAC or default WASAPI output)
        self._select_default_devices()

    def list_devices(self) -> dict:
        """Enumerate Windows audio devices, grouping and tagging WASAPI, USB DACs, and Virtual Cables."""
        hostapis = sd.query_hostapis()
        wasapi_idx = next((i for i, h in enumerate(hostapis) if "WASAPI" in h["name"].upper()), None)
        default_in, default_out = sd.default.device

        outputs: list[dict] = []
        inputs: list[dict] = []

        for idx, dev in enumerate(sd.query_devices()):
            api_idx = dev["hostapi"]
            api_name = hostapis[api_idx]["name"]
            is_wasapi = api_idx == wasapi_idx
            name = str(dev["name"])
            lower = name.lower()

            is_virtual = any(h in lower for h in VIRTUAL_HINTS)
            is_dac_like = any(h in lower for h in DAC_HINTS)

            item = {
                "id": idx,
                "name": name,
                "hostapi": api_name,
                "is_wasapi": is_wasapi,
                "default_sr": int(dev["default_samplerate"]),
                "max_in": int(dev["max_input_channels"]),
                "max_out": int(dev["max_output_channels"]),
                "is_virtual": is_virtual,
                "is_dac_hint": is_dac_like,
                "is_default_out": idx == default_out,
                "is_default_in": idx == default_in,
            }
            if dev["max_output_channels"] >= 2:
                outputs.append(item)
            if dev["max_input_channels"] >= 1:
                inputs.append(item)

        # Sort WASAPI first, then DAC-like / default first
        outputs.sort(key=lambda d: (not d["is_wasapi"], not d["is_dac_hint"], not d["is_default_out"], d["id"]))
        inputs.sort(key=lambda d: (not d["is_wasapi"], not d["is_virtual"], d["id"]))

        return {
            "wasapi_available": wasapi_idx is not None,
            "outputs": outputs,
            "inputs": inputs,
            "has_virtual_cable": any(d["is_virtual"] for d in inputs),
        }

    def _select_default_devices(self) -> None:
        devs = self.list_devices()
        # Prefer WASAPI USB/Hi-Fi DAC (e.g. NiceHCK NK1) or WASAPI default output
        wasapi_outs = [d for d in devs["outputs"] if d["is_wasapi"]]
        usb_out = next(
            (d for d in wasapi_outs if any(k in d["name"].lower() for k in ("nicehck", "usb", "hifi", "dac"))),
            None,
        )
        if usb_out:
            self.routing.output_device_id = usb_out["id"]
            self.routing.sample_rate = usb_out["default_sr"]
        elif wasapi_outs:
            self.routing.output_device_id = wasapi_outs[0]["id"]
            self.routing.sample_rate = wasapi_outs[0]["default_sr"]
        elif devs["outputs"]:
            self.routing.output_device_id = devs["outputs"][0]["id"]
            self.routing.sample_rate = devs["outputs"][0]["default_sr"]

        # Prefer Virtual Cable / Mirroring for bridge input if present
        virt_in = next((d for d in devs["inputs"] if d["is_wasapi"] and d["is_virtual"]), None)
        if virt_in:
            self.routing.input_device_id = virt_in["id"]
        elif devs["inputs"]:
            self.routing.input_device_id = devs["inputs"][0]["id"]

    def _push_bridge_ring(self, data: np.ndarray) -> None:
        n = data.shape[0]
        if data.shape[1] == 1:
            data = np.column_stack([data[:, 0], data[:, 0]])
        else:
            data = data[:, :2]
        with self._ring_lock:
            cap = self._ring_cap
            # Keep ring delay tightly bounded (<= 4 blocks) to prevent latency drift
            buffered = (self._ring_w - self._ring_r) % cap
            max_buf = max(self._actual_block * 4, 2048)
            if buffered + n > max_buf:
                self._ring_r = (self._ring_w - self._actual_block * 2) % cap
            idx = (self._ring_w + np.arange(n)) % cap
            self._bridge_ring[idx] = data
            self._ring_w = (self._ring_w + n) % cap

    def _pop_bridge_ring(self, frames: int) -> np.ndarray:
        with self._ring_lock:
            cap = self._ring_cap
            avail = (self._ring_w - self._ring_r) % cap
            if avail < frames:
                out = np.zeros((frames, 2), dtype=np.float64)
                if avail > 0:
                    idx = (self._ring_r + np.arange(avail)) % cap
                    out[:avail] = self._bridge_ring[idx]
                    self._ring_r = (self._ring_r + avail) % cap
                return out
            idx = (self._ring_r + np.arange(frames)) % cap
            out = self._bridge_ring[idx].copy()
            self._ring_r = (self._ring_r + frames) % cap
            return out

    def _input_callback(self, indata: np.ndarray, frames: int, time_info, status) -> None:
        if status:
            self._xrun_count += 1
        self._push_bridge_ring(np.asarray(indata, dtype=np.float64))

    def _output_callback(self, outdata: np.ndarray, frames: int, time_info, status) -> None:
        if status:
            self._xrun_count += 1
        try:
            if self.routing.mode == "bridge":
                src = self._pop_bridge_ring(frames)
            else:
                src = self.player.read_block(frames)

            # Mix acoustic signal generator if enabled
            if self.generator.cfg.enabled:
                src = src + self.generator.generate(frames)

            processed = self.dsp.process_block(src)
            # Final hard safety clamp at ±1.0 for DAC protection
            np.clip(processed, -1.0, 1.0, out=processed)
            outdata[:] = processed.astype(np.float32)
        except Exception as exc:
            self._last_error = str(exc)
            outdata.fill(0.0)

    def start(self) -> dict:
        with self._lock:
            self.stop()
            self._last_error = ""
            self._xrun_count = 0

            out_id = self.routing.output_device_id
            if out_id is None:
                self._select_default_devices()
                out_id = self.routing.output_device_id

            if out_id is None:
                self._last_error = "未找到可用的 Windows 音频输出设备"
                return self.status()

            out_info = sd.query_devices(out_id)
            hostapis = sd.query_hostapis()
            out_api = hostapis[out_info["hostapi"]]["name"]
            is_wasapi_out = "WASAPI" in out_api.upper()

            req_sr = int(self.routing.sample_rate)
            block = int(self.routing.block_size)
            use_exclusive = bool(self.routing.wasapi_exclusive and is_wasapi_out)

            # Attempt requested sample rate (and Exclusive if selected), with graceful Shared fallback
            stream: Optional[sd.OutputStream] = None
            attempts: list[tuple[int, bool]] = [(req_sr, use_exclusive)]
            if req_sr != int(out_info["default_samplerate"]):
                attempts.append((int(out_info["default_samplerate"]), use_exclusive))
            if use_exclusive:
                attempts.append((req_sr, False))
                attempts.append((int(out_info["default_samplerate"]), False))

            last_exc: Optional[Exception] = None
            chosen_sr = req_sr
            chosen_excl = use_exclusive

            for sr_try, excl_try in attempts:
                try:
                    extra = sd.WasapiSettings(exclusive=True) if (excl_try and is_wasapi_out) else None
                    # Pre-sync DSP & Player to trial SR before starting stream
                    self.dsp.set_stream_params(float(sr_try), block)
                    self.generator.set_sample_rate(float(sr_try))
                    self.player.set_stream_sr(sr_try)

                    stream = sd.OutputStream(
                        device=out_id,
                        samplerate=sr_try,
                        blocksize=block,
                        channels=2,
                        dtype="float32",
                        latency="low",
                        extra_settings=extra,
                        callback=self._output_callback,
                    )
                    chosen_sr = sr_try
                    chosen_excl = excl_try
                    break
                except Exception as exc:
                    last_exc = exc
                    stream = None

            if stream is None:
                self._last_error = f"打开输出设备失败: {last_exc}"
                return self.status()

            # If System-Wide Bridge mode, also open input capture stream
            in_stream: Optional[sd.InputStream] = None
            in_name = ""
            if self.routing.mode == "bridge":
                in_id = self.routing.input_device_id
                if in_id is None:
                    self._last_error = "系统全局桥接模式需要选择一个捕获设备（如 VB-Cable Output）"
                    stream.close()
                    return self.status()
                try:
                    in_info = sd.query_devices(in_id)
                    in_name = str(in_info["name"])
                    in_ch = min(2, int(in_info["max_input_channels"]))
                    # Reset ring buffer
                    with self._ring_lock:
                        self._bridge_ring.fill(0.0)
                        self._ring_w = 0
                        self._ring_r = 0
                    in_sr = chosen_sr
                    try:
                        in_stream = sd.InputStream(
                            device=in_id,
                            samplerate=in_sr,
                            blocksize=block,
                            channels=in_ch,
                            dtype="float32",
                            latency="low",
                            callback=self._input_callback,
                        )
                    except Exception:
                        # Retry at capture device's native default sample rate
                        in_sr = int(in_info["default_samplerate"])
                        in_stream = sd.InputStream(
                            device=in_id,
                            samplerate=in_sr,
                            blocksize=block,
                            channels=in_ch,
                            dtype="float32",
                            latency="low",
                            callback=self._input_callback,
                        )
                except Exception as exc:
                    self._last_error = f"打开系统桥接输入设备失败: {exc}"
                    stream.close()
                    return self.status()

            try:
                if in_stream is not None:
                    in_stream.start()
                stream.start()
            except Exception as exc:
                self._last_error = f"启动音频流失败: {exc}"
                if in_stream:
                    in_stream.close()
                stream.close()
                return self.status()

            self._out_stream = stream
            self._in_stream = in_stream
            self._running = True
            self._actual_sr = chosen_sr
            self._actual_block = block
            self._actual_exclusive = chosen_excl
            self._actual_out_name = str(out_info["name"])
            self._actual_in_name = in_name
            self._latency_ms = round(float(stream.latency) * 1000.0, 1)

            if use_exclusive and not chosen_excl:
                self._last_error = "当前设备不支持或被占用 WASAPI 独占模式，已自动回退至 WASAPI 共享模式"

            return self.status()

    def stop(self) -> dict:
        with self._lock:
            for s in (self._in_stream, self._out_stream):
                if s is not None:
                    try:
                        s.stop()
                        s.close()
                    except Exception:
                        pass
            self._in_stream = None
            self._out_stream = None
            self._running = False
            return self.status()

    def update_routing(self, cfg: AudioRoutingConfig, restart: bool = True) -> dict:
        with self._lock:
            was_running = self._running
            self.routing = cfg
            if restart and was_running:
                return self.start()
            return self.status()

    def update_generator(self, cfg: GeneratorState) -> dict:
        self.generator.update_config(cfg)
        if cfg.enabled and not self._running:
            self.start()
        return self.status()

    def status(self) -> dict:
        with self._lock:
            return {
                "running": self._running,
                "mode": self.routing.mode,
                "routing": self.routing.model_dump(),
                "actual_sample_rate": self._actual_sr,
                "actual_block_size": self._actual_block,
                "actual_exclusive": self._actual_exclusive,
                "output_device_name": self._actual_out_name,
                "input_device_name": self._actual_in_name,
                "latency_ms": self._latency_ms,
                "xrun_count": self._xrun_count,
                "last_error": self._last_error,
                "player": self.player.status(),
                "generator": {
                    **self.generator.cfg.model_dump(),
                    "current_freq": self.generator.current_freq,
                },
            }

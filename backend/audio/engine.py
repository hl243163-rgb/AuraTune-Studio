"""Real-time Windows WASAPI/PortAudio engine: Lossless Player, Zero-Driver WASAPI Loopback & System Bridge."""
from __future__ import annotations

import io
import threading
from math import gcd
from pathlib import Path
from typing import Any, Optional

import numpy as np
import sounddevice as sd
import soundfile as sf
from scipy.signal import resample_poly

from backend.dsp.chain import MasterDspEngine
from backend.dsp.generator import AcousticSignalGenerator
from backend.models import AudioRoutingConfig, GeneratorState

try:
    import pyaudiowpatch as _pyaudio
except Exception:
    _pyaudio = None  # type: ignore[assignment]

VIRTUAL_HINTS = (
    "steam streaming",
    "vb-audio",
    "cable",
    "virtual",
    "voicemeeter",
    "loopback",
    "mirroring",
    "stereo mix",
    "立体声混音",
    "nahimic",
    "uu远程",
)
DAC_HINTS = (
    "nicehck",
    "hifi",
    "usb",
    "dac",
    "fiio",
    "moondrop",
    "topping",
    "smsl",
    "ifi",
    "qudelix",
    "dragonfly",
    "hiby",
    "shanling",
    "headphone",
    "耳机",
    "realtek",
)


def _strip_loopback_tag(name: str) -> str:
    return name.replace(" [Loopback]", "").replace("[Loopback]", "").strip()


class LosslessTrackPlayer:
    """Thread-safe in-memory lossless stereo audio player (FLAC / WAV / AIFF / OGG / MP3)."""

    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._raw_data: Optional[np.ndarray] = None
        self._raw_sr: int = 48000
        self._data: Optional[np.ndarray] = None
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
    """Manages Windows WASAPI Output, Zero-Driver WASAPI Loopback Capture, and Virtual Cable Bridge."""

    def __init__(self, dsp: MasterDspEngine) -> None:
        self.dsp = dsp
        self.player = LosslessTrackPlayer()
        self.generator = AcousticSignalGenerator(dsp.fs)
        self.routing = AudioRoutingConfig()

        self._lock = threading.RLock()
        self._out_stream: Optional[sd.OutputStream] = None
        self._in_stream: Optional[sd.InputStream] = None
        self._pa_instance: Any = None
        self._lb_stream: Any = None
        self._lb_channels: int = 2
        self._lb_sr: int = 48000

        # Passive read-only WASAPI Loopback monitor for live RTA/meters during 0ms APO Direct Mode
        self._mon_pa: Any = None
        self._mon_stream: Any = None
        self._mon_channels: int = 2
        self._mon_active: bool = False
        self._mon_device_name: str = ""

        self._running = False
        self._actual_sr = 48000
        self._actual_block = 512
        self._actual_exclusive = False
        self._actual_out_name = ""
        self._actual_in_name = ""
        self._actual_loopback_name = ""
        self._latency_ms = 0.0
        self._xrun_count = 0
        self._last_error = ""

        # Ring buffer decoupling capture/loopback clock from output DAC clock
        self._ring_cap = 32768
        self._bridge_ring = np.zeros((self._ring_cap, 2), dtype=np.float64)
        self._ring_w = 0
        self._ring_r = 0
        self._ring_lock = threading.Lock()
        self._capture_frames_seen = 0

        self._select_default_devices()

    def _list_loopback_devices(self, active_out_name: str = "") -> list[dict]:
        if _pyaudio is None:
            return []
        out: list[dict] = []
        pa = None
        try:
            pa = _pyaudio.PyAudio()
            out_norm = active_out_name.strip().lower()
            for dev in pa.get_loopback_device_info_generator():
                raw_name = str(dev["name"])
                clean = _strip_loopback_tag(raw_name)
                low = clean.lower()
                is_virtual = any(h in low for h in VIRTUAL_HINTS)
                ch = int(dev["maxInputChannels"])
                matches_out = bool(out_norm) and (low == out_norm or out_norm in low or low in out_norm)
                out.append({
                    "id": int(dev["index"]),
                    "name": raw_name,
                    "clean_name": clean,
                    "channels": ch,
                    "default_sr": int(dev["defaultSampleRate"]),
                    "is_virtual": is_virtual,
                    "matches_output": matches_out,
                })
        except Exception:
            return []
        finally:
            if pa is not None:
                try:
                    pa.terminate()
                except Exception:
                    pass

        # Sort safe non-conflicting virtual 2ch sinks first (e.g. Steam Streaming Speakers -> Nahimic -> Realtek)
        out.sort(
            key=lambda d: (
                d["matches_output"],
                not d["is_virtual"],
                d["channels"] != 2,
                d["id"],
            )
        )
        return out

    def list_devices(self) -> dict:
        """Enumerate Windows audio output, input, and native WASAPI Loopback devices."""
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

        outputs.sort(key=lambda d: (not d["is_wasapi"], not d["is_dac_hint"], not d["is_default_out"], d["id"]))
        inputs.sort(key=lambda d: (not d["is_wasapi"], not d["is_virtual"], d["id"]))

        sel_out_name = ""
        if self.routing.output_device_id is not None:
            match = next((o for o in outputs if o["id"] == self.routing.output_device_id), None)
            if match:
                sel_out_name = match["name"]

        loopbacks = self._list_loopback_devices(sel_out_name)

        return {
            "wasapi_available": wasapi_idx is not None,
            "loopback_supported": _pyaudio is not None and len(loopbacks) > 0,
            "outputs": outputs,
            "inputs": inputs,
            "loopbacks": loopbacks,
            "has_virtual_cable": any(d["is_virtual"] for d in inputs),
        }

    def _select_default_devices(self) -> None:
        devs = self.list_devices()
        wasapi_outs = [d for d in devs["outputs"] if d["is_wasapi"]]
        usb_out = next(
            (d for d in wasapi_outs if any(k in d["name"].lower() for k in ("nicehck", "usb", "hifi", "dac"))),
            None,
        )
        chosen_out_name = ""
        if usb_out:
            self.routing.output_device_id = usb_out["id"]
            self.routing.sample_rate = usb_out["default_sr"]
            chosen_out_name = usb_out["name"]
        elif wasapi_outs:
            self.routing.output_device_id = wasapi_outs[0]["id"]
            self.routing.sample_rate = wasapi_outs[0]["default_sr"]
            chosen_out_name = wasapi_outs[0]["name"]
        elif devs["outputs"]:
            self.routing.output_device_id = devs["outputs"][0]["id"]
            self.routing.sample_rate = devs["outputs"][0]["default_sr"]
            chosen_out_name = devs["outputs"][0]["name"]

        virt_in = next((d for d in devs["inputs"] if d["is_wasapi"] and d["is_virtual"]), None)
        if virt_in:
            self.routing.input_device_id = virt_in["id"]
        elif devs["inputs"]:
            self.routing.input_device_id = devs["inputs"][0]["id"]

        # Pick best non-conflicting Loopback sink (prefer stereo virtual sink like Steam Streaming Speakers)
        if chosen_out_name:
            self._actual_out_name = chosen_out_name
        lbs = self._list_loopback_devices(chosen_out_name)
        safe_lb = next((lb for lb in lbs if not lb["matches_output"]), None)
        if safe_lb:
            self.routing.loopback_device_id = safe_lb["id"]
            self._actual_loopback_name = safe_lb["clean_name"]

    def _push_bridge_ring(self, data: np.ndarray) -> None:
        n = data.shape[0]
        if n == 0:
            return
        if data.shape[1] == 1:
            stereo = np.column_stack([data[:, 0], data[:, 0]])
        else:
            stereo = data[:, :2]

        with self._ring_lock:
            cap = self._ring_cap
            buffered = (self._ring_w - self._ring_r) % cap
            max_buf = max(self._actual_block * 4, 2048)
            if buffered + n > max_buf:
                self._ring_r = (self._ring_w - self._actual_block * 2) % cap
            idx = (self._ring_w + np.arange(n)) % cap
            self._bridge_ring[idx] = stereo
            self._ring_w = (self._ring_w + n) % cap
            self._capture_frames_seen += n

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

    def _loopback_callback(self, in_data: bytes, frame_count: int, time_info, status_flags):
        try:
            arr = np.frombuffer(in_data, dtype=np.float32)
            ch = max(1, self._lb_channels)
            frames = arr.size // ch
            if frames > 0:
                mat = arr[: frames * ch].reshape(frames, ch).astype(np.float64)
                stereo = np.column_stack([mat[:, 0], mat[:, 0]]) if ch == 1 else mat[:, :2]
                # Lightweight linear resampling if loopback device SR differs from output DAC SR
                if self._lb_sr != self._actual_sr and frames > 1:
                    out_n = max(1, int(round(frames * self._actual_sr / self._lb_sr)))
                    src_x = np.linspace(0.0, frames - 1, frames, dtype=np.float64)
                    dst_x = np.linspace(0.0, frames - 1, out_n, dtype=np.float64)
                    stereo = np.column_stack([
                        np.interp(dst_x, src_x, stereo[:, 0]),
                        np.interp(dst_x, src_x, stereo[:, 1]),
                    ])
                self._push_bridge_ring(stereo)
        except Exception:
            pass
        return (None, _pyaudio.paContinue if _pyaudio is not None else 0)

    def _output_callback(self, outdata: np.ndarray, frames: int, time_info, status) -> None:
        if status:
            self._xrun_count += 1
        try:
            if self.routing.mode in ("bridge", "loopback"):
                src = self._pop_bridge_ring(frames)
                if self.player.playing:
                    src = src + self.player.read_block(frames)
            else:
                src = self.player.read_block(frames)

            if self.generator.cfg.enabled:
                src = src + self.generator.generate(frames)

            processed = self.dsp.process_block(src)
            np.clip(processed, -1.0, 1.0, out=processed)
            outdata[:] = processed.astype(np.float32)
        except Exception as exc:
            self._last_error = str(exc)
            outdata.fill(0.0)

    def _monitor_callback(self, in_data: bytes, frame_count: int, time_info, status_flags):
        """Read-only passive WASAPI Loopback tap feeding live RTA & True Peak meters with 0 output/latency."""
        try:
            arr = np.frombuffer(in_data, dtype=np.float32)
            ch = max(1, self._mon_channels)
            frames = arr.size // ch
            if frames > 0:
                mat = arr[: frames * ch].reshape(frames, ch).astype(np.float64)
                stereo = np.column_stack([mat[:, 0], mat[:, 0]]) if ch == 1 else mat[:, :2]
                self.dsp.analyzer.feed(stereo, stereo, limiter_gr_db=0.0)
        except Exception:
            pass
        return (None, _pyaudio.paContinue if _pyaudio is not None else 0)

    def start_apo_monitor(self, device_hint: str = "") -> bool:
        """Attach a zero-output passive WASAPI Loopback tap on the APO output device for live 60fps RTA."""
        with self._lock:
            self.stop_apo_monitor()
            if self._running or _pyaudio is None:
                return False
            pa_inst = None
            mon_stream = None
            try:
                pa_inst = _pyaudio.PyAudio()
                lbs = list(pa_inst.get_loopback_device_info_generator())
                if not lbs:
                    pa_inst.terminate()
                    return False

                hint = (device_hint or "").strip().lower()
                if hint == "all":
                    hint = ""
                fallback_hint = (self._actual_out_name or "").replace("扬声器", "").replace("(", "").replace(")", "").strip().lower()

                chosen = None
                for candidate_hint in (hint, fallback_hint):
                    if not candidate_hint:
                        continue
                    chosen = next(
                        (d for d in lbs if candidate_hint in _strip_loopback_tag(str(d["name"])).lower()),
                        None,
                    )
                    if chosen is not None:
                        break

                if chosen is None:
                    # Fall back to Windows default output device's loopback endpoint
                    try:
                        wasapi_info = pa_inst.get_host_api_info_by_type(_pyaudio.paWASAPI)
                        def_out = pa_inst.get_device_info_by_index(wasapi_info["defaultOutputDevice"])
                        def_name = str(def_out["name"]).lower()
                        chosen = next(
                            (d for d in lbs if def_name in _strip_loopback_tag(str(d["name"])).lower()),
                            lbs[0],
                        )
                    except Exception:
                        chosen = lbs[0]

                self._mon_channels = max(1, int(chosen["maxInputChannels"]))
                mon_sr = int(chosen["defaultSampleRate"])
                self.dsp.analyzer.set_sample_rate(float(mon_sr))
                mon_stream = pa_inst.open(
                    format=_pyaudio.paFloat32,
                    channels=self._mon_channels,
                    rate=mon_sr,
                    input=True,
                    input_device_index=int(chosen["index"]),
                    frames_per_buffer=512,
                    stream_callback=self._monitor_callback,
                )
                mon_stream.start_stream()
                self._mon_pa = pa_inst
                self._mon_stream = mon_stream
                self._mon_active = True
                self._mon_device_name = _strip_loopback_tag(str(chosen["name"]))
                return True
            except Exception:
                if mon_stream is not None:
                    try:
                        mon_stream.close()
                    except Exception:
                        pass
                if pa_inst is not None:
                    try:
                        pa_inst.terminate()
                    except Exception:
                        pass
                self._mon_active = False
                return False

    def stop_apo_monitor(self) -> None:
        with self._lock:
            if self._mon_stream is not None:
                try:
                    self._mon_stream.stop_stream()
                    self._mon_stream.close()
                except Exception:
                    pass
                self._mon_stream = None
            if self._mon_pa is not None:
                try:
                    self._mon_pa.terminate()
                except Exception:
                    pass
                self._mon_pa = None
            self._mon_active = False
            self._mon_device_name = ""

    def enable_quick_global_loopback(self) -> dict:
        """One-click switch to Zero-Driver WASAPI Loopback Global Tuning targeting the user's wired DAC."""
        with self._lock:
            if self.routing.output_device_id is None:
                self._select_default_devices()
            out_info = sd.query_devices(self.routing.output_device_id) if self.routing.output_device_id is not None else None
            out_name = str(out_info["name"]) if out_info else ""
            lbs = self._list_loopback_devices(out_name)
            safe_lb = next((lb for lb in lbs if not lb["matches_output"]), None)
            if safe_lb is None:
                self._last_error = "未找到可用于免驱监听的备用播放设备（需要至少 2 个 Windows 音频输出设备，例如内置声卡/虚拟声卡 + USB 小尾巴）"
                return self.status()
            self.routing.mode = "loopback"
            self.routing.loopback_device_id = safe_lb["id"]
            return self.start()

    def start(self) -> dict:
        with self._lock:
            self.stop()
            self._last_error = ""
            self._xrun_count = 0
            self._capture_frames_seen = 0

            out_id = self.routing.output_device_id
            if out_id is None:
                self._select_default_devices()
                out_id = self.routing.output_device_id

            if out_id is None:
                self._last_error = "未找到可用的 Windows 音频输出设备"
                return self.status()

            out_info = sd.query_devices(out_id)
            out_name = str(out_info["name"])
            hostapis = sd.query_hostapis()
            out_api = hostapis[out_info["hostapi"]]["name"]
            is_wasapi_out = "WASAPI" in out_api.upper()

            req_sr = int(self.routing.sample_rate)
            block = int(self.routing.block_size)
            use_exclusive = bool(self.routing.wasapi_exclusive and is_wasapi_out)

            # Open Output Stream (WASAPI Shared or Bit-Perfect Exclusive)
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

            self._actual_sr = chosen_sr
            self._actual_block = block

            in_stream: Optional[sd.InputStream] = None
            in_name = ""
            lb_name = ""
            pa_inst = None
            lb_stream = None

            # Mode: Zero-Driver Windows Native WASAPI Loopback
            if self.routing.mode == "loopback":
                if _pyaudio is None:
                    self._last_error = "当前环境未安装 pyaudiowpatch，无法启用免驱 WASAPI Loopback"
                    stream.close()
                    return self.status()
                try:
                    pa_inst = _pyaudio.PyAudio()
                    lbs = self._list_loopback_devices(out_name)
                    lb_entry = next((x for x in lbs if x["id"] == self.routing.loopback_device_id), None)
                    if lb_entry is None or lb_entry["matches_output"]:
                        lb_entry = next((x for x in lbs if not x["matches_output"]), None)
                    if lb_entry is None:
                        raise RuntimeError("未找到与输出耳机不同的 Loopback 捕获设备（禁止自环啸叫）")

                    self.routing.loopback_device_id = lb_entry["id"]
                    lb_name = lb_entry["clean_name"]
                    self._lb_channels = max(1, int(lb_entry["channels"]))
                    self._lb_sr = int(lb_entry["default_sr"])

                    with self._ring_lock:
                        self._bridge_ring.fill(0.0)
                        self._ring_w = 0
                        self._ring_r = 0

                    lb_stream = pa_inst.open(
                        format=_pyaudio.paFloat32,
                        channels=self._lb_channels,
                        rate=self._lb_sr,
                        input=True,
                        input_device_index=lb_entry["id"],
                        frames_per_buffer=block,
                        stream_callback=self._loopback_callback,
                    )
                except Exception as exc:
                    self._last_error = f"启动免驱 WASAPI Loopback 失败: {exc}"
                    if lb_stream is not None:
                        try:
                            lb_stream.close()
                        except Exception:
                            pass
                    if pa_inst is not None:
                        try:
                            pa_inst.terminate()
                        except Exception:
                            pass
                    stream.close()
                    return self.status()

            # Mode: Traditional Capture / Virtual Cable Bridge
            elif self.routing.mode == "bridge":
                in_id = self.routing.input_device_id
                if in_id is None:
                    self._last_error = "桥接模式需要选择一个捕获设备（如 VB-Cable Output）"
                    stream.close()
                    return self.status()
                try:
                    in_info = sd.query_devices(in_id)
                    in_name = str(in_info["name"])
                    in_ch = min(2, int(in_info["max_input_channels"]))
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
                if lb_stream is not None:
                    lb_stream.start_stream()
                if in_stream is not None:
                    in_stream.start()
                stream.start()
            except Exception as exc:
                self._last_error = f"启动音频流失败: {exc}"
                if lb_stream is not None:
                    try:
                        lb_stream.close()
                    except Exception:
                        pass
                if pa_inst is not None:
                    try:
                        pa_inst.terminate()
                    except Exception:
                        pass
                if in_stream is not None:
                    in_stream.close()
                stream.close()
                return self.status()

            self._out_stream = stream
            self._in_stream = in_stream
            self._pa_instance = pa_inst
            self._lb_stream = lb_stream
            self._running = True
            self._actual_exclusive = chosen_excl
            self._actual_out_name = out_name
            self._actual_in_name = in_name
            self._actual_loopback_name = lb_name
            self._latency_ms = round(float(stream.latency) * 1000.0, 1)

            if use_exclusive and not chosen_excl:
                self._last_error = "当前设备不支持或被占用 WASAPI 独占模式，已自动回退至 WASAPI 共享模式"

            return self.status()

    def stop(self) -> dict:
        with self._lock:
            self.stop_apo_monitor()
            if self._lb_stream is not None:
                try:
                    self._lb_stream.stop_stream()
                    self._lb_stream.close()
                except Exception:
                    pass
                self._lb_stream = None
            if self._pa_instance is not None:
                try:
                    self._pa_instance.terminate()
                except Exception:
                    pass
                self._pa_instance = None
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
                "loopback_device_name": self._actual_loopback_name,
                "capture_active": self._capture_frames_seen > 0,
                "monitor_active": self._mon_active,
                "monitor_device_name": self._mon_device_name,
                "latency_ms": self._latency_ms,
                "xrun_count": self._xrun_count,
                "last_error": self._last_error,
                "player": self.player.status(),
                "generator": {
                    **self.generator.cfg.model_dump(),
                    "current_freq": self.generator.current_freq,
                },
            }

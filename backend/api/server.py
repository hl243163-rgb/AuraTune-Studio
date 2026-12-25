"""FastAPI REST + 30Hz WebSocket Telemetry Server powering CrestEQ."""
from __future__ import annotations

import asyncio
import json
import os
import re
import shutil
import sys
from pathlib import Path
from typing import Literal, Optional

from fastapi import FastAPI, File, HTTPException, Query, UploadFile, WebSocket, WebSocketDisconnect
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import PlainTextResponse, Response
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel

from backend.audio.engine import AudioEngineController
from backend.audio.eq_apo import EqualizerApoManager
from backend.audio.win_volume import list_render_endpoint_volumes, set_render_endpoint_volume
from backend.desktop import DesktopController, DesktopSettings, HotkeyBindingConfig
from backend.autoeq.database import (
    export_equalizer_apo_text,
    export_portable_dac_json,
    export_wavelet_graphic_eq,
    get_headphone_curve,
    list_headphones,
    parse_equalizer_apo_text,
    parse_fr_text,
)
from backend.autoeq.optimizer import optimize_autoeq
from backend.autoeq.targets import get_target_curve, list_targets
from backend.dsp.biquad import LOG_FREQ_GRID
from backend.dsp.chain import MasterDspEngine
from backend.dsp.convolver import export_peq_to_fir_wav
from backend.models import AudioRoutingConfig, AutoEqRequest, DspMasterState, DspProfile, GeneratorState

IS_FROZEN = bool(getattr(sys, "frozen", False))
BUNDLE_ROOT = Path(getattr(sys, "_MEIPASS", Path(__file__).resolve().parents[2]))


def _resolve_app_data_root() -> Path:
    if not IS_FROZEN:
        return Path(__file__).resolve().parents[2]
    exe_dir = Path(sys.executable).resolve().parent
    # Use portable directory next to .exe when writable; otherwise fall back to %APPDATA%
    if os.access(exe_dir, os.W_OK):
        return exe_dir
    appdata = Path(os.environ.get("APPDATA", str(Path.home()))) / "CrestEQ"
    appdata.mkdir(parents=True, exist_ok=True)
    return appdata


APP_DATA_ROOT = _resolve_app_data_root()
PROJECT_ROOT = APP_DATA_ROOT
PRESETS_DIR = APP_DATA_ROOT / "presets"
PRESETS_DIR.mkdir(parents=True, exist_ok=True)
FRONTEND_DIST = BUNDLE_ROOT / "frontend" / "dist"

# Seed bundled starter presets into writable presets/ directory on first launch of frozen app
_BUNDLED_PRESETS_DIR = BUNDLE_ROOT / "bundled_presets"
if _BUNDLED_PRESETS_DIR.exists() and _BUNDLED_PRESETS_DIR.resolve() != PRESETS_DIR.resolve():
    for _src_preset in _BUNDLED_PRESETS_DIR.glob("*.json"):
        _dst_preset = PRESETS_DIR / _src_preset.name
        if not _dst_preset.exists():
            try:
                shutil.copy2(_src_preset, _dst_preset)
            except OSError:
                pass


class SlotCopyRequest(BaseModel):
    src: Literal["A", "B"]
    dst: Literal["A", "B"]


class TextPayload(BaseModel):
    text: str


class PresetSaveRequest(BaseModel):
    name: str
    profile: DspProfile


class PlayerControlRequest(BaseModel):
    action: Literal["play", "pause", "stop", "seek"]
    position_s: Optional[float] = None
    loop: Optional[bool] = None


class AbxSelectRequest(BaseModel):
    choice: Literal["A", "B", "X"]


class AbxGuessRequest(BaseModel):
    guess: Literal["A", "B"]


class ApoSyncRequest(BaseModel):
    device_selector: str = "all"
    include_fir_wav: bool = False


class ApoDirectModeRequest(BaseModel):
    device_selector: Optional[str] = None


class EndpointVolumeRequest(BaseModel):
    endpoint_id: str
    volume_pct: Optional[int] = None
    muted: Optional[bool] = None


class OpenFolderRequest(BaseModel):
    target: Literal["presets", "exports"] = "presets"


class DesktopSettingsUpdateRequest(BaseModel):
    close_to_tray: bool = True
    autostart: bool = False
    start_minimized: bool = True
    hotkeys_enabled: bool = True
    hotkeys: dict[str, HotkeyBindingConfig] = {}


def create_app() -> tuple[FastAPI, MasterDspEngine, AudioEngineController, EqualizerApoManager]:
    dsp = MasterDspEngine(fs=48000.0, block_size=512)
    audio = AudioEngineController(dsp)
    eq_apo = EqualizerApoManager(PROJECT_ROOT, bundle_root=BUNDLE_ROOT)
    desktop = DesktopController(APP_DATA_ROOT / "desktop_settings.json")

    app = FastAPI(title="CrestEQ API", version="2.0.0")
    app.add_middleware(
        CORSMiddleware,
        allow_origins=["*"],
        allow_credentials=True,
        allow_methods=["*"],
        allow_headers=["*"],
    )

    @app.middleware("http")
    async def no_cache_html(request, call_next):
        response = await call_next(request)
        ct = response.headers.get("content-type", "")
        if "text/html" in ct or request.url.path == "/":
            response.headers["Cache-Control"] = "no-store, no-cache, must-revalidate, max-age=0"
            response.headers["Pragma"] = "no-cache"
        return response

    def _maybe_auto_sync_apo() -> None:
        if audio.routing.eq_apo_auto_sync:
            eq_apo.sync_profile(
                dsp.active_profile(),
                fs=dsp.fs,
                device_selector=audio.routing.eq_apo_device_selector,
                bypass=dsp.state.bypass,
                output_gain_db=dsp.state.output_gain_db,
            )

    def _read_presets_list() -> list[dict]:
        out = []
        for f in sorted(PRESETS_DIR.glob("*.json")):
            try:
                data = json.loads(f.read_text(encoding="utf-8"))
                out.append({
                    "id": f.stem,
                    "name": data.get("name", f.stem),
                    "category": data.get("category", ""),
                    "description": data.get("description", ""),
                    "headphone_model": data.get("headphone_model", ""),
                    "profile": data,
                })
            except Exception:
                continue
        return out

    def _find_active_dac_endpoint() -> Optional[dict]:
        eps = list_render_endpoint_volumes()
        if not eps:
            return None
        apo_sel = (audio.routing.eq_apo_device_selector or "").strip().lower()
        out_name = (audio.status().get("output_device_name") or "").strip().lower()
        for hint in (apo_sel, out_name):
            if hint and hint != "all":
                matched = next((e for e in eps if hint in e["name"].lower() or e["name"].lower() in hint), None)
                if matched:
                    return matched
        return next((e for e in eps if e.get("is_default")), eps[0])

    def _perform_desktop_action(action: str, arg=None) -> Optional[str]:
        """Handle DSP/audio actions dispatched from Windows Tray menu or Global Hotkeys."""
        if action == "toggle_bypass":
            st = dsp.state.model_copy(deep=True)
            st.bypass = not st.bypass
            dsp.update_state(st)
            _maybe_auto_sync_apo()
            msg = "已切换：原声对比（DSP 旁通）" if st.bypass else "已切换：DSP 调音生效"
            desktop.emit_external_event(msg)
            return msg
        if action == "toggle_slot":
            st = dsp.state.model_copy(deep=True)
            st.active_slot = "B" if st.active_slot == "A" else "A"
            dsp.update_state(st)
            _maybe_auto_sync_apo()
            prof = st.slot_a if st.active_slot == "A" else st.slot_b
            msg = f"已切换至 Slot {st.active_slot}：{prof.name}"
            desktop.emit_external_event(msg)
            return msg
        if action == "switch_slot" and arg in ("A", "B"):
            st = dsp.state.model_copy(deep=True)
            st.active_slot = arg
            dsp.update_state(st)
            _maybe_auto_sync_apo()
            prof = st.slot_a if st.active_slot == "A" else st.slot_b
            msg = f"已切换至 Slot {st.active_slot}：{prof.name}"
            desktop.emit_external_event(msg)
            return msg
        if action in ("prev_preset", "next_preset"):
            items = _read_presets_list()
            if not items:
                return None
            active_name = dsp.active_profile().name
            cur_idx = next((i for i, item in enumerate(items) if item["name"] == active_name), -1)
            delta = -1 if action == "prev_preset" else 1
            next_idx = 0 if cur_idx == -1 else (cur_idx + delta) % len(items)
            chosen = items[next_idx]
            st = dsp.state.model_copy(deep=True)
            prof = DspProfile.model_validate(chosen["profile"])
            if st.active_slot == "A":
                st.slot_a = prof
            else:
                st.slot_b = prof
            dsp.update_state(st)
            _maybe_auto_sync_apo()
            msg = f"已切换预设：{chosen['name']}"
            desktop.emit_external_event(msg)
            return msg
        if action == "toggle_mute":
            ep = _find_active_dac_endpoint()
            if not ep:
                return None
            next_muted = not bool(ep.get("muted", False))
            set_render_endpoint_volume(ep["id"], muted=next_muted)
            short_name = ep["name"].replace("扬声器 (", "").rstrip(")")
            msg = f"已{'静音' if next_muted else '取消静音'}：{short_name}"
            desktop.emit_external_event(msg)
            return msg
        if action == "toggle_autostart":
            cur = desktop.settings.model_copy(deep=True)
            cur.autostart = not cur.autostart
            _, msg = desktop.update_settings(cur)
            desktop.emit_external_event(msg)
            return msg
        return None

    def _tray_snapshot() -> dict:
        ep = _find_active_dac_endpoint()
        st = dsp.state
        return {
            "bypass": st.bypass,
            "active_slot": st.active_slot,
            "active_name": dsp.active_profile().name,
            "slot_a_name": st.slot_a.name,
            "slot_b_name": st.slot_b.name,
            "muted": bool(ep.get("muted", False)) if ep else False,
        }

    app.state.desktop = desktop
    app.state.perform_desktop_action = _perform_desktop_action
    desktop.bind_handlers(action_handler=lambda a, arg=None: _perform_desktop_action(a, arg), snapshot_provider=_tray_snapshot)

    @app.get("/api/health")
    def health() -> dict:
        return {"ok": True, "version": "2.0.0"}

    @app.get("/api/state")
    def get_state() -> dict:
        return {
            **dsp.get_full_response(),
            "audio": audio.status(),
            "eq_apo": eq_apo.get_status(),
        }

    @app.put("/api/state")
    def put_state(new_state: DspMasterState) -> dict:
        res = dsp.update_state(new_state)
        _maybe_auto_sync_apo()
        desktop.refresh_tray_tooltip()
        return {
            **res,
            "audio": audio.status(),
            "eq_apo": eq_apo.get_status(),
        }

    @app.post("/api/slot/copy")
    def copy_slot(req: SlotCopyRequest) -> dict:
        res = dsp.copy_slot(req.src, req.dst)
        _maybe_auto_sync_apo()
        desktop.refresh_tray_tooltip()
        return res

    @app.post("/api/meters/reset")
    def reset_meters() -> dict:
        dsp.analyzer.reset_peaks()
        return {"ok": True}

    # --- Blind ABX Testing ---
    @app.post("/api/abx/start")
    def abx_start() -> dict:
        return dsp.abx.start()

    @app.post("/api/abx/stop")
    def abx_stop() -> dict:
        return dsp.abx.stop()

    @app.post("/api/abx/select")
    def abx_select(req: AbxSelectRequest) -> dict:
        return dsp.abx.select(req.choice)

    @app.post("/api/abx/guess")
    def abx_guess(req: AbxGuessRequest) -> dict:
        return dsp.abx.submit_guess(req.guess)

    # --- AutoEQ & Headphone Library ---
    @app.get("/api/autoeq/catalog")
    def autoeq_catalog() -> dict:
        return {
            "targets": list_targets(),
            "headphones": list_headphones(),
        }

    @app.post("/api/autoeq/parse-fr")
    def autoeq_parse_fr(payload: TextPayload) -> dict:
        try:
            curve = parse_fr_text(payload.text, LOG_FREQ_GRID)
            return {
                "freqs": [round(float(f), 2) for f in LOG_FREQ_GRID],
                "curve_db": [round(float(v), 2) for v in curve],
            }
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc))

    @app.post("/api/autoeq/optimize")
    def autoeq_optimize(req: AutoEqRequest) -> dict:
        try:
            hp_name = "Custom FR Measurement"
            if req.custom_fr_text and req.custom_fr_text.strip():
                meas = parse_fr_text(req.custom_fr_text, LOG_FREQ_GRID)
            elif req.headphone_id:
                meta, meas = get_headphone_curve(req.headphone_id, LOG_FREQ_GRID)
                hp_name = meta["name"]
            else:
                raise HTTPException(status_code=400, detail="请选择耳机型号或粘贴 Squiglink / AutoEQ 频响测量数据")

            target = get_target_curve(
                req.target_id,
                LOG_FREQ_GRID,
                bass_boost_db=req.bass_boost_db,
                treble_tilt_db=req.treble_tilt_db,
            )
            result = optimize_autoeq(
                meas,
                target,
                fs=dsp.fs,
                num_bands=req.num_bands,
                max_gain_db=req.max_gain_db,
                smooth_oct=req.smooth_oct,
            )

            full_state = None
            if req.apply_to_active:
                st = dsp.state.model_copy(deep=True)
                prof = st.slot_a if st.active_slot == "A" else st.slot_b
                prof.headphone_model = hp_name
                prof.target_name = req.target_id
                prof.name = f"{hp_name} ({req.target_id})"
                prof.peq = prof.peq.model_validate(result["peq"])
                full_state = dsp.update_state(st)
                _maybe_auto_sync_apo()

            return {
                **result,
                "headphone_name": hp_name,
                "applied_state": full_state,
            }
        except (ValueError, KeyError) as exc:
            raise HTTPException(status_code=400, detail=str(exc))

    # --- PEQ Import / Export ---
    @app.post("/api/peq/import-apo")
    def peq_import_apo(payload: TextPayload) -> dict:
        try:
            peq = parse_equalizer_apo_text(payload.text)
            st = dsp.state.model_copy(deep=True)
            prof = st.slot_a if st.active_slot == "A" else st.slot_b
            prof.peq = peq
            res = dsp.update_state(st)
            _maybe_auto_sync_apo()
            return res
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc))

    @app.get("/api/peq/export/apo", response_class=PlainTextResponse)
    def peq_export_apo(device: str = Query(default="all")) -> PlainTextResponse:
        prof = dsp.active_profile()
        txt = export_equalizer_apo_text(prof.peq, dsp.fs, prof.name, device_selector=device)
        return PlainTextResponse(
            txt,
            headers={"Content-Disposition": 'attachment; filename="CrestEQ_EqualizerAPO.txt"'},
        )

    @app.get("/api/peq/export/wavelet", response_class=PlainTextResponse)
    def peq_export_wavelet() -> PlainTextResponse:
        prof = dsp.active_profile()
        txt = export_wavelet_graphic_eq(prof.peq, dsp.fs)
        return PlainTextResponse(
            txt,
            headers={"Content-Disposition": 'attachment; filename="CrestEQ_Wavelet_GraphicEQ.txt"'},
        )

    @app.get("/api/peq/export/dac-json", response_class=PlainTextResponse)
    def peq_export_dac_json() -> PlainTextResponse:
        prof = dsp.active_profile()
        txt = export_portable_dac_json(prof.peq, dsp.fs, prof.name)
        return PlainTextResponse(
            txt,
            media_type="application/json",
            headers={"Content-Disposition": 'attachment; filename="CrestEQ_DAC_PEQ.json"'},
        )

    @app.get("/api/peq/export/fir-wav")
    def peq_export_fir_wav(
        taps: int = Query(default=8192, ge=512, le=65536),
        phase: Literal["linear", "minimum"] = Query(default="linear"),
        fs: int = Query(default=48000, ge=44100, le=192000),
    ) -> Response:
        prof = dsp.active_profile()
        wav_bytes = export_peq_to_fir_wav(prof.peq, fs=fs, taps=taps, phase_mode=phase)
        fname = f"CrestEQ_FIR_{phase}_{taps}taps_{fs}Hz.wav"
        return Response(
            content=wav_bytes,
            media_type="audio/wav",
            headers={"Content-Disposition": f'attachment; filename="{fname}"'},
        )

    # --- FIR / Convolution ---
    @app.post("/api/fir/preset/{preset_id}")
    def fir_load_preset(preset_id: str) -> dict:
        try:
            chain = dsp.active_chain()
            info = chain.convolver.load_builtin_preset(preset_id)
            st = dsp.state.model_copy(deep=True)
            prof = st.slot_a if st.active_slot == "A" else st.slot_b
            prof.fir.enabled = True
            prof.fir.ir_name = info["name"]
            prof.fir.ir_path = ""
            res = dsp.update_state(st)
            return {**res, "ir_summary": info}
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc))

    @app.post("/api/fir/upload")
    async def fir_upload(file: UploadFile = File(...)) -> dict:
        raw = await file.read()
        if not raw:
            raise HTTPException(status_code=400, detail="上传的脉冲响应文件为空")
        try:
            chain = dsp.active_chain()
            info = chain.convolver.load_ir_bytes(raw, file.filename or "custom_ir.wav")
            st = dsp.state.model_copy(deep=True)
            prof = st.slot_a if st.active_slot == "A" else st.slot_b
            prof.fir.enabled = True
            prof.fir.ir_name = info["name"]
            prof.fir.ir_path = ""
            res = dsp.update_state(st)
            return {**res, "ir_summary": info}
        except Exception as exc:
            raise HTTPException(status_code=400, detail=f"解析 WAV/IR 文件失败: {exc}")

    @app.post("/api/fir/clear")
    def fir_clear() -> dict:
        dsp.active_chain().convolver.clear_ir()
        st = dsp.state.model_copy(deep=True)
        prof = st.slot_a if st.active_slot == "A" else st.slot_b
        prof.fir.enabled = False
        prof.fir.ir_name = ""
        prof.fir.ir_path = ""
        return dsp.update_state(st)

    # --- Audio Engine, Lossless Player & Signal Generator ---
    @app.get("/api/audio/devices")
    def audio_devices() -> dict:
        return audio.list_devices()

    @app.get("/api/audio/status")
    def audio_status() -> dict:
        return audio.status()

    @app.post("/api/audio/routing")
    def audio_routing(cfg: AudioRoutingConfig) -> dict:
        st = audio.update_routing(cfg, restart=True)
        if cfg.eq_apo_auto_sync:
            _maybe_auto_sync_apo()
        elif cfg.mode in ("loopback", "bridge") and eq_apo.get_status().get("include_hooked"):
            # Prevent double-EQ on the DAC when switching from APO Direct Mode to Loopback/Bridge DSP
            eq_apo.sync_profile(
                dsp.active_profile(),
                fs=dsp.fs,
                device_selector=cfg.eq_apo_device_selector,
                bypass=True,
            )
        return st

    @app.post("/api/audio/start")
    def audio_start() -> dict:
        return audio.start()

    @app.post("/api/audio/stop")
    def audio_stop() -> dict:
        return audio.stop()

    @app.post("/api/audio/quick-global")
    def audio_quick_global() -> dict:
        if eq_apo.get_status().get("include_hooked"):
            audio.routing.eq_apo_auto_sync = False
            eq_apo.sync_profile(
                dsp.active_profile(),
                fs=dsp.fs,
                device_selector=audio.routing.eq_apo_device_selector,
                bypass=True,
            )
        return audio.enable_quick_global_loopback()

    @app.post("/api/system/open-sound-settings")
    def open_sound_settings() -> dict:
        try:
            if sys.platform == "win32":
                os.startfile("ms-settings:sound")  # type: ignore[attr-defined]
            return {"ok": True}
        except Exception as exc:
            return {"ok": False, "detail": str(exc)}

    @app.get("/api/audio/endpoint-volumes")
    def get_endpoint_volumes() -> list[dict]:
        return list_render_endpoint_volumes()

    @app.put("/api/audio/endpoint-volumes")
    def put_endpoint_volume(req: EndpointVolumeRequest) -> list[dict]:
        set_render_endpoint_volume(req.endpoint_id, volume_pct=req.volume_pct, muted=req.muted)
        return list_render_endpoint_volumes()

    @app.post("/api/system/open-folder")
    def open_folder(req: OpenFolderRequest) -> dict:
        folder = PRESETS_DIR if req.target == "presets" else eq_apo.export_dir
        folder.mkdir(parents=True, exist_ok=True)
        try:
            if sys.platform == "win32":
                os.startfile(str(folder))  # type: ignore[attr-defined]
            return {"ok": True, "path": str(folder)}
        except Exception as exc:
            return {"ok": False, "detail": str(exc)}

    @app.post("/api/player/upload")
    async def player_upload(file: UploadFile = File(...)) -> dict:
        raw = await file.read()
        if not raw:
            raise HTTPException(status_code=400, detail="音频文件为空")
        try:
            status = audio.player.load_bytes(raw, file.filename or "track.flac", int(dsp.fs))
            if not audio.status()["running"]:
                audio.start()
            return {"player": status, "audio": audio.status()}
        except Exception as exc:
            raise HTTPException(status_code=400, detail=f"解码音频文件失败（支持 FLAC/WAV/OGG/AIFF/MP3）: {exc}")

    @app.post("/api/player/control")
    def player_control(req: PlayerControlRequest) -> dict:
        st = audio.player.control(req.action, position_s=req.position_s, loop=req.loop)
        if req.action == "play" and not audio.status()["running"]:
            audio.start()
        return {"player": st, "audio": audio.status()}

    @app.put("/api/generator")
    def put_generator(cfg: GeneratorState) -> dict:
        return audio.update_generator(cfg)

    # --- Equalizer APO Live Sync & Built-In Offline Installer ---
    @app.get("/api/eq-apo/status")
    def apo_status() -> dict:
        return eq_apo.get_status()

    @app.post("/api/eq-apo/sync")
    def apo_sync(req: ApoSyncRequest) -> dict:
        return eq_apo.sync_profile(
            dsp.active_profile(),
            fs=dsp.fs,
            device_selector=req.device_selector,
            bypass=dsp.state.bypass,
            include_fir_wav=req.include_fir_wav,
            output_gain_db=dsp.state.output_gain_db,
        )

    @app.post("/api/eq-apo/install-include")
    def apo_install_include() -> dict:
        return eq_apo.install_include_hook()

    @app.post("/api/eq-apo/launch-installer")
    def apo_launch_installer() -> dict:
        return eq_apo.launch_bundled_installer()

    @app.post("/api/eq-apo/launch-configurator")
    def apo_launch_configurator() -> dict:
        return eq_apo.launch_configurator()

    @app.post("/api/eq-apo/enable-direct-mode")
    def apo_enable_direct_mode(req: Optional[ApoDirectModeRequest] = None) -> dict:
        apo_st = eq_apo.get_status()
        if not apo_st["installed"]:
            return {
                "ok": False,
                "message": "尚未检测到 Equalizer APO，请先点击「一键安装内置 Equalizer APO」。",
                "audio": audio.status(),
                "eq_apo": apo_st,
            }

        hook_res = eq_apo.install_include_hook()
        if not hook_res.get("ok"):
            return {
                "ok": False,
                "message": hook_res.get("message", "挂载 config.txt 失败"),
                "audio": audio.status(),
                "eq_apo": eq_apo.get_status(),
            }

        selector = (req.device_selector.strip() if (req and req.device_selector and req.device_selector.strip()) else "")
        if not selector:
            selector = apo_st.get("recommended_device_selector") or "all"

        audio.routing.eq_apo_auto_sync = True
        audio.routing.eq_apo_device_selector = selector
        audio.routing.mode = "player"
        audio.stop()

        synced = eq_apo.sync_profile(
            dsp.active_profile(),
            fs=dsp.fs,
            device_selector=selector,
            bypass=dsp.state.bypass,
            output_gain_db=dsp.state.output_gain_db,
        )
        # Attach zero-latency read-only WASAPI Loopback monitor so live RTA & Peak meters keep dancing!
        audio.start_apo_monitor(selector)
        msg = (
            f"已开启 Equalizer APO 0ms 直驱模式（绑定设备：{selector}）！现在可直接将 Windows 默认输出设为该耳机，无需再切设备。"
            if not synced.get("last_sync_error")
            else f"直驱同步提示：{synced['last_sync_error']}"
        )
        return {
            "ok": not bool(synced.get("last_sync_error")),
            "message": msg,
            "audio": audio.status(),
            "eq_apo": synced,
        }

    # --- Desktop Shell: System Tray, Autostart & Global Hotkeys ---
    @app.get("/api/desktop/settings")
    def get_desktop_settings() -> dict:
        return desktop.get_public_payload()

    @app.put("/api/desktop/settings")
    def put_desktop_settings(req: DesktopSettingsUpdateRequest) -> dict:
        try:
            payload, message = desktop.update_settings(
                DesktopSettings(
                    close_to_tray=req.close_to_tray,
                    autostart=req.autostart,
                    start_minimized=req.start_minimized,
                    hotkeys_enabled=req.hotkeys_enabled,
                    hotkeys=req.hotkeys,
                )
            )
            return {**payload, "message": message}
        except (ValueError, RuntimeError) as exc:
            raise HTTPException(status_code=400, detail=str(exc))

    # --- User Preset Library ---
    @app.get("/api/presets")
    def list_presets() -> list[dict]:
        return _read_presets_list()

    @app.post("/api/presets")
    def save_preset(req: PresetSaveRequest) -> dict:
        safe = re.sub(r"[^\w\u4e00-\u9fff\- ]+", "", req.name).strip() or "Custom Preset"
        prof = req.profile.model_copy(deep=True)
        prof.name = safe
        path = PRESETS_DIR / f"{safe}.json"
        path.write_text(prof.model_dump_json(indent=2), encoding="utf-8")
        return {"ok": True, "id": safe, "name": safe}

    @app.delete("/api/presets/{preset_id}")
    def delete_preset(preset_id: str) -> dict:
        safe = re.sub(r"[^\w\u4e00-\u9fff\- ]+", "", preset_id).strip()
        path = PRESETS_DIR / f"{safe}.json"
        if path.exists():
            path.unlink()
        return {"ok": True}

    # --- Real-Time Visibility-Aware Telemetry WebSocket ---
    @app.websocket("/ws/telemetry")
    async def ws_telemetry(ws: WebSocket) -> None:
        await ws.accept()
        client_visible = True
        last_sent_rev = desktop.state_rev
        wake_event = asyncio.Event()

        async def _reader() -> None:
            nonlocal client_visible
            try:
                while True:
                    msg = await ws.receive_json()
                    if isinstance(msg, dict) and "visible" in msg:
                        next_vis = bool(msg["visible"])
                        if next_vis != client_visible:
                            client_visible = next_vis
                            wake_event.set()
            except Exception:
                pass

        reader_task = asyncio.create_task(_reader())
        try:
            while True:
                if not client_visible:
                    # Window hidden/minimized: skip 8192-FFT completely, only notify state_rev changes
                    cur_rev = desktop.state_rev
                    if cur_rev != last_sent_rev:
                        last_sent_rev = cur_rev
                        await ws.send_json({
                            "heartbeat": True,
                            "state_rev": cur_rev,
                            "desktop_event": desktop.last_event_message,
                        })
                    try:
                        await asyncio.wait_for(wake_event.wait(), timeout=0.45)
                        wake_event.clear()
                    except asyncio.TimeoutError:
                        pass
                    continue

                snap = dsp.analyzer.snapshot()
                st_audio = audio.status()
                cur_rev = desktop.state_rev
                last_sent_rev = cur_rev
                payload = {
                    **snap,
                    "running": st_audio["running"],
                    "monitor_active": st_audio.get("monitor_active", False),
                    "player_pos_s": st_audio["player"]["position_s"],
                    "player_playing": st_audio["player"]["playing"],
                    "sweep_freq": st_audio["generator"]["current_freq"],
                    "gen_enabled": st_audio["generator"]["enabled"],
                    "gen_mode": st_audio["generator"]["mode"],
                    "xrun_count": st_audio["xrun_count"],
                    "state_rev": cur_rev,
                    "desktop_event": desktop.last_event_message,
                }
                await ws.send_json(payload)
                await asyncio.sleep(0.036)  # ~28 fps silky telemetry
        except (WebSocketDisconnect, Exception):
            pass
        finally:
            reader_task.cancel()

    # Serve production frontend if built
    if FRONTEND_DIST.exists():
        app.mount("/", StaticFiles(directory=str(FRONTEND_DIST), html=True), name="static")

    return app, dsp, audio, eq_apo

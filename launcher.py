"""CrestEQ — Native Windows Edge WebView2 Desktop Launcher."""
from __future__ import annotations

import argparse
import os
import socket
import sys
import threading
import time
import urllib.request
import webbrowser

# Ensure pythonw.exe (where stdout/stderr are None) never crashes uvicorn logging
if sys.stdout is None:
    sys.stdout = open(os.devnull, "w", encoding="utf-8")
if sys.stderr is None:
    sys.stderr = open(os.devnull, "w", encoding="utf-8")

import uvicorn

from backend.api.server import APP_DATA_ROOT, BUNDLE_ROOT, FRONTEND_DIST, PRESETS_DIR, create_app
from backend.desktop import SingleInstanceGuard, WindowsTrayAndHotkeys, bring_window_to_front_by_title
from backend.models import DspProfile


def _find_free_port(preferred: int = 18420) -> int:
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
        if s.connect_ex(("127.0.0.1", preferred)) != 0:
            return preferred
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
        s.bind(("127.0.0.1", 0))
        return int(s.getsockname()[1])


def _wait_for_server(url: str, timeout_s: float = 12.0) -> bool:
    deadline = time.time() + timeout_s
    while time.time() < deadline:
        try:
            with urllib.request.urlopen(url, timeout=0.6) as resp:
                if resp.status == 200:
                    return True
        except Exception:
            time.sleep(0.12)
    return False


def main() -> None:
    parser = argparse.ArgumentParser(description="CrestEQ — 64-Bit Hi-Fi Headphone Tuning Workstation")
    parser.add_argument("--port", type=int, default=18420, help="Local API/UI port (default 18420)")
    parser.add_argument("--server", action="store_true", help="Run embedded HTTP/WS server without opening GUI window")
    parser.add_argument("--browser", action="store_true", help="Open UI in system web browser instead of WebView2 window")
    parser.add_argument("--minimized", "--tray", dest="minimized", action="store_true", help="Start silently minimized to Windows system tray")
    args = parser.parse_args()

    # Single-instance guard for native desktop mode: focus existing window instead of spawning a duplicate
    instance_guard = SingleInstanceGuard()
    if not args.server and not args.browser:
        if not instance_guard.acquire():
            instance_guard.signal_existing_instance()
            return

    if not FRONTEND_DIST.exists():
        print("[CrestEQ] Warning: frontend/dist not found. Run `pnpm build` inside frontend/ first.", file=sys.stderr)

    port = _find_free_port(args.port)
    app, dsp, audio, eq_apo = create_app()

    # Preload user's saved hardware-matched presets into Slot A & Slot B if present
    try:
        p_a = PRESETS_DIR / "水月雨准星_HiFi流行人声温润.json"
        p_b = PRESETS_DIR / "水月雨准星_宽松厅堂声场BS2B.json"
        if p_a.exists() or p_b.exists():
            st = dsp.state.model_copy(deep=True)
            if p_a.exists():
                st.slot_a = DspProfile.model_validate_json(p_a.read_text(encoding="utf-8"))
            if p_b.exists():
                st.slot_b = DspProfile.model_validate_json(p_b.read_text(encoding="utf-8"))
            dsp.update_state(st)
    except Exception:
        pass

    if not args.server:
        # Prefer 0ms Equalizer APO Direct Mode when installed & hooked; otherwise auto-arm Zero-Driver Loopback
        apo_st = eq_apo.get_status()
        if apo_st.get("installed") and apo_st.get("include_hooked") and apo_st.get("writable"):
            try:
                audio.routing.eq_apo_auto_sync = True
                audio.routing.eq_apo_device_selector = apo_st.get("recommended_device_selector") or "all"
                audio.routing.mode = "player"
                eq_apo.sync_profile(
                    dsp.active_profile(),
                    fs=dsp.fs,
                    device_selector=audio.routing.eq_apo_device_selector,
                    bypass=dsp.state.bypass,
                    output_gain_db=dsp.state.output_gain_db,
                )
                audio.start_apo_monitor(audio.routing.eq_apo_device_selector)
            except Exception:
                pass
        else:
            try:
                st_lb = audio.enable_quick_global_loopback()
                if not st_lb.get("running"):
                    audio.routing.mode = "player"
                    audio.start()
            except Exception:
                try:
                    audio.routing.mode = "player"
                    audio.start()
                except Exception:
                    pass

    url = f"http://127.0.0.1:{port}/?v={int(time.time())}"
    health_url = f"http://127.0.0.1:{port}/api/health"

    config = uvicorn.Config(app, host="127.0.0.1", port=port, log_level="warning", log_config=None)
    server = uvicorn.Server(config)

    if args.server:
        print(f"[CrestEQ] Listening on {url}", flush=True)
        try:
            server.run()
        finally:
            audio.stop()
        return

    server_thread = threading.Thread(target=server.run, daemon=True)
    server_thread.start()

    if not _wait_for_server(health_url):
        print("[CrestEQ] Failed to start embedded audio/DSP backend.", file=sys.stderr)
        sys.exit(1)

    if args.browser:
        print(f"[CrestEQ] Opening browser at {url}", flush=True)
        webbrowser.open(url)
        try:
            while server_thread.is_alive():
                time.sleep(0.5)
        except KeyboardInterrupt:
            pass
        finally:
            audio.stop()
            server.should_exit = True
        return

    # Native Windows Edge WebView2 Desktop Window + System Tray + Global Hotkeys
    import webview

    window_title = "CrestEQ · 64-Bit Hi-Fi Headphone Tuning Workstation"
    desktop = app.state.desktop
    perform_action = app.state.perform_desktop_action
    quitting = threading.Event()
    page_loaded = threading.Event()
    win_state = {"visible": not args.minimized}

    window = webview.create_window(
        title=window_title,
        url=url,
        width=1440,
        height=900,
        min_size=(1120, 720),
        background_color="#0b0d10",
        text_select=True,
        hidden=bool(args.minimized),
    )

    def _notify_page_visibility(visible: bool) -> None:
        if not page_loaded.is_set() or quitting.is_set():
            return
        def _send() -> None:
            try:
                val = "true" if visible else "false"
                window.evaluate_js(f"window.__cresteqSetVisible && window.__cresteqSetVisible({val})")
            except Exception:
                pass
        threading.Thread(target=_send, daemon=True).start()

    def _show_window() -> None:
        if quitting.is_set():
            return
        try:
            window.show()
            win_state["visible"] = True
            bring_window_to_front_by_title(window_title)
            _notify_page_visibility(True)
        except Exception:
            pass

    def _hide_window() -> None:
        try:
            win_state["visible"] = False
            _notify_page_visibility(False)
            window.hide()
        except Exception:
            pass

    def _toggle_window() -> None:
        if win_state["visible"]:
            _hide_window()
        else:
            _show_window()

    def _handle_desktop_action(action: str, arg=None) -> None:
        if action == "show_window":
            _show_window()
            return
        if action == "toggle_window":
            _toggle_window()
            return
        if action == "quit":
            quitting.set()
            try:
                tray.stop()
            except Exception:
                pass
            try:
                audio.stop()
            except Exception:
                pass
            try:
                window.destroy()
            except Exception:
                pass
            server.should_exit = True
            return
        perform_action(action, arg)

    def _on_closing():
        if quitting.is_set():
            return True
        if desktop.settings.close_to_tray and desktop.tray_active:
            threading.Timer(0.02, _hide_window).start()
            return False
        quitting.set()
        return True

    def _on_loaded() -> None:
        page_loaded.set()
        if not win_state["visible"]:
            _notify_page_visibility(False)

    def _on_shown() -> None:
        win_state["visible"] = True

    window.events.closing += _on_closing
    window.events.loaded += _on_loaded
    window.events.shown += _on_shown

    icon_candidates = [
        BUNDLE_ROOT / "assets" / "cresteq.ico",
        BUNDLE_ROOT.parent / "assets" / "cresteq.ico",
    ]
    icon_path = next((p for p in icon_candidates if p.is_file()), None)

    def _tray_snapshot() -> dict:
        st = dsp.state
        return {
            "bypass": st.bypass,
            "active_slot": st.active_slot,
            "active_name": dsp.active_profile().name,
            "slot_a_name": st.slot_a.name,
            "slot_b_name": st.slot_b.name,
            "muted": False,
        }

    # Preserve live DAC mute readout from backend snapshot while adding window lifecycle handlers
    prev_snapshot = desktop._snapshot_provider or _tray_snapshot
    desktop.bind_handlers(action_handler=_handle_desktop_action, snapshot_provider=prev_snapshot)

    tray = WindowsTrayAndHotkeys(desktop, icon_path=icon_path)

    def _on_webview_started() -> None:
        # Start pure-Win32 tray & hotkeys AFTER pywebview sets DPI awareness & WinForms STA thread
        tray.start()

    webview_storage = APP_DATA_ROOT / "webview_data"
    webview_storage.mkdir(parents=True, exist_ok=True)

    try:
        webview.start(
            func=_on_webview_started,
            gui="edgechromium",
            debug=False,
            private_mode=False,
            storage_path=str(webview_storage),
        )
    finally:
        quitting.set()
        tray.stop()
        audio.stop()
        server.should_exit = True
        instance_guard.release()


if __name__ == "__main__":
    main()

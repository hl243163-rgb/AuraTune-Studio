"""AuraTune Studio — Native Windows Edge WebView2 Desktop Launcher."""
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

from backend.api.server import FRONTEND_DIST, PRESETS_DIR, create_app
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
    parser = argparse.ArgumentParser(description="AuraTune Studio Hi-Fi Headphone Tuning Workstation")
    parser.add_argument("--port", type=int, default=18420, help="Local API/UI port (default 18420)")
    parser.add_argument("--server", action="store_true", help="Run embedded HTTP/WS server without opening GUI window")
    parser.add_argument("--browser", action="store_true", help="Open UI in system web browser instead of WebView2 window")
    args = parser.parse_args()

    if not FRONTEND_DIST.exists():
        print("[AuraTune] Warning: frontend/dist not found. Run `pnpm build` inside frontend/ first.", file=sys.stderr)

    port = _find_free_port(args.port)
    app, dsp, audio, _eq_apo = create_app()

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
        # Auto-arm Zero-Driver WASAPI Loopback Global Tuning if a safe secondary sink exists, else Player mode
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

    url = f"http://127.0.0.1:{port}/"
    health_url = f"http://127.0.0.1:{port}/api/health"

    config = uvicorn.Config(app, host="127.0.0.1", port=port, log_level="warning", log_config=None)
    server = uvicorn.Server(config)

    if args.server:
        print(f"[AuraTune Studio] Listening on {url}", flush=True)
        try:
            server.run()
        finally:
            audio.stop()
        return

    server_thread = threading.Thread(target=server.run, daemon=True)
    server_thread.start()

    if not _wait_for_server(health_url):
        print("[AuraTune] Failed to start embedded audio/DSP backend.", file=sys.stderr)
        sys.exit(1)

    if args.browser:
        print(f"[AuraTune Studio] Opening browser at {url}", flush=True)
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

    # Native Windows Edge WebView2 Desktop Window
    import webview

    window = webview.create_window(
        title="AuraTune Studio · 64-Bit Hi-Fi Headphone Tuning Workstation",
        url=url,
        width=1440,
        height=900,
        min_size=(1120, 720),
        background_color="#090b10",
        text_select=True,
    )

    try:
        webview.start(gui="edgechromium", debug=False)
    finally:
        audio.stop()
        server.should_exit = True


if __name__ == "__main__":
    main()

"""Windows Desktop Shell integration: System Tray, Autostart, Global Hotkeys & Single-Instance Guard.

Pure Win32 ctypes implementation — zero extra third-party dependencies (no pystray/Pillow needed)
and safe no-op stubs on non-Windows platforms for CI/tests.
"""
from __future__ import annotations

import copy
import ctypes
import json
import sys
import threading
import time
from pathlib import Path
from typing import Any, Callable, Optional

from pydantic import BaseModel, Field

if sys.platform == "win32":
    import winreg
    from ctypes import POINTER, Structure, byref, c_int, c_long, c_size_t, c_ssize_t, c_uint, c_ulong, c_void_p, c_wchar, c_wchar_p, wintypes

AUTOSTART_RUN_KEY = r"Software\Microsoft\Windows\CurrentVersion\Run"
AUTOSTART_VALUE_NAME = "CrestEQ"
LEGACY_AUTOSTART_VALUE_NAME = "AuraTuneStudio"
SINGLE_INSTANCE_MUTEX_NAME = r"Local\CrestEQ_SingleInstance_v2"
TRAY_WINDOW_CLASS = "CrestEQTrayWindow"
SHOW_WINDOW_MSG_NAME = "CrestEQ.ShowWindow"

DEFAULT_HOTKEYS: dict[str, dict[str, Any]] = {
    "toggle_bypass": {"combo": "Ctrl+Alt+B", "enabled": True, "label": "切换 DSP 生效 / 原声对比"},
    "toggle_slot": {"combo": "Ctrl+Alt+X", "enabled": True, "label": "切换 Slot A / B 对比槽位"},
    "prev_preset": {"combo": "Ctrl+Alt+[", "enabled": True, "label": "切换到上一套风格预设"},
    "next_preset": {"combo": "Ctrl+Alt+]", "enabled": True, "label": "切换到下一套风格预设"},
    "toggle_mute": {"combo": "Ctrl+Alt+M", "enabled": True, "label": "静音 / 取消静音当前耳机"},
    "toggle_window": {"combo": "Ctrl+Alt+H", "enabled": True, "label": "显示 / 隐藏主界面"},
}

HOTKEY_ORDER = (
    "toggle_bypass",
    "toggle_slot",
    "prev_preset",
    "next_preset",
    "toggle_mute",
    "toggle_window",
)


class HotkeyBindingConfig(BaseModel):
    combo: str = ""
    enabled: bool = True
    label: str = ""


class DesktopSettings(BaseModel):
    close_to_tray: bool = True
    autostart: bool = False
    start_minimized: bool = True
    hotkeys_enabled: bool = True
    hotkeys: dict[str, HotkeyBindingConfig] = Field(
        default_factory=lambda: {k: HotkeyBindingConfig(**v) for k, v in DEFAULT_HOTKEYS.items()}
    )


def normalize_hotkeys(raw: Optional[dict[str, Any]] = None) -> dict[str, HotkeyBindingConfig]:
    out: dict[str, HotkeyBindingConfig] = {}
    src = raw or {}
    for action_id, default_cfg in DEFAULT_HOTKEYS.items():
        val = src.get(action_id)
        if isinstance(val, HotkeyBindingConfig):
            out[action_id] = HotkeyBindingConfig(
                combo=val.combo.strip(),
                enabled=bool(val.enabled),
                label=default_cfg["label"],
            )
        elif isinstance(val, dict):
            out[action_id] = HotkeyBindingConfig(
                combo=str(val.get("combo", default_cfg["combo"])).strip(),
                enabled=bool(val.get("enabled", default_cfg["enabled"])),
                label=default_cfg["label"],
            )
        else:
            out[action_id] = HotkeyBindingConfig(**default_cfg)
    return out


# Win32 Modifier flags
MOD_ALT = 0x0001
MOD_CONTROL = 0x0002
MOD_SHIFT = 0x0004
MOD_WIN = 0x0008
MOD_NOREPEAT = 0x4000

_SPECIAL_VK: dict[str, int] = {
    "space": 0x20,
    "pageup": 0x21,
    "pgup": 0x21,
    "pagedown": 0x22,
    "pgdn": 0x22,
    "end": 0x23,
    "home": 0x24,
    "left": 0x25,
    "arrowleft": 0x25,
    "up": 0x26,
    "arrowup": 0x26,
    "right": 0x27,
    "arrowright": 0x27,
    "down": 0x28,
    "arrowdown": 0x28,
    "insert": 0x2D,
    "ins": 0x2D,
    "delete": 0x2E,
    "del": 0x2E,
    "[": 0xDB,
    "]": 0xDD,
    ";": 0xBA,
    "'": 0xDE,
    ",": 0xBC,
    ".": 0xBE,
    "/": 0xBF,
    "\\": 0xDC,
    "-": 0xBD,
    "=": 0xBB,
    "`": 0xC0,
}


def parse_hotkey_combo(combo: str) -> tuple[int, int]:
    """Parse a combo like 'Ctrl+Alt+B' or 'Ctrl+Shift+[' into (Win32 modifiers, vk_code).

    Raises ValueError if the combo is empty, missing a non-modifier key, or unsupported.
    """
    if not combo or not combo.strip():
        raise ValueError("快捷键不能为空")

    parts = [p.strip() for p in combo.split("+") if p.strip()]
    if not parts:
        raise ValueError("快捷键格式无效")

    mods = 0
    key_token: Optional[str] = None
    for part in parts:
        low = part.lower()
        if low in ("ctrl", "control"):
            mods |= MOD_CONTROL
        elif low == "alt":
            mods |= MOD_ALT
        elif low == "shift":
            mods |= MOD_SHIFT
        elif low in ("win", "meta", "super"):
            mods |= MOD_WIN
        else:
            if key_token is not None:
                raise ValueError(f"仅支持单个主键，检测到多余按键：{part}")
            key_token = part

    if key_token is None:
        raise ValueError("请至少包含一个主键（如 B / X / [ / ] / F8）")

    low_k = key_token.lower()
    vk: Optional[int] = None
    if len(key_token) == 1 and "a" <= low_k <= "z":
        vk = ord(low_k.upper())
    elif len(key_token) == 1 and "0" <= low_k <= "9":
        vk = ord(low_k)
    elif low_k.startswith("f") and low_k[1:].isdigit():
        fnum = int(low_k[1:])
        if 1 <= fnum <= 24:
            vk = 0x70 + (fnum - 1)
    elif low_k in _SPECIAL_VK:
        vk = _SPECIAL_VK[low_k]
    elif key_token in _SPECIAL_VK:
        vk = _SPECIAL_VK[key_token]

    if vk is None:
        raise ValueError(f"不支持的按键：{key_token}")

    if mods == 0 and not (0x70 <= vk <= 0x87):
        raise ValueError("全局快捷键需包含 Ctrl / Alt / Shift / Win 修饰键（或使用 F1–F24）")

    return mods | MOD_NOREPEAT, vk


def build_autostart_command(
    *,
    is_frozen: Optional[bool] = None,
    executable: Optional[str] = None,
    script_path: Optional[Path] = None,
    start_minimized: bool = True,
) -> str:
    frozen = bool(getattr(sys, "frozen", False)) if is_frozen is None else is_frozen
    exe = executable or sys.executable
    flag = " --minimized" if start_minimized else ""
    if frozen:
        return f'"{Path(exe).resolve()}"{flag}'
    py_path = Path(exe).resolve()
    pythonw = py_path.with_name("pythonw.exe")
    runner = pythonw if pythonw.is_file() else py_path
    launcher = (script_path or (Path(__file__).resolve().parents[1] / "launcher.py")).resolve()
    return f'"{runner}" "{launcher}"{flag}'


def get_autostart_enabled(value_name: str = AUTOSTART_VALUE_NAME) -> bool:
    if sys.platform != "win32":
        return False
    try:
        with winreg.OpenKey(winreg.HKEY_CURRENT_USER, AUTOSTART_RUN_KEY, 0, winreg.KEY_READ) as key:
            val, _ = winreg.QueryValueEx(key, value_name)
            return bool(val and str(val).strip())
    except OSError:
        return False


def set_autostart_enabled(
    enabled: bool,
    *,
    start_minimized: bool = True,
    value_name: str = AUTOSTART_VALUE_NAME,
) -> tuple[bool, str]:
    """Enable or disable HKCU Run autostart without requiring UAC elevation."""
    if sys.platform != "win32":
        return False, "当前系统不支持 Windows 开机自启"
    try:
        with winreg.CreateKeyEx(winreg.HKEY_CURRENT_USER, AUTOSTART_RUN_KEY, 0, winreg.KEY_SET_VALUE) as key:
            # Clean up legacy pre-rename startup value if present
            if value_name == AUTOSTART_VALUE_NAME:
                try:
                    winreg.DeleteValue(key, LEGACY_AUTOSTART_VALUE_NAME)
                except FileNotFoundError:
                    pass
            if enabled:
                cmd = build_autostart_command(start_minimized=start_minimized)
                winreg.SetValueEx(key, value_name, 0, winreg.REG_SZ, cmd)
                return True, f"已开启开机自启（{'启动后收进托盘' if start_minimized else '启动后显示窗口'}）"
            try:
                winreg.DeleteValue(key, value_name)
            except FileNotFoundError:
                pass
            return True, "已关闭开机自启"
    except OSError as exc:
        return False, f"修改开机自启失败：{exc}"


def load_desktop_settings(settings_path: Path) -> DesktopSettings:
    defaults = DesktopSettings()
    if settings_path.is_file():
        try:
            raw = json.loads(settings_path.read_text(encoding="utf-8"))
            defaults = DesktopSettings(
                close_to_tray=bool(raw.get("close_to_tray", True)),
                autostart=bool(raw.get("autostart", False)),
                start_minimized=bool(raw.get("start_minimized", True)),
                hotkeys_enabled=bool(raw.get("hotkeys_enabled", True)),
                hotkeys=normalize_hotkeys(raw.get("hotkeys")),
            )
        except Exception:
            pass
    # Registry is the single source of truth for live Windows autostart state
    if sys.platform == "win32":
        defaults.autostart = get_autostart_enabled()
    return defaults


def save_desktop_settings(settings_path: Path, cfg: DesktopSettings) -> DesktopSettings:
    clean = DesktopSettings(
        close_to_tray=bool(cfg.close_to_tray),
        autostart=bool(cfg.autostart),
        start_minimized=bool(cfg.start_minimized),
        hotkeys_enabled=bool(cfg.hotkeys_enabled),
        hotkeys=normalize_hotkeys(cfg.hotkeys),
    )
    settings_path.parent.mkdir(parents=True, exist_ok=True)
    settings_path.write_text(clean.model_dump_json(indent=2), encoding="utf-8")
    return clean


class DesktopController:
    """Shared state + callbacks coordinating API routes, System Tray, and Global Hotkeys."""

    def __init__(self, settings_path: Path) -> None:
        self.settings_path = settings_path
        self._lock = threading.RLock()
        self.settings = load_desktop_settings(settings_path)
        self.hotkey_statuses: dict[str, dict[str, Any]] = {}
        self.state_rev = 0
        self.last_event_message = ""
        self.tray_supported = sys.platform == "win32"
        self.tray_active = False

        self._action_handler: Optional[Callable[[str, Any], None]] = None
        self._snapshot_provider: Optional[Callable[[], dict[str, Any]]] = None
        self._tray_ref: Optional[WindowsTrayAndHotkeys] = None

    def bind_handlers(
        self,
        *,
        action_handler: Callable[[str, Any], None],
        snapshot_provider: Callable[[], dict[str, Any]],
    ) -> None:
        self._action_handler = action_handler
        self._snapshot_provider = snapshot_provider

    def bind_tray(self, tray: Optional["WindowsTrayAndHotkeys"]) -> None:
        self._tray_ref = tray
        self.tray_active = bool(tray and tray.running)

    def dispatch_action(self, action: str, arg: Any = None) -> None:
        handler = self._action_handler
        if handler is not None:
            threading.Thread(target=handler, args=(action, arg), daemon=True).start()

    def get_menu_snapshot(self) -> dict[str, Any]:
        snap = {}
        if self._snapshot_provider is not None:
            try:
                snap = self._snapshot_provider()
            except Exception:
                snap = {}
        with self._lock:
            snap["autostart"] = self.settings.autostart
            return snap

    def emit_external_event(self, message: str = "") -> None:
        """Bump state revision so connected WebSocket UI clients immediately resync & toast."""
        with self._lock:
            self.state_rev += 1
            self.last_event_message = message
        self.refresh_tray_tooltip()

    def refresh_tray_tooltip(self) -> None:
        tray = self._tray_ref
        if tray is not None:
            tray.request_tooltip_update()

    def set_hotkey_statuses(self, statuses: dict[str, dict[str, Any]]) -> None:
        with self._lock:
            self.hotkey_statuses = copy.deepcopy(statuses)

    def get_public_payload(self) -> dict[str, Any]:
        with self._lock:
            if sys.platform == "win32":
                self.settings.autostart = get_autostart_enabled()
            hotkey_rows = []
            for action_id in HOTKEY_ORDER:
                binding = self.settings.hotkeys.get(action_id) or HotkeyBindingConfig(**DEFAULT_HOTKEYS[action_id])
                st = self.hotkey_statuses.get(action_id, {})
                if not self.settings.hotkeys_enabled or not binding.enabled:
                    reg_state = "disabled"
                    reg_err = ""
                elif self.tray_active:
                    reg_state = "registered" if st.get("registered") else "error"
                    reg_err = str(st.get("error", ""))
                else:
                    reg_state = "pending"
                    reg_err = ""
                hotkey_rows.append({
                    "id": action_id,
                    "label": binding.label or DEFAULT_HOTKEYS[action_id]["label"],
                    "combo": binding.combo,
                    "enabled": binding.enabled,
                    "status": reg_state,
                    "error": reg_err,
                })
            return {
                "close_to_tray": self.settings.close_to_tray,
                "autostart": self.settings.autostart,
                "start_minimized": self.settings.start_minimized,
                "hotkeys_enabled": self.settings.hotkeys_enabled,
                "hotkeys": hotkey_rows,
                "tray_supported": self.tray_supported,
                "tray_active": self.tray_active,
            }

    def update_settings(self, new_cfg: DesktopSettings) -> tuple[dict[str, Any], str]:
        with self._lock:
            prev_autostart = self.settings.autostart
            prev_minimized = self.settings.start_minimized

            # Validate enabled hotkey combos eagerly so typos give immediate Chinese feedback
            norm_hk = normalize_hotkeys(new_cfg.hotkeys)
            seen_combos: dict[str, str] = {}
            for action_id in HOTKEY_ORDER:
                b = norm_hk[action_id]
                if not b.enabled:
                    continue
                if not b.combo:
                    raise ValueError(f"「{b.label}」未设置快捷键")
                mods, vk = parse_hotkey_combo(b.combo)
                sig = f"{mods}:{vk}"
                if sig in seen_combos:
                    raise ValueError(f"快捷键 {b.combo} 与「{seen_combos[sig]}」重复")
                seen_combos[sig] = b.label

            notes: list[str] = []
            if sys.platform == "win32" and (
                new_cfg.autostart != prev_autostart
                or (new_cfg.autostart and new_cfg.start_minimized != prev_minimized)
            ):
                ok, msg = set_autostart_enabled(new_cfg.autostart, start_minimized=new_cfg.start_minimized)
                if not ok:
                    raise RuntimeError(msg)
                notes.append(msg)

            saved = save_desktop_settings(
                self.settings_path,
                DesktopSettings(
                    close_to_tray=new_cfg.close_to_tray,
                    autostart=new_cfg.autostart if sys.platform == "win32" else False,
                    start_minimized=new_cfg.start_minimized,
                    hotkeys_enabled=new_cfg.hotkeys_enabled,
                    hotkeys=norm_hk,
                ),
            )
            self.settings = saved

        tray = self._tray_ref
        if tray is not None:
            tray.request_reload_hotkeys()
            tray.request_tooltip_update()

        message = "；".join(notes) if notes else "桌面与快捷键设置已保存并立即生效"
        return self.get_public_payload(), message


class SingleInstanceGuard:
    """Prevent duplicate desktop instances; signal existing tray-hidden window to surface."""

    def __init__(self, mutex_name: str = SINGLE_INSTANCE_MUTEX_NAME) -> None:
        self.mutex_name = mutex_name
        self._handle: Any = None
        self.is_primary = True

    def acquire(self) -> bool:
        if sys.platform != "win32":
            return True
        kernel32 = ctypes.WinDLL("kernel32", use_last_error=True)
        kernel32.CreateMutexW.argtypes = [c_void_p, wintypes.BOOL, c_wchar_p]
        kernel32.CreateMutexW.restype = c_void_p
        handle = kernel32.CreateMutexW(None, False, self.mutex_name)
        err = ctypes.get_last_error()
        self._handle = handle
        if err == 183:  # ERROR_ALREADY_EXISTS
            self.is_primary = False
            return False
        self.is_primary = True
        return True

    def signal_existing_instance(self) -> bool:
        if sys.platform != "win32":
            return False
        user32 = ctypes.WinDLL("user32", use_last_error=True)
        user32.FindWindowW.argtypes = [c_wchar_p, c_wchar_p]
        user32.FindWindowW.restype = c_void_p
        user32.RegisterWindowMessageW.argtypes = [c_wchar_p]
        user32.RegisterWindowMessageW.restype = c_uint
        user32.PostMessageW.argtypes = [c_void_p, c_uint, c_size_t, c_ssize_t]
        user32.PostMessageW.restype = wintypes.BOOL

        hwnd = user32.FindWindowW(TRAY_WINDOW_CLASS, None)
        if not hwnd:
            return False
        msg_id = user32.RegisterWindowMessageW(SHOW_WINDOW_MSG_NAME)
        return bool(user32.PostMessageW(hwnd, msg_id, 0, 0))

    def release(self) -> None:
        if sys.platform == "win32" and self._handle:
            kernel32 = ctypes.WinDLL("kernel32", use_last_error=True)
            kernel32.CloseHandle.argtypes = [c_void_p]
            kernel32.CloseHandle.restype = wintypes.BOOL
            kernel32.CloseHandle(self._handle)
            self._handle = None


def bring_window_to_front_by_title(title: str) -> None:
    """Best-effort Win32 foreground activation for WebView2 window."""
    if sys.platform != "win32":
        return
    try:
        user32 = ctypes.WinDLL("user32", use_last_error=True)
        user32.FindWindowW.argtypes = [c_wchar_p, c_wchar_p]
        user32.FindWindowW.restype = c_void_p
        user32.IsIconic.argtypes = [c_void_p]
        user32.IsIconic.restype = wintypes.BOOL
        user32.ShowWindow.argtypes = [c_void_p, c_int]
        user32.SetForegroundWindow.argtypes = [c_void_p]
        hwnd = user32.FindWindowW(None, title)
        if hwnd:
            if user32.IsIconic(hwnd):
                user32.ShowWindow(hwnd, 9)  # SW_RESTORE
            else:
                user32.ShowWindow(hwnd, 5)  # SW_SHOW
            user32.SetForegroundWindow(hwnd)
    except Exception:
        pass


if sys.platform == "win32":
    WNDPROC = ctypes.WINFUNCTYPE(c_ssize_t, c_void_p, c_uint, c_size_t, c_ssize_t)

    class WNDCLASSEXW(Structure):
        _fields_ = [
            ("cbSize", c_uint),
            ("style", c_uint),
            ("lpfnWndProc", WNDPROC),
            ("cbClsExtra", c_int),
            ("cbWndExtra", c_int),
            ("hInstance", c_void_p),
            ("hIcon", c_void_p),
            ("hCursor", c_void_p),
            ("hbrBackground", c_void_p),
            ("lpszMenuName", c_wchar_p),
            ("lpszClassName", c_wchar_p),
            ("hIconSm", c_void_p),
        ]

    class NOTIFYICONDATAW(Structure):
        _fields_ = [
            ("cbSize", wintypes.DWORD),
            ("hWnd", c_void_p),
            ("uID", c_uint),
            ("uFlags", c_uint),
            ("uCallbackMessage", c_uint),
            ("hIcon", c_void_p),
            ("szTip", c_wchar * 128),
            ("dwState", wintypes.DWORD),
            ("dwStateMask", wintypes.DWORD),
            ("szInfo", c_wchar * 256),
            ("uVersion", c_uint),
            ("szInfoTitle", c_wchar * 64),
            ("dwInfoFlags", wintypes.DWORD),
            ("guidItem", ctypes.c_byte * 16),
            ("hBalloonIcon", c_void_p),
        ]

    class POINT(Structure):
        _fields_ = [("x", c_long), ("y", c_long)]

    class MSG(Structure):
        _fields_ = [
            ("hwnd", c_void_p),
            ("message", c_uint),
            ("wParam", c_size_t),
            ("lParam", c_ssize_t),
            ("time", wintypes.DWORD),
            ("pt", POINT),
            ("lPrivate", wintypes.DWORD),
        ]


class WindowsTrayAndHotkeys:
    """Dedicated Win32 message-pump thread hosting the system tray icon & global hotkeys."""

    # Custom messages
    WM_TRAYICON = 0x8000 + 42          # WM_APP + 42
    WM_APP_RELOAD_HOTKEYS = 0x8000 + 43
    WM_APP_UPDATE_TOOLTIP = 0x8000 + 44
    WM_APP_QUIT = 0x8000 + 45

    WM_DESTROY = 0x0002
    WM_COMMAND = 0x0111
    WM_HOTKEY = 0x0312
    WM_LBUTTONUP = 0x0202
    WM_LBUTTONDBLCLK = 0x0203
    WM_RBUTTONUP = 0x0205
    WM_NULL = 0x0000

    NIM_ADD = 0x00000000
    NIM_MODIFY = 0x00000001
    NIM_DELETE = 0x00000002
    NIF_MESSAGE = 0x00000001
    NIF_ICON = 0x00000002
    NIF_TIP = 0x00000004

    MF_STRING = 0x00000000
    MF_CHECKED = 0x00000008
    MF_SEPARATOR = 0x00000800
    TPM_RIGHTBUTTON = 0x0002
    TPM_BOTTOMALIGN = 0x0020

    IMAGE_ICON = 1
    LR_LOADFROMFILE = 0x0010
    LR_DEFAULTSIZE = 0x0040

    # Tray menu command IDs
    CMD_SHOW = 1001
    CMD_BYPASS = 1002
    CMD_SLOT_A = 1003
    CMD_SLOT_B = 1004
    CMD_PREV_PRESET = 1005
    CMD_NEXT_PRESET = 1006
    CMD_MUTE = 1007
    CMD_AUTOSTART = 1008
    CMD_QUIT = 1009

    def __init__(self, controller: DesktopController, icon_path: Optional[Path] = None) -> None:
        self.controller = controller
        self.icon_path = icon_path
        self.running = False
        self._thread: Optional[threading.Thread] = None
        self._ready = threading.Event()
        self._hwnd: Any = None
        self._hicon: Any = None
        self._wndproc_ref: Any = None
        self._show_msg_id: int = 0
        self._registered_ids: list[int] = []

    def start(self, timeout_s: float = 4.0) -> bool:
        if sys.platform != "win32":
            return False
        if self._thread and self._thread.is_alive():
            return self.running
        self._ready.clear()
        self._thread = threading.Thread(target=self._run_loop, name="CrestEQWin32Tray", daemon=True)
        self._thread.start()
        self._ready.wait(timeout=timeout_s)
        self.controller.bind_tray(self)
        return self.running

    def stop(self) -> None:
        if sys.platform != "win32":
            return
        hwnd = self._hwnd
        if hwnd:
            user32 = ctypes.WinDLL("user32", use_last_error=True)
            user32.PostMessageW.argtypes = [c_void_p, c_uint, c_size_t, c_ssize_t]
            user32.PostMessageW(hwnd, self.WM_APP_QUIT, 0, 0)
        if self._thread and self._thread.is_alive() and threading.current_thread() is not self._thread:
            self._thread.join(timeout=2.0)
        self.running = False
        self.controller.bind_tray(None)

    def request_reload_hotkeys(self) -> None:
        if sys.platform == "win32" and self._hwnd:
            user32 = ctypes.WinDLL("user32", use_last_error=True)
            user32.PostMessageW.argtypes = [c_void_p, c_uint, c_size_t, c_ssize_t]
            user32.PostMessageW(self._hwnd, self.WM_APP_RELOAD_HOTKEYS, 0, 0)

    def request_tooltip_update(self) -> None:
        if sys.platform == "win32" and self._hwnd:
            user32 = ctypes.WinDLL("user32", use_last_error=True)
            user32.PostMessageW.argtypes = [c_void_p, c_uint, c_size_t, c_ssize_t]
            user32.PostMessageW(self._hwnd, self.WM_APP_UPDATE_TOOLTIP, 0, 0)

    def _build_tooltip(self) -> str:
        snap = self.controller.get_menu_snapshot()
        slot = snap.get("active_slot", "A")
        bypass = bool(snap.get("bypass", False))
        mode = "原声对比" if bypass else "DSP 生效"
        name = str(snap.get("active_name", ""))[:42]
        tip = f"CrestEQ · {mode} · Slot {slot}"
        if name:
            tip = f"{tip}\n{name}"
        return tip[:127]

    def _register_all_hotkeys(self, user32, hwnd) -> None:
        for hid in self._registered_ids:
            try:
                user32.UnregisterHotKey(hwnd, hid)
            except Exception:
                pass
        self._registered_ids.clear()

        cfg = self.controller.settings
        statuses: dict[str, dict[str, Any]] = {}
        for idx, action_id in enumerate(HOTKEY_ORDER, start=1):
            binding = cfg.hotkeys.get(action_id)
            if not cfg.hotkeys_enabled or binding is None or not binding.enabled:
                statuses[action_id] = {"registered": False, "error": ""}
                continue
            try:
                mods, vk = parse_hotkey_combo(binding.combo)
            except ValueError as exc:
                statuses[action_id] = {"registered": False, "error": str(exc)}
                continue
            ok = bool(user32.RegisterHotKey(hwnd, idx, mods, vk))
            if ok:
                self._registered_ids.append(idx)
                statuses[action_id] = {"registered": True, "error": ""}
            else:
                err_code = ctypes.get_last_error()
                reason = "已被其他软件占用" if err_code == 1409 else f"注册失败 (代码 {err_code})"
                statuses[action_id] = {"registered": False, "error": reason}
        self.controller.set_hotkey_statuses(statuses)

    def _show_context_menu(self, user32, hwnd) -> None:
        snap = self.controller.get_menu_snapshot()
        bypass = bool(snap.get("bypass", False))
        slot = snap.get("active_slot", "A")
        slot_a_name = str(snap.get("slot_a_name", "预设 A"))[:24]
        slot_b_name = str(snap.get("slot_b_name", "预设 B"))[:24]
        muted = bool(snap.get("muted", False))
        autostart = bool(snap.get("autostart", False))

        menu = user32.CreatePopupMenu()
        if not menu:
            return
        try:
            user32.AppendMenuW(menu, self.MF_STRING, self.CMD_SHOW, "显示 CrestEQ 主界面")
            user32.SetMenuDefaultItem(menu, self.CMD_SHOW, 0)
            user32.AppendMenuW(menu, self.MF_SEPARATOR, 0, None)

            dsp_flags = self.MF_STRING | (self.MF_CHECKED if not bypass else 0)
            user32.AppendMenuW(menu, dsp_flags, self.CMD_BYPASS, "DSP 生效（取消勾选为原声对比）")

            a_flags = self.MF_STRING | (self.MF_CHECKED if slot == "A" else 0)
            b_flags = self.MF_STRING | (self.MF_CHECKED if slot == "B" else 0)
            user32.AppendMenuW(menu, a_flags, self.CMD_SLOT_A, f"槽位 A：{slot_a_name}")
            user32.AppendMenuW(menu, b_flags, self.CMD_SLOT_B, f"槽位 B：{slot_b_name}")

            user32.AppendMenuW(menu, self.MF_STRING, self.CMD_PREV_PRESET, "切换到上一套预设")
            user32.AppendMenuW(menu, self.MF_STRING, self.CMD_NEXT_PRESET, "切换到下一套预设")
            user32.AppendMenuW(menu, self.MF_SEPARATOR, 0, None)

            mute_flags = self.MF_STRING | (self.MF_CHECKED if muted else 0)
            user32.AppendMenuW(menu, mute_flags, self.CMD_MUTE, "静音当前耳机")

            auto_flags = self.MF_STRING | (self.MF_CHECKED if autostart else 0)
            user32.AppendMenuW(menu, auto_flags, self.CMD_AUTOSTART, "开机自启动")

            user32.AppendMenuW(menu, self.MF_SEPARATOR, 0, None)
            user32.AppendMenuW(menu, self.MF_STRING, self.CMD_QUIT, "退出 CrestEQ")

            pt = POINT()
            user32.GetCursorPos(byref(pt))
            user32.SetForegroundWindow(hwnd)
            user32.TrackPopupMenu(menu, self.TPM_RIGHTBUTTON | self.TPM_BOTTOMALIGN, pt.x, pt.y, 0, hwnd, None)
            user32.PostMessageW(hwnd, self.WM_NULL, 0, 0)
        finally:
            user32.DestroyMenu(menu)

    def _run_loop(self) -> None:
        user32 = ctypes.WinDLL("user32", use_last_error=True)
        shell32 = ctypes.WinDLL("shell32", use_last_error=True)
        kernel32 = ctypes.WinDLL("kernel32", use_last_error=True)

        # Explicit 64-bit safe prototypes
        kernel32.GetModuleHandleW.argtypes = [c_wchar_p]
        kernel32.GetModuleHandleW.restype = c_void_p

        user32.DefWindowProcW.argtypes = [c_void_p, c_uint, c_size_t, c_ssize_t]
        user32.DefWindowProcW.restype = c_ssize_t
        user32.RegisterClassExW.argtypes = [POINTER(WNDCLASSEXW)]
        user32.RegisterClassExW.restype = wintypes.WORD
        user32.UnregisterClassW.argtypes = [c_wchar_p, c_void_p]
        user32.CreateWindowExW.argtypes = [
            wintypes.DWORD, c_wchar_p, c_wchar_p, wintypes.DWORD,
            c_int, c_int, c_int, c_int, c_void_p, c_void_p, c_void_p, c_void_p,
        ]
        user32.CreateWindowExW.restype = c_void_p
        user32.DestroyWindow.argtypes = [c_void_p]
        user32.RegisterWindowMessageW.argtypes = [c_wchar_p]
        user32.RegisterWindowMessageW.restype = c_uint
        user32.PostQuitMessage.argtypes = [c_int]
        user32.GetMessageW.argtypes = [POINTER(MSG), c_void_p, c_uint, c_uint]
        user32.GetMessageW.restype = c_int
        user32.TranslateMessage.argtypes = [POINTER(MSG)]
        user32.DispatchMessageW.argtypes = [POINTER(MSG)]
        user32.DispatchMessageW.restype = c_ssize_t
        user32.LoadImageW.argtypes = [c_void_p, c_wchar_p, c_uint, c_int, c_int, c_uint]
        user32.LoadImageW.restype = c_void_p
        user32.LoadIconW.argtypes = [c_void_p, c_void_p]
        user32.LoadIconW.restype = c_void_p
        user32.DestroyIcon.argtypes = [c_void_p]
        user32.CreatePopupMenu.argtypes = []
        user32.CreatePopupMenu.restype = c_void_p
        user32.AppendMenuW.argtypes = [c_void_p, c_uint, c_size_t, c_wchar_p]
        user32.AppendMenuW.restype = wintypes.BOOL
        user32.SetMenuDefaultItem.argtypes = [c_void_p, c_uint, c_uint]
        user32.SetMenuDefaultItem.restype = wintypes.BOOL
        user32.DestroyMenu.argtypes = [c_void_p]
        user32.GetCursorPos.argtypes = [POINTER(POINT)]
        user32.SetForegroundWindow.argtypes = [c_void_p]
        user32.TrackPopupMenu.argtypes = [c_void_p, c_uint, c_int, c_int, c_int, c_void_p, c_void_p]
        user32.TrackPopupMenu.restype = wintypes.BOOL
        user32.PostMessageW.argtypes = [c_void_p, c_uint, c_size_t, c_ssize_t]
        user32.PostMessageW.restype = wintypes.BOOL
        user32.RegisterHotKey.argtypes = [c_void_p, c_int, c_uint, c_uint]
        user32.RegisterHotKey.restype = wintypes.BOOL
        user32.UnregisterHotKey.argtypes = [c_void_p, c_int]
        user32.UnregisterHotKey.restype = wintypes.BOOL

        shell32.Shell_NotifyIconW.argtypes = [wintypes.DWORD, POINTER(NOTIFYICONDATAW)]
        shell32.Shell_NotifyIconW.restype = wintypes.BOOL
        shell32.ExtractIconExW.argtypes = [c_wchar_p, c_int, POINTER(c_void_p), POINTER(c_void_p), c_uint]
        shell32.ExtractIconExW.restype = c_uint

        self._show_msg_id = user32.RegisterWindowMessageW(SHOW_WINDOW_MSG_NAME)
        hinst = kernel32.GetModuleHandleW(None)

        nid = NOTIFYICONDATAW()
        nid.cbSize = ctypes.sizeof(NOTIFYICONDATAW)

        def wndproc(hwnd, msg, wparam, lparam):
            try:
                if msg == self.WM_TRAYICON:
                    if lparam in (self.WM_LBUTTONUP, self.WM_LBUTTONDBLCLK):
                        self.controller.dispatch_action("show_window")
                        return 0
                    if lparam == self.WM_RBUTTONUP:
                        self._show_context_menu(user32, hwnd)
                        return 0
                elif msg == self.WM_COMMAND:
                    cmd = wparam & 0xFFFF
                    if cmd == self.CMD_SHOW:
                        self.controller.dispatch_action("show_window")
                    elif cmd == self.CMD_BYPASS:
                        self.controller.dispatch_action("toggle_bypass")
                    elif cmd == self.CMD_SLOT_A:
                        self.controller.dispatch_action("switch_slot", "A")
                    elif cmd == self.CMD_SLOT_B:
                        self.controller.dispatch_action("switch_slot", "B")
                    elif cmd == self.CMD_PREV_PRESET:
                        self.controller.dispatch_action("prev_preset")
                    elif cmd == self.CMD_NEXT_PRESET:
                        self.controller.dispatch_action("next_preset")
                    elif cmd == self.CMD_MUTE:
                        self.controller.dispatch_action("toggle_mute")
                    elif cmd == self.CMD_AUTOSTART:
                        self.controller.dispatch_action("toggle_autostart")
                    elif cmd == self.CMD_QUIT:
                        self.controller.dispatch_action("quit")
                    return 0
                elif msg == self.WM_HOTKEY:
                    hid = int(wparam)
                    if 1 <= hid <= len(HOTKEY_ORDER):
                        self.controller.dispatch_action(HOTKEY_ORDER[hid - 1])
                    return 0
                elif msg == self.WM_APP_RELOAD_HOTKEYS:
                    self._register_all_hotkeys(user32, hwnd)
                    return 0
                elif msg == self.WM_APP_UPDATE_TOOLTIP:
                    nid.szTip = self._build_tooltip()
                    nid.uFlags = self.NIF_TIP
                    shell32.Shell_NotifyIconW(self.NIM_MODIFY, byref(nid))
                    return 0
                elif msg == self._show_msg_id and self._show_msg_id != 0:
                    self.controller.dispatch_action("show_window")
                    return 0
                elif msg == self.WM_APP_QUIT:
                    user32.DestroyWindow(hwnd)
                    return 0
                elif msg == self.WM_DESTROY:
                    for hid in self._registered_ids:
                        try:
                            user32.UnregisterHotKey(hwnd, hid)
                        except Exception:
                            pass
                    self._registered_ids.clear()
                    shell32.Shell_NotifyIconW(self.NIM_DELETE, byref(nid))
                    user32.PostQuitMessage(0)
                    return 0
            except Exception:
                pass
            return user32.DefWindowProcW(hwnd, msg, wparam, lparam)

        self._wndproc_ref = WNDPROC(wndproc)

        wc = WNDCLASSEXW()
        wc.cbSize = ctypes.sizeof(WNDCLASSEXW)
        wc.lpfnWndProc = self._wndproc_ref
        wc.hInstance = hinst
        wc.lpszClassName = TRAY_WINDOW_CLASS
        user32.RegisterClassExW(byref(wc))

        # Hidden top-level window (required so TrackPopupMenu & WM_HOTKEY work reliably)
        hwnd = user32.CreateWindowExW(
            0, TRAY_WINDOW_CLASS, "CrestEQTray", 0,
            0, 0, 0, 0, None, None, hinst, None,
        )
        if not hwnd:
            self._ready.set()
            return
        self._hwnd = hwnd

        # Load crisp AuraTune .ico for system tray
        hicon = None
        if self.icon_path and self.icon_path.is_file():
            hicon = user32.LoadImageW(
                None, str(self.icon_path), self.IMAGE_ICON, 32, 32, self.LR_LOADFROMFILE
            )
        if not hicon:
            small_icon = c_void_p()
            if shell32.ExtractIconExW(sys.executable, 0, None, byref(small_icon), 1) > 0 and small_icon.value:
                hicon = small_icon.value
        if not hicon:
            hicon = user32.LoadIconW(None, c_void_p(32512))  # IDI_APPLICATION
        self._hicon = hicon

        nid.hWnd = hwnd
        nid.uID = 1
        nid.uFlags = self.NIF_MESSAGE | self.NIF_ICON | self.NIF_TIP
        nid.uCallbackMessage = self.WM_TRAYICON
        nid.hIcon = hicon
        nid.szTip = self._build_tooltip()
        shell32.Shell_NotifyIconW(self.NIM_ADD, byref(nid))

        self._register_all_hotkeys(user32, hwnd)
        self.running = True
        self._ready.set()

        msg = MSG()
        while user32.GetMessageW(byref(msg), None, 0, 0) > 0:
            user32.TranslateMessage(byref(msg))
            user32.DispatchMessageW(byref(msg))

        self.running = False
        self._hwnd = None
        if self._hicon:
            try:
                user32.DestroyIcon(self._hicon)
            except Exception:
                pass
            self._hicon = None
        try:
            user32.UnregisterClassW(TRAY_WINDOW_CLASS, hinst)
        except Exception:
            pass

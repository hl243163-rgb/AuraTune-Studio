"""Lightweight Windows Core Audio endpoint volume reader & setter (pure ctypes COM, zero extra deps)."""
from __future__ import annotations

import ctypes
import sys
from ctypes import POINTER, Structure, byref, c_bool, c_float, c_int, c_uint, c_ulong, c_void_p, c_wchar_p
from typing import Optional

if sys.platform == "win32":
    import winreg


class GUID(Structure):
    _fields_ = [
        ("Data1", c_ulong),
        ("Data2", ctypes.c_ushort),
        ("Data3", ctypes.c_ushort),
        ("Data4", ctypes.c_ubyte * 8),
    ]

    @classmethod
    def from_str(cls, s: str) -> "GUID":
        s = s.strip("{}").replace("-", "")
        d1 = int(s[0:8], 16)
        d2 = int(s[8:12], 16)
        d3 = int(s[12:16], 16)
        d4 = (ctypes.c_ubyte * 8)(*[int(s[16 + i * 2 : 18 + i * 2], 16) for i in range(8)])
        return cls(d1, d2, d3, d4)


CLSID_MMDeviceEnumerator = GUID.from_str("BCDE0395-E52F-467C-8E3D-C4579291692E")
IID_IMMDeviceEnumerator = GUID.from_str("A95664D2-9614-4F35-A746-DE8DB63617E6")
IID_IAudioEndpointVolume = GUID.from_str("5CDF2C82-841E-4546-9722-0CF74078229A")
GUID_NULL = GUID(0, 0, 0, (ctypes.c_ubyte * 8)())

CLSCTX_ALL = 23
E_RENDER = 0
DEVICE_STATE_ACTIVE = 1


def _com_call(ptr: c_void_p, vtable_index: int, restype, *argtypes_and_vals):
    """Invoke a COM method by vtable slot index safely on 64-bit Windows."""
    vtable = ctypes.cast(ptr, POINTER(POINTER(c_void_p))).contents
    argtypes = [c_void_p] + [t for t, _ in argtypes_and_vals]
    vals = [ptr] + [v for _, v in argtypes_and_vals]
    func_type = ctypes.WINFUNCTYPE(restype, *argtypes)
    func = func_type(vtable[vtable_index])
    return func(*vals)


def _release(ptr: c_void_p) -> None:
    if ptr and ptr.value:
        _com_call(ptr, 2, c_ulong)


def _lookup_friendly_name(endpoint_id: str) -> str:
    """Read Windows Render endpoint friendly name from MMDevices registry (fast & exact)."""
    if sys.platform != "win32":
        return endpoint_id
    # endpoint_id looks like '{0.0.0.00000000}.{guid}'
    parts = endpoint_id.split(".")
    guid_part = parts[-1] if parts else endpoint_id
    subkey = rf"SOFTWARE\Microsoft\Windows\CurrentVersion\MMDevices\Audio\Render\{guid_part}\Properties"
    try:
        with winreg.OpenKey(winreg.HKEY_LOCAL_MACHINE, subkey) as k:
            try:
                desc, _ = winreg.QueryValueEx(k, "{a45c254e-df1c-4efd-8020-67d146a850e0},2")
            except OSError:
                desc = ""
            try:
                iface, _ = winreg.QueryValueEx(k, "{b3f8fa53-0004-438e-9003-51a46e139bfc},6")
            except OSError:
                iface = ""
            if desc and iface:
                return f"{desc} ({iface})"
            return str(desc or iface or endpoint_id)
    except OSError:
        return endpoint_id


def _with_com(fn):
    if sys.platform != "win32":
        return fn(None)
    ole32 = ctypes.windll.ole32
    ole32.CoInitializeEx.argtypes = [c_void_p, c_ulong]
    ole32.CoInitializeEx.restype = c_int
    ole32.CoCreateInstance.argtypes = [POINTER(GUID), c_void_p, c_ulong, POINTER(GUID), POINTER(c_void_p)]
    ole32.CoCreateInstance.restype = c_int
    ole32.CoTaskMemFree.argtypes = [c_void_p]

    hr_init = ole32.CoInitializeEx(None, 0x0)  # COINIT_MULTITHREADED
    did_init = hr_init in (0, 1)
    enum_ptr = c_void_p()
    try:
        hr = ole32.CoCreateInstance(
            byref(CLSID_MMDeviceEnumerator),
            None,
            CLSCTX_ALL,
            byref(IID_IMMDeviceEnumerator),
            byref(enum_ptr),
        )
        if hr != 0 or not enum_ptr.value:
            return None
        return fn(enum_ptr, ole32)
    finally:
        _release(enum_ptr)
        if did_init:
            ole32.CoUninitialize()


def list_render_endpoint_volumes() -> list[dict]:
    """Return active Windows playback endpoints with exact volume (0..100), dB, mute, and is_default."""
    if sys.platform != "win32":
        return []

    def _run(enum_ptr: c_void_p, ole32) -> list[dict]:
        # GetDefaultAudioEndpoint (vtable slot 4: EnumAudioEndpoints=3, GetDefaultAudioEndpoint=4)
        def_dev = c_void_p()
        def_id = ""
        hr = _com_call(enum_ptr, 4, c_int, (c_int, E_RENDER), (c_int, 0), (POINTER(c_void_p), byref(def_dev)))
        if hr == 0 and def_dev.value:
            id_ptr = c_wchar_p()
            if _com_call(def_dev, 5, c_int, (POINTER(c_wchar_p), byref(id_ptr))) == 0 and id_ptr.value:
                def_id = id_ptr.value
                ole32.CoTaskMemFree(ctypes.cast(id_ptr, c_void_p))
            _release(def_dev)

        col_ptr = c_void_p()
        hr = _com_call(
            enum_ptr, 3, c_int, (c_int, E_RENDER), (c_uint, DEVICE_STATE_ACTIVE), (POINTER(c_void_p), byref(col_ptr))
        )
        if hr != 0 or not col_ptr.value:
            return []

        items: list[dict] = []
        try:
            count = c_uint(0)
            _com_call(col_ptr, 3, c_int, (POINTER(c_uint), byref(count)))
            for i in range(count.value):
                dev_ptr = c_void_p()
                if _com_call(col_ptr, 4, c_int, (c_uint, i), (POINTER(c_void_p), byref(dev_ptr))) != 0:
                    continue
                try:
                    id_ptr = c_wchar_p()
                    ep_id = ""
                    if _com_call(dev_ptr, 5, c_int, (POINTER(c_wchar_p), byref(id_ptr))) == 0 and id_ptr.value:
                        ep_id = id_ptr.value
                        ole32.CoTaskMemFree(ctypes.cast(id_ptr, c_void_p))

                    vol_ptr = c_void_p()
                    hr_act = _com_call(
                        dev_ptr,
                        3,
                        c_int,
                        (POINTER(GUID), byref(IID_IAudioEndpointVolume)),
                        (c_uint, CLSCTX_ALL),
                        (c_void_p, None),
                        (POINTER(c_void_p), byref(vol_ptr)),
                    )
                    if hr_act != 0 or not vol_ptr.value:
                        continue
                    try:
                        # IAudioEndpointVolume vtable:
                        # 3:Register, 4:Unregister, 5:GetChannelCount, 6:SetMasterVolumeLevel,
                        # 7:SetMasterVolumeLevelScalar, 8:GetMasterVolumeLevel, 9:GetMasterVolumeLevelScalar,
                        # 14:SetMute, 15:GetMute
                        db_val = c_float(0.0)
                        sc_val = c_float(0.0)
                        mute_val = c_bool(False)
                        _com_call(vol_ptr, 8, c_int, (POINTER(c_float), byref(db_val)))
                        _com_call(vol_ptr, 9, c_int, (POINTER(c_float), byref(sc_val)))
                        _com_call(vol_ptr, 15, c_int, (POINTER(c_bool), byref(mute_val)))
                        items.append({
                            "id": ep_id,
                            "name": _lookup_friendly_name(ep_id),
                            "volume_pct": int(round(sc_val.value * 100.0)),
                            "volume_db": round(float(db_val.value), 1),
                            "muted": bool(mute_val.value),
                            "is_default": ep_id == def_id,
                        })
                    finally:
                        _release(vol_ptr)
                finally:
                    _release(dev_ptr)
        finally:
            _release(col_ptr)
        return items

    return _with_com(_run) or []


def set_render_endpoint_volume(
    endpoint_id: str,
    volume_pct: Optional[int] = None,
    muted: Optional[bool] = None,
) -> bool:
    """Set master volume (0..100%) and/or mute on a specific Windows playback endpoint."""
    if sys.platform != "win32":
        return False

    def _run(enum_ptr: c_void_p, _ole32) -> bool:
        # GetDevice (vtable slot 5)
        dev_ptr = c_void_p()
        hr = _com_call(enum_ptr, 5, c_int, (c_wchar_p, endpoint_id), (POINTER(c_void_p), byref(dev_ptr)))
        if hr != 0 or not dev_ptr.value:
            return False
        try:
            vol_ptr = c_void_p()
            hr_act = _com_call(
                dev_ptr,
                3,
                c_int,
                (POINTER(GUID), byref(IID_IAudioEndpointVolume)),
                (c_uint, CLSCTX_ALL),
                (c_void_p, None),
                (POINTER(c_void_p), byref(vol_ptr)),
            )
            if hr_act != 0 or not vol_ptr.value:
                return False
            try:
                if muted is not None:
                    _com_call(vol_ptr, 14, c_int, (c_bool, bool(muted)), (POINTER(GUID), byref(GUID_NULL)))
                if volume_pct is not None:
                    scalar = max(0.0, min(1.0, float(volume_pct) / 100.0))
                    _com_call(vol_ptr, 7, c_int, (c_float, scalar), (POINTER(GUID), byref(GUID_NULL)))
                return True
            finally:
                _release(vol_ptr)
        finally:
            _release(dev_ptr)

    return bool(_with_com(_run))

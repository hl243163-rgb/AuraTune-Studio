# -*- mode: python ; coding: utf-8 -*-
"""PyInstaller spec for CrestEQ standalone Windows desktop software."""
from pathlib import Path
from PyInstaller.utils.hooks import collect_all, collect_submodules

ROOT = Path(SPECPATH).resolve()

datas = [
    (str(ROOT / "frontend" / "dist"), "frontend/dist"),
    (str(ROOT / "presets"), "bundled_presets"),
    (str(ROOT / "assets" / "cresteq.ico"), "assets"),
]
_eq_apo_installer = ROOT / "assets" / "installers" / "EqualizerAPO-x64-1.4.2.exe"
if _eq_apo_installer.is_file():
    datas.append((str(_eq_apo_installer), "installers"))
binaries = []
hiddenimports = [
    "uvicorn.logging",
    "uvicorn.loops",
    "uvicorn.loops.auto",
    "uvicorn.protocols",
    "uvicorn.protocols.http",
    "uvicorn.protocols.http.auto",
    "uvicorn.protocols.http.h11_impl",
    "uvicorn.protocols.websockets",
    "uvicorn.protocols.websockets.auto",
    "uvicorn.protocols.websockets.websockets_impl",
    "uvicorn.lifespan",
    "uvicorn.lifespan.on",
    "scipy.special._cdflib",
    "scipy.signal.windows",
    "scipy.optimize",
    "pythonnet",
    "clr_loader",
    "webview.platforms.winforms",
    "webview.platforms.edgechromium",
]

# Collect native audio DLLs & WebView2 binaries cleanly
for pkg in ("_sounddevice_data", "_soundfile_data", "pyaudiowpatch", "webview", "clr_loader", "pythonnet"):
    try:
        d, b, h = collect_all(pkg)
        datas += d
        binaries += b
        hiddenimports += h
    except Exception:
        pass

hiddenimports += collect_submodules("backend")

a = Analysis(
    [str(ROOT / "launcher.py")],
    pathex=[str(ROOT)],
    binaries=binaries,
    datas=datas,
    hiddenimports=hiddenimports,
    hookspath=[],
    hooksconfig={},
    runtime_hooks=[],
    excludes=[
        "tkinter",
        "matplotlib",
        "PIL",
        "IPython",
        "pytest",
        "notebook",
        "torch",
        "tensorflow",
    ],
    noarchive=False,
)

pyz = PYZ(a.pure)

exe = EXE(
    pyz,
    a.scripts,
    [],
    exclude_binaries=True,
    name="CrestEQ",
    debug=False,
    bootloader_ignore_signals=False,
    strip=False,
    upx=False,
    console=False,
    disable_windowed_traceback=False,
    icon=str(ROOT / "assets" / "cresteq.ico"),
)

coll = COLLECT(
    exe,
    a.binaries,
    a.datas,
    strip=False,
    upx=False,
    name="CrestEQ",
)

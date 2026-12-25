"""Equalizer APO auto-detection, bundled offline installer, registry hook inspection, and 0ms live config hot-sync."""
from __future__ import annotations

import ctypes
import hashlib
import os
import re
import subprocess
import sys
from pathlib import Path
from typing import Optional

from backend.audio.win_volume import list_render_endpoint_volumes
from backend.autoeq.database import export_equalizer_apo_text
from backend.dsp.convolver import export_peq_to_fir_wav
from backend.models import DspProfile

DEFAULT_EQ_APO_ROOTS = [
    Path(r"C:\Program Files\EqualizerAPO"),
    Path(r"C:\Program Files (x86)\EqualizerAPO"),
]

BUNDLED_INSTALLER_VERSION = "1.4.2"
BUNDLED_INSTALLER_NAME = f"EqualizerAPO-x64-{BUNDLED_INSTALLER_VERSION}.exe"
BUNDLED_INSTALLER_SHA256 = "7403BE7427BBE1936A40DDED082829B6E217FC4F5990FEE5CBA501F0AE055AFA"

_DAC_PRIORITY_HINTS = ("nicehck", "hifi", "usb", "dac", "moondrop", "fiio", "topping", "smsl", "qudelix", "ifi")


def _sha256_file(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as f:
        for chunk in iter(lambda: f.read(1024 * 1024), b""):
            h.update(chunk)
    return h.hexdigest().upper()


class EqualizerApoManager:
    """Manages bundled Equalizer APO installation, device hooks, and zero-latency live config sync."""

    def __init__(self, workspace_root: Path, bundle_root: Optional[Path] = None) -> None:
        self.workspace_root = workspace_root
        self.bundle_root = bundle_root or workspace_root
        self.export_dir = workspace_root / "exports"
        self.export_dir.mkdir(parents=True, exist_ok=True)
        self.custom_config_dir: Optional[Path] = None
        self.last_sync_path: str = ""
        self.last_sync_error: str = ""

    def detect_install_root(self) -> Optional[Path]:
        if self.custom_config_dir and self.custom_config_dir.exists():
            return self.custom_config_dir.parent
        for root in DEFAULT_EQ_APO_ROOTS:
            if (root / "config").is_dir():
                return root
        return None

    def detect_config_dir(self) -> Optional[Path]:
        if self.custom_config_dir and self.custom_config_dir.exists():
            return self.custom_config_dir
        root = self.detect_install_root()
        return (root / "config") if root is not None else None

    def find_configurator_exe(self) -> Optional[Path]:
        root = self.detect_install_root()
        if root is None:
            return None
        for exe_name in ("DeviceSelector.exe", "Configurator.exe"):
            candidate = root / exe_name
            if candidate.is_file():
                return candidate
        return None

    def find_bundled_installer(self) -> Optional[Path]:
        candidates = [
            self.bundle_root / "installers" / BUNDLED_INSTALLER_NAME,
            self.bundle_root / "assets" / "installers" / BUNDLED_INSTALLER_NAME,
            self.workspace_root / "installers" / BUNDLED_INSTALLER_NAME,
            self.workspace_root / "assets" / "installers" / BUNDLED_INSTALLER_NAME,
        ]
        for p in candidates:
            if p.is_file():
                return p
        return None

    def list_hooked_devices(self) -> list[dict]:
        """Read HKLM\\SOFTWARE\\EqualizerAPO\\Child APOs (read-only) and resolve Windows friendly names."""
        if sys.platform != "win32":
            return []
        try:
            import winreg
        except ImportError:
            return []

        # Build GUID -> friendly endpoint name lookup from live Windows Core Audio render endpoints
        ep_by_guid: dict[str, str] = {}
        try:
            for ep in list_render_endpoint_volumes():
                ep_id = str(ep.get("id", ""))
                # Endpoint id format: "{0.0.0.00000000}.{xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx}"
                m = re.search(r"(\{[0-9a-fA-F-]{36}\})$", ep_id)
                if m:
                    ep_by_guid[m.group(1).lower()] = str(ep.get("name", "")).strip()
        except Exception:
            pass

        def _read_mmdevice_names(guid: str) -> tuple[str, str]:
            """Fallback read of MMDevices\\Audio\\Render\\{GUID}\\Properties for disconnected/non-render devices."""
            for flow in ("Render", "Capture"):
                prop_path = rf"SOFTWARE\Microsoft\Windows\CurrentVersion\MMDevices\Audio\{flow}\{guid}\Properties"
                try:
                    with winreg.OpenKey(winreg.HKEY_LOCAL_MACHINE, prop_path, 0, winreg.KEY_READ) as pk:
                        def _val(key_name: str) -> str:
                            try:
                                v, _ = winreg.QueryValueEx(pk, key_name)
                                return str(v).strip()
                            except OSError:
                                return ""

                        # PKEY_Device_DeviceDesc / PKEY_DeviceInterface_FriendlyName / PKEY_Device_FriendlyName
                        conn = _val("{a45c254e-df1c-4efd-8020-67d146a850e0},2")
                        dev = _val("{b3f8fa53-0004-438e-9003-51a46e139bfc},6")
                        friendly = _val("{a45c254e-df1c-4efd-8020-67d146a850e0},14")
                        if dev or conn or friendly:
                            return (dev or friendly or conn), conn
                except OSError:
                    continue
            return "", ""

        found: list[dict] = []
        seen: set[str] = set()
        reg_paths = (
            r"SOFTWARE\EqualizerAPO\Child APOs",
            r"SOFTWARE\WOW6432Node\EqualizerAPO\Child APOs",
        )
        for reg_path in reg_paths:
            try:
                with winreg.OpenKey(winreg.HKEY_LOCAL_MACHINE, reg_path, 0, winreg.KEY_READ) as root_key:
                    sub_count, _, _ = winreg.QueryInfoKey(root_key)
                    for i in range(sub_count):
                        guid = winreg.EnumKey(root_key, i)
                        gl = guid.lower()
                        if gl in seen:
                            continue
                        seen.add(gl)

                        dev_name = ""
                        conn_name = ""
                        label = ep_by_guid.get(gl, "")
                        if label:
                            # Split e.g. "扬声器 (NICEHCK HiFi Audio)" -> conn="扬声器", dev="NICEHCK HiFi Audio"
                            m_par = re.match(r"^(.+?)\s*\((.+)\)$", label)
                            if m_par:
                                conn_name = m_par.group(1).strip()
                                dev_name = m_par.group(2).strip()
                            else:
                                dev_name = label
                        else:
                            dev_name, conn_name = _read_mmdevice_names(guid)
                            if conn_name and dev_name and dev_name != conn_name:
                                label = f"{conn_name} ({dev_name})"
                            else:
                                label = dev_name or conn_name or guid

                        found.append({
                            "guid": guid,
                            "device_name": dev_name or label,
                            "connection_name": conn_name,
                            "label": label,
                        })
            except OSError:
                continue

        found.sort(
            key=lambda d: (
                not any(h in d["label"].lower() for h in _DAC_PRIORITY_HINTS),
                d["label"].lower(),
            )
        )
        return found

    def get_status(self) -> dict:
        cfg_dir = self.detect_config_dir()
        installed = cfg_dir is not None
        include_hooked = False
        writable = False

        if cfg_dir is not None:
            writable = os.access(cfg_dir, os.W_OK)
            main_cfg = cfg_dir / "config.txt"
            if main_cfg.exists():
                try:
                    txt = main_cfg.read_text(encoding="utf-8", errors="ignore").lower()
                    include_hooked = ("cresteq_active.txt" in txt) or ("auratune_active.txt" in txt)
                except OSError:
                    pass

        installer = self.find_bundled_installer()
        configurator = self.find_configurator_exe()
        hooked_devices = self.list_hooked_devices() if installed else []
        rec_selector = hooked_devices[0]["device_name"] if hooked_devices else "all"

        return {
            "installed": installed,
            "config_dir": str(cfg_dir) if cfg_dir else "",
            "writable": writable,
            "include_hooked": include_hooked,
            "local_export_path": str(self.export_dir / "cresteq_active.txt"),
            "last_sync_path": self.last_sync_path,
            "last_sync_error": self.last_sync_error,
            "installer_bundled": installer is not None,
            "installer_version": BUNDLED_INSTALLER_VERSION,
            "installer_size_mb": round(installer.stat().st_size / (1024 * 1024), 1) if installer else 0.0,
            "installer_path": str(installer) if installer else "",
            "configurator_path": str(configurator) if configurator else "",
            "hooked_devices": hooked_devices,
            "recommended_device_selector": rec_selector,
        }

    @staticmethod
    def _shell_launch_with_workdir(exe_path: Path) -> None:
        """Launch a Windows executable with lpDirectory set to its own folder (critical for Qt plugins)."""
        if sys.platform == "win32":
            ret = ctypes.windll.shell32.ShellExecuteW(
                None,
                "open",
                str(exe_path),
                None,
                str(exe_path.parent),
                1,  # SW_SHOWNORMAL
            )
            if ret <= 32:
                subprocess.Popen([str(exe_path)], cwd=str(exe_path.parent))

    def launch_bundled_installer(self) -> dict:
        """Verify SHA-256 and launch bundled Equalizer APO installer asynchronously via Windows shell."""
        installer = self.find_bundled_installer()
        if installer is None:
            return {
                "ok": False,
                "message": f"未找到内置的 {BUNDLED_INSTALLER_NAME} 安装包，请重新运行打包脚本或前往官方下载。",
            }

        try:
            digest = _sha256_file(installer)
            if digest != BUNDLED_INSTALLER_SHA256:
                return {
                    "ok": False,
                    "message": "内置安装包 SHA-256 校验未通过，为保护系统安全已中止启动。",
                }
            self._shell_launch_with_workdir(installer)
            return {
                "ok": True,
                "message": f"已启动软件内置 Equalizer APO v{BUNDLED_INSTALLER_VERSION} 安装向导（免二次下载）：请允许授权 → 勾选你的耳机/小尾巴 → 选稍后重启即可。",
                "path": str(installer),
            }
        except Exception as exc:
            return {"ok": False, "message": f"启动内置安装程序失败: {exc}"}

    def launch_configurator(self) -> dict:
        """Open Equalizer APO DeviceSelector / Configurator with its install root as working dir."""
        exe = self.find_configurator_exe()
        if exe is None:
            return {"ok": False, "message": "未检测到 Equalizer APO 设备选择器（请先安装 Equalizer APO）"}
        try:
            self._shell_launch_with_workdir(exe)
            return {"ok": True, "message": f"已打开 Equalizer APO 设备选择器（{exe.name}），勾选你的有线耳机/小尾巴后点确定即可。"}
        except Exception as exc:
            return {"ok": False, "message": f"打开设备选择器失败: {exc}"}

    def _migrate_legacy_config_if_needed(self, cfg_dir: Path) -> None:
        """Seamlessly migrate legacy `Include: auratune_active.txt` -> `cresteq_active.txt` (prevents double-EQ)."""
        main_cfg = cfg_dir / "config.txt"
        if not main_cfg.exists():
            return
        try:
            existing = main_cfg.read_text(encoding="utf-8", errors="ignore")
            if "auratune_active.txt" not in existing.lower():
                return
            lines = existing.splitlines()
            new_lines: list[str] = []
            inserted_crest = "cresteq_active.txt" in existing.lower()
            for ln in lines:
                low = ln.strip().lower()
                if "auratune_active.txt" in low:
                    if not inserted_crest:
                        new_lines.append("Include: cresteq_active.txt")
                        inserted_crest = True
                    continue
                if low.startswith("# auratune studio live sync"):
                    new_lines.append("# CrestEQ Live Sync")
                    continue
                new_lines.append(ln)
            main_cfg.write_text("\n".join(new_lines).rstrip() + "\n", encoding="utf-8")
            legacy_file = cfg_dir / "auratune_active.txt"
            if legacy_file.exists():
                try:
                    legacy_file.unlink()
                except OSError:
                    pass
        except OSError:
            pass

    def sync_profile(
        self,
        profile: DspProfile,
        fs: float = 48000.0,
        device_selector: str = "all",
        bypass: bool = False,
        include_fir_wav: bool = False,
        output_gain_db: float = 0.0,
    ) -> dict:
        """Write live cresteq_active.txt to Equalizer APO config dir (and local exports/)."""
        self.last_sync_error = ""
        cfg_dir = self.detect_config_dir()
        target_dir = cfg_dir if (cfg_dir is not None and os.access(cfg_dir, os.W_OK)) else self.export_dir

        if cfg_dir is not None and os.access(cfg_dir, os.W_OK):
            self._migrate_legacy_config_if_needed(cfg_dir)

        conv_path: str | None = None
        if include_fir_wav and profile.fir.enabled and profile.fir.ir_path and Path(profile.fir.ir_path).exists():
            conv_path = profile.fir.ir_path
        elif include_fir_wav and not bypass:
            fir_wav = export_peq_to_fir_wav(profile.peq, fs=int(fs), taps=8192, phase_mode="minimum")
            fir_file = target_dir / "cresteq_fir.wav"
            try:
                fir_file.write_bytes(fir_wav)
                conv_path = str(fir_file)
            except OSError as exc:
                self.last_sync_error = f"FIR 写入失败: {exc}"

        if bypass:
            lines = ["# CrestEQ — BYPASS ACTIVE"]
            if device_selector and device_selector.lower() != "all":
                lines.append(f"Device: {device_selector}")
            lines.append("Preamp: 0.00 dB")
            apo_text = "\n".join(lines) + "\n"
        else:
            apo_text = export_equalizer_apo_text(
                profile.peq,
                fs=fs,
                profile_name=profile.name,
                device_selector=device_selector,
                convolution_wav_path=conv_path,
                output_gain_db=output_gain_db,
                spatial=profile.spatial,
            )

        local_file = self.export_dir / "cresteq_active.txt"
        local_file.write_text(apo_text, encoding="utf-8")

        written_to = local_file
        if target_dir != self.export_dir:
            try:
                apo_file = target_dir / "cresteq_active.txt"
                apo_file.write_text(apo_text, encoding="utf-8")
                written_to = apo_file
            except OSError as exc:
                self.last_sync_error = f"无法写入 Equalizer APO 目录（可能需要管理员权限）: {exc}"

        self.last_sync_path = str(written_to)
        status = self.get_status()
        status["synced_text"] = apo_text
        return status

    def install_include_hook(self) -> dict:
        """Safely hook `Include: cresteq_active.txt` in Equalizer APO config.txt (removing stock -6dB demo)."""
        cfg_dir = self.detect_config_dir()
        if cfg_dir is None:
            return {"ok": False, "message": "未检测到 Equalizer APO 安装目录 (C:\\Program Files\\EqualizerAPO\\config)"}

        main_cfg = cfg_dir / "config.txt"
        try:
            self._migrate_legacy_config_if_needed(cfg_dir)
            existing = main_cfg.read_text(encoding="utf-8", errors="ignore") if main_cfg.exists() else ""
            if "cresteq_active.txt" in existing.lower():
                return {"ok": True, "message": "config.txt 已包含 CrestEQ 实时调音挂钩"}

            backup = cfg_dir / "config.txt.cresteq.bak"
            if main_cfg.exists() and not backup.exists():
                backup.write_text(existing, encoding="utf-8")

            # Equalizer APO ships with a stock demo config (`Preamp: -6 dB` + `Include: example.txt`).
            # Replace stock demo cleanly so it never colors or attenuates CrestEQ's live tuning.
            is_stock_demo = (
                "include: example.txt" in existing.lower()
                and len([ln for ln in existing.splitlines() if ln.strip() and not ln.strip().startswith("#")]) <= 5
            )
            if is_stock_demo or not existing.strip():
                updated = (
                    "# CrestEQ Live Sync (Equalizer APO stock demo backed up to config.txt.cresteq.bak)\n"
                    "Include: cresteq_active.txt\n"
                )
            else:
                updated = existing.rstrip() + "\n\n# CrestEQ Live Sync\nInclude: cresteq_active.txt\n"

            main_cfg.write_text(updated, encoding="utf-8")
            return {"ok": True, "message": f"已成功挂载到 {main_cfg}（原配置已备份至 {backup.name}）"}
        except OSError as exc:
            return {
                "ok": False,
                "message": f"写入 config.txt 失败（请以管理员权限运行或手动添加 Include: cresteq_active.txt）: {exc}",
            }

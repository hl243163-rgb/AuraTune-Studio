"""Equalizer APO auto-detection, live config hot-sync, and Windows routing diagnostics."""
from __future__ import annotations

import os
from pathlib import Path
from typing import Optional

from backend.autoeq.database import export_equalizer_apo_text
from backend.dsp.convolver import export_peq_to_fir_wav
from backend.models import DspProfile

DEFAULT_EQ_APO_DIRS = [
    Path(r"C:\Program Files\EqualizerAPO\config"),
    Path(r"C:\Program Files (x86)\EqualizerAPO\config"),
]


class EqualizerApoManager:
    """Manages zero-latency live config sync with Equalizer APO on Windows."""

    def __init__(self, workspace_root: Path) -> None:
        self.workspace_root = workspace_root
        self.export_dir = workspace_root / "exports"
        self.export_dir.mkdir(parents=True, exist_ok=True)
        self.custom_config_dir: Optional[Path] = None
        self.last_sync_path: str = ""
        self.last_sync_error: str = ""

    def detect_config_dir(self) -> Optional[Path]:
        if self.custom_config_dir and self.custom_config_dir.exists():
            return self.custom_config_dir
        for d in DEFAULT_EQ_APO_DIRS:
            if d.exists() and d.is_dir():
                return d
        return None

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
                    txt = main_cfg.read_text(encoding="utf-8", errors="ignore")
                    include_hooked = "auratune_active.txt" in txt.lower()
                except OSError:
                    pass

        return {
            "installed": installed,
            "config_dir": str(cfg_dir) if cfg_dir else "",
            "writable": writable,
            "include_hooked": include_hooked,
            "local_export_path": str(self.export_dir / "auratune_active.txt"),
            "last_sync_path": self.last_sync_path,
            "last_sync_error": self.last_sync_error,
        }

    def sync_profile(
        self,
        profile: DspProfile,
        fs: float = 48000.0,
        device_selector: str = "all",
        bypass: bool = False,
        include_fir_wav: bool = False,
    ) -> dict:
        """Write live auratune_active.txt to Equalizer APO config dir (and local exports/)."""
        self.last_sync_error = ""
        cfg_dir = self.detect_config_dir()
        target_dir = cfg_dir if (cfg_dir is not None and os.access(cfg_dir, os.W_OK)) else self.export_dir

        conv_path: str | None = None
        if include_fir_wav and profile.fir.enabled and profile.fir.ir_path and Path(profile.fir.ir_path).exists():
            conv_path = profile.fir.ir_path
        elif include_fir_wav and not bypass:
            # Optional baked FIR export
            fir_wav = export_peq_to_fir_wav(profile.peq, fs=int(fs), taps=8192, phase_mode="minimum")
            fir_file = target_dir / "auratune_fir.wav"
            try:
                fir_file.write_bytes(fir_wav)
                conv_path = str(fir_file)
            except OSError as exc:
                self.last_sync_error = f"FIR 写入失败: {exc}"

        if bypass:
            apo_text = "# AuraTune Studio — BYPASS ACTIVE\nPreamp: 0.00 dB\n"
        else:
            apo_text = export_equalizer_apo_text(
                profile.peq,
                fs=fs,
                profile_name=profile.name,
                device_selector=device_selector,
                convolution_wav_path=conv_path,
            )

        # Always keep a copy in local exports/
        local_file = self.export_dir / "auratune_active.txt"
        local_file.write_text(apo_text, encoding="utf-8")

        written_to = local_file
        if target_dir != self.export_dir:
            try:
                apo_file = target_dir / "auratune_active.txt"
                apo_file.write_text(apo_text, encoding="utf-8")
                written_to = apo_file
            except OSError as exc:
                self.last_sync_error = f"无法写入 Equalizer APO 目录（可能需要管理员权限）: {exc}"

        self.last_sync_path = str(written_to)
        status = self.get_status()
        status["synced_text"] = apo_text
        return status

    def install_include_hook(self) -> dict:
        """Safely append `Include: auratune_active.txt` to Equalizer APO config.txt (with .bak backup)."""
        cfg_dir = self.detect_config_dir()
        if cfg_dir is None:
            return {"ok": False, "message": "未检测到 Equalizer APO 安装目录 (C:\\Program Files\\EqualizerAPO\\config)"}

        main_cfg = cfg_dir / "config.txt"
        try:
            existing = main_cfg.read_text(encoding="utf-8", errors="ignore") if main_cfg.exists() else ""
            if "auratune_active.txt" in existing.lower():
                return {"ok": True, "message": "config.txt 已包含 AuraTune 实时调音挂钩"}

            backup = cfg_dir / "config.txt.auratune.bak"
            if main_cfg.exists() and not backup.exists():
                backup.write_text(existing, encoding="utf-8")

            updated = existing.rstrip() + "\n\n# AuraTune Studio Live Sync\nInclude: auratune_active.txt\n"
            main_cfg.write_text(updated, encoding="utf-8")
            return {"ok": True, "message": f"已成功挂载到 {main_cfg}（原配置已备份至 {backup.name}）"}
        except OSError as exc:
            return {"ok": False, "message": f"写入 config.txt 失败（请以管理员权限运行或手动添加 Include: auratune_active.txt）: {exc}"}

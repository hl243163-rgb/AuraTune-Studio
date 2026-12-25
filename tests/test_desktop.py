"""Unit tests for AuraTune Studio desktop shell: hotkeys, settings, autostart & API."""
from __future__ import annotations

from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from backend.api.server import create_app
from backend.desktop import (
    DesktopController,
    DesktopSettings,
    HotkeyBindingConfig,
    MOD_ALT,
    MOD_CONTROL,
    MOD_NOREPEAT,
    MOD_SHIFT,
    build_autostart_command,
    load_desktop_settings,
    parse_hotkey_combo,
    save_desktop_settings,
)


def test_parse_hotkey_combo_variants_and_validation() -> None:
    mods, vk = parse_hotkey_combo("Ctrl+Alt+B")
    assert mods == (MOD_CONTROL | MOD_ALT | MOD_NOREPEAT)
    assert vk == ord("B")

    mods, vk = parse_hotkey_combo("ctrl+shift+[")
    assert mods == (MOD_CONTROL | MOD_SHIFT | MOD_NOREPEAT)
    assert vk == 0xDB

    mods, vk = parse_hotkey_combo("F9")
    assert mods == MOD_NOREPEAT
    assert vk == 0x78

    with pytest.raises(ValueError):
        parse_hotkey_combo("")
    with pytest.raises(ValueError):
        parse_hotkey_combo("Ctrl+Alt")
    with pytest.raises(ValueError):
        parse_hotkey_combo("B")  # bare non-F key rejected


def test_build_autostart_command_frozen_and_dev() -> None:
    cmd_frozen = build_autostart_command(
        is_frozen=True,
        executable=r"C:\Apps\AuraTune\AuraTuneStudio.exe",
        start_minimized=True,
    )
    assert cmd_frozen.endswith('AuraTuneStudio.exe" --minimized')

    cmd_frozen_visible = build_autostart_command(
        is_frozen=True,
        executable=r"C:\Apps\AuraTune\AuraTuneStudio.exe",
        start_minimized=False,
    )
    assert "--minimized" not in cmd_frozen_visible

    cmd_dev = build_autostart_command(
        is_frozen=False,
        executable=r"C:\Python312\python.exe",
        script_path=Path(r"C:\Work\launcher.py"),
        start_minimized=True,
    )
    assert 'launcher.py" --minimized' in cmd_dev


def test_desktop_settings_roundtrip_and_duplicate_guard(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    settings_file = tmp_path / "desktop_settings.json"
    monkeypatch.setattr("backend.desktop.get_autostart_enabled", lambda *a, **kw: False)

    cfg = DesktopSettings(
        close_to_tray=False,
        autostart=False,
        start_minimized=False,
        hotkeys_enabled=True,
    )
    cfg.hotkeys["toggle_bypass"] = HotkeyBindingConfig(combo="Ctrl+Shift+B", enabled=True)
    save_desktop_settings(settings_file, cfg)

    loaded = load_desktop_settings(settings_file)
    assert loaded.close_to_tray is False
    assert loaded.start_minimized is False
    assert loaded.hotkeys["toggle_bypass"].combo == "Ctrl+Shift+B"

    # Duplicate hotkey check must raise ValueError
    ctrl = DesktopController(settings_file)
    dup_cfg = ctrl.settings.model_copy(deep=True)
    dup_cfg.hotkeys["toggle_slot"] = HotkeyBindingConfig(combo="Ctrl+Shift+B", enabled=True)
    with pytest.raises(ValueError, match="重复"):
        ctrl.update_settings(dup_cfg)


def test_desktop_api_and_hotkey_actions(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr("backend.desktop.get_autostart_enabled", lambda *a, **kw: False)
    app, dsp, audio, _ = create_app()
    app.state.desktop.settings_path = tmp_path / "desktop_settings.json"
    client = TestClient(app)

    res = client.get("/api/desktop/settings")
    assert res.status_code == 200
    data = res.json()
    assert data["close_to_tray"] is True
    assert len(data["hotkeys"]) == 6

    # Reject duplicate hotkey via HTTP 400
    hk_map = {row["id"]: {"combo": row["combo"], "enabled": row["enabled"]} for row in data["hotkeys"]}
    hk_map["toggle_slot"]["combo"] = hk_map["toggle_bypass"]["combo"]
    bad = client.put(
        "/api/desktop/settings",
        json={
            "close_to_tray": True,
            "autostart": False,
            "start_minimized": True,
            "hotkeys_enabled": True,
            "hotkeys": hk_map,
        },
    )
    assert bad.status_code == 400

    # Valid update
    hk_map["toggle_slot"]["combo"] = "Ctrl+Alt+Z"
    ok = client.put(
        "/api/desktop/settings",
        json={
            "close_to_tray": True,
            "autostart": False,
            "start_minimized": True,
            "hotkeys_enabled": True,
            "hotkeys": hk_map,
        },
    )
    assert ok.status_code == 200
    assert any(r["id"] == "toggle_slot" and r["combo"] == "Ctrl+Alt+Z" for r in ok.json()["hotkeys"])

    # Trigger external hotkey actions and verify state_rev bumps
    rev0 = app.state.desktop.state_rev
    init_bypass = dsp.state.bypass
    app.state.perform_desktop_action("toggle_bypass")
    assert dsp.state.bypass is (not init_bypass)
    assert app.state.desktop.state_rev == rev0 + 1

    # Restore original bypass & clean up
    app.state.perform_desktop_action("toggle_bypass")
    init_slot = dsp.state.active_slot
    app.state.perform_desktop_action("toggle_slot")
    assert dsp.state.active_slot != init_slot
    app.state.perform_desktop_action("toggle_slot")

    audio.stop()

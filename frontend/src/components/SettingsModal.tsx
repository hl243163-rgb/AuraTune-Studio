import React, { useEffect, useRef, useState } from 'react';
import {
  ArrowRight,
  CheckCircle2,
  ClipboardCopy,
  Download,
  FolderOpen,
  Headphones,
  Keyboard,
  PackageCheck,
  Palette,
  RefreshCw,
  RotateCcw,
  Settings,
  Share2,
  ShieldCheck,
  Sliders,
  Upload,
  Volume2,
  VolumeX,
  X,
  Zap,
} from 'lucide-react';
import { api } from '../api';
import type {
  AudioRoutingConfig,
  AudioStatus,
  DesktopSettingsPayload,
  DeviceCatalog,
  DspProfile,
  EndpointVolume,
  EqApoStatus,
  FullAppPayload,
  HotkeyStatusItem,
  LimiterConfig,
  PeqConfig,
  UiPreferences,
} from '../types';
import { RangeSlider } from './RangeSlider';

export type SettingsSection = 'audio' | 'quality' | 'interface' | 'export';

interface SettingsModalProps {
  open: boolean;
  initialSection: SettingsSection;
  audio: AudioStatus;
  eqApo: EqApoStatus;
  activeProfile: DspProfile;
  uiPrefs: UiPreferences;
  onClose: () => void;
  onAudioUpdated: (status: AudioStatus) => void;
  onEqApoUpdated: (status: EqApoStatus) => void;
  onStateReplaced: (payload: FullAppPayload) => void;
  onUpdatePeq: (patch: Partial<PeqConfig>, commit?: boolean) => void;
  onUpdateLimiter: (patch: Partial<LimiterConfig>, commit?: boolean) => void;
  onUpdateUiPrefs: (patch: Partial<UiPreferences>) => void;
  onNotify: (msg: string) => void;
}

const NAV_ITEMS: Array<{ id: SettingsSection; label: string; sub: string; icon: React.ReactNode }> = [
  { id: 'audio', label: '声音连接与音量', sub: '选耳机 · 调硬件音量', icon: <Headphones size={15} /> },
  { id: 'quality', label: '音质与护耳保护', sub: '采样率 · 延迟 · 防爆音', icon: <ShieldCheck size={15} /> },
  { id: 'interface', label: '界面与桌面常驻', sub: '配色 · 托盘 · 快捷键', icon: <Palette size={15} /> },
  { id: 'export', label: '联动与导入导出', sub: 'APO · Wavelet · 备份', icon: <Share2 size={15} /> },
];

export const SettingsModal: React.FC<SettingsModalProps> = ({
  open,
  initialSection,
  audio,
  eqApo,
  activeProfile,
  uiPrefs,
  onClose,
  onAudioUpdated,
  onEqApoUpdated,
  onStateReplaced,
  onUpdatePeq,
  onUpdateLimiter,
  onUpdateUiPrefs,
  onNotify,
}) => {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const [section, setSection] = useState<SettingsSection>(initialSection);
  const [devices, setDevices] = useState<DeviceCatalog | null>(null);
  const [volumes, setVolumes] = useState<EndpointVolume[]>([]);
  const [draft, setDraft] = useState<AudioRoutingConfig>(audio.routing);
  const [importText, setImportText] = useState('');
  const [exportPreview, setExportPreview] = useState('');
  const [desktopCfg, setDesktopCfg] = useState<DesktopSettingsPayload | null>(null);
  const [recordingHotkeyId, setRecordingHotkeyId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const DEFAULT_HOTKEY_MAP: Record<string, string> = {
    toggle_bypass: 'Ctrl+Alt+B',
    toggle_slot: 'Ctrl+Alt+X',
    prev_preset: 'Ctrl+Alt+[',
    next_preset: 'Ctrl+Alt+]',
    toggle_mute: 'Ctrl+Alt+M',
    toggle_window: 'Ctrl+Alt+H',
  };

  useEffect(() => {
    setSection(initialSection);
  }, [initialSection]);

  useEffect(() => {
    setDraft(audio.routing);
  }, [audio.routing]);

  const refreshSystemAudio = () => {
    api.getDevices().then(setDevices).catch(() => {});
    api.getEndpointVolumes().then(setVolumes).catch(() => {});
    api.getApoStatus().then(onEqApoUpdated).catch(() => {});
    api.getDesktopSettings().then(setDesktopCfg).catch(() => {});
  };

  const persistDesktopSettings = async (
    next: DesktopSettingsPayload,
    silentSuccess = false
  ) => {
    setDesktopCfg(next);
    const hotkeysDict: Record<string, { combo: string; enabled: boolean; label?: string }> = {};
    for (const h of next.hotkeys) {
      hotkeysDict[h.id] = { combo: h.combo, enabled: h.enabled, label: h.label };
    }
    try {
      const saved = await api.updateDesktopSettings({
        close_to_tray: next.close_to_tray,
        autostart: next.autostart,
        start_minimized: next.start_minimized,
        hotkeys_enabled: next.hotkeys_enabled,
        hotkeys: hotkeysDict,
      });
      setDesktopCfg(saved);
      if (!silentSuccess && saved.message) onNotify(saved.message);
    } catch (err: any) {
      api.getDesktopSettings().then(setDesktopCfg).catch(() => {});
      onNotify(`保存桌面设置失败：${err.message}`);
    }
  };

  // Capture hotkey combination safely without letting Escape dismiss the modal
  useEffect(() => {
    if (!recordingHotkeyId || !desktopCfg) return;
    const onKeyDown = (e: KeyboardEvent) => {
      e.preventDefault();
      e.stopPropagation();
      if (e.key === 'Escape') {
        setRecordingHotkeyId(null);
        return;
      }
      if (['Control', 'Alt', 'Shift', 'Meta'].includes(e.key)) return;

      const mods: string[] = [];
      if (e.ctrlKey) mods.push('Ctrl');
      if (e.altKey) mods.push('Alt');
      if (e.shiftKey) mods.push('Shift');
      if (e.metaKey) mods.push('Win');

      const codeMap: Record<string, string> = {
        BracketLeft: '[',
        BracketRight: ']',
        Semicolon: ';',
        Quote: "'",
        Comma: ',',
        Period: '.',
        Slash: '/',
        Backslash: '\\',
        Minus: '-',
        Equal: '=',
        Backquote: '`',
        Space: 'Space',
        ArrowUp: 'Up',
        ArrowDown: 'Down',
        ArrowLeft: 'Left',
        ArrowRight: 'Right',
      };
      let keyToken = '';
      if (e.code.startsWith('Key')) keyToken = e.code.slice(3).toUpperCase();
      else if (e.code.startsWith('Digit')) keyToken = e.code.slice(5);
      else if (/^F([1-9]|1\d|2[0-4])$/.test(e.code)) keyToken = e.code;
      else if (codeMap[e.code]) keyToken = codeMap[e.code];
      else if (['Home', 'End', 'PageUp', 'PageDown', 'Insert', 'Delete'].includes(e.code)) keyToken = e.code;
      else if (e.key.length === 1) keyToken = e.key.toUpperCase();

      if (!keyToken) {
        onNotify('不支持该按键，请改用字母 / 数字 / F1–F24 / 方括号等');
        return;
      }
      if (mods.length === 0 && !/^F([1-9]|1\d|2[0-4])$/.test(keyToken)) {
        onNotify('全局快捷键需至少包含 Ctrl / Alt / Shift / Win 中的一个');
        return;
      }
      const combo = [...mods, keyToken].join('+');
      setRecordingHotkeyId(null);
      const next: DesktopSettingsPayload = {
        ...desktopCfg,
        hotkeys: desktopCfg.hotkeys.map((h) =>
          h.id === recordingHotkeyId ? { ...h, combo, enabled: true } : h
        ),
      };
      void persistDesktopSettings(next);
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [recordingHotkeyId, desktopCfg]);

  // Native <dialog> modal lifecycle (Modern Web Guidance)
  useEffect(() => {
    const dlg = dialogRef.current;
    if (!dlg) return;
    if (open) {
      if (!dlg.open) dlg.showModal();
      refreshSystemAudio();
      api.exportApoText(audio.routing.eq_apo_device_selector).then(setExportPreview).catch(() => {});
    } else if (dlg.open) {
      dlg.close();
    }
  }, [open, audio.routing.eq_apo_device_selector]);

  // Light-dismiss fallback when browser lacks native closedby
  useEffect(() => {
    const dlg = dialogRef.current;
    if (!dlg) return;
    const handleClose = () => {
      dlg.returnValue = '';
      onClose();
    };
    dlg.addEventListener('close', handleClose);

    if (!('closedBy' in HTMLDialogElement.prototype)) {
      let pressedOutside = false;
      const outside = (e: PointerEvent) => {
        const r = dlg.getBoundingClientRect();
        return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
      };
      const onDown = (e: PointerEvent) => {
        pressedOutside = outside(e);
      };
      const onUp = (e: PointerEvent) => {
        if (pressedOutside && outside(e)) dlg.close();
      };
      dlg.addEventListener('pointerdown', onDown);
      dlg.addEventListener('pointerup', onUp);
      return () => {
        dlg.removeEventListener('close', handleClose);
        dlg.removeEventListener('pointerdown', onDown);
        dlg.removeEventListener('pointerup', onUp);
      };
    }
    return () => dlg.removeEventListener('close', handleClose);
  }, [onClose]);

  const handleApplyRouting = async (override?: AudioRoutingConfig) => {
    const cfg = override ?? draft;
    setBusy(true);
    try {
      const st = await api.updateRouting(cfg);
      if (!st.running) {
        onAudioUpdated(await api.startAudio());
      } else {
        onAudioUpdated(st);
      }
      refreshSystemAudio();
      onNotify('音频设置已保存并生效');
    } catch (err: any) {
      onNotify(`设置应用失败：${err.message}`);
    } finally {
      setBusy(false);
    }
  };

  const handleSetVol = async (epId: string, pct?: number, muted?: boolean) => {
    // Optimistically update slider for butter-smooth feel
    setVolumes((prev) =>
      prev.map((v) =>
        v.id === epId
          ? {
              ...v,
              volume_pct: pct !== undefined ? pct : v.volume_pct,
              muted: muted !== undefined ? muted : v.muted,
            }
          : v
      )
    );
    try {
      const fresh = await api.setEndpointVolume(epId, pct, muted);
      setVolumes(fresh);
    } catch {
      /* ignore transient error */
    }
  };

  const handleLaunchBundledInstaller = async () => {
    setBusy(true);
    try {
      const res = await api.launchApoInstaller();
      onNotify(res.message);
    } catch (err: any) {
      onNotify(`启动内置安装包失败：${err.message}`);
    } finally {
      setBusy(false);
    }
  };

  const handleLaunchConfigurator = async () => {
    setBusy(true);
    try {
      const res = await api.launchApoConfigurator();
      onNotify(res.message);
    } catch (err: any) {
      onNotify(`打开设备选择器失败：${err.message}`);
    } finally {
      setBusy(false);
    }
  };

  const handleEnableApoDirect = async () => {
    setBusy(true);
    try {
      const preferred =
        draft.eq_apo_device_selector && draft.eq_apo_device_selector.toLowerCase() !== 'all'
          ? draft.eq_apo_device_selector
          : eqApo.recommended_device_selector || 'all';
      const res = await api.enableApoDirectMode(preferred);
      onAudioUpdated(res.audio);
      onEqApoUpdated(res.eq_apo);
      setDraft(res.audio.routing);
      if (res.eq_apo.synced_text) setExportPreview(res.eq_apo.synced_text);
      refreshSystemAudio();
      onNotify(res.message);
    } catch (err: any) {
      onNotify(`开启 APO 直驱失败：${err.message}`);
    } finally {
      setBusy(false);
    }
  };

  const handleSyncApo = async (includeFir = false) => {
    setBusy(true);
    try {
      const st = await api.syncApo(draft.eq_apo_device_selector, includeFir);
      onEqApoUpdated(st);
      if (st.synced_text) setExportPreview(st.synced_text);
      onNotify(st.last_sync_error ? `同步提示：${st.last_sync_error}` : `已同步至 ${st.last_sync_path}`);
    } catch (err: any) {
      onNotify(`同步失败：${err.message}`);
    } finally {
      setBusy(false);
    }
  };

  const handleImportApo = async () => {
    if (!importText.trim()) return;
    setBusy(true);
    try {
      const res = await api.importApo(importText);
      onStateReplaced(res);
      setImportText('');
      onNotify('已成功导入 EQ 参量配置！');
    } catch (err: any) {
      onNotify(`导入失败：${err.message}`);
    } finally {
      setBusy(false);
    }
  };

  const copyText = async (fetcher: () => Promise<string>, label: string) => {
    try {
      const txt = await fetcher();
      setExportPreview(txt);
      await navigator.clipboard.writeText(txt);
      onNotify(`已复制 ${label} 配置到剪贴板`);
    } catch (err: any) {
      onNotify(`复制失败：${err.message}`);
    }
  };

  // Match active output & loopback endpoints in Windows volume list (works in APO Direct Mode even when stream is idle)
  const apoDirectActive = Boolean(eqApo.installed && eqApo.include_hooked && audio.routing.eq_apo_auto_sync);
  const hookedList = eqApo.hooked_devices ?? [];
  const selectedOutDevName =
    audio.output_device_name ||
    (apoDirectActive && audio.routing.eq_apo_device_selector && audio.routing.eq_apo_device_selector.toLowerCase() !== 'all'
      ? audio.routing.eq_apo_device_selector
      : '') ||
    devices?.outputs.find((d) => d.id === draft.output_device_id)?.name ||
    '';
  const outKey = selectedOutDevName.replace(/^扬声器\s*\(|\)$/g, '').trim().slice(0, 10).toLowerCase();
  const outVol =
    volumes.find((v) => outKey && v.name.toLowerCase().includes(outKey)) ||
    volumes.find((v) => v.is_default) ||
    volumes[0];
  const lbKey = (audio.loopback_device_name || 'Steam Streaming').replace(/^扬声器\s*\(|\)$/g, '').trim().slice(0, 10).toLowerCase();
  const lbVol = volumes.find((v) => lbKey && v.name.toLowerCase().includes(lbKey));

  return (
    <dialog
      ref={dialogRef}
      className="aura-dialog"
      style={{ width: 'min(940px, 94vw)', height: 'min(640px, 88vh)' }}
      aria-labelledby="settings-modal-title"
      {...({ closedby: 'any' } as any)}
    >
      {open && (
        <>
      <div className="dialog-head">
        <h1 id="settings-modal-title">
          <Settings size={16} color="var(--accent-gold)" />
          设置中心 · CrestEQ
        </h1>
        <form method="dialog">
          <button type="submit" className="btn btn-sm" aria-label="关闭设置窗口">
            <X size={14} />
            关闭
          </button>
        </form>
      </div>

      {/* Left Sidebar + Right Content Pane */}
      <div style={{ display: 'grid', gridTemplateColumns: '205px minmax(0, 1fr)', minHeight: 0, overflow: 'hidden' }}>
        {/* Left Navigation */}
        <nav
          aria-label="设置分类"
          style={{
            borderRight: '1px solid var(--border-hairline)',
            background: 'var(--bg-sidebar)',
            padding: 10,
            display: 'flex',
            flexDirection: 'column',
            gap: 5,
          }}
        >
          {NAV_ITEMS.map((item) => {
            const active = section === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setSection(item.id)}
                style={{
                  textAlign: 'left',
                  padding: '9px 10px',
                  borderRadius: 7,
                  border: `1px solid ${active ? 'var(--border-gold)' : 'transparent'}`,
                  background: active ? 'var(--accent-gold-dim)' : 'transparent',
                  color: active ? 'var(--accent-gold)' : 'var(--text-primary)',
                  cursor: 'pointer',
                  display: 'flex',
                  alignItems: 'center',
                  gap: 9,
                }}
              >
                <span style={{ opacity: active ? 1 : 0.72 }}>{item.icon}</span>
                <div style={{ display: 'grid', gap: 1 }}>
                  <span style={{ fontWeight: 700, fontSize: 12.5 }}>{item.label}</span>
                  <span style={{ fontSize: 10.5, color: active ? 'var(--accent-gold-bright)' : 'var(--text-muted)' }}>{item.sub}</span>
                </div>
              </button>
            );
          })}

          <div
            style={{
              marginTop: 'auto',
              padding: '8px 10px',
              borderRadius: 7,
              background: 'var(--bg-card)',
              border: '1px solid var(--border-subtle)',
              fontSize: 11,
              color: 'var(--text-secondary)',
              display: 'grid',
              gap: 3,
            }}
          >
            <div style={{ fontWeight: 700, color: 'var(--text-primary)' }}>当前引擎状态</div>
            <div className="mono" style={{ fontSize: 10.5, color: apoDirectActive || audio.running ? 'var(--accent-emerald)' : 'var(--accent-gold)' }}>
              {apoDirectActive
                ? '● APO 0ms 直驱运行中'
                : audio.running
                  ? `● 运行中 · ${Math.round(audio.actual_sample_rate / 1000)}kHz · ${audio.latency_ms}ms`
                  : '○ 已暂停'}
            </div>
            <div style={{ fontSize: 10.5, color: 'var(--text-muted)' }}>
              模式：
              {apoDirectActive
                ? 'Equalizer APO 0ms 直驱'
                : audio.mode === 'loopback'
                  ? '全电脑免驱调音'
                  : audio.mode === 'player'
                    ? '软件内独立试听'
                    : '虚拟声卡桥接'}
            </div>
          </div>
        </nav>

        {/* Right Detail Panel */}
        <div className="dialog-body scroller" style={{ display: 'grid', gap: 13, alignContent: 'start' }}>
          {/* SECTION 1: AUDIO CONNECTION & REAL-TIME HARDWARE VOLUMES */}
          {section === 'audio' && (
            <>
              {/* Plain-Chinese Visual Signal Flow Card */}
              <div
                className="card"
                style={{
                  background: 'linear-gradient(135deg, var(--accent-cyan-dim), var(--accent-gold-dim))',
                  borderColor: 'var(--border-subtle)',
                  display: 'grid',
                  gap: 8,
                }}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <span style={{ fontWeight: 700, fontSize: 13, color: 'var(--accent-cyan)' }}>
                    当前声音走向（一眼看懂）
                  </span>
                  <div style={{ display: 'flex', gap: 6 }}>
                    <button type="button" className="btn btn-sm btn-cyan" onClick={() => api.openWindowsSoundSettings()}>
                      打开 Windows 声音设置
                    </button>
                    <button type="button" className="btn btn-sm" onClick={refreshSystemAudio}>
                      <RefreshCw size={11} />
                      刷新
                    </button>
                  </div>
                </div>

                <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap', fontSize: 11.5 }}>
                  <span className="badge">
                    {apoDirectActive || draft.mode === 'loopback'
                      ? '网易云 / B站 / 游戏'
                      : draft.mode === 'player'
                        ? '本软件试音室'
                        : '外部虚拟声卡'}
                  </span>
                  <ArrowRight size={13} color="#647188" />
                  {apoDirectActive ? (
                    <>
                      <span className="badge badge-emerald">Equalizer APO 底层 0ms 直驱</span>
                      <ArrowRight size={13} color="#647188" />
                      <span className="badge badge-gold">
                        你的耳机：{audio.routing.eq_apo_device_selector === 'all' ? '已挂载设备' : audio.routing.eq_apo_device_selector}
                      </span>
                    </>
                  ) : (
                    <>
                      {draft.mode === 'loopback' && (
                        <>
                          <span className="badge badge-cyan">
                            接收口：{audio.loopback_device_name || 'Steam Streaming Speakers'}
                          </span>
                          <ArrowRight size={13} color="#647188" />
                        </>
                      )}
                      <span className="badge badge-gold">CrestEQ 64-bit 调音</span>
                      <ArrowRight size={13} color="#647188" />
                      <span className="badge badge-emerald">
                        你的耳机：{audio.output_device_name || '未选择'}
                      </span>
                    </>
                  )}
                </div>
              </div>

              {/* Built-In Equalizer APO Zero-Latency Direct Engine Card */}
              <div
                className="card"
                style={{
                  display: 'grid',
                  gap: 9,
                  borderColor: apoDirectActive ? 'rgba(52,211,153,0.38)' : 'var(--border-gold)',
                  background: apoDirectActive
                    ? 'linear-gradient(135deg, var(--accent-emerald-dim), var(--bg-card))'
                    : 'linear-gradient(135deg, var(--accent-gold-dim), var(--bg-card))',
                }}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 7 }}>
                    <Zap size={15} color={apoDirectActive ? 'var(--accent-emerald)' : 'var(--accent-gold)'} />
                    <span style={{ fontWeight: 700, fontSize: 13 }}>
                      不换设备 · 0 延迟全局引擎（内置 Equalizer APO v{eqApo.installer_version || '1.4.2'}）
                    </span>
                  </div>
                  <span className={`badge ${apoDirectActive ? 'badge-emerald' : eqApo.installed ? 'badge-cyan' : 'badge-gold'}`}>
                    {apoDirectActive
                      ? '已开启 APO 0ms 直驱'
                      : eqApo.installed
                        ? '已安装 · 待开启直驱'
                        : eqApo.installer_bundled
                          ? `已内置安装包 (${eqApo.installer_size_mb} MB · 免下载)`
                          : '未安装'}
                  </span>
                </div>

                <div style={{ fontSize: 11.5, color: 'var(--text-secondary)', lineHeight: 1.5 }}>
                  装好后 Windows 右下角永远停在你的小尾巴/耳机（如 <strong>NICEHCK HiFi Audio</strong>），无需切换 Steam 虚拟设备、<strong>0 ms 延迟</strong>，切 18 种风格 / 拖曲线秒级热更新，就算关闭 CrestEQ 调音也永久生效。
                </div>

                {eqApo.installed && (
                  <div style={{ fontSize: 11.5, color: 'var(--text-secondary)', display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                    <span>当前 APO 已挂载设备：</span>
                    {hookedList.length > 0 ? (
                      hookedList.map((d) => (
                        <span key={d.guid} className="badge badge-emerald">
                          {d.label}
                        </span>
                      ))
                    ) : (
                      <span className="badge badge-crimson">暂未勾选任何设备（请点下方「打开设备选择器」勾选）</span>
                    )}
                  </div>
                )}

                <div style={{ display: 'flex', gap: 7, flexWrap: 'wrap', alignItems: 'center' }}>
                  {!eqApo.installed ? (
                    <button
                      type="button"
                      className="btn btn-sm btn-gold"
                      disabled={busy || !eqApo.installer_bundled}
                      onClick={handleLaunchBundledInstaller}
                    >
                      <PackageCheck size={13} />
                      一键安装内置 Equalizer APO（免二次下载）
                    </button>
                  ) : (
                    <>
                      <button
                        type="button"
                        className={`btn btn-sm ${apoDirectActive ? 'btn-active-emerald' : 'btn-gold'}`}
                        disabled={busy}
                        onClick={handleEnableApoDirect}
                      >
                        <CheckCircle2 size={13} />
                        {apoDirectActive ? '重新同步并保持 0ms 直驱' : '一键挂载并开启 APO 0ms 直驱'}
                      </button>
                      <button
                        type="button"
                        className="btn btn-sm btn-cyan"
                        disabled={busy}
                        onClick={handleLaunchConfigurator}
                      >
                        <Sliders size={12} />
                        打开 APO 设备选择器
                      </button>
                      {eqApo.installer_bundled && (
                        <button
                          type="button"
                          className="btn btn-sm"
                          disabled={busy}
                          onClick={handleLaunchBundledInstaller}
                        >
                          修复/重装内置安装包
                        </button>
                      )}
                    </>
                  )}
                  <button type="button" className="btn btn-sm" disabled={busy} onClick={refreshSystemAudio}>
                    <RefreshCw size={11} />
                    刷新检测状态
                  </button>
                </div>

                <details open={!eqApo.installed} style={{ fontSize: 11.5, color: 'var(--text-secondary)' }}>
                  <summary style={{ cursor: 'pointer', color: 'var(--text-primary)', fontWeight: 600 }}>
                    3 步极简安装与使用说明（点此展开/收起）
                  </summary>
                  <ol style={{ margin: '6px 0 0 18px', padding: 0, display: 'grid', gap: 3, lineHeight: 1.55 }}>
                    <li>点击上方「一键安装内置 Equalizer APO」，弹出系统授权点 <strong>是</strong>，一路 Next / Install（默认路径不动）。</li>
                    <li>最后弹出的设备勾选窗里，<strong>只勾选你的耳机/小尾巴</strong>（如 <code>NICEHCK HiFi Audio</code>）→ 点 OK；重启提示选 <strong>稍后手动重启</strong>。</li>
                    <li>回到这里点 <strong>刷新检测状态</strong> → 点 <strong>一键挂载并开启 APO 0ms 直驱</strong>，再把系统默认输出切回小尾巴并重启一次电脑即可永久生效（注：PEQ/防削波/声道平衡/声场宽度/微延迟/FIR 均走 0ms 直驱；若要体验胆味/BS2B/实时频谱可随时切回下方免驱模式）。</li>
                  </ol>
                </details>
              </div>

              {/* Direct Windows Hardware Volume Sliders */}
              <div className="card" style={{ display: 'grid', gap: 10 }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <span style={{ fontWeight: 700 }}>快捷音量直调（直接控制 Windows 底层设备音量）</span>
                  <span style={{ fontSize: 11, color: 'var(--text-muted)' }}>再也不用去系统深处翻找小尾巴音量</span>
                </div>

                {!outVol && (
                  <div style={{ fontSize: 11.5, color: 'var(--text-muted)', padding: '4px 2px' }}>
                    正在读取 Windows 音频端点音量...
                  </div>
                )}

                {outVol && (
                  <div style={{ display: 'grid', gap: 4, padding: '8px 10px', borderRadius: 7, background: 'var(--bg-input)', border: '1px solid var(--border-subtle)' }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                      <span style={{ fontWeight: 600, fontSize: 12, color: 'var(--accent-gold)' }}>
                        🎧 耳机硬件音量：{outVol.name}
                      </span>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                        <span className="mono" style={{ fontSize: 12, color: 'var(--accent-gold)' }}>
                          {outVol.muted ? '已静音' : `${outVol.volume_pct}% (${outVol.volume_db} dB)`}
                        </span>
                        <button
                          type="button"
                          className={`btn btn-sm ${outVol.muted ? 'btn-danger' : ''}`}
                          style={{ height: 22, padding: '0 6px' }}
                          onClick={() => handleSetVol(outVol.id, undefined, !outVol.muted)}
                        >
                          {outVol.muted ? <VolumeX size={12} /> : <Volume2 size={12} />}
                        </button>
                      </div>
                    </div>
                    <RangeSlider
                      label="耳机硬件音量"
                      min={0}
                      max={100}
                      step={1}
                      value={outVol.volume_pct}
                      onChange={(v) => handleSetVol(outVol.id, Math.round(v), false)}
                    />
                  </div>
                )}

                {draft.mode === 'loopback' && !apoDirectActive && lbVol && (
                  <div style={{ display: 'grid', gap: 4, padding: '8px 10px', borderRadius: 7, background: 'var(--bg-input)', border: '1px solid var(--border-subtle)' }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                      <span style={{ fontWeight: 600, fontSize: 12, color: 'var(--accent-cyan)' }}>
                        📥 系统接收口音量：{lbVol.name} {lbVol.is_default ? '（当前系统默认）' : '（未设为默认）'}
                      </span>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                        <span className="mono" style={{ fontSize: 12, color: 'var(--accent-cyan)' }}>
                          {lbVol.volume_pct}%
                        </span>
                        {lbVol.volume_pct < 95 && (
                          <button
                            type="button"
                            className="btn btn-sm btn-cyan"
                            style={{ height: 22, fontSize: 10.5 }}
                            onClick={() => handleSetVol(lbVol.id, 100, false)}
                          >
                            一键满动态 100%
                          </button>
                        )}
                      </div>
                    </div>
                    <RangeSlider
                      label="系统接收口音量"
                      className="slider-cyan"
                      min={0}
                      max={100}
                      step={1}
                      value={lbVol.volume_pct}
                      onChange={(v) => handleSetVol(lbVol.id, Math.round(v), false)}
                    />
                    <span style={{ fontSize: 11, color: 'var(--text-muted)' }}>
                      小贴士：如果你平时习惯用 Windows 右下角滑块调音量，可以把上面耳机硬件音量设为 100%，再用右下角控制接收口音量即可；若追求极致信噪比，则把接收口设 100%，用上面的耳机硬件音量滑块控音量。
                    </span>
                  </div>
                )}
              </div>

              {/* Plain-Chinese Working Mode Picker */}
              <div className="card" style={{ display: 'grid', gap: 10 }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                  <span style={{ fontWeight: 700 }}>
                    {apoDirectActive ? '备用实时音频引擎（如需听胆味 / BS2B / 实时频谱可切回）' : '选择工作模式与音频设备'}
                  </span>
                  {apoDirectActive && (
                    <span className="badge badge-emerald">当前全局声音由上方 APO 0ms 直驱接管</span>
                  )}
                </div>
                <div className="grid-3">
                  {[
                    {
                      id: 'loopback' as const,
                      title: '全电脑免驱模式 (胆味/频谱)',
                      desc: '走软件 64-bit 全套引擎（支持胆味、BS2B 与实时频谱）。',
                    },
                    {
                      id: 'player' as const,
                      title: '仅软件内试听',
                      desc: '只处理本软件「试音室」播放的本地无损音乐与扫频。',
                    },
                    {
                      id: 'bridge' as const,
                      title: '虚拟声卡 / 线路输入',
                      desc: '适合已安装 VB-Cable 或外置专业录音接口的用户。',
                    },
                  ].map((m) => {
                    const active = !apoDirectActive && draft.mode === m.id;
                    return (
                      <button
                        key={m.id}
                        type="button"
                        onClick={() => setDraft({ ...draft, mode: m.id, eq_apo_auto_sync: m.id === 'loopback' ? false : draft.eq_apo_auto_sync })}
                        style={{
                          textAlign: 'left',
                          padding: 10,
                          borderRadius: 7,
                          cursor: 'pointer',
                          border: `1px solid ${active ? 'var(--border-gold)' : 'var(--border-subtle)'}`,
                          background: active ? 'var(--accent-gold-dim)' : 'var(--bg-input)',
                        }}
                      >
                        <div style={{ fontWeight: 700, fontSize: 12, color: active ? 'var(--accent-gold)' : 'var(--text-primary)', marginBottom: 3 }}>
                          {m.title}
                        </div>
                        <div style={{ fontSize: 11, color: 'var(--text-secondary)' }}>{m.desc}</div>
                      </button>
                    );
                  })}
                </div>

                <div className="grid-2">
                  <div className="field-row">
                    <span className="field-label">你的有线耳机 / USB 小尾巴（最终发声设备）</span>
                    <select
                      aria-label="选择发声耳机设备"
                      value={draft.output_device_id ?? ''}
                      onChange={(e) => setDraft({ ...draft, output_device_id: Number(e.target.value) })}
                    >
                      {(devices?.outputs ?? []).map((d) => (
                        <option key={d.id} value={d.id}>
                          [{d.hostapi.replace('Windows ', '')}] {d.name} {d.is_dac_hint ? '★' : ''}
                        </option>
                      ))}
                    </select>
                  </div>

                  {draft.mode === 'loopback' && (
                    <div className="field-row">
                      <span className="field-label">系统声音接收口（把 Windows 默认输出切到这里）</span>
                      <select
                        aria-label="选择系统接收口"
                        value={draft.loopback_device_id ?? ''}
                        onChange={(e) => setDraft({ ...draft, loopback_device_id: Number(e.target.value) })}
                      >
                        {(devices?.loopbacks ?? []).map((lb) => (
                          <option key={lb.id} value={lb.id} disabled={lb.matches_output}>
                            {lb.clean_name} {lb.matches_output ? '（不可与发声耳机相同）' : lb.is_virtual ? '★ 推荐' : ''}
                          </option>
                        ))}
                      </select>
                    </div>
                  )}

                  {draft.mode === 'bridge' && (
                    <div className="field-row">
                      <span className="field-label">捕获输入设备（如 VB-Cable Output）</span>
                      <select
                        aria-label="选择捕获输入设备"
                        value={draft.input_device_id ?? ''}
                        onChange={(e) => setDraft({ ...draft, input_device_id: Number(e.target.value) })}
                      >
                        {(devices?.inputs ?? []).map((d) => (
                          <option key={d.id} value={d.id}>
                            [{d.hostapi.replace('Windows ', '')}] {d.name}
                          </option>
                        ))}
                      </select>
                    </div>
                  )}
                </div>

                {audio.last_error && (
                  <div className="badge badge-crimson" style={{ padding: '6px 10px' }}>
                    {audio.last_error}
                  </div>
                )}

                <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
                  <button type="button" className="btn btn-gold" disabled={busy} onClick={() => handleApplyRouting()}>
                    应用设备与模式设置
                  </button>
                </div>
              </div>
            </>
          )}

          {/* SECTION 2: SOUND QUALITY & EAR SAFETY */}
          {section === 'quality' && (
            <>
              <div className="card" style={{ display: 'grid', gap: 12 }}>
                <span style={{ fontWeight: 700, fontSize: 13 }}>音频引擎规格（采样率与延迟）</span>

                <div className="grid-2">
                  <div className="field-row">
                    <span className="field-label">输出采样率（一般保持 48 kHz 与系统一致最稳）</span>
                    <select
                      aria-label="采样率"
                      value={draft.sample_rate}
                      onChange={(e) => setDraft({ ...draft, sample_rate: Number(e.target.value) })}
                    >
                      <option value={44100}>44.1 kHz · CD 原生标准</option>
                      <option value={48000}>48.0 kHz · Windows 通用推荐</option>
                      <option value={88200}>88.2 kHz · Hi-Res 高解析</option>
                      <option value={96000}>96.0 kHz · Hi-Res 母带级</option>
                      <option value={192000}>192.0 kHz · 超高解析（需 DAC 支持）</option>
                    </select>
                  </div>

                  <div className="field-row">
                    <span className="field-label">声音延迟 / 稳定度缓冲</span>
                    <select
                      aria-label="声音缓冲大小"
                      value={draft.block_size}
                      onChange={(e) => setDraft({ ...draft, block_size: Number(e.target.value) })}
                    >
                      <option value={256}>极低延迟 · 256 samples（~5ms，适合打 FPS）</option>
                      <option value={512}>均衡推荐 · 512 samples（~11ms，听歌游戏兼顾）</option>
                      <option value={1024}>极致稳妥 · 1024 samples（~21ms，彻底防卡顿）</option>
                    </select>
                  </div>
                </div>

                <div
                  style={{
                    padding: '9px 11px',
                    borderRadius: 7,
                    background: 'var(--bg-input)',
                    border: '1px solid var(--border-subtle)',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: 12,
                  }}
                >
                  <div>
                    <div style={{ fontWeight: 600, fontSize: 12.5 }}>WASAPI 发烧独占直出（Bit-Perfect）</div>
                    <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>
                      绕过 Windows 混音器把音频流直接送进小尾巴解码芯片。注意：开启后其他不走本软件的程序将无法占用该耳机。
                    </div>
                  </div>
                  <label className="switch">
                    <input
                      type="checkbox"
                      checked={draft.wasapi_exclusive}
                      onChange={(e) => setDraft({ ...draft, wasapi_exclusive: e.target.checked })}
                    />
                  </label>
                </div>

                <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
                  <button type="button" className="btn btn-gold" disabled={busy} onClick={() => handleApplyRouting()}>
                    保存并重新启动引擎
                  </button>
                </div>
              </div>

              <div className="card" style={{ display: 'grid', gap: 12 }}>
                <span style={{ fontWeight: 700, fontSize: 13 }}>护耳防破音与动态保护（强烈建议保持开启）</span>

                <div style={{ display: 'grid', gap: 8 }}>
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                    <div>
                      <div style={{ fontWeight: 600, fontSize: 12.5 }}>自动防削波降电平（Auto-Preamp）</div>
                      <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>
                        当你大幅拉高低音或人声时，自动按峰值等比压低总前级电平，杜绝大动态鼓点破音失真。
                      </div>
                    </div>
                    <label className="switch">
                      <input
                        type="checkbox"
                        checked={activeProfile.peq.auto_preamp}
                        onChange={(e) => onUpdatePeq({ auto_preamp: e.target.checked }, true)}
                      />
                    </label>
                  </div>

                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', paddingTop: 6, borderTop: '1px solid var(--border-subtle)' }}>
                    <div>
                      <div style={{ fontWeight: 600, fontSize: 12.5 }}>防爆音兜底限制器（Clip Guard）</div>
                      <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>
                        在输出给高灵敏度耳塞（如水月雨准星）前设置砖墙安全天花板，哪怕误操作拉满增益也不会炸耳。
                      </div>
                    </div>
                    <label className="switch">
                      <input
                        type="checkbox"
                        checked={activeProfile.limiter.enabled}
                        onChange={(e) => onUpdateLimiter({ enabled: e.target.checked }, true)}
                      />
                    </label>
                  </div>

                  {activeProfile.limiter.enabled && (
                    <div className="field-row">
                      <div className="field-label">
                        <span>限制器安全上限 Ceiling</span>
                        <span className="mono" style={{ color: 'var(--accent-emerald)' }}>
                          {activeProfile.limiter.ceiling_db.toFixed(1)} dBTP
                        </span>
                      </div>
                      <RangeSlider
                        label="限制器上限"
                        className="slider-emerald"
                        min={-3.0}
                        max={0.0}
                        step={0.1}
                        value={activeProfile.limiter.ceiling_db}
                        onChange={(v) => onUpdateLimiter({ ceiling_db: v }, false)}
                        onCommit={(v) => onUpdateLimiter({ ceiling_db: v }, true)}
                      />
                    </div>
                  )}
                </div>
              </div>
            </>
          )}

          {/* SECTION 3: INTERFACE, THEME SWITCHER, SHORTCUTS & LOCAL FILES */}
          {section === 'interface' && (
            <>
              <div className="card" style={{ display: 'grid', gap: 10 }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <span style={{ fontWeight: 700, fontSize: 13 }}>界面配色主题（全系零黄味 · 实时切换）</span>
                  <span style={{ fontSize: 11, color: 'var(--text-muted)' }}>点顶部调色盘图标也可随时轮换</span>
                </div>
                <div className="grid-2">
                  {[
                    { id: 'titanium' as const, title: '冷冽钛银 · 冰川蓝', desc: '哑光黑底 + 银白与冰川蓝精密曲线', bg: '#111419', dot1: '#6cb6f8', dot2: '#eef2f7' },
                    { id: 'mono' as const, title: '极简纯黑白灰', desc: '纯碳黑曜石 + 高对比纯白曲线（工业极简）', bg: '#101012', dot1: '#ffffff', dot2: '#71717a' },
                    { id: 'violet' as const, title: '深空炭黑 · 靛蓝微紫', desc: '冷静沉稳的深空暗底 + 柔和星云蓝紫', bg: '#111119', dot1: '#9d8cff', dot2: '#7cc4fa' },
                    { id: 'ceramic' as const, title: '清晨陶瓷浅色', desc: '温润浅灰白实体面板 + 钴蓝高对比曲线', bg: '#f5f7fa', dot1: '#2563eb', dot2: '#141923' },
                  ].map((t) => {
                    const active = uiPrefs.theme === t.id;
                    return (
                      <button
                        key={t.id}
                        type="button"
                        onClick={() => onUpdateUiPrefs({ theme: t.id })}
                        style={{
                          textAlign: 'left',
                          padding: '10px 11px',
                          borderRadius: 8,
                          cursor: 'pointer',
                          border: `1px solid ${active ? 'var(--border-gold)' : 'var(--border-subtle)'}`,
                          background: active ? 'var(--accent-gold-dim)' : 'var(--bg-input)',
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'space-between',
                          gap: 10,
                        }}
                      >
                        <div style={{ display: 'grid', gap: 2 }}>
                          <span style={{ fontWeight: 700, fontSize: 12, color: active ? 'var(--accent-gold-bright)' : 'var(--text-primary)' }}>
                            {t.title}
                          </span>
                          <span style={{ fontSize: 11, color: 'var(--text-secondary)' }}>{t.desc}</span>
                        </div>
                        <div
                          aria-hidden="true"
                          style={{
                            display: 'flex',
                            alignItems: 'center',
                            gap: 4,
                            padding: '5px 7px',
                            borderRadius: 999,
                            background: t.bg,
                            border: '1px solid var(--border-strong)',
                            flexShrink: 0,
                          }}
                        >
                          <span style={{ width: 9, height: 9, borderRadius: '50%', background: t.dot1 }} />
                          <span style={{ width: 9, height: 9, borderRadius: '50%', background: t.dot2 }} />
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="card" style={{ display: 'grid', gap: 10 }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <span style={{ fontWeight: 700, fontSize: 13 }}>频响画布与控台布局</span>
                  <div className="segmented" role="group" aria-label="控台停靠位置">
                    <button
                      type="button"
                      className={(uiPrefs.sidebarSide || 'left') === 'left' ? 'active' : ''}
                      onClick={() => onUpdateUiPrefs({ sidebarSide: 'left' })}
                    >
                      控台放左侧
                    </button>
                    <button
                      type="button"
                      className={uiPrefs.sidebarSide === 'right' ? 'active' : ''}
                      onClick={() => onUpdateUiPrefs({ sidebarSide: 'right' })}
                    >
                      控台放右侧
                    </button>
                  </div>
                </div>
                <div className="grid-2">
                  <label className="switch">
                    <input
                      type="checkbox"
                      checked={uiPrefs.showRta}
                      onChange={(e) => onUpdateUiPrefs({ showRta: e.target.checked })}
                    />
                    <span>显示实时跳动频谱 (RTA)</span>
                  </label>
                  <label className="switch">
                    <input
                      type="checkbox"
                      checked={uiPrefs.showBandFill}
                      onChange={(e) => onUpdateUiPrefs({ showBandFill: e.target.checked })}
                    />
                    <span>显示选中频段的单段包络阴影</span>
                  </label>
                  <label className="switch">
                    <input
                      type="checkbox"
                      checked={uiPrefs.showPhase}
                      onChange={(e) => onUpdateUiPrefs({ showPhase: e.target.checked })}
                    />
                    <span>叠加显示紫色相位曲线 (±180°)</span>
                  </label>
                  <label className="switch">
                    <input
                      type="checkbox"
                      checked={uiPrefs.hideSilenceHint}
                      onChange={(e) => onUpdateUiPrefs({ hideSilenceHint: e.target.checked })}
                    />
                    <span>永久隐藏画布底部连接提示条</span>
                  </label>
                </div>
              </div>

              <div className="card" style={{ display: 'grid', gap: 10 }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                  <span style={{ fontWeight: 700, fontSize: 13 }}>系统托盘常驻与开机自启</span>
                  <span className={`badge ${desktopCfg?.tray_active ? 'badge-emerald' : 'badge-gold'}`}>
                    {desktopCfg?.tray_active ? '托盘已常驻' : desktopCfg?.tray_supported ? '桌面端可用' : '浏览器模式'}
                  </span>
                </div>
                {desktopCfg ? (
                  <div style={{ display: 'grid', gap: 9 }}>
                    <label className="switch" style={{ display: 'flex', width: '100%', justifyContent: 'space-between' }}>
                      <div>
                        <div style={{ fontWeight: 600, fontSize: 12 }}>关闭窗口时最小化到系统托盘（推荐）</div>
                        <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>
                          点右上角 × 仅收起界面，不中断音频与快捷键；右键托盘图标可快速切换预设或彻底退出。
                        </div>
                      </div>
                      <input
                        type="checkbox"
                        checked={desktopCfg.close_to_tray}
                        onChange={(e) =>
                          void persistDesktopSettings({ ...desktopCfg, close_to_tray: e.target.checked })
                        }
                      />
                    </label>
                    <label className="switch" style={{ display: 'flex', width: '100%', justifyContent: 'space-between', paddingTop: 7, borderTop: '1px solid var(--border-subtle)' }}>
                      <div>
                        <div style={{ fontWeight: 600, fontSize: 12 }}>开机自动启动 CrestEQ</div>
                        <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>
                          写入当前用户启动项（免管理员权限），登录 Windows 后自动保持调音与快捷键就绪。
                        </div>
                      </div>
                      <input
                        type="checkbox"
                        checked={desktopCfg.autostart}
                        onChange={(e) =>
                          void persistDesktopSettings({ ...desktopCfg, autostart: e.target.checked })
                        }
                      />
                    </label>
                    <label className="switch" style={{ display: 'flex', width: '100%', justifyContent: 'space-between', opacity: desktopCfg.autostart ? 1 : 0.65 }}>
                      <div>
                        <div style={{ fontWeight: 600, fontSize: 12 }}>开机自启时静默收进托盘</div>
                        <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>
                          不弹窗打扰桌面，双击桌面图标或按显示快捷键即可随时唤出界面。
                        </div>
                      </div>
                      <input
                        type="checkbox"
                        checked={desktopCfg.start_minimized}
                        onChange={(e) =>
                          void persistDesktopSettings({ ...desktopCfg, start_minimized: e.target.checked })
                        }
                      />
                    </label>
                  </div>
                ) : (
                  <div style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>正在读取桌面常驻状态...</div>
                )}
              </div>

              <div className="card" style={{ display: 'grid', gap: 10 }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 7 }}>
                    <Keyboard size={14} style={{ color: 'var(--accent-gold)' }} />
                    <span style={{ fontWeight: 700, fontSize: 13 }}>全局快捷键（后台 / 游戏 / 全屏随时盲切）</span>
                  </div>
                  {desktopCfg && (
                    <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                      <button
                        type="button"
                        className="btn btn-sm btn-ghost"
                        style={{ minHeight: 24, padding: '0 8px', fontSize: 11 }}
                        onClick={() => {
                          setRecordingHotkeyId(null);
                          void persistDesktopSettings({
                            ...desktopCfg,
                            hotkeys_enabled: true,
                            hotkeys: desktopCfg.hotkeys.map((h) => ({
                              ...h,
                              combo: DEFAULT_HOTKEY_MAP[h.id] || h.combo,
                              enabled: true,
                            })),
                          });
                        }}
                      >
                        <RotateCcw size={11} />
                        恢复默认
                      </button>
                      <label className="switch">
                        <input
                          type="checkbox"
                          checked={desktopCfg.hotkeys_enabled}
                          onChange={(e) =>
                            void persistDesktopSettings({ ...desktopCfg, hotkeys_enabled: e.target.checked })
                          }
                        />
                        <span style={{ fontSize: 11.5 }}>总开关</span>
                      </label>
                    </div>
                  )}
                </div>

                {desktopCfg && (
                  <div style={{ display: 'grid', gap: 6, opacity: desktopCfg.hotkeys_enabled ? 1 : 0.58 }}>
                    {desktopCfg.hotkeys.map((hk: HotkeyStatusItem) => {
                      const isRec = recordingHotkeyId === hk.id;
                      const badgeCls =
                        hk.status === 'registered'
                          ? 'badge-emerald'
                          : hk.status === 'error'
                            ? 'badge-crimson'
                            : 'badge-gold';
                      const badgeTxt =
                        hk.status === 'registered'
                          ? '已生效'
                          : hk.status === 'error'
                            ? '被占用'
                            : hk.status === 'pending'
                              ? '桌面端启用'
                              : '已停用';
                      return (
                        <div
                          key={hk.id}
                          style={{
                            display: 'grid',
                            gridTemplateColumns: '1fr auto auto auto',
                            alignItems: 'center',
                            gap: 8,
                            padding: '6px 9px',
                            borderRadius: 7,
                            background: 'var(--bg-input)',
                            border: `1px solid ${isRec ? 'var(--border-gold)' : 'var(--border-subtle)'}`,
                          }}
                        >
                          <span style={{ fontSize: 12, color: 'var(--text-primary)' }}>{hk.label}</span>
                          <button
                            type="button"
                            className={`btn btn-sm mono ${isRec ? 'btn-active-gold' : ''}`}
                            style={{ minWidth: 128, minHeight: 25, fontSize: 11, justifyContent: 'center' }}
                            onClick={() => setRecordingHotkeyId(isRec ? null : hk.id)}
                            title={isRec ? '请按下新的组合键（按 Esc 取消）' : '点击后按下键盘组合键修改'}
                          >
                            {isRec ? '请按键 (Esc取消)' : hk.combo}
                          </button>
                          <span
                            className={`badge ${badgeCls}`}
                            style={{ minWidth: 56, justifyContent: 'center' }}
                            title={hk.error || undefined}
                          >
                            {badgeTxt}
                          </span>
                          <label className="switch" aria-label={`启用 ${hk.label}`}>
                            <input
                              type="checkbox"
                              checked={hk.enabled}
                              onChange={(e) =>
                                void persistDesktopSettings({
                                  ...desktopCfg,
                                  hotkeys: desktopCfg.hotkeys.map((row) =>
                                    row.id === hk.id ? { ...row, enabled: e.target.checked } : row
                                  ),
                                })
                              }
                            />
                          </label>
                        </div>
                      );
                    })}
                    <div style={{ fontSize: 11, color: 'var(--text-muted)', paddingTop: 2 }}>
                      点击按键框即可录制新组合键（支持 Ctrl / Alt / Shift / Win + 字母、数字、F1–F24、方括号等）。
                    </div>
                  </div>
                )}
              </div>

              <div className="card" style={{ display: 'grid', gap: 8 }}>
                <span style={{ fontWeight: 700, fontSize: 13 }}>调音画布顺手操作小抄</span>
                <div className="grid-2" style={{ fontSize: 12, color: 'var(--text-secondary)' }}>
                  <div>• <strong style={{ color: 'var(--accent-gold)' }}>左键拖拽圆点</strong>：左右调频率，上下调增益</div>
                  <div>• <strong style={{ color: 'var(--accent-cyan)' }}>鼠标滚轮</strong>：悬停在圆点上滚动微调 Q 值（宽窄）</div>
                  <div>• <strong style={{ color: 'var(--text-primary)' }}>双击空白处</strong>：在鼠标位置立刻新增一个频段</div>
                  <div>• <strong style={{ color: 'var(--text-primary)' }}>双击圆点</strong>：快速开启 / 旁通该频段</div>
                  <div>• <strong style={{ color: 'var(--text-primary)' }}>右键圆点</strong>：快速删除该频段</div>
                  <div>• <strong style={{ color: 'var(--accent-emerald)' }}>顶部 Slot A / B</strong>：一键无爆音对比两套风格</div>
                </div>
              </div>

              <div className="card" style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
                <div>
                  <div style={{ fontWeight: 700, fontSize: 13 }}>本地预设与导出文件管理</div>
                  <div style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>
                    你可以直接打开文件夹备份、复制或分享你保存的 `.json` 风格文件。
                  </div>
                </div>
                <div style={{ display: 'flex', gap: 8 }}>
                  <button
                    type="button"
                    className="btn btn-sm btn-gold"
                    onClick={() => api.openFolder('presets')}
                  >
                    <FolderOpen size={13} />
                    打开预设文件夹
                  </button>
                  <button
                    type="button"
                    className="btn btn-sm"
                    onClick={() => api.openFolder('exports')}
                  >
                    <FolderOpen size={13} />
                    打开导出文件夹
                  </button>
                </div>
              </div>
            </>
          )}

          {/* SECTION 4: EQUALIZER APO SYNC & IMPORT/EXPORT */}
          {section === 'export' && (
            <>
              <div className="card" style={{ display: 'grid', gap: 9 }}>
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                  <span style={{ fontWeight: 700, fontSize: 13 }}>Equalizer APO 系统底层联动（不切设备 0 延迟方案）</span>
                  <span className={`badge ${eqApo.installed ? 'badge-emerald' : 'badge-gold'}`}>
                    {eqApo.installed ? '已安装 Equalizer APO' : '未安装（不影响当前免驱模式）'}
                  </span>
                </div>
                <div style={{ fontSize: 11.5, color: 'var(--text-secondary)' }}>
                  如果你希望 Windows 右下角永远停在原道 NK1 不切设备，可安装开源 Equalizer APO 后在此开启实时热同步。
                </div>

                <div className="grid-2">
                  <div className="field-row">
                    <span className="field-label">仅绑定到指定设备（如 NICEHCK HiFi Audio，all 为全部）</span>
                    <input
                      type="text"
                      value={draft.eq_apo_device_selector}
                      onChange={(e) => setDraft({ ...draft, eq_apo_device_selector: e.target.value })}
                    />
                  </div>
                  <div className="field-row" style={{ justifyContent: 'end' }}>
                    <label className="switch">
                      <input
                        type="checkbox"
                        checked={draft.eq_apo_auto_sync}
                        onChange={async (e) => {
                          const next = { ...draft, eq_apo_auto_sync: e.target.checked };
                          setDraft(next);
                          onAudioUpdated(await api.updateRouting(next));
                        }}
                      />
                      <span>调音时自动实时写入 APO 配置</span>
                    </label>
                  </div>
                </div>

                <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                  {!eqApo.installed && eqApo.installer_bundled && (
                    <button type="button" className="btn btn-sm btn-gold" disabled={busy} onClick={handleLaunchBundledInstaller}>
                      <PackageCheck size={12} />
                      一键安装内置 Equalizer APO
                    </button>
                  )}
                  {eqApo.installed && (
                    <button type="button" className="btn btn-sm btn-gold" disabled={busy} onClick={handleEnableApoDirect}>
                      <Zap size={12} />
                      一键开启 APO 0ms 直驱
                    </button>
                  )}
                  <button type="button" className="btn btn-sm" disabled={busy} onClick={() => handleSyncApo(false)}>
                    <CheckCircle2 size={12} />
                    立即同步 PEQ
                  </button>
                  <button type="button" className="btn btn-sm btn-cyan" disabled={busy} onClick={() => handleSyncApo(true)}>
                    同步 PEQ + FIR WAV
                  </button>
                  {eqApo.installed && (
                    <button type="button" className="btn btn-sm" disabled={busy} onClick={handleLaunchConfigurator}>
                      <Sliders size={12} />
                      打开设备选择器
                    </button>
                  )}
                  <button
                    type="button"
                    className="btn btn-sm"
                    disabled={!eqApo.installed || busy}
                    onClick={async () => {
                      const res = await api.installApoInclude();
                      onNotify(res.message);
                      onEqApoUpdated(await api.getApoStatus());
                    }}
                  >
                    仅挂载 config.txt
                  </button>
                </div>
              </div>

              <div className="grid-2">
                <div className="card" style={{ display: 'grid', gap: 8 }}>
                  <span style={{ fontWeight: 700 }}>导出到其他设备 / App</span>
                  <div style={{ display: 'flex', gap: 6 }}>
                    <a className="btn btn-sm btn-gold" style={{ flex: 1, textDecoration: 'none' }} href="/api/peq/export/apo" download="CrestEQ_EqualizerAPO.txt">
                      <Download size={12} />
                      Equalizer APO .txt
                    </a>
                    <button type="button" className="btn btn-sm" onClick={() => copyText(() => api.exportApoText(), 'Equalizer APO')}>
                      <ClipboardCopy size={12} />
                    </button>
                  </div>
                  <div style={{ display: 'flex', gap: 6 }}>
                    <a className="btn btn-sm btn-cyan" style={{ flex: 1, textDecoration: 'none' }} href="/api/peq/export/wavelet" download="CrestEQ_Wavelet_GraphicEQ.txt">
                      <Download size={12} />
                      安卓 Wavelet GraphicEQ
                    </a>
                    <button type="button" className="btn btn-sm" onClick={() => copyText(() => api.exportWaveletText(), 'Wavelet')}>
                      <ClipboardCopy size={12} />
                    </button>
                  </div>
                  <div style={{ display: 'flex', gap: 6 }}>
                    <a className="btn btn-sm" style={{ flex: 1, textDecoration: 'none' }} href="/api/peq/export/dac-json" download="CrestEQ_DAC_PEQ.json">
                      <Download size={12} />
                      小尾巴 / Roon PEQ JSON
                    </a>
                    <button type="button" className="btn btn-sm" onClick={() => copyText(() => api.exportDacJsonText(), 'DAC JSON')}>
                      <ClipboardCopy size={12} />
                    </button>
                  </div>
                  <textarea readOnly value={exportPreview} rows={5} />
                </div>

                <div className="card" style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                  <span style={{ fontWeight: 700 }}>粘贴导入 EQ 参量文本</span>
                  <span style={{ fontSize: 11, color: 'var(--text-muted)' }}>
                    支持直接粘贴 Equalizer APO / Peace / AutoEQ 导出的 Filter 文本。
                  </span>
                  <textarea
                    value={importText}
                    onChange={(e) => setImportText(e.target.value)}
                    placeholder={`Preamp: -3.5 dB\nFilter 1: ON LSC Fc 80 Hz Gain 3.0 dB Q 0.71\nFilter 2: ON PK Fc 6500 Hz Gain -2.5 dB Q 4.0`}
                    style={{ flex: 1, minHeight: 115 }}
                  />
                  <button type="button" className="btn btn-sm btn-gold" disabled={busy || !importText.trim()} onClick={handleImportApo}>
                    <Upload size={12} />
                    解析并应用到当前槽位
                  </button>
                </div>
              </div>
            </>
          )}
        </div>
      </div>
        </>
      )}
    </dialog>
  );
};

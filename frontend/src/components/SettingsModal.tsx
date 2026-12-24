import React, { useEffect, useRef, useState } from 'react';
import {
  ArrowRight,
  CheckCircle2,
  ClipboardCopy,
  Download,
  FolderOpen,
  Headphones,
  Palette,
  RefreshCw,
  Settings,
  Share2,
  ShieldCheck,
  Upload,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { api } from '../api';
import type {
  AudioRoutingConfig,
  AudioStatus,
  DeviceCatalog,
  DspProfile,
  EndpointVolume,
  EqApoStatus,
  FullAppPayload,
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
  { id: 'interface', label: '界面与快捷操作', sub: '画布显示 · 键鼠小抄', icon: <Palette size={15} /> },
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
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    setSection(initialSection);
  }, [initialSection]);

  useEffect(() => {
    setDraft(audio.routing);
  }, [audio.routing]);

  const refreshSystemAudio = () => {
    api.getDevices().then(setDevices).catch(() => {});
    api.getEndpointVolumes().then(setVolumes).catch(() => {});
  };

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

  // Match active output & loopback endpoints in Windows volume list
  const outVol = volumes.find((v) => audio.output_device_name && v.name.includes(audio.output_device_name.replace(/^扬声器\s*\(|\)$/g, '').slice(0, 10)));
  const lbVol = volumes.find((v) => audio.loopback_device_name && v.name.includes(audio.loopback_device_name.replace(/^扬声器\s*\(|\)$/g, '').slice(0, 10)));

  return (
    <dialog
      ref={dialogRef}
      className="aura-dialog"
      style={{ width: 'min(940px, 94vw)', height: 'min(640px, 88vh)' }}
      aria-labelledby="settings-modal-title"
      {...({ closedby: 'any' } as any)}
    >
      <div className="dialog-head">
        <h1 id="settings-modal-title">
          <Settings size={16} color="#f5b851" />
          设置中心 · AuraTune Studio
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
            borderRight: '1px solid var(--border-subtle)',
            background: '#0d1018',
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
                  <span style={{ fontSize: 10.5, color: active ? '#e2c48c' : 'var(--text-muted)' }}>{item.sub}</span>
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
            <div className="mono" style={{ fontSize: 10.5, color: audio.running ? 'var(--accent-emerald)' : 'var(--accent-gold)' }}>
              {audio.running ? `● 运行中 · ${Math.round(audio.actual_sample_rate / 1000)}kHz · ${audio.latency_ms}ms` : '○ 已暂停'}
            </div>
            <div style={{ fontSize: 10.5, color: 'var(--text-muted)' }}>
              模式：{audio.mode === 'loopback' ? '全电脑免驱调音' : audio.mode === 'player' ? '软件内独立试听' : '虚拟声卡桥接'}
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
                  background: 'linear-gradient(135deg, rgba(56,217,245,0.08), rgba(245,184,81,0.07))',
                  borderColor: 'rgba(56,217,245,0.28)',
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
                    {draft.mode === 'loopback' ? '网易云 / B站 / 游戏' : draft.mode === 'player' ? '本软件试音室' : '外部虚拟声卡'}
                  </span>
                  <ArrowRight size={13} color="#647188" />
                  {draft.mode === 'loopback' && (
                    <>
                      <span className="badge badge-cyan">
                        接收口：{audio.loopback_device_name || 'Steam Streaming Speakers'}
                      </span>
                      <ArrowRight size={13} color="#647188" />
                    </>
                  )}
                  <span className="badge badge-gold">AuraTune 64-bit 调音</span>
                  <ArrowRight size={13} color="#647188" />
                  <span className="badge badge-emerald">
                    你的耳机：{audio.output_device_name || '未选择'}
                  </span>
                </div>
              </div>

              {/* Direct Windows Hardware Volume Sliders */}
              <div className="card" style={{ display: 'grid', gap: 10 }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <span style={{ fontWeight: 700 }}>快捷音量直调（直接控制 Windows 底层设备音量）</span>
                  <span style={{ fontSize: 11, color: 'var(--text-muted)' }}>再也不用去系统深处翻找小尾巴音量</span>
                </div>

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

                {draft.mode === 'loopback' && lbVol && (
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
                <span style={{ fontWeight: 700 }}>选择工作模式与音频设备</span>
                <div className="grid-3">
                  {[
                    {
                      id: 'loopback' as const,
                      title: '全电脑实时调音 (推荐)',
                      desc: '免装驱动！网易云、QQ音乐、B站、游戏全部实时生效。',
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
                    const active = draft.mode === m.id;
                    return (
                      <button
                        key={m.id}
                        type="button"
                        onClick={() => setDraft({ ...draft, mode: m.id })}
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

          {/* SECTION 3: INTERFACE, SHORTCUTS & LOCAL FILES */}
          {section === 'interface' && (
            <>
              <div className="card" style={{ display: 'grid', gap: 10 }}>
                <span style={{ fontWeight: 700, fontSize: 13 }}>频响画布显示习惯</span>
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
                    <span>显示选中频段的金色包络阴影</span>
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
                  <button type="button" className="btn btn-sm btn-gold" disabled={busy} onClick={() => handleSyncApo(false)}>
                    <CheckCircle2 size={12} />
                    立即同步 PEQ
                  </button>
                  <button type="button" className="btn btn-sm btn-cyan" disabled={busy} onClick={() => handleSyncApo(true)}>
                    同步 PEQ + FIR WAV
                  </button>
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
                    一键挂载到 config.txt
                  </button>
                </div>
              </div>

              <div className="grid-2">
                <div className="card" style={{ display: 'grid', gap: 8 }}>
                  <span style={{ fontWeight: 700 }}>导出到其他设备 / App</span>
                  <div style={{ display: 'flex', gap: 6 }}>
                    <a className="btn btn-sm btn-gold" style={{ flex: 1, textDecoration: 'none' }} href="/api/peq/export/apo" download="AuraTune_EqualizerAPO.txt">
                      <Download size={12} />
                      Equalizer APO .txt
                    </a>
                    <button type="button" className="btn btn-sm" onClick={() => copyText(() => api.exportApoText(), 'Equalizer APO')}>
                      <ClipboardCopy size={12} />
                    </button>
                  </div>
                  <div style={{ display: 'flex', gap: 6 }}>
                    <a className="btn btn-sm btn-cyan" style={{ flex: 1, textDecoration: 'none' }} href="/api/peq/export/wavelet" download="AuraTune_Wavelet_GraphicEQ.txt">
                      <Download size={12} />
                      安卓 Wavelet GraphicEQ
                    </a>
                    <button type="button" className="btn btn-sm" onClick={() => copyText(() => api.exportWaveletText(), 'Wavelet')}>
                      <ClipboardCopy size={12} />
                    </button>
                  </div>
                  <div style={{ display: 'flex', gap: 6 }}>
                    <a className="btn btn-sm" style={{ flex: 1, textDecoration: 'none' }} href="/api/peq/export/dac-json" download="AuraTune_DAC_PEQ.json">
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
    </dialog>
  );
};

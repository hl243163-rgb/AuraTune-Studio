import React, { useEffect, useRef, useState } from 'react';
import {
  CheckCircle2,
  ClipboardCopy,
  Download,
  RefreshCw,
  Settings2,
  Upload,
  X,
} from 'lucide-react';
import { api } from '../api';
import type { AudioRoutingConfig, AudioStatus, DeviceCatalog, EqApoStatus, FullAppPayload } from '../types';

interface RoutingModalProps {
  open: boolean;
  initialTab: 'routing' | 'apo' | 'export';
  audio: AudioStatus;
  eqApo: EqApoStatus;
  onClose: () => void;
  onAudioUpdated: (status: AudioStatus) => void;
  onEqApoUpdated: (status: EqApoStatus) => void;
  onStateReplaced: (payload: FullAppPayload) => void;
  onNotify: (msg: string) => void;
}

export const RoutingModal: React.FC<RoutingModalProps> = ({
  open,
  initialTab,
  audio,
  eqApo,
  onClose,
  onAudioUpdated,
  onEqApoUpdated,
  onStateReplaced,
  onNotify,
}) => {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const [tab, setTab] = useState<'routing' | 'apo' | 'export'>(initialTab);
  const [devices, setDevices] = useState<DeviceCatalog | null>(null);
  const [draft, setDraft] = useState<AudioRoutingConfig>(audio.routing);
  const [importText, setImportText] = useState('');
  const [exportPreview, setExportPreview] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    setTab(initialTab);
  }, [initialTab]);

  useEffect(() => {
    setDraft(audio.routing);
  }, [audio.routing]);

  // Open / close native modal dialog cleanly per Modern Web Guidance
  useEffect(() => {
    const dlg = dialogRef.current;
    if (!dlg) return;
    if (open) {
      if (!dlg.open) dlg.showModal();
      api.getDevices().then(setDevices).catch(() => {});
      api.exportApoText(audio.routing.eq_apo_device_selector).then(setExportPreview).catch(() => {});
    } else if (dlg.open) {
      dlg.close();
    }
  }, [open, audio.routing.eq_apo_device_selector]);

  // Light-dismiss fallback for browsers without native closedby support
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

  const handleApplyRouting = async () => {
    setBusy(true);
    try {
      const st = await api.updateRouting(draft);
      if (!st.running) {
        const started = await api.startAudio();
        onAudioUpdated(started);
      } else {
        onAudioUpdated(st);
      }
      onNotify('音频路由配置已生效');
    } catch (err: any) {
      onNotify(`路由应用失败：${err.message}`);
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
      onNotify('已成功导入 Equalizer APO / AutoEQ 参量配置！');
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
      onNotify(`导出失败：${err.message}`);
    }
  };

  return (
    <dialog
      ref={dialogRef}
      className="aura-dialog"
      aria-labelledby="routing-modal-title"
      {...({ closedby: 'any' } as any)}
    >
      <div className="dialog-head">
        <h1 id="routing-modal-title">
          <Settings2 size={16} color="#f5b851" />
          音频引擎路由 · Equalizer APO 联动 & 多平台导入导出
        </h1>
        <form method="dialog">
          <button type="submit" className="btn btn-sm" aria-label="关闭窗口">
            <X size={14} />
            关闭
          </button>
        </form>
      </div>

      <div className="dialog-body scroller" style={{ display: 'grid', gap: 14 }}>
        <div className="segmented" style={{ width: 'fit-content' }}>
          <button type="button" className={tab === 'routing' ? 'active' : ''} onClick={() => setTab('routing')}>
            Windows 音频设备与通路
          </button>
          <button type="button" className={tab === 'apo' ? 'active' : ''} onClick={() => setTab('apo')}>
            Equalizer APO 零延迟联动
          </button>
          <button type="button" className={tab === 'export' ? 'active' : ''} onClick={() => setTab('export')}>
            导出 / 导入工坊
          </button>
        </div>

        {/* TAB 1: Windows Audio Devices & WASAPI Exclusive / System Bridge */}
        {tab === 'routing' && (
          <div style={{ display: 'grid', gap: 12 }}>
            <div className="grid-2">
              <button
                type="button"
                onClick={() => setDraft({ ...draft, mode: 'player' })}
                style={{
                  textAlign: 'left',
                  padding: 12,
                  borderRadius: 8,
                  cursor: 'pointer',
                  border: `1px solid ${draft.mode === 'player' ? 'var(--border-gold)' : 'var(--border-subtle)'}`,
                  background: draft.mode === 'player' ? 'var(--accent-gold-dim)' : 'var(--bg-card)',
                }}
              >
                <div style={{ fontWeight: 700, color: 'var(--accent-gold)', marginBottom: 4 }}>
                  模式 A：独立无损试音 & 扫频直出 (免装驱动)
                </div>
                <div style={{ fontSize: 11.5, color: 'var(--text-secondary)' }}>
                  使用内置 FLAC/WAV 播放器与扫频发生器，支持 <strong>WASAPI 独占 Bit-Perfect 直出</strong> 到你的 USB DAC / 有线耳机，零系统混音器劣化。
                </div>
              </button>

              <button
                type="button"
                onClick={() => setDraft({ ...draft, mode: 'bridge' })}
                style={{
                  textAlign: 'left',
                  padding: 12,
                  borderRadius: 8,
                  cursor: 'pointer',
                  border: `1px solid ${draft.mode === 'bridge' ? 'var(--border-gold)' : 'var(--border-subtle)'}`,
                  background: draft.mode === 'bridge' ? 'var(--accent-gold-dim)' : 'var(--bg-card)',
                }}
              >
                <div style={{ fontWeight: 700, color: 'var(--accent-cyan)', marginBottom: 4 }}>
                  模式 B：系统全局实时 DSP 桥接 (全软件生效)
                </div>
                <div style={{ fontSize: 11.5, color: 'var(--text-secondary)' }}>
                  从虚拟声卡（如 VB-Cable Output）实时捕获网易云/QQ音乐/浏览器/游戏音频，经过全套 64-bit PEQ + BS2B + 胆味 + FIR 后直出有线 DAC。
                </div>
              </button>
            </div>

            <div className="card" style={{ display: 'grid', gap: 10 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <span style={{ fontWeight: 700 }}>输出设备 (你的有线耳机 / USB DAC 小尾巴)</span>
                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={() => api.getDevices().then(setDevices)}
                >
                  <RefreshCw size={11} />
                  刷新设备
                </button>
              </div>

              <select
                aria-label="选择音频输出设备"
                value={draft.output_device_id ?? ''}
                onChange={(e) => setDraft({ ...draft, output_device_id: Number(e.target.value) })}
              >
                {(devices?.outputs ?? []).map((d) => (
                  <option key={d.id} value={d.id}>
                    [{d.hostapi}] {d.name} {d.is_dac_hint ? '★ Hi-Fi/DAC' : ''} ({d.default_sr} Hz)
                  </option>
                ))}
              </select>

              {draft.mode === 'bridge' && (
                <div className="field-row">
                  <div className="field-label">
                    <span>系统全局捕获输入（将 Windows 默认播放设为 VB-Cable Input，此处选 VB-Cable Output）</span>
                  </div>
                  <select
                    aria-label="选择系统捕获输入设备"
                    value={draft.input_device_id ?? ''}
                    onChange={(e) => setDraft({ ...draft, input_device_id: Number(e.target.value) })}
                  >
                    {(devices?.inputs ?? []).map((d) => (
                      <option key={d.id} value={d.id}>
                        [{d.hostapi}] {d.name} {d.is_virtual ? '★ 虚拟音频通道' : ''} ({d.default_sr} Hz)
                      </option>
                    ))}
                  </select>
                </div>
              )}

              <div className="grid-3">
                <div className="field-row">
                  <span className="field-label">采样率 Sample Rate</span>
                  <select
                    aria-label="采样率"
                    value={draft.sample_rate}
                    onChange={(e) => setDraft({ ...draft, sample_rate: Number(e.target.value) })}
                  >
                    <option value={44100}>44.1 kHz (CD)</option>
                    <option value={48000}>48.0 kHz (Studio)</option>
                    <option value={88200}>88.2 kHz (Hi-Res)</option>
                    <option value={96000}>96.0 kHz (Hi-Res)</option>
                    <option value={192000}>192.0 kHz (Ultra)</option>
                  </select>
                </div>

                <div className="field-row">
                  <span className="field-label">缓冲块大小 Block Size</span>
                  <select
                    aria-label="缓冲块大小"
                    value={draft.block_size}
                    onChange={(e) => setDraft({ ...draft, block_size: Number(e.target.value) })}
                  >
                    <option value={256}>256 samples (~5.3ms 低延迟)</option>
                    <option value={512}>512 samples (~10.6ms 推荐)</option>
                    <option value={1024}>1024 samples (~21.3ms 极稳)</option>
                  </select>
                </div>

                <div className="field-row" style={{ justifyContent: 'end' }}>
                  <label className="switch">
                    <input
                      type="checkbox"
                      checked={draft.wasapi_exclusive}
                      onChange={(e) => setDraft({ ...draft, wasapi_exclusive: e.target.checked })}
                    />
                    <span>WASAPI 独占 (Bit-Perfect)</span>
                  </label>
                </div>
              </div>

              {audio.last_error && (
                <div className="badge badge-crimson" style={{ padding: '6px 10px', fontSize: 11.5 }}>
                  {audio.last_error}
                </div>
              )}

              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <span className="mono" style={{ fontSize: 11.5, color: 'var(--text-secondary)' }}>
                  状态：{audio.running ? `运行中 · ${audio.actual_sample_rate} Hz · ${audio.latency_ms} ms · XRuns: ${audio.xrun_count}` : '未运行'}
                </span>
                <button type="button" className="btn btn-gold" disabled={busy} onClick={handleApplyRouting}>
                  应用路由并启动引擎
                </button>
              </div>
            </div>
          </div>
        )}

        {/* TAB 2: Equalizer APO Live Sync */}
        {tab === 'apo' && (
          <div style={{ display: 'grid', gap: 12 }}>
            <div className="card" style={{ display: 'grid', gap: 10 }}>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                <span style={{ fontWeight: 700 }}>Equalizer APO 系统级零延迟全局调音状态</span>
                <span className={`badge ${eqApo.installed ? 'badge-emerald' : 'badge-gold'}`}>
                  {eqApo.installed ? '已检测到 Equalizer APO' : '未检测到 Equalizer APO（仍可导出配置）'}
                </span>
              </div>

              <div style={{ fontSize: 12, color: 'var(--text-secondary)', display: 'grid', gap: 4 }}>
                <div>检测目录：<code className="mono">{eqApo.config_dir || 'C:\\Program Files\\EqualizerAPO\\config (未安装)'}</code></div>
                <div>本地镜像：<code className="mono">{eqApo.local_export_path}</code></div>
                <div>config.txt 挂载状态：{eqApo.include_hooked ? '✅ 已包含 Include: auratune_active.txt' : '未挂载'}</div>
              </div>

              <div className="grid-2">
                <div className="field-row">
                  <span className="field-label">仅作用于指定设备（留 all 表示全部设备，可填 USB Audio 2.0）</span>
                  <input
                    type="text"
                    value={draft.eq_apo_device_selector}
                    onChange={(e) => setDraft({ ...draft, eq_apo_device_selector: e.target.value })}
                    placeholder="all 或 USB Audio 2.0"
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
                    <span>拖拽节点时实时热更新 auratune_active.txt</span>
                  </label>
                </div>
              </div>

              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                <button type="button" className="btn btn-gold" disabled={busy} onClick={() => handleSyncApo(false)}>
                  <CheckCircle2 size={13} />
                  立即同步 PEQ 到 APO
                </button>
                <button type="button" className="btn btn-cyan" disabled={busy} onClick={() => handleSyncApo(true)}>
                  同步 PEQ + FIR 卷积 WAV
                </button>
                <button
                  type="button"
                  className="btn"
                  disabled={!eqApo.installed || busy}
                  onClick={async () => {
                    const res = await api.installApoInclude();
                    onNotify(res.message);
                    onEqApoUpdated(await api.getApoStatus());
                  }}
                >
                  自动挂载到 config.txt（含备份）
                </button>
              </div>
            </div>

            {!eqApo.installed && (
              <div className="card" style={{ fontSize: 12, color: 'var(--text-secondary)', display: 'grid', gap: 5 }}>
                <strong style={{ color: 'var(--accent-gold)' }}>如何开启全电脑系统全局调音？（二选一）</strong>
                <div>
                  1. <strong>零延迟原生方案（推荐日常听歌/游戏）</strong>：安装开源免费的 <strong>Equalizer APO</strong>，并在 Configurator 中勾选你的有线耳机 / <code>USB Audio 2.0</code>，重启后回到本页点击「自动挂载」即可实时生效。
                </div>
                <div>
                  2. <strong>全功能自研 64-bit DSP 桥接方案（支持 BS2B + 胆味 + RTA）</strong>：安装免费虚拟声卡 <strong>VB-Cable</strong>，将 Windows 默认播放设为 <code>CABLE Input</code>，然后在本软件「音频设备与通路」切换为<strong>模式 B</strong>，输入选 <code>CABLE Output</code>，输出选你的 <code>USB Audio 2.0</code>！
                </div>
              </div>
            )}
          </div>
        )}

        {/* TAB 3: Multi-Platform Export & Import */}
        {tab === 'export' && (
          <div className="grid-2">
            <div className="card" style={{ display: 'grid', gap: 8 }}>
              <span style={{ fontWeight: 700 }}>一键多平台导出</span>
              <div style={{ display: 'grid', gap: 6 }}>
                <div style={{ display: 'flex', gap: 6 }}>
                  <a className="btn btn-gold" style={{ flex: 1, textDecoration: 'none' }} href="/api/peq/export/apo" download="AuraTune_EqualizerAPO.txt">
                    <Download size={13} />
                    下载 Equalizer APO .txt
                  </a>
                  <button type="button" className="btn" onClick={() => copyText(() => api.exportApoText(), 'Equalizer APO')}>
                    <ClipboardCopy size={13} />
                  </button>
                </div>

                <div style={{ display: 'flex', gap: 6 }}>
                  <a className="btn btn-cyan" style={{ flex: 1, textDecoration: 'none' }} href="/api/peq/export/wavelet" download="AuraTune_Wavelet_GraphicEQ.txt">
                    <Download size={13} />
                    下载 Wavelet GraphicEQ .txt
                  </a>
                  <button type="button" className="btn" onClick={() => copyText(() => api.exportWaveletText(), 'Wavelet')}>
                    <ClipboardCopy size={13} />
                  </button>
                </div>

                <div style={{ display: 'flex', gap: 6 }}>
                  <a className="btn" style={{ flex: 1, textDecoration: 'none' }} href="/api/peq/export/dac-json" download="AuraTune_DAC_PEQ.json">
                    <Download size={13} />
                    下载 Qudelix / FiiO / Roon PEQ JSON
                  </a>
                  <button type="button" className="btn" onClick={() => copyText(() => api.exportDacJsonText(), 'DAC PEQ JSON')}>
                    <ClipboardCopy size={13} />
                  </button>
                </div>
              </div>

              <span style={{ fontSize: 11, color: 'var(--text-muted)' }}>导出内容预览：</span>
              <textarea readOnly value={exportPreview} rows={8} />
            </div>

            <div className="card" style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              <span style={{ fontWeight: 700 }}>导入 Equalizer APO / Peace / AutoEQ 参量文本</span>
              <span style={{ fontSize: 11.5, color: 'var(--text-secondary)' }}>
                粘贴标准 <code>Preamp: ... dB</code> 与 <code>Filter N: ON PK Fc ... Gain ... Q ...</code> 文本，即可一键还原为 64-bit 可拖拽节点。
              </span>
              <textarea
                value={importText}
                onChange={(e) => setImportText(e.target.value)}
                placeholder={`Preamp: -4.2 dB\nFilter 1: ON LSC Fc 105 Hz Gain 4.5 dB Q 0.71\nFilter 2: ON PK Fc 6000 Hz Gain -3.8 dB Q 4.0`}
                style={{ flex: 1, minHeight: 160 }}
              />
              <button type="button" className="btn btn-gold" disabled={busy || !importText.trim()} onClick={handleImportApo}>
                <Upload size={13} />
                解析并应用到当前槽位
              </button>
            </div>
          </div>
        )}
      </div>
    </dialog>
  );
};

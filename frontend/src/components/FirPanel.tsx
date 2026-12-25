import React, { useState } from 'react';
import { AudioWaveform, Download, FileUp, Trash2, Waves } from 'lucide-react';
import { api } from '../api';
import type { FirConfig, FullAppPayload, IrSummary } from '../types';
import { RangeSlider } from './RangeSlider';

interface FirPanelProps {
  fir: FirConfig;
  irSummary: IrSummary;
  sampleRate: number;
  onUpdateFir: (patch: Partial<FirConfig>, commit?: boolean) => void;
  onStateReplaced: (payload: FullAppPayload) => void;
  onNotify: (msg: string) => void;
}

const BUILTIN_IRS = [
  { id: 'nearfield_studio', title: '近场监听录音棚', desc: '65ms 真实早期反射，模拟桌面监听音箱自然声场' },
  { id: 'linear_sub_tight', title: '线性相位极低频收紧', desc: '零相位 4097-tap FIR，清澈低频下潜同时消除 20Hz 浑浊' },
  { id: 'concert_hall', title: '温润母带空间氛围', desc: '240ms 克制大厅残响，柔化干涩高解析入耳塞听感' },
];

export const FirPanel: React.FC<FirPanelProps> = ({
  fir,
  irSummary,
  sampleRate,
  onUpdateFir,
  onStateReplaced,
  onNotify,
}) => {
  const [exportTaps, setExportTaps] = useState(8192);
  const [exportPhase, setExportPhase] = useState<'linear' | 'minimum'>('linear');
  const [busy, setBusy] = useState(false);

  const handleLoadBuiltin = async (id: string) => {
    setBusy(true);
    try {
      const res = await api.loadFirPreset(id);
      onStateReplaced(res);
      onNotify(`已加载脉冲响应：${res.ir_summary.name}`);
    } catch (err: any) {
      onNotify(`加载失败：${err.message}`);
    } finally {
      setBusy(false);
    }
  };

  const handleUploadWav = async (file: File) => {
    setBusy(true);
    try {
      const res = await api.uploadFir(file);
      onStateReplaced(res);
      onNotify(`已导入 WAV 脉冲响应：${file.name}`);
    } catch (err: any) {
      onNotify(`导入失败：${err.message}`);
    } finally {
      setBusy(false);
    }
  };

  const handleClear = async () => {
    const res = await api.clearFir();
    onStateReplaced(res);
    onNotify('已卸载当前 FIR 脉冲响应');
  };

  // Build SVG preview paths for IR waveform & magnitude spectrum
  const wfPath = irSummary.waveform.length
    ? irSummary.waveform
        .map((v, idx) => {
          const x = (idx / Math.max(1, irSummary.waveform.length - 1)) * 320;
          const y = 40 - v * 34;
          return `${idx === 0 ? 'M' : 'L'}${x.toFixed(1)},${y.toFixed(1)}`;
        })
        .join(' ')
    : '';

  const specPath = irSummary.spectrum_db.length
    ? irSummary.spectrum_db
        .map((db, idx) => {
          const x = (idx / Math.max(1, irSummary.spectrum_db.length - 1)) * 320;
          const y = 40 - ((Math.min(18, Math.max(-18, db)) / 18) * 34);
          return `${idx === 0 ? 'M' : 'L'}${x.toFixed(1)},${y.toFixed(1)}`;
        })
        .join(' ')
    : '';

  return (
    <div style={{ display: 'grid', gridTemplateColumns: '1.15fr 0.85fr', gap: 10, height: '100%' }}>
      {/* Left: Real-Time Partitioned FFT Convolver */}
      <div className="card" style={{ display: 'flex', flexDirection: 'column', gap: 9 }}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
          <label className="switch" style={{ fontWeight: 700 }}>
            <input
              type="checkbox"
              checked={fir.enabled}
              disabled={!irSummary.loaded}
              onChange={(e) => onUpdateFir({ enabled: e.target.checked }, true)}
            />
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
              <Waves size={14} color="var(--accent-cyan)" />
              实时分段 FFT 卷积引擎 (64-bit)
            </span>
          </label>
          <div style={{ display: 'flex', gap: 6 }}>
            <label className="btn btn-sm btn-cyan" style={{ cursor: 'pointer' }}>
              <FileUp size={12} />
              加载 .wav IR
              <input
                type="file"
                accept=".wav,.flac,.aiff"
                style={{ display: 'none' }}
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) handleUploadWav(f);
                }}
              />
            </label>
            {irSummary.loaded && (
              <button type="button" className="btn btn-sm btn-danger" onClick={handleClear}>
                <Trash2 size={11} />
              </button>
            )}
          </div>
        </div>

        {/* Built-in IR Presets */}
        <div className="grid-3">
          {BUILTIN_IRS.map((p) => (
            <button
              key={p.id}
              type="button"
              disabled={busy}
              onClick={() => handleLoadBuiltin(p.id)}
              style={{
                textAlign: 'left',
                padding: '7px 8px',
                borderRadius: 6,
                border: '1px solid var(--border-subtle)',
                background: 'var(--bg-input)',
                cursor: 'pointer',
                display: 'grid',
                gap: 2,
              }}
            >
              <span style={{ fontWeight: 700, fontSize: 11.5, color: 'var(--accent-gold)' }}>{p.title}</span>
              <span style={{ fontSize: 10.5, color: 'var(--text-muted)' }}>{p.desc}</span>
            </button>
          ))}
        </div>

        {/* Loaded IR Telemetry & Visual Preview */}
        <div
          style={{
            display: 'grid',
            gridTemplateColumns: '1fr 1fr',
            gap: 8,
            padding: 8,
            borderRadius: 6,
            background: 'var(--bg-input)',
            border: '1px solid var(--border-hairline)',
          }}
        >
          <div>
            <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 10.5, color: 'var(--text-muted)', marginBottom: 4 }}>
              <span>脉冲时域波形 IR Waveform</span>
              <span className="mono">{irSummary.loaded ? `${irSummary.length_samples} taps · ${irSummary.duration_ms}ms` : '未加载'}</span>
            </div>
            <svg viewBox="0 0 320 80" style={{ width: '100%', height: 68 }}>
              <line x1="0" y1="40" x2="320" y2="40" stroke="var(--border-subtle)" />
              {wfPath && <path d={wfPath} fill="none" stroke="var(--accent-gold)" strokeWidth="1.4" />}
            </svg>
          </div>
          <div>
            <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 10.5, color: 'var(--text-muted)', marginBottom: 4 }}>
              <span>卷积频响特征 (±18 dB)</span>
              <span className="mono">{irSummary.loaded ? `Auto ${irSummary.auto_gain_db > 0 ? '+' : ''}${irSummary.auto_gain_db}dB` : '—'}</span>
            </div>
            <svg viewBox="0 0 320 80" style={{ width: '100%', height: 68 }}>
              <line x1="0" y1="40" x2="320" y2="40" stroke="var(--border-subtle)" strokeDasharray="3 3" />
              {specPath && <path d={specPath} fill="none" stroke="var(--accent-cyan)" strokeWidth="1.5" />}
            </svg>
          </div>
        </div>

        {/* Mix / Gain / Auto-Normalize Controls */}
        <div className="grid-2">
          <div className="field-row">
            <div className="field-label">
              <span>卷积干湿比 Mix</span>
              <span className="mono" style={{ color: 'var(--accent-cyan)' }}>{Math.round(fir.mix * 100)}%</span>
            </div>
            <RangeSlider
              label="卷积混合比例"
              className="slider-cyan"
              min={0}
              max={1}
              step={0.01}
              value={fir.mix}
              onChange={(v) => onUpdateFir({ mix: v }, false)}
              onCommit={(v) => onUpdateFir({ mix: v }, true)}
            />
          </div>

          <div className="field-row">
            <div className="field-label">
              <span>卷积微调增益 Gain</span>
              <span className="mono">{fir.gain_db >= 0 ? '+' : ''}{fir.gain_db.toFixed(1)} dB</span>
            </div>
            <RangeSlider
              label="卷积增益微调"
              min={-12}
              max={12}
              step={0.2}
              value={fir.gain_db}
              onChange={(v) => onUpdateFir({ gain_db: v }, false)}
              onCommit={(v) => onUpdateFir({ gain_db: v }, true)}
            />
          </div>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
          <label className="switch" style={{ fontSize: 11.5 }}>
            <input
              type="checkbox"
              checked={fir.auto_gain}
              onChange={(e) => onUpdateFir({ auto_gain: e.target.checked }, true)}
            />
            <span>自动中频声压归一化（防止切换 IR 时音量骤变）</span>
          </label>
          <span className="mono" style={{ fontSize: 11, color: 'var(--text-secondary)' }}>
            {irSummary.loaded ? irSummary.name : '支持 HeSuVi / AutoEQ / 听音室 WAV'}
          </span>
        </div>
      </div>

      {/* Right: Export Current PEQ to Linear/Minimum-Phase FIR .wav */}
      <div className="card" style={{ display: 'flex', flexDirection: 'column', gap: 10, justifyContent: 'space-between' }}>
        <div style={{ display: 'grid', gap: 10 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontWeight: 700 }}>
            <AudioWaveform size={15} color="var(--accent-gold)" />
            PEQ → FIR 脉冲响应生成器 (.wav)
          </div>
          <p style={{ margin: 0, fontSize: 12, color: 'var(--text-secondary)' }}>
            将你当前调校好的参量均衡曲线，一键合成为高精度 32-bit Float 立体声 FIR 卷积脉冲响应文件，可直接导入{' '}
            <strong>Roon、HQPlayer、Foobar2000 Convolver 或 Equalizer APO</strong> 使用。
          </p>

          <div className="field-row">
            <div className="field-label">
              <span>相位特性 Phase Mode</span>
            </div>
            <div className="segmented" style={{ width: '100%' }}>
              <button
                type="button"
                style={{ flex: 1 }}
                className={exportPhase === 'linear' ? 'active' : ''}
                onClick={() => setExportPhase('linear')}
              >
                线性相位 Linear-Phase
              </button>
              <button
                type="button"
                style={{ flex: 1 }}
                className={exportPhase === 'minimum' ? 'active' : ''}
                onClick={() => setExportPhase('minimum')}
              >
                最小相位 Minimum-Phase
              </button>
            </div>
            <span style={{ fontSize: 11, color: 'var(--text-muted)' }}>
              {exportPhase === 'linear'
                ? '线性相位：全频段零相位失真、瞬态对称，适合纯音乐发烧欣赏（带少量群延迟）。'
                : '最小相位：超低延迟、无预振铃 (Pre-ringing)，适合影音同步、游戏与监听。'}
            </span>
          </div>

          <div className="field-row">
            <div className="field-label">
              <span>抽头长度 FIR Taps（越高低频精度越高）</span>
              <span className="mono">{exportTaps} taps @ {sampleRate} Hz</span>
            </div>
            <select
              aria-label="FIR 抽头长度"
              value={exportTaps}
              onChange={(e) => setExportTaps(Number(e.target.value))}
            >
              <option value={4096}>4,096 taps · 低延迟标准精度</option>
              <option value={8192}>8,192 taps · Hi-Fi 推荐精度</option>
              <option value={16384}>16,384 taps · 极低频高解析</option>
              <option value={32768}>32,768 taps · 母带参考级</option>
            </select>
          </div>
        </div>

        <a
          className="btn btn-gold"
          style={{ textDecoration: 'none', height: 34 }}
          href={`/api/peq/export/fir-wav?taps=${exportTaps}&phase=${exportPhase}&fs=${sampleRate}`}
          download={`CrestEQ_FIR_${exportPhase}_${exportTaps}taps_${sampleRate}Hz.wav`}
        >
          <Download size={14} />
          生成并下载 32-bit FIR .wav
        </a>
      </div>
    </div>
  );
};

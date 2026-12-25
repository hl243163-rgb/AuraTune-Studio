import React, { useEffect, useState } from 'react';
import {
  Activity,
  Crosshair,
  Disc3,
  FileAudio,
  Pause,
  Play,
  Repeat,
  Shuffle,
  Square,
} from 'lucide-react';
import { api } from '../api';
import type { AbxStatus, AudioStatus, GeneratorMode, GeneratorState, TelemetryFrame } from '../types';
import { RangeSlider } from './RangeSlider';

interface AuditionPanelProps {
  audio: AudioStatus;
  abx: AbxStatus;
  subscribeTelemetry: (cb: (frame: TelemetryFrame) => void) => () => void;
  onAudioStatusChange: (status: AudioStatus) => void;
  onAbxChange: (abx: AbxStatus) => void;
  onPinpointNotch: (freq: number) => void;
  onNotify: (msg: string) => void;
}

const GEN_MODES: Array<{ id: GeneratorMode; label: string }> = [
  { id: 'audition_loop', label: '内置 Hi-Fi 试音曲' },
  { id: 'sine', label: '手动正弦扫频' },
  { id: 'sweep', label: '自动对数扫频' },
  { id: 'pink', label: '粉红噪声' },
  { id: 'white', label: '白噪声' },
  { id: 'polarity_in', label: '同相校准' },
  { id: 'polarity_out', label: '反相测试' },
  { id: 'left_only', label: '仅左声道' },
  { id: 'right_only', label: '仅右声道' },
];

function fmtTime(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  const m = Math.floor(s / 60);
  const r = s % 60;
  return `${m}:${r < 10 ? '0' : ''}${r}`;
}

export const AuditionPanel: React.FC<AuditionPanelProps> = ({
  audio,
  abx,
  subscribeTelemetry,
  onAudioStatusChange,
  onAbxChange,
  onPinpointNotch,
  onNotify,
}) => {
  const [uploading, setUploading] = useState(false);
  const [telemetry, setTelemetry] = useState<TelemetryFrame | null>(null);

  useEffect(() => {
    let last = 0;
    return subscribeTelemetry((frame) => {
      const now = performance.now();
      if (now - last >= 100) {
        last = now;
        setTelemetry(frame);
      }
    });
  }, [subscribeTelemetry]);

  const player = audio.player;
  const gen = audio.generator;
  const livePos = telemetry?.player_pos_s ?? player.position_s;
  const liveFreq =
    gen.enabled && gen.mode === 'sweep'
      ? Math.round(telemetry?.sweep_freq ?? gen.current_freq ?? gen.freq)
      : Math.round(gen.freq);

  const updateGen = async (patch: Partial<GeneratorState>) => {
    const next: GeneratorState = { ...gen, ...patch };
    try {
      const st = await api.updateGenerator(next);
      onAudioStatusChange(st);
    } catch (err: any) {
      onNotify(`信号发生器更新失败：${err.message}`);
    }
  };

  const handleUploadAudio = async (file: File) => {
    setUploading(true);
    try {
      const res = await api.uploadTrack(file);
      onAudioStatusChange(res.audio);
      onNotify(`已加载无损音轨：${file.name}`);
    } catch (err: any) {
      onNotify(`解码失败：${err.message}`);
    } finally {
      setUploading(false);
    }
  };

  const handlePlayerCtrl = async (
    action: 'play' | 'pause' | 'stop' | 'seek',
    position_s?: number,
    loop?: boolean
  ) => {
    try {
      const res = await api.controlPlayer(action, position_s, loop);
      onAudioStatusChange(res.audio);
    } catch (err: any) {
      onNotify(`播放器操作失败：${err.message}`);
    }
  };

  const progressRatio = player.duration_s > 0 ? Math.min(1, livePos / player.duration_s) : 0;

  return (
    <div className="grid-3" style={{ height: '100%' }}>
      {/* Column 1: Built-in Lossless Audition Player */}
      <div className="card" style={{ display: 'flex', flexDirection: 'column', gap: 9 }}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
          <span style={{ fontWeight: 700, display: 'inline-flex', alignItems: 'center', gap: 6 }}>
            <Disc3 size={14} color="var(--accent-gold)" />
            内置无损试音播放器
          </span>
          <label className="btn btn-sm btn-cyan" style={{ cursor: 'pointer' }}>
            <FileAudio size={12} />
            {uploading ? '解码中...' : '加载 FLAC/WAV'}
            <input
              type="file"
              accept=".flac,.wav,.aiff,.ogg,.mp3"
              style={{ display: 'none' }}
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) handleUploadAudio(f);
              }}
            />
          </label>
        </div>

        {/* Track Info + Interactive Waveform Scrubber */}
        <div
          style={{
            padding: 9,
            borderRadius: 7,
            background: 'var(--bg-input)',
            border: '1px solid var(--border-hairline)',
            display: 'grid',
            gap: 6,
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6 }}>
            <span
              style={{
                fontWeight: 600,
                fontSize: 12,
                overflow: 'hidden',
                textOverflow: 'ellipsis',
                whiteSpace: 'nowrap',
              }}
            >
              {player.loaded ? player.filename : '尚未载入本地曲目（可直接下方试听内置参考曲）'}
            </span>
            {player.loaded && (
              <span className="badge badge-gold mono" style={{ flexShrink: 0 }}>
                {(player.orig_sr / 1000).toFixed(1)}k
              </span>
            )}
          </div>

          {/* Clickable Waveform Bar */}
          <div
            role="slider"
            tabIndex={0}
            aria-label="试音播放进度"
            aria-valuemin={0}
            aria-valuemax={Math.round(player.duration_s)}
            aria-valuenow={Math.round(livePos)}
            style={{
              height: 44,
              display: 'flex',
              alignItems: 'center',
              gap: 1.5,
              cursor: player.loaded ? 'pointer' : 'default',
            }}
            onClick={(e) => {
              if (!player.loaded || player.duration_s <= 0) return;
              const rect = e.currentTarget.getBoundingClientRect();
              const ratio = Math.min(1, Math.max(0, (e.clientX - rect.left) / rect.width));
              handlePlayerCtrl('seek', ratio * player.duration_s);
            }}
          >
            {(player.waveform.length ? player.waveform : Array.from({ length: 64 }, () => 0.12)).map((v, i, arr) => {
              const passed = i / arr.length <= progressRatio;
              return (
                <div
                  key={i}
                  style={{
                    flex: 1,
                    height: `${Math.max(10, v * 100)}%`,
                    borderRadius: 1,
                    background: !player.loaded
                      ? 'var(--bg-elevated)'
                      : passed
                        ? 'var(--accent-gold)'
                        : 'var(--border-strong)',
                  }}
                />
              );
            })}
          </div>

          <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 10.5, color: 'var(--text-muted)' }} className="mono">
            <span>{fmtTime(livePos)}</span>
            <span>{player.format_info || 'FLAC / WAV / AIFF / OGG / MP3'}</span>
            <span>{fmtTime(player.duration_s)}</span>
          </div>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
          <button
            type="button"
            className={`btn btn-sm ${player.playing ? 'btn-active-gold' : 'btn-gold'}`}
            disabled={!player.loaded}
            style={{ flex: 1 }}
            onClick={() => handlePlayerCtrl(player.playing ? 'pause' : 'play')}
          >
            {player.playing ? <Pause size={12} /> : <Play size={12} />}
            {player.playing ? '暂停' : '播放'}
          </button>
          <button
            type="button"
            className="btn btn-sm"
            aria-label="停止播放"
            title="停止播放"
            disabled={!player.loaded}
            onClick={() => handlePlayerCtrl('stop')}
          >
            <Square size={11} />
          </button>
          <button
            type="button"
            className={`btn btn-sm ${player.loop ? 'btn-cyan' : ''}`}
            onClick={() => handlePlayerCtrl(player.playing ? 'play' : 'pause', undefined, !player.loop)}
            title="单曲循环"
          >
            <Repeat size={12} />
          </button>
        </div>

        {/* Instant Built-in Full-Spectrum Reference Audition Track Button */}
        <button
          type="button"
          className={`btn ${gen.enabled && gen.mode === 'audition_loop' ? 'btn-active-emerald' : ''}`}
          style={{ marginTop: 'auto' }}
          onClick={() => {
            if (gen.enabled && gen.mode === 'audition_loop') {
              updateGen({ enabled: false });
            } else {
              updateGen({ enabled: true, mode: 'audition_loop' });
            }
          }}
        >
          {gen.enabled && gen.mode === 'audition_loop' ? <Square size={12} /> : <Play size={12} />}
          {gen.enabled && gen.mode === 'audition_loop'
            ? '停止内置全频段 Hi-Fi 试音曲'
            : '免文件试听：内置全频段 Hi-Fi 参考曲'}
        </button>
      </div>

      {/* Column 2: Precision Acoustic Sine Sweep & Sibilance/Resonance Hunter */}
      <div className="card" style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
          <span style={{ fontWeight: 700, display: 'inline-flex', alignItems: 'center', gap: 6 }}>
            <Activity size={14} color="var(--accent-cyan)" />
            精准扫频 & 齿音/共振峰定位器
          </span>
          <label className="switch">
            <input
              type="checkbox"
              aria-label="开启声学信号发生器"
              checked={gen.enabled}
              onChange={(e) => updateGen({ enabled: e.target.checked })}
            />
          </label>
        </div>

        <div style={{ display: 'grid', gridTemplateColumns: '1fr auto', gap: 6 }}>
          <select
            aria-label="信号发生器模式"
            value={gen.mode}
            onChange={(e) => updateGen({ mode: e.target.value as GeneratorMode, enabled: true })}
          >
            {GEN_MODES.map((m) => (
              <option key={m.id} value={m.id}>
                {m.label}
              </option>
            ))}
          </select>
          <span className="badge badge-cyan mono" style={{ padding: '0 8px', fontSize: 12 }}>
            {liveFreq} Hz
          </span>
        </div>

        <div className="field-row">
          <div className="field-label">
            <span>手动扫频位置（缓慢拖动听刺耳尖峰）</span>
            <div style={{ display: 'flex', gap: 4 }}>
              <button
                type="button"
                className="btn btn-sm"
                style={{ height: 20, padding: '0 5px', fontSize: 10 }}
                onClick={() => updateGen({ mode: 'sine', freq: Math.max(20, Math.round(gen.freq * 0.96)), enabled: true })}
              >
                -4%
              </button>
              <button
                type="button"
                className="btn btn-sm"
                style={{ height: 20, padding: '0 5px', fontSize: 10 }}
                onClick={() => updateGen({ mode: 'sine', freq: Math.min(20000, Math.round(gen.freq * 1.04)), enabled: true })}
              >
                +4%
              </button>
            </div>
          </div>
          <RangeSlider
            label="扫频频率"
            className="slider-cyan"
            min={Math.log10(20)}
            max={Math.log10(20000)}
            step={0.002}
            value={Math.log10(Math.min(20000, Math.max(20, gen.freq)))}
            onChange={(v) => updateGen({ mode: 'sine', freq: Math.round(Math.pow(10, v)) })}
          />
        </div>

        <div className="field-row">
          <div className="field-label">
            <span>发生器安全电平（上限锁定 -3 dBFS 护耳）</span>
            <span className="mono">{gen.level_db.toFixed(0)} dBFS</span>
          </div>
          <RangeSlider
            label="测试信号电平"
            min={-48}
            max={-3}
            step={1}
            value={gen.level_db}
            onChange={(v) => updateGen({ level_db: v })}
          />
        </div>

        <button
          type="button"
          className="btn btn-cyan"
          style={{ marginTop: 'auto' }}
          onClick={() => onPinpointNotch(liveFreq)}
          title="在当前扫频频率处直接向 PEQ 添加一个高精度 -4.5dB (Q=5.0) 削峰点"
        >
          <Crosshair size={13} />
          锁定 {liveFreq} Hz → 添加削峰/去齿音 EQ
        </button>
      </div>

      {/* Column 3: Statistically Rigorous Blind ABX Listening Tester */}
      <div className="card" style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
          <span style={{ fontWeight: 700, display: 'inline-flex', alignItems: 'center', gap: 6 }}>
            <Shuffle size={14} color="#a78bfa" />
            A/B/X 盲听对比测试仪
          </span>
          <button
            type="button"
            className={`btn btn-sm ${abx.active ? 'btn-danger' : 'btn-gold'}`}
            onClick={async () => {
              const next = abx.active ? await api.abxStop() : await api.abxStart();
              onAbxChange(next);
            }}
          >
            {abx.active ? '结束盲测' : '开始 ABX 盲测'}
          </button>
        </div>

        <p style={{ margin: 0, fontSize: 11.5, color: 'var(--text-secondary)' }}>
          系统随机隐藏未知样本 <strong>X</strong>（实为 Slot A 或 Slot B 之一），通过无缝切听检验你能否真实听出两套调音差异。
        </p>

        {/* Seamless Switcher A / B / X */}
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 6 }}>
          {(['A', 'B', 'X'] as const).map((ch) => (
            <button
              key={ch}
              type="button"
              disabled={!abx.active}
              className={`btn ${abx.active && abx.listening_to === ch ? 'btn-cyan' : ''}`}
              style={{ fontWeight: 700, fontSize: 13 }}
              onClick={async () => onAbxChange(await api.abxSelect(ch))}
            >
              听 {ch}
            </button>
          ))}
        </div>

        {/* Submit Guess */}
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 6 }}>
          <button
            type="button"
            disabled={!abx.active}
            className="btn btn-sm btn-active-gold"
            onClick={async () => onAbxChange(await api.abxGuess('A'))}
          >
            判定 X = A
          </button>
          <button
            type="button"
            disabled={!abx.active}
            className="btn btn-sm btn-active-gold"
            onClick={async () => onAbxChange(await api.abxGuess('B'))}
          >
            判定 X = B
          </button>
        </div>

        {/* Statistical Significance Telemetry */}
        <div
          style={{
            marginTop: 'auto',
            padding: '8px 10px',
            borderRadius: 6,
            background: 'var(--bg-input)',
            border: '1px solid var(--border-hairline)',
            display: 'grid',
            gap: 4,
            fontSize: 11.5,
          }}
        >
          <div style={{ display: 'flex', justifyContent: 'space-between' }}>
            <span style={{ color: 'var(--text-muted)' }}>盲测成绩</span>
            <span className="mono" style={{ fontWeight: 700, color: 'var(--accent-gold)' }}>
              {abx.correct_trials} / {abx.total_trials} ({abx.accuracy_pct}%)
            </span>
          </div>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <span style={{ color: 'var(--text-muted)' }}>二项检验 p-value</span>
            <span className={`badge mono ${abx.significant ? 'badge-emerald' : ''}`}>
              p = {abx.p_value.toFixed(4)} {abx.significant ? '· 差异显著!' : ''}
            </span>
          </div>
        </div>
      </div>
    </div>
  );
};

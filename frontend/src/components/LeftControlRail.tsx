import React, { useMemo, useState } from 'react';
import { Flame, ShieldCheck, Sparkles, Volume2, VolumeX } from 'lucide-react';
import type {
  AudioStatus,
  DspProfile,
  EndpointVolume,
  EqApoStatus,
  LimiterConfig,
  SavedPreset,
} from '../types';
import { RangeSlider } from './RangeSlider';

interface LeftControlRailProps {
  audio: AudioStatus;
  eqApo: EqApoStatus;
  volumes: EndpointVolume[];
  presets: SavedPreset[];
  activeSlot: 'A' | 'B';
  activeProfile: DspProfile;
  effectivePreampDb: number;
  outputGainDb: number;
  limiter: LimiterConfig;
  onSetEndpointVolume: (epId: string, pct?: number, muted?: boolean) => void;
  onApplyToSlot: (preset: SavedPreset, slot: 'A' | 'B') => void;
  onChangeOutputGain: (db: number, commit?: boolean) => void;
  onUpdateLimiter: (patch: Partial<LimiterConfig>, commit?: boolean) => void;
  onOpenAudioSettings: () => void;
  onOpenFullGallery: () => void;
}

export const LeftControlRail: React.FC<LeftControlRailProps> = ({
  audio,
  eqApo,
  volumes,
  presets,
  activeSlot,
  activeProfile,
  effectivePreampDb,
  outputGainDb,
  limiter,
  onSetEndpointVolume,
  onApplyToSlot,
  onChangeOutputGain,
  onUpdateLimiter,
  onOpenAudioSettings,
  onOpenFullGallery,
}) => {
  const [onlyPure, setOnlyPure] = useState(false);

  const apoDirectActive = Boolean(eqApo.installed && eqApo.include_hooked && audio.routing.eq_apo_auto_sync);
  const otherSlot: 'A' | 'B' = activeSlot === 'A' ? 'B' : 'A';

  const targetName =
    audio.output_device_name ||
    (apoDirectActive && audio.routing.eq_apo_device_selector && audio.routing.eq_apo_device_selector.toLowerCase() !== 'all'
      ? audio.routing.eq_apo_device_selector
      : '');
  const key = targetName.replace(/^扬声器\s*\(|\)$/g, '').trim().slice(0, 10).toLowerCase();
  const outVol =
    volumes.find((v) => key && v.name.toLowerCase().includes(key)) ||
    volumes.find((v) => v.is_default) ||
    volumes[0];

  const pureCount = useMemo(() => presets.filter((p) => !p.profile.tube.enabled).length, [presets]);
  const visiblePresets = useMemo(
    () => (onlyPure ? presets.filter((p) => !p.profile.tube.enabled) : presets),
    [presets, onlyPure]
  );

  const cleanDevLabel = (outVol?.name || targetName || 'NICEHCK HiFi Audio')
    .replace(/^扬声器\s*\(|\)$/g, '')
    .trim();

  return (
    <aside className="left-rail" aria-label="耳机硬件控制与调音风格速选">
      {/* Zone 1: Hardware Output & Direct Windows Volume */}
      <div className="rail-section">
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6 }}>
          <span className="rail-kicker">输出设备</span>
          <button
            type="button"
            className="btn-inline-link mono"
            onClick={onOpenAudioSettings}
            title="点击配置设备与 Equalizer APO"
          >
            {apoDirectActive ? '● APO 0ms' : audio.running ? '● WASAPI' : '○ 待机'}
          </button>
        </div>

        <button
          type="button"
          onClick={onOpenAudioSettings}
          title={outVol?.name || cleanDevLabel}
          style={{
            border: 0,
            background: 'transparent',
            padding: 0,
            textAlign: 'left',
            cursor: 'pointer',
            color: 'var(--text-primary)',
            fontWeight: 650,
            fontSize: 12.5,
            overflow: 'hidden',
            textOverflow: 'ellipsis',
            whiteSpace: 'nowrap',
          }}
        >
          {cleanDevLabel}
        </button>

        {outVol && (
          <div style={{ display: 'grid', gap: 3, marginTop: 2 }}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
              <button
                type="button"
                className="btn-icon-tiny"
                onClick={() => onSetEndpointVolume(outVol.id, undefined, !outVol.muted)}
                title={outVol.muted ? '取消静音' : '静音耳机'}
                aria-label={outVol.muted ? '取消静音' : '静音耳机'}
              >
                {outVol.muted ? <VolumeX size={12} color="var(--accent-crimson)" /> : <Volume2 size={12} />}
                <span style={{ fontSize: 11, color: 'var(--text-secondary)' }}>硬件音量</span>
              </button>
              <span className="mono" style={{ fontSize: 11, color: outVol.muted ? 'var(--accent-crimson)' : 'var(--accent-gold-bright)', fontWeight: 600 }}>
                {outVol.muted ? '静音' : `${outVol.volume_pct}%`}
              </span>
            </div>
            <RangeSlider
              label="耳机硬件音量"
              min={0}
              max={100}
              step={1}
              value={outVol.volume_pct}
              onChange={(v) => onSetEndpointVolume(outVol.id, Math.round(v), false)}
            />
          </div>
        )}
      </div>

      {/* Zone 2: Clean Compact Preset List (Zero Text Walls) */}
      <div className="rail-section rail-presets">
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 4 }}>
          <span className="rail-kicker">调音风格 ({visiblePresets.length})</span>
          <div style={{ display: 'inline-flex', gap: 3 }}>
            <button
              type="button"
              className={`rail-filter-pill ${!onlyPure ? 'active' : ''}`}
              onClick={() => setOnlyPure(false)}
            >
              全部
            </button>
            <button
              type="button"
              className={`rail-filter-pill ${onlyPure ? 'active' : ''}`}
              onClick={() => setOnlyPure(true)}
              title="仅显示无电子管胆味的纯净解析风格"
            >
              无胆 {pureCount}
            </button>
          </div>
        </div>

        <div className="rail-preset-list scroller" role="listbox" aria-label="快捷切换调音风格">
          {visiblePresets.map((preset) => {
            const isCurrent = activeProfile.name === preset.name;
            const hasTube = preset.profile.tube.enabled;
            return (
              <div
                key={preset.id}
                role="option"
                aria-selected={isCurrent}
                tabIndex={0}
                className={`rail-preset-item ${isCurrent ? 'active' : ''}`}
                onClick={() => onApplyToSlot(preset, activeSlot)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    onApplyToSlot(preset, activeSlot);
                  }
                }}
                title={preset.description || preset.name}
              >
                <span className="rail-preset-name">{preset.name}</span>
                <span className="rail-preset-meta">
                  {hasTube ? (
                    <Flame size={10} color="var(--accent-amber)" aria-label="含胆味" />
                  ) : (
                    <Sparkles size={10} color="var(--accent-emerald)" aria-label="纯净无胆" />
                  )}
                  <button
                    type="button"
                    className="rail-ab-btn mono"
                    title={`载入到 Slot ${otherSlot} 以便 A/B 对比`}
                    onClick={(e) => {
                      e.stopPropagation();
                      onApplyToSlot(preset, otherSlot);
                    }}
                  >
                    →{otherSlot}
                  </button>
                </span>
              </div>
            );
          })}
        </div>

        <button
          type="button"
          className="btn btn-sm btn-ghost"
          style={{ width: '100%', justifyContent: 'center', fontSize: 11, minHeight: 24 }}
          onClick={onOpenFullGallery}
        >
          展开完整曲线画廊 ↗
        </button>
      </div>

      {/* Zone 3: Compact Master Trim & Clip Guard */}
      <div className="rail-section" style={{ borderBottom: 0 }}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5, fontSize: 11.5, color: 'var(--text-secondary)' }}>
            <ShieldCheck size={12} color={limiter.enabled ? 'var(--accent-emerald)' : 'var(--text-muted)'} />
            防爆音保护
          </span>
          <label className="switch">
            <input
              type="checkbox"
              aria-label="开启防爆音保护限制器"
              checked={limiter.enabled}
              onChange={(e) => onUpdateLimiter({ enabled: e.target.checked }, true)}
            />
          </label>
        </div>

        <div className="field-row" style={{ gap: 2 }}>
          <div className="field-label" style={{ fontSize: 11 }}>
            <span>主输出增益</span>
            <span className="mono" style={{ color: 'var(--accent-gold-bright)', fontWeight: 600 }}>
              {outputGainDb > 0 ? '+' : ''}
              {outputGainDb.toFixed(1)} dB
            </span>
          </div>
          <RangeSlider
            label="主输出增益"
            valueText={`${outputGainDb.toFixed(1)} dB`}
            min={-48}
            max={6}
            step={0.5}
            value={outputGainDb}
            onChange={(v) => onChangeOutputGain(v, false)}
            onCommit={(v) => onChangeOutputGain(v, true)}
          />
        </div>

        <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 10.5, color: 'var(--text-muted)' }}>
          <span>自动 Preamp</span>
          <span className="mono" style={{ color: 'var(--accent-emerald)' }}>
            {effectivePreampDb > 0 ? '+' : ''}
            {effectivePreampDb.toFixed(1)} dB
          </span>
        </div>
      </div>
    </aside>
  );
};

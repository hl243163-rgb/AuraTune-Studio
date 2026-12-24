import React from 'react';
import { RotateCcw, ShieldCheck, Volume2 } from 'lucide-react';
import type { LimiterConfig, TelemetryFrame } from '../types';
import { RangeSlider } from './RangeSlider';

interface RightMetersProps {
  telemetry: TelemetryFrame | null;
  effectivePreampDb: number;
  outputGainDb: number;
  limiter: LimiterConfig;
  onChangeOutputGain: (db: number, commit?: boolean) => void;
  onUpdateLimiter: (patch: Partial<LimiterConfig>, commit?: boolean) => void;
  onResetPeaks: () => void;
}

const DB_MIN = -60;
const DB_MAX = 0;

function dbToPct(db: number): number {
  const clamped = Math.min(DB_MAX, Math.max(DB_MIN, db));
  return ((clamped - DB_MIN) / (DB_MAX - DB_MIN)) * 100;
}

export const RightMeters: React.FC<RightMetersProps> = ({
  telemetry,
  effectivePreampDb,
  outputGainDb,
  limiter,
  onChangeOutputGain,
  onUpdateLimiter,
  onResetPeaks,
}) => {
  const m = telemetry?.meters;
  const tpL = m?.true_peak_l_db ?? -100;
  const tpR = m?.true_peak_r_db ?? -100;
  const rmsL = m?.rms_l_db ?? -100;
  const rmsR = m?.rms_r_db ?? -100;
  const holdL = m?.peak_hold_l_db ?? -100;
  const holdR = m?.peak_hold_r_db ?? -100;
  const lufs = m?.lufs ?? -70;
  const clips = m?.clip_count ?? 0;
  const grDb = m?.limiter_gr_db ?? 0;
  const headroom = m?.headroom_db ?? 60;

  return (
    <aside className="panel meter-column" aria-label="实时真峰值电平与保护监听">
      {/* Header + Clip Reset */}
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
        <span className="meter-section-title">TRUE PEAK · dBTP</span>
        <button
          type="button"
          className={`btn btn-sm ${clips > 0 ? 'btn-danger' : ''}`}
          style={{ height: 22, padding: '0 6px', fontSize: 10.5 }}
          onClick={onResetPeaks}
          title="清零峰值保持与削波计数"
        >
          <RotateCcw size={10} />
          {clips > 0 ? `CLIP ${clips}` : '清零'}
        </button>
      </div>

      {/* Dual Vertical Stereo Meters */}
      <div className="meter-bars-wrap">
        <div className="meter-scale mono">
          <span>0</span>
          <span>-6</span>
          <span>-12</span>
          <span>-24</span>
          <span>-36</span>
          <span>-48</span>
          <span>-60</span>
        </div>

        {/* Left Channel */}
        <div style={{ display: 'grid', gridTemplateRows: 'minmax(0,1fr) auto', gap: 4 }}>
          <div className="meter-track">
            <div className="meter-peak-bar" style={{ height: `${dbToPct(tpL)}%` }} />
            <div className="meter-rms" style={{ height: `${dbToPct(rmsL)}%` }} />
            {holdL > -59 && <div className="meter-hold" style={{ bottom: `${dbToPct(holdL)}%` }} />}
          </div>
          <span className="mono" style={{ textAlign: 'center', fontSize: 10.5, color: 'var(--text-secondary)' }}>
            L {holdL > -60 ? holdL.toFixed(1) : '-∞'}
          </span>
        </div>

        {/* Right Channel */}
        <div style={{ display: 'grid', gridTemplateRows: 'minmax(0,1fr) auto', gap: 4 }}>
          <div className="meter-track">
            <div className="meter-peak-bar" style={{ height: `${dbToPct(tpR)}%` }} />
            <div className="meter-rms" style={{ height: `${dbToPct(rmsR)}%` }} />
            {holdR > -59 && <div className="meter-hold" style={{ bottom: `${dbToPct(holdR)}%` }} />}
          </div>
          <span className="mono" style={{ textAlign: 'center', fontSize: 10.5, color: 'var(--text-secondary)' }}>
            R {holdR > -60 ? holdR.toFixed(1) : '-∞'}
          </span>
        </div>
      </div>

      {/* Numeric Acoustic Telemetry Box */}
      <div className="card" style={{ padding: 8, display: 'grid', gap: 5 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 11 }}>
          <span style={{ color: 'var(--text-muted)' }}>LUFS 瞬时</span>
          <span className="mono" style={{ color: 'var(--accent-cyan)', fontWeight: 600 }}>
            {lufs > -68 ? `${lufs.toFixed(1)}` : '-∞'}
          </span>
        </div>
        <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 11 }}>
          <span style={{ color: 'var(--text-muted)' }}>剩余动态</span>
          <span className="mono" style={{ color: headroom < 1 ? 'var(--accent-crimson)' : 'var(--accent-emerald)' }}>
            {headroom >= 59 ? '>59 dB' : `${headroom.toFixed(1)} dB`}
          </span>
        </div>
        <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 11 }}>
          <span style={{ color: 'var(--text-muted)' }}>实际 Preamp</span>
          <span className="mono" style={{ color: 'var(--accent-gold)' }}>
            {effectivePreampDb > 0 ? '+' : ''}
            {effectivePreampDb.toFixed(1)} dB
          </span>
        </div>
      </div>

      {/* Clip Guard Limiter & Master Trim */}
      <div className="card" style={{ padding: 9, display: 'grid', gap: 8 }}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4, fontSize: 11.5, fontWeight: 600 }}>
            <ShieldCheck size={13} color={limiter.enabled ? '#2dd4bf' : '#64748b'} />
            防爆音保护
          </span>
          <label className="switch">
            <input
              type="checkbox"
              aria-label="开启防削波保护限制器"
              checked={limiter.enabled}
              onChange={(e) => onUpdateLimiter({ enabled: e.target.checked }, true)}
            />
          </label>
        </div>

        {/* Limiter Gain Reduction Bar */}
        <div style={{ display: 'grid', gap: 3 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 10.5 }}>
            <span style={{ color: 'var(--text-muted)' }}>GR 压限</span>
            <span className="mono" style={{ color: grDb < -0.1 ? 'var(--accent-amber)' : 'var(--text-muted)' }}>
              {grDb.toFixed(1)} dB
            </span>
          </div>
          <div style={{ height: 5, borderRadius: 3, background: '#090b10', overflow: 'hidden' }}>
            <div
              style={{
                height: '100%',
                width: `${Math.min(100, Math.abs(grDb) * 8)}%`,
                background: 'linear-gradient(90deg, #f5b851, #fb4f66)',
                transition: 'width 60ms linear',
              }}
            />
          </div>
        </div>

        {/* Master Output Volume Trim */}
        <div className="field-row" style={{ marginTop: 2 }}>
          <div className="field-label">
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
              <Volume2 size={12} />
              主输出增益
            </span>
            <span className="mono" style={{ color: 'var(--accent-gold)' }}>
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
      </div>
    </aside>
  );
};

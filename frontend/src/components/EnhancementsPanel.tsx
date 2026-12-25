import React from 'react';
import { Flame, Headphones, Sliders } from 'lucide-react';
import type { CrossfeedConfig, SpatialConfig, TubeConfig, TubeTelemetry } from '../types';
import { RangeSlider } from './RangeSlider';

interface EnhancementsPanelProps {
  crossfeed: CrossfeedConfig;
  tube: TubeConfig;
  tubeTelemetry: TubeTelemetry;
  spatial: SpatialConfig;
  onUpdateCrossfeed: (patch: Partial<CrossfeedConfig>, commit?: boolean) => void;
  onUpdateTube: (patch: Partial<TubeConfig>, commit?: boolean) => void;
  onUpdateSpatial: (patch: Partial<SpatialConfig>, commit?: boolean) => void;
}

const BS2B_PRESET_INFO = [
  { id: 'default' as const, label: 'Default', sub: '700Hz / 4.5dB' },
  { id: 'cmoy' as const, label: 'Chu Moy', sub: '700Hz / 6.0dB' },
  { id: 'jmeier' as const, label: 'Jan Meier', sub: '650Hz / 9.5dB' },
  { id: 'custom' as const, label: '自定义', sub: '手动精调' },
];

export const EnhancementsPanel: React.FC<EnhancementsPanelProps> = ({
  crossfeed,
  tube,
  tubeTelemetry,
  spatial,
  onUpdateCrossfeed,
  onUpdateTube,
  onUpdateSpatial,
}) => {
  // Build SVG polyline path for Class-A triode transfer curve
  const tubePath = tubeTelemetry.x
    .map((xv, idx) => {
      const px = 8 + ((xv + 1) / 2) * 144;
      const py = 74 - ((tubeTelemetry.y[idx] + 1) / 2) * 66;
      return `${idx === 0 ? 'M' : 'L'}${px.toFixed(1)},${py.toFixed(1)}`;
    })
    .join(' ');

  // Soundstage angle estimate based on BS2B feed & stereo width
  const stageSpread = Math.min(82, Math.max(12, 62 * spatial.stereo_width - (crossfeed.enabled ? 18 - crossfeed.feed_db * 0.7 : 0)));

  return (
    <div className="grid-3" style={{ height: '100%' }}>
      {/* Card 1: BS2B Crossfeed */}
      <div className="card" style={{ display: 'flex', flexDirection: 'column', gap: 9 }}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
          <span style={{ fontWeight: 700, display: 'inline-flex', alignItems: 'center', gap: 6 }}>
            <Headphones size={14} color="var(--accent-cyan)" />
            BS2B 交叉馈送 Crossfeed
          </span>
          <label className="switch">
            <input
              type="checkbox"
              aria-label="开启 BS2B 交叉馈送"
              checked={crossfeed.enabled}
              onChange={(e) => onUpdateCrossfeed({ enabled: e.target.checked }, true)}
            />
          </label>
        </div>

        {/* Visual Binaural Soundstage Diagram */}
        <svg viewBox="0 0 200 72" style={{ width: '100%', height: 68, background: 'var(--bg-input)', borderRadius: 8, border: '1px solid var(--border-hairline)' }}>
          {/* Speaker listening arc */}
          <path d="M 30 58 A 74 52 0 0 1 170 58" fill="none" stroke="var(--border-subtle)" strokeDasharray="3 3" />
          {/* Active stereo soundstage wedge */}
          <path
            d={`M 100 60 L ${(100 - Math.sin((stageSpread * Math.PI) / 180) * 64).toFixed(1)} ${(60 - Math.cos((stageSpread * Math.PI) / 180) * 48).toFixed(1)} A 64 48 0 0 1 ${(100 + Math.sin((stageSpread * Math.PI) / 180) * 64).toFixed(1)} ${(60 - Math.cos((stageSpread * Math.PI) / 180) * 48).toFixed(1)} Z`}
            fill={crossfeed.enabled ? 'var(--accent-cyan-dim)' : 'var(--border-hairline)'}
            stroke={crossfeed.enabled ? 'var(--accent-cyan)' : 'var(--text-muted)'}
            strokeWidth="1.4"
          />
          {/* Listener head icon */}
          <circle cx="100" cy="60" r="7" fill="var(--bg-elevated)" stroke="var(--accent-gold)" strokeWidth="1.4" />
          <text x="12" y="16" fill="var(--text-muted)" fontSize="9" fontFamily="monospace">
            {crossfeed.enabled ? '音箱前场结像' : '原生极宽头中效应'}
          </text>
          <text x="190" y="16" fill="var(--accent-cyan)" fontSize="9" fontFamily="monospace" textAnchor="end">
            ±{Math.round(stageSpread)}°
          </text>
        </svg>

        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, 1fr)', gap: 5 }}>
          {BS2B_PRESET_INFO.map((p) => (
            <button
              key={p.id}
              type="button"
              className={`btn btn-sm ${crossfeed.preset === p.id ? 'btn-cyan' : ''}`}
              style={{ flexDirection: 'column', height: 34, gap: 0, padding: '2px 6px' }}
              onClick={() => {
                const presetVals =
                  p.id === 'default'
                    ? { fcut: 700, feed_db: 4.5 }
                    : p.id === 'cmoy'
                      ? { fcut: 700, feed_db: 6.0 }
                      : p.id === 'jmeier'
                        ? { fcut: 650, feed_db: 9.5 }
                        : {};
                onUpdateCrossfeed({ preset: p.id, enabled: true, ...presetVals }, true);
              }}
            >
              <span style={{ fontWeight: 700, fontSize: 11 }}>{p.label}</span>
              <span className="mono" style={{ fontSize: 9.5, opacity: 0.8 }}>{p.sub}</span>
            </button>
          ))}
        </div>

        <div className="field-row">
          <div className="field-label">
            <span>交越截止频率 fcut</span>
            <span className="mono" style={{ color: 'var(--accent-cyan)' }}>{Math.round(crossfeed.fcut)} Hz</span>
          </div>
          <RangeSlider
            label="BS2B 截止频率"
            className="slider-cyan"
            min={300}
            max={2000}
            step={10}
            value={crossfeed.fcut}
            onChange={(v) => onUpdateCrossfeed({ preset: 'custom', fcut: v }, false)}
            onCommit={(v) => onUpdateCrossfeed({ preset: 'custom', fcut: v }, true)}
          />
        </div>

        <div className="field-row">
          <div className="field-label">
            <span>对侧馈送衰减 Feed Level</span>
            <span className="mono" style={{ color: 'var(--accent-cyan)' }}>{crossfeed.feed_db.toFixed(1)} dB</span>
          </div>
          <RangeSlider
            label="BS2B 馈送深度"
            className="slider-cyan"
            min={1.0}
            max={15.0}
            step={0.1}
            value={crossfeed.feed_db}
            onChange={(v) => onUpdateCrossfeed({ preset: 'custom', feed_db: v }, false)}
            onCommit={(v) => onUpdateCrossfeed({ preset: 'custom', feed_db: v }, true)}
          />
        </div>
      </div>

      {/* Card 2: Class-A Tube Even-Order Harmonic Warmth */}
      <div className="card" style={{ display: 'flex', flexDirection: 'column', gap: 9 }}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
          <span style={{ fontWeight: 700, display: 'inline-flex', alignItems: 'center', gap: 6 }}>
            <Flame size={14} color="var(--accent-amber)" />
            Class-A 胆味偶次谐波润色
          </span>
          <label className="switch">
            <input
              type="checkbox"
              aria-label="开启电子管偶次谐波润色"
              checked={tube.enabled}
              onChange={(e) => onUpdateTube({ enabled: e.target.checked }, true)}
            />
          </label>
        </div>

        {/* Live Transfer Curve + H2/H3 Harmonic Readout */}
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 92px', gap: 8, alignItems: 'center' }}>
          <svg viewBox="0 0 160 82" style={{ width: '100%', height: 74, background: 'var(--bg-input)', borderRadius: 8, border: '1px solid var(--border-hairline)' }}>
            <line x1="8" y1="41" x2="152" y2="41" stroke="var(--border-subtle)" />
            <line x1="80" y1="6" x2="80" y2="76" stroke="var(--border-subtle)" />
            <line x1="8" y1="74" x2="152" y2="8" stroke="var(--border-strong)" strokeDasharray="3 3" />
            <path
              d={tubePath}
              fill="none"
              stroke={tube.enabled ? 'var(--accent-amber)' : 'var(--text-muted)'}
              strokeWidth="2.1"
            />
          </svg>
          <div style={{ display: 'grid', gap: 4, fontSize: 11 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between' }}>
              <span style={{ color: 'var(--text-muted)' }}>H2 偶次</span>
              <span className="mono" style={{ color: 'var(--accent-amber)', fontWeight: 700 }}>
                {tubeTelemetry.h2_pct.toFixed(2)}%
              </span>
            </div>
            <div style={{ display: 'flex', justifyContent: 'space-between' }}>
              <span style={{ color: 'var(--text-muted)' }}>H3 奇次</span>
              <span className="mono" style={{ color: 'var(--text-secondary)' }}>
                {tubeTelemetry.h3_pct.toFixed(2)}%
              </span>
            </div>
            <div style={{ display: 'flex', justifyContent: 'space-between' }}>
              <span style={{ color: 'var(--text-muted)' }}>THD</span>
              <span className="mono" style={{ color: 'var(--accent-gold)' }}>
                {tubeTelemetry.thd_pct.toFixed(2)}%
              </span>
            </div>
          </div>
        </div>

        <div className="field-row">
          <div className="field-label">
            <span>电子管激励 Drive</span>
            <span className="mono" style={{ color: 'var(--accent-amber)' }}>{Math.round(tube.drive * 100)}%</span>
          </div>
          <RangeSlider
            label="电子管激励强度"
            className="slider-amber"
            min={0}
            max={1}
            step={0.01}
            value={tube.drive}
            onChange={(v) => onUpdateTube({ drive: v }, false)}
            onCommit={(v) => onUpdateTube({ drive: v }, true)}
          />
        </div>

        <div className="field-row">
          <div className="field-label">
            <span>非对称偏置 Bias (偶次胆味比例)</span>
            <span className="mono" style={{ color: 'var(--accent-amber)' }}>{Math.round(tube.bias * 100)}%</span>
          </div>
          <RangeSlider
            label="偏置比例"
            className="slider-amber"
            min={0}
            max={1}
            step={0.01}
            value={tube.bias}
            onChange={(v) => onUpdateTube({ bias: v }, false)}
            onCommit={(v) => onUpdateTube({ bias: v }, true)}
          />
        </div>

        <div className="field-row">
          <div className="field-label">
            <span>干湿比 Mix</span>
            <span className="mono" style={{ color: 'var(--accent-gold)' }}>{Math.round(tube.mix * 100)}%</span>
          </div>
          <RangeSlider
            label="干湿混合比例"
            min={0}
            max={1}
            step={0.01}
            value={tube.mix}
            onChange={(v) => onUpdateTube({ mix: v }, false)}
            onCommit={(v) => onUpdateTube({ mix: v }, true)}
          />
        </div>

        <label className="switch" style={{ fontSize: 11.5, color: 'var(--text-secondary)' }}>
          <input
            type="checkbox"
            checked={tube.oversample}
            onChange={(e) => onUpdateTube({ oversample: e.target.checked }, true)}
          />
          <span>4× 相位一致过采样（消除高频混叠失真）</span>
        </label>
      </div>

      {/* Card 3: Spatial, Balance, Micro-Delay & Polarity */}
      <div className="card" style={{ display: 'flex', flexDirection: 'column', gap: 9 }}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
          <span style={{ fontWeight: 700, display: 'inline-flex', alignItems: 'center', gap: 6 }}>
            <Sliders size={14} color="var(--accent-emerald)" />
            声道平衡 · 声场宽度 & 相位
          </span>
          <button
            type="button"
            className="btn btn-sm"
            onClick={() =>
              onUpdateSpatial(
                {
                  balance_db: 0,
                  delay_l_ms: 0,
                  delay_r_ms: 0,
                  stereo_width: 1,
                  mono: false,
                  swap_lr: false,
                  invert_l: false,
                  invert_r: false,
                },
                true
              )
            }
          >
            重置
          </button>
        </div>

        <div className="field-row">
          <div className="field-label">
            <span>左右声道偏音校准 L/R Balance</span>
            <span className="mono" style={{ color: 'var(--accent-emerald)' }}>
              {spatial.balance_db === 0
                ? '居中 0.0 dB'
                : spatial.balance_db < 0
                  ? `偏左 ${Math.abs(spatial.balance_db).toFixed(1)} dB`
                  : `偏右 ${spatial.balance_db.toFixed(1)} dB`}
            </span>
          </div>
          <RangeSlider
            label="左右声道平衡"
            className="slider-emerald"
            min={-6}
            max={6}
            step={0.1}
            value={spatial.balance_db}
            onChange={(v) => onUpdateSpatial({ balance_db: v }, false)}
            onCommit={(v) => onUpdateSpatial({ balance_db: v }, true)}
          />
        </div>

        <div className="field-row">
          <div className="field-label">
            <span>M/S 立体声宽度 Stereo Width</span>
            <span className="mono" style={{ color: 'var(--accent-cyan)' }}>{Math.round(spatial.stereo_width * 100)}%</span>
          </div>
          <RangeSlider
            label="立体声宽度"
            className="slider-cyan"
            min={0}
            max={1.5}
            step={0.02}
            value={spatial.stereo_width}
            onChange={(v) => onUpdateSpatial({ stereo_width: v }, false)}
            onCommit={(v) => onUpdateSpatial({ stereo_width: v }, true)}
          />
        </div>

        <div className="grid-2">
          <div className="field-row">
            <div className="field-label">
              <span>左耳微延迟</span>
              <span className="mono">{spatial.delay_l_ms.toFixed(2)} ms</span>
            </div>
            <RangeSlider
              label="左声道延迟"
              min={0}
              max={3}
              step={0.02}
              value={spatial.delay_l_ms}
              onChange={(v) => onUpdateSpatial({ delay_l_ms: v }, false)}
              onCommit={(v) => onUpdateSpatial({ delay_l_ms: v }, true)}
            />
          </div>
          <div className="field-row">
            <div className="field-label">
              <span>右耳微延迟</span>
              <span className="mono">{spatial.delay_r_ms.toFixed(2)} ms</span>
            </div>
            <RangeSlider
              label="右声道延迟"
              min={0}
              max={3}
              step={0.02}
              value={spatial.delay_r_ms}
              onChange={(v) => onUpdateSpatial({ delay_r_ms: v }, false)}
              onCommit={(v) => onUpdateSpatial({ delay_r_ms: v }, true)}
            />
          </div>
        </div>

        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, 1fr)', gap: 6, marginTop: 4 }}>
          <button
            type="button"
            className={`btn btn-sm ${spatial.mono ? 'btn-active-gold' : ''}`}
            onClick={() => onUpdateSpatial({ mono: !spatial.mono }, true)}
          >
            单声道监听 Mono
          </button>
          <button
            type="button"
            className={`btn btn-sm ${spatial.swap_lr ? 'btn-active-gold' : ''}`}
            onClick={() => onUpdateSpatial({ swap_lr: !spatial.swap_lr }, true)}
          >
            左右互换 L↔R
          </button>
          <button
            type="button"
            className={`btn btn-sm ${spatial.invert_l ? 'btn-danger' : ''}`}
            onClick={() => onUpdateSpatial({ invert_l: !spatial.invert_l }, true)}
          >
            左反相 Ø L
          </button>
          <button
            type="button"
            className={`btn btn-sm ${spatial.invert_r ? 'btn-danger' : ''}`}
            onClick={() => onUpdateSpatial({ invert_r: !spatial.invert_r }, true)}
          >
            右反相 Ø R
          </button>
        </div>
      </div>
    </div>
  );
};

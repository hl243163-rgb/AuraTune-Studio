import React from 'react';
import { Plus, RotateCcw, Trash2, Upload } from 'lucide-react';
import type { FilterType, PeqBand, PeqConfig, PeqResponse } from '../types';
import { RangeSlider } from './RangeSlider';

interface BandStripProps {
  peq: PeqConfig;
  response: PeqResponse;
  selectedBandId: string | null;
  onSelectBand: (id: string) => void;
  onUpdatePeq: (patch: Partial<PeqConfig>, commit?: boolean) => void;
  onUpdateBand: (id: string, patch: Partial<PeqBand>, commit?: boolean) => void;
  onAddBand: () => void;
  onDeleteBand: (id: string) => void;
  onResetFlat: () => void;
  onOpenImportModal: () => void;
}

const FILTER_TYPES: Array<{ value: FilterType; label: string }> = [
  { value: 'PK', label: 'PK · 峰值均衡' },
  { value: 'LSQ', label: 'LSQ · 低频搁架' },
  { value: 'HSQ', label: 'HSQ · 高频搁架' },
  { value: 'LPQ', label: 'LPQ · 低通滤波' },
  { value: 'HPQ', label: 'HPQ · 高通滤波' },
  { value: 'NO', label: 'NO · 精准陷波' },
  { value: 'BP', label: 'BP · 带通滤波' },
  { value: 'AP', label: 'AP · 全通相位' },
];

const NO_GAIN_TYPES = new Set<FilterType>(['LPQ', 'HPQ', 'NO', 'BP', 'AP']);

export const BandStrip: React.FC<BandStripProps> = ({
  peq,
  response,
  selectedBandId,
  onSelectBand,
  onUpdatePeq,
  onUpdateBand,
  onAddBand,
  onDeleteBand,
  onResetFlat,
  onOpenImportModal,
}) => {
  const selected = peq.bands.find((b) => b.id === selectedBandId) ?? peq.bands[0] ?? null;

  // Logarithmic slider helpers for smooth frequency & Q control
  const freqToLog = (f: number) => Math.log10(Math.min(20000, Math.max(20, f)));
  const logToFreq = (v: number) => Math.round(Math.pow(10, v) * 10) / 10;

  return (
    <div style={{ display: 'grid', gridTemplateColumns: '320px minmax(0, 1fr)', gap: 10, height: '100%' }}>
      {/* Left: Selected Band Precision Inspector + Preamp Control */}
      <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
        <div className="card" style={{ display: 'grid', gap: 9 }}>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
            <label className="switch" style={{ fontWeight: 700 }}>
              <input
                type="checkbox"
                checked={peq.enabled}
                onChange={(e) => onUpdatePeq({ enabled: e.target.checked }, true)}
              />
              <span>参量均衡器 PEQ</span>
            </label>
            <div style={{ display: 'flex', gap: 5 }}>
              <button type="button" className="btn btn-sm" onClick={onOpenImportModal} title="导入 Equalizer APO 文本">
                <Upload size={11} />
                导入
              </button>
              <button type="button" className="btn btn-sm" onClick={onResetFlat} title="全部频段归零平直">
                <RotateCcw size={11} />
                归零
              </button>
            </div>
          </div>

          {/* Auto-Preamp Anti-Clipping Row */}
          <div
            style={{
              display: 'grid',
              gap: 5,
              padding: '7px 9px',
              borderRadius: 6,
              background: 'var(--bg-input)',
              border: '1px solid var(--border-subtle)',
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
              <label className="switch" style={{ fontSize: 11.5 }}>
                <input
                  type="checkbox"
                  checked={peq.auto_preamp}
                  onChange={(e) => onUpdatePeq({ auto_preamp: e.target.checked }, true)}
                />
                <span>自动防削波 Preamp</span>
              </label>
              <span className="mono badge badge-emerald">
                {response.effective_preamp_db > 0 ? '+' : ''}
                {response.effective_preamp_db.toFixed(2)} dB
              </span>
            </div>

            {peq.auto_preamp ? (
              <div className="field-row">
                <div className="field-label">
                  <span>安全余量 Headroom Margin</span>
                  <span className="mono">{peq.auto_preamp_margin_db.toFixed(1)} dB</span>
                </div>
                <RangeSlider
                  label="防削波安全余量"
                  className="slider-emerald"
                  min={0}
                  max={3}
                  step={0.1}
                  value={peq.auto_preamp_margin_db}
                  onChange={(v) => onUpdatePeq({ auto_preamp_margin_db: v }, false)}
                  onCommit={(v) => onUpdatePeq({ auto_preamp_margin_db: v }, true)}
                />
              </div>
            ) : (
              <div className="field-row">
                <div className="field-label">
                  <span>手动 Preamp 增益</span>
                  <span className="mono">{peq.preamp_db.toFixed(1)} dB</span>
                </div>
                <RangeSlider
                  label="手动前级增益"
                  min={-18}
                  max={6}
                  step={0.1}
                  value={peq.preamp_db}
                  onChange={(v) => onUpdatePeq({ preamp_db: v }, false)}
                  onCommit={(v) => onUpdatePeq({ preamp_db: v }, true)}
                />
              </div>
            )}
          </div>
        </div>

        {/* Active Band Fine Editor */}
        {selected && (
          <div className="card" style={{ display: 'grid', gap: 8, flex: 1 }}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
              <span style={{ fontWeight: 700, color: 'var(--accent-gold)' }}>
                频段 #{peq.bands.findIndex((b) => b.id === selected.id) + 1} 精调
              </span>
              <div style={{ display: 'flex', gap: 5 }}>
                <button
                  type="button"
                  className={`btn btn-sm ${selected.enabled ? 'btn-active-gold' : ''}`}
                  onClick={() => onUpdateBand(selected.id, { enabled: !selected.enabled }, true)}
                >
                  {selected.enabled ? '开启' : '旁通'}
                </button>
                <button
                  type="button"
                  className={`btn btn-sm ${selected.solo ? 'btn-cyan' : ''}`}
                  onClick={() => onUpdateBand(selected.id, { solo: !selected.solo }, true)}
                  title="仅独奏监听此频段效果"
                >
                  Solo
                </button>
                <button
                  type="button"
                  className="btn btn-sm btn-danger"
                  disabled={peq.bands.length <= 1}
                  onClick={() => onDeleteBand(selected.id)}
                  title="删除当前频段"
                >
                  <Trash2 size={11} />
                </button>
              </div>
            </div>

            <div className="field-row">
              <div className="field-label">
                <span>滤波器类型</span>
              </div>
              <select
                aria-label="滤波器类型"
                value={selected.filter_type}
                onChange={(e) => onUpdateBand(selected.id, { filter_type: e.target.value as FilterType }, true)}
              >
                {FILTER_TYPES.map((ft) => (
                  <option key={ft.value} value={ft.value}>
                    {ft.label}
                  </option>
                ))}
              </select>
            </div>

            <div className="field-row">
              <div className="field-label">
                <span>中心频率 Frequency</span>
                <span className="mono" style={{ color: 'var(--accent-gold)' }}>
                  {selected.freq.toFixed(1)} Hz
                </span>
              </div>
              <RangeSlider
                label="中心频率"
                valueText={`${selected.freq.toFixed(1)} Hz`}
                min={Math.log10(20)}
                max={Math.log10(20000)}
                step={0.002}
                value={freqToLog(selected.freq)}
                onChange={(v) => onUpdateBand(selected.id, { freq: logToFreq(v) }, false)}
                onCommit={(v) => onUpdateBand(selected.id, { freq: logToFreq(v) }, true)}
              />
            </div>

            <div className="field-row">
              <div className="field-label">
                <span>增益 Gain</span>
                <span className="mono" style={{ color: NO_GAIN_TYPES.has(selected.filter_type) ? 'var(--text-muted)' : 'var(--accent-gold)' }}>
                  {selected.gain >= 0 ? '+' : ''}
                  {selected.gain.toFixed(2)} dB
                </span>
              </div>
              <RangeSlider
                label="增益"
                valueText={`${selected.gain.toFixed(2)} dB`}
                min={-18}
                max={18}
                step={0.1}
                disabled={NO_GAIN_TYPES.has(selected.filter_type)}
                value={selected.gain}
                onChange={(v) => onUpdateBand(selected.id, { gain: v }, false)}
                onCommit={(v) => onUpdateBand(selected.id, { gain: v }, true)}
              />
            </div>

            <div className="field-row">
              <div className="field-label">
                <span>品质因数 Q (带宽)</span>
                <span className="mono" style={{ color: 'var(--accent-cyan)' }}>
                  Q = {selected.q.toFixed(2)}
                </span>
              </div>
              <RangeSlider
                label="Q 品质因数"
                className="slider-cyan"
                valueText={`Q ${selected.q.toFixed(2)}`}
                min={Math.log10(0.2)}
                max={Math.log10(18)}
                step={0.005}
                value={Math.log10(Math.min(18, Math.max(0.2, selected.q)))}
                onChange={(v) => onUpdateBand(selected.id, { q: Math.round(Math.pow(10, v) * 100) / 100 }, false)}
                onCommit={(v) => onUpdateBand(selected.id, { q: Math.round(Math.pow(10, v) * 100) / 100 }, true)}
              />
            </div>
          </div>
        )}
      </div>

      {/* Right: All Bands Quick Table */}
      <div className="card" style={{ display: 'flex', flexDirection: 'column', gap: 8, minHeight: 0 }}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <span style={{ fontWeight: 700 }}>全频段参量列表 ({peq.bands.length} / 31)</span>
            <span className="badge mono">峰值提升 +{Math.max(0, response.max_boost_db).toFixed(1)} dB</span>
          </div>
          <button
            type="button"
            className="btn btn-sm btn-gold"
            disabled={peq.bands.length >= 31}
            onClick={onAddBand}
          >
            <Plus size={12} />
            添加频段
          </button>
        </div>

        <div className="scroller" style={{ overflowY: 'auto', flex: 1 }}>
          <table className="band-table">
            <thead>
              <tr>
                <th style={{ width: 36 }}>#</th>
                <th style={{ width: 46 }}>状态</th>
                <th style={{ width: 88 }}>类型</th>
                <th>频率 (Hz)</th>
                <th>增益 (dB)</th>
                <th>Q 值</th>
                <th style={{ width: 70 }}>操作</th>
              </tr>
            </thead>
            <tbody>
              {peq.bands.map((b, i) => {
                const isSel = selected?.id === b.id;
                const noGain = NO_GAIN_TYPES.has(b.filter_type);
                return (
                  <tr
                    key={b.id}
                    className={isSel ? 'selected' : ''}
                    onClick={() => onSelectBand(b.id)}
                  >
                    <td className="mono" style={{ color: isSel ? 'var(--accent-gold)' : 'var(--text-muted)', fontWeight: 700 }}>
                      {i + 1}
                    </td>
                    <td>
                      <input
                        type="checkbox"
                        aria-label={`启用频段 ${i + 1}`}
                        checked={b.enabled}
                        onClick={(e) => e.stopPropagation()}
                        onChange={(e) => onUpdateBand(b.id, { enabled: e.target.checked }, true)}
                      />
                    </td>
                    <td>
                      <select
                        aria-label={`频段 ${i + 1} 滤波器类型`}
                        value={b.filter_type}
                        style={{ height: 24, padding: '1px 5px', fontSize: 11.5 }}
                        onClick={(e) => e.stopPropagation()}
                        onChange={(e) => onUpdateBand(b.id, { filter_type: e.target.value as FilterType }, true)}
                      >
                        {FILTER_TYPES.map((ft) => (
                          <option key={ft.value} value={ft.value}>
                            {ft.value}
                          </option>
                        ))}
                      </select>
                    </td>
                    <td>
                      <input
                        type="number"
                        aria-label={`频段 ${i + 1} 频率`}
                        value={b.freq}
                        min={10}
                        max={24000}
                        step={b.freq < 200 ? 1 : b.freq < 1000 ? 5 : 50}
                        style={{ width: 82, height: 24, padding: '2px 6px' }}
                        onClick={(e) => e.stopPropagation()}
                        onChange={(e) => {
                          const v = parseFloat(e.target.value);
                          if (!Number.isNaN(v)) onUpdateBand(b.id, { freq: Math.min(24000, Math.max(10, v)) }, true);
                        }}
                      />
                    </td>
                    <td>
                      <input
                        type="number"
                        aria-label={`频段 ${i + 1} 增益`}
                        value={b.gain}
                        min={-24}
                        max={24}
                        step={0.1}
                        disabled={noGain}
                        style={{
                          width: 72,
                          height: 24,
                          padding: '2px 6px',
                          color: b.gain > 0.05 ? 'var(--accent-gold)' : b.gain < -0.05 ? 'var(--accent-cyan)' : 'var(--text-primary)',
                        }}
                        onClick={(e) => e.stopPropagation()}
                        onChange={(e) => {
                          const v = parseFloat(e.target.value);
                          if (!Number.isNaN(v)) onUpdateBand(b.id, { gain: Math.min(24, Math.max(-24, v)) }, true);
                        }}
                      />
                    </td>
                    <td>
                      <input
                        type="number"
                        aria-label={`频段 ${i + 1} Q 值`}
                        value={b.q}
                        min={0.1}
                        max={25}
                        step={0.05}
                        style={{ width: 64, height: 24, padding: '2px 6px' }}
                        onClick={(e) => e.stopPropagation()}
                        onChange={(e) => {
                          const v = parseFloat(e.target.value);
                          if (!Number.isNaN(v)) onUpdateBand(b.id, { q: Math.min(25, Math.max(0.1, v)) }, true);
                        }}
                      />
                    </td>
                    <td>
                      <div style={{ display: 'flex', gap: 4 }}>
                        <button
                          type="button"
                          className={`btn btn-sm ${b.solo ? 'btn-cyan' : ''}`}
                          style={{ height: 22, padding: '0 5px', fontSize: 10.5 }}
                          onClick={(e) => {
                            e.stopPropagation();
                            onUpdateBand(b.id, { solo: !b.solo }, true);
                          }}
                        >
                          S
                        </button>
                        <button
                          type="button"
                          className="btn btn-sm"
                          style={{ height: 22, padding: '0 5px' }}
                          disabled={peq.bands.length <= 1}
                          onClick={(e) => {
                            e.stopPropagation();
                            onDeleteBand(b.id);
                          }}
                          title="删除"
                        >
                          <Trash2 size={10} />
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};

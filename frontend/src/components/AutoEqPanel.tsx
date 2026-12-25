import React, { useMemo, useState } from 'react';
import { FileUp, Search, Sparkles, Wand2 } from 'lucide-react';
import { api } from '../api';
import type { AutoEqOverlay, FullAppPayload, HeadphoneEntry, TargetCurve } from '../types';
import { RangeSlider } from './RangeSlider';

interface AutoEqPanelProps {
  headphones: HeadphoneEntry[];
  targets: TargetCurve[];
  currentOverlay: AutoEqOverlay | null;
  onPreviewOverlay: (overlay: AutoEqOverlay | null) => void;
  onApplyAutoEqResult: (payload: FullAppPayload, overlay: AutoEqOverlay) => void;
  onNotify: (msg: string) => void;
}

export const AutoEqPanel: React.FC<AutoEqPanelProps> = ({
  headphones,
  targets,
  currentOverlay,
  onPreviewOverlay,
  onApplyAutoEqResult,
  onNotify,
}) => {
  const [query, setQuery] = useState('');
  const [selectedHpId, setSelectedHpId] = useState<string>(headphones[0]?.id ?? 'sennheiser_hd600');
  const [sourceMode, setSourceMode] = useState<'library' | 'custom'>('library');
  const [customFrText, setCustomFrText] = useState('');

  const [targetId, setTargetId] = useState<string>('harman_oe_2018');
  const [numBands, setNumBands] = useState<number>(10);
  const [maxGain, setMaxGain] = useState<number>(9.0);
  const [bassBoost, setBassBoost] = useState<number>(0.0);
  const [trebleTilt, setTrebleTilt] = useState<number>(0.0);
  const [smoothOct, setSmoothOct] = useState<number>(0.16);
  const [busy, setBusy] = useState(false);

  const filteredHeadphones = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return headphones;
    return headphones.filter(
      (h) =>
        h.name.toLowerCase().includes(q) ||
        h.brand.toLowerCase().includes(q) ||
        h.type.toLowerCase().includes(q) ||
        h.notes.toLowerCase().includes(q)
    );
  }, [headphones, query]);

  const selectedHp = headphones.find((h) => h.id === selectedHpId) ?? headphones[0];
  const selectedTarget = targets.find((t) => t.id === targetId) ?? targets[0];

  const handleSelectHp = (hp: HeadphoneEntry) => {
    setSelectedHpId(hp.id);
    setSourceMode('library');
    setTargetId(hp.default_target || 'harman_oe_2018');
    const tgt = targets.find((t) => t.id === (hp.default_target || 'harman_oe_2018'));
    onPreviewOverlay({
      freqs: hp.freqs,
      measured_db: hp.curve_db,
      target_db: tgt?.curve_db ?? [],
      compensated_db: [],
      headphone_name: hp.name,
    });
  };

  const handleLoadFrFile = async (file: File) => {
    const text = await file.text();
    setCustomFrText(text);
    setSourceMode('custom');
    try {
      const parsed = await api.parseFrText(text);
      onPreviewOverlay({
        freqs: parsed.freqs,
        measured_db: parsed.curve_db,
        target_db: selectedTarget?.curve_db ?? [],
        compensated_db: [],
        headphone_name: file.name,
      });
      onNotify(`已成功解析自定义频响文件：${file.name}`);
    } catch (err: any) {
      onNotify(`解析失败：${err.message}`);
    }
  };

  const handleRunAutoEq = async () => {
    setBusy(true);
    try {
      const res = await api.optimizeAutoEq({
        headphone_id: sourceMode === 'library' ? selectedHpId : null,
        custom_fr_text: sourceMode === 'custom' ? customFrText : null,
        target_id: targetId,
        num_bands: numBands,
        max_gain_db: maxGain,
        bass_boost_db: bassBoost,
        treble_tilt_db: trebleTilt,
        smooth_oct: smoothOct,
        apply_to_active: true,
      });
      const overlay: AutoEqOverlay = {
        freqs: res.freqs,
        measured_db: res.measured_db,
        target_db: res.target_db,
        compensated_db: res.compensated_db,
        headphone_name: res.headphone_name,
        rmse_before_db: res.rmse_before_db,
        rmse_after_db: res.rmse_after_db,
      };
      if (res.applied_state) {
        onApplyAutoEqResult(res.applied_state, overlay);
      } else {
        onPreviewOverlay(overlay);
      }
      onNotify(
        `AutoEQ 拟合完成！误差 RMSE: ${res.rmse_before_db} dB → ${res.rmse_after_db} dB（已自动应用至当前槽位）`
      );
    } catch (err: any) {
      onNotify(`AutoEQ 计算失败：${err.message}`);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div style={{ display: 'grid', gridTemplateColumns: 'minmax(280px, 1.05fr) minmax(300px, 1fr)', gap: 10, height: '100%' }}>
      {/* Left: Headphone Library & Squiglink FR Import */}
      <div className="card" style={{ display: 'flex', flexDirection: 'column', gap: 8, minHeight: 0 }}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
          <div className="segmented" role="tablist">
            <button
              type="button"
              className={sourceMode === 'library' ? 'active' : ''}
              onClick={() => setSourceMode('library')}
            >
              内置耳机频响库 ({headphones.length})
            </button>
            <button
              type="button"
              className={sourceMode === 'custom' ? 'active' : ''}
              onClick={() => setSourceMode('custom')}
            >
              导入 Squiglink / AutoEQ 数据
            </button>
          </div>
        </div>

        {sourceMode === 'library' ? (
          <>
            <div style={{ position: 'relative' }}>
              <Search
                size={13}
                style={{ position: 'absolute', left: 9, top: '50%', transform: 'translateY(-50%)', color: 'var(--text-muted)' }}
              />
              <input
                type="search"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="搜索耳机/耳塞型号（如 HD 600、HD 800S、DT 1990、Sundara、Blessing 3）..."
                style={{ width: '100%', paddingLeft: 28 }}
              />
            </div>

            <div className="scroller" style={{ overflowY: 'auto', flex: 1, display: 'grid', gap: 5, alignContent: 'start' }}>
              {filteredHeadphones.map((hp) => {
                const active = hp.id === selectedHpId;
                return (
                  <button
                    key={hp.id}
                    type="button"
                    onClick={() => handleSelectHp(hp)}
                    style={{
                      textAlign: 'left',
                      padding: '8px 10px',
                      borderRadius: 7,
                      border: `1px solid ${active ? 'var(--border-gold)' : 'var(--border-subtle)'}`,
                      background: active ? 'var(--accent-gold-dim)' : 'var(--bg-input)',
                      cursor: 'pointer',
                      display: 'grid',
                      gap: 2,
                    }}
                  >
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6 }}>
                      <span style={{ fontWeight: 700, color: active ? 'var(--accent-gold)' : 'var(--text-primary)' }}>
                        {hp.name}
                      </span>
                      <span className="badge" style={{ fontSize: 10 }}>
                        {hp.type}
                      </span>
                    </div>
                    <span style={{ fontSize: 11, color: 'var(--text-secondary)' }}>{hp.notes}</span>
                  </button>
                );
              })}
            </div>
          </>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8, flex: 1, minHeight: 0 }}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
              <span style={{ fontSize: 11.5, color: 'var(--text-secondary)' }}>
                支持 Squiglink、Crinacle、Oratory1990、REW 导出的 <code className="mono">.txt / .csv</code> 频响曲线：
              </span>
              <label className="btn btn-sm btn-cyan" style={{ cursor: 'pointer' }}>
                <FileUp size={12} />
                选择 FR 文件
                <input
                  type="file"
                  accept=".txt,.csv,.frd"
                  style={{ display: 'none' }}
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (f) handleLoadFrFile(f);
                  }}
                />
              </label>
            </div>
            <textarea
              value={customFrText}
              onChange={(e) => setCustomFrText(e.target.value)}
              placeholder={`直接粘贴 Squiglink / REW 频响数据（每行：频率 声压dB），例如：\n20.0 91.4\n50.0 94.8\n100.0 95.1\n1000.0 95.0\n3000.0 103.5\n8000.0 98.2`}
              style={{ flex: 1, minHeight: 120 }}
            />
          </div>
        )}
      </div>

      {/* Right: Target Curve, Preference Tilt & Mathematical PEQ Optimizer */}
      <div className="card" style={{ display: 'flex', flexDirection: 'column', gap: 10, justifyContent: 'space-between' }}>
        <div style={{ display: 'grid', gap: 9 }}>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
            <span style={{ fontWeight: 700, display: 'inline-flex', alignItems: 'center', gap: 6 }}>
              <Sparkles size={14} color="var(--accent-cyan)" />
              目标曲线与个人口味微调
            </span>
            {currentOverlay?.rmse_after_db !== undefined && (
              <span className="badge badge-emerald mono">
                RMSE: {currentOverlay.rmse_before_db} → {currentOverlay.rmse_after_db} dB
              </span>
            )}
          </div>

          <div className="field-row">
            <div className="field-label">
              <span>声学目标曲线 Target Curve</span>
              <span className="badge badge-cyan">{selectedTarget?.category}</span>
            </div>
            <select
              aria-label="选择目标曲线"
              value={targetId}
              onChange={(e) => {
                const tid = e.target.value;
                setTargetId(tid);
                const tgt = targets.find((t) => t.id === tid);
                if (selectedHp && sourceMode === 'library' && tgt) {
                  onPreviewOverlay({
                    freqs: selectedHp.freqs,
                    measured_db: selectedHp.curve_db,
                    target_db: tgt.curve_db,
                    compensated_db: [],
                    headphone_name: selectedHp.name,
                  });
                }
              }}
            >
              {targets.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name}
                </option>
              ))}
            </select>
            <span style={{ fontSize: 11, color: 'var(--text-muted)' }}>{selectedTarget?.description}</span>
          </div>

          <div className="grid-2">
            <div className="field-row">
              <div className="field-label">
                <span>低频偏好 Bass Shelf</span>
                <span className="mono" style={{ color: 'var(--accent-gold)' }}>
                  {bassBoost >= 0 ? '+' : ''}
                  {bassBoost.toFixed(1)} dB
                </span>
              </div>
              <RangeSlider
                label="低频偏好调节"
                min={-6}
                max={8}
                step={0.5}
                value={bassBoost}
                onChange={setBassBoost}
              />
            </div>

            <div className="field-row">
              <div className="field-label">
                <span>高频倾斜 Treble Tilt</span>
                <span className="mono" style={{ color: 'var(--accent-cyan)' }}>
                  {trebleTilt >= 0 ? '+' : ''}
                  {trebleTilt.toFixed(1)} dB
                </span>
              </div>
              <RangeSlider
                label="高频明暗倾斜"
                className="slider-cyan"
                min={-6}
                max={6}
                step={0.5}
                value={trebleTilt}
                onChange={setTrebleTilt}
              />
            </div>
          </div>

          <div className="grid-3">
            <div className="field-row">
              <div className="field-label">
                <span>拟合频段数</span>
                <span className="mono">{numBands} 段</span>
              </div>
              <RangeSlider label="拟合频段数" min={5} max={15} step={1} value={numBands} onChange={setNumBands} />
            </div>

            <div className="field-row">
              <div className="field-label">
                <span>最大单段增益</span>
                <span className="mono">±{maxGain.toFixed(0)} dB</span>
              </div>
              <RangeSlider label="最大单段增益" min={3} max={15} step={1} value={maxGain} onChange={setMaxGain} />
            </div>

            <div className="field-row">
              <div className="field-label">
                <span>频响平滑度</span>
                <span className="mono">{smoothOct === 0 ? '无' : `1/${Math.round(1 / smoothOct)} Oct`}</span>
              </div>
              <RangeSlider
                label="频响平滑度"
                min={0.05}
                max={0.33}
                step={0.02}
                value={smoothOct}
                onChange={setSmoothOct}
              />
            </div>
          </div>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
          <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>
            <span style={{ color: 'var(--accent-violet)' }}>虚线紫</span>=耳机原频响 ·{' '}
            <span style={{ color: 'var(--accent-cyan)' }}>虚线青</span>=目标曲线 ·{' '}
            <span style={{ color: 'var(--accent-emerald)' }}>实线绿</span>=校正后预测频响
          </div>
          <button
            type="button"
            className="btn btn-gold"
            style={{ height: 34, padding: '0 16px' }}
            disabled={busy}
            onClick={handleRunAutoEq}
          >
            <Wand2 size={14} />
            {busy ? '正在数学求解 PEQ...' : '一键数学拟合 AutoEQ'}
          </button>
        </div>
      </div>
    </div>
  );
};

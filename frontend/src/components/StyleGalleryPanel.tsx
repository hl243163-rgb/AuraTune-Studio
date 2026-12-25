import React, { useMemo, useState } from 'react';
import { Flame, Headphones, Plus, Search, Sparkles, Trash2 } from 'lucide-react';
import type { DspProfile, PeqConfig, SavedPreset } from '../types';

interface StyleGalleryPanelProps {
  presets: SavedPreset[];
  activeSlot: 'A' | 'B';
  activeProfile: DspProfile;
  onApplyToSlot: (preset: SavedPreset, slot: 'A' | 'B') => void;
  onSaveCurrentAsStyle: (name: string, category: string, description: string) => void;
  onDeletePreset: (id: string) => void;
}

const FILTER_GROUPS = [
  { id: 'all', label: '全部' },
  { id: 'pure', label: '纯净无胆' },
  { id: 'vocal', label: '人声 / ACG', match: ['流行', '女声', 'ACG', '男声', '民谣', '爵士'] },
  { id: 'energy', label: '电音 / 摇滚', match: ['电音', 'Hip-Hop', '摇滚', '金属', 'Live'] },
  { id: 'stage', label: '声场 / 器乐', match: ['古典', '原声', '器乐', '轻音乐', '复古', 'Lo-Fi'] },
  { id: 'game', label: 'FPS / 影院', match: ['FPS', '电影', '3A'] },
  { id: 'ref', label: '监听 / 护耳', match: ['监听', '原味', '深夜', '护耳'] },
];

const SPARK_FREQS = Array.from({ length: 42 }, (_, i) =>
  Math.pow(10, Math.log10(20) + (i / 41) * (Math.log10(20000) - Math.log10(20)))
);

/** Compute a fast, accurate 20Hz-20kHz visual EQ silhouette SVG path for a preset card. */
function buildMiniEqPath(peq: PeqConfig): { line: string; area: string } {
  const W = 200;
  const H = 34;
  const MID = H / 2;
  const RANGE_DB = 7.5;

  const pts = SPARK_FREQS.map((f, idx) => {
    let db = 0;
    if (peq.enabled) {
      for (const b of peq.bands) {
        if (!b.enabled) continue;
        const fc = Math.max(10, b.freq);
        const q = Math.max(0.25, b.q);
        const ratio = f / fc;
        if (b.filter_type === 'PK') {
          const x = q * (ratio - 1 / ratio);
          db += b.gain / Math.sqrt(1 + x * x);
        } else if (b.filter_type === 'LSQ') {
          db += b.gain / (1 + Math.pow(ratio, 2.2 * Math.max(0.55, q)));
        } else if (b.filter_type === 'HSQ') {
          db += b.gain / (1 + Math.pow(1 / ratio, 2.2 * Math.max(0.55, q)));
        } else if (b.filter_type === 'NO') {
          const x = q * (ratio - 1 / ratio);
          db -= 9 / (1 + x * x);
        } else if (b.filter_type === 'LPQ') {
          db -= 6 * Math.log2(1 + ratio * ratio);
        } else if (b.filter_type === 'HPQ') {
          db -= 6 * Math.log2(1 + 1 / (ratio * ratio));
        }
      }
    }
    const clamped = Math.max(-RANGE_DB, Math.min(RANGE_DB, db));
    const x = (idx / (SPARK_FREQS.length - 1)) * W;
    const y = MID - (clamped / RANGE_DB) * (MID - 3.5);
    return [x, y] as const;
  });

  const line = pts.map(([x, y], i) => `${i === 0 ? 'M' : 'L'}${x.toFixed(1)},${y.toFixed(1)}`).join(' ');
  const area = `M0,${MID} ${pts.map(([x, y]) => `L${x.toFixed(1)},${y.toFixed(1)}`).join(' ')} L${W},${MID} Z`;
  return { line, area };
}

export const StyleGalleryPanel: React.FC<StyleGalleryPanelProps> = ({
  presets,
  activeSlot,
  activeProfile,
  onApplyToSlot,
  onSaveCurrentAsStyle,
  onDeletePreset,
}) => {
  const [group, setGroup] = useState('all');
  const [query, setQuery] = useState('');
  const [creating, setCreating] = useState(false);
  const [newName, setNewName] = useState('');
  const [newCat, setNewCat] = useState('自定义风格');
  const [newDesc, setNewDesc] = useState('');

  const otherSlot: 'A' | 'B' = activeSlot === 'A' ? 'B' : 'A';
  const pureCount = useMemo(() => presets.filter((p) => !p.profile.tube.enabled).length, [presets]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    const grp = FILTER_GROUPS.find((g) => g.id === group);
    return presets.filter((p) => {
      if (group === 'pure' && p.profile.tube.enabled) return false;
      const cat = p.category || p.profile.category || '';
      const desc = p.description || p.profile.description || '';
      if (grp && grp.match && !grp.match.some((kw) => cat.includes(kw) || p.name.includes(kw))) {
        return false;
      }
      if (!q) return true;
      return (
        p.name.toLowerCase().includes(q) ||
        cat.toLowerCase().includes(q) ||
        desc.toLowerCase().includes(q)
      );
    });
  }, [presets, group, query]);

  const curvesById = useMemo(() => {
    const map: Record<string, { line: string; area: string }> = {};
    for (const p of presets) {
      map[p.id] = buildMiniEqPath(p.profile.peq);
    }
    return map;
  }, [presets]);

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 10, height: '100%', minWidth: 0 }}>
      {/* Clean Filter & Search Toolbar */}
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap', minWidth: 0 }}>
        <div className="segmented" role="tablist" aria-label="风格分类筛选">
          {FILTER_GROUPS.map((g) => (
            <button
              key={g.id}
              type="button"
              className={group === g.id ? 'active' : ''}
              onClick={() => setGroup(g.id)}
            >
              {g.id === 'pure' ? `${g.label} (${pureCount})` : g.label}
            </button>
          ))}
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
          <div style={{ position: 'relative' }}>
            <Search
              size={12}
              style={{ position: 'absolute', left: 9, top: '50%', transform: 'translateY(-50%)', color: 'var(--text-muted)' }}
            />
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="搜索风格..."
              style={{ width: 144, paddingLeft: 26, height: 28 }}
            />
          </div>
          <button
            type="button"
            className="btn btn-sm btn-gold"
            onClick={() => {
              setNewName(activeProfile.name || '我的专属调音');
              setCreating((v) => !v);
            }}
          >
            <Plus size={12} />
            存为新风格
          </button>
        </div>
      </div>

      {/* Inline Save-as-Style Drawer */}
      {creating && (
        <form
          className="card"
          style={{ display: 'grid', gridTemplateColumns: '1.2fr 0.9fr 1.8fr auto auto', gap: 8, padding: 9, alignItems: 'center' }}
          onSubmit={(e) => {
            e.preventDefault();
            if (!newName.trim()) return;
            onSaveCurrentAsStyle(newName.trim(), newCat.trim() || '自定义风格', newDesc.trim());
            setCreating(false);
            setNewDesc('');
          }}
        >
          <input
            type="text"
            value={newName}
            onChange={(e) => setNewName(e.target.value)}
            placeholder="风格名称（如：我的爵士人声）"
            required
          />
          <input
            type="text"
            value={newCat}
            onChange={(e) => setNewCat(e.target.value)}
            placeholder="分类标签（如：流行 / 人声）"
          />
          <input
            type="text"
            value={newDesc}
            onChange={(e) => setNewDesc(e.target.value)}
            placeholder="一句话听感描述（可选）"
          />
          <button type="submit" className="btn btn-sm btn-gold">
            保存
          </button>
          <button type="button" className="btn btn-sm btn-ghost" onClick={() => setCreating(false)}>
            取消
          </button>
        </form>
      )}

      {/* Gallery Grid with Live Mini-EQ Frequency Curves */}
      <div
        className="scroller"
        style={{
          overflowY: 'auto',
          overflowX: 'hidden',
          flex: 1,
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fill, minmax(226px, 1fr))',
          gap: 9,
          alignContent: 'start',
          paddingRight: 2,
          minWidth: 0,
        }}
      >
        {filtered.map((preset) => {
          const prof = preset.profile;
          const isCurrent = activeProfile.name === preset.name;
          const cat = preset.category || prof.category || 'Hi-Fi';
          const desc = preset.description || prof.description || '点击立即无爆音切换至当前槽位';
          const curve = curvesById[preset.id];

          return (
            <div
              key={preset.id}
              className={`style-card ${isCurrent ? 'active' : ''}`}
              onClick={() => onApplyToSlot(preset, activeSlot)}
              role="button"
              tabIndex={0}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  onApplyToSlot(preset, activeSlot);
                }
              }}
            >
              {/* Title + Quiet Acoustic Character Pill */}
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6 }}>
                <span
                  style={{
                    fontWeight: 650,
                    fontSize: 12.5,
                    color: isCurrent ? 'var(--accent-gold-bright)' : 'var(--text-primary)',
                    overflow: 'hidden',
                    textOverflow: 'ellipsis',
                    whiteSpace: 'nowrap',
                  }}
                >
                  {preset.name}
                </span>
                <span
                  className={`badge ${isCurrent ? 'badge-gold' : ''}`}
                  style={{ flexShrink: 0, fontSize: 10, padding: '1px 6px' }}
                >
                  {cat.split('/')[0].trim()}
                </span>
              </div>

              {/* Live Mini-EQ Acoustic Silhouette */}
              <svg
                viewBox="0 0 200 34"
                aria-hidden="true"
                style={{
                  width: '100%',
                  height: 32,
                  borderRadius: 6,
                  background: 'var(--bg-input)',
                  border: '1px solid var(--border-hairline)',
                }}
              >
                <line x1="0" y1="17" x2="200" y2="17" stroke="var(--border-subtle)" strokeDasharray="2 3" />
                {curve && (
                  <>
                    <path
                      d={curve.area}
                      fill={isCurrent ? 'var(--accent-gold-dim)' : 'var(--border-hairline)'}
                    />
                    <path
                      d={curve.line}
                      fill="none"
                      stroke={isCurrent ? 'var(--accent-gold-bright)' : 'var(--text-muted)'}
                      strokeWidth={isCurrent ? '1.8' : '1.35'}
                      strokeLinejoin="round"
                    />
                  </>
                )}
              </svg>

              {/* Concise Listening Note */}
              <p
                style={{
                  margin: 0,
                  fontSize: 11,
                  color: 'var(--text-secondary)',
                  lineHeight: 1.45,
                  display: '-webkit-box',
                  WebkitLineClamp: 2,
                  WebkitBoxOrient: 'vertical',
                  overflow: 'hidden',
                }}
              >
                {desc}
              </p>

              {/* Quiet Footer: Signature Traits + Hover Actions */}
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginTop: 'auto', paddingTop: 2 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 10.5, color: 'var(--text-muted)' }}>
                  {prof.tube.enabled ? (
                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 3, color: 'var(--accent-amber)' }}>
                      <Flame size={10} />
                      暖胆
                    </span>
                  ) : (
                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 3, color: 'var(--accent-emerald)' }}>
                      <Sparkles size={10} />
                      纯净无胆
                    </span>
                  )}
                  {prof.crossfeed.enabled && (
                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 3, color: 'var(--accent-cyan)' }}>
                      <Headphones size={10} />
                      BS2B
                    </span>
                  )}
                </div>

                <div className="style-hover-actions" style={{ display: 'flex', gap: 4 }}>
                  <button
                    type="button"
                    className="btn btn-sm btn-ghost"
                    style={{ minHeight: 22, padding: '0 6px', fontSize: 10.5 }}
                    title={`载入到 Slot ${otherSlot} 以便与当前槽位 A/B 对比`}
                    onClick={(e) => {
                      e.stopPropagation();
                      onApplyToSlot(preset, otherSlot);
                    }}
                  >
                    载入 {otherSlot}
                  </button>
                  <button
                    type="button"
                    className="btn btn-sm btn-ghost"
                    style={{ minHeight: 22, padding: '0 5px' }}
                    aria-label={`删除风格 ${preset.name}`}
                    title="删除此预设"
                    onClick={(e) => {
                      e.stopPropagation();
                      onDeletePreset(preset.id);
                    }}
                  >
                    <Trash2 size={11} />
                  </button>
                </div>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
};

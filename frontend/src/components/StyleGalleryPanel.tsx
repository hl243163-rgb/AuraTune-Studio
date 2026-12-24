import React, { useMemo, useState } from 'react';
import { Flame, Headphones, Palette, Plus, Search, Trash2 } from 'lucide-react';
import type { DspProfile, SavedPreset } from '../types';

interface StyleGalleryPanelProps {
  presets: SavedPreset[];
  activeSlot: 'A' | 'B';
  activeProfile: DspProfile;
  onApplyToSlot: (preset: SavedPreset, slot: 'A' | 'B') => void;
  onSaveCurrentAsStyle: (name: string, category: string, description: string) => void;
  onDeletePreset: (id: string) => void;
}

const FILTER_GROUPS = [
  { id: 'all', label: '全部风格' },
  { id: 'vocal', label: '人声 / 流行 / ACG', match: ['流行', '女声', 'ACG', '男声', '民谣', '爵士'] },
  { id: 'energy', label: '电音 / 摇滚 / 低音', match: ['电音', 'Hip-Hop', '摇滚', '金属', 'Live'] },
  { id: 'stage', label: '声场 / 古典 / 复古', match: ['古典', '原声', '器乐', '轻音乐', '复古', 'Lo-Fi'] },
  { id: 'game', label: 'FPS / 影院', match: ['FPS', '电影', '3A'] },
  { id: 'ref', label: '监听 / 护耳', match: ['监听', '原味', '深夜', '护耳'] },
];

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

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    const grp = FILTER_GROUPS.find((g) => g.id === group);
    return presets.filter((p) => {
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

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 9, height: '100%' }}>
      {/* Filter & Search Bar */}
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
        <div className="segmented" role="tablist" aria-label="风格分类筛选">
          {FILTER_GROUPS.map((g) => (
            <button
              key={g.id}
              type="button"
              className={group === g.id ? 'active' : ''}
              onClick={() => setGroup(g.id)}
            >
              {g.label}
            </button>
          ))}
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
          <div style={{ position: 'relative' }}>
            <Search
              size={12}
              style={{ position: 'absolute', left: 8, top: '50%', transform: 'translateY(-50%)', color: 'var(--text-muted)' }}
            />
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="搜索风格..."
              style={{ width: 145, paddingLeft: 24, height: 28 }}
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
            placeholder="标签（如：流行 / 人声）"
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
          <button type="button" className="btn btn-sm" onClick={() => setCreating(false)}>
            取消
          </button>
        </form>
      )}

      {/* Style Preset Card Grid */}
      <div
        className="scroller"
        style={{
          overflowY: 'auto',
          flex: 1,
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fill, minmax(265px, 1fr))',
          gap: 8,
          alignContent: 'start',
          paddingRight: 2,
        }}
      >
        {filtered.map((preset) => {
          const prof = preset.profile;
          const isCurrent = activeProfile.name === preset.name;
          const cat = preset.category || prof.category || 'Hi-Fi 风格';
          const desc = preset.description || prof.description || '点击立即无爆音切换至当前槽位';
          const activeBands = prof.peq.bands.filter((b) => b.enabled).length;

          return (
            <div
              key={preset.id}
              onClick={() => onApplyToSlot(preset, activeSlot)}
              role="button"
              tabIndex={0}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  onApplyToSlot(preset, activeSlot);
                }
              }}
              style={{
                padding: '10px 11px',
                borderRadius: 8,
                border: `1px solid ${isCurrent ? 'var(--border-gold)' : 'var(--border-subtle)'}`,
                background: isCurrent
                  ? 'linear-gradient(135deg, rgba(245,184,81,0.16), rgba(56,217,245,0.06))'
                  : 'var(--bg-card)',
                cursor: 'pointer',
                display: 'flex',
                flexDirection: 'column',
                gap: 6,
                transition: 'border-color 0.14s ease, background-color 0.14s ease',
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6 }}>
                <span
                  style={{
                    fontWeight: 700,
                    fontSize: 12.5,
                    color: isCurrent ? 'var(--accent-gold)' : 'var(--text-primary)',
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: 5,
                  }}
                >
                  <Palette size={12} color={isCurrent ? '#f5b851' : '#98a4b8'} />
                  {preset.name}
                </span>
                <span className={`badge ${isCurrent ? 'badge-gold' : ''}`} style={{ flexShrink: 0, fontSize: 10 }}>
                  {cat}
                </span>
              </div>

              <p style={{ margin: 0, fontSize: 11.2, color: 'var(--text-secondary)', lineHeight: 1.45 }}>
                {desc}
              </p>

              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginTop: 'auto', paddingTop: 2 }}>
                <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap' }}>
                  <span className="badge mono" style={{ fontSize: 9.8 }}>
                    PEQ {activeBands}段
                  </span>
                  {prof.tube.enabled && (
                    <span className="badge" style={{ fontSize: 9.8, color: '#fb923c', borderColor: 'rgba(249,115,22,0.4)' }}>
                      <Flame size={9} />
                      胆味
                    </span>
                  )}
                  {prof.crossfeed.enabled && (
                    <span className="badge badge-cyan" style={{ fontSize: 9.8 }}>
                      <Headphones size={9} />
                      BS2B
                    </span>
                  )}
                  {prof.spatial.stereo_width > 1.03 && (
                    <span className="badge badge-emerald mono" style={{ fontSize: 9.8 }}>
                      声场 {Math.round(prof.spatial.stereo_width * 100)}%
                    </span>
                  )}
                </div>

                <div style={{ display: 'flex', gap: 4 }}>
                  <button
                    type="button"
                    className="btn btn-sm"
                    style={{ height: 22, padding: '0 6px', fontSize: 10.5 }}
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
                    className="btn btn-sm"
                    style={{ height: 22, padding: '0 5px' }}
                    aria-label={`删除风格 ${preset.name}`}
                    title="删除此预设"
                    onClick={(e) => {
                      e.stopPropagation();
                      onDeletePreset(preset.id);
                    }}
                  >
                    <Trash2 size={10} />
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

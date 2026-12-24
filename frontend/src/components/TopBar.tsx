import React, { useState } from 'react';
import {
  Copy,
  Download,
  Globe,
  Headphones,
  Play,
  Power,
  Save,
  Settings,
  Square,
  Trash2,
} from 'lucide-react';
import type { AbxStatus, AudioStatus, DspMasterState, EqApoStatus, SavedPreset } from '../types';
import type { SettingsSection } from './SettingsModal';

interface TopBarProps {
  state: DspMasterState;
  audio: AudioStatus;
  eqApo: EqApoStatus;
  abx: AbxStatus;
  presets: SavedPreset[];
  onToggleBypass: () => void;
  onSwitchSlot: (slot: 'A' | 'B') => void;
  onCopySlot: (src: 'A' | 'B', dst: 'A' | 'B') => void;
  onToggleAudioEngine: () => void;
  onQuickGlobalLoopback: () => void;
  onOpenSettings: (section: SettingsSection) => void;
  onLoadPreset: (preset: SavedPreset) => void;
  onSavePreset: (name: string) => void;
  onDeletePreset: (id: string) => void;
}

export const TopBar: React.FC<TopBarProps> = ({
  state,
  audio,
  eqApo,
  abx,
  presets,
  onToggleBypass,
  onSwitchSlot,
  onCopySlot,
  onToggleAudioEngine,
  onQuickGlobalLoopback,
  onOpenSettings,
  onLoadPreset,
  onSavePreset,
  onDeletePreset,
}) => {
  const [selectedPresetId, setSelectedPresetId] = useState('');
  const [savingName, setSavingName] = useState('');
  const [showSaveInput, setShowSaveInput] = useState(false);

  const activeProfile = state.active_slot === 'A' ? state.slot_a : state.slot_b;
  const srKhz = (audio.actual_sample_rate / 1000).toFixed(audio.actual_sample_rate % 1000 === 0 ? 0 : 1);
  const shortDev = audio.output_device_name
    ? audio.output_device_name.replace(/\s*\([^)]*\)\s*$/g, '').slice(0, 26)
    : '未启动输出设备';

  return (
    <header className="topbar">
      {/* Brand + Audio Engine Quick Pill */}
      <div className="brand-group">
        <div className="brand-mark" aria-hidden="true">
          <Headphones size={17} strokeWidth={2.2} />
        </div>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 1 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            <span className="brand-title">AURATUNE STUDIO</span>
            <span className="badge badge-gold mono" style={{ fontSize: 9.5, padding: '1px 5px' }}>
              64-BIT DSP
            </span>
          </div>
          <span className="brand-sub">HI-FI HEADPHONE ACOUSTIC WORKSTATION</span>
        </div>

        <button
          type="button"
          className="status-pill"
          style={{ marginLeft: 8 }}
          onClick={() => onOpenSettings('audio')}
          title="点击打开设置中心：切换耳机、调节硬件音量或配置全电脑调音"
        >
          <span className={`status-dot ${audio.running ? 'live' : 'warn'}`} />
          <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
            {audio.running
              ? `${shortDev} · ${srKhz}kHz ${audio.actual_exclusive ? 'EXCL' : 'WASAPI'}`
              : `引擎待机 · ${shortDev}`}
          </span>
          {audio.running && (
            <span className="mono" style={{ color: 'var(--accent-emerald)', fontSize: 10.5 }}>
              {audio.latency_ms}ms
            </span>
          )}
        </button>

        <button
          type="button"
          className={`btn btn-sm ${audio.running ? 'btn-active-emerald' : 'btn-gold'}`}
          onClick={onToggleAudioEngine}
          title={audio.running ? '停止音频流' : '启动音频输出引擎'}
        >
          {audio.running ? <Square size={12} /> : <Play size={12} />}
          {audio.running ? '停止' : '启动引擎'}
        </button>

        <button
          type="button"
          className={`btn btn-sm ${audio.running && audio.mode === 'loopback' ? 'btn-cyan' : ''}`}
          onClick={onQuickGlobalLoopback}
          title="免安装第三方驱动，使用 Windows 原生 WASAPI Loopback 实时调音全电脑所有软件"
        >
          <Globe size={12} />
          {audio.running && audio.mode === 'loopback' ? '全局免驱中' : '全局免驱'}
        </button>
      </div>

      {/* Center: Master Bypass & A/B Compare */}
      <div className="topbar-center">
        <button
          type="button"
          className={`btn ${state.bypass ? 'btn-danger' : 'btn-active-gold'}`}
          onClick={onToggleBypass}
          title="主开关：一键直通对比原声与调音效果"
        >
          <Power size={13} />
          {state.bypass ? '已直通 BYPASS' : 'DSP 生效中'}
        </button>

        <div className="segmented" role="group" aria-label="A/B 槽位对比切换">
          <button
            type="button"
            className={state.active_slot === 'A' ? 'active' : ''}
            onClick={() => onSwitchSlot('A')}
          >
            Slot A
          </button>
          <button
            type="button"
            className={state.active_slot === 'B' ? 'active' : ''}
            onClick={() => onSwitchSlot('B')}
          >
            Slot B
          </button>
        </div>

        <button
          type="button"
          className="btn btn-sm"
          onClick={() => onCopySlot(state.active_slot, state.active_slot === 'A' ? 'B' : 'A')}
          title={`将当前槽位 ${state.active_slot} 完整复制到 ${state.active_slot === 'A' ? 'B' : 'A'} 以便细微对比`}
        >
          <Copy size={12} />
          {state.active_slot}→{state.active_slot === 'A' ? 'B' : 'A'}
        </button>

        {abx.active && (
          <span className="badge badge-cyan mono">
            ABX 盲测中 · {abx.correct_trials}/{abx.total_trials}
          </span>
        )}
      </div>

      {/* Right: Preset Library, APO Sync & Export */}
      <div className="topbar-right">
        {!showSaveInput ? (
          <>
            <select
              aria-label="加载已保存调音预设"
              value={selectedPresetId}
              style={{ maxWidth: 152, whiteSpace: 'nowrap' }}
              onChange={(e) => {
                const val = e.target.value;
                setSelectedPresetId(val);
                const found = presets.find((p) => p.id === val);
                if (found) onLoadPreset(found);
              }}
            >
              <option value="">预设库 ({presets.length})</option>
              {presets.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
            {selectedPresetId && (
              <button
                type="button"
                className="btn btn-sm"
                title="删除当前选中的用户预设"
                onClick={() => {
                  onDeletePreset(selectedPresetId);
                  setSelectedPresetId('');
                }}
              >
                <Trash2 size={12} />
              </button>
            )}
            <button
              type="button"
              className="btn btn-sm"
              onClick={() => {
                setSavingName(activeProfile.headphone_model || activeProfile.name || '我的调音');
                setShowSaveInput(true);
              }}
              title="将当前槽位调音保存为本地预设"
            >
              <Save size={12} />
              保存
            </button>
          </>
        ) : (
          <form
            style={{ display: 'flex', alignItems: 'center', gap: 5 }}
            onSubmit={(e) => {
              e.preventDefault();
              if (savingName.trim()) {
                onSavePreset(savingName.trim());
                setShowSaveInput(false);
              }
            }}
          >
            <input
              type="text"
              value={savingName}
              onChange={(e) => setSavingName(e.target.value)}
              placeholder="输入预设名称..."
              style={{ width: 145 }}
              autoFocus
            />
            <button type="submit" className="btn btn-sm btn-gold">
              确定
            </button>
            <button type="button" className="btn btn-sm" onClick={() => setShowSaveInput(false)}>
              取消
            </button>
          </form>
        )}

        <button
          type="button"
          className={`btn btn-sm ${audio.routing.eq_apo_auto_sync ? 'btn-active-emerald' : ''}`}
          onClick={() => onOpenSettings('export')}
          title="Equalizer APO 联动与导入导出"
        >
          <span className={`led ${eqApo.installed && audio.routing.eq_apo_auto_sync ? 'on-emerald' : ''}`} />
          APO
        </button>

        <button
          type="button"
          className="btn btn-sm btn-cyan"
          onClick={() => onOpenSettings('export')}
          title="导出 APO / Wavelet / 小尾巴 JSON"
        >
          <Download size={12} />
          导出
        </button>

        <button
          type="button"
          className="btn btn-sm btn-active-gold"
          onClick={() => onOpenSettings('audio')}
          title="打开设置中心（连接、音量、音质保护、界面偏好）"
        >
          <Settings size={13} />
          设置
        </button>
      </div>
    </header>
  );
};

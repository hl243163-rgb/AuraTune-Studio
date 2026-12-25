import React, { useState } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  Copy,
  Download,
  Globe,
  Palette,
  PanelLeft,
  PanelRight,
  Play,
  Power,
  Save,
  Settings,
  Square,
} from 'lucide-react';
import type { AbxStatus, AudioStatus, DspMasterState, EqApoStatus, SavedPreset, UiThemeId } from '../types';
import type { SettingsSection } from './SettingsModal';

interface TopBarProps {
  state: DspMasterState;
  audio: AudioStatus;
  eqApo: EqApoStatus;
  abx: AbxStatus;
  presets: SavedPreset[];
  theme: UiThemeId;
  sidebarOpen: boolean;
  sidebarSide: 'left' | 'right';
  onToggleSidebar: () => void;
  onStepPreset: (delta: -1 | 1) => void;
  onOpenStyleDrawer: () => void;
  onCycleTheme: () => void;
  onToggleBypass: () => void;
  onSwitchSlot: (slot: 'A' | 'B') => void;
  onCopySlot: (src: 'A' | 'B', dst: 'A' | 'B') => void;
  onToggleAudioEngine: () => void;
  onQuickGlobalLoopback: () => void;
  onOpenSettings: (section: SettingsSection) => void;
  onSavePreset: (name: string) => void;
}

export const TopBar: React.FC<TopBarProps> = ({
  state,
  audio,
  eqApo,
  abx,
  presets,
  theme,
  sidebarOpen,
  sidebarSide,
  onToggleSidebar,
  onStepPreset,
  onOpenStyleDrawer,
  onCycleTheme,
  onToggleBypass,
  onSwitchSlot,
  onCopySlot,
  onToggleAudioEngine,
  onQuickGlobalLoopback,
  onOpenSettings,
  onSavePreset,
}) => {
  const [savingName, setSavingName] = useState('');
  const [showSaveInput, setShowSaveInput] = useState(false);

  const activeProfile = state.active_slot === 'A' ? state.slot_a : state.slot_b;
  const srKhz = (audio.actual_sample_rate / 1000).toFixed(audio.actual_sample_rate % 1000 === 0 ? 0 : 1);
  const shortDev = audio.output_device_name
    ? audio.output_device_name.replace(/^扬声器\s*\(|\)$/g, '').slice(0, 18)
    : '未连接耳机';
  const apoDirectActive = Boolean(eqApo.installed && eqApo.include_hooked && audio.routing.eq_apo_auto_sync);
  const apoTargetLabel =
    audio.routing.eq_apo_device_selector && audio.routing.eq_apo_device_selector.toLowerCase() !== 'all'
      ? audio.routing.eq_apo_device_selector.slice(0, 18)
      : '全部设备';

  return (
    <header className="topbar">
      {/* Left: Optional Left Sidebar Toggle + Brand + < Preset Stepper > */}
      <div className="brand-group">
        {sidebarSide === 'left' && (
          <button
            type="button"
            className={`btn btn-sm btn-ghost ${sidebarOpen ? 'topbar-rail-on' : ''}`}
            style={{ padding: '0 6px' }}
            onClick={onToggleSidebar}
            title={sidebarOpen ? '收起左侧控台，进入 100% 纯享大画布' : '展开左侧控台：硬件音量与风格速选'}
            aria-label={sidebarOpen ? '收起左侧控台' : '展开左侧控台'}
          >
            <PanelLeft size={14} />
          </button>
        )}

        <div className="brand-mark" aria-hidden="true">
          <img src="/cresteq-icon.png" alt="" className="brand-icon-img" width={26} height={26} />
        </div>
        <span className="brand-title">CrestEQ</span>
        <span className="brand-divider" aria-hidden="true" />

        {/* Pro-Q 4 Inspired < Preset Stepper > Pill */}
        <div className="preset-stepper" role="group" aria-label="快捷切换调音风格">
          <button
            type="button"
            className="stepper-arrow"
            disabled={presets.length === 0}
            onClick={() => onStepPreset(-1)}
            title="切换上一套风格"
            aria-label="上一套风格"
          >
            <ChevronLeft size={13} />
          </button>
          <button
            type="button"
            className="stepper-label"
            onClick={onOpenStyleDrawer}
            title="点击展开完整 18 套曲线风格画廊"
          >
            {activeProfile.name}
          </button>
          <button
            type="button"
            className="stepper-arrow"
            disabled={presets.length === 0}
            onClick={() => onStepPreset(1)}
            title="切换下一套风格"
            aria-label="下一套风格"
          >
            <ChevronRight size={13} />
          </button>
        </div>
      </div>

      {/* Center: Tactile Bypass + Sculpted A/B Compare Hub */}
      <div className="topbar-center">
        <button
          type="button"
          className={`btn btn-sm ${state.bypass ? 'btn-danger' : 'btn-active-gold'}`}
          onClick={onToggleBypass}
          title="总开关：一键切换「DSP 生效」与「原声对比」"
        >
          <Power size={12} />
          {state.bypass ? '原声对比' : 'DSP 生效'}
        </button>

        <div className="segmented" role="group" aria-label="A/B 槽位对比切换">
          <button
            type="button"
            className={state.active_slot === 'A' ? 'active' : ''}
            onClick={() => onSwitchSlot('A')}
          >
            A
          </button>
          <button
            type="button"
            className={state.active_slot === 'B' ? 'active' : ''}
            onClick={() => onSwitchSlot('B')}
          >
            B
          </button>
        </div>

        <button
          type="button"
          className="btn btn-sm btn-ghost"
          onClick={() => onCopySlot(state.active_slot, state.active_slot === 'A' ? 'B' : 'A')}
          title={`复制 Slot ${state.active_slot} 到 Slot ${state.active_slot === 'A' ? 'B' : 'A'} 以便对比微调`}
        >
          <Copy size={12} />
          <span className="mono" style={{ fontSize: 10.5 }}>
            {state.active_slot}→{state.active_slot === 'A' ? 'B' : 'A'}
          </span>
        </button>

        {abx.active && (
          <span className="badge badge-cyan mono">
            ABX {abx.correct_trials}/{abx.total_trials}
          </span>
        )}
      </div>

      {/* Right: Quiet Engine Status + Save / Palette / Export / Settings */}
      <div className="topbar-right">
        {!showSaveInput ? (
          <>
            <button
              type="button"
              className="status-pill"
              onClick={() => onOpenSettings('audio')}
              title="点击管理音频输出、硬件音量与 Equalizer APO 0ms 直驱"
            >
              <span className={`status-dot ${apoDirectActive || audio.running ? 'live' : 'warn'}`} />
              <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', color: 'var(--text-primary)', fontWeight: 500 }}>
                {apoDirectActive ? apoTargetLabel : shortDev}
              </span>
              <span className="mono" style={{ color: apoDirectActive || audio.running ? 'var(--accent-emerald)' : 'var(--text-muted)', fontSize: 10, flexShrink: 0 }}>
                {apoDirectActive ? 'APO 0ms' : audio.running ? `${srKhz}k` : '待机'}
              </span>
            </button>

            {!apoDirectActive && (
              <>
                <button
                  type="button"
                  className="btn btn-sm btn-ghost"
                  style={{ padding: '0 6px' }}
                  onClick={onToggleAudioEngine}
                  title={audio.running ? '暂停本地音频流' : '启动本地音频引擎'}
                  aria-label={audio.running ? '暂停本地音频流' : '启动本地音频引擎'}
                >
                  {audio.running ? <Square size={11} /> : <Play size={11} />}
                </button>
                <button
                  type="button"
                  className={`btn btn-sm ${audio.running && audio.mode === 'loopback' ? 'btn-cyan' : 'btn-ghost'}`}
                  style={{ padding: '0 7px' }}
                  onClick={onQuickGlobalLoopback}
                  title="切换全电脑免驱 Loopback 调音"
                >
                  <Globe size={12} />
                </button>
              </>
            )}

            <button
              type="button"
              className="btn btn-sm btn-ghost"
              style={{ padding: '0 7px' }}
              onClick={() => {
                setSavingName(activeProfile.name || '我的调音');
                setShowSaveInput(true);
              }}
              title="将当前调音保存为新风格"
              aria-label="保存当前调音"
            >
              <Save size={13} />
            </button>

            <button
              type="button"
              className="btn btn-sm btn-ghost"
              style={{ padding: '0 7px' }}
              onClick={onCycleTheme}
              title={`一键切换配色主题（当前：${theme === 'titanium' ? '钛银冰蓝' : theme === 'mono' ? '极简黑白' : theme === 'violet' ? '深空靛紫' : '陶瓷浅色'}）`}
              aria-label="切换配色主题"
            >
              <Palette size={13} />
            </button>

            <button
              type="button"
              className="btn btn-sm btn-ghost"
              style={{ padding: '0 7px' }}
              onClick={() => onOpenSettings('export')}
              title="导入或导出 Equalizer APO / Wavelet / 小尾巴配置"
              aria-label="导入导出配置"
            >
              <Download size={13} />
            </button>

            <button
              type="button"
              className="btn btn-sm btn-ghost"
              style={{ padding: '0 7px' }}
              onClick={() => onOpenSettings('audio')}
              title="打开设置中心"
              aria-label="打开设置中心"
            >
              <Settings size={13} />
            </button>

            {sidebarSide === 'right' && (
              <button
                type="button"
                className={`btn btn-sm btn-ghost ${sidebarOpen ? 'topbar-rail-on' : ''}`}
                style={{ padding: '0 6px' }}
                onClick={onToggleSidebar}
                title={sidebarOpen ? '收起右侧控台，进入 100% 纯享大画布' : '展开右侧控台：硬件音量与风格速选'}
                aria-label={sidebarOpen ? '收起右侧控台' : '展开右侧控台'}
              >
                <PanelRight size={14} />
              </button>
            )}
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
              style={{ width: 148 }}
              autoFocus
            />
            <button type="submit" className="btn btn-sm btn-gold">
              保存
            </button>
            <button type="button" className="btn btn-sm btn-ghost" onClick={() => setShowSaveInput(false)}>
              取消
            </button>
          </form>
        )}
      </div>
    </header>
  );
};

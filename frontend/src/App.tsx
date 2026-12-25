import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  AudioWaveform,
  ChevronDown,
  Disc3,
  Flame,
  Palette,
  SlidersHorizontal,
  Sparkles,
  X,
} from 'lucide-react';
import { api, createTelemetrySocket } from './api';
import { AuditionPanel } from './components/AuditionPanel';
import { AutoEqPanel } from './components/AutoEqPanel';
import { BandStrip } from './components/BandStrip';
import { EnhancementsPanel } from './components/EnhancementsPanel';
import { FirPanel } from './components/FirPanel';
import { FlushMeterRail } from './components/FlushMeterRail';
import { LeftControlRail } from './components/LeftControlRail';
import { PeqCanvas } from './components/PeqCanvas';
import { SettingsModal, type SettingsSection } from './components/SettingsModal';
import { StyleGalleryPanel } from './components/StyleGalleryPanel';
import { TopBar } from './components/TopBar';
import type {
  AutoEqOverlay,
  DspMasterState,
  DspProfile,
  EndpointVolume,
  FullAppPayload,
  HeadphoneEntry,
  PeqBand,
  SavedPreset,
  TargetCurve,
  TelemetryFrame,
  UiPreferences,
} from './types';

const DEFAULT_UI_PREFS: UiPreferences = {
  theme: 'titanium',
  sidebarOpen: true,
  sidebarSide: 'left',
  showRta: true,
  showPhase: false,
  showBandFill: true,
  hideSilenceHint: false,
};

function loadUiPrefs(): UiPreferences {
  try {
    const raw = localStorage.getItem('cresteq_ui_prefs') || localStorage.getItem('auratune_ui_prefs');
    if (raw) return { ...DEFAULT_UI_PREFS, ...JSON.parse(raw) };
  } catch {
    /* ignore */
  }
  return DEFAULT_UI_PREFS;
}

type DeckTab = 'styles' | 'peq' | 'autoeq' | 'enhance' | 'fir' | 'audition';

const DRAWER_TITLES: Record<DeckTab, string> = {
  styles: '调音风格画廊',
  peq: '参量均衡精调',
  autoeq: '耳机频响库 & AutoEQ',
  enhance: '声场 & 胆味增强',
  fir: 'FIR 分段卷积 & 导出',
  audition: '无损试音室 · 扫频 & ABX',
};

export default function App() {
  const [payload, setPayload] = useState<FullAppPayload | null>(null);
  const [selectedBandId, setSelectedBandId] = useState<string | null>(null);
  const [activeDrawer, setActiveDrawer] = useState<DeckTab | null>(null);
  const [headphones, setHeadphones] = useState<HeadphoneEntry[]>([]);
  const [targets, setTargets] = useState<TargetCurve[]>([]);
  const [presets, setPresets] = useState<SavedPreset[]>([]);
  const [volumes, setVolumes] = useState<EndpointVolume[]>([]);
  const [autoEqOverlay, setAutoEqOverlay] = useState<AutoEqOverlay | null>(null);
  const [modalOpen, setModalOpen] = useState(false);
  const [modalSection, setModalSection] = useState<SettingsSection>('audio');
  const [toast, setToast] = useState<string | null>(null);
  const [hasHeardSignal, setHasHeardSignal] = useState(false);
  const [hintDismissed, setHintDismissed] = useState(false);
  const [uiPrefs, setUiPrefs] = useState<UiPreferences>(loadUiPrefs);

  // Sync active theme token attribute to document root
  useEffect(() => {
    document.documentElement.dataset.theme = uiPrefs.theme || 'titanium';
  }, [uiPrefs.theme]);

  const updateUiPrefs = useCallback((patch: Partial<UiPreferences>) => {
    setUiPrefs((prev) => {
      const next = { ...prev, ...patch };
      try {
        localStorage.setItem('cresteq_ui_prefs', JSON.stringify(next));
      } catch {
        /* ignore */
      }
      return next;
    });
  }, []);

  const telemetryRef = useRef<TelemetryFrame | null>(null);
  const telemetryListenersRef = useRef<Set<(frame: TelemetryFrame) => void>>(new Set());
  const lastStateRevRef = useRef<number | null>(null);
  const wsRef = useRef<WebSocket | null>(null);
  const lufsSpanRef = useRef<HTMLSpanElement>(null);
  const headroomSpanRef = useRef<HTMLSpanElement>(null);
  const heardSignalRef = useRef(false);
  const syncTimerRef = useRef<number | null>(null);
  const toastTimerRef = useRef<number | null>(null);

  const subscribeTelemetry = useCallback((cb: (frame: TelemetryFrame) => void) => {
    telemetryListenersRef.current.add(cb);
    if (telemetryRef.current) cb(telemetryRef.current);
    return () => {
      telemetryListenersRef.current.delete(cb);
    };
  }, []);

  const notify = useCallback((msg: string) => {
    setToast(msg);
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => setToast(null), 3200);
  }, []);

  const refreshVolumes = useCallback(() => {
    api.getEndpointVolumes().then(setVolumes).catch(() => {});
  }, []);

  // Initial bootstrap: state + AutoEQ catalog + saved presets + Windows hardware volumes
  useEffect(() => {
    Promise.all([api.getState(), api.getAutoEqCatalog(), api.listPresets(), api.getEndpointVolumes().catch(() => [])])
      .then(([st, cat, prs, vols]) => {
        setPayload(st);
        setHeadphones(cat.headphones);
        setTargets(cat.targets);
        setPresets(prs);
        setVolumes(vols);
      })
      .catch((err) => notify(`连接音频引擎失败：${err.message}`));
  }, [notify]);

  // Real-time Visibility-Aware Telemetry WebSocket (0 root React re-renders, pauses FFT/UI when hidden)
  useEffect(() => {
    let ws: WebSocket | null = null;
    let alive = true;
    let lastFooterUpdate = 0;

    const getVisible = () => !document.hidden && (window as any).__cresteqVisible !== false;

    const pushVisibilityToBackend = (visible: boolean) => {
      const sock = wsRef.current;
      if (sock && sock.readyState === WebSocket.OPEN) {
        try {
          sock.send(JSON.stringify({ visible }));
        } catch {
          /* ignore */
        }
      }
      window.dispatchEvent(new CustomEvent('cresteq:visibility', { detail: visible }));
      if (visible) {
        api.getState().then(setPayload).catch(() => {});
        refreshVolumes();
      }
    };

    (window as any).__cresteqVisible = !document.hidden;
    (window as any).__cresteqSetVisible = (visible: boolean) => {
      (window as any).__cresteqVisible = Boolean(visible);
      pushVisibilityToBackend(getVisible());
    };

    const onVisibilityChange = () => {
      pushVisibilityToBackend(getVisible());
    };
    document.addEventListener('visibilitychange', onVisibilityChange);

    const connect = () => {
      if (!alive) return;
      ws = createTelemetrySocket((frame: any) => {
        if (typeof frame.state_rev === 'number') {
          if (lastStateRevRef.current === null) {
            lastStateRevRef.current = frame.state_rev;
          } else if (frame.state_rev > lastStateRevRef.current) {
            lastStateRevRef.current = frame.state_rev;
            api.getState().then(setPayload).catch(() => {});
            refreshVolumes();
            if (frame.desktop_event) notify(frame.desktop_event);
          }
        }
        if (frame.heartbeat || !frame.meters) return;

        telemetryRef.current = frame as TelemetryFrame;

        if (!heardSignalRef.current && (frame.meters.rms_l_db > -52 || frame.meters.rms_r_db > -52)) {
          heardSignalRef.current = true;
          setHasHeardSignal(true);
        }

        if (!getVisible()) return;

        // Fan out directly to Canvas & Meter ref subscribers (zero App root re-render!)
        telemetryListenersRef.current.forEach((cb) => cb(frame as TelemetryFrame));

        // Update bottom LUFS & Headroom text nodes directly at ~4 Hz (skip identical text writes)
        const now = performance.now();
        if (now - lastFooterUpdate >= 250) {
          lastFooterUpdate = now;
          const lufsVal = frame.meters.lufs ?? -70;
          const hrVal = frame.meters.headroom_db ?? 60;
          const lufsTxt = `LUFS ${lufsVal > -68 ? lufsVal.toFixed(1) : '—'}`;
          const hrTxt = `余量 ${hrVal >= 59 ? '>59' : hrVal.toFixed(1)}dB`;
          const hrCol = hrVal < 1 ? 'var(--accent-crimson)' : 'var(--accent-emerald)';
          if (lufsSpanRef.current && lufsSpanRef.current.textContent !== lufsTxt) {
            lufsSpanRef.current.textContent = lufsTxt;
          }
          if (headroomSpanRef.current) {
            if (headroomSpanRef.current.textContent !== hrTxt) headroomSpanRef.current.textContent = hrTxt;
            if (headroomSpanRef.current.style.color !== hrCol) headroomSpanRef.current.style.color = hrCol;
          }
        }
      });
      wsRef.current = ws;
      ws.onopen = () => {
        try {
          ws?.send(JSON.stringify({ visible: getVisible() }));
        } catch {
          /* ignore */
        }
      };
      ws.onclose = () => {
        if (wsRef.current === ws) wsRef.current = null;
        if (alive) window.setTimeout(connect, 1200);
      };
    };
    connect();
    return () => {
      alive = false;
      document.removeEventListener('visibilitychange', onVisibilityChange);
      delete (window as any).__cresteqSetVisible;
      ws?.close();
    };
  }, [notify, refreshVolumes]);

  // Push updated master DSP state to backend (throttled when dragging, immediate on commit)
  const pushMasterState = useCallback(
    (nextState: DspMasterState, commit = true) => {
      setPayload((prev) => (prev ? { ...prev, state: nextState } : prev));
      const send = () => {
        api
          .putState(nextState)
          .then((fresh) => setPayload(fresh))
          .catch((err) => notify(`DSP 更新失败：${err.message}`));
      };
      if (syncTimerRef.current) {
        window.clearTimeout(syncTimerRef.current);
        syncTimerRef.current = null;
      }
      if (commit) {
        send();
      } else {
        syncTimerRef.current = window.setTimeout(send, 32);
      }
    },
    [notify]
  );

  const updateActiveProfile = useCallback(
    (mutator: (prof: DspProfile) => DspProfile, commit = true) => {
      if (!payload) return;
      const st = payload.state;
      const key = st.active_slot === 'A' ? 'slot_a' : 'slot_b';
      const nextState: DspMasterState = {
        ...st,
        [key]: mutator(st[key]),
      };
      pushMasterState(nextState, commit);
    },
    [payload, pushMasterState]
  );

  const handleSetEndpointVolume = useCallback(async (epId: string, pct?: number, muted?: boolean) => {
    setVolumes((prev) =>
      prev.map((v) =>
        v.id === epId
          ? {
              ...v,
              volume_pct: pct !== undefined ? pct : v.volume_pct,
              muted: muted !== undefined ? muted : v.muted,
            }
          : v
      )
    );
    try {
      const fresh = await api.setEndpointVolume(epId, pct, muted);
      setVolumes(fresh);
    } catch {
      /* ignore transient */
    }
  }, []);

  const handleCloseSettings = useCallback(() => {
    setModalOpen(false);
    refreshVolumes();
  }, [refreshVolumes]);

  if (!payload) {
    return (
      <div
        style={{
          height: '100%',
          display: 'grid',
          placeItems: 'center',
          background: 'var(--bg-chassis)',
          color: 'var(--accent-gold)',
          fontFamily: 'var(--font-mono)',
        }}
      >
        正在初始化 CrestEQ 64-Bit Hi-Fi DSP 引擎...
      </div>
    );
  }

  const { state, peq_response, tube_telemetry, ir_summary, abx, audio, eq_apo } = payload;
  const activeProfile = state.active_slot === 'A' ? state.slot_a : state.slot_b;
  const sidebarOpen = uiPrefs.sidebarOpen !== false;
  const sidebarSide = uiPrefs.sidebarSide || 'left';

  const handleApplyPresetToSlot = (preset: SavedPreset, slot: 'A' | 'B') => {
    const key = slot === 'A' ? 'slot_a' : 'slot_b';
    const nextState: DspMasterState = { ...state, [key]: preset.profile };
    pushMasterState(nextState, true);
    if (slot === state.active_slot) {
      setSelectedBandId(null);
      notify(`已切换至「${preset.name}」`);
    } else {
      notify(`已将「${preset.name}」载入 Slot ${slot}，点顶部 A / B 即可无缝对比`);
    }
  };

  const handleStepPreset = (delta: -1 | 1) => {
    if (presets.length === 0) return;
    const curIdx = presets.findIndex((p) => p.name === activeProfile.name);
    const nextIdx = curIdx === -1 ? 0 : (curIdx + delta + presets.length) % presets.length;
    handleApplyPresetToSlot(presets[nextIdx], state.active_slot);
  };

  const handleToggleDrawer = (tab: DeckTab) => {
    setActiveDrawer((prev) => (prev === tab ? null : tab));
  };

  const handleUpdateBand = (id: string, patch: Partial<PeqBand>, commit = true) => {
    updateActiveProfile(
      (p) => ({
        ...p,
        peq: {
          ...p.peq,
          bands: p.peq.bands.map((b) => (b.id === id ? { ...b, ...patch } : b)),
        },
      }),
      commit
    );
  };

  const handleAddBandAt = (
    freq: number,
    gain: number,
    filterType: PeqBand['filter_type'] = 'PK',
    q = 1.6
  ) => {
    if (activeProfile.peq.bands.length >= 31) {
      notify('已达到最大 31 段参量均衡上限');
      return;
    }
    const newId = `b_${Date.now().toString(36)}`;
    const newBand: PeqBand = {
      id: newId,
      enabled: true,
      filter_type: filterType,
      freq: Math.min(20000, Math.max(20, Math.round(freq * 10) / 10)),
      gain: Math.min(18, Math.max(-18, Math.round(gain * 10) / 10)),
      q,
      solo: false,
    };
    updateActiveProfile(
      (p) => ({
        ...p,
        peq: {
          ...p.peq,
          enabled: true,
          bands: [...p.peq.bands, newBand].sort((a, b) => a.freq - b.freq),
        },
      }),
      true
    );
    setSelectedBandId(newId);
  };

  const handleDeleteBand = (id: string) => {
    if (activeProfile.peq.bands.length <= 1) return;
    const remaining = activeProfile.peq.bands.filter((b) => b.id !== id);
    updateActiveProfile((p) => ({ ...p, peq: { ...p.peq, bands: remaining } }), true);
    if (selectedBandId === id) setSelectedBandId(null);
  };

  const handleResetFlat = () => {
    updateActiveProfile(
      (p) => ({
        ...p,
        peq: {
          ...p.peq,
          bands: p.peq.bands.map((b) => ({ ...b, gain: 0, solo: false, enabled: true })),
        },
      }),
      true
    );
    notify('全部 PEQ 频段已归零平直');
  };

  return (
    <div className="app-shell">
      <TopBar
        state={state}
        audio={audio}
        eqApo={eq_apo}
        abx={abx}
        presets={presets}
        theme={uiPrefs.theme}
        sidebarOpen={sidebarOpen}
        sidebarSide={sidebarSide}
        onToggleSidebar={() => updateUiPrefs({ sidebarOpen: !sidebarOpen })}
        onStepPreset={handleStepPreset}
        onOpenStyleDrawer={() => handleToggleDrawer('styles')}
        onCycleTheme={() => {
          const order: Array<UiPreferences['theme']> = ['titanium', 'mono', 'violet', 'ceramic'];
          const names: Record<UiPreferences['theme'], string> = {
            titanium: '冷冽钛银 · 冰川蓝',
            mono: '极简纯黑白灰',
            violet: '深空靛蓝微紫',
            ceramic: '清晨陶瓷浅色',
          };
          const next = order[(order.indexOf(uiPrefs.theme) + 1) % order.length];
          updateUiPrefs({ theme: next });
          notify(`已切换界面主题：${names[next]}`);
        }}
        onToggleBypass={() => pushMasterState({ ...state, bypass: !state.bypass }, true)}
        onSwitchSlot={(slot) => {
          pushMasterState({ ...state, active_slot: slot }, true);
          setSelectedBandId(null);
        }}
        onCopySlot={async (src, dst) => {
          const res = await api.copySlot(src, dst);
          setPayload((prev) => (prev ? { ...prev, ...res } : prev));
          notify(`已将 Slot ${src} 完整复制到 Slot ${dst}`);
        }}
        onToggleAudioEngine={async () => {
          const st = audio.running ? await api.stopAudio() : await api.startAudio();
          setPayload((prev) => (prev ? { ...prev, audio: st } : prev));
          if (st.last_error) notify(st.last_error);
          else notify(st.running ? `音频引擎已启动：${st.output_device_name}` : '音频引擎已停止');
        }}
        onQuickGlobalLoopback={async () => {
          if (audio.running && audio.mode === 'loopback') {
            const st = await api.updateRouting({ ...audio.routing, mode: 'player' });
            setPayload((prev) => (prev ? { ...prev, audio: st } : prev));
            notify('已切换回独立试音模式');
          } else {
            const st = await api.quickGlobalLoopback();
            setPayload((prev) => (prev ? { ...prev, audio: st } : prev));
            if (st.last_error) notify(st.last_error);
            else notify(`免驱全局调音已启动：请将 Windows 系统输出切到「${st.loopback_device_name}」`);
          }
        }}
        onOpenSettings={(sec) => {
          setModalSection(sec);
          setModalOpen(true);
        }}
        onSavePreset={async (name) => {
          await api.savePreset(name, activeProfile);
          setPresets(await api.listPresets());
          notify(`已保存预设「${name}」`);
        }}
      />

      {/* Full-Bleed A+C Stage: Wall-to-Wall Acoustic Canvas + Flush 38px Meter + Collapsible Right/Left Control Rail */}
      <main className={`studio-stage ${sidebarSide === 'right' ? 'rail-right' : 'rail-left'}`}>
        {sidebarOpen && sidebarSide === 'left' && (
          <LeftControlRail
            audio={audio}
            eqApo={eq_apo}
            volumes={volumes}
            presets={presets}
            activeSlot={state.active_slot}
            activeProfile={activeProfile}
            effectivePreampDb={peq_response.effective_preamp_db}
            outputGainDb={state.output_gain_db}
            limiter={activeProfile.limiter}
            onSetEndpointVolume={handleSetEndpointVolume}
            onApplyToSlot={handleApplyPresetToSlot}
            onChangeOutputGain={(db, commit) => pushMasterState({ ...state, output_gain_db: db }, commit)}
            onUpdateLimiter={(patch, commit) =>
              updateActiveProfile((p) => ({ ...p, limiter: { ...p.limiter, ...patch } }), commit)
            }
            onOpenAudioSettings={() => {
              setModalSection('audio');
              setModalOpen(true);
            }}
            onOpenFullGallery={() => setActiveDrawer('styles')}
          />
        )}

        <div className="stage-right">
          {/* Primary Edge-to-Edge Acoustic Canvas + Flush Stereo Meter */}
          <div className="stage-canvas-row">
            <div style={{ position: 'relative', flex: 1, minWidth: 0, minHeight: 0, height: '100%' }}>
              <PeqCanvas
                peq={activeProfile.peq}
                response={peq_response}
                selectedBandId={selectedBandId}
                telemetryRef={telemetryRef}
                subscribeTelemetry={subscribeTelemetry}
                autoEqOverlay={autoEqOverlay}
                bypass={state.bypass}
                uiPrefs={uiPrefs}
                onUpdateUiPrefs={updateUiPrefs}
                onSelectBand={setSelectedBandId}
                onUpdateBand={handleUpdateBand}
                onAddBandAt={handleAddBandAt}
                onDeleteBand={handleDeleteBand}
              />

              {audio.running &&
                !(eq_apo.installed && eq_apo.include_hooked && audio.routing.eq_apo_auto_sync) &&
                !hasHeardSignal &&
                !hintDismissed &&
                !uiPrefs.hideSilenceHint &&
                !audio.capture_active && (
                  <div
                    style={{
                      position: 'absolute',
                      left: 52,
                      right: 48,
                      bottom: 30,
                      padding: '6px 10px',
                      borderRadius: 8,
                      background: 'color-mix(in oklab, var(--bg-panel) 94%, transparent)',
                      border: '1px solid var(--border-gold)',
                      backdropFilter: 'blur(10px)',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: 8,
                      fontSize: 11.5,
                      color: 'var(--text-primary)',
                      pointerEvents: 'auto',
                    }}
                  >
                    <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                      {audio.mode === 'loopback' ? (
                        <>
                          <strong style={{ color: 'var(--accent-cyan)' }}>免驱全局待命：</strong>
                          右下角小喇叭切到 <strong style={{ color: 'var(--accent-gold-bright)' }}>{audio.loopback_device_name || 'Steam Streaming Speakers'}</strong>
                          （音量 100%）→ 直出 {audio.output_device_name}
                        </>
                      ) : (
                        <>
                          <strong style={{ color: 'var(--accent-gold-bright)' }}>独立试音模式：</strong>
                          点顶部免驱图标接管全电脑声音，或在下方「试音室」播放音乐。
                        </>
                      )}
                    </span>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 5, flexShrink: 0 }}>
                      <button
                        type="button"
                        className="btn btn-sm btn-cyan"
                        style={{ minHeight: 24 }}
                        onClick={() => api.openWindowsSoundSettings()}
                      >
                        声音设置
                      </button>
                      <button
                        type="button"
                        className="btn btn-sm btn-ghost"
                        style={{ minHeight: 24, padding: '0 6px' }}
                        aria-label="关闭引导提示"
                        onClick={() => setHintDismissed(true)}
                      >
                        <X size={12} />
                      </button>
                    </div>
                  </div>
                )}
            </div>

            <FlushMeterRail subscribeTelemetry={subscribeTelemetry} onResetPeaks={() => api.resetMeters()} />
          </div>

          {/* Expandable Pro Module Drawer (Closed by Default for Full-Height Acoustic Stage!) */}
          {activeDrawer && (
            <section className="pro-drawer" aria-label={DRAWER_TITLES[activeDrawer]}>
              <div className="pro-drawer-head">
                <span style={{ fontWeight: 700, fontSize: 12.5, color: 'var(--text-primary)' }}>
                  {DRAWER_TITLES[activeDrawer]}
                </span>
                <button
                  type="button"
                  className="btn btn-sm btn-ghost"
                  style={{ minHeight: 22, padding: '0 7px', fontSize: 11 }}
                  onClick={() => setActiveDrawer(null)}
                >
                  <ChevronDown size={13} />
                  收起返回大画布
                </button>
              </div>

              <div className="pro-drawer-body scroller">
                {activeDrawer === 'styles' && (
                  <StyleGalleryPanel
                    presets={presets}
                    activeSlot={state.active_slot}
                    activeProfile={activeProfile}
                    onApplyToSlot={handleApplyPresetToSlot}
                    onSaveCurrentAsStyle={async (name, category, description) => {
                      const enriched: DspProfile = { ...activeProfile, name, category, description };
                      await api.savePreset(name, enriched);
                      setPresets(await api.listPresets());
                      notify(`已将当前调音保存为新风格「${name}」`);
                    }}
                    onDeletePreset={async (id) => {
                      await api.deletePreset(id);
                      setPresets(await api.listPresets());
                      notify('已删除该风格预设');
                    }}
                  />
                )}

                {activeDrawer === 'peq' && (
                  <BandStrip
                    peq={activeProfile.peq}
                    response={peq_response}
                    selectedBandId={selectedBandId}
                    onSelectBand={setSelectedBandId}
                    onUpdatePeq={(patch, commit) =>
                      updateActiveProfile((p) => ({ ...p, peq: { ...p.peq, ...patch } }), commit)
                    }
                    onUpdateBand={handleUpdateBand}
                    onAddBand={() => handleAddBandAt(1000, 0, 'PK', 1.41)}
                    onDeleteBand={handleDeleteBand}
                    onResetFlat={handleResetFlat}
                    onOpenImportModal={() => {
                      setModalSection('export');
                      setModalOpen(true);
                    }}
                  />
                )}

                {activeDrawer === 'autoeq' && (
                  <AutoEqPanel
                    headphones={headphones}
                    targets={targets}
                    currentOverlay={autoEqOverlay}
                    onPreviewOverlay={setAutoEqOverlay}
                    onApplyAutoEqResult={(fresh, overlay) => {
                      setAutoEqOverlay(overlay);
                      setPayload((prev) => (prev ? { ...prev, ...fresh } : fresh));
                      setSelectedBandId(null);
                    }}
                    onNotify={notify}
                  />
                )}

                {activeDrawer === 'enhance' && (
                  <EnhancementsPanel
                    crossfeed={activeProfile.crossfeed}
                    tube={activeProfile.tube}
                    tubeTelemetry={tube_telemetry}
                    spatial={activeProfile.spatial}
                    onUpdateCrossfeed={(patch, commit) =>
                      updateActiveProfile((p) => ({ ...p, crossfeed: { ...p.crossfeed, ...patch } }), commit)
                    }
                    onUpdateTube={(patch, commit) =>
                      updateActiveProfile((p) => ({ ...p, tube: { ...p.tube, ...patch } }), commit)
                    }
                    onUpdateSpatial={(patch, commit) =>
                      updateActiveProfile((p) => ({ ...p, spatial: { ...p.spatial, ...patch } }), commit)
                    }
                  />
                )}

                {activeDrawer === 'fir' && (
                  <FirPanel
                    fir={activeProfile.fir}
                    irSummary={ir_summary}
                    sampleRate={audio.actual_sample_rate}
                    onUpdateFir={(patch, commit) =>
                      updateActiveProfile((p) => ({ ...p, fir: { ...p.fir, ...patch } }), commit)
                    }
                    onStateReplaced={(fresh) => setPayload((prev) => (prev ? { ...prev, ...fresh } : fresh))}
                    onNotify={notify}
                  />
                )}

                {activeDrawer === 'audition' && (
                  <AuditionPanel
                    audio={audio}
                    abx={abx}
                    subscribeTelemetry={subscribeTelemetry}
                    onAudioStatusChange={(st) => setPayload((prev) => (prev ? { ...prev, audio: st } : prev))}
                    onAbxChange={(nextAbx) => setPayload((prev) => (prev ? { ...prev, abx: nextAbx } : prev))}
                    onPinpointNotch={(freq) => {
                      handleAddBandAt(freq, -4.5, 'PK', 5.0);
                      notify(`已在 ${freq} Hz 处添加高精度 -4.5 dB (Q=5.0) 削峰滤波段`);
                    }}
                    onNotify={notify}
                  />
                )}
              </div>
            </section>
          )}
        </div>

        {sidebarOpen && sidebarSide === 'right' && (
          <LeftControlRail
            audio={audio}
            eqApo={eq_apo}
            volumes={volumes}
            presets={presets}
            activeSlot={state.active_slot}
            activeProfile={activeProfile}
            effectivePreampDb={peq_response.effective_preamp_db}
            outputGainDb={state.output_gain_db}
            limiter={activeProfile.limiter}
            onSetEndpointVolume={handleSetEndpointVolume}
            onApplyToSlot={handleApplyPresetToSlot}
            onChangeOutputGain={(db, commit) => pushMasterState({ ...state, output_gain_db: db }, commit)}
            onUpdateLimiter={(patch, commit) =>
              updateActiveProfile((p) => ({ ...p, limiter: { ...p.limiter, ...patch } }), commit)
            }
            onOpenAudioSettings={() => {
              setModalSection('audio');
              setModalOpen(true);
            }}
            onOpenFullGallery={() => setActiveDrawer('styles')}
          />
        )}
      </main>

      {/* Ultra-Slim 34px Bottom Studio Utility & Module Bar (Pro-Q 4 / SoundID Style) */}
      <footer className="bottom-utility-bar" aria-label="专业模块抽屉与声学遥测">
        <div className="deck-tab-list" role="tablist">
          <button
            type="button"
            role="tab"
            aria-selected={activeDrawer === 'styles'}
            className={`deck-tab ${activeDrawer === 'styles' ? 'active' : ''}`}
            onClick={() => handleToggleDrawer('styles')}
          >
            <Palette size={12} />
            风格画廊 ({presets.length})
          </button>

          <button
            type="button"
            role="tab"
            aria-selected={activeDrawer === 'peq'}
            className={`deck-tab ${activeDrawer === 'peq' ? 'active' : ''}`}
            onClick={() => handleToggleDrawer('peq')}
          >
            <span className={`led ${activeProfile.peq.enabled ? 'on-gold' : ''}`} />
            <SlidersHorizontal size={12} />
            参量均衡
          </button>

          <button
            type="button"
            role="tab"
            aria-selected={activeDrawer === 'autoeq'}
            className={`deck-tab ${activeDrawer === 'autoeq' ? 'active' : ''}`}
            onClick={() => handleToggleDrawer('autoeq')}
          >
            <span className={`led ${autoEqOverlay ? 'on-cyan' : ''}`} />
            <Sparkles size={12} />
            AutoEQ
          </button>

          <button
            type="button"
            role="tab"
            aria-selected={activeDrawer === 'enhance'}
            className={`deck-tab ${activeDrawer === 'enhance' ? 'active' : ''}`}
            onClick={() => handleToggleDrawer('enhance')}
          >
            <span
              className={`led ${
                activeProfile.crossfeed.enabled || activeProfile.tube.enabled ? 'on-gold' : ''
              }`}
            />
            <Flame size={12} />
            声场 & 胆味
          </button>

          <button
            type="button"
            role="tab"
            aria-selected={activeDrawer === 'fir'}
            className={`deck-tab ${activeDrawer === 'fir' ? 'active' : ''}`}
            onClick={() => handleToggleDrawer('fir')}
          >
            <span className={`led ${activeProfile.fir.enabled ? 'on-cyan' : ''}`} />
            <AudioWaveform size={12} />
            FIR 卷积
          </button>

          <button
            type="button"
            role="tab"
            aria-selected={activeDrawer === 'audition'}
            className={`deck-tab ${activeDrawer === 'audition' ? 'active' : ''}`}
            onClick={() => handleToggleDrawer('audition')}
          >
            <span
              className={`led ${
                audio.player.playing || audio.generator.enabled || abx.active ? 'on-emerald' : ''
              }`}
            />
            <Disc3 size={12} />
            试音室 & ABX
          </button>
        </div>

        <div className="bottom-telemetry mono">
          {activeProfile.headphone_model && (
            <span className="telemetry-hp" title={activeProfile.headphone_model}>
              {activeProfile.headphone_model}
            </span>
          )}
          <span ref={lufsSpanRef}>LUFS —</span>
          <span ref={headroomSpanRef} style={{ color: 'var(--accent-emerald)' }}>
            余量 &gt;59dB
          </span>
          <span style={{ color: 'var(--accent-gold-bright)' }}>
            Preamp {peq_response.effective_preamp_db > 0 ? '+' : ''}
            {peq_response.effective_preamp_db.toFixed(1)}dB
          </span>
          <span>{Math.round(audio.actual_sample_rate / 1000)}k · f64</span>
        </div>
      </footer>

      <SettingsModal
        open={modalOpen}
        initialSection={modalSection}
        audio={audio}
        eqApo={eq_apo}
        activeProfile={activeProfile}
        uiPrefs={uiPrefs}
        onClose={handleCloseSettings}
        onAudioUpdated={(st) => setPayload((prev) => (prev ? { ...prev, audio: st } : prev))}
        onEqApoUpdated={(st) => setPayload((prev) => (prev ? { ...prev, eq_apo: st } : prev))}
        onStateReplaced={(fresh) => setPayload((prev) => (prev ? { ...prev, ...fresh } : fresh))}
        onUpdatePeq={(patch, commit) =>
          updateActiveProfile((p) => ({ ...p, peq: { ...p.peq, ...patch } }), commit)
        }
        onUpdateLimiter={(patch, commit) =>
          updateActiveProfile((p) => ({ ...p, limiter: { ...p.limiter, ...patch } }), commit)
        }
        onUpdateUiPrefs={updateUiPrefs}
        onNotify={notify}
      />

      {toast && (
        <div className="toast" role="status" aria-live="polite">
          {toast}
        </div>
      )}
    </div>
  );
}

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { AudioWaveform, Disc3, Flame, Palette, SlidersHorizontal, Sparkles, X } from 'lucide-react';
import { api, createTelemetrySocket } from './api';
import { AuditionPanel } from './components/AuditionPanel';
import { AutoEqPanel } from './components/AutoEqPanel';
import { BandStrip } from './components/BandStrip';
import { EnhancementsPanel } from './components/EnhancementsPanel';
import { FirPanel } from './components/FirPanel';
import { PeqCanvas } from './components/PeqCanvas';
import { RightMeters } from './components/RightMeters';
import { SettingsModal, type SettingsSection } from './components/SettingsModal';
import { StyleGalleryPanel } from './components/StyleGalleryPanel';
import { TopBar } from './components/TopBar';
import type {
  AutoEqOverlay,
  DspMasterState,
  DspProfile,
  FullAppPayload,
  HeadphoneEntry,
  PeqBand,
  SavedPreset,
  TargetCurve,
  TelemetryFrame,
  UiPreferences,
} from './types';

const DEFAULT_UI_PREFS: UiPreferences = {
  showRta: true,
  showPhase: false,
  showBandFill: true,
  hideSilenceHint: false,
};

function loadUiPrefs(): UiPreferences {
  try {
    const raw = localStorage.getItem('auratune_ui_prefs');
    if (raw) return { ...DEFAULT_UI_PREFS, ...JSON.parse(raw) };
  } catch {
    /* ignore */
  }
  return DEFAULT_UI_PREFS;
}

type DeckTab = 'styles' | 'peq' | 'autoeq' | 'enhance' | 'fir' | 'audition';

export default function App() {
  const [payload, setPayload] = useState<FullAppPayload | null>(null);
  const [selectedBandId, setSelectedBandId] = useState<string | null>('b1');
  const [activeTab, setActiveTab] = useState<DeckTab>('styles');
  const [headphones, setHeadphones] = useState<HeadphoneEntry[]>([]);
  const [targets, setTargets] = useState<TargetCurve[]>([]);
  const [presets, setPresets] = useState<SavedPreset[]>([]);
  const [autoEqOverlay, setAutoEqOverlay] = useState<AutoEqOverlay | null>(null);
  const [modalOpen, setModalOpen] = useState(false);
  const [modalSection, setModalSection] = useState<SettingsSection>('audio');
  const [toast, setToast] = useState<string | null>(null);
  const [hasHeardSignal, setHasHeardSignal] = useState(false);
  const [hintDismissed, setHintDismissed] = useState(false);
  const [uiPrefs, setUiPrefs] = useState<UiPreferences>(loadUiPrefs);

  const updateUiPrefs = useCallback((patch: Partial<UiPreferences>) => {
    setUiPrefs((prev) => {
      const next = { ...prev, ...patch };
      try {
        localStorage.setItem('auratune_ui_prefs', JSON.stringify(next));
      } catch {
        /* ignore */
      }
      return next;
    });
  }, []);

  const telemetryRef = useRef<TelemetryFrame | null>(null);
  const [telemetryUi, setTelemetryUi] = useState<TelemetryFrame | null>(null);
  const syncTimerRef = useRef<number | null>(null);
  const toastTimerRef = useRef<number | null>(null);

  const notify = useCallback((msg: string) => {
    setToast(msg);
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => setToast(null), 3200);
  }, []);

  // Initial bootstrap: state + AutoEQ catalog + saved presets
  useEffect(() => {
    Promise.all([api.getState(), api.getAutoEqCatalog(), api.listPresets()])
      .then(([st, cat, prs]) => {
        setPayload(st);
        const prof = st.state.active_slot === 'A' ? st.state.slot_a : st.state.slot_b;
        setSelectedBandId(prof.peq.bands[0]?.id ?? null);
        setHeadphones(cat.headphones);
        setTargets(cat.targets);
        setPresets(prs);
      })
      .catch((err) => notify(`连接音频引擎失败：${err.message}`));
  }, [notify]);

  // Real-time 30Hz Telemetry WebSocket with auto-reconnect
  useEffect(() => {
    let ws: WebSocket | null = null;
    let alive = true;
    let lastUiUpdate = 0;

    const connect = () => {
      if (!alive) return;
      ws = createTelemetrySocket((frame: TelemetryFrame) => {
        telemetryRef.current = frame;
        const now = performance.now();
        // Update React meters at ~20Hz while Canvas reads ref directly at 60Hz
        if (now - lastUiUpdate > 50) {
          lastUiUpdate = now;
          setTelemetryUi(frame);
          if (frame.meters && (frame.meters.rms_l_db > -52 || frame.meters.rms_r_db > -52)) {
            setHasHeardSignal(true);
          }
        }
      });
      ws.onclose = () => {
        if (alive) window.setTimeout(connect, 1200);
      };
    };
    connect();
    return () => {
      alive = false;
      ws?.close();
    };
  }, []);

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
        正在初始化 AuraTune 64-Bit Hi-Fi DSP 引擎...
      </div>
    );
  }

  const { state, peq_response, tube_telemetry, ir_summary, abx, audio, eq_apo } = payload;
  const activeProfile = state.active_slot === 'A' ? state.slot_a : state.slot_b;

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
    if (selectedBandId === id) setSelectedBandId(remaining[0]?.id ?? null);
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
        onToggleBypass={() => pushMasterState({ ...state, bypass: !state.bypass }, true)}
        onSwitchSlot={(slot) => {
          pushMasterState({ ...state, active_slot: slot }, true);
          const prof = slot === 'A' ? state.slot_a : state.slot_b;
          setSelectedBandId(prof.peq.bands[0]?.id ?? null);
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
        onLoadPreset={(preset) => {
          updateActiveProfile(() => preset.profile, true);
          setSelectedBandId(preset.profile.peq.bands[0]?.id ?? null);
          notify(`已加载调音预设：${preset.name}`);
        }}
        onSavePreset={async (name) => {
          await api.savePreset(name, activeProfile);
          setPresets(await api.listPresets());
          notify(`已保存预设「${name}」`);
        }}
        onDeletePreset={async (id) => {
          await api.deletePreset(id);
          setPresets(await api.listPresets());
          notify('已删除预设');
        }}
      />

      <main className="workspace-grid">
        <div className="main-column">
          {/* Top Hero: 60fps Interactive PEQ Curve + RTA + Target Overlay + Smart Silent-Signal Guide */}
          <div style={{ position: 'relative', minHeight: 0, height: '100%' }}>
            <PeqCanvas
              peq={activeProfile.peq}
              response={peq_response}
              selectedBandId={selectedBandId}
              telemetryRef={telemetryRef}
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
              !hasHeardSignal &&
              !hintDismissed &&
              !uiPrefs.hideSilenceHint &&
              !audio.capture_active &&
              (telemetryUi?.meters.rms_l_db ?? -100) < -58 &&
              (telemetryUi?.meters.rms_r_db ?? -100) < -58 && (
                <div
                  style={{
                    position: 'absolute',
                    left: 52,
                    right: 48,
                    bottom: 30,
                    padding: '6px 10px',
                    borderRadius: 7,
                    background: 'rgba(13, 21, 34, 0.92)',
                    border: '1px solid rgba(56, 217, 245, 0.38)',
                    backdropFilter: 'blur(6px)',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: 8,
                    fontSize: 11.5,
                    color: '#dbeafe',
                    pointerEvents: 'auto',
                  }}
                >
                  <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                    {audio.mode === 'loopback' ? (
                      <>
                        <strong style={{ color: '#38d9f5' }}>免驱全局待命：</strong>
                        右下角小喇叭切到 <strong style={{ color: '#f5b851' }}>{audio.loopback_device_name || 'Steam Streaming Speakers'}</strong>
                        （音量 100%）→ 直出 {audio.output_device_name}
                      </>
                    ) : (
                      <>
                        <strong style={{ color: '#f5b851' }}>独立试音模式：</strong>
                        点顶部 <strong style={{ color: '#38d9f5' }}>全局免驱</strong> 接管全电脑声音，或在下方「试音室」播放音乐。
                      </>
                    )}
                  </span>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 5, flexShrink: 0 }}>
                    <button
                      type="button"
                      className="btn btn-sm btn-cyan"
                      style={{ height: 24 }}
                      onClick={() => api.openWindowsSoundSettings()}
                    >
                      声音设置
                    </button>
                    <button
                      type="button"
                      className="btn btn-sm"
                      style={{ height: 24, padding: '0 6px' }}
                      aria-label="关闭引导提示"
                      title="关闭提示"
                      onClick={() => setHintDismissed(true)}
                    >
                      <X size={12} />
                    </button>
                  </div>
                </div>
              )}
          </div>

          {/* Bottom Multi-Module Hi-Fi Tuning Deck */}
          <section className="panel deck-panel" aria-label="调音工作台模块">
            <div className="deck-tabs">
              <div className="deck-tab-list" role="tablist">
                <button
                  type="button"
                  role="tab"
                  aria-selected={activeTab === 'styles'}
                  className={`deck-tab ${activeTab === 'styles' ? 'active' : ''}`}
                  onClick={() => setActiveTab('styles')}
                >
                  <span className="led on-gold" />
                  <Palette size={13} />
                  调音风格 ({presets.length})
                </button>

                <button
                  type="button"
                  role="tab"
                  aria-selected={activeTab === 'peq'}
                  className={`deck-tab ${activeTab === 'peq' ? 'active' : ''}`}
                  onClick={() => setActiveTab('peq')}
                >
                  <span className={`led ${activeProfile.peq.enabled ? 'on-gold' : ''}`} />
                  <SlidersHorizontal size={13} />
                  参量均衡
                </button>

                <button
                  type="button"
                  role="tab"
                  aria-selected={activeTab === 'autoeq'}
                  className={`deck-tab ${activeTab === 'autoeq' ? 'active' : ''}`}
                  onClick={() => setActiveTab('autoeq')}
                >
                  <span className={`led ${autoEqOverlay ? 'on-cyan' : ''}`} />
                  <Sparkles size={13} />
                  AutoEQ
                </button>

                <button
                  type="button"
                  role="tab"
                  aria-selected={activeTab === 'enhance'}
                  className={`deck-tab ${activeTab === 'enhance' ? 'active' : ''}`}
                  onClick={() => setActiveTab('enhance')}
                >
                  <span
                    className={`led ${
                      activeProfile.crossfeed.enabled || activeProfile.tube.enabled ? 'on-gold' : ''
                    }`}
                  />
                  <Flame size={13} />
                  声场 & 胆味
                </button>

                <button
                  type="button"
                  role="tab"
                  aria-selected={activeTab === 'fir'}
                  className={`deck-tab ${activeTab === 'fir' ? 'active' : ''}`}
                  onClick={() => setActiveTab('fir')}
                >
                  <span className={`led ${activeProfile.fir.enabled ? 'on-cyan' : ''}`} />
                  <AudioWaveform size={13} />
                  FIR 卷积
                </button>

                <button
                  type="button"
                  role="tab"
                  aria-selected={activeTab === 'audition'}
                  className={`deck-tab ${activeTab === 'audition' ? 'active' : ''}`}
                  onClick={() => setActiveTab('audition')}
                >
                  <span
                    className={`led ${
                      audio.player.playing || audio.generator.enabled || abx.active ? 'on-emerald' : ''
                    }`}
                  />
                  <Disc3 size={13} />
                  试音室 & ABX
                </button>
              </div>

              <div style={{ display: 'flex', alignItems: 'center', gap: 6, minWidth: 0, flexShrink: 1 }}>
                {activeProfile.headphone_model && (
                  <span
                    className="badge badge-gold"
                    title={activeProfile.headphone_model}
                    style={{ maxWidth: 185, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', display: 'inline-block' }}
                  >
                    {activeProfile.headphone_model}
                  </span>
                )}
                <span className="mono" style={{ fontSize: 11, color: 'var(--text-muted)', whiteSpace: 'nowrap', flexShrink: 0 }}>
                  {state.active_slot} · {Math.round(audio.actual_sample_rate / 1000)}k · f64
                </span>
              </div>
            </div>

            <div className="deck-body scroller">
              {activeTab === 'styles' && (
                <StyleGalleryPanel
                  presets={presets}
                  activeSlot={state.active_slot}
                  activeProfile={activeProfile}
                  onApplyToSlot={(preset, slot) => {
                    const key = slot === 'A' ? 'slot_a' : 'slot_b';
                    const nextState: DspMasterState = {
                      ...state,
                      [key]: preset.profile,
                    };
                    pushMasterState(nextState, true);
                    if (slot === state.active_slot) {
                      setSelectedBandId(preset.profile.peq.bands[0]?.id ?? null);
                      notify(`已无缝切换至「${preset.name}」`);
                    } else {
                      notify(`已将「${preset.name}」载入 Slot ${slot}，点顶部 Slot A/B 即可无缝盲听对比`);
                    }
                  }}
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

              {activeTab === 'peq' && (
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

              {activeTab === 'autoeq' && (
                <AutoEqPanel
                  headphones={headphones}
                  targets={targets}
                  currentOverlay={autoEqOverlay}
                  onPreviewOverlay={setAutoEqOverlay}
                  onApplyAutoEqResult={(fresh, overlay) => {
                    setAutoEqOverlay(overlay);
                    setPayload((prev) => (prev ? { ...prev, ...fresh } : fresh));
                    const prof = fresh.state.active_slot === 'A' ? fresh.state.slot_a : fresh.state.slot_b;
                    setSelectedBandId(prof.peq.bands[0]?.id ?? null);
                  }}
                  onNotify={notify}
                />
              )}

              {activeTab === 'enhance' && (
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

              {activeTab === 'fir' && (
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

              {activeTab === 'audition' && (
                <AuditionPanel
                  audio={audio}
                  abx={abx}
                  telemetry={telemetryUi}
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
        </div>

        {/* Right Column: Precision Stereo True Peak / LUFS Meters & Clip Guard */}
        <RightMeters
          telemetry={telemetryUi}
          effectivePreampDb={peq_response.effective_preamp_db}
          outputGainDb={state.output_gain_db}
          limiter={activeProfile.limiter}
          onChangeOutputGain={(db, commit) => pushMasterState({ ...state, output_gain_db: db }, commit)}
          onUpdateLimiter={(patch, commit) =>
            updateActiveProfile((p) => ({ ...p, limiter: { ...p.limiter, ...patch } }), commit)
          }
          onResetPeaks={() => api.resetMeters()}
        />
      </main>

      <SettingsModal
        open={modalOpen}
        initialSection={modalSection}
        audio={audio}
        eqApo={eq_apo}
        activeProfile={activeProfile}
        uiPrefs={uiPrefs}
        onClose={() => setModalOpen(false)}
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

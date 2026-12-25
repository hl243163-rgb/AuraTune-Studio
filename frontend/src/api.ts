import type {
  AbxStatus,
  AudioRoutingConfig,
  AudioStatus,
  DesktopSettingsPayload,
  DesktopSettingsUpdate,
  DeviceCatalog,
  DspMasterState,
  DspProfile,
  EqApoStatus,
  FullAppPayload,
  GeneratorState,
  HeadphoneEntry,
  SavedPreset,
  TargetCurve,
} from './types';

async function req<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    headers: init?.body instanceof FormData ? undefined : { 'Content-Type': 'application/json' },
    ...init,
  });
  if (!res.ok) {
    let msg = `HTTP ${res.status}`;
    try {
      const data = await res.json();
      if (data?.detail) msg = String(data.detail);
    } catch {
      /* ignore */
    }
    throw new Error(msg);
  }
  const ct = res.headers.get('content-type') || '';
  if (ct.includes('application/json')) {
    return (await res.json()) as T;
  }
  return (await res.text()) as unknown as T;
}

export const api = {
  getState: () => req<FullAppPayload>('/api/state'),
  putState: (state: DspMasterState) =>
    req<FullAppPayload>('/api/state', { method: 'PUT', body: JSON.stringify(state) }),
  copySlot: (src: 'A' | 'B', dst: 'A' | 'B') =>
    req<FullAppPayload>('/api/slot/copy', { method: 'POST', body: JSON.stringify({ src, dst }) }),
  resetMeters: () => req<{ ok: boolean }>('/api/meters/reset', { method: 'POST' }),

  // Blind ABX
  abxStart: () => req<AbxStatus>('/api/abx/start', { method: 'POST' }),
  abxStop: () => req<AbxStatus>('/api/abx/stop', { method: 'POST' }),
  abxSelect: (choice: 'A' | 'B' | 'X') =>
    req<AbxStatus>('/api/abx/select', { method: 'POST', body: JSON.stringify({ choice }) }),
  abxGuess: (guess: 'A' | 'B') =>
    req<AbxStatus>('/api/abx/guess', { method: 'POST', body: JSON.stringify({ guess }) }),

  // AutoEQ
  getAutoEqCatalog: () =>
    req<{ targets: TargetCurve[]; headphones: HeadphoneEntry[] }>('/api/autoeq/catalog'),
  parseFrText: (text: string) =>
    req<{ freqs: number[]; curve_db: number[] }>('/api/autoeq/parse-fr', {
      method: 'POST',
      body: JSON.stringify({ text }),
    }),
  optimizeAutoEq: (payload: {
    headphone_id?: string | null;
    custom_fr_text?: string | null;
    target_id: string;
    num_bands: number;
    max_gain_db: number;
    bass_boost_db: number;
    treble_tilt_db: number;
    smooth_oct: number;
    apply_to_active: boolean;
  }) => req<any>('/api/autoeq/optimize', { method: 'POST', body: JSON.stringify(payload) }),

  // Import / Export
  importApo: (text: string) =>
    req<FullAppPayload>('/api/peq/import-apo', { method: 'POST', body: JSON.stringify({ text }) }),
  exportApoText: (device = 'all') =>
    req<string>(`/api/peq/export/apo?device=${encodeURIComponent(device)}`),
  exportWaveletText: () => req<string>('/api/peq/export/wavelet'),
  exportDacJsonText: () => req<string>('/api/peq/export/dac-json'),

  // FIR
  loadFirPreset: (presetId: string) =>
    req<FullAppPayload>(`/api/fir/preset/${encodeURIComponent(presetId)}`, { method: 'POST' }),
  uploadFir: (file: File) => {
    const fd = new FormData();
    fd.append('file', file);
    return req<FullAppPayload>('/api/fir/upload', { method: 'POST', body: fd });
  },
  clearFir: () => req<FullAppPayload>('/api/fir/clear', { method: 'POST' }),

  // Audio Engine & Player & Generator
  getDevices: () => req<DeviceCatalog>('/api/audio/devices'),
  getAudioStatus: () => req<AudioStatus>('/api/audio/status'),
  updateRouting: (cfg: AudioRoutingConfig) =>
    req<AudioStatus>('/api/audio/routing', { method: 'POST', body: JSON.stringify(cfg) }),
  startAudio: () => req<AudioStatus>('/api/audio/start', { method: 'POST' }),
  stopAudio: () => req<AudioStatus>('/api/audio/stop', { method: 'POST' }),
  quickGlobalLoopback: () => req<AudioStatus>('/api/audio/quick-global', { method: 'POST' }),
  openWindowsSoundSettings: () => req<{ ok: boolean }>('/api/system/open-sound-settings', { method: 'POST' }),
  getEndpointVolumes: () => req<any[]>('/api/audio/endpoint-volumes'),
  setEndpointVolume: (endpoint_id: string, volume_pct?: number, muted?: boolean) =>
    req<any[]>('/api/audio/endpoint-volumes', {
      method: 'PUT',
      body: JSON.stringify({ endpoint_id, volume_pct, muted }),
    }),
  openFolder: (target: 'presets' | 'exports') =>
    req<{ ok: boolean; path?: string }>('/api/system/open-folder', {
      method: 'POST',
      body: JSON.stringify({ target }),
    }),
  uploadTrack: (file: File) => {
    const fd = new FormData();
    fd.append('file', file);
    return req<{ player: AudioStatus['player']; audio: AudioStatus }>('/api/player/upload', {
      method: 'POST',
      body: fd,
    });
  },
  controlPlayer: (action: 'play' | 'pause' | 'stop' | 'seek', position_s?: number, loop?: boolean) =>
    req<{ player: AudioStatus['player']; audio: AudioStatus }>('/api/player/control', {
      method: 'POST',
      body: JSON.stringify({ action, position_s, loop }),
    }),
  updateGenerator: (cfg: GeneratorState) =>
    req<AudioStatus>('/api/generator', { method: 'PUT', body: JSON.stringify(cfg) }),

  // Equalizer APO
  getApoStatus: () => req<EqApoStatus>('/api/eq-apo/status'),
  syncApo: (device_selector = 'all', include_fir_wav = false) =>
    req<EqApoStatus>('/api/eq-apo/sync', {
      method: 'POST',
      body: JSON.stringify({ device_selector, include_fir_wav }),
    }),
  installApoInclude: () =>
    req<{ ok: boolean; message: string }>('/api/eq-apo/install-include', { method: 'POST' }),
  launchApoInstaller: () =>
    req<{ ok: boolean; message: string; path?: string }>('/api/eq-apo/launch-installer', { method: 'POST' }),
  launchApoConfigurator: () =>
    req<{ ok: boolean; message: string }>('/api/eq-apo/launch-configurator', { method: 'POST' }),
  enableApoDirectMode: (device_selector?: string) =>
    req<{ ok: boolean; message: string; audio: AudioStatus; eq_apo: EqApoStatus }>('/api/eq-apo/enable-direct-mode', {
      method: 'POST',
      body: JSON.stringify({ device_selector: device_selector ?? null }),
    }),

  // Desktop Shell: System Tray, Autostart & Global Hotkeys
  getDesktopSettings: () => req<DesktopSettingsPayload>('/api/desktop/settings'),
  updateDesktopSettings: (payload: DesktopSettingsUpdate) =>
    req<DesktopSettingsPayload>('/api/desktop/settings', {
      method: 'PUT',
      body: JSON.stringify(payload),
    }),

  // Presets
  listPresets: () => req<SavedPreset[]>('/api/presets'),
  savePreset: (name: string, profile: DspProfile) =>
    req<{ ok: boolean; id: string; name: string }>('/api/presets', {
      method: 'POST',
      body: JSON.stringify({ name, profile }),
    }),
  deletePreset: (id: string) =>
    req<{ ok: boolean }>(`/api/presets/${encodeURIComponent(id)}`, { method: 'DELETE' }),
};

export function createTelemetrySocket(onFrame: (frame: any) => void): WebSocket {
  const proto = window.location.protocol === 'https:' ? 'wss' : 'ws';
  const ws = new WebSocket(`${proto}://${window.location.host}/ws/telemetry`);
  ws.onmessage = (ev) => {
    try {
      onFrame(JSON.parse(ev.data));
    } catch {
      /* ignore malformed frame */
    }
  };
  return ws;
}

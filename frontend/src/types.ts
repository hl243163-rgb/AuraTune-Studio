export type FilterType = 'PK' | 'LSQ' | 'HSQ' | 'LPQ' | 'HPQ' | 'NO' | 'BP' | 'AP';

export interface PeqBand {
  id: string;
  enabled: boolean;
  filter_type: FilterType;
  freq: number;
  gain: number;
  q: number;
  solo: boolean;
}

export interface PeqConfig {
  enabled: boolean;
  auto_preamp: boolean;
  auto_preamp_margin_db: number;
  preamp_db: number;
  bands: PeqBand[];
}

export interface CrossfeedConfig {
  enabled: boolean;
  preset: 'default' | 'cmoy' | 'jmeier' | 'custom';
  fcut: number;
  feed_db: number;
}

export interface TubeConfig {
  enabled: boolean;
  drive: number;
  mix: number;
  bias: number;
  oversample: boolean;
}

export interface SpatialConfig {
  balance_db: number;
  delay_l_ms: number;
  delay_r_ms: number;
  stereo_width: number;
  mono: boolean;
  swap_lr: boolean;
  invert_l: boolean;
  invert_r: boolean;
}

export interface FirConfig {
  enabled: boolean;
  ir_name: string;
  ir_path: string;
  mix: number;
  auto_gain: boolean;
  gain_db: number;
}

export interface LimiterConfig {
  enabled: boolean;
  ceiling_db: number;
  release_ms: number;
}

export interface DspProfile {
  name: string;
  category?: string;
  description?: string;
  headphone_model: string;
  target_name: string;
  peq: PeqConfig;
  crossfeed: CrossfeedConfig;
  tube: TubeConfig;
  spatial: SpatialConfig;
  fir: FirConfig;
  limiter: LimiterConfig;
}

export interface DspMasterState {
  bypass: boolean;
  active_slot: 'A' | 'B';
  slot_a: DspProfile;
  slot_b: DspProfile;
  output_gain_db: number;
}

export interface PeqResponse {
  freqs: number[];
  total_mag_db: number[];
  raw_mag_db: number[];
  phase_deg: number[];
  band_curves: Record<string, number[]>;
  max_boost_db: number;
  effective_preamp_db: number;
}

export interface TubeTelemetry {
  x: number[];
  y: number[];
  h2_pct: number;
  h3_pct: number;
  thd_pct: number;
}

export interface IrSummary {
  loaded: boolean;
  name: string;
  path: string;
  length_samples: number;
  duration_ms: number;
  sample_rate: number;
  auto_gain_db: number;
  waveform: number[];
  spectrum_freqs: number[];
  spectrum_db: number[];
}

export interface AbxStatus {
  active: boolean;
  listening_to: 'A' | 'B' | 'X';
  total_trials: number;
  correct_trials: number;
  accuracy_pct: number;
  p_value: number;
  significant: boolean;
  history: Array<{ trial: number; guess: 'A' | 'B'; actual: 'A' | 'B'; correct: boolean }>;
}

export type GeneratorMode =
  | 'sine'
  | 'sweep'
  | 'pink'
  | 'white'
  | 'polarity_in'
  | 'polarity_out'
  | 'left_only'
  | 'right_only'
  | 'audition_loop';

export interface GeneratorState {
  enabled: boolean;
  mode: GeneratorMode;
  freq: number;
  level_db: number;
  sweep_start: number;
  sweep_end: number;
  sweep_duration_s: number;
  sweep_loop: boolean;
  current_freq?: number;
}

export interface AudioRoutingConfig {
  mode: 'player' | 'loopback' | 'bridge';
  output_device_id: number | null;
  input_device_id: number | null;
  loopback_device_id: number | null;
  wasapi_exclusive: boolean;
  sample_rate: number;
  block_size: number;
  eq_apo_auto_sync: boolean;
  eq_apo_device_selector: string;
}

export interface PlayerStatus {
  loaded: boolean;
  filename: string;
  format_info: string;
  orig_sr: number;
  orig_channels: number;
  duration_s: number;
  position_s: number;
  playing: boolean;
  loop: boolean;
  waveform: number[];
}

export interface AudioStatus {
  running: boolean;
  mode: 'player' | 'loopback' | 'bridge';
  routing: AudioRoutingConfig;
  actual_sample_rate: number;
  actual_block_size: number;
  actual_exclusive: boolean;
  output_device_name: string;
  input_device_name: string;
  loopback_device_name?: string;
  capture_active?: boolean;
  monitor_active?: boolean;
  monitor_device_name?: string;
  latency_ms: number;
  xrun_count: number;
  last_error: string;
  player: PlayerStatus;
  generator: GeneratorState;
}

export interface EqApoHookedDevice {
  guid: string;
  device_name: string;
  connection_name: string;
  label: string;
}

export interface EqApoStatus {
  installed: boolean;
  config_dir: string;
  writable: boolean;
  include_hooked: boolean;
  local_export_path: string;
  last_sync_path: string;
  last_sync_error: string;
  synced_text?: string;
  installer_bundled?: boolean;
  installer_version?: string;
  installer_size_mb?: number;
  installer_path?: string;
  configurator_path?: string;
  hooked_devices?: EqApoHookedDevice[];
  recommended_device_selector?: string;
}

export interface FullAppPayload {
  state: DspMasterState;
  peq_response: PeqResponse;
  tube_telemetry: TubeTelemetry;
  ir_summary: IrSummary;
  abx: AbxStatus;
  sample_rate: number;
  audio: AudioStatus;
  eq_apo: EqApoStatus;
}

export interface TelemetryFrame {
  freqs: number[];
  pre_rta: number[];
  post_rta: number[];
  peak_rta: number[];
  meters: {
    peak_l_db: number;
    peak_r_db: number;
    true_peak_l_db: number;
    true_peak_r_db: number;
    peak_hold_l_db: number;
    peak_hold_r_db: number;
    rms_l_db: number;
    rms_r_db: number;
    lufs: number;
    clip_count: number;
    limiter_gr_db: number;
    headroom_db: number;
  };
  running: boolean;
  monitor_active?: boolean;
  player_pos_s: number;
  player_playing: boolean;
  sweep_freq: number;
  gen_enabled: boolean;
  gen_mode: GeneratorMode;
  xrun_count: number;
  state_rev?: number;
  desktop_event?: string;
}

export interface HotkeyStatusItem {
  id: string;
  label: string;
  combo: string;
  enabled: boolean;
  status: 'registered' | 'error' | 'disabled' | 'pending';
  error: string;
}

export interface DesktopSettingsPayload {
  close_to_tray: boolean;
  autostart: boolean;
  start_minimized: boolean;
  hotkeys_enabled: boolean;
  hotkeys: HotkeyStatusItem[];
  tray_supported: boolean;
  tray_active: boolean;
  message?: string;
}

export interface DesktopSettingsUpdate {
  close_to_tray: boolean;
  autostart: boolean;
  start_minimized: boolean;
  hotkeys_enabled: boolean;
  hotkeys: Record<string, { combo: string; enabled: boolean; label?: string }>;
}

export interface TargetCurve {
  id: string;
  name: string;
  category: string;
  description: string;
  freqs: number[];
  curve_db: number[];
}

export interface HeadphoneEntry {
  id: string;
  brand: string;
  name: string;
  type: string;
  default_target: string;
  notes: string;
  freqs: number[];
  curve_db: number[];
}

export interface AutoEqOverlay {
  freqs: number[];
  measured_db: number[];
  target_db: number[];
  compensated_db: number[];
  headphone_name: string;
  rmse_before_db?: number;
  rmse_after_db?: number;
}

export interface AudioDevice {
  id: number;
  name: string;
  hostapi: string;
  is_wasapi: boolean;
  default_sr: number;
  max_in: number;
  max_out: number;
  is_virtual: boolean;
  is_dac_hint: boolean;
  is_default_out: boolean;
  is_default_in: boolean;
}

export interface LoopbackDevice {
  id: number;
  name: string;
  clean_name: string;
  channels: number;
  default_sr: number;
  is_virtual: boolean;
  matches_output: boolean;
}

export interface DeviceCatalog {
  wasapi_available: boolean;
  loopback_supported?: boolean;
  outputs: AudioDevice[];
  inputs: AudioDevice[];
  loopbacks?: LoopbackDevice[];
  has_virtual_cable: boolean;
}

export interface EndpointVolume {
  id: string;
  name: string;
  volume_pct: number;
  volume_db: number;
  muted: boolean;
  is_default: boolean;
}

export type UiThemeId = 'titanium' | 'mono' | 'violet' | 'ceramic';

export interface UiPreferences {
  theme: UiThemeId;
  sidebarOpen?: boolean;
  sidebarSide?: 'left' | 'right';
  showRta: boolean;
  showPhase: boolean;
  showBandFill: boolean;
  hideSilenceHint: boolean;
}

export interface SavedPreset {
  id: string;
  name: string;
  category?: string;
  description?: string;
  headphone_model: string;
  profile: DspProfile;
}

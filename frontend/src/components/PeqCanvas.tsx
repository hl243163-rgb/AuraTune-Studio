import React, { useEffect, useRef, useState } from 'react';
import { Crosshair, Headphones, Plus, Power, Sparkles, Trash2, X } from 'lucide-react';
import type { AutoEqOverlay, FilterType, PeqBand, PeqConfig, PeqResponse, TelemetryFrame, UiPreferences } from '../types';
import { RotaryKnob } from './RotaryKnob';

interface PeqCanvasProps {
  peq: PeqConfig;
  response: PeqResponse;
  selectedBandId: string | null;
  telemetryRef: React.MutableRefObject<TelemetryFrame | null>;
  subscribeTelemetry: (cb: (frame: TelemetryFrame) => void) => () => void;
  autoEqOverlay: AutoEqOverlay | null;
  bypass: boolean;
  uiPrefs: UiPreferences;
  onUpdateUiPrefs: (patch: Partial<UiPreferences>) => void;
  onSelectBand: (id: string | null) => void;
  onUpdateBand: (id: string, patch: Partial<PeqBand>, commit?: boolean) => void;
  onAddBandAt: (freq: number, gain: number, filterType?: PeqBand['filter_type'], q?: number) => void;
  onDeleteBand: (id: string) => void;
}

const MIN_F = 20;
const MAX_F = 20000;
const MIN_DB = -18;
const MAX_DB = 18;
const LOG_MIN = Math.log10(MIN_F);
const LOG_MAX = Math.log10(MAX_F);

const PAD_L = 44;
const PAD_R = 38;
const PAD_T = 40;
const PAD_B = 28;

const FREQ_TICKS = [20, 30, 50, 100, 200, 300, 500, 1000, 2000, 3000, 5000, 8000, 10000, 16000, 20000];
const DB_TICKS = [18, 12, 6, 0, -6, -12, -18];

// Subtle psychoacoustic frequency-band guide regions along bottom axis
const ACOUSTIC_ZONES = [
  { label: 'SUB', f1: 20, f2: 60 },
  { label: 'BASS', f1: 60, f2: 250 },
  { label: 'MID', f1: 250, f2: 2000 },
  { label: 'PRESENCE', f1: 2000, f2: 6000 },
  { label: 'AIR', f1: 6000, f2: 20000 },
];

const QUICK_FILTER_TYPES: Array<{ id: FilterType; label: string }> = [
  { id: 'PK', label: 'PK' },
  { id: 'LSQ', label: 'LS' },
  { id: 'HSQ', label: 'HS' },
  { id: 'LPQ', label: 'LP' },
  { id: 'HPQ', label: 'HP' },
  { id: 'NO', label: 'NO' },
];

function formatFreq(f: number): string {
  if (f >= 1000) {
    const k = f / 1000;
    return Number.isInteger(k) ? `${k}k` : `${k.toFixed(1)}k`;
  }
  return `${Math.round(f)}`;
}

function traceSmoothSpline(
  ctx: CanvasRenderingContext2D,
  pts: Array<[number, number]>,
  closeToBottom?: { xStart: number; xEnd: number; yBottom: number }
): void {
  if (pts.length < 2) return;
  ctx.beginPath();
  if (closeToBottom) {
    ctx.moveTo(closeToBottom.xStart, closeToBottom.yBottom);
    ctx.lineTo(pts[0][0], pts[0][1]);
  } else {
    ctx.moveTo(pts[0][0], pts[0][1]);
  }
  for (let i = 1; i < pts.length - 1; i++) {
    const xc = 0.5 * (pts[i][0] + pts[i + 1][0]);
    const yc = 0.5 * (pts[i][1] + pts[i + 1][1]);
    ctx.quadraticCurveTo(pts[i][0], pts[i][1], xc, yc);
  }
  const last = pts[pts.length - 1];
  ctx.lineTo(last[0], last[1]);
  if (closeToBottom) {
    ctx.lineTo(closeToBottom.xEnd, closeToBottom.yBottom);
    ctx.closePath();
  }
}

function readCanvasPalette() {
  const s = getComputedStyle(document.documentElement);
  const g = (v: string, fb: string) => s.getPropertyValue(v).trim() || fb;
  return {
    grid: g('--canvas-grid', 'rgba(255,255,255,0.045)'),
    gridMajor: g('--canvas-grid-major', 'rgba(255,255,255,0.10)'),
    zeroLine: g('--canvas-zero-line', 'rgba(255,255,255,0.20)'),
    axisText: g('--canvas-axis-text', '#626e82'),
    axisMajor: g('--canvas-axis-major', '#9eaac0'),
    zoneText: g('--canvas-zone-text', 'rgba(210,224,242,0.28)'),
    curve: g('--canvas-curve', '#b2dcff'),
    curveGlow: g('--canvas-curve-glow', 'rgba(108,182,248,0.56)'),
    curveFillTop: g('--canvas-curve-fill-top', 'rgba(108,182,248,0.16)'),
    curveFillBot: g('--canvas-curve-fill-bot', 'rgba(125,211,252,0.07)'),
    bandFill: g('--canvas-band-fill', 'rgba(108,182,248,0.22)'),
    nodeFill: g('--canvas-node-fill', '#12161d'),
    nodeSelFill: g('--canvas-node-sel-fill', '#cde7ff'),
    nodeStroke: g('--canvas-node-stroke', '#7ec2ff'),
    nodeSelStroke: g('--canvas-node-sel-stroke', '#ffffff'),
    nodeText: g('--canvas-node-text', '#eef2f7'),
    nodeSelText: g('--canvas-node-sel-text', '#081018'),
    rtaFill: g('--canvas-rta-fill', 'rgba(186,206,232,0.22)'),
    rtaStroke: g('--canvas-rta-stroke', 'rgba(186,206,232,0.48)'),
    rtaGhost: g('--canvas-rta-ghost', 'rgba(160,175,198,0.16)'),
    preamp: g('--canvas-preamp', 'rgba(52,211,153,0.85)'),
    preampLine: g('--canvas-preamp-line', 'rgba(52,211,153,0.36)'),
    cyan: g('--accent-cyan', '#7dd3fc'),
    violet: g('--accent-violet', '#a78bfa'),
    emerald: g('--accent-emerald', '#34d399'),
    muted: g('--text-muted', '#687488'),
  };
}

export const PeqCanvas: React.FC<PeqCanvasProps> = ({
  peq,
  response,
  selectedBandId,
  telemetryRef,
  subscribeTelemetry,
  autoEqOverlay,
  bypass,
  uiPrefs,
  onUpdateUiPrefs,
  onSelectBand,
  onUpdateBand,
  onAddBandAt,
  onDeleteBand,
}) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);

  const showRta = uiPrefs.showRta;
  const showPhase = uiPrefs.showPhase;
  const showBandFill = uiPrefs.showBandFill;
  const [showAutoEq, setShowAutoEq] = useState(true);

  const [hoveredBandId, setHoveredBandId] = useState<string | null>(null);
  const [draggingId, setDraggingId] = useState<string | null>(null);
  const [cursorInfo, setCursorInfo] = useState<{ x: number; y: number; freq: number; db: number } | null>(null);
  const [liveSweepFreq, setLiveSweepFreq] = useState<number | null>(null);

  const paletteRef = useRef(readCanvasPalette());
  const scheduleDrawRef = useRef<() => void>(() => {});
  const bgCanvasRef = useRef<{ key: string; canvas: HTMLCanvasElement | null }>({ key: '', canvas: null });
  const gradCacheRef = useRef<{
    key: string;
    rtaGrad: CanvasGradient | null;
    fillGrad: CanvasGradient | null;
  }>({ key: '', rtaGrad: null, fillGrad: null });

  useEffect(() => {
    paletteRef.current = readCanvasPalette();
    gradCacheRef.current.key = '';
    bgCanvasRef.current.key = '';
    scheduleDrawRef.current();
  }, [uiPrefs.theme]);

  const propsRef = useRef({
    peq,
    response,
    selectedBandId,
    hoveredBandId,
    draggingId,
    autoEqOverlay,
    bypass,
    showRta,
    showPhase,
    showAutoEq,
    showBandFill,
    theme: uiPrefs.theme,
  });
  propsRef.current = {
    peq,
    response,
    selectedBandId,
    hoveredBandId,
    draggingId,
    autoEqOverlay,
    bypass,
    showRta,
    showPhase,
    showAutoEq,
    showBandFill,
    theme: uiPrefs.theme,
  };

  // Trigger an immediate single-frame canvas repaint whenever static props or interaction state change
  useEffect(() => {
    scheduleDrawRef.current();
  }, [peq, response, selectedBandId, hoveredBandId, draggingId, autoEqOverlay, bypass, showRta, showPhase, showAutoEq, showBandFill]);

  const getPlotRect = (w: number, h: number) => ({
    x0: PAD_L,
    y0: PAD_T,
    pw: Math.max(10, w - PAD_L - PAD_R),
    ph: Math.max(10, h - PAD_T - PAD_B),
  });

  const freqToX = (f: number, x0: number, pw: number) => {
    const lf = Math.log10(Math.min(MAX_F, Math.max(MIN_F, f)));
    return x0 + ((lf - LOG_MIN) / (LOG_MAX - LOG_MIN)) * pw;
  };

  const xToFreq = (x: number, x0: number, pw: number) => {
    const norm = Math.min(1, Math.max(0, (x - x0) / pw));
    return Math.pow(10, LOG_MIN + norm * (LOG_MAX - LOG_MIN));
  };

  const dbToY = (db: number, y0: number, ph: number) => {
    const clamped = Math.min(MAX_DB, Math.max(MIN_DB, db));
    return y0 + ((MAX_DB - clamped) / (MAX_DB - MIN_DB)) * ph;
  };

  const yToDb = (y: number, y0: number, ph: number) => {
    const norm = Math.min(1, Math.max(0, (y - y0) / ph));
    return MAX_DB - norm * (MAX_DB - MIN_DB);
  };

  // Demand-driven High-DPI acoustic renderer (0 fps when hidden/idle, silky 30-60fps when active, zero shadowBlur leaks)
  useEffect(() => {
    let raf = 0;
    let lastSweepPush = 0;
    let disposed = false;

    const isPageVisible = () =>
      !document.hidden && (window as any).__cresteqVisible !== false;

    const draw = (now: number) => {
      raf = 0;
      if (disposed || !isPageVisible()) return;

      const canvas = canvasRef.current;
      const container = containerRef.current;
      if (!canvas || !container) return;

      const rect = container.getBoundingClientRect();
      if (rect.width < 10 || rect.height < 10) return;

      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const w = Math.max(300, Math.floor(rect.width));
      const h = Math.max(200, Math.floor(rect.height));

      if (canvas.width !== Math.floor(w * dpr) || canvas.height !== Math.floor(h * dpr)) {
        canvas.width = Math.floor(w * dpr);
        canvas.height = Math.floor(h * dpr);
        gradCacheRef.current.key = '';
      }

      const ctx = canvas.getContext('2d', { alpha: true });
      if (!ctx) return;

      ctx.save();
      ctx.scale(dpr, dpr);
      ctx.clearRect(0, 0, w, h);

      const {
        peq: curPeq,
        response: resp,
        selectedBandId: selId,
        hoveredBandId: hovId,
        draggingId: dragId,
        autoEqOverlay: aeq,
        bypass: isBypass,
        showRta: drawRta,
        showPhase: drawPhase,
        showAutoEq: drawAeq,
        showBandFill: drawFill,
        theme: curTheme,
      } = propsRef.current;

      const { x0, y0, pw, ph } = getPlotRect(w, h);
      const zeroY = dbToY(0, y0, ph);
      const pal = paletteRef.current;

      // Refresh cached gradients only when dimensions, theme, or bypass state change
      const gKey = `${h}:${curTheme}:${isBypass ? 1 : 0}:${curPeq.enabled ? 1 : 0}`;
      if (gradCacheRef.current.key !== gKey) {
        const rtaG = ctx.createLinearGradient(0, y0 + ph * 0.14, 0, y0 + ph);
        rtaG.addColorStop(0, pal.rtaFill);
        rtaG.addColorStop(0.55, pal.curveFillBot);
        rtaG.addColorStop(1, 'rgba(0, 0, 0, 0)');

        const fillG = ctx.createLinearGradient(0, y0, 0, y0 + ph);
        if (isBypass || !curPeq.enabled) {
          fillG.addColorStop(0, 'rgba(130, 140, 158, 0.07)');
          fillG.addColorStop(1, 'rgba(130, 140, 158, 0.03)');
        } else {
          fillG.addColorStop(0, pal.curveFillTop);
          fillG.addColorStop(1, pal.curveFillBot);
        }
        gradCacheRef.current = { key: gKey, rtaGrad: rtaG, fillGrad: fillG };
      }

      // 0 & 1. Cached static acoustic grid + axis labels (avoids re-rasterizing 25+ text glyphs every frame)
      const bgKey = `${w}:${h}:${dpr}:${curTheme}:${drawPhase ? 1 : 0}`;
      if (bgCanvasRef.current.key !== bgKey) {
        const bgC = bgCanvasRef.current.canvas || document.createElement('canvas');
        bgC.width = Math.floor(w * dpr);
        bgC.height = Math.floor(h * dpr);
        const bctx = bgC.getContext('2d');
        if (bctx) {
          bctx.save();
          bctx.scale(dpr, dpr);
          bctx.clearRect(0, 0, w, h);

          bctx.font = '600 9px "JetBrains Mono", Consolas, monospace';
          bctx.textBaseline = 'top';
          bctx.textAlign = 'center';
          for (const z of ACOUSTIC_ZONES) {
            const zx1 = freqToX(z.f1, x0, pw);
            const zx2 = freqToX(z.f2, x0, pw);
            if (zx2 - zx1 > 46) {
              bctx.fillStyle = pal.zoneText;
              bctx.fillText(z.label, (zx1 + zx2) / 2, y0 + 5);
            }
          }

          bctx.lineWidth = 1;
          bctx.font = '10px "JetBrains Mono", Consolas, monospace';
          bctx.textBaseline = 'middle';
          for (const db of DB_TICKS) {
            const y = Math.round(dbToY(db, y0, ph)) + 0.5;
            bctx.strokeStyle = db === 0 ? pal.zeroLine : pal.grid;
            bctx.beginPath();
            bctx.moveTo(x0, y);
            bctx.lineTo(x0 + pw, y);
            bctx.stroke();

            bctx.fillStyle = db === 0 ? pal.axisMajor : pal.axisText;
            bctx.textAlign = 'right';
            bctx.fillText(`${db > 0 ? '+' : ''}${db}`, x0 - 8, y);
          }

          for (const f of FREQ_TICKS) {
            const x = Math.round(freqToX(f, x0, pw)) + 0.5;
            const major = f === 100 || f === 1000 || f === 10000;
            bctx.strokeStyle = major ? pal.gridMajor : pal.grid;
            bctx.beginPath();
            bctx.moveTo(x, y0);
            bctx.lineTo(x, y0 + ph);
            bctx.stroke();

            if (pw < 760 && f === 16000) continue;
            if (pw < 640 && (f === 300 || f === 3000 || f === 8000)) continue;
            bctx.fillStyle = major ? pal.axisMajor : pal.axisText;
            bctx.textAlign = 'center';
            bctx.fillText(formatFreq(f), x, y0 + ph + 14);
          }

          if (drawPhase) {
            bctx.fillStyle = pal.violet;
            bctx.textAlign = 'left';
            bctx.fillText('+180°', x0 + pw + 5, y0 + 4);
            bctx.fillText('0°', x0 + pw + 5, y0 + ph / 2);
            bctx.fillText('-180°', x0 + pw + 5, y0 + ph - 4);
          }
          bctx.restore();
        }
        bgCanvasRef.current = { key: bgKey, canvas: bgC };
      }
      if (bgCanvasRef.current.canvas) {
        ctx.drawImage(bgCanvasRef.current.canvas, 0, 0, w, h);
      }

      // Clip interior plot area
      ctx.save();
      ctx.beginPath();
      ctx.rect(x0, y0, pw, ph);
      ctx.clip();

      // 2. Silky Mastering-Grade Liquid RTA Spectrum Analyzer (Cubic-Smoothed + 4.5dB/oct Tilt)
      const tel = telemetryRef.current;
      if (drawRta && tel && tel.freqs?.length > 2) {
        const rtaToY = (dbVal: number) => {
          // Map tilted -88 dB .. -8 dB gracefully into lower ~82% of plot height
          const norm = Math.min(1, Math.max(0, (dbVal - -88) / 80));
          return y0 + ph - norm * (ph * 0.84);
        };

        // Sample every 2nd bin (64 sculpted spline control points) for ultra-silky liquid contours
        const postPts: Array<[number, number]> = [];
        const peakPts: Array<[number, number]> = [];
        const prePts: Array<[number, number]> = [];
        let maxPrePostDiff = 0;

        for (let i = 0; i < tel.freqs.length; i += 2) {
          const px = freqToX(tel.freqs[i], x0, pw);
          const postV = tel.post_rta[i];
          const preV = tel.pre_rta[i];
          const peakV = tel.peak_rta[i];
          maxPrePostDiff = Math.max(maxPrePostDiff, Math.abs(postV - preV));
          postPts.push([px, rtaToY(postV)]);
          peakPts.push([px, rtaToY(peakV)]);
          prePts.push([px, rtaToY(preV)]);
        }
        // Always include final 20 kHz endpoint
        const lastIdx = tel.freqs.length - 1;
        if (lastIdx % 2 !== 0) {
          const lx = freqToX(tel.freqs[lastIdx], x0, pw);
          postPts.push([lx, rtaToY(tel.post_rta[lastIdx])]);
          peakPts.push([lx, rtaToY(tel.peak_rta[lastIdx])]);
          prePts.push([lx, rtaToY(tel.pre_rta[lastIdx])]);
        }

        // Only draw pre-EQ ghost contour when Pre and Post actually differ (avoids redundant spiderweb)
        if (maxPrePostDiff > 0.45) {
          traceSmoothSpline(ctx, prePts);
          ctx.strokeStyle = pal.rtaGhost;
          ctx.lineWidth = 1;
          ctx.stroke();
        }

        // Soft peak-hold silk veil gliding gently above live spectrum
        traceSmoothSpline(ctx, peakPts);
        ctx.strokeStyle = pal.rtaGhost;
        ctx.lineWidth = 1;
        ctx.stroke();

        // Luminous multi-stop liquid glass fill under live RTA wave (cached gradient, zero shadowBlur)
        traceSmoothSpline(ctx, postPts, { xStart: x0, xEnd: x0 + pw, yBottom: y0 + ph });
        if (gradCacheRef.current.rtaGrad) {
          ctx.fillStyle = gradCacheRef.current.rtaGrad;
          ctx.fill();
        }

        // Crisp liquid crest trace (2-pass soft vector glow instead of expensive Skia shadowBlur)
        ctx.save();
        ctx.lineJoin = 'round';
        traceSmoothSpline(ctx, postPts);
        ctx.strokeStyle = pal.rtaFill;
        ctx.lineWidth = 4.2;
        ctx.stroke();
        ctx.strokeStyle = pal.rtaStroke;
        ctx.lineWidth = 1.35;
        ctx.stroke();
        ctx.restore();
      }

      // 3. AutoEQ Headphone FR / Target / Compensated Overlay
      if (drawAeq && aeq && aeq.freqs.length > 1) {
        const drawCurve = (vals: number[], color: string, width: number, dash: number[] = []) => {
          ctx.save();
          ctx.setLineDash(dash);
          ctx.beginPath();
          for (let i = 0; i < aeq.freqs.length; i++) {
            const px = freqToX(aeq.freqs[i], x0, pw);
            const py = dbToY(vals[i], y0, ph);
            if (i === 0) ctx.moveTo(px, py);
            else ctx.lineTo(px, py);
          }
          ctx.strokeStyle = color;
          ctx.lineWidth = width;
          ctx.stroke();
          ctx.restore();
        };

        if (aeq.target_db?.length) drawCurve(aeq.target_db, pal.cyan, 1.3, [5, 4]);
        if (aeq.measured_db?.length) drawCurve(aeq.measured_db, pal.violet, 1.3, [2, 3]);
        if (aeq.compensated_db?.length) drawCurve(aeq.compensated_db, pal.emerald, 1.5, []);
      }

      // 4. Phase Response Overlay (±180 deg)
      if (drawPhase && resp.freqs.length > 1 && resp.phase_deg?.length) {
        ctx.beginPath();
        for (let i = 0; i < resp.freqs.length; i++) {
          const px = freqToX(resp.freqs[i], x0, pw);
          const py = y0 + ((180 - resp.phase_deg[i]) / 360) * ph;
          if (i === 0) ctx.moveTo(px, py);
          else ctx.lineTo(px, py);
        }
        ctx.strokeStyle = pal.violet;
        ctx.globalAlpha = 0.55;
        ctx.lineWidth = 1.1;
        ctx.stroke();
        ctx.globalAlpha = 1;
      }

      // 5. Shaded Active/Hovered Individual Band Envelope
      const focusId = dragId || hovId || selId;
      if (drawFill && focusId && resp.band_curves[focusId] && resp.freqs.length > 1) {
        const bCurve = resp.band_curves[focusId];
        ctx.beginPath();
        ctx.moveTo(x0, zeroY);
        for (let i = 0; i < resp.freqs.length; i++) {
          ctx.lineTo(freqToX(resp.freqs[i], x0, pw), dbToY(bCurve[i], y0, ph));
        }
        ctx.lineTo(x0 + pw, zeroY);
        ctx.closePath();
        ctx.fillStyle = pal.bandFill;
        ctx.fill();

        ctx.beginPath();
        for (let i = 0; i < resp.freqs.length; i++) {
          const px = freqToX(resp.freqs[i], x0, pw);
          const py = dbToY(bCurve[i], y0, ph);
          if (i === 0) ctx.moveTo(px, py);
          else ctx.lineTo(px, py);
        }
        ctx.strokeStyle = pal.nodeStroke;
        ctx.globalAlpha = 0.5;
        ctx.lineWidth = 1.1;
        ctx.stroke();
        ctx.globalAlpha = 1;
      }

      // 6. Auto-Preamp Headroom Reference Line
      if (Math.abs(resp.effective_preamp_db) > 0.05 && curPeq.enabled && !isBypass) {
        const py = dbToY(resp.effective_preamp_db, y0, ph);
        ctx.save();
        ctx.setLineDash([3, 4]);
        ctx.strokeStyle = pal.preampLine;
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(x0, py);
        ctx.lineTo(x0 + pw, py);
        ctx.stroke();
        ctx.fillStyle = pal.preamp;
        ctx.textAlign = 'right';
        ctx.fillText(`PREAMP ${resp.effective_preamp_db.toFixed(1)} dB`, x0 + pw - 10, py - 8);
        ctx.restore();
      }

      // 7. Combined Total PEQ Curve (Theme-Aware Glacier / Silver / Violet / Cobalt Glow)
      if (resp.freqs.length > 1) {
        const magArr = resp.raw_mag_db;
        ctx.beginPath();
        ctx.moveTo(x0, zeroY);
        for (let i = 0; i < resp.freqs.length; i++) {
          ctx.lineTo(freqToX(resp.freqs[i], x0, pw), dbToY(magArr[i], y0, ph));
        }
        ctx.lineTo(x0 + pw, zeroY);
        ctx.closePath();
        if (gradCacheRef.current.fillGrad) {
          ctx.fillStyle = gradCacheRef.current.fillGrad;
          ctx.fill();
        }

        ctx.save();
        ctx.beginPath();
        for (let i = 0; i < resp.freqs.length; i++) {
          const px = freqToX(resp.freqs[i], x0, pw);
          const py = dbToY(magArr[i], y0, ph);
          if (i === 0) ctx.moveTo(px, py);
          else ctx.lineTo(px, py);
        }
        ctx.lineJoin = 'round';
        if (!isBypass && curPeq.enabled) {
          ctx.strokeStyle = pal.curveGlow;
          ctx.globalAlpha = 0.28;
          ctx.lineWidth = 6.5;
          ctx.stroke();
          ctx.globalAlpha = 1;
        }
        ctx.strokeStyle = isBypass || !curPeq.enabled ? pal.muted : pal.curve;
        ctx.lineWidth = 2.2;
        ctx.stroke();
        ctx.restore();
      }

      // 8. Live Drag Precision Crosshair Guide
      if (dragId) {
        const dband = curPeq.bands.find((b) => b.id === dragId);
        if (dband) {
          const dx = freqToX(dband.freq, x0, pw);
          const dy = dbToY(dband.gain, y0, ph);
          ctx.save();
          ctx.setLineDash([2, 3]);
          ctx.strokeStyle = pal.nodeStroke;
          ctx.globalAlpha = 0.4;
          ctx.lineWidth = 1;
          ctx.beginPath();
          ctx.moveTo(dx, y0);
          ctx.lineTo(dx, y0 + ph);
          ctx.moveTo(x0, dy);
          ctx.lineTo(x0 + pw, dy);
          ctx.stroke();
          ctx.restore();
        }
      }

      // 9. Live Signal Generator Sweep Crosshair
      if (tel && tel.gen_enabled && (tel.gen_mode === 'sine' || tel.gen_mode === 'sweep') && tel.sweep_freq >= MIN_F) {
        const sx = freqToX(tel.sweep_freq, x0, pw);
        ctx.save();
        ctx.strokeStyle = pal.cyan;
        ctx.lineWidth = 1.4;
        ctx.beginPath();
        ctx.moveTo(sx, y0);
        ctx.lineTo(sx, y0 + ph);
        ctx.stroke();
        ctx.fillStyle = pal.cyan;
        ctx.textAlign = sx > x0 + pw - 85 ? 'right' : 'left';
        ctx.fillText(`SWEEP ${Math.round(tel.sweep_freq)} Hz`, sx + (sx > x0 + pw - 85 ? -6 : 6), y0 + 18);
        ctx.restore();

        if (now - lastSweepPush > 150) {
          lastSweepPush = now;
          setLiveSweepFreq(Math.round(tel.sweep_freq));
        }
      } else if (now - lastSweepPush > 250) {
        lastSweepPush = now;
        setLiveSweepFreq((prev) => (prev !== null ? null : prev));
      }

      ctx.restore(); // end plot clip

      // 10. Machined Tactile PEQ Control Nodes
      curPeq.bands.forEach((band, idx) => {
        const noGain =
          band.filter_type === 'LPQ' ||
          band.filter_type === 'HPQ' ||
          band.filter_type === 'NO' ||
          band.filter_type === 'BP' ||
          band.filter_type === 'AP';
        const bx = freqToX(band.freq, x0, pw);
        const by = dbToY(noGain ? 0 : band.gain, y0, ph);
        const isSel = band.id === selId;
        const isHov = band.id === hovId;
        const active = band.enabled && curPeq.enabled && !isBypass;

        if (isSel || isHov) {
          ctx.beginPath();
          ctx.arc(bx, by, isSel ? 14 : 11.5, 0, Math.PI * 2);
          ctx.fillStyle = isSel ? pal.bandFill : pal.gridMajor;
          ctx.fill();
        }

        ctx.beginPath();
        ctx.arc(bx, by, isSel ? 8.5 : 7, 0, Math.PI * 2);
        ctx.fillStyle = !active ? pal.nodeFill : band.solo ? pal.cyan : isSel ? pal.nodeSelFill : pal.nodeFill;
        ctx.fill();
        ctx.lineWidth = isSel ? 2 : 1.5;
        ctx.strokeStyle = !active ? pal.muted : band.solo ? pal.nodeSelStroke : isSel ? pal.nodeSelStroke : pal.nodeStroke;
        ctx.stroke();

        ctx.fillStyle = isSel && active ? pal.nodeSelText : active ? pal.nodeText : pal.muted;
        ctx.font = 'bold 9.5px "JetBrains Mono", Consolas, monospace';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(String(idx + 1), bx, by + 0.5);
      });

      ctx.restore();
    };

    const scheduleDraw = () => {
      if (disposed || raf !== 0 || !isPageVisible()) return;
      raf = requestAnimationFrame(draw);
    };
    scheduleDrawRef.current = scheduleDraw;

    // Redraw whenever telemetry pushes active spectrum/sweep frames (skip redundant silent redraws!)
    let wasSilent = false;
    const unsubTel = subscribeTelemetry((frame) => {
      if (!isPageVisible()) return;
      if (frame.gen_enabled) {
        wasSilent = false;
        scheduleDraw();
        return;
      }
      if (!propsRef.current.showRta) return;
      const peaks = frame.peak_rta;
      let maxV = -100;
      if (peaks) {
        for (let i = 0; i < peaks.length; i += 4) {
          if (peaks[i] > maxV) maxV = peaks[i];
        }
      }
      const isSilent = maxV <= -92;
      if (isSilent && wasSilent) return;
      wasSilent = isSilent;
      scheduleDraw();
    });

    const onVisChange = () => {
      if (isPageVisible()) {
        gradCacheRef.current.key = '';
        scheduleDraw();
      } else if (raf) {
        cancelAnimationFrame(raf);
        raf = 0;
      }
    };
    document.addEventListener('visibilitychange', onVisChange);
    window.addEventListener('cresteq:visibility', onVisChange);

    const ro = new ResizeObserver(() => scheduleDraw());
    if (containerRef.current) ro.observe(containerRef.current);

    scheduleDraw();
    return () => {
      disposed = true;
      unsubTel();
      document.removeEventListener('visibilitychange', onVisChange);
      window.removeEventListener('cresteq:visibility', onVisChange);
      ro.disconnect();
      if (raf) cancelAnimationFrame(raf);
    };
  }, [telemetryRef, subscribeTelemetry]);

  const findBandAt = (clientX: number, clientY: number): PeqBand | null => {
    const canvas = canvasRef.current;
    if (!canvas) return null;
    const rect = canvas.getBoundingClientRect();
    const x = clientX - rect.left;
    const y = clientY - rect.top;
    const { x0, y0, pw, ph } = getPlotRect(rect.width, rect.height);

    let best: PeqBand | null = null;
    let bestDist = 17;
    for (const band of peq.bands) {
      const noGain =
        band.filter_type === 'LPQ' ||
        band.filter_type === 'HPQ' ||
        band.filter_type === 'NO' ||
        band.filter_type === 'BP' ||
        band.filter_type === 'AP';
      const bx = freqToX(band.freq, x0, pw);
      const by = dbToY(noGain ? 0 : band.gain, y0, ph);
      const d = Math.hypot(x - bx, y - by);
      if (d < bestDist) {
        bestDist = d;
        best = band;
      }
    }
    return best;
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (e.button === 2) return;
    const hit = findBandAt(e.clientX, e.clientY);
    if (hit) {
      onSelectBand(hit.id);
      setDraggingId(hit.id);
      (e.target as HTMLCanvasElement).setPointerCapture(e.pointerId);
    } else if (selectedBandId !== null) {
      // Clicking blank canvas cleanly dismisses the floating HUD for pure full-bleed Zen view
      onSelectBand(null);
    }
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;
    const { x0, y0, pw, ph } = getPlotRect(rect.width, rect.height);

    const freq = Math.round(xToFreq(x, x0, pw) * 10) / 10;
    const db = Math.round(yToDb(y, y0, ph) * 20) / 20;
    setCursorInfo({ x, y, freq, db });

    if (draggingId) {
      onUpdateBand(
        draggingId,
        {
          freq: Math.min(20000, Math.max(20, Math.round(freq * 10) / 10)),
          gain: Math.min(18, Math.max(-18, Math.round(db * 20) / 20)),
        },
        false
      );
      return;
    }

    const hit = findBandAt(e.clientX, e.clientY);
    setHoveredBandId(hit ? hit.id : null);
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (draggingId) {
      const band = peq.bands.find((b) => b.id === draggingId);
      if (band) onUpdateBand(draggingId, { freq: band.freq, gain: band.gain }, true);
      setDraggingId(null);
      try {
        (e.target as HTMLCanvasElement).releasePointerCapture(e.pointerId);
      } catch {
        /* ignore */
      }
    }
  };

  const handleWheel = (e: React.WheelEvent<HTMLCanvasElement>) => {
    const targetId = hoveredBandId || selectedBandId;
    if (!targetId) return;
    const band = peq.bands.find((b) => b.id === targetId);
    if (!band) return;
    e.preventDefault();
    const factor = e.deltaY < 0 ? 1.12 : 1 / 1.12;
    const nextQ = Math.min(20, Math.max(0.15, Math.round(band.q * factor * 100) / 100));
    onUpdateBand(band.id, { q: nextQ }, true);
  };

  const handleDoubleClick = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const hit = findBandAt(e.clientX, e.clientY);
    if (hit) {
      onUpdateBand(hit.id, { enabled: !hit.enabled }, true);
      return;
    }
    const canvas = canvasRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    const { x0, y0, pw, ph } = getPlotRect(rect.width, rect.height);
    const freq = Math.round(xToFreq(e.clientX - rect.left, x0, pw));
    const gain = Math.round(yToDb(e.clientY - rect.top, y0, ph) * 10) / 10;
    onAddBandAt(freq, gain, 'PK', 1.6);
  };

  const handleContextMenu = (e: React.MouseEvent<HTMLCanvasElement>) => {
    e.preventDefault();
    const hit = findBandAt(e.clientX, e.clientY);
    if (hit && peq.bands.length > 1) {
      onDeleteBand(hit.id);
    }
  };

  const selectedBand = peq.bands.find((b) => b.id === selectedBandId) ?? null;
  const selectedBandRef = useRef<PeqBand | null>(selectedBand);
  selectedBandRef.current = selectedBand;
  const selectedIdx = selectedBand ? peq.bands.findIndex((b) => b.id === selectedBand.id) + 1 : 0;
  // Anti-occlusion placement: place dock at bottom when selected node is >= -6.5 dB, move to top-center when node is deeply cut
  const dockAtTop = selectedBand ? selectedBand.gain < -6.5 : false;
  const selectedNoGain = selectedBand
    ? selectedBand.filter_type === 'LPQ' ||
      selectedBand.filter_type === 'HPQ' ||
      selectedBand.filter_type === 'NO' ||
      selectedBand.filter_type === 'BP' ||
      selectedBand.filter_type === 'AP'
    : false;

  const freqNorm = selectedBand ? (Math.log10(Math.max(20, Math.min(20000, selectedBand.freq))) - LOG_MIN) / (LOG_MAX - LOG_MIN) : 0.5;
  const gainNorm = selectedBand ? (selectedBand.gain + 18) / 36 : 0.5;
  const qLogMin = Math.log10(0.2);
  const qLogMax = Math.log10(18);
  const qNorm = selectedBand ? (Math.log10(Math.max(0.2, Math.min(18, selectedBand.q))) - qLogMin) / (qLogMax - qLogMin) : 0.5;

  return (
    <section className="peq-hero" ref={containerRef} aria-label="参量均衡器交互式频响曲线">
      <canvas
        ref={canvasRef}
        className="peq-canvas"
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerLeave={() => {
          setHoveredBandId(null);
          setCursorInfo(null);
        }}
        onWheel={handleWheel}
        onDoubleClick={handleDoubleClick}
        onContextMenu={handleContextMenu}
      />

      {/* Quiet Top Overlay Toolbar */}
      <div className="peq-overlay-bar">
        <div className="peq-overlay-group">
          <button
            type="button"
            className={`chip ${showRta ? 'on' : ''}`}
            onClick={() => onUpdateUiPrefs({ showRta: !showRta })}
          >
            RTA 频谱
          </button>
          <button
            type="button"
            className={`chip ${showPhase ? 'on' : ''}`}
            onClick={() => onUpdateUiPrefs({ showPhase: !showPhase })}
          >
            相位
          </button>
          <button
            type="button"
            className={`chip ${showBandFill ? 'on-gold' : ''}`}
            onClick={() => onUpdateUiPrefs({ showBandFill: !showBandFill })}
          >
            包络
          </button>
          {autoEqOverlay && (
            <button
              type="button"
              className={`chip ${showAutoEq ? 'on' : ''}`}
              onClick={() => setShowAutoEq((v) => !v)}
            >
              <Sparkles size={11} />
              {autoEqOverlay.headphone_name}
              {autoEqOverlay.rmse_after_db !== undefined && (
                <span className="mono" style={{ color: 'var(--accent-emerald)' }}>
                  RMSE {autoEqOverlay.rmse_after_db}dB
                </span>
              )}
            </button>
          )}
        </div>

        <div className="peq-overlay-group">
          {liveSweepFreq !== null && (
            <button
              type="button"
              className="chip on"
              style={{ fontWeight: 700 }}
              onClick={() => onAddBandAt(liveSweepFreq, -4.5, 'PK', 5.0)}
              title="在当前扫频听到的齿音/共振峰位置直接添加一个高精度削峰滤波点"
            >
              <Crosshair size={11} />
              + 削峰 {liveSweepFreq}Hz
            </button>
          )}
          {cursorInfo && !draggingId && (
            <span className="chip mono" style={{ cursor: 'default', color: 'var(--text-muted)' }}>
              {Math.round(cursorInfo.freq)} Hz · {cursorInfo.db >= 0 ? '+' : ''}
              {cursorInfo.db.toFixed(1)} dB
            </span>
          )}
          <button
            type="button"
            className="chip on-gold"
            onClick={() => onAddBandAt(1000, 0, 'PK', 1.41)}
            title="新增一个参量均衡频段（也可双击画布空白处）"
          >
            <Plus size={11} />
            频段
          </button>
        </div>
      </div>

      {/* Pro-Q 4 Inspired Floating Smoked-Glass Capsule with Tactile SVG Rotary Arc Knobs */}
      {selectedBand && (
        <div
          className="band-float-dock"
          style={dockAtTop ? { top: 44 } : { bottom: 32 }}
          aria-label="当前选中频段旋钮控制"
        >
          <span
            className="mono"
            style={{
              width: 20,
              height: 20,
              borderRadius: '50%',
              display: 'grid',
              placeItems: 'center',
              fontSize: 10,
              fontWeight: 700,
              background: selectedBand.enabled ? 'var(--accent-gold)' : 'var(--bg-hover)',
              color: selectedBand.enabled ? 'var(--text-on-accent)' : 'var(--text-muted)',
              flexShrink: 0,
            }}
          >
            {selectedIdx}
          </span>

          <div style={{ display: 'inline-flex', gap: 1 }}>
            {QUICK_FILTER_TYPES.map((ft) => (
              <button
                key={ft.id}
                type="button"
                className={`band-float-pill mono ${selectedBand.filter_type === ft.id ? 'active' : ''}`}
                onClick={() => onUpdateBand(selectedBand.id, { filter_type: ft.id }, true)}
                title={`切换滤波器类型：${ft.id}`}
              >
                {ft.label}
              </button>
            ))}
          </div>

          <span className="band-float-sep" />

          <RotaryKnob
            label="FREQ"
            valueDisplay={
              selectedBand.freq >= 1000
                ? `${(selectedBand.freq / 1000).toFixed(2)}k`
                : `${Math.round(selectedBand.freq)}Hz`
            }
            norm={freqNorm}
            accentColor="var(--accent-gold)"
            onDelta={(delta, commit) => {
              const b = selectedBandRef.current;
              if (!b) return;
              const curN = (Math.log10(Math.max(20, Math.min(20000, b.freq))) - LOG_MIN) / (LOG_MAX - LOG_MIN);
              const nextN = Math.min(1, Math.max(0, curN + delta));
              const nextF = Math.round(Math.pow(10, LOG_MIN + nextN * (LOG_MAX - LOG_MIN)) * 10) / 10;
              onUpdateBand(b.id, { freq: Math.min(20000, Math.max(20, nextF)) }, commit);
            }}
            onReset={() => onUpdateBand(selectedBand.id, { freq: 1000 }, true)}
          />

          <RotaryKnob
            label="GAIN"
            valueDisplay={`${selectedBand.gain >= 0 ? '+' : ''}${selectedBand.gain.toFixed(1)}dB`}
            norm={gainNorm}
            bipolar
            disabled={selectedNoGain}
            accentColor={selectedBand.gain < -0.05 ? 'var(--accent-cyan)' : 'var(--accent-gold-bright)'}
            onDelta={(delta, commit) => {
              const b = selectedBandRef.current;
              if (!b) return;
              const nextG = Math.round(Math.min(18, Math.max(-18, b.gain + delta * 36)) * 20) / 20;
              onUpdateBand(b.id, { gain: nextG }, commit);
            }}
            onReset={() => onUpdateBand(selectedBand.id, { gain: 0 }, true)}
          />

          <RotaryKnob
            label="Q"
            valueDisplay={selectedBand.q.toFixed(2)}
            norm={qNorm}
            accentColor="var(--accent-cyan)"
            onDelta={(delta, commit) => {
              const b = selectedBandRef.current;
              if (!b) return;
              const curN = (Math.log10(Math.max(0.2, Math.min(18, b.q))) - qLogMin) / (qLogMax - qLogMin);
              const nextN = Math.min(1, Math.max(0, curN + delta));
              const nextQ = Math.round(Math.pow(10, qLogMin + nextN * (qLogMax - qLogMin)) * 100) / 100;
              onUpdateBand(b.id, { q: Math.min(18, Math.max(0.2, nextQ)) }, commit);
            }}
            onReset={() => onUpdateBand(selectedBand.id, { q: 1.41 }, true)}
          />

          <span className="band-float-sep" />

          <button
            type="button"
            className={`band-float-pill ${selectedBand.enabled ? 'active' : ''}`}
            onClick={() => onUpdateBand(selectedBand.id, { enabled: !selectedBand.enabled }, true)}
            title={selectedBand.enabled ? '旁通此频段' : '启用此频段'}
            aria-label={selectedBand.enabled ? '旁通此频段' : '启用此频段'}
          >
            <Power size={12} />
          </button>
          <button
            type="button"
            className={`band-float-pill ${selectedBand.solo ? 'active' : ''}`}
            style={selectedBand.solo ? { background: 'var(--accent-cyan-dim)', color: 'var(--accent-cyan)' } : undefined}
            onClick={() => onUpdateBand(selectedBand.id, { solo: !selectedBand.solo }, true)}
            title="Solo 独奏监听此频段"
            aria-label="独奏监听此频段"
          >
            <Headphones size={12} />
          </button>
          <button
            type="button"
            className="band-float-pill"
            disabled={peq.bands.length <= 1}
            onClick={() => onDeleteBand(selectedBand.id)}
            title="删除此频段"
            aria-label="删除此频段"
          >
            <Trash2 size={12} />
          </button>
          <button
            type="button"
            className="band-float-pill"
            onClick={() => onSelectBand(null)}
            title="收起悬浮旋钮条（点任意节点重新打开）"
            aria-label="收起悬浮旋钮条"
          >
            <X size={12} />
          </button>
        </div>
      )}
    </section>
  );
};

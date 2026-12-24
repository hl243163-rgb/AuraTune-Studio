import React, { useEffect, useRef, useState } from 'react';
import { Crosshair, Plus, Sparkles } from 'lucide-react';
import type { AutoEqOverlay, PeqBand, PeqConfig, PeqResponse, TelemetryFrame, UiPreferences } from '../types';

interface PeqCanvasProps {
  peq: PeqConfig;
  response: PeqResponse;
  selectedBandId: string | null;
  telemetryRef: React.MutableRefObject<TelemetryFrame | null>;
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
const PAD_R = 40;
const PAD_T = 36;
const PAD_B = 26;

const FREQ_TICKS = [20, 30, 50, 100, 200, 300, 500, 1000, 2000, 3000, 5000, 8000, 10000, 16000, 20000];
const DB_TICKS = [18, 12, 6, 0, -6, -12, -18];

function formatFreq(f: number): string {
  if (f >= 1000) {
    const k = f / 1000;
    return k >= 10 ? `${k.toFixed(1)}k` : `${k.toFixed(k % 1 === 0 ? 0 : 1)}k`;
  }
  return `${Math.round(f)}`;
}

export const PeqCanvas: React.FC<PeqCanvasProps> = ({
  peq,
  response,
  selectedBandId,
  telemetryRef,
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

  // Store latest props in refs so 60fps rAF loop stays allocation-light and rock-solid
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
  };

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

  // High-DPI 60fps acoustic rendering loop
  useEffect(() => {
    let raf = 0;
    let lastSweepPush = 0;

    const draw = (now: number) => {
      const canvas = canvasRef.current;
      const container = containerRef.current;
      if (!canvas || !container) {
        raf = requestAnimationFrame(draw);
        return;
      }

      const rect = container.getBoundingClientRect();
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const w = Math.max(300, Math.floor(rect.width));
      const h = Math.max(200, Math.floor(rect.height));

      if (canvas.width !== Math.floor(w * dpr) || canvas.height !== Math.floor(h * dpr)) {
        canvas.width = Math.floor(w * dpr);
        canvas.height = Math.floor(h * dpr);
      }

      const ctx = canvas.getContext('2d');
      if (!ctx) {
        raf = requestAnimationFrame(draw);
        return;
      }

      ctx.save();
      ctx.scale(dpr, dpr);
      ctx.clearRect(0, 0, w, h);

      const {
        peq: curPeq,
        response: resp,
        selectedBandId: selId,
        hoveredBandId: hovId,
        autoEqOverlay: aeq,
        bypass: isBypass,
        showRta: drawRta,
        showPhase: drawPhase,
        showAutoEq: drawAeq,
        showBandFill: drawFill,
      } = propsRef.current;

      const { x0, y0, pw, ph } = getPlotRect(w, h);
      const zeroY = dbToY(0, y0, ph);

      // 1. Acoustic Grid (Log Frequency & dB)
      ctx.lineWidth = 1;
      ctx.font = '10px "JetBrains Mono", Consolas, monospace';
      ctx.textBaseline = 'middle';

      for (const db of DB_TICKS) {
        const y = Math.round(dbToY(db, y0, ph)) + 0.5;
        ctx.strokeStyle = db === 0 ? 'rgba(255,255,255,0.22)' : 'rgba(255,255,255,0.06)';
        ctx.beginPath();
        ctx.moveTo(x0, y);
        ctx.lineTo(x0 + pw, y);
        ctx.stroke();

        ctx.fillStyle = db === 0 ? '#cbd5e1' : '#647188';
        ctx.textAlign = 'right';
        ctx.fillText(`${db > 0 ? '+' : ''}${db}`, x0 - 7, y);
      }

      for (const f of FREQ_TICKS) {
        const x = Math.round(freqToX(f, x0, pw)) + 0.5;
        const major = f === 100 || f === 1000 || f === 10000;
        ctx.strokeStyle = major ? 'rgba(255,255,255,0.14)' : 'rgba(255,255,255,0.05)';
        ctx.beginPath();
        ctx.moveTo(x, y0);
        ctx.lineTo(x, y0 + ph);
        ctx.stroke();

        if (pw < 640 && (f === 300 || f === 3000 || f === 16000)) continue;
        ctx.fillStyle = major ? '#a6b3c8' : '#606d84';
        ctx.textAlign = 'center';
        ctx.fillText(formatFreq(f), x, y0 + ph + 13);
      }

      // Clip interior plot area for spectra & curves
      ctx.save();
      ctx.beginPath();
      ctx.rect(x0, y0, pw, ph);
      ctx.clip();

      // 2. Real-Time Pre/Post RTA Spectrum Analyzer
      const tel = telemetryRef.current;
      if (drawRta && tel && tel.freqs?.length > 1) {
        const rtaToY = (dbVal: number) => {
          // Map -90 dBFS .. 0 dBFS into plot height
          const norm = Math.min(1, Math.max(0, (dbVal - -90) / 90));
          return y0 + ph - norm * ph;
        };

        // Pre-EQ ghost outline
        ctx.beginPath();
        for (let i = 0; i < tel.freqs.length; i++) {
          const px = freqToX(tel.freqs[i], x0, pw);
          const py = rtaToY(tel.pre_rta[i]);
          if (i === 0) ctx.moveTo(px, py);
          else ctx.lineTo(px, py);
        }
        ctx.strokeStyle = 'rgba(148, 163, 184, 0.25)';
        ctx.lineWidth = 1;
        ctx.stroke();

        // Post-EQ luminous translucent gradient fill
        ctx.beginPath();
        ctx.moveTo(x0, y0 + ph);
        for (let i = 0; i < tel.freqs.length; i++) {
          const px = freqToX(tel.freqs[i], x0, pw);
          const py = rtaToY(tel.post_rta[i]);
          ctx.lineTo(px, py);
        }
        ctx.lineTo(x0 + pw, y0 + ph);
        ctx.closePath();
        const rtaGrad = ctx.createLinearGradient(0, y0, 0, y0 + ph);
        rtaGrad.addColorStop(0, 'rgba(56, 217, 245, 0.28)');
        rtaGrad.addColorStop(0.55, 'rgba(56, 217, 245, 0.10)');
        rtaGrad.addColorStop(1, 'rgba(56, 217, 245, 0.01)');
        ctx.fillStyle = rtaGrad;
        ctx.fill();

        // Post-EQ crisp top trace
        ctx.beginPath();
        for (let i = 0; i < tel.freqs.length; i++) {
          const px = freqToX(tel.freqs[i], x0, pw);
          const py = rtaToY(tel.post_rta[i]);
          if (i === 0) ctx.moveTo(px, py);
          else ctx.lineTo(px, py);
        }
        ctx.strokeStyle = 'rgba(56, 217, 245, 0.55)';
        ctx.lineWidth = 1.2;
        ctx.stroke();

        // Peak hold hair-line
        ctx.beginPath();
        for (let i = 0; i < tel.freqs.length; i++) {
          const px = freqToX(tel.freqs[i], x0, pw);
          const py = rtaToY(tel.peak_rta[i]);
          if (i === 0) ctx.moveTo(px, py);
          else ctx.lineTo(px, py);
        }
        ctx.strokeStyle = 'rgba(56, 217, 245, 0.22)';
        ctx.lineWidth = 1;
        ctx.stroke();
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

        if (aeq.target_db?.length) drawCurve(aeq.target_db, 'rgba(56, 217, 245, 0.72)', 1.4, [5, 4]);
        if (aeq.measured_db?.length) drawCurve(aeq.measured_db, 'rgba(167, 139, 250, 0.78)', 1.4, [2, 3]);
        if (aeq.compensated_db?.length) drawCurve(aeq.compensated_db, 'rgba(45, 212, 191, 0.85)', 1.6, []);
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
        ctx.strokeStyle = 'rgba(167, 139, 250, 0.55)';
        ctx.lineWidth = 1.1;
        ctx.stroke();
      }

      // 5. Shaded Active/Hovered Individual Band Curve
      const focusId = hovId || selId;
      if (drawFill && focusId && resp.band_curves[focusId] && resp.freqs.length > 1) {
        const bCurve = resp.band_curves[focusId];
        ctx.beginPath();
        ctx.moveTo(x0, zeroY);
        for (let i = 0; i < resp.freqs.length; i++) {
          ctx.lineTo(freqToX(resp.freqs[i], x0, pw), dbToY(bCurve[i], y0, ph));
        }
        ctx.lineTo(x0 + pw, zeroY);
        ctx.closePath();
        ctx.fillStyle = 'rgba(245, 184, 81, 0.14)';
        ctx.fill();

        ctx.beginPath();
        for (let i = 0; i < resp.freqs.length; i++) {
          const px = freqToX(resp.freqs[i], x0, pw);
          const py = dbToY(bCurve[i], y0, ph);
          if (i === 0) ctx.moveTo(px, py);
          else ctx.lineTo(px, py);
        }
        ctx.strokeStyle = 'rgba(245, 184, 81, 0.5)';
        ctx.lineWidth = 1.2;
        ctx.stroke();
      }

      // 6. Auto-Preamp Headroom Line
      if (Math.abs(resp.effective_preamp_db) > 0.05 && curPeq.enabled && !isBypass) {
        const py = dbToY(resp.effective_preamp_db, y0, ph);
        ctx.save();
        ctx.setLineDash([4, 4]);
        ctx.strokeStyle = 'rgba(45, 212, 191, 0.45)';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(x0, py);
        ctx.lineTo(x0 + pw, py);
        ctx.stroke();
        ctx.fillStyle = '#2dd4bf';
        ctx.textAlign = 'right';
        ctx.fillText(`Preamp ${resp.effective_preamp_db.toFixed(1)} dB`, x0 + pw - 6, py - 8);
        ctx.restore();
      }

      // 7. Combined Total PEQ Magnitude Curve (Raw Shape + Gold Glow)
      if (resp.freqs.length > 1) {
        const magArr = resp.raw_mag_db;
        // Subtle area fill under combined EQ curve relative to 0 dB
        ctx.beginPath();
        ctx.moveTo(x0, zeroY);
        for (let i = 0; i < resp.freqs.length; i++) {
          ctx.lineTo(freqToX(resp.freqs[i], x0, pw), dbToY(magArr[i], y0, ph));
        }
        ctx.lineTo(x0 + pw, zeroY);
        ctx.closePath();
        ctx.fillStyle = isBypass || !curPeq.enabled ? 'rgba(148,163,184,0.06)' : 'rgba(245, 184, 81, 0.09)';
        ctx.fill();

        // Main luminous gold line
        ctx.save();
        ctx.beginPath();
        for (let i = 0; i < resp.freqs.length; i++) {
          const px = freqToX(resp.freqs[i], x0, pw);
          const py = dbToY(magArr[i], y0, ph);
          if (i === 0) ctx.moveTo(px, py);
          else ctx.lineTo(px, py);
        }
        ctx.strokeStyle = isBypass || !curPeq.enabled ? '#64748b' : '#f5b851';
        ctx.lineWidth = 2.4;
        if (!isBypass && curPeq.enabled) {
          ctx.shadowColor = 'rgba(245, 184, 81, 0.55)';
          ctx.shadowBlur = 10;
        }
        ctx.stroke();
        ctx.restore();
      }

      // 8. Live Signal Generator Sweep Crosshair
      if (tel && tel.gen_enabled && (tel.gen_mode === 'sine' || tel.gen_mode === 'sweep') && tel.sweep_freq >= MIN_F) {
        const sx = freqToX(tel.sweep_freq, x0, pw);
        ctx.save();
        ctx.strokeStyle = '#38d9f5';
        ctx.lineWidth = 1.5;
        ctx.shadowColor = 'rgba(56, 217, 245, 0.7)';
        ctx.shadowBlur = 8;
        ctx.beginPath();
        ctx.moveTo(sx, y0);
        ctx.lineTo(sx, y0 + ph);
        ctx.stroke();
        ctx.fillStyle = '#38d9f5';
        ctx.textAlign = sx > x0 + pw - 85 ? 'right' : 'left';
        ctx.fillText(`SWEEP ${Math.round(tel.sweep_freq)} Hz`, sx + (sx > x0 + pw - 85 ? -6 : 6), y0 + 14);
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

      // Right axis phase labels if enabled
      if (drawPhase) {
        ctx.fillStyle = 'rgba(167, 139, 250, 0.75)';
        ctx.textAlign = 'left';
        ctx.fillText('+180°', x0 + pw + 5, y0 + 4);
        ctx.fillText('0°', x0 + pw + 5, y0 + ph / 2);
        ctx.fillText('-180°', x0 + pw + 5, y0 + ph - 4);
      }

      // 9. Interactive Draggable PEQ Control Nodes
      curPeq.bands.forEach((band, idx) => {
        const bx = freqToX(band.freq, x0, pw);
        const by = dbToY(band.filter_type === 'LPQ' || band.filter_type === 'HPQ' || band.filter_type === 'NO' || band.filter_type === 'BP' || band.filter_type === 'AP' ? 0 : band.gain, y0, ph);
        const isSel = band.id === selId;
        const isHov = band.id === hovId;
        const active = band.enabled && curPeq.enabled && !isBypass;

        // Halo for selected/hovered node
        if (isSel || isHov) {
          ctx.beginPath();
          ctx.arc(bx, by, isSel ? 13 : 11, 0, Math.PI * 2);
          ctx.fillStyle = isSel ? 'rgba(245, 184, 81, 0.24)' : 'rgba(56, 217, 245, 0.2)';
          ctx.fill();
        }

        // Node circle
        ctx.beginPath();
        ctx.arc(bx, by, isSel ? 8.5 : 7, 0, Math.PI * 2);
        ctx.fillStyle = !active ? '#232a3a' : band.solo ? '#38d9f5' : isSel ? '#f5b851' : '#171d2c';
        ctx.fill();
        ctx.lineWidth = isSel ? 2 : 1.6;
        ctx.strokeStyle = !active ? '#4b5563' : band.solo ? '#7de8fb' : '#f5b851';
        ctx.stroke();

        // Band index number inside node
        ctx.fillStyle = isSel && active ? '#0b0e14' : active ? '#f8fafc' : '#64748b';
        ctx.font = 'bold 9.5px "JetBrains Mono", Consolas, monospace';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(String(idx + 1), bx, by + 0.5);
      });

      ctx.restore();
      raf = requestAnimationFrame(draw);
    };

    raf = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(raf);
  }, [telemetryRef]);

  // Hit-testing helper for pointer events
  const findBandAt = (clientX: number, clientY: number): PeqBand | null => {
    const canvas = canvasRef.current;
    if (!canvas) return null;
    const rect = canvas.getBoundingClientRect();
    const x = clientX - rect.left;
    const y = clientY - rect.top;
    const { x0, y0, pw, ph } = getPlotRect(rect.width, rect.height);

    let best: PeqBand | null = null;
    let bestDist = 16;
    for (const band of peq.bands) {
      const bx = freqToX(band.freq, x0, pw);
      const by = dbToY(
        band.filter_type === 'LPQ' || band.filter_type === 'HPQ' || band.filter_type === 'NO' || band.filter_type === 'BP' || band.filter_type === 'AP'
          ? 0
          : band.gain,
        y0,
        ph
      );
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

  const activeBand = peq.bands.find((b) => b.id === (draggingId || hoveredBandId || selectedBandId));

  return (
    <section className="panel peq-hero" ref={containerRef} aria-label="参量均衡器交互式频响曲线">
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

      {/* Top Overlay Toolbar */}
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
            相位曲线
          </button>
          <button
            type="button"
            className={`chip ${showBandFill ? 'on-gold' : ''}`}
            onClick={() => onUpdateUiPrefs({ showBandFill: !showBandFill })}
          >
            单段包络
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
              style={{ borderColor: '#38d9f5', color: '#38d9f5', fontWeight: 700 }}
              onClick={() => onAddBandAt(liveSweepFreq, -4.5, 'PK', 5.0)}
              title="在当前扫频听到的齿音/共振峰位置直接添加一个高精度削峰滤波点"
            >
              <Crosshair size={11} />
              + 削峰 {liveSweepFreq}Hz
            </button>
          )}
          <span className="chip mono" style={{ cursor: 'default', color: 'var(--text-secondary)' }}>
            {activeBand
              ? `${activeBand.filter_type} · ${activeBand.freq}Hz · ${activeBand.gain >= 0 ? '+' : ''}${activeBand.gain.toFixed(1)}dB · Q ${activeBand.q.toFixed(2)}`
              : cursorInfo
                ? `${Math.round(cursorInfo.freq)} Hz · ${cursorInfo.db >= 0 ? '+' : ''}${cursorInfo.db.toFixed(1)} dB`
                : '拖拽节点调音 · 滚轮调 Q · 双击空白新增频段 · 右键删除'}
          </span>
          <button
            type="button"
            className="chip on-gold"
            onClick={() => onAddBandAt(1000, 0, 'PK', 1.41)}
            title="新增一个参量均衡频段"
          >
            <Plus size={11} />
            频段
          </button>
        </div>
      </div>
    </section>
  );
};

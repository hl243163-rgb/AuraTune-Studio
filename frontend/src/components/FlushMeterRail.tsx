import React, { useEffect, useRef } from 'react';
import { RotateCcw } from 'lucide-react';
import type { TelemetryFrame } from '../types';

interface FlushMeterRailProps {
  subscribeTelemetry: (cb: (frame: TelemetryFrame) => void) => () => void;
  onResetPeaks: () => void;
}

const DB_MIN = -60;
const DB_MAX = 0;

function dbToPct(db: number): number {
  const clamped = Math.min(DB_MAX, Math.max(DB_MIN, db));
  return ((clamped - DB_MIN) / (DB_MAX - DB_MIN)) * 100;
}

/** Ultra-slim flush right-edge mastering stereo peak meter driven via direct DOM refs (0 React re-renders). */
export const FlushMeterRail: React.FC<FlushMeterRailProps> = React.memo(({ subscribeTelemetry, onResetPeaks }) => {
  const peakLRef = useRef<HTMLDivElement>(null);
  const rmsLRef = useRef<HTMLDivElement>(null);
  const holdLRef = useRef<HTMLDivElement>(null);
  const peakRRef = useRef<HTMLDivElement>(null);
  const rmsRRef = useRef<HTMLDivElement>(null);
  const holdRRef = useRef<HTMLDivElement>(null);
  const resetBtnRef = useRef<HTMLButtonElement>(null);
  const clipLabelRef = useRef<HTMLSpanElement>(null);
  const iconWrapRef = useRef<HTMLSpanElement>(null);
  const maxHoldRef = useRef<HTMLSpanElement>(null);

  useEffect(() => {
    let lastDraw = 0;
    let prevTpL = '';
    let prevRmsL = '';
    let prevTpR = '';
    let prevRmsR = '';
    let prevHoldL = '';
    let prevHoldR = '';
    let prevClips = -1;
    let prevMaxTxt = '';
    let prevMaxHot = false;

    const apply = (frame: TelemetryFrame) => {
      const now = performance.now();
      if (now - lastDraw < 45) return;
      lastDraw = now;

      const m = frame.meters;
      if (!m) return;
      const tpL = `inset(${(100 - dbToPct(m.true_peak_l_db ?? -100)).toFixed(1)}% 0 0 0)`;
      const tpR = `inset(${(100 - dbToPct(m.true_peak_r_db ?? -100)).toFixed(1)}% 0 0 0)`;
      const rmsL = `inset(${(100 - dbToPct(m.rms_l_db ?? -100)).toFixed(1)}% 0 0 0)`;
      const rmsR = `inset(${(100 - dbToPct(m.rms_r_db ?? -100)).toFixed(1)}% 0 0 0)`;
      const holdL = m.peak_hold_l_db ?? -100;
      const holdR = m.peak_hold_r_db ?? -100;
      const holdLStr = holdL > -59 ? `${dbToPct(holdL).toFixed(1)}%` : 'none';
      const holdRStr = holdR > -59 ? `${dbToPct(holdR).toFixed(1)}%` : 'none';
      const clips = m.clip_count ?? 0;
      const maxHold = Math.max(holdL, holdR);
      const maxTxt = maxHold > -59 ? maxHold.toFixed(0) : '—';
      const maxHot = maxHold > -1;

      if (tpL !== prevTpL && peakLRef.current) {
        prevTpL = tpL;
        peakLRef.current.style.clipPath = tpL;
      }
      if (rmsL !== prevRmsL && rmsLRef.current) {
        prevRmsL = rmsL;
        rmsLRef.current.style.clipPath = rmsL;
      }
      if (tpR !== prevTpR && peakRRef.current) {
        prevTpR = tpR;
        peakRRef.current.style.clipPath = tpR;
      }
      if (rmsR !== prevRmsR && rmsRRef.current) {
        prevRmsR = rmsR;
        rmsRRef.current.style.clipPath = rmsR;
      }

      if (holdLStr !== prevHoldL && holdLRef.current) {
        prevHoldL = holdLStr;
        if (holdLStr === 'none') {
          holdLRef.current.style.display = 'none';
        } else {
          holdLRef.current.style.display = 'block';
          holdLRef.current.style.bottom = holdLStr;
        }
      }
      if (holdRStr !== prevHoldR && holdRRef.current) {
        prevHoldR = holdRStr;
        if (holdRStr === 'none') {
          holdRRef.current.style.display = 'none';
        } else {
          holdRRef.current.style.display = 'block';
          holdRRef.current.style.bottom = holdRStr;
        }
      }

      if (clips !== prevClips) {
        prevClips = clips;
        if (resetBtnRef.current) {
          resetBtnRef.current.classList.toggle('clip', clips > 0);
          resetBtnRef.current.title = clips > 0 ? `发生 ${clips} 次削波，点击清零` : '点击清零峰值保持';
        }
        if (clipLabelRef.current) clipLabelRef.current.style.display = clips > 0 ? 'inline' : 'none';
        if (iconWrapRef.current) iconWrapRef.current.style.display = clips > 0 ? 'none' : 'inline-flex';
      }

      if ((maxTxt !== prevMaxTxt || maxHot !== prevMaxHot) && maxHoldRef.current) {
        prevMaxTxt = maxTxt;
        prevMaxHot = maxHot;
        maxHoldRef.current.textContent = maxTxt;
        maxHoldRef.current.style.color = maxHot ? 'var(--accent-crimson)' : 'var(--text-muted)';
      }
    };

    return subscribeTelemetry(apply);
  }, [subscribeTelemetry]);

  return (
    <aside className="flush-meter-rail" aria-label="实时立体声真峰值电平表">
      <button
        ref={resetBtnRef}
        type="button"
        className="flush-meter-reset mono"
        onClick={onResetPeaks}
        title="点击清零峰值保持"
      >
        <span ref={clipLabelRef} style={{ display: 'none' }}>CLIP</span>
        <span ref={iconWrapRef} style={{ display: 'inline-flex' }}>
          <RotateCcw size={10} />
        </span>
      </button>

      <div className="flush-meter-bars">
        <div className="meter-track">
          <div ref={peakLRef} className="meter-peak-bar" style={{ clipPath: 'inset(100% 0 0 0)' }} />
          <div ref={rmsLRef} className="meter-rms" style={{ clipPath: 'inset(100% 0 0 0)' }} />
          <div ref={holdLRef} className="meter-hold" style={{ display: 'none', bottom: '0%' }} />
        </div>
        <div className="meter-track">
          <div ref={peakRRef} className="meter-peak-bar" style={{ clipPath: 'inset(100% 0 0 0)' }} />
          <div ref={rmsRRef} className="meter-rms" style={{ clipPath: 'inset(100% 0 0 0)' }} />
          <div ref={holdRRef} className="meter-hold" style={{ display: 'none', bottom: '0%' }} />
        </div>
      </div>

      <span
        ref={maxHoldRef}
        className="mono"
        style={{
          fontSize: 9.5,
          color: 'var(--text-muted)',
          textAlign: 'center',
          lineHeight: 1.1,
        }}
        title="最高瞬时真峰值 (dBTP)"
      >
        —
      </span>
    </aside>
  );
});

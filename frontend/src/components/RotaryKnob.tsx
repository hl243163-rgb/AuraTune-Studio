import React, { useRef } from 'react';

interface RotaryKnobProps {
  label: string;
  valueDisplay: string;
  /** Normalized 0..1 position for arc rendering */
  norm: number;
  /** Optional bipolar mode (draws arc from center 0.5 outward, ideal for Gain) */
  bipolar?: boolean;
  disabled?: boolean;
  accentColor?: string;
  onDelta: (normDelta: number, commit: boolean) => void;
  onReset?: () => void;
  title?: string;
}

const RADIUS = 11;
const CIRC = 2 * Math.PI * RADIUS;
// 270-degree sweep from 135 deg to 405 deg
const ARC_SPAN = CIRC * 0.75;

/**
 * Tactile precision SVG rotary arc dial inspired by flagship studio mastering hardware.
 * Supports vertical pointer drag, Shift fine-tune, mouse wheel, and double-click reset.
 */
export const RotaryKnob: React.FC<RotaryKnobProps> = ({
  label,
  valueDisplay,
  norm,
  bipolar = false,
  disabled = false,
  accentColor = 'var(--accent-gold)',
  onDelta,
  onReset,
  title,
}) => {
  const dragRef = useRef<{ startY: number; lastY: number } | null>(null);
  const clamped = Math.min(1, Math.max(0, norm));

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (disabled || e.button !== 0) return;
    e.stopPropagation();
    dragRef.current = { startY: e.clientY, lastY: e.clientY };
    (e.currentTarget as HTMLDivElement).setPointerCapture(e.pointerId);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!dragRef.current || disabled) return;
    e.stopPropagation();
    const dy = dragRef.current.lastY - e.clientY;
    if (Math.abs(dy) < 0.5) return;
    dragRef.current.lastY = e.clientY;
    const scale = e.shiftKey ? 0.0014 : 0.0052;
    onDelta(dy * scale, false);
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!dragRef.current) return;
    e.stopPropagation();
    dragRef.current = null;
    onDelta(0, true);
    try {
      (e.currentTarget as HTMLDivElement).releasePointerCapture(e.pointerId);
    } catch {
      /* ignore */
    }
  };

  const handleWheel = (e: React.WheelEvent<HTMLDivElement>) => {
    if (disabled) return;
    e.preventDefault();
    e.stopPropagation();
    const step = (e.shiftKey ? 0.008 : 0.025) * (e.deltaY < 0 ? 1 : -1);
    onDelta(step, true);
  };

  // Arc math for unipolar (0..norm) vs bipolar (0.5..norm)
  const startFrac = bipolar ? Math.min(0.5, clamped) : 0;
  const endFrac = bipolar ? Math.max(0.5, clamped) : clamped;
  const activeLen = Math.max(0.001, (endFrac - startFrac) * ARC_SPAN);
  const startAngleDeg = 135 + startFrac * 270;
  const pointerAngleRad = ((135 + clamped * 270) * Math.PI) / 180;
  const dotX = 16 + Math.cos(pointerAngleRad) * 7.2;
  const dotY = 16 + Math.sin(pointerAngleRad) * 7.2;

  return (
    <div
      role="slider"
      tabIndex={disabled ? -1 : 0}
      aria-label={label}
      aria-valuetext={valueDisplay}
      aria-disabled={disabled}
      title={title || `${label}：上下拖拽或滚轮调节（Shift 精调，双击复位）`}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      onWheel={handleWheel}
      onDoubleClick={(e) => {
        e.stopPropagation();
        if (!disabled && onReset) onReset();
      }}
      style={{
        display: 'inline-flex',
        alignItems: 'center',
        gap: 6,
        cursor: disabled ? 'not-allowed' : 'ns-resize',
        opacity: disabled ? 0.42 : 1,
        userSelect: 'none',
        padding: '1px 2px',
      }}
    >
      <svg width="28" height="28" viewBox="0 0 32 32" style={{ flexShrink: 0 }}>
        {/* Background 270° track */}
        <circle
          cx="16"
          cy="16"
          r={RADIUS}
          fill="var(--bg-input)"
          stroke="var(--border-subtle)"
          strokeWidth="2.4"
          strokeDasharray={`${ARC_SPAN.toFixed(2)} ${CIRC.toFixed(2)}`}
          strokeLinecap="round"
          transform="rotate(135 16 16)"
        />
        {/* Active luminous value arc */}
        <circle
          cx="16"
          cy="16"
          r={RADIUS}
          fill="none"
          stroke={accentColor}
          strokeWidth="2.5"
          strokeDasharray={`${activeLen.toFixed(2)} ${CIRC.toFixed(2)}`}
          strokeLinecap="round"
          transform={`rotate(${startAngleDeg.toFixed(1)} 16 16)`}
        />
        {/* Machined center indicator dot */}
        <circle cx={dotX.toFixed(1)} cy={dotY.toFixed(1)} r="1.7" fill="var(--text-primary)" />
      </svg>

      <div style={{ display: 'grid', lineHeight: 1.15, minWidth: 42 }}>
        <span style={{ fontSize: 9, fontWeight: 700, letterSpacing: '0.07em', color: 'var(--text-muted)' }}>
          {label}
        </span>
        <span className="mono" style={{ fontSize: 11, fontWeight: 600, color: 'var(--text-primary)', whiteSpace: 'nowrap' }}>
          {valueDisplay}
        </span>
      </div>
    </div>
  );
};

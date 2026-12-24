import React from 'react';

interface RangeSliderProps {
  id?: string;
  label?: string;
  valueText?: string;
  min: number;
  max: number;
  step?: number;
  value: number;
  disabled?: boolean;
  className?: string;
  onChange: (value: number) => void;
  onCommit?: (value: number) => void;
}

export const RangeSlider: React.FC<RangeSliderProps> = ({
  id,
  label,
  valueText,
  min,
  max,
  step = 0.1,
  value,
  disabled,
  className = '',
  onChange,
  onCommit,
}) => {
  const clamped = Math.min(max, Math.max(min, value));
  const style = {
    '--attr-min': min,
    '--attr-max': max,
    '--control-value': clamped,
  } as React.CSSProperties;

  return (
    <input
      id={id}
      type="range"
      min={min}
      max={max}
      step={step}
      value={clamped}
      disabled={disabled}
      className={className}
      style={style}
      aria-label={label}
      aria-valuetext={valueText}
      onChange={(e) => onChange(parseFloat(e.target.value))}
      onPointerUp={(e) => onCommit?.(parseFloat((e.target as HTMLInputElement).value))}
      onKeyUp={(e) => onCommit?.(parseFloat((e.target as HTMLInputElement).value))}
    />
  );
};

import React from 'react';

interface MiniWaveformProps {
  peaks?: number[];
  active?: boolean;
  progress?: number; // 0..1
  height?: number;
  className?: string;
}

export const MiniWaveform: React.FC<MiniWaveformProps> = ({
  peaks,
  active = false,
  progress = 0,
  height = 28,
  className = '',
}) => {
  const bars = peaks && peaks.length > 0
    ? peaks
    : [0.2, 0.45, 0.7, 0.4, 0.85, 0.6, 0.3, 0.75, 0.9, 0.5, 0.35, 0.8, 0.65, 0.4, 0.55, 0.3, 0.7, 0.85, 0.5, 0.25];

  const step = Math.max(1, Math.floor(bars.length / 44));
  const sampled: number[] = [];
  for (let i = 0; i < bars.length; i += step) {
    sampled.push(bars[i]);
    if (sampled.length >= 44) break;
  }

  return (
    <div
      className={`flex items-center gap-[2px] select-none ${className}`}
      style={{ height }}
    >
      {sampled.map((v, i) => {
        const pct = i / Math.max(1, sampled.length - 1);
        const played = active && pct <= progress;
        const hPct = Math.max(14, Math.round(v * 100));
        return (
          <div
            key={i}
            className={`flex-1 min-w-[2px] rounded-full transition-colors duration-150 ${
              played
                ? 'bg-indigo-600 dark:bg-indigo-400'
                : active
                  ? 'bg-indigo-300/70 dark:bg-indigo-500/35'
                  : 'bg-slate-300 dark:bg-slate-700'
            }`}
            style={{ height: `${hPct}%` }}
          />
        );
      })}
    </div>
  );
};

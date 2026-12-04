import React, { useEffect, useRef, useState } from 'react';
import {
  Download,
  Pause,
  Play,
  RotateCcw,
  RotateCw,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { ActiveTrack } from '../types';
import { formatDuration } from '../lib/api';
import { useI18n } from '../lib/i18n';

interface WaveformPlayerProps {
  track: ActiveTrack | null;
  onClose?: () => void;
  dark: boolean;
}

const SPEEDS = [0.75, 1, 1.25, 1.5, 2];

export const WaveformPlayer: React.FC<WaveformPlayerProps> = ({ track, onClose, dark }) => {
  const { tr } = useI18n();
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [playing, setPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [volume, setVolume] = useState(1);
  const [muted, setMuted] = useState(false);
  const [speedIdx, setSpeedIdx] = useState(1);
  const [hoverRatio, setHoverRatio] = useState<number | null>(null);
  const [decodedPeaks, setDecodedPeaks] = useState<number[]>([]);

  const peaks = track?.peaks && track.peaks.length > 10 ? track.peaks : decodedPeaks;

  useEffect(() => {
    setPlaying(false);
    setCurrentTime(0);
    setDuration(track?.duration || 0);
    setDecodedPeaks([]);

    if (!track) return;

    const audio = audioRef.current;
    if (audio) {
      audio.src = track.url;
      audio.playbackRate = SPEEDS[speedIdx];
      audio.volume = muted ? 0 : volume;
      if (track.autoPlay !== false) {
        audio.play().then(() => setPlaying(true)).catch(() => setPlaying(false));
      }
    }

    // If backend didn't supply peaks, decode client-side for crisp waveform
    if (!track.peaks || track.peaks.length < 10) {
      let alive = true;
      fetch(track.url)
        .then((r) => r.arrayBuffer())
        .then((buf) => {
          const ctx = new (window.AudioContext || (window as any).webkitAudioContext)();
          return ctx.decodeAudioData(buf).finally(() => ctx.close().catch(() => {}));
        })
        .then((audioBuf) => {
          if (!alive) return;
          const data = audioBuf.getChannelData(0);
          const bars = 120;
          const step = Math.max(1, Math.floor(data.length / bars));
          const arr: number[] = [];
          let mx = 0.001;
          for (let i = 0; i < bars; i++) {
            let peak = 0;
            const start = i * step;
            const end = Math.min(data.length, start + step);
            for (let j = start; j < end; j += Math.max(1, Math.floor(step / 32))) {
              const v = Math.abs(data[j]);
              if (v > peak) peak = v;
            }
            if (peak > mx) mx = peak;
            arr.push(peak);
          }
          setDecodedPeaks(arr.map((v) => v / mx));
        })
        .catch(() => {
          if (alive) {
            setDecodedPeaks(
              Array.from({ length: 100 }, (_, i) => 0.25 + 0.55 * Math.abs(Math.sin(i * 0.35)))
            );
          }
        });
      return () => {
        alive = false;
      };
    }
  }, [track?.id, track?.url]);

  // Global Space shortcut to play/pause when not typing
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!track) return;
      const tag = (e.target as HTMLElement)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || (e.target as HTMLElement)?.isContentEditable) {
        return;
      }
      if (e.code === 'Space') {
        e.preventDefault();
        togglePlay();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [track, playing]);

  // Draw crisp Retina Canvas waveform
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !track) return;
    const dpr = window.devicePixelRatio || 1;
    const rect = canvas.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    canvas.width = Math.round(rect.width * dpr);
    canvas.height = Math.round(rect.height * dpr);
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.scale(dpr, dpr);
    ctx.clearRect(0, 0, rect.width, rect.height);

    const bars = peaks.length > 0
      ? peaks
      : Array.from({ length: 90 }, (_, i) => 0.2 + 0.5 * Math.abs(Math.sin(i * 0.4)));

    const progress = duration > 0 ? Math.min(1, currentTime / duration) : 0;
    const count = bars.length;
    const gap = 2;
    const barW = Math.max(2, (rect.width - gap * (count - 1)) / count);
    const midY = rect.height / 2;

    for (let i = 0; i < count; i++) {
      const ratio = i / Math.max(1, count - 1);
      const val = Math.max(0.1, bars[i]);
      const h = val * (rect.height - 6);
      const x = i * (barW + gap);
      const y = midY - h / 2;

      const isPlayed = ratio <= progress;
      const isHovered = hoverRatio !== null && ratio <= hoverRatio && !isPlayed;

      if (isPlayed) {
        ctx.fillStyle = dark ? '#818CF8' : '#4F46E5';
      } else if (isHovered) {
        ctx.fillStyle = dark ? 'rgba(129, 140, 248, 0.45)' : 'rgba(79, 70, 229, 0.35)';
      } else {
        ctx.fillStyle = dark ? 'rgba(148, 163, 184, 0.24)' : 'rgba(148, 163, 184, 0.42)';
      }

      ctx.beginPath();
      ctx.roundRect(x, y, barW, h, 2);
      ctx.fill();
    }

    // Playhead line
    if (duration > 0) {
      const px = progress * rect.width;
      ctx.fillStyle = dark ? '#C7D2FE' : '#312E81';
      ctx.fillRect(px - 1, 2, 2, rect.height - 4);
    }
  }, [peaks, currentTime, duration, hoverRatio, dark, track]);

  const togglePlay = () => {
    const audio = audioRef.current;
    if (!audio) return;
    if (audio.paused) {
      audio.play().then(() => setPlaying(true)).catch(() => {});
    } else {
      audio.pause();
      setPlaying(false);
    }
  };

  const seekBy = (delta: number) => {
    const audio = audioRef.current;
    if (!audio) return;
    audio.currentTime = Math.max(0, Math.min(duration || 0, audio.currentTime + delta));
    setCurrentTime(audio.currentTime);
  };

  const handleCanvasClick = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const audio = audioRef.current;
    const canvas = canvasRef.current;
    if (!audio || !canvas || !duration) return;
    const rect = canvas.getBoundingClientRect();
    const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
    audio.currentTime = ratio * duration;
    setCurrentTime(audio.currentTime);
  };

  const cycleSpeed = () => {
    const next = (speedIdx + 1) % SPEEDS.length;
    setSpeedIdx(next);
    if (audioRef.current) {
      audioRef.current.playbackRate = SPEEDS[next];
    }
  };

  if (!track) return null;

  return (
    <div className="fixed bottom-0 left-0 right-0 z-40 border-t border-slate-200/80 dark:border-slate-800/90 bg-white/95 dark:bg-[#101520]/95 backdrop-blur-xl shadow-[0_-8px_30px_rgba(0,0,0,0.06)] dark:shadow-[0_-8px_30px_rgba(0,0,0,0.45)]">
      <audio
        ref={audioRef}
        onTimeUpdate={(e) => setCurrentTime(e.currentTarget.currentTime)}
        onLoadedMetadata={(e) => {
          if (Number.isFinite(e.currentTarget.duration)) {
            setDuration(e.currentTarget.duration);
          }
        }}
        onEnded={() => setPlaying(false)}
        onPause={() => setPlaying(false)}
        onPlay={() => setPlaying(true)}
      />

      <div className="max-w-[1600px] mx-auto px-4 py-2.5 flex items-center gap-4">
        {/* Track Info */}
        <div className="min-w-0 w-44 sm:w-56 shrink-0">
          <div className="text-sm font-semibold text-slate-900 dark:text-slate-100 truncate">
            {track.title}
          </div>
          <div className="text-xs text-slate-500 dark:text-slate-400 truncate flex items-center gap-1.5">
            {track.subtitle && <span className="truncate">{track.subtitle}</span>}
            {track.format && (
              <span className="uppercase font-mono text-[10px] px-1.5 py-0.5 rounded bg-indigo-50 text-indigo-700 dark:bg-indigo-500/15 dark:text-indigo-300 shrink-0">
                {track.format}
              </span>
            )}
          </div>
        </div>

        {/* Transport Controls */}
        <div className="flex items-center gap-1.5 shrink-0">
          <button
            onClick={() => seekBy(-5)}
            title={tr('Lùi 5 giây', 'Rewind 5s')}
            className="p-1.5 rounded-lg text-slate-500 hover:text-slate-900 hover:bg-slate-100 dark:text-slate-400 dark:hover:text-white dark:hover:bg-slate-800 transition"
          >
            <RotateCcw className="w-4 h-4" />
          </button>
          <button
            onClick={togglePlay}
            title={tr('Phát / Tạm dừng (Phím Space)', 'Play / Pause (Space)')}
            className="w-9 h-9 rounded-full bg-indigo-600 hover:bg-indigo-700 dark:bg-indigo-500 dark:hover:bg-indigo-400 text-white flex items-center justify-center shadow-sm transition active:scale-95"
          >
            {playing ? <Pause className="w-4 h-4 fill-current" /> : <Play className="w-4 h-4 fill-current ml-0.5" />}
          </button>
          <button
            onClick={() => seekBy(5)}
            title={tr('Tua tới 5 giây', 'Forward 5s')}
            className="p-1.5 rounded-lg text-slate-500 hover:text-slate-900 hover:bg-slate-100 dark:text-slate-400 dark:hover:text-white dark:hover:bg-slate-800 transition"
          >
            <RotateCw className="w-4 h-4" />
          </button>
        </div>

        {/* Interactive Canvas Waveform */}
        <div className="flex-1 min-w-0 flex items-center gap-3">
          <span className="text-xs font-mono text-slate-500 dark:text-slate-400 w-10 text-right shrink-0">
            {formatDuration(currentTime)}
          </span>
          <canvas
            ref={canvasRef}
            onClick={handleCanvasClick}
            onMouseMove={(e) => {
              const rect = e.currentTarget.getBoundingClientRect();
              setHoverRatio(Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width)));
            }}
            onMouseLeave={() => setHoverRatio(null)}
            className="w-full h-10 cursor-pointer"
          />
          <span className="text-xs font-mono text-slate-500 dark:text-slate-400 w-10 shrink-0">
            {formatDuration(duration)}
          </span>
        </div>

        {/* Speed, Volume, Download */}
        <div className="hidden md:flex items-center gap-2 shrink-0">
          <button
            onClick={cycleSpeed}
            title={tr('Tốc độ phát', 'Playback speed')}
            className="px-2 py-1 rounded-md text-xs font-mono font-medium bg-slate-100 hover:bg-slate-200 text-slate-700 dark:bg-slate-800 dark:hover:bg-slate-700 dark:text-slate-200 transition w-12"
          >
            {SPEEDS[speedIdx]}x
          </button>

          <button
            onClick={() => {
              const next = !muted;
              setMuted(next);
              if (audioRef.current) audioRef.current.volume = next ? 0 : volume;
            }}
            className="p-1.5 rounded-lg text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white"
          >
            {muted || volume === 0 ? <VolumeX className="w-4 h-4" /> : <Volume2 className="w-4 h-4" />}
          </button>
          <input
            type="range"
            min={0}
            max={1}
            step={0.05}
            value={muted ? 0 : volume}
            onChange={(e) => {
              const v = parseFloat(e.target.value);
              setVolume(v);
              setMuted(v === 0);
              if (audioRef.current) audioRef.current.volume = v;
            }}
            className="w-16 h-1 cursor-pointer"
          />
        </div>

        <a
          href={track.url}
          download={`${track.title.replace(/[^\p{L}\p{N}_-]+/gu, '_').slice(0, 48)}.${track.format || 'wav'}`}
          className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-slate-100 hover:bg-slate-200 text-slate-800 dark:bg-slate-800 dark:hover:bg-slate-700 dark:text-slate-100 transition shrink-0"
        >
          <Download className="w-3.5 h-3.5" />
          <span className="hidden sm:inline">{tr('Tải xuống', 'Download')}</span>
        </a>

        {onClose && (
          <button
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
            title={tr('Ẩn trình phát', 'Hide player')}
          >
            <X className="w-4 h-4" />
          </button>
        )}
      </div>
    </div>
  );
};

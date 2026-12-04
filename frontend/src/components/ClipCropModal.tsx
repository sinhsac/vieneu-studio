import React, { useEffect, useRef, useState } from 'react';
import {
  CheckCircle2,
  Loader2,
  Pause,
  Play,
  Repeat,
  Save,
  Scissors,
  X,
  XCircle,
} from 'lucide-react';
import { DatasetClip } from '../types';
import { apiJson } from '../lib/api';
import { useI18n } from '../lib/i18n';

interface ClipCropModalProps {
  datasetId: string;
  clip: DatasetClip;
  onClose: () => void;
  onSaved: (clip: DatasetClip, stats: any) => void;
  notify: (msg: string, type?: 'info' | 'success' | 'error') => void;
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}

function fmt(sec: number): string {
  if (!Number.isFinite(sec) || sec < 0) sec = 0;
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  const cs = Math.floor((sec - Math.floor(sec)) * 100);
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}.${String(cs).padStart(2, '0')}`;
}

export const ClipCropModal: React.FC<ClipCropModalProps> = ({
  datasetId,
  clip,
  onClose,
  onSaved,
  notify,
}) => {
  const { tr } = useI18n();
  const duration = Math.max(0.1, clip.metrics.duration || 0.1);
  const [peaks, setPeaks] = useState<number[]>(clip.peaks || []);
  const [startSec, setStartSec] = useState(0);
  const [endSec, setEndSec] = useState(duration);
  const [text, setText] = useState(clip.text || '');
  const [playing, setPlaying] = useState(false);
  const [loop, setLoop] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [saving, setSaving] = useState(false);
  const [dragMode, setDragMode] = useState<null | 'start' | 'end' | 'scrub'>(null);

  const audioRef = useRef<HTMLAudioElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const dark =
    typeof document !== 'undefined' && document.documentElement.classList.contains('dark');

  // Load high-res peaks for crisp visual cropping
  useEffect(() => {
    let alive = true;
    apiJson<{ peaks: number[] }>(`/api/datasets/${datasetId}/clips/${clip.id}/peaks?bars=400`)
      .then((res) => {
        if (alive && res.peaks?.length) setPeaks(res.peaks);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [datasetId, clip.id]);

  // 60fps playhead loop constrained to [startSec, endSec]
  useEffect(() => {
    if (!playing) return;
    let raf = 0;
    const tick = () => {
      const audio = audioRef.current;
      if (!audio || audio.paused) {
        setPlaying(false);
        return;
      }
      const ct = audio.currentTime;
      setCurrentTime(ct);
      if (ct >= endSec - 0.015) {
        if (loop) {
          audio.currentTime = startSec;
          setCurrentTime(startSec);
        } else {
          audio.pause();
          audio.currentTime = startSec;
          setCurrentTime(startSec);
          setPlaying(false);
          return;
        }
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [playing, startSec, endSec, loop]);

  // Draw waveform canvas with draggable crop handles
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    const W = Math.max(300, Math.floor(rect.width));
    const H = 128;
    const dpr = window.devicePixelRatio || 1;
    canvas.width = Math.round(W * dpr);
    canvas.height = Math.round(H * dpr);
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.scale(dpr, dpr);

    ctx.fillStyle = dark ? '#0B101B' : '#F8FAFC';
    ctx.fillRect(0, 0, W, H);

    const midY = H / 2;
    const count = peaks.length || 64;
    const barW = W / count;

    for (let i = 0; i < count; i++) {
      const t = (i / count) * duration;
      const inRange = t >= startSec && t <= endSec;
      const amp = Math.max(0.05, peaks[i] || 0.05) * (H * 0.42);
      ctx.fillStyle = inRange
        ? dark
          ? '#818CF8'
          : '#4F46E5'
        : dark
          ? 'rgba(148,163,184,0.22)'
          : 'rgba(148,163,184,0.35)';
      ctx.fillRect(i * barW, midY - amp, Math.max(1.2, barW - 0.6), amp * 2);
    }

    const x1 = (startSec / duration) * W;
    const x2 = (endSec / duration) * W;

    // Dim excluded regions
    ctx.fillStyle = dark ? 'rgba(0,0,0,0.45)' : 'rgba(15,23,42,0.12)';
    ctx.fillRect(0, 0, x1, H);
    ctx.fillRect(x2, 0, W - x2, H);

    // Selected borders & grab handles
    const selDur = endSec - startSec;
    const valid = selDur >= 3.0 && selDur <= 15.0;
    const color = valid ? '#10B981' : '#F43F5E';

    ctx.fillStyle = color;
    ctx.fillRect(x1, 0, 2.5, H);
    ctx.fillRect(x2 - 2.5, 0, 2.5, H);

    ctx.beginPath();
    ctx.roundRect(x1 - 4, midY - 18, 9, 36, 4);
    ctx.fill();
    ctx.beginPath();
    ctx.roundRect(x2 - 5, midY - 18, 9, 36, 4);
    ctx.fill();

    // Playhead
    const px = (currentTime / duration) * W;
    ctx.fillStyle = '#F59E0B';
    ctx.fillRect(px - 1, 0, 2, H);
  }, [peaks, duration, startSec, endSec, currentTime, dark]);

  const xToTime = (clientX: number) => {
    const canvas = canvasRef.current;
    if (!canvas) return 0;
    const rect = canvas.getBoundingClientRect();
    return clamp(((clientX - rect.left) / rect.width) * duration, 0, duration);
  };

  const onPointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    canvas.setPointerCapture(e.pointerId);
    const rect = canvas.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const x1 = (startSec / duration) * rect.width;
    const x2 = (endSec / duration) * rect.width;
    if (Math.abs(x - x1) <= 12) {
      setDragMode('start');
    } else if (Math.abs(x - x2) <= 12) {
      setDragMode('end');
    } else {
      setDragMode('scrub');
      const t = xToTime(e.clientX);
      setCurrentTime(t);
      if (audioRef.current) audioRef.current.currentTime = t;
    }
  };

  const onPointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!dragMode) return;
    const t = Number(xToTime(e.clientX).toFixed(3));
    if (dragMode === 'start') {
      setStartSec(clamp(t, 0, endSec - 0.25));
    } else if (dragMode === 'end') {
      setEndSec(clamp(t, startSec + 0.25, duration));
    } else if (dragMode === 'scrub') {
      setCurrentTime(t);
      if (audioRef.current) audioRef.current.currentTime = t;
    }
  };

  const onPointerUp = (e: React.PointerEvent<HTMLCanvasElement>) => {
    setDragMode(null);
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
  };

  const togglePlaySelection = () => {
    const audio = audioRef.current;
    if (!audio) return;
    if (audio.paused) {
      audio.currentTime = currentTime >= startSec && currentTime < endSec - 0.1 ? currentTime : startSec;
      audio.play().then(() => setPlaying(true)).catch(() => {});
    } else {
      audio.pause();
      setPlaying(false);
    }
  };

  const handleSave = async () => {
    setSaving(true);
    try {
      const res = await apiJson<{ clip: DatasetClip; stats: any }>(
        `/api/datasets/${datasetId}/clips/${clip.id}/crop`,
        {
          method: 'POST',
          body: JSON.stringify({
            start: startSec,
            end: endSec,
            text,
            fade_ms: 8.0,
          }),
        }
      );
      onSaved(res.clip, res.stats);
      notify(
        tr(
          `Đã cắt chỉnh clip ${clip.file_name} (${res.clip.metrics.duration}s)!`,
          `Cropped clip ${clip.file_name} (${res.clip.metrics.duration}s)!`
        ),
        'success'
      );
      onClose();
    } catch (err: any) {
      notify(err.message, 'error');
    } finally {
      setSaving(false);
    }
  };

  const selDur = endSec - startSec;
  const validDur = selDur >= 3.0 && selDur <= 15.0;

  return (
    <div className="fixed inset-0 z-50 bg-black/55 backdrop-blur-xs flex items-center justify-center p-4">
      <div className="w-full max-w-2xl rounded-2xl bg-white dark:bg-[#131926] border border-slate-200 dark:border-slate-800 p-5 shadow-2xl space-y-4">
        <audio
          ref={audioRef}
          src={`${clip.url}?t=${clip.updated_at || clip.created_at}`}
          onEnded={() => setPlaying(false)}
          onPause={() => setPlaying(false)}
        />

        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Scissors className="w-4 h-4 text-indigo-500" />
            <h3 className="text-sm font-bold">
              {tr('Cắt chỉnh chi tiết', 'Precision Crop')} · <span className="font-mono">{clip.file_name}</span>
            </h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Waveform cropper */}
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 overflow-hidden select-none">
          <canvas
            ref={canvasRef}
            onPointerDown={onPointerDown}
            onPointerMove={onPointerMove}
            onPointerUp={onPointerUp}
            className="block w-full h-[128px] cursor-ew-resize touch-none"
          />
        </div>

        {/* Controls */}
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={togglePlaySelection}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white font-semibold"
            >
              {playing ? <Pause className="w-3.5 h-3.5 fill-current" /> : <Play className="w-3.5 h-3.5 fill-current" />}
              {playing ? tr('Tạm dừng', 'Pause') : tr('Nghe vùng cắt', 'Play Selection')}
            </button>
            <button
              type="button"
              onClick={() => setLoop((v) => !v)}
              className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl border font-medium ${
                loop
                  ? 'border-indigo-500 bg-indigo-50 text-indigo-700 dark:bg-indigo-500/20 dark:text-indigo-300'
                  : 'border-slate-200 dark:border-slate-700'
              }`}
            >
              <Repeat className="w-3.5 h-3.5" /> {tr('Lặp', 'Loop')}
            </button>
          </div>

          <div className="flex items-center gap-2 font-mono">
            <span>{fmt(startSec)}</span>
            <span className="text-slate-400">→</span>
            <span>{fmt(endSec)}</span>
            <span
              className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-lg font-semibold ${
                validDur
                  ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-500/20 dark:text-emerald-300'
                  : 'bg-rose-100 text-rose-700 dark:bg-rose-500/20 dark:text-rose-300'
              }`}
            >
              {validDur ? <CheckCircle2 className="w-3 h-3" /> : <XCircle className="w-3 h-3" />}
              {selDur.toFixed(2)}s
            </span>
          </div>
        </div>

        {/* Transcript input */}
        <div className="space-y-1">
          <label className="text-xs font-medium text-slate-500">{tr('Lời thoại (Transcript)', 'Transcript')}</label>
          <textarea
            rows={2}
            value={text}
            onChange={(e) => setText(e.target.value)}
            placeholder={tr('Nhập chính xác lời thoại cho đoạn vừa cắt...', 'Enter exact transcript for the cropped region...')}
            className="w-full p-2.5 rounded-xl text-sm border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900"
          />
        </div>

        <div className="flex justify-end gap-2 pt-1">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 rounded-xl text-xs text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
          >
            {tr('Huỷ', 'Cancel')}
          </button>
          <button
            type="button"
            disabled={saving || selDur < 0.25}
            onClick={handleSave}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-semibold bg-emerald-600 hover:bg-emerald-700 text-white disabled:opacity-40"
          >
            {saving ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Save className="w-3.5 h-3.5" />}
            {tr('Lưu đoạn cắt & Cập nhật', 'Save Crop & Update')}
          </button>
        </div>
      </div>
    </div>
  );
};

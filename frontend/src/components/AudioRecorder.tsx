import React, { useEffect, useRef, useState } from 'react';
import { Mic, Square } from 'lucide-react';
import { formatDuration } from '../lib/api';
import { useI18n } from '../lib/i18n';

interface AudioRecorderProps {
  onRecorded: (blob: Blob, durationSec: number) => void;
  disabled?: boolean;
  label?: string;
  compact?: boolean;
}

export const AudioRecorder: React.FC<AudioRecorderProps> = ({
  onRecorded,
  disabled = false,
  label,
  compact = false,
}) => {
  const { tr } = useI18n();
  const displayLabel = label || tr('Thu âm bằng Micro', 'Record with Microphone');
  const [recording, setRecording] = useState(false);
  const [elapsed, setElapsed] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [levels, setLevels] = useState<number[]>(Array(24).fill(0.08));

  const mediaRecRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const timerRef = useRef<number | null>(null);
  const rafRef = useRef<number | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const startTimeRef = useRef<number>(0);

  const cleanup = () => {
    if (timerRef.current) window.clearInterval(timerRef.current);
    if (rafRef.current) window.cancelAnimationFrame(rafRef.current);
    timerRef.current = null;
    rafRef.current = null;
    if (audioCtxRef.current) {
      audioCtxRef.current.close().catch(() => {});
      audioCtxRef.current = null;
    }
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
  };

  useEffect(() => cleanup, []);

  const startRecording = async () => {
    setError(null);
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      setError(tr('Trình duyệt không hỗ trợ thu âm (cần localhost hoặc HTTPS).', 'Browser does not support microphone recording (requires localhost or HTTPS).'));
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: false,
          noiseSuppression: false,
          autoGainControl: false,
        },
      });
      streamRef.current = stream;

      const mimeType = MediaRecorder.isTypeSupported('audio/webm;codecs=opus')
        ? 'audio/webm;codecs=opus'
        : MediaRecorder.isTypeSupported('audio/webm')
          ? 'audio/webm'
          : '';
      const rec = new MediaRecorder(stream, mimeType ? { mimeType } : undefined);
      mediaRecRef.current = rec;
      chunksRef.current = [];

      rec.ondataavailable = (ev) => {
        if (ev.data.size > 0) chunksRef.current.push(ev.data);
      };

      rec.onstop = () => {
        const dur = (Date.now() - startTimeRef.current) / 1000;
        const blob = new Blob(chunksRef.current, { type: mimeType || 'audio/webm' });
        cleanup();
        setRecording(false);
        setLevels(Array(24).fill(0.08));
        if (blob.size > 200) {
          onRecorded(blob, dur);
        }
      };

      // Live level visualizer
      const ctx = new (window.AudioContext || (window as any).webkitAudioContext)();
      audioCtxRef.current = ctx;
      const src = ctx.createMediaStreamSource(stream);
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 64;
      src.connect(analyser);
      const dataArr = new Uint8Array(analyser.frequencyBinCount);

      const tick = () => {
        analyser.getByteFrequencyData(dataArr);
        const bars: number[] = [];
        for (let i = 0; i < 24; i++) {
          const v = dataArr[i % dataArr.length] / 255;
          bars.push(Math.max(0.08, v));
        }
        setLevels(bars);
        rafRef.current = window.requestAnimationFrame(tick);
      };
      rafRef.current = window.requestAnimationFrame(tick);

      startTimeRef.current = Date.now();
      setElapsed(0);
      timerRef.current = window.setInterval(() => {
        setElapsed((Date.now() - startTimeRef.current) / 1000);
      }, 100);

      rec.start(100);
      setRecording(true);
    } catch (err: any) {
      cleanup();
      setError(tr(`Không truy cập được micro: ${err?.message || err}`, `Unable to access microphone: ${err?.message || err}`));
    }
  };

  const stopRecording = () => {
    if (mediaRecRef.current && mediaRecRef.current.state !== 'inactive') {
      mediaRecRef.current.stop();
    }
  };

  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-center gap-3">
        {!recording ? (
          <button
            type="button"
            disabled={disabled}
            onClick={startRecording}
            className={`inline-flex items-center gap-2 ${
              compact ? 'px-3.5 py-2 text-xs' : 'px-4 py-2.5 text-sm'
            } rounded-xl font-semibold bg-rose-600 hover:bg-rose-700 text-white shadow-xs transition active:scale-[0.98] disabled:opacity-50`}
          >
            <Mic className="w-4 h-4" />
            {displayLabel}
          </button>
        ) : (
          <button
            type="button"
            onClick={stopRecording}
            className={`inline-flex items-center gap-2 ${
              compact ? 'px-3.5 py-2 text-xs' : 'px-4 py-2.5 text-sm'
            } rounded-xl font-semibold bg-slate-900 hover:bg-slate-800 dark:bg-white dark:text-slate-900 dark:hover:bg-slate-200 text-white shadow-xs transition`}
          >
            <Square className="w-3.5 h-3.5 fill-current text-rose-500" />
            {tr('Dừng thu', 'Stop')} ({formatDuration(elapsed)})
          </button>
        )}

        {recording && (
          <div className="flex-1 flex items-center gap-2 bg-rose-50 dark:bg-rose-500/10 border border-rose-200 dark:border-rose-500/30 rounded-xl px-3 py-2">
            <span className="w-2.5 h-2.5 rounded-full bg-rose-500 animate-pulse shrink-0" />
            <div className="flex-1 flex items-center gap-[3px] h-6">
              {levels.map((v, idx) => (
                <div
                  key={idx}
                  className="flex-1 rounded-full bg-rose-500 dark:bg-rose-400 transition-all duration-75"
                  style={{ height: `${Math.round(v * 100)}%` }}
                />
              ))}
            </div>
            <span className="font-mono text-xs font-medium text-rose-700 dark:text-rose-300 shrink-0">
              {elapsed.toFixed(1)}s
            </span>
          </div>
        )}
      </div>

      {error && (
        <div className="text-xs text-rose-600 dark:text-rose-400 bg-rose-50 dark:bg-rose-500/10 px-3 py-2 rounded-lg">
          {error}
        </div>
      )}
    </div>
  );
};

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Combine,
  FileAudio,
  Keyboard,
  Loader2,
  Magnet,
  Mic,
  Pause,
  Play,
  Plus,
  Repeat,
  RotateCcw,
  Save,
  Scissors,
  SkipBack,
  SkipForward,
  Sparkles,
  Trash2,
  Undo2,
  Upload,
  Wand2,
  XCircle,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { DatasetDetail, DatasetSource, SourceSegment } from '../types';
import { apiJson } from '../lib/api';
import { useI18n } from '../lib/i18n';

interface AudioSegmentEditorProps {
  datasetId: string | null;
  sources: DatasetSource[];
  ensureDataset: () => Promise<string>;
  onDatasetUpdated: (dataset: DatasetDetail) => void;
  notify: (msg: string, type?: 'info' | 'success' | 'error') => void;
}

const SPEEDS = [0.5, 0.75, 1, 1.25, 1.5];
const RULER_H = 24;
const MIN_FINETUNE_SEC = 3.0;
const MAX_FINETUNE_SEC = 15.0;

function fmtTime(sec: number, showCentis = true): string {
  if (!Number.isFinite(sec) || sec < 0) sec = 0;
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  const cs = Math.floor((sec - Math.floor(sec)) * 100);
  const base = `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  return showCentis ? `${base}.${String(cs).padStart(2, '0')}` : base;
}

function uid(): string {
  return Math.random().toString(36).slice(2, 10);
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}

function pickTickStep(viewDur: number, widthPx: number): number {
  const targetTicks = Math.max(4, Math.floor(widthPx / 95));
  const raw = viewDur / targetTicks;
  const candidates = [0.1, 0.25, 0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300, 600];
  return candidates.find((c) => c >= raw) || 600;
}

type DragState =
  | null
  | { kind: 'scrub' }
  | { kind: 'create'; anchorTime: number; curTime: number }
  | { kind: 'resize-start'; segId: string; origEnd: number }
  | { kind: 'resize-end'; segId: string; origStart: number }
  | { kind: 'move'; segId: string; offsetSec: number; dur: number; moved: boolean; startX: number };

export const AudioSegmentEditor: React.FC<AudioSegmentEditorProps> = ({
  datasetId,
  sources,
  ensureDataset,
  onDatasetUpdated,
  notify,
}) => {
  const { tr } = useI18n();
  const [dark, setDark] = useState<boolean>(() =>
    typeof document !== 'undefined' ? document.documentElement.classList.contains('dark') : false
  );
  useEffect(() => {
    const obs = new MutationObserver(() => {
      setDark(document.documentElement.classList.contains('dark'));
    });
    obs.observe(document.documentElement, { attributes: true, attributeFilter: ['class'] });
    return () => obs.disconnect();
  }, []);

  const [activeSourceId, setActiveSourceId] = useState<string | null>(sources[0]?.id || null);
  useEffect(() => {
    if (!sources.length) {
      setActiveSourceId(null);
    } else if (!activeSourceId || !sources.some((s) => s.id === activeSourceId)) {
      setActiveSourceId(sources[0].id);
    }
  }, [sources, activeSourceId]);

  const activeSource = useMemo(
    () => sources.find((s) => s.id === activeSourceId) || null,
    [sources, activeSourceId]
  );

  // Segments state & undo stack
  const [segments, setSegments] = useState<SourceSegment[]>([]);
  const [undoStack, setUndoStack] = useState<SourceSegment[][]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [saveState, setSaveState] = useState<'idle' | 'saving' | 'saved'>('idle');
  const loadedSourceKeyRef = useRef<string>('');

  // Sync segments when switching source
  useEffect(() => {
    if (!activeSource) {
      setSegments([]);
      setSelectedId(null);
      setUndoStack([]);
      loadedSourceKeyRef.current = '';
      return;
    }
    const key = `${datasetId}:${activeSource.id}`;
    if (loadedSourceKeyRef.current !== key) {
      loadedSourceKeyRef.current = key;
      const initial = [...(activeSource.segments || [])].sort((a, b) => a.start - b.start);
      setSegments(initial);
      setSelectedId(initial[0]?.id || null);
      setUndoStack([]);
      setZoom(1);
      setViewStart(0);
      setCurrentTime(0);
      setPlaying(false);
    }
  }, [datasetId, activeSource]);

  const pushUndo = useCallback((prev: SourceSegment[]) => {
    setUndoStack((st) => [...st.slice(-24), prev]);
  }, []);

  const updateSegments = useCallback(
    (updater: (prev: SourceSegment[]) => SourceSegment[], recordUndo = true) => {
      setSegments((prev) => {
        if (recordUndo) pushUndo(prev);
        return updater(prev);
      });
    },
    [pushUndo]
  );

  const handleUndo = useCallback(() => {
    setUndoStack((st) => {
      if (!st.length) return st;
      const last = st[st.length - 1];
      setSegments(last);
      return st.slice(0, -1);
    });
  }, []);

  // Debounced auto-save draft segments to backend
  const saveTimerRef = useRef<number | null>(null);
  const isFirstLoadRef = useRef(true);
  useEffect(() => {
    isFirstLoadRef.current = true;
  }, [activeSource?.id, datasetId]);

  useEffect(() => {
    if (!datasetId || !activeSource) return;
    if (isFirstLoadRef.current) {
      isFirstLoadRef.current = false;
      return;
    }
    setSaveState('saving');
    if (saveTimerRef.current) window.clearTimeout(saveTimerRef.current);
    saveTimerRef.current = window.setTimeout(async () => {
      try {
        await apiJson(`/api/datasets/${datasetId}/sources/${activeSource.id}/segments`, {
          method: 'PUT',
          body: JSON.stringify({ segments }),
        });
        setSaveState('saved');
      } catch {
        setSaveState('idle');
      }
    }, 800);
    return () => {
      if (saveTimerRef.current) window.clearTimeout(saveTimerRef.current);
    };
  }, [segments, datasetId, activeSource?.id]);

  // Audio playback state
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const [playing, setPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [speedIdx, setSpeedIdx] = useState(2); // 1x
  const [loopRegion, setLoopRegion] = useState(false);
  const regionPlayBoundsRef = useRef<{ start: number; end: number } | null>(null);

  // Timeline view state
  const [zoom, setZoom] = useState(1);
  const [viewStart, setViewStart] = useState(0);
  const [hoverTime, setHoverTime] = useState<number | null>(null);
  const [hoverCursor, setHoverCursor] = useState<string>('crosshair');
  const [dragState, setDragState] = useState<DragState>(null);
  const [minimapDragging, setMinimapDragging] = useState(false);

  // Canvas & container refs
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mainCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const minimapCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const [canvasW, setCanvasW] = useState(800);

  // Upload / Detect / Commit / Snap states
  const [uploading, setUploading] = useState(false);
  const [draggingFile, setDraggingFile] = useState(false);
  const [detecting, setDetecting] = useState(false);
  const [transcribing, setTranscribing] = useState(false);
  const [showDetectOpts, setShowDetectOpts] = useState(false);
  const [detectMinSec, setDetectMinSec] = useState(3.2);
  const [detectMaxSec, setDetectMaxSec] = useState(12.0);
  const [detectSilenceDb, setDetectSilenceDb] = useState(30);
  const [snapping, setSnapping] = useState(false);
  const [committing, setCommitting] = useState(false);
  const [commitAutoTrim, setCommitAutoTrim] = useState(false);
  const [commitAutoDenoise, setCommitAutoDenoise] = useState(false);
  const [commitIncludeEmptyText, setCommitIncludeEmptyText] = useState(false);
  const [showShortcuts, setShowShortcuts] = useState(false);

  // Phoneme check state for selected segment
  const [phonemeInfo, setPhonemeInfo] = useState<{ ok: boolean; phones: string; warning?: string | null } | null>(null);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);

  const duration = activeSource?.duration || 0;
  const viewDur = duration > 0 ? duration / zoom : 1;

  // Keep viewStart valid when zoom or duration changes
  useEffect(() => {
    if (duration <= 0) return;
    const maxStart = Math.max(0, duration - duration / zoom);
    setViewStart((vs) => clamp(vs, 0, maxStart));
  }, [zoom, duration]);

  // Observe container width
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const update = () => {
      const r = el.getBoundingClientRect();
      if (r.width > 50) setCanvasW(Math.floor(r.width));
    };
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, [activeSource?.id]);

  const sortedSegments = useMemo(
    () => [...segments].sort((a, b) => a.start - b.start),
    [segments]
  );

  const selectedSeg = useMemo(
    () => sortedSegments.find((s) => s.id === selectedId) || null,
    [sortedSegments, selectedId]
  );

  const selectedIdx = useMemo(
    () => sortedSegments.findIndex((s) => s.id === selectedId),
    [sortedSegments, selectedId]
  );

  // Debounced G2P phoneme check for active segment transcript
  useEffect(() => {
    const txt = selectedSeg?.text?.trim() || '';
    if (!txt) {
      setPhonemeInfo(null);
      return;
    }
    let alive = true;
    const t = window.setTimeout(async () => {
      try {
        const res = await apiJson<{ ok: boolean; phones: string; warning?: string | null }>(
          '/api/datasets/check-phonemes',
          { method: 'POST', body: JSON.stringify({ text: txt }) }
        );
        if (alive) setPhonemeInfo(res);
      } catch {}
    }, 400);
    return () => {
      alive = false;
      window.clearTimeout(t);
    };
  }, [selectedSeg?.id, selectedSeg?.text]);

  // Sync audio playback speed
  useEffect(() => {
    if (audioRef.current) {
      audioRef.current.playbackRate = SPEEDS[speedIdx];
    }
  }, [speedIdx]);

  // 60fps playhead loop + region stop/loop enforcement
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

      const bounds = regionPlayBoundsRef.current;
      if (bounds && ct >= bounds.end - 0.015) {
        if (loopRegion) {
          audio.currentTime = bounds.start;
          setCurrentTime(bounds.start);
        } else {
          audio.pause();
          audio.currentTime = bounds.end;
          setCurrentTime(bounds.end);
          regionPlayBoundsRef.current = null;
          setPlaying(false);
          return;
        }
      }

      // Auto-pan viewport if playhead exits right edge
      if (duration > 0) {
        setViewStart((vs) => {
          const vd = duration / zoom;
          if (ct > vs + vd * 0.96) {
            return clamp(ct - vd * 0.15, 0, Math.max(0, duration - vd));
          }
          if (ct < vs) {
            return clamp(ct - vd * 0.1, 0, Math.max(0, duration - vd));
          }
          return vs;
        });
      }

      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [playing, loopRegion, duration, zoom]);

  const seekTo = useCallback(
    (t: number) => {
      const clamped = clamp(t, 0, duration || 0);
      setCurrentTime(clamped);
      if (audioRef.current) {
        audioRef.current.currentTime = clamped;
      }
    },
    [duration]
  );

  const togglePlay = useCallback(() => {
    const audio = audioRef.current;
    if (!audio || !activeSource) return;
    if (audio.paused) {
      regionPlayBoundsRef.current = null;
      audio.playbackRate = SPEEDS[speedIdx];
      audio.play().then(() => setPlaying(true)).catch(() => {});
    } else {
      audio.pause();
      regionPlayBoundsRef.current = null;
      setPlaying(false);
    }
  }, [activeSource, speedIdx]);

  const playSegment = useCallback(
    (seg: SourceSegment) => {
      const audio = audioRef.current;
      if (!audio || !activeSource) return;
      regionPlayBoundsRef.current = { start: seg.start, end: seg.end };
      audio.currentTime = seg.start;
      setCurrentTime(seg.start);
      audio.playbackRate = SPEEDS[speedIdx];
      audio.play().then(() => setPlaying(true)).catch(() => {});
      // Ensure segment is visible in viewport
      if (duration > 0) {
        const vd = duration / zoom;
        if (seg.start < viewStart || seg.start > viewStart + vd * 0.85) {
          setViewStart(clamp(seg.start - vd * 0.15, 0, Math.max(0, duration - vd)));
        }
      }
    },
    [activeSource, speedIdx, duration, zoom, viewStart]
  );

  // Segment manipulation helpers
  const createSegmentAtPlayhead = useCallback(() => {
    if (!activeSource || duration <= 0) return;
    const s = clamp(currentTime, 0, Math.max(0, duration - 0.5));
    const e = clamp(s + 6.0, s + 0.5, duration);
    const seg: SourceSegment = {
      id: uid(),
      start: Number(s.toFixed(3)),
      end: Number(e.toFixed(3)),
      text: '',
      exported_clip_id: null,
    };
    updateSegments((prev) => [...prev, seg]);
    setSelectedId(seg.id);
  }, [activeSource, duration, currentTime, updateSegments]);

  const setMarkIn = useCallback(() => {
    if (!activeSource || duration <= 0) return;
    if (selectedSeg) {
      if (currentTime < selectedSeg.end - 0.2) {
        updateSegments((prev) =>
          prev.map((s) =>
            s.id === selectedSeg.id
              ? { ...s, start: Number(currentTime.toFixed(3)), exported_clip_id: null }
              : s
          )
        );
      } else {
        notify(tr('Điểm đầu phải nhỏ hơn điểm cuối của đoạn.', 'Start time must be earlier than end time.'), 'info');
      }
    } else {
      createSegmentAtPlayhead();
    }
  }, [activeSource, duration, selectedSeg, currentTime, updateSegments, createSegmentAtPlayhead, notify, tr]);

  const setMarkOut = useCallback(() => {
    if (!activeSource || duration <= 0) return;
    if (selectedSeg) {
      if (currentTime > selectedSeg.start + 0.2) {
        updateSegments((prev) =>
          prev.map((s) =>
            s.id === selectedSeg.id
              ? { ...s, end: Number(currentTime.toFixed(3)), exported_clip_id: null }
              : s
          )
        );
      } else {
        notify(tr('Điểm cuối phải lớn hơn điểm đầu của đoạn.', 'End time must be later than start time.'), 'info');
      }
    } else {
      const s = clamp(currentTime - 6.0, 0, Math.max(0, currentTime - 0.5));
      const seg: SourceSegment = {
        id: uid(),
        start: Number(s.toFixed(3)),
        end: Number(clamp(currentTime, s + 0.5, duration).toFixed(3)),
        text: '',
        exported_clip_id: null,
      };
      updateSegments((prev) => [...prev, seg]);
      setSelectedId(seg.id);
    }
  }, [activeSource, duration, selectedSeg, currentTime, updateSegments, notify, tr]);

  const handleSplitAtPlayhead = useCallback(() => {
    if (!selectedSeg) return;
    const t = currentTime;
    if (t <= selectedSeg.start + 0.3 || t >= selectedSeg.end - 0.3) {
      notify(
        tr(
          'Hãy đưa con trỏ phát (Playhead) vào bên trong đoạn đang chọn để tách đôi.',
          'Place the playhead inside the selected region to split it.'
        ),
        'info'
      );
      return;
    }
    const mid = Number(t.toFixed(3));
    const leftId = selectedSeg.id;
    const rightSeg: SourceSegment = {
      id: uid(),
      start: mid,
      end: selectedSeg.end,
      text: '',
      exported_clip_id: null,
    };
    updateSegments((prev) =>
      prev.flatMap((s) =>
        s.id === leftId
          ? [{ ...s, end: mid, exported_clip_id: null }, rightSeg]
          : [s]
      )
    );
    setSelectedId(rightSeg.id);
    notify(tr('Đã tách đoạn tại vị trí con trỏ!', 'Split segment at playhead!'), 'success');
  }, [selectedSeg, currentTime, updateSegments, notify, tr]);

  const handleMergeWithNext = useCallback(() => {
    if (!selectedSeg || selectedIdx < 0 || selectedIdx >= sortedSegments.length - 1) return;
    const nextSeg = sortedSegments[selectedIdx + 1];
    const mergedText = [selectedSeg.text.trim(), nextSeg.text.trim()].filter(Boolean).join(' ');
    updateSegments((prev) =>
      prev
        .filter((s) => s.id !== nextSeg.id)
        .map((s) =>
          s.id === selectedSeg.id
            ? {
                ...s,
                start: Math.min(s.start, nextSeg.start),
                end: Math.max(s.end, nextSeg.end),
                text: mergedText,
                exported_clip_id: null,
              }
            : s
        )
    );
    notify(tr('Đã gộp với đoạn kế tiếp!', 'Merged with next segment!'), 'success');
  }, [selectedSeg, selectedIdx, sortedSegments, updateSegments, notify, tr]);

  const handleDeleteSegment = useCallback(
    (id: string) => {
      const idx = sortedSegments.findIndex((s) => s.id === id);
      updateSegments((prev) => prev.filter((s) => s.id !== id));
      if (selectedId === id) {
        const remaining = sortedSegments.filter((s) => s.id !== id);
        const next = remaining[Math.min(idx, remaining.length - 1)] || null;
        setSelectedId(next?.id || null);
      }
    },
    [sortedSegments, selectedId, updateSegments]
  );

  const handleSnapSelected = useCallback(async () => {
    if (!datasetId || !activeSource || !selectedSeg) return;
    setSnapping(true);
    try {
      const res = await apiJson<{ start: number; end: number; duration: number }>(
        `/api/datasets/${datasetId}/sources/${activeSource.id}/snap`,
        {
          method: 'POST',
          body: JSON.stringify({ start: selectedSeg.start, end: selectedSeg.end, top_db: 32, pad_ms: 60 }),
        }
      );
      updateSegments((prev) =>
        prev.map((s) =>
          s.id === selectedSeg.id
            ? { ...s, start: res.start, end: res.end, exported_clip_id: null }
            : s
        )
      );
      notify(tr(`Đã cắt gọn khoảng lặng → ${res.duration.toFixed(2)}s`, `Snapped to speech → ${res.duration.toFixed(2)}s`), 'success');
    } catch (err: any) {
      notify(err.message, 'error');
    } finally {
      setSnapping(false);
    }
  }, [datasetId, activeSource, selectedSeg, updateSegments, notify, tr]);

  const handleNudge = useCallback(
    (field: 'start' | 'end', delta: number) => {
      if (!selectedSeg || duration <= 0) return;
      updateSegments((prev) =>
        prev.map((s) => {
          if (s.id !== selectedSeg.id) return s;
          if (field === 'start') {
            const ns = clamp(Number((s.start + delta).toFixed(3)), 0, s.end - 0.2);
            return { ...s, start: ns, exported_clip_id: null };
          } else {
            const ne = clamp(Number((s.end + delta).toFixed(3)), s.start + 0.2, duration);
            return { ...s, end: ne, exported_clip_id: null };
          }
        })
      );
    },
    [selectedSeg, duration, updateSegments]
  );

  // Zoom helper anchored around a ratio [0..1]
  const setZoomAt = useCallback(
    (newZoom: number, anchorRatio = 0.5) => {
      if (duration <= 0) return;
      const clampedZ = clamp(newZoom, 1, Math.max(4, Math.min(60, duration / 2)));
      setViewStart((vs) => {
        const oldVd = duration / zoom;
        const anchorTime = vs + anchorRatio * oldVd;
        const newVd = duration / clampedZ;
        return clamp(anchorTime - anchorRatio * newVd, 0, Math.max(0, duration - newVd));
      });
      setZoom(clampedZ);
    },
    [duration, zoom]
  );

  // Upload source file
  const handleUploadFile = async (file: File) => {
    setUploading(true);
    try {
      const dsId = await ensureDataset();
      const fd = new FormData();
      fd.append('file', file);
      const res = await apiJson<{ source: DatasetSource; dataset: DatasetDetail }>(
        `/api/datasets/${dsId}/sources`,
        { method: 'POST', body: fd }
      );
      onDatasetUpdated(res.dataset);
      setActiveSourceId(res.source.id);
      notify(
        tr(
          `Đã nạp "${res.source.orig_name}" (${fmtTime(res.source.duration, false)}) vào bàn cắt!`,
          `Loaded "${res.source.orig_name}" (${fmtTime(res.source.duration, false)}) into slicer!`
        ),
        'success'
      );
    } catch (err: any) {
      notify(err.message, 'error');
    } finally {
      setUploading(false);
    }
  };

  const handleDeleteSource = async (srcId: string) => {
    if (!datasetId) return;
    try {
      const res = await apiJson<{ deleted: boolean; dataset: DatasetDetail }>(
        `/api/datasets/${datasetId}/sources/${srcId}`,
        { method: 'DELETE' }
      );
      onDatasetUpdated(res.dataset);
      notify(tr('Đã xoá file audio gốc khỏi bàn cắt.', 'Removed source audio from slicer.'), 'info');
    } catch (err: any) {
      notify(err.message, 'error');
    }
  };

  const handleAutoDetect = async () => {
    if (!datasetId || !activeSource) return;
    if (segments.some((s) => s.text.trim())) {
      const ok = window.confirm(
        tr(
          'Bàn cắt hiện đã có các đoạn đã nhập text. Tự động phát hiện mới sẽ thay thế danh sách đoạn nháp hiện tại. Bạn có chắc muốn tiếp tục?',
          'Some draft segments already have transcripts. Auto-detection will replace current draft regions. Continue?'
        )
      );
      if (!ok) return;
    }
    setDetecting(true);
    try {
      const res = await apiJson<{ segments: SourceSegment[]; count: number }>(
        `/api/datasets/${datasetId}/sources/${activeSource.id}/detect`,
        {
          method: 'POST',
          body: JSON.stringify({
            min_sec: detectMinSec,
            max_sec: detectMaxSec,
            silence_db: detectSilenceDb,
          }),
        }
      );
      updateSegments(() => res.segments);
      setSelectedId(res.segments[0]?.id || null);
      setShowDetectOpts(false);
      notify(
        tr(
          `Đã phát hiện ${res.count} đoạn nói! Bạn có thể kéo tinh chỉnh ranh giới và gõ text.`,
          `Detected ${res.count} speech regions! Drag handles to refine cuts and type transcripts.`
        ),
        'success'
      );
    } catch (err: any) {
      notify(err.message, 'error');
    } finally {
      setDetecting(false);
    }
  };

  const handleAutoTranscribe = async (onlySelectedId?: string) => {
    if (!datasetId || !activeSource) return;
    if (!segments.length) {
      notify(
        tr('Hãy tạo hoặc phát hiện các đoạn cắt trước khi tự nhận dạng.', 'Create or detect segments before auto-transcribing.'),
        'info'
      );
      return;
    }
    setTranscribing(true);
    try {
      const res = await apiJson<{ segments: SourceSegment[]; filled_count: number }>(
        `/api/datasets/${datasetId}/sources/${activeSource.id}/transcribe`,
        {
          method: 'POST',
          body: JSON.stringify({
            segments,
            segment_id: onlySelectedId || undefined,
          }),
        }
      );
      if (Array.isArray(res.segments)) {
        updateSegments(() => res.segments);
      }
      notify(
        tr(
          `Whisper đã tự điền lời thoại cho ${res.filled_count} đoạn!`,
          `Whisper auto-filled transcripts for ${res.filled_count} segment(s)!`
        ),
        'success'
      );
    } catch (err: any) {
      notify(err.message || tr('Lỗi Auto-Transcribe (kiểm tra cấu hình ở Công cụ Pro → Whisper)', 'Auto-Transcribe failed (check Studio Tools → Whisper)'), 'error');
    } finally {
      setTranscribing(false);
    }
  };

  const handleCommitSegments = async (targetSegs: SourceSegment[]) => {
    if (!datasetId || !activeSource || !targetSegs.length) return;
    setCommitting(true);
    try {
      const res = await apiJson<{
        added_count: number;
        exported_map: Record<string, string>;
        source: DatasetSource;
        dataset: DatasetDetail;
      }>(`/api/datasets/${datasetId}/sources/${activeSource.id}/commit`, {
        method: 'POST',
        body: JSON.stringify({
          segments: targetSegs,
          all_segments: segments,
          auto_trim: commitAutoTrim,
          auto_denoise: commitAutoDenoise,
          fade_ms: 8.0,
        }),
      });
      setSegments((prev) =>
        prev.map((s) =>
          res.exported_map[s.id] ? { ...s, exported_clip_id: res.exported_map[s.id] } : s
        )
      );
      onDatasetUpdated(res.dataset);
      notify(
        tr(
          `Đã cắt & đưa ${res.added_count} clip vào Dataset Fine-tune!`,
          `Sliced & added ${res.added_count} clip(s) to Fine-Tune Dataset!`
        ),
        'success'
      );
    } catch (err: any) {
      notify(err.message, 'error');
    } finally {
      setCommitting(false);
    }
  };

  // Global keyboard shortcuts (when editor has active source)
  useEffect(() => {
    if (!activeSource) return;
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const isInput =
        target?.tagName === 'INPUT' ||
        target?.tagName === 'TEXTAREA' ||
        target?.tagName === 'SELECT' ||
        target?.isContentEditable;

      // Shortcuts that work EVEN WHILE TYPING inside the transcript box
      if (isInput && target === textareaRef.current) {
        if (e.ctrlKey && e.code === 'Space') {
          e.preventDefault();
          if (selectedSeg) playSegment(selectedSeg);
          else togglePlay();
          return;
        }
        if (e.ctrlKey && e.key === 'Enter') {
          e.preventDefault();
          if (selectedIdx >= 0 && selectedIdx < sortedSegments.length - 1) {
            const next = sortedSegments[selectedIdx + 1];
            setSelectedId(next.id);
            playSegment(next);
          }
          return;
        }
        if (e.altKey && e.key === 'ArrowLeft') {
          e.preventDefault();
          seekTo(currentTime - 1.0);
          return;
        }
        if (e.altKey && e.key === 'ArrowRight') {
          e.preventDefault();
          seekTo(currentTime + 1.0);
          return;
        }
        return;
      }

      if (isInput) return;

      if (e.code === 'Space') {
        e.preventDefault();
        togglePlay();
      } else if (e.key === 'r' || e.key === 'R') {
        e.preventDefault();
        if (selectedSeg) playSegment(selectedSeg);
      } else if (e.key === 'l' || e.key === 'L') {
        e.preventDefault();
        setLoopRegion((v) => !v);
      } else if (e.key === 's' || e.key === 'S') {
        e.preventDefault();
        handleSplitAtPlayhead();
      } else if (e.key === '[' || e.key === 'i' || e.key === 'I') {
        e.preventDefault();
        setMarkIn();
      } else if (e.key === ']' || e.key === 'o' || e.key === 'O') {
        e.preventDefault();
        setMarkOut();
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        handleUndo();
      } else if (e.key === 'Delete' && selectedSeg) {
        e.preventDefault();
        handleDeleteSegment(selectedSeg.id);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    activeSource,
    selectedSeg,
    selectedIdx,
    sortedSegments,
    currentTime,
    togglePlay,
    playSegment,
    seekTo,
    handleSplitAtPlayhead,
    setMarkIn,
    setMarkOut,
    handleUndo,
    handleDeleteSegment,
  ]);

  // ── Draw Main Timeline Canvas ──────────────────────────────────────────────
  useEffect(() => {
    const canvas = mainCanvasRef.current;
    if (!canvas || !activeSource || duration <= 0) return;

    const H = 168;
    const W = canvasW;
    const dpr = window.devicePixelRatio || 1;
    canvas.width = Math.round(W * dpr);
    canvas.height = Math.round(H * dpr);
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.scale(dpr, dpr);

    // Background
    ctx.fillStyle = dark ? '#0B101B' : '#F8FAFC';
    ctx.fillRect(0, 0, W, H);

    // Ruler background
    ctx.fillStyle = dark ? '#111827' : '#F1F5F9';
    ctx.fillRect(0, 0, W, RULER_H);
    ctx.strokeStyle = dark ? '#1E293B' : '#E2E8F0';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(0, RULER_H + 0.5);
    ctx.lineTo(W, RULER_H + 0.5);
    ctx.stroke();

    const timeToX = (t: number) => ((t - viewStart) / viewDur) * W;

    // Gridlines & Ruler Ticks
    const step = pickTickStep(viewDur, W);
    const firstTick = Math.ceil(viewStart / step) * step;
    ctx.font = '10px "JetBrains Mono", ui-monospace, monospace';
    ctx.textBaseline = 'top';
    for (let t = firstTick; t <= viewStart + viewDur + 1e-6; t += step) {
      const x = Math.round(timeToX(t)) + 0.5;
      // Vertical subtle gridline
      ctx.strokeStyle = dark ? 'rgba(148,163,184,0.08)' : 'rgba(148,163,184,0.22)';
      ctx.beginPath();
      ctx.moveTo(x, RULER_H);
      ctx.lineTo(x, H);
      ctx.stroke();
      // Ruler tick
      ctx.strokeStyle = dark ? '#475569' : '#94A3B8';
      ctx.beginPath();
      ctx.moveTo(x, RULER_H - 6);
      ctx.lineTo(x, RULER_H);
      ctx.stroke();
      // Label
      ctx.fillStyle = dark ? '#94A3B8' : '#64748B';
      ctx.fillText(fmtTime(t, step < 1), x + 4, 5);
    }

    // Center zero line
    const waveTop = RULER_H + 6;
    const waveH = H - waveTop - 6;
    const midY = waveTop + waveH / 2;
    ctx.strokeStyle = dark ? 'rgba(148,163,184,0.12)' : 'rgba(148,163,184,0.25)';
    ctx.beginPath();
    ctx.moveTo(0, midY);
    ctx.lineTo(W, midY);
    ctx.stroke();

    // Waveform bars
    const peaks = activeSource.peaks || [];
    const totalBars = peaks.length;
    if (totalBars > 0) {
      const startIdx = Math.max(0, Math.floor((viewStart / duration) * totalBars));
      const endIdx = Math.min(totalBars - 1, Math.ceil(((viewStart + viewDur) / duration) * totalBars));
      const visibleBars = Math.max(1, endIdx - startIdx + 1);
      // Sample down if more bars than pixels
      const pxStep = Math.max(1, Math.floor(W / Math.min(W, visibleBars * 2)));
      const drawCount = Math.floor(W / 2);

      for (let i = 0; i < drawCount; i++) {
        const px = i * 2;
        const t0 = viewStart + (px / W) * viewDur;
        const t1 = viewStart + ((px + 2) / W) * viewDur;
        const b0 = clamp(Math.floor((t0 / duration) * totalBars), 0, totalBars - 1);
        const b1 = clamp(Math.ceil((t1 / duration) * totalBars), b0, totalBars - 1);
        let peak = 0;
        for (let b = b0; b <= b1; b++) {
          if (peaks[b] > peak) peak = peaks[b];
        }
        const amp = Math.max(0.03, peak) * (waveH * 0.47);
        const isPast = t0 <= currentTime;
        ctx.fillStyle = isPast
          ? dark
            ? 'rgba(129, 140, 248, 0.85)'
            : 'rgba(79, 70, 229, 0.78)'
          : dark
            ? 'rgba(148, 163, 184, 0.42)'
            : 'rgba(100, 116, 139, 0.42)';
        ctx.fillRect(px, midY - amp, Math.max(1.2, pxStep > 1 ? 1.5 : 1.5), amp * 2);
      }
    }

    // Draw Regions
    sortedSegments.forEach((seg, idx) => {
      if (seg.end < viewStart || seg.start > viewStart + viewDur) return;
      const x1 = clamp(timeToX(seg.start), -2, W + 2);
      const x2 = clamp(timeToX(seg.end), -2, W + 2);
      const rw = Math.max(2, x2 - x1);
      const dur = seg.end - seg.start;
      const isSelected = seg.id === selectedId;
      const validDur = dur >= MIN_FINETUNE_SEC && dur <= MAX_FINETUNE_SEC;
      const hasText = Boolean(seg.text.trim());

      // Status palette
      let fill = 'rgba(99, 102, 241, 0.16)';
      let stroke = '#6366F1';
      let badgeBg = '#4F46E5';
      if (!validDur) {
        fill = isSelected ? 'rgba(244, 63, 94, 0.24)' : 'rgba(244, 63, 94, 0.13)';
        stroke = '#F43F5E';
        badgeBg = '#E11D48';
      } else if (seg.exported_clip_id || hasText) {
        fill = isSelected ? 'rgba(16, 185, 129, 0.26)' : 'rgba(16, 185, 129, 0.14)';
        stroke = '#10B981';
        badgeBg = '#059669';
      } else {
        fill = isSelected ? 'rgba(99, 102, 241, 0.26)' : 'rgba(99, 102, 241, 0.13)';
        stroke = '#6366F1';
        badgeBg = '#4F46E5';
      }

      ctx.fillStyle = fill;
      ctx.fillRect(x1, RULER_H, rw, H - RULER_H);

      // Top highlight bar
      ctx.fillStyle = stroke;
      ctx.fillRect(x1, RULER_H, rw, isSelected ? 3 : 2);

      // Left & Right Edge Handles
      ctx.fillStyle = stroke;
      const handleW = isSelected ? 3 : 2;
      if (seg.start >= viewStart && seg.start <= viewStart + viewDur) {
        ctx.fillRect(x1, RULER_H, handleW, H - RULER_H);
        if (isSelected) {
          ctx.beginPath();
          ctx.roundRect(x1 - 3, midY - 14, 7, 28, 3);
          ctx.fill();
        }
      }
      if (seg.end >= viewStart && seg.end <= viewStart + viewDur) {
        ctx.fillRect(x2 - handleW, RULER_H, handleW, H - RULER_H);
        if (isSelected) {
          ctx.beginPath();
          ctx.roundRect(x2 - 4, midY - 14, 7, 28, 3);
          ctx.fill();
        }
      }

      // Label Pill inside region
      if (rw >= 28) {
        const label = `#${idx + 1} · ${dur.toFixed(1)}s${seg.exported_clip_id ? ' ✓' : ''}`;
        ctx.font = '600 10px "JetBrains Mono", ui-monospace, monospace';
        const tw = ctx.measureText(label).width;
        const pillW = Math.min(rw - 8, tw + 10);
        if (pillW > 20) {
          ctx.fillStyle = badgeBg;
          ctx.beginPath();
          ctx.roundRect(x1 + 5, RULER_H + 6, pillW, 16, 4);
          ctx.fill();
          ctx.fillStyle = '#FFFFFF';
          ctx.save();
          ctx.beginPath();
          ctx.rect(x1 + 5, RULER_H + 6, pillW, 16);
          ctx.clip();
          ctx.fillText(label, x1 + 10, RULER_H + 9);
          ctx.restore();
        }
      }
    });

    // Draft Creation Region preview
    if (dragState?.kind === 'create') {
      const s = Math.min(dragState.anchorTime, dragState.curTime);
      const e = Math.max(dragState.anchorTime, dragState.curTime);
      const dur = e - s;
      const x1 = timeToX(s);
      const x2 = timeToX(e);
      const valid = dur >= MIN_FINETUNE_SEC && dur <= MAX_FINETUNE_SEC;
      ctx.fillStyle = valid ? 'rgba(16, 185, 129, 0.25)' : 'rgba(99, 102, 241, 0.22)';
      ctx.fillRect(x1, RULER_H, Math.max(2, x2 - x1), H - RULER_H);
      ctx.strokeStyle = valid ? '#10B981' : '#6366F1';
      ctx.lineWidth = 2;
      ctx.strokeRect(x1, RULER_H + 1, Math.max(2, x2 - x1), H - RULER_H - 2);
      // Duration label
      const lbl = `${dur.toFixed(2)}s ${valid ? '✓' : dur < MIN_FINETUNE_SEC ? '(<3s)' : '(>15s)'}`;
      ctx.font = '600 11px "JetBrains Mono", ui-monospace, monospace';
      const lw = ctx.measureText(lbl).width + 12;
      const lx = clamp((x1 + x2) / 2 - lw / 2, 4, W - lw - 4);
      ctx.fillStyle = valid ? '#059669' : '#4F46E5';
      ctx.beginPath();
      ctx.roundRect(lx, RULER_H + 8, lw, 20, 5);
      ctx.fill();
      ctx.fillStyle = '#FFFFFF';
      ctx.fillText(lbl, lx + 6, RULER_H + 13);
    }

    // Hover crosshair
    if (hoverTime !== null && hoverTime >= viewStart && hoverTime <= viewStart + viewDur) {
      const hx = timeToX(hoverTime);
      ctx.strokeStyle = dark ? 'rgba(226,232,240,0.35)' : 'rgba(15,23,42,0.28)';
      ctx.setLineDash([3, 3]);
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(hx, RULER_H);
      ctx.lineTo(hx, H);
      ctx.stroke();
      ctx.setLineDash([]);
    }

    // Playhead cursor
    if (currentTime >= viewStart && currentTime <= viewStart + viewDur) {
      const px = timeToX(currentTime);
      ctx.fillStyle = '#F59E0B';
      ctx.fillRect(px - 1, RULER_H, 2, H - RULER_H);
      // Triangle playhead top
      ctx.beginPath();
      ctx.moveTo(px - 6, RULER_H - 9);
      ctx.lineTo(px + 6, RULER_H - 9);
      ctx.lineTo(px, RULER_H);
      ctx.closePath();
      ctx.fill();
    }
  }, [activeSource, duration, canvasW, viewStart, viewDur, sortedSegments, selectedId, currentTime, hoverTime, dragState, dark]);

  // ── Draw Minimap Canvas ────────────────────────────────────────────────────
  useEffect(() => {
    const canvas = minimapCanvasRef.current;
    if (!canvas || !activeSource || duration <= 0) return;

    const H = 34;
    const W = canvasW;
    const dpr = window.devicePixelRatio || 1;
    canvas.width = Math.round(W * dpr);
    canvas.height = Math.round(H * dpr);
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.scale(dpr, dpr);

    ctx.fillStyle = dark ? '#0F1524' : '#F1F5F9';
    ctx.fillRect(0, 0, W, H);

    // Waveform summary
    const peaks = activeSource.peaks || [];
    const total = peaks.length;
    const midY = H / 2;
    if (total > 0) {
      const bars = Math.min(W, 400);
      const step = W / bars;
      ctx.fillStyle = dark ? 'rgba(148,163,184,0.32)' : 'rgba(100,116,139,0.32)';
      for (let i = 0; i < bars; i++) {
        const idx = Math.floor((i / bars) * total);
        const h = Math.max(0.06, peaks[idx]) * (H * 0.78);
        ctx.fillRect(i * step, midY - h / 2, Math.max(1, step - 0.5), h);
      }
    }

    // Regions on minimap
    for (const seg of sortedSegments) {
      const x1 = (seg.start / duration) * W;
      const x2 = (seg.end / duration) * W;
      const dur = seg.end - seg.start;
      const valid = dur >= MIN_FINETUNE_SEC && dur <= MAX_FINETUNE_SEC;
      ctx.fillStyle = !valid
        ? 'rgba(244, 63, 94, 0.55)'
        : seg.exported_clip_id || seg.text.trim()
          ? 'rgba(16, 185, 129, 0.55)'
          : 'rgba(99, 102, 241, 0.52)';
      ctx.fillRect(x1, 2, Math.max(2, x2 - x1), H - 4);
    }

    // Viewport rectangle
    const vx1 = (viewStart / duration) * W;
    const vw = Math.max(12, (viewDur / duration) * W);
    ctx.fillStyle = dark ? 'rgba(129, 140, 248, 0.14)' : 'rgba(79, 70, 229, 0.12)';
    ctx.fillRect(vx1, 0, vw, H);
    ctx.strokeStyle = dark ? '#818CF8' : '#4F46E5';
    ctx.lineWidth = 1.5;
    ctx.strokeRect(vx1 + 0.75, 0.75, Math.max(10, vw - 1.5), H - 1.5);

    // Playhead
    const px = (currentTime / duration) * W;
    ctx.fillStyle = '#F59E0B';
    ctx.fillRect(px - 0.75, 0, 1.5, H);
  }, [activeSource, duration, canvasW, viewStart, viewDur, sortedSegments, currentTime, dark]);

  // ── Pointer Interactions on Main Canvas ────────────────────────────────────
  const xToTime = (clientX: number): number => {
    const canvas = mainCanvasRef.current;
    if (!canvas || duration <= 0) return 0;
    const rect = canvas.getBoundingClientRect();
    const x = clamp(clientX - rect.left, 0, rect.width);
    return clamp(viewStart + (x / rect.width) * viewDur, 0, duration);
  };

  const hitTest = (clientX: number, clientY: number) => {
    const canvas = mainCanvasRef.current;
    if (!canvas || duration <= 0) return { kind: 'empty' as const, time: 0 };
    const rect = canvas.getBoundingClientRect();
    const x = clientX - rect.left;
    const y = clientY - rect.top;
    const t = clamp(viewStart + (x / rect.width) * viewDur, 0, duration);

    if (y <= RULER_H) {
      return { kind: 'ruler' as const, time: t };
    }

    const timeToX = (ts: number) => ((ts - viewStart) / viewDur) * rect.width;
    // Check selected segment first for priority
    const ordered = selectedSeg
      ? [selectedSeg, ...sortedSegments.filter((s) => s.id !== selectedSeg.id)]
      : sortedSegments;

    for (const seg of ordered) {
      const x1 = timeToX(seg.start);
      const x2 = timeToX(seg.end);
      if (Math.abs(x - x1) <= 8) return { kind: 'edge-start' as const, seg, time: t };
      if (Math.abs(x - x2) <= 8) return { kind: 'edge-end' as const, seg, time: t };
      if (x > x1 && x < x2) return { kind: 'body' as const, seg, time: t };
    }
    return { kind: 'empty' as const, time: t };
  };

  const onCanvasPointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!activeSource || duration <= 0 || e.button !== 0) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    const hit = hitTest(e.clientX, e.clientY);

    if (hit.kind === 'ruler') {
      seekTo(hit.time);
      setDragState({ kind: 'scrub' });
      return;
    }
    if (hit.kind === 'edge-start') {
      setSelectedId(hit.seg.id);
      pushUndo(segments);
      setDragState({ kind: 'resize-start', segId: hit.seg.id, origEnd: hit.seg.end });
      return;
    }
    if (hit.kind === 'edge-end') {
      setSelectedId(hit.seg.id);
      pushUndo(segments);
      setDragState({ kind: 'resize-end', segId: hit.seg.id, origStart: hit.seg.start });
      return;
    }
    if (hit.kind === 'body') {
      setSelectedId(hit.seg.id);
      seekTo(hit.time);
      setDragState({
        kind: 'move',
        segId: hit.seg.id,
        offsetSec: hit.time - hit.seg.start,
        dur: hit.seg.end - hit.seg.start,
        moved: false,
        startX: e.clientX,
      });
      return;
    }
    // Empty space: prepare to either seek or drag-create a new region
    seekTo(hit.time);
    setDragState({ kind: 'create', anchorTime: hit.time, curTime: hit.time });
  };

  const onCanvasPointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!activeSource || duration <= 0) return;
    const t = xToTime(e.clientX);
    setHoverTime(t);

    if (!dragState) {
      const hit = hitTest(e.clientX, e.clientY);
      if (hit.kind === 'edge-start' || hit.kind === 'edge-end') setHoverCursor('ew-resize');
      else if (hit.kind === 'body') setHoverCursor('grab');
      else if (hit.kind === 'ruler') setHoverCursor('pointer');
      else setHoverCursor('crosshair');
      return;
    }

    if (dragState.kind === 'scrub') {
      seekTo(t);
      return;
    }
    if (dragState.kind === 'create') {
      setDragState({ ...dragState, curTime: t });
      return;
    }
    if (dragState.kind === 'resize-start') {
      const ns = clamp(Number(t.toFixed(3)), 0, dragState.origEnd - 0.25);
      setSegments((prev) =>
        prev.map((s) => (s.id === dragState.segId ? { ...s, start: ns, exported_clip_id: null } : s))
      );
      return;
    }
    if (dragState.kind === 'resize-end') {
      const ne = clamp(Number(t.toFixed(3)), dragState.origStart + 0.25, duration);
      setSegments((prev) =>
        prev.map((s) => (s.id === dragState.segId ? { ...s, end: ne, exported_clip_id: null } : s))
      );
      return;
    }
    if (dragState.kind === 'move') {
      if (!dragState.moved && Math.abs(e.clientX - dragState.startX) < 5) return;
      if (!dragState.moved) {
        pushUndo(segments);
        setDragState({ ...dragState, moved: true });
      }
      const ns = clamp(Number((t - dragState.offsetSec).toFixed(3)), 0, Math.max(0, duration - dragState.dur));
      const ne = Number((ns + dragState.dur).toFixed(3));
      setSegments((prev) =>
        prev.map((s) => (s.id === dragState.segId ? { ...s, start: ns, end: ne, exported_clip_id: null } : s))
      );
    }
  };

  const onCanvasPointerUp = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!dragState) return;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
    if (dragState.kind === 'create') {
      const s = Math.min(dragState.anchorTime, dragState.curTime);
      const end = Math.max(dragState.anchorTime, dragState.curTime);
      if (end - s >= 0.35) {
        const newSeg: SourceSegment = {
          id: uid(),
          start: Number(s.toFixed(3)),
          end: Number(end.toFixed(3)),
          text: '',
          exported_clip_id: null,
        };
        updateSegments((prev) => [...prev, newSeg]);
        setSelectedId(newSeg.id);
        // Focus transcript box automatically for super smooth workflow
        window.setTimeout(() => textareaRef.current?.focus(), 30);
      }
    }
    setDragState(null);
  };

  const onCanvasDoubleClick = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const hit = hitTest(e.clientX, e.clientY);
    if (hit.kind === 'body' || hit.kind === 'edge-start' || hit.kind === 'edge-end') {
      setSelectedId(hit.seg.id);
      playSegment(hit.seg);
    }
  };

  const onCanvasWheel = (e: React.WheelEvent<HTMLCanvasElement>) => {
    if (!activeSource || duration <= 0) return;
    if (e.ctrlKey || e.metaKey) {
      e.preventDefault();
      const rect = e.currentTarget.getBoundingClientRect();
      const ratio = clamp((e.clientX - rect.left) / rect.width, 0, 1);
      const factor = e.deltaY < 0 ? 1.28 : 1 / 1.28;
      setZoomAt(zoom * factor, ratio);
    } else if (e.shiftKey || Math.abs(e.deltaX) > Math.abs(e.deltaY)) {
      e.preventDefault();
      const delta = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY;
      const shiftSec = (delta / 360) * viewDur;
      setViewStart((vs) => clamp(vs + shiftSec, 0, Math.max(0, duration - viewDur)));
    }
  };

  // Minimap click/drag panning
  const panFromMinimap = (clientX: number) => {
    const canvas = minimapCanvasRef.current;
    if (!canvas || duration <= 0) return;
    const rect = canvas.getBoundingClientRect();
    const ratio = clamp((clientX - rect.left) / rect.width, 0, 1);
    const centerTime = ratio * duration;
    setViewStart(clamp(centerTime - viewDur / 2, 0, Math.max(0, duration - viewDur)));
  };

  // Summary counts
  const summary = useMemo(() => {
    let validDur = 0;
    let readyWithText = 0;
    let unexportedReady = 0;
    let unexportedAnyValid = 0;
    let totalDur = 0;
    for (const s of sortedSegments) {
      const d = s.end - s.start;
      totalDur += d;
      const okDur = d >= MIN_FINETUNE_SEC && d <= MAX_FINETUNE_SEC;
      const hasTxt = Boolean(s.text.trim());
      if (okDur) {
        validDur++;
        if (hasTxt) readyWithText++;
        if (!s.exported_clip_id) {
          unexportedAnyValid++;
          if (hasTxt) unexportedReady++;
        }
      }
    }
    return {
      total: sortedSegments.length,
      validDur,
      readyWithText,
      unexportedReady,
      unexportedAnyValid,
      totalDur,
    };
  }, [sortedSegments]);

  const batchCommitCandidates = useMemo(() => {
    return sortedSegments.filter((s) => {
      if (s.exported_clip_id) return false;
      const d = s.end - s.start;
      if (d < MIN_FINETUNE_SEC || d > MAX_FINETUNE_SEC) return false;
      if (!commitIncludeEmptyText && !s.text.trim()) return false;
      return true;
    });
  }, [sortedSegments, commitIncludeEmptyText]);

  const selDur = selectedSeg ? selectedSeg.end - selectedSeg.start : 0;
  const selDurValid = selDur >= MIN_FINETUNE_SEC && selDur <= MAX_FINETUNE_SEC;
  const selWordCount = selectedSeg?.text.trim()
    ? selectedSeg.text.trim().split(/\s+/).length
    : 0;

  return (
    <div className="space-y-4">
      <audio
        ref={audioRef}
        src={activeSource?.url || undefined}
        preload="auto"
        onEnded={() => {
          setPlaying(false);
          regionPlayBoundsRef.current = null;
        }}
        onPause={() => setPlaying(false)}
        onPlay={() => setPlaying(true)}
      />

      {/* Top Bar: Source Audio Picker + Upload */}
      <div className="flex flex-wrap items-center justify-between gap-2.5">
        <div className="flex items-center gap-2 flex-wrap flex-1 min-w-0">
          <input
            ref={fileInputRef}
            type="file"
            accept="audio/*,video/*"
            className="hidden"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) handleUploadFile(f);
              e.target.value = '';
            }}
          />
          <button
            type="button"
            disabled={uploading}
            onClick={() => fileInputRef.current?.click()}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold bg-indigo-600 hover:bg-indigo-700 text-white shadow-xs transition disabled:opacity-50"
          >
            {uploading ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Upload className="w-3.5 h-3.5" />}
            {uploading
              ? tr('Đang nạp & phân tích sóng âm...', 'Loading & analyzing waveform...')
              : tr('Tải file Audio / Video lên bàn cắt', 'Load Audio / Video into Slicer')}
          </button>

          {sources.length > 0 && (
            <div className="flex items-center gap-1.5 flex-wrap">
              {sources.map((src) => {
                const isAct = src.id === activeSource?.id;
                return (
                  <div
                    key={src.id}
                    className={`inline-flex items-center gap-1.5 pl-2.5 pr-1.5 py-1.5 rounded-xl text-xs border transition ${
                      isAct
                        ? 'border-indigo-400 bg-indigo-50 text-indigo-700 dark:bg-indigo-500/15 dark:border-indigo-500/50 dark:text-indigo-200 font-semibold'
                        : 'border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-slate-600 dark:text-slate-300'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => setActiveSourceId(src.id)}
                      className="inline-flex items-center gap-1.5 max-w-[200px]"
                    >
                      <FileAudio className="w-3.5 h-3.5 shrink-0 opacity-75" />
                      <span className="truncate">{src.orig_name}</span>
                      <span className="text-[10px] font-mono opacity-70 shrink-0">
                        ({fmtTime(src.duration, false)})
                      </span>
                    </button>
                    <button
                      type="button"
                      onClick={() => handleDeleteSource(src.id)}
                      title={tr('Xoá file nguồn này', 'Remove this source file')}
                      className="p-0.5 rounded hover:text-rose-500 opacity-60 hover:opacity-100"
                    >
                      <Trash2 className="w-3 h-3" />
                    </button>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {activeSource && (
          <div className="flex items-center gap-2 text-[11px] text-slate-400">
            {saveState === 'saving' && (
              <span className="inline-flex items-center gap-1 text-amber-500">
                <Loader2 className="w-3 h-3 animate-spin" /> {tr('Đang lưu nháp...', 'Saving draft...')}
              </span>
            )}
            {saveState === 'saved' && (
              <span className="inline-flex items-center gap-1 text-emerald-500">
                <Check className="w-3 h-3" /> {tr('Đã lưu nháp', 'Draft saved')}
              </span>
            )}
            <button
              type="button"
              onClick={() => setShowShortcuts((v) => !v)}
              className={`inline-flex items-center gap-1 px-2 py-1 rounded-lg border transition ${
                showShortcuts
                  ? 'border-indigo-400 text-indigo-600 bg-indigo-50 dark:bg-indigo-500/15 dark:text-indigo-300'
                  : 'border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800'
              }`}
            >
              <Keyboard className="w-3.5 h-3.5" /> {tr('Phím tắt', 'Shortcuts')}
            </button>
          </div>
        )}
      </div>

      {/* Shortcuts Cheat Sheet */}
      {showShortcuts && (
        <div className="rounded-xl border border-indigo-200/70 dark:border-indigo-500/30 bg-indigo-50/50 dark:bg-indigo-500/10 p-3 text-[11px] grid grid-cols-2 sm:grid-cols-4 gap-2 text-slate-700 dark:text-slate-300">
          <div><kbd className="px-1.5 py-0.5 rounded bg-white dark:bg-slate-800 border font-mono">Space</kbd> {tr('Phát / Tạm dừng', 'Play / Pause')}</div>
          <div><kbd className="px-1.5 py-0.5 rounded bg-white dark:bg-slate-800 border font-mono">R</kbd> {tr('Nghe lại đoạn chọn', 'Replay selection')}</div>
          <div><kbd className="px-1.5 py-0.5 rounded bg-white dark:bg-slate-800 border font-mono">L</kbd> {tr('Bật/Tắt lặp đoạn', 'Toggle region loop')}</div>
          <div><kbd className="px-1.5 py-0.5 rounded bg-white dark:bg-slate-800 border font-mono">S</kbd> {tr('Tách đôi tại con trỏ', 'Split at playhead')}</div>
          <div><kbd className="px-1.5 py-0.5 rounded bg-white dark:bg-slate-800 border font-mono">[</kbd> / <kbd className="px-1.5 py-0.5 rounded bg-white dark:bg-slate-800 border font-mono">]</kbd> {tr('Đặt đầu / cuối đoạn', 'Set start / end')}</div>
          <div><kbd className="px-1.5 py-0.5 rounded bg-white dark:bg-slate-800 border font-mono">Ctrl+Space</kbd> {tr('Nghe lại khi đang gõ', 'Replay while typing')}</div>
          <div><kbd className="px-1.5 py-0.5 rounded bg-white dark:bg-slate-800 border font-mono">Ctrl+Enter</kbd> {tr('Sang đoạn kế & phát', 'Next segment & play')}</div>
          <div><kbd className="px-1.5 py-0.5 rounded bg-white dark:bg-slate-800 border font-mono">Alt+←/→</kbd> {tr('Tua ±1s khi đang gõ', 'Seek ±1s while typing')}</div>
        </div>
      )}

      {/* Empty Dropzone if no source loaded */}
      {!activeSource ? (
        <div
          onDragOver={(e) => {
            e.preventDefault();
            setDraggingFile(true);
          }}
          onDragLeave={() => setDraggingFile(false)}
          onDrop={(e) => {
            e.preventDefault();
            setDraggingFile(false);
            const f = e.dataTransfer.files?.[0];
            if (f) handleUploadFile(f);
          }}
          onClick={() => fileInputRef.current?.click()}
          className={`cursor-pointer rounded-2xl border-2 border-dashed p-10 text-center transition space-y-2.5 ${
            draggingFile
              ? 'border-indigo-500 bg-indigo-50/70 dark:bg-indigo-500/15'
              : 'border-slate-200 dark:border-slate-800 hover:border-indigo-400 bg-slate-50/50 dark:bg-slate-900/40'
          }`}
        >
          <div className="w-12 h-12 rounded-2xl bg-indigo-100 dark:bg-indigo-500/20 text-indigo-600 dark:text-indigo-400 flex items-center justify-center mx-auto">
            {uploading ? <Loader2 className="w-6 h-6 animate-spin" /> : <Scissors className="w-6 h-6" />}
          </div>
          <div className="text-sm font-semibold">
            {tr(
              'Kéo thả hoặc chọn file Audio / Video có sẵn để biên tập & cắt đoạn Fine-tune',
              'Drag & drop or choose an existing Audio / Video file to slice & transcribe for Fine-tuning'
            )}
          </div>
          <p className="text-xs text-slate-500 max-w-xl mx-auto">
            {tr(
              'Hỗ trợ .wav, .mp3, .m4a, .flac, .ogg, .mp4. Kéo trực tiếp trên sóng âm để tạo đoạn 3–15s, tự động phát hiện câu nói, nghe lặp đoạn tốc độ chậm và gõ text chuẩn kèm kiểm tra phiên âm G2P tức thì.',
              'Supports .wav, .mp3, .m4a, .flac, .ogg, .mp4. Drag directly on the waveform to create 3–15s clips, auto-detect speech, loop at slow speed, and type transcripts with live G2P phoneme checks.'
            )}
          </p>
        </div>
      ) : (
        <div className="space-y-4">
          {/* DAW Toolbar */}
          <div className="rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-900/60 p-3 flex flex-wrap items-center justify-between gap-2.5">
            {/* Transport */}
            <div className="flex items-center gap-1.5 flex-wrap">
              <button
                type="button"
                onClick={togglePlay}
                title={tr('Phát / Tạm dừng (Space)', 'Play / Pause (Space)')}
                className="w-9 h-9 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white flex items-center justify-center shadow-xs transition active:scale-95"
              >
                {playing ? <Pause className="w-4 h-4 fill-current" /> : <Play className="w-4 h-4 fill-current ml-0.5" />}
              </button>
              <button
                type="button"
                disabled={!selectedSeg}
                onClick={() => selectedSeg && playSegment(selectedSeg)}
                title={tr('Nghe đoạn đang chọn (R)', 'Play selected segment (R)')}
                className="inline-flex items-center gap-1 px-2.5 py-2 rounded-xl text-xs font-semibold border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#111622] hover:border-indigo-400 disabled:opacity-40"
              >
                <RotateCcw className="w-3.5 h-3.5 text-indigo-500" />
                {tr('Nghe đoạn', 'Play Region')}
              </button>
              <button
                type="button"
                onClick={() => setLoopRegion((v) => !v)}
                title={tr('Lặp lại đoạn đang chọn (L)', 'Loop selected segment (L)')}
                className={`inline-flex items-center gap-1 px-2.5 py-2 rounded-xl text-xs font-semibold border transition ${
                  loopRegion
                    ? 'border-indigo-500 bg-indigo-600 text-white'
                    : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-[#111622] text-slate-600 dark:text-slate-300'
                }`}
              >
                <Repeat className="w-3.5 h-3.5" />
                {tr('Lặp', 'Loop')}
              </button>
              <button
                type="button"
                onClick={() => setSpeedIdx((i) => (i + 1) % SPEEDS.length)}
                title={tr('Đổi tốc độ phát (hữu ích khi gõ lời thoại)', 'Change playback speed (great for transcribing)')}
                className="px-2.5 py-2 rounded-xl text-xs font-mono font-semibold border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#111622] hover:bg-slate-100 dark:hover:bg-slate-800 w-14 text-center"
              >
                {SPEEDS[speedIdx]}x
              </button>

              <div className="px-2.5 py-1.5 rounded-xl bg-slate-900 text-amber-400 font-mono text-xs font-semibold tracking-tight">
                {fmtTime(currentTime)} <span className="text-slate-500">/ {fmtTime(duration)}</span>
              </div>
            </div>

            {/* Cut Tools */}
            <div className="flex items-center gap-1.5 flex-wrap">
              <button
                type="button"
                onClick={createSegmentAtPlayhead}
                title={tr('Tạo đoạn mới tại vị trí con trỏ', 'Create new segment at playhead')}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl text-xs font-medium border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#111622] hover:border-indigo-400"
              >
                <Plus className="w-3.5 h-3.5 text-indigo-500" /> {tr('Tạo đoạn', 'New Region')}
              </button>
              <button
                type="button"
                onClick={setMarkIn}
                title={tr('Đặt điểm đầu = Playhead ([)', 'Set start to playhead ([)')}
                className="px-2.5 py-1.5 rounded-xl text-xs font-mono font-semibold border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#111622] hover:border-indigo-400"
              >
                {tr('[ Đầu', '[ In')}
              </button>
              <button
                type="button"
                onClick={setMarkOut}
                title={tr('Đặt điểm cuối = Playhead (])', 'Set end to playhead (])')}
                className="px-2.5 py-1.5 rounded-xl text-xs font-mono font-semibold border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#111622] hover:border-indigo-400"
              >
                {tr('Cuối ]', 'Out ]')}
              </button>
              <button
                type="button"
                disabled={!selectedSeg}
                onClick={handleSplitAtPlayhead}
                title={tr('Tách đôi đoạn đang chọn tại con trỏ (S)', 'Split selected region at playhead (S)')}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl text-xs font-medium border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#111622] hover:border-indigo-400 disabled:opacity-40"
              >
                <Scissors className="w-3.5 h-3.5 text-amber-500" /> {tr('Tách', 'Split')}
              </button>
              <button
                type="button"
                disabled={!undoStack.length}
                onClick={handleUndo}
                title={tr('Hoàn tác (Ctrl+Z)', 'Undo (Ctrl+Z)')}
                className="p-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#111622] hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-35"
              >
                <Undo2 className="w-3.5 h-3.5" />
              </button>

              {/* Smart Auto-Detect Speech Popover Trigger */}
              <button
                type="button"
                onClick={() => setShowDetectOpts((v) => !v)}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold border transition ${
                  showDetectOpts
                    ? 'border-indigo-500 bg-indigo-600 text-white'
                    : 'border-indigo-200 dark:border-indigo-500/40 bg-indigo-50 dark:bg-indigo-500/15 text-indigo-700 dark:text-indigo-300 hover:bg-indigo-100'
                }`}
              >
                <Sparkles className="w-3.5 h-3.5" />
                {tr('Tự phát hiện câu nói', 'Auto-Detect Speech')}
              </button>

              <button
                type="button"
                disabled={transcribing || !segments.length}
                onClick={() => handleAutoTranscribe()}
                title={tr('Dùng Whisper API tự điền lời thoại cho tất cả đoạn trống', 'Use Whisper API to auto-fill transcripts for all untexted segments')}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold border border-amber-200 dark:border-amber-500/40 bg-amber-50 dark:bg-amber-500/15 text-amber-800 dark:text-amber-300 hover:bg-amber-100 disabled:opacity-40 transition"
              >
                {transcribing ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Mic className="w-3.5 h-3.5" />}
                {tr('Auto-Transcribe (Whisper)', 'Auto-Transcribe')}
              </button>
            </div>

            {/* Zoom Controls */}
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => setZoomAt(zoom / 1.5)}
                title={tr('Thu nhỏ sóng âm', 'Zoom out')}
                className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#111622] hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <ZoomOut className="w-3.5 h-3.5" />
              </button>
              <input
                type="range"
                min={1}
                max={Math.max(4, Math.min(40, Math.ceil(duration / 3)))}
                step={0.5}
                value={zoom}
                onChange={(e) => setZoomAt(parseFloat(e.target.value))}
                className="w-20"
              />
              <button
                type="button"
                onClick={() => setZoomAt(zoom * 1.5)}
                title={tr('Phóng to sóng âm', 'Zoom in')}
                className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#111622] hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <ZoomIn className="w-3.5 h-3.5" />
              </button>
              <span className="text-[11px] font-mono text-slate-400 w-9 text-right">
                {zoom.toFixed(1)}x
              </span>
            </div>
          </div>

          {/* Smart Auto-Detect Speech Settings Drawer */}
          {showDetectOpts && (
            <div className="rounded-2xl border border-indigo-200/80 dark:border-indigo-500/30 bg-indigo-50/50 dark:bg-indigo-500/10 p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="text-xs font-semibold text-indigo-800 dark:text-indigo-200">
                  {tr(
                    'Tự động gợi ý vùng cắt theo khoảng lặng (sau đó bạn có thể kéo chỉnh từng mốc trên sóng âm)',
                    'Auto-suggest speech regions by silence (you can freely drag & refine every handle afterward)'
                  )}
                </div>
                <button
                  type="button"
                  disabled={detecting}
                  onClick={handleAutoDetect}
                  className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl text-xs font-semibold bg-indigo-600 hover:bg-indigo-700 text-white disabled:opacity-50"
                >
                  {detecting ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Sparkles className="w-3.5 h-3.5" />}
                  {detecting ? tr('Đang quét giọng nói...', 'Scanning speech...') : tr('Chạy phát hiện ngay', 'Run Detection')}
                </button>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
                <div>
                  <div className="flex justify-between mb-1">
                    <span>{tr('Độ dài tối thiểu', 'Min duration')}</span>
                    <span className="font-mono font-semibold">{detectMinSec}s</span>
                  </div>
                  <input
                    type="range"
                    min={2.0}
                    max={6.0}
                    step={0.2}
                    value={detectMinSec}
                    onChange={(e) => setDetectMinSec(parseFloat(e.target.value))}
                    className="w-full"
                  />
                </div>
                <div>
                  <div className="flex justify-between mb-1">
                    <span>{tr('Độ dài tối đa', 'Max duration')}</span>
                    <span className="font-mono font-semibold">{detectMaxSec}s</span>
                  </div>
                  <input
                    type="range"
                    min={6.0}
                    max={14.5}
                    step={0.5}
                    value={detectMaxSec}
                    onChange={(e) => setDetectMaxSec(parseFloat(e.target.value))}
                    className="w-full"
                  />
                </div>
                <div>
                  <div className="flex justify-between mb-1">
                    <span>{tr('Ngưỡng im lặng', 'Silence threshold')}</span>
                    <span className="font-mono font-semibold">-{detectSilenceDb} dB</span>
                  </div>
                  <input
                    type="range"
                    min={18}
                    max={45}
                    step={2}
                    value={detectSilenceDb}
                    onChange={(e) => setDetectSilenceDb(parseInt(e.target.value))}
                    className="w-full"
                  />
                </div>
              </div>
            </div>
          )}

          {/* Waveform + Minimap Container */}
          <div
            ref={containerRef}
            className="rounded-2xl border border-slate-200 dark:border-slate-800 overflow-hidden select-none shadow-xs"
          >
            {/* Minimap */}
            <canvas
              ref={minimapCanvasRef}
              onPointerDown={(e) => {
                e.currentTarget.setPointerCapture(e.pointerId);
                setMinimapDragging(true);
                panFromMinimap(e.clientX);
              }}
              onPointerMove={(e) => {
                if (minimapDragging) panFromMinimap(e.clientX);
              }}
              onPointerUp={(e) => {
                setMinimapDragging(false);
                if (e.currentTarget.hasPointerCapture(e.pointerId)) {
                  e.currentTarget.releasePointerCapture(e.pointerId);
                }
              }}
              className="block w-full h-[34px] cursor-pointer border-b border-slate-200 dark:border-slate-800"
              title={tr('Tổng quan toàn bộ file — kéo để di chuyển khung nhìn', 'Full audio overview — drag to pan viewport')}
            />

            {/* Main Interactive Waveform */}
            <canvas
              ref={mainCanvasRef}
              onPointerDown={onCanvasPointerDown}
              onPointerMove={onCanvasPointerMove}
              onPointerUp={onCanvasPointerUp}
              onPointerLeave={() => {
                if (!dragState) setHoverTime(null);
              }}
              onDoubleClick={onCanvasDoubleClick}
              onWheel={onCanvasWheel}
              style={{ cursor: dragState ? 'grabbing' : hoverCursor }}
              className="block w-full h-[168px] touch-none"
            />

            {/* Subtle Helper Footer */}
            <div className="px-3 py-1.5 bg-slate-50 dark:bg-[#0E131F] border-t border-slate-200/80 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500">
              <span>
                {tr(
                  '💡 Kéo trên vùng trống để tạo đoạn mới · Kéo 2 mép để tinh chỉnh · Nháy đúp đoạn để nghe ngay · Ctrl+Cuộn để Zoom',
                  '💡 Drag empty space to create region · Drag edges to trim · Double-click region to play · Ctrl+Scroll to zoom'
                )}
              </span>
              {hoverTime !== null && (
                <span className="font-mono text-indigo-600 dark:text-indigo-400">
                  {tr('Con trỏ', 'Cursor')}: {fmtTime(hoverTime)}
                </span>
              )}
            </div>
          </div>

          {/* Bottom Split Workspace: Active Segment Inspector (Left) + Segment Queue & Batch Commit (Right) */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
            {/* Active Segment Editor & Transcript */}
            <div className="lg:col-span-7 rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-[#111622] p-4 space-y-3.5">
              {!selectedSeg ? (
                <div className="py-10 text-center space-y-2 text-xs text-slate-400">
                  <Scissors className="w-7 h-7 mx-auto opacity-40" />
                  <p>{tr('Chưa chọn đoạn nào.', 'No segment selected.')}</p>
                  <p>
                    {tr(
                      'Hãy kéo chuột trên sóng âm phía trên để tạo đoạn cắt (3–15s), hoặc bấm “Tự phát hiện câu nói” để gợi ý nhanh toàn bộ file.',
                      'Drag on the waveform above to create a 3–15s segment, or click “Auto-Detect Speech” to scan the whole file.'
                    )}
                  </p>
                </div>
              ) : (
                <>
                  {/* Segment Header & Navigation */}
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="px-2.5 py-1 rounded-lg bg-indigo-600 text-white text-xs font-mono font-bold">
                        {tr('Đoạn', 'Seg')} #{selectedIdx + 1} / {sortedSegments.length}
                      </span>
                      <span
                        className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-lg text-xs font-mono font-semibold ${
                          selDurValid
                            ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-500/20 dark:text-emerald-300'
                            : 'bg-rose-100 text-rose-700 dark:bg-rose-500/20 dark:text-rose-300'
                        }`}
                      >
                        {selDurValid ? <CheckCircle2 className="w-3.5 h-3.5" /> : <XCircle className="w-3.5 h-3.5" />}
                        {selDur.toFixed(2)}s
                        {selDur < MIN_FINETUNE_SEC && tr(' (Quá ngắn <3s)', ' (Too short <3s)')}
                        {selDur > MAX_FINETUNE_SEC && tr(' (Quá dài >15s)', ' (Too long >15s)')}
                      </span>
                      {selectedSeg.exported_clip_id && (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg text-[11px] font-semibold bg-emerald-50 text-emerald-700 border border-emerald-200 dark:bg-emerald-500/10 dark:border-emerald-500/30 dark:text-emerald-300">
                          <Check className="w-3 h-3" /> {tr('Đã đưa vào Dataset', 'In Dataset')}
                        </span>
                      )}
                    </div>

                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        disabled={selectedIdx <= 0}
                        onClick={() => {
                          const prev = sortedSegments[selectedIdx - 1];
                          if (prev) {
                            setSelectedId(prev.id);
                            playSegment(prev);
                          }
                        }}
                        title={tr('Đoạn trước', 'Previous segment')}
                        className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-35"
                      >
                        <SkipBack className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        disabled={selectedIdx >= sortedSegments.length - 1}
                        onClick={() => {
                          const next = sortedSegments[selectedIdx + 1];
                          if (next) {
                            setSelectedId(next.id);
                            playSegment(next);
                          }
                        }}
                        title={tr('Đoạn tiếp theo & phát', 'Next segment & play')}
                        className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-35"
                      >
                        <SkipForward className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>

                  {/* Precision Start / End Fine-Tuner */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs">
                    <div className="p-2.5 rounded-xl bg-slate-50 dark:bg-slate-900/70 border border-slate-200/70 dark:border-slate-800 flex items-center justify-between gap-2">
                      <span className="text-slate-500 font-medium">{tr('Bắt đầu', 'Start')}</span>
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => handleNudge('start', -0.1)}
                          className="px-1.5 py-0.5 rounded bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 font-mono text-[11px] hover:border-indigo-400"
                        >
                          -0.1s
                        </button>
                        <input
                          type="number"
                          step={0.05}
                          min={0}
                          max={Math.max(0, selectedSeg.end - 0.2)}
                          value={selectedSeg.start}
                          onChange={(e) => {
                            const v = parseFloat(e.target.value);
                            if (!Number.isNaN(v)) {
                              const ns = clamp(Number(v.toFixed(3)), 0, selectedSeg.end - 0.2);
                              updateSegments(
                                (prev) => prev.map((s) => (s.id === selectedSeg.id ? { ...s, start: ns, exported_clip_id: null } : s)),
                                false
                              );
                            }
                          }}
                          className="w-20 px-2 py-0.5 rounded bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 font-mono text-center"
                        />
                        <button
                          type="button"
                          onClick={() => handleNudge('start', 0.1)}
                          className="px-1.5 py-0.5 rounded bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 font-mono text-[11px] hover:border-indigo-400"
                        >
                          +0.1s
                        </button>
                      </div>
                    </div>

                    <div className="p-2.5 rounded-xl bg-slate-50 dark:bg-slate-900/70 border border-slate-200/70 dark:border-slate-800 flex items-center justify-between gap-2">
                      <span className="text-slate-500 font-medium">{tr('Kết thúc', 'End')}</span>
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => handleNudge('end', -0.1)}
                          className="px-1.5 py-0.5 rounded bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 font-mono text-[11px] hover:border-indigo-400"
                        >
                          -0.1s
                        </button>
                        <input
                          type="number"
                          step={0.05}
                          min={selectedSeg.start + 0.2}
                          max={duration}
                          value={selectedSeg.end}
                          onChange={(e) => {
                            const v = parseFloat(e.target.value);
                            if (!Number.isNaN(v)) {
                              const ne = clamp(Number(v.toFixed(3)), selectedSeg.start + 0.2, duration);
                              updateSegments(
                                (prev) => prev.map((s) => (s.id === selectedSeg.id ? { ...s, end: ne, exported_clip_id: null } : s)),
                                false
                              );
                            }
                          }}
                          className="w-20 px-2 py-0.5 rounded bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 font-mono text-center"
                        />
                        <button
                          type="button"
                          onClick={() => handleNudge('end', 0.1)}
                          className="px-1.5 py-0.5 rounded bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 font-mono text-[11px] hover:border-indigo-400"
                        >
                          +0.1s
                        </button>
                      </div>
                    </div>
                  </div>

                  {/* Quick Segment Actions */}
                  <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                    <button
                      type="button"
                      disabled={snapping}
                      onClick={handleSnapSelected}
                      title={tr('Tự động ôm sát giọng nói, bỏ khoảng lặng thừa ở 2 đầu đoạn này', 'Tighten region boundaries to speech, removing edge silence')}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg font-medium border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800"
                    >
                      {snapping ? <Loader2 className="w-3 h-3 animate-spin" /> : <Magnet className="w-3 h-3 text-indigo-500" />}
                      {tr('Gọn khoảng lặng', 'Snap Silence')}
                    </button>
                    <button
                      type="button"
                      onClick={handleSplitAtPlayhead}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg font-medium border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800"
                    >
                      <Scissors className="w-3 h-3 text-amber-500" /> {tr('Tách tại Playhead', 'Split at Playhead')}
                    </button>
                    <button
                      type="button"
                      disabled={selectedIdx < 0 || selectedIdx >= sortedSegments.length - 1}
                      onClick={handleMergeWithNext}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg font-medium border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-35"
                    >
                      <Combine className="w-3 h-3 text-emerald-500" /> {tr('Gộp đoạn kế', 'Merge Next')}
                    </button>
                    <div className="flex-1" />
                    <button
                      type="button"
                      onClick={() => handleDeleteSegment(selectedSeg.id)}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg font-medium text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-500/15"
                    >
                      <Trash2 className="w-3 h-3" /> {tr('Xoá đoạn', 'Delete')}
                    </button>
                  </div>

                  {/* Transcript Textarea */}
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between text-xs gap-2">
                      <label className="font-semibold text-slate-700 dark:text-slate-200">
                        {tr('Lời thoại (Transcript) chuẩn Fine-tune', 'Transcript for Fine-Tuning')}
                      </label>
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          disabled={transcribing}
                          onClick={() => handleAutoTranscribe(selectedSeg.id)}
                          className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-semibold bg-amber-50 dark:bg-amber-500/15 text-amber-800 dark:text-amber-300 hover:bg-amber-100 disabled:opacity-50"
                        >
                          {transcribing ? <Loader2 className="w-3 h-3 animate-spin" /> : <Mic className="w-3 h-3" />}
                          {tr('Nhận dạng đoạn này', 'Transcribe Segment')}
                        </button>
                        <span className="text-[11px] font-mono text-slate-400">
                          {selWordCount} {tr('từ', 'words')} · {selectedSeg.text.trim().length} {tr('ký tự', 'chars')}
                          {selDur > 0 && selWordCount > 0 ? ` · ${(selWordCount / selDur).toFixed(1)} ${tr('từ/s', 'w/s')}` : ''}
                        </span>
                      </div>
                    </div>
                    <textarea
                      ref={textareaRef}
                      rows={3}
                      value={selectedSeg.text}
                      onChange={(e) => {
                        const val = e.target.value;
                        updateSegments(
                          (prev) =>
                            prev.map((s) =>
                              s.id === selectedSeg.id ? { ...s, text: val } : s
                            ),
                          false
                        );
                      }}
                      placeholder={tr(
                        'Gõ chính xác lời thoại (đầy đủ dấu câu phẩy, chấm, chấm hỏi)... Bấm Ctrl+Space để nghe lại đoạn này, Ctrl+Enter để sang đoạn kế!',
                        'Type exact transcript with full punctuation... Press Ctrl+Space to replay, Ctrl+Enter to jump to the next segment!'
                      )}
                      className="w-full p-3 rounded-xl text-sm border border-slate-200 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-900/70 focus:outline-none focus:ring-2 focus:ring-indigo-500/40 leading-relaxed"
                    />

                    {/* Live G2P Phoneme Feedback */}
                    {phonemeInfo && (
                      <div className="flex items-center gap-2 text-[11px] px-2.5 py-1.5 rounded-lg bg-slate-50 dark:bg-slate-900/70 border border-slate-200/60 dark:border-slate-800">
                        {phonemeInfo.ok ? (
                          <span className="font-mono font-semibold text-emerald-600 dark:text-emerald-400 shrink-0">
                            G2P ✓
                          </span>
                        ) : (
                          <span className="font-mono font-semibold text-amber-600 shrink-0">
                            <AlertTriangle className="w-3 h-3 inline mr-0.5" /> G2P
                          </span>
                        )}
                        <span className="font-mono text-slate-500 dark:text-slate-400 truncate">
                          {phonemeInfo.phones || phonemeInfo.warning}
                        </span>
                      </div>
                    )}
                  </div>

                  {/* Single-Segment Commit Row */}
                  <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-slate-100 dark:border-slate-800">
                    <button
                      type="button"
                      onClick={() => playSegment(selectedSeg)}
                      className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-semibold border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800"
                    >
                      <Play className="w-3.5 h-3.5 text-indigo-500 fill-current" />
                      {tr('Nghe lại đoạn (Ctrl+Space)', 'Replay Region (Ctrl+Space)')}
                    </button>

                    <button
                      type="button"
                      disabled={committing || selDur < 0.3}
                      onClick={() => handleCommitSegments([selectedSeg])}
                      className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-semibold bg-indigo-600 hover:bg-indigo-700 text-white shadow-xs disabled:opacity-40"
                    >
                      {committing ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Save className="w-3.5 h-3.5" />}
                      {selectedSeg.exported_clip_id
                        ? tr('Xuất lại đoạn này vào Dataset', 'Re-export to Dataset')
                        : tr('Đưa đoạn này vào Dataset', 'Add Segment to Dataset')}
                    </button>
                  </div>
                </>
              )}
            </div>

            {/* Right: Segment Queue + Batch Commit */}
            <div className="lg:col-span-5 rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-[#111622] p-4 flex flex-col justify-between gap-3">
              <div className="space-y-2.5">
                <div className="flex items-center justify-between">
                  <div>
                    <div className="text-xs font-bold">
                      {tr('Danh sách đoạn cắt', 'Segments')} ({summary.total})
                    </div>
                    <div className="text-[11px] text-slate-400">
                      {summary.validDur} {tr('đạt chuẩn 3–15s', 'valid 3–15s')} · {summary.readyWithText} {tr('đã có text', 'transcribed')} · {tr('Tổng', 'Total')} {fmtTime(summary.totalDur, false)}
                    </div>
                  </div>
                  {sortedSegments.length > 0 && (
                    <button
                      type="button"
                      onClick={() => {
                        if (window.confirm(tr('Xoá toàn bộ các đoạn nháp trên bàn cắt này?', 'Clear all draft segments on this timeline?'))) {
                          updateSegments(() => []);
                          setSelectedId(null);
                        }
                      }}
                      className="text-[11px] text-slate-400 hover:text-rose-500"
                    >
                      {tr('Xoá tất cả', 'Clear all')}
                    </button>
                  )}
                </div>

                {/* Scrollable Queue */}
                <div className="max-h-[260px] overflow-y-auto space-y-1.5 pr-1">
                  {sortedSegments.length === 0 ? (
                    <div className="py-8 text-center text-xs text-slate-400">
                      {tr('Chưa có đoạn cắt nào.', 'No segments yet.')}
                    </div>
                  ) : (
                    sortedSegments.map((seg, idx) => {
                      const d = seg.end - seg.start;
                      const ok = d >= MIN_FINETUNE_SEC && d <= MAX_FINETUNE_SEC;
                      const isSel = seg.id === selectedId;
                      return (
                        <div
                          key={seg.id}
                          onClick={() => {
                            setSelectedId(seg.id);
                            seekTo(seg.start);
                          }}
                          className={`group cursor-pointer rounded-xl p-2 border transition flex items-start gap-2 ${
                            isSel
                              ? 'border-indigo-500 bg-indigo-50/70 dark:bg-indigo-500/15'
                              : 'border-slate-200/70 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700'
                          }`}
                        >
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              setSelectedId(seg.id);
                              playSegment(seg);
                            }}
                            title={tr('Nghe đoạn này', 'Play this segment')}
                            className="w-6 h-6 mt-0.5 rounded-full bg-indigo-600/90 hover:bg-indigo-700 text-white flex items-center justify-center shrink-0"
                          >
                            <Play className="w-3 h-3 fill-current ml-0.5" />
                          </button>

                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-1.5 text-[11px] font-mono">
                              <span className="font-bold text-slate-700 dark:text-slate-200">#{idx + 1}</span>
                              <span className="text-slate-400">
                                {fmtTime(seg.start)}–{fmtTime(seg.end)}
                              </span>
                              <span
                                className={`px-1.5 py-0.2 rounded font-semibold ${
                                  ok
                                    ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-500/20 dark:text-emerald-300'
                                    : 'bg-rose-100 text-rose-700 dark:bg-rose-500/20 dark:text-rose-300'
                                }`}
                              >
                                {d.toFixed(1)}s
                              </span>
                              {seg.exported_clip_id && (
                                <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
                              )}
                            </div>
                            <div className="text-xs truncate mt-0.5 text-slate-600 dark:text-slate-300">
                              {seg.text.trim() ? (
                                seg.text
                              ) : (
                                <span className="italic text-amber-500/90">{tr('Chưa nhập lời thoại...', 'Missing transcript...')}</span>
                              )}
                            </div>
                          </div>

                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              handleDeleteSegment(seg.id);
                            }}
                            className="p-1 rounded text-slate-400 opacity-0 group-hover:opacity-100 hover:text-rose-500 transition"
                            title={tr('Xoá đoạn', 'Delete segment')}
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      );
                    })
                  )}
                </div>
              </div>

              {/* Batch Commit Controls */}
              <div className="pt-3 border-t border-slate-100 dark:border-slate-800 space-y-2.5">
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 text-[11px] text-slate-600 dark:text-slate-300">
                  <label className="inline-flex items-center gap-1.5 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={commitAutoDenoise}
                      onChange={(e) => setCommitAutoDenoise(e.target.checked)}
                    />
                    <Wand2 className="w-3 h-3 text-emerald-500" /> {tr('Lọc nhiễu AI', 'AI Denoise')}
                  </label>
                  <label className="inline-flex items-center gap-1.5 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={commitAutoTrim}
                      onChange={(e) => setCommitAutoTrim(e.target.checked)}
                    />
                    {tr('Cắt lặng thêm', 'Extra trim')}
                  </label>
                  <label className="inline-flex items-center gap-1.5 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={commitIncludeEmptyText}
                      onChange={(e) => setCommitIncludeEmptyText(e.target.checked)}
                    />
                    {tr('Gồm đoạn chưa có text', 'Include empty text')}
                  </label>
                </div>

                <button
                  type="button"
                  disabled={committing || batchCommitCandidates.length === 0}
                  onClick={() => handleCommitSegments(batchCommitCandidates)}
                  className="w-full py-2.5 px-4 rounded-xl text-xs font-semibold bg-emerald-600 hover:bg-emerald-700 text-white shadow-xs transition flex items-center justify-center gap-1.5 disabled:opacity-40"
                >
                  {committing ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : (
                    <CheckCircle2 className="w-4 h-4" />
                  )}
                  {tr(
                    `Đưa tất cả đoạn đạt chuẩn vào Dataset (${batchCommitCandidates.length} đoạn)`,
                    `Commit All Valid Segments to Dataset (${batchCommitCandidates.length})`
                  )}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

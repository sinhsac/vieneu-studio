import React, { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  AudioWaveform,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Copy,
  Crop,
  Database,
  Download,
  FileArchive,
  FolderOutput,
  Loader2,
  Mic,
  Play,
  Plus,
  Scissors,
  Sparkles,
  Trash2,
  Upload,
  Wand2,
  XCircle,
} from 'lucide-react';
import {
  ActiveTrack,
  DatasetClip,
  DatasetDetail,
  DatasetSummary,
  TeleprompterPack,
} from '../types';
import { apiJson, formatDuration } from '../lib/api';
import { useI18n } from '../lib/i18n';
import { AudioRecorder } from '../components/AudioRecorder';
import { AudioSegmentEditor } from '../components/AudioSegmentEditor';
import { ClipCropModal } from '../components/ClipCropModal';
import { MiniWaveform } from '../components/MiniWaveform';

interface DatasetViewProps {
  onTrackReady: (track: ActiveTrack) => void;
  notify: (msg: string, type?: 'info' | 'success' | 'error') => void;
}

export const DatasetView: React.FC<DatasetViewProps> = ({ onTrackReady, notify }) => {
  const { tr } = useI18n();
  const [list, setList] = useState<DatasetSummary[]>([]);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [detail, setDetail] = useState<DatasetDetail | null>(null);
  const [packs, setPacks] = useState<TeleprompterPack[]>([]);

  // Create modal
  const [showCreate, setShowCreate] = useState(false);
  const [newName, setNewName] = useState('');
  const [newSpeaker, setNewSpeaker] = useState('');

  // Ingest mode tabs
  const [ingestTab, setIngestTab] = useState<'teleprompter' | 'editor' | 'autosplit' | 'upload'>('editor');
  const [croppingClip, setCroppingClip] = useState<DatasetClip | null>(null);
  const [packId, setPackId] = useState('balanced_vi');
  const [customPromptsText, setCustomPromptsText] = useState('');
  const [promptIdx, setPromptIdx] = useState(0);
  const [autoTrim, setAutoTrim] = useState(true);
  const [autoDenoise, setAutoDenoise] = useState(false);
  const [uploading, setUploading] = useState(false);

  // Auto-split controls
  const [splitMinSec, setSplitMinSec] = useState(3.5);
  const [splitMaxSec, setSplitMaxSec] = useState(12.0);
  const [splitSilenceDb, setSplitSilenceDb] = useState(30);

  // CSV import
  const [csvText, setCsvText] = useState('');

  // Clip list filter & processing state
  const [clipFilter, setClipFilter] = useState<'all' | 'ready' | 'missing_text' | 'issues'>('all');
  const [busyClipId, setBusyClipId] = useState<string | null>(null);

  // Export result
  const [exporting, setExporting] = useState(false);
  const [exportRes, setExportRes] = useState<any>(null);

  const splitFileRef = useRef<HTMLInputElement | null>(null);
  const multiClipRef = useRef<HTMLInputElement | null>(null);

  const refreshList = async (selectId?: string) => {
    try {
      const res = await apiJson<{ datasets: DatasetSummary[] }>('/api/datasets');
      setList(res.datasets || []);
      const target = selectId || activeId || res.datasets?.[0]?.id || null;
      if (target) {
        setActiveId(target);
        const d = await apiJson<DatasetDetail>(`/api/datasets/${target}`);
        setDetail(d);
      } else {
        setDetail(null);
      }
    } catch {}
  };

  useEffect(() => {
    refreshList();
    apiJson<{ packs: TeleprompterPack[] }>('/api/datasets/teleprompter')
      .then((r) => setPacks(r.packs || []))
      .catch(() => {});
  }, []);

  const ensureDataset = async (): Promise<string> => {
    if (activeId) return activeId;
    const created = await apiJson<DatasetDetail>('/api/datasets', {
      method: 'POST',
      body: JSON.stringify({ name: tr('Bộ dữ liệu giọng đọc #1', 'My Voice Dataset #1'), speaker_name: tr('Giọng của tôi', 'My Voice') }),
    });
    setActiveId(created.id);
    setDetail(created);
    await refreshList(created.id);
    return created.id;
  };

  const handleCreateDataset = async () => {
    if (!newName.trim()) return;
    try {
      const created = await apiJson<DatasetDetail>('/api/datasets', {
        method: 'POST',
        body: JSON.stringify({ name: newName.trim(), speaker_name: newSpeaker.trim() || newName.trim() }),
      });
      setShowCreate(false);
      setNewName('');
      setNewSpeaker('');
      setExportRes(null);
      await refreshList(created.id);
      notify(tr(`Đã tạo bộ dữ liệu "${created.name}"`, `Created dataset "${created.name}"`), 'success');
    } catch (err: any) {
      notify(err.message, 'error');
    }
  };

  const activePack = packs.find((p) => p.id === packId) || packs[0];
  const activePrompts = customPromptsText.trim()
    ? customPromptsText.split('\n').map((s) => s.trim()).filter(Boolean)
    : activePack?.prompts || [];
  const currentPrompt = activePrompts[promptIdx % Math.max(1, activePrompts.length)] || '';

  const handleTeleprompterRecorded = async (blob: Blob) => {
    setUploading(true);
    try {
      const dsId = await ensureDataset();
      const fd = new FormData();
      fd.append('file', blob, `rec_${Date.now()}.webm`);
      fd.append('text', currentPrompt);
      fd.append('auto_trim', String(autoTrim));
      fd.append('auto_denoise', String(autoDenoise));
      const res = await apiJson(`/api/datasets/${dsId}/clips`, { method: 'POST', body: fd });
      setDetail(res.dataset);
      refreshList(dsId);
      setPromptIdx((i) => (i + 1) % Math.max(1, activePrompts.length));
      notify(
        tr(
          `Đã lưu clip (${res.clip.metrics.duration}s) & chuyển câu tiếp theo!`,
          `Saved clip (${res.clip.metrics.duration}s) & moved to next prompt!`
        ),
        'success'
      );
    } catch (err: any) {
      notify(err.message, 'error');
    } finally {
      setUploading(false);
    }
  };

  const handleAutoSplitUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0];
    if (!f) return;
    setUploading(true);
    try {
      const dsId = await ensureDataset();
      const fd = new FormData();
      fd.append('file', f);
      fd.append('min_sec', String(splitMinSec));
      fd.append('max_sec', String(splitMaxSec));
      fd.append('silence_db', String(splitSilenceDb));
      const res = await apiJson(`/api/datasets/${dsId}/auto-split`, { method: 'POST', body: fd });
      setDetail(res.dataset);
      refreshList(dsId);
      notify(
        tr(
          `Đã tự động cắt thành ${res.added_count} clip sạch (3–12s)!`,
          `Auto-split into ${res.added_count} clean clips (3–12s)!`
        ),
        'success'
      );
    } catch (err: any) {
      notify(err.message, 'error');
    } finally {
      setUploading(false);
      e.target.value = '';
    }
  };

  const handleMultiClipUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files || []);
    if (!files.length) return;
    setUploading(true);
    try {
      const dsId = await ensureDataset();
      let latest: DatasetDetail | null = null;
      for (const f of files) {
        const fd = new FormData();
        fd.append('file', f);
        fd.append('text', '');
        fd.append('auto_trim', String(autoTrim));
        fd.append('auto_denoise', 'false');
        const res = await apiJson(`/api/datasets/${dsId}/clips`, { method: 'POST', body: fd });
        latest = res.dataset;
      }
      if (latest) setDetail(latest);
      refreshList(dsId);
      notify(tr(`Đã nạp ${files.length} file audio vào bộ dữ liệu!`, `Imported ${files.length} audio file(s) into dataset!`), 'success');
    } catch (err: any) {
      notify(err.message, 'error');
    } finally {
      setUploading(false);
      e.target.value = '';
    }
  };

  const handleImportCsv = async () => {
    if (!activeId || !csvText.trim()) return;
    try {
      const res = await apiJson(`/api/datasets/${activeId}/import-csv`, {
        method: 'POST',
        body: JSON.stringify({ csv_text: csvText }),
      });
      setDetail(res.dataset);
      setCsvText('');
      notify(tr(`Đã khớp văn bản cho ${res.updated} clip!`, `Matched transcripts for ${res.updated} clip(s)!`), 'success');
    } catch (err: any) {
      notify(err.message, 'error');
    }
  };

  const handleUpdateClipText = async (clip: DatasetClip, text: string) => {
    if (!activeId) return;
    try {
      const res = await apiJson(`/api/datasets/${activeId}/clips/${clip.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ text }),
      });
      setDetail((prev) =>
        prev
          ? {
              ...prev,
              stats: res.stats,
              clips: prev.clips.map((c) => (c.id === clip.id ? res.clip : c)),
            }
          : prev
      );
    } catch (err: any) {
      notify(err.message, 'error');
    }
  };

  const handleProcessClip = async (
    clip: DatasetClip,
    opts: { denoise?: boolean; trim?: boolean; studio_clean?: boolean }
  ) => {
    if (!activeId) return;
    setBusyClipId(clip.id);
    try {
      const res = await apiJson(`/api/datasets/${activeId}/clips/${clip.id}/process`, {
        method: 'POST',
        body: JSON.stringify(opts),
      });
      setDetail((prev) =>
        prev
          ? {
              ...prev,
              stats: res.stats,
              clips: prev.clips.map((c) => (c.id === clip.id ? res.clip : c)),
            }
          : prev
      );
      notify(
        opts.studio_clean
          ? tr('Đã làm sạch clip bằng Studio Voice Cleaner!', 'Studio Voice Cleaner applied to clip!')
          : opts.denoise
          ? tr('Đã lọc nhiễu AI cho clip!', 'AI Denoise applied to clip!')
          : tr('Đã cắt khoảng lặng đầu/cuối!', 'Trimmed leading/trailing silence!'),
        'success'
      );
    } catch (err: any) {
      notify(err.message, 'error');
    } finally {
      setBusyClipId(null);
    }
  };

  const handleDeleteClip = async (clipId: string) => {
    if (!activeId) return;
    try {
      const res = await apiJson(`/api/datasets/${activeId}/clips/${clipId}`, { method: 'DELETE' });
      setDetail((prev) =>
        prev ? { ...prev, stats: res.stats, clips: prev.clips.filter((c) => c.id !== clipId) } : prev
      );
    } catch (err: any) {
      notify(err.message, 'error');
    }
  };

  const handleExport = async (writeToFinetuneDir: boolean) => {
    if (!activeId) return;
    setExporting(true);
    try {
      const res = await apiJson(`/api/datasets/${activeId}/export`, {
        method: 'POST',
        body: JSON.stringify({ only_valid: true, write_to_finetune_dir: writeToFinetuneDir }),
      });
      setExportRes(res);
      notify(
        writeToFinetuneDir
          ? tr(`Đã xuất ${res.exported_clips} clip thẳng vào thư mục fine-tune!`, `Exported ${res.exported_clips} clip(s) directly to fine-tune folder!`)
          : tr(`Đã đóng gói ${res.exported_clips} clip thành file ZIP!`, `Packaged ${res.exported_clips} clip(s) into ZIP!`),
        'success'
      );
    } catch (err: any) {
      notify(err.message, 'error');
    } finally {
      setExporting(false);
    }
  };

  const filteredClips = (detail?.clips || []).filter((c) => {
    if (clipFilter === 'ready') return Boolean(c.text.trim()) && c.metrics.status !== 'fail';
    if (clipFilter === 'missing_text') return !c.text.trim();
    if (clipFilter === 'issues') return c.metrics.status !== 'pass' || !c.text.trim();
    return true;
  });

  const stats = detail?.stats;

  return (
    <div className="space-y-5">
      {/* Top Dataset Selector & Stats Dashboard */}
      <div className="rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-[#111622] p-5 shadow-xs space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3 flex-wrap">
            <div className="w-10 h-10 rounded-xl bg-indigo-50 dark:bg-indigo-500/15 text-indigo-600 dark:text-indigo-400 flex items-center justify-center">
              <Database className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-base font-bold">{tr('Bộ thu thập Dataset Fine-tune (LoRA)', 'Fine-Tune Dataset Studio (LoRA)')}</h2>
              <p className="text-xs text-slate-500">
                {tr('Xuất chuẩn', 'Exports clean')} <code className="font-mono">metadata.csv</code> + <code className="font-mono">raw_audio/</code> ({tr('3–15s, 1 người nói', '3–15s, single speaker')}) {tr('dùng ngay cho', 'ready for')} <code className="font-mono">prepare_dataset.py</code>.
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            {list.length > 0 && (
              <select
                value={activeId || ''}
                onChange={(e) => {
                  setExportRes(null);
                  refreshList(e.target.value);
                }}
                className="px-3 py-2 rounded-xl text-xs font-semibold border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900"
              >
                {list.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.name} ({d.stats.clip_count} {tr('clip', 'clips')} · {formatDuration(d.stats.ready_duration)})
                  </option>
                ))}
              </select>
            )}
            <button
              type="button"
              onClick={() => setShowCreate(true)}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold bg-indigo-600 hover:bg-indigo-700 text-white"
            >
              <Plus className="w-3.5 h-3.5" />
              {tr('Tạo bộ mới', 'New Dataset')}
            </button>
          </div>
        </div>

        {/* Health metrics */}
        {stats && (
          <div className="grid grid-cols-2 sm:grid-cols-5 gap-3 pt-2 border-t border-slate-100 dark:border-slate-800">
            <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-900/60">
              <div className="text-[11px] text-slate-400">{tr('Tổng số clip', 'Total Clips')}</div>
              <div className="text-lg font-bold font-mono">{stats.clip_count}</div>
            </div>
            <div className="p-3 rounded-xl bg-emerald-50/70 dark:bg-emerald-500/10">
              <div className="text-[11px] text-emerald-700 dark:text-emerald-300">{tr('Đạt chuẩn Fine-tune', 'Ready for Fine-Tune')}</div>
              <div className="text-lg font-bold font-mono text-emerald-700 dark:text-emerald-300">
                {stats.ready_count} <span className="text-xs font-normal">({formatDuration(stats.ready_duration)})</span>
              </div>
            </div>
            <div className="p-3 rounded-xl bg-amber-50/70 dark:bg-amber-500/10">
              <div className="text-[11px] text-amber-700 dark:text-amber-300">{tr('Chưa có văn bản', 'Missing Text')}</div>
              <div className="text-lg font-bold font-mono text-amber-700 dark:text-amber-300">
                {stats.missing_text_count}
              </div>
            </div>
            <div className="p-3 rounded-xl bg-rose-50/70 dark:bg-rose-500/10">
              <div className="text-[11px] text-rose-700 dark:text-rose-300">{tr('Lỗi thời lượng (<3s / >15s)', 'Duration Fail (<3s / >15s)')}</div>
              <div className="text-lg font-bold font-mono text-rose-700 dark:text-rose-300">{stats.fail_count}</div>
            </div>
            <div className="p-3 rounded-xl bg-indigo-50/70 dark:bg-indigo-500/10 col-span-2 sm:col-span-1">
              <div className="flex justify-between text-[11px] text-indigo-700 dark:text-indigo-300 mb-1">
                <span>{tr('Mục tiêu 10 phút', '10-Min Goal')}</span>
                <span className="font-mono font-semibold">{stats.progress_10m_pct}%</span>
              </div>
              <div className="h-2 rounded-full bg-indigo-200/70 dark:bg-indigo-950 overflow-hidden mt-2">
                <div
                  className="h-full bg-indigo-600 dark:bg-indigo-400 transition-all"
                  style={{ width: `${stats.progress_10m_pct}%` }}
                />
              </div>
            </div>
          </div>
        )}
      </div>

      {/* 4 Fast Data Collection Modes */}
      <div className="rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-[#111622] overflow-hidden shadow-xs">
        <div className="px-4 pt-3 border-b border-slate-100 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2">
          <div className="flex gap-1 flex-wrap">
            {[
              { id: 'editor', label: tr('1. Cắt Audio & Gõ Text (Pro)', '1. Pro Audio Slicer & Text'), icon: AudioWaveform },
              { id: 'teleprompter', label: tr('2. Thu âm theo kịch bản', '2. Teleprompter Recording'), icon: Mic },
              { id: 'autosplit', label: tr('3. Tự động cắt nhanh', '3. Quick Auto-Split'), icon: Scissors },
              { id: 'upload', label: tr('4. Tải nhiều clip & CSV', '4. Bulk Clips & CSV'), icon: Upload },
            ].map((t) => {
              const Icon = t.icon;
              return (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => setIngestTab(t.id as any)}
                  className={`inline-flex items-center gap-1.5 px-3.5 py-2.5 text-xs font-semibold border-b-2 transition ${
                    ingestTab === t.id
                      ? 'border-indigo-600 text-indigo-600 dark:border-indigo-400 dark:text-indigo-300'
                      : 'border-transparent text-slate-500 hover:text-slate-800 dark:hover:text-slate-200'
                  }`}
                >
                  <Icon className="w-3.5 h-3.5" />
                  {t.label}
                </button>
              );
            })}
          </div>

          {ingestTab !== 'editor' && (
            <div className="flex items-center gap-3 pb-2 text-xs">
              <label className="inline-flex items-center gap-1.5 cursor-pointer">
                <input type="checkbox" checked={autoTrim} onChange={(e) => setAutoTrim(e.target.checked)} />
                {tr('Tự cắt khoảng lặng', 'Auto trim silence')}
              </label>
              <label className="inline-flex items-center gap-1.5 cursor-pointer">
                <input type="checkbox" checked={autoDenoise} onChange={(e) => setAutoDenoise(e.target.checked)} />
                {tr('Tự lọc nhiễu AI', 'Auto AI denoise')}
              </label>
            </div>
          )}
        </div>

        <div className="p-5">
          {ingestTab === 'editor' && (
            <AudioSegmentEditor
              datasetId={activeId}
              sources={detail?.sources || []}
              ensureDataset={ensureDataset}
              onDatasetUpdated={(ds) => {
                setDetail(ds);
                setActiveId(ds.id);
                refreshList(ds.id);
              }}
              notify={notify}
            />
          )}

          {ingestTab === 'teleprompter' && (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <select
                  value={packId}
                  onChange={(e) => {
                    setPackId(e.target.value);
                    setPromptIdx(0);
                  }}
                  className="px-3 py-1.5 rounded-xl text-xs font-medium border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900"
                >
                  {packs.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
                </select>

                <div className="flex items-center gap-2 text-xs font-mono text-slate-500">
                  <button
                    type="button"
                    onClick={() => setPromptIdx((i) => (i - 1 + activePrompts.length) % Math.max(1, activePrompts.length))}
                    className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800"
                  >
                    <ChevronLeft className="w-3.5 h-3.5" />
                  </button>
                  <span>
                    {tr('Câu', 'Prompt')} {(promptIdx % Math.max(1, activePrompts.length)) + 1} / {activePrompts.length}
                  </span>
                  <button
                    type="button"
                    onClick={() => setPromptIdx((i) => (i + 1) % Math.max(1, activePrompts.length))}
                    className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800"
                  >
                    <ChevronRight className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>

              {/* Large Teleprompter Card */}
              <div className="p-6 rounded-2xl bg-gradient-to-br from-indigo-50/80 to-slate-50 dark:from-indigo-500/10 dark:to-slate-900/80 border border-indigo-200/70 dark:border-indigo-500/25 text-center space-y-4">
                <div className="text-[11px] uppercase tracking-wider font-semibold text-indigo-600 dark:text-indigo-400">
                  {tr('Đọc to, rõ ràng câu dưới đây (mục tiêu 4–12 giây)', 'Read clearly at a natural pace (target 4–12 seconds)')}
                </div>
                <p className="text-lg sm:text-xl font-medium leading-relaxed text-slate-900 dark:text-slate-100 max-w-3xl mx-auto">
                  “{currentPrompt}”
                </p>
                <div className="flex justify-center pt-2">
                  <AudioRecorder
                    label={
                      uploading
                        ? tr('Đang lưu & phân tích...', 'Saving & analyzing...')
                        : tr('Bấm để thu câu này', 'Record This Prompt')
                    }
                    disabled={uploading}
                    onRecorded={handleTeleprompterRecorded}
                  />
                </div>
              </div>

              <details className="text-xs text-slate-500">
                <summary className="cursor-pointer font-medium hover:text-indigo-600">
                  {tr('Hoặc dán danh sách câu kịch bản riêng của bạn (mỗi dòng 1 câu)', 'Or paste your own custom prompt list (one per line)')}
                </summary>
                <textarea
                  value={customPromptsText}
                  onChange={(e) => {
                    setCustomPromptsText(e.target.value);
                    setPromptIdx(0);
                  }}
                  rows={4}
                  placeholder={tr('Dán mỗi câu một dòng vào đây...', 'Paste one sentence per line here...')}
                  className="mt-2 w-full p-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900"
                />
              </details>
            </div>
          )}

          {ingestTab === 'autosplit' && (
            <div className="space-y-4">
              <p className="text-xs text-slate-500">
                {tr(
                  'Tải lên 1 file Podcast, ghi âm dài hoặc Video phỏng vấn của một người nói — hệ thống tự động tách theo khoảng lặng thành các clip 3–12 giây chuẩn Fine-tune và đo chất lượng âm thanh từng đoạn!',
                  'Upload a single-speaker podcast, long recording, or video — automatically split on silence into clean 3–12s LoRA clips with acoustic quality metrics.'
                )}
              </p>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
                <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-900/60">
                  <div className="flex justify-between mb-1">
                    <span>{tr('Độ dài tối thiểu', 'Min duration')}</span>
                    <span className="font-mono font-semibold">{splitMinSec}s</span>
                  </div>
                  <input
                    type="range"
                    min={2.5}
                    max={6}
                    step={0.5}
                    value={splitMinSec}
                    onChange={(e) => setSplitMinSec(parseFloat(e.target.value))}
                    className="w-full"
                  />
                </div>
                <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-900/60">
                  <div className="flex justify-between mb-1">
                    <span>{tr('Độ dài tối đa', 'Max duration')}</span>
                    <span className="font-mono font-semibold">{splitMaxSec}s</span>
                  </div>
                  <input
                    type="range"
                    min={7}
                    max={14.5}
                    step={0.5}
                    value={splitMaxSec}
                    onChange={(e) => setSplitMaxSec(parseFloat(e.target.value))}
                    className="w-full"
                  />
                </div>
                <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-900/60">
                  <div className="flex justify-between mb-1">
                    <span>{tr('Ngưỡng cắt im lặng', 'Silence threshold')}</span>
                    <span className="font-mono font-semibold">-{splitSilenceDb} dB</span>
                  </div>
                  <input
                    type="range"
                    min={18}
                    max={45}
                    step={2}
                    value={splitSilenceDb}
                    onChange={(e) => setSplitSilenceDb(parseInt(e.target.value))}
                    className="w-full"
                  />
                </div>
              </div>

              <input
                ref={splitFileRef}
                type="file"
                accept="audio/*,video/*"
                className="hidden"
                onChange={handleAutoSplitUpload}
              />
              <button
                type="button"
                disabled={uploading}
                onClick={() => splitFileRef.current?.click()}
                className="w-full py-6 rounded-2xl border-2 border-dashed border-slate-200 dark:border-slate-800 hover:border-indigo-400 transition flex flex-col items-center gap-2 text-xs font-semibold text-slate-600 dark:text-slate-300"
              >
                {uploading ? (
                  <Loader2 className="w-6 h-6 animate-spin text-indigo-500" />
                ) : (
                  <Scissors className="w-6 h-6 text-indigo-500" />
                )}
                <span>
                  {uploading
                    ? tr('Đang phân tích & tách đoạn...', 'Analyzing & splitting...')
                    : tr('Chọn file Audio / Video dài để tự động tách clip', 'Choose Long Audio / Video to Auto-Split')}
                </span>
              </button>
            </div>
          )}

          {ingestTab === 'upload' && (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div className="space-y-2">
                <input
                  ref={multiClipRef}
                  type="file"
                  multiple
                  accept="audio/*"
                  className="hidden"
                  onChange={handleMultiClipUpload}
                />
                <button
                  type="button"
                  disabled={uploading}
                  onClick={() => multiClipRef.current?.click()}
                  className="w-full h-36 rounded-2xl border-2 border-dashed border-slate-200 dark:border-slate-800 hover:border-indigo-400 transition flex flex-col items-center justify-center gap-2 text-xs font-semibold"
                >
                  {uploading ? <Loader2 className="w-6 h-6 animate-spin text-indigo-500" /> : <Upload className="w-6 h-6 text-indigo-500" />}
                  {tr('Tải lên nhiều file audio (.wav, .mp3, .flac, .m4a)', 'Upload Multiple Audio Clips (.wav, .mp3, .flac, .m4a)')}
                </button>
              </div>
              <div className="space-y-2">
                <textarea
                  value={csvText}
                  onChange={(e) => setCsvText(e.target.value)}
                  rows={4}
                  placeholder={tr(
                    'Dán metadata.csv để khớp nhanh văn bản:\nclip_0001.wav|Xin chào các bạn.\nclip_0002.wav|Hôm nay trời rất đẹp.',
                    'Paste metadata.csv to match transcripts:\nclip_0001.wav|Hello everyone.\nclip_0002.wav|Today is a wonderful day.'
                  )}
                  className="w-full p-3 rounded-xl text-xs font-mono border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900"
                />
                <button
                  type="button"
                  disabled={!csvText.trim() || !activeId}
                  onClick={handleImportCsv}
                  className="px-4 py-1.5 rounded-xl text-xs font-semibold bg-indigo-600 text-white disabled:opacity-40"
                >
                  {tr('Áp dụng văn bản từ CSV', 'Apply Transcripts from CSV')}
                </button>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Clip Curation Table + Export */}
      {detail && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-1.5 flex-wrap text-xs">
              {[
                { id: 'all', label: `${tr('Tất cả', 'All')} (${detail.clips.length})` },
                { id: 'ready', label: `${tr('Đạt chuẩn', 'Ready')} (${stats?.ready_count || 0})` },
                { id: 'missing_text', label: `${tr('Chưa có text', 'No Text')} (${stats?.missing_text_count || 0})` },
                { id: 'issues', label: tr('Cần kiểm tra', 'Needs Review') },
              ].map((f) => (
                <button
                  key={f.id}
                  type="button"
                  onClick={() => setClipFilter(f.id as any)}
                  className={`px-3 py-1.5 rounded-xl font-medium transition ${
                    clipFilter === f.id
                      ? 'bg-indigo-600 text-white'
                      : 'bg-white dark:bg-[#111622] border border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300'
                  }`}
                >
                  {f.label}
                </button>
              ))}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={exporting || !stats?.ready_count}
                onClick={() => handleExport(false)}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-semibold border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#111622] hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-40"
              >
                <FileArchive className="w-3.5 h-3.5 text-indigo-500" />
                {tr('Xuất file ZIP', 'Export ZIP')}
              </button>
              <button
                type="button"
                disabled={exporting || !stats?.ready_count}
                onClick={() => handleExport(true)}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-semibold bg-emerald-600 hover:bg-emerald-700 text-white shadow-sm disabled:opacity-40"
              >
                {exporting ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <FolderOutput className="w-3.5 h-3.5" />}
                {tr('Xuất thẳng ra thư mục Fine-tune', 'Export to Fine-Tune Folder')}
              </button>
            </div>
          </div>

          {/* Export Success & Copyable LoRA Commands */}
          {exportRes && (
            <div className="rounded-2xl border border-emerald-200 dark:border-emerald-500/30 bg-emerald-50/70 dark:bg-emerald-500/10 p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="text-xs font-semibold text-emerald-800 dark:text-emerald-200">
                  ✅ {tr(`Đã xuất ${exportRes.exported_clips} clip`, `Exported ${exportRes.exported_clips} clip(s)`)} ({formatDuration(exportRes.total_duration)}) {tr('chuẩn VieNeu LoRA!', 'ready for VieNeu LoRA!')}
                  {exportRes.finetune_dir && <span className="font-mono ml-1">→ {exportRes.finetune_dir}</span>}
                </div>
                <a
                  href={exportRes.zip_url}
                  download
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold bg-emerald-600 text-white hover:bg-emerald-700"
                >
                  <Download className="w-3.5 h-3.5" />
                  {tr('Tải ZIP Dataset', 'Download ZIP Dataset')}
                </a>
              </div>

              <div className="space-y-1.5">
                {Object.entries(exportRes.commands || {}).map(([key, cmd]: [string, any]) => (
                  <div
                    key={key}
                    className="flex items-center gap-2 px-3 py-2 rounded-xl bg-slate-900 text-slate-100 text-[11px] font-mono"
                  >
                    <span className="text-emerald-400 uppercase shrink-0 w-20">{key}</span>
                    <code className="flex-1 truncate">{cmd}</code>
                    <button
                      type="button"
                      onClick={() => {
                        navigator.clipboard.writeText(cmd);
                        notify(tr('Đã sao chép câu lệnh!', 'Command copied!'), 'info');
                      }}
                      className="p-1 text-slate-400 hover:text-white shrink-0"
                    >
                      <Copy className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Clips List */}
          <div className="space-y-2.5">
            {filteredClips.length === 0 ? (
              <div className="rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-[#111622] p-10 text-center text-xs text-slate-400">
                {tr(
                  'Chưa có clip nào trong bộ lọc này. Hãy cắt audio bằng Bàn cắt Pro, thu âm Teleprompter hoặc tải audio lên ở khung phía trên!',
                  'No clips in this filter yet. Slice existing audio in the Pro Slicer, record via Teleprompter, or upload audio clips above!'
                )}
              </div>
            ) : (
              filteredClips.map((clip) => (
                <ClipRow
                  key={clip.id}
                  clip={clip}
                  busy={busyClipId === clip.id}
                  onPlay={() =>
                    onTrackReady({
                      id: `ds_${clip.id}`,
                      title: clip.file_name,
                      subtitle: `${clip.metrics.duration}s · SNR ${clip.metrics.snr_db} dB`,
                      url: `${clip.url}?t=${clip.updated_at || clip.created_at}`,
                      format: 'wav',
                      duration: clip.metrics.duration,
                      peaks: clip.peaks,
                      autoPlay: true,
                    })
                  }
                  onSaveText={(txt) => handleUpdateClipText(clip, txt)}
                  onCrop={() => setCroppingClip(clip)}
                  onStudioClean={() => handleProcessClip(clip, { studio_clean: true, trim: true })}
                  onDenoise={() => handleProcessClip(clip, { denoise: true })}
                  onTrim={() => handleProcessClip(clip, { trim: true })}
                  onDelete={() => handleDeleteClip(clip.id)}
                />
              ))
            )}
          </div>
        </div>
      )}

      {/* Clip Precision Crop Modal */}
      {croppingClip && activeId && (
        <ClipCropModal
          datasetId={activeId}
          clip={croppingClip}
          onClose={() => setCroppingClip(null)}
          onSaved={(updatedClip, newStats) => {
            setDetail((prev) =>
              prev
                ? {
                    ...prev,
                    stats: newStats,
                    clips: prev.clips.map((c) => (c.id === updatedClip.id ? updatedClip : c)),
                  }
                : prev
            );
          }}
          notify={notify}
        />
      )}

      {/* Create Dataset Modal */}
      {showCreate && (
        <div className="fixed inset-0 z-50 bg-black/50 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="w-full max-w-md rounded-2xl bg-white dark:bg-[#141926] border border-slate-200 dark:border-slate-800 p-5 shadow-xl space-y-4">
            <h3 className="text-base font-semibold">{tr('Tạo bộ dữ liệu Fine-tune mới', 'Create New Fine-Tune Dataset')}</h3>
            <div className="space-y-3">
              <div>
                <label className="block text-xs text-slate-400 mb-1">{tr('Tên bộ dữ liệu', 'Dataset Name')}</label>
                <input
                  type="text"
                  value={newName}
                  onChange={(e) => setNewName(e.target.value)}
                  placeholder={tr('VD: Giọng kể chuyện Nam Bắc', 'e.g. Warm Narrator Voice')}
                  autoFocus
                  className="w-full px-3.5 py-2 rounded-xl text-sm border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900"
                />
              </div>
              <div>
                <label className="block text-xs text-slate-400 mb-1">{tr('Tên người nói (1 LoRA = 1 người nói)', 'Speaker Name (1 LoRA = 1 Speaker)')}</label>
                <input
                  type="text"
                  value={newSpeaker}
                  onChange={(e) => setNewSpeaker(e.target.value)}
                  placeholder={tr('VD: Minh Anh', 'e.g. Alex')}
                  className="w-full px-3.5 py-2 rounded-xl text-sm border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900"
                />
              </div>
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowCreate(false)}
                className="px-4 py-2 rounded-xl text-xs text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                {tr('Huỷ', 'Cancel')}
              </button>
              <button
                type="button"
                onClick={handleCreateDataset}
                className="px-4 py-2 rounded-xl text-xs font-semibold bg-indigo-600 hover:bg-indigo-700 text-white"
              >
                {tr('Tạo mới', 'Create')}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

interface ClipRowProps {
  clip: DatasetClip;
  busy: boolean;
  onPlay: () => void;
  onSaveText: (text: string) => void;
  onCrop: () => void;
  onStudioClean: () => void;
  onDenoise: () => void;
  onTrim: () => void;
  onDelete: () => void;
}

const ClipRow: React.FC<ClipRowProps> = ({
  clip,
  busy,
  onPlay,
  onSaveText,
  onCrop,
  onStudioClean,
  onDenoise,
  onTrim,
  onDelete,
}) => {
  const { tr } = useI18n();
  const [val, setVal] = useState(clip.text);
  useEffect(() => setVal(clip.text), [clip.text]);

  const statusBadge =
    clip.metrics.status === 'fail' ? (
      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-semibold bg-rose-100 text-rose-700 dark:bg-rose-500/20 dark:text-rose-300">
        <XCircle className="w-3 h-3" /> {tr('Lỗi độ dài', 'Duration Fail')}
      </span>
    ) : clip.metrics.status === 'warn' ? (
      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-semibold bg-amber-100 text-amber-700 dark:bg-amber-500/20 dark:text-amber-300">
        <AlertTriangle className="w-3 h-3" /> {tr('Cảnh báo', 'Warning')}
      </span>
    ) : (
      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-semibold bg-emerald-100 text-emerald-700 dark:bg-emerald-500/20 dark:text-emerald-300">
        <CheckCircle2 className="w-3 h-3" /> {tr('Đạt chuẩn', 'Ready')}
      </span>
    );

  return (
    <div className="rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-[#111622] p-3.5 shadow-xs space-y-2.5">
      <div className="flex flex-wrap items-center gap-3">
        <button
          type="button"
          onClick={onPlay}
          className="w-8 h-8 rounded-full bg-indigo-600 hover:bg-indigo-700 text-white flex items-center justify-center shrink-0"
        >
          <Play className="w-3.5 h-3.5 fill-current ml-0.5" />
        </button>

        <div className="w-32 shrink-0">
          <div className="text-xs font-mono font-semibold truncate">{clip.file_name}</div>
          <div className="text-[11px] font-mono text-slate-400">
            {clip.metrics.duration}s · SNR {clip.metrics.snr_db}dB · {clip.metrics.rms_db}dB
          </div>
        </div>

        <MiniWaveform peaks={clip.peaks} height={24} className="w-28 hidden md:flex shrink-0" />

        {statusBadge}
        {clip.denoised && (
          <span className="text-[10px] px-1.5 py-0.5 rounded bg-indigo-50 text-indigo-700 dark:bg-indigo-500/15 dark:text-indigo-300 font-medium">
            {tr('Đã lọc nhiễu', 'Denoised')}
          </span>
        )}

        <div className="flex-1" />

        <div className="flex items-center gap-1">
          <button
            type="button"
            disabled={busy}
            onClick={onCrop}
            title={tr('Mở sóng âm để cắt chỉnh đầu/cuối chính xác', 'Open waveform to precision-crop clip')}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-[11px] font-medium border border-indigo-200 dark:border-indigo-500/40 text-indigo-600 dark:text-indigo-300 hover:bg-indigo-50 dark:hover:bg-indigo-500/15"
          >
            <Crop className="w-3 h-3" /> {tr('Cắt chỉnh', 'Crop')}
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={onTrim}
            title={tr('Cắt khoảng lặng đầu/cuối', 'Trim leading/trailing silence')}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-[11px] font-medium border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800"
          >
            <Scissors className="w-3 h-3" /> {tr('Cắt lặng', 'Trim')}
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={onStudioClean}
            title={tr('Studio Voice Cleaner (lọc ồn + cắt lặng + chuẩn hoá -16 LUFS bằng FFmpeg)', 'FFmpeg Studio Voice Cleaner (denoise + trim + -16 LUFS)')}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-[11px] font-medium border border-sky-200 dark:border-sky-500/40 text-sky-700 dark:text-sky-300 hover:bg-sky-50 dark:hover:bg-sky-500/15"
          >
            <Sparkles className="w-3 h-3" /> {tr('Làm sạch', 'Clean')}
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={onDenoise}
            title={tr('Lọc nhiễu AI (ONNX)', 'AI Denoise (ONNX)')}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-[11px] font-medium border border-slate-200 dark:border-slate-700 hover:bg-emerald-50 hover:text-emerald-700 dark:hover:bg-emerald-500/15"
          >
            {busy ? <Loader2 className="w-3 h-3 animate-spin" /> : <Wand2 className="w-3 h-3" />}
            {tr('Lọc nhiễu', 'Denoise')}
          </button>
          <button
            type="button"
            onClick={onDelete}
            className="p-1.5 rounded-lg text-slate-400 hover:text-rose-500"
            title={tr('Xoá clip', 'Delete clip')}
          >
            <Trash2 className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      <div className="flex items-center gap-2">
        <input
          type="text"
          value={val}
          onChange={(e) => setVal(e.target.value)}
          onBlur={() => val !== clip.text && onSaveText(val)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.currentTarget.blur();
            }
          }}
          placeholder={tr(
            'Nhập chính xác lời thoại (có dấu câu đầy đủ) rồi nhấn Enter để lưu...',
            'Type exact transcript with punctuation and press Enter to save...'
          )}
          className="flex-1 px-3 py-2 rounded-xl text-sm border border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-900/50 focus:outline-none focus:ring-2 focus:ring-indigo-500/40"
        />
        {clip.phoneme_ok && (
          <span
            title={`sea-g2p: ${clip.phonemes_preview}`}
            className="text-[11px] font-mono px-2 py-1 rounded-lg bg-slate-100 dark:bg-slate-800 text-emerald-600 dark:text-emerald-400 shrink-0"
          >
            G2P ✓
          </span>
        )}
      </div>

      {clip.metrics.issues.length > 0 && (
        <div className="text-[11px] text-amber-600 dark:text-amber-400 flex flex-wrap gap-2">
          {clip.metrics.issues.map((iss, i) => (
            <span key={i}>• {iss}</span>
          ))}
        </div>
      )}
    </div>
  );
};

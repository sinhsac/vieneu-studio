import React, { useRef, useState } from 'react';
import {
  CheckCircle2,
  Loader2,
  Mic,
  Play,
  Save,
  Sparkles,
  Star,
  Trash2,
  Upload,
  Wand2,
} from 'lucide-react';
import { ActiveTrack, AudioMetrics, Voice } from '../types';
import { apiJson, formatDuration, streamSSE } from '../lib/api';
import { useI18n } from '../lib/i18n';
import { AudioRecorder } from '../components/AudioRecorder';
import { MiniWaveform } from '../components/MiniWaveform';

interface VoiceLabViewProps {
  voices: Voice[];
  onVoicesUpdated: () => void;
  onUseVoiceInTts: (voiceId: string) => void;
  onPreviewVoice: (voice: Voice) => Promise<void>;
  onTrackReady: (track: ActiveTrack) => void;
  notify: (msg: string, type?: 'info' | 'success' | 'error') => void;
}

interface RefClip {
  ref_id: string;
  filename: string;
  url: string;
  metrics: AudioMetrics;
  peaks: number[];
}

export const VoiceLabView: React.FC<VoiceLabViewProps> = ({
  voices,
  onVoicesUpdated,
  onUseVoiceInTts,
  onPreviewVoice,
  onTrackReady,
  notify,
}) => {
  const { tr } = useI18n();
  const [origRef, setOrigRef] = useState<RefClip | null>(null);
  const [cleanRef, setCleanRef] = useState<RefClip | null>(null);
  const [useClean, setUseClean] = useState(true);
  const [uploading, setUploading] = useState(false);
  const [denoising, setDenoising] = useState(false);

  const [testText, setTestText] = useState(
    'Xin chào! Đây là giọng nói nhân bản tức thì của tôi trên VieNeu Studio. Nghe rất tự nhiên và rõ nét phải không?'
  );
  const [testing, setTesting] = useState(false);

  const [saveName, setSaveName] = useState('');
  const [saveDesc, setSaveDesc] = useState('');
  const [saveGender, setSaveGender] = useState('male');
  const [saving, setSaving] = useState(false);

  const [libFilter, setLibFilter] = useState<'all' | 'user' | 'featured'>('all');
  const [previewingId, setPreviewingId] = useState<string | null>(null);

  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const activeRef = (useClean && cleanRef) ? cleanRef : origRef;

  const uploadBlob = async (blob: Blob | File, filename: string) => {
    setUploading(true);
    setCleanRef(null);
    try {
      const fd = new FormData();
      fd.append('file', blob, filename);
      const res = await apiJson<RefClip>('/api/voices/upload-ref', { method: 'POST', body: fd });
      setOrigRef(res);
      setUseClean(false);
      notify(
        tr(
          `Đã nạp audio mẫu (${res.metrics.duration}s · SNR ${res.metrics.snr_db} dB)`,
          `Loaded reference audio (${res.metrics.duration}s · SNR ${res.metrics.snr_db} dB)`
        ),
        'success'
      );
    } catch (err: any) {
      notify(err.message, 'error');
    } finally {
      setUploading(false);
    }
  };

  const handleDenoise = async () => {
    if (!origRef) return;
    setDenoising(true);
    try {
      const res = await apiJson<RefClip>('/api/voices/denoise-ref', {
        method: 'POST',
        body: JSON.stringify({ ref_id: origRef.ref_id }),
      });
      setCleanRef(res);
      setUseClean(true);
      notify(
        tr(
          'Đã lọc nhiễu AI thành công! Bạn có thể nghe so sánh Gốc vs Đã lọc.',
          'AI Denoise completed! Toggle Original vs. Denoised to compare.'
        ),
        'success'
      );
    } catch (err: any) {
      notify(err.message, 'error');
    } finally {
      setDenoising(false);
    }
  };

  const handleStudioClean = async () => {
    if (!origRef) return;
    setDenoising(true);
    try {
      const res = await apiJson<RefClip>('/api/voices/clean-ref', {
        method: 'POST',
        body: JSON.stringify({ ref_id: origRef.ref_id, strength: 'medium', trim_silence: true, normalize: true }),
      });
      setCleanRef(res);
      setUseClean(true);
      notify(
        tr(
          'Đã làm sạch mẫu giọng bằng Studio Cleaner (lọc ồn + cắt lặng + chuẩn hoá -16 LUFS)!',
          'Studio Voice Cleaner applied (denoise + trim silence + -16 LUFS)! Compare Original vs Cleaned.'
        ),
        'success'
      );
    } catch (err: any) {
      notify(err.message, 'error');
    } finally {
      setDenoising(false);
    }
  };

  const handleTestClone = async () => {
    if (!activeRef) {
      notify(tr('Hãy tải lên hoặc thu âm mẫu trước.', 'Please upload or record a reference sample first.'), 'error');
      return;
    }
    if (!testText.trim()) return;
    setTesting(true);
    try {
      const res = await streamSSE(
        '/api/tts/stream',
        {
          text: testText,
          ref_id: activeRef.ref_id,
          denoise: !cleanRef,
          format: 'wav',
          title: `${tr('Thử clone giọng', 'Clone Test')} (${saveName || tr('Mẫu mới', 'New Sample')})`,
        },
        () => {}
      );
      if (res?.item) {
        onTrackReady({
          id: res.item.id,
          title: res.item.title,
          subtitle: tr('Clone giọng tức thì', 'Instant Voice Clone'),
          url: res.item.url,
          format: res.item.format,
          duration: res.item.duration,
          peaks: res.item.peaks,
          autoPlay: true,
        });
        notify(tr('Đã tổng hợp thử giọng clone!', 'Voice clone preview synthesized!'), 'success');
      }
    } catch (err: any) {
      notify(err.message, 'error');
    } finally {
      setTesting(false);
    }
  };

  const handleSaveVoice = async () => {
    if (!activeRef) {
      notify(tr('Hãy nạp audio mẫu trước.', 'Please load a reference audio first.'), 'error');
      return;
    }
    if (!saveName.trim()) {
      notify(tr('Hãy đặt tên cho giọng của bạn.', 'Please give your voice a name.'), 'error');
      return;
    }
    setSaving(true);
    try {
      await apiJson('/api/voices/save', {
        method: 'POST',
        body: JSON.stringify({
          ref_id: activeRef.ref_id,
          name: saveName.trim(),
          description: saveDesc.trim(),
          gender: saveGender,
          denoise: !cleanRef,
        }),
      });
      onVoicesUpdated();
      notify(
        tr(
          `Đã lưu giọng "${saveName.trim()}" vào Thư viện! Dùng được ngay ở mọi tab.`,
          `Saved voice "${saveName.trim()}" to Library! Ready to use across all tabs.`
        ),
        'success'
      );
      setSaveName('');
      setSaveDesc('');
    } catch (err: any) {
      notify(err.message, 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteVoice = async (voiceId: string) => {
    if (!window.confirm(tr(`Xoá giọng đã lưu "${voiceId}"?`, `Delete saved voice "${voiceId}"?`))) return;
    try {
      await apiJson(`/api/voices/${encodeURIComponent(voiceId)}`, { method: 'DELETE' });
      onVoicesUpdated();
      notify(tr(`Đã xoá giọng "${voiceId}".`, `Deleted voice "${voiceId}".`), 'info');
    } catch (err: any) {
      notify(err.message, 'error');
    }
  };

  const filteredVoices = voices.filter((v) => {
    if (libFilter === 'user') return v.is_user;
    if (libFilter === 'featured') return v.featured !== null;
    return true;
  });

  return (
    <div className="space-y-6">
      {/* Voice Cloning Workshop */}
      <div className="rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-[#111622] p-5 shadow-xs space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-bold flex items-center gap-2">
              <Sparkles className="w-4 h-4 text-indigo-500" />
              {tr('Nhân bản giọng nói tức thì (Zero-shot Voice Cloning)', 'Zero-Shot Instant Voice Cloning')}
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              {tr(
                'Chỉ cần 4–12 giây audio giọng nói rõ ràng (không cần gõ văn bản mẫu) để clone & lưu vĩnh viễn.',
                'Provide just 4–12 seconds of clean speech (no reference transcript needed) to clone & save permanently.'
              )}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2.5">
            <input
              ref={fileInputRef}
              type="file"
              accept="audio/*,video/*"
              className="hidden"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) uploadBlob(f, f.name);
                e.target.value = '';
              }}
            />
            <button
              type="button"
              disabled={uploading}
              onClick={() => fileInputRef.current?.click()}
              className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl text-sm font-semibold border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 transition"
            >
              {uploading ? <Loader2 className="w-4 h-4 animate-spin" /> : <Upload className="w-4 h-4" />}
              {tr('Tải file audio mẫu', 'Upload Reference Audio')}
            </button>
            <AudioRecorder
              label={tr('Thu mẫu từ Micro', 'Record Reference')}
              disabled={uploading}
              onRecorded={(blob) => uploadBlob(blob, 'mic_sample.webm')}
            />
          </div>
        </div>

        {origRef && (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 pt-2 border-t border-slate-100 dark:border-slate-800">
            {/* Reference Audio & Denoise A/B */}
            <div className="lg:col-span-5 space-y-3">
              <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-900/60 border border-slate-200/70 dark:border-slate-800 space-y-3">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold">{tr('Audio mẫu đang chọn', 'Active Reference Audio')}</span>
                  <span className="text-[11px] font-mono text-slate-500">
                    {activeRef?.metrics.duration}s · SNR {activeRef?.metrics.snr_db} dB · {activeRef?.metrics.rms_db} dBFS
                  </span>
                </div>

                <MiniWaveform peaks={activeRef?.peaks} active height={36} />

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() =>
                      activeRef &&
                      onTrackReady({
                        id: `ref_${activeRef.ref_id}`,
                        title:
                          useClean && cleanRef
                            ? tr('Mẫu giọng (Đã lọc nhiễu AI)', 'Reference (AI Denoised)')
                            : tr('Mẫu giọng (Gốc)', 'Reference (Original)'),
                        subtitle: `${activeRef.metrics.duration}s`,
                        url: activeRef.url,
                        format: 'wav',
                        duration: activeRef.metrics.duration,
                        peaks: activeRef.peaks,
                        autoPlay: true,
                      })
                    }
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-indigo-600 text-white hover:bg-indigo-700"
                  >
                    <Play className="w-3.5 h-3.5 fill-current" />
                    {tr('Nghe mẫu', 'Play Sample')}
                  </button>

                  <button
                    type="button"
                    disabled={denoising}
                    onClick={handleDenoise}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-emerald-50 text-emerald-700 hover:bg-emerald-100 dark:bg-emerald-500/15 dark:text-emerald-300"
                  >
                    {denoising ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Wand2 className="w-3.5 h-3.5" />}
                    {tr('Lọc nhiễu AI (ONNX)', 'AI Denoise (ONNX)')}
                  </button>

                  <button
                    type="button"
                    disabled={denoising}
                    onClick={handleStudioClean}
                    title={tr('Lọc tiếng quạt/ồn nền + cắt khoảng lặng + chuẩn hoá âm lượng bằng FFmpeg', 'FFmpeg spectral denoise + silence trim + loudness leveling')}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-sky-50 text-sky-700 hover:bg-sky-100 dark:bg-sky-500/15 dark:text-sky-300"
                  >
                    {denoising ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Sparkles className="w-3.5 h-3.5" />}
                    {tr('Voice Cleaner (Studio)', 'Studio Voice Cleaner')}
                  </button>

                  {cleanRef && (
                    <div className="inline-flex rounded-lg bg-slate-200/70 dark:bg-slate-800 p-0.5 text-[11px] font-semibold">
                      <button
                        type="button"
                        onClick={() => setUseClean(false)}
                        className={`px-2 py-1 rounded-md ${!useClean ? 'bg-white dark:bg-slate-700 shadow-xs' : 'text-slate-500'}`}
                      >
                        {tr('Bản gốc', 'Original')}
                      </button>
                      <button
                        type="button"
                        onClick={() => setUseClean(true)}
                        className={`px-2 py-1 rounded-md ${useClean ? 'bg-white dark:bg-slate-700 text-emerald-600 dark:text-emerald-300 shadow-xs' : 'text-slate-500'}`}
                      >
                        {tr('Đã lọc', 'Denoised')}
                      </button>
                    </div>
                  )}
                </div>
              </div>

              {/* Save Voice Form */}
              <div className="p-3.5 rounded-xl border border-indigo-200/70 dark:border-indigo-500/30 bg-indigo-50/40 dark:bg-indigo-500/5 space-y-2.5">
                <div className="text-xs font-semibold text-indigo-900 dark:text-indigo-200">
                  {tr('Lưu giọng vào Thư viện (dùng lại mãi mãi)', 'Save Voice to Library (Permanent)')}
                </div>
                <div className="grid grid-cols-3 gap-2">
                  <input
                    type="text"
                    value={saveName}
                    onChange={(e) => setSaveName(e.target.value)}
                    placeholder={tr('Tên giọng (VD: Giọng đọc của tôi)', 'Voice name (e.g. My Narrator)')}
                    className="col-span-2 px-3 py-2 rounded-xl text-xs border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900"
                  />
                  <select
                    value={saveGender}
                    onChange={(e) => setSaveGender(e.target.value)}
                    className="px-2.5 py-2 rounded-xl text-xs border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900"
                  >
                    <option value="male">{tr('Nam', 'Male')}</option>
                    <option value="female">{tr('Nữ', 'Female')}</option>
                  </select>
                </div>
                <input
                  type="text"
                  value={saveDesc}
                  onChange={(e) => setSaveDesc(e.target.value)}
                  placeholder={tr('Mô tả ngắn (VD: Giọng kể chuyện ấm áp, miền Bắc)', 'Short description (e.g. Warm storytelling voice)')}
                  className="w-full px-3 py-2 rounded-xl text-xs border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900"
                />
                <button
                  type="button"
                  disabled={saving}
                  onClick={handleSaveVoice}
                  className="w-full py-2 rounded-xl text-xs font-semibold bg-indigo-600 hover:bg-indigo-700 text-white flex items-center justify-center gap-1.5 disabled:opacity-50"
                >
                  {saving ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Save className="w-3.5 h-3.5" />}
                  {tr('Lưu vào Thư viện Giọng', 'Save to Voice Library')}
                </button>
              </div>
            </div>

            {/* Instant Test Clone */}
            <div className="lg:col-span-7 flex flex-col gap-3">
              <label className="text-xs font-semibold text-slate-600 dark:text-slate-300">
                {tr('Đọc thử ngay bằng giọng mẫu vừa nạp', 'Test synthesis with this reference voice')}
              </label>
              <textarea
                value={testText}
                onChange={(e) => setTestText(e.target.value)}
                rows={5}
                className="w-full p-3.5 rounded-xl text-sm border border-slate-200 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-900/50 focus:outline-none focus:ring-2 focus:ring-indigo-500/40"
              />
              <div className="flex justify-end">
                <button
                  type="button"
                  disabled={testing}
                  onClick={handleTestClone}
                  className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl text-sm font-semibold bg-slate-900 hover:bg-slate-800 dark:bg-indigo-500 dark:hover:bg-indigo-400 text-white transition disabled:opacity-50"
                >
                  {testing ? <Loader2 className="w-4 h-4 animate-spin" /> : <Mic className="w-4 h-4" />}
                  {tr('Nghe thử giọng Clone', 'Preview Cloned Voice')}
                </button>
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Voice Library Grid */}
      <div className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-sm font-bold">
            {tr('Thư viện Giọng nói', 'Voice Library')} ({voices.length} {tr('giọng', 'voices')})
          </h3>
          <div className="inline-flex rounded-xl bg-white dark:bg-[#111622] border border-slate-200 dark:border-slate-800 p-1 text-xs">
            {[
              { id: 'all', label: `${tr('Tất cả', 'All')} (${voices.length})` },
              { id: 'user', label: `${tr('Giọng của tôi', 'My Voices')} (${voices.filter((v) => v.is_user).length})` },
              { id: 'featured', label: tr('⭐ Nổi bật', '⭐ Featured') },
            ].map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => setLibFilter(t.id as any)}
                className={`px-3 py-1 rounded-lg font-medium transition ${
                  libFilter === t.id
                    ? 'bg-indigo-600 text-white'
                    : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                }`}
              >
                {t.label}
              </button>
            ))}
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
          {filteredVoices.map((v) => (
            <div
              key={v.id}
              className="rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-[#111622] p-4 shadow-xs flex flex-col justify-between gap-3 hover:border-indigo-300 dark:hover:border-indigo-500/50 transition"
            >
              <div className="flex items-start gap-3">
                <div
                  className={`w-10 h-10 rounded-xl flex items-center justify-center font-bold text-sm shrink-0 ${
                    v.is_user
                      ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-500/20 dark:text-emerald-300'
                      : v.gender === 'female'
                        ? 'bg-rose-100 text-rose-700 dark:bg-rose-500/20 dark:text-rose-300'
                        : 'bg-indigo-100 text-indigo-700 dark:bg-indigo-500/20 dark:text-indigo-300'
                  }`}
                >
                  {v.name.slice(0, 1).toUpperCase()}
                </div>
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-1.5">
                    <span className="text-sm font-semibold truncate">{v.name}</span>
                    {v.featured !== null && <Star className="w-3.5 h-3.5 text-amber-500 fill-amber-400 shrink-0" />}
                    {v.is_user && (
                      <span className="text-[10px] px-1.5 py-0.5 rounded bg-emerald-100 text-emerald-700 dark:bg-emerald-500/20 dark:text-emerald-300 font-medium">
                        {tr('Đã lưu', 'Saved')}
                      </span>
                    )}
                  </div>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 line-clamp-2">
                    {v.description || `${v.gender === 'female' ? tr('Nữ', 'Female') : tr('Nam', 'Male')} · ${v.region}`}
                  </p>
                </div>
              </div>

              <div className="flex items-center justify-between pt-2 border-t border-slate-100 dark:border-slate-800/80">
                <button
                  type="button"
                  disabled={previewingId !== null}
                  onClick={async () => {
                    setPreviewingId(v.id);
                    try {
                      await onPreviewVoice(v);
                    } finally {
                      setPreviewingId(null);
                    }
                  }}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium text-slate-600 hover:text-indigo-600 hover:bg-indigo-50 dark:text-slate-300 dark:hover:bg-slate-800 transition"
                >
                  {previewingId === v.id ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Play className="w-3.5 h-3.5 fill-current" />
                  )}
                  {tr('Nghe thử', 'Preview')}
                </button>

                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => onUseVoiceInTts(v.id)}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-semibold bg-indigo-50 text-indigo-700 hover:bg-indigo-100 dark:bg-indigo-500/15 dark:text-indigo-300 transition"
                  >
                    <CheckCircle2 className="w-3.5 h-3.5" />
                    {tr('Dùng ngay', 'Use Voice')}
                  </button>
                  {v.is_user && (
                    <button
                      type="button"
                      onClick={() => handleDeleteVoice(v.id)}
                      className="p-1.5 rounded-lg text-slate-400 hover:text-rose-500 hover:bg-rose-50 dark:hover:bg-rose-500/10"
                      title={tr('Xoá giọng này', 'Delete voice')}
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
};

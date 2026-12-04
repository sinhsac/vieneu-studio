import React, { useRef, useState } from 'react';
import {
  ChevronDown,
  ChevronUp,
  FileUp,
  Globe,
  Loader2,
  Play,
  SlidersHorizontal,
  Sparkles,
  Square,
  Trash2,
  Zap,
} from 'lucide-react';
import { ActiveTrack, EngineStatus, Voice } from '../types';
import { apiJson, formatDuration, streamSSE } from '../lib/api';
import { useI18n } from '../lib/i18n';
import { VoicePicker } from '../components/VoicePicker';
import { AudioMasteringControls } from '../components/AudioMasteringControls';

interface TtsViewProps {
  voices: Voice[];
  selectedVoice: string;
  onSelectVoice: (id: string) => void;
  onPreviewVoice: (voice: Voice) => Promise<void>;
  engineStatus: EngineStatus | null;
  onTrackReady: (track: ActiveTrack) => void;
  onHistoryChanged: () => void;
  notify: (msg: string, type?: 'info' | 'success' | 'error') => void;
  initialText?: string;
}

const EMOTION_TAGS = [
  { tag: '[cười]', labelVi: '😊 Cười', labelEn: '😊 Laugh' },
  { tag: '[thở dài]', labelVi: '😮‍💨 Thở dài', labelEn: '😮‍💨 Sigh' },
  { tag: '[hắng giọng]', labelVi: '🗣️ Hắng giọng', labelEn: '🗣️ Clear throat' },
];

const QUICK_SAMPLES = [
  {
    labelVi: 'Giới thiệu',
    labelEn: 'Intro (VI)',
    text: 'Xin chào! Chào mừng bạn đến với VieNeu Studio — phòng thu giọng nói tiếng Việt thế hệ mới với chất lượng âm thanh trong trẻo, tự nhiên và cực kỳ mượt mà.',
  },
  {
    labelVi: 'Có cảm xúc',
    labelEn: 'Emotions (VI)',
    text: '[hắng giọng] Xin chào mọi người! Hôm nay trời đẹp quá [cười], thật sự rất thích hợp để làm một tách cà phê nóng và nghe một cuốn sách hay. [thở dài] Đôi khi sống chậm lại một chút cũng thật tuyệt.',
  },
  {
    labelVi: 'Song ngữ Tech',
    labelEn: 'Bilingual Tech',
    text: 'Phiên bản VieNeu-TTS v3 Turbo hỗ trợ âm thanh 48 kHz, chạy trực tiếp trên CPU bằng ONNX Runtime mà không cần GPU, tích hợp Instant Voice Cloning và xuất MP3 cho Podcast hoặc Web Truyện Đọc.',
  },
  {
    labelVi: 'Tiếng Anh',
    labelEn: 'English Demo',
    text: 'Welcome to VieNeu Studio! This self-hosted 48 kilohertz neural voice studio runs smoothly on CPU or GPU with instant voice cloning and OpenAI-compatible API support.',
  },
];

export const TtsView: React.FC<TtsViewProps> = ({
  voices,
  selectedVoice,
  onSelectVoice,
  onPreviewVoice,
  engineStatus,
  onTrackReady,
  onHistoryChanged,
  notify,
  initialText,
}) => {
  const { tr } = useI18n();
  const [text, setText] = useState(
    initialText ||
      'Xin chào! Chào mừng bạn đến với VieNeu Studio. Hãy nhập đoạn văn bản bất kỳ, chọn giọng đọc yêu thích bên phải và nhấn Tạo giọng nói để nghe thử ngay.'
  );
  const [format, setFormat] = useState<'wav' | 'mp3'>('mp3');
  const [bitrate, setBitrate] = useState('128k');
  const [normalizeLufs, setNormalizeLufs] = useState(true);
  const [mastering, setMastering] = useState('none');
  const [bgmId, setBgmId] = useState('');
  const [bgmVolume, setBgmVolume] = useState(0.16);
  const [bgmDucking, setBgmDucking] = useState(true);
  const [useLexicon, setUseLexicon] = useState(true);
  const [liveStream, setLiveStream] = useState(false);
  const [showAdvanced, setShowAdvanced] = useState(false);

  // Web Audio gapless streaming player refs
  const streamCtxRef = useRef<AudioContext | null>(null);
  const streamNextTimeRef = useRef<number>(0);
  const streamSourcesRef = useRef<AudioBufferSourceNode[]>([]);

  // Advanced sampling
  const [temperature, setTemperature] = useState(0.8);
  const [topK, setTopK] = useState(25);
  const [topP, setTopP] = useState(0.95);
  const [repPenalty, setRepPenalty] = useState(1.2);
  const [maxChars, setMaxChars] = useState(256);
  const [nanoSteps, setNanoSteps] = useState(16);
  const [nanoCfg, setNanoCfg] = useState(3.0);

  // Import URL modal
  const [showUrlModal, setShowUrlModal] = useState(false);
  const [urlInput, setUrlInput] = useState('');
  const [importing, setImporting] = useState(false);

  // Job state
  const [running, setRunning] = useState(false);
  const [progress, setProgress] = useState(0);
  const [statusMsg, setStatusMsg] = useState('');
  const [jobId, setJobId] = useState<string | null>(null);
  const [lastElapsed, setLastElapsed] = useState<number | null>(null);

  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const isNano = engineStatus?.profile?.mode === 'v3nano';
  const wordCount = text.trim() ? text.trim().split(/\s+/).length : 0;
  const estSeconds = Math.round(wordCount / 2.8);

  const insertAtCursor = (snippet: string) => {
    const el = textareaRef.current;
    if (!el) {
      setText((prev) => `${prev} ${snippet} `);
      return;
    }
    const start = el.selectionStart;
    const end = el.selectionEnd;
    const before = text.slice(0, start);
    const after = text.slice(end);
    const padBefore = before && !before.endsWith(' ') ? ' ' : '';
    const padAfter = after && !after.startsWith(' ') ? ' ' : ' ';
    const next = `${before}${padBefore}${snippet}${padAfter}${after}`;
    setText(next);
    requestAnimationFrame(() => {
      el.focus();
      const pos = start + padBefore.length + snippet.length + padAfter.length;
      el.setSelectionRange(pos, pos);
    });
  };

  const stopLiveAudio = () => {
    for (const s of streamSourcesRef.current) {
      try {
        s.stop();
      } catch {}
    }
    streamSourcesRef.current = [];
    if (streamCtxRef.current) {
      streamCtxRef.current.close().catch(() => {});
      streamCtxRef.current = null;
    }
    streamNextTimeRef.current = 0;
  };

  const enqueueWavChunkB64 = async (b64: string) => {
    try {
      const bin = atob(b64);
      const bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      if (!streamCtxRef.current) {
        streamCtxRef.current = new AudioContext();
        streamNextTimeRef.current = streamCtxRef.current.currentTime + 0.05;
      }
      const ctx = streamCtxRef.current;
      if (ctx.state === 'suspended') await ctx.resume();
      const decoded = await ctx.decodeAudioData(bytes.buffer.slice(0));
      const src = ctx.createBufferSource();
      src.buffer = decoded;
      src.connect(ctx.destination);
      const startAt = Math.max(ctx.currentTime + 0.02, streamNextTimeRef.current);
      src.start(startAt);
      streamNextTimeRef.current = startAt + decoded.duration;
      streamSourcesRef.current.push(src);
    } catch {}
  };

  const handleSynthesize = async () => {
    if (!text.trim()) {
      notify(tr('Hãy nhập văn bản cần đọc trước.', 'Please enter text to synthesize first.'), 'error');
      return;
    }
    stopLiveAudio();
    setRunning(true);
    setProgress(5);
    setStatusMsg(
      liveStream
        ? tr('Đang kết nối Live Stream (phát ngay từng câu)...', 'Starting Live Stream (playing chunk-by-chunk)...')
        : tr('Đang khởi tạo tổng hợp...', 'Starting synthesis...')
    );
    setLastElapsed(null);

    try {
      const endpoint = liveStream ? '/api/tts/live-stream' : '/api/tts/stream';
      const result = await streamSSE(
        endpoint,
        {
          text,
          voice: selectedVoice || undefined,
          format,
          bitrate,
          normalize_lufs: normalizeLufs,
          mastering,
          bgm_id: bgmId || undefined,
          bgm_volume: bgmVolume,
          bgm_ducking: bgmDucking,
          use_lexicon: useLexicon,
          temperature,
          top_k: topK,
          top_p: topP,
          repetition_penalty: repPenalty,
          max_chars: maxChars,
          steps: nanoSteps,
          cfg: nanoCfg,
        },
        (ev) => {
          if (ev.job_id) setJobId(ev.job_id);
          if (typeof ev.percent === 'number') setProgress(ev.percent);
          if (ev.type === 'audio_chunk' && ev.wav_b64) {
            enqueueWavChunkB64(ev.wav_b64);
            const ttfb = ev.ttfb_ms ? ` · TTFB ${ev.ttfb_ms}ms` : '';
            setStatusMsg(
              tr(
                `⚡ Đang phát trực tiếp đoạn ${ev.chunk_index}/${ev.chunk_total}${ttfb}`,
                `⚡ Live streaming chunk ${ev.chunk_index}/${ev.chunk_total}${ttfb}`
              )
            );
          } else if (ev.message) {
            setStatusMsg(ev.message);
          }
        }
      );

      if (result?.item) {
        const item = result.item;
        setProgress(100);
        setLastElapsed(result.elapsed ?? null);
        const ttfbLabel = result.ttfb_ms ? ` · TTFB ${result.ttfb_ms}ms` : '';
        setStatusMsg(
          tr(
            `Hoàn tất trong ${result.elapsed}s · Audio ${formatDuration(item.duration)}${ttfbLabel}`,
            `Done in ${result.elapsed}s · Audio ${formatDuration(item.duration)}${ttfbLabel}`
          )
        );
        onTrackReady({
          id: item.id,
          title: item.title,
          subtitle: item.voice,
          url: item.url,
          format: item.format,
          duration: item.duration,
          peaks: item.peaks,
          autoPlay: !liveStream,
        });
        onHistoryChanged();
        notify(tr('Đã tạo giọng nói thành công!', 'Speech generated successfully!'), 'success');
      }
    } catch (err: any) {
      stopLiveAudio();
      setStatusMsg(err.message || tr('Đã dừng', 'Stopped'));
      notify(err.message || tr('Lỗi tạo giọng nói', 'Synthesis failed'), 'error');
    } finally {
      setRunning(false);
      setJobId(null);
    }
  };

  const handleCancel = async () => {
    stopLiveAudio();
    if (jobId) {
      await apiJson(`/api/jobs/${jobId}/cancel`, { method: 'POST' }).catch(() => {});
      setStatusMsg(tr('Đang dừng...', 'Stopping...'));
    }
  };

  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setImporting(true);
    try {
      const fd = new FormData();
      fd.append('file', file);
      const res = await apiJson('/api/import/file', { method: 'POST', body: fd });
      setText(res.text || '');
      notify(
        tr(
          `Đã nhập ${res.char_count} ký tự từ ${res.filename}`,
          `Imported ${res.char_count} characters from ${res.filename}`
        ),
        'success'
      );
    } catch (err: any) {
      notify(err.message, 'error');
    } finally {
      setImporting(false);
      e.target.value = '';
    }
  };

  const handleUrlImport = async () => {
    if (!urlInput.trim()) return;
    setImporting(true);
    try {
      const res = await apiJson('/api/import/url', {
        method: 'POST',
        body: JSON.stringify({ url: urlInput.trim(), max_chars: 15000 }),
      });
      setText(res.text || '');
      setShowUrlModal(false);
      setUrlInput('');
      notify(
        tr(
          `Đã trích xuất ${res.char_count} ký tự${res.title ? ` — ${res.title}` : ''}`,
          `Extracted ${res.char_count} characters${res.title ? ` — ${res.title}` : ''}`
        ),
        'success'
      );
    } catch (err: any) {
      notify(err.message, 'error');
    } finally {
      setImporting(false);
    }
  };

  const onEditorKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if ((e.ctrlKey || e.metaKey) && e.key === 'Enter' && !running) {
      e.preventDefault();
      handleSynthesize();
    }
  };

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
      {/* Left: Writing Canvas */}
      <div className="lg:col-span-8 flex flex-col gap-4">
        <div className="rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-[#111622] shadow-xs overflow-hidden">
          {/* Toolbar */}
          <div className="px-4 py-3 border-b border-slate-100 dark:border-slate-800/80 flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 flex-wrap">
              <span className="text-xs font-medium text-slate-400 mr-1">{tr('Cảm xúc:', 'Emotions:')}</span>
              {EMOTION_TAGS.map((em) => (
                <button
                  key={em.tag}
                  type="button"
                  onClick={() => insertAtCursor(em.tag)}
                  className="px-2.5 py-1 rounded-lg text-xs font-medium bg-indigo-50 hover:bg-indigo-100 text-indigo-700 dark:bg-indigo-500/15 dark:hover:bg-indigo-500/25 dark:text-indigo-300 transition"
                >
                  {tr(em.labelVi, em.labelEn)}
                </button>
              ))}
            </div>

            <div className="flex items-center gap-1.5">
              <input
                ref={fileInputRef}
                type="file"
                accept=".txt,.md,.srt,.pdf"
                className="hidden"
                onChange={handleFileUpload}
              />
              <button
                type="button"
                disabled={importing}
                onClick={() => fileInputRef.current?.click()}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800 transition"
              >
                <FileUp className="w-3.5 h-3.5" />
                {tr('Nhập file', 'Import File')}
              </button>
              <button
                type="button"
                onClick={() => setShowUrlModal(true)}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800 transition"
              >
                <Globe className="w-3.5 h-3.5" />
                {tr('Lấy từ URL', 'From URL')}
              </button>
              {text && (
                <button
                  type="button"
                  onClick={() => setText('')}
                  title={tr('Xoá trắng', 'Clear text')}
                  className="p-1.5 rounded-lg text-slate-400 hover:text-rose-500 hover:bg-rose-50 dark:hover:bg-rose-500/10 transition"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
          </div>

          {/* Textarea */}
          <textarea
            ref={textareaRef}
            value={text}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={onEditorKeyDown}
            rows={12}
            placeholder={tr(
              'Nhập hoặc dán văn bản tiếng Việt / song ngữ tại đây... (Nhấn Ctrl + Enter để đọc ngay)',
              'Type or paste Vietnamese / English text here... (Press Ctrl + Enter to generate)'
            )}
            className="w-full p-5 text-[15px] leading-relaxed bg-transparent text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none resize-y min-h-[280px]"
          />

          {/* Bottom bar of editor */}
          <div className="px-4 py-3 border-t border-slate-100 dark:border-slate-800/80 bg-slate-50/60 dark:bg-slate-900/40 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-3 text-xs text-slate-500 dark:text-slate-400 font-mono">
              <span>{text.length.toLocaleString()} {tr('ký tự', 'chars')}</span>
              <span>·</span>
              <span>{wordCount.toLocaleString()} {tr('từ', 'words')}</span>
              <span>·</span>
              <span>~{formatDuration(estSeconds)}</span>
            </div>

            <div className="flex items-center gap-2 flex-wrap">
              {QUICK_SAMPLES.map((s) => (
                <button
                  key={s.labelEn}
                  type="button"
                  onClick={() => setText(s.text)}
                  className="px-2.5 py-1 rounded-md text-xs text-slate-500 hover:text-indigo-600 hover:bg-indigo-50 dark:text-slate-400 dark:hover:text-indigo-300 dark:hover:bg-slate-800 transition"
                >
                  {tr('Mẫu:', 'Sample:')} {tr(s.labelVi, s.labelEn)}
                </button>
              ))}
            </div>
          </div>
        </div>

        {/* Action & Live Progress Bar */}
        <div className="rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-[#111622] p-4 shadow-xs flex flex-col gap-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-3 flex-wrap">
              <div className="inline-flex rounded-xl bg-slate-100 dark:bg-slate-800/90 p-1">
                {(['mp3', 'wav'] as const).map((f) => (
                  <button
                    key={f}
                    type="button"
                    onClick={() => setFormat(f)}
                    className={`px-3 py-1 rounded-lg text-xs font-semibold uppercase transition ${
                      format === f
                        ? 'bg-white dark:bg-slate-700 text-indigo-600 dark:text-indigo-300 shadow-xs'
                        : 'text-slate-500 dark:text-slate-400'
                    }`}
                  >
                    {f}
                  </button>
                ))}
              </div>

              {format === 'mp3' && (
                <select
                  value={bitrate}
                  onChange={(e) => setBitrate(e.target.value)}
                  className="px-2.5 py-1.5 rounded-xl text-xs font-medium border border-slate-200 dark:border-slate-700 bg-transparent"
                >
                  <option value="64k">{tr('64 kbps (Nhẹ)', '64 kbps (Light)')}</option>
                  <option value="96k">96 kbps (Web)</option>
                  <option value="128k">{tr('128 kbps (Chuẩn)', '128 kbps (Standard)')}</option>
                  <option value="192k">{tr('192 kbps (Cao)', '192 kbps (High)')}</option>
                </select>
              )}

              <label className="inline-flex items-center gap-2 text-xs text-slate-600 dark:text-slate-300 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={normalizeLufs}
                  onChange={(e) => setNormalizeLufs(e.target.checked)}
                  className="rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
                />
                {tr('Chuẩn hoá (-16 LUFS)', 'Normalize (-16 LUFS)')}
              </label>

              <label className="inline-flex items-center gap-1.5 text-xs text-slate-600 dark:text-slate-300 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={useLexicon}
                  onChange={(e) => setUseLexicon(e.target.checked)}
                  className="rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
                />
                {tr('Từ điển phát âm', 'Lexicon')}
              </label>

              <label
                className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-medium cursor-pointer select-none border transition ${
                  liveStream
                    ? 'bg-amber-50 dark:bg-amber-500/15 border-amber-300 dark:border-amber-500/40 text-amber-700 dark:text-amber-300'
                    : 'border-slate-200 dark:border-slate-700 text-slate-500'
                }`}
              >
                <input
                  type="checkbox"
                  checked={liveStream}
                  onChange={(e) => setLiveStream(e.target.checked)}
                  className="rounded accent-amber-500"
                />
                <Zap className="w-3.5 h-3.5" />
                {tr('Live Stream (nghe ngay)', 'Live Stream')}
              </label>
            </div>

            <div className="flex items-center gap-2">
              {running ? (
                <button
                  type="button"
                  onClick={handleCancel}
                  className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl text-sm font-semibold bg-rose-600 hover:bg-rose-700 text-white shadow-sm transition"
                >
                  <Square className="w-3.5 h-3.5 fill-current" />
                  {tr('Dừng lại', 'Stop')}
                </button>
              ) : (
                <button
                  type="button"
                  onClick={handleSynthesize}
                  className="inline-flex items-center gap-2 px-6 py-2.5 rounded-xl text-sm font-semibold bg-indigo-600 hover:bg-indigo-700 dark:bg-indigo-500 dark:hover:bg-indigo-400 text-white shadow-sm transition active:scale-[0.98]"
                >
                  <Sparkles className="w-4 h-4" />
                  {tr('Tạo giọng nói', 'Generate Speech')}
                  <span className="hidden sm:inline text-[11px] opacity-75 font-mono ml-1">Ctrl+↵</span>
                </button>
              )}
            </div>
          </div>

          <AudioMasteringControls
            mastering={mastering}
            onMasteringChange={setMastering}
            bgmId={bgmId}
            onBgmIdChange={setBgmId}
            bgmVolume={bgmVolume}
            onBgmVolumeChange={setBgmVolume}
            bgmDucking={bgmDucking}
            onBgmDuckingChange={setBgmDucking}
            compact
            notify={notify}
          />

          {(running || statusMsg) && (
            <div className="space-y-1.5 pt-1">
              <div className="flex items-center justify-between text-xs">
                <span className="text-slate-600 dark:text-slate-300 flex items-center gap-2 truncate">
                  {running && <Loader2 className="w-3.5 h-3.5 animate-spin text-indigo-500 shrink-0" />}
                  <span className="truncate">{statusMsg}</span>
                </span>
                <span className="font-mono text-slate-500 shrink-0 ml-2">
                  {running ? `${Math.round(progress)}%` : lastElapsed ? `${lastElapsed}s` : ''}
                </span>
              </div>
              <div className="h-1.5 w-full rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                <div
                  className={`h-full rounded-full transition-all duration-300 ${
                    running ? 'bg-indigo-600 dark:bg-indigo-400' : 'bg-emerald-500'
                  }`}
                  style={{ width: `${Math.min(100, Math.max(2, progress))}%` }}
                />
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Right: Voice Picker & Advanced Tuning */}
      <div className="lg:col-span-4 flex flex-col gap-4">
        <div className="rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-[#111622] p-4 shadow-xs">
          <div className="flex items-center justify-between mb-3">
            <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              {tr('Chọn giọng đọc', 'Select Voice')}
            </h3>
            <span className="text-xs font-medium text-indigo-600 dark:text-indigo-400 truncate max-w-[140px]">
              {selectedVoice || tr('Mặc định', 'Default')}
            </span>
          </div>
          <VoicePicker
            voices={voices}
            selectedVoice={selectedVoice}
            onSelect={onSelectVoice}
            onPreview={onPreviewVoice}
            maxHeight="370px"
          />
        </div>

        {/* Collapsible Advanced Controls */}
        <div className="rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-[#111622] overflow-hidden shadow-xs">
          <button
            type="button"
            onClick={() => setShowAdvanced(!showAdvanced)}
            className="w-full px-4 py-3 flex items-center justify-between text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800/50 transition"
          >
            <span className="flex items-center gap-2">
              <SlidersHorizontal className="w-3.5 h-3.5 text-indigo-500" />
              {tr('Tinh chỉnh nâng cao', 'Advanced Settings')}
            </span>
            {showAdvanced ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
          </button>

          {showAdvanced && (
            <div className="px-4 pb-4 pt-2 border-t border-slate-100 dark:border-slate-800/80 space-y-3 text-xs">
              {isNano ? (
                <>
                  <div>
                    <div className="flex justify-between mb-1">
                      <span className="text-slate-500">{tr('Euler Steps (Chất lượng / Tốc độ)', 'Euler Steps (Quality / Speed)')}</span>
                      <span className="font-mono font-medium">{nanoSteps}</span>
                    </div>
                    <input
                      type="range"
                      min={6}
                      max={32}
                      step={2}
                      value={nanoSteps}
                      onChange={(e) => setNanoSteps(Number(e.target.value))}
                      className="w-full"
                    />
                  </div>
                  <div>
                    <div className="flex justify-between mb-1">
                      <span className="text-slate-500">CFG Scale</span>
                      <span className="font-mono font-medium">{nanoCfg.toFixed(1)}</span>
                    </div>
                    <input
                      type="range"
                      min={1}
                      max={5}
                      step={0.5}
                      value={nanoCfg}
                      onChange={(e) => setNanoCfg(Number(e.target.value))}
                      className="w-full"
                    />
                  </div>
                </>
              ) : (
                <>
                  <div>
                    <div className="flex justify-between mb-1">
                      <span className="text-slate-500">{tr('Temperature (Độ biểu cảm)', 'Temperature (Expressiveness)')}</span>
                      <span className="font-mono font-medium">{temperature.toFixed(2)}</span>
                    </div>
                    <input
                      type="range"
                      min={0.3}
                      max={1.2}
                      step={0.05}
                      value={temperature}
                      onChange={(e) => setTemperature(Number(e.target.value))}
                      className="w-full"
                    />
                  </div>
                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <div className="flex justify-between mb-1">
                        <span className="text-slate-500">Top-K</span>
                        <span className="font-mono font-medium">{topK}</span>
                      </div>
                      <input
                        type="range"
                        min={5}
                        max={80}
                        step={5}
                        value={topK}
                        onChange={(e) => setTopK(Number(e.target.value))}
                        className="w-full"
                      />
                    </div>
                    <div>
                      <div className="flex justify-between mb-1">
                        <span className="text-slate-500">Top-P</span>
                        <span className="font-mono font-medium">{topP.toFixed(2)}</span>
                      </div>
                      <input
                        type="range"
                        min={0.5}
                        max={1.0}
                        step={0.05}
                        value={topP}
                        onChange={(e) => setTopP(Number(e.target.value))}
                        className="w-full"
                      />
                    </div>
                  </div>
                  <div>
                    <div className="flex justify-between mb-1">
                      <span className="text-slate-500">Repetition Penalty</span>
                      <span className="font-mono font-medium">{repPenalty.toFixed(2)}</span>
                    </div>
                    <input
                      type="range"
                      min={1.0}
                      max={1.5}
                      step={0.05}
                      value={repPenalty}
                      onChange={(e) => setRepPenalty(Number(e.target.value))}
                      className="w-full"
                    />
                  </div>
                </>
              )}

              <div>
                <div className="flex justify-between mb-1">
                  <span className="text-slate-500">{tr('Độ dài mỗi đoạn (ký tự)', 'Chunk length (characters)')}</span>
                  <span className="font-mono font-medium">{maxChars}</span>
                </div>
                <input
                  type="range"
                  min={120}
                  max={400}
                  step={16}
                  value={maxChars}
                  onChange={(e) => setMaxChars(Number(e.target.value))}
                  className="w-full"
                />
              </div>
            </div>
          )}
        </div>
      </div>

      {/* URL Import Modal */}
      {showUrlModal && (
        <div className="fixed inset-0 z-50 bg-black/50 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="w-full max-w-lg rounded-2xl bg-white dark:bg-[#141926] border border-slate-200 dark:border-slate-800 p-5 shadow-xl space-y-4">
            <h3 className="text-base font-semibold">{tr('Trích xuất văn bản từ trang web', 'Extract Text from URL')}</h3>
            <input
              type="url"
              value={urlInput}
              onChange={(e) => setUrlInput(e.target.value)}
              placeholder="https://example.com/article..."
              autoFocus
              className="w-full px-3.5 py-2.5 rounded-xl text-sm border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 focus:outline-none focus:ring-2 focus:ring-indigo-500"
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowUrlModal(false)}
                className="px-4 py-2 rounded-xl text-xs font-medium text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800"
              >
                {tr('Huỷ', 'Cancel')}
              </button>
              <button
                type="button"
                disabled={importing}
                onClick={handleUrlImport}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-semibold bg-indigo-600 hover:bg-indigo-700 text-white disabled:opacity-50"
              >
                {importing && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                {tr('Trích xuất nội dung', 'Extract Text')}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

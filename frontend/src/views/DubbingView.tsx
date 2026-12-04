import React, { useRef, useState } from 'react';
import {
  Download,
  FileText,
  Film,
  Loader2,
  Mic,
  Play,
  Plus,
  Sparkles,
  Square,
  Trash2,
  Upload,
  Volume2,
} from 'lucide-react';
import { ActiveTrack, HistoryItem, SrtCue, Voice } from '../types';
import { apiJson, formatBytes, formatDuration, formatMs, streamSSE } from '../lib/api';
import { useI18n } from '../lib/i18n';
import { AudioMasteringControls } from '../components/AudioMasteringControls';

interface DubbingViewProps {
  voices: Voice[];
  selectedVoice: string;
  onSelectVoice: (id: string) => void;
  onTrackReady: (track: ActiveTrack) => void;
  onHistoryChanged: () => void;
  notify: (msg: string, type?: 'info' | 'success' | 'error') => void;
}

interface UploadedVideo {
  video_id: string;
  filename: string;
  orig_name: string;
  url: string;
  duration: number;
  width: number;
  height: number;
  has_audio: boolean;
  size_bytes: number;
}

export const DubbingView: React.FC<DubbingViewProps> = ({
  voices,
  selectedVoice,
  onSelectVoice,
  onTrackReady,
  onHistoryChanged,
  notify,
}) => {
  const { tr } = useI18n();
  const [title, setTitle] = useState('Video lồng tiếng Việt');
  const [video, setVideo] = useState<UploadedVideo | null>(null);
  const [uploadingVideo, setUploadingVideo] = useState(false);

  const [srtRaw, setSrtRaw] = useState('');
  const [cues, setCues] = useState<SrtCue[]>([]);
  const [keepTiming, setKeepTiming] = useState(true);
  const [gapSec, setGapSec] = useState(0.45);
  const [originalVolume, setOriginalVolume] = useState(0.15);
  const [dubVolume, setDubVolume] = useState(1.0);
  const [duckOriginal, setDuckOriginal] = useState(true);
  const [mastering, setMastering] = useState('youtube');
  const [bgmId, setBgmId] = useState('');
  const [bgmVolume, setBgmVolume] = useState(0.14);
  const [audioFmt, setAudioFmt] = useState<'mp3' | 'wav'>('mp3');
  const [autoTranscribing, setAutoTranscribing] = useState(false);

  const [running, setRunning] = useState(false);
  const [progress, setProgress] = useState(0);
  const [statusMsg, setStatusMsg] = useState('');
  const [jobId, setJobId] = useState<string | null>(null);
  const [resultAudio, setResultAudio] = useState<HistoryItem | null>(null);
  const [resultVideo, setResultVideo] = useState<HistoryItem | null>(null);
  const [timingNote, setTimingNote] = useState('');

  const videoInputRef = useRef<HTMLInputElement | null>(null);
  const srtInputRef = useRef<HTMLInputElement | null>(null);

  const handleVideoUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploadingVideo(true);
    try {
      const fd = new FormData();
      fd.append('file', file);
      const res = await apiJson<UploadedVideo>('/api/dub/upload-video', { method: 'POST', body: fd });
      setVideo(res);
      setTitle(`${tr('Lồng tiếng', 'Dubbed')} - ${file.name.replace(/\.[^.]+$/, '')}`);
      notify(tr(`Đã nạp video ${file.name} (${res.width}x${res.height})`, `Loaded video ${file.name} (${res.width}x${res.height})`), 'success');
    } catch (err: any) {
      notify(err.message, 'error');
    } finally {
      setUploadingVideo(false);
      e.target.value = '';
    }
  };

  const parseSrtText = async (raw: string) => {
    setSrtRaw(raw);
    if (!raw.trim()) {
      setCues([]);
      return;
    }
    try {
      const res = await apiJson('/api/srt/parse', {
        method: 'POST',
        body: JSON.stringify({ srt_text: raw }),
      });
      setCues(res.cues || []);
      notify(tr(`Đã nhận diện ${res.count} câu phụ đề!`, `Parsed ${res.count} subtitle cues!`), 'success');
    } catch (err: any) {
      notify(err.message, 'error');
    }
  };

  const handleSrtUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const raw = await file.text();
    await parseSrtText(raw);
    e.target.value = '';
  };

  const loadSampleSrt = async () => {
    try {
      const res = await apiJson('/api/srt/sample');
      setSrtRaw(res.srt_text || '');
      setCues(res.cues || []);
      notify(tr(`Đã nạp file SRT mẫu (${res.cues?.length || 0} câu).`, `Loaded sample SRT (${res.cues?.length || 0} cues).`), 'info');
    } catch (err: any) {
      notify(err.message, 'error');
    }
  };

  const handleAutoSrtFromVideo = async () => {
    if (!video) return;
    setAutoTranscribing(true);
    try {
      const res = await apiJson<{ srt_text: string; cues: SrtCue[]; count: number; language?: string }>(
        '/api/dub/auto-srt',
        {
          method: 'POST',
          body: JSON.stringify({ video_id: video.video_id }),
        }
      );
      setSrtRaw(res.srt_text || '');
      setCues(res.cues || []);
      notify(
        tr(
          `Whisper đã trích xuất ${res.count} dòng phụ đề SRT! Bạn có thể sửa lại trước khi lồng tiếng.`,
          `Whisper generated ${res.count} timed SRT cues! Edit them if needed before dubbing.`
        ),
        'success'
      );
    } catch (err: any) {
      notify(err.message || tr('Lỗi nhận dạng giọng nói từ video', 'Auto-SRT failed'), 'error');
    } finally {
      setAutoTranscribing(false);
    }
  };

  const handleRenderDub = async () => {
    if (!cues.length) {
      notify(tr('Hãy tải file .srt hoặc dán phụ đề trước.', 'Please upload or paste an .srt subtitle file first.'), 'error');
      return;
    }
    setRunning(true);
    setProgress(4);
    setStatusMsg(tr('Đang bắt đầu tổng hợp phụ đề...', 'Starting subtitle dubbing...'));
    setResultAudio(null);
    setResultVideo(null);
    setTimingNote('');

    try {
      const res = await streamSSE(
        '/api/dub/render',
        {
          cues,
          voice: selectedVoice || voices[0]?.id || 'Hải Đăng',
          keep_timing: keepTiming,
          gap_sec: gapSec,
          audio_format: audioFmt,
          bitrate: '128k',
          video_id: video?.video_id || null,
          original_volume: originalVolume,
          dub_volume: dubVolume,
          duck_original: duckOriginal,
          mastering,
          bgm_id: bgmId || undefined,
          bgm_volume: bgmVolume,
          title,
        },
        (ev) => {
          if (ev.job_id) setJobId(ev.job_id);
          if (typeof ev.percent === 'number') setProgress(ev.percent);
          if (ev.message) setStatusMsg(ev.message);
        }
      );

      if (res) {
        setProgress(100);
        setResultAudio(res.audio || null);
        setResultVideo(res.video || null);
        setTimingNote(res.timing_note || '');
        setStatusMsg(tr(`Hoàn tất ${res.cue_count} câu trong ${res.elapsed}s.`, `Completed ${res.cue_count} cues in ${res.elapsed}s.`));
        if (res.audio && !res.video) {
          onTrackReady({
            id: res.audio.id,
            title: res.audio.title,
            subtitle: res.audio.voice,
            url: res.audio.url,
            format: res.audio.format,
            duration: res.audio.duration,
            peaks: res.audio.peaks,
            autoPlay: true,
          });
        }
        onHistoryChanged();
        notify(
          res.video
            ? tr('Đã xuất Video lồng tiếng MP4 hoàn chỉnh!', 'Dubbed MP4 video exported!')
            : tr('Đã xuất audio lồng tiếng SRT!', 'SRT dubbed audio exported!'),
          'success'
        );
      }
    } catch (err: any) {
      notify(err.message || tr('Lỗi lồng tiếng', 'Dubbing failed'), 'error');
    } finally {
      setRunning(false);
      setJobId(null);
    }
  };

  return (
    <div className="space-y-5">
      {/* Top 2 columns: Video Upload/Preview & SRT Controls */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        {/* Video Column */}
        <div className="lg:col-span-5 rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-[#111622] p-5 shadow-xs space-y-4">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-semibold flex items-center gap-2">
              <Film className="w-4 h-4 text-indigo-500" />
              {tr('Video nguồn (Tuỳ chọn)', 'Source Video (Optional)')}
            </h3>
            <input
              ref={videoInputRef}
              type="file"
              accept="video/*"
              className="hidden"
              onChange={handleVideoUpload}
            />
            <button
              type="button"
              disabled={uploadingVideo}
              onClick={() => videoInputRef.current?.click()}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold bg-indigo-50 text-indigo-700 hover:bg-indigo-100 dark:bg-indigo-500/15 dark:text-indigo-300 transition"
            >
              {uploadingVideo ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Upload className="w-3.5 h-3.5" />}
              {video ? tr('Đổi video', 'Change Video') : tr('Tải lên Video', 'Upload Video')}
            </button>
          </div>

          {video ? (
            <div className="space-y-2.5">
              <video
                src={video.url}
                controls
                className="w-full rounded-xl bg-black max-h-56 object-contain"
              />
              <div className="flex flex-wrap items-center justify-between text-xs text-slate-500 gap-2">
                <span className="truncate font-medium text-slate-700 dark:text-slate-200">{video.orig_name}</span>
                <span className="font-mono">
                  {video.width}×{video.height} · {formatDuration(video.duration)} · {formatBytes(video.size_bytes)}
                </span>
              </div>

              {/* Audio Ducking Mixer */}
              <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-900/60 space-y-2.5 text-xs">
                <div>
                  <div className="flex justify-between mb-1">
                    <span className="flex items-center gap-1.5 font-medium">
                      <Volume2 className="w-3.5 h-3.5 text-slate-400" />
                      {tr('Âm lượng tiếng gốc video (Nhạc nền/SFX)', 'Original video audio volume (BGM/SFX)')}
                    </span>
                    <span className="font-mono font-semibold text-indigo-600 dark:text-indigo-400">
                      {Math.round(originalVolume * 100)}%
                    </span>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={0.8}
                    step={0.05}
                    value={originalVolume}
                    onChange={(e) => setOriginalVolume(parseFloat(e.target.value))}
                    className="w-full"
                  />
                  <div className="text-[11px] text-slate-400">
                    {originalVolume === 0
                      ? tr('Tắt hoàn toàn âm thanh gốc', 'Mute original audio completely')
                      : tr('Giữ nhẹ nhạc nền & hiệu ứng gốc phía sau giọng lồng', 'Keep subtle original BGM & SFX under dubbed voice')}
                  </div>
                </div>
                <div>
                  <div className="flex justify-between mb-1">
                    <span className="font-medium">{tr('Âm lượng giọng lồng tiếng', 'Dubbed voice volume')}</span>
                    <span className="font-mono font-semibold">{Math.round(dubVolume * 100)}%</span>
                  </div>
                  <input
                    type="range"
                    min={0.5}
                    max={1.6}
                    step={0.05}
                    value={dubVolume}
                    onChange={(e) => setDubVolume(parseFloat(e.target.value))}
                    className="w-full"
                  />
                </div>
                <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-slate-200/70 dark:border-slate-800">
                  <label className="inline-flex items-center gap-1.5 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={duckOriginal}
                      onChange={(e) => setDuckOriginal(e.target.checked)}
                      className="rounded accent-indigo-600"
                    />
                    <span>{tr('Auto-Ducking tiếng gốc khi lồng', 'Auto-Duck original audio')}</span>
                  </label>
                  <button
                    type="button"
                    disabled={autoTranscribing}
                    onClick={handleAutoSrtFromVideo}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-semibold bg-amber-50 hover:bg-amber-100 text-amber-800 dark:bg-amber-500/15 dark:text-amber-300 border border-amber-200 dark:border-amber-500/30 disabled:opacity-50"
                  >
                    {autoTranscribing ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Mic className="w-3.5 h-3.5" />}
                    {tr('Tự tạo SRT (Whisper)', 'Auto-SRT (Whisper)')}
                  </button>
                </div>
              </div>

              <AudioMasteringControls
                mastering={mastering}
                onMasteringChange={setMastering}
                bgmId={bgmId}
                onBgmIdChange={setBgmId}
                bgmVolume={bgmVolume}
                onBgmVolumeChange={setBgmVolume}
                compact
                notify={notify}
              />
            </div>
          ) : (
            <div
              onClick={() => videoInputRef.current?.click()}
              className="border-2 border-dashed border-slate-200 dark:border-slate-800 rounded-2xl p-8 text-center cursor-pointer hover:border-indigo-400 transition space-y-2"
            >
              <Film className="w-8 h-8 text-slate-300 dark:text-slate-600 mx-auto" />
              <div className="text-xs font-medium text-slate-600 dark:text-slate-300">
                {tr('Kéo thả hoặc chọn file Video (.mp4, .mkv, .mov, .webm)', 'Click or drop a Video file (.mp4, .mkv, .mov, .webm)')}
              </div>
              <div className="text-[11px] text-slate-400">
                {tr('Bỏ trống nếu bạn chỉ cần xuất file Audio (.mp3/.wav) từ phụ đề .srt', 'Leave empty to export Audio (.mp3/.wav) only from .srt subtitles')}
              </div>
            </div>
          )}
        </div>

        {/* SRT Input & Settings Column */}
        <div className="lg:col-span-7 rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-[#111622] p-5 shadow-xs space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-sm font-semibold flex items-center gap-2">
              <FileText className="w-4 h-4 text-indigo-500" />
              {tr('Phụ đề SRT & Cấu hình lồng tiếng', 'SRT Subtitles & Dubbing Settings')}
            </h3>
            <div className="flex items-center gap-2">
              <input
                ref={srtInputRef}
                type="file"
                accept=".srt,.txt"
                className="hidden"
                onChange={handleSrtUpload}
              />
              <button
                type="button"
                onClick={loadSampleSrt}
                className="px-3 py-1.5 rounded-xl text-xs font-medium text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800"
              >
                {tr('Nạp SRT mẫu', 'Load Sample SRT')}
              </button>
              <button
                type="button"
                onClick={() => srtInputRef.current?.click()}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold bg-indigo-50 text-indigo-700 hover:bg-indigo-100 dark:bg-indigo-500/15 dark:text-indigo-300"
              >
                <Upload className="w-3.5 h-3.5" />
                {tr('Tải file .srt', 'Upload .srt')}
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-400 mb-1">{tr('Giọng lồng tiếng', 'Dubbing Voice')}</label>
              <select
                value={selectedVoice}
                onChange={(e) => onSelectVoice(e.target.value)}
                className="w-full px-3 py-2 rounded-xl text-sm border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/60"
              >
                {voices.map((v) => (
                  <option key={v.id} value={v.id}>
                    {v.is_user ? '★ ' : ''}
                    {v.name} {v.region ? `(${v.region})` : ''}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-400 mb-1">{tr('Chế độ khớp thời gian', 'Timing Mode')}</label>
              <select
                value={keepTiming ? 'timeline' : 'concat'}
                onChange={(e) => setKeepTiming(e.target.value === 'timeline')}
                className="w-full px-3 py-2 rounded-xl text-sm border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/60"
              >
                <option value="timeline">{tr('Khớp đúng mốc thời gian SRT (Tự đẩy nhẹ nếu dài)', 'Match SRT timestamps (auto-shift on overrun)')}</option>
                <option value="concat">{tr(`Nối liền liên tục (cách ${gapSec}s mỗi câu)`, `Concatenate back-to-back (${gapSec}s gap)`)}</option>
              </select>
            </div>
          </div>

          <textarea
            value={srtRaw}
            onChange={(e) => setSrtRaw(e.target.value)}
            onBlur={() => srtRaw.trim() && cues.length === 0 && parseSrtText(srtRaw)}
            rows={4}
            placeholder={tr(
              'Dán nội dung .srt vào đây, ví dụ:\n1\n00:00:00,500 --> 00:00:03,500\nXin chào các bạn đã đến với video hôm nay.',
              'Paste .srt subtitles here, e.g.:\n1\n00:00:00,500 --> 00:00:03,500\nWelcome everyone to today’s video.'
            )}
            className="w-full p-3 rounded-xl text-xs font-mono border border-slate-200 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-900/50 focus:outline-none focus:ring-2 focus:ring-indigo-500/40"
          />
          <div className="flex flex-wrap items-center justify-between gap-2">
            <button
              type="button"
              onClick={() => parseSrtText(srtRaw)}
              disabled={!srtRaw.trim()}
              className="px-3.5 py-1.5 rounded-xl text-xs font-semibold border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-40"
            >
              {tr(`Phân tích sang bảng chỉnh sửa (${cues.length} câu)`, `Parse to Cue Table (${cues.length} cues)`)}
            </button>

            <div className="flex items-center gap-2">
              <select
                value={audioFmt}
                onChange={(e) => setAudioFmt(e.target.value as 'mp3' | 'wav')}
                className="px-2.5 py-2 rounded-xl text-xs border border-slate-200 dark:border-slate-700 bg-transparent"
              >
                <option value="mp3">Audio MP3</option>
                <option value="wav">Audio WAV</option>
              </select>

              {running ? (
                <button
                  type="button"
                  onClick={() => jobId && apiJson(`/api/jobs/${jobId}/cancel`, { method: 'POST' })}
                  className="inline-flex items-center gap-2 px-5 py-2 rounded-xl text-xs font-semibold bg-rose-600 hover:bg-rose-700 text-white"
                >
                  <Square className="w-3.5 h-3.5 fill-current" />
                  {tr('Dừng', 'Stop')}
                </button>
              ) : (
                <button
                  type="button"
                  onClick={handleRenderDub}
                  disabled={!cues.length}
                  className="inline-flex items-center gap-2 px-5 py-2 rounded-xl text-xs font-semibold bg-indigo-600 hover:bg-indigo-700 text-white shadow-sm disabled:opacity-40"
                >
                  <Sparkles className="w-4 h-4" />
                  {video ? tr('Lồng tiếng & Xuất Video MP4', 'Dub & Export MP4 Video') : tr('Tạo Audio từ SRT', 'Generate Audio from SRT')}
                </button>
              )}
            </div>
          </div>

          {(running || statusMsg) && (
            <div className="space-y-1.5">
              <div className="flex justify-between text-xs text-slate-600 dark:text-slate-300">
                <span className="flex items-center gap-1.5 truncate">
                  {running && <Loader2 className="w-3.5 h-3.5 animate-spin text-indigo-500" />}
                  {statusMsg}
                </span>
                <span className="font-mono">{Math.round(progress)}%</span>
              </div>
              <div className="h-1.5 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                <div
                  className="h-full bg-indigo-600 dark:bg-indigo-400 transition-all duration-300"
                  style={{ width: `${Math.min(100, progress)}%` }}
                />
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Output Preview (Dubbed Video & Audio) */}
      {(resultVideo || resultAudio) && (
        <div className="rounded-2xl border border-emerald-200 dark:border-emerald-500/30 bg-emerald-50/60 dark:bg-emerald-500/10 p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-semibold text-emerald-900 dark:text-emerald-200">
                {tr('Kết quả lồng tiếng sẵn sàng!', 'Dubbing output is ready!')}
              </h3>
              {timingNote && <p className="text-xs text-emerald-700 dark:text-emerald-300 mt-0.5">{timingNote}</p>}
            </div>
            <div className="flex items-center gap-2">
              {resultAudio && (
                <>
                  <button
                    type="button"
                    onClick={() =>
                      onTrackReady({
                        id: resultAudio.id,
                        title: resultAudio.title,
                        subtitle: resultAudio.voice,
                        url: resultAudio.url,
                        format: resultAudio.format,
                        duration: resultAudio.duration,
                        peaks: resultAudio.peaks,
                        autoPlay: true,
                      })
                    }
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold bg-white dark:bg-slate-900 border border-emerald-300 dark:border-emerald-700"
                  >
                    <Play className="w-3.5 h-3.5 fill-current" />
                    {tr('Nghe Audio lồng', 'Play Dub Audio')}
                  </button>
                  <a
                    href={resultAudio.url}
                    download
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700"
                  >
                    <Download className="w-3.5 h-3.5" />
                    {tr('Tải Audio', 'Download Audio')} ({resultAudio.format.toUpperCase()})
                  </a>
                </>
              )}
              {resultVideo && (
                <a
                  href={resultVideo.url}
                  download={`${title.replace(/[^\p{L}\p{N}_-]+/gu, '_')}.mp4`}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-semibold bg-emerald-600 hover:bg-emerald-700 text-white"
                >
                  <Download className="w-3.5 h-3.5" />
                  {tr('Tải Video MP4', 'Download MP4')} ({formatBytes(resultVideo.size_bytes)})
                </a>
              )}
            </div>
          </div>

          {resultVideo && (
            <video
              src={resultVideo.url}
              controls
              className="w-full max-h-[420px] rounded-xl bg-black object-contain"
            />
          )}
        </div>
      )}

      {/* Editable Cue Table */}
      {cues.length > 0 && (
        <div className="rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-[#111622] overflow-hidden shadow-xs">
          <div className="px-4 py-3 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between">
            <span className="text-xs font-semibold">
              {tr(`Chỉnh sửa từng câu phụ đề (${cues.length} câu)`, `Edit Subtitle Cues (${cues.length} cues)`)}
            </span>
            <button
              type="button"
              onClick={() => {
                const last = cues[cues.length - 1];
                const start = last ? last.end_ms + 300 : 0;
                setCues([
                  ...cues,
                  { index: cues.length + 1, start_ms: start, end_ms: start + 2500, duration_ms: 2500, text: '' },
                ]);
              }}
              className="inline-flex items-center gap-1 text-xs font-semibold text-indigo-600 dark:text-indigo-400"
            >
              <Plus className="w-3.5 h-3.5" /> {tr('Thêm câu', 'Add Cue')}
            </button>
          </div>

          <div className="max-h-[380px] overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800/80">
            {cues.map((cue, idx) => (
              <div key={idx} className="px-4 py-2.5 flex items-center gap-3 text-xs">
                <span className="font-mono text-slate-400 w-7 shrink-0">#{idx + 1}</span>
                <span className="font-mono text-[11px] px-2 py-1 rounded-lg bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 shrink-0">
                  {formatMs(cue.start_ms)} → {formatMs(cue.end_ms)}
                </span>
                <input
                  type="text"
                  value={cue.text}
                  onChange={(e) =>
                    setCues(cues.map((c, i) => (i === idx ? { ...c, text: e.target.value } : c)))
                  }
                  className="flex-1 px-2.5 py-1.5 rounded-lg border border-transparent hover:border-slate-200 dark:hover:border-slate-700 focus:border-indigo-500 bg-transparent focus:outline-none text-sm"
                />
                <button
                  type="button"
                  onClick={() => setCues(cues.filter((_, i) => i !== idx))}
                  className="p-1 text-slate-400 hover:text-rose-500 shrink-0"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
};

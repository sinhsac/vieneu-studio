import React, { useMemo, useState } from 'react';
import {
  BookOpen,
  Download,
  FileSpreadsheet,
  Film,
  Mic2,
  Play,
  RotateCcw,
  Search,
  Sparkles,
  Subtitles,
  Trash2,
} from 'lucide-react';
import { ActiveTrack, HistoryItem } from '../types';
import { apiJson, formatBytes, formatDuration, formatTimeAgo } from '../lib/api';
import { useI18n } from '../lib/i18n';
import { MiniWaveform } from '../components/MiniWaveform';

interface HistoryViewProps {
  items: HistoryItem[];
  onRefresh: () => void;
  onPlayTrack: (track: ActiveTrack) => void;
  onReuseInTts: (text: string, voice: string) => void;
  notify: (msg: string, type?: 'info' | 'success' | 'error') => void;
}

const KIND_META: Record<string, { labelVi: string; labelEn: string; icon: any; badge: string }> = {
  tts: { labelVi: 'Đọc văn bản', labelEn: 'TTS', icon: Sparkles, badge: 'bg-indigo-50 text-indigo-700 dark:bg-indigo-500/15 dark:text-indigo-300' },
  dialogue: { labelVi: 'Hội thoại', labelEn: 'Podcast', icon: Mic2, badge: 'bg-purple-50 text-purple-700 dark:bg-purple-500/15 dark:text-purple-300' },
  audiobook: { labelVi: 'Truyện đọc', labelEn: 'Audiobook', icon: BookOpen, badge: 'bg-amber-50 text-amber-700 dark:bg-amber-500/15 dark:text-amber-300' },
  srt: { labelVi: 'SRT Audio', labelEn: 'SRT Audio', icon: Subtitles, badge: 'bg-sky-50 text-sky-700 dark:bg-sky-500/15 dark:text-sky-300' },
  video_dub: { labelVi: 'Video lồng tiếng', labelEn: 'Dubbed Video', icon: Film, badge: 'bg-emerald-50 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300' },
  batch: { labelVi: 'Batch ZIP', labelEn: 'Batch ZIP', icon: FileSpreadsheet, badge: 'bg-rose-50 text-rose-700 dark:bg-rose-500/15 dark:text-rose-300' },
};

export const HistoryView: React.FC<HistoryViewProps> = ({
  items,
  onRefresh,
  onPlayTrack,
  onReuseInTts,
  notify,
}) => {
  const { lang, tr } = useI18n();
  const [kind, setKind] = useState('all');
  const [query, setQuery] = useState('');
  const [previewVideo, setPreviewVideo] = useState<HistoryItem | null>(null);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return items.filter((it) => {
      if (kind !== 'all' && it.kind !== kind) return false;
      if (q) {
        const hay = `${it.title} ${it.voice} ${it.text_preview}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [items, kind, query]);

  const handleDelete = async (id: string) => {
    await apiJson(`/api/history/${id}`, { method: 'DELETE' });
    onRefresh();
    notify(tr('Đã xoá mục khỏi lịch sử.', 'Removed item from library.'), 'info');
  };

  const handleClearAll = async () => {
    if (!window.confirm(tr('Xoá toàn bộ lịch sử audio & video đã tạo?', 'Clear all generated audio & video history?'))) return;
    await apiJson('/api/history', { method: 'DELETE' });
    onRefresh();
    notify(tr('Đã dọn sạch lịch sử.', 'Library cleared.'), 'info');
  };

  return (
    <div className="space-y-5">
      {/* Filter & Search Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-1.5 flex-wrap">
          {[
            { id: 'all', label: `${tr('Tất cả', 'All')} (${items.length})` },
            { id: 'tts', label: tr('Đọc văn bản', 'TTS') },
            { id: 'dialogue', label: tr('Hội thoại', 'Podcast') },
            { id: 'audiobook', label: tr('Truyện đọc', 'Audiobook') },
            { id: 'srt', label: 'SRT' },
            { id: 'video_dub', label: 'Video' },
          ].map((f) => (
            <button
              key={f.id}
              type="button"
              onClick={() => setKind(f.id)}
              className={`px-3 py-1.5 rounded-xl text-xs font-medium transition ${
                kind === f.id
                  ? 'bg-indigo-600 text-white shadow-xs'
                  : 'bg-white dark:bg-[#111622] border border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300'
              }`}
            >
              {f.label}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-2">
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={tr('Tìm theo tiêu đề, giọng...', 'Search by title, voice...')}
              className="pl-8 pr-3 py-1.5 rounded-xl text-xs border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111622] w-56"
            />
          </div>
          {items.length > 0 && (
            <button
              type="button"
              onClick={handleClearAll}
              className="px-3 py-1.5 rounded-xl text-xs font-medium text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-500/10"
            >
              {tr('Xoá tất cả', 'Clear All')}
            </button>
          )}
        </div>
      </div>

      {/* Items */}
      {filtered.length === 0 ? (
        <div className="rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-[#111622] p-14 text-center text-sm text-slate-400">
          {tr(
            'Chưa có bản thu nào trong thư viện. Các file audio/video bạn tạo sẽ tự động lưu tại đây!',
            'No items in your library yet. Generated audio and video files are saved here automatically.'
          )}
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
          {filtered.map((item) => {
            const meta = KIND_META[item.kind] || KIND_META.tts;
            const Icon = meta.icon;
            return (
              <div
                key={item.id}
                className="rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-[#111622] p-4 shadow-xs flex flex-col gap-3 hover:border-indigo-300 dark:hover:border-indigo-500/40 transition"
              >
                <div className="flex items-start gap-3">
                  <button
                    type="button"
                    onClick={() => {
                      if (item.media_type === 'video') {
                        setPreviewVideo(item);
                      } else {
                        onPlayTrack({
                          id: item.id,
                          title: item.title,
                          subtitle: item.voice,
                          url: item.url,
                          format: item.format,
                          duration: item.duration,
                          peaks: item.peaks,
                          autoPlay: true,
                        });
                      }
                    }}
                    className="w-10 h-10 rounded-full bg-indigo-600 hover:bg-indigo-700 text-white flex items-center justify-center shrink-0 shadow-xs"
                  >
                    <Play className="w-4 h-4 fill-current ml-0.5" />
                  </button>

                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="text-sm font-semibold truncate max-w-[240px]">{item.title}</span>
                      <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] font-semibold ${meta.badge}`}>
                        <Icon className="w-3 h-3" />
                        {tr(meta.labelVi, meta.labelEn)}
                      </span>
                    </div>
                    <div className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 flex items-center gap-2 font-mono">
                      <span className="font-sans text-slate-600 dark:text-slate-300">{item.voice}</span>
                      <span>·</span>
                      <span>{formatDuration(item.duration)}</span>
                      <span>·</span>
                      <span className="uppercase">{item.format}</span>
                      <span>·</span>
                      <span>{formatBytes(item.size_bytes)}</span>
                    </div>
                  </div>
                </div>

                {item.text_preview && (
                  <p className="text-xs text-slate-500 dark:text-slate-400 line-clamp-2 leading-relaxed">
                    {item.text_preview}
                  </p>
                )}

                <MiniWaveform peaks={item.peaks} height={24} />

                <div className="flex items-center justify-between pt-2 border-t border-slate-100 dark:border-slate-800/80 text-xs">
                  <span className="text-slate-400">{formatTimeAgo(item.created_at, lang)}</span>
                  <div className="flex items-center gap-1.5">
                    {item.kind === 'tts' && item.text_preview && (
                      <button
                        type="button"
                        onClick={() => onReuseInTts(item.text_preview, item.voice)}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800"
                        title={tr('Dùng lại văn bản & giọng này', 'Reuse this text & voice')}
                      >
                        <RotateCcw className="w-3.5 h-3.5" /> {tr('Dùng lại', 'Reuse')}
                      </button>
                    )}
                    {item.extra?.zip_url && (
                      <a
                        href={item.extra.zip_url}
                        download
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-emerald-50 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300 font-medium"
                      >
                        <Download className="w-3.5 h-3.5" /> ZIP
                      </a>
                    )}
                    <a
                      href={item.url}
                      download={`${item.title.replace(/[^\p{L}\p{N}_-]+/gu, '_').slice(0, 48)}.${item.format}`}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 font-medium"
                    >
                      <Download className="w-3.5 h-3.5" /> {tr('Tải', 'Save')}
                    </a>
                    <button
                      type="button"
                      onClick={() => handleDelete(item.id)}
                      className="p-1.5 rounded-lg text-slate-400 hover:text-rose-500"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Video preview modal */}
      {previewVideo && (
        <div
          onClick={() => setPreviewVideo(null)}
          className="fixed inset-0 z-50 bg-black/70 backdrop-blur-xs flex items-center justify-center p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-3xl rounded-2xl bg-white dark:bg-[#141926] border border-slate-200 dark:border-slate-800 p-4 space-y-3 shadow-2xl"
          >
            <div className="flex items-center justify-between">
              <span className="text-sm font-semibold">{previewVideo.title}</span>
              <button
                type="button"
                onClick={() => setPreviewVideo(null)}
                className="text-xs px-3 py-1 rounded-lg bg-slate-100 dark:bg-slate-800"
              >
                {tr('Đóng', 'Close')}
              </button>
            </div>
            <video src={previewVideo.url} controls autoPlay className="w-full max-h-[70vh] rounded-xl bg-black" />
          </div>
        </div>
      )}
    </div>
  );
};

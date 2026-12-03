import React, { useRef, useState } from 'react';
import {
  BookOpen,
  Download,
  FileArchive,
  FileJson,
  FileUp,
  Loader2,
  Play,
  Plus,
  Scissors,
  Square,
  Trash2,
} from 'lucide-react';
import { ActiveTrack, AudiobookChapter, RenderedChapter, Voice } from '../types';
import { apiJson, formatBytes, formatDuration, streamSSE } from '../lib/api';
import { MiniWaveform } from '../components/MiniWaveform';

interface AudiobookViewProps {
  voices: Voice[];
  selectedVoice: string;
  onSelectVoice: (id: string) => void;
  onTrackReady: (track: ActiveTrack) => void;
  onHistoryChanged: () => void;
  notify: (msg: string, type?: 'info' | 'success' | 'error') => void;
}

export const AudiobookView: React.FC<AudiobookViewProps> = ({
  voices,
  selectedVoice,
  onSelectVoice,
  onTrackReady,
  onHistoryChanged,
  notify,
}) => {
  const [bookTitle, setBookTitle] = useState('Truyện Đêm Khuya');
  const [author, setAuthor] = useState('VieNeu Audio');
  const [bitrate, setBitrate] = useState('96k');
  const [normalizeLufs, setNormalizeLufs] = useState(true);
  const [readTitle, setReadTitle] = useState(true);
  const [titlePause, setTitlePause] = useState(0.8);

  const [rawPaste, setRawPaste] = useState('');
  const [chapters, setChapters] = useState<AudiobookChapter[]>([
    {
      id: 'ch1',
      title: 'Chương 1: Khởi đầu hành trình',
      text: 'Đêm mùa thu tĩnh lặng, ánh trăng bạc rải đều trên con đường lát đá cổ kính. Chàng trai trẻ dừng bước trước cổng thành, hít một hơi thật sâu rồi chậm rãi tiến vào.',
    },
    {
      id: 'ch2',
      title: 'Chương 2: Bí mật trong thư phòng',
      text: 'Ngọn đèn dầu chập chờn soi rõ những kệ sách cao chạm trần. Trên chiếc bàn gỗ cũ kỹ, một phong thư niêm phong bằng sáp đỏ nằm lặng lẽ như đang chờ chủ nhân tìm thấy.',
    },
  ]);

  const [running, setRunning] = useState(false);
  const [progress, setProgress] = useState(0);
  const [statusMsg, setStatusMsg] = useState('');
  const [jobId, setJobId] = useState<string | null>(null);
  const [rendered, setRendered] = useState<RenderedChapter[]>([]);
  const [bookResult, setBookResult] = useState<{ zip_url: string; manifest_url: string; total_duration: number } | null>(null);

  const multiFileRef = useRef<HTMLInputElement | null>(null);

  const handleAutoSplit = async () => {
    if (!rawPaste.trim()) {
      notify('Hãy dán nội dung truyện trước khi tách chương.', 'error');
      return;
    }
    try {
      const res = await apiJson('/api/audiobook/split', {
        method: 'POST',
        body: JSON.stringify({ text: rawPaste }),
      });
      const list: AudiobookChapter[] = (res.chapters || []).map((c: any, idx: number) => ({
        id: `ch_${Date.now()}_${idx}`,
        title: c.title,
        text: c.text,
      }));
      setChapters(list);
      setRawPaste('');
      notify(`Đã tự động tách thành ${list.length} chương!`, 'success');
    } catch (err: any) {
      notify(err.message, 'error');
    }
  };

  const handleMultiTxtUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files || []);
    if (!files.length) return;
    const loaded: AudiobookChapter[] = [];
    for (const f of files) {
      const txt = await f.text();
      loaded.push({
        id: `ch_${Date.now()}_${Math.random()}`,
        title: f.name.replace(/\.[^.]+$/, ''),
        text: txt.trim(),
      });
    }
    setChapters((prev) => [...prev, ...loaded]);
    notify(`Đã thêm ${loaded.length} chương từ file văn bản.`, 'success');
    e.target.value = '';
  };

  const handleRenderBook = async () => {
    const valid = chapters.filter((c) => c.text.trim());
    if (!valid.length) {
      notify('Chưa có chương nào có nội dung.', 'error');
      return;
    }
    setRunning(true);
    setProgress(2);
    setRendered([]);
    setBookResult(null);
    setStatusMsg('Đang khởi tạo quá trình xuất MP3 hàng loạt...');

    try {
      const result = await streamSSE(
        '/api/audiobook/render',
        {
          book_title: bookTitle,
          author,
          voice: selectedVoice || voices[0]?.id || 'Hải Đăng',
          chapters: valid.map((c) => ({ title: c.title, text: c.text })),
          bitrate,
          normalize_lufs: normalizeLufs,
          read_chapter_title: readTitle,
          title_pause_sec: titlePause,
        },
        (ev) => {
          if (ev.job_id) setJobId(ev.job_id);
          if (typeof ev.percent === 'number') setProgress(ev.percent);
          if (ev.message) setStatusMsg(ev.message);
          if (ev.type === 'chapter_done' && ev.chapter) {
            setRendered((prev) => [...prev, ev.chapter]);
          }
        }
      );

      if (result) {
        setProgress(100);
        setBookResult({
          zip_url: result.zip_url,
          manifest_url: result.manifest_url,
          total_duration: result.total_duration,
        });
        setStatusMsg(
          `Xuất xong ${result.chapters?.length || 0} chương MP3 (${formatDuration(result.total_duration)}) trong ${result.elapsed}s!`
        );
        onHistoryChanged();
        notify('Đã xuất trọn bộ MP3 + playlist.json sẵn sàng cho Web Truyện Đọc!', 'success');
      }
    } catch (err: any) {
      notify(err.message || 'Lỗi xuất truyện đọc', 'error');
    } finally {
      setRunning(false);
      setJobId(null);
    }
  };

  const totalChars = chapters.reduce((acc, c) => acc + c.text.length, 0);

  return (
    <div className="space-y-5">
      {/* Header Settings Card */}
      <div className="rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-[#111622] p-5 shadow-xs space-y-4">
        <div className="grid grid-cols-1 md:grid-cols-4 gap-3">
          <div className="md:col-span-2">
            <label className="block text-xs font-medium text-slate-400 mb-1">Tên bộ truyện (ID3 Album)</label>
            <input
              type="text"
              value={bookTitle}
              onChange={(e) => setBookTitle(e.target.value)}
              className="w-full px-3.5 py-2 rounded-xl text-sm font-semibold border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/60"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-400 mb-1">Tác giả / Kênh (ID3 Artist)</label>
            <input
              type="text"
              value={author}
              onChange={(e) => setAuthor(e.target.value)}
              className="w-full px-3.5 py-2 rounded-xl text-sm border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/60"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-400 mb-1">Giọng đọc chính</label>
            <select
              value={selectedVoice}
              onChange={(e) => onSelectVoice(e.target.value)}
              className="w-full px-3 py-2 rounded-xl text-sm border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/60"
            >
              {voices.map((v) => (
                <option key={v.id} value={v.id}>
                  {v.is_user ? '★ ' : ''}
                  {v.name} {v.description ? `— ${v.description}` : ''}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-4 pt-1 text-xs">
          <div className="flex items-center gap-2">
            <span className="text-slate-500">Bitrate MP3 (Web tối ưu):</span>
            <select
              value={bitrate}
              onChange={(e) => setBitrate(e.target.value)}
              className="px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-transparent font-medium"
            >
              <option value="64k">64 kbps (Siêu nhẹ ~0.48 MB/phút)</option>
              <option value="96k">96 kbps (Chuẩn Web Truyện ~0.72 MB/phút)</option>
              <option value="128k">128 kbps (Rõ nét ~0.96 MB/phút)</option>
              <option value="192k">192 kbps (Studio ~1.44 MB/phút)</option>
            </select>
          </div>

          <label className="inline-flex items-center gap-1.5 cursor-pointer">
            <input type="checkbox" checked={normalizeLufs} onChange={(e) => setNormalizeLufs(e.target.checked)} />
            Chuẩn hoá âm lượng đều giữa các chương (-16 LUFS)
          </label>

          <label className="inline-flex items-center gap-1.5 cursor-pointer">
            <input type="checkbox" checked={readTitle} onChange={(e) => setReadTitle(e.target.checked)} />
            Đọc tiêu đề chương (nghỉ {titlePause}s)
          </label>
        </div>
      </div>

      {/* Auto-split paste box */}
      <div className="rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-[#111622] p-4 shadow-xs space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-xs font-semibold text-slate-700 dark:text-slate-200 flex items-center gap-1.5">
            <Scissors className="w-3.5 h-3.5 text-indigo-500" />
            Tự động tách chương nhanh (hỗ trợ Chương 1, Hồi 1, Chapter 1, # Tiêu đề, ---)
          </span>
          <div className="flex items-center gap-2">
            <input
              ref={multiFileRef}
              type="file"
              multiple
              accept=".txt,.md"
              className="hidden"
              onChange={handleMultiTxtUpload}
            />
            <button
              type="button"
              onClick={() => multiFileRef.current?.click()}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 transition"
            >
              <FileUp className="w-3.5 h-3.5" />
              Nạp nhiều file .txt
            </button>
            <button
              type="button"
              onClick={handleAutoSplit}
              disabled={!rawPaste.trim()}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-indigo-600 hover:bg-indigo-700 text-white disabled:opacity-40 transition"
            >
              <Scissors className="w-3.5 h-3.5" />
              Tách thành danh sách chương
            </button>
          </div>
        </div>
        <textarea
          value={rawPaste}
          onChange={(e) => setRawPaste(e.target.value)}
          rows={3}
          placeholder="Dán toàn bộ văn bản nhiều chương vào đây rồi bấm 'Tách thành danh sách chương'..."
          className="w-full p-3 rounded-xl text-xs border border-slate-200 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-900/50 focus:outline-none focus:ring-2 focus:ring-indigo-500/40"
        />
      </div>

      {/* Chapters List + Output */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        <div className="lg:col-span-7 space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-semibold">
              Danh sách chương ({chapters.length} chương · {totalChars.toLocaleString()} ký tự)
            </h3>
            <button
              type="button"
              onClick={() =>
                setChapters([
                  ...chapters,
                  { id: `ch_${Date.now()}`, title: `Chương ${chapters.length + 1}`, text: '' },
                ])
              }
              className="inline-flex items-center gap-1 text-xs font-semibold text-indigo-600 dark:text-indigo-400 hover:underline"
            >
              <Plus className="w-3.5 h-3.5" /> Thêm chương
            </button>
          </div>

          {chapters.map((ch, idx) => (
            <div
              key={ch.id}
              className="rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-[#111622] p-4 shadow-xs space-y-2.5"
            >
              <div className="flex items-center gap-2">
                <span className="text-xs font-mono px-2 py-0.5 rounded bg-indigo-50 text-indigo-700 dark:bg-indigo-500/15 dark:text-indigo-300">
                  #{idx + 1}
                </span>
                <input
                  type="text"
                  value={ch.title}
                  onChange={(e) =>
                    setChapters(chapters.map((x) => (x.id === ch.id ? { ...x, title: e.target.value } : x)))
                  }
                  className="flex-1 text-sm font-semibold bg-transparent focus:outline-none"
                />
                <span className="text-[11px] font-mono text-slate-400">{ch.text.length} ký tự</span>
                <button
                  type="button"
                  onClick={() => setChapters(chapters.filter((x) => x.id !== ch.id))}
                  className="p-1 text-slate-400 hover:text-rose-500"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
              <textarea
                value={ch.text}
                onChange={(e) =>
                  setChapters(chapters.map((x) => (x.id === ch.id ? { ...x, text: e.target.value } : x)))
                }
                rows={4}
                placeholder="Nội dung chương..."
                className="w-full p-2.5 rounded-xl text-xs leading-relaxed border border-slate-200/70 dark:border-slate-800 bg-slate-50/40 dark:bg-slate-900/40 focus:outline-none focus:ring-2 focus:ring-indigo-500/40"
              />
            </div>
          ))}
        </div>

        {/* Right: Render & Export Panel */}
        <div className="lg:col-span-5 space-y-4">
          <div className="rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-[#111622] p-5 shadow-xs space-y-4">
            <div className="flex items-center justify-between">
              <div>
                <h3 className="text-sm font-semibold">Xuất gói MP3 cho Web Truyện</h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  Tự động gắn thẻ ID3, chuẩn hoá âm lượng & tạo <code className="font-mono">playlist.json</code>.
                </p>
              </div>
            </div>

            {running ? (
              <button
                type="button"
                onClick={() => jobId && apiJson(`/api/jobs/${jobId}/cancel`, { method: 'POST' })}
                className="w-full py-2.5 rounded-xl text-sm font-semibold bg-rose-600 hover:bg-rose-700 text-white flex items-center justify-center gap-2"
              >
                <Square className="w-4 h-4 fill-current" />
                Dừng xuất truyện
              </button>
            ) : (
              <button
                type="button"
                onClick={handleRenderBook}
                className="w-full py-2.5 rounded-xl text-sm font-semibold bg-indigo-600 hover:bg-indigo-700 text-white shadow-sm flex items-center justify-center gap-2 transition"
              >
                <BookOpen className="w-4 h-4" />
                Xuất {chapters.filter((c) => c.text.trim()).length} chương MP3
              </button>
            )}

            {(running || statusMsg) && (
              <div className="space-y-1.5">
                <div className="flex justify-between text-xs text-slate-600 dark:text-slate-300">
                  <span className="flex items-center gap-1.5 truncate">
                    {running && <Loader2 className="w-3.5 h-3.5 animate-spin text-indigo-500 shrink-0" />}
                    <span className="truncate">{statusMsg}</span>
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

            {bookResult && (
              <div className="p-3.5 rounded-xl bg-emerald-50 dark:bg-emerald-500/10 border border-emerald-200 dark:border-emerald-500/30 space-y-2.5">
                <div className="text-xs font-semibold text-emerald-800 dark:text-emerald-300">
                  Sẵn sàng đưa lên Web Truyện Đọc · Tổng {formatDuration(bookResult.total_duration)}
                </div>
                <div className="flex flex-wrap gap-2">
                  <a
                    href={bookResult.zip_url}
                    download
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold bg-emerald-600 hover:bg-emerald-700 text-white transition"
                  >
                    <FileArchive className="w-3.5 h-3.5" />
                    Tải trọn bộ ZIP (MP3 + playlist.json)
                  </a>
                  <a
                    href={bookResult.manifest_url}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-medium bg-white dark:bg-slate-900 border border-emerald-300 dark:border-emerald-700 text-emerald-700 dark:text-emerald-300"
                  >
                    <FileJson className="w-3.5 h-3.5" />
                    Xem playlist.json
                  </a>
                </div>
              </div>
            )}

            {/* Rendered chapters list */}
            {rendered.length > 0 && (
              <div className="space-y-2 pt-2 border-t border-slate-100 dark:border-slate-800">
                <div className="text-xs font-semibold text-slate-500">Các chương đã xuất ({rendered.length})</div>
                {rendered.map((rc) => (
                  <div
                    key={rc.filename}
                    className="p-2.5 rounded-xl border border-slate-200/80 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-900/50 flex items-center gap-3"
                  >
                    <button
                      type="button"
                      onClick={() =>
                        onTrackReady({
                          id: `ab_${rc.filename}`,
                          title: rc.title,
                          subtitle: `${bookTitle} · MP3 ${bitrate}`,
                          url: rc.url,
                          format: 'mp3',
                          duration: rc.duration,
                          peaks: rc.peaks,
                          autoPlay: true,
                        })
                      }
                      className="w-8 h-8 rounded-full bg-indigo-600 hover:bg-indigo-700 text-white flex items-center justify-center shrink-0"
                    >
                      <Play className="w-3.5 h-3.5 fill-current ml-0.5" />
                    </button>
                    <div className="flex-1 min-w-0">
                      <div className="text-xs font-semibold truncate">{rc.title}</div>
                      <div className="text-[11px] font-mono text-slate-400">
                        {formatDuration(rc.duration)} · {formatBytes(rc.size_bytes)}
                      </div>
                      <MiniWaveform peaks={rc.peaks} height={18} className="mt-1" />
                    </div>
                    <a
                      href={rc.url}
                      download={rc.filename}
                      className="p-2 rounded-lg text-slate-500 hover:text-indigo-600 hover:bg-indigo-50 dark:hover:bg-slate-800"
                      title="Tải MP3 chương này"
                    >
                      <Download className="w-4 h-4" />
                    </a>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};

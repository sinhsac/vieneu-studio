import React, { useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  Loader2,
  Mic2,
  Plus,
  Sparkles,
  Square,
  Trash2,
  Users,
  Wand2,
} from 'lucide-react';
import { ActiveTrack, Voice } from '../types';
import { apiJson, formatDuration, streamSSE } from '../lib/api';
import { useI18n } from '../lib/i18n';
import { AudioMasteringControls } from '../components/AudioMasteringControls';

interface Speaker {
  id: string;
  name: string;
  voice: string;
  color: string;
}

interface Turn {
  id: string;
  speakerId: string;
  text: string;
  pauseAfter: number;
}

interface DialogueViewProps {
  voices: Voice[];
  onTrackReady: (track: ActiveTrack) => void;
  onHistoryChanged: () => void;
  notify: (msg: string, type?: 'info' | 'success' | 'error') => void;
}

const COLORS = [
  'bg-indigo-500',
  'bg-rose-500',
  'bg-emerald-500',
  'bg-amber-500',
  'bg-sky-500',
  'bg-purple-500',
];

export const DialogueView: React.FC<DialogueViewProps> = ({
  voices,
  onTrackReady,
  onHistoryChanged,
  notify,
}) => {
  const { tr } = useI18n();
  const defaultV1 = voices[0]?.id || 'Hải Đăng';
  const defaultV2 = voices.find((v) => v.gender === 'female')?.id || voices[1]?.id || defaultV1;

  const [title, setTitle] = useState('Podcast AI Tiếng Việt #01');
  const [speakers, setSpeakers] = useState<Speaker[]>([
    { id: 'sp1', name: 'MC Nam', voice: defaultV1, color: COLORS[0] },
    { id: 'sp2', name: 'Khách mời Nữ', voice: defaultV2, color: COLORS[1] },
  ]);
  const [turns, setTurns] = useState<Turn[]>([
    {
      id: 't1',
      speakerId: 'sp1',
      text: 'Chào mừng quý vị khán giả đã quay trở lại với số Podcast cuối tuần hôm nay!',
      pauseAfter: 0.45,
    },
    {
      id: 't2',
      speakerId: 'sp2',
      text: 'Xin chào anh và tất cả mọi người [cười]. Rất vui khi hôm nay được cùng chia sẻ về chủ đề giọng nói AI.',
      pauseAfter: 0.5,
    },
    {
      id: 't3',
      speakerId: 'sp1',
      text: 'Nghe giọng đọc tự nhiên thế này, chắc hẳn nhiều bạn sẽ bất ngờ khi biết mọi thứ đều chạy ngay trên máy tính cá nhân.',
      pauseAfter: 0.4,
    },
  ]);

  const [format, setFormat] = useState<'mp3' | 'wav'>('mp3');
  const [bitrate, setBitrate] = useState('128k');
  const [mastering, setMastering] = useState('podcast');
  const [bgmId, setBgmId] = useState('');
  const [bgmVolume, setBgmVolume] = useState(0.16);
  const [bgmDucking, setBgmDucking] = useState(true);
  const [showQuickPaste, setShowQuickPaste] = useState(false);
  const [pasteRaw, setPasteRaw] = useState('');

  const [running, setRunning] = useState(false);
  const [progress, setProgress] = useState(0);
  const [statusMsg, setStatusMsg] = useState('');
  const [jobId, setJobId] = useState<string | null>(null);

  const speakerMap = new Map(speakers.map((s) => [s.id, s]));

  const addSpeaker = () => {
    const idx = speakers.length;
    const nextVoice = voices[idx % Math.max(1, voices.length)]?.id || defaultV1;
    setSpeakers([
      ...speakers,
      {
        id: `sp_${Date.now()}`,
        name: `${tr('Nhân vật', 'Speaker')} ${idx + 1}`,
        voice: nextVoice,
        color: COLORS[idx % COLORS.length],
      },
    ]);
  };

  const addTurn = (speakerId?: string) => {
    const lastSp = turns[turns.length - 1]?.speakerId;
    const nextSp =
      speakerId ||
      speakers.find((s) => s.id !== lastSp)?.id ||
      speakers[0]?.id ||
      'sp1';
    setTurns([
      ...turns,
      { id: `t_${Date.now()}_${Math.random()}`, speakerId: nextSp, text: '', pauseAfter: 0.45 },
    ]);
  };

  const moveTurn = (index: number, delta: number) => {
    const nextIdx = index + delta;
    if (nextIdx < 0 || nextIdx >= turns.length) return;
    const copy = [...turns];
    const [item] = copy.splice(index, 1);
    copy.splice(nextIdx, 0, item);
    setTurns(copy);
  };

  const parseQuickScript = () => {
    const lines = pasteRaw.split('\n').map((l) => l.trim()).filter(Boolean);
    if (!lines.length) return;
    const nextSpeakers = [...speakers];
    const nameToId = new Map(nextSpeakers.map((s) => [s.name.toLowerCase(), s.id]));
    const parsedTurns: Turn[] = [];

    for (const line of lines) {
      const m = line.match(/^([^:：]{1,30})[:：]\s*(.+)$/);
      if (m) {
        const spName = m[1].trim();
        const content = m[2].trim();
        let spId = nameToId.get(spName.toLowerCase());
        if (!spId) {
          const idx = nextSpeakers.length;
          spId = `sp_${idx}_${Date.now()}`;
          nextSpeakers.push({
            id: spId,
            name: spName,
            voice: voices[idx % Math.max(1, voices.length)]?.id || defaultV1,
            color: COLORS[idx % COLORS.length],
          });
          nameToId.set(spName.toLowerCase(), spId);
        }
        parsedTurns.push({
          id: `t_${Date.now()}_${parsedTurns.length}`,
          speakerId: spId,
          text: content,
          pauseAfter: 0.45,
        });
      } else if (parsedTurns.length > 0) {
        parsedTurns[parsedTurns.length - 1].text += ' ' + line;
      }
    }

    if (parsedTurns.length > 0) {
      setSpeakers(nextSpeakers);
      setTurns(parsedTurns);
      setShowQuickPaste(false);
      setPasteRaw('');
      notify(tr(`Đã phân tích ${parsedTurns.length} lượt thoại!`, `Parsed ${parsedTurns.length} dialogue turns!`), 'success');
    } else {
      notify(tr('Hãy dùng định dạng "Tên nhân vật: Câu thoại" mỗi dòng.', 'Use the format "Speaker: Line" on each line.'), 'error');
    }
  };

  const handleRender = async () => {
    const payloadTurns = turns
      .filter((t) => t.text.trim())
      .map((t) => {
        const sp = speakerMap.get(t.speakerId) || speakers[0];
        return {
          speaker: sp?.name || tr('Nhân vật', 'Speaker'),
          voice: sp?.voice || defaultV1,
          text: t.text.trim(),
          pause_after: t.pauseAfter,
        };
      });
    if (!payloadTurns.length) {
      notify(tr('Hãy nhập ít nhất 1 lượt thoại.', 'Please enter at least one dialogue turn.'), 'error');
      return;
    }

    setRunning(true);
    setProgress(4);
    setStatusMsg(tr('Đang bắt đầu thu âm hội thoại...', 'Starting dialogue synthesis...'));
    try {
      const result = await streamSSE(
        '/api/dialogue/stream',
        {
          title,
          turns: payloadTurns,
          format,
          bitrate,
          normalize_lufs: true,
          mastering,
          bgm_id: bgmId || undefined,
          bgm_volume: bgmVolume,
          bgm_ducking: bgmDucking,
        },
        (ev) => {
          if (ev.job_id) setJobId(ev.job_id);
          if (typeof ev.percent === 'number') setProgress(ev.percent);
          if (ev.message) setStatusMsg(ev.message);
        }
      );

      if (result?.item) {
        const item = result.item;
        setProgress(100);
        setStatusMsg(
          tr(
            `Hoàn tất ${payloadTurns.length} lượt trong ${result.elapsed}s · ${formatDuration(item.duration)}`,
            `Finished ${payloadTurns.length} turns in ${result.elapsed}s · ${formatDuration(item.duration)}`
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
          autoPlay: true,
        });
        onHistoryChanged();
        notify(tr('Đã ghép hoàn chỉnh file Hội thoại / Podcast!', 'Dialogue / Podcast rendered successfully!'), 'success');
      }
    } catch (err: any) {
      notify(err.message || tr('Lỗi tạo hội thoại', 'Dialogue synthesis failed'), 'error');
    } finally {
      setRunning(false);
      setJobId(null);
    }
  };

  return (
    <div className="space-y-5">
      {/* Top Bar: Title + Cast Setup */}
      <div className="rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-[#111622] p-5 shadow-xs space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex-1 min-w-[240px]">
            <label className="block text-xs font-medium text-slate-400 mb-1">{tr('Tên tập Podcast / Hội thoại', 'Podcast / Dialogue Title')}</label>
            <input
              type="text"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              className="w-full px-3.5 py-2 rounded-xl text-sm font-semibold border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/60 focus:outline-none focus:ring-2 focus:ring-indigo-500/40"
            />
          </div>
          <div className="flex items-center gap-2 pt-4">
            <button
              type="button"
              onClick={() => setShowQuickPaste(true)}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-medium border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 transition"
            >
              <Wand2 className="w-3.5 h-3.5 text-indigo-500" />
              {tr('Dán kịch bản nhanh', 'Quick Paste Script')}
            </button>
            <button
              type="button"
              onClick={addSpeaker}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-medium bg-indigo-50 text-indigo-700 hover:bg-indigo-100 dark:bg-indigo-500/15 dark:text-indigo-300 transition"
            >
              <Users className="w-3.5 h-3.5" />
              {tr('Thêm nhân vật', 'Add Speaker')}
            </button>
          </div>
        </div>

        {/* Speakers grid */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
          {speakers.map((sp) => (
            <div
              key={sp.id}
              className="flex items-center gap-2.5 p-2.5 rounded-xl border border-slate-200/80 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-900/40"
            >
              <span className={`w-3 h-8 rounded-full ${sp.color} shrink-0`} />
              <div className="flex-1 min-w-0 space-y-1">
                <input
                  type="text"
                  value={sp.name}
                  onChange={(e) =>
                    setSpeakers(speakers.map((x) => (x.id === sp.id ? { ...x, name: e.target.value } : x)))
                  }
                  className="w-full text-xs font-semibold bg-transparent focus:outline-none text-slate-900 dark:text-slate-100"
                />
                <select
                  value={sp.voice}
                  onChange={(e) =>
                    setSpeakers(speakers.map((x) => (x.id === sp.id ? { ...x, voice: e.target.value } : x)))
                  }
                  className="w-full text-xs rounded-lg px-2 py-1 border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900"
                >
                  {voices.map((v) => (
                    <option key={v.id} value={v.id}>
                      {v.is_user ? '★ ' : ''}
                      {v.name} {v.region ? `(${v.region})` : ''}
                    </option>
                  ))}
                </select>
              </div>
              {speakers.length > 1 && (
                <button
                  type="button"
                  onClick={() => setSpeakers(speakers.filter((x) => x.id !== sp.id))}
                  className="p-1.5 text-slate-400 hover:text-rose-500"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
          ))}
        </div>
      </div>

      {/* Script Timeline */}
      <div className="space-y-3">
        {turns.map((turn, idx) => {
          const sp = speakerMap.get(turn.speakerId) || speakers[0];
          return (
            <div
              key={turn.id}
              className="rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-[#111622] p-4 shadow-xs flex gap-3 items-start"
            >
              <div className="flex flex-col items-center gap-1 pt-1 shrink-0">
                <span className="text-[11px] font-mono text-slate-400">#{idx + 1}</span>
                <span className={`w-2.5 h-2.5 rounded-full ${sp?.color || 'bg-indigo-500'}`} />
              </div>

              <div className="flex-1 min-w-0 space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <select
                    value={turn.speakerId}
                    onChange={(e) =>
                      setTurns(turns.map((x) => (x.id === turn.id ? { ...x, speakerId: e.target.value } : x)))
                    }
                    className="px-2.5 py-1 rounded-lg text-xs font-semibold border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900"
                  >
                    {speakers.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.name} ({s.voice})
                      </option>
                    ))}
                  </select>

                  <div className="flex items-center gap-2 text-xs text-slate-500">
                    <span>{tr('Nghỉ sau câu:', 'Pause after:')}</span>
                    <input
                      type="number"
                      min={0.1}
                      max={3}
                      step={0.1}
                      value={turn.pauseAfter}
                      onChange={(e) =>
                        setTurns(
                          turns.map((x) =>
                            x.id === turn.id ? { ...x, pauseAfter: parseFloat(e.target.value) || 0.4 } : x
                          )
                        )
                      }
                      className="w-16 px-2 py-1 rounded-lg border border-slate-200 dark:border-slate-700 bg-transparent font-mono text-center"
                    />
                    <span>s</span>
                  </div>
                </div>

                <textarea
                  value={turn.text}
                  onChange={(e) =>
                    setTurns(turns.map((x) => (x.id === turn.id ? { ...x, text: e.target.value } : x)))
                  }
                  rows={2}
                  placeholder={tr('Nhập lời thoại của nhân vật...', 'Enter speaker line...')}
                  className="w-full px-3 py-2 rounded-xl text-sm border border-slate-200/70 dark:border-slate-800 bg-slate-50/40 dark:bg-slate-900/40 focus:outline-none focus:ring-2 focus:ring-indigo-500/40 resize-y"
                />
              </div>

              <div className="flex flex-col gap-1 shrink-0">
                <button
                  type="button"
                  onClick={() => moveTurn(idx, -1)}
                  disabled={idx === 0}
                  className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 disabled:opacity-30"
                >
                  <ArrowUp className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => moveTurn(idx, 1)}
                  disabled={idx === turns.length - 1}
                  className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 disabled:opacity-30"
                >
                  <ArrowDown className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => setTurns(turns.filter((x) => x.id !== turn.id))}
                  className="p-1.5 rounded-lg text-slate-400 hover:text-rose-500"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          );
        })}

        <button
          type="button"
          onClick={() => addTurn()}
          className="w-full py-3 rounded-2xl border-2 border-dashed border-slate-200 dark:border-slate-800 text-xs font-semibold text-slate-500 hover:border-indigo-400 hover:text-indigo-600 dark:hover:text-indigo-400 transition flex items-center justify-center gap-1.5"
        >
          <Plus className="w-4 h-4" />
          {tr('Thêm lượt thoại mới', 'Add Dialogue Turn')}
        </button>
      </div>

      {/* Render Bar */}
      <div className="rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-[#111622] p-4 shadow-xs space-y-3">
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
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <span className="text-xs font-medium text-slate-500">
              {tr('Tổng', 'Total')} {turns.filter((t) => t.text.trim()).length} {tr('lượt thoại', 'turns')} · {speakers.length} {tr('nhân vật', 'speakers')}
            </span>
            <select
              value={format}
              onChange={(e) => setFormat(e.target.value as 'mp3' | 'wav')}
              className="px-2.5 py-1.5 rounded-xl text-xs font-medium border border-slate-200 dark:border-slate-700 bg-transparent"
            >
              <option value="mp3">MP3 ({bitrate})</option>
              <option value="wav">WAV (48kHz)</option>
            </select>
            {format === 'mp3' && (
              <select
                value={bitrate}
                onChange={(e) => setBitrate(e.target.value)}
                className="px-2.5 py-1.5 rounded-xl text-xs font-medium border border-slate-200 dark:border-slate-700 bg-transparent"
              >
                <option value="96k">96 kbps</option>
                <option value="128k">128 kbps</option>
                <option value="192k">192 kbps</option>
              </select>
            )}
          </div>

          {running ? (
            <button
              type="button"
              onClick={() => jobId && apiJson(`/api/jobs/${jobId}/cancel`, { method: 'POST' })}
              className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl text-sm font-semibold bg-rose-600 hover:bg-rose-700 text-white"
            >
              <Square className="w-3.5 h-3.5 fill-current" />
              {tr('Dừng', 'Stop')}
            </button>
          ) : (
            <button
              type="button"
              onClick={handleRender}
              className="inline-flex items-center gap-2 px-6 py-2.5 rounded-xl text-sm font-semibold bg-indigo-600 hover:bg-indigo-700 text-white shadow-sm transition"
            >
              <Mic2 className="w-4 h-4" />
              {tr('Thu âm & Ghép Podcast', 'Render Podcast')}
            </button>
          )}
        </div>

        {(running || statusMsg) && (
          <div className="space-y-1.5">
            <div className="flex justify-between text-xs text-slate-600 dark:text-slate-300">
              <span className="flex items-center gap-2 truncate">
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

      {/* Quick Paste Modal */}
      {showQuickPaste && (
        <div className="fixed inset-0 z-50 bg-black/50 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="w-full max-w-xl rounded-2xl bg-white dark:bg-[#141926] border border-slate-200 dark:border-slate-800 p-5 shadow-xl space-y-3">
            <h3 className="text-base font-semibold">{tr('Dán kịch bản hội thoại nhanh', 'Quick Paste Dialogue Script')}</h3>
            <p className="text-xs text-slate-500">
              {tr(
                'Mỗi dòng theo dạng Tên: Lời thoại. Hệ thống sẽ tự tạo danh sách nhân vật và gán giọng tương ứng.',
                'Use one line per turn in the format Speaker: Line. Characters and voices will be mapped automatically.'
              )}
            </p>
            <textarea
              value={pasteRaw}
              onChange={(e) => setPasteRaw(e.target.value)}
              rows={8}
              placeholder={tr(
                'MC Nam: Xin chào các bạn!\nKhách mời: Chào anh, hôm nay chủ đề là gì thế?',
                'Host: Welcome back everyone!\nGuest: Thanks for having me on today.'
              )}
              className="w-full p-3 rounded-xl text-sm border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 focus:outline-none focus:ring-2 focus:ring-indigo-500"
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowQuickPaste(false)}
                className="px-4 py-2 rounded-xl text-xs font-medium text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                {tr('Huỷ', 'Cancel')}
              </button>
              <button
                type="button"
                onClick={parseQuickScript}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-semibold bg-indigo-600 hover:bg-indigo-700 text-white"
              >
                <Sparkles className="w-3.5 h-3.5" />
                {tr('Phân tích kịch bản', 'Parse Script')}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

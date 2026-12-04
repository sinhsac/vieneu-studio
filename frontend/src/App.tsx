import React, { useCallback, useEffect, useState } from 'react';
import {
  AudioWaveform,
  BookOpen,
  Cpu,
  Database,
  Film,
  History,
  Languages,
  Loader2,
  Menu,
  Mic2,
  Moon,
  Sparkles,
  Sun,
  UserPlus,
  Wrench,
  X,
} from 'lucide-react';
import {
  ActiveTrack,
  EngineStatus,
  HistoryItem,
  Voice,
  WorkspaceTab,
} from './types';
import { apiJson } from './lib/api';
import { useI18n } from './lib/i18n';
import { WaveformPlayer } from './components/WaveformPlayer';
import { TtsView } from './views/TtsView';
import { DialogueView } from './views/DialogueView';
import { AudiobookView } from './views/AudiobookView';
import { DubbingView } from './views/DubbingView';
import { VoiceLabView } from './views/VoiceLabView';
import { DatasetView } from './views/DatasetView';
import { ToolsView } from './views/ToolsView';
import { HistoryView } from './views/HistoryView';

interface Toast {
  id: number;
  message: string;
  type: 'info' | 'success' | 'error';
}

const NAV_ITEMS: { id: WorkspaceTab; labelVi: string; labelEn: string; descVi: string; descEn: string; icon: any }[] = [
  { id: 'tts', labelVi: 'Đọc văn bản', labelEn: 'Text to Speech', descVi: 'TTS · Cảm xúc · URL', descEn: 'TTS · Emotions · URL', icon: Sparkles },
  { id: 'dialogue', labelVi: 'Hội thoại & Podcast', labelEn: 'Dialogue & Podcast', descVi: 'Nhiều giọng nhân vật', descEn: 'Multi-speaker scripts', icon: Mic2 },
  { id: 'audiobook', labelVi: 'Truyện đọc MP3', labelEn: 'Audiobook MP3', descVi: 'Xuất chương cho Web', descEn: 'Chapters · ID3 · ZIP', icon: BookOpen },
  { id: 'dubbing', labelVi: 'SRT & Lồng tiếng Video', labelEn: 'SRT & Video Dubbing', descVi: 'Phụ đề & Ghép MP4', descEn: 'Subtitles & MP4 mux', icon: Film },
  { id: 'voicelab', labelVi: 'Voice Lab', labelEn: 'Voice Lab', descVi: 'Clone & Thư viện giọng', descEn: 'Voice cloning & library', icon: UserPlus },
  { id: 'dataset', labelVi: 'Dataset Fine-tune', labelEn: 'Fine-Tune Dataset', descVi: 'Cắt Audio & Chuẩn hoá LoRA', descEn: 'Pro Slicer & LoRA data', icon: Database },
  { id: 'tools', labelVi: 'Công cụ Pro', labelEn: 'Studio Tools', descVi: 'Từ điển · Batch · API · ASR', descEn: 'Lexicon · Batch · API · ASR', icon: Wrench },
  { id: 'history', labelVi: 'Thư viện Audio', labelEn: 'Media Library', descVi: 'Lịch sử & Tải xuống', descEn: 'History & downloads', icon: History },
];

export default function App() {
  const { lang, toggleLang, tr } = useI18n();
  const [dark, setDark] = useState<boolean>(() => {
    const saved = localStorage.getItem('vieneu_studio_theme');
    if (saved) return saved === 'dark';
    return window.matchMedia?.('(prefers-color-scheme: dark)').matches ?? false;
  });

  const [tab, setTab] = useState<WorkspaceTab>('tts');
  const [mobileNavOpen, setMobileNavOpen] = useState(false);

  const [engineStatus, setEngineStatus] = useState<EngineStatus | null>(null);
  const [voices, setVoices] = useState<Voice[]>([]);
  const [selectedVoice, setSelectedVoice] = useState<string>('');
  const [historyItems, setHistoryItems] = useState<HistoryItem[]>([]);
  const [activeTrack, setActiveTrack] = useState<ActiveTrack | null>(null);
  const [ttsInitialText, setTtsInitialText] = useState<string | undefined>(undefined);
  const [ttsKey, setTtsKey] = useState(0);
  const [toasts, setToasts] = useState<Toast[]>([]);
  const [showEngineMenu, setShowEngineMenu] = useState(false);

  useEffect(() => {
    document.documentElement.classList.toggle('dark', dark);
    localStorage.setItem('vieneu_studio_theme', dark ? 'dark' : 'light');
  }, [dark]);

  const notify = useCallback((message: string, type: 'info' | 'success' | 'error' = 'info') => {
    const id = Date.now() + Math.random();
    setToasts((prev) => [...prev.slice(-3), { id, message, type }]);
    window.setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 4200);
  }, []);

  const fetchStatus = useCallback(async () => {
    try {
      const st = await apiJson<EngineStatus>('/api/status');
      setEngineStatus(st);
      return st;
    } catch {
      return null;
    }
  }, []);

  const fetchVoices = useCallback(async () => {
    try {
      const res = await apiJson<{ voices: Voice[]; default_voice: string }>('/api/voices');
      setVoices(res.voices || []);
      setSelectedVoice((prev) => {
        if (prev && (res.voices || []).some((v) => v.id === prev)) return prev;
        return res.default_voice || res.voices?.[0]?.id || '';
      });
    } catch {}
  }, []);

  const fetchHistory = useCallback(async () => {
    try {
      const res = await apiJson<{ items: HistoryItem[] }>('/api/history');
      setHistoryItems(res.items || []);
    } catch {}
  }, []);

  useEffect(() => {
    fetchStatus();
    fetchVoices();
    fetchHistory();
  }, [fetchStatus, fetchVoices, fetchHistory]);

  // Poll engine status while loading
  useEffect(() => {
    if (!engineStatus || engineStatus.state === 'loading' || engineStatus.state === 'idle') {
      const iv = window.setInterval(async () => {
        const st = await fetchStatus();
        if (st && st.state === 'ready') {
          fetchVoices();
        }
      }, 1500);
      return () => window.clearInterval(iv);
    }
  }, [engineStatus?.state, fetchStatus, fetchVoices]);

  useEffect(() => {
    document.title = lang === 'en' ? 'VieNeu Studio — AI Voice Studio' : 'VieNeu Studio — Phòng thu Giọng nói AI';
  }, [lang]);

  const handleSwitchEngine = async (profileId: string) => {
    setShowEngineMenu(false);
    try {
      const st = await apiJson<EngineStatus>('/api/engine/load', {
        method: 'POST',
        body: JSON.stringify({ profile_id: profileId }),
      });
      setEngineStatus(st);
      fetchVoices();
      notify(tr(`Đang nạp ${st.profile.short_label}...`, `Loading ${st.profile.short_label}...`), 'info');
    } catch (err: any) {
      notify(err.message, 'error');
    }
  };

  const handlePreviewVoice = async (voice: Voice) => {
    try {
      const url = `/api/voices/${encodeURIComponent(voice.id)}/preview?t=${Date.now()}`;
      const res = await fetch(url);
      if (!res.ok) {
        const err = await res.json().catch(() => ({ detail: tr('Không thể nghe thử giọng này.', 'Unable to preview this voice.') }));
        throw new Error(err.detail);
      }
      const blob = await res.blob();
      const objUrl = URL.createObjectURL(blob);
      setActiveTrack({
        id: `preview_${voice.id}_${Date.now()}`,
        title: `${tr('Nghe thử', 'Preview')} · ${voice.name}`,
        subtitle: voice.description || voice.region,
        url: objUrl,
        format: 'wav',
        autoPlay: true,
      });
    } catch (err: any) {
      notify(err.message || tr('Lỗi nghe thử giọng', 'Voice preview failed'), 'error');
    }
  };

  const activeNav = NAV_ITEMS.find((n) => n.id === tab) || NAV_ITEMS[0];

  const statusColor =
    engineStatus?.state === 'ready'
      ? 'bg-emerald-500'
      : engineStatus?.state === 'loading'
        ? 'bg-amber-400 animate-pulse'
        : engineStatus?.state === 'error'
          ? 'bg-rose-500'
          : 'bg-slate-400';

  return (
    <div className="min-h-screen flex bg-[#F7F8FB] dark:bg-[#0A0D14] text-slate-900 dark:text-slate-100">
      {/* Desktop Sidebar */}
      <aside className="hidden md:flex md:flex-col w-64 shrink-0 border-r border-slate-200/80 dark:border-slate-800/90 bg-white dark:bg-[#0E131E] sticky top-0 h-screen">
        {/* Brand */}
        <div className="px-5 py-4 border-b border-slate-100 dark:border-slate-800/80 flex items-center gap-3">
          <div className="w-9 h-9 rounded-xl bg-gradient-to-br from-indigo-600 to-violet-600 text-white flex items-center justify-center shadow-sm">
            <AudioWaveform className="w-5 h-5" />
          </div>
          <div>
            <div className="text-sm font-bold tracking-tight leading-none">VieNeu Studio</div>
            <div className="text-[11px] text-slate-400 mt-1">{tr('Phòng thu Giọng nói AI', 'AI Voice Studio')}</div>
          </div>
        </div>

        {/* Navigation */}
        <nav className="flex-1 overflow-y-auto p-3 space-y-1">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const active = tab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setTab(item.id)}
                className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-xl text-left transition ${
                  active
                    ? 'bg-indigo-50 text-indigo-700 dark:bg-indigo-500/15 dark:text-indigo-300 shadow-2xs'
                    : 'text-slate-600 hover:bg-slate-100/80 dark:text-slate-400 dark:hover:bg-slate-800/60 dark:hover:text-slate-200'
                }`}
              >
                <Icon className={`w-4 h-4 shrink-0 ${active ? 'text-indigo-600 dark:text-indigo-400' : ''}`} />
                <div className="min-w-0 flex-1">
                  <div className="text-xs font-semibold truncate">{tr(item.labelVi, item.labelEn)}</div>
                  <div className="text-[10px] opacity-70 truncate">{tr(item.descVi, item.descEn)}</div>
                </div>
                {item.id === 'history' && historyItems.length > 0 && (
                  <span className="text-[10px] font-mono px-1.5 py-0.5 rounded-md bg-slate-200/70 dark:bg-slate-800 text-slate-600 dark:text-slate-300">
                    {historyItems.length}
                  </span>
                )}
              </button>
            );
          })}
        </nav>

        {/* Bottom Hardware Badge */}
        <div className="p-3 border-t border-slate-100 dark:border-slate-800/80 text-[11px] text-slate-400 flex items-center justify-between">
          <span className="flex items-center gap-1.5 truncate">
            <Cpu className="w-3.5 h-3.5 shrink-0" />
            <span className="truncate">{engineStatus?.hardware || tr('Đang kiểm tra...', 'Detecting...')}</span>
          </span>
          <span className="font-mono shrink-0">{engineStatus ? `${engineStatus.sample_rate / 1000}kHz` : ''}</span>
        </div>
      </aside>

      {/* Mobile Drawer */}
      {mobileNavOpen && (
        <div className="fixed inset-0 z-50 md:hidden flex">
          <div className="w-64 bg-white dark:bg-[#0E131E] h-full p-4 flex flex-col border-r border-slate-200 dark:border-slate-800">
            <div className="flex items-center justify-between mb-4">
              <span className="font-bold text-sm">VieNeu Studio</span>
              <button onClick={() => setMobileNavOpen(false)} className="p-1">
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="space-y-1 flex-1 overflow-y-auto">
              {NAV_ITEMS.map((item) => {
                const Icon = item.icon;
                return (
                  <button
                    key={item.id}
                    onClick={() => {
                      setTab(item.id);
                      setMobileNavOpen(false);
                    }}
                    className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-xl text-left text-xs font-semibold ${
                      tab === item.id
                        ? 'bg-indigo-50 text-indigo-700 dark:bg-indigo-500/15 dark:text-indigo-300'
                        : 'text-slate-600 dark:text-slate-300'
                    }`}
                  >
                    <Icon className="w-4 h-4" />
                    {tr(item.labelVi, item.labelEn)}
                  </button>
                );
              })}
            </div>
          </div>
          <div className="flex-1 bg-black/40" onClick={() => setMobileNavOpen(false)} />
        </div>
      )}

      {/* Main Content Area */}
      <div className="flex-1 min-w-0 flex flex-col">
        {/* Top Compact Studio Header */}
        <header className="sticky top-0 z-30 h-14 px-4 sm:px-6 border-b border-slate-200/80 dark:border-slate-800/90 bg-white/90 dark:bg-[#0E131E]/90 backdrop-blur-md flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileNavOpen(true)}
              className="md:hidden p-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800"
            >
              <Menu className="w-5 h-5" />
            </button>
            <h1 className="text-sm sm:text-base font-bold truncate">{tr(activeNav.labelVi, activeNav.labelEn)}</h1>
            <span className="hidden sm:inline text-xs text-slate-400">· {tr(activeNav.descVi, activeNav.descEn)}</span>
          </div>

          <div className="flex items-center gap-2.5">
            {/* Engine Switcher Pill */}
            <div className="relative">
              <button
                type="button"
                onClick={() => setShowEngineMenu(!showEngineMenu)}
                className="inline-flex items-center gap-2 px-3 py-1.5 rounded-xl text-xs font-medium border border-slate-200 dark:border-slate-800 bg-slate-50 hover:bg-slate-100 dark:bg-slate-900 dark:hover:bg-slate-800 transition"
              >
                <span className={`w-2 h-2 rounded-full ${statusColor}`} />
                <span className="font-semibold">
                  {engineStatus?.profile?.short_label || 'VieNeu v3'}
                </span>
                <span className="hidden sm:inline text-slate-400">
                  {engineStatus?.state === 'loading'
                    ? tr(`Đang nạp (${engineStatus.load_elapsed || 0}s)...`, `Loading (${engineStatus.load_elapsed || 0}s)...`)
                    : engineStatus?.state === 'ready'
                      ? tr('Sẵn sàng', 'Ready')
                      : engineStatus?.state === 'error'
                        ? tr('Lỗi', 'Error')
                        : tr('Chờ', 'Idle')}
                </span>
                {engineStatus?.state === 'loading' && <Loader2 className="w-3 h-3 animate-spin text-amber-500" />}
              </button>

              {showEngineMenu && (
                <>
                  <div className="fixed inset-0 z-30" onClick={() => setShowEngineMenu(false)} />
                  <div className="absolute right-0 mt-2 w-80 z-40 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#131926] shadow-xl p-2 space-y-1">
                    <div className="px-3 py-1.5 text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                      {tr('Chọn mô hình giọng nói', 'Select TTS Model')}
                    </div>
                    {(engineStatus?.profiles || []).map((p) => {
                      const active = p.id === engineStatus?.profile_id;
                      return (
                        <button
                          key={p.id}
                          type="button"
                          onClick={() => handleSwitchEngine(p.id)}
                          className={`w-full text-left p-2.5 rounded-xl transition ${
                            active
                              ? 'bg-indigo-50 dark:bg-indigo-500/15 border border-indigo-200 dark:border-indigo-500/40'
                              : 'hover:bg-slate-50 dark:hover:bg-slate-800/60'
                          }`}
                        >
                          <div className="flex items-center justify-between text-xs font-semibold">
                            <span>{lang === 'en' ? p.label_en || p.label : p.label}</span>
                            {active && <span className="text-[10px] text-indigo-600 dark:text-indigo-400">{tr('Đang chọn', 'Active')}</span>}
                          </div>
                          <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 leading-snug">
                            {lang === 'en' ? p.description_en || p.description : p.description}
                          </div>
                        </button>
                      );
                    })}
                    {engineStatus?.error && (
                      <div className="p-2.5 rounded-xl bg-rose-50 dark:bg-rose-500/10 text-[11px] text-rose-600 dark:text-rose-300">
                        {engineStatus.error}
                      </div>
                    )}
                  </div>
                </>
              )}
            </div>

            {/* Language Toggle (VI / EN) */}
            <button
              type="button"
              onClick={toggleLang}
              title={lang === 'vi' ? 'Switch interface to English' : 'Chuyển giao diện sang Tiếng Việt'}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl text-xs font-semibold border border-slate-200 dark:border-slate-800 bg-slate-50 hover:bg-slate-100 dark:bg-slate-900 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 transition"
            >
              <Languages className="w-3.5 h-3.5 text-indigo-500" />
              <span className="font-mono uppercase">{lang}</span>
            </button>

            {/* Light / Dark Theme Toggle */}
            <button
              type="button"
              onClick={() => setDark(!dark)}
              title={
                dark
                  ? tr('Chuyển sang giao diện Sáng', 'Switch to Light theme')
                  : tr('Chuyển sang giao diện Tối', 'Switch to Dark theme')
              }
              className="p-2 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 hover:bg-slate-100 dark:bg-slate-900 dark:hover:bg-slate-800 text-slate-600 dark:text-slate-300 transition"
            >
              {dark ? <Sun className="w-4 h-4 text-amber-400" /> : <Moon className="w-4 h-4" />}
            </button>
          </div>
        </header>

        {/* Workspace Container */}
        <main className={`flex-1 max-w-[1440px] w-full mx-auto px-4 sm:px-6 py-5 ${activeTrack ? 'pb-28' : 'pb-10'}`}>
          {tab === 'tts' && (
            <TtsView
              key={ttsKey}
              voices={voices}
              selectedVoice={selectedVoice}
              onSelectVoice={setSelectedVoice}
              onPreviewVoice={handlePreviewVoice}
              engineStatus={engineStatus}
              onTrackReady={setActiveTrack}
              onHistoryChanged={fetchHistory}
              notify={notify}
              initialText={ttsInitialText}
            />
          )}
          {tab === 'dialogue' && (
            <DialogueView
              voices={voices}
              onTrackReady={setActiveTrack}
              onHistoryChanged={fetchHistory}
              notify={notify}
            />
          )}
          {tab === 'audiobook' && (
            <AudiobookView
              voices={voices}
              selectedVoice={selectedVoice}
              onSelectVoice={setSelectedVoice}
              onTrackReady={setActiveTrack}
              onHistoryChanged={fetchHistory}
              notify={notify}
            />
          )}
          {tab === 'dubbing' && (
            <DubbingView
              voices={voices}
              selectedVoice={selectedVoice}
              onSelectVoice={setSelectedVoice}
              onTrackReady={setActiveTrack}
              onHistoryChanged={fetchHistory}
              notify={notify}
            />
          )}
          {tab === 'voicelab' && (
            <VoiceLabView
              voices={voices}
              onVoicesUpdated={fetchVoices}
              onUseVoiceInTts={(vid) => {
                setSelectedVoice(vid);
                setTab('tts');
                notify(
                  tr(`Đã chọn giọng "${vid}" cho Đọc văn bản.`, `Selected voice "${vid}" for Text to Speech.`),
                  'info'
                );
              }}
              onPreviewVoice={handlePreviewVoice}
              onTrackReady={setActiveTrack}
              notify={notify}
            />
          )}
          {tab === 'dataset' && (
            <DatasetView onTrackReady={setActiveTrack} notify={notify} />
          )}
          {tab === 'tools' && (
            <ToolsView
              voices={voices}
              selectedVoice={selectedVoice}
              onPlayTrack={setActiveTrack}
              onRefreshHistory={fetchHistory}
              notify={notify}
            />
          )}
          {tab === 'history' && (
            <HistoryView
              items={historyItems}
              onRefresh={fetchHistory}
              onPlayTrack={setActiveTrack}
              onReuseInTts={(txt, voice) => {
                setTtsInitialText(txt);
                if (voices.some((v) => v.id === voice)) setSelectedVoice(voice);
                setTtsKey((k) => k + 1);
                setTab('tts');
              }}
              notify={notify}
            />
          )}
        </main>
      </div>

      {/* Persistent Bottom Docked Waveform Player */}
      <WaveformPlayer track={activeTrack} onClose={() => setActiveTrack(null)} dark={dark} />

      {/* Toast Stack */}
      <div className="fixed top-16 right-4 z-50 flex flex-col gap-2 max-w-sm pointer-events-none">
        {toasts.map((t) => (
          <div
            key={t.id}
            className={`pointer-events-auto px-4 py-2.5 rounded-xl text-xs font-medium shadow-lg border backdrop-blur-md transition ${
              t.type === 'success'
                ? 'bg-emerald-600 text-white border-emerald-500'
                : t.type === 'error'
                  ? 'bg-rose-600 text-white border-rose-500'
                  : 'bg-slate-900/95 text-white border-slate-700 dark:bg-slate-800'
            }`}
          >
            {t.message}
          </div>
        ))}
      </div>
    </div>
  );
}

import React, { useEffect, useRef, useState } from 'react';
import {
  BookA,
  Check,
  Code2,
  Copy,
  Download,
  FileSpreadsheet,
  KeyRound,
  Loader2,
  Mic,
  Music,
  Play,
  Plus,
  RefreshCw,
  Shield,
  ShieldOff,
  Square,
  Trash2,
  Upload,
  Wand2,
} from 'lucide-react';
import {
  ActiveTrack,
  ApiKeyInfo,
  ApiUsageLog,
  AsrConfig,
  BatchRow,
  BgmTrack,
  LexiconRule,
  Voice,
} from '../types';
import { apiJson, formatBytes, formatDuration, formatTimeAgo, streamSSE } from '../lib/api';
import { useI18n } from '../lib/i18n';

interface ToolsViewProps {
  voices: Voice[];
  selectedVoice: string;
  onPlayTrack: (track: ActiveTrack) => void;
  onRefreshHistory: () => void;
  notify: (msg: string, type?: 'info' | 'success' | 'error') => void;
}

type SubTab = 'lexicon' | 'batch' | 'api' | 'asr_bgm';

export const ToolsView: React.FC<ToolsViewProps> = ({
  voices,
  selectedVoice,
  onPlayTrack,
  onRefreshHistory,
  notify,
}) => {
  const { lang, tr } = useI18n();
  const [subTab, setSubTab] = useState<SubTab>('lexicon');

  // ── Lexicon State ──
  const [lexEnabled, setLexEnabled] = useState(true);
  const [rules, setRules] = useState<LexiconRule[]>([]);
  const [newPat, setNewPat] = useState('');
  const [newRep, setNewRep] = useState('');
  const [newNote, setNewNote] = useState('');
  const [newRegex, setNewRegex] = useState(false);
  const [newCase, setNewCase] = useState(false);
  const [newWhole, setNewWhole] = useState(true);
  const [previewInput, setPreviewInput] = useState(
    'Chào mừng bạn đến với API của TP.HCM hoạt động 24/7 với giá chỉ 100k!'
  );
  const [previewOut, setPreviewOut] = useState<{ transformed: string; changed: boolean; applied: any[] } | null>(null);

  // ── Batch State ──
  const [batchTitle, setBatchTitle] = useState('Batch Export #01');
  const [batchRaw, setBatchRaw] = useState(
    'filename,voice,text\nwelcome,,Xin chào mừng bạn đến với khóa học hôm nay.\nlesson_01,,Bài học đầu tiên nói về tổng hợp giọng nói bằng AI.\nlesson_02,,Cảm ơn bạn đã lắng nghe và hẹn gặp lại.'
  );
  const [batchRows, setBatchRows] = useState<BatchRow[]>([]);
  const [batchFmt, setBatchFmt] = useState<'mp3' | 'wav'>('mp3');
  const [batchMastering, setBatchMastering] = useState('podcast');
  const [batchRunning, setBatchRunning] = useState(false);
  const [batchPct, setBatchPct] = useState(0);
  const [batchMsg, setBatchMsg] = useState('');
  const [batchJobId, setBatchJobId] = useState<string | null>(null);
  const [batchResult, setBatchResult] = useState<any | null>(null);
  const batchAbortRef = useRef<AbortController | null>(null);
  const batchFileRef = useRef<HTMLInputElement | null>(null);

  // ── API Keys & Playground State ──
  const [authEnforced, setAuthEnforced] = useState(false);
  const [hasEnvKey, setHasEnvKey] = useState(false);
  const [requireAuth, setRequireAuth] = useState(false);
  const [apiKeys, setApiKeys] = useState<ApiKeyInfo[]>([]);
  const [apiLogs, setApiLogs] = useState<ApiUsageLog[]>([]);
  const [newKeyName, setNewKeyName] = useState('');
  const [justCreatedKey, setJustCreatedKey] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [pgText, setPgText] = useState('Xin chào! Đây là bản kiểm thử trực tiếp từ OpenAI-compatible API.');
  const [pgVoice, setPgVoice] = useState(selectedVoice || '');
  const [pgKey, setPgKey] = useState('');
  const [pgFormat, setPgFormat] = useState<'mp3' | 'wav'>('mp3');
  const [pgStream, setPgStream] = useState(true);
  const [pgRunning, setPgRunning] = useState(false);
  const [snippetTab, setSnippetTab] = useState<'curl' | 'python' | 'openwebui'>('curl');

  // ── ASR & BGM State ──
  const [asrCfg, setAsrCfg] = useState<AsrConfig | null>(null);
  const [asrProvider, setAsrProvider] = useState<'api' | 'local'>('api');
  const [asrBaseUrl, setAsrBaseUrl] = useState('https://api.groq.com/openai/v1');
  const [asrApiKey, setAsrApiKey] = useState('');
  const [asrModel, setAsrModel] = useState('whisper-large-v3-turbo');
  const [asrLang, setAsrLang] = useState('vi');
  const [asrLocalModel, setAsrLocalModel] = useState('base');
  const [asrSaving, setAsrSaving] = useState(false);
  const [asrTesting, setAsrTesting] = useState(false);
  const [asrTestResult, setAsrTestResult] = useState('');
  const asrFileRef = useRef<HTMLInputElement | null>(null);

  const [bgmList, setBgmList] = useState<BgmTrack[]>([]);
  const [bgmUploading, setBgmUploading] = useState(false);
  const bgmFileRef = useRef<HTMLInputElement | null>(null);

  const origin = typeof window !== 'undefined' ? window.location.origin : 'http://localhost:8765';

  useEffect(() => {
    if (!pgVoice && (selectedVoice || voices[0]?.id)) {
      setPgVoice(selectedVoice || voices[0]?.id || '');
    }
  }, [selectedVoice, voices, pgVoice]);

  const loadLexicon = async () => {
    try {
      const res = await apiJson<{ enabled: boolean; rules: LexiconRule[] }>('/api/lexicon');
      setLexEnabled(res.enabled);
      setRules(res.rules || []);
    } catch {}
  };

  const loadAuth = async () => {
    try {
      const res = await apiJson<any>('/api/auth/keys');
      setAuthEnforced(!!res.auth_enforced);
      setHasEnvKey(!!res.has_env_key);
      setRequireAuth(!!res.require_auth);
      setApiKeys(res.keys || []);
      setApiLogs(res.logs || []);
    } catch {}
  };

  const loadAsrAndBgm = async () => {
    try {
      const cfg = await apiJson<AsrConfig>('/api/asr/config');
      setAsrCfg(cfg);
      setAsrProvider(cfg.provider || 'api');
      setAsrBaseUrl(cfg.base_url || 'https://api.groq.com/openai/v1');
      setAsrModel(cfg.model || 'whisper-large-v3-turbo');
      setAsrLang(cfg.language || 'vi');
      setAsrLocalModel(cfg.local_model || 'base');
    } catch {}
    try {
      const b = await apiJson<{ items: BgmTrack[] }>('/api/bgm');
      setBgmList(b.items || []);
    } catch {}
  };

  useEffect(() => {
    loadLexicon();
    loadAuth();
    loadAsrAndBgm();
  }, []);

  useEffect(() => {
    if (subTab === 'lexicon') {
      apiJson<any>('/api/lexicon/preview', {
        method: 'POST',
        body: JSON.stringify({ text: previewInput }),
      })
        .then(setPreviewOut)
        .catch(() => {});
    }
  }, [previewInput, rules, lexEnabled, subTab]);

  // ── Lexicon Actions ──
  const handleToggleLexiconGlobal = async () => {
    try {
      const res = await apiJson<any>('/api/lexicon/toggle', {
        method: 'POST',
        body: JSON.stringify({ enabled: !lexEnabled }),
      });
      setLexEnabled(res.enabled);
      setRules(res.rules || []);
    } catch (err: any) {
      notify(err.message, 'error');
    }
  };

  const handleAddRule = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newPat.trim()) return;
    try {
      const res = await apiJson<any>('/api/lexicon/rules', {
        method: 'POST',
        body: JSON.stringify({
          pattern: newPat.trim(),
          replacement: newRep,
          note: newNote.trim(),
          is_regex: newRegex,
          case_sensitive: newCase,
          whole_word: newWhole,
          enabled: true,
        }),
      });
      setRules(res.rules || []);
      setNewPat('');
      setNewRep('');
      setNewNote('');
      notify(tr('Đã thêm quy tắc phát âm!', 'Added pronunciation rule!'), 'success');
    } catch (err: any) {
      notify(err.message, 'error');
    }
  };

  const handleToggleRule = async (r: LexiconRule) => {
    try {
      const res = await apiJson<any>(`/api/lexicon/rules/${r.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ enabled: !r.enabled }),
      });
      setRules(res.rules || []);
    } catch (err: any) {
      notify(err.message, 'error');
    }
  };

  const handleDeleteRule = async (id: string) => {
    try {
      const res = await apiJson<any>(`/api/lexicon/rules/${id}`, { method: 'DELETE' });
      setRules(res.rules || []);
    } catch (err: any) {
      notify(err.message, 'error');
    }
  };

  // ── Batch Actions ──
  const handleParseBatch = async (rawOverride?: string) => {
    try {
      const res = await apiJson<{ rows: BatchRow[]; count: number }>('/api/batch/parse', {
        method: 'POST',
        body: JSON.stringify({
          raw_text: rawOverride ?? batchRaw,
          default_voice: selectedVoice || voices[0]?.id || '',
        }),
      });
      setBatchRows(res.rows || []);
      notify(
        tr(`Đã đọc ${res.count} dòng sẵn sàng xuất!`, `Parsed ${res.count} rows ready for export!`),
        'success'
      );
    } catch (err: any) {
      notify(err.message, 'error');
    }
  };

  const handleBatchUploadFile = async (file: File) => {
    const txt = await file.text();
    setBatchRaw(txt);
    setBatchTitle(file.name.replace(/\.[^.]+$/, ''));
    handleParseBatch(txt);
  };

  const handleRunBatch = async () => {
    let rowsToRun = batchRows;
    if (rowsToRun.length === 0) {
      try {
        const parsed = await apiJson<{ rows: BatchRow[] }>('/api/batch/parse', {
          method: 'POST',
          body: JSON.stringify({ raw_text: batchRaw, default_voice: selectedVoice || voices[0]?.id || '' }),
        });
        rowsToRun = parsed.rows || [];
        setBatchRows(rowsToRun);
      } catch (err: any) {
        notify(err.message, 'error');
        return;
      }
    }
    if (rowsToRun.length === 0) {
      notify(tr('Chưa có dòng dữ liệu nào để xuất.', 'No rows to synthesize.'), 'error');
      return;
    }

    setBatchRunning(true);
    setBatchPct(2);
    setBatchMsg(tr('Đang khởi chạy xuất hàng loạt...', 'Starting batch synthesis...'));
    setBatchResult(null);
    const ac = new AbortController();
    batchAbortRef.current = ac;

    try {
      const result = await streamSSE(
        '/api/batch/render',
        {
          title: batchTitle,
          rows: rowsToRun,
          default_voice: selectedVoice || voices[0]?.id || '',
          format: batchFmt,
          bitrate: '128k',
          mastering: batchMastering,
          normalize_lufs: true,
        },
        (ev) => {
          if (ev.type === 'started' && ev.job_id) setBatchJobId(ev.job_id);
          if (ev.type === 'progress') {
            if (typeof ev.percent === 'number') setBatchPct(ev.percent);
            if (ev.message) setBatchMsg(ev.message);
          }
        },
        ac.signal
      );
      setBatchResult(result);
      setBatchPct(100);
      onRefreshHistory();
      notify(
        tr(`Xuất xong ${result.count} file trong ${result.elapsed}s!`, `Exported ${result.count} files in ${result.elapsed}s!`),
        'success'
      );
    } catch (err: any) {
      if (err.name !== 'AbortError') notify(err.message, 'error');
    } finally {
      setBatchRunning(false);
      setBatchJobId(null);
      batchAbortRef.current = null;
    }
  };

  const handleCancelBatch = async () => {
    if (batchJobId) await apiJson(`/api/jobs/${batchJobId}/cancel`, { method: 'POST' }).catch(() => {});
    batchAbortRef.current?.abort();
  };

  // ── API Keys & Playground Actions ──
  const handleCreateKey = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const res = await apiJson<any>('/api/auth/keys', {
        method: 'POST',
        body: JSON.stringify({ name: newKeyName.trim() || 'Client Key' }),
      });
      setJustCreatedKey(res.raw_key);
      setPgKey(res.raw_key);
      setNewKeyName('');
      loadAuth();
      notify(tr('Đã tạo API Key mới — hãy sao chép ngay!', 'Created new API Key — copy it now!'), 'success');
    } catch (err: any) {
      notify(err.message, 'error');
    }
  };

  const handleToggleKey = async (k: ApiKeyInfo) => {
    try {
      await apiJson(`/api/auth/keys/${k.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ enabled: !k.enabled }),
      });
      loadAuth();
    } catch (err: any) {
      notify(err.message, 'error');
    }
  };

  const handleDeleteKey = async (id: string) => {
    try {
      await apiJson(`/api/auth/keys/${id}`, { method: 'DELETE' });
      loadAuth();
    } catch (err: any) {
      notify(err.message, 'error');
    }
  };

  const handleRunPlayground = async () => {
    if (!pgText.trim()) return;
    setPgRunning(true);
    try {
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (pgKey.trim()) headers['Authorization'] = `Bearer ${pgKey.trim()}`;
      const t0 = performance.now();
      const res = await fetch('/v1/audio/speech', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          model: 'vieneu-v3-turbo',
          input: pgText,
          voice: pgVoice || undefined,
          response_format: pgFormat,
          stream: pgStream,
        }),
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({ detail: `HTTP ${res.status}` }));
        throw new Error(err.detail || `HTTP ${res.status}`);
      }
      const blob = await res.blob();
      const ms = Math.round(performance.now() - t0);
      const url = URL.createObjectURL(blob);
      onPlayTrack({
        id: `pg_${Date.now()}`,
        title: `API Test · ${pgVoice || 'default'}`,
        subtitle: `${pgFormat.toUpperCase()} · ${ms} ms`,
        url,
        format: pgFormat,
        autoPlay: true,
      });
      loadAuth();
      notify(tr(`Thành công trong ${ms} ms!`, `Succeeded in ${ms} ms!`), 'success');
    } catch (err: any) {
      notify(err.message, 'error');
    } finally {
      setPgRunning(false);
    }
  };

  const copyText = (id: string, text: string) => {
    navigator.clipboard?.writeText(text);
    setCopiedId(id);
    window.setTimeout(() => setCopiedId((prev) => (prev === id ? null : prev)), 1800);
  };

  // ── ASR & BGM Actions ──
  const handleSaveAsr = async (e: React.FormEvent) => {
    e.preventDefault();
    setAsrSaving(true);
    try {
      const payload: Record<string, any> = {
        provider: asrProvider,
        base_url: asrBaseUrl,
        model: asrModel,
        language: asrLang,
        local_model: asrLocalModel,
      };
      if (asrApiKey.trim()) payload.api_key = asrApiKey.trim();
      const res = await apiJson<AsrConfig>('/api/asr/config', {
        method: 'PUT',
        body: JSON.stringify(payload),
      });
      setAsrCfg(res);
      setAsrApiKey('');
      notify(tr('Đã lưu cấu hình Whisper ASR!', 'Saved Whisper ASR configuration!'), 'success');
    } catch (err: any) {
      notify(err.message, 'error');
    } finally {
      setAsrSaving(false);
    }
  };

  const handleTestAsrFile = async (file: File) => {
    setAsrTesting(true);
    setAsrTestResult('');
    try {
      const fd = new FormData();
      fd.append('file', file);
      fd.append('language', asrLang);
      const res = await apiJson<{ text: string; srt_text: string; language: string }>('/api/asr/transcribe-file', {
        method: 'POST',
        body: fd,
      });
      setAsrTestResult(res.srt_text || res.text || '');
      notify(tr('Nhận dạng thành công!', 'Transcription succeeded!'), 'success');
    } catch (err: any) {
      notify(err.message, 'error');
    } finally {
      setAsrTesting(false);
    }
  };

  const handleUploadBgm = async (file: File) => {
    setBgmUploading(true);
    try {
      const fd = new FormData();
      fd.append('file', file);
      const res = await apiJson<{ item: BgmTrack; items: BgmTrack[] }>('/api/bgm', {
        method: 'POST',
        body: fd,
      });
      setBgmList(res.items || []);
      notify(tr(`Đã tải nhạc nền "${res.item.name}"`, `Uploaded BGM "${res.item.name}"`), 'success');
    } catch (err: any) {
      notify(err.message, 'error');
    } finally {
      setBgmUploading(false);
    }
  };

  const handleDeleteBgm = async (id: string) => {
    try {
      const res = await apiJson<{ items: BgmTrack[] }>(`/api/bgm/${id}`, { method: 'DELETE' });
      setBgmList(res.items || []);
    } catch (err: any) {
      notify(err.message, 'error');
    }
  };

  const snippetKeyPlaceholder = justCreatedKey || pgKey || (authEnforced ? 'sk-vieneu-YOUR_KEY' : 'not-needed');
  const snippetContent =
    snippetTab === 'curl'
      ? `curl -X POST ${origin}/v1/audio/speech \\\n  -H "Authorization: Bearer ${snippetKeyPlaceholder}" \\\n  -H "Content-Type: application/json" \\\n  -d '${JSON.stringify({
          model: 'vieneu-v3-turbo',
          voice: pgVoice || 'Binh',
          input: pgText,
          response_format: pgFormat,
          stream: pgStream,
        })}' \\\n  --output speech.${pgFormat}`
      : snippetTab === 'python'
      ? `from openai import OpenAI\n\nclient = OpenAI(\n    base_url="${origin}/v1",\n    api_key="${snippetKeyPlaceholder}",\n)\n\nwith client.audio.speech.with_streaming_response.create(\n    model="vieneu-v3-turbo",\n    voice="${pgVoice || 'Binh'}",\n    input=${JSON.stringify(pgText)},\n    response_format="${pgFormat}",\n) as response:\n    response.stream_to_file("speech.${pgFormat}")`
      : `# Open WebUI / SillyTavern / Home Assistant\nTTS Engine:   OpenAI\nAPI Base URL: ${origin}/v1\nAPI Key:      ${snippetKeyPlaceholder}\nTTS Model:    vieneu-v3-turbo\nTTS Voice:    ${pgVoice || 'Binh'}`;

  return (
    <div className="space-y-5">
      {/* Sub-navigation bar */}
      <div className="flex flex-wrap gap-2 bg-white dark:bg-slate-900 p-2 rounded-2xl border border-slate-200 dark:border-slate-800">
        {[
          { id: 'lexicon' as SubTab, icon: BookA, vi: 'Từ điển phát âm', en: 'Pronunciation Lexicon' },
          { id: 'batch' as SubTab, icon: FileSpreadsheet, vi: 'Batch CSV / JSONL', en: 'Batch CSV / JSONL' },
          { id: 'api' as SubTab, icon: KeyRound, vi: 'API Keys & Playground', en: 'API Keys & Playground' },
          { id: 'asr_bgm' as SubTab, icon: Mic, vi: 'Whisper ASR & Nhạc nền', en: 'Whisper ASR & BGM' },
        ].map((item) => {
          const Icon = item.icon;
          const active = subTab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => setSubTab(item.id)}
              className={`inline-flex items-center gap-2 px-3.5 py-2 rounded-xl text-sm font-medium transition ${
                active
                  ? 'bg-indigo-600 text-white shadow-sm'
                  : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
              }`}
            >
              <Icon className="w-4 h-4" />
              <span>{lang === 'en' ? item.en : item.vi}</span>
            </button>
          );
        })}
      </div>

      {/* ── SUBTAB 1: PRONUNCIATION LEXICON ── */}
      {subTab === 'lexicon' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          <div className="lg:col-span-7 space-y-4">
            <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-5 space-y-4">
              <div className="flex items-center justify-between gap-3">
                <div>
                  <h3 className="text-base font-semibold text-slate-900 dark:text-white">
                    {tr('Từ điển phát âm tùy chỉnh', 'Custom Pronunciation Lexicon')}
                  </h3>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    {tr(
                      'Tự động thay thế từ viết tắt, từ tiếng Anh, tên riêng trước khi đưa vào TTS & OpenAI API.',
                      'Automatically replace acronyms, foreign terms, and custom names before TTS & OpenAI API synthesis.'
                    )}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={handleToggleLexiconGlobal}
                  className={`px-3 py-1.5 rounded-xl text-xs font-semibold transition ${
                    lexEnabled
                      ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-500/30'
                      : 'bg-slate-100 text-slate-500 dark:bg-slate-800 dark:text-slate-400 border border-slate-200 dark:border-slate-700'
                  }`}
                >
                  {lexEnabled ? tr('Đang bật', 'Enabled') : tr('Đang tắt', 'Disabled')}
                </button>
              </div>

              <form onSubmit={handleAddRule} className="grid grid-cols-1 sm:grid-cols-12 gap-2.5 pt-2 border-t border-slate-100 dark:border-slate-800">
                <input
                  value={newPat}
                  onChange={(e) => setNewPat(e.target.value)}
                  placeholder={tr('Từ gốc (vd: Docker, API...)', 'Pattern (e.g. Docker, API...)')}
                  className="sm:col-span-4 px-3 py-2 text-sm rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950"
                />
                <input
                  value={newRep}
                  onChange={(e) => setNewRep(e.target.value)}
                  placeholder={tr('Cách đọc (vd: đốc cơ)', 'Spoken form (e.g. dock-er)')}
                  className="sm:col-span-5 px-3 py-2 text-sm rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950"
                />
                <button
                  type="submit"
                  className="sm:col-span-3 inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-sm font-medium transition"
                >
                  <Plus className="w-4 h-4" />
                  {tr('Thêm', 'Add')}
                </button>
                <div className="sm:col-span-12 flex flex-wrap items-center gap-4 text-xs text-slate-600 dark:text-slate-300">
                  <label className="inline-flex items-center gap-1.5 cursor-pointer">
                    <input type="checkbox" checked={newWhole} onChange={(e) => setNewWhole(e.target.checked)} className="rounded accent-indigo-600" />
                    {tr('Khớp nguyên từ', 'Whole word')}
                  </label>
                  <label className="inline-flex items-center gap-1.5 cursor-pointer">
                    <input type="checkbox" checked={newCase} onChange={(e) => setNewCase(e.target.checked)} className="rounded accent-indigo-600" />
                    {tr('Phân biệt HOA/thường', 'Case-sensitive')}
                  </label>
                  <label className="inline-flex items-center gap-1.5 cursor-pointer">
                    <input type="checkbox" checked={newRegex} onChange={(e) => setNewRegex(e.target.checked)} className="rounded accent-indigo-600" />
                    Regex
                  </label>
                  <input
                    value={newNote}
                    onChange={(e) => setNewNote(e.target.value)}
                    placeholder={tr('Ghi chú (tuỳ chọn)', 'Note (optional)')}
                    className="flex-1 min-w-[140px] px-2.5 py-1 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-transparent"
                  />
                </div>
              </form>

              <div className="space-y-2 max-h-[420px] overflow-y-auto pr-1">
                {rules.map((r) => (
                  <div
                    key={r.id}
                    className={`flex items-center justify-between gap-3 px-3.5 py-2.5 rounded-xl border transition ${
                      r.enabled
                        ? 'border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60'
                        : 'border-slate-100 dark:border-slate-800/60 opacity-55'
                    }`}
                  >
                    <label className="flex items-center gap-2.5 min-w-0 flex-1 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={r.enabled}
                        onChange={() => handleToggleRule(r)}
                        className="rounded accent-indigo-600"
                      />
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-1.5 text-sm">
                          <code className="px-1.5 py-0.5 rounded bg-indigo-50 dark:bg-indigo-500/15 text-indigo-700 dark:text-indigo-300 font-mono text-xs">
                            {r.pattern}
                          </code>
                          <span className="text-slate-400">→</span>
                          <span className="font-medium text-slate-800 dark:text-slate-100">{r.replacement}</span>
                          {r.is_regex && (
                            <span className="text-[10px] px-1.5 py-0.5 rounded bg-amber-100 dark:bg-amber-500/20 text-amber-700 dark:text-amber-300 font-semibold">
                              REGEX
                            </span>
                          )}
                        </div>
                        {r.note && <p className="text-[11px] text-slate-400 truncate mt-0.5">{r.note}</p>}
                      </div>
                    </label>
                    <button
                      type="button"
                      onClick={() => handleDeleteRule(r.id)}
                      className="p-1.5 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-500/10"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                ))}
              </div>
            </div>
          </div>

          <div className="lg:col-span-5 space-y-4">
            <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-5 space-y-3">
              <div className="flex items-center gap-2">
                <Wand2 className="w-4 h-4 text-indigo-500" />
                <h4 className="text-sm font-semibold text-slate-900 dark:text-white">
                  {tr('Xem trước chuyển đổi trực tiếp', 'Live Substitution Preview')}
                </h4>
              </div>
              <textarea
                rows={4}
                value={previewInput}
                onChange={(e) => setPreviewInput(e.target.value)}
                className="w-full px-3 py-2 text-sm rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950"
              />
              <div className="p-3.5 rounded-xl bg-indigo-50/70 dark:bg-indigo-500/10 border border-indigo-100 dark:border-indigo-500/20 text-sm text-slate-800 dark:text-slate-100">
                <div className="text-[11px] font-semibold uppercase tracking-wide text-indigo-600 dark:text-indigo-300 mb-1">
                  {tr('Văn bản TTS sẽ đọc:', 'Text sent to TTS:')}
                </div>
                {previewOut?.transformed || previewInput}
              </div>
              {previewOut && previewOut.applied.length > 0 && (
                <div className="flex flex-wrap gap-1.5">
                  {previewOut.applied.map((a, i) => (
                    <span
                      key={i}
                      className="text-[11px] px-2 py-0.5 rounded-full bg-emerald-50 dark:bg-emerald-500/15 text-emerald-700 dark:text-emerald-300"
                    >
                      {a.pattern} → {a.replacement} (×{a.count})
                    </span>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* ── SUBTAB 2: BATCH CSV / JSONL ── */}
      {subTab === 'batch' && (
        <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="text-base font-semibold text-slate-900 dark:text-white">
                {tr('Xuất giọng nói hàng loạt từ CSV / JSONL', 'Batch Audio Export from CSV / JSONL')}
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                {tr(
                  'Hỗ trợ CSV (filename,voice,text) hoặc JSONL cho Flashcard, E-learning, Game NPC. Xuất trọn bộ file + manifest.json dạng ZIP.',
                  'Supports CSV (filename,voice,text) or JSONL for Flashcards, E-learning, Game NPCs. Exports all files + manifest.json as a ZIP.'
                )}
              </p>
            </div>
            <div className="flex items-center gap-2">
              <input
                ref={batchFileRef}
                type="file"
                accept=".csv,.tsv,.txt,.jsonl"
                className="hidden"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) handleBatchUploadFile(f);
                  e.target.value = '';
                }}
              />
              <button
                type="button"
                onClick={() => batchFileRef.current?.click()}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-medium bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700"
              >
                <Upload className="w-3.5 h-3.5" />
                {tr('Tải file CSV/JSONL', 'Upload CSV/JSONL')}
              </button>
              <button
                type="button"
                onClick={() => handleParseBatch()}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-medium bg-indigo-50 dark:bg-indigo-500/15 text-indigo-700 dark:text-indigo-300"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                {tr('Kiểm tra bảng', 'Parse Table')}
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <input
              value={batchTitle}
              onChange={(e) => setBatchTitle(e.target.value)}
              placeholder={tr('Tên gói xuất', 'Batch title')}
              className="px-3 py-2 text-sm rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950"
            />
            <select
              value={batchFmt}
              onChange={(e) => setBatchFmt(e.target.value as 'mp3' | 'wav')}
              className="px-3 py-2 text-sm rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950"
            >
              <option value="mp3">MP3 (128 kbps)</option>
              <option value="wav">WAV (Lossless)</option>
            </select>
            <select
              value={batchMastering}
              onChange={(e) => setBatchMastering(e.target.value)}
              className="px-3 py-2 text-sm rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950"
            >
              <option value="none">{tr('Mastering: Tắt', 'Mastering: Off')}</option>
              <option value="podcast">{tr('Mastering: Podcast (-16 LUFS)', 'Mastering: Podcast (-16 LUFS)')}</option>
              <option value="youtube">{tr('Mastering: YouTube (-14 LUFS)', 'Mastering: YouTube (-14 LUFS)')}</option>
              <option value="broadcast">{tr('Mastering: Phát thanh', 'Mastering: Broadcast')}</option>
            </select>
          </div>

          <textarea
            rows={6}
            value={batchRaw}
            onChange={(e) => setBatchRaw(e.target.value)}
            className="w-full px-3.5 py-2.5 text-xs font-mono rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950"
          />

          {batchRows.length > 0 && (
            <div className="max-h-48 overflow-y-auto rounded-xl border border-slate-200 dark:border-slate-800">
              <table className="w-full text-xs">
                <thead className="bg-slate-50 dark:bg-slate-800/70 text-slate-500">
                  <tr>
                    <th className="text-left px-3 py-2">#</th>
                    <th className="text-left px-3 py-2">{tr('Tên file', 'Filename')}</th>
                    <th className="text-left px-3 py-2">{tr('Giọng', 'Voice')}</th>
                    <th className="text-left px-3 py-2">{tr('Nội dung', 'Text')}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {batchRows.map((r) => (
                    <tr key={r.index}>
                      <td className="px-3 py-1.5 text-slate-400">{r.index}</td>
                      <td className="px-3 py-1.5 font-mono text-indigo-600 dark:text-indigo-400">
                        {r.filename}.{batchFmt}
                      </td>
                      <td className="px-3 py-1.5">{r.voice || selectedVoice}</td>
                      <td className="px-3 py-1.5 truncate max-w-[360px]">{r.text}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          <div className="flex flex-wrap items-center gap-3">
            {!batchRunning ? (
              <button
                type="button"
                onClick={handleRunBatch}
                className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-sm font-semibold shadow-sm transition"
              >
                <Play className="w-4 h-4" />
                {tr('Chạy xuất hàng loạt & Tạo ZIP', 'Run Batch & Build ZIP')}
              </button>
            ) : (
              <button
                type="button"
                onClick={handleCancelBatch}
                className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-sm font-semibold"
              >
                <Square className="w-4 h-4" />
                {tr('Dừng', 'Cancel')}
              </button>
            )}
            {batchRunning && (
              <div className="flex-1 min-w-[200px] space-y-1">
                <div className="flex justify-between text-xs text-slate-500">
                  <span className="truncate">{batchMsg}</span>
                  <span>{batchPct}%</span>
                </div>
                <div className="h-2 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                  <div className="h-full bg-indigo-600 transition-all" style={{ width: `${batchPct}%` }} />
                </div>
              </div>
            )}
          </div>

          {batchResult && (
            <div className="p-4 rounded-xl bg-emerald-50 dark:bg-emerald-500/10 border border-emerald-200 dark:border-emerald-500/30 flex flex-wrap items-center justify-between gap-3">
              <div className="text-sm text-emerald-900 dark:text-emerald-200">
                <b>{batchResult.count}</b> {tr('file đã tạo', 'files created')} ·{' '}
                {formatDuration(batchResult.total_duration)} · {formatBytes(batchResult.zip_size)}
              </div>
              <a
                href={batchResult.zip_url}
                download
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold"
              >
                <Download className="w-4 h-4" />
                {tr('Tải file ZIP', 'Download ZIP')}
              </a>
            </div>
          )}
        </div>
      )}

      {/* ── SUBTAB 3: API KEYS & PLAYGROUND ── */}
      {subTab === 'api' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          {/* Keys Manager */}
          <div className="lg:col-span-6 space-y-4">
            <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-5 space-y-4">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <h3 className="text-base font-semibold text-slate-900 dark:text-white flex items-center gap-2">
                    {authEnforced ? (
                      <Shield className="w-4 h-4 text-emerald-500" />
                    ) : (
                      <ShieldOff className="w-4 h-4 text-slate-400" />
                    )}
                    {tr('Bảo mật OpenAI API Keys', 'OpenAI API Key Security')}
                  </h3>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    {authEnforced
                      ? tr(
                          'Đang yêu cầu Authorization: Bearer <key> cho /v1/*',
                          'Enforcing Authorization: Bearer <key> on /v1/*'
                        )
                      : tr(
                          'Đang mở tự do (chưa tạo key nào — phù hợp chạy local cá nhân).',
                          'Open access (no keys active — ideal for local personal use).'
                        )}
                  </p>
                </div>
                {hasEnvKey && (
                  <span className="text-[11px] px-2 py-1 rounded-lg bg-amber-50 dark:bg-amber-500/15 text-amber-700 dark:text-amber-300 font-medium">
                    ENV: VIENEU_API_KEY
                  </span>
                )}
              </div>

              <form onSubmit={handleCreateKey} className="flex gap-2">
                <input
                  value={newKeyName}
                  onChange={(e) => setNewKeyName(e.target.value)}
                  placeholder={tr('Tên ứng dụng (vd: Open WebUI, Home Assistant...)', 'Key label (e.g. Open WebUI, Home Assistant...)')}
                  className="flex-1 px-3 py-2 text-sm rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950"
                />
                <button
                  type="submit"
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-sm font-medium"
                >
                  <Plus className="w-4 h-4" />
                  {tr('Tạo Key', 'Create Key')}
                </button>
              </form>

              {justCreatedKey && (
                <div className="p-3 rounded-xl bg-amber-50 dark:bg-amber-500/10 border border-amber-200 dark:border-amber-500/30 space-y-1.5">
                  <div className="text-xs font-semibold text-amber-800 dark:text-amber-200">
                    {tr('Sao chép key ngay (chỉ hiện 1 lần duy nhất):', 'Copy this key now (shown only once):')}
                  </div>
                  <div className="flex items-center gap-2">
                    <code className="flex-1 text-xs font-mono bg-white dark:bg-slate-950 px-2.5 py-1.5 rounded-lg border border-amber-200 dark:border-amber-500/20 break-all">
                      {justCreatedKey}
                    </code>
                    <button
                      type="button"
                      onClick={() => copyText('newkey', justCreatedKey)}
                      className="px-2.5 py-1.5 rounded-lg bg-amber-600 text-white text-xs font-medium inline-flex items-center gap-1"
                    >
                      {copiedId === 'newkey' ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                      Copy
                    </button>
                  </div>
                </div>
              )}

              <div className="space-y-2">
                {apiKeys.length === 0 ? (
                  <p className="text-xs text-slate-400 italic py-2">
                    {tr('Chưa có API Key nào được tạo trên giao diện.', 'No UI-managed API keys created yet.')}
                  </p>
                ) : (
                  apiKeys.map((k) => (
                    <div
                      key={k.id}
                      className="flex items-center justify-between gap-2 px-3 py-2.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60"
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-2 text-sm font-medium">
                          <span>{k.name}</span>
                          <code className="text-[11px] font-mono text-slate-500">{k.prefix}</code>
                        </div>
                        <div className="text-[11px] text-slate-400">
                          {k.request_count} req · {k.chars_total.toLocaleString()} chars
                          {k.last_used_at ? ` · ${formatTimeAgo(k.last_used_at, lang)}` : ''}
                        </div>
                      </div>
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => handleToggleKey(k)}
                          className={`px-2 py-1 rounded-lg text-[11px] font-semibold ${
                            k.enabled
                              ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300'
                              : 'bg-slate-200 text-slate-500 dark:bg-slate-800'
                          }`}
                        >
                          {k.enabled ? 'ON' : 'OFF'}
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDeleteKey(k.id)}
                          className="p-1.5 rounded-lg text-slate-400 hover:text-rose-600"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    </div>
                  ))
                )}
              </div>

              <label className="inline-flex items-center gap-2 text-xs text-slate-600 dark:text-slate-300 cursor-pointer pt-1">
                <input
                  type="checkbox"
                  checked={requireAuth}
                  onChange={async (e) => {
                    await apiJson('/api/auth/require', {
                      method: 'POST',
                      body: JSON.stringify({ require_auth: e.target.checked }),
                    });
                    loadAuth();
                  }}
                  className="rounded accent-indigo-600"
                />
                {tr('Luôn bắt buộc Bearer Key ngay cả khi tắt hết key', 'Always require Bearer Key even if no keys are enabled')}
              </label>
            </div>

            {/* Recent Usage Logs */}
            <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-5 space-y-3">
              <div className="flex items-center justify-between">
                <h4 className="text-sm font-semibold text-slate-900 dark:text-white">
                  {tr('Nhật ký gọi API gần đây', 'Recent API Requests')}
                </h4>
                {apiLogs.length > 0 && (
                  <button
                    type="button"
                    onClick={async () => {
                      await apiJson('/api/auth/logs', { method: 'DELETE' });
                      loadAuth();
                    }}
                    className="text-xs text-slate-400 hover:text-rose-500"
                  >
                    {tr('Xóa log', 'Clear')}
                  </button>
                )}
              </div>
              <div className="max-h-48 overflow-y-auto space-y-1.5">
                {apiLogs.length === 0 ? (
                  <p className="text-xs text-slate-400 italic">{tr('Chưa có request nào.', 'No API requests recorded yet.')}</p>
                ) : (
                  apiLogs.map((l) => (
                    <div
                      key={l.id}
                      className="flex items-center justify-between text-xs px-2.5 py-1.5 rounded-lg bg-slate-50 dark:bg-slate-950"
                    >
                      <div className="truncate">
                        <span className="font-mono text-indigo-600 dark:text-indigo-400">{l.endpoint}</span> ·{' '}
                        <b>{l.voice}</b> ({l.chars} ch{l.stream ? ' · stream' : ''})
                      </div>
                      <div className="shrink-0 text-slate-400 ml-2">
                        {l.latency_ms}ms · {l.caller}
                      </div>
                    </div>
                  ))
                )}
              </div>
            </div>
          </div>

          {/* Playground & Code Snippets */}
          <div className="lg:col-span-6 space-y-4">
            <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-5 space-y-3.5">
              <div className="flex items-center gap-2">
                <Code2 className="w-4 h-4 text-indigo-500" />
                <h3 className="text-base font-semibold text-slate-900 dark:text-white">
                  {tr('API Playground (/v1/audio/speech)', 'API Playground (/v1/audio/speech)')}
                </h3>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <select
                  value={pgVoice}
                  onChange={(e) => setPgVoice(e.target.value)}
                  className="px-3 py-2 text-xs rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950"
                >
                  {voices.map((v) => (
                    <option key={v.id} value={v.id}>
                      {v.name}
                    </option>
                  ))}
                </select>
                <input
                  value={pgKey}
                  onChange={(e) => setPgKey(e.target.value)}
                  placeholder={tr('Bearer Key (nếu bật bảo mật)', 'Bearer Key (if auth enabled)')}
                  className="px-3 py-2 text-xs font-mono rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950"
                />
              </div>

              <textarea
                rows={3}
                value={pgText}
                onChange={(e) => setPgText(e.target.value)}
                className="w-full px-3 py-2 text-sm rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950"
              />

              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-3 text-xs">
                  <select
                    value={pgFormat}
                    onChange={(e) => setPgFormat(e.target.value as 'mp3' | 'wav')}
                    className="px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950"
                  >
                    <option value="mp3">mp3</option>
                    <option value="wav">wav</option>
                  </select>
                  <label className="inline-flex items-center gap-1.5 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={pgStream}
                      onChange={(e) => setPgStream(e.target.checked)}
                      className="rounded accent-indigo-600"
                    />
                    <code>stream: true</code>
                  </label>
                </div>
                <button
                  type="button"
                  disabled={pgRunning}
                  onClick={handleRunPlayground}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-semibold disabled:opacity-50"
                >
                  {pgRunning ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Play className="w-3.5 h-3.5" />}
                  {tr('Gửi thử & Nghe', 'Send & Play')}
                </button>
              </div>

              {/* Code Snippets */}
              <div className="pt-2 border-t border-slate-100 dark:border-slate-800 space-y-2">
                <div className="flex items-center justify-between">
                  <div className="flex gap-1.5">
                    {(
                      [
                        ['curl', 'cURL'],
                        ['python', 'Python (openai)'],
                        ['openwebui', 'Open WebUI / HA'],
                      ] as const
                    ).map(([id, label]) => (
                      <button
                        key={id}
                        type="button"
                        onClick={() => setSnippetTab(id)}
                        className={`px-2.5 py-1 rounded-lg text-xs font-medium ${
                          snippetTab === id
                            ? 'bg-slate-900 dark:bg-white text-white dark:text-slate-900'
                            : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300'
                        }`}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                  <button
                    type="button"
                    onClick={() => copyText('snippet', snippetContent)}
                    className="inline-flex items-center gap-1 text-xs text-indigo-600 dark:text-indigo-400 font-medium"
                  >
                    {copiedId === 'snippet' ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                    {copiedId === 'snippet' ? tr('Đã chép', 'Copied') : 'Copy'}
                  </button>
                </div>
                <pre className="p-3.5 rounded-xl bg-slate-950 text-slate-100 text-[11px] font-mono overflow-x-auto leading-relaxed">
                  {snippetContent}
                </pre>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ── SUBTAB 4: WHISPER ASR & BGM LIBRARY ── */}
      {subTab === 'asr_bgm' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          {/* Whisper ASR Settings */}
          <div className="lg:col-span-6 bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-5 space-y-4">
            <div className="flex items-center justify-between">
              <div>
                <h3 className="text-base font-semibold text-slate-900 dark:text-white flex items-center gap-2">
                  <Mic className="w-4 h-4 text-indigo-500" />
                  {tr('Cấu hình Auto-Transcribe (Whisper)', 'Auto-Transcribe (Whisper) Config')}
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  {tr(
                    'Dùng để tự động tạo phụ đề SRT từ Video và tự điền lời thoại trong Bàn cắt Fine-tune.',
                    'Powers 1-click Auto-SRT in Video Dubbing and Auto-Transcribe in the Fine-tune Pro Slicer.'
                  )}
                </p>
              </div>
              {asrCfg?.configured && (
                <span className="text-[11px] px-2.5 py-1 rounded-full bg-emerald-50 dark:bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 font-semibold">
                  {tr('Sẵn sàng', 'Configured')}
                </span>
              )}
            </div>

            <form onSubmit={handleSaveAsr} className="space-y-3">
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => setAsrProvider('api')}
                  className={`flex-1 py-2 rounded-xl text-xs font-semibold border transition ${
                    asrProvider === 'api'
                      ? 'bg-indigo-50 dark:bg-indigo-500/15 border-indigo-400 text-indigo-700 dark:text-indigo-300'
                      : 'border-slate-200 dark:border-slate-700 text-slate-500'
                  }`}
                >
                  OpenAI / Groq / Local Whisper API
                </button>
                <button
                  type="button"
                  onClick={() => setAsrProvider('local')}
                  disabled={!asrCfg?.local_available}
                  className={`flex-1 py-2 rounded-xl text-xs font-semibold border transition disabled:opacity-45 ${
                    asrProvider === 'local'
                      ? 'bg-indigo-50 dark:bg-indigo-500/15 border-indigo-400 text-indigo-700 dark:text-indigo-300'
                      : 'border-slate-200 dark:border-slate-700 text-slate-500'
                  }`}
                >
                  Local faster-whisper {asrCfg?.local_available ? '✓' : tr('(chưa cài)', '(not installed)')}
                </button>
              </div>

              {asrProvider === 'api' ? (
                <>
                  <div className="flex flex-wrap gap-1.5 text-[11px]">
                    <button
                      type="button"
                      onClick={() => {
                        setAsrBaseUrl('https://api.groq.com/openai/v1');
                        setAsrModel('whisper-large-v3-turbo');
                      }}
                      className="px-2 py-1 rounded-lg bg-slate-100 dark:bg-slate-800 hover:bg-slate-200"
                    >
                      Groq (Fast & Free tier)
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setAsrBaseUrl('https://api.openai.com/v1');
                        setAsrModel('whisper-1');
                      }}
                      className="px-2 py-1 rounded-lg bg-slate-100 dark:bg-slate-800 hover:bg-slate-200"
                    >
                      OpenAI Whisper
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setAsrBaseUrl('http://localhost:8000/v1');
                        setAsrModel('Systran/faster-whisper-medium');
                      }}
                      className="px-2 py-1 rounded-lg bg-slate-100 dark:bg-slate-800 hover:bg-slate-200"
                    >
                      Local Speaches / Whisper Server
                    </button>
                  </div>
                  <div className="space-y-2">
                    <label className="block text-xs font-medium text-slate-600 dark:text-slate-300">
                      Base URL
                      <input
                        value={asrBaseUrl}
                        onChange={(e) => setAsrBaseUrl(e.target.value)}
                        className="mt-1 w-full px-3 py-2 text-xs font-mono rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950"
                      />
                    </label>
                    <label className="block text-xs font-medium text-slate-600 dark:text-slate-300">
                      API Key {asrCfg?.has_api_key ? `(${asrCfg.api_key_masked})` : ''}
                      <input
                        type="password"
                        value={asrApiKey}
                        onChange={(e) => setAsrApiKey(e.target.value)}
                        placeholder={
                          asrCfg?.has_api_key
                            ? tr('Để trống nếu giữ nguyên key cũ', 'Leave blank to keep saved key')
                            : 'gsk_... / sk-...'
                        }
                        className="mt-1 w-full px-3 py-2 text-xs font-mono rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950"
                      />
                    </label>
                    <div className="grid grid-cols-2 gap-2">
                      <label className="block text-xs font-medium text-slate-600 dark:text-slate-300">
                        Model
                        <input
                          value={asrModel}
                          onChange={(e) => setAsrModel(e.target.value)}
                          className="mt-1 w-full px-3 py-2 text-xs font-mono rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950"
                        />
                      </label>
                      <label className="block text-xs font-medium text-slate-600 dark:text-slate-300">
                        {tr('Ngôn ngữ', 'Language')}
                        <select
                          value={asrLang}
                          onChange={(e) => setAsrLang(e.target.value)}
                          className="mt-1 w-full px-3 py-2 text-xs rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950"
                        >
                          <option value="vi">Tiếng Việt (vi)</option>
                          <option value="en">English (en)</option>
                          <option value="auto">{tr('Tự động phát hiện', 'Auto detect')}</option>
                        </select>
                      </label>
                    </div>
                  </div>
                </>
              ) : (
                <div className="grid grid-cols-2 gap-2">
                  <label className="block text-xs font-medium text-slate-600 dark:text-slate-300">
                    Local Model
                    <select
                      value={asrLocalModel}
                      onChange={(e) => setAsrLocalModel(e.target.value)}
                      className="mt-1 w-full px-3 py-2 text-xs rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950"
                    >
                      <option value="tiny">tiny</option>
                      <option value="base">base</option>
                      <option value="small">small</option>
                      <option value="medium">medium</option>
                      <option value="large-v3">large-v3</option>
                    </select>
                  </label>
                  <label className="block text-xs font-medium text-slate-600 dark:text-slate-300">
                    {tr('Ngôn ngữ', 'Language')}
                    <select
                      value={asrLang}
                      onChange={(e) => setAsrLang(e.target.value)}
                      className="mt-1 w-full px-3 py-2 text-xs rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950"
                    >
                      <option value="vi">Tiếng Việt (vi)</option>
                      <option value="en">English (en)</option>
                      <option value="auto">{tr('Tự động', 'Auto')}</option>
                    </select>
                  </label>
                </div>
              )}

              <div className="flex flex-wrap items-center gap-2 pt-1">
                <button
                  type="submit"
                  disabled={asrSaving}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-semibold"
                >
                  {asrSaving && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  {tr('Lưu cấu hình Whisper', 'Save Whisper Config')}
                </button>
                <input
                  ref={asrFileRef}
                  type="file"
                  accept="audio/*,video/*"
                  className="hidden"
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (f) handleTestAsrFile(f);
                    e.target.value = '';
                  }}
                />
                <button
                  type="button"
                  disabled={asrTesting}
                  onClick={() => asrFileRef.current?.click()}
                  className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-xs font-medium"
                >
                  {asrTesting ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Upload className="w-3.5 h-3.5" />}
                  {tr('Thử nhận dạng 1 file', 'Test on Audio/Video')}
                </button>
              </div>
            </form>

            {asrTestResult && (
              <pre className="p-3 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-xs whitespace-pre-wrap max-h-40 overflow-y-auto">
                {asrTestResult}
              </pre>
            )}
          </div>

          {/* BGM Library */}
          <div className="lg:col-span-6 bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-5 space-y-4">
            <div className="flex items-center justify-between">
              <div>
                <h3 className="text-base font-semibold text-slate-900 dark:text-white flex items-center gap-2">
                  <Music className="w-4 h-4 text-purple-500" />
                  {tr('Thư viện Nhạc nền (BGM Auto-Ducking)', 'Background Music (BGM) Library')}
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  {tr(
                    'Tải nhạc nền 1 lần, dùng lại cho Podcast, Truyện đọc và Lồng tiếng với hiệu ứng tự hạ nhạc khi có lời nói.',
                    'Upload once and reuse across Podcasts, Audiobooks, and Video Dubbing with FFmpeg sidechain auto-ducking.'
                  )}
                </p>
              </div>
              <input
                ref={bgmFileRef}
                type="file"
                accept=".mp3,.wav,.m4a,.ogg,.flac,.aac"
                className="hidden"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) handleUploadBgm(f);
                  e.target.value = '';
                }}
              />
              <button
                type="button"
                disabled={bgmUploading}
                onClick={() => bgmFileRef.current?.click()}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-purple-600 hover:bg-purple-700 text-white text-xs font-semibold"
              >
                {bgmUploading ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Upload className="w-3.5 h-3.5" />}
                {tr('Tải BGM', 'Upload BGM')}
              </button>
            </div>

            <div className="space-y-2 max-h-[360px] overflow-y-auto">
              {bgmList.length === 0 ? (
                <div className="p-8 text-center rounded-xl border border-dashed border-slate-200 dark:border-slate-800 text-xs text-slate-400">
                  {tr(
                    'Chưa có bản nhạc nền nào. Hãy tải lên file .mp3 / .wav để dùng cho Auto-Ducking.',
                    'No BGM tracks uploaded yet. Upload an .mp3 or .wav track to enable Auto-Ducking.'
                  )}
                </div>
              ) : (
                bgmList.map((b) => (
                  <div
                    key={b.id}
                    className="flex items-center justify-between gap-3 px-3.5 py-2.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60"
                  >
                    <div className="min-w-0">
                      <div className="text-sm font-medium truncate">{b.name}</div>
                      <div className="text-[11px] text-slate-400">
                        {formatDuration(b.duration)} · {formatBytes(b.size_bytes)}
                      </div>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() =>
                          onPlayTrack({
                            id: `bgm_${b.id}`,
                            title: `BGM · ${b.name}`,
                            url: b.url,
                            format: 'mp3',
                            duration: b.duration,
                            autoPlay: true,
                          })
                        }
                        className="p-1.5 rounded-lg bg-purple-50 dark:bg-purple-500/15 text-purple-600 dark:text-purple-300 hover:bg-purple-100"
                      >
                        <Play className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDeleteBgm(b.id)}
                        className="p-1.5 rounded-lg text-slate-400 hover:text-rose-600"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

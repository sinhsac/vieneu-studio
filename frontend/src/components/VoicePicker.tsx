import React, { useMemo, useState } from 'react';
import { Loader2, Play, Search, Sparkles, Star } from 'lucide-react';
import { Voice } from '../types';
import { useI18n } from '../lib/i18n';

interface VoicePickerProps {
  voices: Voice[];
  selectedVoice: string;
  onSelect: (voiceId: string) => void;
  onPreview?: (voice: Voice) => Promise<void> | void;
  compact?: boolean;
  maxHeight?: string;
}

type FilterKey = 'all' | 'featured' | 'user' | 'male' | 'female' | 'bac' | 'nam';

export const VoicePicker: React.FC<VoicePickerProps> = ({
  voices,
  selectedVoice,
  onSelect,
  onPreview,
  compact = false,
  maxHeight = '320px',
}) => {
  const { tr } = useI18n();
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<FilterKey>('all');
  const [previewingId, setPreviewingId] = useState<string | null>(null);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return voices.filter((v) => {
      if (filter === 'featured' && v.featured === null) return false;
      if (filter === 'user' && !v.is_user) return false;
      if (filter === 'male' && v.gender !== 'male') return false;
      if (filter === 'female' && v.gender !== 'female') return false;
      if (filter === 'bac' && v.region !== 'Bắc') return false;
      if (filter === 'nam' && v.region !== 'Nam') return false;
      if (q) {
        const hay = `${v.name} ${v.description} ${v.region} ${v.aliases.join(' ')}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [voices, query, filter]);

  const userCount = useMemo(() => voices.filter((v) => v.is_user).length, [voices]);

  const handlePreview = async (e: React.MouseEvent, v: Voice) => {
    e.stopPropagation();
    if (!onPreview || previewingId) return;
    setPreviewingId(v.id);
    try {
      await onPreview(v);
    } finally {
      setPreviewingId(null);
    }
  };

  const filters: { key: FilterKey; label: string }[] = [
    { key: 'all', label: `${tr('Tất cả', 'All')} (${voices.length})` },
    { key: 'featured', label: tr('⭐ Nổi bật', '⭐ Featured') },
    ...(userCount > 0 ? [{ key: 'user' as FilterKey, label: `${tr('Của tôi', 'My Voices')} (${userCount})` }] : []),
    { key: 'male', label: tr('Nam', 'Male') },
    { key: 'female', label: tr('Nữ', 'Female') },
    { key: 'bac', label: tr('Miền Bắc', 'North') },
    { key: 'nam', label: tr('Miền Nam', 'South') },
  ];

  return (
    <div className="flex flex-col gap-2.5">
      {/* Search box */}
      <div className="relative">
        <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
        <input
          type="text"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder={tr('Tìm giọng đọc (VD: Hải Đăng, Trúc Ly, tin tức...)', 'Search voices (e.g. Hải Đăng, Trúc Ly, news...)')}
          className="w-full pl-9 pr-3 py-2 text-sm rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/70 focus:outline-none focus:ring-2 focus:ring-indigo-500/40 focus:border-indigo-500 transition"
        />
      </div>

      {/* Filter pills */}
      <div className="flex flex-wrap gap-1.5">
        {filters.map((f) => (
          <button
            key={f.key}
            type="button"
            onClick={() => setFilter(f.key)}
            className={`px-2.5 py-1 rounded-lg text-xs font-medium transition ${
              filter === f.key
                ? 'bg-indigo-600 text-white shadow-xs'
                : 'bg-slate-100 text-slate-600 hover:bg-slate-200 dark:bg-slate-800/80 dark:text-slate-300 dark:hover:bg-slate-800'
            }`}
          >
            {f.label}
          </button>
        ))}
      </div>

      {/* Voice list */}
      <div
        className="overflow-y-auto pr-1 space-y-1.5"
        style={{ maxHeight }}
      >
        {filtered.length === 0 ? (
          <div className="text-center py-8 text-xs text-slate-400">
            {tr('Không tìm thấy giọng đọc phù hợp.', 'No matching voices found.')}
          </div>
        ) : (
          filtered.map((v) => {
            const active = v.id === selectedVoice;
            return (
              <div
                key={v.id}
                onClick={() => onSelect(v.id)}
                className={`group flex items-center gap-2.5 px-3 ${
                  compact ? 'py-2' : 'py-2.5'
                } rounded-xl border cursor-pointer transition ${
                  active
                    ? 'border-indigo-500 bg-indigo-50/80 dark:bg-indigo-500/15 dark:border-indigo-400/70 shadow-xs'
                    : 'border-slate-200/70 dark:border-slate-800/80 bg-white dark:bg-slate-900/40 hover:border-slate-300 dark:hover:border-slate-700'
                }`}
              >
                {/* Avatar circle */}
                <div
                  className={`w-8 h-8 rounded-full flex items-center justify-center text-xs font-bold shrink-0 ${
                    v.is_user
                      ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-500/20 dark:text-emerald-300'
                      : v.gender === 'female'
                        ? 'bg-rose-100 text-rose-700 dark:bg-rose-500/20 dark:text-rose-300'
                        : 'bg-indigo-100 text-indigo-700 dark:bg-indigo-500/20 dark:text-indigo-300'
                  }`}
                >
                  {v.is_user ? <Sparkles className="w-3.5 h-3.5" /> : v.name.slice(0, 1).toUpperCase()}
                </div>

                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-1.5">
                    <span className="text-sm font-semibold text-slate-900 dark:text-slate-100 truncate">
                      {v.name}
                    </span>
                    {v.featured !== null && (
                      <Star className="w-3.5 h-3.5 text-amber-500 fill-amber-400 shrink-0" />
                    )}
                    {v.is_user && (
                      <span className="text-[10px] font-medium px-1.5 py-0.5 rounded bg-emerald-100 text-emerald-700 dark:bg-emerald-500/20 dark:text-emerald-300 shrink-0">
                        {tr('Của tôi', 'Custom')}
                      </span>
                    )}
                  </div>
                  <div className="text-xs text-slate-500 dark:text-slate-400 truncate">
                    {v.description || `${v.gender === 'female' ? tr('Nữ', 'Female') : tr('Nam', 'Male')} · ${v.region}`}
                  </div>
                </div>

                {onPreview && (
                  <button
                    type="button"
                    onClick={(e) => handlePreview(e, v)}
                    disabled={previewingId !== null}
                    title={tr('Nghe thử giọng này', 'Preview voice')}
                    className={`p-1.5 rounded-lg transition shrink-0 ${
                      active
                        ? 'bg-indigo-600/15 text-indigo-700 hover:bg-indigo-600 hover:text-white dark:bg-indigo-400/20 dark:text-indigo-200'
                        : 'text-slate-400 hover:text-indigo-600 hover:bg-indigo-50 dark:hover:bg-slate-800 dark:hover:text-indigo-300'
                    }`}
                  >
                    {previewingId === v.id ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Play className="w-3.5 h-3.5 fill-current" />
                    )}
                  </button>
                )}
              </div>
            );
          })
        )}
      </div>
    </div>
  );
};

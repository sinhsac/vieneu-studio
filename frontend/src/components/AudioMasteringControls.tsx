import React, { useEffect, useRef, useState } from 'react';
import { Loader2, Music, Sliders, Upload, Volume2 } from 'lucide-react';
import { BgmTrack } from '../types';
import { apiJson, formatDuration } from '../lib/api';
import { useI18n } from '../lib/i18n';

interface AudioMasteringControlsProps {
  mastering: string;
  onMasteringChange: (val: string) => void;
  bgmId: string;
  onBgmIdChange: (val: string) => void;
  bgmVolume: number;
  onBgmVolumeChange: (val: number) => void;
  bgmDucking?: boolean;
  onBgmDuckingChange?: (val: boolean) => void;
  showBgm?: boolean;
  compact?: boolean;
  notify?: (msg: string, type?: 'info' | 'success' | 'error') => void;
}

export const AudioMasteringControls: React.FC<AudioMasteringControlsProps> = ({
  mastering,
  onMasteringChange,
  bgmId,
  onBgmIdChange,
  bgmVolume,
  onBgmVolumeChange,
  bgmDucking = true,
  onBgmDuckingChange,
  showBgm = true,
  compact = false,
  notify,
}) => {
  const { tr } = useI18n();
  const [bgmList, setBgmList] = useState<BgmTrack[]>([]);
  const [uploading, setUploading] = useState(false);
  const fileRef = useRef<HTMLInputElement | null>(null);

  const loadBgm = async () => {
    try {
      const res = await apiJson<{ items: BgmTrack[] }>('/api/bgm');
      setBgmList(res.items || []);
    } catch {}
  };

  useEffect(() => {
    if (showBgm) loadBgm();
  }, [showBgm]);

  const handleUploadBgm = async (file: File) => {
    setUploading(true);
    try {
      const fd = new FormData();
      fd.append('file', file);
      const res = await apiJson<{ item: BgmTrack; items: BgmTrack[] }>('/api/bgm', {
        method: 'POST',
        body: fd,
      });
      setBgmList(res.items || []);
      onBgmIdChange(res.item.id);
      notify?.(tr(`Đã tải nhạc nền "${res.item.name}"`, `Uploaded BGM "${res.item.name}"`), 'success');
    } catch (err: any) {
      notify?.(err.message || tr('Lỗi tải nhạc nền', 'Failed to upload BGM'), 'error');
    } finally {
      setUploading(false);
    }
  };

  return (
    <div
      className={`rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/40 ${
        compact ? 'p-3 space-y-2.5' : 'p-4 space-y-3'
      }`}
    >
      <div className="flex flex-wrap items-center gap-3">
        <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-700 dark:text-slate-200">
          <Sliders className="w-3.5 h-3.5 text-indigo-500" />
          <span>{tr('Mastering', 'Mastering')}</span>
        </div>
        <select
          value={mastering}
          onChange={(e) => onMasteringChange(e.target.value)}
          className="text-xs px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-100"
        >
          <option value="none">{tr('Gốc (Tắt)', 'Original (Off)')}</option>
          <option value="podcast">{tr('Podcast (-16 LUFS · Ấm & Rõ)', 'Podcast (-16 LUFS · Warm & Clear)')}</option>
          <option value="youtube">{tr('YouTube (-14 LUFS · Nổi bật)', 'YouTube (-14 LUFS · Punchy)')}</option>
          <option value="broadcast">{tr('Phát thanh (-16 LUFS · Đều giọng)', 'Broadcast (-16 LUFS · Even Level)')}</option>
        </select>

        {showBgm && (
          <>
            <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-700 dark:text-slate-200 ml-1">
              <Music className="w-3.5 h-3.5 text-purple-500" />
              <span>{tr('Nhạc nền (BGM)', 'BGM')}</span>
            </div>
            <select
              value={bgmId}
              onChange={(e) => onBgmIdChange(e.target.value)}
              className="text-xs px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-100 max-w-[200px]"
            >
              <option value="">{tr('Không dùng nhạc nền', 'No BGM')}</option>
              {bgmList.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name} ({formatDuration(b.duration)})
                </option>
              ))}
            </select>
            <input
              ref={fileRef}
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
              disabled={uploading}
              onClick={() => fileRef.current?.click()}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-medium bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700 transition"
            >
              {uploading ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Upload className="w-3.5 h-3.5" />}
              {tr('Tải nhạc', 'Upload BGM')}
            </button>
          </>
        )}
      </div>

      {showBgm && bgmId && (
        <div className="flex flex-wrap items-center gap-4 pt-1 border-t border-slate-200/70 dark:border-slate-800">
          <label className="flex items-center gap-2 text-xs text-slate-600 dark:text-slate-300">
            <Volume2 className="w-3.5 h-3.5 text-purple-500" />
            <span>
              {tr('Âm lượng BGM:', 'BGM volume:')} <b>{Math.round(bgmVolume * 100)}%</b>
            </span>
            <input
              type="range"
              min={0.04}
              max={0.6}
              step={0.02}
              value={bgmVolume}
              onChange={(e) => onBgmVolumeChange(parseFloat(e.target.value))}
              className="w-28 accent-purple-600"
            />
          </label>
          {onBgmDuckingChange && (
            <label className="inline-flex items-center gap-1.5 text-xs text-slate-700 dark:text-slate-200 cursor-pointer">
              <input
                type="checkbox"
                checked={bgmDucking}
                onChange={(e) => onBgmDuckingChange(e.target.checked)}
                className="rounded accent-purple-600"
              />
              <span>
                {tr('Auto-Ducking (tự hạ nhạc khi có lời nói)', 'Auto-Ducking (lower BGM while speaking)')}
              </span>
            </label>
          )}
        </div>
      )}
    </div>
  );
};

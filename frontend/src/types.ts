export interface EngineProfile {
  id: string;
  label: string;
  label_en?: string;
  short_label: string;
  mode: string;
  precision: string;
  sample_rate: number;
  description: string;
  description_en?: string;
}

export interface EngineStatus {
  state: 'idle' | 'loading' | 'ready' | 'error';
  profile_id: string;
  profile: EngineProfile;
  profiles: EngineProfile[];
  backend: string;
  sample_rate: number;
  has_cuda: boolean;
  hardware: string;
  has_ffmpeg: boolean;
  load_elapsed: number | null;
  error: string | null;
  busy: boolean;
}

export interface Voice {
  id: string;
  name: string;
  description: string;
  gender: string;
  region: string;
  featured: number | null;
  is_user: boolean;
  aliases: string[];
}

export interface HistoryItem {
  id: string;
  kind: 'tts' | 'dialogue' | 'audiobook' | 'srt' | 'video_dub';
  title: string;
  voice: string;
  text_preview: string;
  duration: number;
  sample_rate: number;
  format: string;
  media_type: 'audio' | 'video' | 'zip';
  filename: string;
  size_bytes: number;
  created_at: number;
  peaks: number[];
  url: string;
  extra?: Record<string, any>;
}

export interface ActiveTrack {
  id: string;
  title: string;
  subtitle?: string;
  url: string;
  format?: string;
  duration?: number;
  peaks?: number[];
  autoPlay?: boolean;
}

export interface AudiobookChapter {
  id: string;
  title: string;
  text: string;
}

export interface RenderedChapter {
  index: number;
  title: string;
  filename: string;
  url: string;
  duration: number;
  size_bytes: number;
  char_count: number;
  peaks: number[];
}

export interface SrtCue {
  index: number;
  start_ms: number;
  end_ms: number;
  duration_ms: number;
  text: string;
}

export interface AudioMetrics {
  duration: number;
  sample_rate: number;
  channels: number;
  peak_db: number;
  rms_db: number;
  snr_db: number;
  silence_ratio: number;
  clipping: boolean;
  status: 'pass' | 'warn' | 'fail';
  issues: string[];
  size_bytes?: number;
}

export interface DatasetStats {
  clip_count: number;
  ready_count: number;
  warn_count: number;
  fail_count: number;
  missing_text_count: number;
  total_duration: number;
  ready_duration: number;
  progress_10m_pct: number;
}

export interface DatasetSummary {
  id: string;
  name: string;
  speaker_name: string;
  description: string;
  created_at: number;
  updated_at: number;
  stats: DatasetStats;
}

export interface DatasetClip {
  id: string;
  file_name: string;
  orig_name: string;
  text: string;
  denoised: boolean;
  trimmed: boolean;
  created_at: number;
  updated_at?: number;
  metrics: AudioMetrics;
  peaks: number[];
  phoneme_ok: boolean;
  phonemes_preview: string;
  url: string;
}

export interface SourceSegment {
  id: string;
  start: number;
  end: number;
  text: string;
  exported_clip_id?: string | null;
}

export interface DatasetSource {
  id: string;
  file_name: string;
  orig_name: string;
  duration: number;
  sample_rate: number;
  metrics: AudioMetrics;
  peaks: number[];
  segments: SourceSegment[];
  created_at: number;
  url: string;
}

export interface DatasetDetail extends DatasetSummary {
  clips: DatasetClip[];
  sources?: DatasetSource[];
}

export interface TeleprompterPack {
  id: string;
  name: string;
  description: string;
  prompts: string[];
}

export type WorkspaceTab =
  | 'tts'
  | 'dialogue'
  | 'audiobook'
  | 'dubbing'
  | 'voicelab'
  | 'dataset'
  | 'history';

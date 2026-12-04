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
  kind: 'tts' | 'dialogue' | 'audiobook' | 'srt' | 'video_dub' | 'batch';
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

export interface LexiconRule {
  id: string;
  pattern: string;
  replacement: string;
  is_regex: boolean;
  case_sensitive: boolean;
  whole_word: boolean;
  enabled: boolean;
  note: string;
}

export interface BgmTrack {
  id: string;
  name: string;
  orig_name: string;
  filename: string;
  url: string;
  duration: number;
  size_bytes: number;
  created_at: number;
}

export interface MasteringPreset {
  id: string;
  label_vi: string;
  label_en: string;
}

export interface ApiKeyInfo {
  id: string;
  name: string;
  prefix: string;
  enabled: boolean;
  created_at: number;
  last_used_at: number | null;
  request_count: number;
  chars_total: number;
}

export interface ApiUsageLog {
  id: string;
  ts: number;
  endpoint: string;
  caller: string;
  voice: string;
  chars: number;
  latency_ms: number;
  format: string;
  stream: boolean;
  status: number;
}

export interface AsrConfig {
  provider: 'api' | 'local';
  base_url: string;
  has_api_key: boolean;
  api_key_masked: string;
  model: string;
  language: string;
  local_model: string;
  local_available: boolean;
  configured: boolean;
}

export interface BatchRow {
  index: number;
  filename: string;
  voice: string;
  text: string;
  temperature?: number;
}

export type WorkspaceTab =
  | 'tts'
  | 'dialogue'
  | 'audiobook'
  | 'dubbing'
  | 'voicelab'
  | 'dataset'
  | 'tools'
  | 'history';

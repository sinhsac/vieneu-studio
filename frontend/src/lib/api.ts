function isEn(): boolean {
  try {
    if (typeof document !== 'undefined' && document.documentElement.lang === 'en') return true;
    if (typeof localStorage !== 'undefined' && localStorage.getItem('vieneu_studio_lang') === 'en') return true;
  } catch {}
  return false;
}

export async function apiJson<T = any>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(path, {
    headers: {
      ...(init?.body instanceof FormData ? {} : { 'Content-Type': 'application/json' }),
      ...(init?.headers || {}),
    },
    ...init,
  });
  if (!res.ok) {
    let msg = isEn() ? `Server error (${res.status})` : `Lỗi máy chủ (${res.status})`;
    try {
      const err = await res.json();
      msg = err.detail || err.message || msg;
    } catch {
      const txt = await res.text();
      if (txt) msg = txt;
    }
    throw new Error(msg);
  }
  return res.json();
}

export interface SSEEvent {
  type: 'started' | 'progress' | 'chapter_done' | 'row_done' | 'audio_chunk' | 'done' | 'cancelled' | 'error';
  job_id?: string;
  percent?: number;
  message?: string;
  result?: any;
  chapter?: any;
  row?: any;
  wav_b64?: string;
  sample_rate?: number;
  ttfb_ms?: number;
  [k: string]: any;
}

export async function streamSSE(
  path: string,
  body: any,
  onEvent: (ev: SSEEvent) => void,
  signal?: AbortSignal
): Promise<any> {
  const res = await fetch(path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    signal,
  });

  if (!res.ok || !res.body) {
    let msg = isEn()
      ? `Failed to start job (${res.status})`
      : `Không thể khởi chạy tác vụ (${res.status})`;
    try {
      const j = await res.json();
      msg = j.detail || msg;
    } catch {}
    throw new Error(msg);
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder('utf-8');
  let buffer = '';
  let finalResult: any = null;

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const parts = buffer.split('\n\n');
    buffer = parts.pop() || '';
    for (const part of parts) {
      const line = part.trim();
      if (!line.startsWith('data:')) continue;
      const jsonStr = line.slice(5).trim();
      if (!jsonStr) continue;
      let ev: SSEEvent;
      try {
        ev = JSON.parse(jsonStr);
      } catch {
        continue;
      }
      onEvent(ev);
      if (ev.type === 'done') {
        finalResult = ev.result;
      } else if (ev.type === 'error') {
        throw new Error(ev.message || (isEn() ? 'Processing error.' : 'Lỗi trong quá trình xử lý.'));
      } else if (ev.type === 'cancelled') {
        throw new Error(ev.message || (isEn() ? 'Cancelled.' : 'Đã dừng.'));
      }
    }
  }
  return finalResult;
}

export function formatDuration(sec: number): string {
  if (!Number.isFinite(sec) || sec < 0) return '0:00';
  const total = Math.floor(sec);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  if (h > 0) return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  return `${m}:${String(s).padStart(2, '0')}`;
}

export function formatMs(ms: number): string {
  const totalSec = Math.max(0, Math.floor(ms / 1000));
  const rem = Math.max(0, Math.floor(ms % 1000));
  const h = Math.floor(totalSec / 3600);
  const m = Math.floor((totalSec % 3600) / 60);
  const s = totalSec % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}.${String(rem).padStart(3, '0')}`;
}

export function formatBytes(bytes: number): string {
  if (!bytes || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function formatTimeAgo(ts: number, lang: 'vi' | 'en' = 'vi'): string {
  const diff = Math.max(0, Math.floor(Date.now() / 1000 - ts));
  if (lang === 'en') {
    if (diff < 60) return 'Just now';
    if (diff < 3600) return `${Math.floor(diff / 60)}m ago`;
    if (diff < 86400) return `${Math.floor(diff / 3600)}h ago`;
    return new Date(ts * 1000).toLocaleDateString('en-US');
  }
  if (diff < 60) return 'Vừa xong';
  if (diff < 3600) return `${Math.floor(diff / 60)} phút trước`;
  if (diff < 86400) return `${Math.floor(diff / 3600)} giờ trước`;
  return new Date(ts * 1000).toLocaleDateString('vi-VN');
}

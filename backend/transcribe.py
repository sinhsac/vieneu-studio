"""Auto-Transcribe service via OpenAI/Groq/Local Whisper-compatible API (or optional local faster-whisper)."""
from __future__ import annotations

import importlib.util
import json
import os
import tempfile
import threading
import urllib.error
import urllib.request
import uuid
from pathlib import Path
from typing import Any, Dict, List, Optional

from backend.audio_ops import convert_to_wav, has_ffmpeg
from backend.history import studio_home


def _has_local_faster_whisper() -> bool:
    try:
        return importlib.util.find_spec("faster_whisper") is not None
    except Exception:
        return False


def _format_srt_ts(sec: float) -> str:
    ms = max(0, int(round(float(sec) * 1000)))
    h = ms // 3600000
    ms %= 3600000
    m = ms // 60000
    ms %= 60000
    s = ms // 1000
    rem = ms % 1000
    return f"{h:02d}:{m:02d}:{s:02d},{rem:03d}"


def segments_to_srt(segments: List[Dict[str, Any]]) -> str:
    lines: List[str] = []
    idx = 1
    for seg in segments:
        txt = str(seg.get("text") or "").strip()
        if not txt:
            continue
        start = float(seg.get("start") or 0.0)
        end = max(start + 0.15, float(seg.get("end") or (start + 1.5)))
        lines.append(f"{idx}\n{_format_srt_ts(start)} --> {_format_srt_ts(end)}\n{txt}\n")
        idx += 1
    return "\n".join(lines).strip()


def _multipart_form_data(fields: Dict[str, str], file_field: str, filename: str, content: bytes, content_type: str):
    boundary = f"----VieNeuBoundary{uuid.uuid4().hex}"
    chunks: List[bytes] = []
    for k, v in fields.items():
        if v is None or v == "":
            continue
        chunks.append(f"--{boundary}\r\n".encode("utf-8"))
        chunks.append(f'Content-Disposition: form-data; name="{k}"\r\n\r\n'.encode("utf-8"))
        chunks.append(f"{v}\r\n".encode("utf-8"))

    chunks.append(f"--{boundary}\r\n".encode("utf-8"))
    chunks.append(
        f'Content-Disposition: form-data; name="{file_field}"; filename="{filename}"\r\n'.encode("utf-8")
    )
    chunks.append(f"Content-Type: {content_type}\r\n\r\n".encode("utf-8"))
    chunks.append(content)
    chunks.append(b"\r\n")
    chunks.append(f"--{boundary}--\r\n".encode("utf-8"))
    body = b"".join(chunks)
    return body, f"multipart/form-data; boundary={boundary}"


class TranscribeService:
    """Zero-bloat ASR client supporting OpenAI/Groq/Local Whisper APIs + optional local faster-whisper."""

    def __init__(self, config_path: Optional[Path] = None) -> None:
        self._lock = threading.RLock()
        self.config_path = config_path or (studio_home() / "asr_config.json")
        self.config_path.parent.mkdir(parents=True, exist_ok=True)
        self._cfg: Dict[str, Any] = {
            "provider": "api",  # api | local
            "base_url": os.environ.get("VIENEU_ASR_BASE_URL", "https://api.groq.com/openai/v1"),
            "api_key": os.environ.get("VIENEU_ASR_API_KEY", ""),
            "model": os.environ.get("VIENEU_ASR_MODEL", "whisper-large-v3-turbo"),
            "language": os.environ.get("VIENEU_ASR_LANGUAGE", "vi"),
            "local_model": "base",
        }
        self._local_whisper = None
        self._local_model_name = ""
        self._load()

    def _load(self) -> None:
        if not self.config_path.is_file():
            return
        try:
            saved = json.loads(self.config_path.read_text(encoding="utf-8"))
            if isinstance(saved, dict):
                self._cfg.update(saved)
        except Exception:
            pass

    def _save(self) -> None:
        tmp = self.config_path.with_suffix(".tmp")
        tmp.write_text(json.dumps(self._cfg, ensure_ascii=False, indent=2), encoding="utf-8")
        tmp.replace(self.config_path)

    def get_public_config(self) -> Dict[str, Any]:
        with self._lock:
            raw_key = str(self._cfg.get("api_key") or os.environ.get("VIENEU_ASR_API_KEY", "")).strip()
            masked = f"{raw_key[:6]}...{raw_key[-4:]}" if len(raw_key) > 12 else ("***" if raw_key else "")
            return {
                "provider": self._cfg.get("provider", "api"),
                "base_url": self._cfg.get("base_url", "https://api.groq.com/openai/v1"),
                "has_api_key": bool(raw_key),
                "api_key_masked": masked,
                "model": self._cfg.get("model", "whisper-large-v3-turbo"),
                "language": self._cfg.get("language", "vi"),
                "local_model": self._cfg.get("local_model", "base"),
                "local_available": _has_local_faster_whisper(),
                "configured": bool(raw_key) or (
                    self._cfg.get("provider") == "local" and _has_local_faster_whisper()
                ) or ("localhost" in str(self._cfg.get("base_url", "")) or "127.0.0.1" in str(self._cfg.get("base_url", ""))),
            }

    def update_config(self, patch: Dict[str, Any]) -> Dict[str, Any]:
        with self._lock:
            for k in ("provider", "base_url", "model", "language", "local_model"):
                if k in patch and patch[k] is not None:
                    self._cfg[k] = str(patch[k]).strip()
            if "api_key" in patch and patch["api_key"] is not None:
                val = str(patch["api_key"]).strip()
                # Allow clearing with explicit empty string or updating with new non-masked value
                if val == "" or ("..." not in val and val != "***"):
                    self._cfg["api_key"] = val
            self._save()
        return self.get_public_config()

    def _effective_cfg(self, overrides: Optional[Dict[str, Any]] = None) -> Dict[str, Any]:
        with self._lock:
            cfg = dict(self._cfg)
        if not cfg.get("api_key"):
            cfg["api_key"] = os.environ.get("VIENEU_ASR_API_KEY", "")
        if overrides:
            for k, v in overrides.items():
                if v is not None and str(v).strip() != "":
                    cfg[k] = str(v).strip()
        return cfg

    def _prepare_upload_audio(self, src_path: Path, tmp_dir: Path) -> Path:
        """Convert to 16 kHz mono MP3 (or WAV) to stay compact under API upload limits."""
        import subprocess
        if has_ffmpeg():
            mp3_out = tmp_dir / "asr_input.mp3"
            cmd = [
                "ffmpeg", "-y", "-hide_banner", "-loglevel", "error",
                "-i", str(src_path), "-vn", "-ac", "1", "-ar", "16000",
                "-c:a", "libmp3lame", "-b:a", "48k", str(mp3_out),
            ]
            res = subprocess.run(cmd, capture_output=True, text=True)
            if res.returncode == 0 and mp3_out.is_file() and mp3_out.stat().st_size > 100:
                return mp3_out
        wav_out = tmp_dir / "asr_input.wav"
        convert_to_wav(src_path, wav_out, sample_rate=16000, mono=True)
        return wav_out

    def _transcribe_local(self, audio_path: Path, cfg: Dict[str, Any]) -> Dict[str, Any]:
        if not _has_local_faster_whisper():
            raise RuntimeError("Local faster-whisper is not installed. Use an OpenAI/Groq/Local Whisper API endpoint, or install faster-whisper.")
        from faster_whisper import WhisperModel  # type: ignore

        model_name = cfg.get("local_model") or "base"
        with self._lock:
            if self._local_whisper is None or self._local_model_name != model_name:
                self._local_whisper = WhisperModel(model_name, device="auto", compute_type="int8")
                self._local_model_name = model_name
            model = self._local_whisper

        lang = cfg.get("language") or None
        if lang == "auto":
            lang = None
        segs_iter, info = model.transcribe(str(audio_path), language=lang, vad_filter=True)
        segments: List[Dict[str, Any]] = []
        texts: List[str] = []
        for s in segs_iter:
            txt = (s.text or "").strip()
            if txt:
                segments.append({"start": round(float(s.start), 3), "end": round(float(s.end), 3), "text": txt})
                texts.append(txt)
        return {
            "text": " ".join(texts).strip(),
            "language": getattr(info, "language", lang or ""),
            "segments": segments,
            "srt_text": segments_to_srt(segments),
        }

    def transcribe_file(
        self,
        src_path: str | Path,
        *,
        overrides: Optional[Dict[str, Any]] = None,
        prompt: str = "",
    ) -> Dict[str, Any]:
        """Transcribe an audio or video file and return {text, segments, srt_text, language}."""
        src = Path(src_path)
        if not src.is_file():
            raise FileNotFoundError(f"Audio/video file not found: {src}")

        cfg = self._effective_cfg(overrides)
        if cfg.get("provider") == "local":
            with tempfile.TemporaryDirectory() as td:
                prepared = self._prepare_upload_audio(src, Path(td))
                return self._transcribe_local(prepared, cfg)

        base_url = str(cfg.get("base_url") or "").rstrip("/")
        if not base_url:
            raise ValueError("Whisper API Base URL is not configured. Set it in Studio Tools → Whisper ASR.")
        api_key = str(cfg.get("api_key") or "").strip()
        is_local_url = ("localhost" in base_url) or ("127.0.0.1" in base_url) or ("0.0.0.0" in base_url)
        if not api_key and not is_local_url:
            raise ValueError("Whisper API Key is missing. Configure your Groq / OpenAI / Local Whisper endpoint in Studio Tools → Whisper ASR.")

        endpoint = base_url if base_url.endswith("/audio/transcriptions") else f"{base_url}/audio/transcriptions"
        model = str(cfg.get("model") or "whisper-large-v3-turbo")
        language = str(cfg.get("language") or "").strip()
        if language.lower() == "auto":
            language = ""

        with tempfile.TemporaryDirectory() as td:
            prepared = self._prepare_upload_audio(src, Path(td))
            mime = "audio/mpeg" if prepared.suffix == ".mp3" else "audio/wav"
            fields = {
                "model": model,
                "response_format": "verbose_json",
            }
            if language:
                fields["language"] = language
            if prompt:
                fields["prompt"] = prompt
            body, ctype = _multipart_form_data(fields, "file", prepared.name, prepared.read_bytes(), mime)

        headers = {"Content-Type": ctype, "User-Agent": "VieNeu-Studio/1.1"}
        if api_key:
            headers["Authorization"] = f"Bearer {api_key}"

        req = urllib.request.Request(endpoint, data=body, headers=headers, method="POST")
        try:
            with urllib.request.urlopen(req, timeout=180) as resp:
                raw = resp.read().decode("utf-8", errors="replace")
        except urllib.error.HTTPError as e:
            err_body = e.read().decode("utf-8", errors="replace")[:400]
            raise RuntimeError(f"Whisper API HTTP {e.code}: {err_body}")
        except Exception as e:
            raise RuntimeError(f"Whisper API request failed: {e}")

        data = json.loads(raw)
        raw_segs = data.get("segments") or []
        segments: List[Dict[str, Any]] = []
        for s in raw_segs:
            txt = str(s.get("text") or "").strip()
            if txt:
                segments.append({
                    "start": round(float(s.get("start") or 0.0), 3),
                    "end": round(float(s.get("end") or 0.0), 3),
                    "text": txt,
                })
        full_text = str(data.get("text") or "").strip()
        if not segments and full_text:
            segments = [{"start": 0.0, "end": 5.0, "text": full_text}]
        return {
            "text": full_text,
            "language": str(data.get("language") or language),
            "segments": segments,
            "srt_text": segments_to_srt(segments),
        }

    def map_transcription_to_segments(
        self,
        asr_segments: List[Dict[str, Any]],
        target_segments: List[Dict[str, Any]],
    ) -> List[Dict[str, Any]]:
        """Map Whisper timestamped segments onto Pro Audio Slicer segments by overlap."""
        out: List[Dict[str, Any]] = []
        for seg in target_segments:
            st = float(seg.get("start", 0.0))
            en = float(seg.get("end", 0.0))
            matched: List[str] = []
            for a in asr_segments:
                a_st = float(a.get("start", 0.0))
                a_en = float(a.get("end", 0.0))
                mid = (a_st + a_en) / 2.0
                overlap = min(en, a_en) - max(st, a_st)
                if (st <= mid <= en) or (overlap > 0.25 * max(0.2, a_en - a_st)):
                    matched.append(str(a.get("text") or "").strip())
            new_seg = dict(seg)
            if matched and not str(new_seg.get("text") or "").strip():
                new_seg["text"] = " ".join(matched).strip()
            out.append(new_seg)
        return out

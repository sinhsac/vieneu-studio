"""Thread-safe VieNeu-TTS engine lifecycle, voice registry, and progress synthesis."""
from __future__ import annotations

import hashlib
import importlib.util
import json
import logging
import os
import tempfile
import threading
import time
from pathlib import Path
from typing import Any, Callable, Dict, Iterator, List, Optional, Tuple

import numpy as np
import soundfile as sf

from backend import user_voices
from backend.audio_ops import convert_to_wav, has_ffmpeg
from backend.history import studio_home

logger = logging.getLogger("Vieneu.Studio")

PROJECT_ROOT = Path(__file__).resolve().parents[1]


def _resolve_vieneu_assets_dir() -> Optional[Path]:
    """Locate the `assets/` directory inside the installed `vieneu` Python package."""
    try:
        spec = importlib.util.find_spec("vieneu")
        if spec and spec.submodule_search_locations:
            candidate = Path(list(spec.submodule_search_locations)[0]) / "assets"
            if candidate.is_dir():
                return candidate
    except Exception:
        pass
    return None

ENGINE_PROFILES: Dict[str, Dict[str, Any]] = {
    "v3turbo_fp32": {
        "id": "v3turbo_fp32",
        "label": "v3 Turbo · Chất lượng cao (FP32)",
        "label_en": "v3 Turbo · High Quality (FP32)",
        "short_label": "v3 Turbo FP32",
        "mode": "v3turbo",
        "precision": "fp32",
        "sample_rate": 48000,
        "description": "48 kHz · Chất lượng giọng tự nhiên nhất, hỗ trợ song ngữ, cảm xúc & clone giọng.",
        "description_en": "48 kHz · Most natural speech quality with bilingual support, emotions & voice cloning.",
        "voices_asset": "voices_v3_turbo.json",
    },
    "v3turbo_int8": {
        "id": "v3turbo_int8",
        "label": "v3 Turbo · Tăng tốc CPU (INT8)",
        "label_en": "v3 Turbo · Fast CPU (INT8)",
        "short_label": "v3 Turbo INT8",
        "mode": "v3turbo",
        "precision": "int8",
        "sample_rate": 48000,
        "description": "48 kHz · Nhanh hơn ~2–3x trên CPU có VNNI, vẫn đủ tính năng v3 Turbo.",
        "description_en": "48 kHz · ~2–3x faster on VNNI-capable CPUs while keeping full v3 Turbo features.",
        "voices_asset": "voices_v3_turbo.json",
    },
    "v3nano": {
        "id": "v3nano",
        "label": "v3 Nano · Siêu nhẹ (24kHz)",
        "label_en": "v3 Nano · Ultra-Light (24kHz)",
        "short_label": "v3 Nano",
        "mode": "v3nano",
        "precision": "fp32",
        "sample_rate": 24000,
        "description": "24 kHz · Mô hình flow 48M tham số, tốc độ cực nhanh cho CPU yếu.",
        "description_en": "24 kHz · Lightweight 48M flow model for ultra-fast synthesis on modest CPUs.",
        "voices_asset": "voices_v3_nano.json",
    },
}


def _detect_cuda() -> Tuple[bool, str]:
    try:
        import torch
        if torch.cuda.is_available():
            return True, torch.cuda.get_device_name(0)
    except Exception:
        pass
    return False, "CPU (ONNX Runtime)"


def _read_asset_voices(asset_filename: str, user_kind: str) -> Tuple[List[Dict[str, Any]], Optional[str]]:
    """Read voice metadata without needing weights loaded yet."""
    voices: List[Dict[str, Any]] = []
    default_voice: Optional[str] = None
    assets_dir = _resolve_vieneu_assets_dir()
    asset_path = (assets_dir / asset_filename) if assets_dir else None
    if asset_path and asset_path.is_file():
        data = json.loads(asset_path.read_text(encoding="utf-8"))
        default_voice = data.get("default_voice")
        for name, v in (data.get("presets") or {}).items():
            voices.append({
                "id": name,
                "name": name,
                "description": v.get("description", ""),
                "gender": v.get("gender", ""),
                "region": v.get("region", _infer_region(v.get("description", ""))),
                "featured": v.get("featured"),
                "is_user": False,
                "aliases": list(v.get("aliases") or []),
            })
    # Also include saved user voices from ~/.vieneu/user_voices_v3_<kind>.json
    user_file = user_voices.voices_home() / f"user_voices_v3_{user_kind}.json"
    if user_file.is_file():
        try:
            udata = json.loads(user_file.read_text(encoding="utf-8"))
            for name, v in (udata.get("presets") or {}).items():
                voices.insert(0, {
                    "id": name,
                    "name": name,
                    "description": v.get("description", "") or "Giọng bạn đã lưu",
                    "gender": v.get("gender", ""),
                    "region": "Tùy chỉnh",
                    "featured": None,
                    "is_user": True,
                    "aliases": [],
                })
        except Exception:
            pass

    # Sort: user voices first, then featured (1..N), then remaining
    voices.sort(key=lambda x: (
        0 if x["is_user"] else 1,
        x["featured"] is None,
        x["featured"] or 9999,
    ))
    return voices, default_voice


def _infer_region(desc: str) -> str:
    d = desc.lower()
    if "bắc" in d:
        return "Bắc"
    if "nam" in d and "nữ · nam" in d or "nam · nam" in d:
        return "Nam"
    if "trung" in d:
        return "Trung"
    parts = [p.strip() for p in desc.split("·")]
    if len(parts) >= 2 and parts[1] in ("Bắc", "Trung", "Nam"):
        return parts[1]
    return ""


class StudioEngineManager:
    """Manages one active VieNeu-TTS engine + non-blocking loading + synthesis locks."""

    def __init__(self, default_profile: str = "v3turbo_fp32", lexicon: Any = None) -> None:
        self._lock = threading.RLock()
        self._synth_lock = threading.Lock()
        self.profile_id: str = default_profile if default_profile in ENGINE_PROFILES else "v3turbo_fp32"
        self.lexicon: Any = lexicon
        self.tts: Any = None
        self.state: str = "idle"  # idle | loading | ready | error
        self.error: Optional[str] = None
        self.load_started_at: Optional[float] = None
        self.load_elapsed: Optional[float] = None
        self.has_cuda, self.hardware_name = _detect_cuda()
        self._cancel_events: Dict[str, threading.Event] = {}
        self.preview_dir = studio_home() / "previews"
        self.preview_dir.mkdir(parents=True, exist_ok=True)
        self._load_thread: Optional[threading.Thread] = None

    def status(self) -> Dict[str, Any]:
        prof = ENGINE_PROFILES[self.profile_id]
        backend = getattr(self.tts, "backend", None) if self.tts is not None else None
        sr = int(getattr(self.tts, "sample_rate", prof["sample_rate"])) if self.tts is not None else prof["sample_rate"]
        elapsed = self.load_elapsed
        if self.state == "loading" and self.load_started_at:
            elapsed = round(time.time() - self.load_started_at, 1)
        return {
            "state": self.state,
            "profile_id": self.profile_id,
            "profile": prof,
            "profiles": list(ENGINE_PROFILES.values()),
            "backend": backend or ("pytorch" if self.has_cuda and prof["mode"] == "v3turbo" else "onnx"),
            "sample_rate": sr,
            "has_cuda": self.has_cuda,
            "hardware": self.hardware_name,
            "has_ffmpeg": has_ffmpeg(),
            "load_elapsed": elapsed,
            "error": self.error,
            "busy": self._synth_lock.locked(),
        }

    def start_load_async(self, profile_id: Optional[str] = None, force: bool = False) -> Dict[str, Any]:
        with self._lock:
            target = profile_id or self.profile_id
            if target not in ENGINE_PROFILES:
                raise ValueError(f"Profile không hợp lệ: {target}")
            if not force and self.state == "ready" and self.profile_id == target and self.tts is not None:
                return self.status()
            if self.state == "loading" and self.profile_id == target:
                return self.status()

            self.profile_id = target
            self.state = "loading"
            self.error = None
            self.load_started_at = time.time()
            self.load_elapsed = None

            t = threading.Thread(target=self._do_load, args=(target,), daemon=True)
            self._load_thread = t
            t.start()
            return self.status()

    def _do_load(self, target_profile: str) -> None:
        t0 = time.time()
        try:
            with self._synth_lock:
                if self.tts is not None:
                    try:
                        self.tts.close()
                    except Exception:
                        pass
                    self.tts = None

                from vieneu import Vieneu
                prof = ENGINE_PROFILES[target_profile]
                kwargs: Dict[str, Any] = {}
                if prof["mode"] == "v3turbo":
                    kwargs["precision"] = prof["precision"]
                logger.info("Loading VieNeu profile %s ...", target_profile)
                tts = Vieneu(mode=prof["mode"], **kwargs)
                user_voices.load_user_voices(tts)

                with self._lock:
                    if self.profile_id != target_profile:
                        # Another switch happened meanwhile
                        tts.close()
                        return
                    self.tts = tts
                    self.state = "ready"
                    self.error = None
                    self.load_elapsed = round(time.time() - t0, 1)
                    logger.info("VieNeu Studio ready (%s) in %.1fs", target_profile, self.load_elapsed)
        except Exception as e:
            logger.exception("Failed to load VieNeu model")
            with self._lock:
                self.state = "error"
                self.error = str(e)
                self.load_elapsed = round(time.time() - t0, 1)

    def ensure_ready(self, timeout: float = 300.0) -> Any:
        """Ensure model is loaded (blocking if loading in progress)."""
        if self.state == "ready" and self.tts is not None:
            return self.tts
        if self.state in ("idle", "error"):
            self.start_load_async(self.profile_id, force=True)
        deadline = time.time() + timeout
        while time.time() < deadline:
            if self.state == "ready" and self.tts is not None:
                return self.tts
            if self.state == "error":
                raise RuntimeError(f"Không tải được model: {self.error}")
            time.sleep(0.15)
        raise TimeoutError("Quá thời gian chờ tải model.")

    def list_voices(self) -> Dict[str, Any]:
        prof = ENGINE_PROFILES[self.profile_id]
        kind = "nano" if prof["mode"] == "v3nano" else "turbo"
        asset_voices, default_v = _read_asset_voices(prof["voices_asset"], kind)

        if self.tts is not None and hasattr(self.tts, "_preset_voices"):
            # Enrich from live engine registry
            by_id = {v["id"]: v for v in asset_voices}
            live: List[Dict[str, Any]] = []
            for name, v in self.tts._preset_voices.items():
                if not isinstance(v, dict):
                    continue
                base = by_id.get(name, {})
                desc = v.get("description", "") or base.get("description", "")
                is_u = bool(v.get(user_voices.USER_MARK))
                live.append({
                    "id": name,
                    "name": name,
                    "description": desc,
                    "gender": v.get("gender", "") or base.get("gender", ""),
                    "region": "Tùy chỉnh" if is_u else (base.get("region") or _infer_region(desc)),
                    "featured": v.get("featured", base.get("featured")),
                    "is_user": is_u,
                    "aliases": list(v.get("aliases") or base.get("aliases") or []),
                })
            live.sort(key=lambda x: (
                0 if x["is_user"] else 1,
                x["featured"] is None,
                x["featured"] or 9999,
            ))
            default_v = getattr(self.tts, "_default_voice", default_v) or default_v
            return {"voices": live, "default_voice": default_v, "profile_id": self.profile_id}

        return {"voices": asset_voices, "default_voice": default_v, "profile_id": self.profile_id}

    def register_cancel(self, job_id: str) -> threading.Event:
        ev = threading.Event()
        with self._lock:
            self._cancel_events[job_id] = ev
        return ev

    def cancel_job(self, job_id: str) -> bool:
        with self._lock:
            ev = self._cancel_events.get(job_id)
        if ev:
            ev.set()
            return True
        return False

    def cleanup_cancel(self, job_id: str) -> None:
        with self._lock:
            self._cancel_events.pop(job_id, None)

    def _apply_lexicon(self, text: str, use_lexicon: bool = True) -> str:
        if use_lexicon and self.lexicon is not None and text:
            try:
                return self.lexicon.apply(text)
            except Exception:
                return text
        return text

    def synthesize_chunks_iter(
        self,
        *,
        text: str,
        voice: Optional[str] = None,
        ref_audio: Optional[str | Path] = None,
        denoise: bool = True,
        temperature: float = 0.8,
        top_k: int = 25,
        top_p: float = 0.95,
        repetition_penalty: float = 1.2,
        max_chars: int = 256,
        steps: int = 16,
        cfg: float = 3.0,
        use_lexicon: bool = True,
        cancel_event: Optional[threading.Event] = None,
    ) -> Iterator[Tuple[int, int, str, np.ndarray, int, float]]:
        """Yield (chunk_index, total_chunks, snippet, wav_float32, sample_rate, gap_after_sec) as each chunk finishes."""
        from vieneu_utils.phonemize_text import normalize_to_chunks_v3_with_gaps
        from vieneu_utils.core_utils import gaps_to_silence

        tts = self.ensure_ready()
        sr = int(getattr(tts, "sample_rate", 48000))
        effective_text = self._apply_lexicon(text, use_lexicon=use_lexicon)
        chunks, gaps = normalize_to_chunks_v3_with_gaps(
            effective_text, max_chars=max(80, min(int(max_chars), 512))
        )
        if not chunks:
            raise ValueError("Văn bản trống hoặc không có ký tự đọc được.")

        silences = gaps_to_silence(gaps) if gaps else []
        is_nano = "nano" in type(tts).__name__.lower()
        ref_path_str = str(ref_audio) if ref_audio else None
        total = len(chunks)

        with self._synth_lock:
            for idx, chunk in enumerate(chunks, 1):
                if cancel_event and cancel_event.is_set():
                    raise InterruptedError("Đã dừng tổng hợp theo yêu cầu.")
                kwargs: Dict[str, Any] = {
                    "text": chunk,
                    "voice": None if ref_path_str else voice,
                    "ref_audio": ref_path_str,
                    "denoise": denoise,
                    "max_chars": max(int(max_chars), len(chunk) + 10),
                    "apply_watermark": False,
                }
                if is_nano:
                    kwargs["steps"] = int(steps)
                    kwargs["cfg"] = float(cfg)
                else:
                    kwargs["temperature"] = float(temperature)
                    kwargs["top_k"] = int(top_k)
                    kwargs["top_p"] = float(top_p)
                    kwargs["repetition_penalty"] = float(repetition_penalty)
                w = tts.infer(**kwargs)
                arr = np.asarray(w, dtype=np.float32).reshape(-1)
                gap_sec = float(silences[idx - 1]) if (idx - 1) < len(silences) else 0.0
                yield idx, total, chunk[:60], arr, sr, gap_sec

    def synthesize_text_progress(
        self,
        *,
        text: str,
        voice: Optional[str] = None,
        ref_audio: Optional[str | Path] = None,
        denoise: bool = True,
        temperature: float = 0.8,
        top_k: int = 25,
        top_p: float = 0.95,
        repetition_penalty: float = 1.2,
        max_chars: int = 256,
        steps: int = 16,
        cfg: float = 3.0,
        use_lexicon: bool = True,
        cancel_event: Optional[threading.Event] = None,
        progress_cb: Optional[Callable[[int, int, str], None]] = None,
    ) -> Tuple[np.ndarray, int]:
        """Synthesize text chunk-by-chunk with cancellation & progress reporting."""
        from vieneu_utils.phonemize_text import normalize_to_chunks_v3_with_gaps
        from vieneu_utils.core_utils import join_audio_chunks, gaps_to_silence

        tts = self.ensure_ready()
        sr = int(getattr(tts, "sample_rate", 48000))
        effective_text = self._apply_lexicon(text, use_lexicon=use_lexicon)
        chunks, gaps = normalize_to_chunks_v3_with_gaps(
            effective_text, max_chars=max(80, min(int(max_chars), 512))
        )
        if not chunks:
            raise ValueError("Văn bản trống hoặc không có ký tự đọc được.")

        is_nano = "nano" in type(tts).__name__.lower()
        ref_path_str = str(ref_audio) if ref_audio else None

        wavs: List[np.ndarray] = []
        with self._synth_lock:
            total = len(chunks)
            for idx, chunk in enumerate(chunks, 1):
                if cancel_event and cancel_event.is_set():
                    raise InterruptedError("Đã dừng tổng hợp theo yêu cầu.")
                if progress_cb:
                    progress_cb(idx, total, chunk[:60])
                kwargs: Dict[str, Any] = {
                    "text": chunk,
                    "voice": None if ref_path_str else voice,
                    "ref_audio": ref_path_str,
                    "denoise": denoise,
                    "max_chars": max(int(max_chars), len(chunk) + 10),
                    "apply_watermark": False,
                }
                if is_nano:
                    kwargs["steps"] = int(steps)
                    kwargs["cfg"] = float(cfg)
                else:
                    kwargs["temperature"] = float(temperature)
                    kwargs["top_k"] = int(top_k)
                    kwargs["top_p"] = float(top_p)
                    kwargs["repetition_penalty"] = float(repetition_penalty)
                w = tts.infer(**kwargs)
                wavs.append(np.asarray(w, dtype=np.float32).reshape(-1))

        joined = join_audio_chunks(wavs, sr, silence_ps=gaps_to_silence(gaps))
        return np.asarray(joined, dtype=np.float32), sr

    def preview_voice(self, voice_id: str) -> Path:
        """Synthesize (or serve cached) short greeting sample for a preset/user voice."""
        tts = self.ensure_ready()
        prof = ENGINE_PROFILES[self.profile_id]
        key = hashlib.blake2b(f"{prof['mode']}:{voice_id}".encode("utf-8"), digest_size=8).hexdigest()
        cache_path = self.preview_dir / f"preview_{key}.wav"
        # For user voices, skip cache in case overwritten, or check mtime
        is_user = bool(
            isinstance(tts._preset_voices.get(voice_id), dict)
            and tts._preset_voices[voice_id].get(user_voices.USER_MARK)
        )
        if cache_path.is_file() and not is_user:
            return cache_path
        sample_text = f"Xin chào, tôi là {voice_id}. Rất vui được đồng hành cùng bạn trong VieNeu Studio."
        wav, sr = self.synthesize_text_progress(text=sample_text, voice=voice_id)
        sf.write(str(cache_path), wav, sr, subtype="PCM_16")
        return cache_path

    def denoise_audio(self, src_path: str | Path, out_path: str | Path) -> Tuple[Path, int]:
        """Run VieNeu's built-in ONNX denoiser on an audio clip."""
        tts = self.ensure_ready()
        with tempfile.NamedTemporaryFile(suffix=".wav", delete=False) as tmp:
            tmp_wav = Path(tmp.name)
        try:
            convert_to_wav(src_path, tmp_wav, sample_rate=44100, mono=True)
            with self._synth_lock:
                if hasattr(tts, "denoise"):
                    clean, sr = tts.denoise(str(tmp_wav), out_path=str(out_path))
                    return Path(out_path), int(sr)
                # Nano fallback via engine._get_denoiser()
                den = getattr(tts.engine, "_get_denoiser", lambda: None)()
                if den is None:
                    raise RuntimeError("Denoiser không khả dụng trên model hiện tại.")
                wav, sr = sf.read(str(tmp_wav), dtype="float32")
                clean = den.denoise(wav, sr)
                sf.write(str(out_path), clean, 44100, subtype="PCM_16")
                return Path(out_path), 44100
        finally:
            tmp_wav.unlink(missing_ok=True)

    def save_custom_voice(
        self,
        *,
        name: str,
        ref_audio_path: str | Path,
        description: str = "",
        gender: str = "",
        denoise: bool = True,
    ) -> Dict[str, Any]:
        tts = self.ensure_ready()
        with tempfile.NamedTemporaryFile(suffix=".wav", delete=False) as tmp:
            tmp_wav = Path(tmp.name)
        try:
            convert_to_wav(ref_audio_path, tmp_wav, sample_rate=48000, mono=True)
            with self._synth_lock:
                vid = user_voices.save_user_voice(
                    tts,
                    name,
                    str(tmp_wav),
                    denoise=denoise,
                    description=description,
                )
                if gender and vid in tts._preset_voices:
                    tts._preset_voices[vid]["gender"] = gender
                    user_voices._write(tts)
            return {"id": vid, "name": vid, "description": description or user_voices.DEFAULT_DESC}
        finally:
            tmp_wav.unlink(missing_ok=True)

    def delete_custom_voice(self, name: str) -> None:
        tts = self.ensure_ready()
        with self._synth_lock:
            user_voices.delete_user_voice(tts, name)

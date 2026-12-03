"""VieNeu Studio — FastAPI backend & single-port SPA server."""
from __future__ import annotations

import argparse
import asyncio
import json
import logging
import os
import queue
import shutil
import tempfile
import threading
import time
import uuid
from contextlib import asynccontextmanager
from pathlib import Path
from typing import Any, Dict, List, Optional

import numpy as np
import soundfile as sf
import uvicorn
from fastapi import FastAPI, File, Form, Header, HTTPException, Query, Request, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, JSONResponse, Response, StreamingResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field

from backend.audiobook import AudiobookExporter, split_into_chapters
from backend.audio_ops import (
    analyze_audio,
    compute_waveform_peaks,
    convert_to_wav,
    extract_text_from_uploaded_file,
    extract_text_from_url_smart,
    save_audio_file,
)
from backend.dataset import DatasetManager, TELEPROMPTER_PACKS
from backend.engine import ENGINE_PROFILES, PROJECT_ROOT, StudioEngineManager
from backend.history import HistoryStore, studio_home
from backend.srt_utils import parse_srt
from backend.video_dub import VideoDubService, serialize_cues

logging.basicConfig(level=logging.INFO, format="%(asctime)s [%(levelname)s] %(name)s: %(message)s")
logger = logging.getLogger("Vieneu.Studio.Server")

# Singleton services
engine = StudioEngineManager(default_profile=os.environ.get("VIENEU_STUDIO_PROFILE", "v3turbo_fp32"))
history = HistoryStore()
audiobook = AudiobookExporter(engine, history)
video_dub = VideoDubService(engine, history)
datasets = DatasetManager(engine)

TEMP_UPLOAD_DIR = studio_home() / "tmp_uploads"
TEMP_UPLOAD_DIR.mkdir(parents=True, exist_ok=True)
WEB_DIST_DIR = PROJECT_ROOT / "frontend" / "dist"
API_KEY = os.environ.get("VIENEU_API_KEY", "").strip()


@asynccontextmanager
async def lifespan(app: FastAPI):
    # Pre-load default engine in background so the UI opens immediately without blocking
    if os.environ.get("VIENEU_STUDIO_NO_AUTOLOAD", "0") != "1":
        engine.start_load_async(engine.profile_id)
    yield
    if engine.tts is not None:
        try:
            engine.tts.close()
        except Exception:
            pass


app = FastAPI(title="VieNeu Studio API", version="1.0.0", lifespan=lifespan)

# Local/personal use — open CORS, zero auth friction
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


def _sse_stream_from_worker(job_id: str, worker_fn):
    """Run blocking synthesis worker on a background thread and stream JSON SSE events."""
    q: queue.Queue[Optional[Dict[str, Any]]] = queue.Queue()
    cancel_event = engine.register_cancel(job_id)

    def emit(payload: Dict[str, Any]):
        q.put(payload)

    def runner():
        try:
            emit({"type": "started", "job_id": job_id})
            result = worker_fn(emit, cancel_event)
            emit({"type": "done", "job_id": job_id, "result": result})
        except InterruptedError as e:
            emit({"type": "cancelled", "job_id": job_id, "message": str(e)})
        except Exception as e:
            logger.exception("Job %s failed", job_id)
            emit({"type": "error", "job_id": job_id, "message": str(e)})
        finally:
            engine.cleanup_cancel(job_id)
            q.put(None)

    threading.Thread(target=runner, daemon=True).start()

    async def gen():
        loop = asyncio.get_running_loop()
        while True:
            item = await loop.run_in_executor(None, q.get)
            if item is None:
                break
            yield f"data: {json.dumps(item, ensure_ascii=False)}\n\n"

    return StreamingResponse(
        gen(),
        media_type="text/event-stream",
        headers={
            "Cache-Control": "no-cache",
            "Connection": "keep-alive",
            "X-Accel-Buffering": "no",
        },
    )


async def _save_upload_temp(upload: UploadFile) -> Path:
    ext = Path(upload.filename or "file.bin").suffix or ".bin"
    dst = TEMP_UPLOAD_DIR / f"{uuid.uuid4().hex[:12]}{ext}"
    with open(dst, "wb") as f:
        while True:
            chunk = await upload.read(1024 * 1024)
            if not chunk:
                break
            f.write(chunk)
    return dst


# ── Engine & System ──────────────────────────────────────────────────────────

@app.get("/api/status")
def api_status():
    return engine.status()


class EngineSwitchReq(BaseModel):
    profile_id: str
    force: bool = False


@app.post("/api/engine/load")
def api_engine_load(req: EngineSwitchReq):
    try:
        return engine.start_load_async(req.profile_id, force=req.force)
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))


@app.post("/api/jobs/{job_id}/cancel")
def api_cancel_job(job_id: str):
    return {"cancelled": engine.cancel_job(job_id)}


# ── Voices & Voice Lab ───────────────────────────────────────────────────────

@app.get("/api/voices")
def api_list_voices():
    return engine.list_voices()


@app.get("/api/voices/{voice_id:path}/preview")
def api_preview_voice(voice_id: str):
    try:
        p = engine.preview_voice(voice_id)
        return FileResponse(str(p), media_type="audio/wav", filename=f"{voice_id}.wav")
    except Exception as e:
        raise HTTPException(status_code=400, detail=str(e))


@app.post("/api/voices/upload-ref")
async def api_upload_ref(file: UploadFile = File(...)):
    """Upload or record reference audio for Voice Lab, convert to WAV, return analysis + URL."""
    raw = await _save_upload_temp(file)
    ref_id = uuid.uuid4().hex[:10]
    wav_path = TEMP_UPLOAD_DIR / f"ref_{ref_id}.wav"
    try:
        convert_to_wav(raw, wav_path, sample_rate=48000, mono=True)
        metrics = analyze_audio(wav_path, min_sec=2.0, max_sec=30.0)
        peaks = compute_waveform_peaks(wav_path, bars=100)
        return {
            "ref_id": ref_id,
            "filename": wav_path.name,
            "url": f"/api/media/tmp/{wav_path.name}",
            "metrics": metrics,
            "peaks": peaks,
        }
    except Exception as e:
        raise HTTPException(status_code=400, detail=f"Không xử lý được audio mẫu: {e}")
    finally:
        raw.unlink(missing_ok=True)


@app.post("/api/voices/denoise-ref")
def api_denoise_ref(payload: Dict[str, Any]):
    ref_id = Path(str(payload.get("ref_id") or "")).name
    src = TEMP_UPLOAD_DIR / f"ref_{ref_id}.wav"
    if not src.is_file():
        raise HTTPException(status_code=404, detail="Không tìm thấy audio mẫu.")
    out_id = f"{ref_id}_clean"
    dst = TEMP_UPLOAD_DIR / f"ref_{out_id}.wav"
    try:
        engine.denoise_audio(src, dst)
        metrics = analyze_audio(dst, min_sec=2.0, max_sec=30.0)
        peaks = compute_waveform_peaks(dst, bars=100)
        return {
            "ref_id": out_id,
            "filename": dst.name,
            "url": f"/api/media/tmp/{dst.name}",
            "metrics": metrics,
            "peaks": peaks,
        }
    except Exception as e:
        raise HTTPException(status_code=400, detail=str(e))


@app.post("/api/voices/save")
def api_save_voice(payload: Dict[str, Any]):
    ref_id = Path(str(payload.get("ref_id") or "")).name
    src = TEMP_UPLOAD_DIR / f"ref_{ref_id}.wav"
    if not src.is_file():
        raise HTTPException(status_code=404, detail="Hãy tải lên hoặc thu âm mẫu trước.")
    try:
        res = engine.save_custom_voice(
            name=str(payload.get("name") or ""),
            ref_audio_path=src,
            description=str(payload.get("description") or ""),
            gender=str(payload.get("gender") or ""),
            denoise=bool(payload.get("denoise", True)),
        )
        return {"saved": res, **engine.list_voices()}
    except Exception as e:
        raise HTTPException(status_code=400, detail=str(e))


@app.delete("/api/voices/{voice_id:path}")
def api_delete_voice(voice_id: str):
    try:
        engine.delete_custom_voice(voice_id)
        return {"deleted": voice_id, **engine.list_voices()}
    except Exception as e:
        raise HTTPException(status_code=400, detail=str(e))


# ── Text Import (URL / File) ─────────────────────────────────────────────────

@app.post("/api/import/url")
def api_import_url(payload: Dict[str, Any]):
    url = str(payload.get("url") or "").strip()
    max_chars = int(payload.get("max_chars") or 15000)
    res = extract_text_from_url_smart(url, max_chars=max_chars)
    if res.get("error"):
        raise HTTPException(status_code=400, detail=res["error"])
    return res


@app.post("/api/import/file")
async def api_import_file(file: UploadFile = File(...)):
    tmp = await _save_upload_temp(file)
    try:
        text = extract_text_from_uploaded_file(tmp, file.filename or "doc.txt")
        return {"filename": file.filename, "text": text, "char_count": len(text)}
    except Exception as e:
        raise HTTPException(status_code=400, detail=str(e))
    finally:
        tmp.unlink(missing_ok=True)


# ── TTS Studio (Single Voice / Clone Test) ───────────────────────────────────

class TTSRequest(BaseModel):
    text: str
    voice: Optional[str] = None
    ref_id: Optional[str] = None
    denoise: bool = True
    format: str = "wav"  # wav | mp3
    bitrate: str = "128k"
    normalize_lufs: bool = False
    temperature: float = 0.8
    top_k: int = 25
    top_p: float = 0.95
    repetition_penalty: float = 1.2
    max_chars: int = 256
    steps: int = 16
    cfg: float = 3.0
    title: Optional[str] = None


@app.post("/api/tts/stream")
def api_tts_stream(req: TTSRequest):
    job_id = uuid.uuid4().hex[:10]

    def worker(emit, cancel_event):
        t0 = time.time()
        ref_path = None
        if req.ref_id:
            p = TEMP_UPLOAD_DIR / f"ref_{Path(req.ref_id).name}.wav"
            if not p.is_file():
                raise FileNotFoundError("Audio mẫu không tồn tại, hãy tải lại.")
            ref_path = p

        emit({"type": "progress", "percent": 5, "message": "Đang chuẩn bị model & phân đoạn văn bản..."})

        def _cb(ci: int, ct: int, snippet: str):
            pct = round(10 + ((ci - 1) / max(ct, 1)) * 82, 1)
            emit({
                "type": "progress",
                "chunk_index": ci,
                "chunk_total": ct,
                "percent": pct,
                "message": f"Đang đọc đoạn {ci}/{ct}: {snippet}",
            })

        wav, sr = engine.synthesize_text_progress(
            text=req.text,
            voice=req.voice,
            ref_audio=ref_path,
            denoise=req.denoise,
            temperature=req.temperature,
            top_k=req.top_k,
            top_p=req.top_p,
            repetition_penalty=req.repetition_penalty,
            max_chars=req.max_chars,
            steps=req.steps,
            cfg=req.cfg,
            cancel_event=cancel_event,
            progress_cb=_cb,
        )

        emit({"type": "progress", "percent": 95, "message": "Đang đóng gói âm thanh..."})
        fmt = "mp3" if req.format.lower() == "mp3" else "wav"
        with tempfile.NamedTemporaryFile(suffix=f".{fmt}", delete=False) as tmp:
            out_path = Path(tmp.name)
        try:
            save_audio_file(
                wav, sr, out_path, fmt=fmt, bitrate=req.bitrate, normalize_lufs=req.normalize_lufs
            )
            dur = round(len(wav) / sr, 2)
            peaks = compute_waveform_peaks(out_path, bars=120)
            label_voice = "Clone giọng mẫu" if ref_path else (req.voice or "Mặc định")
            title = (req.title or req.text.strip().splitlines()[0][:64] or "Đọc văn bản")
            item = history.add(
                src_path=out_path,
                kind="tts",
                title=title,
                voice=label_voice,
                text_preview=req.text,
                duration=dur,
                sample_rate=sr,
                fmt=fmt,
                media_type="audio",
                peaks=peaks,
                extra={"elapsed": round(time.time() - t0, 1)},
            )
            return {"item": item, "elapsed": round(time.time() - t0, 1)}
        finally:
            out_path.unlink(missing_ok=True)

    return _sse_stream_from_worker(job_id, worker)


# ── Dialogue / Podcast Multi-Speaker Studio ──────────────────────────────────

class DialogueTurn(BaseModel):
    speaker: str = "Nhân vật A"
    voice: str
    text: str
    pause_after: float = 0.45


class DialogueRequest(BaseModel):
    title: str = "Hội thoại Podcast"
    turns: List[DialogueTurn]
    format: str = "mp3"
    bitrate: str = "128k"
    normalize_lufs: bool = True
    temperature: float = 0.8


@app.post("/api/dialogue/stream")
def api_dialogue_stream(req: DialogueRequest):
    job_id = uuid.uuid4().hex[:10]

    def worker(emit, cancel_event):
        valid_turns = [t for t in req.turns if (t.text or "").strip()]
        if not valid_turns:
            raise ValueError("Chưa có lượt thoại nào có nội dung.")
        t0 = time.time()
        parts: List[np.ndarray] = []
        sr_used = 48000
        total = len(valid_turns)

        for idx, turn in enumerate(valid_turns, 1):
            if cancel_event.is_set():
                raise InterruptedError("Đã dừng tổng hợp hội thoại.")
            emit({
                "type": "progress",
                "turn_index": idx,
                "turn_total": total,
                "percent": round(((idx - 1) / total) * 92, 1),
                "message": f"Lượt {idx}/{total} · {turn.speaker} ({turn.voice}): {turn.text[:48]}",
            })
            wav, sr_used = engine.synthesize_text_progress(
                text=turn.text,
                voice=turn.voice,
                temperature=req.temperature,
                cancel_event=cancel_event,
            )
            parts.append(wav)
            if idx < total and turn.pause_after > 0:
                parts.append(np.zeros(int(sr_used * min(5.0, max(0.05, turn.pause_after))), dtype=np.float32))

        full_wav = np.concatenate(parts)
        dur = round(len(full_wav) / sr_used, 2)
        fmt = "mp3" if req.format.lower() == "mp3" else "wav"

        with tempfile.NamedTemporaryFile(suffix=f".{fmt}", delete=False) as tmp:
            out_path = Path(tmp.name)
        try:
            save_audio_file(
                full_wav, sr_used, out_path,
                fmt=fmt, bitrate=req.bitrate, normalize_lufs=req.normalize_lufs,
                metadata={"title": req.title, "artist": "VieNeu Studio Podcast"},
            )
            peaks = compute_waveform_peaks(out_path, bars=120)
            unique_voices = list(dict.fromkeys(t.voice for t in valid_turns))
            preview = " | ".join(f"{t.speaker}: {t.text[:60]}" for t in valid_turns[:3])
            item = history.add(
                src_path=out_path,
                kind="dialogue",
                title=req.title or f"Hội thoại ({total} lượt)",
                voice=", ".join(unique_voices[:3]),
                text_preview=preview,
                duration=dur,
                sample_rate=sr_used,
                fmt=fmt,
                media_type="audio",
                peaks=peaks,
                extra={"turn_count": total, "voices": unique_voices},
            )
            return {"item": item, "elapsed": round(time.time() - t0, 1)}
        finally:
            out_path.unlink(missing_ok=True)

    return _sse_stream_from_worker(job_id, worker)


# ── Audiobook / Web Truyện Đọc MP3 Exporter ──────────────────────────────────

@app.post("/api/audiobook/split")
def api_audiobook_split(payload: Dict[str, Any]):
    raw = str(payload.get("text") or "")
    chapters = split_into_chapters(raw)
    return {"chapters": chapters, "count": len(chapters)}


class AudiobookChapterIn(BaseModel):
    title: str
    text: str


class AudiobookRenderReq(BaseModel):
    book_title: str = "Truyện đọc mới"
    author: str = ""
    voice: str
    chapters: List[AudiobookChapterIn]
    bitrate: str = "128k"
    normalize_lufs: bool = True
    read_chapter_title: bool = True
    title_pause_sec: float = 0.8
    temperature: float = 0.8


@app.post("/api/audiobook/render")
def api_audiobook_render(req: AudiobookRenderReq):
    job_id = uuid.uuid4().hex[:10]

    def worker(emit, cancel_event):
        return audiobook.render_book(
            book_title=req.book_title,
            author=req.author,
            voice=req.voice,
            chapters=[c.model_dump() for c in req.chapters],
            bitrate=req.bitrate,
            normalize_lufs=req.normalize_lufs,
            read_chapter_title=req.read_chapter_title,
            title_pause_sec=req.title_pause_sec,
            temperature=req.temperature,
            cancel_event=cancel_event,
            emit=emit,
        )

    return _sse_stream_from_worker(job_id, worker)


# ── SRT & Video Dubbing Studio ───────────────────────────────────────────────

@app.post("/api/srt/parse")
def api_srt_parse(payload: Dict[str, Any]):
    raw = str(payload.get("srt_text") or "")
    cues = parse_srt(raw)
    return {"cues": serialize_cues(cues), "count": len(cues)}


@app.get("/api/srt/sample")
def api_srt_sample():
    p = PROJECT_ROOT / "examples" / "sample_vi.srt"
    if not p.is_file():
        return {"srt_text": "", "cues": []}
    raw = p.read_text(encoding="utf-8-sig", errors="replace")
    return {"srt_text": raw, "cues": serialize_cues(parse_srt(raw))}


@app.post("/api/dub/upload-video")
async def api_dub_upload_video(file: UploadFile = File(...)):
    tmp = await _save_upload_temp(file)
    try:
        return video_dub.save_uploaded_video(tmp, file.filename or "video.mp4")
    except Exception as e:
        raise HTTPException(status_code=400, detail=str(e))
    finally:
        tmp.unlink(missing_ok=True)


class DubRenderReq(BaseModel):
    cues: List[Dict[str, Any]]
    voice: str
    keep_timing: bool = True
    gap_sec: float = 0.45
    audio_format: str = "mp3"
    bitrate: str = "128k"
    video_id: Optional[str] = None
    original_volume: float = 0.15
    dub_volume: float = 1.0
    title: str = ""


@app.post("/api/dub/render")
def api_dub_render(req: DubRenderReq):
    job_id = uuid.uuid4().hex[:10]

    def worker(emit, cancel_event):
        return video_dub.dub_srt_or_video(
            cues_in=req.cues,
            voice=req.voice,
            keep_timing=req.keep_timing,
            gap_sec=req.gap_sec,
            audio_format=req.audio_format,
            bitrate=req.bitrate,
            video_id=req.video_id,
            original_volume=req.original_volume,
            dub_volume=req.dub_volume,
            title=req.title,
            cancel_event=cancel_event,
            emit=emit,
        )

    return _sse_stream_from_worker(job_id, worker)


# ── Finetune Dataset Collector ───────────────────────────────────────────────

@app.get("/api/datasets/teleprompter")
def api_teleprompter_packs():
    return {"packs": TELEPROMPTER_PACKS}


@app.post("/api/datasets/check-phonemes")
def api_dataset_check_phonemes(payload: Dict[str, Any]):
    return datasets.check_phonemes(str(payload.get("text") or ""))


@app.get("/api/datasets")
def api_list_datasets():
    return {"datasets": datasets.list_datasets()}


@app.post("/api/datasets")
def api_create_dataset(payload: Dict[str, Any]):
    return datasets.create_dataset(
        name=str(payload.get("name") or "Giọng mới"),
        speaker_name=str(payload.get("speaker_name") or ""),
        description=str(payload.get("description") or ""),
    )


@app.get("/api/datasets/{ds_id}")
def api_get_dataset(ds_id: str):
    try:
        return datasets.get_dataset(ds_id)
    except FileNotFoundError as e:
        raise HTTPException(status_code=404, detail=str(e))


@app.delete("/api/datasets/{ds_id}")
def api_delete_dataset(ds_id: str):
    return {"deleted": datasets.delete_dataset(ds_id)}


@app.post("/api/datasets/{ds_id}/clips")
async def api_dataset_add_clip(
    ds_id: str,
    file: UploadFile = File(...),
    text: str = Form(""),
    auto_trim: bool = Form(True),
    auto_denoise: bool = Form(False),
):
    tmp = await _save_upload_temp(file)
    try:
        clip = datasets.add_clip(
            ds_id,
            tmp,
            text=text,
            auto_trim=auto_trim,
            auto_denoise=auto_denoise,
            orig_name=file.filename or "recording.wav",
        )
        return {"clip": clip, "dataset": datasets.get_dataset(ds_id)}
    except Exception as e:
        raise HTTPException(status_code=400, detail=str(e))
    finally:
        tmp.unlink(missing_ok=True)


@app.post("/api/datasets/{ds_id}/auto-split")
async def api_dataset_auto_split(
    ds_id: str,
    file: UploadFile = File(...),
    min_sec: float = Form(3.2),
    max_sec: float = Form(12.5),
    silence_db: float = Form(30.0),
):
    tmp = await _save_upload_temp(file)
    try:
        added = datasets.auto_split_into_dataset(
            ds_id,
            tmp,
            min_sec=min_sec,
            max_sec=max_sec,
            silence_db=silence_db,
            orig_name=file.filename or "long_audio.wav",
        )
        return {"added_count": len(added), "dataset": datasets.get_dataset(ds_id)}
    except Exception as e:
        raise HTTPException(status_code=400, detail=str(e))
    finally:
        tmp.unlink(missing_ok=True)


@app.patch("/api/datasets/{ds_id}/clips/{clip_id}")
def api_dataset_update_clip(ds_id: str, clip_id: str, payload: Dict[str, Any]):
    try:
        clip = datasets.update_clip_text(ds_id, clip_id, str(payload.get("text") or ""))
        return {"clip": clip, "stats": datasets.get_dataset(ds_id)["stats"]}
    except FileNotFoundError as e:
        raise HTTPException(status_code=404, detail=str(e))


@app.post("/api/datasets/{ds_id}/clips/{clip_id}/process")
def api_dataset_process_clip(ds_id: str, clip_id: str, payload: Dict[str, Any]):
    try:
        clip = datasets.process_clip(
            ds_id,
            clip_id,
            do_denoise=bool(payload.get("denoise", False)),
            do_trim=bool(payload.get("trim", False)),
        )
        return {"clip": clip, "stats": datasets.get_dataset(ds_id)["stats"]}
    except Exception as e:
        raise HTTPException(status_code=400, detail=str(e))


@app.delete("/api/datasets/{ds_id}/clips/{clip_id}")
def api_dataset_delete_clip(ds_id: str, clip_id: str):
    ok = datasets.delete_clip(ds_id, clip_id)
    return {"deleted": ok, "stats": datasets.get_dataset(ds_id)["stats"]}


@app.post("/api/datasets/{ds_id}/import-csv")
def api_dataset_import_csv(ds_id: str, payload: Dict[str, Any]):
    try:
        n = datasets.import_metadata_csv(ds_id, str(payload.get("csv_text") or ""))
        return {"updated": n, "dataset": datasets.get_dataset(ds_id)}
    except Exception as e:
        raise HTTPException(status_code=400, detail=str(e))


@app.post("/api/datasets/{ds_id}/export")
def api_dataset_export(ds_id: str, payload: Dict[str, Any]):
    try:
        return datasets.export_dataset(
            ds_id,
            only_valid=bool(payload.get("only_valid", True)),
            write_to_finetune_dir=bool(payload.get("write_to_finetune_dir", False)),
        )
    except Exception as e:
        raise HTTPException(status_code=400, detail=str(e))


@app.get("/api/datasets/{ds_id}/audio/{filename}")
def api_dataset_clip_audio(ds_id: str, filename: str):
    p = datasets.resolve_clip_audio(ds_id, filename)
    if not p:
        raise HTTPException(status_code=404, detail="Không tìm thấy file audio.")
    return FileResponse(str(p), media_type="audio/wav", filename=p.name)


@app.get("/api/datasets/{ds_id}/export/{filename}")
def api_dataset_export_zip(ds_id: str, filename: str):
    p = datasets.resolve_export_zip(ds_id, filename)
    if not p:
        raise HTTPException(status_code=404, detail="Không tìm thấy file ZIP.")
    return FileResponse(str(p), media_type="application/zip", filename=p.name)


@app.post("/api/datasets/{ds_id}/sources")
async def api_dataset_upload_source(ds_id: str, file: UploadFile = File(...)):
    tmp = await _save_upload_temp(file)
    try:
        src = datasets.add_source_audio(ds_id, tmp, orig_name=file.filename or "audio.wav")
        return {"source": src, "dataset": datasets.get_dataset(ds_id)}
    except Exception as e:
        raise HTTPException(status_code=400, detail=str(e))
    finally:
        tmp.unlink(missing_ok=True)


@app.delete("/api/datasets/{ds_id}/sources/{source_id}")
def api_dataset_delete_source(ds_id: str, source_id: str):
    ok = datasets.delete_source(ds_id, source_id)
    return {"deleted": ok, "dataset": datasets.get_dataset(ds_id)}


@app.put("/api/datasets/{ds_id}/sources/{source_id}/segments")
def api_dataset_save_source_segments(ds_id: str, source_id: str, payload: Dict[str, Any]):
    try:
        src = datasets.save_source_segments(ds_id, source_id, payload.get("segments") or [])
        return {"source": src}
    except FileNotFoundError as e:
        raise HTTPException(status_code=404, detail=str(e))
    except Exception as e:
        raise HTTPException(status_code=400, detail=str(e))


@app.post("/api/datasets/{ds_id}/sources/{source_id}/detect")
def api_dataset_detect_source_segments(ds_id: str, source_id: str, payload: Dict[str, Any]):
    try:
        segs = datasets.detect_source_segments(
            ds_id,
            source_id,
            min_sec=float(payload.get("min_sec", 3.2)),
            max_sec=float(payload.get("max_sec", 12.5)),
            silence_db=float(payload.get("silence_db", 30.0)),
        )
        return {"segments": segs, "count": len(segs)}
    except FileNotFoundError as e:
        raise HTTPException(status_code=404, detail=str(e))
    except Exception as e:
        raise HTTPException(status_code=400, detail=str(e))


@app.post("/api/datasets/{ds_id}/sources/{source_id}/snap")
def api_dataset_snap_source_segment(ds_id: str, source_id: str, payload: Dict[str, Any]):
    try:
        return datasets.snap_source_segment(
            ds_id,
            source_id,
            start_sec=float(payload.get("start", 0.0)),
            end_sec=float(payload.get("end", 0.0)),
            top_db=int(payload.get("top_db", 32)),
            pad_ms=int(payload.get("pad_ms", 60)),
        )
    except FileNotFoundError as e:
        raise HTTPException(status_code=404, detail=str(e))
    except Exception as e:
        raise HTTPException(status_code=400, detail=str(e))


@app.post("/api/datasets/{ds_id}/sources/{source_id}/commit")
def api_dataset_commit_source_segments(ds_id: str, source_id: str, payload: Dict[str, Any]):
    try:
        segs = payload.get("segments") or []
        if not segs:
            raise ValueError("Chưa có đoạn audio nào để đưa vào Dataset.")
        # Persist current segments first if provided
        if isinstance(payload.get("all_segments"), list):
            datasets.save_source_segments(ds_id, source_id, payload["all_segments"])
        return datasets.commit_source_segments(
            ds_id,
            source_id,
            segs,
            auto_trim=bool(payload.get("auto_trim", False)),
            auto_denoise=bool(payload.get("auto_denoise", False)),
            fade_ms=float(payload.get("fade_ms", 8.0)),
        )
    except FileNotFoundError as e:
        raise HTTPException(status_code=404, detail=str(e))
    except Exception as e:
        raise HTTPException(status_code=400, detail=str(e))


@app.get("/api/datasets/{ds_id}/source-audio/{filename}")
def api_dataset_source_audio(ds_id: str, filename: str):
    p = datasets.resolve_source_audio(ds_id, filename)
    if not p:
        raise HTTPException(status_code=404, detail="Không tìm thấy file audio nguồn.")
    return FileResponse(str(p), media_type="audio/wav", filename=p.name)


@app.get("/api/datasets/{ds_id}/clips/{clip_id}/peaks")
def api_dataset_clip_peaks(ds_id: str, clip_id: str, bars: int = Query(400)):
    try:
        return datasets.get_clip_hires_peaks(ds_id, clip_id, bars=bars)
    except FileNotFoundError as e:
        raise HTTPException(status_code=404, detail=str(e))


@app.post("/api/datasets/{ds_id}/clips/{clip_id}/crop")
def api_dataset_crop_clip(ds_id: str, clip_id: str, payload: Dict[str, Any]):
    try:
        clip = datasets.crop_clip(
            ds_id,
            clip_id,
            start_sec=float(payload.get("start", 0.0)),
            end_sec=float(payload.get("end", 0.0)),
            text=payload.get("text") if "text" in payload else None,
            fade_ms=float(payload.get("fade_ms", 8.0)),
        )
        return {"clip": clip, "stats": datasets.get_dataset(ds_id)["stats"]}
    except FileNotFoundError as e:
        raise HTTPException(status_code=404, detail=str(e))
    except Exception as e:
        raise HTTPException(status_code=400, detail=str(e))


# ── History & Media Serving ──────────────────────────────────────────────────

@app.get("/api/history")
def api_history_list(kind: Optional[str] = Query(None), q: Optional[str] = Query(None)):
    return {"items": history.list(kind=kind, query=q)}


@app.delete("/api/history/{item_id}")
def api_history_delete(item_id: str):
    return {"deleted": history.delete(item_id)}


@app.delete("/api/history")
def api_history_clear():
    return {"cleared": history.clear()}


@app.get("/api/media/history/{filename}")
def api_media_history(filename: str):
    p = history.file_path(filename)
    if not p:
        raise HTTPException(status_code=404, detail="File không tồn tại.")
    return FileResponse(str(p), filename=p.name)


@app.get("/api/media/tmp/{filename}")
def api_media_tmp(filename: str):
    p = TEMP_UPLOAD_DIR / Path(filename).name
    if not p.is_file():
        raise HTTPException(status_code=404, detail="File tạm không tồn tại.")
    return FileResponse(str(p), filename=p.name)


@app.get("/api/media/audiobooks/{folder}/{filename}")
def api_media_audiobook(folder: str, filename: str):
    p = audiobook.resolve_file(folder, filename)
    if not p:
        raise HTTPException(status_code=404, detail="File audiobook không tồn tại.")
    return FileResponse(str(p), filename=p.name)


@app.get("/api/media/video_uploads/{filename}")
def api_media_video_upload(filename: str):
    p = video_dub.resolve_upload(filename)
    if not p:
        raise HTTPException(status_code=404, detail="File video không tồn tại.")
    return FileResponse(str(p), filename=p.name)


# ── OpenAI-Compatible TTS API (/v1/audio/speech, /v1/models, /v1/audio/voices) ──

def _verify_openai_auth(authorization: Optional[str]) -> None:
    if not API_KEY:
        return
    token = ""
    if authorization and authorization.lower().startswith("bearer "):
        token = authorization[7:].strip()
    if token != API_KEY:
        raise HTTPException(status_code=401, detail="Invalid or missing Bearer API key.")


class OpenAISpeechReq(BaseModel):
    model: str = "vieneu-v3-turbo"
    input: str
    voice: Optional[str] = None
    response_format: str = "mp3"  # mp3 | wav | pcm
    speed: float = 1.0


@app.get("/health")
def api_health():
    st = engine.status()
    return {"status": "ok", "engine_state": st["state"], "profile": st["profile_id"]}


@app.get("/v1/models")
def api_openai_models(authorization: Optional[str] = Header(default=None)):
    _verify_openai_auth(authorization)
    return {
        "object": "list",
        "data": [
            {"id": pid, "object": "model", "owned_by": "vieneu-studio", "description": p["label"]}
            for pid, p in ENGINE_PROFILES.items()
        ],
    }


@app.get("/v1/audio/voices")
def api_openai_voices(authorization: Optional[str] = Header(default=None)):
    _verify_openai_auth(authorization)
    return engine.list_voices()


@app.post("/v1/audio/speech")
async def api_openai_speech(req: OpenAISpeechReq, authorization: Optional[str] = Header(default=None)):
    """OpenAI-compatible Text-to-Speech endpoint (`POST /v1/audio/speech`)."""
    _verify_openai_auth(authorization)
    text = (req.input or "").strip()
    if not text:
        raise HTTPException(status_code=400, detail="'input' text must not be empty.")

    fmt = (req.response_format or "mp3").lower().strip(".")
    if fmt not in ("mp3", "wav", "pcm"):
        fmt = "mp3"

    loop = asyncio.get_running_loop()

    def _run():
        wav, sr = engine.synthesize_text_progress(text=text, voice=req.voice or None)
        if fmt == "pcm":
            pcm = np.clip(wav, -1.0, 1.0)
            return (pcm * 32767.0).astype("<i2").tobytes(), "audio/pcm"
        with tempfile.NamedTemporaryFile(suffix=f".{fmt}", delete=False) as tmp:
            out_p = Path(tmp.name)
        try:
            save_audio_file(wav, sr, out_p, fmt=fmt, bitrate="128k")
            data = out_p.read_bytes()
            mime = "audio/mpeg" if fmt == "mp3" else "audio/wav"
            return data, mime
        finally:
            out_p.unlink(missing_ok=True)

    try:
        payload, media_type = await loop.run_in_executor(None, _run)
        return Response(content=payload, media_type=media_type)
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))


# ── SPA Static Serving (Single-Port Mode) ────────────────────────────────────

if (WEB_DIST_DIR / "assets").is_dir():
    app.mount("/assets", StaticFiles(directory=str(WEB_DIST_DIR / "assets")), name="spa-assets")


@app.get("/{full_path:path}")
def serve_spa(full_path: str):
    if full_path.startswith("api/") or full_path.startswith("v1/"):
        raise HTTPException(status_code=404, detail="API route not found")
    candidate = WEB_DIST_DIR / full_path
    if full_path and candidate.is_file() and WEB_DIST_DIR in candidate.resolve().parents:
        return FileResponse(str(candidate))
    index_html = WEB_DIST_DIR / "index.html"
    if index_html.is_file():
        return FileResponse(str(index_html))
    return JSONResponse(
        {"message": "VieNeu Studio backend đang chạy. Hãy build frontend: cd frontend && npm run build"},
        status_code=200,
    )


def main():
    parser = argparse.ArgumentParser(description="VieNeu Studio — Modern Web UI & OpenAI API for VieNeu-TTS")
    parser.add_argument("--host", default=os.environ.get("VIENEU_STUDIO_HOST", "0.0.0.0"))
    parser.add_argument("--port", type=int, default=int(os.environ.get("VIENEU_STUDIO_PORT", "8765")))
    parser.add_argument("--reload", action="store_true")
    args = parser.parse_args()

    logger.info("🚀 Starting VieNeu Studio at http://localhost:%d", args.port)
    uvicorn.run(
        "backend.server:app",
        host=args.host,
        port=args.port,
        reload=args.reload,
        log_level="info",
    )


if __name__ == "__main__":
    main()

"""SRT subtitle synthesis and Video Dubbing service (ffmpeg fast mux + audio ducking)."""
from __future__ import annotations

import shutil
import subprocess
import tempfile
import time
import uuid
from pathlib import Path
from typing import Any, Callable, Dict, List, Optional

import numpy as np

from backend.audio_ops import compute_waveform_peaks, has_ffmpeg, probe_video, save_audio_file
from backend.engine import StudioEngineManager
from backend.history import HistoryStore, studio_home
from backend.srt_utils import Cue, concatenate, lay_on_timeline, parse_srt


def serialize_cues(cues: List[Cue]) -> List[Dict[str, Any]]:
    return [
        {
            "index": c.index,
            "start_ms": c.start_ms,
            "end_ms": c.end_ms,
            "duration_ms": max(100, c.end_ms - c.start_ms),
            "text": c.text,
        }
        for c in cues
    ]


class VideoDubService:
    def __init__(self, engine: StudioEngineManager, history: HistoryStore) -> None:
        self.engine = engine
        self.history = history
        self.uploads_dir = studio_home() / "video_uploads"
        self.uploads_dir.mkdir(parents=True, exist_ok=True)

    def save_uploaded_video(self, src_path: Path, orig_name: str) -> Dict[str, Any]:
        vid_id = uuid.uuid4().hex[:10]
        ext = Path(orig_name).suffix.lower() or ".mp4"
        if ext not in (".mp4", ".mkv", ".mov", ".webm", ".avi", ".m4v"):
            ext = ".mp4"
        dst = self.uploads_dir / f"{vid_id}{ext}"
        shutil.copy2(str(src_path), str(dst))
        meta = probe_video(dst)
        return {
            "video_id": vid_id,
            "filename": dst.name,
            "orig_name": orig_name,
            "url": f"/api/media/video_uploads/{dst.name}",
            **meta,
        }

    def resolve_upload(self, filename: str) -> Optional[Path]:
        p = self.uploads_dir / Path(filename).name
        return p if p.is_file() else None

    def _find_video_by_id(self, video_id: str) -> Optional[Path]:
        safe_id = Path(video_id).name
        for p in self.uploads_dir.glob(f"{safe_id}.*"):
            if p.is_file():
                return p
        return None

    def dub_srt_or_video(
        self,
        *,
        cues_in: List[Dict[str, Any]],
        voice: str,
        keep_timing: bool = True,
        gap_sec: float = 0.45,
        audio_format: str = "mp3",
        bitrate: str = "128k",
        video_id: Optional[str] = None,
        original_volume: float = 0.15,  # 0.0 = mute original, 0.15 = subtle bgm/sfx
        dub_volume: float = 1.0,
        duck_original: bool = True,
        mastering: str = "none",
        bgm_path: Optional[Path] = None,
        bgm_volume: float = 0.16,
        title: str = "",
        cancel_event=None,
        emit: Optional[Callable[[Dict[str, Any]], None]] = None,
    ) -> Dict[str, Any]:
        cues: List[Cue] = []
        for i, c in enumerate(cues_in, 1):
            txt = (c.get("text") or "").strip()
            if not txt:
                continue
            start_ms = max(0, int(c.get("start_ms", 0)))
            end_ms = max(start_ms + 100, int(c.get("end_ms", start_ms + 1500)))
            cues.append(Cue(index=i, start_ms=start_ms, end_ms=end_ms, text=txt))

        if not cues:
            raise ValueError("Danh sách phụ đề trống.")

        video_path = self._find_video_by_id(video_id) if video_id else None
        if video_id and video_path is None:
            raise FileNotFoundError("Không tìm thấy file video đã tải lên.")
        if video_path and not has_ffmpeg():
            raise RuntimeError("Cần ffmpeg để ghép tiếng lồng vào video.")

        t0 = time.time()
        clips: List[np.ndarray] = []
        sr_used = 48000
        total = len(cues)

        for idx, cue in enumerate(cues, 1):
            if cancel_event and cancel_event.is_set():
                raise InterruptedError("Đã dừng quá trình lồng tiếng.")
            if emit:
                emit({
                    "type": "progress",
                    "cue_index": idx,
                    "cue_total": total,
                    "percent": round(((idx - 1) / total) * (88 if video_path else 95), 1),
                    "message": f"Đang tổng hợp câu {idx}/{total}: {cue.text[:48]}",
                })
            wav, sr_used = self.engine.synthesize_text_progress(
                text=cue.text,
                voice=voice,
                cancel_event=cancel_event,
            )
            clips.append(wav)

        if keep_timing:
            track, pushed, max_shift = lay_on_timeline(clips, cues, sr_used)
            timing_note = (
                f"{pushed} câu bị lùi nhẹ (tối đa {max_shift:.1f}s) do lời đọc dài hơn khung phụ đề."
                if pushed else "Tất cả câu thoại đều khớp chuẩn mốc thời gian."
            )
        else:
            track = concatenate(clips, sr_used, gap_s=max(0.1, float(gap_sec)))
            pushed, max_shift = 0, 0.0
            timing_note = f"Nối liên tục {total} câu thoại (nghỉ {gap_sec:.2f}s giữa câu)."

        track_dur = round(len(track) / sr_used, 2)

        with tempfile.TemporaryDirectory() as tmpdir:
            tmp_dir = Path(tmpdir)
            dub_ext = "mp3" if audio_format.lower() == "mp3" else "wav"
            dub_audio = tmp_dir / f"dub.{dub_ext}"
            save_audio_file(
                track,
                sr_used,
                dub_audio,
                fmt=dub_ext,
                bitrate=bitrate,
                normalize_lufs=True,
                mastering=mastering,
                bgm_path=bgm_path,
                bgm_volume=bgm_volume,
                bgm_ducking=True,
            )
            peaks = compute_waveform_peaks(dub_audio, bars=120)

            audio_item = self.history.add(
                src_path=dub_audio,
                kind="srt",
                title=title or f"Lồng tiếng SRT ({total} câu)",
                voice=voice,
                text_preview=" ".join(c.text for c in cues[:4]),
                duration=track_dur,
                sample_rate=sr_used,
                fmt=dub_ext,
                media_type="audio",
                peaks=peaks,
                extra={"cue_count": total, "pushed": pushed, "max_shift": round(max_shift, 2)},
            )

            video_item = None
            if video_path is not None:
                if emit:
                    emit({
                        "type": "progress",
                        "cue_index": total,
                        "cue_total": total,
                        "percent": 92,
                        "message": "Đang ghép âm thanh lồng tiếng vào video (ffmpeg)...",
                    })
                dub_wav_for_mux = tmp_dir / "dub_mux.wav"
                save_audio_file(
                    track,
                    sr_used,
                    dub_wav_for_mux,
                    fmt="wav",
                    normalize_lufs=True,
                    mastering=mastering,
                    bgm_path=bgm_path,
                    bgm_volume=bgm_volume,
                    bgm_ducking=True,
                )
                out_mp4 = tmp_dir / "dubbed_video.mp4"
                vmeta = probe_video(video_path)
                orig_vol = max(0.0, min(1.0, float(original_volume)))
                d_vol = max(0.2, min(2.0, float(dub_volume)))

                # Fast video stream copy when mp4/h264-compatible, fallback to libx264 if copy fails
                def _run_mux(copy_video: bool) -> subprocess.CompletedProcess:
                    cmd = ["ffmpeg", "-y", "-hide_banner", "-loglevel", "error", "-i", str(video_path), "-i", str(dub_wav_for_mux)]
                    if vmeta.get("has_audio") and orig_vol > 0.005:
                        if duck_original:
                            fc = (
                                f"[1:a]volume={d_vol:.3f},asplit=2[dub][dubsc];"
                                f"[0:a]volume={orig_vol:.3f}[orig];"
                                f"[orig][dubsc]sidechaincompress=threshold=0.02:ratio=5:attack=35:release=380:makeup=1[orig_duck];"
                                f"[orig_duck][dub]amix=inputs=2:duration=longest:dropout_transition=0:normalize=0,"
                                f"alimiter=limit=0.97[aout]"
                            )
                        else:
                            fc = (
                                f"[0:a]volume={orig_vol:.3f}[orig];"
                                f"[1:a]volume={d_vol:.3f}[dub];"
                                f"[orig][dub]amix=inputs=2:duration=longest:dropout_transition=0:normalize=0[aout]"
                            )
                        cmd += ["-filter_complex", fc, "-map", "0:v:0", "-map", "[aout]"]
                    else:
                        if abs(d_vol - 1.0) > 0.01:
                            cmd += ["-filter_complex", f"[1:a]volume={d_vol:.3f}[aout]", "-map", "0:v:0", "-map", "[aout]"]
                        else:
                            cmd += ["-map", "0:v:0", "-map", "1:a:0"]

                    if copy_video:
                        cmd += ["-c:v", "copy"]
                    else:
                        cmd += ["-c:v", "libx264", "-preset", "veryfast", "-crf", "22", "-pix_fmt", "yuv420p"]
                    cmd += ["-c:a", "aac", "-b:a", "192k", "-movflags", "+faststart", "-shortest", str(out_mp4)]
                    return subprocess.run(cmd, capture_output=True, text=True)

                res = _run_mux(copy_video=True)
                if res.returncode != 0 or not out_mp4.is_file():
                    res = _run_mux(copy_video=False)
                if res.returncode != 0 or not out_mp4.is_file():
                    raise RuntimeError(f"Lỗi ffmpeg khi ghép video: {res.stderr.strip()}")

                out_meta = probe_video(out_mp4)
                video_item = self.history.add(
                    src_path=out_mp4,
                    kind="video_dub",
                    title=title or f"Video lồng tiếng ({total} câu)",
                    voice=voice,
                    text_preview=timing_note,
                    duration=out_meta.get("duration") or track_dur,
                    sample_rate=sr_used,
                    fmt="mp4",
                    media_type="video",
                    peaks=peaks,
                    extra={
                        "cue_count": total,
                        "original_volume": orig_vol,
                        "audio_item_id": audio_item["id"],
                    },
                )

        return {
            "audio": audio_item,
            "video": video_item,
            "cue_count": total,
            "pushed_cues": pushed,
            "max_shift_sec": round(max_shift, 2),
            "timing_note": timing_note,
            "elapsed": round(time.time() - t0, 1),
        }

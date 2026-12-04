"""Audiobook & Web Truyện Đọc MP3 batch exporter (chapters → MP3s + playlist.json + ZIP)."""
from __future__ import annotations

import json
import re
import time
import unicodedata
import uuid
import zipfile
from pathlib import Path
from typing import Any, Callable, Dict, List, Optional

import numpy as np

from backend.audio_ops import compute_waveform_peaks, save_audio_file
from backend.engine import StudioEngineManager
from backend.history import HistoryStore, studio_home


_CHAPTER_HEADER_RE = re.compile(
    r"^(?:#{1,3}\s+|(?:chương|chuong|hồi|hoi|phần|phan|tập|tap|chapter|part|episode)\s+\d+[^\n]*|={3,}|-{3,})",
    re.IGNORECASE | re.MULTILINE,
)


def slugify(text: str, fallback: str = "chuong") -> str:
    s = unicodedata.normalize("NFD", text or "")
    s = "".join(ch for ch in s if unicodedata.category(ch) != "Mn")
    s = s.replace("đ", "d").replace("Đ", "D")
    s = re.sub(r"[^a-zA-Z0-9]+", "-", s.lower()).strip("-")
    return (s[:60] or fallback)


def split_into_chapters(raw_text: str) -> List[Dict[str, str]]:
    """Auto-split a long Vietnamese story/novel into structured chapters."""
    text = (raw_text or "").replace("\r\n", "\n").strip()
    if not text:
        return []

    matches = list(_CHAPTER_HEADER_RE.finditer(text))
    if not matches:
        return [{"title": "Chương 1", "text": text}]

    chapters: List[Dict[str, str]] = []
    # Any preface before first header
    pre = text[: matches[0].start()].strip()
    if len(pre) >= 20:
        chapters.append({"title": "Lời mở đầu", "text": pre})

    for i, m in enumerate(matches):
        start = m.start()
        end = matches[i + 1].start() if i + 1 < len(matches) else len(text)
        block = text[start:end].strip()
        lines = block.split("\n")
        first = lines[0].strip()
        if re.fullmatch(r"[-=]{3,}", first):
            title = f"Chương {len(chapters) + 1}"
            body = "\n".join(lines[1:]).strip()
        else:
            title = re.sub(r"^#{1,3}\s*", "", first).strip()
            body = "\n".join(lines[1:]).strip()
        if body:
            chapters.append({"title": title or f"Chương {len(chapters) + 1}", "text": body})
        elif title and not re.fullmatch(r"[-=]{3,}", first):
            chapters.append({"title": title, "text": title})

    return chapters or [{"title": "Chương 1", "text": text}]


class AudiobookExporter:
    def __init__(self, engine: StudioEngineManager, history: HistoryStore) -> None:
        self.engine = engine
        self.history = history
        self.root = studio_home() / "audiobooks"
        self.root.mkdir(parents=True, exist_ok=True)

    def render_book(
        self,
        *,
        book_title: str,
        author: str,
        voice: str,
        dialogue_voice: Optional[str] = None,
        chapters: List[Dict[str, str]],
        bitrate: str = "128k",
        normalize_lufs: bool = True,
        mastering: str = "none",
        bgm_path: Optional[Path] = None,
        bgm_volume: float = 0.16,
        bgm_ducking: bool = True,
        read_chapter_title: bool = True,
        title_pause_sec: float = 0.8,
        temperature: float = 0.8,
        cancel_event=None,
        emit: Optional[Callable[[Dict[str, Any]], None]] = None,
    ) -> Dict[str, Any]:
        clean_chapters = [
            {"title": (c.get("title") or f"Chương {i+1}").strip(), "text": (c.get("text") or "").strip()}
            for i, c in enumerate(chapters)
            if (c.get("text") or "").strip()
        ]
        if not clean_chapters:
            raise ValueError("Chưa có nội dung chương nào để xuất.")

        book_id = uuid.uuid4().hex[:10]
        book_slug = slugify(book_title, "truyen-doc")
        book_dir = self.root / f"{book_id}_{book_slug}"
        book_dir.mkdir(parents=True, exist_ok=True)

        t0 = time.time()
        rendered_chapters: List[Dict[str, Any]] = []
        total_ch = len(clean_chapters)
        sr_used = 48000

        for idx, ch in enumerate(clean_chapters, 1):
            if cancel_event and cancel_event.is_set():
                raise InterruptedError("Đã dừng xuất truyện.")
            title = ch["title"]
            body = ch["text"]

            if emit:
                emit({
                    "type": "progress",
                    "chapter_index": idx,
                    "chapter_total": total_ch,
                    "chapter_title": title,
                    "percent": round(((idx - 1) / total_ch) * 100, 1),
                    "message": f"Đang đọc {title} ({idx}/{total_ch})...",
                })

            parts: List[np.ndarray] = []
            if read_chapter_title and title:
                t_wav, sr_used = self.engine.synthesize_text_progress(
                    text=title,
                    voice=voice,
                    temperature=temperature,
                    cancel_event=cancel_event,
                )
                parts.append(t_wav)
                parts.append(np.zeros(int(sr_used * max(0.2, float(title_pause_sec))), dtype=np.float32))

            def _chunk_cb(ci: int, ct: int, snippet: str):
                if emit:
                    base_p = (idx - 1) / total_ch
                    frac = (ci / max(ct, 1)) / total_ch
                    emit({
                        "type": "progress",
                        "chapter_index": idx,
                        "chapter_total": total_ch,
                        "chapter_title": title,
                        "chunk_index": ci,
                        "chunk_total": ct,
                        "percent": round((base_p + frac) * 100, 1),
                        "message": f"{title} ({idx}/{total_ch}) · đoạn {ci}/{ct}",
                    })

            d_voice = (dialogue_voice or "").strip()
            if d_voice and d_voice != voice:
                from backend.ebook import split_novel_dialogue_segments
                segs = split_novel_dialogue_segments(body)
                if not segs:
                    segs = [{"role": "narrator", "text": body}]
                seg_total = len(segs)
                for s_idx, seg in enumerate(segs, 1):
                    if cancel_event and cancel_event.is_set():
                        raise InterruptedError("Đã dừng xuất truyện.")
                    seg_voice = d_voice if seg["role"] == "dialogue" else voice
                    _chunk_cb(s_idx, seg_total, seg["text"][:48])
                    s_wav, sr_used = self.engine.synthesize_text_progress(
                        text=seg["text"],
                        voice=seg_voice,
                        temperature=temperature,
                        cancel_event=cancel_event,
                    )
                    parts.append(s_wav)
                    if s_idx < seg_total:
                        parts.append(np.zeros(int(sr_used * 0.14), dtype=np.float32))
            else:
                b_wav, sr_used = self.engine.synthesize_text_progress(
                    text=body,
                    voice=voice,
                    temperature=temperature,
                    cancel_event=cancel_event,
                    progress_cb=_chunk_cb,
                )
                parts.append(b_wav)
            full_wav = np.concatenate(parts) if len(parts) > 1 else parts[0]

            fname = f"{idx:03d}_{slugify(title, f'chuong-{idx}')}.mp3"
            mp3_path = book_dir / fname
            save_audio_file(
                full_wav,
                sr_used,
                mp3_path,
                fmt="mp3",
                bitrate=bitrate,
                normalize_lufs=normalize_lufs,
                mastering=mastering,
                bgm_path=bgm_path,
                bgm_volume=bgm_volume,
                bgm_ducking=bgm_ducking,
                metadata={
                    "title": title,
                    "artist": author or voice,
                    "album": book_title or "VieNeu Truyện Đọc",
                    "track": f"{idx}/{total_ch}",
                    "comment": "Generated by VieNeu Studio",
                },
            )
            dur = round(len(full_wav) / sr_used, 2)
            peaks = compute_waveform_peaks(mp3_path, bars=100)
            ch_info = {
                "index": idx,
                "title": title,
                "filename": fname,
                "url": f"/api/media/audiobooks/{book_dir.name}/{fname}",
                "duration": dur,
                "size_bytes": mp3_path.stat().st_size,
                "char_count": len(body),
                "peaks": peaks,
            }
            rendered_chapters.append(ch_info)

            # Also add single chapter to history if only 1 chapter, or keep whole zip in history below
            if emit:
                emit({"type": "chapter_done", "chapter": ch_info})

        total_dur = round(sum(c["duration"] for c in rendered_chapters), 2)
        manifest = {
            "id": book_id,
            "title": book_title or "Truyện đọc mới",
            "author": author or "",
            "voice": voice,
            "bitrate": bitrate,
            "normalize_lufs": normalize_lufs,
            "created_at": time.time(),
            "total_duration": total_dur,
            "chapter_count": len(rendered_chapters),
            "chapters": [
                {
                    "index": c["index"],
                    "title": c["title"],
                    "file": c["filename"],
                    "duration": c["duration"],
                    "size_bytes": c["size_bytes"],
                }
                for c in rendered_chapters
            ],
        }
        manifest_path = book_dir / "playlist.json"
        manifest_path.write_text(json.dumps(manifest, ensure_ascii=False, indent=2), encoding="utf-8")

        zip_name = f"{book_slug}.zip"
        zip_path = book_dir / zip_name
        with zipfile.ZipFile(zip_path, "w", compression=zipfile.ZIP_DEFLATED) as zf:
            zf.write(manifest_path, arcname="playlist.json")
            for c in rendered_chapters:
                zf.write(book_dir / c["filename"], arcname=c["filename"])

        # Add first chapter to history for quick replay, or whole zip reference
        if rendered_chapters:
            first_ch = rendered_chapters[0]
            self.history.add(
                src_path=book_dir / first_ch["filename"],
                kind="audiobook",
                title=f"{book_title or 'Truyện đọc'} ({len(rendered_chapters)} chương · MP3)",
                voice=voice,
                text_preview=f"{first_ch['title']} — Tổng {total_dur/60:.1f} phút ({bitrate})",
                duration=first_ch["duration"],
                sample_rate=sr_used,
                fmt="mp3",
                media_type="audio",
                peaks=first_ch["peaks"],
                extra={"zip_url": f"/api/media/audiobooks/{book_dir.name}/{zip_name}", "chapter_count": len(rendered_chapters)},
            )

        return {
            "book_id": book_id,
            "folder": book_dir.name,
            "title": manifest["title"],
            "author": manifest["author"],
            "voice": voice,
            "total_duration": total_dur,
            "elapsed": round(time.time() - t0, 1),
            "zip_url": f"/api/media/audiobooks/{book_dir.name}/{zip_name}",
            "manifest_url": f"/api/media/audiobooks/{book_dir.name}/playlist.json",
            "chapters": rendered_chapters,
        }

    def resolve_file(self, folder: str, filename: str) -> Optional[Path]:
        safe_folder = Path(folder).name
        safe_file = Path(filename).name
        p = self.root / safe_folder / safe_file
        return p if p.is_file() else None

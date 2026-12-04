"""Batch CSV / JSONL synthesis exporter (many rows → ZIP of MP3/WAV + manifest.json)."""
from __future__ import annotations

import csv
import io
import json
import re
import time
import uuid
import zipfile
from pathlib import Path
from typing import Any, Callable, Dict, List, Optional

from backend.audio_ops import compute_waveform_peaks, save_audio_file
from backend.engine import StudioEngineManager
from backend.history import HistoryStore, studio_home


def _safe_stem(name: str, fallback: str) -> str:
    s = Path(str(name or "")).stem.strip()
    s = re.sub(r"[^a-zA-Z0-9_\-\.]+", "_", s).strip("._")
    return (s[:80] or fallback)


def parse_batch_input(raw_text: str, default_voice: str = "") -> List[Dict[str, Any]]:
    """Parse CSV (`filename,voice,text` or `id,voice,text`) or JSONL into normalized rows."""
    text = (raw_text or "").replace("\r\n", "\n").strip()
    if not text:
        return []

    rows: List[Dict[str, Any]] = []
    # Auto-detect JSONL if first non-empty line starts with '{'
    first_line = next((ln.strip() for ln in text.splitlines() if ln.strip()), "")
    if first_line.startswith("{"):
        for idx, line in enumerate(text.splitlines(), 1):
            ln = line.strip()
            if not ln:
                continue
            obj = json.loads(ln)
            body = str(obj.get("text") or obj.get("input") or "").strip()
            if not body:
                continue
            fname = _safe_stem(str(obj.get("filename") or obj.get("id") or ""), f"row_{idx:04d}")
            rows.append({
                "index": len(rows) + 1,
                "filename": fname,
                "voice": str(obj.get("voice") or default_voice).strip(),
                "text": body,
                "temperature": float(obj.get("temperature") or 0.8),
            })
        return rows

    # CSV parsing (supports comma, semicolon, tab, or pipe)
    sample = "\n".join(text.splitlines()[:5])
    delimiter = ","
    for cand in ("\t", "|", ";", ","):
        if cand in sample:
            if cand != "," or "," in sample:
                try:
                    dialect = csv.Sniffer().sniff(sample, delimiters=",;\t|")
                    delimiter = dialect.delimiter
                    break
                except Exception:
                    if cand in first_line:
                        delimiter = cand
                        break

    reader = csv.reader(io.StringIO(text), delimiter=delimiter)
    raw_rows = [r for r in reader if any(cell.strip() for cell in r)]
    if not raw_rows:
        return []

    # Check header row
    header = [c.strip().lower() for c in raw_rows[0]]
    has_header = any(h in ("text", "input", "transcript", "content", "filename", "id", "voice") for h in header)
    data_rows = raw_rows[1:] if has_header else raw_rows

    col_map: Dict[str, int] = {}
    if has_header:
        for i, h in enumerate(header):
            if h in ("filename", "file", "id", "name", "key") and "filename" not in col_map:
                col_map["filename"] = i
            elif h in ("voice", "speaker") and "voice" not in col_map:
                col_map["voice"] = i
            elif h in ("text", "input", "transcript", "content", "prompt") and "text" not in col_map:
                col_map["text"] = i
            elif h in ("temperature", "temp") and "temperature" not in col_map:
                col_map["temperature"] = i

    for idx, r in enumerate(data_rows, 1):
        if has_header and "text" in col_map:
            body = r[col_map["text"]].strip() if col_map["text"] < len(r) else ""
            fname_raw = r[col_map["filename"]].strip() if "filename" in col_map and col_map["filename"] < len(r) else ""
            voice_raw = r[col_map["voice"]].strip() if "voice" in col_map and col_map["voice"] < len(r) else ""
            temp_raw = r[col_map["temperature"]].strip() if "temperature" in col_map and col_map["temperature"] < len(r) else ""
        else:
            # Positional heuristic:
            # 1 col: text
            # 2 cols: filename, text
            # 3+ cols: filename, voice, text
            if len(r) == 1:
                fname_raw, voice_raw, body, temp_raw = "", "", r[0].strip(), ""
            elif len(r) == 2:
                fname_raw, voice_raw, body, temp_raw = r[0].strip(), "", r[1].strip(), ""
            else:
                fname_raw, voice_raw, body = r[0].strip(), r[1].strip(), r[2].strip()
                temp_raw = r[3].strip() if len(r) > 3 else ""

        if not body:
            continue
        try:
            temp = float(temp_raw) if temp_raw else 0.8
        except ValueError:
            temp = 0.8
        rows.append({
            "index": len(rows) + 1,
            "filename": _safe_stem(fname_raw, f"item_{idx:04d}"),
            "voice": voice_raw or default_voice,
            "text": body,
            "temperature": max(0.1, min(1.5, temp)),
        })
    return rows


class BatchExporter:
    def __init__(self, engine: StudioEngineManager, history: HistoryStore) -> None:
        self.engine = engine
        self.history = history
        self.root = studio_home() / "batches"
        self.root.mkdir(parents=True, exist_ok=True)

    def resolve_file(self, folder: str, filename: str) -> Optional[Path]:
        p = self.root / Path(folder).name / Path(filename).name
        return p if p.is_file() else None

    def render_batch(
        self,
        *,
        title: str,
        rows: List[Dict[str, Any]],
        default_voice: str,
        fmt: str = "mp3",
        bitrate: str = "128k",
        mastering: str = "none",
        normalize_lufs: bool = True,
        cancel_event=None,
        emit: Optional[Callable[[Dict[str, Any]], None]] = None,
    ) -> Dict[str, Any]:
        clean_rows = [r for r in rows if str(r.get("text") or "").strip()]
        if not clean_rows:
            raise ValueError("Batch list is empty.")

        batch_id = uuid.uuid4().hex[:10]
        batch_dir = self.root / f"batch_{batch_id}"
        batch_dir.mkdir(parents=True, exist_ok=True)

        ext = "mp3" if (fmt or "mp3").lower() == "mp3" else "wav"
        t0 = time.time()
        total = len(clean_rows)
        results: List[Dict[str, Any]] = []
        used_names: Dict[str, int] = {}
        sr_used = 48000

        for idx, row in enumerate(clean_rows, 1):
            if cancel_event and cancel_event.is_set():
                raise InterruptedError("Batch synthesis cancelled.")

            base = _safe_stem(str(row.get("filename") or ""), f"item_{idx:04d}")
            count = used_names.get(base, 0)
            used_names[base] = count + 1
            unique_base = f"{base}_{count}" if count > 0 else base
            fname = f"{unique_base}.{ext}"
            voice = str(row.get("voice") or default_voice).strip() or default_voice
            body = str(row.get("text") or "").strip()
            temp = float(row.get("temperature") or 0.8)

            if emit:
                emit({
                    "type": "progress",
                    "row_index": idx,
                    "row_total": total,
                    "percent": round(((idx - 1) / total) * 95, 1),
                    "message": f"[{idx}/{total}] {fname} ({voice}): {body[:48]}",
                })

            wav, sr_used = self.engine.synthesize_text_progress(
                text=body,
                voice=voice,
                temperature=temp,
                cancel_event=cancel_event,
            )
            out_path = batch_dir / fname
            save_audio_file(
                wav,
                sr_used,
                out_path,
                fmt=ext,
                bitrate=bitrate,
                normalize_lufs=normalize_lufs,
                mastering=mastering,
                metadata={"title": unique_base, "artist": voice, "album": title or "VieNeu Batch"},
            )
            dur = round(len(wav) / sr_used, 2)
            item_info = {
                "index": idx,
                "filename": fname,
                "voice": voice,
                "text": body,
                "duration": dur,
                "size_bytes": out_path.stat().st_size,
                "url": f"/api/media/batches/{batch_dir.name}/{fname}",
            }
            results.append(item_info)
            if emit:
                emit({"type": "row_done", "row": item_info})

        total_dur = round(sum(r["duration"] for r in results), 2)
        manifest = {
            "id": batch_id,
            "title": title or f"Batch ({total} items)",
            "format": ext,
            "bitrate": bitrate,
            "mastering": mastering,
            "count": len(results),
            "total_duration": total_dur,
            "created_at": time.time(),
            "items": results,
        }
        manifest_path = batch_dir / "manifest.json"
        manifest_path.write_text(json.dumps(manifest, ensure_ascii=False, indent=2), encoding="utf-8")

        zip_name = f"batch_{batch_id}.zip"
        zip_path = batch_dir / zip_name
        with zipfile.ZipFile(zip_path, "w", compression=zipfile.ZIP_DEFLATED) as zf:
            zf.write(manifest_path, arcname="manifest.json")
            for r in results:
                zf.write(batch_dir / r["filename"], arcname=r["filename"])

        if results:
            first_file = batch_dir / results[0]["filename"]
            peaks = compute_waveform_peaks(first_file, bars=100)
            self.history.add(
                src_path=first_file,
                kind="batch",
                title=f"{title or 'Batch Export'} ({len(results)} files · {ext.upper()})",
                voice=results[0]["voice"],
                text_preview=f"{results[0]['filename']}: {results[0]['text'][:100]}",
                duration=results[0]["duration"],
                sample_rate=sr_used,
                fmt=ext,
                media_type="audio",
                peaks=peaks,
                extra={
                    "zip_url": f"/api/media/batches/{batch_dir.name}/{zip_name}",
                    "item_count": len(results),
                    "total_duration": total_dur,
                },
            )

        return {
            "batch_id": batch_id,
            "folder": batch_dir.name,
            "title": manifest["title"],
            "count": len(results),
            "total_duration": total_dur,
            "zip_url": f"/api/media/batches/{batch_dir.name}/{zip_name}",
            "zip_size": zip_path.stat().st_size,
            "items": results,
            "elapsed": round(time.time() - t0, 1),
        }

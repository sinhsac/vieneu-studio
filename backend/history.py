"""Persistent local audio/video generation history for VieNeu Studio."""
from __future__ import annotations

import json
import os
import shutil
import threading
import time
import uuid
from pathlib import Path
from typing import Any, Dict, List, Optional


def studio_home() -> Path:
    base = Path(os.environ.get("VIENEU_HOME") or (Path.home() / ".vieneu"))
    p = base / "studio"
    p.mkdir(parents=True, exist_ok=True)
    return p


class HistoryStore:
    def __init__(self) -> None:
        self.root = studio_home() / "history"
        self.root.mkdir(parents=True, exist_ok=True)
        self.index_path = self.root / "index.json"
        self._lock = threading.Lock()
        self._items: List[Dict[str, Any]] = self._load()

    def _load(self) -> List[Dict[str, Any]]:
        if not self.index_path.is_file():
            return []
        try:
            data = json.loads(self.index_path.read_text(encoding="utf-8"))
            if isinstance(data, list):
                return [x for x in data if (self.root / x.get("filename", "")).is_file()]
        except Exception:
            pass
        return []

    def _save(self) -> None:
        tmp = self.index_path.with_suffix(".tmp")
        tmp.write_text(json.dumps(self._items, ensure_ascii=False, indent=2), encoding="utf-8")
        os.replace(tmp, self.index_path)

    def add(
        self,
        *,
        src_path: str | Path,
        kind: str,  # "tts" | "dialogue" | "audiobook" | "srt" | "video_dub"
        title: str,
        voice: str = "",
        text_preview: str = "",
        duration: float = 0.0,
        sample_rate: int = 48000,
        fmt: str = "wav",
        media_type: str = "audio",  # "audio" | "video" | "zip"
        peaks: Optional[List[float]] = None,
        extra: Optional[Dict[str, Any]] = None,
    ) -> Dict[str, Any]:
        item_id = uuid.uuid4().hex[:12]
        ext = Path(src_path).suffix.lstrip(".") or fmt
        filename = f"{item_id}.{ext}"
        dst = self.root / filename
        if Path(src_path).resolve() != dst.resolve():
            shutil.copy2(str(src_path), str(dst))
        item: Dict[str, Any] = {
            "id": item_id,
            "kind": kind,
            "title": (title or "Bản thu mới").strip()[:120],
            "voice": voice,
            "text_preview": (text_preview or "").strip()[:400],
            "duration": round(float(duration), 2),
            "sample_rate": int(sample_rate),
            "format": ext.lower(),
            "media_type": media_type,
            "filename": filename,
            "size_bytes": dst.stat().st_size,
            "created_at": time.time(),
            "peaks": peaks or [],
            "extra": extra or {},
        }
        with self._lock:
            self._items.insert(0, item)
            # Keep up to 300 most recent items
            if len(self._items) > 300:
                removed = self._items[300:]
                self._items = self._items[:300]
                for r in removed:
                    (self.root / r.get("filename", "")).unlink(missing_ok=True)
            self._save()
        return self._public(item)

    def _public(self, item: Dict[str, Any]) -> Dict[str, Any]:
        out = dict(item)
        out["url"] = f"/api/media/history/{item['filename']}"
        return out

    def list(self, kind: Optional[str] = None, query: Optional[str] = None) -> List[Dict[str, Any]]:
        with self._lock:
            items = list(self._items)
        if kind and kind != "all":
            items = [x for x in items if x.get("kind") == kind]
        if query:
            q = query.strip().lower()
            items = [
                x for x in items
                if q in (x.get("title") or "").lower()
                or q in (x.get("voice") or "").lower()
                or q in (x.get("text_preview") or "").lower()
            ]
        return [self._public(x) for x in items]

    def get(self, item_id: str) -> Optional[Dict[str, Any]]:
        with self._lock:
            for x in self._items:
                if x["id"] == item_id:
                    return self._public(x)
        return None

    def file_path(self, filename: str) -> Optional[Path]:
        safe = Path(filename).name
        p = self.root / safe
        return p if p.is_file() else None

    def delete(self, item_id: str) -> bool:
        with self._lock:
            idx = next((i for i, x in enumerate(self._items) if x["id"] == item_id), None)
            if idx is None:
                return False
            item = self._items.pop(idx)
            self._save()
        (self.root / item.get("filename", "")).unlink(missing_ok=True)
        return True

    def clear(self) -> int:
        with self._lock:
            n = len(self._items)
            for item in self._items:
                (self.root / item.get("filename", "")).unlink(missing_ok=True)
            self._items = []
            self._save()
        return n

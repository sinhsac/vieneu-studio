"""Reusable Background Music (BGM) track store for Podcast, Audiobook & Video Dubbing."""
from __future__ import annotations

import json
import shutil
import threading
import time
import uuid
from pathlib import Path
from typing import Any, Dict, List, Optional

from backend.audio_ops import probe_video
from backend.history import studio_home


class BgmLibrary:
    """Thread-safe JSON-indexed BGM audio library stored under studio_home()/bgm."""

    ALLOWED_EXTS = {".mp3", ".wav", ".m4a", ".ogg", ".flac", ".aac", ".opus"}

    def __init__(self) -> None:
        self._lock = threading.RLock()
        self.root = studio_home() / "bgm"
        self.root.mkdir(parents=True, exist_ok=True)
        self.index_path = self.root / "index.json"
        self._items: List[Dict[str, Any]] = []
        self._load()

    def _load(self) -> None:
        if not self.index_path.is_file():
            self._items = []
            return
        try:
            raw = json.loads(self.index_path.read_text(encoding="utf-8"))
            if isinstance(raw, list):
                self._items = [x for x in raw if isinstance(x, dict) and (self.root / str(x.get("filename", ""))).is_file()]
        except Exception:
            self._items = []

    def _save(self) -> None:
        tmp = self.index_path.with_suffix(".tmp")
        tmp.write_text(json.dumps(self._items, ensure_ascii=False, indent=2), encoding="utf-8")
        tmp.replace(self.index_path)

    def list(self) -> List[Dict[str, Any]]:
        with self._lock:
            return [dict(x) for x in self._items]

    def add(self, src_path: Path, orig_name: str, label: str = "") -> Dict[str, Any]:
        ext = Path(orig_name).suffix.lower()
        if ext not in self.ALLOWED_EXTS:
            ext = ".mp3"
        bgm_id = uuid.uuid4().hex[:10]
        fname = f"bgm_{bgm_id}{ext}"
        dst = self.root / fname
        shutil.copy2(str(src_path), str(dst))
        meta = probe_video(dst)
        item = {
            "id": bgm_id,
            "name": (label or Path(orig_name).stem or f"BGM {bgm_id}").strip(),
            "orig_name": orig_name,
            "filename": fname,
            "url": f"/api/media/bgm/{fname}",
            "duration": float(meta.get("duration") or 0.0),
            "size_bytes": dst.stat().st_size,
            "created_at": time.time(),
        }
        with self._lock:
            self._items.insert(0, item)
            self._save()
        return item

    def resolve_id(self, bgm_id: Optional[str]) -> Optional[Path]:
        if not bgm_id:
            return None
        with self._lock:
            for item in self._items:
                if item["id"] == bgm_id:
                    p = self.root / item["filename"]
                    return p if p.is_file() else None
        return None

    def resolve_filename(self, filename: str) -> Optional[Path]:
        p = self.root / Path(filename).name
        return p if p.is_file() else None

    def delete(self, bgm_id: str) -> bool:
        with self._lock:
            target = next((x for x in self._items if x["id"] == bgm_id), None)
            if not target:
                return False
            (self.root / target["filename"]).unlink(missing_ok=True)
            self._items = [x for x in self._items if x["id"] != bgm_id]
            self._save()
            return True

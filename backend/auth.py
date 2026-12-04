"""API Key management & OpenAI-compatible usage analytics for VieNeu Studio."""
from __future__ import annotations

import hashlib
import json
import os
import secrets
import threading
import time
import uuid
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

from backend.history import studio_home


def _hash_key(raw: str) -> str:
    return hashlib.sha256(raw.encode("utf-8")).hexdigest()


def _mask_key(raw: str) -> str:
    if len(raw) <= 12:
        return raw[:4] + "..."
    return f"{raw[:10]}...{raw[-4:]}"


class ApiKeyStore:
    """Manages Bearer API keys (env VIENEU_API_KEY + UI-generated keys) & recent usage logs."""

    MAX_LOGS = 60

    def __init__(self, path: Optional[Path] = None) -> None:
        self._lock = threading.RLock()
        self.path = path or (studio_home() / "api_keys.json")
        self.path.parent.mkdir(parents=True, exist_ok=True)
        self._require_auth: bool = False
        self._keys: List[Dict[str, Any]] = []
        self._logs: List[Dict[str, Any]] = []
        self._load()

    def _env_key(self) -> str:
        return os.environ.get("VIENEU_API_KEY", "").strip()

    def _load(self) -> None:
        if not self.path.is_file():
            return
        try:
            data = json.loads(self.path.read_text(encoding="utf-8"))
            self._require_auth = bool(data.get("require_auth", False))
            self._keys = [x for x in (data.get("keys") or []) if isinstance(x, dict)]
            self._logs = [x for x in (data.get("logs") or []) if isinstance(x, dict)][: self.MAX_LOGS]
        except Exception:
            self._keys = []
            self._logs = []

    def _save(self) -> None:
        payload = {
            "require_auth": self._require_auth,
            "keys": self._keys,
            "logs": self._logs[: self.MAX_LOGS],
        }
        tmp = self.path.with_suffix(".tmp")
        tmp.write_text(json.dumps(payload, ensure_ascii=False, indent=2), encoding="utf-8")
        tmp.replace(self.path)

    def is_auth_enforced(self) -> bool:
        with self._lock:
            if self._env_key():
                return True
            if self._require_auth:
                return True
            return any(k.get("enabled", True) for k in self._keys)

    def verify(self, authorization: Optional[str]) -> Tuple[bool, str]:
        """Verify Bearer token. Returns (ok, caller_label)."""
        token = ""
        if authorization and authorization.lower().startswith("bearer "):
            token = authorization[7:].strip()

        env_k = self._env_key()
        if not self.is_auth_enforced():
            return True, "open"

        if not token:
            return False, ""

        if env_k and secrets.compare_digest(token, env_k):
            return True, "env:VIENEU_API_KEY"

        digest = _hash_key(token)
        with self._lock:
            for k in self._keys:
                if not k.get("enabled", True):
                    continue
                if secrets.compare_digest(k.get("key_hash", ""), digest):
                    k["last_used_at"] = time.time()
                    k["request_count"] = int(k.get("request_count", 0)) + 1
                    self._save()
                    return True, k.get("name") or k.get("prefix") or "key"
        return False, ""

    def record_usage(
        self,
        *,
        endpoint: str,
        caller: str,
        voice: str = "",
        chars: int = 0,
        latency_ms: int = 0,
        fmt: str = "",
        stream: bool = False,
        status: int = 200,
    ) -> None:
        with self._lock:
            if chars > 0 and caller not in ("open", "env:VIENEU_API_KEY"):
                for k in self._keys:
                    if k.get("name") == caller:
                        k["chars_total"] = int(k.get("chars_total", 0)) + int(chars)
                        break
            self._logs.insert(
                0,
                {
                    "id": uuid.uuid4().hex[:8],
                    "ts": time.time(),
                    "endpoint": endpoint,
                    "caller": caller,
                    "voice": voice,
                    "chars": int(chars),
                    "latency_ms": int(latency_ms),
                    "format": fmt,
                    "stream": bool(stream),
                    "status": int(status),
                },
            )
            self._logs = self._logs[: self.MAX_LOGS]
            self._save()

    def create_key(self, name: str) -> Dict[str, Any]:
        raw = f"sk-vieneu-{secrets.token_urlsafe(24)}"
        entry = {
            "id": uuid.uuid4().hex[:10],
            "name": (name or "API Key").strip()[:64],
            "prefix": _mask_key(raw),
            "key_hash": _hash_key(raw),
            "enabled": True,
            "created_at": time.time(),
            "last_used_at": None,
            "request_count": 0,
            "chars_total": 0,
        }
        with self._lock:
            self._keys.insert(0, entry)
            self._save()
        return {
            "raw_key": raw,
            "key": {k: v for k, v in entry.items() if k != "key_hash"},
            **self.summary(),
        }

    def toggle_key(self, key_id: str, enabled: bool) -> Dict[str, Any]:
        with self._lock:
            for k in self._keys:
                if k["id"] == key_id:
                    k["enabled"] = bool(enabled)
                    self._save()
                    return self.summary()
        raise FileNotFoundError(f"API key not found: {key_id}")

    def delete_key(self, key_id: str) -> Dict[str, Any]:
        with self._lock:
            self._keys = [k for k in self._keys if k["id"] != key_id]
            self._save()
            return self.summary()

    def set_require_auth(self, require_auth: bool) -> Dict[str, Any]:
        with self._lock:
            self._require_auth = bool(require_auth)
            self._save()
            return self.summary()

    def clear_logs(self) -> Dict[str, Any]:
        with self._lock:
            self._logs = []
            self._save()
            return self.summary()

    def summary(self) -> Dict[str, Any]:
        with self._lock:
            safe_keys = [{k: v for k, v in item.items() if k != "key_hash"} for item in self._keys]
            return {
                "auth_enforced": self.is_auth_enforced(),
                "has_env_key": bool(self._env_key()),
                "require_auth": self._require_auth,
                "keys": safe_keys,
                "logs": [dict(x) for x in self._logs],
            }

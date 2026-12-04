"""Custom Pronunciation Lexicon (word/phrase/regex substitution before TTS synthesis)."""
from __future__ import annotations

import json
import re
import threading
import uuid
from pathlib import Path
from typing import Any, Dict, List, Optional

from backend.history import studio_home

DEFAULT_STARTER_RULES: List[Dict[str, Any]] = [
    {
        "id": "starter_api",
        "pattern": "API",
        "replacement": "ây pi ai",
        "is_regex": False,
        "case_sensitive": True,
        "whole_word": True,
        "enabled": False,
        "note": "Tech acronym (VI pronunciation)",
    },
    {
        "id": "starter_ai",
        "pattern": "AI",
        "replacement": "ây ai",
        "is_regex": False,
        "case_sensitive": True,
        "whole_word": True,
        "enabled": False,
        "note": "Artificial Intelligence (VI)",
    },
    {
        "id": "starter_tphcm",
        "pattern": "TP.HCM",
        "replacement": "Thành phố Hồ Chí Minh",
        "is_regex": False,
        "case_sensitive": False,
        "whole_word": False,
        "enabled": True,
        "note": "Vietnamese abbreviation",
    },
    {
        "id": "starter_ubnd",
        "pattern": "UBND",
        "replacement": "Ủy ban nhân dân",
        "is_regex": False,
        "case_sensitive": True,
        "whole_word": True,
        "enabled": True,
        "note": "Vietnamese abbreviation",
    },
    {
        "id": "starter_247",
        "pattern": "24/7",
        "replacement": "hai tư trên bảy",
        "is_regex": False,
        "case_sensitive": False,
        "whole_word": False,
        "enabled": True,
        "note": "Common shorthand",
    },
    {
        "id": "starter_k_money",
        "pattern": r"\b(\d+)k\b",
        "replacement": r"\1 nghìn",
        "is_regex": True,
        "case_sensitive": False,
        "whole_word": False,
        "enabled": False,
        "note": "100k -> 100 nghìn",
    },
]


class LexiconStore:
    """Thread-safe JSON-backed custom pronunciation lexicon."""

    def __init__(self, path: Optional[Path] = None) -> None:
        self._lock = threading.RLock()
        self.path = path or (studio_home() / "lexicon.json")
        self.path.parent.mkdir(parents=True, exist_ok=True)
        self._enabled: bool = True
        self._rules: List[Dict[str, Any]] = []
        self._load()

    def _load(self) -> None:
        if not self.path.is_file():
            self._enabled = True
            self._rules = [dict(r) for r in DEFAULT_STARTER_RULES]
            self._save()
            return
        try:
            data = json.loads(self.path.read_text(encoding="utf-8"))
            self._enabled = bool(data.get("enabled", True))
            raw = data.get("rules")
            if isinstance(raw, list):
                self._rules = [self._normalize_rule(r) for r in raw if isinstance(r, dict) and r.get("pattern")]
            else:
                self._rules = []
        except Exception:
            self._enabled = True
            self._rules = [dict(r) for r in DEFAULT_STARTER_RULES]

    def _save(self) -> None:
        payload = {"enabled": self._enabled, "rules": self._rules}
        tmp = self.path.with_suffix(".tmp")
        tmp.write_text(json.dumps(payload, ensure_ascii=False, indent=2), encoding="utf-8")
        tmp.replace(self.path)

    @staticmethod
    def _normalize_rule(rule: Dict[str, Any]) -> Dict[str, Any]:
        pat = str(rule.get("pattern") or "").strip()
        if not pat:
            raise ValueError("Pattern must not be empty.")
        is_regex = bool(rule.get("is_regex", False))
        if is_regex:
            try:
                re.compile(pat)
            except re.error as e:
                raise ValueError(f"Invalid regex '{pat}': {e}")
        return {
            "id": str(rule.get("id") or uuid.uuid4().hex[:10]),
            "pattern": pat,
            "replacement": str(rule.get("replacement") or ""),
            "is_regex": is_regex,
            "case_sensitive": bool(rule.get("case_sensitive", False)),
            "whole_word": bool(rule.get("whole_word", not is_regex)),
            "enabled": bool(rule.get("enabled", True)),
            "note": str(rule.get("note") or "").strip(),
        }

    def get_state(self) -> Dict[str, Any]:
        with self._lock:
            return {
                "enabled": self._enabled,
                "rules": [dict(r) for r in self._rules],
                "active_count": sum(1 for r in self._rules if r.get("enabled")) if self._enabled else 0,
            }

    def set_global_enabled(self, enabled: bool) -> Dict[str, Any]:
        with self._lock:
            self._enabled = bool(enabled)
            self._save()
            return self.get_state()

    def add_rule(self, rule: Dict[str, Any]) -> Dict[str, Any]:
        norm = self._normalize_rule({**rule, "id": uuid.uuid4().hex[:10]})
        with self._lock:
            self._rules.insert(0, norm)
            self._save()
            return {"rule": norm, **self.get_state()}

    def update_rule(self, rule_id: str, patch: Dict[str, Any]) -> Dict[str, Any]:
        with self._lock:
            for idx, r in enumerate(self._rules):
                if r["id"] == rule_id:
                    merged = {**r, **patch, "id": rule_id}
                    norm = self._normalize_rule(merged)
                    self._rules[idx] = norm
                    self._save()
                    return {"rule": norm, **self.get_state()}
        raise FileNotFoundError(f"Lexicon rule not found: {rule_id}")

    def delete_rule(self, rule_id: str) -> Dict[str, Any]:
        with self._lock:
            before = len(self._rules)
            self._rules = [r for r in self._rules if r["id"] != rule_id]
            if len(self._rules) != before:
                self._save()
            return self.get_state()

    def replace_all(self, rules: List[Dict[str, Any]], enabled: Optional[bool] = None) -> Dict[str, Any]:
        normalized = [self._normalize_rule(r) for r in rules if isinstance(r, dict) and str(r.get("pattern") or "").strip()]
        with self._lock:
            self._rules = normalized
            if enabled is not None:
                self._enabled = bool(enabled)
            self._save()
            return self.get_state()

    @staticmethod
    def _compile_rule(rule: Dict[str, Any]) -> re.Pattern[str]:
        flags = 0 if rule.get("case_sensitive") else re.IGNORECASE
        pat = rule["pattern"]
        if rule.get("is_regex"):
            return re.compile(pat, flags)
        escaped = re.escape(pat)
        if rule.get("whole_word"):
            # Unicode-aware word boundary so Vietnamese diacritics work cleanly
            return re.compile(rf"(?<!\w){escaped}(?!\w)", flags)
        return re.compile(escaped, flags)

    def apply(self, text: str, *, force: bool = False) -> str:
        if not text:
            return text
        with self._lock:
            if not self._enabled and not force:
                return text
            rules = [dict(r) for r in self._rules if r.get("enabled")]
        out = text
        for rule in rules:
            try:
                rx = self._compile_rule(rule)
                repl = rule["replacement"]
                if rule.get("is_regex"):
                    out = rx.sub(repl, out)
                else:
                    out = rx.sub(lambda _m, r=repl: r, out)
            except re.error:
                continue
        return out

    def preview(self, text: str) -> Dict[str, Any]:
        with self._lock:
            enabled = self._enabled
            rules = [dict(r) for r in self._rules if r.get("enabled")]
        out = text or ""
        applied: List[Dict[str, Any]] = []
        if enabled and out:
            for rule in rules:
                try:
                    rx = self._compile_rule(rule)
                    repl = rule["replacement"]
                    if rule.get("is_regex"):
                        new_out, count = rx.subn(repl, out)
                    else:
                        new_out, count = rx.subn(lambda _m, r=repl: r, out)
                    if count > 0:
                        applied.append({
                            "id": rule["id"],
                            "pattern": rule["pattern"],
                            "replacement": repl,
                            "count": count,
                        })
                        out = new_out
                except re.error:
                    continue
        return {
            "enabled": enabled,
            "original": text,
            "transformed": out,
            "changed": out != text,
            "applied": applied,
        }

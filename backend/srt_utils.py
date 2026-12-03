"""Self-contained SRT subtitle parser and non-overlapping timeline assembler."""
from __future__ import annotations

import re
from dataclasses import dataclass

import numpy as np

_TIME = re.compile(r"(\d{1,2}):(\d{2}):(\d{2})[,.](\d{1,3})")
_TAG = re.compile(r"<[^>]+>|\{[^}]+\}")


@dataclass
class Cue:
    index: int
    start_ms: int
    end_ms: int
    text: str


def _ms(m: re.Match) -> int:
    h, mi, s, frac = m.groups()
    frac = (frac + "000")[:3]
    return ((int(h) * 60 + int(mi)) * 60 + int(s)) * 1000 + int(frac)


def parse_srt(text: str) -> list[Cue]:
    """Tolerant .srt parser: strips HTML/ASS tags, drops empty cues, sorts by start."""
    text = text.replace("\r\n", "\n").replace("\r", "\n").lstrip("\ufeff")
    cues: list[Cue] = []
    for block in re.split(r"\n\s*\n", text.strip()):
        lines = [l.strip() for l in block.split("\n") if l.strip()]
        if not lines:
            continue
        ti = next((i for i, l in enumerate(lines) if "-->" in l), None)
        if ti is None:
            continue
        ma = _TIME.search(lines[ti])
        after = lines[ti].split("-->", 1)[1]
        mb = _TIME.search(after)
        if not ma or not mb:
            continue
        a = _ms(ma)
        b = _ms(mb)
        body = " ".join(_TAG.sub("", l) for l in lines[ti + 1 :]).strip()
        body = re.sub(r"\s+", " ", body)
        if not body:
            continue
        cues.append(Cue(index=len(cues) + 1, start_ms=a, end_ms=max(b, a + 100), text=body))
    cues.sort(key=lambda c: c.start_ms)
    for i, c in enumerate(cues):
        c.index = i + 1
    return cues


def lay_on_timeline(clips: list[np.ndarray], cues: list[Cue], sr: int) -> tuple[np.ndarray, int, float]:
    """Place clips at their cue starts; overrun clips push later cues without overlap."""
    starts: list[int] = []
    pushed, max_shift = 0, 0.0
    cursor = 0
    for c, w in zip(cues, clips):
        want = int(c.start_ms * sr / 1000)
        at = max(want, cursor)
        if at > want:
            pushed += 1
            max_shift = max(max_shift, (at - want) / sr)
        starts.append(at)
        cursor = at + len(w)
    total = max((s + len(w) for s, w in zip(starts, clips)), default=0)
    out = np.zeros(total + sr // 2, dtype=np.float32)
    for s, w in zip(starts, clips):
        out[s : s + len(w)] += w
    return out, pushed, max_shift


def concatenate(clips: list[np.ndarray], sr: int, gap_s: float = 0.5) -> np.ndarray:
    gap = np.zeros(int(gap_s * sr), dtype=np.float32)
    parts: list[np.ndarray] = []
    for i, w in enumerate(clips):
        if i:
            parts.append(gap)
        parts.append(w)
    return np.concatenate(parts) if parts else np.zeros(sr, dtype=np.float32)

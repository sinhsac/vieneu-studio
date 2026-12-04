"""Audio, media, text extraction, and quality-analysis utilities for VieNeu Studio."""
from __future__ import annotations

import html
import os
import re
import shutil
import subprocess
import tempfile
import urllib.request
from html.parser import HTMLParser
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple
from urllib.parse import urlparse

import numpy as np
import soundfile as sf


def has_ffmpeg() -> bool:
    return shutil.which("ffmpeg") is not None


def has_ffprobe() -> bool:
    return shutil.which("ffprobe") is not None


def convert_to_wav(
    src_path: str | Path,
    dst_path: str | Path,
    *,
    sample_rate: Optional[int] = None,
    mono: bool = True,
) -> Path:
    """Convert any audio/video file (webm, mp3, m4a, ogg, mp4, wav...) to PCM WAV."""
    src = Path(src_path)
    dst = Path(dst_path)
    dst.parent.mkdir(parents=True, exist_ok=True)

    if has_ffmpeg():
        cmd = ["ffmpeg", "-y", "-hide_banner", "-loglevel", "error", "-i", str(src), "-vn"]
        if mono:
            cmd += ["-ac", "1"]
        if sample_rate:
            cmd += ["-ar", str(int(sample_rate))]
        cmd += ["-c:a", "pcm_s16le", str(dst)]
        res = subprocess.run(cmd, capture_output=True, text=True)
        if res.returncode == 0 and dst.exists() and dst.stat().st_size > 44:
            return dst

    # Fallback via soundfile + soxr
    wav, sr = sf.read(str(src), dtype="float32", always_2d=True)
    if mono:
        wav = wav.mean(axis=1)
    if sample_rate and sr != sample_rate:
        import soxr
        wav = soxr.resample(wav, sr, sample_rate)
        sr = sample_rate
    sf.write(str(dst), wav, sr, subtype="PCM_16")
    return dst


MASTERING_PRESETS: Dict[str, Dict[str, Any]] = {
    "none": {
        "id": "none",
        "label_vi": "Gốc (Không xử lý)",
        "label_en": "Original (Off)",
        "af": "",
    },
    "podcast": {
        "id": "podcast",
        "label_vi": "Podcast (-16 LUFS · Ấm & Rõ)",
        "label_en": "Podcast (-16 LUFS · Warm & Clear)",
        "af": "highpass=f=70,acompressor=threshold=-20dB:ratio=2.5:attack=15:release=180:makeup=2,loudnorm=I=-16:TP=-1.5:LRA=11",
    },
    "youtube": {
        "id": "youtube",
        "label_vi": "YouTube / Video (-14 LUFS · Nổi bật)",
        "label_en": "YouTube / Video (-14 LUFS · Punchy)",
        "af": "highpass=f=75,acompressor=threshold=-18dB:ratio=3:attack=10:release=150:makeup=2.5,loudnorm=I=-14:TP=-1.0:LRA=9",
    },
    "broadcast": {
        "id": "broadcast",
        "label_vi": "Phát thanh (-16 LUFS · Đều giọng)",
        "label_en": "Broadcast (-16 LUFS · Even Level)",
        "af": "highpass=f=80,dynaudnorm=f=150:g=15:p=0.9,loudnorm=I=-16:TP=-1.5:LRA=8",
    },
}


def save_audio_file(
    wav: np.ndarray,
    sr: int,
    dst_path: str | Path,
    *,
    fmt: str = "wav",
    bitrate: str = "128k",
    normalize_lufs: bool = False,
    mastering: str = "none",
    bgm_path: Optional[str | Path] = None,
    bgm_volume: float = 0.18,
    bgm_ducking: bool = True,
    bgm_fade_sec: float = 1.5,
    metadata: Optional[Dict[str, str]] = None,
) -> Path:
    """Save mono/stereo float waveform to WAV or MP3 with optional mastering, BGM auto-ducking & ID3 tags."""
    dst = Path(dst_path)
    dst.parent.mkdir(parents=True, exist_ok=True)
    arr = np.asarray(wav, dtype=np.float32)
    if arr.size == 0:
        arr = np.zeros(int(sr * 0.25), dtype=np.float32)
    peak = float(np.abs(arr).max())
    if peak > 0.98:
        arr = arr * (0.98 / peak)

    fmt_l = fmt.lower().strip(".")
    master_key = (mastering or "none").lower().strip()
    if master_key not in MASTERING_PRESETS:
        master_key = "none"
    master_af = MASTERING_PRESETS[master_key]["af"]
    if not master_af and normalize_lufs:
        master_af = "loudnorm=I=-16:TP=-1.5:LRA=11"

    bgm_file = Path(bgm_path) if bgm_path else None
    use_bgm = bool(bgm_file and bgm_file.is_file())
    needs_ffmpeg = (fmt_l == "mp3") or bool(master_af) or use_bgm or bool(metadata)

    if needs_ffmpeg and has_ffmpeg():
        with tempfile.NamedTemporaryFile(suffix=".wav", delete=False) as tmp:
            tmp_wav = Path(tmp.name)
        try:
            sf.write(str(tmp_wav), arr, sr, subtype="PCM_16")
            dur_sec = max(0.3, len(arr) / float(sr))

            if use_bgm and bgm_file is not None:
                bvol = max(0.02, min(0.85, float(bgm_volume)))
                fade = min(max(0.2, float(bgm_fade_sec)), max(0.2, dur_sec / 3.0))
                fade_out_st = max(0.0, dur_sec - fade)
                voice_chain = f"[0:a]{master_af}[vm]" if master_af else "[0:a]anull[vm]"
                if bgm_ducking:
                    fc = (
                        f"{voice_chain};"
                        f"[vm]asplit=2[vout][vsc];"
                        f"[1:a]aresample={sr},aformat=channel_layouts=stereo,"
                        f"atrim=0:{dur_sec:.3f},asetpts=PTS-STARTPTS,"
                        f"volume={bvol:.3f},"
                        f"afade=t=in:st=0:d={fade:.2f},"
                        f"afade=t=out:st={fade_out_st:.2f}:d={fade:.2f}[bgm];"
                        f"[bgm][vsc]sidechaincompress=threshold=0.02:ratio=6:attack=40:release=450:makeup=1[bgm_duck];"
                        f"[vout]aformat=channel_layouts=stereo[vstereo];"
                        f"[vstereo][bgm_duck]amix=inputs=2:duration=first:dropout_transition=0:normalize=0,"
                        f"alimiter=limit=0.97[aout]"
                    )
                else:
                    fc = (
                        f"{voice_chain};"
                        f"[1:a]aresample={sr},aformat=channel_layouts=stereo,"
                        f"atrim=0:{dur_sec:.3f},asetpts=PTS-STARTPTS,"
                        f"volume={bvol:.3f},"
                        f"afade=t=in:st=0:d={fade:.2f},"
                        f"afade=t=out:st={fade_out_st:.2f}:d={fade:.2f}[bgm];"
                        f"[vm]aformat=channel_layouts=stereo[vstereo];"
                        f"[vstereo][bgm]amix=inputs=2:duration=first:dropout_transition=0:normalize=0,"
                        f"alimiter=limit=0.97[aout]"
                    )
                cmd = [
                    "ffmpeg", "-y", "-hide_banner", "-loglevel", "error",
                    "-i", str(tmp_wav),
                    "-stream_loop", "-1", "-i", str(bgm_file),
                    "-filter_complex", fc,
                    "-map", "[aout]",
                ]
            else:
                cmd = ["ffmpeg", "-y", "-hide_banner", "-loglevel", "error", "-i", str(tmp_wav)]
                if master_af:
                    cmd += ["-af", master_af]

            if fmt_l == "mp3":
                cmd += ["-c:a", "libmp3lame", "-b:a", bitrate, "-id3v2_version", "3"]
            else:
                cmd += ["-c:a", "pcm_s16le"]
            for k, v in (metadata or {}).items():
                if v:
                    cmd += ["-metadata", f"{k}={v}"]
            cmd.append(str(dst))
            res = subprocess.run(cmd, capture_output=True, text=True)
            if res.returncode == 0 and dst.exists():
                return dst
        finally:
            tmp_wav.unlink(missing_ok=True)

    # Direct soundfile fallback
    if fmt_l == "mp3" and "MP3" in sf.available_formats():
        sf.write(str(dst), arr, sr, format="MP3")
    else:
        sf.write(str(dst), arr, sr, subtype="PCM_16")
    return dst


def clean_voice_audio(
    src_path: str | Path,
    dst_path: str | Path,
    *,
    strength: str = "medium",
    trim_silence: bool = True,
    normalize: bool = True,
    sample_rate: int = 48000,
) -> Path:
    """Studio FFmpeg Voice Cleaner: high-pass rumble removal + spectral denoise + gentle leveling + silence trim."""
    src = Path(src_path)
    dst = Path(dst_path)
    dst.parent.mkdir(parents=True, exist_ok=True)

    nr_map = {"light": 8, "medium": 14, "strong": 22}
    nr_db = nr_map.get((strength or "medium").lower(), 14)

    if has_ffmpeg():
        filters = [
            "highpass=f=80",
            "lowpass=f=15000",
            f"afftdn=nr={nr_db}:nf=-30:tn=1",
            "acompressor=threshold=-22dB:ratio=2.2:attack=15:release=180:makeup=2",
        ]
        if normalize:
            filters.append("loudnorm=I=-16:TP=-1.5:LRA=11")
        cmd = [
            "ffmpeg", "-y", "-hide_banner", "-loglevel", "error",
            "-i", str(src), "-vn",
            "-ac", "1", "-ar", str(int(sample_rate)),
            "-af", ",".join(filters),
            "-c:a", "pcm_s16le",
            str(dst),
        ]
        res = subprocess.run(cmd, capture_output=True, text=True)
        if res.returncode != 0 or not dst.is_file():
            convert_to_wav(src, dst, sample_rate=sample_rate, mono=True)
    else:
        convert_to_wav(src, dst, sample_rate=sample_rate, mono=True)

    if trim_silence:
        try:
            trim_silence_wav(dst, dst, top_db=32, pad_ms=80)
        except Exception:
            pass
    return dst


def trim_silence_wav(
    src_path: str | Path,
    dst_path: Optional[str | Path] = None,
    *,
    top_db: int = 32,
    pad_ms: int = 60,
) -> Tuple[Path, float]:
    """Trim leading/trailing silence and return (output_path, new_duration_sec)."""
    src = Path(src_path)
    dst = Path(dst_path) if dst_path else src
    wav, sr = sf.read(str(src), dtype="float32", always_2d=True)
    mono = wav.mean(axis=1)
    if mono.size == 0:
        return dst, 0.0

    try:
        import librosa
        _, idx = librosa.effects.trim(mono, top_db=top_db)
        start, end = int(idx[0]), int(idx[1])
    except Exception:
        thresh = 10.0 ** (-top_db / 20.0) * max(float(np.abs(mono).max()), 1e-6)
        nz = np.flatnonzero(np.abs(mono) > thresh)
        if nz.size == 0:
            start, end = 0, len(mono)
        else:
            start, end = int(nz[0]), int(nz[-1]) + 1

    pad = int(sr * pad_ms / 1000.0)
    start = max(0, start - pad)
    end = min(len(mono), end + pad)
    trimmed = mono[start:end] if end > start else mono
    sf.write(str(dst), trimmed, sr, subtype="PCM_16")
    return dst, round(len(trimmed) / sr, 3)


def analyze_audio(path: str | Path, *, min_sec: float = 3.0, max_sec: float = 15.0) -> Dict[str, Any]:
    """Compute acoustic quality metrics for dataset curation & voice lab."""
    p = Path(path)
    info = sf.info(str(p))
    wav, sr = sf.read(str(p), dtype="float32", always_2d=True)
    channels = int(wav.shape[1])
    mono = wav.mean(axis=1)
    n = len(mono)
    duration = round(n / sr, 2) if sr > 0 else 0.0

    if n == 0:
        return {
            "duration": 0.0,
            "sample_rate": sr,
            "channels": channels,
            "peak_db": -96.0,
            "rms_db": -96.0,
            "snr_db": 0.0,
            "silence_ratio": 1.0,
            "clipping": False,
            "status": "fail",
            "issues": ["File audio rỗng"],
        }

    abs_w = np.abs(mono)
    peak = float(abs_w.max())
    rms = float(np.sqrt(np.mean(mono ** 2)))
    peak_db = round(20.0 * float(np.log10(max(peak, 1e-9))), 1)
    rms_db = round(20.0 * float(np.log10(max(rms, 1e-9))), 1)
    clipping = peak >= 0.99 or float((abs_w >= 0.995).mean()) > 0.001

    # Frame-level energy (25 ms frames) for silence ratio & SNR estimate
    frame_len = max(1, int(sr * 0.025))
    n_frames = max(1, n // frame_len)
    frames = mono[: n_frames * frame_len].reshape(n_frames, frame_len)
    frame_rms = np.sqrt(np.mean(frames ** 2, axis=1) + 1e-12)
    frame_db = 20.0 * np.log10(frame_rms)
    noise_floor_db = float(np.percentile(frame_db, 10))
    speech_level_db = float(np.percentile(frame_db, 90))
    snr_db = round(max(0.0, speech_level_db - noise_floor_db), 1)
    silence_thresh = max(noise_floor_db + 6.0, -45.0)
    silence_ratio = round(float((frame_db < silence_thresh).mean()), 2)

    issues: List[str] = []
    status = "pass"
    if duration < min_sec:
        issues.append(f"Quá ngắn ({duration:.1f}s < {min_sec:.0f}s — prepare_dataset sẽ bỏ qua)")
        status = "fail"
    elif duration > max_sec:
        issues.append(f"Quá dài ({duration:.1f}s > {max_sec:.0f}s — nên cắt nhỏ)")
        status = "fail"

    if clipping:
        issues.append("Có hiện tượng vỡ tiếng (clipping)")
        if status == "pass":
            status = "warn"
    if rms_db < -34.0:
        issues.append(f"Âm lượng nhỏ ({rms_db:.0f} dBFS)")
        if status == "pass":
            status = "warn"
    if snr_db < 15.0:
        issues.append(f"Nhiễu nền cao (SNR ~{snr_db:.0f} dB — nên lọc nhiễu)")
        if status == "pass":
            status = "warn"
    if silence_ratio > 0.45:
        issues.append(f"Nhiều khoảng lặng ({int(silence_ratio * 100)}% — nên cắt khoảng lặng)")
        if status == "pass":
            status = "warn"
    if sr < 16000:
        issues.append(f"Tần số lấy mẫu thấp ({sr} Hz)")
        if status == "pass":
            status = "warn"

    return {
        "duration": duration,
        "sample_rate": int(sr),
        "channels": channels,
        "peak_db": peak_db,
        "rms_db": rms_db,
        "snr_db": snr_db,
        "silence_ratio": silence_ratio,
        "clipping": clipping,
        "status": status,
        "issues": issues,
        "size_bytes": p.stat().st_size,
        "subtype": info.subtype,
    }


def compute_waveform_peaks(path: str | Path, bars: int = 120) -> List[float]:
    """Return normalized [0..1] amplitude peaks for fast UI waveform drawing."""
    try:
        wav, _ = sf.read(str(path), dtype="float32", always_2d=True)
        mono = np.abs(wav.mean(axis=1))
        if mono.size == 0:
            return [0.0] * bars
        if mono.size < bars:
            vals = np.pad(mono, (0, bars - mono.size))
        else:
            # Fast vectorized block-max peak extraction
            usable = (mono.size // bars) * bars
            if usable >= bars:
                vals = mono[:usable].reshape(bars, -1).max(axis=1)
            else:
                step = mono.size / bars
                vals = np.array([
                    float(mono[int(i * step) : max(int((i + 1) * step), int(i * step) + 1)].max())
                    for i in range(bars)
                ])
        mx = float(vals.max())
        if mx > 1e-6:
            vals = vals / mx
        return [round(float(v), 3) for v in vals]
    except Exception:
        return [0.05] * bars


def slice_audio_wav(
    src_path: str | Path,
    dst_path: str | Path,
    start_sec: float,
    end_sec: float,
    *,
    fade_ms: float = 8.0,
    target_sr: int = 48000,
) -> Tuple[Path, float]:
    """Slice `[start_sec, end_sec]` from an audio file into a mono PCM_16 WAV with gentle anti-click fades."""
    src = Path(src_path)
    dst = Path(dst_path)
    dst.parent.mkdir(parents=True, exist_ok=True)

    info = sf.info(str(src))
    sr = int(info.samplerate)
    total_frames = int(info.frames)
    if total_frames <= 0 or sr <= 0:
        raise ValueError("File audio gốc không có dữ liệu.")

    s_frame = max(0, min(total_frames, int(round(max(0.0, float(start_sec)) * sr))))
    e_frame = max(0, min(total_frames, int(round(max(0.0, float(end_sec)) * sr))))
    if e_frame <= s_frame:
        raise ValueError("Khoảng cắt không hợp lệ (thời điểm kết thúc phải lớn hơn thời điểm bắt đầu).")

    wav, sr = sf.read(str(src), start=s_frame, stop=e_frame, dtype="float32", always_2d=True)
    mono = wav.mean(axis=1)
    if mono.size == 0:
        raise ValueError("Đoạn audio cắt ra bị rỗng.")

    if target_sr and sr != target_sr:
        import soxr
        mono = soxr.resample(mono, sr, target_sr).astype(np.float32)
        sr = target_sr

    # Apply subtle micro fade-in/out to prevent boundary clicks
    if fade_ms > 0 and mono.size > 4:
        fade_len = min(int(sr * fade_ms / 1000.0), mono.size // 4)
        if fade_len > 1:
            ramp = np.linspace(0.0, 1.0, fade_len, dtype=np.float32)
            mono = mono.copy()
            mono[:fade_len] *= ramp
            mono[-fade_len:] *= ramp[::-1]

    sf.write(str(dst), mono, sr, subtype="PCM_16")
    return dst, round(len(mono) / sr, 3)


def snap_region_to_speech(
    src_path: str | Path,
    start_sec: float,
    end_sec: float,
    *,
    top_db: int = 32,
    pad_ms: int = 60,
) -> Tuple[float, float]:
    """Tighten `[start_sec, end_sec]` to trim leading/trailing silence inside that window."""
    src = Path(src_path)
    info = sf.info(str(src))
    sr = int(info.samplerate)
    total_frames = int(info.frames)
    if total_frames <= 0 or sr <= 0:
        return round(start_sec, 3), round(end_sec, 3)

    s_frame = max(0, min(total_frames, int(round(max(0.0, float(start_sec)) * sr))))
    e_frame = max(0, min(total_frames, int(round(max(0.0, float(end_sec)) * sr))))
    if e_frame <= s_frame:
        return round(start_sec, 3), round(end_sec, 3)

    wav, sr = sf.read(str(src), start=s_frame, stop=e_frame, dtype="float32", always_2d=True)
    mono = wav.mean(axis=1)
    if mono.size == 0:
        return round(start_sec, 3), round(end_sec, 3)

    try:
        import librosa
        _, idx = librosa.effects.trim(mono, top_db=top_db)
        rel_s, rel_e = int(idx[0]), int(idx[1])
    except Exception:
        thresh = 10.0 ** (-top_db / 20.0) * max(float(np.abs(mono).max()), 1e-6)
        nz = np.flatnonzero(np.abs(mono) > thresh)
        if nz.size == 0:
            rel_s, rel_e = 0, len(mono)
        else:
            rel_s, rel_e = int(nz[0]), int(nz[-1]) + 1

    pad = int(sr * pad_ms / 1000.0)
    rel_s = max(0, rel_s - pad)
    rel_e = min(len(mono), rel_e + pad)
    if rel_e <= rel_s:
        return round(start_sec, 3), round(end_sec, 3)

    new_start = (s_frame + rel_s) / sr
    new_end = (s_frame + rel_e) / sr
    return round(new_start, 3), round(new_end, 3)


def detect_speech_segments(
    src_path: str | Path,
    *,
    min_sec: float = 3.2,
    max_sec: float = 12.5,
    silence_db: float = 30.0,
    min_silence_sec: float = 0.35,
) -> List[Dict[str, float]]:
    """Detect speech segment timestamps (in seconds) on a WAV/audio file for visual editing."""
    src = Path(src_path)
    tmp_wav: Optional[Path] = None
    try:
        try:
            wav, sr = sf.read(str(src), dtype="float32", always_2d=True)
            wav = wav.mean(axis=1)
        except Exception:
            with tempfile.NamedTemporaryFile(suffix=".wav", delete=False) as tmp:
                tmp_wav = Path(tmp.name)
            convert_to_wav(src, tmp_wav, sample_rate=48000, mono=True)
            wav, sr = sf.read(str(tmp_wav), dtype="float32")
    finally:
        if tmp_wav is not None:
            tmp_wav.unlink(missing_ok=True)

    if wav.size == 0 or sr <= 0:
        return []

    hop = max(1, int(sr * 0.02))
    n_frames = len(wav) // hop
    if n_frames == 0:
        return []
    frames = wav[: n_frames * hop].reshape(n_frames, hop)
    rms = np.sqrt(np.mean(frames ** 2, axis=1) + 1e-12)
    db = 20.0 * np.log10(rms)
    peak_db = float(np.percentile(db, 95))
    thresh_db = peak_db - silence_db
    is_speech = db > thresh_db

    min_sil_frames = max(1, int(min_silence_sec / 0.02))
    raw_segments: List[Tuple[int, int]] = []
    in_seg = False
    seg_start = 0
    sil_count = 0
    for i, sp in enumerate(is_speech):
        if sp:
            if not in_seg:
                seg_start = i
                in_seg = True
            sil_count = 0
        else:
            if in_seg:
                sil_count += 1
                if sil_count >= min_sil_frames:
                    seg_end = i - sil_count + 1
                    raw_segments.append((seg_start * hop, seg_end * hop))
                    in_seg = False
                    sil_count = 0
    if in_seg:
        raw_segments.append((seg_start * hop, n_frames * hop))

    merged: List[Tuple[int, int]] = []
    for s, e in raw_segments:
        if not merged:
            merged.append((s, e))
            continue
        ps, pe = merged[-1]
        cur_dur = (pe - ps) / sr
        combined_dur = (e - ps) / sr
        gap_dur = (s - pe) / sr
        if cur_dur < min_sec and combined_dur <= max_sec and gap_dur <= 2.0:
            merged[-1] = (ps, e)
        elif (e - s) / sr < min_sec and combined_dur <= max_sec and gap_dur <= 1.2:
            merged[-1] = (ps, e)
        else:
            merged.append((s, e))

    final_segs: List[Tuple[int, int]] = []

    def _split_long(s: int, e: int):
        dur = (e - s) / sr
        if dur <= max_sec:
            final_segs.append((s, e))
            return
        sf0 = max(0, int((s + 0.35 * (e - s)) // hop))
        sf1 = min(n_frames - 1, int((s + 0.65 * (e - s)) // hop))
        if sf1 <= sf0:
            mid = (s + e) // 2
        else:
            local_min = sf0 + int(np.argmin(rms[sf0:sf1]))
            mid = local_min * hop
        _split_long(s, mid)
        _split_long(mid, e)

    for s, e in merged:
        _split_long(s, e)

    pad = int(sr * 0.08)
    total_len = len(wav)
    results: List[Dict[str, float]] = []
    for s, e in final_segs:
        s_pad = max(0, s - pad)
        e_pad = min(total_len, e + pad)
        if (e_pad - s_pad) / sr < 1.0:
            continue
        results.append({
            "start": round(s_pad / sr, 3),
            "end": round(e_pad / sr, 3),
        })
    return results


def auto_split_audio(
    src_path: str | Path,
    out_dir: str | Path,
    *,
    min_sec: float = 3.2,
    max_sec: float = 12.5,
    silence_db: float = 30.0,
    min_silence_sec: float = 0.35,
    target_sr: int = 48000,
) -> List[Path]:
    """Split a long audio/video file on silence into clean 3–13s WAV clips."""
    out_dir = Path(out_dir)
    out_dir.mkdir(parents=True, exist_ok=True)

    with tempfile.NamedTemporaryFile(suffix=".wav", delete=False) as tmp:
        tmp_wav = Path(tmp.name)
    try:
        convert_to_wav(src_path, tmp_wav, sample_rate=target_sr, mono=True)
        wav, sr = sf.read(str(tmp_wav), dtype="float32")
    finally:
        tmp_wav.unlink(missing_ok=True)

    if wav.size == 0:
        return []

    # 20ms energy envelope
    hop = max(1, int(sr * 0.02))
    n_frames = len(wav) // hop
    if n_frames == 0:
        return []
    frames = wav[: n_frames * hop].reshape(n_frames, hop)
    rms = np.sqrt(np.mean(frames ** 2, axis=1) + 1e-12)
    db = 20.0 * np.log10(rms)
    peak_db = float(np.percentile(db, 95))
    thresh_db = peak_db - silence_db
    is_speech = db > thresh_db

    # Close very short silences (< min_silence_sec)
    min_sil_frames = max(1, int(min_silence_sec / 0.02))
    raw_segments: List[Tuple[int, int]] = []
    in_seg = False
    seg_start = 0
    sil_count = 0
    for i, sp in enumerate(is_speech):
        if sp:
            if not in_seg:
                seg_start = i
                in_seg = True
            sil_count = 0
        else:
            if in_seg:
                sil_count += 1
                if sil_count >= min_sil_frames:
                    seg_end = i - sil_count + 1
                    raw_segments.append((seg_start * hop, seg_end * hop))
                    in_seg = False
                    sil_count = 0
    if in_seg:
        raw_segments.append((seg_start * hop, n_frames * hop))

    # Merge adjacent short segments up to max_sec
    merged: List[Tuple[int, int]] = []
    for s, e in raw_segments:
        if not merged:
            merged.append((s, e))
            continue
        ps, pe = merged[-1]
        cur_dur = (pe - ps) / sr
        combined_dur = (e - ps) / sr
        gap_dur = (s - pe) / sr
        if cur_dur < min_sec and combined_dur <= max_sec and gap_dur <= 2.0:
            merged[-1] = (ps, e)
        elif (e - s) / sr < min_sec and combined_dur <= max_sec and gap_dur <= 1.2:
            merged[-1] = (ps, e)
        else:
            merged.append((s, e))

    # Split any segment still longer than max_sec at lowest-energy point near middle
    final_segs: List[Tuple[int, int]] = []
    def _split_long(s: int, e: int):
        dur = (e - s) / sr
        if dur <= max_sec:
            final_segs.append((s, e))
            return
        # Search lowest energy window in the middle 40%-60% of the segment
        sf0 = max(0, int((s + 0.35 * (e - s)) // hop))
        sf1 = min(n_frames - 1, int((s + 0.65 * (e - s)) // hop))
        if sf1 <= sf0:
            mid = (s + e) // 2
        else:
            local_min = sf0 + int(np.argmin(rms[sf0:sf1]))
            mid = local_min * hop
        _split_long(s, mid)
        _split_long(mid, e)

    for s, e in merged:
        _split_long(s, e)

    pad = int(sr * 0.08)
    created: List[Path] = []
    for idx, (s, e) in enumerate(final_segs, 1):
        s_pad = max(0, s - pad)
        e_pad = min(len(wav), e + pad)
        clip = wav[s_pad:e_pad]
        if len(clip) / sr < 1.2:
            continue
        out_p = out_dir / f"seg_{idx:04d}.wav"
        sf.write(str(out_p), clip, sr, subtype="PCM_16")
        created.append(out_p)
    return created


def probe_video(path: str | Path) -> Dict[str, Any]:
    """Return basic video metadata via ffprobe."""
    p = Path(path)
    out: Dict[str, Any] = {
        "duration": 0.0,
        "width": 0,
        "height": 0,
        "has_audio": False,
        "size_bytes": p.stat().st_size if p.exists() else 0,
    }
    if not has_ffprobe():
        return out
    import json
    cmd = [
        "ffprobe", "-v", "quiet", "-print_format", "json",
        "-show_format", "-show_streams", str(p),
    ]
    res = subprocess.run(cmd, capture_output=True, text=True)
    if res.returncode != 0:
        return out
    try:
        data = json.loads(res.stdout)
        fmt = data.get("format") or {}
        if fmt.get("duration"):
            out["duration"] = round(float(fmt["duration"]), 2)
        for st in data.get("streams") or []:
            if st.get("codec_type") == "video" and not out["width"]:
                out["width"] = int(st.get("width") or 0)
                out["height"] = int(st.get("height") or 0)
            elif st.get("codec_type") == "audio":
                out["has_audio"] = True
    except Exception:
        pass
    return out


class _ArticleHTMLParser(HTMLParser):
    """Lightweight stdlib article text extractor fallback when trafilatura is absent."""
    SKIP_TAGS = {"script", "style", "noscript", "svg", "nav", "footer", "header", "aside", "form", "iframe"}
    BLOCK_TAGS = {"p", "h1", "h2", "h3", "h4", "li", "blockquote", "article", "section", "div", "br"}

    def __init__(self):
        super().__init__()
        self._skip_depth = 0
        self._in_title = False
        self.title_parts: List[str] = []
        self.chunks: List[str] = []
        self._current: List[str] = []

    def handle_starttag(self, tag: str, attrs):
        t = tag.lower()
        if t in self.SKIP_TAGS:
            self._skip_depth += 1
        elif t == "title":
            self._in_title = True
        elif t in self.BLOCK_TAGS and self._skip_depth == 0:
            self._flush()

    def handle_endtag(self, tag: str):
        t = tag.lower()
        if t in self.SKIP_TAGS and self._skip_depth > 0:
            self._skip_depth -= 1
        elif t == "title":
            self._in_title = False
        elif t in self.BLOCK_TAGS and self._skip_depth == 0:
            self._flush()

    def handle_data(self, data: str):
        if self._in_title:
            self.title_parts.append(data)
        if self._skip_depth == 0:
            self._current.append(data)

    def _flush(self):
        s = re.sub(r"\s+", " ", html.unescape("".join(self._current))).strip()
        self._current.clear()
        if len(s) >= 25:
            self.chunks.append(s)


def extract_text_from_url_smart(url: str, max_chars: int = 15000) -> Dict[str, Any]:
    """Extract readable article text from a URL (uses trafilatura if installed, else stdlib)."""
    try:
        from vieneu_utils.url_extract import extract_text_from_url
        res = extract_text_from_url(url, max_chars=max_chars)
        if not res.get("error"):
            return res
    except Exception:
        pass

    parsed = urlparse(url.strip())
    if parsed.scheme not in ("http", "https") or not parsed.netloc:
        return {"title": None, "text": None, "char_count": 0, "truncated": False, "error": "URL không hợp lệ (cần bắt đầu bằng http:// hoặc https://)"}

    try:
        req = urllib.request.Request(
            url.strip(),
            headers={"User-Agent": "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 Chrome/126.0 Safari/537.36"},
        )
        with urllib.request.urlopen(req, timeout=15) as resp:
            raw = resp.read()
            charset = resp.headers.get_content_charset() or "utf-8"
            body = raw.decode(charset, errors="replace")
    except Exception as e:
        return {"title": None, "text": None, "char_count": 0, "truncated": False, "error": f"Không tải được trang web: {e}"}

    parser = _ArticleHTMLParser()
    parser.feed(body)
    parser._flush()
    title = re.sub(r"\s+", " ", html.unescape("".join(parser.title_parts))).strip() or None
    text = "\n\n".join(parser.chunks).strip()
    if len(text) < 20:
        return {"title": title, "text": None, "char_count": 0, "truncated": False, "error": "Không trích xuất được nội dung văn bản từ trang này"}

    truncated = len(text) > max_chars
    if truncated:
        text = text[:max_chars]
    return {
        "title": title,
        "text": text,
        "char_count": len(text),
        "truncated": truncated,
        "error": None,
    }


def extract_text_from_uploaded_file(path: str | Path, filename: str) -> str:
    """Extract text from .txt, .md, .srt, or .pdf."""
    p = Path(path)
    ext = Path(filename).suffix.lower()
    if ext == ".pdf":
        try:
            import fitz
            doc = fitz.open(str(p))
            pages = [page.get_text("text").strip() for page in doc]
            doc.close()
            return "\n\n".join(pg for pg in pages if pg)
        except ImportError:
            raise ValueError("Chưa cài PyMuPDF để đọc PDF (cài bằng: uv sync --extra pdf)")
    raw = p.read_text(encoding="utf-8-sig", errors="replace")
    if ext == ".srt":
        from backend.srt_utils import parse_srt
        cues = parse_srt(raw)
        return "\n".join(c.text for c in cues)
    return raw.strip()

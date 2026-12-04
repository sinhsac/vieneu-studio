"""Finetune Dataset Collector for VieNeu-TTS v3 Turbo LoRA.

Produces the exact layout expected by `finetune/prepare_dataset.py`:
    metadata.csv   (file_name|text)
    raw_audio/     (3–15s clean single-speaker WAV clips)
"""
from __future__ import annotations

import json
import os
import re
import shutil
import tempfile
import threading
import time
import uuid
import zipfile
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

from backend.audio_ops import (
    analyze_audio,
    auto_split_audio,
    clean_voice_audio,
    compute_waveform_peaks,
    convert_to_wav,
    detect_speech_segments,
    slice_audio_wav,
    snap_region_to_speech,
    trim_silence_wav,
)
from backend.audiobook import slugify
from backend.engine import PROJECT_ROOT, StudioEngineManager
from backend.history import studio_home

TELEPROMPTER_PACKS: List[Dict[str, Any]] = [
    {
        "id": "balanced_vi",
        "name": "Bộ chuẩn 20 câu đa âm sắc (Khuyên dùng)",
        "description": "Đủ thanh điệu, phụ âm đầu/cuối, nhịp điệu tự nhiên cho giọng đọc chuẩn.",
        "prompts": [
            "Buổi sáng mùa thu ở Hà Nội thật dễ chịu, nắng nhẹ len qua từng tán lá xanh mướt.",
            "Chào mừng bạn đến với phòng thu giọng nói thông minh, nơi mọi câu chữ đều trở nên sống động.",
            "Hôm nay nhiệt độ ngoài trời khoảng hai mươi sáu độ C, độ ẩm trung bình bảy mươi phần trăm.",
            "Mỗi khi hoàng hôn buông xuống, mặt sông lại ánh lên sắc vàng cam ấm áp và bình yên.",
            "Để có một giọng đọc tự nhiên, người nói cần giữ nhịp thở đều, phát âm rõ ràng và truyền cảm.",
            "Chiếc tàu cao tốc rời bến đúng bảy giờ ba mươi phút sáng, mang theo hàng trăm hành khách háo hức.",
            "Bạn có tin rằng công nghệ trí tuệ nhân tạo có thể giúp việc học tập trở nên thú vị hơn không?",
            "Trong căn bếp nhỏ, mùi cà phê rang mới hòa quyện cùng hương bánh mì nóng giòn thật khó cưỡng.",
            "Những cuốn sách hay không chỉ mở rộng kiến thức mà còn nuôi dưỡng tâm hồn chúng ta mỗi ngày.",
            "Khi gặp thử thách lớn, sự bình tĩnh và kiên nhẫn chính là chìa khóa giúp ta vượt qua tất cả.",
            "Bản tin kinh tế chiều nay ghi nhận mức tăng trưởng tích cực ở nhiều lĩnh vực công nghệ cao.",
            "Cơn mưa rào bất chợt ghé qua thành phố, rửa trôi hết bụi bặm và mang lại bầu không khí trong lành.",
            "Thứ Sáu tuần này, nhóm phát triển sẽ hoàn thiện phiên bản mới với giao diện tinh gọn và mượt mà hơn.",
            "Đừng ngần ngại thử những ý tưởng táo bạo, bởi đôi khi bước ngoặt lớn bắt đầu từ một thử nghiệm nhỏ.",
            "Trên đỉnh đồi lộng gió, ta có thể phóng tầm mắt nhìn trọn thung lũng xanh ngút ngàn phía xa.",
            "Theo thống kê năm 2026, hơn tám mươi lăm phần trăm người dùng thích nghe sách nói khi di chuyển.",
            "Tiếng đàn piano vang lên êm ái trong phòng trà nhỏ, khiến mọi người như chậm lại một nhịp.",
            "Chuyến du lịch miền Trung năm ngoái để lại trong tôi nhiều kỷ niệm đẹp về con người và ẩm thực.",
            "Hãy nhớ lưu lại toàn bộ tài liệu quan trọng trước khi khởi động lại hệ thống máy chủ nhé.",
            "Cảm ơn các bạn đã lắng nghe đến phút cuối cùng, hẹn gặp lại trong số phát sóng tiếp theo!",
        ],
    },
    {
        "id": "storytelling",
        "name": "Kể chuyện & Truyện đọc (15 câu)",
        "description": "Nhịp điệu truyền cảm, đối thoại và miêu tả phù hợp cho web truyện đọc / audiobook.",
        "prompts": [
            "Đêm đã về khuya, ngọn đèn dầu trên bàn gỗ cũ chỉ còn le lói ánh sáng vàng nhạt.",
            "Ngoài hiên, gió rít qua kẽ lá như đang thì thầm một bí mật đã bị chôn vùi hàng trăm năm.",
            "Chàng trai trẻ khẽ đẩy cánh cửa gỗ nặng nề, bước vào căn thư phòng phủ đầy bụi thời gian.",
            "Trên chiếc bàn đá ở giữa phòng, một cuốn nhật ký bìa da sờn cũ nằm im lìm như chờ đợi ai đó mở ra.",
            "Khoan đã, ngươi thực sự định một mình đi vào khu rừng sương mù vào giờ này sao?",
            "Ta không còn lựa chọn nào khác, nếu chậm thêm một khắc nữa thì mọi chuyện sẽ không kịp.",
            "Từ phía chân trời xa xăm, tiếng chuông đồng ngân vang trầm đục, báo hiệu một cơn bão lớn đang kéo đến.",
            "Cô mỉm cười nhẹ nhàng, ánh mắt ánh lên vẻ kiên định khiến người đối diện không khỏi bất ngờ.",
            "Họ đi dọc theo con đường lát đá cổ kính, hai bên là những hàng thông cao vút chìm trong sương sớm.",
            "Dưới ánh trăng bạc, dòng suối uốn lượn như một dải lụa mềm mại vắt ngang qua sườn núi.",
            "Bỗng nhiên, một bóng người lướt nhanh qua mái ngói rồi biến mất hoàn toàn trong màn đêm tĩnh mịch.",
            "Lão nghệ nhân chậm rãi đặt chén trà xuống, thở dài một hơi rồi mới cất giọng kể lại chuyện xưa.",
            "Không ai ngờ rằng chiếc chìa khóa nhỏ bé ấy lại mở ra cánh cổng dẫn đến cả một thế giới khác.",
            "Bình minh ló dạng trên đỉnh núi phía đông, xua tan màn sương lạnh giá của đêm trường đằng đẵng.",
            "Hành trình mới chỉ vừa bắt đầu, và phía trước họ vẫn còn vô vàn điều kỳ diệu đang chờ khám phá.",
        ],
    },
    {
        "id": "news_tech",
        "name": "Tin tức, Số liệu & Song ngữ (12 câu)",
        "description": "Có số đếm, ngày tháng và thuật ngữ tiếng Anh phổ biến (AI, Podcast, Studio, MP3).",
        "prompts": [
            "Bản tin công nghệ ngày 30 tháng 11 cập nhật những bước tiến mới nhất trong xử lý giọng nói AI.",
            "Phiên bản phần mềm 3.8.5 giúp giảm độ trễ xuống dưới 200 mili giây trên máy tính cá nhân.",
            "Hệ thống hỗ trợ xuất file âm thanh chuẩn MP3 128 kbps và WAV 48 kHz với độ trong trẻo cao.",
            "Các nhà sáng tạo nội dung YouTube và Podcast đang ưu tiên quy trình lồng tiếng tự động theo file SRT.",
            "Chỉ với 10 đến 30 phút dữ liệu thu âm sạch, mô hình LoRA có thể học rất sát âm sắc của một giọng đọc.",
            "Dự án mã nguồn mở này đạt hơn 15.000 lượt tải về chỉ trong quý đầu tiên của năm nay.",
            "Giao diện người dùng mới tập trung vào trải nghiệm UX tối giản, hỗ trợ cả chế độ sáng và tối.",
            "Tỷ lệ tín hiệu trên nhiễu trên 20 dB sẽ giúp bộ dữ liệu huấn luyện đạt chất lượng ổn định hơn nhiều.",
            "Theo báo cáo từ trung tâm nghiên cứu, tốc độ xử lý trên CPU tăng gấp ba lần khi bật chế độ INT8.",
            "Người dùng có thể ghi âm trực tiếp bằng micro hoặc tải lên các đoạn audio dài để tự động cắt nhỏ.",
            "Đừng quên kiểm tra dấu câu trong văn bản vì dấu phẩy và dấu chấm quyết định trực tiếp nhịp ngắt nghỉ.",
            "Mọi dữ liệu đều được lưu cục bộ trên máy tính của bạn, đảm bảo tốc độ truy cập nhanh và chủ động hoàn toàn.",
        ],
    },
    {
        "id": "balanced_en",
        "name": "Balanced English Pack (12 prompts)",
        "description": "Phonetically diverse English sentences covering narration, numbers, and natural intonation.",
        "prompts": [
            "Good morning everyone, welcome to VieNeu Studio, where clear speech meets effortless production.",
            "Autumn mornings in the city feel crisp and calm as sunlight filters through the golden leaves.",
            "Today's forecast calls for twenty-six degrees Celsius with a gentle breeze from the east.",
            "To achieve a natural narration style, keep a steady breathing rhythm and clear articulation.",
            "The express train departed at seven thirty sharp, carrying hundreds of eager travelers.",
            "Do you believe modern artificial intelligence can make everyday learning much more engaging?",
            "Inside the small kitchen, the aroma of freshly roasted coffee mixed with warm sourdough bread.",
            "Great books do not only expand our knowledge; they quietly shape how we see the world.",
            "According to recent studio benchmarks, quantized ONNX inference runs up to three times faster on CPU.",
            "Always double-check your punctuation because commas and periods directly guide pacing and pauses.",
            "Just ten to twenty minutes of clean single-speaker audio is enough to fine-tune a custom LoRA voice.",
            "Thank you for listening all the way to the end, and we will see you in the next episode!",
        ],
    },
]


def _check_phonemes(text: str) -> Dict[str, Any]:
    t = (text or "").strip()
    if not t:
        return {"ok": False, "phones": "", "warning": "Chưa có nội dung văn bản (transcript)"}
    try:
        from vieneu_utils.phonemize_text import normalize_to_chunks_v3_with_gaps, phonemize_text_with_emotions
        chunks, _ = normalize_to_chunks_v3_with_gaps(t, max_chars=1_000_000)
        phones = " ".join(phonemize_text_with_emotions(c) for c in chunks).strip()
        if not phones:
            return {"ok": False, "phones": "", "warning": "Không tạo được phiên âm hợp lệ"}
        return {"ok": True, "phones": phones[:240], "warning": None}
    except Exception as e:
        return {"ok": True, "phones": "", "warning": f"Không kiểm tra được G2P: {e}"}


class DatasetManager:
    def __init__(self, engine: StudioEngineManager) -> None:
        self.engine = engine
        self.root = studio_home() / "datasets"
        self.root.mkdir(parents=True, exist_ok=True)
        self._lock = threading.RLock()

    def _ds_dir(self, ds_id: str) -> Path:
        safe = slugify(ds_id, "default")
        return self.root / safe

    def _meta_path(self, ds_id: str) -> Path:
        return self._ds_dir(ds_id) / "dataset.json"

    def _load_meta(self, ds_id: str) -> Dict[str, Any]:
        mp = self._meta_path(ds_id)
        if not mp.is_file():
            raise FileNotFoundError(f"Không tìm thấy bộ dữ liệu '{ds_id}'")
        return json.loads(mp.read_text(encoding="utf-8"))

    def _save_meta(self, ds_id: str, data: Dict[str, Any]) -> None:
        mp = self._meta_path(ds_id)
        data["updated_at"] = time.time()
        tmp = mp.with_suffix(".tmp")
        tmp.write_text(json.dumps(data, ensure_ascii=False, indent=2), encoding="utf-8")
        os.replace(tmp, mp)

    def _compute_stats(self, clips: List[Dict[str, Any]]) -> Dict[str, Any]:
        total_dur = round(sum(float(c.get("metrics", {}).get("duration", 0)) for c in clips), 1)
        ready_clips = [
            c for c in clips
            if (c.get("text") or "").strip()
            and c.get("metrics", {}).get("status") != "fail"
        ]
        ready_dur = round(sum(float(c.get("metrics", {}).get("duration", 0)) for c in ready_clips), 1)
        warn_count = sum(1 for c in clips if c.get("metrics", {}).get("status") == "warn")
        fail_count = sum(1 for c in clips if c.get("metrics", {}).get("status") == "fail")
        missing_text = sum(1 for c in clips if not (c.get("text") or "").strip())
        # Target: 10 min minimum (600s), 20 min ideal (1200s)
        progress_10m = min(100.0, round((ready_dur / 600.0) * 100, 1))
        return {
            "clip_count": len(clips),
            "ready_count": len(ready_clips),
            "warn_count": warn_count,
            "fail_count": fail_count,
            "missing_text_count": missing_text,
            "total_duration": total_dur,
            "ready_duration": ready_dur,
            "progress_10m_pct": progress_10m,
        }

    def list_datasets(self) -> List[Dict[str, Any]]:
        out: List[Dict[str, Any]] = []
        for d in sorted(self.root.iterdir()):
            mp = d / "dataset.json"
            if d.is_dir() and mp.is_file():
                try:
                    data = json.loads(mp.read_text(encoding="utf-8"))
                    stats = self._compute_stats(data.get("clips") or [])
                    out.append({
                        "id": data["id"],
                        "name": data["name"],
                        "speaker_name": data.get("speaker_name", ""),
                        "description": data.get("description", ""),
                        "created_at": data.get("created_at", 0),
                        "updated_at": data.get("updated_at", 0),
                        "stats": stats,
                    })
                except Exception:
                    continue
        out.sort(key=lambda x: x.get("updated_at", 0), reverse=True)
        return out

    def create_dataset(self, name: str, speaker_name: str = "", description: str = "") -> Dict[str, Any]:
        clean_name = (name or "").strip() or "Giọng của tôi"
        base_slug = slugify(clean_name, "dataset")
        ds_id = base_slug
        with self._lock:
            n = 2
            while self._ds_dir(ds_id).exists():
                ds_id = f"{base_slug}-{n}"
                n += 1
            d = self._ds_dir(ds_id)
            (d / "raw_audio").mkdir(parents=True, exist_ok=True)
            data = {
                "id": ds_id,
                "name": clean_name,
                "speaker_name": (speaker_name or clean_name).strip(),
                "description": (description or "").strip(),
                "created_at": time.time(),
                "updated_at": time.time(),
                "clips": [],
            }
            self._save_meta(ds_id, data)
        return self.get_dataset(ds_id)

    def delete_dataset(self, ds_id: str) -> bool:
        with self._lock:
            d = self._ds_dir(ds_id)
            if not d.is_dir():
                return False
            shutil.rmtree(d, ignore_errors=True)
            return True

    def get_dataset(self, ds_id: str) -> Dict[str, Any]:
        with self._lock:
            data = self._load_meta(ds_id)
            raw_dir = self._ds_dir(ds_id) / "raw_audio"
            valid_clips = []
            for c in data.get("clips") or []:
                p = raw_dir / c["file_name"]
                if p.is_file():
                    c_out = dict(c)
                    c_out["url"] = f"/api/datasets/{ds_id}/audio/{c['file_name']}"
                    valid_clips.append(c_out)
            sources_dir = self._ds_dir(ds_id) / "sources"
            valid_sources = []
            for s in data.get("sources") or []:
                sp = sources_dir / s["file_name"]
                if sp.is_file():
                    s_out = dict(s)
                    s_out["url"] = f"/api/datasets/{ds_id}/source-audio/{s['file_name']}"
                    valid_sources.append(s_out)
            stats = self._compute_stats(valid_clips)
            return {
                "id": data["id"],
                "name": data["name"],
                "speaker_name": data.get("speaker_name", ""),
                "description": data.get("description", ""),
                "created_at": data.get("created_at", 0),
                "updated_at": data.get("updated_at", 0),
                "stats": stats,
                "clips": valid_clips,
                "sources": valid_sources,
            }

    def add_clip(
        self,
        ds_id: str,
        src_path: str | Path,
        *,
        text: str = "",
        auto_trim: bool = True,
        auto_denoise: bool = False,
        orig_name: str = "",
    ) -> Dict[str, Any]:
        with self._lock:
            data = self._load_meta(ds_id)
            raw_dir = self._ds_dir(ds_id) / "raw_audio"
            raw_dir.mkdir(parents=True, exist_ok=True)
            clip_id = uuid.uuid4().hex[:10]
            next_num = len(data.get("clips") or []) + 1
            fname = f"clip_{next_num:04d}_{clip_id[:4]}.wav"
            dst = raw_dir / fname

            convert_to_wav(src_path, dst, sample_rate=48000, mono=True)

        # Heavy ops outside metadata lock
        if auto_denoise:
            try:
                self.engine.denoise_audio(dst, dst)
            except Exception:
                pass
        if auto_trim:
            trim_silence_wav(dst, dst, top_db=32, pad_ms=60)

        metrics = analyze_audio(dst)
        peaks = compute_waveform_peaks(dst, bars=64)
        ph = _check_phonemes(text) if text.strip() else {"ok": False, "phones": "", "warning": "Chưa có nội dung văn bản"}

        clip = {
            "id": clip_id,
            "file_name": fname,
            "orig_name": orig_name or fname,
            "text": (text or "").strip(),
            "denoised": bool(auto_denoise),
            "trimmed": bool(auto_trim),
            "created_at": time.time(),
            "metrics": metrics,
            "peaks": peaks,
            "phoneme_ok": ph["ok"],
            "phonemes_preview": ph["phones"],
        }
        with self._lock:
            data = self._load_meta(ds_id)
            data.setdefault("clips", []).append(clip)
            self._save_meta(ds_id, data)

        clip_out = dict(clip)
        clip_out["url"] = f"/api/datasets/{ds_id}/audio/{fname}"
        return clip_out

    def auto_split_into_dataset(
        self,
        ds_id: str,
        src_path: str | Path,
        *,
        min_sec: float = 3.2,
        max_sec: float = 12.5,
        silence_db: float = 30.0,
        orig_name: str = "",
    ) -> List[Dict[str, Any]]:
        self._load_meta(ds_id)
        with tempfile.TemporaryDirectory() as tmpdir:
            parts = auto_split_audio(
                src_path,
                tmpdir,
                min_sec=min_sec,
                max_sec=max_sec,
                silence_db=silence_db,
            )
            added: List[Dict[str, Any]] = []
            for p in parts:
                c = self.add_clip(ds_id, p, text="", auto_trim=True, auto_denoise=False, orig_name=f"{orig_name}:{p.name}")
                added.append(c)
            return added

    def update_clip_text(self, ds_id: str, clip_id: str, text: str) -> Dict[str, Any]:
        clean = (text or "").strip()
        ph = _check_phonemes(clean) if clean else {"ok": False, "phones": "", "warning": "Chưa có văn bản"}
        with self._lock:
            data = self._load_meta(ds_id)
            for c in data.get("clips") or []:
                if c["id"] == clip_id:
                    c["text"] = clean
                    c["phoneme_ok"] = ph["ok"]
                    c["phonemes_preview"] = ph["phones"]
                    self._save_meta(ds_id, data)
                    out = dict(c)
                    out["url"] = f"/api/datasets/{ds_id}/audio/{c['file_name']}"
                    return out
        raise FileNotFoundError("Không tìm thấy clip.")

    def process_clip(
        self,
        ds_id: str,
        clip_id: str,
        *,
        do_denoise: bool = False,
        do_trim: bool = False,
        do_studio_clean: bool = False,
    ) -> Dict[str, Any]:
        with self._lock:
            data = self._load_meta(ds_id)
            clip = next((c for c in data.get("clips") or [] if c["id"] == clip_id), None)
            if not clip:
                raise FileNotFoundError("Không tìm thấy clip.")
            wav_path = self._ds_dir(ds_id) / "raw_audio" / clip["file_name"]
            if not wav_path.is_file():
                raise FileNotFoundError("Không tìm thấy file audio.")

        if do_studio_clean:
            tmp_clean = wav_path.with_suffix(".clean.wav")
            try:
                clean_voice_audio(wav_path, tmp_clean, strength="medium", trim_silence=do_trim, normalize=True)
                shutil.move(str(tmp_clean), str(wav_path))
            finally:
                tmp_clean.unlink(missing_ok=True)
        else:
            if do_denoise:
                self.engine.denoise_audio(wav_path, wav_path)
            if do_trim:
                trim_silence_wav(wav_path, wav_path, top_db=32, pad_ms=60)

        metrics = analyze_audio(wav_path)
        peaks = compute_waveform_peaks(wav_path, bars=64)

        with self._lock:
            data = self._load_meta(ds_id)
            for c in data.get("clips") or []:
                if c["id"] == clip_id:
                    if do_denoise or do_studio_clean:
                        c["denoised"] = True
                    if do_trim:
                        c["trimmed"] = True
                    c["metrics"] = metrics
                    c["peaks"] = peaks
                    self._save_meta(ds_id, data)
                    out = dict(c)
                    out["url"] = f"/api/datasets/{ds_id}/audio/{c['file_name']}"
                    return out
        raise FileNotFoundError("Không tìm thấy clip.")

    def delete_clip(self, ds_id: str, clip_id: str) -> bool:
        with self._lock:
            data = self._load_meta(ds_id)
            clips = data.get("clips") or []
            idx = next((i for i, c in enumerate(clips) if c["id"] == clip_id), None)
            if idx is None:
                return False
            removed = clips.pop(idx)
            self._save_meta(ds_id, data)
        (self._ds_dir(ds_id) / "raw_audio" / removed["file_name"]).unlink(missing_ok=True)
        return True

    def import_metadata_csv(self, ds_id: str, csv_text: str) -> int:
        """Apply transcripts from `file_name|text` CSV to matching clips (by file_name or orig_name)."""
        mapping: Dict[str, str] = {}
        for ln, raw in enumerate(csv_text.splitlines(), 1):
            line = raw.strip()
            if not line or (ln == 1 and line.lower().startswith("file_name|")):
                continue
            parts = line.split("|")
            if len(parts) >= 2:
                mapping[Path(parts[0].strip()).name] = parts[1].strip()
                mapping[Path(parts[0].strip()).stem] = parts[1].strip()

        updated = 0
        with self._lock:
            data = self._load_meta(ds_id)
            for c in data.get("clips") or []:
                candidates = [
                    c["file_name"],
                    Path(c["file_name"]).stem,
                    Path(c.get("orig_name", "")).name,
                    Path(c.get("orig_name", "")).stem,
                ]
                for key in candidates:
                    if key in mapping:
                        c["text"] = mapping[key]
                        ph = _check_phonemes(c["text"])
                        c["phoneme_ok"] = ph["ok"]
                        c["phonemes_preview"] = ph["phones"]
                        updated += 1
                        break
            if updated:
                self._save_meta(ds_id, data)
        return updated

    def resolve_clip_audio(self, ds_id: str, filename: str) -> Optional[Path]:
        p = self._ds_dir(ds_id) / "raw_audio" / Path(filename).name
        return p if p.is_file() else None

    def export_dataset(self, ds_id: str, *, only_valid: bool = True, write_to_finetune_dir: bool = False) -> Dict[str, Any]:
        """Build `metadata.csv` + `raw_audio/` ZIP and optionally mirror into `finetune/dataset/`."""
        ds = self.get_dataset(ds_id)
        raw_dir = self._ds_dir(ds_id) / "raw_audio"
        selected = []
        for c in ds["clips"]:
            txt = (c.get("text") or "").strip().replace("\n", " ").replace("|", ",")
            if not txt:
                continue
            if only_valid and c.get("metrics", {}).get("status") == "fail":
                continue
            p = raw_dir / c["file_name"]
            if p.is_file():
                selected.append((c, p, txt))

        if not selected:
            raise ValueError("Chưa có clip hợp lệ nào (cần có văn bản và thời lượng từ 3–15 giây).")

        lines = ["file_name|text"]
        for c, _, txt in selected:
            lines.append(f"{c['file_name']}|{txt}")
        meta_csv = "\n".join(lines) + "\n"

        # Save ZIP inside dataset folder
        zip_name = f"{ds['id']}_finetune_dataset.zip"
        zip_path = self._ds_dir(ds_id) / zip_name
        with zipfile.ZipFile(zip_path, "w", compression=zipfile.ZIP_DEFLATED) as zf:
            zf.writestr("metadata.csv", meta_csv.encode("utf-8"))
            for c, p, _ in selected:
                zf.write(p, arcname=f"raw_audio/{c['file_name']}")

        finetune_target = None
        if write_to_finetune_dir:
            ft_dir = Path(os.environ.get("VIENEU_FINETUNE_DIR") or (PROJECT_ROOT / "finetune_dataset"))
            ft_audio = ft_dir / "raw_audio"
            ft_audio.mkdir(parents=True, exist_ok=True)
            # Clean previous exported wavs in finetune_dataset/raw_audio so metadata matches cleanly
            for old in ft_audio.glob("*"):
                if old.is_file():
                    old.unlink()
            (ft_dir / "metadata.csv").write_text(meta_csv, encoding="utf-8")
            for c, p, _ in selected:
                shutil.copy2(str(p), str(ft_audio / c["file_name"]))
            finetune_target = str(ft_dir)

        total_dur = round(sum(float(c["metrics"]["duration"]) for c, _, _ in selected), 1)
        run_slug = slugify(ds["speaker_name"] or ds["name"], "my_voice")
        return {
            "exported_clips": len(selected),
            "total_duration": total_dur,
            "zip_url": f"/api/datasets/{ds_id}/export/{zip_name}",
            "finetune_dir": finetune_target,
            "commands": {
                "prepare": "uv run python finetune/prepare_dataset.py --dataset-dir finetune/dataset",
                "train": f"uv run python finetune/train_lora.py --data finetune/dataset/train.parquet --run {run_slug} --merge",
                "pack_voice": f"uv run python finetune/make_voice.py --audio finetune/dataset/raw_audio/{selected[0][0]['file_name']} --name \"{ds['speaker_name'] or ds['name']}\" --out finetune/output/{run_slug}/merged",
            },
        }

    def resolve_export_zip(self, ds_id: str, filename: str) -> Optional[Path]:
        p = self._ds_dir(ds_id) / Path(filename).name
        return p if p.is_file() else None

    # ── Pro Audio Slicer / Source Audio Workbench ────────────────────────────

    def check_phonemes(self, text: str) -> Dict[str, Any]:
        return _check_phonemes(text)

    def resolve_source_audio(self, ds_id: str, filename: str) -> Optional[Path]:
        p = self._ds_dir(ds_id) / "sources" / Path(filename).name
        return p if p.is_file() else None

    def get_source_info(self, ds_id: str, source_id: str) -> Tuple[Dict[str, Any], Path]:
        with self._lock:
            data = self._load_meta(ds_id)
            src = next((s for s in data.get("sources") or [] if s["id"] == source_id), None)
            if not src:
                raise FileNotFoundError("Không tìm thấy file nguồn.")
            p = self._ds_dir(ds_id) / "sources" / src["file_name"]
            if not p.is_file():
                raise FileNotFoundError("Không tìm thấy file audio nguồn.")
            return dict(src), p

    def add_source_audio(
        self,
        ds_id: str,
        src_path: str | Path,
        *,
        orig_name: str = "",
    ) -> Dict[str, Any]:
        """Import an existing audio/video file into the dataset's visual slicing workbench."""
        with self._lock:
            self._load_meta(ds_id)
            sources_dir = self._ds_dir(ds_id) / "sources"
            sources_dir.mkdir(parents=True, exist_ok=True)
            source_id = uuid.uuid4().hex[:10]
            fname = f"src_{source_id}.wav"
            dst = sources_dir / fname

        convert_to_wav(src_path, dst, sample_rate=48000, mono=True)
        metrics = analyze_audio(dst, min_sec=0.5, max_sec=7200.0)
        duration = float(metrics.get("duration") or 0.0)
        # Choose crisp resolution (~16 bars/sec, bounded to [600, 3600] bars)
        bars = max(600, min(3600, int(round(duration * 16))))
        peaks = compute_waveform_peaks(dst, bars=bars)

        source = {
            "id": source_id,
            "file_name": fname,
            "orig_name": orig_name or fname,
            "duration": duration,
            "sample_rate": int(metrics.get("sample_rate") or 48000),
            "metrics": metrics,
            "peaks": peaks,
            "segments": [],
            "created_at": time.time(),
        }
        with self._lock:
            data = self._load_meta(ds_id)
            data.setdefault("sources", []).insert(0, source)
            self._save_meta(ds_id, data)

        out = dict(source)
        out["url"] = f"/api/datasets/{ds_id}/source-audio/{fname}"
        return out

    def get_source(self, ds_id: str, source_id: str) -> Dict[str, Any]:
        with self._lock:
            data = self._load_meta(ds_id)
            for s in data.get("sources") or []:
                if s["id"] == source_id:
                    sp = self._ds_dir(ds_id) / "sources" / s["file_name"]
                    if not sp.is_file():
                        raise FileNotFoundError("File audio nguồn không tồn tại.")
                    out = dict(s)
                    out["url"] = f"/api/datasets/{ds_id}/source-audio/{s['file_name']}"
                    return out
        raise FileNotFoundError("Không tìm thấy file audio nguồn.")

    def delete_source(self, ds_id: str, source_id: str) -> bool:
        with self._lock:
            data = self._load_meta(ds_id)
            sources = data.get("sources") or []
            idx = next((i for i, s in enumerate(sources) if s["id"] == source_id), None)
            if idx is None:
                return False
            removed = sources.pop(idx)
            self._save_meta(ds_id, data)
        (self._ds_dir(ds_id) / "sources" / removed["file_name"]).unlink(missing_ok=True)
        return True

    def save_source_segments(
        self,
        ds_id: str,
        source_id: str,
        segments: List[Dict[str, Any]],
    ) -> Dict[str, Any]:
        """Persist draft regions & transcripts on a source audio file."""
        cleaned: List[Dict[str, Any]] = []
        for seg in segments:
            try:
                start = max(0.0, round(float(seg.get("start", 0.0)), 3))
                end = max(start + 0.05, round(float(seg.get("end", start + 0.5)), 3))
            except Exception:
                continue
            seg_id = str(seg.get("id") or uuid.uuid4().hex[:8])
            cleaned.append({
                "id": seg_id,
                "start": start,
                "end": end,
                "text": str(seg.get("text") or ""),
                "exported_clip_id": seg.get("exported_clip_id") or None,
            })
        cleaned.sort(key=lambda x: x["start"])

        with self._lock:
            data = self._load_meta(ds_id)
            for s in data.get("sources") or []:
                if s["id"] == source_id:
                    s["segments"] = cleaned
                    self._save_meta(ds_id, data)
                    out = dict(s)
                    out["url"] = f"/api/datasets/{ds_id}/source-audio/{s['file_name']}"
                    return out
        raise FileNotFoundError("Không tìm thấy file audio nguồn.")

    def detect_source_segments(
        self,
        ds_id: str,
        source_id: str,
        *,
        min_sec: float = 3.2,
        max_sec: float = 12.5,
        silence_db: float = 30.0,
    ) -> List[Dict[str, Any]]:
        """Auto-detect editable speech regions on an already-uploaded source WAV."""
        src = self.get_source(ds_id, source_id)
        wav_path = self._ds_dir(ds_id) / "sources" / src["file_name"]
        raw = detect_speech_segments(
            wav_path,
            min_sec=min_sec,
            max_sec=max_sec,
            silence_db=silence_db,
        )
        return [
            {
                "id": uuid.uuid4().hex[:8],
                "start": r["start"],
                "end": r["end"],
                "text": "",
                "exported_clip_id": None,
            }
            for r in raw
        ]

    def snap_source_segment(
        self,
        ds_id: str,
        source_id: str,
        start_sec: float,
        end_sec: float,
        *,
        top_db: int = 32,
        pad_ms: int = 60,
    ) -> Dict[str, float]:
        src = self.get_source(ds_id, source_id)
        wav_path = self._ds_dir(ds_id) / "sources" / src["file_name"]
        ns, ne = snap_region_to_speech(wav_path, start_sec, end_sec, top_db=top_db, pad_ms=pad_ms)
        return {"start": ns, "end": ne, "duration": round(max(0.0, ne - ns), 3)}

    def commit_source_segments(
        self,
        ds_id: str,
        source_id: str,
        segments: List[Dict[str, Any]],
        *,
        auto_trim: bool = False,
        auto_denoise: bool = False,
        fade_ms: float = 8.0,
    ) -> Dict[str, Any]:
        """Slice selected segments from a source WAV and add them as dataset clips with transcripts."""
        src = self.get_source(ds_id, source_id)
        wav_path = self._ds_dir(ds_id) / "sources" / src["file_name"]
        orig_stem = Path(src.get("orig_name") or src["file_name"]).stem

        added_clips: List[Dict[str, Any]] = []
        exported_map: Dict[str, str] = {}

        with tempfile.TemporaryDirectory() as tmpdir:
            for idx, seg in enumerate(segments, 1):
                start = float(seg.get("start", 0.0))
                end = float(seg.get("end", 0.0))
                if end - start < 0.25:
                    continue
                seg_id = str(seg.get("id") or "")
                text = str(seg.get("text") or "").strip()
                tmp_clip = Path(tmpdir) / f"slice_{idx:04d}.wav"
                slice_audio_wav(wav_path, tmp_clip, start, end, fade_ms=fade_ms, target_sr=48000)
                clip = self.add_clip(
                    ds_id,
                    tmp_clip,
                    text=text,
                    auto_trim=auto_trim,
                    auto_denoise=auto_denoise,
                    orig_name=f"{orig_stem}_{start:.2f}-{end:.2f}s.wav",
                )
                added_clips.append(clip)
                if seg_id:
                    exported_map[seg_id] = clip["id"]

        # Mark exported segments on the persisted source metadata
        if exported_map:
            with self._lock:
                data = self._load_meta(ds_id)
                for s in data.get("sources") or []:
                    if s["id"] == source_id:
                        for seg in s.get("segments") or []:
                            if seg["id"] in exported_map:
                                seg["exported_clip_id"] = exported_map[seg["id"]]
                        self._save_meta(ds_id, data)
                        break

        return {
            "added_count": len(added_clips),
            "added_clips": added_clips,
            "exported_map": exported_map,
            "source": self.get_source(ds_id, source_id),
            "dataset": self.get_dataset(ds_id),
        }

    def get_clip_hires_peaks(self, ds_id: str, clip_id: str, bars: int = 400) -> Dict[str, Any]:
        with self._lock:
            data = self._load_meta(ds_id)
            clip = next((c for c in data.get("clips") or [] if c["id"] == clip_id), None)
            if not clip:
                raise FileNotFoundError("Không tìm thấy clip.")
            wav_path = self._ds_dir(ds_id) / "raw_audio" / clip["file_name"]
            if not wav_path.is_file():
                raise FileNotFoundError("Không tìm thấy file audio.")
        peaks = compute_waveform_peaks(wav_path, bars=max(100, min(1200, int(bars))))
        return {"clip_id": clip_id, "duration": clip["metrics"]["duration"], "peaks": peaks}

    def crop_clip(
        self,
        ds_id: str,
        clip_id: str,
        start_sec: float,
        end_sec: float,
        *,
        text: Optional[str] = None,
        fade_ms: float = 8.0,
    ) -> Dict[str, Any]:
        """Precision-crop an existing clip in `raw_audio/` in-place and recompute metrics + peaks."""
        with self._lock:
            data = self._load_meta(ds_id)
            clip = next((c for c in data.get("clips") or [] if c["id"] == clip_id), None)
            if not clip:
                raise FileNotFoundError("Không tìm thấy clip.")
            wav_path = self._ds_dir(ds_id) / "raw_audio" / clip["file_name"]
            if not wav_path.is_file():
                raise FileNotFoundError("Không tìm thấy file audio.")

        with tempfile.NamedTemporaryFile(suffix=".wav", delete=False) as tmp:
            tmp_path = Path(tmp.name)
        try:
            slice_audio_wav(wav_path, tmp_path, start_sec, end_sec, fade_ms=fade_ms, target_sr=48000)
            os.replace(tmp_path, wav_path)
        except Exception:
            tmp_path.unlink(missing_ok=True)
            raise

        metrics = analyze_audio(wav_path)
        peaks = compute_waveform_peaks(wav_path, bars=64)
        ph = _check_phonemes(text) if text is not None else None

        with self._lock:
            data = self._load_meta(ds_id)
            for c in data.get("clips") or []:
                if c["id"] == clip_id:
                    c["metrics"] = metrics
                    c["peaks"] = peaks
                    c["trimmed"] = True
                    c["updated_at"] = time.time()
                    if text is not None and ph is not None:
                        c["text"] = text.strip()
                        c["phoneme_ok"] = ph["ok"]
                        c["phonemes_preview"] = ph["phones"]
                    self._save_meta(ds_id, data)
                    out = dict(c)
                    out["url"] = f"/api/datasets/{ds_id}/audio/{c['file_name']}"
                    return out
        raise FileNotFoundError("Không tìm thấy clip.")

# 🎙️ VieNeu Studio — Phòng thu Giọng nói AI Tiếng Việt

<p><a href="README.md">English</a> · <strong>Tiếng Việt</strong></p>

[![Documentation](https://img.shields.io/badge/Docs-sinhsac.github.io%2Fvieneu--studio-4F46E5?logo=readthedocs&logoColor=white)](https://sinhsac.github.io/vieneu-studio/)
[![Release](https://img.shields.io/github/v/release/sinhsac/vieneu-studio?color=10B981&label=Release)](https://github.com/sinhsac/vieneu-studio/releases)
[![Docker Package (CPU & GPU)](https://github.com/sinhsac/vieneu-studio/actions/workflows/docker.yml/badge.svg)](https://github.com/sinhsac/vieneu-studio/actions/workflows/docker.yml)
[![GHCR Image](https://img.shields.io/badge/GHCR-ghcr.io%2Fsinhsac%2Fvieneu--studio-2496ED?logo=docker&logoColor=white)](https://github.com/sinhsac/vieneu-studio/pkgs/container/vieneu-studio)
[![FastAPI](https://img.shields.io/badge/Backend-FastAPI-009688?logo=fastapi&logoColor=white)](https://fastapi.tiangolo.com)
[![React](https://img.shields.io/badge/Frontend-React%2019%20%2B%20Vite-61DAFB?logo=react&logoColor=111)](https://react.dev)
[![Powered by VieNeu-TTS](https://img.shields.io/badge/Engine-vieneu%20PyPI-indigo?logo=pypi&logoColor=white)](https://pypi.org/project/vieneu/)

📖 **Tài liệu hướng dẫn đầy đủ**: **[https://sinhsac.github.io/vieneu-studio/](https://sinhsac.github.io/vieneu-studio/)**

**VieNeu Studio** là ứng dụng phòng thu giọng nói AI độc lập (Web Studio + Bàn cắt audio chuẩn Fine-tune + OpenAI-compatible TTS API trong **1 container duy nhất**), sử dụng thư viện [`vieneu`](https://pypi.org/project/vieneu/) (`48 kHz`, chạy mượt trên CPU/ONNX hoặc tăng tốc GPU CUDA) và hỗ trợ đầy đủ **chuyển đổi giao diện song ngữ Tiếng Việt / English**.

<p align="center">
  <img src="screenshots/tts-studio-dark.png" alt="VieNeu Studio — Dark Mode" width="100%" />
</p>

---

## ✨ Tính năng nổi bật

| Không gian | Tính năng chính |
| :--- | :--- |
| **1. Đọc văn bản (TTS Studio)** | Chèn nhanh thẻ cảm xúc (`[cười]`, `[thở dài]`, `[hắng giọng]`), phím tắt `Ctrl+Enter`, nhập file (`.txt`, `.md`, `.srt`, `.pdf`) hoặc trích xuất từ **URL**, tìm kiếm & nghe thử 25+ giọng, xuất **MP3 / WAV 48 kHz** chuẩn `-16 LUFS`. |
| **2. Hội thoại & Podcast** | Biên tập kịch bản nhiều nhân vật, chỉnh khoảng nghỉ từng lượt, dán kịch bản nhanh (`Tên: Lời thoại`). |
| **3. Truyện đọc & Xuất MP3 cho Web** | Dán nguyên bộ truyện → **tự tách chương**, xuất MP3 gắn sẵn thẻ **ID3**, chuẩn hoá `-16 LUFS`, đóng gói **ZIP + `playlist.json`**. |
| **4. SRT & Lồng tiếng Video MP4** | Nạp video + phụ đề `.srt`, giữ đúng mốc thời gian hoặc nối liền, trộn âm lượng tiếng gốc (`0%–80%`), ghép nhanh ra **`.mp4`** qua `ffmpeg`. |
| **5. Voice Lab (Clone & Thư viện Giọng)** | Tải audio hoặc **thu âm trực tiếp từ Micro**, **lọc nhiễu AI (ONNX Denoise)** có chế độ nghe so sánh Bản gốc vs Đã lọc, lưu vĩnh viễn vào `~/.vieneu/`. |
| **6. Dataset Fine-tune (LoRA) + Bàn cắt Audio Pro** | **4 chế độ tạo dữ liệu chuẩn `3–15s`**:<br>• **Cắt Audio & Gõ Text Chuyên Nghiệp (Pro)**: nạp file audio/video có sẵn lên sóng âm độ phân giải cao + **Minimap**, zoom/pan (`Ctrl+Cuộn`), kéo tạo & chỉnh mép đoạn theo mili-giây, **Tự phát hiện câu nói**, **Gọn khoảng lặng**, **Tách đôi (`S`) / Gộp đoạn**, lặp đoạn tốc độ `0.5x–1.5x`, kiểm tra phiên âm **`sea-g2p`** tức thì khi gõ (`Ctrl+Space` nghe lại, `Ctrl+Enter` sang đoạn kế), tự lưu nháp.<br>• **Thu âm Teleprompter** (kịch bản Tiếng Việt & Tiếng Anh).<br>• **Tự cắt nhanh** theo khoảng lặng & **Tải nhiều clip + CSV**.<br>• Nút **Cắt chỉnh** sóng âm cho từng clip đã có + xuất `metadata.csv` & `raw_audio/` ra `.zip` hoặc thư mục host. |
| **7. Thư viện Audio & OpenAI TTS API** | Lưu lịch sử tự động + **Canvas Waveform Player** neo dưới màn hình (`Space` phát/dừng, Sáng/Tối, nút đổi ngôn ngữ **VI / EN**). Tích hợp sẵn endpoint chuẩn OpenAI **`POST /v1/audio/speech`** ngay trên cùng cổng `8765`. |

---

## 📸 Hình ảnh thực tế

<table>
  <tr>
    <td><strong>Đọc văn bản — Light Mode</strong><br /><img src="screenshots/tts-studio-light.png" alt="VieNeu Studio Light Mode" /></td>
    <td><strong>Truyện đọc & Xuất MP3 cho Web</strong><br /><img src="screenshots/audiobook-mp3.png" alt="VieNeu Studio Audiobook MP3" /></td>
  </tr>
  <tr>
    <td><strong>SRT & Lồng tiếng Video MP4</strong><br /><img src="screenshots/video-dubbing.png" alt="VieNeu Studio Video Dubbing" /></td>
    <td><strong>Voice Lab — Clone & Thư viện Giọng</strong><br /><img src="screenshots/voicelab.png" alt="VieNeu Studio Voice Lab" /></td>
  </tr>
  <tr>
    <td colspan="2"><strong>Bộ thu thập Dataset Fine-tune LoRA & Bàn cắt sóng âm Pro</strong><br /><img src="screenshots/dataset-collector.png" alt="VieNeu Studio Dataset Collector" /></td>
  </tr>
</table>

---

## 🚀 Chạy nhanh bằng Docker Compose (Khuyên dùng)

GitHub Actions tự động build & phát hành sẵn 2 biến thể Docker Package trên **GHCR** — người dùng **chỉ cần chạy `docker compose up -d`**, không cần cài Python/Node hay build lại:

- `ghcr.io/sinhsac/vieneu-studio:latest` (alias `:cpu`) — **CPU / ONNX Runtime** (nhẹ, không cần GPU)
- `ghcr.io/sinhsac/vieneu-studio:gpu` — **NVIDIA CUDA 12.8 / PyTorch**

### Chạy không cần clone repo:
```bash
mkdir vieneu-studio && cd vieneu-studio
curl -fsSLO https://raw.githubusercontent.com/sinhsac/vieneu-studio/main/docker-compose.yml

# Bản CPU (mặc định -> http://localhost:8765)
docker compose up -d

# Hoặc bản GPU NVIDIA (-> http://localhost:8765)
docker compose --profile gpu up -d vieneu-studio-gpu
```

### Cập nhật & Quản lý:
```bash
# Kéo bản mới nhất từ GHCR và khởi động lại
docker compose pull && docker compose up -d

# Xem log
docker compose logs -f

# Đổi cổng hoặc chọn model INT8 tăng tốc CPU
VIENEU_STUDIO_PORT=9000 VIENEU_STUDIO_PROFILE=v3turbo_int8 docker compose up -d
```

### Gọi OpenAI-compatible TTS API (tích hợp sẵn trên cùng cổng `8765`):
```bash
curl -X POST http://localhost:8765/v1/audio/speech \
  -H "Content-Type: application/json" \
  -d '{"model":"v3turbo_fp32","voice":"Hải Đăng","input":"Xin chào, đây là VieNeu Studio!","response_format":"mp3"}' \
  --output hello.mp3
```
*(Đặt biến môi trường `VIENEU_API_KEY` nếu muốn bật xác thực `Authorization: Bearer <key>` cho `/v1/*`.)*

### Build Docker cục bộ (dành cho dev):
```bash
docker compose -f docker-compose.yml -f docker-compose.build.yml up -d --build
```

---

## 💻 Chạy trực tiếp trên máy (Local Dev)

**Yêu cầu:** Python 3.10+ (`uv`), Node.js 18+, `ffmpeg`.

```bash
chmod +x run.sh
./run.sh
```

Chế độ phát triển Frontend (Vite HMR proxy `/api` → `8765`):
```bash
# Terminal 1: Backend FastAPI
./run.sh

# Terminal 2: Frontend Dev
cd frontend && npm install && npm run dev
```

Nâng cấp lõi `vieneu` khi có phiên bản mới trên PyPI:
```bash
uv lock --upgrade-package vieneu && uv sync
```

---

## 📄 Giấy phép

Phát hành theo giấy phép **Apache-2.0** (xem [LICENSE](LICENSE)).
Thư viện tổng hợp giọng nói [`vieneu`](https://pypi.org/project/vieneu/) được cài đặt dưới dạng dependency độc lập qua PyPI.

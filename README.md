# 🎙️ VieNeu Studio — Self-Hosted AI Voice Studio

<p><strong>English</strong> · <a href="README.vi.md">Tiếng Việt</a></p>

[![Documentation](https://img.shields.io/badge/Docs-sinhsac.github.io%2Fvieneu--studio-4F46E5?logo=readthedocs&logoColor=white)](https://sinhsac.github.io/vieneu-studio/)
[![Release](https://img.shields.io/github/v/release/sinhsac/vieneu-studio?color=10B981&label=Release)](https://github.com/sinhsac/vieneu-studio/releases)
[![Docker Package (CPU & GPU)](https://github.com/sinhsac/vieneu-studio/actions/workflows/docker.yml/badge.svg)](https://github.com/sinhsac/vieneu-studio/actions/workflows/docker.yml)
[![GHCR Image](https://img.shields.io/badge/GHCR-ghcr.io%2Fsinhsac%2Fvieneu--studio-2496ED?logo=docker&logoColor=white)](https://github.com/sinhsac/vieneu-studio/pkgs/container/vieneu-studio)
[![FastAPI](https://img.shields.io/badge/Backend-FastAPI-009688?logo=fastapi&logoColor=white)](https://fastapi.tiangolo.com)
[![React](https://img.shields.io/badge/Frontend-React%2019%20%2B%20Vite-61DAFB?logo=react&logoColor=111)](https://react.dev)
[![Engine: vieneu PyPI](https://img.shields.io/badge/Engine-vieneu%20PyPI-indigo?logo=pypi&logoColor=white)](https://pypi.org/project/vieneu/)

📖 **Full Documentation Portal**: **[https://sinhsac.github.io/vieneu-studio/](https://sinhsac.github.io/vieneu-studio/)**

**VieNeu Studio** is a standalone, single-port **Vietnamese & bilingual AI Voice Studio** (Web Studio + Pro LoRA Fine-tune Audio Slicer + OpenAI-compatible TTS API in **one Docker container**), powered by [`vieneu`](https://pypi.org/project/vieneu/) (`48 kHz`, smooth on CPU/ONNX or accelerated on NVIDIA CUDA GPU) with a **full Vietnamese / English UI switcher**.

<p align="center">
  <img src="screenshots/tts-studio-dark.png" alt="VieNeu Studio — Dark Mode" width="100%" />
</p>

---

## ✨ 7 Production Workspaces + Built-in OpenAI API

| Workspace | Key Capabilities |
| :--- | :--- |
| **1. Text to Speech (TTS Studio)** | **Low-latency Live Stream TTS** (gapless Web Audio playback starting on chunk #1 with TTFB display), emotion tags (`[cười]`, `[thở dài]`, `[hắng giọng]`), `Ctrl+Enter`, file/URL import, 25+ voices, **Studio Mastering** (`Podcast -16 LUFS`, `YouTube -14 LUFS`, `Broadcast`) & **BGM Auto-Ducking**. |
| **2. Dialogue & Podcast** | Multi-speaker script timeline with per-character voice/color, custom inter-turn pauses, bulk quick-paste (`Speaker: Line`), plus **BGM Auto-Ducking** & **Podcast Mastering**. |
| **3. Audiobook MP3 Exporter** | Direct **EPUB / DOCX / PDF / TXT** import, auto-split chapters, **Multi-Voice Novel Mode** (separate character voice for quoted `“...”` / `—` dialogue), **ID3 tags**, **BGM Auto-Ducking**, and ready-to-host **ZIP + `playlist.json`**. |
| **4. SRT & Video Dubbing (MP4)** | Upload video + 1-click **Auto-SRT via Whisper** or `.srt` upload, preserve timestamps or concatenate, **sidechain Auto-Ducking** on original video audio, mastering, and fast `ffmpeg` **`.mp4`** muxing. |
| **5. Voice Lab (Cloning & Library)** | Upload reference audio or **record live from Microphone**, **ONNX AI Denoise** + **FFmpeg Studio Voice Cleaner** (high-pass, spectral denoise, silence trim, `-16 LUFS`) with A/B comparison, permanent save to `~/.vieneu/`. |
| **6. Fine-Tune Dataset (LoRA) + Pro Audio Slicer** | **4 data prep modes for `3–15s` clips**:<br>• **Pro Audio Slicer & Transcriber**: interactive waveform + **Minimap**, zoom/pan (`Ctrl+Scroll`), drag-to-cut, **Auto-Detect Speech**, **Auto-Transcribe (Whisper)** for all or single segments, **Snap Silence**, **Split (`S`) / Merge**, slow-speed looping (`0.5x–1.5x`), live **`sea-g2p`** phoneme check.<br>• **Teleprompter Recording** (Vietnamese & English packs), **Quick Auto-Split**, **Bulk Upload + CSV**, **Studio Voice Cleaner**, **Precision Crop**, ZIP / host export. |
| **7. Studio Tools (Pro Suite)** | • **Custom Pronunciation Lexicon**: word/phrase/Regex rules with live preview applied across Web UI & OpenAI API.<br>• **Batch CSV / JSONL Export**: synthesize hundreds of rows into named MP3/WAV + `manifest.json` ZIP.<br>• **API Keys & Playground**: create/revoke `sk-vieneu-...` Bearer keys, usage/latency logs, interactive `/v1/audio/speech` (`stream: true`) tester & copy-paste snippets (`cURL`, Python, Open WebUI, Home Assistant).<br>• **Whisper ASR & BGM Library**: configure OpenAI/Groq/Local Whisper API (or local `faster-whisper`) & manage reusable BGM tracks. |
| **8. Media Library & OpenAI Streaming API** | Auto-saved history + bottom **Canvas Waveform Player** (`Space` play/pause, Light/Dark theme, **VI/EN UI toggle**). OpenAI-compatible **`POST /v1/audio/speech`** (with `stream: true`) on port `8765`. |

---

## 📸 Screenshots

<table>
  <tr>
    <td><strong>TTS Studio — Light Mode</strong><br /><img src="screenshots/tts-studio-light.png" alt="VieNeu Studio Light Mode" /></td>
    <td><strong>Audiobook MP3 Exporter (ZIP + playlist.json)</strong><br /><img src="screenshots/audiobook-mp3.png" alt="VieNeu Studio Audiobook MP3" /></td>
  </tr>
  <tr>
    <td><strong>SRT &amp; Video Dubbing (MP4)</strong><br /><img src="screenshots/video-dubbing.png" alt="VieNeu Studio Video Dubbing" /></td>
    <td><strong>Voice Lab — Zero-Shot Cloning &amp; Library</strong><br /><img src="screenshots/voicelab.png" alt="VieNeu Studio Voice Lab" /></td>
  </tr>
  <tr>
    <td colspan="2"><strong>Fine-Tune LoRA Dataset Collector &amp; Pro Audio Slicer</strong><br /><img src="screenshots/dataset-collector.png" alt="VieNeu Studio Dataset Collector" /></td>
  </tr>
</table>

---

## 🚀 Quick Start with Docker Compose (Recommended)

GitHub Actions automatically builds & publishes 2 pre-built GHCR Docker images — **no Python, Node.js, or local build required**:

- `ghcr.io/sinhsac/vieneu-studio:latest` (alias `:cpu`) — **CPU / ONNX Runtime** (lightweight, torch-free)
- `ghcr.io/sinhsac/vieneu-studio:gpu` — **NVIDIA CUDA 12.8 / PyTorch**

### Zero-clone startup:
```bash
mkdir vieneu-studio && cd vieneu-studio
curl -fsSLO https://raw.githubusercontent.com/sinhsac/vieneu-studio/main/docker-compose.yml

# CPU / ONNX (default -> http://localhost:8765)
docker compose up -d

# Or NVIDIA CUDA GPU (-> http://localhost:8765)
docker compose --profile gpu up -d vieneu-studio-gpu
```

### Update & Manage:
```bash
# Pull latest image from GHCR and recreate
docker compose pull && docker compose up -d

# Stream logs
docker compose logs -f

# Custom port + faster INT8 CPU profile + optional API key
VIENEU_STUDIO_PORT=9000 VIENEU_STUDIO_PROFILE=v3turbo_int8 docker compose up -d
```

### Built-in OpenAI-Compatible TTS API (same port `8765`):
```bash
curl -X POST http://localhost:8765/v1/audio/speech \
  -H "Content-Type: application/json" \
  -d '{"model":"v3turbo_fp32","voice":"Hải Đăng","input":"Hello from VieNeu Studio!","response_format":"mp3"}' \
  --output hello.mp3
```
*(Set `VIENEU_API_KEY` to protect `/v1/*` routes with `Authorization: Bearer <key>`.)*

### Local Docker Build (for developers):
```bash
docker compose -f docker-compose.yml -f docker-compose.build.yml up -d --build
```

---

## 💻 Local Development

**Requirements:** Python 3.10+ (`uv`), Node.js 18+, `ffmpeg`.

```bash
chmod +x run.sh
./run.sh
```

Frontend HMR dev mode (proxies `/api` → `8765`):
```bash
# Terminal 1: FastAPI Backend
./run.sh

# Terminal 2: React/Vite Dev Server
cd frontend && npm install && npm run dev
```

Upgrade the underlying `vieneu` engine anytime:
```bash
uv lock --upgrade-package vieneu && uv sync
```

---

## 📁 Project Structure

```text
vieneu-studio/
├── pyproject.toml              # Clean dependencies: vieneu (PyPI), FastAPI, Uvicorn, librosa...
├── uv.lock                     # Reproducible lockfile
├── backend/
│   ├── server.py               # FastAPI + SSE streaming + OpenAI /v1/audio/speech + SPA server
│   ├── engine.py               # VieNeu v3 lifecycle manager (FP32 / INT8 / Nano)
│   ├── dataset.py              # Fine-tune LoRA dataset studio, Pro Slicer backend & G2P check
│   ├── audio_ops.py            # Sample-accurate WAV slicing, speech detection, snapping, loudnorm
│   ├── audiobook.py            # Chapter splitter & MP3/ID3/playlist.json/ZIP exporter
│   ├── video_dub.py            # SRT dubbing & ffmpeg MP4 muxing
│   ├── srt_utils.py            # Self-contained SRT parser & non-overlapping timeline assembler
│   ├── user_voices.py          # Persistent cloned voice store (~/.vieneu/)
│   └── history.py              # Persistent media history
├── frontend/                   # React 19 + TypeScript + Vite + Tailwind CSS v4 (VI / EN i18n)
│   └── src/
│       ├── lib/i18n.tsx        # Lightweight VI/EN bilingual context
│       └── components/
│           ├── AudioSegmentEditor.tsx  # DAW-style Pro Audio Slicer + Minimap + Transcriber
│           └── ClipCropModal.tsx       # Visual precision crop modal for existing clips
├── docs/                       # Dedicated GitHub Pages documentation site
├── Dockerfile                  # Multi-stage build (frontend + --target cpu / --target gpu)
├── docker-compose.yml          # Pull-only GHCR Compose (CPU default + GPU profile)
├── docker-compose.build.yml    # Local build override
├── .github/workflows/docker.yml # CI/CD publishing :latest, :cpu, :gpu to GHCR
└── run.sh                      # One-command local launcher
```

---

## 📄 License

Released under the **Apache-2.0 License** (see [LICENSE](LICENSE)).
The [`vieneu`](https://pypi.org/project/vieneu/) TTS engine is installed as an independent PyPI dependency.

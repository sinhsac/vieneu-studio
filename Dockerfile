# ==============================================================================
# Stage 1: Build React + Vite + Tailwind CSS v4 frontend
# ==============================================================================
FROM node:22-slim AS frontend

WORKDIR /web
COPY frontend/package.json frontend/package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY frontend/ ./
RUN npm run build

# ==============================================================================
# Stage 2A: CPU / ONNX Runtime image (default target — lightweight, torch-free)
#   docker build --target cpu -t vieneu-studio:cpu .
# ==============================================================================
FROM python:3.12-slim-bookworm AS cpu

LABEL org.opencontainers.image.title="VieNeu Studio (CPU)" \
      org.opencontainers.image.description="Modern Vietnamese AI Voice Studio + Pro Audio Slicer + OpenAI TTS API (ONNX CPU)" \
      org.opencontainers.image.source="https://github.com/sinhsac/vieneu-studio" \
      org.opencontainers.image.licenses="Apache-2.0"

ENV PYTHONUNBUFFERED=1 \
    UV_PROJECT_ENVIRONMENT="/opt/venv" \
    UV_LINK_MODE=copy \
    PATH="/opt/venv/bin:$PATH" \
    PYTHONPATH="/workspace" \
    HF_HOME="/data/hf_cache" \
    VIENEU_HOME="/data/vieneu" \
    VIENEU_FINETUNE_DIR="/data/finetune_dataset" \
    VIENEU_STUDIO_HOST="0.0.0.0" \
    VIENEU_STUDIO_PORT="8765" \
    VIENEU_STUDIO_PROFILE="v3turbo_fp32"

RUN apt-get update && apt-get install -y --no-install-recommends \
    ffmpeg \
    libsndfile1 \
    curl \
    && rm -rf /var/lib/apt/lists/*

COPY --from=ghcr.io/astral-sh/uv:latest /uv /uvx /bin/

RUN useradd --create-home --uid 1000 app \
    && mkdir -p /workspace /opt/venv /data/hf_cache /data/vieneu /data/finetune_dataset \
    && chown -R app:app /workspace /opt/venv /data

WORKDIR /workspace

COPY --chown=app:app pyproject.toml uv.lock ./
RUN uv sync --frozen --no-dev --no-install-project --no-build --no-cache \
    && rm -rf /root/.cache

COPY --chown=app:app backend/ backend/
COPY --chown=app:app examples/ examples/
COPY --chown=app:app --from=frontend /web/dist frontend/dist

USER app
EXPOSE 8765

HEALTHCHECK --interval=30s --timeout=5s --start-period=45s --retries=3 \
    CMD curl -fsS http://127.0.0.1:8765/health || exit 1

CMD ["python", "-m", "backend.server", "--host", "0.0.0.0", "--port", "8765"]

# ==============================================================================
# Stage 2B: NVIDIA CUDA 12.8 GPU image (PyTorch v3 Turbo acceleration)
#   docker build --target gpu -t vieneu-studio:gpu .
#   Uses -base (~100 MB) instead of -runtime (~1.2 GB) because PyTorch cu128
#   wheels already bundle nvidia-cuda-runtime, cuBLAS, cuDNN, NCCL, etc.
# ==============================================================================
FROM nvidia/cuda:12.8.0-base-ubuntu24.04 AS gpu

LABEL org.opencontainers.image.title="VieNeu Studio (GPU)" \
      org.opencontainers.image.description="Modern Vietnamese AI Voice Studio + Pro Audio Slicer + OpenAI TTS API (CUDA 12.8 GPU)" \
      org.opencontainers.image.source="https://github.com/sinhsac/vieneu-studio" \
      org.opencontainers.image.licenses="Apache-2.0"

ENV DEBIAN_FRONTEND=noninteractive \
    PYTHONUNBUFFERED=1 \
    UV_PROJECT_ENVIRONMENT="/opt/venv" \
    UV_LINK_MODE=copy \
    PATH="/opt/venv/bin:$PATH" \
    PYTHONPATH="/workspace" \
    HF_HOME="/data/hf_cache" \
    VIENEU_HOME="/data/vieneu" \
    VIENEU_FINETUNE_DIR="/data/finetune_dataset" \
    VIENEU_STUDIO_HOST="0.0.0.0" \
    VIENEU_STUDIO_PORT="8765" \
    VIENEU_STUDIO_PROFILE="v3turbo_fp32"

RUN apt-get update && apt-get install -y --no-install-recommends \
    python3.12 \
    ca-certificates \
    ffmpeg \
    libsndfile1 \
    curl \
    && rm -rf /var/lib/apt/lists/* \
    && update-alternatives --install /usr/bin/python3 python3 /usr/bin/python3.12 1 \
    && update-alternatives --install /usr/bin/python python /usr/bin/python3.12 1

COPY --from=ghcr.io/astral-sh/uv:latest /uv /uvx /bin/

RUN (id -u app >/dev/null 2>&1 || useradd --create-home --uid 1001 app) \
    && mkdir -p /workspace /opt/venv /data/hf_cache /data/vieneu /data/finetune_dataset \
    && chown -R app:app /workspace /opt/venv /data

WORKDIR /workspace

COPY --chown=app:app pyproject.toml uv.lock ./
RUN uv sync --frozen --no-dev --extra cuda --no-install-project --no-build --no-cache \
    && rm -rf /root/.cache

COPY --chown=app:app backend/ backend/
COPY --chown=app:app examples/ examples/
COPY --chown=app:app --from=frontend /web/dist frontend/dist

USER app
EXPOSE 8765

HEALTHCHECK --interval=30s --timeout=5s --start-period=60s --retries=3 \
    CMD curl -fsS http://127.0.0.1:8765/health || exit 1

CMD ["python", "-m", "backend.server", "--host", "0.0.0.0", "--port", "8765"]

FROM python:3.11-slim

WORKDIR /srv

# ffmpeg decodes the browser's webm/ogg recordings for Whisper
RUN apt-get update \
    && apt-get install -y --no-install-recommends ffmpeg \
    && rm -rf /var/lib/apt/lists/*

COPY backend/requirements.txt backend/requirements.txt
RUN pip install --no-cache-dir torch==2.16.0 --index-url https://download.pytorch.org/whl/cpu \
    && pip install --no-cache-dir -r backend/requirements.txt

COPY backend backend
COPY frontend frontend

RUN useradd --create-home app \
    && mkdir -p backend/uploads backend/whisper_cache \
    && chown -R app:app backend
USER app
WORKDIR /srv/backend

EXPOSE 8000
HEALTHCHECK --interval=30s --timeout=5s --start-period=180s \
    CMD python -c "import urllib.request; urllib.request.urlopen('http://127.0.0.1:8000/api/health')"

# One worker: sessions are held in memory and each worker loads its own model.
CMD ["uvicorn", "main:app", "--host", "0.0.0.0", "--port", "8000"]

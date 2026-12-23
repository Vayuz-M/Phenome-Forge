FROM python:3.11-slim

WORKDIR /srv

COPY backend/requirements.txt backend/requirements.txt
RUN pip install --no-cache-dir -r backend/requirements.txt

COPY backend backend
COPY frontend frontend

RUN useradd --create-home app \
    && mkdir -p backend/uploads backend/whisper_cache \
    && chown -R app:app backend
USER app
WORKDIR /srv/backend

# Download the model now so the app starts quickly and works offline.
ARG WHISPER_MODEL=base
ENV WHISPER_MODEL=$WHISPER_MODEL
RUN python -c "from pronunciation_service import get_whisper_model; get_whisper_model()"

EXPOSE 8000
HEALTHCHECK --interval=30s --timeout=5s --start-period=180s \
    CMD python -c "import os, urllib.request; urllib.request.urlopen('http://127.0.0.1:' + os.getenv('PORT', '8000') + '/api/health')"

# One worker: sessions are held in memory and each worker loads its own model.
CMD ["sh", "-c", "exec uvicorn main:app --host 0.0.0.0 --port ${PORT:-8000}"]

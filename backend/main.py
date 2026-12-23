"""
main.py — Phoneme Forge
FastAPI backend: audio upload, transcription, scoring, feedback.
"""

import os
import sys
import uuid
import logging
import threading
from pathlib import Path
from contextlib import asynccontextmanager

from fastapi import FastAPI, UploadFile, File, Form, HTTPException, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, JSONResponse
from fastapi.staticfiles import StaticFiles
from dotenv import load_dotenv
from slowapi import Limiter, _rate_limit_exceeded_handler
from slowapi.errors import RateLimitExceeded
from slowapi.util import get_remote_address

BASE_DIR = Path(__file__).resolve().parent
if str(BASE_DIR) not in sys.path:
    sys.path.insert(0, str(BASE_DIR))

load_dotenv(BASE_DIR / ".env")

# ── Logging ───────────────────────────────────────────────────────────────────
logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s | %(levelname)-8s | %(name)s | %(message)s",
)
logger = logging.getLogger(__name__)

# ── In-memory session store ───────────────────────────────────────────────────
# Sessions live in this process only, so run a single worker.
MAX_SESSIONS = 500
MAX_REFERENCE_CHARS = 500
MAX_UPLOAD_BYTES = int(os.getenv("MAX_UPLOAD_MB", "25")) * 1024 * 1024

sessions: dict = {}
sessions_lock = threading.Lock()


def store_session(session_id: str, session: dict) -> None:
    """Save a session, evicting the oldest ones (and their audio) over the cap."""
    with sessions_lock:
        previous = sessions.pop(session_id, None)
        sessions[session_id] = session
        evicted = [previous] if previous else []
        while len(sessions) > MAX_SESSIONS:
            evicted.append(sessions.pop(next(iter(sessions))))
    for old in evicted:
        if old["audio_path"] != session["audio_path"]:
            Path(old["audio_path"]).unlink(missing_ok=True)


def parse_session_id(value: str) -> str:
    """Session ids become file names, so accept nothing but a UUID."""
    try:
        return str(uuid.UUID(value))
    except ValueError:
        raise HTTPException(400, "Invalid session id.")


# ── Lifespan ──────────────────────────────────────────────────────────────────
@asynccontextmanager
async def lifespan(app: FastAPI):
    logger.info("🎙  Phoneme Forge starting…")
    # Pre-warm Whisper model in background
    try:
        from pronunciation_service import get_whisper_model
        get_whisper_model()
        logger.info("✅ Whisper model ready.")
    except Exception as e:
        logger.warning(f"Whisper pre-warm failed (will load on first request): {e}")
    yield
    logger.info("🛑 Server shutting down.")


# ── App ────────────────────────────────────────────────────────────────────────
app = FastAPI(
    title="Phoneme Forge",
    version="1.0.0",
    lifespan=lifespan,
)

limiter = Limiter(key_func=get_remote_address)
app.state.limiter = limiter
app.add_exception_handler(RateLimitExceeded, _rate_limit_exceeded_handler)

# The frontend is served from this same origin, so CORS is opt-in.
allowed_origins = [o.strip() for o in os.getenv("ALLOWED_ORIGINS", "").split(",") if o.strip()]
if allowed_origins:
    app.add_middleware(
        CORSMiddleware,
        allow_origins=allowed_origins,
        allow_methods=["GET", "POST"],
        allow_headers=["*"],
    )


@app.middleware("http")
async def security_headers(request: Request, call_next):
    response = await call_next(request)
    response.headers["X-Content-Type-Options"] = "nosniff"
    response.headers["X-Frame-Options"] = "DENY"
    response.headers["Referrer-Policy"] = "strict-origin-when-cross-origin"
    return response


# ── Uploads temp dir ──────────────────────────────────────────────────────────
UPLOAD_DIR = BASE_DIR / "uploads"
UPLOAD_DIR.mkdir(exist_ok=True)


# ══════════════════════════════════════════════════════════════════════════════
# API ROUTES
# ══════════════════════════════════════════════════════════════════════════════

@app.get("/api/health")
async def health():
    return {"status": "ok", "service": "Phoneme Forge"}


@app.get("/api/reference-sentences")
async def get_reference_sentences():
    """Return the list of practice sentences."""
    return {
        "sentences": [
            "Speech therapy helps people improve communication.",
            "The quick brown fox jumps over the lazy dog.",
            "She sells seashells by the seashore.",
            "How much wood would a woodchuck chuck?",
            "Peter Piper picked a peck of pickled peppers.",
            "The weather outside is frightful but the fire is delightful.",
            "Artificial intelligence is transforming the modern world.",
            "Practice makes perfect when learning a new language.",
            "Beautiful flowers bloom in the spring sunshine.",
            "Technology connects people across the entire globe.",
        ]
    }


# These two endpoints are plain `def` so FastAPI runs their blocking work in a
# thread pool; Whisper would otherwise freeze the server for every other user.
@app.post("/api/record-audio")
@limiter.limit("30/minute")
def record_audio(
    request: Request,
    audio: UploadFile = File(...),
    session_id: str = Form(default=""),
):
    """
    Accept a recorded audio file, save it, return a session_id.
    """
    session_id = parse_session_id(session_id) if session_id else str(uuid.uuid4())

    ct = (audio.content_type or "").lower()
    suffix = ".webm"
    if "wav" in ct:     suffix = ".wav"
    elif "mp4" in ct:   suffix = ".mp4"
    elif "ogg" in ct:   suffix = ".ogg"
    elif "mpeg" in ct or "mp3" in ct: suffix = ".mp3"

    save_path = UPLOAD_DIR / f"{session_id}{suffix}"
    data = audio.file.read(MAX_UPLOAD_BYTES + 1)
    file_size = len(data)
    if file_size > MAX_UPLOAD_BYTES:
        raise HTTPException(413, "Recording is too large.")
    if file_size < 100:
        raise HTTPException(400, "Audio file is too small or empty.")
    save_path.write_bytes(data)

    store_session(session_id, {
        "audio_path": str(save_path),
        "transcription": None,
        "scores": None,
        "feedback": None,
    })

    logger.info(f"Audio saved: {save_path} ({file_size} bytes) — session {session_id}")
    return {"session_id": session_id, "file_size": file_size, "status": "received"}


@app.post("/api/analyze-pronunciation")
@limiter.limit("20/minute")
def analyze_pronunciation(
    request: Request,
    session_id: str = Form(...),
    reference: str = Form(..., min_length=1, max_length=MAX_REFERENCE_CHARS),
):
    """
    Full pipeline:
    1. Transcribe audio with Whisper
    2. Calculate similarity + scores
    3. Generate AI feedback
    Returns complete analysis.
    """
    session = sessions.get(session_id)
    if session is None:
        raise HTTPException(404, "Session not found. Please record audio first.")
    audio_path = session["audio_path"]

    if not Path(audio_path).exists():
        raise HTTPException(404, "Audio file not found. Please re-record.")

    # ── Step 1: Transcribe ────────────────────────────────────────────────────
    logger.info(f"[{session_id}] Transcribing…")
    try:
        from pronunciation_service import transcribe_audio
        transcription = transcribe_audio(audio_path)
        spoken_text = transcription["text"]
        segments    = transcription["segments"]
        logger.info(f"[{session_id}] Transcribed {len(spoken_text)} characters")
    except Exception:
        logger.exception(f"[{session_id}] Transcription failed")
        raise HTTPException(500, "Transcription failed. Please try recording again.")
    finally:
        # Voice recordings are personal data: never keep them after use.
        Path(audio_path).unlink(missing_ok=True)

    if not spoken_text:
        return JSONResponse({
            "session_id": session_id,
            "spoken_text": "",
            "reference": reference,
            "scores": {"total": 0, "accuracy": 0, "fluency": 0, "completeness": 0, "similarity_raw": 0},
            "feedback": "SUMMARY: No speech detected in your recording.\n\nIMPROVEMENTS:\n• Make sure your microphone is working\n• Speak clearly into the microphone\n• Check browser microphone permissions\n\nPRACTICE TIP: Try recording again in a quiet environment.",
            "word_diff": [],
        })

    # ── Step 2: Score ─────────────────────────────────────────────────────────
    from pronunciation_service import calculate_similarity, calculate_pronunciation_score, word_diff
    similarity = calculate_similarity(reference, spoken_text)
    scores     = calculate_pronunciation_score(similarity, segments)
    diff       = word_diff(reference, spoken_text)
    logger.info(f"[{session_id}] Score: {scores['total']}/100 (similarity: {similarity})")

    # ── Step 3: Feedback ──────────────────────────────────────────────────────
    from feedback_generator import generate_ai_feedback
    feedback = generate_ai_feedback(reference, spoken_text, scores, diff)

    # Cache in session
    session.update({
        "transcription": spoken_text,
        "scores": scores,
        "feedback": feedback,
        "reference": reference,
    })

    return {
        "session_id": session_id,
        "spoken_text": spoken_text,
        "reference": reference,
        "scores": scores,
        "feedback": feedback,
        "word_diff": diff,
    }


@app.get("/api/score/{session_id}")
async def get_score(session_id: str):
    """Retrieve cached score for a session."""
    s = sessions.get(session_id)
    if s is None:
        raise HTTPException(404, "Session not found.")
    if not s.get("scores"):
        raise HTTPException(400, "Analysis not yet complete for this session.")
    return {
        "session_id": session_id,
        "scores": s["scores"],
        "transcription": s["transcription"],
        "feedback": s["feedback"],
        "reference": s.get("reference", ""),
    }


# ══════════════════════════════════════════════════════════════════════════════
# STATIC FILE SERVING
# ══════════════════════════════════════════════════════════════════════════════

frontend_path = os.path.abspath(
    os.path.join(os.path.dirname(__file__), "..", "frontend")
)

if os.path.isdir(frontend_path):

    @app.get("/", include_in_schema=False)
    async def serve_index():
        return FileResponse(os.path.join(frontend_path, "index.html"))

    @app.get("/login", include_in_schema=False)
    async def serve_login():
        return FileResponse(os.path.join(frontend_path, "login.html"))

    @app.get("/app", include_in_schema=False)
    async def serve_app():
        return FileResponse(os.path.join(frontend_path, "app.html"))

    # Mount static LAST
    app.mount("/", StaticFiles(directory=frontend_path), name="static")


# ── Run ────────────────────────────────────────────────────────────────────────
if __name__ == "__main__":
    import uvicorn
    uvicorn.run(app, host=os.getenv("HOST", "127.0.0.1"), port=int(os.getenv("PORT", "8000")))

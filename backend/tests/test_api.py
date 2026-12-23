import sys
import uuid
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

import feedback_generator
import main
import pronunciation_service as ps

AUDIO = ("recording.webm", b"x" * 500, "audio/webm")
SENTENCE = "The quick brown fox"


@pytest.fixture
def client(tmp_path, monkeypatch):
    monkeypatch.setattr(main, "UPLOAD_DIR", tmp_path)
    monkeypatch.setattr(main, "sessions", {})
    monkeypatch.setattr(main.limiter, "enabled", False)
    monkeypatch.setattr(feedback_generator, "get_groq_client", lambda: None)
    monkeypatch.setattr(ps, "transcribe_audio",
                        lambda path: {"text": "The quick brown box", "segments": []})
    # No `with`: skips startup, which would download the Whisper model.
    return TestClient(main.app)


def upload(client, **data):
    return client.post("/api/record-audio", files={"audio": AUDIO}, data=data)


def test_full_flow_scores_and_deletes_audio(client, tmp_path):
    sid = upload(client).json()["session_id"]
    assert len(list(tmp_path.iterdir())) == 1

    res = client.post("/api/analyze-pronunciation", data={"session_id": sid, "reference": SENTENCE})
    assert res.status_code == 200
    body = res.json()
    assert 0 < body["scores"]["total"] < 100
    assert {"word": "fox", "status": "missed"} in body["word_diff"]
    assert "SUMMARY:" in body["feedback"]
    assert list(tmp_path.iterdir()) == []
    assert client.get(f"/api/score/{sid}").json()["scores"] == body["scores"]


@pytest.mark.parametrize("bad", ["../evil", "/tmp/evil", "..\\evil", "not-a-uuid"])
def test_session_id_cannot_choose_a_path(client, tmp_path, bad):
    assert upload(client, session_id=bad).status_code == 400
    assert list(tmp_path.iterdir()) == []
    assert not (tmp_path.parent / "evil.webm").exists()


def test_session_can_be_reused(client):
    sid = str(uuid.uuid4())
    assert upload(client, session_id=sid).json()["session_id"] == sid
    assert upload(client, session_id=sid).status_code == 200


def test_oversized_and_empty_uploads_are_rejected(client, monkeypatch):
    monkeypatch.setattr(main, "MAX_UPLOAD_BYTES", 200)
    assert upload(client).status_code == 413
    assert client.post("/api/record-audio", files={"audio": ("a.webm", b"x", "audio/webm")}).status_code == 400


def test_old_sessions_and_audio_are_evicted(client, tmp_path, monkeypatch):
    monkeypatch.setattr(main, "MAX_SESSIONS", 2)
    for _ in range(4):
        upload(client)
    assert len(main.sessions) == 2
    assert len(list(tmp_path.iterdir())) == 2


def test_transcription_failure_hides_details(client, monkeypatch, tmp_path):
    def boom(path):
        raise RuntimeError("secret /srv/path")
    monkeypatch.setattr(ps, "transcribe_audio", boom)
    sid = upload(client).json()["session_id"]
    res = client.post("/api/analyze-pronunciation", data={"session_id": sid, "reference": SENTENCE})
    assert res.status_code == 500
    assert "secret" not in res.text
    assert list(tmp_path.iterdir()) == []


def test_unknown_session(client):
    res = client.post("/api/analyze-pronunciation", data={"session_id": "nope", "reference": SENTENCE})
    assert res.status_code == 404


def test_rate_limit(client, monkeypatch):
    monkeypatch.setattr(main.limiter, "enabled", True)
    main.limiter.reset()
    codes = [upload(client).status_code for _ in range(31)]
    assert codes[:30] == [200] * 30 and codes[30] == 429


def test_groq_client_failure_falls_back(monkeypatch):
    def boom():
        raise TypeError("bad client")
    monkeypatch.setattr(feedback_generator, "get_groq_client", boom)
    scores = {"total": 80, "accuracy": 80, "fluency": 90, "completeness": 85}
    assert "SUMMARY:" in feedback_generator.generate_ai_feedback("a", "a", scores, [])


def test_real_groq_client_can_be_built(monkeypatch):
    monkeypatch.setenv("GROQ_API_KEY", "test-key")
    monkeypatch.setattr(feedback_generator, "_groq_client", None)
    assert feedback_generator.get_groq_client() is not None


def test_pages_are_served(client):
    for path in ("/", "/app", "/login", "/dashboard.html", "/js/app.js"):
        assert client.get(path).status_code == 200


def test_perfect_match_scores_100():
    sim = ps.calculate_similarity("Hello, world!", "hello world")
    assert ps.calculate_pronunciation_score(sim, [])["total"] == 100


@pytest.mark.parametrize("reference, spoken", [
    ("I don’t know", "I don't know."),
    ("I have three cats", "I have 3 cats"),
    ("She is twenty-five", "She is 25."),
])
def test_same_words_written_differently_score_100(reference, spoken):
    sim = ps.calculate_similarity(reference, spoken)
    assert ps.calculate_pronunciation_score(sim, [])["total"] == 100
    diff = ps.word_diff(reference, spoken)
    assert {d["status"] for d in diff} == {"correct"}
    assert len(diff) == len(reference.split())


def test_different_numbers_are_still_marked():
    assert {"word": "three", "status": "missed"} in ps.word_diff("I have three cats", "I have 4 cats")


def test_security_headers(client):
    assert client.get("/").headers["X-Frame-Options"] == "DENY"

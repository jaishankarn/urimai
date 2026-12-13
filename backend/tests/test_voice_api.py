import json

import pytest
from fastapi.testclient import TestClient

from app.api import voice as voice_api
from app.main import create_app
from app.voice.limit import CALLS_PER_MINUTE


class FakeSarvam:
    def __init__(self):
        self.calls = []

    def transcribe(self, audio, content_type, lang):
        self.calls.append(("stt", content_type, lang, len(audio)))
        return "I am 58"

    def speak(self, text, lang):
        self.calls.append(("tts", text, lang))
        return b"RIFFfake"

    def chat_json(self, system, user):
        return json.dumps({"facts": [{"key": "age", "value": 58, "quote": "I am 58"}]})


@pytest.fixture
def fake(monkeypatch):
    sarvam = FakeSarvam()
    monkeypatch.setenv("SARVAM_API_KEY", "test-key-value")
    monkeypatch.setattr(voice_api, "make_client", lambda key: sarvam)
    return sarvam


@pytest.fixture
def client(tmp_path):
    return TestClient(create_app(tmp_path / "missing"))


def stt(client, body=b"x" * 100, kind="audio/webm;codecs=opus", lang="ta"):
    return client.post(f"/api/voice/stt?lang={lang}", content=body, headers={"Content-Type": kind})


def test_speech_to_text_accepts_browser_audio(fake, client):
    assert stt(client).json() == {"text": "I am 58", "lang": "ta"}
    assert fake.calls == [("stt", "audio/webm", "ta", 100)]


def test_tamil_spoken_on_an_english_page_is_reported_as_tamil(fake, client):
    # The reply then comes, and is read aloud, in Tamil.
    fake.transcribe_detect = lambda audio, kind: ("எனக்கு 58 வயது", "ta-IN")
    assert stt(client, lang="en").json() == {"text": "எனக்கு 58 வயது", "lang": "ta"}
    fake.transcribe_detect = lambda audio, kind: ("I am 58", "en-IN")
    assert stt(client, lang="en").json() == {"text": "I am 58", "lang": "en"}


def test_a_tamil_page_is_never_switched_by_detection(fake, client):
    # Tamil with English words in it stays Tamil; the language is named, not detected.
    fake.transcribe_detect = lambda audio, kind: pytest.fail("detection must not run on a Tamil page")
    assert stt(client, lang="ta").json()["lang"] == "ta"


def test_when_detection_fails_the_page_language_is_used(fake, client):
    def broken(audio, kind):
        raise RuntimeError("no detection")
    fake.transcribe_detect = broken
    assert stt(client, lang="en").json() == {"text": "I am 58", "lang": "en"}


@pytest.mark.parametrize("kwargs, status", [
    (dict(body=b""), 422), (dict(body=b"x" * 5_000_001), 413), (dict(kind="text/plain"), 415), (dict(lang="hi"), 422)])
def test_speech_to_text_rejects_bad_input(fake, client, kwargs, status):
    assert stt(client, **kwargs).status_code == status and fake.calls == []


def test_text_to_speech_returns_audio_and_caches_it(fake, client):
    for _ in range(2):
        response = client.post("/api/voice/tts", json={"lang": "en", "text": "Tap to speak"})
        assert response.content == b"RIFFfake" and response.headers["content-type"] == "audio/wav"
    assert len(fake.calls) == 1


@pytest.mark.parametrize("body", [{"lang": "en", "text": ""}, {"lang": "en", "text": "x" * 1201}, {"lang": "fr", "text": "a"}])
def test_text_to_speech_limits(fake, client, body):
    assert client.post("/api/voice/tts", json=body).status_code == 422


@pytest.mark.parametrize("value", ["", "your_sarvam_key_here"])
def test_without_a_key_voice_says_so(monkeypatch, client, value):
    monkeypatch.setenv("SARVAM_API_KEY", value)
    for response in (stt(client), client.post("/api/voice/tts", json={"lang": "en", "text": "Tap to speak"}),):
        assert response.status_code == 503 and response.json()["detail"] == "Sarvam key not set"


def test_a_sarvam_failure_leaks_nothing(fake, client, caplog):
    def broken(*args):
        raise RuntimeError("test-key-value said: I am 58")
    fake.transcribe = broken
    response = stt(client)
    assert response.status_code == 502 and "test-key-value" not in response.text
    assert "test-key-value" not in caplog.text and "I am 58" not in caplog.text


def test_paid_routes_are_rate_limited(fake, client):
    codes = [stt(client).status_code for _ in range(CALLS_PER_MINUTE + 1)]
    assert codes[-1] == 429 and set(codes[:-1]) == {200}


def tts(client, text, lang="en"):
    return client.post("/api/voice/tts", json={"lang": lang, "text": text})


@pytest.mark.parametrize("text", ["Buy my product today", "Tap to speak. And read my advert.", "How old are you? as old as I say."])
def test_text_to_speech_refuses_words_the_app_did_not_write(fake, client, text):
    assert tts(client, text).status_code == 403 and fake.calls == []


@pytest.mark.parametrize("lang, text", [
    ("en", "How old are you?"), ("en", "How old are you? 58."), ("en", "How old are you? I don't know."),
    ("en", "Do you live in Tamil Nadu? Yes, no, or I don't know?"), ("en", "Noted: 54."), ("en", "Noted: Construction work."),
    ("ta", "உங்களுக்கு எத்தனை வயது?"), ("ta", "பதிவு செய்தேன்: ஆம்.")])
def test_text_to_speech_speaks_saved_lines_and_read_backs(fake, client, lang, text):
    assert tts(client, text, lang).status_code == 200

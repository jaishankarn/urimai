"""AI_PROVIDER=local, for development: speech and AI go to local servers and nothing goes to Sarvam."""
import json

import httpx2
import pytest
from fastapi.testclient import TestClient

from app.api import voice as voice_api
from app.main import create_app
from app.voice import local, widget_sarvam
from app.voice.base import VoiceError

AUDIO = b"x" * 1000
FACTS = {"facts": [{"key": "age", "value": 58, "quote": "I am 58"}]}


class Servers:
    """Stands in for the Speaches and llama.cpp containers, and records where every request went."""

    def __init__(self):
        self.requests = []
        self.transcript = " I am 58 "
        self.down = False

    def __call__(self, request):
        self.requests.append((request.url.host, request.url.path, request.read()))
        if self.down:
            raise httpx2.ConnectError("refused")
        if request.url.path == "/v1/audio/transcriptions":
            return httpx2.Response(200, json={"text": self.transcript})
        if request.url.path == "/v1/audio/speech":
            return httpx2.Response(200, content=b"RIFFlocal")
        system = json.loads(self.requests[-1][2])["messages"][0]["content"]
        if "listening part of Urimai" in system:
            reply = FACTS
        else:
            reply = {"intent": "value", "value": "58", "text": "Selvi"}
        return httpx2.Response(200, json={"choices": [{"message": {"content": json.dumps(reply)}}]})


@pytest.fixture
def servers(monkeypatch):
    servers = Servers()
    monkeypatch.setenv("AI_PROVIDER", "local")
    monkeypatch.setenv("SARVAM_API_KEY", "sk_real_looking_key")  # a real key must change nothing
    monkeypatch.setenv("LOCAL_SPEECH_URL", "http://speech:8000/v1")
    monkeypatch.setenv("LOCAL_AI_URL", "http://local-ai:8080/v1")
    monkeypatch.setattr(local, "new_client", lambda: httpx2.Client(transport=httpx2.MockTransport(servers)))

    def forbidden(*args, **kwargs):
        raise AssertionError("local mode must not set up Sarvam")

    monkeypatch.setattr(voice_api, "make_client", forbidden)
    monkeypatch.setattr(widget_sarvam.SarvamVoice, "__init__", forbidden)
    return servers


@pytest.fixture
def client(servers, tmp_path):
    return TestClient(create_app(tmp_path / "missing"))


def session(client, lang):
    return client.post("/api/widget/session", json={"site_key": "urimai-practice", "lang": lang}).json()


def bearer(plan):
    return {"Authorization": "Bearer " + plan["token"]}


def test_the_journey_uses_only_local_servers(client, servers):
    heard = client.post("/api/voice/stt?lang=ta", content=AUDIO, headers={"Content-Type": "audio/webm;codecs=opus"})
    assert heard.json() == {"text": "I am 58", "lang": "ta"}
    assert b'name="language"' in servers.requests[-1][2] and b"\r\nta\r\n" in servers.requests[-1][2]
    spoken = client.post("/api/voice/tts", json={"lang": "en", "text": "Tap to speak"})
    assert spoken.content == b"RIFFlocal" and spoken.headers["content-type"] == "audio/wav"
    assert json.loads(servers.requests[-1][2])["response_format"] == "wav"
    told = client.post("/api/agent/turn", json={"lang": "en", "state": None, "consent": True,
                                                "input": {"type": "message", "text": "I am 58"}})
    assert told.json()["state"]["facts"]["age"] == 58
    assert {host for host, _, _ in servers.requests} == {"speech", "local-ai"}


def test_the_widget_uses_only_local_servers(client, servers):
    headers = bearer(session(client, "en"))
    heard = client.post("/api/widget/listen", headers=headers, data={"lang": "en", "mode": "translit"},
                        files={"audio": ("a.webm", AUDIO, "audio/webm;codecs=opus")})
    assert heard.json() == {"text": "I am 58"}
    spoken = client.post("/api/widget/speak", headers=headers, json={"text": "Hello", "lang": "en"})
    assert spoken.content == b"RIFFlocal" and spoken.headers["content-type"] == "audio/wav"
    name = client.post("/api/widget/transliterate", headers=headers, json={"text": "செல்வி"})
    assert name.json() == {"text": "Selvi"}
    understood = client.post("/api/widget/understand", headers=headers, json={
        "field": {"key": "age", "kind": "digits", "label": "Age"}, "expecting": "value",
        "utterance": "ஐம்பத்தெட்டு", "lang": "ta"})
    assert understood.json()["value"] == "58" and understood.json()["by"] == "ai"
    assert {host for host, _, _ in servers.requests} == {"speech", "local-ai"}


@pytest.mark.parametrize("lang", ["en", "ta"])
def test_the_widget_session_offers_all_voice(client, lang):
    # speak stays on for Tamil too: the person can switch to English part way through the form
    assert session(client, lang)["voice"] == {"listen": True, "speak": True, "understand": True, "transliterate": True}


def test_tamil_speech_is_never_requested_from_the_speech_server(client, servers):
    line = client.get("/api/content/ta").json()["ui"]["mic_start"]  # only the app's own lines can be spoken
    assert client.post("/api/voice/tts", json={"lang": "ta", "text": line}).status_code == 502
    response = client.post("/api/widget/speak", headers=bearer(session(client, "ta")), json={"text": "வணக்கம்", "lang": "ta"})
    # Not "voice_failed": on that code the widget turns off all voice, microphone included. It ignores this one.
    assert response.status_code == 422 and response.json() == {"error": "no_speech"} and servers.requests == []


def test_silence_is_unclear_not_a_made_up_reply(client, servers):
    servers.transcript = "  "
    headers = bearer(session(client, "en"))
    response = client.post("/api/widget/listen", headers=headers, files={"audio": ("a.webm", AUDIO, "audio/webm")})
    assert response.status_code == 422 and response.json() == {"error": "unclear"}
    journey = client.post("/api/voice/stt?lang=en", content=AUDIO, headers={"Content-Type": "audio/webm"})
    assert journey.json() == {"text": "", "lang": "en"}  # the website already says "I didn't catch that"


def test_listening_asks_the_speech_server_to_skip_silence(client, servers):
    client.post("/api/voice/stt?lang=en", content=AUDIO, headers={"Content-Type": "audio/webm"})
    assert b'name="vad_filter"' in servers.requests[-1][2]


def test_a_speech_server_that_is_down_is_a_plain_error(client, servers):
    servers.down = True
    journey = client.post("/api/voice/stt?lang=en", content=AUDIO, headers={"Content-Type": "audio/webm"})
    assert journey.status_code == 502
    headers = bearer(session(client, "en"))
    widget = client.post("/api/widget/listen", headers=headers, files={"audio": ("a.webm", AUDIO, "audio/webm")})
    assert widget.json() == {"error": "voice_failed"}
    with pytest.raises(VoiceError) as error:
        local.LocalVoice().chat_json("s", "u", {})
    assert error.value.kind == "provider"


def test_health_says_voice_is_ready(client):
    assert client.get("/api/health").json()["voice_ready"] is True


def test_voice_is_ready_in_local_mode_without_a_key(servers, tmp_path, monkeypatch):
    monkeypatch.delenv("SARVAM_API_KEY")
    health = TestClient(create_app(tmp_path / "missing")).get("/api/health").json()
    assert health["voice_ready"] is True and health["sarvam_configured"] is False

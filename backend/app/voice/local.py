"""Local speech and AI for development (AI_PROVIDER=local), so testing does not spend Sarvam credits.

Speech goes to a Speaches server (faster-whisper to listen, Kokoro to speak) and the AI step to any
OpenAI-compatible chat server, such as llama.cpp's. `docker-compose.dev.yml` starts both. Both are far weaker
than Sarvam: use them to exercise the flow, not to judge understanding.

Kokoro has no Tamil voice, so Tamil replies are not spoken. Sarvam's listening modes (codemix, translit) have no
local equivalent. Nothing said is stored or logged here.
"""
import json
import logging
import os

import httpx2

from app.voice.base import ListenMode, VoiceError

log = logging.getLogger(__name__)
DEFAULT_AI_URL = "http://localhost:8080/v1"
DEFAULT_SPEECH_URL = "http://localhost:8008/v1"
# The same model names are downloaded in docker-compose.dev.yml.
STT_MODEL = "Systran/faster-whisper-small"
TTS_MODEL = "speaches-ai/Kokoro-82M-v1.0-ONNX"
TTS_VOICE = "af_heart"
EXTENSIONS = {"audio/webm": "webm", "audio/ogg": "ogg", "audio/mp4": "m4a", "audio/m4a": "m4a",
              "audio/x-m4a": "m4a", "audio/mpeg": "mp3", "audio/wav": "wav", "audio/x-wav": "wav"}


def new_client() -> httpx2.Client:
    return httpx2.Client(timeout=httpx2.Timeout(60.0, connect=3.0))


def _url(given: str | None, variable: str, default: str) -> str:
    return (given or os.environ.get(variable, "").strip() or default).rstrip("/")


class LocalVoice:
    def __init__(self, ai_url: str | None = None, speech_url: str | None = None, client: httpx2.Client | None = None):
        self.ai_url = _url(ai_url, "LOCAL_AI_URL", DEFAULT_AI_URL)
        self.speech_url = _url(speech_url, "LOCAL_SPEECH_URL", DEFAULT_SPEECH_URL)
        self._client = client or new_client()

    def _post(self, url: str, **kwargs) -> httpx2.Response:
        try:
            response = self._client.post(url, **kwargs)
        except httpx2.HTTPError as error:
            raise VoiceError("provider", f"local server not reachable ({type(error).__name__})") from None
        if response.status_code != 200:
            # The status only: a reply could repeat what the person said.
            log.warning("local server returned %s", response.status_code)
            raise VoiceError("provider", f"local server {response.status_code}")
        return response

    def listen(self, audio: bytes, content_type: str, lang: str, mode: ListenMode) -> str:
        extension = EXTENSIONS.get(content_type.split(";")[0].strip(), "webm")
        response = self._post(f"{self.speech_url}/audio/transcriptions",
                              files={"file": (f"reply.{extension}", audio, content_type)},
                              # Without the silence filter Whisper makes words up: 2 s of silence came back as "You".
                              data={"model": STT_MODEL, "language": lang, "vad_filter": "true"})
        try:
            text = str(response.json().get("text") or "").strip()
        except (ValueError, AttributeError):
            raise VoiceError("provider", "bad local reply") from None
        if not text:
            raise VoiceError("unclear")
        return text

    def speak(self, text: str, lang: str) -> tuple[bytes, str]:
        if lang != "en":
            # Its own kind: on an ordinary failure the widget turns off all voice, the microphone included.
            raise VoiceError("no_speech")
        response = self._post(f"{self.speech_url}/audio/speech", json={
            "model": TTS_MODEL, "voice": TTS_VOICE, "input": text, "response_format": "wav",
            "speed": 0.9})  # a little slower for older listeners
        return response.content, "audio/wav"

    def chat_json(self, system: str, user: str, schema: dict, max_tokens: int = 200) -> dict:
        response = self._post(f"{self.ai_url}/chat/completions", json={
            "model": "local",
            "messages": [{"role": "system", "content": system}, {"role": "user", "content": user}],
            "temperature": 0, "max_tokens": max_tokens,
            # Both llama.cpp's server and llama-cpp-python constrain the output to this schema.
            "response_format": {"type": "json_object", "schema": schema}})
        try:
            return json.loads(response.json()["choices"][0]["message"]["content"])
        except (KeyError, IndexError, TypeError, ValueError):
            raise VoiceError("provider", "bad local reply") from None

    def transliterate(self, text: str, lang: str) -> str:
        reply = self.chat_json(
            "Write the given Indian name in English letters, as it is usually spelt. Reply only with the name.",
            text, {"type": "object", "properties": {"text": {"type": "string"}}, "required": ["text"]})
        return str(reply.get("text", "")).strip()


class LocalJourney:
    """LocalVoice in the shape of the website journey's Sarvam client (voice/sarvam.py)."""

    def __init__(self, voice: LocalVoice):
        self._voice = voice

    def transcribe(self, audio: bytes, content_type: str, lang: str) -> str:
        try:
            return self._voice.listen(audio, content_type, lang, "codemix")
        except VoiceError as error:
            if error.kind != "unclear":
                raise
            return ""  # the website says it did not catch that

    def speak(self, text: str, lang: str) -> bytes:
        return self._voice.speak(text, lang)[0]

    def chat_json(self, system: str, user: str) -> str:
        return json.dumps(self._voice.chat_json(system, user, {"type": "object"}, max_tokens=800), ensure_ascii=False)

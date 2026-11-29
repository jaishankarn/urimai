# Local Speech and AI for Development: Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: superpowers:executing-plans.

**Goal:** A development setup that uses voice and AI without any Sarvam call.

**Architecture:** `AI_PROVIDER=local` picks one local provider, once, for both the journey routes and the widget routes. It calls Speaches (speech) and llama.cpp (AI) over their OpenAI-style APIs. `docker-compose.dev.yml` adds those two containers.

**Tech Stack:** FastAPI, httpx2, Speaches (faster-whisper, Kokoro), llama.cpp server.

**Spec:** `docs/superpowers/specs/2026-11-29-local-speech-dev-design.md`

## Global Constraints

- Local mode sends nothing to Sarvam, even with a key set.
- With `AI_PROVIDER` unset, behaviour is unchanged. No new Python packages. `docker compose up --build` needs no dev container.
- Local Tamil speech output: speak requests fail with `no_speech`, which the widget ignores. No Tamil voice is added.
- `LOCAL_SPEECH_URL` gets an empty default in `docker-compose.yml` and an entry in `.env.example`.
- No layout or wording changes. Time limit about two hours.
- No commits or pushes until the user asks.

## Review Focus

1. Local mode with a real key in `.env`: no request leaves for Sarvam.
2. `speech` container down or still starting: both screens show their existing voice-failed message, and typing works.
3. A recording with only silence: "please say that again", not an invented sentence.
4. Tamil widget in local mode, including a language switch mid-form: no speech-server call, microphone stays on.
5. First request while models download: it must not fail for good.

---

### Task 1: Prove Speaches here (no app code)

- [ ] Run the arm64 image. Find the working model and voice names for faster-whisper `small` and Kokoro, and how they are downloaded.
- [ ] `POST /v1/audio/speech` returns WAV. Transcribe that WAV, then a WebM/Opus and an MP4 copy of it, with `language=en`.
- [ ] Transcribe 2 s of silence. Record what comes back, and times and memory.
- [ ] If any of speech out, WAV in or WebM in cannot be made to work: **stop and report**.

### Task 2: Local provider and wiring

**Files:** Create `backend/app/voice/local.py` (from `local_ai.py`, which goes). Modify `voice/base.py`, `voice/widget_sarvam.py` (drop `ai=`), `api/voice.py`, `api/widget.py`, `main.py`. Test: `backend/tests/test_local_voice.py`; update `test_sarvam.py`, `test_main.py`.

**Interfaces (produces):**
- `base.local_mode() -> bool` is `ai_provider() == "local"`. `base.voice_ready() -> bool` is local mode or a Sarvam key.
- `LocalVoice.speak` with `lang != "en"` raises `VoiceError("no_speech")`; the widget route answers 422 `{"error": "no_speech"}`.
- `LocalVoice(ai_url=None, speech_url=None, client=None)` implements `base.Voice`: `listen`, `speak -> (wav, "audio/wav")`, `transliterate`, `chat_json(system, user, schema)`. Failures raise `VoiceError("provider")`; an empty transcript raises `VoiceError("unclear")`.
- `LocalJourney(voice: LocalVoice)` has the journey client's shape: `transcribe(audio, content_type, lang) -> str` (`""` when unclear), `speak(text, lang) -> bytes`, `chat_json(system, user) -> str`.
- `GET /api/health` adds `voice_ready: bool`.

- [ ] Failing tests in `test_local_voice.py`: set `AI_PROVIDER=local`, `SARVAM_API_KEY=real-looking-key`; one `httpx2.MockTransport` for the local servers records every host; `voice_api.make_client` and `SarvamVoice.__init__` raise. Drive `/api/voice/stt`, `/api/voice/tts`, `/api/conversation/understand`, and widget `listen`, `speak`, `transliterate`, `understand`. Assert all succeed and hosts ⊆ {`speech`, `local-ai`}.
- [ ] Failing tests: session `voice` in both languages is `{listen, speak, understand, transliterate: True}`. Tamil `/api/voice/tts` returns an error without calling the speech server. Server down maps to 502. `voice_ready` is `True` in local mode without a key.
- [ ] Run: `cd backend && .venv/bin/pytest tests/test_local_voice.py` → FAIL.
- [ ] Implement. Widget `listen` calls `voice.listen` through `run_in_threadpool`.
- [ ] Run: `cd backend && .venv/bin/pytest` → all pass.

### Task 3: Website, containers, docs

**Files:** Modify `frontend/src/api.ts`, `frontend/src/App.tsx` (health uses `voice_ready`), `docker-compose.yml` (remove `local-ai` and its volume; add `LOCAL_SPEECH_URL`), `.env.example`, `README.md`, `CLAUDE.md`. Create `docker-compose.dev.yml`.

- [ ] Dev file: `speech` (image pinned by digest, model volume), `local-ai`, and `app` environment `AI_PROVIDER: local`, `SARVAM_API_KEY: ""`, `LOCAL_AI_URL`, `LOCAL_SPEECH_URL`.
- [ ] `cd frontend && npm run build` passes.
- [ ] `docker compose --env-file /dev/null config --services` prints only `db` and `app`.
- [ ] With the dev file, `config` shows `SARVAM_API_KEY: ""` even though `.env` exists.

### Task 4: Check it running

- [ ] Start the dev stack under project `urimai-dev` on another port, leaving running stacks alone.
- [ ] English: STT, TTS and understanding through the app's routes; widget session, speak, listen. Tamil speak answers `no_speech`.
- [ ] Browser: microphone shows without a key on the website.
- [ ] Default stack on another port, `--env-file /dev/null`: "Sarvam key not set".
- [ ] `cd widget && npm test && npm run e2e`.
- [ ] Record times and memory in the report. Stop only the containers this task started.

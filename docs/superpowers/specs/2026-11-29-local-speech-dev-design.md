# Local speech and AI for development: short design

Status: signed off and built 29 Nov 2026.

## Intent

Develop and test voice without spending Sarvam credits. Sarvam stays the provider for the final demo and the default.

## Goals

- One command starts a development setup that makes no Sarvam calls: listening, speaking and the AI step are all local, in both the voice journey (including chat voice) and the form widget.
- `docker compose up --build` behaves as it does today.

## Not in this step

- Tamil speech output, Piper or any other Tamil voice. In local mode Tamil replies are text only.
- Judging Tamil or understanding quality. Local mode tests the flow; Sarvam is still tested before the demo.
- Merging the two Sarvam clients.
- Screen, layout or wording changes. The consent text still names Sarvam in local mode.

## Would count as failure

- Local mode sends anything to Sarvam.
- The default app starts differently, needs a dev container or gets new Python packages.

## Approaches

| Option | Trade-off |
|---|---|
| **A. Speaches, a ready-made server (chosen)** | Least code. An arm64 image exists; not yet run here |
| B. Our own speech server | Full control of voices; more code to maintain |
| C. Models inside the app | Bigger, riskier build for graders |

## Design

### Containers

New `docker-compose.dev.yml`, used only when named:

```bash
docker compose -f docker-compose.yml -f docker-compose.dev.yml up --build
```

| Service | Change |
|---|---|
| `speech` | New. Speaches CPU image, pinned to a release. faster-whisper `small` for listening, Kokoro for English speech. Models kept in a volume |
| `local-ai` | Moves here from `docker-compose.yml`, without its profile. Same Qwen2.5 1.5B model |
| `app` | Dev file sets `AI_PROVIDER=local`, `SARVAM_API_KEY=""` (so the key never enters the dev container) and both local addresses |

`LOCAL_SPEECH_URL` is new. As the project rules require, it gets an entry with an empty default in `docker-compose.yml` and one in `.env.example`.

### App

- `AI_PROVIDER=local` now means no Sarvam calls at all, even when a key is set. This also protects runs outside Docker. Unset keeps today's behaviour.
- The local provider gains `listen` and `speak`, calling Speaches' `/v1/audio/transcriptions` and `/v1/audio/speech` with the HTTP library the app already has. Speech is returned as WAV, which both screens can play.
- The journey routes (`api/voice.py`) use the local provider too, including the understanding step, which calls Sarvam today whatever the setting.
- Voice no longer depends only on the key. `/api/health` adds `voice_ready`, and the website uses it to show the microphone and to hide "Sarvam key not set".
- Tamil in local mode: a request to speak Tamil gets the error code `no_speech`, without calling the speech server. The widget ignores that code, so Tamil is text only and the microphone stays on. An ordinary failure code would turn off all voice in the widget. The website already stays silent when speaking fails. (Changed while building, from `speak: false` in the session: that flag goes stale when the person switches language part way through a form.)
- The widget's listen route runs the call off the main loop, so a slow transcription does not block other requests.
- Listening is sent the chosen language. Sarvam's `codemix` and `translit` modes have no local equivalent and are ignored.
- README and CLAUDE.md get the dev command.

## How we check it

1. Tests: with `AI_PROVIDER=local` and a dummy key, every voice and AI route reaches only the local addresses. A Tamil speak request returns `no_speech`. Existing tests pass with the variable unset.
2. Dev setup: in English, speak through the voice journey and the widget. In Tamil, the widget stays text only with the microphone on.
3. Default setup, with no `.env` values: `docker compose config` shows only `db` and `app`, and the app starts showing "Sarvam key not set".
4. Record transcription time and memory use.

## Risks and time limit

- Not yet confirmed: that Speaches runs here, its model names and first-run downloads, and that it accepts the browser's recordings. The first task checks these before app code changes.
- The first run needs internet for model downloads. Docker has about 8 GB of memory; use is unmeasured.
- Qwen 1.5B understands far less than Sarvam.
- **Time limit: about two hours.** If Speaches does not work, stop and report. Typed testing and a few Sarvam checks remain.

## Left to the builder

Release tag, model and voice names, timeouts, token limits, how models are preloaded, and file layout.

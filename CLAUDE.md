# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project

URIMAI ("Your Voice. Your Rights. Your Benefits.") is a multilingual, voice-first companion that helps elderly people, widows and low-income families in India discover government welfare schemes and complete applications through conversation. It is an entry in a hackathon run by Scalar and Wispr Flow. Round 1 is cleared, and the current work is Round 2.

## Commands

```bash
docker compose up --build                  # whole app at http://localhost:3000
docker compose -f docker-compose.yml -f docker-compose.dev.yml up --build   # same, with local voice and AI: no Sarvam calls
cd backend && .venv/bin/pytest             # backend tests
cd backend && .venv/bin/pytest tests/test_main.py::test_serves_built_frontend_beside_api   # one test
cd backend && .venv/bin/uvicorn app.main:app --reload --port 8001   # backend dev server
cd frontend && npm run dev                 # Vite dev server, forwards /api to port 8001
cd frontend && npm run build               # type check and build
cd widget && npm run build:local           # build widget.js into backend/widget_dist for local runs
cd widget && npm test                      # widget unit tests (Vitest, jsdom)
cd widget && npm run e2e                   # Playwright, 6 scenarios (needs frontend built); `-- 3 6` runs some
cd widget && npm run e2e:agent             # Playwright, the website's own form-filling agent in English and Tamil (needs frontend built)
cd widget && npm run e2e:highlight         # Playwright, following the voice on screen (stand-in speech; needs frontend built)
cd widget && npm run e2e:voice             # Playwright, consent popup, greeting, mouth sync, microphone area, hands-free, mute
cd frontend && node src/speaking.check.mjs # check of the word-timing estimate (Node alone)
```

First-time setup is in `README.md`. There is no linter. The website has no test framework; the widget has Vitest and a Playwright end-to-end script.

## Architecture

One container. The `Dockerfile` builds the React app (`frontend/`) and the voice form widget (`widget/`, one IIFE script, no runtime dependencies) in Node stages, then copies them to `/app/static` and `/app/widget_dist/v1/widget.js` in a Python stage, where FastAPI (`backend/app/main.py`) serves `/api/*`, `/widget/v1/widget.js`, the practice portal at `/portal/` and the website on port 3000.

- The website is one page (`frontend/src/App.tsx`): header, a full-screen home section (`shell/HeroScene.tsx` moves; it has Pause and rests under reduced motion), the product, what it covers, and trust and limits. The product (`journey/Conversation.tsx` holds the state; `journey/Workspace.tsx` draws the right side) is a 330px conversation column beside a workspace with a floating rail: Benefits, Form, Details, Answer. Panels stay mounted so the live form is never reloaded. `GET /api/schemes` gives names, the facts each scheme uses and sources, never conditions: before confirmation the screen may only count noted answers. Looks only (`look.ts`: colour, helper, text size) are saved in the browser. Standard text is 13.5px by the owner's choice; Settings has Large (16px). New page wording is English only until a Tamil reader checks it.
- Voice controls: "Talk to Urimai" (home and chat) never opens the microphone or speaks by itself: it asks first (`journey/VoiceConsent.tsx`); on "I accept" Urimai greets, then listens (hands-free is on by default; its switch and mute are in the chat header). With no voice service (graders add no key) there is no popup, no voice controls and no sound. The helper's mouth is driven only by the loudness of sound that is playing (`onVoiceLevel`), never by new text. The microphone is one fixed-size button holding every status, with no colour fade between states (half-way the words vanish). The person's own message shows below the current question as soon as they stop (dots until speech becomes words, then thinking dots); it joins the log only with the reply, which keeps the order right. Check with `cd widget && npm run e2e:voice` (stand-in speech, silent stand-in microphone). Ask before changing these.
- Following the voice (`frontend/src/speaking.ts`): while a line is read aloud its message is ringed (exact: one clip per line) and the hero's underline moves word by word. The speech service sends no word timings, so the word is an estimate from the clip's length; never describe it as exact. `FOLLOW_WORDS = false` leaves only the message ring. A spoken line worded differently from its message is passed to `say()` as `{text, shows}` and gets the ring only.
- The main screen is one conversation with the benefits agent (`POST /api/agent/turn`). Its content is in `agents/civic-services/benefits/` (`agent.yaml`, `prompt.md`, rules, questions, lines, topics, official text); the Dockerfile copies it. `brain/conversation.py` is a plain step function: the browser holds the state, the server stores and logs none of it, code picks questions, and nothing is evaluated before the person confirms. Keep scheme names out of it.
- Gender is asked (`gender` question) before anything about a late spouse. The `widowed` and `husband_*` facts mean the late husband or wife, whatever the gender; questions carry `text_by` wording (`contracts/content.py` `worded`, mirrored in `frontend/src/journey/answers.ts`), whose default `text` must suit everyone. Rule text stays gender-neutral; the widow pensions require `gender: female`, with transgender left to officials (unknown), not ruled out.
- Reading a typed answer must prefer unclear over wrong (`brain/answers.py`, `tests/test_agent_answers.py`): the widget's matcher alone read "he was not a driver" as driver. AI help (`brain/interpret.py`) runs only with the person's consent, and what it writes is never shown.
- Searched answers (`api/chat.py` `responder`, also at `POST /api/chat`) need no key. `knowledge_search/embedder.py` runs multilingual-e5-small in the app (Docker puts it in `/app/model`; locally `python scripts/fetch_model.py model`). `chat/answer.py` matches a message to a topic in the agent's `topics.yaml` by embedding similarity to example questions, narrowed by topic `words`; passage similarity alone cannot reject unrelated questions. After changing topics, phrases, thresholds or the model, run `MODEL_DIR=model .venv/bin/pytest tests/test_chat.py tests/test_agent_intents.py`. Replies are reviewed rules and verbatim passages, never generated text. Keep `ORT_DISABLE_TELEMETRY=1`: onnxruntime reports to Microsoft without it.
- Register API routes before the static mount at `/`, or the mount swallows them. The mount is skipped when `static/` is missing, as in local development and tests.
- `AI_PROVIDER=local` (development only) must never call Sarvam, even with a key set (`tests/test_local_voice.py`). Listening and speaking go to Speaches at `LOCAL_SPEECH_URL`, the AI step to an OpenAI-compatible server at `LOCAL_AI_URL` (`backend/app/voice/local.py`, `docker-compose.dev.yml`). Tamil is not spoken locally: the widget gets `no_speech`, which it ignores; any code it knows would also turn off its microphone. `/api/health` `voice_ready` shows the microphone. The live Sarvam chat API takes `reasoning_effort` low, medium or high only, and reasoning counts against `max_tokens`.
- `SARVAM_API_KEY` is read at runtime on the server only. Empty or the `.env.example` placeholder counts as not set. A new environment variable needs entries in both `docker-compose.yml` (with an empty default, no `env_file`) and `.env.example`.
- Voice form widget: form maps in `backend/app/content/forms/` (data only), widget lines in `content/lines/widget.{en,ta}.yaml` (same keys and placeholders, tested), routes in `backend/app/api/widget.py`, rule-based reply understanding in `backend/app/understand/` (AI fallback only when rules fail, and its values go back through the rules), the widget's Sarvam adapter in `backend/app/voice/widget_sarvam.py` (the journey uses `voice/sarvam.py`; folding them together is a follow-up). The sensitive-field detector exists twice (`contracts/forms.py`, `widget/src/dom/sensitive.ts`); keep them in step.
- Agent form filling (`frontend/src/fill/`, no widget code): after consent in the conversation, "Fill the application with Urimai" opens the live form in the right-hand column of the page, replacing the results while it is filled, with a button back to them and a tab on phones (a same-origin iframe of the portal, `?embed=1`, which leaves the widget script out). Embedded, the REV-202 pages wear the website's look: styles live in `portal.css` under `body.themed`, and `fill/dress.ts` passes colours, text size and fonts. The demo banner stays red. Opened on their own, portal pages keep the plain look, like any other site. `fill/agent.ts` walks the form map's fields, typing known values and asking the rest in the chat; `fill/frame.ts` is the hands (it checks tags, not `instanceof`, because frame elements belong to another window). Routes: `POST /api/forms/{id}/plan` (fields with values resolved from facts) and `POST /api/forms/understand` (rules only), both same-origin. It listens and speaks like the main conversation (voice is the person's choice, as there): the form map's fixed questions and instructions are speakable, text built from typed values is not, so those lines stay on screen. Private steps (CAN, account number, IFSC, Aadhaar, uploads) offer no microphone. It never types Aadhaar, captcha, uploads or the declaration, never presses Save or Submit, and relays the page's own errors. The widget route stays as a second button. The agent fills its own form (`demo-destitute-widow-pension-rev202`, `agent: true`, pages under `/portal/rev202/`, laid out like the e-Sevai REV-202 service); the widget keeps the older form. The form map header says which fields are confirmed by public guides and which are modelled: the official manual was unreachable, so no real field list is confirmed. Re-check against the live service.
- Every scheme has one agent form. The other eight use one set of pages (`portal/claims.py` + `portal/claims.yaml`, the portal's own definition, which says on the page what each copy follows) with their form maps in `content/forms/demo-<scheme>.yaml`; `tests/test_claim_forms.py` keeps the two in step, so change both. Identity number boxes (Aadhaar, PAN, ration card, voter ID, BPL IDs) are left out on purpose. Never present a copy as the government's form; the drivers' board one is only a concept. The new Tamil wording is not yet checked by a Tamil reader.
- The practice portal (`backend/app/portal/`) is treated like a third-party site: it knows Urimai only through the one script line.
- No validation of our own: form maps never encode a site's rules, and reply understanding only converts speech to values (digits, dates, options). The widget detects whatever the site reports (`widget/src/dom/errors.ts`) and relays it; keep it that way.

## Round 1 documents (`docs/`)

- `idea.md`: problem and product pitch.
- `prompt.md`: prototype spec (user journey, voice failure handling, data requirements). It has not been agreed as the Round 2 scope; confirm scope before building from it.
- `impact.md`: beneficiaries, pilot targets (not results) and main risk.

## Round 2 rules

One submission only, due 30 Nov 2026, 11:59 pm (time zone not stated). The target is a working prototype; the full product is built at the finale.

Deliverables: public GitHub repo, YouTube demo (public or unlisted, 3 minutes or less), pitch deck PDF, and an optional self-hosted live link (small bonus).

The code must meet all of these. If the app does not start, the entry cannot advance:

- A `docker-compose.yml` starts the app with one command.
- The port published in `docker-compose.yml` shows the app itself, not a default server page.
- The app starts and shows its main screen with no secret keys. Graders add none. A feature that needs a key may show a "key not set" message.
- The app starts without a `.env` file, so Compose must not require one. If the app uses environment variables, commit `.env.example` with placeholder values.
- At least about 300 lines of original code written during the hackathon. A lightly changed starter template does not pass.

Reviewers read the pitch deck's text, not its pictures. It must cover: problem and solution; target users and how many there could be; dependencies (voice tools, AI models, services) and what happens if they get costly or stop working; launch plan for first users and growth.

## Product constraints (from `docs/`)

- Eligibility comes from structured rules built on verified official sources, each with a last-verified date. AI interprets conversation and explains results; it does not invent criteria.
- Never guarantee eligibility or approval, and disclose missing or outdated information.
- Never claim submission, document verification or status tracking without a real integration. Keep user-reported progress distinct from verified government status.
- Never silently change or assume critical details such as age, income or location.
- Do not request Aadhaar numbers, OTPs or bank credentials for benefit discovery. Saving personal data needs consent, and users can delete it.
- Wispr Flow is a tool for the builders, not the app's speech engine. The app uses separate speech-to-text and text-to-speech services.

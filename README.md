# urimai
URIMAI - Your Voice. Your Rights. Your Benefits.

A multilingual, voice-first companion that helps people in India find government benefits and apply for them.

This is a prototype. Choose Tamil or English, press **Start**, and talk to one agent, the **benefits helper**. It knows nine schemes: widow pensions, the old age pension, the national family benefit, welfare board death benefits, and PMJJBY and PMSBY insurance.

- **Ask a question.** The reply is reviewed rules and official passages, never generated text, and it says when something is not covered.
- **"Check my eligibility for family benefit."** It asks only the questions that scheme needs (2 to 5), shows your answers, and after you confirm says whether you may be eligible, why, and what an office must still check.
- **"What can I get?"** It checks all nine, reusing what you already answered, and names one to check first. It never calls a scheme the best.
- **No key needed:** type or tap. Typing works for short answers; the tap buttons always work.
- **With a Sarvam key:** you can also speak, and replies are read aloud to someone who spoke. After you agree, AI helps understand freer wording and details you mention.

Eligibility is decided by rules a person has reviewed, never by AI. AI only suggests what was meant and which details were said, and you confirm every detail before anything is checked. Nothing here guarantees eligibility or approval. The rules are not checked against government orders. Tamil wording needs a native check. Saved progress is not part of this version.

## The agent's folder

Everything the agent knows is in [agents/civic-services/benefits/](agents/civic-services/benefits/), apart from the program that runs it (`backend/app/`):

| File | What it holds |
|---|---|
| `agent.yaml` | Role and limits, scheme order, suggestion order, the phrases that mean "check me", other words for answers |
| `prompt.md` | The AI's instructions |
| `schemes/` | The nine reviewed rule files |
| `questions/`, `lines/` | Its questions and what it says, in English and Tamil |
| `topics.yaml` | What it recognises in a message |
| `knowledge/` | Official passages and their sources |

This is the start of a place for more agents, not a plug-in system: the list of stored details (`contracts/facts.py`) and the groups on the details panel are still in code.

## How a message is understood

1. While a question is pending, a typed reply is read strictly: "yes he passed away" or "he was 54" are answers; "he was not a driver" or "my son is 30" are not, and the question stays. Every accepted answer is read back.
2. A request to be checked ("can I get ...", "check my eligibility for ...") is recognised by phrases in `agent.yaml`, and the scheme by its name. This is not free conversation: unusual wording may be treated as a question.
3. Anything else is searched: the message is turned into a vector by [multilingual-e5-small](https://huggingface.co/intfloat/multilingual-e5-small) (MIT licence), which runs inside the app, and compared with example questions for each topic. The library's usage reporting is switched off.
4. Without a key nothing typed leaves the app. With a key, AI is used only after you agree to the consent text, and only when the rules cannot tell what you meant or your message says something about you.

On a held-out set of 31 messages, all 31 were understood. The same person wrote the messages and then the phrases, so treat it as a check that the paths work, not a measure of real use. For topic matching, 26 of 28 questions the tuning never saw were handled correctly, and 1 of 12 unrelated ones got an answer. Both are small tests, mostly in English.

The passage text is in the repository (`agents/civic-services/benefits/knowledge/passages.jsonl`). The app embeds it when it starts, so there are no vector files to share.

The Docker build downloads the model (about 135 MB), so the first build needs internet access. If the download fails, the build still succeeds and the app says search is unavailable; checking schemes still works. Docker will probably reuse that result on later builds, so retry with:

```bash
docker compose build --no-cache app
docker compose up
```

To check that search is ready, open http://localhost:3000/api/health (`semantic_search` and `database` should be `true`), then ask "disability pension amount": official passages should appear.

To add passages: choose documents in `knowledge/sources.yaml` in the agent's folder, check them for personal data, then run `python -m scripts.build_knowledge --tokenizer model/tokenizer.json` in `backend/`. To teach it a new way of asking, add an example to `topics.yaml`, then run the tests with the model.

It also has the **voice form widget**: a small script an application website adds with one line. It fills the form by voice while the person confirms each value. The person types Aadhaar and captcha, uploads documents and presses Submit. To show it, the app includes a **practice portal** at `/portal/`, a demo pension form clearly marked "not a government site".

Design: [docs/architecture.md](docs/architecture.md). Widget plan: [docs/voice-form-widget-plan.md](docs/voice-form-widget-plan.md).

## Application forms

Every one of the nine schemes has a practice form that Urimai fills beside the conversation. None is a government form. Each page says what it follows:

| Scheme | The practice form follows |
|---|---|
| Destitute widow pension | Public guides to the e-Sevai REV-202 service; field wording is modelled |
| PMJJBY, PMSBY | The official claim-cum-discharge forms (jansuraksha.gov.in) |
| National old age pension, national widow pension, national family benefit | The Ministry of Rural Development's NSAP specimen applications (2014 draft). Tamil Nadu may use something different; the e-Sevai REV-201 boxes were not found |
| Manual workers' board death | Form IX in the Tamil Nadu labour department's forms booklet; it may be an older version |
| Construction board death | Form D of the 1994 scheme, from a summary of an unofficial copy |
| Drivers' board death | A concept: no drivers' form could be read, so it borrows Form IX's questions |

Aadhaar, PAN, ration card, voter ID and BPL ID number boxes are left out on purpose. Account numbers, documents, declarations, payments and the final button are always the person's own, and nothing is sent anywhere. So that a demo is not held up, the practice forms only check that required boxes are filled and insist on no document; real offices will ask for more. The forms are in `backend/app/portal/claims.yaml`; what Urimai asks is in `backend/app/content/forms/`.

## Run with Docker

```bash
docker compose up --build
```

Then open http://localhost:3000. No `.env` file or API key is needed.

- Practice portal: http://localhost:3000/portal/ (tap "Fill by voice")
- The widget with the sample widow's confirmed answers, as if handed over from Urimai: http://localhost:3000/api/demo/handoff?form_id=demo-destitute-widow-pension&lang=ta (`lang=en` for English)
- From the website: press Start, ask "What can I get?", answer, confirm, then press "Fill the application with Urimai" on a result.
- A practice claim form on its own, for example: http://localhost:3000/portal/claim/pmjjby/apply

To check a key works (one chat call; the SDK is a development dependency only):

```bash
cd backend
set -a; . ../.env; set +a
.venv/bin/python -m scripts.sarvam_hello
```

### Development without Sarvam credits

```bash
docker compose -f docker-compose.yml -f docker-compose.dev.yml up --build
```

This adds two containers and makes **no Sarvam calls**, even if `.env` holds a key (the dev file does not pass it in):

| Container | Does | Model |
|---|---|---|
| `speech` ([Speaches](https://github.com/speaches-ai/speaches)) | Listening, and speaking in English | faster-whisper `small`, Kokoro |
| `local-ai` (llama.cpp) | Replies the rules cannot parse, and names in English letters | Qwen2.5 1.5B |

- The first start downloads about 2 GB of models into Docker volumes. The app starts when they are ready.
- **Tamil replies are not spoken** (Kokoro has no Tamil voice). They show as text and the microphone stays on. Tamil listening works through Whisper but its accuracy has not been judged.
- **Passing here does not mean Sarvam will pass.** These models are much weaker, and Sarvam's modes for mixed speech and for names have no local match. Test the real demo with Sarvam before recording it.
- The screens look as they do with a key. The consent text still names Sarvam, so do not record the demo in this mode.

To run the backend outside Docker, start only the two servers with `docker compose -f docker-compose.yml -f docker-compose.dev.yml up speech local-ai`, then set `AI_PROVIDER=local` in your shell. Setting `AI_PROVIDER=local` blocks Sarvam calls however the app is run.

Without a key the widget works by tapping and typing and says voice is not set up. With a key it listens (Sarvam Saaras), speaks (Bulbul), and understands replies it cannot parse with its own rules (Sarvam-105B).

### Optional key

To use voice, copy `.env.example` to `.env` and replace the placeholder with a Sarvam key. Never commit `.env`. With a key, voice recordings and typed replies are sent to Sarvam. Without a key, the app shows "Sarvam key not set". The microphone works on `localhost` or over HTTPS.

## Local development

You need Python 3.11 or later and Node 22.12 or later. Run the backend and frontend in two terminals.

Backend:

```bash
cd backend
python3 -m venv .venv
.venv/bin/pip install -r requirements-dev.txt
.venv/bin/python scripts/fetch_model.py model   # once: the search model for the chat
.venv/bin/uvicorn app.main:app --reload --port 8001
```

Frontend:

```bash
cd frontend
npm ci
npm run dev
```

Widget (needed for the practice portal; builds `widget.js` and copies it where the backend serves it):

```bash
cd widget
npm ci
npm run build:local
```

Open the URL that Vite prints. It forwards `/api`, `/portal` and `/widget` requests to the backend on port 8001. The local backend does not read `.env`; set `SARVAM_API_KEY` in your shell if you need it.

## Tests

```bash
(cd backend && .venv/bin/pytest)
(cd backend && MODEL_DIR=model .venv/bin/pytest tests/test_embedder.py tests/test_chat.py tests/test_agent_intents.py)   # with the real search model
(cd frontend && npm run build)   # type check and build
(cd widget && npm test)           # widget unit tests
(cd widget && npm run e2e)        # 6 browser scenarios: English and Tamil, tap/type and voice, website start, unknown site checks
(cd widget && npm run e2e -- 3 6) # only some scenarios
```

The end-to-end tests need `backend/.venv`, Playwright's Chromium, and the website built (`cd frontend && npm run build`). They need no Sarvam key: the voice scenario uses Chromium's fake microphone and a stand-in for Sarvam.



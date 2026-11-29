# Chat on Embedding Search: Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: superpowers:executing-plans.

**Goal:** A person can type (or speak) any question and get an answer from the embedding search, with no key. Outside the covered topics the app says so.

**Architecture:** Every message is embedded once by `multilingual-e5-small` inside the app. It is compared with example questions per topic (`content/chat/topics.yaml`) and, in PostgreSQL with pgvector, with official passages. Replies are made of reviewed rules and verbatim passages. Nothing is generated.

**Tech Stack:** FastAPI, onnxruntime, tokenizers, numpy, pgvector, React.

**Spec:** `docs/superpowers/specs/2026-11-28-data-and-search-design.md`, plus the user's request of 29 Nov: chat is the main screen, works without voice, and always searches the embedding.

## What we measured first (29 Nov, 41 passages, quantized model)

| Compared | Covered questions | Uncovered | Separable? |
|---|---|---|---|
| Question vs passage | 0.831–0.885 | 0.764–0.849 | No: overlaps |
| "List all benefits" vs example questions | 0.882–0.977 | ≤ 0.855 | Yes |

So the gate is **question vs example questions**. A passage alone answers only above a high threshold.

## Differences from the spec

- Replies come from topic matching first, not a bare passage list (see table above).
- No keyword search or rank fusion. Search is by embedding, as asked.
- Passages are embedded when loaded into the database, so there is no `vectors.npy` or `manifest.json` to keep in step.
- Chat is the main screen. The eligibility questions are opt-in.

## Global Constraints

- Starts with no keys and no `.env`. A failed model download must not fail the Docker build; chat then says search is unavailable.
- No AI writes any reply. Amounts, conditions and documents come only from reviewed rules; an unreviewed rule shows none.
- Never guarantee eligibility. Every scheme reply shows `no_guarantee` and its source.
- Messages are not stored or logged. `POST` only.
- Passage text is committed only after a person signs `sources.yaml`. The builder never signs for them.
- `en.yaml` and `ta.yaml` keep the same keys.
- Model revision `614241f622f53c4eeff9890bdc4f31cfecc418b3`, `onnx/model_qint8_avx512_vnni.onnx` sha256 `dd476dd0c2514e9b9be83aeb3853fac0763e0bdf4a71645407587d77c48a2d88`, `tokenizer.json` sha256 `0b44a9d7b51c3c62626640cda0e2c2f70fdacdc25bbbd68038369d14ebdf4c39`.
- `onnxruntime==1.32.0`, `numpy==2.4.6`, `tokenizers==0.23.3`.

## Review Focus

1. Near-miss questions (passport, ration card, PM Kisan, education loan) get "not in my documents", not the nearest scheme.
2. "What documents do I need?" with no earlier topic asks which scheme, and with one answers about it.
3. Database down: scheme and list answers still work.
4. Model missing: the screen loads, eligibility works, chat says search is unavailable.
5. Tamil and Tamil in English letters.

---

### Task 1: Embedder and model download

**Files:** Create `backend/app/knowledge_search/embedder.py`, `backend/scripts/fetch_model.py`; test `backend/tests/test_embedder.py`; modify `backend/requirements.txt`.

**Produces:** `Embedder.load(model_dir: Path) -> Embedder | None`; `Embedder.encode(texts: list[str], prefix: str) -> np.ndarray` `(n, 384)`, unit length, truncated at 512 tokens.

- [ ] Tests: empty folder loads as `None`; with `MODEL_DIR`, shape `(2, 384)`, unit length, "widow pension" closer to "விதவை ஓய்வூதியம்" than to "bus ticket fare".
- [ ] Implement, pass, commit.

### Task 2: Passages, vectors and nearest search

**Files:** From `feat/phase-4-keyword-search`: `scripts/build_knowledge.py`, `content/search/sources.yaml`, `tests/test_build.py`. Create `knowledge_search/search.py`. Modify `knowledge_search/store.py`, `monitor.py`; test `tests/test_store.py`.

**Produces:** `store.load(conn, search_dir, schemes, embed: Callable[[list[str]], np.ndarray] | None = None) -> bool`; `search.nearest(conn, vector, limit=3) -> list[dict]` with `score, text, title, url, source_type, jurisdiction, source_date`.

- [ ] Tests (throwaway pgvector database): loading with a fake `embed` fills `embedding`; adding `embed` to an unembedded load reloads; `nearest` returns the closest passage first with its source.
- [ ] Implement, pass, commit. `passages.jsonl` is built locally and **left uncommitted**.

### Task 3: Topics and `/api/chat`

**Files:** Create `content/chat/topics.yaml`, `app/chat/answer.py`, `app/api/chat.py`, `tests/test_chat.py`, `tests/search_eval/chat_questions.yaml`; modify `main.py`, both line files.

**Produces:** `POST /api/chat {"lang", "message" (1–500), "about": str | null}` → `{"kind": "benefits"|"schemes"|"passages"|"followup_unknown"|"greeting"|"outside", "text": str, "results": Result[], "passages": [...], "about": str | null}`. 503 when there is no model. `results` is `evaluate(schemes, Facts())`, filtered, so unreviewed rules stay hidden by existing code.

- [ ] Write `chat_questions.yaml` **before** tuning; no line may repeat an example in `topics.yaml` (tested).
- [ ] Tests with a fake embedder: each kind; follow-up with and without `about`; database down; 503; 422.
- [ ] With the real model: every "outside" question returns `outside`, and report the hit rate for the rest. Set the two thresholds from this.
- [ ] Commit.

### Task 4: Docker

**Files:** `Dockerfile`, `docker-compose.yml` (only if needed), `/api/health` `semantic_search`.

- [ ] `model` stage runs `fetch_model.py /model`; 3 tries, checksum, exit 0 on failure.
- [ ] Build and run; health shows `semantic_search: true`; one chat request answers. Repeat on `linux/amd64`.
- [ ] Commit.

### Task 5: Chat screen

**Files:** Create `frontend/src/journey/Ask.tsx` (one reply); modify `App.tsx`, `Chat.tsx`, `Mic.tsx`, `Language.tsx`, `Talk.tsx`, `Questions.tsx`, `api.ts`.

- [ ] Language screen's main button opens chat. "Check what I can get" opens the questions.
- [ ] Typing box on chat, questions, confirm and results. Mic shows only when voice is ready; a failed voice call leaves typing usable.
- [ ] While talking, a reply that is not an answer goes to `/api/chat`; the question stays.
- [ ] `npm run build`; browser check at 360px and desktop with no key. Commit.

### Task 6: Final check

- [ ] All backend tests, frontend build, widget tests. Update `README.md` and `CLAUDE.md`.
- [ ] **Ask before pushing.** The user reviews `data/knowledge/_review/review.md`, signs `sources.yaml`, and `passages.jsonl` is rebuilt and committed. Without that commit a grader gets scheme answers but no passages.

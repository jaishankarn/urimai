# Benefits agent: implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: superpowers:executing-plans.

**Goal:** One conversation that answers, checks eligibility and suggests what to check first, with the agent's content in its own folder.

**Architecture:** `agents/civic-services/benefits/` holds content. A plain step function (`brain/conversation.py`) takes state and one input; `api/agent.py` wires it to topic matching, reply rules, rules engine and AI. The browser holds the state.

**Spec:** `docs/superpowers/specs/2026-11-29-benefits-agent-design.md`

## Global Constraints

- Starts with no `.env` and no key; typing and tapping work. No new dependencies.
- Code decides outcomes; no AI text shown or spoken; never "approved" or "best"; no evaluation before confirm.
- The server stores and logs nothing from the conversation.
- `en` and `ta` keep the same keys. Keep two panels, themes, 360px, 48px targets.
- No change to widget code. Only the website steps in its browser test may change.
- No commits or pushes until asked. After each stage, snapshot with `git stash create`.
- Each stage ends with: backend tests, frontend build, its own live check.

## Review Focus

1. A side question while a question is pending must not be taken as the answer.
2. A typed reply that the rules misread must be visible before confirming.
3. A general question ("who is eligible for widow pension?") must not start a check.
4. No search model or database: guided checks still work.
5. Tampered or stale state must not crash or produce a result without a complete, confirmed set.

## Tasks

### 1. Agent folder (no behaviour change)
- `contracts/agent.py` (`Agent`), `agent_pack/loader.py` (`AGENT_DIR`, `load_agent`); `git mv` schemes, topics, knowledge; split `lines/{en,ta}.yaml` into screen text, `agent/lines`, `agent/questions`.
- `load_schemes(agent_dir)`, `load_topics(agent_dir)`, `load_lines(content_dir, agent_dir)` (duplicate key raises); `suggest(..., groups, after_death)`, `extract(..., role, story_keys)`; `create_app(..., agent_dir=AGENT_DIR)`.
- Dockerfile `COPY agents ./agents`; scripts and tests follow.
- Test: `/api/content/{lang}` returns the same JSON as before the move; all tests; widget e2e; Docker build.

### 2. Conversation, typed and tapped
- `brain/intent.py`: check/find phrases from `agent.yaml`. `brain/answers.py`: typed reply to option or number, using `understand/rules.py` injected by the route. `brain/conversation.py`: `step(state, input, tools) -> Turn`. `next_question` also asks amount-deciding facts.
- `POST /api/agent/turn`. `journey/Conversation.tsx`; **Start** replaces two buttons.
- Tests first: the spec's conversation list, one-scheme parity for several people, held-out intent messages written before phrases.

### 3. Voice
- Replies carry speakable text; consent before the microphone; spoken to someone who spoke. Opening story fills allowed missing details when AI is available. Remove Talk, tap-flow screens and the unused paid understand route.

### 4. AI help
- `brain/interpret.py`: meaning, scheme ids, quoted details; only when rules cannot tell or the message states personal details; shared paid-call limit. Failure changes nothing.

### 5. Sarvam check
- Not run by the agent: it spends credits. Written as test cases for the user.
